"""
Folders in the documents tree (workspace.js folderOpened): closed unless they were opened on this device before; which
ones are open is kept in the device's layout (never synced), and a layout from before (collapsedFolders: the closed ones)
keeps the ones that were open.
"""
import json

import pytest

pytest.importorskip("playwright")

FOLDERS = {"folders": ["work", "work/deep", "home"], "documents": {"plan": "work/deep", "list": "home"}}


@pytest.fixture
def app(browser, server):
	context = browser.new_context(viewport={"width": 1400, "height": 700})
	page = context.new_page()
	page.errors = []
	page.on("pageerror", lambda e: page.errors.append(str(e)))
	page.goto(server)
	yield page
	assert page.errors == []
	context.close()


def start(page, layout=None):
	page.evaluate("""([folders, layout]) => {
		localStorage.clear();
		localStorage.setItem("__userConsent__", "1");
		storageSet("__doc__plan", "<div>plan</div>");
		storageSet("__doc__list", "<div>list</div>");
		localStorage.setItem("__folders__", JSON.stringify(folders));
		if ( layout ) { localStorage.setItem("__layout__", JSON.stringify(layout)) }
		localStorage.setItem("__lastOpened__", "plan");
	}""", [FOLDERS, layout])
	page.reload()
	page.wait_for_function("getActiveTab()?.name === 'plan'")
	page.evaluate("showFileTree()")


def opened(page):
	return page.evaluate("[...document.querySelectorAll('#file-tree-list li[data-folder][aria-expanded=\"true\"]')].map(li => li.dataset.folder)")


def shown_documents(page):
	return page.evaluate("[...document.querySelectorAll('#file-tree-list .tree-document')].map(r => r.dataset.name)")


def test_nothing_saved_no_folder_is_opened(app):
	# not even the one of the document opened
	start(app)
	assert opened(app) == []
	assert shown_documents(app) == []


def test_the_folders_opened_stay_open_after_a_reload(app):
	start(app)
	app.click('#file-tree-list li[data-folder="work"] > .tree-folder')
	app.click('#file-tree-list li[data-folder="work/deep"] > .tree-folder')
	assert opened(app) == ["work", "work/deep"]
	assert shown_documents(app) == ["plan"]
	app.reload()
	app.wait_for_function("getActiveTab()?.name === 'plan'")
	assert opened(app) == ["work", "work/deep"]
	# closed again: closed after a reload too
	app.click('#file-tree-list li[data-folder="work"] > .tree-folder')
	app.reload()
	app.wait_for_function("getActiveTab()?.name === 'plan'")
	assert opened(app) == []
	assert json.loads(app.evaluate("localStorage.getItem('__layout__')"))["openedFolders"] == ["work/deep"]


def test_a_layout_from_before_keeps_the_folders_that_were_open(app):
	start(app, {"collapsedFolders": ["work/deep"]})
	assert opened(app) == ["home", "work"]
	layout = json.loads(app.evaluate("localStorage.getItem('__layout__')"))
	assert "collapsedFolders" not in layout
	assert sorted(layout["openedFolders"]) == sorted(["work", "home", "\u0001shared"])
