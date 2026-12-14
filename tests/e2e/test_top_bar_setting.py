"""
Settings > Editor > Top navigation bar, off by default: no name field, Save and the menu at the formatting toolbar's end,
the word count in the bottom right corner as in focus mode. On, the top bar is as it was. Either way a document is
renamed from its right-click menu (in Documents, on its tab) with Rename.
"""
import pytest

pytest.importorskip("playwright")


def _open(browser, server, top_bar=None):
	context = browser.new_context(viewport={"width": 1400, "height": 900})
	page = context.new_page()
	page.errors = []
	page.on("pageerror", lambda e: page.errors.append(str(e)))
	page.goto(server)
	page.evaluate("""(topBar) => {
		localStorage.clear();
		localStorage.setItem("__userConsent__", "1");
		if ( topBar !== null ) { localStorage.setItem("__topBar__", topBar) }
		storageSet("__doc__plan", "<div>one two three</div>");
		localStorage.setItem("__lastOpened__", "plan");
	}""", top_bar)
	page.reload()
	page.wait_for_function("getActiveTab()?.name === 'plan'")
	return page


@pytest.fixture
def app(browser, server):
	page = _open(browser, server)
	yield page
	assert page.errors == []
	page.context.close()


@pytest.fixture
def app_with_top_bar(browser, server):
	page = _open(browser, server, "1")
	yield page
	assert page.errors == []
	page.context.close()


def test_no_top_bar_by_default(app):
	assert not app.locator(".topbar").is_visible()
	assert not app.locator("#doc-name").is_visible()
	# Save and the menu are on the toolbar
	assert app.evaluate("document.getElementById('save-btn').closest('#toolbar-end') !== null")
	assert app.evaluate("document.getElementById('hamburger-menu').closest('#toolbar-end') !== null")
	app.click("#hamburger-button")
	assert app.locator("#menu").is_visible()
	assert app.locator("#settings-btn").is_visible()
	# the word count as in focus mode
	assert app.locator("#focus-word-counter").is_visible()
	assert app.locator("#focus-word-counter").inner_text() == "3 words"


def test_save_from_the_toolbar(app):
	app.click("#editor")
	app.keyboard.press("End")
	app.keyboard.type(" four")
	app.click("#save-btn")
	assert "four" in app.evaluate("docGet('plan')")


def test_untitled_document_is_named_on_save(app):
	app.evaluate("createNewDocument()")
	app.click("#editor")
	app.keyboard.type("fresh")
	app.once("dialog", lambda d: d.accept("Fresh doc"))
	app.click("#save-btn")
	assert "fresh" in app.evaluate("docGet('Fresh doc')")
	assert app.evaluate("getActiveTab().name") == "Fresh doc"


def test_formatting_tools_off_keeps_save_and_menu(app):
	app.evaluate("localStorage.setItem('__formattingBar__', '0'); applyFormattingBarSetting()")
	assert app.locator("#save-btn").is_visible()
	assert app.locator("#hamburger-button").is_visible()
	assert not app.locator("#tb-btn-bold").is_visible()


def test_top_bar_setting_shows_it_again(app_with_top_bar):
	app = app_with_top_bar
	assert app.locator(".topbar").is_visible()
	assert app.locator("#doc-name").is_visible()
	assert app.evaluate("document.getElementById('save-btn').closest('.topbar') !== null")
	assert app.evaluate("document.getElementById('hamburger-menu').closest('.topbar') !== null")
	assert not app.locator("#focus-word-counter").is_visible()


def test_turning_the_setting_on_and_off(app):
	app.click("#hamburger-button")
	app.click("#settings-btn")
	app.check("#setting-top-bar")
	assert app.locator(".topbar").is_visible()
	assert app.evaluate("localStorage.getItem('__topBar__')") == "1"
	app.uncheck("#setting-top-bar")
	assert not app.locator(".topbar").is_visible()


def _rename(app, target, name):
	app.once("dialog", lambda d: d.accept(name))
	app.click(target, button="right")
	app.click("#context-menu >> text=Rename")


@pytest.mark.parametrize("fixture", ["app", "app_with_top_bar"])
def test_rename_from_the_tree(fixture, request):
	app = request.getfixturevalue(fixture)
	app.evaluate("showFileTree()")
	_rename(app, ".tree-document[data-name='plan']", "Plan B")
	assert app.evaluate("docGet('plan')") is None
	assert "one two three" in app.evaluate("docGet('Plan B')")
	assert app.evaluate("getActiveTab().name") == "Plan B"
	assert app.evaluate("getActiveTab().savedName") == "Plan B"
	assert app.evaluate("documentNameObject.value") == "Plan B"
	assert app.locator(".tree-document[data-name='Plan B']").count() == 1


@pytest.mark.parametrize("fixture", ["app", "app_with_top_bar"])
def test_rename_from_the_tab(fixture, request):
	app = request.getfixturevalue(fixture)
	_rename(app, "#tabs .tab", "Renamed")
	assert "one two three" in app.evaluate("docGet('Renamed')")
	assert app.evaluate("getActiveTab().dirty") is False
	assert "Renamed" in app.locator("#tabs .tab").first.inner_text()


def test_rename_to_an_existing_name_is_refused(app):
	app.evaluate("storageSet('__doc__other', '<div>x</div>'); refreshFileTree()")
	_rename(app, "#tabs .tab", "other")
	assert "one two three" in app.evaluate("docGet('plan')")
	assert app.evaluate("docGet('other')") == "<div>x</div>"


# Settings > Editor > Opened documents mode: Tabs or Hamburger, for desktop and handheld screens

def _set_mode(app, desktop, handheld):
	app.evaluate("""([desktop, handheld]) => {
		localStorage.setItem("__openedDocsMode__", JSON.stringify({ desktop, handheld }));
		applyOpenedDocsMode();
	}""", [desktop, handheld])


def test_tabs_by_default(app):
	assert app.locator("#tabs .tab").first.is_visible()
	assert not app.locator("#tabs-tray-btn").is_visible()


def test_hamburger_tray_on_desktop(app):
	app.evaluate("storageSet('__doc__other', '<div>x</div>'); openDocumentInTab('other')")
	_set_mode(app, "hamburger", "tabs")
	assert not app.locator("#tabs .tab").first.is_visible()
	# the tab bar is gone, the button is on the formatting toolbar
	assert not app.locator("#tab-bar").is_visible()
	assert app.evaluate("document.getElementById('tabs-tray-btn').closest('#sub-bar') !== null")
	assert app.locator("#tabs-tray-label").inner_text() == "other"
	app.click("#tabs-tray-btn")
	assert app.locator("#tabs").is_visible()
	assert app.locator("#tabs .tab").count() == 2
	app.click("#tabs .tab >> text=plan")
	assert app.evaluate("getActiveTab().name") == "plan"
	assert not app.locator("#tabs").is_visible()
	assert app.locator("#tabs-tray-label").inner_text() == "plan"
	# Esc and a click elsewhere close it too
	app.click("#tabs-tray-btn")
	app.keyboard.press("Escape")
	assert not app.locator("#tabs").is_visible()
	app.click("#tabs-tray-btn")
	app.click("#editor")
	assert not app.locator("#tabs").is_visible()


def test_rename_from_the_tray(app):
	_set_mode(app, "hamburger", "hamburger")
	app.click("#tabs-tray-btn")
	_rename(app, "#tabs .tab", "From tray")
	assert "one two three" in app.evaluate("docGet('From tray')")
	assert app.locator("#tabs-tray-label").inner_text() == "From tray"


def test_mode_follows_the_screen_width(app):
	_set_mode(app, "tabs", "hamburger")
	assert not app.locator("#tabs-tray-btn").is_visible()
	app.set_viewport_size({"width": 600, "height": 900})
	app.wait_for_function("document.body.classList.contains('tabs-hamburger')")
	assert app.locator("#tabs-tray-btn").is_visible()
	app.set_viewport_size({"width": 1400, "height": 900})
	app.wait_for_function("!document.body.classList.contains('tabs-hamburger')")


def test_mode_set_in_settings(app):
	app.click("#hamburger-button")
	app.click("#settings-btn")
	app.check("input[name='setting-opened-docs-desktop'][value='hamburger']")
	assert app.evaluate("JSON.parse(localStorage.getItem('__openedDocsMode__'))") == {"desktop": "hamburger", "handheld": "tabs"}
	assert app.evaluate("document.body.classList.contains('tabs-hamburger')")


def test_tray_stays_with_the_formatting_tools_off(app_with_top_bar):
	app = app_with_top_bar
	app.evaluate("localStorage.setItem('__formattingBar__', '0'); applyFormattingBarSetting()")
	assert not app.locator("#sub-bar").is_visible()
	_set_mode(app, "hamburger", "hamburger")
	assert app.locator("#tabs-tray-btn").is_visible()
	assert not app.locator("#tb-btn-bold").is_visible()
	_set_mode(app, "tabs", "tabs")
	assert app.locator("#tab-bar").is_visible()
	assert app.evaluate("document.getElementById('tabs').closest('#tab-bar') !== null")
	assert not app.locator("#sub-bar").is_visible()


def test_switch_from_the_toolbar_menu(app):
	app.click("#toolbar-grip", button="right")
	app.click("#context-menu >> text=Switch to Hamburger")
	assert app.evaluate("document.body.classList.contains('tabs-hamburger')")
	assert app.evaluate("JSON.parse(localStorage.getItem('__openedDocsMode__')).desktop") == "hamburger"
	app.click("#tabs-tray-btn", button="right")
	app.click("#context-menu >> text=Switch to Tabs")
	assert not app.evaluate("document.body.classList.contains('tabs-hamburger')")
	assert app.locator("#tab-bar").is_visible()


def test_switch_from_the_tabs_menu(app):
	app.click("#tab-grip", button="right")
	app.click("#context-menu >> text=Switch to Hamburger")
	assert app.evaluate("document.body.classList.contains('tabs-hamburger')")
