import base64
import html
import json
import random
import string
import zlib

from fastapi.testclient import TestClient

from main import app
from utils.zlib_util.zlib_util import compress

password = "ValidPass123!"
suffix = "".join(random.choice(string.ascii_lowercase) for _ in range(7))
DOC = "5ad0c0de-1d2a-4c3b-8e9f-a1b2c3d4e5f6"
DAILY = "5ad0c0de-1d2a-4c3b-8e9f-000000000002"
HW = "5ad0c0de-1d2a-4c3b-8e9f-000000000003"


def login(name):
    client = TestClient(app)
    client.post("/api/auth/register", json={"username": name, "password": password, "email": name + "@test.com"})
    token = client.post(
        "/api/auth/token", data={"username": name, "password": password},
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    ).json()["access_token"]
    client.headers["Authorization"] = f"Bearer {token}"
    client.name = name
    return client


owner = login("own" + suffix)
alice = login("ali" + suffix)  # author
carl = login("car" + suffix)  # commenter
vera = login("ver" + suffix)  # viewer
outsider = login("out" + suffix)


def notebook(client):
    return client.get("/api/notebooks").json()["notebooks"][0]["notebook_id"]


NB = notebook(owner)


def stored(content, meta=None, doc_id=DOC):
    meta_div = f'<div style="display:none;" data-meta="{html.escape(json.dumps(meta))}"></div>' if meta else ""
    return compress(f'<div style="display:none;" data-id="{doc_id}"></div>{meta_div}{content}')


def comments(*items):
    return html.escape(json.dumps(list(items)), quote=True)


def comment(cid, by, text="note", resolved=False):
    return {"id": cid, "by": by, "date": "2026-12-14T10:00:00.000Z", "text": text, "resolved": resolved}


def current(doc_id=DOC):
    return owner.get(f"/api/notebooks/{NB}/documents/{doc_id}").json()


def put_shared(client, content, doc_id=DOC, version=None):
    version = current(doc_id)["version"] if version is None else version
    return client.put(f"/api/shares/documents/{NB}/{doc_id}", json={"content": content, "base_version": version})


def put_own(content, doc_id=DOC, name="plan"):
    version = current(doc_id).get("version", 0)
    return owner.put(f"/api/notebooks/{NB}/documents/{doc_id}", json={"name": name, "content": content, "base_version": version})


TEXT = "<h2>Plan</h2><div>one</div><div>two</div><h2>Later</h2><div>three</div>"


def test_share_a_document_with_roles():
    assert put_own(stored(TEXT)).status_code == 200
    assert owner.post("/api/shares", json={"kind": "document", "target": DOC, "user": alice.name, "role": "author"}).status_code == 200
    # by email too
    assert owner.post("/api/shares", json={"kind": "document", "target": DOC, "user": carl.name + "@test.com", "role": "commenter"}).json()["username"] == carl.name
    assert owner.post("/api/shares", json={"kind": "document", "target": DOC, "user": vera.name, "role": "viewer"}).status_code == 200
    # nobody, the owner, yourself
    assert owner.post("/api/shares", json={"kind": "document", "target": DOC, "user": "nobody" + suffix, "role": "viewer"}).status_code == 404
    assert owner.post("/api/shares", json={"kind": "document", "target": DOC, "user": owner.name, "role": "viewer"}).status_code == 400

    shared = alice.get("/api/shares").json()
    assert [(d["doc_id"], d["role"], d["owner"], d["name"]) for d in shared["documents"]] == [(DOC, "author", owner.name, "plan")]
    assert outsider.get("/api/shares").json()["documents"] == []
    mine = owner.get("/api/shares").json()["mine"]
    assert mine[0]["documents"] == [DOC] and DOC in mine[0]["versions"]

    people = carl.get("/api/shares/people", params={"kind": "document", "target": DOC, "notebook_id": NB}).json()
    assert people["owner"] == owner.name and people["can_manage"] is False
    assert sorted((p["username"], p["role"]) for p in people["people"]) == sorted(
        [(alice.name, "author"), (carl.name, "commenter"), (vera.name, "viewer")])


def test_fetch_and_write_by_role():
    fetched = vera.post("/api/shares/documents/fetch", json={"documents": [{"notebook_id": NB, "doc_id": DOC}]}).json()
    assert fetched["documents"][0]["role"] == "viewer"
    assert outsider.post("/api/shares/documents/fetch", json={"documents": [{"notebook_id": NB, "doc_id": DOC}]}).json()["documents"] == []

    edited = TEXT.replace("one", "one!")
    assert put_shared(vera, stored(edited)).status_code == 403
    assert put_shared(outsider, stored(edited)).status_code == 404
    assert put_shared(carl, stored(edited)).status_code == 403
    response = put_shared(alice, stored(edited))
    assert response.status_code == 200
    # stale
    assert put_shared(alice, stored(TEXT), version=response.json()["version"] - 1).status_code == 409


def test_commenter_adds_and_resolves_own_comments():
    base = decompressed_body()
    mine = base.replace("<div>two</div>", f'<div data-comments="{comments(comment("c1", carl.name))}">two</div>')
    assert put_shared(carl, stored(mine)).status_code == 200
    forged = mine.replace("<div>three</div>", f'<div data-comments="{comments(comment("c2", alice.name))}">three</div>')
    assert put_shared(carl, stored(forged)).status_code == 403
    resolved = mine.replace(comments(comment("c1", carl.name)), comments(comment("c1", carl.name, resolved=True)))
    assert put_shared(carl, stored(resolved)).status_code == 200
    # nor the metadata
    assert put_shared(carl, stored(resolved, {"tags": "x"})).status_code == 403


def decompressed_body(doc_id=DOC):
    from utils.docs.shared_content import decompress_content, split_document
    return split_document(decompress_content(current(doc_id)["content"]))[2]


def test_locked_section():
    body = decompressed_body()
    locked = body.replace("<h2>Plan</h2>", f'<h2 data-lock-id="l1" data-locked-by="{alice.name}">Plan</h2>')
    # only in your own name
    assert put_shared(alice, stored(body.replace("<h2>Plan</h2>", f'<h2 data-lock-id="l1" data-locked-by="{carl.name}">Plan</h2>'))).status_code == 403
    assert put_shared(alice, stored(locked)).status_code == 200
    # the owner can't change it, nor remove it, but can edit the rest
    assert put_own(stored(locked.replace("two", "2"))).status_code == 403
    assert put_own(stored(locked.replace("<h2 data-lock-id", "<h3 data-lock-id").replace("Plan</h2>", "Plan</h3>"))).status_code == 403
    assert put_own(stored(locked.replace("three", "3"))).status_code == 200
    # comments are still welcome in it
    body = decompressed_body()
    commented = body.replace("<div>one!</div>", f'<div data-comments="{comments(comment("c3", carl.name))}">one!</div>')
    assert put_shared(carl, stored(commented)).status_code == 200
    # the locker edits it, the owner unlocks it (without changing it)
    body = decompressed_body()
    assert put_shared(alice, stored(body.replace(">one!<", ">one!!<"))).status_code == 200
    body = decompressed_body()
    unlocked = body.replace(f' data-lock-id="l1" data-locked-by="{alice.name}"', "")
    assert put_own(stored(unlocked.replace("one!!", "x"))).status_code == 403
    assert put_own(stored(unlocked)).status_code == 200
    assert put_own(stored(unlocked.replace("one!!", "x"))).status_code == 200


def test_authors_share_further():
    assert alice.post("/api/shares", json={"notebook_id": NB, "kind": "document", "target": DOC, "user": outsider.name, "role": "viewer"}).status_code == 200
    assert vera.post("/api/shares", json={"notebook_id": NB, "kind": "document", "target": DOC, "user": outsider.name, "role": "author"}).status_code == 403
    share = next(p for p in alice.get("/api/shares/people", params={"kind": "document", "target": DOC, "notebook_id": NB}).json()["people"] if p["username"] == outsider.name)
    assert vera.patch(f"/api/shares/{share['share_id']}", json={"role": "author"}).status_code == 403
    assert alice.patch(f"/api/shares/{share['share_id']}", json={"role": "commenter"}).status_code == 200
    # leaving it
    assert outsider.delete(f"/api/shares/{share['share_id']}").status_code == 200
    assert outsider.get("/api/shares").json()["documents"] == []


def test_shared_folder():
    folders = {"folders": ["Work", "Work/Daily", "Home"], "documents": {"daily": "Work/Daily", "plan": "Home"}}
    meta = owner.get(f"/api/notebooks/{NB}/meta").json()
    assert owner.put(f"/api/notebooks/{NB}/meta", json={"content": compress(json.dumps({"__folders__": json.dumps(folders)})), "base_version": meta["version"]}).status_code == 200
    assert put_own(stored("<div>daily</div>", doc_id=DAILY), DAILY, "daily").status_code == 200
    assert owner.post("/api/shares", json={"kind": "folder", "target": "Work", "user": vera.name, "role": "commenter"}).status_code == 200
    shared = vera.get("/api/shares").json()
    daily = next(d for d in shared["documents"] if d["doc_id"] == DAILY)
    assert (daily["role"], daily["root"], daily["folder"]) == ("commenter", "Work", "Work/Daily")
    assert shared["folders"] == [{"notebook_id": NB, "path": "Work", "label": "Work", "owner": owner.name, "role": "commenter", "subfolders": ["Work/Daily"]}]
    # the plan document is shared with vera by itself, as a viewer
    assert next(d for d in shared["documents"] if d["doc_id"] == DOC)["role"] == "viewer"
    # the folder is moved: the share follows
    assert owner.post("/api/shares/folders/move", json={"source": "Work", "destination": "Office/Work"}).json() == {"moved": 1}
    assert owner.post("/api/shares/folders/remove", json={"path": "Office"}).json() == {"removed": 1}
    assert all(d["doc_id"] != DAILY for d in vera.get("/api/shares").json()["documents"])


def handwriting(pages):
    data = "z:" + base64.b64encode(zlib.compress(json.dumps({"v": 4, "paper": {"size": "A4"}, "pages": pages}).encode())).decode()
    return f'<div class="hw-data" hidden="" data-handwriting="{html.escape(data)}"></div>'


def test_handwriting_pages():
    meta = {"type": "handwriting"}
    page = {"id": "p1", "strokes": [{"t": "pencil", "c": "ink", "w": 1, "p": "1,2,50"}]}
    assert put_own(stored(handwriting([page]), meta, HW), HW, "drawing").status_code == 200
    assert owner.post("/api/shares", json={"kind": "document", "target": HW, "user": alice.name, "role": "author"}).status_code == 200
    assert owner.post("/api/shares", json={"kind": "document", "target": HW, "user": carl.name, "role": "commenter"}).status_code == 200
    # a commenter comments a page, nothing else
    commented = {**page, "comments": [comment("h1", carl.name)]}
    assert put_shared(carl, stored(handwriting([commented]), meta, HW), HW).status_code == 200
    assert put_shared(carl, stored(handwriting([{**commented, "strokes": []}]), meta, HW), HW).status_code == 403
    # a page locked by alice: its strokes are hers to change
    locked = {**commented, "lock": alice.name}
    assert put_shared(alice, stored(handwriting([locked]), meta, HW), HW).status_code == 200
    assert put_own(stored(handwriting([{**locked, "strokes": []}]), meta, HW), HW, "drawing").status_code == 403
    assert put_own(stored(handwriting([locked, {"id": "p2", "strokes": []}]), meta, HW), HW, "drawing").status_code == 200
    assert put_shared(alice, stored(handwriting([{**locked, "strokes": []}, {"id": "p2", "strokes": []}]), meta, HW), HW).status_code == 200


def test_live_events():
    with vera.stream("GET", "/api/shares/events", params={"duration": 1}) as response:
        assert response.headers["content-type"].startswith("text/event-stream")
        text = "".join(response.iter_text())
    event = next(block for block in text.split("\n\n") if block.startswith("event: manifest"))
    manifest = json.loads(event.split("data: ", 1)[1])
    assert manifest["user"] == vera.name and manifest["documents"]


def test_presence():
    # alice's caret in the plan, carl's pointer on the drawing: vera, who has the plan, sees alice's only
    caret = {"client": "alice-tab-1", "notebook_id": NB, "doc_id": DOC, "caret": {"b": 2, "o": 5}}
    assert alice.post("/api/shares/presence", json=caret).status_code == 200
    assert carl.post("/api/shares/presence", json={"client": "carl-tab-1", "notebook_id": NB, "doc_id": HW, "caret": {"p": "p1", "x": 10.5, "y": 20}}).status_code == 200
    # not where they have no access, nor another user's client, nor a caret it doesn't know
    assert outsider.post("/api/shares/presence", json={**caret, "client": "outsider-1"}).status_code == 404
    assert carl.post("/api/shares/presence", json={**caret, "client": "alice-tab-1"}).status_code == 403
    assert alice.post("/api/shares/presence", json={**caret, "caret": {"z": 1}}).status_code == 422
    with vera.stream("GET", "/api/shares/events", params={"duration": 1, "client": "vera-tab-1"}) as response:
        text = "".join(response.iter_text())
    event = next(block for block in text.split("\n\n") if block.startswith("event: presence"))
    others = json.loads(event.split("data: ", 1)[1])
    assert others == {f"{NB}:{DOC}": [{"user": alice.name, "caret": {"b": 2, "o": 5}}]}
    # the owner sees both, not their own
    assert owner.post("/api/shares/presence", json={"client": "owner-tab-1", "notebook_id": NB, "doc_id": DOC, "caret": {"b": 0, "o": 0}}).status_code == 200
    with owner.stream("GET", "/api/shares/events", params={"duration": 1, "client": "owner-tab-1"}) as response:
        text = "".join(response.iter_text())
    event = next(block for block in text.split("\n\n") if block.startswith("event: presence"))
    others = json.loads(event.split("data: ", 1)[1])
    assert [e["user"] for e in others[f"{NB}:{DOC}"]] == [alice.name]
    assert others[f"{NB}:{HW}"] == [{"user": carl.name, "caret": {"p": "p1", "x": 10.5, "y": 20.0}}]
    # a stream that only ended keeps the tab's presence (it opens again at once); alice leaves
    from routers.shares import _presence
    assert "owner-tab-1" in _presence
    assert alice.post("/api/shares/presence", json={"client": "alice-tab-1"}).status_code == 200
    assert "alice-tab-1" not in _presence


def test_requires_login():
    assert TestClient(app).get("/api/shares").status_code == 401
