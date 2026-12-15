"""
The handwriting tools' keys (handwriting.js): V Pan, N Pen, B Pencil, M Marker, , Highlighter, J / K the selections, L Eraser,
[ / ] the width down and up, X the color swapped with the second color (as in Krita or Photoshop).
"""
import pytest

from tests.e2e.test_doc_title import app  # noqa: F401
from tests.e2e.test_handwriting import SURFACE, drag, mouse_stroke, new_handwriting, selected_count, strokes

pytest.importorskip("playwright")


def tool(app):
	return app.evaluate("handwritingState.tool")


def test_tool_keys(app):
	new_handwriting(app)
	app.locator(SURFACE).click()
	for key, name in [("v", "pan"), ("n", "ballpen"), ("b", "pencil"), ("m", "marker"), ("Comma", "highlighter"),
			("j", "select-rect"), ("k", "select-lasso"), ("l", "eraser"), ("N", "ballpen")]:
		app.keyboard.press(key)
		assert tool(app) == name, key
	assert app.locator('#sub-bar [data-hw-tool="ballpen"]').get_attribute("aria-pressed") == "true"


def test_tool_keys_ignored_while_typing(app):
	new_handwriting(app)
	app.keyboard.press("n")
	app.evaluate("""() => {
		const input = document.createElement("input");
		input.id = "probe";
		document.body.append(input);
	}""")
	app.focus("#probe")
	app.keyboard.type("vbl[")
	assert tool(app) == "ballpen"
	assert app.evaluate("handwritingState.widths.ballpen") == "M"


def test_brackets_change_the_width(app):
	new_handwriting(app)
	app.keyboard.press("n")
	app.evaluate("setHandwritingWidth('M')")
	app.keyboard.press("BracketRight")
	assert app.evaluate("handwritingState.widths.ballpen") == "L"
	app.keyboard.press("BracketRight")
	assert app.evaluate("handwritingState.widths.ballpen") == "L"  # the thickest stays
	app.keyboard.press("BracketLeft")
	app.keyboard.press("BracketLeft")
	app.keyboard.press("BracketLeft")
	assert app.evaluate("handwritingState.widths.ballpen") == "S"
	assert app.locator("#tb-hw-width-label").text_content() == "S"


def test_brackets_restyle_a_selection(app):
	new_handwriting(app)
	app.keyboard.press("n")
	app.evaluate("setHandwritingWidth('M')")
	mouse_stroke(app, [(50, 50), (100, 60)])
	app.keyboard.press("j")
	drag(app, (30, 30), (130, 90))
	assert selected_count(app) == 1
	app.keyboard.press("BracketRight")
	assert strokes(app)[0]["w"] == pytest.approx(1.8)


def test_x_swaps_with_the_second_color(app):
	new_handwriting(app)
	app.keyboard.press("n")
	app.evaluate("setHandwritingColor('#1e5bd8'); setHandwritingColor2('#2e7d32')")
	app.keyboard.press("x")
	assert app.evaluate("handwritingState.colors.ballpen") == "#2e7d32"
	assert app.evaluate("handwritingState.colors2.ballpen") == "#1e5bd8"
	mouse_stroke(app, [(50, 50), (100, 60)])
	assert strokes(app)[0]["c"] == "#2e7d32"
	app.keyboard.press("x")
	assert app.evaluate("handwritingState.colors.ballpen") == "#1e5bd8"
	# each pen keeps its own pair; the eraser gives the pen back
	app.keyboard.press("Comma")
	highlight = app.evaluate("[handwritingState.colors.highlighter, handwritingState.colors2.highlighter]")
	app.keyboard.press("l")
	app.keyboard.press("x")
	assert tool(app) == "highlighter"
	assert app.evaluate("[handwritingState.colors2.highlighter, handwritingState.colors.highlighter]") == highlight
	assert app.evaluate("handwritingState.colors.ballpen") == "#1e5bd8"


def test_second_color_from_the_menu(app):
	new_handwriting(app)
	app.keyboard.press("n")
	app.click("#tb-hw-color .block-select-btn")
	app.click('#tb-hw-swatches [data-hw-color="#ef6c00"]', button="right")
	assert app.evaluate("handwritingState.colors2.ballpen") == "#ef6c00"
	assert "second" in app.locator('#tb-hw-swatches [data-hw-color="#ef6c00"]').get_attribute("class")
	before = app.evaluate("handwritingState.colors.ballpen")
	app.click("#tb-hw-color-swap")
	assert app.evaluate("handwritingState.colors.ballpen") == "#ef6c00"
	assert app.evaluate("handwritingState.colors2.ballpen") == before


def test_z_and_c_step_through_the_colors(app):
	new_handwriting(app)
	app.keyboard.press("n")
	palette = app.evaluate("[...handwritingColors, ...handwritingHighlights]")
	app.evaluate(f"setHandwritingColor('{palette[1]}')")
	app.keyboard.press("c")
	assert app.evaluate("handwritingState.colors.ballpen") == palette[2]
	app.keyboard.press("z")
	app.keyboard.press("z")
	assert app.evaluate("handwritingState.colors.ballpen") == palette[0]
	app.keyboard.press("z")  # round: the last one
	assert app.evaluate("handwritingState.colors.ballpen") == palette[-1]
	app.keyboard.press("c")
	assert app.evaluate("handwritingState.colors.ballpen") == palette[0]
	# Ctrl+Z stays undo
	mouse_stroke(app, [(50, 50), (100, 60)])
	app.keyboard.press("Control+z")
	assert len(strokes(app)) == 0
	assert app.evaluate("handwritingState.colors.ballpen") == palette[0]


def test_c_recolors_a_selection(app):
	new_handwriting(app)
	app.keyboard.press("n")
	app.evaluate("setHandwritingColor('ink')")
	mouse_stroke(app, [(50, 50), (100, 60)])
	app.keyboard.press("j")
	drag(app, (30, 30), (130, 90))
	app.keyboard.press("c")
	assert strokes(app)[0]["c"] == app.evaluate("handwritingColors[1]")
