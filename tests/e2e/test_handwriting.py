"""
Handwriting documents (handwriting.js): {"type": "handwriting"} in the metadata, the strokes as JSON in one hidden div.
The toolbar shows the drawing tools (ballpen, marker, highlighter, eraser, color, width, undo, redo) in place of
the text ones; a pen's pressure is kept per point; the canvas fills the editor and grows with what was drawn.
"""
import json

import pytest

from tests.e2e.test_doc_title import app, stored, stored_meta  # noqa: F401

pytest.importorskip("playwright")

SURFACE = ".editor-pane.focused .hw-surface"


def new_handwriting(page, name="sketch", size="infinite", orientation=None, pattern=None, margin=None):
	# the paper is asked for every time
	page.click("#hamburger-button")
	page.click("#new-handwriting-btn")
	page.check(f'.hw-new-paper input[name="hw-size"][value="{size}"]')
	if orientation:
		page.check(f'.hw-new-paper input[name="hw-orientation"][value="{orientation}"]')
	if pattern:
		page.check(f'.hw-new-paper input[name="hw-pattern"][value="{pattern}"]')
	if margin:
		page.check(f'.hw-new-paper input[name="hw-margin"][value="{margin}"]')
	# the title: the document is created (saved) under it
	page.fill("#hw-new-title", name)
	page.click("#hw-new-create")
	page.wait_for_selector(SURFACE)
	page.wait_for_function("(name) => getActiveTab()?.savedName === name", arg=name)


def strokes(page):
	# (the drawing is written into the editor a moment after the pen rests: now)
	return page.evaluate("flushHandwriting(), readStrokes(focusedPane.editor)")


def written(page):
	# the drawing written into the editor and autosaved, as it is once the pen has rested
	page.wait_for_function("panes.every(p => !p.hw?.unwritten && !p.hw?.autosaveDue)")


def decoded(page, html):
	# what a stored document's data-handwriting holds, read as the app reads it (compressed, points as strings)
	return page.evaluate("""(html) => {
		const box = document.createElement('div');
		box.innerHTML = html;
		return parseHandwritingData(box.querySelector('[data-handwriting]').dataset.handwriting);
	}""", html)


def stored_strokes(page, name="sketch"):
	return [stroke for p in stored_data(page, name)["pages"] for stroke in p["strokes"]]


def mouse_stroke(page, points):
	box = page.locator(SURFACE).bounding_box()
	page.mouse.move(box["x"] + points[0][0], box["y"] + points[0][1])
	page.mouse.down()
	for x, y in points[1:]:
		page.mouse.move(box["x"] + x, box["y"] + y, steps=4)
	page.mouse.up()


def pen_stroke(page, points, button_eraser=False):
	# points: [x, y, pressure] in the surface
	page.evaluate("""([points, eraser]) => {
		const surface = document.querySelector('.editor-pane.focused .hw-surface');
		const rect = surface.getBoundingClientRect();
		const event = (type, [x, y, pressure]) => surface.dispatchEvent(new PointerEvent(type, {
			bubbles: true, cancelable: true, pointerId: 7, pointerType: 'pen', isPrimary: true,
			clientX: rect.left + x, clientY: rect.top + y, pressure, button: type === 'pointermove' ? -1 : 0,
			buttons: type === 'pointerup' ? 0 : (eraser ? 32 : 1),
		}));
		event('pointerdown', points[0]);
		points.slice(1).forEach(p => event('pointermove', p));
		event('pointerup', points.at(-1));
	}""", [points, button_eraser])


def test_created_from_the_menu_with_its_own_toolbar(app):
	new_handwriting(app)
	assert stored_meta(app, "sketch")["type"] == "handwriting"
	assert stored_strokes(app) == []
	assert app.locator('[data-hw-tool="ballpen"]').is_visible()
	assert app.locator("#tb-hw-color").is_visible()
	assert not app.locator("#tb-btn-bold").is_visible()
	assert not app.locator("#tb-block-select").is_visible()
	assert not app.locator(".editor-pane.focused .editor").is_visible()
	# a text document gets the text tools back
	app.evaluate("openDocumentInTab('plan')")
	assert app.locator("#tb-btn-bold").is_visible()
	assert not app.locator('[data-hw-tool="ballpen"]').is_visible()
	assert app.locator(".hw-surface").count() == 0
	assert "plan text" in app.evaluate("document.getElementById('editor').innerHTML")
	assert app.locator("#tabs .tab.handwriting-doc").count() == 1
	assert app.locator('.tree-document.handwriting-doc[data-name="sketch"]').count() == 1


def test_each_tool_with_its_color_width_and_pressure(app):
	new_handwriting(app)
	app.click('[data-hw-tool="ballpen"]')
	mouse_stroke(app, [(40, 40), (120, 60)])
	pen_stroke(app, [[40, 100, 0.2], [80, 110, 0.6], [140, 120, 0.95]])
	app.click('[data-hw-tool="marker"]')
	app.click("#tb-hw-color .block-select-btn")
	app.click('#tb-hw-swatches [data-hw-color="#d32f2f"]')
	app.click("#tb-hw-width .block-select-btn")
	app.click('[data-hw-width="L"]')
	mouse_stroke(app, [(40, 160), (160, 170)])
	app.click('[data-hw-tool="highlighter"]')
	mouse_stroke(app, [(40, 200), (160, 200)])
	drawn = strokes(app)
	assert [s["t"] for s in drawn] == ["ballpen", "ballpen", "marker", "highlighter"]
	assert all(p[2] == 0.5 for p in drawn[0]["p"])
	assert [p[2] for p in drawn[1]["p"]] == [0.2, 0.6, 0.95]
	assert drawn[0]["c"] == "ink" and drawn[0]["w"] == 1
	assert drawn[2]["c"] == "#d32f2f" and drawn[2]["w"] == 1.8
	assert drawn[3]["c"] == "#ffeb3b"
	# each tool keeps its own color and width, also after a reload
	app.click("#save-btn")
	app.reload()
	app.wait_for_selector(SURFACE)
	assert len(strokes(app)) == 4
	app.click('[data-hw-tool="marker"]')
	assert app.locator("#tb-hw-width-label").text_content() == "L"
	app.click('[data-hw-tool="ballpen"]')
	assert app.locator("#tb-hw-width-label").text_content() == "M"


def test_eraser_undo_and_redo(app):
	new_handwriting(app)
	app.click('[data-hw-tool="ballpen"]')
	mouse_stroke(app, [(40, 40), (200, 40)])
	mouse_stroke(app, [(40, 120), (200, 120)])
	app.click('[data-hw-tool="eraser"]')
	mouse_stroke(app, [(100, 20), (100, 60)])
	assert [s["p"][0][1] for s in strokes(app)] == [120]
	app.click("#tb-hw-undo")
	assert len(strokes(app)) == 2
	app.click("#tb-hw-redo")
	assert len(strokes(app)) == 1
	app.locator(SURFACE).focus()
	app.keyboard.press("Control+z")
	assert len(strokes(app)) == 2
	app.keyboard.press("Control+Shift+z")
	assert len(strokes(app)) == 1
	# a pen's eraser button erases with any tool
	app.click('[data-hw-tool="marker"]')
	pen_stroke(app, [[100, 100, 0.5], [100, 140, 0.5]], button_eraser=True)
	assert strokes(app) == []
	app.click("#save-btn")
	assert stored_strokes(app) == []


def test_canvas_fills_the_editor_and_grows_with_the_drawing(app):
	new_handwriting(app)
	size = lambda: app.evaluate("""() => {
		const s = document.querySelector('.editor-pane.focused .hw-surface');
		const scroll = document.querySelector('.editor-pane.focused .pane-scroll');
		return { w: s.offsetWidth, h: s.offsetHeight, sw: scroll.clientWidth, sh: scroll.clientHeight, scroll: scroll.scrollHeight };
	}""")
	empty = size()
	assert empty["w"] >= empty["sw"] - 2 and empty["h"] >= empty["sh"] - 120
	assert empty["scroll"] <= empty["sh"] + 1
	# a stroke near the bottom (right of the floating pages / zoom bar): room to draw further down, but not to the right
	mouse_stroke(app, [(470, empty["h"] - 20), (500, empty["h"] - 10)])
	grown = size()
	assert grown["h"] > empty["h"] + empty["sh"] / 3
	assert grown["w"] == empty["w"]
	assert grown["scroll"] > grown["sh"]
	app.click("#tb-hw-undo")
	assert size()["h"] == empty["h"]


def test_strokes_far_away_are_drawn_when_scrolled_to(app):
	new_handwriting(app)
	app.evaluate("""() => {
		const pane = focusedPane;
		pane.hw.doc.pages[0].strokes.push(strokeBounds({ t: 'marker', c: '#000000', w: 1, p: [[50, 3000, .5], [300, 3000, .5]] }));
		commitHandwriting(pane);
		pane.el.querySelector('.pane-scroll').scrollTop = 2800;
	}""")
	app.wait_for_timeout(50)
	inked = app.evaluate("""() => {
		const hw = focusedPane.hw;
		const data = hw.base.getContext('2d').getImageData(0, 0, hw.base.width, hw.base.height).data;
		for ( let i = 3; i < data.length; i += 4 ) { if ( data[i] ) { return true } }
		return false;
	}""")
	assert inked
	assert app.evaluate("focusedPane.hw.view.y") > 2000


def stored_data(page, name="sketch"):
	written(page)
	return decoded(page, stored(page, name))


def page_box(page, index):
	return page.evaluate("""(i) => {
		const hw = focusedPane.hw, s = hw.surface.getBoundingClientRect(), p = hw.doc.pages[i];
		return { x: s.x + p.x, y: s.y + p.y, scale: p.scale };
	}""", index)


def open_pages(page):
	page.evaluate("setTocSide('tree'); openTableOfContents()")
	page.wait_for_selector("#file-tree .hw-page-row")


def test_the_paper_is_asked_for_and_remembered(app):
	new_handwriting(app, size="A5", orientation="landscape", pattern="grid")
	data = stored_data(app)
	assert data["paper"] == {"size": "A5", "orientation": "landscape", "pattern": "grid", "color": "theme", "margin": "none", "marginSides": "all", "marginColor": "#e57373"}
	assert len(data["pages"]) == 1 and "strokes" not in data
	assert app.locator(".hw-page").count() == 1
	# landscape A5: wider than high
	box = app.locator(".hw-page").bounding_box()
	assert box["width"] > box["height"]
	# the next one starts from the last choice
	app.click("#hamburger-button")
	app.click("#new-handwriting-btn")
	assert app.locator('.hw-new-paper input[name="hw-size"][value="A5"]').is_checked()
	assert app.locator('.hw-new-paper input[name="hw-pattern"][value="grid"]').is_checked()
	app.check('.hw-new-paper input[name="hw-size"][value="infinite"]')
	assert app.locator("#hw-new-orientation input").first.is_disabled()
	app.click("#hw-new-cancel")
	assert app.locator(".modal-container").count() == 0


def test_strokes_go_on_the_page_drawn_on_in_its_own_px(app):
	new_handwriting(app, size="A4")
	app.click("#tb-hw-add-page")
	assert app.evaluate("focusedPane.hw.doc.pages.length") == 2
	app.evaluate("goToPage(1)")
	second = page_box(app, 1)
	app.click('[data-hw-tool="ballpen"]')
	start = (second["x"] + 50, second["y"] + 60)
	app.mouse.move(*start)
	app.mouse.down()
	app.mouse.move(start[0] + 100, start[1], steps=4)
	app.mouse.up()
	app.click("#save-btn")
	pages = stored_data(app)["pages"]
	assert pages[0]["strokes"] == []
	first_point = pages[1]["strokes"][0]["p"][0]
	assert abs(first_point[0] - 50 / second["scale"]) < 1.5 and abs(first_point[1] - 60 / second["scale"]) < 1.5


def test_pages_in_the_side_bar(app):
	new_handwriting(app, size="A6")
	open_pages(app)
	assert app.locator("#toc-tab").text_content() == "Pages"
	assert app.locator("#file-tree .hw-page-row").count() == 1
	assert app.locator("#file-tree .hw-page-row .hw-thumb").count() == 1
	app.click("#file-tree .hw-add-page")
	app.wait_for_function("focusedPane.hw.doc.pages.length === 2 && document.querySelectorAll('#file-tree .hw-page-row').length === 2")
	app.click("#file-tree .hw-add-page")
	app.wait_for_function("focusedPane.hw.doc.pages.length === 3 && document.querySelectorAll('#file-tree .hw-page-row').length === 3")
	ids = app.evaluate("focusedPane.hw.doc.pages.map(p => p.id)")
	# a stroke on the first page, then cloned
	first = page_box(app, 0)
	app.evaluate("goToPage(0)")
	first = page_box(app, 0)
	app.mouse.move(first["x"] + 30, first["y"] + 30)
	app.mouse.down()
	app.mouse.move(first["x"] + 90, first["y"] + 40, steps=3)
	app.mouse.up()
	app.locator("#file-tree .hw-page-row").nth(0).click(button="right")
	app.locator("#context-menu button", has_text="Clone page").click()
	pages = app.evaluate("focusedPane.hw.doc.pages.map(p => ({id: p.id, n: p.strokes.length}))")
	assert len(pages) == 4 and pages[1]["n"] == 1 and pages[1]["id"] not in ids
	# moved down, deleted, and the deletion undone
	app.locator("#file-tree .hw-page-row").nth(0).click(button="right")
	app.locator("#context-menu button", has_text="Move down").click()
	assert app.evaluate("focusedPane.hw.doc.pages[1].id") == ids[0]
	app.locator("#file-tree .hw-page-row").nth(3).click(button="right")
	app.locator("#context-menu button", has_text="Delete page").click()
	assert app.locator("#file-tree .hw-page-row").count() == 3
	app.click("#tb-hw-undo")
	assert app.locator("#file-tree .hw-page-row").count() == 4
	# dragged to the top
	order = app.evaluate("focusedPane.hw.doc.pages.map(p => p.id)")
	app.locator("#file-tree .hw-page-row").nth(2).drag_to(app.locator("#file-tree .hw-page-row").nth(0), target_position={"x": 20, "y": 5})
	assert app.evaluate("focusedPane.hw.doc.pages.map(p => p.id)") == [order[2], order[0], order[1], order[3]]
	app.click("#save-btn")
	assert [p["id"] for p in stored_data(app)["pages"]] == [order[2], order[0], order[1], order[3]]
	# a text document: its contents again
	app.evaluate("openDocumentInTab('plan')")
	app.wait_for_timeout(50)
	assert app.locator("#toc-tab").text_content() == "Contents"
	assert app.locator("#file-tree .hw-page-row").count() == 0


def test_background_and_paper_color_from_the_toolbar(app):
	new_handwriting(app, pattern="blank")
	app.click("#tb-hw-paper .block-select-btn")
	app.click('#tb-hw-paper [data-hw-pattern="dots"]')
	# the menu stays open for the color
	app.click('#tb-hw-paper [data-paper-color="#fff8c5"]')
	app.click("#save-btn")
	assert stored_data(app)["paper"]["pattern"] == "dots"
	assert stored_data(app)["paper"]["color"] == "#fff8c5"
	assert app.evaluate("getComputedStyle(focusedPane.hw.surface).backgroundColor") == "rgb(255, 248, 197)"
	# the dots are drawn
	assert app.evaluate("""() => {
		const c = focusedPane.hw.base, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
		for ( let i = 3; i < d.length; i += 4 ) { if ( d[i] ) { return true } }
		return false;
	}""")
	# an Infinite document: its size can change, orientation and margins are for pages of a size
	assert app.locator('#tb-hw-paper [data-hw-size="infinite"]').get_attribute("aria-checked") == "true"
	assert not app.locator("#tb-hw-paper .hw-sheet-options").is_visible()
	app.click("#tb-hw-undo")
	app.click("#tb-hw-undo")
	assert app.evaluate("focusedPane.hw.doc.paper.pattern") == "blank"


def test_one_page_at_a_time(app):
	app.evaluate("localStorage.setItem('__handwritingPageView__', 'single')")
	new_handwriting(app, size="Letter")
	app.click("#tb-hw-add-page")
	app.click("#tb-hw-add-page")
	assert app.locator(".hw-page").count() == 1
	assert app.locator("#tb-hw-page-label").text_content() == "3 / 3"
	app.click("#tb-hw-prev")
	assert app.locator("#tb-hw-page-label").text_content() == "2 / 3"
	assert app.locator(".hw-page").get_attribute("data-page-id") == app.evaluate("focusedPane.hw.doc.pages[1].id")
	# and back to stacked from the settings
	app.click("#hamburger-button")
	app.click("#settings-btn")
	app.check('input[name="setting-hw-page-view"][value="stacked"]')
	assert app.locator(".hw-page").count() == 3


# the title of a new document
def open_new_dialog(page):
	page.click("#hamburger-button")
	page.click("#new-handwriting-btn")
	page.wait_for_selector("#hw-new-title")


def test_created_under_its_title_or_as_untitled_page(app):
	open_new_dialog(app)
	assert app.evaluate("document.activeElement.id") == "hw-new-title"
	assert app.get_attribute("#hw-new-title", "placeholder") == "Untitled-Page(1)"
	app.click("#hw-new-create")
	app.wait_for_function("getActiveTab()?.savedName === 'Untitled-Page(1)'")
	assert stored_meta(app, "Untitled-Page(1)")["type"] == "handwriting"
	assert app.input_value("#doc-name") == "Untitled-Page(1)"
	assert not app.evaluate("getActiveTab().dirty")
	# the next one gets the next number
	open_new_dialog(app)
	app.click("#hw-new-create")
	app.wait_for_function("getActiveTab()?.savedName === 'Untitled-Page(2)'")
	# a title taken by another document: asked again
	open_new_dialog(app)
	app.fill("#hw-new-title", "plan")
	app.click("#hw-new-create")
	assert app.locator("#hw-new-error").is_visible()
	assert "plan" in app.text_content("#hw-new-error")
	app.fill("#hw-new-title", "  Notes  ")
	assert not app.locator("#hw-new-error").is_visible()
	app.click("#hw-new-create")
	app.wait_for_function("getActiveTab()?.savedName === 'Notes'")
	assert stored(app, "plan").count("plan text") == 1


def test_created_in_a_folder(app):
	app.evaluate("""() => { const store = readFolders(); store.folders.push('Work'); writeFolders(store) }""")
	app.evaluate("createNewHandwritingDocument('Work')")
	app.fill("#hw-new-title", "board")
	app.click("#hw-new-create")
	app.wait_for_function("getActiveTab()?.savedName === 'board'")
	assert app.evaluate("folderOfDocument('board')") == "Work"


# autosave
def test_autosave_keeps_every_change(app):
	app.evaluate("autosaveEnabled = 1")
	new_handwriting(app)
	mouse_stroke(app, [(40, 40), (120, 60)])
	assert len(stored_strokes(app)) == 1
	assert not app.evaluate("getActiveTab().dirty")
	# undo and redo are saved too
	app.click("#tb-hw-undo")
	assert stored_strokes(app) == []
	app.click("#tb-hw-redo")
	assert len(stored_strokes(app)) == 1
	# the eraser
	app.click('[data-hw-tool="eraser"]')
	mouse_stroke(app, [(30, 50), (130, 50)])
	assert stored_strokes(app) == []
	app.click('[data-hw-tool="ballpen"]')
	# after another document was in the pane and back
	app.evaluate("openDocumentInTab('plan')")
	app.evaluate("openDocumentInTab('sketch')")
	app.wait_for_selector(SURFACE)
	mouse_stroke(app, [(50, 90), (140, 110)])
	assert len(stored_strokes(app)) == 1
	# the paper
	app.click("#tb-hw-paper .block-select-btn")
	app.click('[data-hw-pattern="grid"]')
	assert stored_data(app)["paper"]["pattern"] == "grid"


def test_autosave_in_a_pane_not_focused(app):
	app.evaluate("autosaveEnabled = 1")
	new_handwriting(app)
	app.evaluate("splitEditor()")
	app.evaluate("openDocumentInTab('plan')")
	pane = app.locator(".editor-pane:not(.focused) .hw-surface")
	box = pane.bounding_box()
	app.mouse.move(box["x"] + 30, box["y"] + 30)
	app.mouse.down()
	app.mouse.move(box["x"] + 90, box["y"] + 60, steps=4)
	app.mouse.up()
	assert len(stored_strokes(app)) == 1
	assert app.evaluate("getActiveTab().name") == "sketch"


# moving the canvas: Space held, or the middle button
def scrolled(page):
	return page.evaluate("focusedPane.hw.scroll.scrollTop")


def test_space_drags_the_canvas_instead_of_drawing(app):
	new_handwriting(app, size="A4")
	app.click("#tb-hw-add-page")
	app.evaluate("focusedPane.hw.scroll.scrollTop = 0")
	box = app.locator(SURFACE).bounding_box()
	app.locator(SURFACE).focus()
	app.keyboard.down(" ")
	assert "space-pan" in app.get_attribute(SURFACE, "class")
	app.mouse.move(box["x"] + 200, box["y"] + 300)
	app.mouse.down()
	assert "panning" in app.get_attribute(SURFACE, "class")
	app.mouse.move(box["x"] + 200, box["y"] + 100, steps=5)
	app.mouse.up()
	app.keyboard.up(" ")
	assert scrolled(app) == pytest.approx(200, abs=2)
	assert strokes(app) == []
	assert "space-pan" not in app.get_attribute(SURFACE, "class")
	# let go: it draws again
	mouse_stroke(app, [(200, 300), (260, 320)])
	assert len(strokes(app)) == 1


def test_middle_button_drags_the_canvas(app):
	new_handwriting(app, size="A4")
	app.click("#tb-hw-add-page")
	app.evaluate("focusedPane.hw.scroll.scrollTop = 0")
	box = app.locator(SURFACE).bounding_box()
	app.mouse.move(box["x"] + 200, box["y"] + 300)
	app.mouse.down(button="middle")
	app.mouse.move(box["x"] + 200, box["y"] + 150, steps=5)
	app.mouse.up(button="middle")
	assert scrolled(app) == pytest.approx(150, abs=2)
	assert strokes(app) == []


# the right button's circle
def test_right_button_opens_the_circle_of_tools_and_colors(app):
	new_handwriting(app)
	box = app.locator(SURFACE).bounding_box()
	app.mouse.click(box["x"] + 200, box["y"] + 200, button="right")
	radial = app.locator(".hw-radial")
	assert radial.is_visible()
	assert strokes(app) == []
	assert app.locator(".hw-radial [data-hw-radial-tool]").count() == 10
	assert app.locator('.hw-radial [data-hw-radial-tool="ballpen"]').get_attribute("aria-checked") == "true"
	# around the click
	rbox = radial.bounding_box()
	assert rbox["x"] + rbox["width"] / 2 == pytest.approx(box["x"] + 200, abs=2)
	# a tool: stays open with that tool's colors
	app.click('.hw-radial [data-hw-radial-tool="highlighter"]')
	assert radial.is_visible()
	assert app.evaluate("handwritingState.tool") == "highlighter"
	assert app.locator(".hw-radial [data-hw-radial-color]").count() == app.evaluate("handwritingHighlights.length")
	# a color: picked, closed
	app.click('.hw-radial [data-hw-radial-color="#69f0ae"]')
	assert not radial.is_visible()
	assert app.evaluate("handwritingState.colors.highlighter") == "#69f0ae"
	# Escape, or a click elsewhere, closes it
	app.mouse.click(box["x"] + 200, box["y"] + 200, button="right")
	app.keyboard.press("Escape")
	assert app.locator(".hw-radial").count() == 0
	app.mouse.click(box["x"] + 200, box["y"] + 200, button="right")
	app.mouse.click(box["x"] + 20, box["y"] + 20)
	assert app.locator(".hw-radial").count() == 0


# zoom: the wheel (Settings > Handwriting), Ctrl + the wheel, the toolbar's %
def zoom(page):
	return page.evaluate("focusedPane.hw.zoom")


def test_wheel_scrolls_or_zooms_as_set(app):
	new_handwriting(app, size="A4")
	app.click("#tb-hw-add-page")
	app.evaluate("focusedPane.hw.scroll.scrollTop = 0")
	box = app.locator(SURFACE).bounding_box()
	app.mouse.move(box["x"] + 200, box["y"] + 200)
	# scroll (the default): the wheel scrolls, Ctrl + the wheel zooms
	app.mouse.wheel(0, 200)
	app.wait_for_function("focusedPane.hw.scroll.scrollTop > 0")
	assert zoom(app) == 1
	app.keyboard.down("Control")
	app.mouse.wheel(0, -200)
	app.keyboard.up("Control")
	app.wait_for_function("focusedPane.hw.zoom > 1")
	assert app.text_content("#tb-hw-zoom") == f"{round(zoom(app) * 100)}%"
	app.click("#tb-hw-zoom")
	assert zoom(app) == 1
	assert app.text_content("#tb-hw-zoom") == "100%"
	# zoom: the wheel zooms
	app.evaluate("createSettingsModal()")
	app.check('input[name="setting-hw-wheel"][value="zoom"]')
	app.evaluate("closeAllModals()")
	assert app.evaluate("handwritingWheelMode()") == "zoom"
	# the point under the pointer stays there
	under = "() => { const hw = focusedPane.hw; const at = surfacePoint(focusedPane, {clientX: %f, clientY: %f}); const page = hw.doc.pages[0]; return (at[1] - page.y) / page.scale }" % (box["x"] + 200, box["y"] + 200)
	before = app.evaluate(under)
	app.mouse.move(box["x"] + 200, box["y"] + 200)
	app.mouse.wheel(0, 200)
	app.wait_for_function("focusedPane.hw.zoom < 1")
	# (narrower than the editor, the page is centered: only up and down can stay)
	assert app.evaluate(under) == pytest.approx(before, abs=3)


def test_drawn_in_the_page_px_when_zoomed(app):
	new_handwriting(app)
	app.evaluate("zoomHandwriting(focusedPane, 2, 0, 0)")
	app.evaluate("focusedPane.hw.scroll.scrollTo(0, 0)")
	mouse_stroke(app, [(100, 100), (200, 100)])
	p = strokes(app)[0]["p"]
	assert p[0][:2] == pytest.approx([50, 50], abs=1)
	assert p[-1][:2] == pytest.approx([100, 50], abs=1)
	# kept by the tab when the pane shows it again
	app.evaluate("openDocumentInTab('plan')")
	app.evaluate("openDocumentInTab('sketch')")
	app.wait_for_selector(SURFACE)
	assert zoom(app) == 2


# pressure calibration (Settings > Handwriting)
def test_pressure_calibration(app):
	new_handwriting(app)
	app.evaluate("createSettingsModal()")
	assert app.locator("#setting-hw-pressure").is_checked()
	assert app.input_value("#setting-hw-pressure-strength") == "100"
	app.evaluate("closeAllModals()")
	pen_stroke(app, [[40, 40, 0.2], [90, 40, 0.9]])
	assert [p[2] for p in strokes(app)[0]["p"]] == [0.2, 0.9]
	# half the strength: half as far from the middle
	app.evaluate("createSettingsModal()")
	app.locator("#setting-hw-pressure-strength").fill("50")
	assert app.text_content("#setting-hw-pressure-strength-value") == "50%"
	app.evaluate("closeAllModals()")
	pen_stroke(app, [[40, 80, 0.2], [90, 80, 0.9]])
	assert [p[2] for p in strokes(app)[1]["p"]] == [0.35, 0.7]
	# a light touch: less pressure reaches further
	app.evaluate("setPressureSettings({strength: 100, sensitivity: 100})")
	pen_stroke(app, [[40, 120, 0.25], [90, 120, 0.9]])
	assert strokes(app)[2]["p"][0][2] == 0.5
	# off: the middle width
	app.evaluate("createSettingsModal()")
	app.uncheck("#setting-hw-pressure")
	assert app.locator("#setting-hw-pressure-strength").is_disabled()
	app.evaluate("closeAllModals()")
	pen_stroke(app, [[40, 160, 0.1], [90, 160, 1]])
	assert [p[2] for p in strokes(app)[3]["p"]] == [0.5, 0.5]
	# remembered on this device; reset
	assert json.loads(app.evaluate("localStorage.getItem('__handwritingPressure__')"))["enabled"] is False
	app.evaluate("createSettingsModal()")
	app.click("#setting-hw-pressure-reset")
	assert app.locator("#setting-hw-pressure").is_checked()
	assert app.evaluate("handwritingPressure") == {"enabled": True, "strength": 100, "sensitivity": 0}
	# what was drawn stays as it was
	assert [p[2] for p in strokes(app)[1]["p"]] == [0.35, 0.7]


# margins of a page document
def margin_pixel(page, inside=False):
	# the color of the base canvas on the left margin's line of the first page
	return page.evaluate("""(inside) => {
		const hw = focusedPane.hw;
		const page = hw.doc.pages[0];
		const x = page.x + pageMargins(hw.doc.paper).l * page.scale - hw.view.x + (inside ? 8 : 0);
		const y = page.y + 300 * page.scale - hw.view.y;
		const dpr = window.devicePixelRatio || 1;
		return [...hw.base.getContext('2d').getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data];
	}""", inside)


def live_paper(page):
	return page.evaluate("flushHandwriting(), readHandwriting(focusedPane.editor).paper")


def test_margins_from_the_dialog_and_the_paper_menu(app):
	new_handwriting(app, size="A4", margin="normal")
	app.evaluate("document.querySelectorAll('#notifications-container > *').forEach(n => n.remove())")
	paper = stored_data(app)["paper"]
	assert paper["margin"] == "normal"
	assert paper["marginColor"] == "#e57373"
	r, g, b, a = margin_pixel(app)
	assert a > 0 and r > g and r > b  # the red margin line
	# the Paper menu: another size, its color, none
	app.click("#tb-hw-paper .block-select-btn")
	assert app.locator('[data-hw-margin="normal"]').get_attribute("aria-checked") == "true"
	app.click('[data-hw-margin="wide"]')
	assert live_paper(app)["margin"] == "wide"
	app.click('#tb-hw-paper [data-margin-color="#64b5f6"]')
	assert live_paper(app)["marginColor"] == "#64b5f6"
	r, g, b, a = margin_pixel(app)
	assert b > r
	app.click('[data-hw-margin="none"]')
	assert not app.locator("#tb-hw-paper .hw-margin-swatches").is_visible()
	assert live_paper(app)["margin"] == "none"
	# undoable as any change of the paper; saved with the document
	app.click("#tb-hw-undo")
	assert live_paper(app)["margin"] == "wide"
	app.click("#save-btn")
	assert stored_data(app)["paper"]["marginColor"] == "#64b5f6"


def test_margins_only_for_pages(app):
	open_new_dialog(app)
	app.check('.hw-new-paper input[name="hw-size"][value="infinite"]')
	assert app.locator("#hw-new-margins input").first.is_disabled()
	app.check('.hw-new-paper input[name="hw-size"][value="A5"]')
	assert not app.locator("#hw-new-margins input").first.is_disabled()
	app.click("#hw-new-cancel")


# the circle: the line's thickness
def test_circle_sets_the_line_thickness(app):
	new_handwriting(app)
	box = app.locator(SURFACE).bounding_box()
	app.mouse.click(box["x"] + 250, box["y"] + 250, button="right")
	assert app.locator(".hw-radial [data-hw-radial-width]").count() == 3
	app.click('.hw-radial [data-hw-radial-width="L"]')
	assert app.locator(".hw-radial").is_visible()
	assert app.evaluate("handwritingState.widths.ballpen") == "L"
	assert app.get_attribute('.hw-radial [data-hw-radial-width="L"]', "aria-checked") == "true"
	assert app.text_content("#tb-hw-width-label") == "L"
	# the selection tools are there too
	assert app.locator('.hw-radial [data-hw-radial-tool="select-rect"]').count() == 1
	assert app.locator('.hw-radial [data-hw-radial-tool="select-lasso"]').count() == 1


# selection
def drag(page, start, end, steps=6):
	box = page.locator(SURFACE).bounding_box()
	page.mouse.move(box["x"] + start[0], box["y"] + start[1])
	page.mouse.down()
	page.mouse.move(box["x"] + end[0], box["y"] + end[1], steps=steps)
	page.mouse.up()


def selected_count(page):
	return page.evaluate("focusedPane.hw.selection ? focusedPane.hw.selection.strokes.size : 0")


def test_rectangle_selection_moves_strokes(app):
	app.evaluate("autosaveEnabled = 1")
	new_handwriting(app)
	mouse_stroke(app, [(50, 50), (100, 60)])
	mouse_stroke(app, [(300, 300), (350, 310)])
	before = strokes(app)
	app.click('#sub-bar [data-hw-tool="select-rect"]')
	drag(app, (30, 30), (130, 90))
	assert selected_count(app) == 1
	tool = app.locator('#sub-bar [data-hw-tool="select-rect"]')
	assert "has-selection" in tool.get_attribute("class")
	assert tool.get_attribute("aria-label") == "Clear selection"
	# dragged inside its box: moved, in the page's px; the other stroke stays
	drag(app, (70, 55), (170, 105))
	after = strokes(app)
	assert after[0]["p"][0][:2] == pytest.approx([before[0]["p"][0][0] + 100, before[0]["p"][0][1] + 50], abs=1)
	assert after[1] == before[1]
	assert stored_strokes(app)[0]["p"][0][:2] == after[0]["p"][0][:2]  # autosaved
	assert selected_count(app) == 1  # still selected, where it went
	# undo, redo
	app.click("#tb-hw-undo")
	assert strokes(app)[0]["p"] == before[0]["p"]
	app.click("#tb-hw-redo")
	assert strokes(app)[0]["p"] == after[0]["p"]
	# the ×: lets go, the tool stays
	drag(app, (140, 80), (230, 130))
	assert selected_count(app) == 1
	tool.click()
	assert selected_count(app) == 0
	assert app.evaluate("handwritingState.tool") == "select-rect"
	assert "has-selection" not in tool.get_attribute("class")
	# a color while selecting: the selection's, the pen keeps its own, the selection stays
	drag(app, (140, 80), (230, 130))
	app.click("#tb-hw-color .block-select-btn")
	app.click('[data-hw-color="#d32f2f"]')
	assert selected_count(app) == 1
	assert app.evaluate("handwritingState.colors.ballpen") == "ink"
	assert strokes(app)[0]["c"] == "#d32f2f"
	assert strokes(app)[1]["c"] == "ink"
	app.keyboard.press("Control+z")  # undone, and let go
	assert strokes(app)[0]["c"] == "ink"
	assert selected_count(app) == 0
	drag(app, (140, 80), (230, 130))
	# Delete removes them, undoable
	app.keyboard.press("Delete")
	assert len(strokes(app)) == 1
	assert selected_count(app) == 0
	app.keyboard.press("Control+z")
	assert len(strokes(app)) == 2
	# Esc lets go
	drag(app, (140, 80), (230, 130))
	app.keyboard.press("Escape")
	assert selected_count(app) == 0
	# a pen lets go of the selection
	drag(app, (140, 80), (230, 130))
	app.click('#sub-bar [data-hw-tool="ballpen"]')
	assert selected_count(app) == 0


def test_selection_brush_color_and_width(app):
	app.evaluate("autosaveEnabled = 1")
	new_handwriting(app)
	brush = app.locator("#tb-hw-brush")
	assert not brush.is_visible()  # only with a selection
	mouse_stroke(app, [(50, 50), (100, 60)])
	mouse_stroke(app, [(60, 80), (110, 90)])
	mouse_stroke(app, [(300, 300), (350, 310)])
	app.click('#sub-bar [data-hw-tool="select-rect"]')
	drag(app, (30, 30), (130, 110))
	assert selected_count(app) == 2
	assert brush.is_visible()
	# the brush: both selected strokes, the other one stays, the pen in use too
	app.click("#tb-hw-brush .block-select-btn")
	app.click('[data-hw-brush="marker"]')
	assert [s["t"] for s in strokes(app)] == ["marker", "marker", "ballpen"]
	assert app.locator('[data-hw-brush="marker"]').get_attribute("aria-selected") == "true"
	assert app.evaluate("handwritingState.lastPen") == "ballpen"
	# the width
	app.click("#tb-hw-width .block-select-btn")
	app.click('[data-hw-width="L"]')
	assert [s.get("w", 1) for s in strokes(app)] == [1.8, 1.8, 1]
	assert app.locator("#tb-hw-width-label").text_content() == "L"
	assert app.evaluate("handwritingState.widths.ballpen") == "M"
	# the custom color, dragged around: one undo step
	app.evaluate("""() => {
		const picker = document.getElementById('tb-hw-color-custom');
		for ( const color of ['#111111', '#222222', '#333333'] ) {
			picker.value = color;
			picker.dispatchEvent(new Event('input', { bubbles: true }));
		}
	}""")
	assert [s["c"] for s in strokes(app)] == ["#333333", "#333333", "ink"]
	assert stored_strokes(app)[0]["c"] == "#333333"  # autosaved
	assert selected_count(app) == 2
	# undo: the color, the width, the brush, one at a time
	app.click("#tb-hw-undo")
	assert [s["c"] for s in strokes(app)] == ["ink", "ink", "ink"]
	app.click("#tb-hw-undo")
	assert [s.get("w", 1) for s in strokes(app)] == [1, 1, 1]
	app.click("#tb-hw-undo")
	assert [s["t"] for s in strokes(app)] == ["ballpen", "ballpen", "ballpen"]
	app.click("#tb-hw-redo")
	assert [s["t"] for s in strokes(app)] == ["marker", "marker", "ballpen"]
	# a shape in the selection: its border's color and width change, it stays a shape
	app.evaluate("""() => {
		const page = focusedPane.hw.doc.pages[0];
		const [x, y] = page.strokes[0].p[0];
		page.strokes.push(strokeBounds({ t: 'shape', k: 'rect', c: 'ink', w: 1, p: [[x - 10, y + 5], [x + 10, y + 15]] }));
		commitHandwriting(focusedPane);
	}""")
	drag(app, (10, 10), (130, 110))
	app.click("#tb-hw-brush .block-select-btn")
	app.click('[data-hw-brush="highlighter"]')
	app.click("#tb-hw-color .block-select-btn")
	app.click('[data-hw-color="#1e5bd8"]')
	shape = strokes(app)[-1]
	assert shape["t"] == "shape" and shape["c"] == "#1e5bd8"
	assert strokes(app)[0]["t"] == "highlighter"


def test_lasso_selects_what_it_goes_around(app):
	new_handwriting(app)
	mouse_stroke(app, [(50, 50), (80, 50)])
	mouse_stroke(app, [(200, 50), (230, 50)])
	app.click('#sub-bar [data-hw-tool="select-lasso"]')
	box = app.locator(SURFACE).bounding_box()
	app.mouse.move(box["x"] + 30, box["y"] + 30)
	app.mouse.down()
	for x, y in [(110, 30), (110, 80), (30, 80), (30, 32)]:
		app.mouse.move(box["x"] + x, box["y"] + y, steps=4)
	app.mouse.up()
	assert selected_count(app) == 1
	assert app.evaluate("[...focusedPane.hw.selection.strokes][0] === focusedPane.hw.doc.pages[0].strokes[0]")


# margins on chosen sides
def line_pixel(page, side):
	return page.evaluate("""(side) => {
		const hw = focusedPane.hw;
		const page = hw.doc.pages[0];
		const margin = handwritingMargins[hw.doc.paper.margin][1] * handwritingPx;
		const x = page.x + (side === 'left' ? margin : pageSize(hw.doc.paper).w - margin) * page.scale - hw.view.x;
		const y = page.y + 300 * page.scale - hw.view.y;
		const dpr = window.devicePixelRatio || 1;
		return [...hw.base.getContext('2d').getImageData(Math.round(x * dpr), Math.round(y * dpr), 1, 1).data];
	}""", side)


def red(pixel):
	r, g, b, a = pixel
	return a > 0 and r > g + 20 and r > b + 20


def test_margins_on_the_left_or_right_only(app):
	open_new_dialog(app)
	app.check('.hw-new-paper input[name="hw-size"][value="A4"]')
	app.check('.hw-new-paper input[name="hw-margin"][value="normal"]')
	app.check('.hw-new-paper input[name="hw-margin-sides"][value="left"]')
	app.fill("#hw-new-title", "sketch")
	app.click("#hw-new-create")
	app.wait_for_selector(SURFACE)
	assert live_paper(app)["marginSides"] == "left"
	assert red(line_pixel(app, "left"))
	assert not red(line_pixel(app, "right"))
	app.click("#tb-hw-paper .block-select-btn")
	app.click('[data-hw-margin-sides="right"]')
	assert live_paper(app)["marginSides"] == "right"
	assert not red(line_pixel(app, "left"))
	assert red(line_pixel(app, "right"))


# the zoom's widget
def test_zoom_widget(app):
	new_handwriting(app)
	# one button: − on its left, the value, + on its right
	group = app.locator("#tb-hw-zoom-group")
	assert [b.get_attribute("id") for b in group.locator("button").all()] == ["tb-hw-zoom-out", "tb-hw-zoom", "tb-hw-zoom-in"]
	out_box, in_box = app.locator("#tb-hw-zoom-out").bounding_box(), app.locator("#tb-hw-zoom-in").bounding_box()
	assert out_box["x"] < in_box["x"]
	app.click("#tb-hw-zoom-in")
	assert zoom(app) == 1.25
	assert app.text_content("#tb-hw-zoom") == "125%"
	app.click("#tb-hw-zoom-out")
	app.click("#tb-hw-zoom-out")
	assert zoom(app) == 0.8
	assert app.text_content("#tb-hw-zoom") == "80%"
	# the value resets to 100%
	app.click("#tb-hw-zoom")
	assert zoom(app) == 1
	assert app.text_content("#tb-hw-zoom") == "100%"


# Infinite: pages without bounds, one at a time
def test_infinite_pages(app):
	new_handwriting(app)  # infinite
	assert live_paper(app)["size"] == "infinite"
	assert app.locator("#tb-hw-add-page").is_visible()
	mouse_stroke(app, [(50, 50), (100, 60)])
	app.click("#tb-hw-add-page")
	assert app.text_content("#tb-hw-page-label") == "2 / 2"
	assert app.evaluate("focusedPane.hw.doc.pages.map(p => p.shown)") == [False, True]
	mouse_stroke(app, [(60, 60), (120, 80)])
	assert app.evaluate("focusedPane.hw.doc.pages.map(p => p.strokes.length)") == [1, 1]
	app.click("#tb-hw-prev")
	assert app.text_content("#tb-hw-page-label") == "1 / 2"
	# the side bar lists them
	open_pages(app)
	assert app.locator("#file-tree .hw-page-row, #toc-panel .hw-page-row").count() >= 2
	app.click("#save-btn")
	assert [len(p["strokes"]) for p in stored_data(app)["pages"]] == [1, 1]


def test_pageless_documents_open_as_infinite(app):
	data = json.dumps({"v": 2, "paper": {"size": "pageless", "pattern": "grid", "color": "theme"}, "strokes": [{"t": "ballpen", "c": "ink", "w": 1, "p": [[10, 10, 0.5], [40, 20, 0.5]]}]})
	app.evaluate("""(data) => {
		const div = document.createElement('div');
		div.className = 'hw-data'; div.hidden = true; div.dataset.handwriting = data;
		storageSet('__doc__old', withDocumentId(div.outerHTML, newDocumentId(), {type: 'handwriting'}));
		openDocumentInTab('old');
	}""", data)
	app.wait_for_selector(SURFACE)
	assert live_paper(app)["size"] == "infinite"
	assert live_paper(app)["pattern"] == "grid"
	assert app.evaluate("focusedPane.hw.doc.pages.length") == 1
	assert len(strokes(app)) == 1


# stored compactly (v4): the points as delta strings, the JSON deflated, a pen's stroke simplified when it ends
def test_stored_compressed_and_simplified(app):
	app.evaluate("autosaveEnabled = 1")
	new_handwriting(app)
	# a straight line drawn slowly: its middle points add nothing
	mouse_stroke(app, [(40 + i * 5, 100) for i in range(30)])
	pen_stroke(app, [[40, 140, 0.2], [80, 150, 0.6], [140, 160, 0.95]])
	drawn = strokes(app)
	assert len(drawn[0]["p"]) == 2
	assert [p[2] for p in drawn[1]["p"]] == [0.2, 0.6, 0.95]
	app.click("#save-btn")
	html = stored(app, "sketch")
	assert "&quot;" not in html[html.index('data-handwriting="z:'):]
	data = stored_data(app)
	assert data["v"] == 4
	assert [s["p"] for p in data["pages"] for s in p["strokes"]] == [s["p"] for s in drawn]
	# the raw JSON: points as one string
	raw = app.evaluate("""() => JSON.parse(pako.inflate(Uint8Array.from(atob(
		focusedPane.editor.querySelector('[data-handwriting]').dataset.handwriting.slice(2)), c => c.charCodeAt(0)), {to: 'string'}))""")
	assert isinstance(raw["pages"][0]["strokes"][1]["p"], str)


def test_v3_documents_open_and_are_simplified(app):
	line = [[10 + i, 10, 0.5] for i in range(50)]
	data = json.dumps({"v": 3, "paper": {"size": "A5", "pattern": "blank", "color": "theme"}, "pages": [{"id": "p1", "strokes": [
		{"t": "ballpen", "c": "ink", "w": 1, "p": line},
		{"t": "shape", "k": "rect", "c": "ink", "w": 1, "p": [[20, 20, 0.5], [60, 60, 0.5]]},
	]}]})
	app.evaluate("""(data) => {
		const div = document.createElement('div');
		div.className = 'hw-data'; div.hidden = true; div.dataset.handwriting = data;
		storageSet('__doc__oldv3', withDocumentId(div.outerHTML, newDocumentId(), {type: 'handwriting'}));
		openDocumentInTab('oldv3');
	}""", data)
	app.wait_for_selector(SURFACE)
	drawn = strokes(app)
	assert drawn[0]["p"] == [[10, 10, 0.5], [59, 10, 0.5]]
	assert drawn[1]["p"] == [[20, 20, 0.5], [60, 60, 0.5]]


# the new window: its contents are the pages
def test_new_window_lists_the_pages(app):
	new_handwriting(app, size="A5")
	app.click("#tb-hw-add-page")
	app.click("#save-btn")
	doc_id = app.evaluate("documentIdOf('sketch')")
	window = app.context.new_page()
	window.goto(app.url.split("?")[0] + f"?window={doc_id}")
	window.wait_for_selector(".editor-pane.focused .hw-surface")
	window.click("#doc-window-menu-btn")
	assert window.text_content('#doc-window-menu-list [data-action="toc"]') == "Show Pages"
	assert window.locator('#doc-window-menu-list [data-action="find"]').is_disabled()
	window.click('#doc-window-menu-list [data-action="toc"]')
	assert window.text_content("#doc-window-toc .file-tree-title") == "Pages"
	assert window.locator("#doc-window-toc .hw-page-row").count() == 2
	window.close()


# Safari: the surface never scrolls away from the pointer
def test_ink_stays_under_the_pointer_if_the_surface_scrolls(app):
	new_handwriting(app)
	assert app.evaluate("getComputedStyle(focusedPane.hw.surface).overflowX") in ("clip", "hidden")
	# as Safari can: the surface scrolled by an offset of its own
	app.evaluate("""() => {
		const surface = focusedPane.hw.surface;
		surface.style.overflow = 'hidden';
		const tall = document.createElement('div');
		tall.style.cssText = 'position:absolute;left:0;top:0;width:10px;height:5000px';
		surface.append(tall);
		surface.scrollTop = 40;
	}""")
	mouse_stroke(app, [(120, 200), (180, 200)])
	assert app.evaluate("focusedPane.hw.surface.scrollTop") == 0
	p = strokes(app)[0]["p"]
	assert p[0][:2] == pytest.approx([120, 200], abs=1)


def test_ink_stays_under_the_pointer_after_scrolling_and_space_panning(app):
	new_handwriting(app, size="A4")
	app.click("#tb-hw-add-page")
	app.evaluate("focusedPane.hw.scroll.scrollTop = 0")
	box = app.locator(SURFACE).bounding_box()
	app.mouse.move(box["x"] + 200, box["y"] + 200)
	for _ in range(3):
		app.mouse.wheel(0, 150)
	app.wait_for_function("focusedPane.hw.scroll.scrollTop > 0")
	app.locator(SURFACE).focus()
	app.keyboard.down(" ")
	drag(app, (200, 300), (200, 200))
	app.keyboard.up(" ")
	app.mouse.move(box["x"] + 300, box["y"] + 300)
	app.mouse.down()
	app.mouse.move(box["x"] + 340, box["y"] + 300, steps=3)
	app.mouse.up()
	at = app.evaluate(f"""(() => {{
		const hw = focusedPane.hw; const r = hw.surface.getBoundingClientRect();
		const page = hw.doc.pages.find(p => p.strokes.length); const q = page.strokes[0].p[0];
		return [page.x + q[0] * page.scale + r.left, page.y + q[1] * page.scale + r.top];
	}})()""")
	assert at == pytest.approx([box["x"] + 300, box["y"] + 300], abs=1.5)


# from a size to Infinite and back
def test_size_changes_to_infinite_and_back(app):
	new_handwriting(app, size="A4")
	app.click("#tb-hw-add-page")
	second = page_box(app, 1)  # the second page, scrolled to
	app.mouse.move(second["x"] + 60, second["y"] + 60)
	app.mouse.down()
	app.mouse.move(second["x"] + 120, second["y"] + 80, steps=4)
	app.mouse.up()
	app.click("#tb-hw-paper .block-select-btn")
	assert app.locator("#tb-hw-paper .hw-sheet-options").is_visible()
	app.click('#tb-hw-paper [data-hw-size="infinite"]')
	assert live_paper(app)["size"] == "infinite"
	# the pages stay, the one in view is shown, the other one isn't
	assert app.evaluate("focusedPane.hw.doc.pages.map(p => p.strokes.length)") == [0, 1]
	assert app.evaluate("focusedPane.hw.doc.pages.map(p => p.shown)") == [False, True]
	assert not app.locator("#tb-hw-paper .hw-sheet-options").is_visible()
	# drawn far away on Infinite, then back to A6: kept, hidden, said so
	app.keyboard.press("Escape")
	app.evaluate("zoomHandwriting(focusedPane, 0.5, 0, 0)")
	mouse_stroke(app, [(500, 500), (560, 520)])
	app.click("#tb-hw-paper .block-select-btn")
	app.click('#tb-hw-paper [data-hw-size="A6"]')
	assert live_paper(app)["size"] == "A6"
	assert app.evaluate("focusedPane.hw.doc.pages[1].strokes.length") == 2
	assert "past the A6 page" in app.text_content("#notifications-container")
	# undo goes back to Infinite
	app.click("#tb-hw-undo")
	assert live_paper(app)["size"] == "infinite"


def test_pen_diagnostics_crosshair(app):
	new_handwriting(app)
	app.evaluate("createSettingsModal()")
	app.check("#setting-hw-debug")
	app.evaluate("closeAllModals()")
	box = app.locator(SURFACE).bounding_box()
	app.mouse.move(box["x"] + 150, box["y"] + 120)
	info = app.evaluate("handwritingDiagnostics()")
	assert info["at"] == pytest.approx([150, 120], abs=1)
	assert info["surfaceScroll"] == [0, 0]
	assert not info["viewStale"]
	assert strokes(app) == []  # hovering draws nothing


# "Realign pen", and Save: a fresh surface, as a reload would give
def test_realign_pen_rebuilds_the_surface_and_keeps_the_drawing(app):
	new_handwriting(app, size="A4")
	app.click("#tb-hw-add-page")
	app.evaluate("focusedPane.hw.scroll.scrollTop = 0")
	mouse_stroke(app, [(260, 200), (320, 220)])
	app.evaluate("zoomHandwriting(focusedPane, 1.5)")
	app.evaluate("focusedPane.hw.scroll.scrollTop = 300")
	app.evaluate("window.__oldSurface = focusedPane.hw.surface")
	app.keyboard.down(" ")  # a Space the browser lost track of
	app.evaluate("realignHandwriting(focusedPane, true)")  # the circle's Realign pen (Save does it too)
	assert app.evaluate("focusedPane.hw.surface !== window.__oldSurface && !window.__oldSurface.isConnected")
	assert app.locator(".editor-pane.focused .hw-surface").count() == 1
	assert not app.evaluate("handwritingSpaceHeld")
	app.keyboard.up(" ")
	assert app.evaluate("focusedPane.hw.zoom") == 1.5
	assert app.evaluate("focusedPane.hw.scroll.scrollTop") == 300
	assert len(strokes(app)) == 1
	app.evaluate("window.__first = focusedPane.hw.doc.pages.flatMap(p => p.strokes)[0]")
	# undo still works on what was drawn before
	app.click("#tb-hw-undo")
	assert strokes(app) == []
	app.click("#tb-hw-redo")
	# the new surface draws under the pointer
	box = app.locator(SURFACE).bounding_box()
	app.mouse.move(box["x"] + 300, box["y"] + 500)
	app.mouse.down()
	app.mouse.move(box["x"] + 350, box["y"] + 500, steps=3)
	app.mouse.up()
	at = app.evaluate("""(() => {
		const hw = focusedPane.hw; const r = hw.surface.getBoundingClientRect();
		const all = hw.doc.pages.flatMap(page => page.strokes.map(st => [page, st]));
		const [page, st] = all.find(([, st]) => st.p.length > 1 && st !== window.__first) ;
		const q = st.p[0];
		return [page.x + q[0] * page.scale + r.left, page.y + q[1] * page.scale + r.top];
	})()""")
	assert at == pytest.approx([box["x"] + 300, box["y"] + 500], abs=1.5)
	# from the circle, and on Save
	app.evaluate("window.__oldSurface = focusedPane.hw.surface")
	app.mouse.click(box["x"] + 300, box["y"] + 300, button="right")
	app.click(".hw-radial .hw-radial-realign")
	assert app.evaluate("focusedPane.hw.surface !== window.__oldSurface")
	app.evaluate("window.__oldSurface = focusedPane.hw.surface")
	app.click("#save-btn")
	assert app.evaluate("focusedPane.hw.surface !== window.__oldSurface")
	# the circle's Save: the top bar's, the circle closes
	app.evaluate("window.__oldSurface = focusedPane.hw.surface")
	app.evaluate("window.__saved = 0; document.getElementById('save-btn').addEventListener('click', () => window.__saved++)")
	app.mouse.click(box["x"] + 300, box["y"] + 300, button="right")
	app.click(".hw-radial .hw-radial-save")
	assert app.evaluate("window.__saved") == 1
	assert app.locator(".hw-radial").count() == 0
	assert app.evaluate("focusedPane.hw.surface !== window.__oldSurface")


def test_zoom_is_kept_per_document(app):
	new_handwriting(app, name="one")
	app.evaluate("zoomHandwriting(focusedPane, 2)")
	new_handwriting(app, name="two")
	assert app.evaluate("focusedPane.hw.zoom") == 1
	app.evaluate("zoomHandwriting(focusedPane, 0.5)")
	app.wait_for_timeout(400)
	zooms = json.loads(app.evaluate("localStorage.getItem('__handwritingZoom__')"))
	assert sorted(zooms.values()) == [0.5, 2]
	assert app.evaluate("isDeviceOnlyKey('__handwritingZoom__')")
	# after a reload
	app.reload()
	app.evaluate("openDocumentInTab('one')")
	app.wait_for_selector(SURFACE)
	assert app.evaluate("focusedPane.hw.zoom") == 2
	app.evaluate("openDocumentInTab('two')")
	app.wait_for_selector(SURFACE)
	assert app.evaluate("focusedPane.hw.zoom") == 0.5
	# back to 100%: forgotten
	app.evaluate("zoomHandwriting(focusedPane, 1)")
	app.wait_for_timeout(400)
	assert len(json.loads(app.evaluate("localStorage.getItem('__handwritingZoom__')"))) == 1


# naming the pages
def page_label(page, i):
	return page.locator("#file-tree .hw-page-row").nth(i).locator(".tree-label")


def test_pages_can_be_named(app):
	new_handwriting(app, size="A6")
	app.click("#tb-hw-add-page")
	open_pages(app)
	assert page_label(app, 1).text_content() == "Page 2"
	# double-click: the name typed in place
	app.locator("#file-tree .hw-page-row").nth(0).dblclick()
	field = app.locator("#file-tree .hw-page-rename")
	assert field.is_visible()
	assert field.get_attribute("placeholder") == "Page 1"
	field.fill("  Sketches   of birds ")
	field.press("Enter")
	assert page_label(app, 0).locator(".hw-page-name").text_content() == "Sketches of birds"
	assert page_label(app, 0).locator(".hw-page-index").text_content() == "1"
	assert page_label(app, 1).text_content() == "Page 2"
	# its number in light gray
	name_color = app.evaluate("getComputedStyle(document.querySelector('#file-tree .hw-page-name')).color")
	index_color = app.evaluate("getComputedStyle(document.querySelector('#file-tree .hw-page-index')).color")
	assert name_color != index_color
	# saved with the document
	app.click("#save-btn")
	assert stored_data(app)["pages"][0]["name"] == "Sketches of birds"
	assert "name" not in stored_data(app)["pages"][1]
	# undo, redo
	app.click("#tb-hw-undo")
	assert page_label(app, 0).text_content() == "Page 1"
	app.click("#tb-hw-redo")
	assert page_label(app, 0).locator(".hw-page-name").text_content() == "Sketches of birds"
	# Esc leaves it as it was
	app.locator("#file-tree .hw-page-row").nth(0).dblclick()
	app.locator("#file-tree .hw-page-rename").fill("Nope")
	app.locator("#file-tree .hw-page-rename").press("Escape")
	assert page_label(app, 0).locator(".hw-page-name").text_content() == "Sketches of birds"
	# from the right-click menu; cloned with its name, its own number
	app.locator("#file-tree .hw-page-row").nth(1).click(button="right")
	app.locator("#context-menu button", has_text="Rename page").click()
	app.locator("#file-tree .hw-page-rename").fill("Notes")
	app.locator("#file-tree .hw-page-rename").press("Enter")
	app.locator("#file-tree .hw-page-row").nth(1).click(button="right")
	app.locator("#context-menu button", has_text="Clone page").click()
	assert page_label(app, 2).locator(".hw-page-name").text_content() == "Notes"
	assert page_label(app, 2).locator(".hw-page-index").text_content() == "3"
	# empty: back to "Page 1"
	app.locator("#file-tree .hw-page-row").nth(0).dblclick()
	app.locator("#file-tree .hw-page-rename").fill("")
	app.locator("#file-tree .hw-page-rename").press("Enter")
	assert page_label(app, 0).text_content() == "Page 1"
	# kept after opening the document again
	app.click("#save-btn")
	app.evaluate("openDocumentInTab('plan')")
	app.evaluate("openDocumentInTab('sketch')")
	app.wait_for_selector(SURFACE)
	assert app.evaluate("focusedPane.hw.doc.pages.map(p => p.name)") == ["", "Notes", "Notes"]


# WebKit (Safari, iPad, the desktop app): realigned by itself once a scroll, a pan or a zoom settles
def realigns(page):
	return page.evaluate("focusedPane.hw.realigns || 0")


def test_auto_realign_after_scrolling_settles(app):
	assert app.evaluate("handwritingAutoRealign") is False  # Chromium: not needed
	app.evaluate("handwritingAutoRealign = true")
	new_handwriting(app, size="A4")
	app.click("#tb-hw-add-page")
	app.wait_for_timeout(400)
	start = realigns(app)
	# the part of the editor in view (the surface's top is scrolled away)
	box = app.evaluate("(() => { const r = focusedPane.hw.scroll.getBoundingClientRect(); return {x: r.left, y: r.top} })()")
	app.mouse.move(box["x"] + 300, box["y"] + 300)
	for _ in range(3):
		app.mouse.wheel(0, 120)
	app.wait_for_timeout(500)
	assert realigns(app) == start + 1  # once, after the scroll settled
	app.wait_for_timeout(600)
	assert realigns(app) == start + 1  # and the scroll it puts back doesn't start it again
	assert app.evaluate("focusedPane.hw.lastRealign.auto") is True
	# a pan with Space: after it
	app.locator(SURFACE).focus()
	app.keyboard.down(" ")
	app.mouse.down()
	app.mouse.move(box["x"] + 300, box["y"] + 200, steps=4)
	app.mouse.up()
	app.wait_for_timeout(500)
	assert realigns(app) == start + 2
	assert app.evaluate("handwritingSpaceHeld")  # Space still held: still panning
	app.keyboard.up(" ")
	# scrolled while writing: not in the middle of the stroke, after it
	app.mouse.move(box["x"] + 300, box["y"] + 300)
	app.mouse.down()
	app.mouse.move(box["x"] + 320, box["y"] + 300, steps=2)
	app.evaluate("focusedPane.hw.scroll.scrollBy(0, -80)")  # (up: the view is at the bottom)
	app.wait_for_timeout(500)
	assert realigns(app) == start + 2
	app.mouse.move(box["x"] + 360, box["y"] + 300, steps=2)
	app.mouse.up()
	app.wait_for_timeout(500)
	assert realigns(app) == start + 3
	assert len(strokes(app)) == 1
	# the ink lands under the pointer on the new canvases
	app.mouse.move(box["x"] + 400, box["y"] + 400)
	app.mouse.down()
	app.mouse.move(box["x"] + 440, box["y"] + 400, steps=3)
	app.mouse.up()
	at = app.evaluate("""(() => {
		const hw = focusedPane.hw; const r = hw.surface.getBoundingClientRect();
		const [page, st] = hw.doc.pages.flatMap(p => p.strokes.map(s => [p, s])).at(-1);
		return [page.x + st.p[0][0] * page.scale + r.left, page.y + st.p[0][1] * page.scale + r.top];
	})()""")
	assert at == pytest.approx([box["x"] + 400, box["y"] + 400], abs=1.5)
	# the focus stays on the canvas
	assert app.evaluate("document.activeElement === focusedPane.hw.surface")



# shapes
def shapes(page):
	return [s for s in strokes(page) if s["t"] == "shape"]


def pick_shape(page, tool):
	page.click("#tb-hw-shapes-btn")
	page.click(f'#tb-hw-shapes [data-hw-tool="{tool}"]')


def shape_drag(page, start, end, modifiers=()):
	box = page.locator(SURFACE).bounding_box()
	page.mouse.move(box["x"] + start[0], box["y"] + start[1])
	for key in modifiers:
		page.keyboard.down(key)
	page.mouse.down()
	page.mouse.move(box["x"] + end[0], box["y"] + end[1], steps=5)
	page.mouse.up()
	for key in modifiers:
		page.keyboard.up(key)


def test_rectangle_from_its_corner_square_with_shift_and_from_the_middle_with_ctrl(app):
	new_handwriting(app)
	pick_shape(app, "shape-rect")
	assert app.evaluate("handwritingState.tool") == "shape-rect"
	assert app.get_attribute("#tb-hw-shapes-btn", "aria-pressed") == "true"
	assert not app.locator(".hw-shapes-menu").is_visible()  # picking closes the menu
	shape_drag(app, (100, 100), (200, 160))
	rect = shapes(app)[0]
	assert rect["k"] == "rect"
	assert rect["p"][0][:2] == pytest.approx([100, 100], abs=1)
	assert rect["p"][1][:2] == pytest.approx([200, 160], abs=1)
	# Shift: a square, the longer side
	shape_drag(app, (300, 100), (400, 160), ["Shift"])
	square = shapes(app)[1]
	assert square["p"][1][0] - square["p"][0][0] == pytest.approx(square["p"][1][1] - square["p"][0][1], abs=1)
	assert square["p"][1][0] - square["p"][0][0] == pytest.approx(100, abs=1)
	# Ctrl: from the middle out
	shape_drag(app, (200, 300), (250, 330), ["Control"])
	centered = shapes(app)[2]
	assert centered["p"][0][:2] == pytest.approx([150, 270], abs=1)
	assert centered["p"][1][:2] == pytest.approx([250, 330], abs=1)
	# both: a square around the middle
	shape_drag(app, (400, 400), (430, 450), ["Shift", "Control"])
	both = shapes(app)[3]
	assert both["p"][0][:2] == pytest.approx([350, 350], abs=1)
	assert both["p"][1][:2] == pytest.approx([450, 450], abs=1)
	# a click alone draws nothing
	shape_drag(app, (500, 500), (500, 500))
	assert len(shapes(app)) == 4
	# undo as any stroke
	app.click("#tb-hw-undo")
	assert len(shapes(app)) == 3


def test_circle_rounded_rectangle_fill_and_border_colors(app):
	app.evaluate("autosaveEnabled = 1")
	new_handwriting(app)
	app.click("#tb-hw-shapes-btn")
	app.fill("#tb-hw-shape-radius", "12")
	app.click('#tb-hw-shape-border [data-shape-border="#d32f2f"]')
	app.click('#tb-hw-shape-fill [data-shape-fill="#ffeb3b"]')
	app.click('#tb-hw-shapes [data-hw-tool="shape-rect"]')
	shape_drag(app, (100, 100), (200, 180))
	rect = shapes(app)[0]
	assert rect["r"] == 12 and rect["c"] == "#d32f2f" and rect["f"] == "#ffeb3b"
	# saved with the document (autosave) with its own fields
	stored = stored_strokes(app)[0]
	assert stored["t"] == "shape" and stored["k"] == "rect" and stored["r"] == 12 and stored["f"] == "#ffeb3b"
	# the fill is painted inside, the border on the edge
	pixel = app.evaluate("""([x, y]) => { const hw = focusedPane.hw; const dpr = devicePixelRatio || 1;
		return [...hw.base.getContext('2d').getImageData(Math.round((x - hw.view.x) * dpr), Math.round((y - hw.view.y) * dpr), 1, 1).data] }""", [150, 140])
	assert pixel[0] > 200 and pixel[1] > 200 and pixel[2] < 120  # yellow
	# a circle: Shift makes it round; no fill
	app.click("#tb-hw-shapes-btn")
	app.click('#tb-hw-shape-fill [data-shape-fill="none"]')
	app.click('#tb-hw-shapes [data-hw-tool="shape-ellipse"]')
	shape_drag(app, (300, 300), (380, 340), ["Shift"])
	circle = shapes(app)[1]
	assert circle["k"] == "ellipse" and "f" not in circle
	assert circle["p"][1][0] - circle["p"][0][0] == pytest.approx(circle["p"][1][1] - circle["p"][0][1], abs=1)
	# the main color menu sets the shapes' border too
	app.click("#tb-hw-color .block-select-btn")
	app.click('[data-hw-color="#2e7d32"]')
	assert app.evaluate("handwritingState.colors.shape") == "#2e7d32"
	# a typed radius that isn't a number is marked, not taken (the rectangle's setting: shown with it)
	pick_shape(app, "shape-rect")
	app.click("#tb-hw-shapes-btn")
	app.fill("#tb-hw-shape-radius", "abc")
	assert "invalid" in app.get_attribute("#tb-hw-shape-radius", "class")
	assert app.evaluate("handwritingState.shape.radius") == 12


def test_line_aligns_within_its_radius(app):
	new_handwriting(app)
	pick_shape(app, "shape-line")
	app.click("#tb-hw-shapes-btn")
	assert app.locator("#tb-hw-shape-align").is_checked()
	assert app.locator('[data-shape-for="shape-line"]').is_visible()
	assert not app.locator('[data-shape-for="shape-rect"]').is_visible()
	assert not app.locator("#tb-hw-shape-fill-section").is_visible()  # nothing to fill
	app.fill("#tb-hw-shape-snap", "10")
	app.keyboard.press("Escape")
	# 5° off horizontal: aligned
	shape_drag(app, (100, 100), (300, 117))
	line = shapes(app)[0]
	assert line["p"][1][1] == pytest.approx(100, abs=0.2)
	# 20° off: within no 45° step's 10°, left as drawn
	shape_drag(app, (100, 200), (300, 273))
	line = shapes(app)[1]
	assert line["p"][1][1] == pytest.approx(273, abs=1)
	# near the diagonal: on it
	shape_drag(app, (100, 300), (200, 395))
	line = shapes(app)[2]
	assert line["p"][1][0] - line["p"][0][0] == pytest.approx(line["p"][1][1] - line["p"][0][1], abs=0.5)
	# Align off: as drawn
	app.click("#tb-hw-shapes-btn")
	app.uncheck("#tb-hw-shape-align")
	assert app.locator("#tb-hw-shape-snap").is_disabled()
	app.keyboard.press("Escape")
	shape_drag(app, (100, 400), (300, 417))
	assert shapes(app)[3]["p"][1][1] == pytest.approx(417, abs=1)


def test_shapes_are_erased_selected_and_moved(app):
	new_handwriting(app)
	app.click("#tb-hw-shapes-btn")
	app.click('#tb-hw-shape-fill [data-shape-fill="#ffeb3b"]')
	app.click('#tb-hw-shapes [data-hw-tool="shape-rect"]')
	shape_drag(app, (100, 100), (200, 200))
	shape_drag(app, (300, 100), (400, 200))
	# a filled shape is erased from inside it
	app.click('#sub-bar [data-hw-tool="eraser"]')
	app.mouse.click(app.locator(SURFACE).bounding_box()["x"] + 150, app.locator(SURFACE).bounding_box()["y"] + 150)
	assert len(shapes(app)) == 1
	# selected by its outline, moved as a whole
	app.click('#sub-bar [data-hw-tool="select-rect"]')
	drag(app, (280, 80), (420, 220))
	assert selected_count(app) == 1
	drag(app, (350, 150), (350, 250))
	moved = shapes(app)[0]
	assert moved["p"][0][:2] == pytest.approx([300, 200], abs=1)
	assert moved["p"][1][:2] == pytest.approx([400, 300], abs=1)
	# and the right-click circle has the shapes
	app.keyboard.press("Escape")
	box = app.locator(SURFACE).bounding_box()
	app.mouse.click(box["x"] + 500, box["y"] + 400, button="right")
	app.click('.hw-radial [data-hw-radial-tool="shape-ellipse"]')
	assert app.evaluate("handwritingState.tool") == "shape-ellipse"


# the Pan tool, and undo first in the toolbar (phones)
def touch(page, kind, x, y, pointer_id=3):
	page.evaluate("""([kind, x, y, id]) => {
		const surface = document.querySelector('.editor-pane.focused .hw-surface');
		surface.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch',
			isPrimary: true, clientX: x, clientY: y, button: kind === 'pointermove' ? -1 : 0, buttons: kind === 'pointerup' ? 0 : 1 }));
	}""", [kind, x, y, pointer_id])


def test_pan_tool_moves_the_canvas_with_a_finger_pen_or_mouse(app):
	new_handwriting(app, size="A4")
	app.click("#tb-hw-add-page")
	app.evaluate("focusedPane.hw.scroll.scrollTop = 0")
	app.click('#sub-bar [data-hw-tool="pan"]')
	assert app.evaluate("handwritingState.tool") == "pan"
	assert "space-pan" in app.get_attribute(SURFACE, "class")  # the hand
	# the mouse
	view = app.evaluate("(() => { const r = focusedPane.hw.scroll.getBoundingClientRect(); return {x: r.left, y: r.top} })()")
	app.mouse.move(view["x"] + 300, view["y"] + 400)
	app.mouse.down()
	app.mouse.move(view["x"] + 300, view["y"] + 250, steps=4)
	app.mouse.up()
	assert scrolled(app) == pytest.approx(150, abs=2)
	# a finger (without any pen seen), as on a phone
	touch(app, "pointerdown", view["x"] + 300, view["y"] + 400)
	touch(app, "pointermove", view["x"] + 300, view["y"] + 300)
	touch(app, "pointerup", view["x"] + 300, view["y"] + 300)
	assert scrolled(app) == pytest.approx(250, abs=2)
	assert strokes(app) == []
	# a color: back to drawing with the last pen
	app.click("#tb-hw-color .block-select-btn")
	app.click('[data-hw-color="#d32f2f"]')
	assert app.evaluate("handwritingState.tool") == "ballpen"
	assert "space-pan" not in app.get_attribute(SURFACE, "class")
	# in the right-click circle too
	box = app.locator(SURFACE).bounding_box()
	app.mouse.click(view["x"] + 300, view["y"] + 300, button="right")
	app.click('.hw-radial [data-hw-radial-tool="pan"]')
	assert app.evaluate("handwritingState.tool") == "pan"


def test_undo_is_on_the_bottom_bar_on_a_phone(app):
	new_handwriting(app)
	app.set_viewport_size({"width": 390, "height": 844})
	app.wait_for_timeout(200)
	mouse_stroke(app, [(40, 40), (120, 60)])
	undo = app.locator("#tb-hw-undo").bounding_box()
	# on the view's bar at the bottom left, between the pages and the zoom, big enough for a finger
	assert app.evaluate("document.getElementById('tb-hw-undo').closest('#hw-float-bar') !== null")
	assert undo["x"] + undo["width"] <= 390 and undo["y"] + undo["height"] <= 844
	assert undo["width"] >= 30
	app.evaluate("document.getElementById('notifications-container').replaceChildren()")  # (over the bottom of a phone)
	app.click("#tb-hw-undo")
	assert strokes(app) == []


# a journal written full: the memory stays bounded (WebKit kills a tab whose canvases add up to too much)
def canvases(page):
	return page.evaluate("handwritingMemoryStats()")


def test_a_full_journal_keeps_its_canvases_bounded(app):
	app.evaluate("autosaveEnabled = 1")
	new_handwriting(app, size="A4")
	open_pages(app)
	app.evaluate("generateHandwritingStress(12, 600)")
	app.wait_for_function("document.querySelectorAll('#file-tree .hw-page-row').length === 13")
	start = canvases(app)
	assert start["strokes"] == 12 * 600
	# every canvas made from now on, dropped or not: the pixels they hold
	app.evaluate("""() => {
		window.__made = [];
		const create = document.createElement.bind(document);
		document.createElement = (tag, ...rest) => {
			const el = create(tag, ...rest);
			if ( String(tag).toLowerCase() === 'canvas' ) { window.__made.push(el) }
			return el;
		};
	}""")
	held = "() => window.__made.reduce((sum, c) => sum + c.width * c.height, 0) / 1e6"
	# scrolled through every page, a realign after each scroll (as WebKit does by itself)
	for i in range(13):
		app.evaluate("(i) => { goToPage(i); realignHandwriting(focusedPane) }", i)
	# strokes written on the first page
	app.evaluate("goToPage(0)")
	first = page_box(app, 0)
	surface = app.locator(SURFACE).bounding_box()
	for i in range(20):
		x, y = first["x"] - surface["x"] + 60 + i * 8, first["y"] - surface["y"] + 80
		mouse_stroke(app, [(x, y), (x + 4, y + 15)])
	written(app)
	app.wait_for_function("!focusedPane.hw.thumbsDeferred")
	app.wait_for_timeout(100)
	end = canvases(app)
	assert end["strokes"] == 12 * 600 + 20
	assert len(stored_strokes(app)) == 12 * 600 + 20
	# the view's two canvases (made anew by every realign) and the first page's thumbnail redrawn: the dropped ones
	# hold no pixels, nothing piled up
	assert end["canvases"] <= start["canvases"] + 2
	assert end["canvasMegapixels"] <= start["canvasMegapixels"] * 1.1 + 0.1
	assert app.evaluate(held) <= end["canvasMegapixels"] + 0.1


def test_written_and_autosaved_once_the_pen_rests(app):
	app.evaluate("autosaveEnabled = 1")
	new_handwriting(app)
	mouse_stroke(app, [(40, 40), (120, 60)])
	# not on every stroke: a moment later
	assert app.evaluate("focusedPane.hw.unwritten && focusedPane.hw.autosaveDue")
	assert app.evaluate("getActiveTab().dirty")
	written(app)
	assert len(stored_strokes(app)) == 1
	assert not app.evaluate("getActiveTab().dirty")
	# saved by hand right after drawing: with the stroke just drawn
	app.evaluate("autosaveEnabled = 0")
	mouse_stroke(app, [(40, 90), (120, 110)])
	app.click("#save-btn")
	html = stored(app, "sketch")
	assert len([s for p in decoded(app, html)["pages"] for s in p["strokes"]]) == 2
	# another document opened in the pane right after drawing: the stroke is kept
	mouse_stroke(app, [(40, 140), (120, 160)])
	app.evaluate("openDocumentInTab('plan')")
	app.evaluate("openDocumentInTab('sketch')")
	app.wait_for_selector(SURFACE)
	assert len(strokes(app)) == 3


def test_a_stroke_is_drawn_without_redrawing_the_rest(app):
	new_handwriting(app)
	mouse_stroke(app, [(40, 40), (120, 60)])
	app.evaluate("""() => {
		window.__fullDraws = 0;
		const draw = drawHandwriting;
		drawHandwriting = (pane) => { window.__fullDraws++; return draw(pane) };
	}""")
	mouse_stroke(app, [(40, 90), (120, 110)])
	assert app.evaluate("window.__fullDraws") == 0
	# the highlighter goes under the ink: drawn anew
	app.click('[data-hw-tool="highlighter"]')
	mouse_stroke(app, [(40, 140), (120, 140)])
	assert app.evaluate("window.__fullDraws") >= 1
	assert len(strokes(app)) == 3


def test_the_opened_page_is_remembered_and_synced(app):
	app.evaluate("localStorage.setItem('__handwritingPageView__', 'single')")
	new_handwriting(app, size="A5")
	app.click("#tb-hw-add-page")
	app.click("#tb-hw-add-page")
	app.evaluate("goToPage(1)")
	doc_id, page_id = app.evaluate("[getActiveTab().docId, focusedPane.hw.doc.pages[1].id]")
	app.wait_for_function("([d, p]) => readJsonSetting('__handwritingOpenPage__')[d] === p", arg=[doc_id, page_id])
	# it goes with the settings to the cloud (not a device-only key)
	assert not app.evaluate("isDeviceOnlyKey('__handwritingOpenPage__')")
	assert "__handwritingOpenPage__" in app.evaluate("getAllLocalStorageItems()")
	# opened again: on that page
	app.evaluate("openDocumentInTab('plan')")
	app.evaluate("openDocumentInTab('sketch')")
	app.wait_for_selector(SURFACE)
	assert app.locator("#tb-hw-page-label").text_content() == "2 / 3"
	assert app.locator(".hw-page").get_attribute("data-page-id") == page_id
	# another device chose the third page: opened there
	third = app.evaluate("focusedPane.hw.doc.pages[2].id")
	app.evaluate("([d, p]) => localStorage.setItem('__handwritingOpenPage__', JSON.stringify({[d]: p}))", [doc_id, third])
	app.evaluate("openDocumentInTab('plan')")
	app.evaluate("openDocumentInTab('sketch')")
	app.wait_for_selector(SURFACE)
	assert app.locator("#tb-hw-page-label").text_content() == "3 / 3"


def test_a_locked_page_cannot_be_changed_until_unlocked(app):
	new_handwriting(app)
	mouse_stroke(app, [(40, 40), (120, 60)])
	assert app.locator("#tb-hw-lock").text_content() == "🔓"
	app.click("#tb-hw-lock")
	assert app.evaluate("focusedPane.hw.doc.pages[0].lock") == "*"
	assert app.locator("#tb-hw-lock").get_attribute("aria-pressed") == "true"
	# no drawing, erasing, renaming or deleting on it
	mouse_stroke(app, [(40, 90), (120, 110)])
	assert len(strokes(app)) == 1
	app.click('[data-hw-tool="eraser"]')
	mouse_stroke(app, [(30, 50), (130, 50)])
	assert len(strokes(app)) == 1
	app.evaluate("renamePage(0, 'Cover')")
	assert app.evaluate("focusedPane.hw.doc.pages[0].name || ''") == ""
	app.click("#save-btn")
	assert stored_data(app)["pages"][0]["lock"] == "*"
	# in the side bar: marked, and unlocked from its menu
	open_pages(app)
	assert app.locator("#file-tree .hw-page-row .hw-page-lock").count() == 1
	app.locator("#file-tree .hw-page-row").nth(0).click(button="right")
	app.locator("#context-menu button", has_text="Unlock page").click()
	assert app.evaluate("focusedPane.hw.doc.pages[0].lock") is None
	app.click('[data-hw-tool="ballpen"]')
	mouse_stroke(app, [(40, 90), (120, 110)])
	assert len(strokes(app)) == 2
