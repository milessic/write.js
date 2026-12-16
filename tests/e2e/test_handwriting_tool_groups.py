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
	assert app.locator("[data-hw-tool='ballpen']").is_visible()
	assert not app.evaluate(WRAPS)


def test_chain_options_first_then_tools_then_icons(app):
	# Options collapses first, Tools only when that isn't enough, then both are only icons
	# (the toolbar always has the image's button; at 90% of the theme's size; undo, redo and the clipboard are on the
	# bars at the bottom)
	for width, step in [(640, "tb-hw-options-group"), (560, "tb-hw-options-group,tb-hw-tools-group"),
			(340, "tb-hw-options-group,tb-hw-tools-group+tight"), (1400, "")]:
		app.set_viewport_size({"width": width, "height": 800})
		app.wait_for_function(f"({STEP})() === {step!r}")
		assert not app.evaluate(WRAPS)
	app.set_viewport_size({"width": 640, "height": 800})
	app.wait_for_function(f"({STEP})() === 'tb-hw-options-group'")
	# the tools stay in the row, the Options button where the options were
	assert app.locator("[data-hw-tool='ballpen']").is_visible()
	assert not app.locator("#tb-hw-tools-group").is_visible()
	assert app.locator("#tb-hw-options-group").is_visible()


def test_grouped_when_the_toolbar_would_break(app):
	app.set_viewport_size({"width": 420, "height": 800})
	app.wait_for_function(GROUPED)
	assert not app.evaluate(WRAPS)
	assert app.locator("#tb-hw-tools-group").is_visible()
	assert app.locator("#tb-hw-options-group").is_visible()
	assert not app.locator("[data-hw-tool='ballpen']").is_visible()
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
	assert app.locator("[data-hw-tool='ballpen']").is_visible()
	assert not app.locator("#tb-hw-tools-group").is_visible()
	assert app.evaluate("document.querySelector('.hw-tools').parentElement.classList.contains('toolbar-bar')")


def test_text_document_is_never_grouped(app):
	app.set_viewport_size({"width": 420, "height": 800})
	app.wait_for_function(GROUPED)
	app.evaluate("createNewDocument()")
	app.wait_for_function(f"!document.body.classList.contains('handwriting-focused') && !{GROUPED}")


# beside the editors (Settings > Handwriting > Toolbar beside the editors): Wide, the tools as small icons in 2
# columns; Narrow, one column; either way grouped when the column would be taller than the editors
OVERFLOWS = "handwritingToolbarOverflows()"
COLUMNS = "getComputedStyle(document.querySelector('#sub-bar .toolbar-bar')).gridTemplateColumns.split(' ').length"


@pytest.mark.parametrize("side", ["left", "right"])
def test_beside_the_editors_two_columns_of_small_icons(app, side):
	app.evaluate(f"setToolbarSide('{side}')")
	app.wait_for_function("document.getElementById('sub-bar').classList.contains('hw-side-wide')")
	assert app.evaluate("getComputedStyle(document.querySelector('#sub-bar .toolbar-bar')).display") == "grid"
	assert app.evaluate(COLUMNS) == 2
	assert not app.evaluate(GROUPED)
	assert not app.evaluate(OVERFLOWS)
	# every tool shown, two to a row, as a 14px icon
	tools = app.locator("#sub-bar .toolbar-bar .hw-tools [data-hw-tool]")
	assert tools.count() == 7
	assert all(tools.nth(i).is_visible() for i in range(tools.count()))
	pan, pen = (app.locator(f"#sub-bar [data-hw-tool='{t}']").bounding_box() for t in ("pan", "ballpen"))
	assert abs(pan["y"] - pen["y"]) < 1 and pen["x"] > pan["x"]
	assert app.evaluate("document.querySelector(\"#sub-bar [data-hw-tool='pan'] svg\").getBoundingClientRect().width") < 14
	# its menus open towards the editors, past the bar from either column, at their button's height
	bar = app.locator("#sub-bar .toolbar-bar").bounding_box()
	for select in ("#tb-hw-color", "#tb-hw-width"):
		app.click(f"{select} > .block-select-btn")
		menu, button = (app.locator(f"{select} > {part}").bounding_box() for part in (".block-select-menu", ".block-select-btn"))
		assert menu["x"] >= bar["x"] + bar["width"] - 1 if side == "left" else menu["x"] + menu["width"] <= bar["x"] + 1
		assert abs(menu["y"] - button["y"]) < 8
		app.click(f"{select} > .block-select-btn")


def test_beside_the_editors_grouped_when_too_tall(app):
	app.evaluate("setToolbarSide('left')")
	app.set_viewport_size({"width": 1400, "height": 450})
	app.wait_for_function(f"({STEP})() === 'tb-hw-options-group'")
	assert not app.evaluate(OVERFLOWS)
	# Options opens towards the editors, not over the documents
	app.click("#tb-hw-options-group > .block-select-btn")
	menu, bar = app.locator("#tb-hw-options-group > .block-select-menu").bounding_box(), app.locator("#sub-bar .toolbar-bar").bounding_box()
	assert menu["x"] >= bar["x"] + bar["width"] - 1
	app.set_viewport_size({"width": 1400, "height": 380})
	app.wait_for_function(f"({STEP})().startsWith('tb-hw-options-group,tb-hw-tools-group')")
	app.set_viewport_size({"width": 1400, "height": 900})
	app.wait_for_function(f"!{GROUPED}")


def test_beside_the_editors_narrow_is_one_column(app):
	app.evaluate("setToolbarSide('right'); setHandwritingSideBar('narrow')")
	assert app.evaluate("localStorage.getItem('__handwritingSideBar__')") == "narrow"
	assert app.evaluate("getComputedStyle(document.querySelector('#sub-bar .toolbar-bar')).flexDirection") == "column"
	pan, pen = (app.locator(f"#sub-bar [data-hw-tool='{t}']").bounding_box() for t in ("pan", "ballpen"))
	assert pen["y"] > pan["y"]
	# too short for the column: grouped, not wrapped into a second column past the bar
	app.set_viewport_size({"width": 1400, "height": 380})
	app.wait_for_function(GROUPED)
	assert not app.evaluate(OVERFLOWS)
	app.evaluate("setHandwritingSideBar('wide')")
	assert app.evaluate(COLUMNS) == 2


def test_beside_the_editors_keeps_the_opened_documents(app):
	app.evaluate("""() => {
		localStorage.setItem('__openedDocsMode__', JSON.stringify({ desktop: 'hamburger', handheld: 'hamburger' }));
		applyOpenedDocsMode();
		setToolbarSide('left');
	}""")
	button = app.locator("#sub-bar #tabs-tray-btn")
	assert button.is_visible()
	assert button.bounding_box()["y"] < app.locator("#sub-bar [data-hw-tool='pan']").bounding_box()["y"]
	button.click()
	assert app.locator("#tabs-tray .tabs .tab.handwriting-doc").is_visible()


def test_pencil_is_retired_but_its_strokes_still_draw(app):
	assert app.locator("[data-hw-tool='pencil']").count() == 0
	assert app.locator("#sub-bar [data-hw-tool='pencil']").count() == 0
	assert "pencil" not in app.evaluate("pickableHandwritingTools()")
	# B no longer picks it
	app.locator(".editor-pane.focused .hw-surface").click()
	app.keyboard.press("n")
	app.keyboard.press("b")
	assert app.evaluate("handwritingState.tool") == "ballpen"
	# an old pencil stroke: drawn, and its selection's brush shows its name
	app.evaluate("""() => {
		focusedPane.hw.doc.pages[0].strokes.push(strokeBounds({ t: 'pencil', c: 'ink', w: 1, p: [[40, 40, .5], [120, 60, .5]] }));
		commitHandwriting(focusedPane);
		drawHandwriting(focusedPane);
	}""")
	assert app.evaluate("focusedPane.hw.doc.pages[0].strokes.at(-1).t") == "pencil"
	# a saved Pencil as the tool in use comes back as the ballpen
	app.evaluate("""() => {
		localStorage.setItem(handwritingToolsKey, JSON.stringify({ tool: 'pencil', lastPen: 'pencil' }));
	}""")
	assert app.evaluate("loadHandwritingState().tool") == "ballpen"
	assert app.evaluate("loadHandwritingState().lastPen") == "ballpen"


# the bars at the editors' bottom left: the view's (pages | undo, redo | zoom), the clipboard's above it, a cascade
def test_undo_and_redo_between_the_pages_and_the_zoom(app):
	order = app.evaluate("""() => [...document.querySelectorAll('#hw-float-bar > [id]')].filter(el => el.offsetParent).map(el => el.id)""")
	assert order.index("tb-hw-undo") > order.index("tb-hw-lock")
	assert order.index("tb-hw-redo") == order.index("tb-hw-undo") + 1
	assert order.index("tb-hw-zoom-group") > order.index("tb-hw-redo")
	assert app.locator("#tb-hw-realign").count() == 0
	assert app.locator("#sub-bar #tb-hw-undo, #sub-bar #tb-hw-paste").count() == 0


def test_clipboard_bar_above_the_view_bar_on_the_left(app):
	clip, view = (app.locator(s).bounding_box() for s in ("#hw-clip-bar", "#hw-float-bar"))
	assert clip["y"] + clip["height"] <= view["y"]
	assert abs(clip["x"] - view["x"]) < 1
	assert clip["width"] < view["width"]
	# Paste always; Cut and Copy with a selection
	assert app.locator("#tb-hw-paste").is_visible()
	assert not app.locator("#tb-hw-copy").is_visible()
	box = app.locator(".editor-pane.focused .hw-surface").bounding_box()
	app.mouse.move(box["x"] + 300, box["y"] + 100)
	app.mouse.down()
	app.mouse.move(box["x"] + 400, box["y"] + 140, steps=4)
	app.mouse.up()
	app.click("#sub-bar [data-hw-tool='select-rect']")
	app.mouse.move(box["x"] + 280, box["y"] + 80)
	app.mouse.down()
	app.mouse.move(box["x"] + 420, box["y"] + 160, steps=4)
	app.mouse.up()
	assert app.locator("#tb-hw-cut").is_visible() and app.locator("#tb-hw-copy").is_visible()
	# the cascade stays at the bottom left, the clipboard's bar on top
	clip2, view2 = (app.locator(s).bounding_box() for s in ("#hw-clip-bar", "#hw-float-bar"))
	assert view2 == view and clip2["y"] + clip2["height"] <= view2["y"]


# Floating toolbar (its right-click menu): over a handwriting document, a card over the canvas; a text document
# keeps it docked
FLOATING = "getComputedStyle(document.getElementById('sub-bar')).position === 'absolute'"


def test_toolbar_floats_over_handwriting_by_default(app):
	assert app.evaluate("document.body.classList.contains('toolbar-floating')")
	assert app.evaluate(FLOATING)
	bar, editors = (app.locator(s).bounding_box() for s in ("#sub-bar .toolbar-bar", "#editor-grid"))
	assert editors["y"] <= bar["y"]  # the canvas goes under it
	# docked again from its right-click menu, and back
	app.click("#toolbar-grip", button="right")
	app.click("#context-menu >> text=Dock toolbar beside handwriting")
	assert not app.evaluate(FLOATING)
	assert app.evaluate("JSON.parse(localStorage.getItem('__layout__')).toolbarFloating") is False
	editors = app.locator("#editor-grid").bounding_box()
	assert editors["y"] >= app.locator("#sub-bar .toolbar-bar").bounding_box()["y"] + 20
	app.click("#toolbar-grip", button="right")
	app.click("#context-menu >> text=Float toolbar over handwriting")
	assert app.evaluate(FLOATING)


def test_floating_toolbar_on_the_left_stays_above_the_bottom_bars(app):
	app.evaluate("setToolbarSide('left')")
	app.set_viewport_size({"width": 1400, "height": 480})
	app.wait_for_function(f"!{OVERFLOWS}")
	assert app.evaluate(FLOATING)
	bar, stack = (app.locator(s).bounding_box() for s in ("#sub-bar .toolbar-bar", "#hw-float-stack"))
	assert bar["y"] + bar["height"] <= stack["y"] + 1


def test_text_document_toolbar_is_not_floating(app):
	app.evaluate("createNewDocument()")
	app.wait_for_function("!document.body.classList.contains('handwriting-focused')")
	assert not app.evaluate(FLOATING)
