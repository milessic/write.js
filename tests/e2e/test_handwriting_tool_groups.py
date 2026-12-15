"""
A handwriting document's toolbar: when its tools would break it into 2 rows, the drawing tools and shapes go into a
Tools dropdown, the brush, color, width and paper into an Options one; with room again they are back in the row.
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
	}""")
	page.reload()
	page.evaluate("createNewHandwritingDocument()")
	page.fill("#hw-new-title", "board")
	page.click("#hw-new-create")
	page.wait_for_function("document.body.classList.contains('handwriting-focused')")
	yield page
	assert page.errors == []
	context.close()


GROUPED = "document.getElementById('sub-bar').classList.contains('hw-grouped')"
STEP = """() => [...document.querySelectorAll('.hw-collapsed')].map(e => e.id).sort().join(',')
	+ (document.getElementById('sub-bar').classList.contains('hw-grouped-tight') ? '+tight' : '')"""
WRAPS = "handwritingToolbarWraps()"


def test_in_a_row_when_they_fit(app):
	assert not app.evaluate(GROUPED)
	assert not app.locator("#tb-hw-tools-group").is_visible()
	assert app.locator("[data-hw-tool='pencil']").is_visible()
	assert not app.evaluate(WRAPS)


def test_chain_options_first_then_tools_then_icons(app):
	# Options collapses first, Tools only when that isn't enough, then both are only icons
	# (the toolbar always has Paste and the image's button; at 90% of the theme's size)
	for width, step in [(770, "tb-hw-options-group"), (700, "tb-hw-options-group,tb-hw-tools-group"),
			(420, "tb-hw-options-group,tb-hw-tools-group+tight"), (1400, "")]:
		app.set_viewport_size({"width": width, "height": 800})
		app.wait_for_function(f"({STEP})() === {step!r}")
		assert not app.evaluate(WRAPS)
	app.set_viewport_size({"width": 770, "height": 800})
	app.wait_for_function(f"({STEP})() === 'tb-hw-options-group'")
	# the tools stay in the row, the Options button where the options were
	assert app.locator("[data-hw-tool='pencil']").is_visible()
	assert not app.locator("#tb-hw-tools-group").is_visible()
	assert app.locator("#tb-hw-options-group").is_visible()


def test_grouped_when_the_toolbar_would_break(app):
	app.set_viewport_size({"width": 420, "height": 800})
	app.wait_for_function(GROUPED)
	assert not app.evaluate(WRAPS)
	assert app.locator("#tb-hw-tools-group").is_visible()
	assert app.locator("#tb-hw-options-group").is_visible()
	assert not app.locator("[data-hw-tool='pencil']").is_visible()
	# a tool from Tools: picked, Tools closes and shows its icon
	app.click("#tb-hw-tools-group > .block-select-btn")
	app.click("#tb-hw-tools-group [data-hw-tool='marker']")
	assert app.evaluate("handwritingState.tool") == "marker"
	assert not app.locator("#tb-hw-tools-group > .block-select-menu").is_visible()
	assert app.locator("#tb-hw-tools-icon svg").count() == 1
	# a width from Options
	app.click("#tb-hw-options-group > .block-select-btn")
	app.click("#tb-hw-width > .block-select-btn")
	app.click("[data-hw-width='L']")
	assert app.evaluate("handwritingState.widths.marker") == "L"
	# with room again, back in the row
	app.set_viewport_size({"width": 1400, "height": 900})
	app.wait_for_function(f"!{GROUPED}")
	assert app.locator("[data-hw-tool='pencil']").is_visible()
	assert not app.locator("#tb-hw-tools-group").is_visible()
	assert app.evaluate("document.querySelector('.hw-tools').parentElement.classList.contains('toolbar-bar')")


def test_text_document_is_never_grouped(app):
	app.set_viewport_size({"width": 420, "height": 800})
	app.wait_for_function(GROUPED)
	app.evaluate("createNewDocument()")
	app.wait_for_function(f"!document.body.classList.contains('handwriting-focused') && !{GROUPED}")
