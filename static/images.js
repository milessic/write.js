// Images in documents: uploaded to the server (routers/images.py, a logged in user only) and shown from it by their url,
// /api/images/{id}; the document keeps only the url (a text document) or the id (a handwriting one), never the picture.
// - a text document: the image is a line of its own, <div><img src="/api/images/{id}" alt="{file name}"></div>, under
//   the caret's line (in its place when that line is empty); the toolbar's Image, or an image pasted or dropped
// - a handwriting document: a picture on the page, {t: "image", u: id, p: [corner, corner]} among its strokes, moved,
//   resized and deleted with a selection tool (handwriting.js); the toolbar's image button, or pasted or dropped
// The browser caches an image for good (it never changes) and so does the service worker (sw.js), for offline use.
const imageUrlPattern = /^\/api\/images\/([0-9a-f]{32})$/;
const imageAccept = "image/png,image/jpeg,image/gif,image/webp";
const imageMaxBytes = 10 * 1024 * 1024; // MAX_IMAGE_BYTES, routers/images.py

function imageUrl(id){
	return `/api/images/${id}`;
}

function imageIdOfUrl(url){
	// the id of one of the server's images, null for anything else
	try {
		const path = new URL(url, location.origin);
		return path.origin === location.origin ? path.pathname.match(imageUrlPattern)?.[1] ?? null : null;
	} catch {
		return null;
	}
}

function imagesAvailable(notify=true){
	// images are kept on the server: only for a logged in user
	if ( document.body.dataset.user ) { return true }
	if ( notify ) { createNotification("Log in to add images: they are kept on the server", "warning", notificationTimeoutLong) }
	return false;
}

function imageFilesOf(dataTransfer){
	return [...(dataTransfer?.files || [])].filter(file => imageAccept.split(",").includes(file.type));
}

function pickImageFile(){
	// the file the user picks, null when they don't
	return new Promise((resolve) => {
		const input = document.createElement("input");
		input.type = "file";
		input.accept = imageAccept;
		input.addEventListener("change", () => resolve(input.files[0] || null));
		input.addEventListener("cancel", () => resolve(null));
		input.click();
	});
}

async function uploadImage(file){
	// {image_id, url, ...}; null (the user is told) when it can't be uploaded
	if ( !imagesAvailable() ) { return null }
	if ( file.size > imageMaxBytes ) {
		createNotification(`The image is too big: up to ${imageMaxBytes / 1024 / 1024} MB`, "error", notificationTimeoutLong);
		return null;
	}
	const send = () => {
		const form = new FormData();
		form.append("file", file, file.name || "image");
		return fetch("/api/images", { method: "POST", body: form, credentials: "include" });
	};
	const notice = createNotification("Uploading the image...", "info", notificationTimeoutShort);
	try {
		// the access token being refreshed (script3.js): sent with the new one
		if ( typeof tokenRefresh !== "undefined" && tokenRefresh ) { await tokenRefresh.catch(() => {}) }
		let resp = await send();
		if ( resp.status === 401 && typeof refreshTokens === "function" ) {
			await refreshTokens().catch(() => {});
			resp = await send();
		}
		const body = await resp.json().catch(() => null);
		if ( !resp.ok ) {
			createNotification(`The image wasn't uploaded: ${body?.detail || `error ${resp.status}`}`, "error", notificationTimeoutLong);
			return null;
		}
		return body;
	} catch ( err ) {
		createNotification("The image wasn't uploaded: the server can't be reached", "error", notificationTimeoutLong);
		return null;
	} finally {
		notice?.remove?.();
	}
}

function loadImage(url){
	// the image, loaded (its size known); rejects when it can't be
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error(`image not loaded: ${url}`));
		img.src = url;
	});
}

// text documents
function imageLineHtml(url, alt){
	return `<img src="${escapeHtmlText(url)}" alt="${escapeHtmlText(alt || "")}">`;
}

function caretTopLine(editor){
	// the editor's line the caret (or the last caret) is in; null without one
	const selection = window.getSelection();
	const range = selection.rangeCount && editor.contains(selection.anchorNode) ? selection.getRangeAt(0)
		: lastEditorRange && editor.contains(lastEditorRange.commonAncestorContainer) ? lastEditorRange : null;
	if ( !range ) { return null }
	let node = range.startContainer;
	if ( node === editor ) { return editor.childNodes[Math.max(0, range.startOffset - 1)] || null }
	while ( node && node.parentNode !== editor ) { node = node.parentNode }
	return node;
}

function insertImageLine(editor, line, url, alt){
	// the image as a line of its own: in place of line when it is empty, else on a new line under it (no line: at the
	// end); the caret goes to the line under it. The image is typed in as text is (insertHTML into an empty line): an
	// undo takes it away. (insertHTML between two lines, or at a line's end, merges with the lines around it)
	editor.focus({ preventScroll: true });
	if ( line && !editor.contains(line) ) { line = null }
	let target = line && isEmptyLine(line) ? line : null;
	if ( !target ) {
		target = emptyLine();
		line ? line.after(target) : editor.append(target);
	}
	const selection = window.getSelection();
	const range = document.createRange();
	range.selectNodeContents(target);
	selection.removeAllRanges();
	selection.addRange(range);
	const before = new Set(editor.querySelectorAll("img"));
	document.execCommand("insertHTML", false, imageLineHtml(url, alt));
	const img = [...editor.querySelectorAll("img")].find(el => !before.has(el));
	if ( !img ) { return null }
	// alone on its line: what the browser put beside it goes to lines of its own
	let top = img;
	while ( top.parentNode && top.parentNode !== editor ) { top = top.parentNode }
	if ( top === img || top.nodeName !== "DIV" ) {
		const wrap = document.createElement("div");
		top === img ? img.replaceWith(wrap) : top.after(wrap);
		wrap.append(img);
	} else if ( top.childNodes.length > 1 ) {
		splitImageOutOfLine(top, img);
	}
	const imageLine = img.parentNode;
	if ( !imageLine.nextElementSibling ) { imageLine.after(emptyLine()) }
	const caret = document.createRange();
	caret.setStart(imageLine.nextElementSibling, 0);
	caret.collapse(true);
	selection.removeAllRanges();
	selection.addRange(caret);
	editor.dispatchEvent(new Event("input", { bubbles: true }));
	return img;
}

function splitImageOutOfLine(line, img){
	// <div>text<img>more</div>: <div>text</div><div><img></div><div>more</div>
	const before = document.createElement("div");
	const after = document.createElement("div");
	let seen = false;
	for ( const node of [...line.childNodes] ) {
		if ( node === img ) { seen = true; continue }
		(seen ? after : before).append(node);
	}
	const blank = (el) => el.textContent === "" && !el.querySelector("img, hr, table, input");
	if ( !blank(before) ) { line.before(before) }
	if ( !blank(after) ) { line.after(after) }
}

async function insertImageIntoText(file=null){
	// the toolbar's Image in a text document: a picked (or the given) file, uploaded, as a line of the focused editor
	const editor = document.getElementById("editor");
	if ( !editor || !imagesAvailable() ) { return }
	if ( !editor.isContentEditable ) { return createNotification("This document is read-only", "warning", notificationTimeoutShort) }
	const pane = focusedPane;
	const tabId = pane?.tabId;
	const line = caretTopLine(editor);
	// under a line of a section someone else locked (sharing.js): theirs to change
	const lockedBy = line && typeof lockedByOther === "function" && isLiveDocument(tabById(tabId)?.name) ? lockedByOther(editor, line) : null;
	if ( lockedBy ) { return refuseLockedEdit(lockedBy) }
	file ||= await pickImageFile();
	if ( !file ) { return }
	const uploaded = await uploadImage(file);
	if ( !uploaded ) { return }
	if ( pane && (pane.tabId !== tabId || !pane.editor.isConnected) ) {
		return createNotification("The image was uploaded, but its document isn't open any more: add it again", "warning", notificationTimeoutLong);
	}
	insertImageLine(pane?.editor || editor, line, uploaded.url, file.name || "");
	if ( typeof updateCaretPosition === "function" ) { updateCaretPosition() }
	performAutoSave();
	handleWordCounter();
}

function withAbsoluteImages(html){
	// an export: the server's images by their full url (the file is opened elsewhere)
	const template = document.createElement("template");
	template.innerHTML = html;
	for ( const img of template.content.querySelectorAll("img[src]") ) {
		if ( imageIdOfUrl(img.getAttribute("src")) ) { img.setAttribute("src", new URL(img.getAttribute("src"), location.origin).href) }
	}
	return template.innerHTML;
}

// an image pasted or dropped into a text document: uploaded and added as a line
function textImagesTarget(e){
	// (a section someone else locked: sharing.js refuses it, as any other change)
	if ( typeof lockedTarget === "function" && lockedTarget(e) ) { return null }
	const editor = e.target.closest?.(".editor");
	return editor && editor.isContentEditable ? editor : null;
}

document.getElementById("editor-grid").addEventListener("paste", (e) => {
	// strokes copied from a handwriting document (handwriting.js) are no text
	if ( textImagesTarget(e) && e.clipboardData?.getData("text/html").includes("data-writejs-strokes") ) {
		e.preventDefault();
		e.stopImmediatePropagation();
		createNotification("A drawing is pasted into a handwriting document", "info", notificationTimeoutShort);
		return;
	}
	const files = imageFilesOf(e.clipboardData);
	if ( !files.length || !textImagesTarget(e) ) { return }
	// (an image copied from a web page comes with its HTML too: the picture itself is kept, not a link to it)
	e.preventDefault();
	e.stopImmediatePropagation();
	if ( imagesAvailable() ) { files.reduce((done, file) => done.then(() => insertImageIntoText(file)), Promise.resolve()) }
}, true);

document.getElementById("editor-grid").addEventListener("dragover", (e) => {
	if ( !e.dataTransfer?.types.includes("Files") || !textImagesTarget(e) ) { return }
	e.preventDefault();
	e.dataTransfer.dropEffect = "copy";
});

document.getElementById("editor-grid").addEventListener("drop", (e) => {
	const files = imageFilesOf(e.dataTransfer);
	const editor = textImagesTarget(e);
	if ( !files.length || !editor ) { return }
	e.preventDefault();
	e.stopImmediatePropagation();
	if ( !imagesAvailable() ) { return }
	// under the line it is dropped on
	const at = document.caretRangeFromPoint?.(e.clientX, e.clientY);
	if ( at && editor.contains(at.startContainer) ) {
		window.getSelection().removeAllRanges();
		window.getSelection().addRange(at);
	}
	files.reduce((done, file) => done.then(() => insertImageIntoText(file)), Promise.resolve());
}, true);

document.getElementById("tb-btn-image")?.addEventListener("click", () => formatText("image"));
