"""
Copy, cut and paste of a handwriting selection (handwriting.js): Ctrl+C / Ctrl+X / Ctrl+V, the toolbar's buttons and
the circle's; a paste lands under the pointer (or where the strokes were, a bit lower), selected, undoable.
"""
import pytest

from tests.e2e.test_doc_title import app  # noqa: F401
from tests.e2e.test_handwriting import SURFACE, drag, mouse_stroke, new_handwriting, selected_count, strokes

pytest.importorskip("playwright")


def test_copy_and_paste_under_the_pointer(app):
	app.evaluate("autosaveEnabled = 1")
	new_handwriting(app)
	mouse_stroke(app, [(50, 50), (100, 60)])
	mouse_stroke(app, [(300, 300), (350, 310)])
	app.click('#sub-bar [data-hw-tool="select-rect"]')
	assert not app.locator("#tb-hw-paste").is_visible()  # nothing copied yet
	drag(app, (30, 30), (130, 90))
	assert app.locator("#tb-hw-copy").is_visible()
	app.keyboard.press("Control+c")
	app.wait_for_function("handwritingClipboard?.strokes.length === 1")
	assert app.locator("#tb-hw-paste").is_visible()
	assert len(strokes(app)) == 2  # copy changes nothing
	# pasted under the pointer, selected
	box = app.locator(SURFACE).bounding_box()
	app.mouse.move(box["x"] + 400, box["y"] + 150)
	app.keyboard.press("Control+v")
	app.wait_for_function("focusedPane.hw.doc.pages[0].strokes.length === 3")
	after = strokes(app)
	pasted = after[2]
	xs = [p[0] for p in pasted["p"]]
	ys = [p[1] for p in pasted["p"]]
	assert (min(xs) + max(xs)) / 2 == pytest.approx(400, abs=2)
	assert (min(ys) + max(ys)) / 2 == pytest.approx(150, abs=2)
	assert pasted["c"] == after[0]["c"] and pasted["t"] == after[0]["t"]
	assert selected_count(app) == 1
	# undoable
	app.keyboard.press("Control+z")
	assert len(strokes(app)) == 2


def test_cut_and_paste_from_the_toolbar(app):
	app.evaluate("autosaveEnabled = 1")
	new_handwriting(app)
	mouse_stroke(app, [(50, 50), (100, 60)])
	mouse_stroke(app, [(300, 300), (350, 310)])
	before = strokes(app)
	app.click('#sub-bar [data-hw-tool="select-rect"]')
	drag(app, (30, 30), (130, 90))
	app.click("#tb-hw-cut")
	assert len(strokes(app)) == 1
	assert selected_count(app) == 0
	# the toolbar's Paste: where it was, a bit lower and to the right on the same page
	app.click("#tb-hw-paste")
	after = strokes(app)
	assert len(after) == 2
	assert after[1]["p"][0][:2] == pytest.approx([before[0]["p"][0][0] + 16, before[0]["p"][0][1] + 16], abs=1)
	assert selected_count(app) == 1
	# the cut is undoable too
	app.keyboard.press("Control+z")
	app.keyboard.press("Control+z")
	assert len(strokes(app)) == 2


def test_cut_with_the_keyboard_and_the_circle(app):
	app.evaluate("autosaveEnabled = 1")
	new_handwriting(app)
	mouse_stroke(app, [(50, 50), (100, 60)])
	app.click('#sub-bar [data-hw-tool="select-rect"]')
	drag(app, (30, 30), (130, 90))
	app.keyboard.press("Control+x")
	app.wait_for_function("handwritingClipboard?.strokes.length === 1")
	assert len(strokes(app)) == 0
	# the circle's Paste: where it was opened
	box = app.locator(SURFACE).bounding_box()
	app.mouse.click(box["x"] + 250, box["y"] + 250, button="right")
	app.click(".hw-radial-edit button:has-text('Paste')")
	pasted = strokes(app)
	assert len(pasted) == 1
	xs = [p[0] for p in pasted[0]["p"]]
	assert (min(xs) + max(xs)) / 2 == pytest.approx(250, abs=2)
	# Cut and Copy there only with a selection
	app.keyboard.press("Escape")
	app.mouse.click(box["x"] + 250, box["y"] + 400, button="right")
	assert app.locator(".hw-radial-edit button:has-text('Copy')").is_disabled()


def test_copy_but_not_cut_from_a_locked_page(app):
	app.evaluate("autosaveEnabled = 1")
	new_handwriting(app)
	mouse_stroke(app, [(50, 50), (100, 60)])
	before = strokes(app)
	app.evaluate("setPageLock(0, true)")
	app.click('#sub-bar [data-hw-tool="select-rect"]')
	# selected on the locked page
	drag(app, (30, 30), (130, 90))
	assert selected_count(app) == 1
	assert app.locator("#tb-hw-cut").is_disabled()
	# not moved, not cut, not deleted
	drag(app, (70, 55), (170, 105))
	assert strokes(app) == before
	app.keyboard.press("Control+x")
	app.keyboard.press("Delete")
	app.wait_for_timeout(150)
	assert strokes(app) == before
	# copied: pasted onto another document's page
	app.keyboard.press("Control+c")
	app.wait_for_function("handwritingClipboard?.strokes.length === 1")
	new_handwriting(app, name="other")
	app.click("#tb-hw-paste")
	assert len(strokes(app)) == 1
