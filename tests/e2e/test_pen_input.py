"""
Pen and finger on a handwriting canvas (handwriting.js): with "only a pen draws" (Settings > Handwriting, on by default
on a touch-first device) a finger scrolls and zooms, off it draws until a pen has been used; a hovering pen shows where
it will draw; a pen's barrel button erases (and doesn't open the circle of tools).
"""
import pytest

from tests.e2e.test_handwriting import SURFACE, new_handwriting, pen_stroke, strokes

pytest.importorskip("playwright")

HINT = "Only a pen draws here"


def open_app(browser, server, coarse):
	context = browser.new_context(viewport={"width": 1400, "height": 900})
	if coarse is not None:
		# a tablet (or not): what the device default is read from
		context.add_init_script(f"""(() => {{
			const real = window.matchMedia.bind(window);
			window.matchMedia = (q) => q === "(pointer: coarse)" ? {{ matches: {str(coarse).lower()}, media: q, addEventListener() {{}}, removeEventListener() {{}} }} : real(q);
			Object.defineProperty(navigator, "maxTouchPoints", {{ get: () => {5 if coarse else 0} }});
		}})()""")
	page = context.new_page()
	page.errors = []
	page.on("pageerror", lambda e: page.errors.append(str(e)))
	page.goto(server)
	page.evaluate("""() => {
		localStorage.clear();
		localStorage.setItem("__userConsent__", "1");
	}""")
	page.reload()
	return context, page


@pytest.fixture
def desktop(browser, server):
	context, page = open_app(browser, server, coarse=False)
	yield page
	assert page.errors == []
	context.close()


@pytest.fixture
def tablet(browser, server):
	context, page = open_app(browser, server, coarse=True)
	yield page
	assert page.errors == []
	context.close()


def finger_stroke(page, points, pointer_id=3):
	page.evaluate("""([points, id]) => {
		const surface = document.querySelector('.editor-pane.focused .hw-surface');
		const rect = surface.getBoundingClientRect();
		const event = (type, [x, y]) => surface.dispatchEvent(new PointerEvent(type, {
			bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: true,
			clientX: rect.left + x, clientY: rect.top + y, pressure: type === 'pointerup' ? 0 : 0.5,
			button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1,
		}));
		event('pointerdown', points[0]);
		points.slice(1).forEach(p => event('pointermove', p));
		event('pointerup', points.at(-1));
	}""", [points, pointer_id])


def pen_event(page, type, x, y, buttons=0, button=-1, pressure=0):
	page.evaluate("""([type, x, y, buttons, button, pressure]) => {
		const surface = document.querySelector('.editor-pane.focused .hw-surface');
		const rect = surface.getBoundingClientRect();
		surface.dispatchEvent(new PointerEvent(type, {
			bubbles: true, cancelable: true, pointerId: 7, pointerType: 'pen', isPrimary: true,
			clientX: rect.left + x, clientY: rect.top + y, pressure, button, buttons,
		}));
	}""", [type, x, y, buttons, button, pressure])


def hint_count(page):
	return page.locator(".notification-container", has_text=HINT).count()


def test_on_by_default_on_a_tablet_fingers_scroll(tablet):
	new_handwriting(tablet)
	assert tablet.evaluate("handwritingPenOnly()") is True
	finger_stroke(tablet, [[100, 100], [160, 140]])
	assert strokes(tablet) == []
	# told once a session why the finger didn't draw
	assert hint_count(tablet) == 1
	finger_stroke(tablet, [[100, 200], [160, 240]])
	assert hint_count(tablet) == 1
	assert strokes(tablet) == []
	# the pen draws
	pen_stroke(tablet, [[100, 100, 0.5], [160, 140, 0.5]])
	assert len(strokes(tablet)) == 1


def test_off_by_default_on_a_desktop_a_finger_draws_until_a_pen_is_used(desktop):
	new_handwriting(desktop)
	assert desktop.evaluate("handwritingPenOnly()") is False
	finger_stroke(desktop, [[100, 100], [160, 140]])
	assert len(strokes(desktop)) == 1
	assert hint_count(desktop) == 0
	# once a pen has been used, a finger is a resting palm
	pen_stroke(desktop, [[100, 200, 0.5], [160, 240, 0.5]])
	finger_stroke(desktop, [[300, 100], [360, 140]])
	assert len(strokes(desktop)) == 2


def test_the_setting_is_kept_on_this_device(tablet):
	new_handwriting(tablet)
	tablet.evaluate("createSettingsModal()")
	assert tablet.locator("#setting-hw-pen-only").is_checked()
	tablet.uncheck("#setting-hw-pen-only")
	assert tablet.evaluate("localStorage.getItem('__handwritingPenOnly__')") == "0"
	tablet.evaluate("closeAllModals()")
	finger_stroke(tablet, [[100, 100], [160, 140]])
	assert len(strokes(tablet)) == 1
	tablet.evaluate("createSettingsModal()")
	tablet.check("#setting-hw-pen-only")
	assert tablet.evaluate("localStorage.getItem('__handwritingPenOnly__')") == "1"


def test_a_hovering_pen_shows_where_it_draws(desktop):
	new_handwriting(desktop)
	desktop.click('[data-hw-tool="ballpen"]')
	pen_event(desktop, "pointermove", 120, 130)
	hover = desktop.evaluate("focusedPane.hw.hover")
	assert hover["eraser"] is False
	assert hover["at"] == pytest.approx([120, 130], abs=1)
	# the eraser end hovering: the eraser's circle
	pen_event(desktop, "pointermove", 125, 130, buttons=32)
	assert desktop.evaluate("focusedPane.hw.hover.eraser") is True
	# out of range: gone
	pen_event(desktop, "pointerleave", 125, 130)
	assert desktop.evaluate("focusedPane.hw.hover") is None
	# touching down: gone too, and drawing
	pen_event(desktop, "pointermove", 120, 130)
	pen_stroke(desktop, [[120, 130, 0.5], [180, 130, 0.5]])
	assert desktop.evaluate("focusedPane.hw.hover") is None
	assert len(strokes(desktop)) == 1
	# a mouse has its own cursor
	desktop.mouse.move(*(lambda b: (b["x"] + 200, b["y"] + 200))(desktop.locator(SURFACE).bounding_box()))
	assert desktop.evaluate("focusedPane.hw.hover") is None


def test_the_barrel_button_erases(desktop):
	new_handwriting(desktop)
	pen_stroke(desktop, [[100, 100, 0.5], [100, 160, 0.5]])
	assert len(strokes(desktop)) == 1
	pen_event(desktop, "pointerdown", 70, 130, buttons=2, button=2, pressure=0.5)
	pen_event(desktop, "pointermove", 130, 130, buttons=2, pressure=0.5)
	desktop.evaluate("""() => document.querySelector('.editor-pane.focused .hw-surface').dispatchEvent(
		new PointerEvent('contextmenu', { bubbles: true, cancelable: true, pointerType: 'pen', button: 2 }))""")
	pen_event(desktop, "pointerup", 130, 130, buttons=0, button=2)
	assert strokes(desktop) == []
	assert desktop.locator(".hw-radial").count() == 0
	assert desktop.evaluate("handwritingState.tool") != "eraser"
