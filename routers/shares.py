import asyncio
import json
import time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from routers.notebooks import MAX_CONTENT_LENGTH, MAX_FETCH, conflict, current_user_id, user_notebooks, valid_doc_id
from utils.controller import controller as c
from utils.docs.shared_content import WriteRejected, check_write, decompress_content

# Sharing (static/sharing.js): a document or a folder of the owner's notebook is shared with other users, each as an
# "author" (edits, locks sections, shares it further), a "commenter" (adds comments) or a "viewer" (reads).
# A folder share covers the folder's documents and sub-folders, as the owner's meta (its folders, cloudsync.js) has them.
# Shared documents stay in the owner's notebook: whoever writes one writes the owner's document, against its version
# (409 on a stale one, as cloud sync does), and only what their role allows (utils/docs/shared_content.py, 403).
# /events streams the user's manifest whenever something shared with them, or by them, changes: the app pulls it at once.
# Presence: where the others who have a shared document open are in it (the caret of a text document, the pointer over a
# handwriting one), streamed the same way; kept in memory only (one server process), gone when they leave.

router = APIRouter()

Role = Literal["viewer", "commenter", "author"]
RANK = {None: 0, "viewer": 1, "commenter": 2, "author": 3, "owner": 4}
FOLDER_SEPARATOR = "/"
MAX_PATH = 1024
EVENTS_POLL_SECONDS = 0.5
EVENTS_HEARTBEAT_SECONDS = 15
# the stream ends then and the browser opens it again (with fresh tokens), unnoticed; short, as the server waits for the
# open streams when it is stopped (a restart)
EVENTS_DURATION_SECONDS = 25
EVENTS_TICK_SECONDS = 0.1  # presence is looked at this often, the database every EVENTS_POLL_SECONDS
PRESENCE_TTL_SECONDS = 30  # a client that doesn't say where it is for this long is gone (it says so every 10 s)
PRESENCE_ACCESS_SECONDS = 10  # a client's access to the document is checked again after this long
CLIENT_PATTERN = r"^[A-Za-z0-9-]{8,64}$"


class ShareModel(BaseModel):
    notebook_id: int | None = None  # the user's own (default) notebook when not given
    kind: Literal["document", "folder"]
    target: str = Field(min_length=1, max_length=MAX_PATH)
    user: str = Field(min_length=1, max_length=256)  # a username or an email
    role: Role


class RoleModel(BaseModel):
    role: Role


class FolderMoveModel(BaseModel):
    source: str = Field(min_length=1, max_length=MAX_PATH)
    destination: str = Field(min_length=1, max_length=MAX_PATH)


class FolderRemoveModel(BaseModel):
    path: str = Field(min_length=1, max_length=MAX_PATH)


class DocumentRef(BaseModel):
    notebook_id: int
    doc_id: str = Field(max_length=64)


class FetchSharedModel(BaseModel):
    documents: list[DocumentRef] = Field(max_length=MAX_FETCH)


class TextCaret(BaseModel):
    b: int = Field(ge=0, le=1_000_000)  # the top-level block
    o: int = Field(ge=0, le=10_000_000)  # the characters before the caret in it


class PagePointer(BaseModel):
    p: str = Field(min_length=1, max_length=32)  # the page's id
    x: float = Field(ge=-1e6, le=1e6)  # in the page's px
    y: float = Field(ge=-1e6, le=1e6)


class PresenceModel(BaseModel):
    client: str = Field(pattern=CLIENT_PATTERN)  # the browser tab, one presence each
    notebook_id: int | None = None  # with doc_id and caret: where it is; without them: it left
    doc_id: str | None = Field(default=None, max_length=64)
    caret: TextCaret | PagePointer | None = None


class SaveSharedModel(BaseModel):
    content: str = Field(max_length=MAX_CONTENT_LENGTH)
    base_version: int = Field(ge=0)


# folders
_folder_cache: dict[int, tuple[int, dict]] = {}


def folder_store(notebook_id: int) -> dict:
    r"the notebook's folders as its meta has them: {folders: [path], documents: {document name: folder}}"
    meta = c.db.get_any_notebook_meta(notebook_id)
    if meta is None:
        return {"folders": [], "documents": {}}
    content, version = meta
    cached = _folder_cache.get(notebook_id)
    if cached and cached[0] == version:
        return cached[1]
    store = {"folders": [], "documents": {}}
    try:
        raw = json.loads(json.loads(decompress_content(content) or "{}").get("__folders__") or "{}")
        folders = [f for f in raw.get("folders", []) if isinstance(f, str)]
        documents = raw.get("documents", {})
        store = {
            "folders": folders,
            "documents": {k: v for k, v in documents.items() if isinstance(v, str) and v in folders}
            if isinstance(documents, dict) else {},
        }
    except (ValueError, AttributeError, TypeError):
        pass
    _folder_cache[notebook_id] = (version, store)
    return store


def in_folder(folder: str | None, ancestor: str) -> bool:
    return folder is not None and (folder == ancestor or folder.startswith(ancestor + FOLDER_SEPARATOR))


def folder_label(path: str) -> str:
    return path.rsplit(FOLDER_SEPARATOR, 1)[-1]


def shown_path(folder: str, root: str) -> str:
    r"a folder under a shared folder, as the people it is shared with see it: from the shared folder's name"
    return folder_label(root) + folder[len(root):]


# access
def best(*roles):
    return max(roles, key=lambda r: RANK[r], default=None)


def document_role(shares: list[dict], doc_id: str, folder: str | None) -> str | None:
    r"the best role the shares (one user's, in one notebook) give the document"
    return best(*(
        s["role"] for s in shares
        if (s["kind"] == "document" and s["target"] == doc_id) or (s["kind"] == "folder" and in_folder(folder, s["target"]))
    ))


def folder_role(shares: list[dict], path: str) -> str | None:
    return best(*(s["role"] for s in shares if s["kind"] == "folder" and in_folder(path, s["target"])))


def notebook_owner(notebook_id: int) -> int:
    if (owner := c.db.get_notebook_owner(notebook_id)) is None:
        raise HTTPException(404, "notebook not found")
    return owner


def user_shares_in(user_id: int, notebook_id: int) -> list[dict]:
    return [s for s in c.db.list_shares_for_user(user_id) if s["notebook_id"] == notebook_id]


def role_for_document(user_id: int, notebook_id: int, doc_id: str, name: str | None = None) -> str | None:
    if notebook_owner(notebook_id) == user_id:
        return "owner"
    shares = user_shares_in(user_id, notebook_id)
    if not shares:
        return None
    folder = None
    if any(s["kind"] == "folder" for s in shares):
        if name is None:
            name = next((d["name"] for d in c.db.list_notebook_documents(notebook_id) if d["doc_id"] == doc_id), None)
        folder = folder_store(notebook_id)["documents"].get(name) if name is not None else None
    return document_role(shares, doc_id, folder)


def role_for_folder(user_id: int, notebook_id: int, path: str) -> str | None:
    if notebook_owner(notebook_id) == user_id:
        return "owner"
    return folder_role(user_shares_in(user_id, notebook_id), path)


def target_role(user_id: int, notebook_id: int, kind: str, target: str) -> str | None:
    if kind == "document":
        return role_for_document(user_id, notebook_id, target)
    return role_for_folder(user_id, notebook_id, target)


def own_notebook_id(user_id: int) -> int:
    return user_notebooks(user_id)[0]["notebook_id"]


def manifest(user_id: int) -> dict:
    r"""what is shared with the user (documents, with their folders under the shared folders) and what the user shares
    (mine: the ids and folders, and the versions of the documents they cover)"""
    by_notebook: dict[int, list[dict]] = {}
    for share in c.db.list_shares_for_user(user_id):
        by_notebook.setdefault(share["notebook_id"], []).append(share)
    documents, folders = [], []
    for notebook_id, shares in by_notebook.items():
        owner = shares[0]["owner"]
        folder_shares = [s for s in shares if s["kind"] == "folder"]
        store = folder_store(notebook_id) if folder_shares else {"folders": [], "documents": {}}
        # a shared folder inside another shared folder is shown inside that one
        roots = sorted({s["target"] for s in folder_shares}, key=len)
        roots = [r for i, r in enumerate(roots) if not any(in_folder(r, o) for o in roots[:i])]
        for root in roots:
            folders.append({
                "notebook_id": notebook_id, "path": root, "label": folder_label(root), "owner": owner,
                "role": folder_role(shares, root),
                "subfolders": sorted(shown_path(f, root) for f in store["folders"] if in_folder(f, root) and f != root),
            })
        for doc in c.db.list_notebook_documents(notebook_id):
            if doc["deleted"]:
                continue
            folder = store["documents"].get(doc["name"])
            if not (role := document_role(shares, doc["doc_id"], folder)):
                continue
            root = next((r for r in roots if in_folder(folder, r)), None)
            documents.append({
                "notebook_id": notebook_id, "doc_id": doc["doc_id"], "name": doc["name"], "version": doc["version"],
                "role": role, "owner": owner, "root": root, "folder": shown_path(folder, root) if root else None,
            })
    mine = []
    for notebook in user_notebooks(user_id):
        shares = c.db.list_shares_for_notebook(notebook["notebook_id"])
        if not shares:
            continue
        shared_folders = sorted({s["target"] for s in shares if s["kind"] == "folder"})
        shared_documents = {s["target"] for s in shares if s["kind"] == "document"}
        store = folder_store(notebook["notebook_id"]) if shared_folders else {"documents": {}}
        versions = {
            d["doc_id"]: d["version"] for d in c.db.list_notebook_documents(notebook["notebook_id"])
            if not d["deleted"] and (d["doc_id"] in shared_documents
                or any(in_folder(store["documents"].get(d["name"]), f) for f in shared_folders))
        }
        mine.append({
            "notebook_id": notebook["notebook_id"], "documents": sorted(shared_documents), "folders": shared_folders,
            "versions": versions,
        })
    return {"user": c.db.get_username(user_id), "documents": documents, "folders": folders, "mine": mine}


@router.get("")
async def get_manifest(user_id: int = Depends(current_user_id)):
    return manifest(user_id)


# presence
_presence: dict[str, dict] = {}  # client: {user_id, username, ref ("notebook:document"), caret, at}
_presence_access: dict[tuple[int, int, str], tuple[float, bool]] = {}


def manifest_refs(shared: dict) -> set[str]:
    r"the documents in a manifest: shared with the user, and the user's own shared ones"
    refs = {f"{d['notebook_id']}:{d['doc_id']}" for d in shared["documents"]}
    refs.update(f"{entry['notebook_id']}:{doc_id}" for entry in shared["mine"] for doc_id in entry["versions"])
    return refs


def presence_for(user_id: int, refs: set[str]) -> dict[str, list[dict]]:
    r"the others in the documents: {ref: [{user, caret}]}"
    now = time.monotonic()
    for client in [k for k, v in _presence.items() if now - v["at"] > PRESENCE_TTL_SECONDS]:
        _presence.pop(client, None)
    found: dict[str, list[dict]] = {}
    for entry in _presence.values():
        if entry["user_id"] != user_id and entry["ref"] in refs:
            found.setdefault(entry["ref"], []).append({"user": entry["username"], "caret": entry["caret"]})
    for entries in found.values():
        entries.sort(key=lambda e: e["user"])
    return found


def has_access(user_id: int, notebook_id: int, doc_id: str) -> bool:
    key = (user_id, notebook_id, doc_id)
    cached = _presence_access.get(key)
    if cached and time.monotonic() - cached[0] < PRESENCE_ACCESS_SECONDS:
        return cached[1]
    try:
        allowed = bool(role_for_document(user_id, notebook_id, doc_id))
    except HTTPException:
        allowed = False
    if len(_presence_access) > 10_000:
        _presence_access.clear()
    _presence_access[key] = (time.monotonic(), allowed)
    return allowed


@router.post("/presence")
async def presence(payload: PresenceModel, user_id: int = Depends(current_user_id)):
    r"where the user is in a shared document now, or that they left it"
    current = _presence.get(payload.client)
    if current and current["user_id"] != user_id:
        raise HTTPException(403, "another user's client")
    if payload.notebook_id is None or payload.doc_id is None or payload.caret is None:
        _presence.pop(payload.client, None)
        return {"ok": True}
    doc_id = valid_doc_id(payload.doc_id)
    if not has_access(user_id, payload.notebook_id, doc_id):
        raise HTTPException(404, "document not found")
    _presence[payload.client] = {
        "user_id": user_id, "username": current["username"] if current else c.db.get_username(user_id),
        "ref": f"{payload.notebook_id}:{doc_id}", "caret": payload.caret.model_dump(), "at": time.monotonic(),
    }
    return {"ok": True}


@router.get("/events")
async def events(
    request: Request, duration: int = EVENTS_DURATION_SECONDS, client: str | None = None,
    user_id: int = Depends(current_user_id),
):
    r"""server-sent events: the manifest when anything in it may have changed, the others' presence when it changes, a
    comment line now and then; client: the browser tab's presence goes when its stream ends"""
    duration = max(1, min(duration, 600))

    async def stream():
        yield "retry: 1500\n\n"
        now = time.monotonic()
        end = now + duration
        last_digest = last_body = last_presence = None
        refs: set[str] = set()
        last_sent = now
        next_poll = now
        gone = False
        try:
            while (now := time.monotonic()) < end:
                if await request.is_disconnected():
                    gone = True
                    return
                if now >= next_poll:
                    next_poll = now + EVENTS_POLL_SECONDS
                    digest = c.db.share_digest(user_id)
                    if digest != last_digest:
                        last_digest = digest
                        shared = manifest(user_id)
                        refs = manifest_refs(shared)
                        body = json.dumps(shared, sort_keys=True)
                        if body != last_body:
                            last_body = body
                            last_sent = now
                            yield f"event: manifest\ndata: {body}\n\n"
                others = json.dumps(presence_for(user_id, refs), sort_keys=True)
                if others != last_presence:
                    last_presence = others
                    last_sent = now
                    yield f"event: presence\ndata: {others}\n\n"
                if now - last_sent > EVENTS_HEARTBEAT_SECONDS:
                    last_sent = now
                    yield ": ping\n\n"
                await asyncio.sleep(EVENTS_TICK_SECONDS)
        finally:
            # the tab is gone (one whose stream only ended opens it again at once: its presence stays)
            if gone and client and _presence.get(client, {}).get("user_id") == user_id:
                _presence.pop(client, None)

    return StreamingResponse(
        stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    )


# who has it
@router.get("/people")
async def people(
    kind: Literal["document", "folder"], target: str, notebook_id: int | None = None,
    user_id: int = Depends(current_user_id),
):
    r"the owner and the people the document or the folder is shared with, also through the folders it is in"
    notebook_id = notebook_id if notebook_id is not None else own_notebook_id(user_id)
    role = target_role(user_id, notebook_id, kind, target)
    if not role:
        raise HTTPException(404, "not shared with you")
    if kind == "document":
        name = next((d["name"] for d in c.db.list_notebook_documents(notebook_id) if d["doc_id"] == target), None)
        path = folder_store(notebook_id)["documents"].get(name)
    else:
        path = target
    listed = []
    for share in c.db.list_shares_for_notebook(notebook_id):
        direct = share["kind"] == kind and share["target"] == target
        inherited = share["kind"] == "folder" and in_folder(path, share["target"]) and not direct
        if direct or inherited:
            listed.append({**share, "inherited": inherited})
    return {
        "owner": c.db.get_username(notebook_owner(notebook_id)),
        "role": role,
        "can_manage": role in ("owner", "author"),
        "people": listed,
    }


def managed_share(share_id: int) -> dict:
    if (share := c.db.get_share(share_id)) is None:
        raise HTTPException(404, "share not found")
    return share


def can_manage(user_id: int, share: dict) -> bool:
    return target_role(user_id, share["notebook_id"], share["kind"], share["target"]) in ("owner", "author")


@router.post("")
async def share(payload: ShareModel, user_id: int = Depends(current_user_id)):
    notebook_id = payload.notebook_id if payload.notebook_id is not None else own_notebook_id(user_id)
    owner_id = notebook_owner(notebook_id)
    target = payload.target.strip(FOLDER_SEPARATOR) if payload.kind == "folder" else valid_doc_id(payload.target)
    if not target:
        raise HTTPException(400, "invalid folder")
    if target_role(user_id, notebook_id, payload.kind, target) not in ("owner", "author"):
        raise HTTPException(403, "only the owner and authors share it")
    if payload.kind == "document":
        document = c.db.get_notebook_document(notebook_id, target)
        if document is None or document["deleted"]:
            raise HTTPException(404, "document not found")
    if (found := c.db.get_user_data(payload.user.strip())) is None:
        raise HTTPException(404, "user not found")
    username, target_user = found[0], found[3]
    if target_user == owner_id:
        raise HTTPException(400, f"{username} is the owner")
    if target_user == user_id:
        raise HTTPException(400, "you can't share with yourself")
    share_id = c.db.save_share(notebook_id, payload.kind, target, target_user, payload.role, user_id)
    return {"share_id": share_id, "username": username, "role": payload.role}


@router.patch("/{share_id}")
async def change_role(share_id: int, payload: RoleModel, user_id: int = Depends(current_user_id)):
    share = managed_share(share_id)
    if not can_manage(user_id, share):
        raise HTTPException(403, "only the owner and authors change roles")
    c.db.update_share_role(share_id, payload.role)
    return {"share_id": share_id, "role": payload.role}


@router.delete("/{share_id}")
async def unshare(share_id: int, user_id: int = Depends(current_user_id)):
    r"stops sharing: the owner, an author, or the person it is shared with (leaving it)"
    share = managed_share(share_id)
    if share["user_id"] != user_id and not can_manage(user_id, share):
        raise HTTPException(403, "only the owner and authors stop sharing")
    c.db.delete_share(share_id)
    return {"share_id": share_id}


# the owner's folders changed (workspace.js): the shares follow
@router.post("/folders/move")
async def move_folder(payload: FolderMoveModel, user_id: int = Depends(current_user_id)):
    notebook_id = own_notebook_id(user_id)
    source, destination = payload.source.strip(FOLDER_SEPARATOR), payload.destination.strip(FOLDER_SEPARATOR)
    moved = 0
    for share in c.db.list_shares_for_notebook(notebook_id):
        if share["kind"] == "folder" and in_folder(share["target"], source):
            c.db.update_share_target(share["share_id"], destination + share["target"][len(source):])
            moved += 1
    return {"moved": moved}


@router.post("/folders/remove")
async def remove_folder(payload: FolderRemoveModel, user_id: int = Depends(current_user_id)):
    notebook_id = own_notebook_id(user_id)
    path = payload.path.strip(FOLDER_SEPARATOR)
    removed = 0
    for share in c.db.list_shares_for_notebook(notebook_id):
        if share["kind"] == "folder" and in_folder(share["target"], path):
            c.db.delete_share(share["share_id"])
            removed += 1
    return {"removed": removed}


# the documents
@router.post("/documents/fetch")
async def fetch_shared(payload: FetchSharedModel, user_id: int = Depends(current_user_id)):
    documents = []
    names: dict[int, dict] = {}
    for ref in payload.documents:
        doc_id = valid_doc_id(ref.doc_id)
        try:
            names.setdefault(ref.notebook_id, {d["doc_id"]: d["name"] for d in c.db.list_notebook_documents(ref.notebook_id)})
            role = role_for_document(user_id, ref.notebook_id, doc_id, names[ref.notebook_id].get(doc_id))
        except HTTPException:
            continue
        if not role or (document := c.db.get_notebook_document(ref.notebook_id, doc_id)) is None or document["deleted"]:
            continue
        documents.append({**document, "notebook_id": ref.notebook_id, "role": role})
    return {"documents": documents}


@router.put("/documents/{notebook_id}/{doc_id}")
async def save_shared(
    notebook_id: int, doc_id: str, payload: SaveSharedModel, user_id: int = Depends(current_user_id)
):
    r"writes the owner's document (its name stays), as the user's role allows"
    doc_id = valid_doc_id(doc_id)
    current = c.db.get_notebook_document(notebook_id, doc_id)
    if current is None or current["deleted"]:
        raise HTTPException(404, "document not found")
    role = role_for_document(user_id, notebook_id, doc_id, current["name"])
    if not role:
        raise HTTPException(404, "document not found")
    if payload.base_version != current["version"]:
        return conflict(current)
    try:
        check_write(current["content"], payload.content, role, c.db.get_username(user_id))
    except WriteRejected as e:
        raise HTTPException(403, str(e))
    version = c.db.save_notebook_document(notebook_id, doc_id, current["name"], payload.content, payload.base_version)
    if version is None:
        return conflict(c.db.get_notebook_document(notebook_id, doc_id))
    return {"doc_id": doc_id, "version": version}
