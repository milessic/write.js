"""
Copy, cut and paste of a handwriting selection (handwriting.js): Ctrl+C / Ctrl+X / Ctrl+V, the toolbar's buttons and
the circle's, through the system clipboard; a paste lands under the pointer (or where the strokes were, a bit lower),
selected, undoable. A pen held still opens the circle.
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
	assert app.locator("#tb-hw-paste").is_visible()  # always: the system clipboard may have something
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
	# the toolbar's Paste: the clipboard can't be read here (no permission), the window's copy from the paste box;
	# where it was, a bit lower and to the right on the same page
	app.click("#tb-hw-paste")
	app.click(".hw-paste-box .hw-paste-last")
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
	app.click(".hw-paste-box .hw-paste-last")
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
	app.click(".hw-paste-box .hw-paste-last")
	assert len(strokes(app)) == 1


@pytest.fixture
def clip(browser, server):
	# the app with the system clipboard readable and writable (the app fixture's isn't: the window's clipboard is used)
	context = browser.new_context(viewport={"width": 1400, "height": 900}, permissions=["clipboard-read", "clipboard-write"])
	page = context.new_page()
	page.errors = []
	page.on("pageerror", lambda e: page.errors.append(str(e)))
	page.goto(server)
	page.evaluate("""() => {
		localStorage.clear();
		localStorage.setItem("__userConsent__", "1");
		localStorage.setItem("__topBar__", "1");
		localStorage.setItem("__autosave__", "0");
	}""")
	page.reload()
	yield page
	assert page.errors == []
	context.close()


def system_clipboard_html(page):
	return page.evaluate("""async () => {
		const [item] = await navigator.clipboard.read();
		return item.types.includes("text/html") ? await (await item.getType("text/html")).text() : null;
	}""")


def test_toolbar_copy_and_paste_use_the_system_clipboard(clip):
	new_handwriting(clip)
	mouse_stroke(clip, [(50, 50), (100, 60)])
	clip.click('#sub-bar [data-hw-tool="select-rect"]')
	drag(clip, (30, 30), (130, 90))
	clip.click("#tb-hw-copy")
	clip.wait_for_function("navigator.clipboard.read().then(async ([i]) => i.types.includes('text/html') && (await (await i.getType('text/html')).text()).includes('data-writejs-strokes'))")
	# as another window of Write.JS: only the system clipboard has them
	clip.evaluate("handwritingClipboard = null; handwritingClipboardJson = ''")
	new_handwriting(clip, name="other")
	clip.click("#tb-hw-paste")
	clip.wait_for_function("focusedPane.hw.doc.pages[0].strokes.length === 1")
	assert selected_count(clip) == 1


def test_keyboard_copy_puts_the_strokes_in_the_system_clipboard(clip):
	new_handwriting(clip)
	mouse_stroke(clip, [(50, 50), (100, 60)])
	clip.click('#sub-bar [data-hw-tool="select-rect"]')
	drag(clip, (30, 30), (130, 90))
	clip.keyboard.press("Control+c")
	clip.wait_for_function("handwritingClipboard?.strokes.length === 1")
	assert "data-writejs-strokes" in system_clipboard_html(clip)


def test_paste_takes_what_the_system_clipboard_has(clip):
	new_handwriting(clip)
	mouse_stroke(clip, [(50, 50), (100, 60)])
	clip.click('#sub-bar [data-hw-tool="select-rect"]')
	drag(clip, (30, 30), (130, 90))
	clip.click("#tb-hw-copy")
	clip.wait_for_function("navigator.clipboard.read().then(async ([i]) => i.types.includes('text/html') && (await (await i.getType('text/html')).text()).includes('data-writejs-strokes'))")
	# then text copied elsewhere: no strokes to paste
	clip.evaluate("navigator.clipboard.writeText('some text')")
	clip.click("#tb-hw-paste")
	clip.wait_for_selector("text=Nothing to paste")
	assert len(strokes(clip)) == 1


def test_pen_held_still_opens_the_circle(app):
	new_handwriting(app)
	hold = """([x, y, moveTo]) => {
		const surface = document.querySelector('.editor-pane.focused .hw-surface');
		const rect = surface.getBoundingClientRect();
		const event = (type, px, py) => surface.dispatchEvent(new PointerEvent(type, {
			bubbles: true, cancelable: true, pointerId: 9, pointerType: 'pen', isPrimary: true, pressure: .5,
			clientX: rect.left + px, clientY: rect.top + py, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
		}));
		window.holdPen = { up: () => event('pointerup', moveTo[0], moveTo[1]) };
		event('pointerdown', x, y);
		event('pointermove', x + 2, y + 1);  // a pen never rests quite still
		if ( moveTo[0] !== x ) { event('pointermove', moveTo[0], moveTo[1]) }
	}"""
	# moved: a stroke, no circle
	app.evaluate(hold, [100, 100, [200, 140]])
	app.wait_for_timeout(1600)
	assert app.locator(".hw-radial").count() == 0
	app.evaluate("holdPen.up()")
	assert len(strokes(app)) == 1
	# held still for 1.4 seconds: the circle where the pen is, nothing drawn
	app.evaluate(hold, [300, 300, [300, 300]])
	app.wait_for_timeout(1000)
	assert app.locator(".hw-radial").count() == 0
	app.wait_for_selector(".hw-radial", timeout=1500)
	app.evaluate("holdPen.up()")
	assert len(strokes(app)) == 1
	box = app.locator(".hw-radial").bounding_box()
	surface = app.locator(SURFACE).bounding_box()
	assert box["x"] + box["width"] / 2 == pytest.approx(surface["x"] + 300, abs=2)
	# its Paste is always there
	assert app.locator(".hw-radial-edit button:has-text('Paste')").is_enabled()


def test_paste_box_where_the_clipboard_cannot_be_read(app):
	# (no clipboard permission, as on http: the system's own Paste goes into the box)
	new_handwriting(app)
	mouse_stroke(app, [(50, 50), (100, 60)])
	app.click('#sub-bar [data-hw-tool="select-rect"]')
	drag(app, (30, 30), (130, 90))
	json = app.evaluate("copySelection()")
	app.evaluate("handwritingClipboard = null; handwritingClipboardJson = ''")
	new_handwriting(app, name="other")
	app.click("#tb-hw-paste")
	app.wait_for_selector(".hw-paste-box .hw-paste-target:focus")
	assert app.locator(".hw-paste-box .hw-paste-last").count() == 0  # nothing copied in this window
	# the box is above the Paste button (on the clipboard's bar at the bottom)
	button = app.locator("#tb-hw-paste").bounding_box()
	box = app.locator(".hw-paste-box").bounding_box()
	assert box["y"] + box["height"] <= button["y"]
	app.evaluate("""(json) => {
		const data = new DataTransfer();
		data.setData("text/html", handwritingClipboardHtml(json));
		document.querySelector(".hw-paste-target").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	}""", json)
	assert len(strokes(app)) == 1
	assert app.locator(".hw-paste-box").count() == 0
	# Esc closes it
	app.click("#tb-hw-paste")
	app.wait_for_selector(".hw-paste-box .hw-paste-target:focus")
	app.keyboard.press("Escape")
	assert app.locator(".hw-paste-box").count() == 0


def test_copy_without_the_clipboard_api_uses_the_copy_command(clip):
	new_handwriting(clip)
	mouse_stroke(clip, [(50, 50), (100, 60)])
	clip.click('#sub-bar [data-hw-tool="select-rect"]')
	drag(clip, (30, 30), (130, 90))
	clip.evaluate("navigator.clipboard.writeText('before')")
	# as on http: no navigator.clipboard.write
	clip.evaluate("Object.defineProperty(navigator.clipboard, 'write', { value: undefined, configurable: true })")
	clip.click("#tb-hw-copy")
	assert "data-writejs-strokes" in system_clipboard_html(clip)
