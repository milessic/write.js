"""
Password protected documents (lockeddocs.js): a document's metadata widget sets, changes or removes its own password.
It is stored encrypted (its id and metadata as before), so it syncs and opens offline alike. Opened, it shows a small
lock and a password field; the password unlocks it, and it stays unlocked while its tab is opened: closing the tab
locks it. The tree and the tabs show it like any other document.
"""
import pytest

pytest.importorskip("playwright")

from playwright.sync_api import expect  # noqa: E402

from tests.e2e.test_doc_title import app, stored, stored_meta  # noqa: F401

WIDGET = ".metadata-widget"
LOCK = ".editor-pane.focused .lock-screen"
# how a row of the tree or a tab looks: its classes, its children and its text
LOOK = "el => [el.className, el.innerHTML]"


def open_metadata(page):
	page.locator("#tabs .tab.active").click(button="right")
	page.locator("#context-menu button", has_text="Document metadata").click()
	return page.locator(WIDGET)


def set_password(page, password, current=None, protect=True):
	open_metadata(page)
	box = page.locator(f'{WIDGET} [data-password="protect"]')
	if box.is_checked() != protect:
		box.click()
	if current is not None:
		page.fill(f'{WIDGET} [data-password="current"]', current)
	if protect:
		page.fill(f'{WIDGET} [data-password="new"]', password)
		page.fill(f'{WIDGET} [data-password="repeat"]', password)
	page.click(f"{WIDGET} .metadata-save")


def close_and_reopen(page, name="plan"):
	page.evaluate("(name) => tabs.filter(t => t.name === name).forEach(t => closeTab(t.id))", name)
	page.locator(f'#file-tree-list .tree-document[data-name="{name}"]').click()
	page.wait_for_function("(name) => getActiveTab()?.name === name", arg=name)


def unlock(page, password):
	page.fill(f"{LOCK} .lock-password", password)
	page.keyboard.press("Enter")


def test_protected_document_is_stored_encrypted_and_stays_unlocked(app):
	set_password(app, "s3cret")
	app.wait_for_selector(WIDGET, state="detached")
	assert 'data-locked="v1:' in stored(app, "plan")
	assert "plan text" not in stored(app, "plan")
	# the tab that set it stays unlocked, its edits are saved encrypted
	assert app.locator("#editor").is_visible()
	assert "plan text" in app.locator("#editor").inner_text()
	app.click("#editor")
	app.keyboard.press("Control+End")
	app.keyboard.type(" more")
	app.click("#save-btn")
	assert "more" not in stored(app, "plan")
	assert 'data-locked="v1:' in stored(app, "plan")
	assert not app.locator(LOCK).is_visible()


def test_closing_the_tab_locks_it_and_the_password_unlocks_it(app):
	set_password(app, "s3cret")
	app.wait_for_selector(WIDGET, state="detached")
	close_and_reopen(app)
	lock = app.locator(LOCK)
	assert lock.is_visible()
	assert lock.locator("input[type=password]").is_visible()
	assert not app.locator("#editor").is_visible()
	assert app.evaluate("document.activeElement.classList.contains('lock-password')")
	unlock(app, "wrong")
	expect(app.locator(f"{LOCK} .lock-error")).to_be_visible()
	assert lock.is_visible()
	unlock(app, "s3cret")
	app.wait_for_selector(LOCK, state="detached")
	assert "plan text" in app.locator("#editor").inner_text()
	# still unlocked when shown again from another tab
	app.evaluate("openNewTab()")
	app.locator("#tabs .tab", has_text="plan").click()
	assert not app.locator(LOCK).is_visible()
	assert "plan text" in app.locator("#editor").inner_text()


def test_saving_a_locked_tab_keeps_the_stored_document(app):
	set_password(app, "s3cret")
	app.wait_for_selector(WIDGET, state="detached")
	before = stored(app, "plan")
	close_and_reopen(app)
	app.click("#save-btn")
	assert stored(app, "plan") == before


def test_a_reload_opens_it_locked(app):
	set_password(app, "s3cret")
	app.wait_for_selector(WIDGET, state="detached")
	app.reload()
	app.wait_for_function("getActiveTab()?.name === 'plan'")
	assert app.locator(LOCK).is_visible()
	unlock(app, "s3cret")
	app.wait_for_selector(LOCK, state="detached")
	assert "plan text" in app.locator("#editor").inner_text()


def test_tree_and_tabs_show_it_like_any_other(app):
	plain_tree = app.locator('#file-tree-list .tree-document[data-name="plan"]').evaluate(LOOK)
	plain_tab = app.locator("#tabs .tab.active").evaluate(LOOK)
	set_password(app, "s3cret")
	app.wait_for_selector(WIDGET, state="detached")
	close_and_reopen(app)
	assert app.locator(LOCK).is_visible()
	assert app.locator('#file-tree-list .tree-document[data-name="plan"]').evaluate(LOOK) == plain_tree
	assert app.locator("#tabs .tab.active").evaluate(LOOK) == plain_tab


def test_removing_the_password_of_a_locked_document_needs_the_current_one(app):
	set_password(app, "s3cret")
	app.wait_for_selector(WIDGET, state="detached")
	close_and_reopen(app)
	set_password(app, "", current="wrong", protect=False)
	expect(app.locator(f"{WIDGET} .metadata-password-error")).to_have_text("Wrong password")
	app.fill(f'{WIDGET} [data-password="current"]', "s3cret")
	app.click(f"{WIDGET} .metadata-save")
	app.wait_for_selector(WIDGET, state="detached")
	assert "plan text" in stored(app, "plan")
	assert "data-locked" not in stored(app, "plan")
	# the current password opened the tab too
	assert not app.locator(LOCK).is_visible()
	assert "plan text" in app.locator("#editor").inner_text()
	close_and_reopen(app)
	assert not app.locator(LOCK).is_visible()


def test_changing_the_password(app):
	set_password(app, "first")
	app.wait_for_selector(WIDGET, state="detached")
	# unlocked: no current password asked
	open_metadata(app)
	assert app.locator(f'{WIDGET} [data-password="protect"]').is_checked()
	assert not app.locator(f'{WIDGET} [data-password="current"]').is_visible()
	app.fill(f'{WIDGET} [data-password="new"]', "second")
	app.fill(f'{WIDGET} [data-password="repeat"]', "other")
	app.click(f"{WIDGET} .metadata-save")
	expect(app.locator(f"{WIDGET} .metadata-password-error")).to_have_text("The passwords don't match")
	app.fill(f'{WIDGET} [data-password="repeat"]', "second")
	app.click(f"{WIDGET} .metadata-save")
	app.wait_for_selector(WIDGET, state="detached")
	close_and_reopen(app)
	unlock(app, "first")
	expect(app.locator(f"{LOCK} .lock-error")).to_be_visible()
	unlock(app, "second")
	app.wait_for_selector(LOCK, state="detached")


def test_metadata_of_a_locked_document_can_be_edited(app):
	set_password(app, "s3cret")
	app.wait_for_selector(WIDGET, state="detached")
	close_and_reopen(app)
	payload = stored(app, "plan").split("</div>", 2)[2]
	open_metadata(app)
	app.fill(f'{WIDGET} [data-meta="tags"]', "private")
	app.click(f"{WIDGET} .metadata-save")
	app.click("#save-btn")
	assert stored_meta(app, "plan")["tags"] == "private"
	assert stored(app, "plan").endswith(payload)


def test_password_from_the_tree_of_a_closed_document(app):
	app.evaluate("""() => { localStorage.setItem("__doc__other", "<div>other text</div>"); refreshFileTree(true) }""")
	app.locator('#file-tree-list .tree-document[data-name="other"]').click(button="right")
	app.locator("#context-menu button", has_text="Document metadata").click()
	app.locator(f'{WIDGET} [data-password="protect"]').click()
	app.fill(f'{WIDGET} [data-password="new"]', "pw")
	app.fill(f'{WIDGET} [data-password="repeat"]', "pw")
	app.click(f"{WIDGET} .metadata-save")
	app.wait_for_selector(WIDGET, state="detached")
	assert "other text" not in stored(app, "other")
	app.locator('#file-tree-list .tree-document[data-name="other"]').click()
	app.wait_for_function("getActiveTab()?.name === 'other'")
	unlock(app, "pw")
	app.wait_for_selector(LOCK, state="detached")
	assert "other text" in app.locator("#editor").inner_text()


def test_plain_js_key_derivation_matches_web_crypto(app):
	# plain http on the local network has no crypto.subtle: the fallback gives the same keys
	same = app.evaluate("""async () => {
		const salt = crypto.getRandomValues(new Uint8Array(16));
		const secret = new TextEncoder().encode("zażółć");
		const base = await crypto.subtle.importKey("raw", secret, "PBKDF2", false, ["deriveBits"]);
		const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 1000 }, base, 512));
		return pbkdf2Sha256(secret, salt, 1000, 64).every((b, i) => b === bits[i]);
	}""")
	assert same
