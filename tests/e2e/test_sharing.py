"""
Sharing (sharing.js, routers/shares.py): an owner shares documents and folders with other users, who find them under
"🌐Shared"; edits go both ways live, roles and locked sections are kept to, offline they are read-only.
"""
import random
import string
import time

import pytest

pytest.importorskip("playwright")

PASSWORD = "ValidPass123!"
LIVE = 15000  # ms: a change reaches the others within this


def register(server, prefix):
	import httpx
	name = prefix + "".join(random.choice(string.ascii_lowercase) for _ in range(8))
	httpx.post(server + "api/auth/register", json={"username": name, "password": PASSWORD, "email": name + "@test.com"})
	return name


def open_device(browser, server, user):
	context = browser.new_context(viewport={"width": 1400, "height": 900})
	time.sleep(1.1)  # tokens of one user made in the same second are the same
	context.request.post(server + "api/auth/login/submit", form={"username": user, "password": PASSWORD}, max_redirects=0)
	context.add_init_script("""if ( !localStorage.getItem("__userConsent__") ) { localStorage.setItem("__userConsent__", "1") }""")
	page = context.new_page()
	page.errors = []
	page.on("pageerror", lambda e: page.errors.append(str(e)))
	page.on("dialog", lambda d: d.accept())
	with page.expect_response(lambda r: "/api/auth/token/refresh" in r.url):
		page.goto(server)
	page.wait_for_function("typeof syncCloud === 'function' && !tokenRefresh")
	sync(page)
	page.evaluate("closeAllModals()")  # the welcome
	page.wait_for_function("sharingConnected", timeout=LIVE)
	# 🌐Shared and the shared folders shown open, as if opened on this device before (workspace.js folderOpened):
	# their keys have the server's ids in them
	page.evaluate("""() => {
		const opened = folderOpened;
		window.folderOpened = (folder) => folder.startsWith(sharedRootKey) || opened(folder);
		refreshFileTree(true);
	}""")
	page.user = user
	return page


def sync(page):
	page.evaluate("syncCloud({ manual: true })")
	page.wait_for_function("!cloudSyncRunning")


def save(page, name, html, meta=None):
	page.evaluate("""([name, html, meta]) => {
		storageSet(docPrefix + name, meta ? withDocumentId(html, newDocumentId(), meta) : html);
		ensureDocumentIds(false);
		refreshFileTree();
	}""", [name, html, meta])


def share(page, name, user, role, kind="document"):
	target = page.evaluate("(name) => documentIdOf(name)", name) if kind == "document" else name
	page.evaluate("""async ([kind, target, user, role]) => {
		await sharingRequest("", { method: "POST", body: { kind, target, user, role } });
	}""", [kind, target, user, role])


def editor_html(page):
	return page.evaluate("document.getElementById('editor').innerHTML")


def shared_key(page, label):
	page.wait_for_function("(label) => sharedDocumentKeys().some(k => documentLabel(k) === label)", arg=label, timeout=LIVE)
	return page.evaluate("(label) => sharedDocumentKeys().find(k => documentLabel(k) === label)", label)


def caret_at_end_of(page, text):
	# the caret at the end of the editor's line holding the text
	page.evaluate("""(text) => {
		const editor = document.getElementById("editor");
		editor.focus();
		const line = [...editor.children].find(el => el.textContent.includes(text));
		const range = document.createRange();
		range.selectNodeContents(line);
		range.collapse(false);
		getSelection().removeAllRanges();
		getSelection().addRange(range);
	}""", text)


@pytest.fixture(scope="module")
def people(browser, server):
	owner = open_device(browser, server, register(server, "own"))
	author = open_device(browser, server, register(server, "aut"))
	reader = open_device(browser, server, register(server, "rea"))
	yield owner, author, reader
	for page in (owner, author, reader):
		assert page.errors == []
		page.context.close()


TEXT = "<h2>Plan</h2><div>first line</div><div>second line</div><h2>Notes</h2><div>a note</div>"


def test_share_dialog_and_shared_folder_in_the_tree(people):
	owner, author, reader = people
	save(owner, "plan", TEXT)
	owner.evaluate("shareOwnDocument('plan')")
	owner.wait_for_selector(".share-modal .share-person")
	owner.fill(".share-modal .share-user", author.user)
	owner.select_option(".share-modal .share-add .share-role", "author")
	owner.click(".share-modal .share-add button[type=submit]")
	owner.wait_for_function("(user) => [...document.querySelectorAll('.share-person-name')].some(el => el.textContent === user)", arg=author.user)
	owner.evaluate("closeAllModals()")

	key = shared_key(author, "plan")
	author.wait_for_function("(key) => [...document.querySelectorAll('.shared-root .tree-document')].some(r => r.dataset.name === key)", arg=key, timeout=LIVE)
	assert author.locator(".shared-root-row .tree-label").inner_text() == "🌐Shared"
	row = author.evaluate("""(key) => {
		const row = [...document.querySelectorAll('.shared-root .tree-document')].find(r => r.dataset.name === key);
		return { mark: row.querySelector('.share-mark').textContent, label: row.querySelector('.tree-label').textContent, title: row.title };
	}""", key)
	assert (row["mark"], row["label"]) == ("s", "plan")
	assert f"Owner: {owner.user}" in row["title"]
	# the owner sees the "s" on their own document
	owner.wait_for_function("document.querySelector('.tree-document[data-name=\"plan\"] .share-mark') !== null", timeout=LIVE)
	# never the author's own: not in their notebook, their backup or their cloud
	assert author.evaluate("getDocumentNamesFromLocalStorage().length") == 0
	assert author.evaluate("Object.keys(getAllLocalStorageItems()).some(k => k.includes('shared:'))") is False
	# the user's own documents come first, 🌐Shared after them, under a ruler
	save(author, "mine", "<div>mine</div>")
	assert author.evaluate("""() => {
		const items = [...document.querySelectorAll('#file-tree-list > li')];
		return [items[0].querySelector('.tree-label').textContent, items.at(-1).classList.contains('shared-root')];
	}""") == ["mine", True]
	assert author.evaluate("getComputedStyle(document.querySelector('.shared-root')).borderTopStyle") == "solid"
	author.evaluate("storageRemove(docPrefix + 'mine'); refreshFileTree(true)")


def test_edits_go_both_ways_live(people):
	owner, author, _ = people
	owner.evaluate("loadDocumentFromLocalStorage('plan')")
	key = shared_key(author, "plan")
	author.evaluate("(key) => loadDocumentFromLocalStorage(key)", key)
	assert author.evaluate("document.getElementById('doc-name').value") == "plan"
	assert author.evaluate("document.getElementById('editor').isContentEditable") is True

	caret_at_end_of(author, "first line")
	author.keyboard.type(" from author")
	owner.wait_for_function("document.getElementById('editor').textContent.includes('first line from author')", timeout=LIVE)

	# at the same time in two places: both stay
	caret_at_end_of(owner, "a note")
	owner.keyboard.type(" by owner")
	caret_at_end_of(author, "second line")
	author.keyboard.type(" too")
	for page in (owner, author):
		page.wait_for_function("""() => {
			const text = document.getElementById('editor').textContent;
			return text.includes('a note by owner') && text.includes('second line too') && text.includes('first line from author');
		}""", timeout=LIVE)
	# the owner's caret stayed where they were typing
	owner.keyboard.type("!")
	owner.wait_for_function("document.getElementById('editor').textContent.includes('a note by owner!')")


def test_commenter_and_viewer(people):
	owner, _, reader = people
	share(owner, "plan", reader.user, "commenter")
	key = shared_key(reader, "plan")
	reader.evaluate("(key) => loadDocumentFromLocalStorage(key)", key)
	reader.wait_for_function("!document.getElementById('editor').isContentEditable")
	assert "you can comment" in reader.locator(".share-banner").inner_text()
	reader.evaluate("""() => {
		const line = [...document.getElementById('editor').children].find(el => el.textContent.startsWith('second line'));
		addComment(line, 'looks good');
	}""")
	owner.wait_for_function("document.getElementById('editor').innerHTML.includes('looks good')", timeout=LIVE)

	share(owner, "plan", reader.user, "viewer")
	reader.wait_for_function("document.querySelector('.share-banner')?.textContent.includes('you can view')", timeout=LIVE)
	assert reader.evaluate("addComment(document.getElementById('editor').children[1], 'nope')") is False


def test_presence_carets(people):
	# where the others are: the author's caret, with their name, in the owner's editor
	owner, author, _ = people
	caret_at_end_of(author, "second line")
	owner.wait_for_function("(user) => [...document.querySelectorAll('.presence-caret .presence-label')].some(l => l.textContent === user)", arg=author.user, timeout=LIVE)
	marker = owner.evaluate("""() => {
		const caret = document.querySelector('.presence-caret');
		const line = [...document.getElementById('editor').children].find(el => el.textContent.startsWith('second line'));
		const a = caret.getBoundingClientRect(), b = line.getBoundingClientRect();
		return { inLine: a.top >= b.top - 2 && a.bottom <= b.bottom + 2, atEnd: Math.abs(a.left - b.left) > 20 };
	}""")
	assert marker == {"inLine": True, "atEnd": True}
	# another document opened: gone
	author.evaluate("openNewTab()")
	owner.wait_for_function("document.querySelector('.presence-caret') === null", timeout=LIVE)
	key = shared_key(author, "plan")
	author.evaluate("(key) => loadDocumentFromLocalStorage(key)", key)


def test_locked_section(people):
	owner, author, _ = people
	author.evaluate("setSectionLock([...document.getElementById('editor').children].find(el => el.textContent === 'Plan'), true)")
	owner.wait_for_function("document.querySelector('#editor h2[data-locked-by]') !== null", timeout=LIVE)
	before = owner.evaluate("document.getElementById('editor').children[1].textContent")
	caret_at_end_of(owner, "first line")
	owner.keyboard.type("xyz")
	time.sleep(1)
	assert owner.evaluate("document.getElementById('editor').children[1].textContent") == before
	# the rest is the owner's to change
	caret_at_end_of(owner, "a note")
	owner.keyboard.type(" (open)")
	author.wait_for_function("document.getElementById('editor').textContent.includes('(open)')", timeout=LIVE)
	# the locker still edits it
	caret_at_end_of(author, "first line")
	author.keyboard.type(" locked")
	owner.wait_for_function("document.getElementById('editor').textContent.includes('from author locked')", timeout=LIVE)


def test_offline_is_read_only(people):
	_, author, _ = people
	author.context.set_offline(True)
	author.wait_for_function("!document.getElementById('editor').isContentEditable", timeout=LIVE)
	assert "Offline" in author.locator(".share-banner").inner_text()
	author.context.set_offline(False)
	author.wait_for_function("document.getElementById('editor').isContentEditable", timeout=30000)


def test_shared_folder_and_export_links(people):
	owner, _, reader = people
	owner.evaluate("""() => {
		const store = readFolders();
		store.folders.push("Work", "Work/Daily");
		writeFolders(store);
	}""")
	save(owner, "daily", "<div>standup</div>")
	owner.evaluate("assignDocumentFolder('daily', 'Work/Daily')")
	sync(owner)
	share(owner, "Work", reader.user, "author", kind="folder")
	key = shared_key(reader, "daily")
	reader.wait_for_function("(key) => [...document.querySelectorAll('.shared-root .tree-document')].some(r => r.dataset.name === key)", arg=key, timeout=LIVE)
	assert reader.locator(".shared-root .shared-folder .tree-label").all_inner_texts()[:2] == ["Work", "Daily"]
	# a link to a shared document stays in an export, to the app
	plan_id = owner.evaluate("documentIdOf('plan')")
	html = owner.evaluate("(id) => withoutDocumentLinks(`<a data-doc-id='${id}' href='?doc=${id}'>plan</a> <a data-doc-id='00000000-0000-4000-8000-000000000000' href='#'>private</a>`)", plan_id)
	assert f"?doc={plan_id}" in html and "private" in html and "00000000-0000" not in html


def test_empty_shared_folder_for_a_new_account_and_documents_moved_in(browser, server, people):
	# a new account with no documents of its own sees an empty shared folder; a document the owner moves into it comes
	# at once, not with the owner's next sync
	owner = people[0]
	newcomer = open_device(browser, server, register(server, "new"))
	try:
		owner.evaluate("""() => { const store = readFolders(); store.folders.push("Team"); writeFolders(store) }""")
		sync(owner)
		share(owner, "Team", newcomer.user, "viewer", kind="folder")
		newcomer.wait_for_function("document.querySelector('.shared-root-row') !== null", timeout=LIVE)
		assert newcomer.locator(".shared-root .shared-folder .tree-label").inner_text() == "Team"
		assert newcomer.locator(".shared-root .tree-message").inner_text() == "Empty folder"
		save(owner, "agenda", "<div>monday</div>")
		sync(owner)
		owner.evaluate("moveDocumentsToFolder(['agenda'], 'Team')")
		shared_key(newcomer, "agenda")
		assert newcomer.errors == []
	finally:
		newcomer.context.close()


def test_handwriting_live_and_page_lock(people):
	owner, author, _ = people
	owner.evaluate("""() => {
		const html = emptyHandwritingHtml();
		storageSet(docPrefix + 'sketch', withDocumentId(html, newDocumentId(), { type: 'handwriting' }));
		refreshFileTree();
	}""")
	sync(owner)
	share(owner, "sketch", author.user, "author")
	owner.evaluate("loadDocumentFromLocalStorage('sketch')")
	key = shared_key(author, "sketch")
	author.evaluate("(key) => loadDocumentFromLocalStorage(key)", key)
	author.wait_for_function("focusedPane.hw !== null")
	# a stroke drawn by the author shows on the owner's canvas
	author.evaluate("""() => {
		const pane = focusedPane, page = pane.hw.doc.pages[0];
		const stroke = strokeBounds({ t: 'ballpen', c: 'ink', w: 1, p: [[10, 10, .5], [40, 40, .5]] });
		page.strokes.push(stroke);
		recordHandwriting(pane, { add: stroke, page });
		flushHandwriting(pane, true);
	}""")
	owner.wait_for_function("focusedPane.hw?.doc.pages[0].strokes.length === 1", timeout=LIVE)
	# the author's pointer over the canvas, with their name, on the owner's
	box = author.locator(".hw-surface").bounding_box()
	author.mouse.move(box["x"] + 120, box["y"] + 90)
	author.mouse.move(box["x"] + 140, box["y"] + 110)
	owner.wait_for_function("(user) => document.querySelector('.hw-presence .presence-label')?.textContent === user", arg=author.user, timeout=LIVE)
	# locked by the author: the owner's stroke on it is taken back
	author.evaluate("setPageLock(0, true)")
	owner.wait_for_function("focusedPane.hw?.doc.pages[0].lock", timeout=LIVE)
	owner.evaluate("""() => {
		const pane = focusedPane, page = pane.hw.doc.pages[0];
		const stroke = strokeBounds({ t: 'ballpen', c: 'ink', w: 1, p: [[50, 50, .5], [60, 60, .5]] });
		page.strokes.push(stroke);
		recordHandwriting(pane, { add: stroke, page });
	}""")
	assert owner.evaluate("focusedPane.hw.doc.pages[0].strokes.length") == 1
	# the locker can't draw on it either; any author (the owner here) unlocks it
	assert author.evaluate("handwritingChangeRefused(focusedPane, { page: focusedPane.hw.doc.pages[0] })") != ""
	owner.evaluate("setPageLock(0, false)")
	author.wait_for_function("!focusedPane.hw?.doc.pages[0].lock", timeout=LIVE)


def test_merging(app_page):
	# sharemerge.js on its own
	result = app_page.evaluate("""() => {
		const merge = mergeTextDocument;
		const comments = (...items) => escapeHtmlText(JSON.stringify(items.map(([id, by]) => ({ id, by, date: "2026-12-14T10:00:00.000Z", text: "x", resolved: false }))));
		return {
			blocks: merge("<div>a</div><div>b</div>", "<div>a1</div><div>b</div>", "<div>a</div><div>b2</div>"),
			words: merge("<div>one two three</div>", "<div>one 2 three</div>", "<div>one two 3</div>"),
			added: merge("<div>a</div>", "<div>a</div><div>mine</div>", "<div>a</div><div>theirs</div>"),
			splitAndEdit: merge("<div>a</div>", "<div>a!</div>", "<div>a</div><div>new</div>"),
			conflict: merge("<div>same word</div>", "<div>same mine</div>", "<div>same theirs</div>"),
			comments: merge("<div>line</div>", `<div data-comments="${comments(["1", "a"])}">line</div>`, `<div data-comments="${comments(["2", "b"])}">line</div>`),
			meta: mergeDocumentMeta({ tags: "a", owner: "o" }, { tags: "a,b", owner: "o" }, { tags: "a", owner: "o", showTitle: true }),
		};
	}""")
	assert result["blocks"] == "<div>a1</div><div>b2</div>"
	assert result["words"] == "<div>one 2 3</div>"
	assert result["added"] == "<div>a</div><div>theirs</div><div>mine</div>"
	assert result["splitAndEdit"] == "<div>a!</div><div>new</div>"
	assert result["conflict"] is None
	assert '"id":"1"' in result["comments"].replace("&quot;", '"') and '"id":"2"' in result["comments"].replace("&quot;", '"')
	assert result["meta"] == {"tags": "a,b", "owner": "o", "showTitle": True}

	strokes = app_page.evaluate("""() => {
		const s = (x) => ({ t: "ballpen", c: "ink", w: 1, p: [[x, x, .5], [x + 1, x + 1, .5]] });
		const base = { paper: {}, pages: [{ id: "p", strokes: [s(1), s(2)] }] };
		const mine = { paper: {}, pages: [{ id: "p", strokes: [s(1), s(2), s(3)] }, { id: "q", strokes: [] }] };
		const theirs = { paper: {}, pages: [{ id: "p", strokes: [s(2), s(4)] }] };
		const merged = mergeHandwritingDocument(base, mine, theirs);
		return { pages: merged.pages.map(p => p.id), strokes: merged.pages[0].strokes.map(st => st.p[0][0]), same: merged.pages[0].strokes.includes(mine.pages[0].strokes[2]) };
	}""")
	assert strokes == {"pages": ["p", "q"], "strokes": [2, 4, 3], "same": True}
