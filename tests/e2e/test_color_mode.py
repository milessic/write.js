"""
Settings > Theme > Light mode: Auto follows the device's light/dark mode, Light and Dark force one whatever the device
is set to (colormode.js). This device only, kept across reloads.
"""
import pytest

pytest.importorskip("playwright")


def _page_background(page):
	return page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--page').trim()")


def _scheme(page):
	return page.evaluate("getComputedStyle(document.documentElement).colorScheme")


@pytest.fixture(params=["light", "dark"])
def app(request, browser, server):
	# the device in light, then in dark mode
	context = browser.new_context(viewport={"width": 1400, "height": 900}, color_scheme=request.param)
	page = context.new_page()
	page.errors = []
	page.on("pageerror", lambda e: page.errors.append(str(e)))
	page.goto(server)
	page.evaluate("""() => {
		localStorage.clear();
		localStorage.setItem("__userConsent__", "1");
	}""")
	page.reload()
	page.device = request.param
	yield page
	assert page.errors == []
	context.close()


def _choose(page, mode):
	page.evaluate("createSettingsModal()")
	page.select_option("#setting-color-mode", mode)


def test_auto_follows_the_device(app):
	assert app.evaluate("WriteColorMode.get()") == "auto"
	assert _scheme(app) == app.device


@pytest.mark.parametrize("mode", ["light", "dark"])
def test_forced_mode_whatever_the_device(app, mode):
	_choose(app, mode)
	assert _scheme(app) == mode
	assert app.evaluate("document.documentElement.dataset.colorMode") == mode
	forced = _page_background(app)
	# kept across a reload, before the app's scripts
	app.reload()
	assert _scheme(app) == mode
	assert _page_background(app) == forced
	_choose(app, "auto")
	assert _scheme(app) == app.device


def test_dropdown_lists_auto_light_dark(app):
	app.evaluate("createSettingsModal()")
	options = app.eval_on_selector_all("#setting-color-mode option", "els => els.map(e => [e.value, e.textContent])")
	assert options == [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]]
	assert app.eval_on_selector("#setting-color-mode", "el => el.value") == "auto"
