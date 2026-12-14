r"""
What a user may change in a shared document (routers/shares.py, static/sharing.js).

A document comes as the client stores it (static/doclinks.js), compressed by the client (pako, compressObject):
<div style="display:none;" data-id="{uuid}"></div>[<div style="display:none;" data-meta="{json}"></div>]{content}
- a text document's content is the editor's HTML: top-level blocks (lines, headings, lists, tables...)
- a handwriting document's ({"type": "handwriting"} in its metadata) is one hidden div whose data-handwriting holds the
  drawing (static/handwriting.js): "z:" + base64 of the deflated JSON {v, paper, pages: [{id, name, strokes, lock,
  comments}]}
- a password protected one's (static/lockeddocs.js) is encrypted: nothing in it can be checked here

Rules (check_write):
- a viewer changes nothing
- a commenter only adds comments, and resolves their own; the metadata stays as it is
- a section locked by someone (a heading with data-locked-by, and the blocks under it up to the next heading of the
  same or a higher level; a handwriting page with "lock") is changed only by them, comments aside. Its lock is removed
  by them or by the document's owner, and a new lock is always the writer's own
Comments and folds are not edits: data-comments, data-collapsed and the "fold-hidden" class are left out when two
versions are compared, as are plain <div> wrappers of top-level lines (folding gives loose text one).
"""

import base64
import html
import json
import re
import zlib

DOC_ID = re.compile(r'^<div style="display:none;" data-id="([^"]+)"></div>')
DOC_META = re.compile(r'^<div style="display:none;" data-meta="([^"]*)"></div>')
LOCKED_PAYLOAD = re.compile(r'^<div style="display:none;" data-locked="[^"]*"></div>$')
HANDWRITING_DATA = re.compile(r'data-handwriting="([^"]*)"')
HANDWRITING_COMPRESSED = "z:"

TOKEN = re.compile(
    r"<!--.*?-->|<(/?)([A-Za-z][A-Za-z0-9:-]*)((?:[^>\"']|\"[^\"]*\"|'[^']*')*)>|[^<]+|<", re.S
)
ATTRIBUTE = re.compile(r"""([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?""")
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
RAW_TEXT = {"script", "style", "textarea", "title"}
HEADINGS = {"h1": 1, "h2": 2, "h3": 3, "h4": 4}  # the app's headings (headingLevel, static/folding.js)
NOT_EDITS = {"data-comments", "data-collapsed"}
LOCK_ATTRIBUTES = {"data-locked-by", "data-lock-id"}


class WriteRejected(Exception):
    r"the change isn't the writer's to make; str() says why"


def decompress_content(content: str | None) -> str | None:
    r"what the client compressed (compressObject in static/script.js), None when it isn't that"
    if not content:
        return None
    try:
        data = base64.b64decode(content.replace("-", "+").replace("_", "/"), validate=False)
        return zlib.decompress(data).decode()
    except Exception:
        return None


def split_document(stored: str) -> tuple[str | None, dict, str]:
    r"the stored document's id, metadata and content"
    match = DOC_ID.match(stored)
    if not match:
        return None, {}, stored
    rest = stored[match.end():]
    meta_match = DOC_META.match(rest)
    if not meta_match:
        return match.group(1), {}, rest
    try:
        meta = json.loads(html.unescape(meta_match.group(1)))
    except ValueError:
        meta = {}
    return match.group(1), meta if isinstance(meta, dict) else {}, rest[meta_match.end():]


def is_encrypted(content: str) -> bool:
    return bool(LOCKED_PAYLOAD.match(content.strip()))


def is_handwriting(meta: dict) -> bool:
    return meta.get("type") == "handwriting"


# text documents
def parse_attributes(text: str) -> list[tuple[str, str | None]]:
    attributes = []
    for match in ATTRIBUTE.finditer(text):
        value = next((v for v in match.group(2, 3, 4) if v is not None), None)
        attributes.append((match.group(1).lower(), value))
    return attributes


def tokens(content: str):
    r"(kind, tag, attributes, raw), kind: start, end, text or comment; raw text elements stay whole"
    position = 0
    while position < len(content):
        match = TOKEN.match(content, position)
        raw = match.group(0)
        if raw.startswith("<!--"):
            yield "comment", None, [], raw
        elif match.group(2):
            tag = match.group(2).lower()
            if match.group(1):
                yield "end", tag, [], raw
            else:
                attributes = parse_attributes(match.group(3) or "")
                yield "start", tag, attributes, raw
                if tag in RAW_TEXT:
                    end = content.lower().find(f"</{tag}", match.end())
                    end = len(content) if end == -1 else end
                    if end > match.end():
                        yield "text", None, [], content[match.end():end]
                    position = end
                    continue
        else:
            yield "text", None, [], raw
        position = match.end()


def blocks(content: str) -> list[dict]:
    r"the top-level blocks: {tag (None for loose text), attributes, tokens}"
    result = []
    depth = 0
    current = None
    loose = None  # the loose text being read, one block up to the next element
    for token in tokens(content):
        kind, tag, attributes, raw = token
        if depth == 0:
            if kind == "text" and not raw.strip() and loose is None:
                continue
            if kind == "start":
                loose = None
                current = {"tag": tag, "attributes": dict(attributes), "tokens": [token]}
                result.append(current)
                if tag not in VOID and not raw.rstrip().endswith("/>"):
                    depth = 1
                continue
            if kind == "end":
                continue  # a stray end tag
            if loose is None:
                loose = {"tag": None, "attributes": {}, "tokens": []}
                result.append(loose)
            loose["tokens"].append(token)
            continue
        current["tokens"].append(token)
        if kind == "start" and tag not in VOID and not raw.rstrip().endswith("/>"):
            depth += 1
        elif kind == "end":
            depth -= 1
    return result


def normalized_tokens(block_tokens: list, drop_locks: bool = False, top_level: bool = True) -> str:
    r"a block's HTML without what isn't an edit (comments, folds; locks with drop_locks)"
    out = []
    for index, (kind, tag, attributes, raw) in enumerate(block_tokens):
        if kind == "comment":
            continue
        if kind == "text":
            out.append(raw)
            continue
        if kind == "end":
            out.append(f"</{tag}>")
            continue
        kept = []
        for name, value in attributes:
            if name in NOT_EDITS or (drop_locks and name in LOCK_ATTRIBUTES):
                continue
            if name == "class" and value is not None:
                value = " ".join(c for c in value.split() if c != "fold-hidden")
                if not value:
                    continue
            kept.append(name if value is None else f'{name}="{value}"')
        out.append(f"<{tag}{''.join(' ' + a for a in kept)}>")
    return "".join(out)


def normalized_blocks(block_list: list[dict], drop_locks: bool = False) -> str:
    parts = []
    for block in block_list:
        text = normalized_tokens(block["tokens"], drop_locks)
        if block["tag"] == "div" and text.startswith("<div>") and text.endswith("</div>"):
            # a plain line: the same as its text loose in the editor
            text = text[len("<div>"):-len("</div>")]
        parts.append(text)
    return "".join(parts)


def heading_level(block: dict) -> int:
    return HEADINGS.get(block["tag"] or "", 0)


def section_end(block_list: list[dict], index: int) -> int:
    r"after the heading at index: the next heading of the same or a higher level, or the end"
    level = heading_level(block_list[index])
    end = index + 1
    while end < len(block_list) and not (0 < heading_level(block_list[end]) <= level):
        end += 1
    return end


def heading_sections(block_list: list[dict]) -> list[list[dict]]:
    return [block_list[i:section_end(block_list, i)] for i, b in enumerate(block_list) if heading_level(b)]


def locked_sections(block_list: list[dict]) -> dict[str, dict]:
    r"lock id: {by, blocks (the heading first)}"
    sections = {}
    for i, block in enumerate(block_list):
        by = block["attributes"].get("data-locked-by")
        lock_id = block["attributes"].get("data-lock-id")
        if not heading_level(block) or not by or not lock_id:
            continue
        sections[lock_id] = {"by": html.unescape(by), "blocks": block_list[i:section_end(block_list, i)]}
    return sections


def text_comments(content: str) -> dict[str, dict]:
    r"every comment of the document by its id"
    comments = {}
    for kind, tag, attributes, raw in tokens(content):
        if kind != "start":
            continue
        for name, value in attributes:
            if name == "data-comments" and value:
                comments.update(comment_list(html.unescape(value)))
    return comments


def comment_list(value) -> dict[str, dict]:
    try:
        items = json.loads(value) if isinstance(value, str) else value
    except ValueError:
        return {}
    if not isinstance(items, list):
        return {}
    return {str(c.get("id")): c for c in items if isinstance(c, dict) and c.get("id")}


def check_comments(old: dict[str, dict], new: dict[str, dict], username: str) -> None:
    r"a commenter adds comments of their own and resolves their own, nothing else"
    for comment_id, comment in old.items():
        if comment_id not in new:
            raise WriteRejected("Commenters can't remove comments")
        after = new[comment_id]
        if any(after.get(key) != comment.get(key) for key in ("by", "text", "date")):
            raise WriteRejected("Commenters can't change comments")
        if bool(after.get("resolved")) != bool(comment.get("resolved")):
            if comment.get("by") != username or not after.get("resolved"):
                raise WriteRejected("Only its author resolves a comment")
    for comment_id, comment in new.items():
        if comment_id not in old and comment.get("by") != username:
            raise WriteRejected("A new comment must be the commenter's own")


def check_text(old_content: str, new_content: str, role: str, username: str) -> None:
    if role == "commenter":
        if normalized_blocks(blocks(old_content)) != normalized_blocks(blocks(new_content)):
            raise WriteRejected("Commenters can only add comments")
        check_comments(text_comments(old_content), text_comments(new_content), username)
        return
    if "data-locked-by" not in old_content and "data-locked-by" not in new_content:
        return
    old_sections = locked_sections(blocks(old_content))
    new_blocks = blocks(new_content)
    new_sections = locked_sections(new_blocks)
    for lock_id, section in old_sections.items():
        if section["by"] == username:
            continue
        before = normalized_blocks(section["blocks"], True)
        after = new_sections.get(lock_id)
        if after is not None and after["by"] == section["by"]:
            if normalized_blocks(after["blocks"], True) != before:
                raise WriteRejected(f"The section is locked by {section['by']}")
            continue
        # unlocked (or locked by another): by the owner only, and the section stays as it was
        if role != "owner" or (after is not None and after["by"] != username):
            raise WriteRejected(f"Only {section['by']} or the owner can unlock the section")
        if after is not None:
            if normalized_blocks(after["blocks"], True) != before:
                raise WriteRejected(f"The section is locked by {section['by']}")
            continue
        if not any(normalized_blocks(s, True) == before for s in heading_sections(new_blocks)):
            raise WriteRejected("Unlock the section before changing it")
    for lock_id, section in new_sections.items():
        before = old_sections.get(lock_id)
        if section["by"] != username and (before is None or before["by"] != section["by"]):
            raise WriteRejected("A section can only be locked in your own name")


# handwriting documents
def handwriting_document(content: str) -> dict | None:
    match = HANDWRITING_DATA.search(content)
    if not match:
        return None
    data = html.unescape(match.group(1))
    try:
        if data.startswith(HANDWRITING_COMPRESSED):
            data = zlib.decompress(base64.b64decode(data[len(HANDWRITING_COMPRESSED):])).decode()
        parsed = json.loads(data or "{}")
    except Exception:
        return None
    return parsed if isinstance(parsed, dict) else None


def page_list(doc: dict | None) -> list[dict]:
    pages = (doc or {}).get("pages")
    return [p for p in pages if isinstance(p, dict)] if isinstance(pages, list) else []


def page_content(page: dict) -> str:
    r"what is drawn on a page and its name: what a lock keeps"
    return json.dumps({"name": page.get("name") or "", "strokes": page.get("strokes") or []}, sort_keys=True)


def check_handwriting(old_content: str, new_content: str, role: str, username: str) -> None:
    old_doc, new_doc = handwriting_document(old_content), handwriting_document(new_content)
    if old_doc is None or new_doc is None:
        if role == "commenter":
            raise WriteRejected("Commenters can only add comments")
        return
    old_pages, new_pages = page_list(old_doc), page_list(new_doc)
    if role == "commenter":
        without = lambda pages: [{k: v for k, v in p.items() if k != "comments"} for p in pages]
        same = json.dumps(old_doc.get("paper"), sort_keys=True) == json.dumps(new_doc.get("paper"), sort_keys=True)
        if not same or json.dumps(without(old_pages), sort_keys=True) != json.dumps(without(new_pages), sort_keys=True):
            raise WriteRejected("Commenters can only add comments")
        comments = lambda pages: {k: v for p in pages for k, v in comment_list(p.get("comments") or []).items()}
        check_comments(comments(old_pages), comments(new_pages), username)
        return
    new_by_id = {str(p.get("id")): p for p in new_pages}
    old_by_id = {str(p.get("id")): p for p in old_pages}
    for page_id, page in old_by_id.items():
        by = page.get("lock")
        if not by or by == username:
            continue
        after = new_by_id.get(page_id)
        if after is None or page_content(after) != page_content(page):
            raise WriteRejected(f"The page is locked by {by}")
        if after.get("lock") != by and (role != "owner" or after.get("lock") not in (None, "", username)):
            raise WriteRejected(f"Only {by} or the owner can unlock the page")
    for page_id, page in new_by_id.items():
        by = page.get("lock")
        if by and by != username and (old_by_id.get(page_id) or {}).get("lock") != by:
            raise WriteRejected("A page can only be locked in your own name")


def check_write(old_content: str | None, new_content: str, role: str, username: str) -> None:
    r"""raises WriteRejected when the writer (role: owner, author, commenter or viewer) may not make the change;
    old_content None: a new document"""
    if role == "viewer":
        raise WriteRejected("Viewers can't change the document")
    if old_content is None:
        if role in ("owner", "author"):
            return
        raise WriteRejected("Only authors add documents")
    old, new = decompress_content(old_content), decompress_content(new_content)
    if old is None or new is None:
        # not what the client sends (or not readable): only the owner and authors write it, unchecked
        if role == "commenter":
            raise WriteRejected("The document can't be read to check the change")
        return
    _, old_meta, old_body = split_document(old)
    _, new_meta, new_body = split_document(new)
    if role == "commenter" and old_meta != new_meta:
        raise WriteRejected("Commenters can't change the document's metadata")
    if is_encrypted(old_body) or is_encrypted(new_body):
        # password protected: what it holds can't be seen here, the app keeps to the rules
        return
    if is_handwriting(old_meta) or is_handwriting(new_meta):
        check_handwriting(old_body, new_body, role, username)
    else:
        check_text(old_body, new_body, role, username)
