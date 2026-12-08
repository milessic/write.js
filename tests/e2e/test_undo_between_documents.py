"""
The browser's undo history belongs to the page, not to an editor (Safari replays it into whatever the editor element
holds): an editor that opens another document is a new element (workspace.js replacePaneEditor), so undo after
switching documents can't bring the previous document's edits into this one, and autosave can't store them there.
Undo within a document goes on working.
"""
import pytest

pytest.importorskip("playwright")


@pytest.fixture
def app(browser, server):
	context = browser.new_context(viewport={"width": 1400, "height": 900})
	page = context.new_page()
	page.errors = []
	page.on("pageerror", lambda e: page.errors.append(str(e)))
	page.goto(server)
	page.evaluate("""() => {
		localStorage.clear();
		localStorage.setItem("__userConsent__", "1");
		localStorage.setItem("__doc__alpha", "<div>alpha one</div><div>alpha two</div>");
		localStorage.setItem("__doc__beta", "<div>beta one</div>");
		localStorage.setItem("__lastOpened__", "alpha");
	}""")
	page.reload()
	page.wait_for_function("getActiveTab()?.name === 'alpha'")
	yield page
	assert page.errors == []
	context.close()


def open_doc(page, name):
	page.locator(f'#file-tree-list .tree-document[data-name="{name}"]').click()
	page.wait_for_function("(name) => getActiveTab()?.name === name", arg=name)


def stored_text(page, name):
	return page.evaluate("(name) => { const d = document.createElement('div'); d.innerHTML = localStorage.getItem('__doc__' + name); return d.textContent }", name)


def test_each_document_gets_its_own_editor_element(app):
	first = app.evaluate_handle("document.getElementById('editor')")
	open_doc(app, "beta")
	assert not app.evaluate("(old) => old.isConnected", first)
	assert app.evaluate("editorObject === document.getElementById('editor') && editorObject === focusedPane.editor")
	# the pane's own listeners came along: an edit marks the tab unsaved
	app.click("#editor")
	app.keyboard.type("x")
	assert app.locator("#tabs .tab.active.dirty").count() == 1


def test_undo_after_switching_documents_leaves_the_new_one_alone(app):
	open_doc(app, "beta")
	app.click("#editor")
	app.keyboard.press("Control+a")
	app.keyboard.type("pasted over beta")
	app.click("#save-btn")
	open_doc(app, "alpha")
	app.click("#editor")
	for _ in range(3):
		app.keyboard.press("Control+z")
	app.evaluate("document.execCommand('undo')")
	app.click("#save-btn")
	assert stored_text(app, "alpha") == "alpha onealpha two"
	assert app.locator("#editor").inner_text().split() == ["alpha", "one", "alpha", "two"]


def test_undo_within_a_document_still_works(app):
	app.click("#editor")
	app.keyboard.press("Control+End")
	app.keyboard.type(" added")
	assert "added" in app.locator("#editor").inner_text()
	app.keyboard.press("Control+z")
	assert "added" not in app.locator("#editor").inner_text()
