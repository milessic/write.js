"""
Images (images.js, routers/images.py): uploaded to the server by a logged in user, a line of its own in a text document,
a picture on a handwriting page that a selection tool moves, resizes and deletes.
"""
import random
import re
import string
import struct
import time
import zlib

import pytest

from tests.e2e.test_doc_title import app  # noqa: F401
from tests.e2e.test_handwriting import SURFACE, drag, mouse_stroke, new_handwriting, strokes

pytest.importorskip("playwright")

PASSWORD = "ValidPass123!"
IMAGE_SRC = re.compile(r'^/api/images/[0-9a-f]{32}$')


def png(width, height):
	# a plain red PNG
	def chunk(kind, data):
		return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
	rows = b"".join(b"\x00" + b"\xd3\x2f\x2f" * width for _ in range(height))
	return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) \
		+ chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


IMAGE = {"name": "dot.png", "mimeType": "image/png", "buffer": png(40, 20)}


@pytest.fixture
def logged(browser, server):
	import httpx
	name = "img" + "".join(random.choice(string.ascii_lowercase) for _ in range(8))
	httpx.post(server + "api/auth/register", json={"username": name, "password": PASSWORD, "email": name + "@test.com"})
	context = browser.new_context(viewport={"width": 1400, "height": 900}, permissions=["clipboard-read", "clipboard-write"])
	time.sleep(1.1)  # tokens of one user made in the same second are the same
	context.request.post(server + "api/auth/login/submit", form={"username": name, "password": PASSWORD}, max_redirects=0)
	context.add_init_script("""if ( !localStorage.getItem("__userConsent__") ) {
		localStorage.setItem("__userConsent__", "1");
		localStorage.setItem("__topBar__", "1");
		localStorage.setItem("__autosave__", "0");
	}""")
	page = context.new_page()
	page.errors = []
	page.on("pageerror", lambda e: page.errors.append(str(e)))
	with page.expect_response(lambda r: "/api/auth/token/refresh" in r.url):
		page.goto(server)
	page.wait_for_function("typeof syncCloud === 'function' && !tokenRefresh")
	# the first sync, then the welcome is closed
	page.evaluate("syncCloud({ manual: true })")
	page.wait_for_function("!cloudSyncRunning")
	page.evaluate("""() => {
		closeAllModals();
		storageSet("__doc__plan", "<h1>Heading</h1><div>plan text</div><div><br></div><div>last</div>");
		openDocumentInTab("plan");
	}""")
	page.wait_for_function("getActiveTab()?.name === 'plan'")
	yield page
	assert page.errors == []
	context.close()


def caret_into(page, selector, at_end=True):
	page.evaluate("""([selector, atEnd]) => {
		const line = document.querySelector(selector);
		line.closest('.editor').focus();
		const range = document.createRange();
		range.selectNodeContents(line);
		range.collapse(!atEnd);
		getSelection().removeAllRanges();
		getSelection().addRange(range);
	}""", [selector, at_end])


def add_image(page, button, image=IMAGE):
	with page.expect_file_chooser() as chooser:
		page.click(button)
	with page.expect_response(lambda r: r.url.endswith("/api/images") and r.request.method == "POST"):
		chooser.value.set_files(image)


def lines(page):
	return page.evaluate("[...document.getElementById('editor').children].map(l => l.outerHTML)")


def test_text_image_is_a_line_under_the_caret(logged):
	caret_into(logged, "#editor > div")
	add_image(logged, "#tb-btn-image")
	logged.wait_for_function("document.querySelector('#editor img')?.complete")
	html = lines(logged)
	src = logged.evaluate("document.querySelector('#editor img').getAttribute('src')")
	assert IMAGE_SRC.match(src)
	assert html == ["<h1>Heading</h1>", "<div>plan text</div>", f'<div><img src="{src}" alt="dot.png"></div>', "<div><br></div>", "<div>last</div>"]
	# served by the server, as uploaded
	assert logged.evaluate("document.querySelector('#editor img').naturalWidth") == 40
	# the caret on the line under it
	assert logged.evaluate("getSelection().anchorNode === document.querySelector('#editor').children[3]")
	# the tab has changes to save
	assert logged.evaluate("getActiveTab().dirty")
	# kept with the document
	logged.click("#save-btn")
	assert f'<img src="{src}" alt="dot.png">' in logged.evaluate("storageGet('__doc__plan')")
	# undone as typing is
	logged.keyboard.press("Control+z")
	assert logged.locator("#editor img").count() == 0


def test_text_image_takes_an_empty_line(logged):
	caret_into(logged, "#editor > div:nth-of-type(2)")  # the empty line
	add_image(logged, "#tb-btn-image")
	logged.wait_for_function("document.querySelector('#editor img')")
	html = lines(logged)
	assert html[:2] == ["<h1>Heading</h1>", "<div>plan text</div>"]
	assert re.match(r'^<div><img src="/api/images/[0-9a-f]{32}" alt="dot.png"></div>$', html[2])
	assert html[3:] == ["<div>last</div>"]


def test_text_image_pasted_and_exported(logged):
	caret_into(logged, "#editor > div")
	with logged.expect_response(lambda r: r.url.endswith("/api/images")):
		logged.evaluate("""(bytes) => {
			const data = new DataTransfer();
			data.items.add(new File([new Uint8Array(bytes)], "shot.png", { type: "image/png" }));
			document.querySelector('#editor > div').dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
		}""", list(IMAGE["buffer"]))
	logged.wait_for_function("document.querySelector('#editor img')")
	src = logged.evaluate("document.querySelector('#editor img').getAttribute('src')")
	assert IMAGE_SRC.match(src)
	# exports point at the server
	origin = logged.evaluate("location.origin")
	assert f"![shot.png]({origin}{src})" in logged.evaluate("getContentAsMarkdown()")
	assert f'src="{origin}{src}"' in logged.evaluate("getDocumntContentToExport()")


def test_images_need_a_logged_in_user(app):  # noqa: F811
	app.evaluate("openDocumentInTab('plan')")
	app.click("#tb-btn-image")
	app.wait_for_selector("text=Log in to add images")
	assert app.locator("#editor img").count() == 0


def image_strokes(page):
	return [s for s in strokes(page) if s["t"] == "image"]


def corners(stroke):
	return [stroke["p"][0][:2], stroke["p"][1][:2]]


def test_handwriting_image_is_moved_resized_and_deleted(logged):
	new_handwriting(logged)
	add_image(logged, "#tb-hw-image")
	logged.wait_for_function("focusedPane.hw.selection?.strokes.size === 1")
	[image] = image_strokes(logged)
	assert re.match(r"^[0-9a-f]{32}$", image["u"])
	(x0, y0), (x1, y1) = corners(image)
	assert (x1 - x0, y1 - y0) == (40, 20)  # as big as it is
	# selected, with a selection tool, to be moved right away
	assert logged.evaluate("handwritingState.tool") == "select-rect"
	logged.wait_for_function("handwritingImages.get(focusedPane.hw.doc.pages[0].strokes[0].u)?.state === 'loaded'")
	# moved by a drag inside it
	drag(logged, (x0 + 10, y0 + 10), (x0 + 110, y0 + 60))
	[moved] = image_strokes(logged)
	assert corners(moved) == [[x0 + 100, y0 + 50], [x1 + 100, y1 + 50]]
	x0, y0, x1, y1 = x0 + 100, y0 + 50, x1 + 100, y1 + 50
	# resized from its bottom right handle: in its proportions
	drag(logged, (x1 + 4, y1 + 4), (x1 + 44, y1 + 4))
	[resized] = image_strokes(logged)
	assert corners(resized)[0] == [x0, y0]
	(rx0, ry0), (rx1, ry1) = corners(resized)
	assert rx1 - rx0 == pytest.approx(80, abs=1) and ry1 - ry0 == pytest.approx(40, abs=1)
	# undone: as it was
	logged.locator(SURFACE).focus()
	logged.keyboard.press("Control+z")
	assert corners(image_strokes(logged)[0]) == [[x0, y0], [x1, y1]]
	logged.keyboard.press("Control+Shift+z")
	assert corners(image_strokes(logged)[0]) == corners(resized)
	# the eraser leaves it, but erases what is drawn over it
	logged.click('[data-hw-tool="ballpen"]')
	mouse_stroke(logged, [(rx0 + 5, ry0 + 20), (rx1 - 5, ry0 + 20)])
	logged.click('[data-hw-tool="eraser"]')
	mouse_stroke(logged, [(rx0 + 40, ry0 + 2), (rx0 + 40, ry1 - 2)])
	assert [s["t"] for s in strokes(logged)] == ["image"]
	# a click on it selects it, Delete removes it, undoable
	logged.click('#sub-bar [data-hw-tool="select-rect"]')
	box = logged.locator(SURFACE).bounding_box()
	logged.mouse.click(box["x"] + rx0 + 20, box["y"] + ry0 + 20)
	assert logged.evaluate("focusedPane.hw.selection?.strokes.size") == 1
	logged.keyboard.press("Delete")
	assert image_strokes(logged) == []
	logged.keyboard.press("Control+z")
	assert len(image_strokes(logged)) == 1


def test_handwriting_image_deleted_with_its_trash_button(logged):
	new_handwriting(logged)
	add_image(logged, "#tb-hw-image")
	logged.wait_for_function("focusedPane.hw.selection?.strokes.size === 1")
	# selected on its own: a trash button by it, clear of the image
	button = logged.evaluate("""() => {
		const b = imageTrashButton(focusedPane);
		const page = focusedPane.hw.selection.page;
		return b && { x: page.x + b.x * page.scale, y: page.y + b.y * page.scale };
	}""")
	assert button
	[image] = image_strokes(logged)
	(x0, y0), (x1, y1) = corners(image)
	assert not (x0 <= button["x"] <= x1 and y0 <= button["y"] <= y1)
	box = logged.locator(SURFACE).bounding_box()
	logged.mouse.move(box["x"] + button["x"], box["y"] + button["y"])
	assert "over-trash" in logged.locator(SURFACE).get_attribute("class")
	logged.mouse.click(box["x"] + button["x"], box["y"] + button["y"])
	assert image_strokes(logged) == []
	assert logged.evaluate("focusedPane.hw.selection") is None
	# undoable, and the button goes with the selection
	logged.locator(SURFACE).focus()
	logged.keyboard.press("Control+z")
	assert len(image_strokes(logged)) == 1
	logged.evaluate("clearSelection(focusedPane)")
	assert logged.evaluate("imageTrashButton(focusedPane)") is None


def test_handwriting_image_is_kept_with_the_document(logged):
	new_handwriting(logged)
	add_image(logged, "#tb-hw-image")
	logged.wait_for_function("focusedPane.hw.selection?.strokes.size === 1")
	[image] = image_strokes(logged)
	logged.click("#save-btn")
	logged.reload()
	logged.wait_for_function("getActiveTab()?.name === 'sketch' && focusedPane.hw")
	assert image_strokes(logged) == [image]
	# drawn once loaded
	logged.wait_for_function(f"handwritingImages.get('{image['u']}')?.state === 'loaded'")


def test_handwriting_image_pasted_under_the_pointer(logged):
	new_handwriting(logged)
	box = logged.locator(SURFACE).bounding_box()
	logged.mouse.move(box["x"] + 300, box["y"] + 200)
	logged.locator(SURFACE).focus()
	with logged.expect_response(lambda r: r.url.endswith("/api/images")):
		logged.evaluate("""(bytes) => {
			const data = new DataTransfer();
			data.items.add(new File([new Uint8Array(bytes)], "shot.png", { type: "image/png" }));
			document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
		}""", list(IMAGE["buffer"]))
	logged.wait_for_function("focusedPane.hw.doc.pages[0].strokes.length === 1")
	(x0, y0), (x1, y1) = corners(image_strokes(logged)[0])
	assert ((x0 + x1) / 2, (y0 + y1) / 2) == (300, 200)


def test_vi_takes_an_image_line_as_a_line(page):
	# (vi.js: the image is one character of the text model, its line is deleted, yanked and put as any line)
	image = '<img src="/api/images/' + "0" * 32 + '" alt="x" width="200" height="100">'
	page.evaluate("(html) => { document.getElementById('editor').innerHTML = html }", f"<div>one</div><div>{image}</div><div>three</div>")
	page.click("#editor > div:first-child")
	page.keyboard.press("Escape")
	page.keyboard.type("ggj")
	page.keyboard.type("yyp")
	assert page.evaluate("document.getElementById('editor').innerHTML") == f"<div>one</div><div>{image}</div><div>{image}</div><div>three</div>"
	page.keyboard.type("k2dd")
	assert page.evaluate("document.getElementById('editor').innerHTML") == "<div>one</div><div>three</div>"


def test_handwriting_paste_takes_an_image_from_the_system_clipboard(logged):
	new_handwriting(logged)
	logged.evaluate("""async (bytes) => {
		const blob = new Blob([new Uint8Array(bytes)], { type: "image/png" });
		await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
	}""", list(IMAGE["buffer"]))
	box = logged.locator(SURFACE).bounding_box()
	logged.mouse.click(box["x"] + 250, box["y"] + 150, button="right")
	with logged.expect_response(lambda r: r.url.endswith("/api/images")):
		logged.click(".hw-radial-edit button:has-text('Paste')")
	logged.wait_for_function("focusedPane.hw.doc.pages[0].strokes.length === 1")
	(x0, y0), (x1, y1) = corners(image_strokes(logged)[0])
	assert ((x0 + x1) / 2, (y0 + y1) / 2) == pytest.approx((250, 150), abs=1)


def test_handwriting_image_from_the_circle_goes_where_it_was_opened(logged):
	new_handwriting(logged)
	box = logged.locator(SURFACE).bounding_box()
	logged.mouse.click(box["x"] + 250, box["y"] + 150, button="right")
	assert logged.locator(".hw-radial-actions:not(.hw-radial-edit) > button").all_inner_texts() == ["Realign pen", "Image", "Save"]
	add_image(logged, ".hw-radial-image")
	assert logged.locator(".hw-radial").count() == 0
	logged.wait_for_function("focusedPane.hw.doc.pages[0].strokes.length === 1")
	(x0, y0), (x1, y1) = corners(image_strokes(logged)[0])
	assert ((x0 + x1) / 2, (y0 + y1) / 2) == pytest.approx((250, 150), abs=1)
