// Handwriting documents: drawn with a mouse, a pen (Wacom, Apple Pencil, S Pen: pressure) or a finger.
// A handwriting document has {type: "handwriting"} in its metadata (doclinks.js) and its content is one hidden div
// whose data-handwriting holds the drawing as JSON (compressed, see handwritingData), so saving, autosave, sync, duplicating and password protection
// work on it as on any document (they read the editor's innerHTML):
//   {v: 4, paper: {size, orientation, pattern, color, margin, ...}, pages: [{id, name?, strokes: [stroke], lock?, comments?}]}
//   (name: what the user called the page; without one it is "Page 2")
//   (lock: who locked the page ("*": a user not logged in); a locked page can't be changed (drawn on, erased,
//   renamed, deleted) until it is unlocked, which any of the document's authors can do (the page's menu, the Lock
//   button); comments: [{id, by, date, text, resolved}], see sharing.js)
//   (v2 "pageless" documents, {paper, strokes}, open as Infinite with one page)
//   stroke: {t: tool, c: "ink" | "#rrggbb", w: width multiplier, p: [[x, y, pressure], ...]}, x and y in the page's px
//            (stored as a string, see encodePoints)
//   shape:  {t: "shape", k: "line" | "rect" | "ellipse", c: border color, f?: fill color, r?: corner radius (px),
//            w, p: [[x0, y0, .5], [x1, y1, .5]]} (a line's ends, a rectangle's or an ellipse's corners)
//   image:  {t: "image", u: the image's id on the server (images.js), p: [[x0, y0, .5], [x1, y1, .5]]} (its top left and
//            bottom right corners); drawn under the ink, the eraser leaves it: a selection tool selects it (a click on
//            it, or around it), moves it, resizes it (its corners' handles) and deletes it
// The paper is asked for when the document is created, its pattern and color can be changed later (the toolbar).
// Every document has pages; the side bar's table of contents lists them as "Pages", where they are added, cloned,
// deleted and dragged around.
// Infinite: each page is a canvas without bounds, as big as what has been drawn plus room to go on (never smaller
// than the editor), shown one at a time.
// A6, A5, A4, Letter (sheets): stacked under each other, or one at a time (Settings > Handwriting), scaled down to
// fit the editor's width.
// Only the visible part of the surface is a <canvas>, redrawn on scroll, so a big drawing doesn't hit the browsers'
// canvas limits.

const handwritingType = "handwriting";
const handwritingToolsKey = "__handwritingTools__"; // the tools' colors and widths
const handwritingNewPaperKey = "__handwritingNewPaper__"; // the paper last picked for a new document
const handwritingPageViewKey = "__handwritingPageView__"; // "stacked" or "single"
const handwritingPressureKey = "__handwritingPressure__"; // the pen's pressure calibration (this device only)
const handwritingWheelKey = "__handwritingWheel__"; // the mouse wheel over a canvas: "scroll" or "zoom"
const handwritingSideBarKey = "__handwritingSideBar__"; // the toolbar beside the editors: "wide" (2 columns) or "narrow" (this device only)
const handwritingPenOnlyKey = "__handwritingPenOnly__"; // "1": only a pen draws, fingers scroll; "0": fingers draw too (this device only)
const handwritingZoomRange = [0.25, 4];
const handwritingZoomKey = "__handwritingZoom__"; // each document's zoom, by its id (this device only)
const handwritingOpenPageKey = "__handwritingOpenPage__"; // each document's opened page: {docId: pageId}, synced with the user's settings (cloudsync.js)
const handwritingDebugKey = "__handwritingDebug__"; // "1": a crosshair where the app places the pen (this device only)
const handwritingTools = {
	// base width (px at the M width), how the pressure changes it, the opacity, the caps; retired: no longer offered
	// (its strokes still draw, a selection of them can be changed to another brush)
	pencil:      { label: "Pencil",      width: 2, pressure: [0.5, 1.25], alpha: 0.85, round: true, grain: true, retired: true },
	ballpen:     { label: "Ballpen",     width: 2.2, pressure: [0.8, 1.2],   alpha: 1,    round: true },
	marker:      { label: "Marker",      width: 7,   pressure: [0.85, 1.15], alpha: 1,    round: true },
	highlighter: { label: "Highlighter", width: 18,  pressure: [1, 1],       alpha: 0.35, round: false },
};
const handwritingWidths = { S: 0.6, M: 1, L: 1.8 };
// the pens offered on the toolbar, the circle and the selection's Brush
function pickableHandwritingTools(){
	return Object.keys(handwritingTools).filter(tool => !handwritingTools[tool].retired);
}
// selecting strokes, to move them (or delete them)
const handwritingSelectTools = { "select-rect": "Rectangle selection", "select-lasso": "Lasso selection" };
// shapes: their tools, what they draw; the border's width as the ballpen's at the same width
const handwritingShapeTools = { "shape-line": ["line", "Line"], "shape-rect": ["rect", "Rectangle"], "shape-ellipse": ["ellipse", "Circle"] };
const handwritingShapeWidth = 2.2;
// images (images.js): the resize handles' half size (screen px), the smallest an image gets (page px)
const handwritingImageHandle = 6;
// a selected image's trash button (screen px): its radius, and its gap from the selection's box
const handwritingImageTrash = 13;
const handwritingImageTrashGap = 8;
const handwritingImageMinSize = 8;
const handwritingImageIdPattern = /^[0-9a-f]{32}$/;
const handwritingFills = ["none", "ink", "#000000", "#ffffff", "#1e5bd8", "#d32f2f", "#2e7d32", "#ef6c00", "#7b1fa2", "#ffeb3b"];
const handwritingEraserRadius = 10;
const handwritingColors = ["ink", "#000000", "#1e5bd8", "#d32f2f", "#2e7d32", "#ef6c00", "#7b1fa2"];
const handwritingHighlights = ["#ffeb3b", "#69f0ae", "#ff80ab", "#80d8ff", "#ffab40"];
// paper: sizes in mm (portrait), patterns, colors ("theme": the theme's own surface)
const handwritingPaperSizes = { A6: [105, 148], A5: [148, 210], A4: [210, 297], Letter: [215.9, 279.4] };
const handwritingSizeNames = ["A6", "A5", "A4", "Letter", "infinite"];
const handwritingPatterns = { lines: "Lines", grid: "Kratka", dots: "Dots", blank: "Blank" };
const handwritingPaperColors = ["theme", "#ffffff", "#fdf6e3", "#fff8c5", "#e8f1fb", "#eaf6e6", "#ececec", "#2b2d31", "#1f3a2e"];
// a page's margins (mm, every side): the pattern stays inside them, their lines in the margin color ("none": no lines)
const handwritingMargins = { none: ["None", 0], narrow: ["Narrow", 12.7], normal: ["Normal", 20], wide: ["Wide", 30] };
// which sides of the page have them
const handwritingMarginSides = { all: "All sides", left: "Left", right: "Right", sides: "Left & right" };
const handwritingMarginColors = ["none", "#e57373", "#64b5f6", "#9e9e9e", "#81c784"];
const handwritingPx = 96 / 25.4; // CSS px in a mm
const handwritingPageGap = 24;
const handwritingThumbWidth = 96;
let handwritingPenSeen = false;
let handwritingPenOnlyHinted = false; // the "only a pen draws" hint, shown once a session
let handwritingPagesSignature = null;
let handwritingPagesStructure = null;
let handwritingSpaceHeld = false; // Space down over a handwriting document: dragging pans
let handwritingRadial = null; // the right button's circle of tools and colors
// Safari (and every browser on iPad and iPhone, and WebKitGTK): after a scroll its <canvas> can stay painted a little
// off where the page puts it, so the ink lands away from the pen until the canvases are made anew (a reload, Save,
// Realign pen). There it is done by itself once a scroll, a pan or a zoom has settled (scheduleAutoRealign)
const handwritingWebKit = (() => {
	const ua = navigator.userAgent;
	const apple = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
	return apple || (/AppleWebKit/.test(ua) && !/(Chrome|Chromium|Edg|OPR)\//.test(ua));
})();
let handwritingAutoRealign = handwritingWebKit;
const handwritingRealignDelay = 200;
// a pen (or a finger that draws) held still on the canvas this long opens the circle of tools, as the right button does
const handwritingHoldMenuDelay = 1400;
const handwritingHoldMenuSlop = 8; // px on the screen it may move meanwhile

// the document
function isHandwritingMeta(meta){
	return meta?.type === handwritingType;
}

function isHandwritingTab(tab){
	return Boolean(tab) && isHandwritingMeta(tabDocumentMeta(tab));
}

function handwritingFocused(){
	return isHandwritingTab(getActiveTab());
}

function defaultPaper(){
	return { size: "infinite", orientation: "portrait", pattern: "blank", color: "theme", margin: "none", marginSides: "all", marginColor: "#e57373" };
}

function normalizePaper(paper){
	const base = defaultPaper();
	if ( !paper || typeof paper !== "object" ) { return base }
	return {
		// "pageless" is what Infinite was called
		size: handwritingSizeNames.includes(paper.size) ? paper.size : paper.size === "pageless" ? "infinite" : base.size,
		orientation: paper.orientation === "landscape" ? "landscape" : "portrait",
		pattern: paper.pattern in handwritingPatterns ? paper.pattern : base.pattern,
		color: validPaperColor(paper.color) ? paper.color : base.color,
		margin: paper.margin in handwritingMargins ? paper.margin : base.margin,
		marginSides: paper.marginSides in handwritingMarginSides ? paper.marginSides : base.marginSides,
		marginColor: validMarginColor(paper.marginColor) ? paper.marginColor : base.marginColor,
	};
}

function validMarginColor(color){
	return color === "none" || /^#[0-9a-f]{6}$/i.test(color ?? "");
}

function pageMargins(paper){
	// the margins in the page's px, {l, r, t, b}, on the sides chosen; null without any (or on an Infinite page)
	const margin = isSheet(paper) ? handwritingMargins[paper.margin][1] * handwritingPx : 0;
	if ( !margin ) { return null }
	const sides = paper.marginSides;
	return {
		l: sides === "right" ? 0 : margin,
		r: sides === "left" ? 0 : margin,
		t: sides === "all" ? margin : 0,
		b: sides === "all" ? margin : 0,
	};
}

function validPaperColor(color){
	return color === "theme" || /^#[0-9a-f]{6}$/i.test(color ?? "");
}

function isSheet(paper){
	// a page of a size (A4...); Infinite ones have no bounds
	return paper.size !== "infinite";
}

function pageSize(paper){
	// the page in CSS px, null without pages
	const mm = handwritingPaperSizes[paper.size];
	if ( !mm ) { return null }
	const [w, h] = mm.map(n => Math.round(n * handwritingPx));
	return paper.orientation === "landscape" ? { w: h, h: w } : { w, h };
}

function cleanPageName(name){
	// one line, not too long; "" for none
	return typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, 80) : "";
}

function newPageId(){
	return Math.random().toString(36).slice(2, 10);
}

function cleanStrokes(strokes){
	// (a shape needs its two points and a kind it knows, an image its two corners and the id of one on the server)
	return Array.isArray(strokes) ? strokes.filter(s => Array.isArray(s?.p) && s.p.length
		&& (s.t !== "shape" || (s.p.length >= 2 && ["line", "rect", "ellipse"].includes(s.k)))
		&& (s.t !== "image" || (s.p.length >= 2 && handwritingImageIdPattern.test(s.u ?? "")))) : [];
}

// Stored compactly (v4), a page full of writing is a few tens of KB instead of hundreds:
// - a stroke's points are one string of integers, x and y in tenths of a px and the pressure in hundredths, each
//   point as the change from the one before (the first from 0): "1234,5678,52;3,-1,0;4,-2,1"
// - the whole JSON is deflated (pako) and base64'd, with "z:" in front (without pako: the JSON as it is)
// - a pen's stroke is simplified when it ends (simplifyPoints), and so are the strokes of documents from before v4
//   when they are opened
// v2 and v3 documents (points as arrays, the JSON not compressed) still open.
const handwritingCompressedPrefix = "z:";

function encodePoints(points){
	let px = 0, py = 0, pp = 0;
	return points.map(([x, y, p]) => {
		const ix = Math.round(x * 10), iy = Math.round(y * 10), ip = Math.round(p * 100);
		const out = `${ix - px},${iy - py},${ip - pp}`;
		px = ix; py = iy; pp = ip;
		return out;
	}).join(";");
}

function encodedPoints(stroke){
	// kept on a finished stroke until it changes (strokeBounds gives it a new box): a save doesn't encode it again
	if ( !stroke.box ) { return encodePoints(stroke.p) }
	if ( stroke.encBox !== stroke.box ) {
		stroke.enc = encodePoints(stroke.p);
		stroke.encBox = stroke.box;
	}
	return stroke.enc;
}

function decodePoints(text){
	let x = 0, y = 0, p = 0;
	return text.split(";").map(point => {
		const [dx, dy, dp] = point.split(",").map(Number);
		x += dx || 0; y += dy || 0; p += dp || 0;
		return [x / 10, y / 10, p / 100];
	});
}

function simplifyPoints(points, tolerance=0.2, pressureTolerance=0.02){
	// Ramer–Douglas–Peucker: drops the points the stroke would pass within the tolerance (page px) of anyway, and
	// whose pressure is what its neighbours' would give there (within pressureTolerance)
	if ( points.length < 3 ) { return points }
	const keep = new Uint8Array(points.length);
	keep[0] = keep[points.length - 1] = 1;
	const spans = [[0, points.length - 1]];
	while ( spans.length ) {
		const [a, b] = spans.pop();
		const [ax, ay, ap] = points[a];
		const [bx, by, bp] = points[b];
		const dx = bx - ax, dy = by - ay, length2 = dx * dx + dy * dy;
		let worst = 1, index = -1;
		for ( let i = a + 1; i < b; i++ ) {
			const [x, y, p] = points[i];
			const t = length2 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
			const off = Math.hypot(x - (ax + t * dx), y - (ay + t * dy)) / tolerance;
			const pressureOff = Math.abs(p - (ap + (bp - ap) * t)) / pressureTolerance;
			const score = Math.max(off, pressureOff);
			if ( score > worst ) { worst = score; index = i }
		}
		if ( index >= 0 ) {
			keep[index] = 1;
			spans.push([a, index], [index, b]);
		}
	}
	return points.filter((_, i) => keep[i]);
}

function handwritingData(doc){
	// what data-handwriting holds
	const json = handwritingJson(doc);
	if ( typeof pako === "undefined" ) { return json }
	// (the fastest level: it runs on every stroke, and is nearly as small)
	return handwritingCompressedPrefix + bytesToBase64(pako.deflate(json, { level: 1 }));
}

function parseHandwritingData(data){
	// data-handwriting's value: {v, paper, pages: [{id, name?, strokes}]} (or v2's {paper, strokes}) with the points as
	// arrays, {} when it can't be read
	try {
		const json = data?.startsWith(handwritingCompressedPrefix)
			? pako.inflate(Uint8Array.from(atob(data.slice(handwritingCompressedPrefix.length)), c => c.charCodeAt(0)), { to: "string" })
			: data;
		const parsed = JSON.parse(json || "{}") || {};
		const old = !(parsed.v >= 4);
		const points = (stroke) => {
			if ( !stroke || typeof stroke !== "object" ) { return stroke }
			const p = typeof stroke.p === "string" ? decodePoints(stroke.p) : stroke.p;
			return { ...stroke, p: old && stroke.t !== "shape" && stroke.t !== "image" && Array.isArray(p) ? simplifyPoints(p) : p };
		};
		if ( Array.isArray(parsed.pages) ) {
			parsed.pages = parsed.pages.map(page => Array.isArray(page?.strokes) ? { ...page, strokes: page.strokes.map(points) } : page);
		}
		if ( Array.isArray(parsed.strokes) ) { parsed.strokes = parsed.strokes.map(points) }
		return parsed;
	} catch ( err ) { return {} }
}

function readHandwriting(editor){
	// {paper, pages: [{id, strokes}]}
	const parsed = parseHandwritingData(editor.querySelector("[data-handwriting]")?.dataset.handwriting);
	const paper = normalizePaper(parsed.paper);
	const pages = (Array.isArray(parsed.pages) ? parsed.pages : []).map(p => ({ id: String(p?.id || newPageId()), name: cleanPageName(p?.name), strokes: cleanStrokes(p?.strokes), ...pageSharing(p) }));
	// strokes drawn before it had pages (pageless) go on the first page
	if ( !pages.length ) { pages.push({ id: newPageId(), strokes: cleanStrokes(parsed.strokes) }) }
	return { paper, pages };
}

function pageSharing(page){
	// what a page of a shared document has besides its drawing: its lock and its comments (sharing.js)
	const extra = {};
	if ( typeof page?.lock === "string" && page.lock ) { extra.lock = page.lock }
	if ( Array.isArray(page?.comments) && page.comments.length ) { extra.comments = page.comments }
	return extra;
}

function handwritingJson(doc){
	const strokes = (list) => list.map((stroke) => {
		const { t, c, w, k, f, r, u } = stroke;
		const p = encodedPoints(stroke);
		if ( t === "image" ) { return { t, u, p } }
		return t === "shape" ? { t, k, c, w, p, ...(f ? { f } : {}), ...(r ? { r } : {}) } : { t, c, w, p };
	});
	return JSON.stringify({ v: 4, paper: doc.paper, pages: doc.pages.map(page => ({ id: page.id, ...(page.name ? { name: page.name } : {}), strokes: strokes(page.strokes), ...pageSharing(page) })) });
}

function handwritingHtml(doc){
	return `<div class="hw-data" hidden data-handwriting="${escapeHtmlText(handwritingData(doc))}"></div>`;
}

function emptyHandwritingHtml(paper=defaultPaper()){
	paper = normalizePaper(paper);
	return handwritingHtml({ paper, pages: [{ id: newPageId(), strokes: [] }] });
}

function writeHandwriting(editor, doc){
	let data = editor.querySelector("[data-handwriting]");
	if ( !data ) {
		editor.innerHTML = handwritingHtml(doc);
		return;
	}
	data.dataset.handwriting = handwritingData(doc);
}

function readStrokes(editor){
	// every stroke, page after page
	return readHandwriting(editor).pages.flatMap(page => page.strokes);
}

// a new document: its title and paper are asked for first, then it is created (saved) under that title
function createNewHandwritingDocument(folder=null){
	openNewPaperDialog((paper, title) => {
		// like createNewDocument (script.js), the metadata says what it is
		const previousAutosave = autosaveEnabled;
		try {
			autosaveEnabled = false;
			openNewTab(title, emptyHandwritingHtml(paper), false, { type: handwritingType });
		} finally {
			autosaveEnabled = previousAutosave;
		}
		const tab = getActiveTab();
		if ( folder !== null ) {
			if ( tab ) { tab.folder = folder }
			expandFolder(folder);
			closeTreeDrawer();
		}
		if ( tab?.name === title ) { saveCreatedHandwriting() }
		focusedPane?.hw?.surface.focus({ preventScroll: true });
	});
}

function handwritingNameTaken(name){
	return documentExists(name) || tabs.some(t => (t.name || "").trim() === name);
}

function untitledHandwritingName(){
	// Untitled-Page(1), or the first number not taken
	let index = 1;
	while ( handwritingNameTaken(`Untitled-Page(${index})`) ) { index++ }
	return `Untitled-Page(${index})`;
}

function saveCreatedHandwriting(){
	// the new document is written at once, autosave or not (without the consent to store it stays an unsaved tab)
	if ( !validateUserConsent(false) ) { return }
	try {
		if ( !validateDocumentName(false) || !focusedDocumentConsistent("save") ) { return }
		const name = getDocumentName();
		docSet(name, documentHtmlToStore());
		saveAsLastOpenedDocument(name);
		markActiveTabSaved();
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() }
	} catch ( err ) {
		informError("Could not save the new document!", err);
	}
}

function lastNewPaper(){
	try { return normalizePaper(JSON.parse(localStorage.getItem(handwritingNewPaperKey) || "null")) } catch ( err ) { return defaultPaper() }
}

function openNewPaperDialog(create){
	const paper = lastNewPaper();
	const radios = (name, options, value) => options.map(([key, label]) =>
		`<label class="check"><input type="radio" name="${name}" value="${key}"${key === value ? " checked" : ""}>${label}</label>`).join("");
	const untitled = untitledHandwritingName();
	const modal = createModal("New handwriting document", `
		<form class="hw-new-paper stack" id="hw-new-paper">
			<label class="hw-new-title">Title
				<input type="text" id="hw-new-title" autocomplete="off" spellcheck="false" placeholder="${escapeHtmlText(untitled)}">
			</label>
			<p class="hw-new-error small" id="hw-new-error" role="alert" hidden></p>
			<fieldset class="hw-field"><legend>Paper size</legend>
				<div class="row">${radios("hw-size", handwritingSizeNames.map(s => [s, s === "infinite" ? "Infinite" : s]), paper.size)}</div>
			</fieldset>
			<fieldset class="hw-field hw-paged-field" id="hw-new-orientation"><legend>Orientation</legend>
				<div class="row">${radios("hw-orientation", [["portrait", "Portrait"], ["landscape", "Landscape"]], paper.orientation)}</div>
			</fieldset>
			<fieldset class="hw-field hw-paged-field" id="hw-new-margins"><legend>Margins</legend>
				<div class="row">${radios("hw-margin", Object.entries(handwritingMargins).map(([key, [label]]) => [key, label]), paper.margin)}</div>
				<div class="row hw-margin-sides" aria-label="Margin sides">${radios("hw-margin-sides", Object.entries(handwritingMarginSides), paper.marginSides)}</div>
				<div class="hw-paper-swatches hw-margin-swatches" role="radiogroup" aria-label="Margin color">${marginSwatchesHtml(paper.marginColor, "hw-new-margin")}</div>
			</fieldset>
			<fieldset class="hw-field"><legend>Background</legend>
				<div class="row">${Object.entries(handwritingPatterns).map(([key, label]) =>
					`<label class="check hw-pattern-choice"><input type="radio" name="hw-pattern" value="${key}"${key === paper.pattern ? " checked" : ""}><span class="hw-pattern-preview" data-pattern="${key}" aria-hidden="true"></span>${label}</label>`).join("")}</div>
			</fieldset>
			<fieldset class="hw-field"><legend>Paper color</legend>
				<div class="hw-paper-swatches" role="radiogroup" aria-label="Paper color">${paperSwatchesHtml(paper.color, "hw-new-color")}</div>
			</fieldset>
			<div class="row hw-new-actions">
				<button type="submit" class="btn primary" id="hw-new-create">Create</button>
				<button type="button" class="btn" id="hw-new-cancel">Cancel</button>
			</div>
		</form>`);
	modal.classList.add("hw-new-modal");
	const form = modal.querySelector("form");
	let color = paper.color;
	let marginColor = paper.marginColor;
	const pick = (value) => {
		if ( !validPaperColor(value) ) { return }
		color = value;
		form.querySelectorAll("[data-paper-color]").forEach(b => b.setAttribute("aria-checked", String(b.dataset.paperColor === color)));
	};
	const pickMargin = (value) => {
		if ( !validMarginColor(value) ) { return }
		marginColor = value;
		form.querySelectorAll("[data-margin-color]").forEach(b => b.setAttribute("aria-checked", String(b.dataset.marginColor === marginColor)));
	};
	setupPaperSwatches(form.querySelector('[aria-label="Paper color"]'), pick);
	setupMarginSwatches(form, pickMargin);
	const syncPaged = () => {
		const infinite = form.elements["hw-size"].value === "infinite";
		form.querySelectorAll(".hw-paged-field").forEach(field => { field.disabled = infinite });
	};
	form.querySelectorAll('input[name="hw-size"]').forEach(input => input.addEventListener("change", syncPaged));
	syncPaged();
	const titleInput = form.querySelector("#hw-new-title");
	const error = form.querySelector("#hw-new-error");
	titleInput.addEventListener("input", () => { error.hidden = true });
	form.querySelector("#hw-new-cancel").addEventListener("click", () => closeAllModals());
	form.addEventListener("submit", (e) => {
		e.preventDefault();
		const title = titleInput.value.trim() || untitledHandwritingName();
		if ( handwritingNameTaken(title) ) {
			error.textContent = `A document named '${title}' already exists. Pick another title.`;
			error.hidden = false;
			titleInput.focus();
			return;
		}
		const chosen = normalizePaper({
			size: form.elements["hw-size"].value,
			orientation: form.elements["hw-orientation"].value,
			pattern: form.elements["hw-pattern"].value,
			margin: form.elements["hw-margin"].value,
			marginSides: form.elements["hw-margin-sides"].value,
			color,
			marginColor,
		});
		try { if ( validateUserConsent(false) ) { localStorage.setItem(handwritingNewPaperKey, JSON.stringify(chosen)) } } catch ( err ) {}
		closeAllModals();
		create(chosen, title);
	});
	titleInput.focus();
	return modal;
}

function marginSwatchesHtml(selected, idPrefix){
	return handwritingMarginColors.map(color => `<button type="button" role="radio" class="hw-swatch hw-margin-swatch${color === "none" ? " none" : ""}"
		data-margin-color="${color}" aria-checked="${color === selected}" title="${color === "none" ? "No margin lines" : `Margin lines: ${color}`}"
		aria-label="${color === "none" ? "No margin lines" : color}"${color === "none" ? "" : ` style="--swatch: ${color}"`}></button>`).join("")
		+ `<label class="hw-custom-color small">Custom <input type="color" id="${idPrefix}-custom" data-margin-custom value="${selected !== "none" ? selected : "#e57373"}"></label>`;
}

function setupMarginSwatches(root, pick){
	root.querySelectorAll("[data-margin-color]").forEach(button => button.addEventListener("click", () => pick(button.dataset.marginColor)));
	root.querySelector("[data-margin-custom]")?.addEventListener("input", (e) => pick(e.target.value));
}

function paperSwatchesHtml(selected, idPrefix){
	return handwritingPaperColors.map(color => `<button type="button" role="radio" class="hw-swatch hw-paper-swatch${color === "theme" ? " theme" : ""}"
		data-paper-color="${color}" aria-checked="${color === selected}" title="${color === "theme" ? "Theme (follows light and dark)" : color}"
		aria-label="${color === "theme" ? "Theme color" : color}"${color === "theme" ? "" : ` style="--swatch: ${color}"`}></button>`).join("")
		+ `<label class="hw-custom-color small">Custom <input type="color" id="${idPrefix}-custom" value="${selected !== "theme" ? selected : "#ffffff"}"></label>`;
}

function setupPaperSwatches(root, pick){
	root.querySelectorAll("[data-paper-color]").forEach(button => button.addEventListener("click", () => pick(button.dataset.paperColor)));
	root.querySelector('input[type="color"]')?.addEventListener("input", (e) => pick(e.target.value));
}

// tools: the one in use, each one's color and width (remembered)
const handwritingState = loadHandwritingState();

function loadHandwritingState(){
	// lastPen: the pen a color or a width goes to while the eraser or a selection tool is in use
	// shape: the shapes' own settings; their border's color and width are colors.shape and widths.shape
	// colors2: each pen's second color (as in Krita or Photoshop), swapped with its color by X
	const state = { tool: "ballpen", lastPen: "ballpen", colors: { shape: "ink" }, colors2: { shape: "#d32f2f" }, widths: { shape: "M" },
		shape: { fill: "none", radius: 0, align: true, snap: 10 } };
	for ( const tool of Object.keys(handwritingTools) ) {
		state.colors[tool] = tool === "highlighter" ? handwritingHighlights[0] : "ink";
		state.colors2[tool] = tool === "highlighter" ? handwritingHighlights[1] : "#d32f2f";
		state.widths[tool] = "M";
	}
	try {
		const saved = JSON.parse(localStorage.getItem(handwritingToolsKey) || "{}");
		// a retired pen (the pencil) was in use: the ballpen instead
		for ( const key of ["tool", "lastPen"] ) { if ( handwritingTools[saved[key]]?.retired ) { saved[key] = "ballpen" } }
		if ( saved.tool in handwritingTools || saved.tool === "eraser" || saved.tool === "pan" || saved.tool in handwritingSelectTools || saved.tool in handwritingShapeTools ) { state.tool = saved.tool }
		if ( saved.lastPen in handwritingTools ) { state.lastPen = saved.lastPen }
		const shape = saved.shape || {};
		if ( shape.fill === "none" || validHandwritingColor(shape.fill) ) { state.shape.fill = shape.fill }
		if ( Number.isFinite(shape.radius) && shape.radius >= 0 ) { state.shape.radius = shape.radius }
		if ( typeof shape.align === "boolean" ) { state.shape.align = shape.align }
		if ( Number.isFinite(shape.snap) && shape.snap >= 0 ) { state.shape.snap = shape.snap }
		for ( const tool of [...Object.keys(handwritingTools), "shape"] ) {
			if ( validHandwritingColor(saved.colors?.[tool]) ) { state.colors[tool] = saved.colors[tool] }
			if ( validHandwritingColor(saved.colors2?.[tool]) ) { state.colors2[tool] = saved.colors2[tool] }
			if ( saved.widths?.[tool] in handwritingWidths ) { state.widths[tool] = saved.widths[tool] }
		}
	} catch ( err ) {}
	return state;
}

function saveHandwritingState(){
	try {
		if ( validateUserConsent(false) ) { localStorage.setItem(handwritingToolsKey, JSON.stringify(handwritingState)) }
	} catch ( err ) {}
}

function validHandwritingColor(color){
	return color === "ink" || /^#[0-9a-f]{6}$/i.test(color ?? "");
}

function isSelectTool(tool){
	return tool in handwritingSelectTools;
}

function isShapeTool(tool){
	return tool in handwritingShapeTools;
}

function penOfTool(tool=handwritingState.tool){
	// the pen a color or a width is for: the tool itself, the shapes' border, or the last pen (eraser, selection tools)
	if ( isShapeTool(tool) ) { return "shape" }
	return tool in handwritingTools ? tool : handwritingState.lastPen;
}

function setShapeSetting(values){
	Object.assign(handwritingState.shape, values);
	saveHandwritingState();
	renderHandwritingToolbar();
}

function setHandwritingTool(tool){
	handwritingState.tool = tool;
	if ( tool in handwritingTools ) { handwritingState.lastPen = tool }
	// a selection goes with the selection tools
	if ( !isSelectTool(tool) ) { panes.forEach(pane => { if ( pane.hw?.selection ) { clearSelection(pane) } }) }
	saveHandwritingState();
	renderHandwritingToolbar();
}

function pickHandwritingTool(tool, pane=focusedPane){
	// a selection tool in use with a selection: its × clears the selection (the tool stays)
	if ( isSelectTool(tool) && handwritingState.tool === tool && pane?.hw?.selection ) {
		clearSelection(pane);
		return;
	}
	setHandwritingTool(tool);
}

function selectionPane(){
	// the pane whose selection the color, the width and the brush go to: the circle's, or the focused one
	const pane = handwritingRadial?.pane || focusedPane;
	return isSelectTool(handwritingState.tool) && pane?.hw?.selection ? pane : null;
}

function setHandwritingColor(color, merge=false){
	// with a selection: its strokes' color (shapes: their border); with the eraser the pen comes back
	if ( !validHandwritingColor(color) ) { return }
	const pane = selectionPane();
	if ( pane ) { return restyleSelection(pane, { c: color }, merge) }
	if ( handwritingState.tool === "eraser" || handwritingState.tool === "pan" ) { handwritingState.tool = handwritingState.lastPen }
	handwritingState.colors[penOfTool()] = color;
	saveHandwritingState();
	renderHandwritingToolbar();
}

function setHandwritingColor2(color){
	// the second color of the pen in use (or the last pen); a selection keeps its own
	if ( !validHandwritingColor(color) ) { return }
	handwritingState.colors2[penOfTool()] = color;
	saveHandwritingState();
	renderHandwritingToolbar();
}

function swapHandwritingColors(){
	// X: the pen's color and its second color change places; with the eraser or Pan the pen comes back
	if ( handwritingState.tool === "eraser" || handwritingState.tool === "pan" ) { handwritingState.tool = handwritingState.lastPen }
	const pen = penOfTool();
	const { colors, colors2 } = handwritingState;
	[colors[pen], colors2[pen]] = [colors2[pen], colors[pen]];
	saveHandwritingState();
	renderHandwritingToolbar();
}

function stepHandwritingColor(step){
	// Z and C: the color before or after it in the toolbar's colors (round); a custom color goes to the first or last
	const palette = [...handwritingColors, ...handwritingHighlights];
	const pane = selectionPane();
	const current = pane ? selectionStyle(pane.hw.selection).c : handwritingState.colors[penOfTool()];
	const index = palette.indexOf(current);
	const next = index < 0 ? (step > 0 ? 0 : palette.length - 1) : (index + step + palette.length) % palette.length;
	setHandwritingColor(palette[next]);
}

function stepHandwritingWidth(step){
	// [ and ]: the next width down or up (S, M, L)
	const names = Object.keys(handwritingWidths);
	const pane = selectionPane();
	const current = pane ? selectionStyle(pane.hw.selection).w : handwritingState.tool === "eraser" || handwritingState.tool === "pan" ? null : handwritingState.widths[penOfTool()];
	const index = names.indexOf(current ?? handwritingState.widths[penOfTool()]);
	const next = names[Math.max(0, Math.min(names.length - 1, (index < 0 ? 1 : index) + step))];
	if ( next !== current ) { setHandwritingWidth(next) }
}

function setHandwritingWidth(width){
	if ( !(width in handwritingWidths) ) { return }
	const pane = selectionPane();
	if ( pane ) { return restyleSelection(pane, { w: width }) }
	if ( handwritingState.tool === "eraser" || handwritingState.tool === "pan" ) { handwritingState.tool = handwritingState.lastPen }
	handwritingState.widths[penOfTool()] = width;
	saveHandwritingState();
	renderHandwritingToolbar();
}

function handwritingPageView(){
	try { return localStorage.getItem(handwritingPageViewKey) === "single" ? "single" : "stacked" } catch ( err ) { return "stacked" }
}

function setHandwritingPageView(view){
	try { if ( validateUserConsent() ) { localStorage.setItem(handwritingPageViewKey, view === "single" ? "single" : "stacked") } } catch ( err ) {}
	panes.forEach(pane => { if ( pane.hw ) { layoutHandwriting(pane) } });
	renderHandwritingToolbar();
	if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes with the notebook
}

// the pane: a surface in place of the editor
function clearHandwriting(pane){
	const hw = pane.hw;
	if ( hw ) {
		// (not written now: the editor may already hold another document, loadPane; whatever keeps the drawing has
		// called flushHandwriting, stashPane)
		hw.observer.disconnect();
		clearTimeout(hw.realignTimer);
		clearTimeout(hw.writeTimer);
		releaseCanvas(hw.base);
		releaseCanvas(hw.live);
	}
	pane.hw = null;
	pane.el.classList.remove("handwriting");
	pane.el.querySelector(".hw-surface")?.remove();
}

function renderHandwriting(pane){
	clearHandwriting(pane);
	pane.el.classList.add("handwriting");
	pane.editor.contentEditable = "false";
	if ( !pane.editor.querySelector("[data-handwriting]") ) { pane.editor.innerHTML = emptyHandwritingHtml() }
	const scroll = pane.el.querySelector(".pane-scroll");
	const doc = readHandwriting(pane.editor);
	doc.pages.forEach(page => page.strokes.forEach(strokeBounds));
	const hw = {
		scroll, doc,
		pageIndex: 0,
		zoom: documentZoom(tabById(pane.tabId)),
		undo: [], redo: [],
		current: null, currentPage: null, erasing: null, touches: new Map(), panning: null, dragPan: null,
		view: { x: 0, y: 0, w: 0, h: 0 },
		observer: new ResizeObserver(() => layoutHandwriting(pane)),
	};
	pane.hw = hw;
	buildHandwritingSurface(pane, hw);
	hw.observer.observe(scroll);
	scroll.addEventListener("scroll", () => {
		if ( pane.hw !== hw ) { return }
		placeHandwritingCanvas(pane);
		markCurrentPage();
		rememberOpenPage(pane);
		// (not for the scroll a realign itself puts back)
		const at = hw.realignedScroll;
		if ( !at || at[0] !== scroll.scrollLeft || at[1] !== scroll.scrollTop ) { scheduleAutoRealign(pane) }
	}, { passive: true });
	layoutHandwriting(pane);
	if ( typeof scheduleToc !== "undefined" ) { scheduleToc() }
}

function buildHandwritingSurface(pane, hw){
	// the surface, its canvases and their input, for the pane's drawing (hw); a fresh one in place of the old one
	// realigns the pen (realignHandwriting)
	const surface = document.createElement("div");
	surface.className = "hw-surface";
	surface.tabIndex = 0;
	surface.setAttribute("role", "img");
	surface.setAttribute("aria-label", "Handwriting canvas");
	const pagesLayer = document.createElement("div");
	pagesLayer.className = "hw-pages";
	const base = document.createElement("canvas");
	base.className = "hw-canvas";
	const live = document.createElement("canvas");
	live.className = "hw-canvas hw-live";
	surface.append(pagesLayer, base, live);
	const old = hw.surface;
	old?.isConnected ? old.replaceWith(surface) : pane.editor.before(surface);
	// (Safari keeps a dropped canvas's pixels for long: given back now, or a few scrolls' realigns pile up)
	releaseCanvas(hw.base);
	releaseCanvas(hw.live);
	Object.assign(hw, { surface, pagesLayer, base, live });
	surface.addEventListener("pointerdown", (e) => handwritingPointerDown(pane, e));
	surface.addEventListener("pointermove", (e) => handwritingPointerMove(pane, e));
	surface.addEventListener("pointerup", (e) => handwritingPointerUp(pane, e));
	surface.addEventListener("pointercancel", (e) => handwritingPointerUp(pane, e, true));
	// the pen out of its hover range (or off the canvas): its preview goes
	surface.addEventListener("pointerleave", (e) => {
		if ( e.pointerType === "pen" ) { clearPenHover(pane) }
		hw.pointerAt = null;
	});
	surface.addEventListener("keydown", (e) => handwritingKeydown(pane, e));
	// an image file dropped: uploaded and added where it is dropped (images.js)
	surface.addEventListener("dragover", (e) => {
		if ( !e.dataTransfer?.types.includes("Files") ) { return }
		e.preventDefault();
		e.dataTransfer.dropEffect = "copy";
	});
	surface.addEventListener("drop", (e) => {
		const images = imageFilesOf(e.dataTransfer);
		if ( !images.length ) { return }
		e.preventDefault();
		e.stopPropagation();
		insertHandwritingImage(images[0], pane, surfacePoint(pane, e));
	});
	surface.addEventListener("wheel", (e) => handwritingWheel(pane, e), { passive: false });
	// the surface clips, it never scrolls itself: an offset of its own (Safari scrolls an overflow: hidden element
	// that has focus) would move the drawing away from the pointer until the page was reloaded
	surface.addEventListener("scroll", () => unscrollSurface(hw), { passive: true });
	// Safari's touchpad pinch: gesture events (not Ctrl + the wheel), which would zoom the whole page
	surface.addEventListener("gesturestart", (e) => {
		e.preventDefault();
		hw.gestureZoom = hw.zoom;
	});
	surface.addEventListener("gesturechange", (e) => {
		e.preventDefault();
		if ( hw.gestureZoom && e.scale ) { zoomHandwriting(pane, hw.gestureZoom * e.scale, e.clientX, e.clientY) }
	});
	surface.addEventListener("gestureend", (e) => {
		e.preventDefault();
		hw.gestureZoom = null;
	});
	// the middle button pans (and doesn't start the browser's autoscroll)
	surface.addEventListener("mousedown", (e) => { if ( e.button === 1 ) { e.preventDefault() } });
	// the right button: the circle of tools and colors; a long touch: nothing (the finger draws)
	surface.addEventListener("contextmenu", (e) => {
		e.preventDefault();
		e.stopPropagation();
		// a pen's barrel button erases (handwritingPointerDown), it doesn't open the circle
		if ( e.pointerType === "touch" || e.pointerType === "pen" ) { return }
		// a shape being drawn, or Ctrl + click on macOS with a shape tool (drawing from the middle)
		if ( hw.current || (e.ctrlKey && e.button === 0 && isShapeTool(handwritingState.tool)) ) { return }
		openHandwritingRadial(pane, e.clientX, e.clientY);
	});
	surface.classList.toggle("space-pan", handwritingSpaceHeld || handwritingState.tool === "pan");
	surface.classList.toggle("erasing", handwritingState.tool === "eraser");
	surface.classList.toggle("selecting", isSelectTool(handwritingState.tool));
}

function handwritingBusy(hw){
	// a stroke, an eraser, a selection, a pan or fingers on it: not now
	return hw.pointerId != null || hw.current || hw.erasing || hw.selecting || hw.moving || hw.dragPan || hw.touches.size || hw.gestureZoom;
}

function scheduleAutoRealign(pane){
	// once things have settled: a scroll, a pan, a zoom (WebKit only, see handwritingWebKit)
	const hw = pane?.hw;
	if ( !hw || !handwritingAutoRealign ) { return }
	clearTimeout(hw.realignTimer);
	hw.realignTimer = setTimeout(() => {
		if ( pane.hw !== hw || !hw.surface.isConnected ) { return }
		if ( handwritingBusy(hw) ) { scheduleAutoRealign(pane); return }
		realignHandwriting(pane, false, true);
	}, handwritingRealignDelay);
}

function realignHandwriting(pane=focusedPane, notify=false, auto=false){
	// what a reload does for the pen, without one: a new surface and canvases, where the page is in view, and the
	// pen and the keys let go (a Space or a pen the browser lost track of). The drawing, its undo, the zoom, the page
	// and the selection stay
	const hw = pane?.hw;
	if ( !hw ) { return }
	const left = hw.scroll.scrollLeft;
	const top = hw.scroll.scrollTop;
	clearTimeout(hw.realignTimer);
	// for the diagnostics: how far the canvas was from where it belongs, as the browser reports it
	const surfaceRect = hw.surface.getBoundingClientRect();
	const canvasRect = hw.live.getBoundingClientRect();
	hw.lastRealign = {
		auto, at: Math.round(performance.now()),
		canvasOffset: [round1(canvasRect.left - surfaceRect.left - hw.view.x), round1(canvasRect.top - surfaceRect.top - hw.view.y)],
		pageScroll: [window.scrollX, window.scrollY],
	};
	hw.realigns = (hw.realigns || 0) + 1;
	if ( hw.frame ) { cancelAnimationFrame(hw.frame); hw.frame = 0 }
	if ( !auto ) {
		// by hand: whatever was going on lets go (a Space or a pen the browser lost track of)
		if ( hw.selecting || hw.moving ) { finishSelecting(pane, true) }
		if ( hw.current || hw.erasing ) { cancelHandwritingStroke(pane) }
		Object.assign(hw, { pointerId: null, dragPan: null, panning: null, gestureZoom: null, debugAt: null, hover: null });
		hw.touches.clear();
		setSpaceHeld(false);
	}
	// the page itself never scrolls (the app fills the window): Safari may have
	const root = document.scrollingElement;
	if ( root && (root.scrollTop || root.scrollLeft) ) { root.scrollTop = 0; root.scrollLeft = 0 }
	const focused = hw.surface?.contains(document.activeElement);
	buildHandwritingSurface(pane, hw);
	layoutHandwriting(pane);
	hw.scroll.scrollLeft = left;
	hw.scroll.scrollTop = top;
	hw.realignedScroll = [hw.scroll.scrollLeft, hw.scroll.scrollTop];
	placeHandwritingCanvas(pane);
	if ( focused || (!auto && pane === focusedPane) ) { hw.surface.focus({ preventScroll: true }) }
	if ( notify ) { createNotification("Pen realigned", "info", notificationTimeoutShort) }
	// a document saved for the first time: its zoom now has an id to go with
	const tab = tabById(pane.tabId);
	if ( tab?.hwZoom != null ) { saveDocumentZoom(tab) }
}

function layoutHandwriting(pane){
	// where each page is on the surface (x, y, its scale); Infinite: the page in view fills the editor (CSS), and
	// grows to what was drawn plus half an editor to go on drawing, the others aren't shown
	const hw = pane.hw;
	if ( !hw ) { return }
	const { paper, pages } = hw.doc;
	hw.surface.classList.toggle("paged", isSheet(paper));
	paper.color === "theme" ? hw.surface.style.removeProperty("--paper") : hw.surface.style.setProperty("--paper", paper.color);
	hw.pageIndex = Math.max(0, Math.min(hw.pageIndex, pages.length - 1));
	if ( !isSheet(paper) ) {
		pages.forEach((other, i) => { if ( i !== hw.pageIndex ) { Object.assign(other, { x: 0, y: -1e6, scale: hw.zoom, shown: false }) } });
		const page = pages[hw.pageIndex];
		Object.assign(page, { x: 0, y: 0, scale: hw.zoom, shown: true });
		let right = 0;
		let bottom = 0;
		for ( const stroke of page.strokes ) {
			right = Math.max(right, stroke.box.x1 * hw.zoom);
			bottom = Math.max(bottom, stroke.box.y1 * hw.zoom);
		}
		hw.surface.style.minWidth = right ? `${Math.ceil(right + hw.scroll.clientWidth / 2)}px` : "";
		hw.surface.style.minHeight = bottom ? `${Math.ceil(bottom + hw.scroll.clientHeight / 2)}px` : "";
		hw.pagesLayer.replaceChildren();
		placeHandwritingCanvas(pane);
		if ( typeof schedulePresenceRender === "function" ) { schedulePresenceRender() }
		return;
	}
	const size = pageSize(paper);
	const gap = handwritingPageGap;
	// fitted to the editor's width, then zoomed
	const scale = Math.min(1, Math.max(0.2, (hw.scroll.clientWidth - 2 * gap) / size.w)) * hw.zoom;
	const w = size.w * scale;
	const h = size.h * scale;
	const width = Math.max(hw.scroll.clientWidth, w + 2 * gap);
	const single = handwritingPageView() === "single";
	let y = gap;
	pages.forEach((page, i) => {
		const shown = !single || i === hw.pageIndex;
		Object.assign(page, { x: (width - w) / 2, y: shown ? y : -1e6, scale, shown });
		if ( shown ) { y += h + gap }
	});
	hw.surface.style.minWidth = `${Math.ceil(width)}px`;
	hw.surface.style.minHeight = `${Math.ceil(y)}px`;
	// the sheets under the canvas: their color and shadow
	const sheets = pages.filter(p => p.shown).map(page => {
		const sheet = document.createElement("div");
		sheet.className = "hw-page";
		sheet.dataset.pageId = page.id;
		sheet.style.cssText = `left:${page.x}px;top:${page.y}px;width:${w}px;height:${h}px`;
		return sheet;
	});
	hw.pagesLayer.replaceChildren(...sheets);
	placeHandwritingCanvas(pane);
	if ( typeof schedulePresenceRender === "function" ) { schedulePresenceRender() } // the others' pointers (sharing.js)
}

function unscrollSurface(hw){
	if ( hw.surface.scrollTop || hw.surface.scrollLeft ) {
		hw.surface.scrollTop = 0;
		hw.surface.scrollLeft = 0;
	}
}

function handwritingViewStale(hw){
	// the canvases don't cover what is in view (a scroll whose event hasn't come yet)
	const scrollRect = hw.scroll.getBoundingClientRect();
	const rect = hw.surface.getBoundingClientRect();
	return Math.abs(Math.max(0, Math.floor(scrollRect.top - rect.top)) - hw.view.y) > 1
		|| Math.abs(Math.max(0, Math.floor(scrollRect.left - rect.left)) - hw.view.x) > 1;
}

function placeHandwritingCanvas(pane){
	// the canvases cover the part of the surface in view, and are drawn at the screen's resolution
	const hw = pane.hw;
	unscrollSurface(hw);
	const scrollRect = hw.scroll.getBoundingClientRect();
	const rect = hw.surface.getBoundingClientRect();
	const x0 = Math.max(0, Math.floor(scrollRect.left - rect.left));
	const y0 = Math.max(0, Math.floor(scrollRect.top - rect.top));
	const x1 = Math.min(rect.width, Math.ceil(scrollRect.left + hw.scroll.clientWidth - rect.left));
	const y1 = Math.min(rect.height, Math.ceil(scrollRect.top + hw.scroll.clientHeight - rect.top));
	const view = { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
	const dpr = window.devicePixelRatio || 1;
	const width = Math.round(view.w * dpr);
	const height = Math.round(view.h * dpr);
	const same = hw.base.width === width && hw.base.height === height && hw.view.x === view.x && hw.view.y === view.y
		&& hw.view.w === view.w && hw.view.h === view.h && hw.drawnDpr === dpr;
	// a stroke just added, nothing else changed: only it is drawn, over what is there
	const added = hw.added;
	hw.added = null;
	if ( same && added ) {
		drawAddedStroke(pane, added);
		drawLiveStroke(pane);
		return;
	}
	for ( const canvas of [hw.base, hw.live] ) {
		canvas.style.left = `${view.x}px`;
		canvas.style.top = `${view.y}px`;
		canvas.style.width = `${view.w}px`;
		canvas.style.height = `${view.h}px`;
		// (a new size reallocates the canvas's pixels: only when it changes, not on every scroll)
		if ( canvas.width !== width ) { canvas.width = width }
		if ( canvas.height !== height ) { canvas.height = height }
	}
	hw.view = view;
	hw.drawnDpr = dpr;
	drawHandwriting(pane);
	drawLiveStroke(pane);
}

function releaseCanvas(canvas){
	// its pixels given back now (WebKit holds on to a dropped canvas's memory until much later)
	if ( !canvas ) { return }
	canvas.width = 0;
	canvas.height = 0;
}

function drawAddedStroke(pane, { stroke, page }){
	// a stroke added on top of the drawing (the highlighter goes under the ink: drawn anew instead)
	const hw = pane.hw;
	if ( stroke.t === "highlighter" || stroke.t === "image" || !page.shown || !hw.doc.pages.includes(page) ) { return drawHandwriting(pane) }
	const ctx = hw.base.getContext("2d");
	const dpr = window.devicePixelRatio || 1;
	ctx.setTransform(dpr, 0, 0, dpr, -hw.view.x * dpr, -hw.view.y * dpr);
	enterPage(ctx, hw, page);
	drawStroke(ctx, stroke, paperColors(hw).ink);
	ctx.restore();
}

function viewContext(canvas, view){
	const ctx = canvas.getContext("2d");
	const dpr = window.devicePixelRatio || 1;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	ctx.setTransform(dpr, 0, 0, dpr, -view.x * dpr, -view.y * dpr);
	return ctx;
}

function pageRect(hw, page){
	// the page on the surface; Infinite: the whole surface
	if ( !isSheet(hw.doc.paper) ) { return { x: 0, y: 0, w: Infinity, h: Infinity } }
	const size = pageSize(hw.doc.paper);
	return { x: page.x, y: page.y, w: size.w * page.scale, h: size.h * page.scale };
}

function pageViewport(hw, page){
	// the part of the page in view, in the page's own px
	const rect = pageRect(hw, page);
	const x0 = Math.max(hw.view.x, rect.x);
	const y0 = Math.max(hw.view.y, rect.y);
	const x1 = Math.min(hw.view.x + hw.view.w, rect.x + rect.w);
	const y1 = Math.min(hw.view.y + hw.view.h, rect.y + rect.h);
	if ( x1 <= x0 || y1 <= y0 ) { return null }
	return { x: (x0 - page.x) / page.scale, y: (y0 - page.y) / page.scale, w: (x1 - x0) / page.scale, h: (y1 - y0) / page.scale };
}

function enterPage(ctx, hw, page){
	ctx.save();
	ctx.translate(page.x, page.y);
	ctx.scale(page.scale, page.scale);
	if ( isSheet(hw.doc.paper) ) {
		const size = pageSize(hw.doc.paper);
		ctx.beginPath();
		ctx.rect(0, 0, size.w, size.h);
		ctx.clip();
	}
}

function drawHandwriting(pane){
	const hw = pane.hw;
	const ctx = viewContext(hw.base, hw.view);
	const colors = paperColors(hw);
	for ( const page of hw.doc.pages ) {
		if ( !page.shown ) { continue }
		const region = pageViewport(hw, page);
		if ( !region ) { continue }
		enterPage(ctx, hw, page);
		drawPattern(ctx, hw.doc.paper, region, colors, page.scale);
		drawMargins(ctx, hw.doc.paper, colors, page.scale);
		const moving = (hw.moving || hw.resizing) && hw.selection?.page === page ? hw.selection.strokes : null;
		drawStrokes(ctx, page.strokes.filter(s => boxesMeet(s.box, region) && !moving?.has(s)), colors.ink);
		ctx.restore();
	}
}

function drawStrokes(ctx, strokes, ink){
	// the images under everything, then the highlighter, under the ink
	for ( const stroke of strokes ) { if ( stroke.t === "image" ) { drawImageStroke(ctx, stroke) } }
	for ( const stroke of strokes ) { if ( stroke.t === "highlighter" ) { drawStroke(ctx, stroke, ink) } }
	for ( const stroke of strokes ) { if ( stroke.t !== "highlighter" && stroke.t !== "image" ) { drawStroke(ctx, stroke, ink) } }
}

// images: loaded once a window, drawn when they are; until then (or when one can't be: offline and never seen, gone
// from the server) a frame where it goes
const handwritingImages = new Map(); // id: {img, state: "loading" | "loaded" | "failed"}
let handwritingImagesSettled = 0; // how many have loaded (or failed): the thumbnails are drawn again
let handwritingImagesFrame = 0;

function handwritingImage(id){
	let entry = handwritingImages.get(id);
	if ( entry ) { return entry }
	const img = new Image();
	entry = { img, state: "loading" };
	handwritingImages.set(id, entry);
	const settled = (state) => {
		entry.state = state;
		handwritingImagesSettled += 1;
		// (a page of many images: drawn once for those loaded in the same frame)
		cancelAnimationFrame(handwritingImagesFrame);
		handwritingImagesFrame = requestAnimationFrame(redrawAllHandwriting);
	};
	img.onload = () => settled("loaded");
	img.onerror = () => settled("failed");
	img.src = imageUrl(id); // images.js
	return entry;
}

// back online: the images that couldn't be loaded are tried again
window.addEventListener("online", () => {
	for ( const [id, entry] of handwritingImages ) { if ( entry.state === "failed" ) { handwritingImages.delete(id) } }
	redrawAllHandwriting();
});

function drawImageStroke(ctx, stroke){
	const { x0, y0, x1, y1 } = shapeCorners(stroke);
	const entry = handwritingImage(stroke.u);
	ctx.save();
	ctx.globalAlpha = 1;
	if ( entry.state === "loaded" ) {
		ctx.drawImage(entry.img, x0, y0, x1 - x0, y1 - y0);
	} else {
		ctx.fillStyle = "rgba(128, 128, 128, .12)";
		ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
		ctx.strokeStyle = "rgba(128, 128, 128, .7)";
		ctx.lineWidth = 1;
		ctx.setLineDash([4, 3]);
		ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
		if ( entry.state === "failed" ) {
			ctx.beginPath();
			ctx.moveTo(x0, y0);
			ctx.lineTo(x1, y1);
			ctx.moveTo(x1, y0);
			ctx.lineTo(x0, y1);
			ctx.stroke();
		}
	}
	ctx.restore();
}

function drawLiveStroke(pane){
	const hw = pane.hw;
	const ctx = viewContext(hw.live, hw.view);
	if ( hw.debugAt && handwritingDebugOn() ) { drawDebugCrosshair(ctx, hw) }
	if ( hw.hover && !hw.current ) { drawPenHover(ctx, hw) }
	if ( hw.selecting || hw.selection ) { drawSelection(ctx, hw, pane) }
	if ( !hw.current || !hw.currentPage ) { return }
	enterPage(ctx, hw, hw.currentPage);
	drawStroke(ctx, hw.current, paperColors(hw).ink);
	ctx.restore();
}

// the paper: its color, the pattern's and the ink's on it
function paperColors(hw){
	const paper = hw.doc.paper;
	const style = getComputedStyle(hw.surface);
	let background = paper.color;
	if ( paper.color === "theme" ) { background = style.getPropertyValue("--surface").trim() || style.backgroundColor }
	const dark = colorLuminance(background) < 0.45;
	// the theme's ink on the theme's paper; on a paper of its own, an ink that shows on it
	const ink = paper.color === "theme" ? style.color || "#000" : dark ? "#f2f2f2" : "#151515";
	return { ink, dark, background };
}

const handwritingLuminances = new Map();
function colorLuminance(color){
	if ( handwritingLuminances.has(color) ) { return handwritingLuminances.get(color) }
	const probe = document.createElement("canvas").getContext("2d");
	probe.fillStyle = "#808080";
	probe.fillStyle = color || "#ffffff";
	probe.fillRect(0, 0, 1, 1);
	const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
	const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
	handwritingLuminances.set(color, luminance);
	return luminance;
}

function drawPattern(ctx, paper, region, colors, scale=1){
	// lines 8 mm apart under a top margin, Kratka (squares) and dots 5 mm apart
	// on a page with margins: only inside them
	if ( paper.pattern === "blank" ) { return }
	const step = (paper.pattern === "lines" ? 8 : 5) * handwritingPx;
	const hair = 1 / Math.max(scale, 0.01);
	let x0 = region.x;
	let y0 = region.y;
	let x1 = region.x + region.w;
	let y1 = region.y + region.h;
	const margins = pageMargins(paper);
	if ( margins ) {
		const size = pageSize(paper);
		x0 = Math.max(x0, margins.l);
		y0 = Math.max(y0, margins.t);
		x1 = Math.min(x1, size.w - margins.r);
		y1 = Math.min(y1, size.h - margins.b);
		if ( x1 <= x0 || y1 <= y0 ) { return }
	}
	const first = (from) => Math.ceil(from / step) * step;
	ctx.save();
	if ( paper.pattern === "lines" ) {
		ctx.strokeStyle = colors.dark ? "rgba(140, 180, 255, .28)" : "rgba(70, 120, 200, .35)";
		ctx.lineWidth = hair;
		ctx.beginPath();
		const top = isSheet(paper) ? step * 2 : step;
		for ( let y = Math.max(first(y0), top); y <= y1; y += step ) {
			ctx.moveTo(x0, y);
			ctx.lineTo(x1, y);
		}
		ctx.stroke();
	} else if ( paper.pattern === "grid" ) {
		ctx.strokeStyle = colors.dark ? "rgba(255, 255, 255, .14)" : "rgba(60, 90, 140, .22)";
		ctx.lineWidth = hair;
		ctx.beginPath();
		for ( let y = first(y0); y <= y1; y += step ) {
			ctx.moveTo(x0, y);
			ctx.lineTo(x1, y);
		}
		for ( let x = first(x0); x <= x1; x += step ) {
			ctx.moveTo(x, y0);
			ctx.lineTo(x, y1);
		}
		ctx.stroke();
	} else if ( paper.pattern === "dots" ) {
		ctx.fillStyle = colors.dark ? "rgba(255, 255, 255, .3)" : "rgba(0, 0, 0, .3)";
		const r = Math.max(0.9, 1.1 * hair);
		for ( let y = first(y0); y <= y1; y += step ) {
			for ( let x = first(x0); x <= x1; x += step ) { ctx.fillRect(x - r / 2, y - r / 2, r, r) }
		}
	}
	ctx.restore();
}

function drawMargins(ctx, paper, colors, scale=1){
	// a page's margin lines, on its chosen sides, across the whole page like a notebook's
	const margins = pageMargins(paper);
	if ( !margins || paper.marginColor === "none" ) { return }
	const size = pageSize(paper);
	ctx.save();
	ctx.strokeStyle = paper.marginColor;
	ctx.globalAlpha = colors.dark ? 0.75 : 0.65;
	ctx.lineWidth = 1 / Math.max(scale, 0.01);
	ctx.beginPath();
	for ( const x of [margins.l, margins.r && size.w - margins.r].filter(Boolean) ) {
		ctx.moveTo(x, 0);
		ctx.lineTo(x, size.h);
	}
	for ( const y of [margins.t, margins.b && size.h - margins.b].filter(Boolean) ) {
		ctx.moveTo(0, y);
		ctx.lineTo(size.w, y);
	}
	ctx.stroke();
	ctx.restore();
}

function boxesMeet(box, view){
	return box.x1 >= view.x && box.x0 <= view.x + view.w && box.y1 >= view.y && box.y0 <= view.y + view.h;
}

function strokeRadius(stroke, pressure){
	const tool = handwritingTools[stroke.t] || handwritingTools.ballpen;
	const [low, high] = tool.pressure;
	return tool.width * (stroke.w || 1) * (low + (high - low) * pressure) / 2;
}

function strokeBounds(stroke){
	// where it is on its page, for drawing only what's in view, the eraser and the canvas size
	const pad = stroke.t === "image" ? 0 : strokeRadius(stroke, 1) + 1;
	const xs = stroke.p.map(p => p[0]);
	const ys = stroke.p.map(p => p[1]);
	stroke.box = { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad };
	return stroke;
}

function shapeCorners(stroke){
	const [a, b] = [stroke.p[0], stroke.p.at(-1)];
	return { x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) };
}

function shapePath(ctx, stroke){
	// the shape's outline as a path on ctx
	const [a, b] = [stroke.p[0], stroke.p.at(-1)];
	const { x0, y0, x1, y1 } = shapeCorners(stroke);
	ctx.beginPath();
	if ( stroke.k === "line" ) {
		ctx.moveTo(a[0], a[1]);
		ctx.lineTo(b[0], b[1]);
	} else if ( stroke.k === "ellipse" ) {
		ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.max(0.01, (x1 - x0) / 2), Math.max(0.01, (y1 - y0) / 2), 0, 0, Math.PI * 2);
	} else {
		const r = Math.max(0, Math.min(stroke.r || 0, (x1 - x0) / 2, (y1 - y0) / 2));
		ctx.moveTo(x0 + r, y0);
		ctx.arcTo(x1, y0, x1, y1, r);
		ctx.arcTo(x1, y1, x0, y1, r);
		ctx.arcTo(x0, y1, x0, y0, r);
		ctx.arcTo(x0, y0, x1, y0, r);
		ctx.closePath();
	}
}

function drawShape(ctx, stroke, ink){
	const color = (c) => c === "ink" ? ink : c;
	ctx.save();
	ctx.globalAlpha = 1;
	ctx.lineJoin = "round";
	ctx.lineCap = "round";
	ctx.lineWidth = handwritingShapeWidth * (stroke.w || 1);
	shapePath(ctx, stroke);
	if ( stroke.f && stroke.k !== "line" ) {
		ctx.fillStyle = color(stroke.f);
		ctx.fill();
	}
	ctx.strokeStyle = color(stroke.c);
	ctx.stroke();
	ctx.restore();
}

function shapeOutline(stroke){
	// points along the shape's border, for the eraser and the selection (closed: back to the first)
	if ( stroke.k === "line" ) { return stroke.p }
	const { x0, y0, x1, y1 } = shapeCorners(stroke);
	if ( stroke.k === "rect" ) {
		const points = [];
		const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
		for ( let i = 0; i < 4; i++ ) {
			for ( let t = 0; t < 1; t += 0.125 ) {
				points.push([corners[i][0] + (corners[i + 1][0] - corners[i][0]) * t, corners[i][1] + (corners[i + 1][1] - corners[i][1]) * t]);
			}
		}
		points.push(points[0]);
		return points;
	}
	const points = [];
	for ( let i = 0; i <= 32; i++ ) {
		const angle = i / 32 * Math.PI * 2;
		points.push([(x0 + x1) / 2 + Math.cos(angle) * (x1 - x0) / 2, (y0 + y1) / 2 + Math.sin(angle) * (y1 - y0) / 2]);
	}
	return points;
}

function strokeHitPoints(stroke){
	if ( stroke.t === "image" ) { return shapeOutline({ k: "rect", p: stroke.p }) }
	return stroke.t === "shape" ? shapeOutline(stroke) : stroke.p;
}

function pointInShape(stroke, [x, y]){
	// inside a filled rectangle or ellipse
	if ( !stroke.f || stroke.k === "line" ) { return false }
	const { x0, y0, x1, y1 } = shapeCorners(stroke);
	if ( stroke.k === "rect" ) { return x >= x0 && x <= x1 && y >= y0 && y <= y1 }
	const rx = (x1 - x0) / 2;
	const ry = (y1 - y0) / 2;
	if ( !rx || !ry ) { return false }
	return ((x - x0 - rx) / rx) ** 2 + ((y - y0 - ry) / ry) ** 2 <= 1;
}

// the pencil's graphite: a grain of the paper's tooth, the same tile under every stroke (seeded: it doesn't shimmer when redrawn)
const handwritingGrainSize = 128; // the tile's pixels, at half a page px each
let handwritingGrainMask = null;
const handwritingGrainTiles = new Map();
function grainMask(){
	if ( handwritingGrainMask ) { return handwritingGrainMask }
	const n = handwritingGrainSize;
	let seed = 1234567;
	const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
	// value noise, wrapping at the tile's edges: coarse blotches (the paper's tooth) and fine speckles (the graphite)
	const lattice = (cells) => {
		const values = Array.from({ length: cells * cells }, random);
		const at = (x, y) => values[(y % cells) * cells + (x % cells)];
		return (x, y) => {
			const fx = x / n * cells, fy = y / n * cells;
			const x0 = Math.floor(fx), y0 = Math.floor(fy);
			const tx = fx - x0, ty = fy - y0;
			const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
			const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
			const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
			return top + (bottom - top) * sy;
		};
	};
	const tooth = lattice(32);
	const fine = lattice(64);
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = n;
	const g = canvas.getContext("2d");
	const image = g.createImageData(n, n);
	for ( let y = 0; y < n; y++ ) {
		for ( let x = 0; x < n; x++ ) {
			// the tooth's peaks take the graphite, its valleys stay paper; a speck of noise on every pixel
			const v = tooth(x, y) * 0.55 + fine(x, y) * 0.3 + random() * 0.35;
			const a = Math.min(1, Math.max(0, (v - 0.32) * 1.9));
			const i = (y * n + x) * 4;
			image.data[i] = image.data[i + 1] = image.data[i + 2] = 255;
			image.data[i + 3] = Math.round(a * 255);
		}
	}
	g.putImageData(image, 0, 0);
	return handwritingGrainMask = canvas;
}

function grainPattern(ctx, color){
	// the mask in the stroke's color, one tile per color
	let tile = handwritingGrainTiles.get(color);
	if ( !tile ) {
		tile = document.createElement("canvas");
		tile.width = tile.height = handwritingGrainSize;
		const g = tile.getContext("2d");
		g.drawImage(grainMask(), 0, 0);
		g.globalCompositeOperation = "source-in";
		g.fillStyle = color;
		g.fillRect(0, 0, tile.width, tile.height);
		if ( handwritingGrainTiles.size > 32 ) { handwritingGrainTiles.clear() }
		handwritingGrainTiles.set(color, tile);
	}
	const pattern = ctx.createPattern(tile, "repeat");
	pattern.setTransform?.(new DOMMatrix().scale(0.5));
	return pattern;
}

function drawStroke(ctx, stroke, ink){
	if ( stroke.t === "shape" ) { return drawShape(ctx, stroke, ink) }
	const tool = handwritingTools[stroke.t] || handwritingTools.ballpen;
	const color = stroke.c === "ink" ? ink : stroke.c;
	if ( !tool.grain ) { return fillStrokeOutline(ctx, stroke, tool, color, tool.alpha, 1) }
	// the pencil: graphite on the paper's grain, lighter as it's pressed lighter; a faint halo, a denser core
	const points = stroke.p;
	const pressure = points.reduce((sum, p) => sum + p[2], 0) / (points.length || 1);
	const alpha = tool.alpha * (0.7 + 0.45 * pressure);
	const pattern = grainPattern(ctx, color);
	fillStrokeOutline(ctx, stroke, tool, pattern, Math.min(1, alpha * 0.85), 1);
	fillStrokeOutline(ctx, stroke, tool, pattern, Math.min(1, alpha), 0.55);
}

function fillStrokeOutline(ctx, stroke, tool, fill, alpha, scale){
	// the stroke's outline, with each point as wide as its pressure (times scale), filled once: its own overlaps don't darken
	ctx.globalAlpha = alpha;
	ctx.fillStyle = fill;
	ctx.fill(strokeOutline(stroke, tool, scale));
	ctx.globalAlpha = 1;
}

// outlines are kept while the view is drawn, not for the thumbnails (every page's strokes, drawn once)
let handwritingKeepOutlines = true;

function strokeOutline(stroke, tool, scale){
	// the outline as a Path2D, kept on a finished stroke until it changes (strokeBounds gives it a new box): a redraw
	// (a scroll, a zoom, an erase) only fills it again
	if ( stroke.box && stroke.pathsBox === stroke.box ) {
		const kept = stroke.paths.get(scale);
		if ( kept ) { return kept }
	} else if ( stroke.box && handwritingKeepOutlines ) {
		stroke.paths = new Map();
		stroke.pathsBox = stroke.box;
	}
	const path = buildStrokeOutline(stroke, tool, scale);
	if ( stroke.box && handwritingKeepOutlines && stroke.pathsBox === stroke.box ) { stroke.paths.set(scale, path) }
	return path;
}

function buildStrokeOutline(stroke, tool, scale){
	const points = stroke.p;
	const radius = (p) => strokeRadius(stroke, p) * scale;
	const ctx = new Path2D();
	if ( points.length === 1 ) {
		const [x, y, p] = points[0];
		const r = radius(p);
		tool.round ? ctx.arc(x, y, r, 0, Math.PI * 2) : ctx.rect(x - r / 3, y - r, r * 2 / 3, r * 2);
		return ctx;
	}
	const left = [];
	const right = [];
	const angles = [];
	for ( let i = 0; i < points.length; i++ ) {
		const prev = points[Math.max(0, i - 1)];
		const next = points[Math.min(points.length - 1, i + 1)];
		const dx = next[0] - prev[0];
		const dy = next[1] - prev[1];
		const length = Math.hypot(dx, dy) || 1;
		const nx = -dy / length;
		const ny = dx / length;
		const r = radius(points[i][2]);
		left.push([points[i][0] + nx * r, points[i][1] + ny * r]);
		right.push([points[i][0] - nx * r, points[i][1] - ny * r]);
		angles.push(Math.atan2(ny, nx));
	}
	const last = points.length - 1;
	ctx.moveTo(left[0][0], left[0][1]);
	smoothThrough(ctx, left);
	if ( tool.round ) {
		ctx.arc(points[last][0], points[last][1], radius(points[last][2]), angles[last], angles[last] - Math.PI, true);
	} else {
		ctx.lineTo(right[last][0], right[last][1]);
	}
	smoothThrough(ctx, right.slice().reverse());
	if ( tool.round ) {
		ctx.arc(points[0][0], points[0][1], radius(points[0][2]), angles[0] + Math.PI, angles[0], true);
	}
	ctx.closePath();
	return ctx;
}

function smoothThrough(ctx, line){
	// quadratic curves through the midpoints, from the line's first point (already drawn to) to its last
	ctx.lineTo(line[0][0], line[0][1]);
	for ( let i = 1; i < line.length - 1; i++ ) {
		ctx.quadraticCurveTo(line[i][0], line[i][1], (line[i][0] + line[i + 1][0]) / 2, (line[i][1] + line[i + 1][1]) / 2);
	}
	ctx.lineTo(line.at(-1)[0], line.at(-1)[1]);
}

// input
function surfacePoint(pane, e){
	// (with the surface's own scroll, were it ever scrolled: what is under the pointer)
	const surface = pane.hw.surface;
	const rect = surface.getBoundingClientRect();
	return [e.clientX - rect.left + surface.scrollLeft, e.clientY - rect.top + surface.scrollTop];
}

function pageAt(hw, [x, y]){
	return hw.doc.pages.find(page => {
		if ( !page.shown ) { return false }
		const rect = pageRect(hw, page);
		return x >= rect.x && y >= rect.y && x <= rect.x + rect.w && y <= rect.y + rect.h;
	}) || null;
}

function pagePoint(page, [x, y], pressure){
	return [round1((x - page.x) / page.scale), round1((y - page.y) / page.scale), pressure];
}

function round1(n){
	return Math.round(n * 10) / 10;
}

function eventPressure(e){
	// a pen's pressure; a mouse and screens without pressure report 0.5 (or 0, or 1) and draw at the middle.
	// Some browsers report a tablet's pen as a mouse (Firefox on Linux), with its real pressure
	const p = e.pressure;
	if ( e.pointerType === "pen" || (p > 0 && p !== 0.5 && p !== 1) ) {
		return calibratePressure(Math.min(1, Math.max(0.05, p || 0.05)));
	}
	return 0.5;
}

// the pen's pressure calibration (Settings > Handwriting, this device only): off, every point at the middle width;
// on, the sensitivity bends the pen's pressure (light touch: less pressure reaches the full width) and the strength
// says how much it widens and thins the stroke (100%: as the tool does, 0%: not at all, 200%: twice as much).
// Applied when a point is drawn, so what is drawn already stays as it was
let handwritingPressure = loadPressureSettings();

function defaultPressureSettings(){
	return { enabled: true, strength: 100, sensitivity: 0 };
}

function loadPressureSettings(){
	const base = defaultPressureSettings();
	try {
		const saved = JSON.parse(localStorage.getItem(handwritingPressureKey) || "{}") || {};
		const number = (value, min, max, fallback) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
		return {
			enabled: saved.enabled !== false,
			strength: number(saved.strength, 0, 200, base.strength),
			sensitivity: number(saved.sensitivity, -100, 100, base.sensitivity),
		};
	} catch ( err ) { return base }
}

function setPressureSettings(values){
	handwritingPressure = { ...handwritingPressure, ...values };
	try { if ( validateUserConsent(false) ) { localStorage.setItem(handwritingPressureKey, JSON.stringify(handwritingPressure)) } } catch ( err ) {}
}

function calibratePressure(raw, settings=handwritingPressure){
	if ( !settings.enabled ) { return 0.5 }
	const curved = Math.pow(raw, Math.pow(2, -settings.sensitivity / 100));
	const p = 0.5 + (curved - 0.5) * settings.strength / 100;
	return Math.round(Math.min(1, Math.max(0.05, p)) * 100) / 100;
}

// the mouse wheel over a canvas (Settings > Handwriting): scrolls (Ctrl or Cmd: zooms), or zooms (Shift: scrolls)
function handwritingWheelMode(){
	try { return localStorage.getItem(handwritingWheelKey) === "zoom" ? "zoom" : "scroll" } catch ( err ) { return "scroll" }
}

function setHandwritingWheelMode(mode){
	try { if ( validateUserConsent() ) { localStorage.setItem(handwritingWheelKey, mode === "zoom" ? "zoom" : "scroll") } } catch ( err ) {}
}

// the toolbar docked beside the editors (Settings > Handwriting): its tools as icons in 2 columns, or in one
function handwritingSideBar(){
	try { return localStorage.getItem(handwritingSideBarKey) === "narrow" ? "narrow" : "wide" } catch ( err ) { return "wide" }
}

function setHandwritingSideBar(mode){
	try { if ( validateUserConsent() ) { localStorage.setItem(handwritingSideBarKey, mode === "narrow" ? "narrow" : "wide") } } catch ( err ) {}
	applyHandwritingSideBar();
}

function applyHandwritingSideBar(){
	document.getElementById("sub-bar")?.classList.toggle("hw-side-wide", handwritingSideBar() === "wide");
	fitHandwritingToolbar();
}

// fingers on a canvas (Settings > Handwriting): with "only a pen draws" they always scroll and zoom; without it a
// finger draws until a pen has been used (then it's a resting palm). Unset: on for a touch-first device (a tablet)
function handwritingPenOnly(){
	try {
		const saved = localStorage.getItem(handwritingPenOnlyKey);
		if ( saved === "1" || saved === "0" ) { return saved === "1" }
	} catch ( err ) {}
	return handwritingTouchDevice();
}

function handwritingTouchDevice(){
	try { return window.matchMedia("(pointer: coarse)").matches && navigator.maxTouchPoints > 0 } catch ( err ) { return false }
}

function setHandwritingPenOnly(on){
	try { if ( validateUserConsent() ) { localStorage.setItem(handwritingPenOnlyKey, on ? "1" : "0") } } catch ( err ) {}
}

// a pen hovering above the screen (Apple Pencil on M2+ iPad Pro, Wacom, USI / S Pen): where it will draw, as wide
// as the tool draws (the eraser: its circle)
function notePenHover(pane, e){
	const hw = pane.hw;
	const at = surfacePoint(pane, e);
	const eraser = Boolean(e.buttons & 32) || handwritingState.tool === "eraser";
	hw.hover = { at, eraser };
	scheduleLiveStroke(pane);
}

function clearPenHover(pane){
	const hw = pane.hw;
	if ( !hw?.hover ) { return }
	hw.hover = null;
	scheduleLiveStroke(pane);
}

function drawPenHover(ctx, hw){
	const { at, eraser } = hw.hover;
	const tool = handwritingState.tool;
	let radius, color;
	if ( eraser ) {
		radius = handwritingEraserRadius;
		color = "#777";
	} else if ( tool in handwritingTools ) {
		const page = pageAt(hw, at);
		if ( !page ) { return }
		radius = Math.max(2, strokeRadius({ t: tool, w: handwritingWidths[handwritingState.widths[tool]] }, 0.5) * page.scale);
		const c = handwritingState.colors[tool];
		color = c === "ink" ? paperColors(hw).ink : c;
	} else {
		return;
	}
	ctx.save();
	ctx.globalAlpha = 0.7;
	ctx.strokeStyle = color;
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.arc(at[0], at[1], radius, 0, Math.PI * 2);
	ctx.stroke();
	ctx.restore();
}

function capturePointer(el, id){
	// the stroke goes on outside the canvas; a pointer already gone can't be captured
	try { el.setPointerCapture(id) } catch ( err ) {}
}

function handwritingPointerDown(pane, e){
	const hw = pane.hw;
	if ( !hw ) { return }
	closeHandwritingRadial();
	// Space held (like a pan tool) or the middle button: the drag moves the canvas
	// (the Pan tool: any drag)
	const panning = handwritingSpaceHeld || handwritingState.tool === "pan";
	const panButton = e.pointerType !== "touch" && (e.button === 0 || e.button === 1) && (panning || e.button === 1);
	if ( e.pointerType === "mouse" && e.button !== 0 && e.button !== 5 && !panButton ) { return }
	if ( pane !== focusedPane ) { focusPane(pane) }
	hw.hover = null;
	hw.surface.focus({ preventScroll: true });
	if ( hw.surface.scrollTop || hw.surface.scrollLeft || handwritingViewStale(hw) ) { placeHandwritingCanvas(pane) }
	if ( panButton ) {
		if ( hw.current || hw.erasing || hw.dragPan ) { return }
		e.preventDefault();
		capturePointer(hw.surface, e.pointerId);
		hw.dragPan = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
		hw.surface.classList.add("panning");
		return;
	}
	if ( e.pointerType === "pen" ) { handwritingPenSeen = true }
	if ( e.pointerType === "touch" ) {
		hw.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		// a finger on a selected image's trash button deletes it, even where fingers only scroll
		const selection = hw.selection;
		if ( hw.touches.size === 1 && hw.pointerId == null && selection?.page.shown
			&& imageTrashAt(pane, pagePoint(selection.page, surfacePoint(pane, e), 0)) ) {
			e.preventDefault();
			deleteSelection(pane);
			return;
		}
		// two fingers, a finger with "only a pen draws", once a pen has been used (a resting palm) or with the Pan
		// tool: scrolling
		const penOnly = handwritingPenOnly();
		if ( hw.touches.size > 1 || penOnly || handwritingPenSeen || handwritingState.tool === "pan" ) {
			if ( penOnly && !handwritingPenSeen && !handwritingPenOnlyHinted && hw.touches.size === 1 && handwritingState.tool !== "pan" ) {
				handwritingPenOnlyHinted = true;
				createNotification("Only a pen draws here: fingers scroll and zoom. Change it in Settings > Handwriting.", "info", notificationTimeoutShort);
			}
			cancelHandwritingStroke(pane);
			hw.panning = true;
			capturePointer(hw.surface, e.pointerId);
			e.preventDefault();
			return;
		}
	}
	if ( hw.current || hw.erasing || hw.selecting || hw.moving || hw.resizing ) { return }
	const at = surfacePoint(pane, e);
	const page = pageAt(hw, at);
	// between the pages: nothing to draw on
	if ( !page ) { return }
	// a shared document only read, or a locked page: a drag moves the canvas; a selection tool still selects (to copy)
	const refused = handwritingReadOnly(pane) ? "" : pageLocked(page) ? pageLockedMessage(page) : null;
	const selectOnly = refused !== null && isSelectTool(handwritingState.tool);
	if ( refused !== null && !selectOnly ) {
		if ( refused ) { createNotification(refused, "warning", notificationTimeoutShort) }
		if ( e.pointerType === "touch" ) { return }
		e.preventDefault();
		capturePointer(hw.surface, e.pointerId);
		hw.dragPan = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
		hw.surface.classList.add("panning");
		return;
	}
	e.preventDefault();
	capturePointer(hw.surface, e.pointerId);
	hw.pointerId = e.pointerId;
	if ( e.pointerType === "pen" || e.pointerType === "touch" ) { startHoldMenu(pane, e) }
	setCurrentPage(hw, hw.doc.pages.indexOf(page));
	// the pen's eraser end, its eraser button or its barrel button (reported as the right button)
	const penButton = e.pointerType === "pen" && (e.button === 2 || (e.buttons & 2));
	if ( !selectOnly && (handwritingState.tool === "eraser" || (e.buttons & 32) || e.button === 5 || penButton) ) {
		hw.erasing = { removed: [], last: at };
		eraseAt(pane, at, at);
		return;
	}
	const tool = handwritingState.tool;
	if ( isSelectTool(tool) ) {
		startSelecting(pane, page, at);
		return;
	}
	if ( isShapeTool(tool) ) {
		startShape(pane, page, pagePoint(page, at, 0.5), e);
		return;
	}
	hw.currentPage = page;
	hw.current = { t: tool, c: handwritingState.colors[tool], w: handwritingWidths[handwritingState.widths[tool]], p: [pagePoint(page, at, eventPressure(e))] };
	scheduleLiveStroke(pane);
}

function handwritingPointerMove(pane, e){
	const hw = pane.hw;
	if ( !hw ) { return }
	if ( handwritingDebugOn() ) { noteHandwritingPointer(pane, e) }
	// where a paste lands (pasteHandwriting)
	if ( e.pointerType !== "touch" ) { hw.pointerAt = surfacePoint(pane, e) }
	if ( hw.dragPan?.pointerId === e.pointerId ) {
		hw.scroll.scrollBy(hw.dragPan.x - e.clientX, hw.dragPan.y - e.clientY);
		Object.assign(hw.dragPan, { x: e.clientX, y: e.clientY });
		return;
	}
	if ( e.pointerType === "touch" && hw.touches.has(e.pointerId) && hw.panning ) {
		const before = hw.touches.get(e.pointerId);
		const spreadBefore = touchesSpread(hw);
		hw.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		// with two fingers each moves the page by half its move, and pinching zooms
		const share = 1 / hw.touches.size;
		hw.scroll.scrollBy((before.x - e.clientX) * share, (before.y - e.clientY) * share);
		const spreadAfter = touchesSpread(hw);
		if ( spreadBefore && spreadAfter ) {
			zoomHandwriting(pane, hw.zoom * spreadAfter.distance / spreadBefore.distance, spreadAfter.x, spreadAfter.y);
		}
		return;
	}
	if ( e.pointerType === "pen" && hw.pointerId == null ) {
		if ( e.buttons === 0 || e.buttons === 32 ) { notePenHover(pane, e) } else { clearPenHover(pane) }
	}
	if ( hw.hold?.pointerId === e.pointerId && Math.hypot(e.clientX - hw.hold.x, e.clientY - hw.hold.y) > handwritingHoldMenuSlop ) {
		stopHoldMenu(hw);
	}
	if ( e.pointerId !== hw.pointerId ) {
		// over the selection, without a button: it can be dragged
		if ( hw.selection && hw.pointerId == null ) {
			const page = hw.selection.page;
			const local = pagePoint(page, surfacePoint(pane, e), 0);
			const trash = page.shown && imageTrashAt(pane, local);
			if ( trash !== Boolean(hw.overTrash) ) {
				hw.overTrash = trash;
				drawLiveStroke(pane);
			}
			hw.surface.classList.toggle("over-trash", trash);
			const handle = page.shown && !trash ? imageHandleAt(hw, local) : null;
			hw.surface.classList.toggle("over-resize-nwse", handle?.corner === 0 || handle?.corner === 2);
			hw.surface.classList.toggle("over-resize-nesw", handle?.corner === 1 || handle?.corner === 3);
			hw.surface.classList.toggle("over-selection", !trash && !handle && page.shown && pointInBox(local, hw.selection.box));
		}
		return;
	}
	if ( hw.selecting || hw.moving || hw.resizing ) {
		moveSelecting(pane, surfacePoint(pane, e), e);
		return;
	}
	const events = e.getCoalescedEvents?.() || [];
	for ( const event of events.length ? events : [e] ) {
		const at = surfacePoint(pane, event);
		if ( hw.erasing ) {
			eraseAt(pane, hw.erasing.last, at);
			hw.erasing.last = at;
		} else if ( hw.current?.t === "shape" ) {
			shapeTo(hw, pagePoint(hw.currentPage, at, 0.5), event.shiftKey, event.ctrlKey || event.metaKey);
		} else if ( hw.current ) {
			const point = pagePoint(hw.currentPage, at, eventPressure(event));
			const last = hw.current.p.at(-1);
			if ( Math.hypot(point[0] - last[0], point[1] - last[1]) < 0.75 ) {
				last[2] = Math.max(last[2], point[2]);
				continue;
			}
			hw.current.p.push(point);
		}
	}
	if ( hw.current ) { scheduleLiveStroke(pane) }
}

function handwritingPointerUp(pane, e, cancelled=false){
	const hw = pane.hw;
	if ( !hw ) { return }
	if ( hw.dragPan?.pointerId === e.pointerId ) {
		hw.dragPan = null;
		hw.surface.classList.remove("panning");
		// the canvases go where the pan left the view now, not when (or if) the scroll's event comes
		placeHandwritingCanvas(pane);
		scheduleAutoRealign(pane);
		return;
	}
	if ( hw.touches.delete(e.pointerId) ) {
		if ( !hw.touches.size ) {
			if ( hw.panning ) { scheduleAutoRealign(pane) }
			hw.panning = null;
		}
		if ( hw.panning || e.pointerId !== hw.pointerId ) { return }
	}
	if ( hw.hold?.pointerId === e.pointerId ) { stopHoldMenu(hw) }
	if ( e.pointerId !== hw.pointerId ) { return }
	hw.pointerId = null;
	if ( hw.selecting || hw.moving || hw.resizing ) {
		finishSelecting(pane, cancelled);
		return;
	}
	if ( hw.erasing ) {
		const removed = hw.erasing.removed;
		hw.erasing = null;
		if ( removed.length ) { recordHandwriting(pane, { erase: removed }) }
		return;
	}
	const stroke = hw.current;
	const page = hw.currentPage;
	hw.current = null;
	hw.currentPage = null;
	if ( !stroke || cancelled ) { drawLiveStroke(pane); return }
	// a shape needs a size: a click alone draws none
	if ( stroke.t === "shape" ) {
		const { x0, y0, x1, y1 } = shapeCorners(stroke);
		if ( Math.hypot(x1 - x0, y1 - y0) < 2 ) { drawLiveStroke(pane); return }
	}
	if ( stroke.t !== "shape" ) { stroke.p = simplifyPoints(stroke.p) }
	strokeBounds(stroke);
	page.strokes.push(stroke);
	drawLiveStroke(pane);
	recordHandwriting(pane, { add: stroke, page });
}

// shapes: dragged from a corner to the other one (Ctrl or Cmd: from the middle out), Shift: a square or a circle
// (a line: at 45° steps); a line with Align on snaps to horizontal, vertical or 45° when within its radius (degrees)
function startShape(pane, page, start, e){
	const hw = pane.hw;
	const [kind] = handwritingShapeTools[handwritingState.tool];
	const settings = handwritingState.shape;
	const shape = { t: "shape", k: kind, c: handwritingState.colors.shape, w: handwritingWidths[handwritingState.widths.shape], p: [start.slice(), start.slice()] };
	if ( kind === "rect" && settings.radius > 0 ) { shape.r = settings.radius }
	if ( kind !== "line" && settings.fill !== "none" ) { shape.f = settings.fill }
	hw.currentPage = page;
	hw.current = shape;
	hw.shapeStart = start;
	hw.shapeLast = { local: start, shift: e.shiftKey, center: e.ctrlKey || e.metaKey };
	scheduleLiveStroke(pane);
}

function alignedLine(dx, dy, radiusDegrees){
	// to the nearest multiple of 45° when within radiusDegrees of it
	const angle = Math.atan2(dy, dx);
	const step = Math.PI / 4;
	const nearest = Math.round(angle / step) * step;
	if ( Math.abs(angle - nearest) > radiusDegrees * Math.PI / 180 ) { return [dx, dy] }
	const length = Math.hypot(dx, dy);
	return [Math.cos(nearest) * length, Math.sin(nearest) * length];
}

function shapeTo(hw, local, shift, center){
	const shape = hw.current;
	const start = hw.shapeStart;
	let dx = local[0] - start[0];
	let dy = local[1] - start[1];
	if ( shape.k === "line" ) {
		if ( shift ) {
			[dx, dy] = alignedLine(dx, dy, 22.5);
		} else if ( handwritingState.shape.align ) {
			[dx, dy] = alignedLine(dx, dy, handwritingState.shape.snap);
		}
	} else if ( shift ) {
		const size = Math.max(Math.abs(dx), Math.abs(dy));
		dx = (dx < 0 ? -1 : 1) * size;
		dy = (dy < 0 ? -1 : 1) * size;
	}
	const from = center ? [start[0] - dx, start[1] - dy] : start;
	shape.p = [[round1(from[0]), round1(from[1]), 0.5], [round1(start[0] + dx), round1(start[1] + dy), 0.5]];
	hw.shapeLast = { local, shift, center };
}

// Shift, Ctrl or Cmd pressed or let go while a shape is being drawn: it changes at once, without moving
const reshapeOnKey = (e) => {
	if ( !["Shift", "Control", "Meta"].includes(e.key) ) { return }
	const pane = panes.find(p => p.hw?.current?.t === "shape");
	if ( !pane?.hw.shapeLast ) { return }
	shapeTo(pane.hw, pane.hw.shapeLast.local, e.shiftKey, e.ctrlKey || e.metaKey);
	scheduleLiveStroke(pane);
};
document.addEventListener("keydown", reshapeOnKey);
document.addEventListener("keyup", reshapeOnKey);

function touchesSpread(hw){
	// two fingers: how far apart, and their middle
	if ( hw.touches.size !== 2 ) { return null }
	const [a, b] = [...hw.touches.values()];
	const distance = Math.hypot(a.x - b.x, a.y - b.y);
	return distance > 10 ? { distance, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
}

// held still: what the pen was doing is let go (a dot, a selection not drawn), and the circle opens where it is
function startHoldMenu(pane, e){
	const hw = pane.hw;
	stopHoldMenu(hw);
	const hold = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
	hold.timer = setTimeout(() => {
		if ( pane.hw !== hw || hw.hold !== hold || hw.pointerId !== hold.pointerId ) { return }
		hw.hold = null;
		cancelHandwritingStroke(pane);
		openHandwritingRadial(pane, hold.x, hold.y);
	}, handwritingHoldMenuDelay);
	hw.hold = hold;
}

function stopHoldMenu(hw){
	if ( !hw?.hold ) { return }
	clearTimeout(hw.hold.timer);
	hw.hold = null;
}

function cancelHandwritingStroke(pane){
	const hw = pane.hw;
	stopHoldMenu(hw);
	if ( hw.selecting || hw.moving || hw.resizing ) { finishSelecting(pane, true) }
	hw.current = null;
	hw.currentPage = null;
	hw.pointerId = null;
	if ( hw.erasing ) {
		// what was erased so far stays erased, and can be undone
		if ( hw.erasing.removed.length ) { recordHandwriting(pane, { erase: hw.erasing.removed }) }
		hw.erasing = null;
	}
	drawLiveStroke(pane);
}

// selection: a rectangle or a lasso drawn on a page selects its strokes (most of their points inside), dragging
// inside the selection's box moves them on the page; Delete removes them, Esc or the tool's × lets them go
function startSelecting(pane, page, at){
	const hw = pane.hw;
	const local = pagePoint(page, at, 0);
	const selection = hw.selection;
	if ( selection?.page === page && imageTrashAt(pane, local) ) {
		// the selected image's trash button (the pointer's lifting then does nothing; no circle on a long press)
		stopHoldMenu(hw);
		deleteSelection(pane);
		return;
	}
	const handle = selection?.page === page ? imageHandleAt(hw, local) : null;
	if ( handle ) {
		// a selected image's corner: it is resized from the other corner (a locked page, a document only read: it stays)
		// (where it was taken, from the corner: the corner follows the pointer at that distance)
		const { x0, y0, x1, y1 } = shapeCorners(handle.stroke);
		const corner = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]][handle.corner];
		hw.resizing = {
			stroke: handle.stroke, corner: handle.corner, from: handle.stroke.p.map(p => [...p]), start: local,
			grab: [local[0] - corner[0], local[1] - corner[1]], fixed: selectionFixed(pane),
		};
		drawHandwriting(pane); // without the image, the live canvas draws it as it is resized
	} else if ( selection && selection.page === page && pointInBox(local, selection.box) ) {
		// (a locked page, a document only read: they stay where they are)
		hw.moving = { from: local, dx: 0, dy: 0, fixed: selectionFixed(pane) };
		drawHandwriting(pane); // without the selected strokes, the live canvas draws them where they go
	} else {
		if ( selection ) { clearSelection(pane) }
		hw.selecting = { kind: handwritingState.tool, page, points: [local] };
	}
	scheduleLiveStroke(pane);
}

function moveSelecting(pane, at, e=null){
	const hw = pane.hw;
	if ( hw.resizing ) {
		const { stroke, corner, from, start, grab, fixed } = hw.resizing;
		const local = pagePoint(hw.selection.page, at, 0);
		if ( fixed ) {
			if ( !hw.resizing.warned && Math.hypot(local[0] - start[0], local[1] - start[1]) > 4 ) {
				hw.resizing.warned = true;
				createNotification(fixed, "warning", notificationTimeoutShort);
			}
		} else {
			// Shift: its sides on their own, else it keeps its proportions
			stroke.p = resizedImageCorners(from, corner, [local[0] - grab[0], local[1] - grab[1]], Boolean(e?.shiftKey));
			strokeBounds(stroke);
			hw.selection.box = selectionBox(hw.selection.strokes);
		}
		scheduleLiveStroke(pane);
		return;
	}
	if ( hw.moving?.fixed ) {
		const local = pagePoint(hw.selection.page, at, 0);
		if ( !hw.moving.warned && Math.hypot(local[0] - hw.moving.from[0], local[1] - hw.moving.from[1]) > 4 ) {
			hw.moving.warned = true;
			createNotification(hw.moving.fixed, "warning", notificationTimeoutShort);
		}
	} else if ( hw.moving ) {
		const local = pagePoint(hw.selection.page, at, 0);
		hw.moving.dx = round1(local[0] - hw.moving.from[0]);
		hw.moving.dy = round1(local[1] - hw.moving.from[1]);
	} else {
		const local = pagePoint(hw.selecting.page, at, 0);
		const points = hw.selecting.points;
		if ( hw.selecting.kind === "select-rect" ) {
			points[1] = local;
		} else if ( Math.hypot(local[0] - points.at(-1)[0], local[1] - points.at(-1)[1]) >= 2 ) {
			points.push(local);
		}
	}
	scheduleLiveStroke(pane);
}

function selectionFixed(pane){
	// why the selection can be copied but not changed (moved, cut, deleted), "" when it can
	const page = pane?.hw?.selection?.page;
	if ( !page ) { return "" }
	return handwritingReadOnly(pane) ? "This document is read-only" : pageLocked(page) ? pageLockedMessage(page) : "";
}

function finishSelecting(pane, cancelled=false){
	const hw = pane.hw;
	if ( hw.resizing ) {
		const { stroke, from } = hw.resizing;
		hw.resizing = null;
		const to = stroke.p.map(p => [...p]);
		if ( !cancelled && JSON.stringify(from) !== JSON.stringify(to) ) {
			recordHandwriting(pane, { resize: { page: hw.selection.page, stroke, from, to } });
		} else {
			stroke.p = from;
			strokeBounds(stroke);
		}
		if ( hw.selection ) { hw.selection.box = selectionBox(hw.selection.strokes) }
		drawHandwriting(pane);
		drawLiveStroke(pane);
		return;
	}
	if ( hw.moving ) {
		const { dx, dy } = hw.moving;
		hw.moving = null;
		if ( !cancelled && (dx || dy) ) {
			const move = { page: hw.selection.page, strokes: [...hw.selection.strokes], dx, dy };
			shiftStrokes(move.strokes, dx, dy);
			hw.selection.box = selectionBox(hw.selection.strokes);
			recordHandwriting(pane, { move });
		} else {
			drawHandwriting(pane);
		}
		drawLiveStroke(pane);
		return;
	}
	const { kind, page, points } = hw.selecting;
	hw.selecting = null;
	const contains = cancelled ? null : selectionShape(kind, points);
	// a click (no rectangle, no lasso) on an image selects it
	const clicked = !cancelled && !contains && points.length ? imageAt(page, points[0]) : null;
	const strokes = contains ? page.strokes.filter(stroke => {
		const points = strokeHitPoints(stroke);
		return points.filter(p => contains(p)).length * 2 >= points.length;
	}) : clicked ? [clicked] : [];
	hw.selection = strokes.length ? { page, strokes: new Set(strokes), box: selectionBox(strokes) } : null;
	drawLiveStroke(pane);
	renderHandwritingToolbar();
	renderHandwritingRadial();
}

function selectionShape(kind, points){
	// a test of a point being inside the rectangle or the lasso; null when it has no area
	if ( kind === "select-rect" ) {
		if ( points.length < 2 ) { return null }
		const [a, b] = [points[0], points.at(-1)];
		const box = { x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) };
		if ( box.x1 - box.x0 < 2 || box.y1 - box.y0 < 2 ) { return null }
		return (p) => pointInBox(p, box);
	}
	if ( points.length < 3 ) { return null }
	return (p) => pointInPolygon(p, points);
}

function pointInBox([x, y], box){
	return x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
}

function imageAt(page, point){
	// the image on top under a point of the page, null when there is none
	for ( let i = page.strokes.length - 1; i >= 0; i-- ) {
		const stroke = page.strokes[i];
		if ( stroke.t === "image" && pointInBox(point, shapeCorners(stroke)) ) { return stroke }
	}
	return null;
}

function selectedImage(hw){
	// the image selected on its own: it has resize handles
	const strokes = hw?.selection?.strokes;
	if ( strokes?.size !== 1 ) { return null }
	const [stroke] = strokes;
	return stroke.t === "image" ? stroke : null;
}

function imageHandles(stroke, scale){
	// its corners' handles (top left, top right, bottom right, bottom left), just outside it, as the selection's box is
	const pad = 4 / scale;
	const { x0, y0, x1, y1 } = shapeCorners(stroke);
	return [[x0 - pad, y0 - pad], [x1 + pad, y0 - pad], [x1 + pad, y1 + pad], [x0 - pad, y1 + pad]];
}

function imageHandleAt(hw, point){
	// {stroke, corner} of the selected image's handle under a point of its page
	const stroke = selectedImage(hw);
	if ( !stroke ) { return null }
	const scale = hw.selection.page.scale || 1;
	const reach = (handwritingImageHandle + 3) / scale;
	const corner = imageHandles(stroke, scale).findIndex(([x, y]) => Math.abs(point[0] - x) <= reach && Math.abs(point[1] - y) <= reach);
	return corner === -1 ? null : { stroke, corner };
}

function imageTrashButton(pane){
	// {x, y, r} (page px) of the round button that deletes the selected image: above it, centered; below it when the
	// page's top is in the way, inside it when both are; null without an image on its own, or one that can't be deleted
	const hw = pane.hw;
	const stroke = selectedImage(hw);
	if ( !stroke || hw.moving || hw.resizing ) { return null }
	const page = hw.selection.page;
	if ( selectionFixed(pane) ) { return null }
	const scale = page.scale || 1;
	const r = handwritingImageTrash / scale;
	const out = (4 + handwritingImageTrashGap) / scale + r;
	const { x0, y0, x1, y1 } = shapeCorners(stroke);
	const size = isSheet(hw.doc.paper) ? pageSize(hw.doc.paper) : { w: Infinity, h: Infinity };
	let y = y0 - out;
	if ( y - r < 0 ) { y = y1 + out }
	if ( y + r > size.h ) { y = Math.max(y0 + r + 4 / scale, r) }
	const x = Math.min(Math.max((x0 + x1) / 2, r), size.w - r);
	return { x, y, r };
}

function imageTrashAt(pane, point){
	const button = imageTrashButton(pane);
	return Boolean(button) && Math.hypot(point[0] - button.x, point[1] - button.y) <= button.r + 2 / (pane.hw.selection.page.scale || 1);
}

function drawImageTrash(ctx, pane, accent){
	// a round button with a bin on it (page px; the context is in the page's)
	const hw = pane.hw;
	const button = imageTrashButton(pane);
	if ( !button ) { return }
	const { x, y, r } = button;
	const u = r / handwritingImageTrash; // a screen px
	ctx.save();
	ctx.setLineDash([]);
	ctx.globalAlpha = 1;
	ctx.shadowColor = "rgba(0, 0, 0, .25)";
	ctx.shadowBlur = 4 * u * (hw.selection.page.scale || 1);
	ctx.fillStyle = hw.overTrash ? "#d93025" : paperColors(hw).background;
	ctx.beginPath();
	ctx.arc(x, y, r, 0, Math.PI * 2);
	ctx.fill();
	ctx.shadowColor = "transparent";
	ctx.strokeStyle = hw.overTrash ? "#d93025" : accent;
	ctx.lineWidth = 1.25 * u;
	ctx.stroke();
	// the bin: its lid and handle, its body, two lines on it
	const ink = hw.overTrash ? "#ffffff" : "#d93025";
	ctx.strokeStyle = ink;
	ctx.lineWidth = 1.6 * u;
	ctx.lineCap = "round";
	ctx.lineJoin = "round";
	ctx.beginPath();
	ctx.moveTo(x - 6 * u, y - 4 * u);
	ctx.lineTo(x + 6 * u, y - 4 * u);
	ctx.moveTo(x - 2 * u, y - 4 * u);
	ctx.lineTo(x - 2 * u, y - 6 * u);
	ctx.lineTo(x + 2 * u, y - 6 * u);
	ctx.lineTo(x + 2 * u, y - 4 * u);
	ctx.moveTo(x - 4.5 * u, y - 4 * u);
	ctx.lineTo(x - 3.7 * u, y + 6 * u);
	ctx.lineTo(x + 3.7 * u, y + 6 * u);
	ctx.lineTo(x + 4.5 * u, y - 4 * u);
	ctx.moveTo(x - 1.2 * u, y - 1.5 * u);
	ctx.lineTo(x - 1.2 * u, y + 3.5 * u);
	ctx.moveTo(x + 1.2 * u, y - 1.5 * u);
	ctx.lineTo(x + 1.2 * u, y + 3.5 * u);
	ctx.stroke();
	ctx.restore();
}

function resizedImageCorners(from, corner, point, free=false){
	// an image's corners with one of them (0 top left, 1 top right, 2 bottom right, 3 bottom left) dragged to point and
	// the opposite one staying; free: its width and height on their own, else in its proportions. Never flipped, never
	// smaller than handwritingImageMinSize
	const [x0, y0] = [Math.min(from[0][0], from[1][0]), Math.min(from[0][1], from[1][1])];
	const [x1, y1] = [Math.max(from[0][0], from[1][0]), Math.max(from[0][1], from[1][1])];
	const left = corner === 0 || corner === 3;
	const top = corner === 0 || corner === 1;
	const fixedX = left ? x1 : x0;
	const fixedY = top ? y1 : y0;
	const w0 = Math.max(x1 - x0, 0.1);
	const h0 = Math.max(y1 - y0, 0.1);
	let w = Math.max(handwritingImageMinSize, left ? fixedX - point[0] : point[0] - fixedX);
	let h = Math.max(handwritingImageMinSize, top ? fixedY - point[1] : point[1] - fixedY);
	if ( !free ) {
		const scale = Math.max(w / w0, h / h0, handwritingImageMinSize / Math.min(w0, h0));
		w = w0 * scale;
		h = h0 * scale;
	}
	const nx = left ? fixedX - w : fixedX;
	const ny = top ? fixedY - h : fixedY;
	return [[round1(nx), round1(ny), 0.5], [round1(nx + w), round1(ny + h), 0.5]];
}

function pointInPolygon([x, y], polygon){
	// even-odd: the lasso closes from its last point to its first
	let inside = false;
	for ( let i = 0, j = polygon.length - 1; i < polygon.length; j = i++ ) {
		const [xi, yi] = polygon[i];
		const [xj, yj] = polygon[j];
		if ( (yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi ) { inside = !inside }
	}
	return inside;
}

function selectionBox(strokes){
	const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
	for ( const stroke of strokes ) {
		box.x0 = Math.min(box.x0, stroke.box.x0);
		box.y0 = Math.min(box.y0, stroke.box.y0);
		box.x1 = Math.max(box.x1, stroke.box.x1);
		box.y1 = Math.max(box.y1, stroke.box.y1);
	}
	return box;
}

function shiftStrokes(strokes, dx, dy){
	for ( const stroke of strokes ) {
		for ( const point of stroke.p ) {
			point[0] = round1(point[0] + dx);
			point[1] = round1(point[1] + dy);
		}
		strokeBounds(stroke);
	}
}

function clearSelection(pane){
	const hw = pane?.hw;
	if ( !hw ) { return }
	hw.selection = null;
	hw.selecting = null;
	if ( hw.resizing ) {
		hw.resizing.stroke.p = hw.resizing.from;
		strokeBounds(hw.resizing.stroke);
		hw.resizing = null;
		drawHandwriting(pane);
	}
	if ( hw.moving ) {
		hw.moving = null;
		drawHandwriting(pane);
	}
	hw.overTrash = false;
	hw.surface.classList.remove("over-selection", "over-resize-nwse", "over-resize-nesw", "over-trash");
	drawLiveStroke(pane);
	renderHandwritingToolbar();
	renderHandwritingRadial();
}

function deleteSelection(pane){
	// as the eraser does: undoable
	const hw = pane?.hw;
	const selection = hw?.selection;
	if ( !selection ) { return }
	const fixed = selectionFixed(pane);
	if ( fixed ) { return createNotification(fixed, "warning", notificationTimeoutShort) }
	const removed = [];
	for ( const stroke of [...selection.strokes] ) {
		const index = selection.page.strokes.indexOf(stroke);
		if ( index === -1 ) { continue }
		removed.push({ stroke, page: selection.page, index });
		selection.page.strokes.splice(index, 1);
	}
	clearSelection(pane);
	if ( removed.length ) { recordHandwriting(pane, { erase: removed }) }
}

// copy, cut and paste of the selection, with the system clipboard: the strokes go there as HTML holding them
// (handwritingClipboardHtml: what every browser reads back, with Ctrl+V or navigator.clipboard) and, with Ctrl+C / X,
// as handwritingClipboardType too; another tab or window of Write.JS pastes them. Ctrl+C, X, V go through the copy,
// cut and paste events; the toolbar's and the circle's Cut, Copy and Paste through navigator.clipboard. A paste takes
// what the system clipboard has: strokes, or an image (uploaded, images.js). navigator.clipboard is only there on
// https (or localhost), and the user may refuse it: then Copy goes through the copy command (copyWithCommand), and
// Paste opens a box to paste into with the system's own Paste (a long press on a tablet, openPasteBox), which also
// offers what was last copied in the window (handwritingClipboard; pasted too where Ctrl+V sends no event).
// A paste lands under the pointer when it is over a page, else where the strokes were (a bit lower and to the right
// on the page they came from); the pasted strokes are the selection, undoable
const handwritingClipboardType = "application/x-writejs-strokes";
const handwritingClipboardAttribute = "data-writejs-strokes";
let handwritingClipboard = null;
let handwritingClipboardJson = "";

function handwritingClipboardHtml(json){
	return `<div ${handwritingClipboardAttribute}="${escapeHtmlText(json)}"></div>`;
}

function strokesJsonOfHtml(html){
	// the strokes' JSON a clipboard's HTML holds, "" when it holds none
	if ( !html?.includes(handwritingClipboardAttribute) ) { return "" }
	const doc = new DOMParser().parseFromString(html, "text/html");
	return doc.querySelector(`[${handwritingClipboardAttribute}]`)?.getAttribute(handwritingClipboardAttribute) || "";
}

function useClipboardStrokes(json){
	// strokes from the system clipboard as the window's clipboard; the window's own (with its count of pastes) when they
	// are the same. false: they aren't strokes
	if ( json === handwritingClipboardJson && handwritingClipboard ) { return true }
	const parsed = parseClipboardStrokes(json);
	if ( !parsed ) { return false }
	handwritingClipboard = parsed;
	handwritingClipboardJson = json;
	renderHandwritingToolbar();
	return true;
}

let handwritingPendingCopy = null; // the strokes' JSON the copy command (copyWithCommand) puts in the clipboard

async function writeSystemClipboard(json){
	// the toolbar's and the circle's Copy and Cut: the strokes into the system clipboard; false when the browser refuses
	handwritingClipboardJson = json;
	// (no navigator.clipboard: called right away, while the tap still lets the page copy)
	if ( !navigator.clipboard?.write || typeof ClipboardItem === "undefined" ) { return copyWithCommand(json) }
	try {
		const html = new Blob([handwritingClipboardHtml(json)], { type: "text/html" });
		await navigator.clipboard.write([new ClipboardItem({ "text/html": html })]);
		return true;
	} catch {
		return copyWithCommand(json);
	}
}

function copyWithCommand(json){
	// the copy command on a bit of selected text: its copy event puts the strokes in instead (on http too)
	const focused = document.activeElement;
	const area = document.createElement("textarea");
	area.value = " ";
	area.setAttribute("readonly", "");
	area.setAttribute("aria-hidden", "true");
	area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
	document.body.append(area);
	area.select();
	area.setSelectionRange(0, area.value.length);
	handwritingPendingCopy = json;
	let copied = false;
	try { copied = document.execCommand("copy") } catch {}
	handwritingPendingCopy = null;
	area.remove();
	focused?.focus?.({ preventScroll: true });
	return copied;
}

function copyToSystem(pane=focusedPane, cut=false){
	const json = cut ? cutSelection(pane) : copySelection(pane);
	if ( json ) { writeSystemClipboard(json) }
	return json;
}

async function pasteFromSystem(pane=focusedPane, at=null, underPointer=true, boxAt=null){
	// the toolbar's and the circle's Paste: what the system clipboard has, strokes or an image. Where the browser doesn't
	// let the app read it: a box to paste into (boxAt: where, on the screen)
	if ( !pane?.hw ) { return false }
	let items;
	try {
		if ( !navigator.clipboard?.read ) { throw new Error("no clipboard") }
		items = await navigator.clipboard.read();
	} catch {
		openPasteBox(pane, at, underPointer, boxAt);
		return false;
	}
	for ( const item of items ) {
		if ( item.types.includes("text/html") ) {
			const json = strokesJsonOfHtml(await (await item.getType("text/html")).text());
			if ( json && useClipboardStrokes(json) ) { return pasteHandwriting(pane, handwritingClipboard, at, underPointer) }
		}
		const type = item.types.find(t => imageAccept.split(",").includes(t)); // images.js
		if ( type ) {
			const blob = await item.getType(type);
			return insertHandwritingImage(new File([blob], `pasted.${type.split("/")[1]}`, { type }), pane, at);
		}
	}
	createNotification("Nothing to paste: the clipboard has no drawing or image", "info", notificationTimeoutShort);
	return false;
}

function cloneStroke(stroke){
	const { t, c, w, k, f, r, u } = stroke;
	if ( t === "image" ) { return { t, u, p: stroke.p.map(point => [...point]) } }
	const copy = { t, c, w, p: stroke.p.map(point => [...point]) };
	if ( t === "shape" ) { Object.assign(copy, { k }, f ? { f } : {}, r ? { r } : {}) }
	return copy;
}

function copySelection(pane=focusedPane){
	// the selection into the clipboard; its JSON for the system clipboard, null without a selection
	const selection = pane?.hw?.selection;
	if ( !selection ) { return null }
	const page = selection.page;
	// in the order they are drawn in
	const strokes = page.strokes.filter(s => selection.strokes.has(s)).map(cloneStroke);
	handwritingClipboard = { strokes, pageId: page.id, pastes: 0 };
	renderHandwritingToolbar();
	return JSON.stringify({ v: 1, pageId: page.id, strokes: strokes.map(s => ({ ...s, p: encodePoints(s.p) })) });
}

function cutSelection(pane=focusedPane){
	const hw = pane?.hw;
	if ( !hw?.selection ) { return null }
	const refused = selectionFixed(pane);
	if ( refused ) {
		createNotification(refused, "warning", notificationTimeoutShort);
		return null;
	}
	const json = copySelection(pane);
	deleteSelection(pane);
	return json;
}

function parseClipboardStrokes(json){
	// handwritingClipboardType's data: a clipboard, null when it isn't strokes
	try {
		const data = JSON.parse(json);
		const strokes = cleanStrokes((data?.strokes || []).map(s => typeof s?.p === "string" ? { ...s, p: decodePoints(s.p) } : s))
			.filter(s => s.t in handwritingTools || s.t === "shape" || s.t === "image")
			.map(cloneStroke);
		return strokes.length ? { strokes, pageId: typeof data.pageId === "string" ? data.pageId : null, pastes: 0 } : null;
	} catch {
		return null;
	}
}

function pasteHandwriting(pane=focusedPane, clipboard=handwritingClipboard, at=null, underPointer=true){
	// clipboard's strokes onto a page; at: a point on the surface to put them under (else the pointer's, when
	// underPointer)
	const hw = pane?.hw;
	if ( !hw || !clipboard?.strokes.length ) { return false }
	if ( !at && underPointer ) { at = hw.pointerAt }
	const under = at ? pageAt(hw, at) : null;
	const page = under || hw.doc.pages[currentPageIndex(hw)];
	if ( !page ) { return false }
	if ( handwritingReadOnly(pane) || pageLocked(page) ) {
		createNotification(handwritingReadOnly(pane) ? "This document is read-only" : pageLockedMessage(page), "warning", notificationTimeoutShort);
		return false;
	}
	const strokes = clipboard.strokes.map(cloneStroke);
	strokes.forEach(strokeBounds);
	const box = selectionBox(strokes);
	let dx = 0, dy = 0;
	if ( under ) {
		const [x, y] = pagePoint(page, at, 0);
		dx = x - (box.x0 + box.x1) / 2;
		dy = y - (box.y0 + box.y1) / 2;
	} else if ( clipboard.pageId === page.id ) {
		clipboard.pastes += 1;
		dx = dy = 16 * clipboard.pastes;
	}
	// on a sheet: inside it, as far as it fits
	const size = isSheet(hw.doc.paper) ? pageSize(hw.doc.paper) : null;
	const fit = (low, high, shift, max) => {
		if ( high + shift > max ) { shift = max - high }
		if ( low + shift < 0 ) { shift = -low }
		return shift;
	};
	if ( size ) {
		dx = fit(box.x0, box.x1, dx, size.w);
		dy = fit(box.y0, box.y1, dy, size.h);
	} else {
		dx = Math.max(dx, -box.x0);
		dy = Math.max(dy, -box.y0);
	}
	shiftStrokes(strokes, round1(dx), round1(dy));
	return placeStrokes(pane, page, strokes);
}

function placeStrokes(pane, page, strokes){
	// strokes (pasted, an image) added on top of the page, undoable, as the selection; false when they can't be
	const hw = pane.hw;
	if ( hw.selection ) { clearSelection(pane) }
	page.strokes.push(...strokes);
	recordHandwriting(pane, { place: { page, strokes } });
	if ( !page.strokes.includes(strokes[0]) ) { return false } // refused, taken back
	setCurrentPage(hw, hw.doc.pages.indexOf(page));
	// selected, to be moved where they go
	if ( !isSelectTool(handwritingState.tool) ) { setHandwritingTool("select-rect") }
	hw.selection = { page, strokes: new Set(strokes), box: selectionBox(strokes) };
	drawHandwriting(pane);
	drawLiveStroke(pane);
	renderHandwritingToolbar();
	renderHandwritingRadial();
	return true;
}

// images (images.js): picked (or pasted, dropped), uploaded, then placed on the page under the pointer, else in the middle
// of what is shown of the current page; as big as it is, made smaller to fit the view (and the sheet). It is the selection
// then, to be moved or resized right away
async function insertHandwritingImage(file=null, pane=focusedPane, at=null){
	const hw = pane?.hw;
	if ( !hw || !imagesAvailable() ) { return false }
	if ( handwritingReadOnly(pane) ) {
		createNotification("This document is read-only", "warning", notificationTimeoutShort);
		return false;
	}
	file ||= await pickImageFile();
	if ( !file ) { return false }
	const uploaded = await uploadImage(file);
	if ( !uploaded ) { return false }
	let img;
	try { img = await loadImage(uploaded.url) } catch {
		createNotification("The image was uploaded, but it can't be shown", "error", notificationTimeoutLong);
		return false;
	}
	handwritingImages.set(uploaded.image_id, { img, state: "loaded" });
	if ( pane.hw !== hw ) {
		createNotification("The image was uploaded, but its document isn't open any more: add it again", "warning", notificationTimeoutLong);
		return false;
	}
	return placeHandwritingImage(pane, uploaded.image_id, img.naturalWidth, img.naturalHeight, at);
}

function placeHandwritingImage(pane, id, width, height, at=null){
	const hw = pane.hw;
	const under = at ? pageAt(hw, at) : null;
	const page = under || hw.doc.pages[currentPageIndex(hw)];
	if ( !page ) { return false }
	if ( pageLocked(page) ) {
		createNotification(pageLockedMessage(page), "warning", notificationTimeoutShort);
		return false;
	}
	const sheet = isSheet(hw.doc.paper) ? pageSize(hw.doc.paper) : null;
	const view = (page.shown && pageViewport(hw, page)) || { x: 0, y: 0, w: sheet?.w ?? 800, h: sheet?.h ?? 600 };
	let maxW = view.w * 0.8;
	let maxH = view.h * 0.8;
	if ( sheet ) {
		maxW = Math.min(maxW, sheet.w * 0.9);
		maxH = Math.min(maxH, sheet.h * 0.9);
	}
	const scale = Math.min(1, maxW / Math.max(1, width), maxH / Math.max(1, height));
	const w = Math.max(handwritingImageMinSize, width * scale);
	const h = Math.max(handwritingImageMinSize, height * scale);
	const [cx, cy] = under ? pagePoint(page, at, 0) : [view.x + view.w / 2, view.y + view.h / 2];
	// on a sheet: inside it; on an Infinite page: not over its top or left edge
	const fit = (start, size, max) => Math.max(0, max == null ? start : Math.min(start, max - size));
	const x0 = fit(cx - w / 2, w, sheet?.w);
	const y0 = fit(cy - h / 2, h, sheet?.h);
	const image = strokeBounds({ t: "image", u: id, p: [[round1(x0), round1(y0), 0.5], [round1(x0 + w), round1(y0 + h), 0.5]] });
	return placeStrokes(pane, page, [image]);
}

function pasteClipboardData(pane, data, at=null, underPointer=true){
	// a paste event's data onto a page: strokes, else an image (a screenshot, one copied from a page or a file: uploaded),
	// under the pointer (underPointer) or at
	const hw = pane.hw;
	const json = data?.getData(handwritingClipboardType) || strokesJsonOfHtml(data?.getData("text/html"));
	if ( json && useClipboardStrokes(json) ) { return pasteHandwriting(pane, handwritingClipboard, at, underPointer) }
	const images = imageFilesOf(data); // images.js
	if ( images.length ) { return insertHandwritingImage(images[0], pane, at || (underPointer ? hw.pointerAt : null)) }
	// the system clipboard has something else (text): nothing to paste; no data at all: the window's last copy
	if ( data?.types.length ) {
		createNotification("Nothing to paste: the clipboard has no drawing or image", "info", notificationTimeoutShort);
		return false;
	}
	return pasteHandwriting(pane, handwritingClipboard, at, underPointer);
}

// the paste box: where the page can't read the clipboard itself, the system's Paste (a long press on a tablet, the
// browser's menu, Ctrl+V) pastes into it; with what was last copied in the window as a button too
let handwritingPasteBox = null;

function openPasteBox(pane, at=null, underPointer=true, boxAt=null){
	closePasteBox();
	const box = document.createElement("div");
	box.className = "hw-paste-box";
	box.setAttribute("role", "dialog");
	box.setAttribute("aria-label", "Paste");
	const target = document.createElement("div");
	target.className = "hw-paste-target";
	target.contentEditable = "true";
	// (no keyboard on a tablet: only its Paste is wanted)
	target.setAttribute("inputmode", "none");
	target.setAttribute("aria-label", "Paste here");
	target.dataset.placeholder = handwritingTouchDevice() ? "Press and hold here, then tap Paste" : "Paste here: Ctrl+V (⌘V) or right click > Paste";
	target.addEventListener("paste", (e) => {
		e.preventDefault();
		e.stopPropagation();
		closePasteBox(true);
		pasteClipboardData(pane, e.clipboardData, at, underPointer);
	});
	// (nothing typed or dropped into it)
	target.addEventListener("beforeinput", (e) => { if ( e.inputType !== "insertFromPaste" ) { e.preventDefault() } });
	target.addEventListener("drop", (e) => e.preventDefault());
	const close = document.createElement("button");
	close.type = "button";
	close.className = "small-btn hw-paste-close";
	close.textContent = "✕";
	close.title = "Close";
	close.setAttribute("aria-label", "Close");
	close.addEventListener("click", () => closePasteBox(true));
	box.append(target, close);
	if ( handwritingClipboard ) {
		const last = document.createElement("button");
		last.type = "button";
		last.className = "small-btn hw-paste-last";
		last.textContent = "Paste the drawing copied here";
		last.addEventListener("click", () => {
			closePasteBox(true);
			pasteHandwriting(pane, handwritingClipboard, at, underPointer);
		});
		box.append(last);
	}
	box.addEventListener("keydown", (e) => {
		if ( e.key === "Escape" ) {
			e.preventDefault();
			e.stopPropagation();
			closePasteBox(true);
		}
	});
	document.body.append(box);
	// above the Paste button ("above"), or under where the circle was; on the screen
	const width = box.offsetWidth;
	const height = box.offsetHeight;
	const [x, y, above] = boxAt || [window.innerWidth / 2, window.innerHeight / 3];
	box.style.left = `${Math.round(Math.max(8, Math.min(window.innerWidth - width - 8, x - width / 2)))}px`;
	box.style.top = `${Math.round(Math.max(8, Math.min(window.innerHeight - height - 8, above ? y - height : y)))}px`;
	handwritingPasteBox = { el: box, pane };
	target.focus({ preventScroll: true });
}

function closePasteBox(refocus=false){
	if ( !handwritingPasteBox ) { return }
	const { el, pane } = handwritingPasteBox;
	handwritingPasteBox = null;
	el.remove();
	if ( refocus ) { pane.hw?.surface.focus({ preventScroll: true }) }
}

document.addEventListener("pointerdown", (e) => {
	if ( handwritingPasteBox && !handwritingPasteBox.el.contains(e.target) ) { closePasteBox() }
}, true);

function handwritingClipboardEvent(pane, e){
	// copy, cut and paste on the canvas: the system clipboard too
	const hw = pane.hw;
	if ( !hw ) { return }
	clearTimeout(hw.clipboardFallback);
	hw.clipboardFallback = null;
	// (nothing else takes them: not the text left selected in another pane)
	e.preventDefault();
	e.stopPropagation();
	if ( e.type === "paste" ) {
		pasteClipboardData(pane, e.clipboardData);
		return;
	}
	const json = e.type === "cut" ? cutSelection(pane) : copySelection(pane);
	if ( !json ) { return }
	handwritingClipboardJson = json;
	e.clipboardData?.setData(handwritingClipboardType, json);
	e.clipboardData?.setData("text/html", handwritingClipboardHtml(json));
}

// (on the document: the browser sends them to the text selection, or the body, not to the canvas that has focus)
for ( const type of ["copy", "cut", "paste"] ) {
	document.addEventListener(type, (e) => {
		if ( type === "copy" && handwritingPendingCopy ) {
			// the copy command of copyWithCommand
			e.preventDefault();
			e.stopPropagation();
			e.clipboardData?.setData(handwritingClipboardType, handwritingPendingCopy);
			e.clipboardData?.setData("text/html", handwritingClipboardHtml(handwritingPendingCopy));
			return;
		}
		const pane = typeof panes !== "undefined" && panes.find(p => p.hw && p.hw.surface === document.activeElement);
		if ( pane ) { handwritingClipboardEvent(pane, e) }
	}, true);
}

function handwritingClipboardKey(pane, key){
	// Ctrl+C, X, V: the copy, cut and paste events do it (handwritingClipboardEvent); where the browser doesn't send
	// them for a canvas (Safari), the window's own clipboard does
	const hw = pane.hw;
	clearTimeout(hw.clipboardFallback);
	hw.clipboardFallback = setTimeout(() => {
		hw.clipboardFallback = null;
		if ( pane.hw !== hw ) { return }
		if ( key === "c" ) { copySelection(pane) }
		else if ( key === "x" ) { cutSelection(pane) }
		else { pasteHandwriting(pane) }
	}, 60);
}

function setSelectionBrush(tool, pane=selectionPane()){
	if ( !(tool in handwritingTools) || !pane ) { return }
	restyleSelection(pane, { t: tool });
}

function restyleSelection(pane, { t, c, w }, merge=false){
	// the selected strokes' brush (pens only, not shapes), color or width; undoable as one step. merge: the custom
	// color picker as it is dragged, one step with the change before it
	const hw = pane.hw;
	const selection = hw.selection;
	const fixed = selectionFixed(pane);
	if ( fixed ) {
		createNotification(fixed, "warning", notificationTimeoutShort);
		return renderHandwritingRadial();
	}
	const width = w ? handwritingWidths[w] : null;
	const style = (stroke) => ({ t: stroke.t, c: stroke.c, w: stroke.w || 1 });
	const last = hw.undo.at(-1);
	const merging = merge && last?.picking && last.selection === selection;
	const changes = [];
	for ( const stroke of selection.strokes ) {
		if ( stroke.t === "image" ) { continue } // (no brush, color or width)
		const before = style(stroke);
		const after = { ...before };
		if ( t && stroke.t !== "shape" ) { after.t = t }
		if ( c ) { after.c = c }
		if ( width ) { after.w = width }
		if ( after.t === before.t && after.c === before.c && after.w === before.w ) { continue }
		Object.assign(stroke, after);
		strokeBounds(stroke);
		const earlier = merging && last.restyle.find(r => r.stroke === stroke);
		earlier ? (earlier.to = after) : changes.push({ stroke, from: before, to: after });
	}
	if ( !changes.length && !merging ) { return renderHandwritingRadial() }
	selection.box = selectionBox(selection.strokes);
	if ( merging ) {
		last.restyle.push(...changes);
		hw.redo = [];
		commitHandwriting(pane);
	} else {
		recordHandwriting(pane, { restyle: changes, selection, picking: merge });
	}
	drawHandwriting(pane);
	drawLiveStroke(pane);
	renderHandwritingRadial();
}

function selectionStyle(selection){
	// what the selected strokes share: their brush (pens), color and width key; null where they differ
	const strokes = [...(selection?.strokes || [])].filter(s => s.t !== "image");
	const common = (values) => values.length && values.every(v => v === values[0]) ? values[0] : null;
	const pens = strokes.filter(s => s.t !== "shape");
	const w = common(strokes.map(s => s.w || 1));
	return {
		t: common(pens.map(s => s.t)),
		c: common(strokes.map(s => s.c)),
		w: Object.keys(handwritingWidths).find(key => handwritingWidths[key] === w) || null,
		pens: pens.length,
	};
}

function drawSelection(ctx, hw, pane){
	// the rectangle or the lasso being drawn, the selection's dashed box, the selected strokes while they move
	const accent = getComputedStyle(hw.surface).getPropertyValue("--accent").trim() || "#1e5bd8";
	const dashed = (page) => {
		ctx.strokeStyle = accent;
		ctx.lineWidth = 1.25 / page.scale;
		ctx.setLineDash([5 / page.scale, 4 / page.scale]);
	};
	if ( hw.selecting && hw.selecting.page.shown ) {
		const { page, kind, points } = hw.selecting;
		enterPage(ctx, hw, page);
		dashed(page);
		ctx.fillStyle = accent;
		ctx.globalAlpha = 1;
		ctx.beginPath();
		if ( kind === "select-rect" && points.length > 1 ) {
			const [a, b] = [points[0], points.at(-1)];
			ctx.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
		} else if ( kind === "select-lasso" ) {
			points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
			if ( points.length > 2 ) { ctx.closePath() }
		}
		ctx.stroke();
		ctx.globalAlpha = 0.08;
		ctx.fill();
		ctx.restore();
	}
	const selection = hw.selection;
	if ( selection && selection.page.shown ) {
		const page = selection.page;
		const dx = hw.moving?.dx || 0;
		const dy = hw.moving?.dy || 0;
		enterPage(ctx, hw, page);
		ctx.translate(dx, dy);
		if ( hw.moving || hw.resizing ) { drawStrokes(ctx, [...selection.strokes], paperColors(hw).ink) }
		dashed(page);
		ctx.globalAlpha = 1;
		const pad = 4 / page.scale;
		const box = selection.box;
		ctx.strokeRect(box.x0 - pad, box.y0 - pad, box.x1 - box.x0 + 2 * pad, box.y1 - box.y0 + 2 * pad);
		// an image on its own: the handles that resize it
		const image = selectedImage(hw);
		if ( image ) {
			const size = handwritingImageHandle / page.scale;
			ctx.setLineDash([]);
			ctx.fillStyle = paperColors(hw).background;
			for ( const [x, y] of imageHandles(image, page.scale) ) {
				ctx.fillRect(x - size, y - size, 2 * size, 2 * size);
				ctx.strokeRect(x - size, y - size, 2 * size, 2 * size);
			}
			drawImageTrash(ctx, pane, accent);
		}
		ctx.restore();
	}
}

// diagnostics (Settings > Handwriting, this device only): a crosshair on the canvas where the app places the pen.
// It follows the pen while the ink lands elsewhere: the browser paints the canvas out of place; the crosshair itself is
// off: the pen's position is read wrong. handwritingDiagnostics() (the console) copies the numbers behind it
function handwritingDebugOn(){
	try { return localStorage.getItem(handwritingDebugKey) === "1" } catch ( err ) { return false }
}

function noteHandwritingPointer(pane, e){
	const hw = pane.hw;
	const surface = hw.surface.getBoundingClientRect();
	const scroll = hw.scroll.getBoundingClientRect();
	hw.debugAt = surfacePoint(pane, e);
	hw.debugInfo = {
		pointer: { type: e.pointerType, clientX: e.clientX, clientY: e.clientY, buttons: e.buttons, pressure: e.pressure },
		at: hw.debugAt,
		surfaceRect: { left: surface.left, top: surface.top, width: surface.width, height: surface.height },
		surfaceScroll: [hw.surface.scrollLeft, hw.surface.scrollTop],
		paneScroll: [hw.scroll.scrollLeft, hw.scroll.scrollTop],
		scrollRect: { left: scroll.left, top: scroll.top },
		view: { ...hw.view },
		canvasStyle: { left: hw.live.style.left, top: hw.live.style.top, width: hw.live.style.width, height: hw.live.style.height },
		canvasRect: (({ left, top, width, height }) => ({ left, top, width, height }))(hw.live.getBoundingClientRect()),
		viewStale: handwritingViewStale(hw),
		zoom: hw.zoom, dpr: window.devicePixelRatio,
		visualViewport: window.visualViewport ? { scale: visualViewport.scale, offsetLeft: visualViewport.offsetLeft, offsetTop: visualViewport.offsetTop } : null,
		spaceHeld: handwritingSpaceHeld, panning: Boolean(hw.dragPan),
		pagePointer: { pageX: e.pageX, pageY: e.pageY, screenX: e.screenX, screenY: e.screenY },
		pageScroll: [window.scrollX, window.scrollY],
		appTop: document.body.style.getPropertyValue("--app-top") || null,
		canvasOffset: (() => { const c = hw.live.getBoundingClientRect(); return [round1(c.left - surface.left - hw.view.x), round1(c.top - surface.top - hw.view.y)] })(),
		webkit: handwritingWebKit, autoRealign: handwritingAutoRealign, realigns: hw.realigns || 0, lastRealign: hw.lastRealign || null,
		userAgent: navigator.userAgent,
	};
	scheduleLiveStroke(pane);
}

function drawDebugCrosshair(ctx, hw){
	const [x, y] = hw.debugAt;
	ctx.save();
	ctx.strokeStyle = "#e91e63";
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(x - 14, y);
	ctx.lineTo(x + 14, y);
	ctx.moveTo(x, y - 14);
	ctx.lineTo(x, y + 14);
	ctx.stroke();
	ctx.beginPath();
	ctx.arc(x, y, 5, 0, Math.PI * 2);
	ctx.stroke();
	ctx.restore();
}

function handwritingMemoryStats(){
	// the canvases alive in the page and their pixels (what WebKit counts against its canvas memory limit)
	const canvases = [...document.querySelectorAll("canvas")];
	const pixels = canvases.reduce((sum, c) => sum + c.width * c.height, 0);
	const hw = focusedPane?.hw;
	return {
		canvases: canvases.length,
		canvasMegapixels: Math.round(pixels / 1e4) / 100,
		canvasMB: Math.round(pixels * 4 / 1e4) / 100,
		pages: hw?.doc.pages.length ?? 0,
		strokes: hw ? hw.doc.pages.reduce((sum, page) => sum + page.strokes.length, 0) : 0,
		unwritten: Boolean(hw?.unwritten),
	};
}

function generateHandwritingStress(pages=30, strokesPerPage=1500, pane=focusedPane){
	// debug: fills the focused handwriting document with pages of scribbled "words", like a journal written full
	const hw = pane?.hw;
	if ( !hw ) { return null }
	let seed = 42;
	const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
	const size = pageSize(hw.doc.paper) || { w: 794, h: 1123 };
	const perLine = Math.ceil(strokesPerPage / 30);
	const made = [];
	for ( let n = 0; n < pages; n++ ) {
		const strokes = [];
		for ( let i = 0; i < strokesPerPage; i++ ) {
			const line = Math.floor(i / perLine);
			const x0 = 60 + (i % perLine) * ((size.w - 120) / perLine);
			const y0 = 70 + line * ((size.h - 140) / 30);
			const points = [];
			for ( let k = 0; k < 24; k++ ) {
				points.push([round1(x0 + k * 0.9 + random() * 2), round1(y0 + Math.sin(k / 2 + random()) * 6), Math.round((0.4 + random() * 0.4) * 100) / 100]);
			}
			strokes.push(strokeBounds({ t: random() < 0.2 ? "pencil" : "ballpen", c: "ink", w: 1, p: simplifyPoints(points) }));
		}
		made.push({ id: newPageId(), name: "", strokes });
	}
	changePages(pane, list => list.push(...made));
	return handwritingMemoryStats();
}

function handwritingDiagnostics(){
	// the numbers behind the crosshair, the last pointer's, copied for a bug report
	const info = { ...(focusedPane?.hw?.debugInfo || { note: "Turn on Settings > Handwriting > Show where the pen lands, then move the pen over the canvas" }), memory: handwritingMemoryStats() };
	const text = JSON.stringify(info, null, 2);
	navigator.clipboard?.writeText(text).catch(() => {});
	return info;
}

function scheduleLiveStroke(pane){
	const hw = pane.hw;
	if ( hw.frame ) { return }
	hw.frame = requestAnimationFrame(() => {
		hw.frame = 0;
		if ( pane.hw === hw ) { drawLiveStroke(pane) }
	});
}

function eraseAt(pane, fromAt, toAt){
	// whole strokes: any that passes within the eraser of the eraser's way, on the page it is over
	const hw = pane.hw;
	const page = pageAt(hw, toAt) || pageAt(hw, fromAt);
	if ( !page ) { return }
	const from = pagePoint(page, fromAt, 0);
	const to = pagePoint(page, toAt, 0);
	const r = handwritingEraserRadius / page.scale;
	const reach = { x: Math.min(from[0], to[0]) - r, y: Math.min(from[1], to[1]) - r };
	reach.w = Math.max(from[0], to[0]) + r - reach.x;
	reach.h = Math.max(from[1], to[1]) + r - reach.y;
	const hit = page.strokes.filter(stroke => {
		// (an image: what is drawn over it is erased, not the image)
		if ( stroke.t === "image" || !boxesMeet(stroke.box, reach) ) { return false }
		const reachOf = r + strokeRadius(stroke, 0.5);
		// a filled shape: anywhere inside it too
		if ( stroke.t === "shape" && (pointInShape(stroke, from) || pointInShape(stroke, to)) ) { return true }
		const points = strokeHitPoints(stroke);
		for ( let i = 0; i < points.length; i++ ) {
			const next = points[Math.min(points.length - 1, i + 1)];
			if ( segmentsDistance(points[i], next, from, to) <= reachOf ) { return true }
		}
		return false;
	});
	if ( !hit.length ) { return }
	for ( const stroke of hit ) {
		const index = page.strokes.indexOf(stroke);
		hw.erasing.removed.push({ stroke, page, index });
		page.strokes.splice(index, 1);
	}
	drawHandwriting(pane);
}

function segmentsDistance(a, b, c, d){
	// the eraser's move c-d to a stroke's segment a-b (they cross: 0)
	const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
	const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
	if ( ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)) ) { return 0 }
	return Math.min(pointToSegment(a, c, d), pointToSegment(b, c, d), pointToSegment(c, a, b), pointToSegment(d, a, b));
}

function pointToSegment(p, a, b){
	const dx = b[0] - a[0];
	const dy = b[1] - a[1];
	const length = dx * dx + dy * dy;
	const t = length ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length)) : 0;
	return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

// changes: kept, undoable, saved. A change is {add, page}, {erase: [{stroke, page, index}]}, {move: {page, strokes, dx, dy}},
// {place: {page, strokes}} (pasted, an image added), {restyle: [{stroke, from: {t, c, w}, to: {t, c, w}}]},
// {resize: {page, stroke, from, to}} (an image's corners before and after), {rename: {page, from, to}},
// {pages: [before, after]} (pages added, deleted, cloned, moved) or {paper: [before, after]}
function handwritingReadOnly(pane){
	// a shared document the user only reads or comments, or any shared one while offline (sharing.js)
	return typeof canEditDocument === "function" && !canEditDocument(tabById(pane?.tabId)?.name);
}

function pageLocked(page){
	return typeof page?.lock === "string" && Boolean(page.lock);
}

function pageLockedBy(page){
	// who locked it, for the user: "you", a user name, or "" (locked while not logged in)
	const user = typeof sharingUser === "function" ? sharingUser() : document.body.dataset.user || null;
	return page.lock === "*" ? "" : page.lock === user ? "you" : page.lock;
}

function pageLockedMessage(page){
	const by = pageLockedBy(page);
	return `Page locked${by ? ` by ${by}` : ""}: unlock it to change it`;
}

function canLockPages(pane){
	// the document's authors: anyone for a document that isn't shared, its owner and authors (online) for a shared one
	return Boolean(pane?.hw) && !handwritingReadOnly(pane);
}

function setPageLock(index, locked, pane=focusedPane){
	const page = pane?.hw?.doc.pages[index];
	if ( !page || pageLocked(page) === locked ) { return }
	if ( !canLockPages(pane) ) { return createNotification("Only the document's authors lock and unlock its pages", "warning", notificationTimeoutShort) }
	if ( locked ) {
		const user = typeof sharingUser === "function" ? sharingUser() : document.body.dataset.user || null;
		page.lock = user || "*";
		if ( pane.hw.selection?.page === page ) { clearSelection(pane) }
	} else {
		delete page.lock;
	}
	commitHandwriting(pane); // saved and, in a shared document, sent
	if ( typeof scheduleToc !== "undefined" ) { scheduleToc() }
	createNotification(locked ? "Page locked: nobody changes it until it is unlocked" : "Page unlocked", "info", notificationTimeoutShort);
}

function handwritingChangeRefused(pane, change){
	// why the user can't make the change, "" when they can
	if ( handwritingReadOnly(pane) ) { return "This document is read-only" }
	const hw = pane.hw;
	const touched = [change.page, change.move?.page, change.place?.page, change.rename?.page, change.resize?.page, ...(change.erase || []).map(e => e.page)];
	for ( const { stroke } of change.restyle || [] ) { touched.push(hw.doc.pages.find(p => p.strokes.includes(stroke))) }
	// pages deleted (moving them is fine)
	if ( change.pages ) { touched.push(...change.pages[0].filter(p => !change.pages[1].includes(p))) }
	const locked = touched.find(pageLocked);
	return locked ? pageLockedMessage(locked) : "";
}

function recordHandwriting(pane, change){
	const refused = handwritingChangeRefused(pane, change);
	if ( refused ) {
		// taken back at once
		applyHandwritingChange(pane.hw, change, true);
		layoutHandwriting(pane);
		drawHandwriting(pane);
		createNotification(refused, "warning", notificationTimeoutShort);
		return;
	}
	pane.hw.undo.push(change);
	pane.hw.redo = [];
	// a stroke added: drawn on its own over the rest (placeHandwritingCanvas)
	if ( change.add ) { pane.hw.added = { stroke: change.add, page: change.page } }
	commitHandwriting(pane);
}

function applyHandwritingChange(hw, change, undo){
	if ( change.add ) {
		const strokes = change.page.strokes;
		const index = strokes.lastIndexOf(change.add);
		undo ? (index !== -1 && strokes.splice(index, 1)) : strokes.push(change.add);
	}
	if ( change.place ) {
		const { page, strokes } = change.place;
		if ( undo ) {
			const placed = new Set(strokes);
			for ( let i = page.strokes.length - 1; i >= 0; i-- ) { if ( placed.has(page.strokes[i]) ) { page.strokes.splice(i, 1) } }
		} else {
			page.strokes.push(...strokes);
		}
	}
	if ( change.erase ) {
		if ( undo ) {
			// back where they were, the first erased first
			for ( const { stroke, page, index } of change.erase.slice().reverse() ) { page.strokes.splice(Math.min(index, page.strokes.length), 0, stroke) }
		} else {
			for ( const { stroke, page } of change.erase ) {
				const index = page.strokes.indexOf(stroke);
				if ( index !== -1 ) { page.strokes.splice(index, 1) }
			}
		}
	}
	if ( change.pages ) {
		hw.doc.pages = change.pages[undo ? 0 : 1].slice();
		if ( change.focus ) { hw.pageIndex = change.focus[undo ? 0 : 1] }
	}
	if ( change.paper ) { hw.doc.paper = { ...change.paper[undo ? 0 : 1] } }
	if ( change.rename ) { change.rename.page.name = undo ? change.rename.from : change.rename.to }
	if ( change.move ) {
		const { strokes, dx, dy } = change.move;
		shiftStrokes(strokes, undo ? -dx : dx, undo ? -dy : dy);
	}
	if ( change.restyle ) {
		for ( const { stroke, from, to } of change.restyle ) { strokeBounds(Object.assign(stroke, undo ? from : to)) }
	}
	if ( change.resize ) {
		const { stroke, from, to } = change.resize;
		stroke.p = (undo ? from : to).map(p => [...p]);
		strokeBounds(stroke);
	}
}

function undoHandwriting(pane=focusedPane){
	const hw = pane?.hw;
	const change = hw?.undo.at(-1);
	if ( !change ) { return false }
	const refused = handwritingChangeRefused(pane, change);
	if ( refused ) { createNotification(refused, "warning", notificationTimeoutShort); return false }
	hw.undo.pop();
	if ( hw.selection ) { clearSelection(pane) }
	applyHandwritingChange(hw, change, true);
	hw.redo.push(change);
	commitHandwriting(pane);
	return true;
}

function redoHandwriting(pane=focusedPane){
	const hw = pane?.hw;
	const change = hw?.redo.at(-1);
	if ( !change ) { return false }
	const refused = handwritingChangeRefused(pane, change);
	if ( refused ) { createNotification(refused, "warning", notificationTimeoutShort); return false }
	hw.redo.pop();
	if ( hw.selection ) { clearSelection(pane) }
	applyHandwritingChange(hw, change, false);
	hw.undo.push(change);
	commitHandwriting(pane);
	return true;
}

// The drawing goes into data-handwriting (compressed, the whole document) and is autosaved once the pen has rested
// (handwritingWriteDelay), not after every stroke: a journal of many pages would be encoded, compressed and stored
// again and again while writing. Whatever reads the editor's HTML (saving, switching tabs, exporting, closing) calls
// flushHandwriting first
const handwritingWriteDelay = 800;

function commitHandwriting(pane){
	const hw = pane.hw;
	hw.unwritten = true;
	hw.autosaveDue = true;
	hw.thumbsDeferred = true;
	clearTimeout(hw.writeTimer);
	hw.writeTimer = setTimeout(() => { if ( pane.hw === hw ) { flushHandwriting(pane, true) } }, handwritingWriteDelay);
	layoutHandwriting(pane);
	renderHandwritingToolbar();
	scheduleHandwritingThumbs();
	const tab = tabById(pane.tabId);
	if ( tab && !tab.dirty ) {
		tab.dirty = true;
		renderTabs();
		renderPanes();
	}
}

function replaceHandwritingDoc(pane, doc){
	// others' changes merged in (sharing.js): the drawing shows them, the view, the page in view and the undo steps stay
	// (the pages and strokes kept are the same objects)
	const hw = pane?.hw;
	if ( !hw ) { return }
	if ( hw.selection ) { clearSelection(pane) }
	const current = hw.doc.pages[hw.pageIndex]?.id;
	const byId = new Map(hw.doc.pages.map(p => [p.id, p]));
	hw.doc.pages = doc.pages.map((page) => {
		const strokes = cleanStrokes(page.strokes);
		strokes.forEach((stroke) => { if ( !stroke.box ) { strokeBounds(stroke) } });
		const kept = byId.get(page.id) || { id: page.id };
		delete kept.lock;
		delete kept.comments;
		return Object.assign(kept, { name: cleanPageName(page.name), strokes, ...pageSharing(page) });
	});
	if ( !hw.doc.pages.length ) { hw.doc.pages.push({ id: newPageId(), strokes: [] }) }
	hw.doc.paper = normalizePaper(doc.paper);
	const index = hw.doc.pages.findIndex(p => p.id === current);
	if ( index !== -1 ) { hw.pageIndex = index }
	writeHandwriting(pane.editor, hw.doc);
	hw.unwritten = false;
	layoutHandwriting(pane);
	drawHandwriting(pane);
	scheduleHandwritingThumbs();
	renderHandwritingToolbar();
}

function flushHandwriting(pane=null, autosave=false){
	// what was drawn written into data-handwriting now (every pane's without one); autosave: and autosaved
	if ( !pane ) {
		if ( typeof panes !== "undefined" ) { panes.forEach(p => flushHandwriting(p)) }
		return;
	}
	const hw = pane.hw;
	if ( !hw ) { return }
	if ( hw.unwritten ) {
		hw.unwritten = false;
		writeHandwriting(pane.editor, hw.doc);
	}
	// (written early for a reader, the autosave still comes when the pen rests)
	if ( !autosave || !hw.autosaveDue ) { return }
	clearTimeout(hw.writeTimer);
	hw.autosaveDue = false;
	if ( pane === focusedPane ) { performAutoSave() } // script.js
}

// the pages' thumbnails (toc.js) once the pen rests a moment, not on every stroke
let handwritingThumbTimer = 0;
function scheduleHandwritingThumbs(){
	clearTimeout(handwritingThumbTimer);
	handwritingThumbTimer = setTimeout(() => {
		panes.forEach(pane => { if ( pane.hw ) { pane.hw.thumbsDeferred = false } });
		if ( typeof scheduleToc !== "undefined" ) { scheduleToc() }
	}, 400);
}

function handwritingKeydown(pane, e){
	const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
	const key = e.key.toLowerCase();
	if ( pane.hw.selection && !mod && (e.key === "Delete" || e.key === "Backspace") ) {
		e.preventDefault();
		deleteSelection(pane);
	} else if ( pane.hw.selection && e.key === "Escape" ) {
		e.preventDefault();
		e.stopPropagation();
		clearSelection(pane);
	} else if ( mod && !e.shiftKey && (key === "c" || key === "x" || key === "v") ) {
		// (not prevented: the browser's copy, cut and paste events follow)
		e.stopPropagation();
		handwritingClipboardKey(pane, key);
	} else if ( mod && key === "z" ) {
		e.preventDefault();
		e.shiftKey ? redoHandwriting(pane) : undoHandwriting(pane);
	} else if ( mod && key === "y" && !e.shiftKey ) {
		e.preventDefault();
		redoHandwriting(pane);
	} else if ( mod && (e.key === "0" || e.key === "=" || e.key === "+" || e.key === "-") ) {
		// Ctrl+0: 100%, Ctrl+= / Ctrl+-: zoom in and out
		e.preventDefault();
		zoomHandwriting(pane, e.key === "0" ? 1 : pane.hw.zoom * (e.key === "-" ? 1 / 1.25 : 1.25));
	} else if ( !mod && !e.altKey && (e.key === "PageDown" || e.key === "PageUp") && oneHandwritingPageShown(pane.hw) ) {
		e.preventDefault();
		goToPage(pane.hw.pageIndex + (e.key === "PageDown" ? 1 : -1), pane);
	}
}

// zoom: the drawing bigger or smaller on the screen (what is stored stays in the page's px); kept by the tab
// each document keeps its zoom on this device, as it keeps where it was scrolled to (by its id: a rename keeps it)
function documentZoom(tab){
	if ( !tab ) { return 1 }
	if ( tab.hwZoom == null && tab.docId ) { tab.hwZoom = readJsonSetting(handwritingZoomKey)[tab.docId] }
	return clampZoom(tab.hwZoom ?? 1);
}

function saveDocumentZoom(tab){
	// a moment after the wheel stops (each document's own moment); a document not saved yet keeps it in its tab
	// until it has an id
	clearTimeout(tab.hwZoomTimer);
	tab.hwZoomTimer = setTimeout(() => {
		if ( !tab.docId || !validateUserConsent(false) ) { return }
		try {
			const zooms = readJsonSetting(handwritingZoomKey);
			const zoom = clampZoom(tab.hwZoom ?? 1);
			if ( zoom === 1 ) { delete zooms[tab.docId] } else { zooms[tab.docId] = zoom }
			localStorage.setItem(handwritingZoomKey, JSON.stringify(zooms));
		} catch ( err ) {}
	}, 300);
}

function clampZoom(zoom){
	return Math.min(handwritingZoomRange[1], Math.max(handwritingZoomRange[0], Number(zoom) || 1));
}

function zoomHandwriting(pane, zoom, clientX=null, clientY=null){
	// the point under (clientX, clientY), by default the middle of the view, stays where it is
	const hw = pane?.hw;
	if ( !hw ) { return }
	zoom = clampZoom(Math.round(zoom * 1000) / 1000);
	if ( Math.abs(zoom - hw.zoom) < 0.001 ) { return }
	const scrollRect = hw.scroll.getBoundingClientRect();
	clientX ??= scrollRect.left + hw.scroll.clientWidth / 2;
	clientY ??= scrollRect.top + hw.scroll.clientHeight / 2;
	const at = surfacePoint(pane, { clientX, clientY });
	const page = pageAt(hw, at) || hw.doc.pages[currentPageIndex(hw)] || hw.doc.pages[0];
	const local = [(at[0] - page.x) / page.scale, (at[1] - page.y) / page.scale];
	hw.zoom = zoom;
	const tab = tabById(pane.tabId);
	if ( tab ) {
		tab.hwZoom = zoom;
		saveDocumentZoom(tab);
	}
	layoutHandwriting(pane);
	const rect = hw.surface.getBoundingClientRect();
	const left = rect.left - scrollRect.left + hw.scroll.scrollLeft + page.x + local[0] * page.scale;
	const top = rect.top - scrollRect.top + hw.scroll.scrollTop + page.y + local[1] * page.scale;
	hw.scroll.scrollLeft = left - (clientX - scrollRect.left);
	hw.scroll.scrollTop = top - (clientY - scrollRect.top);
	placeHandwritingCanvas(pane);
	renderHandwritingToolbar();
	scheduleAutoRealign(pane);
}

function handwritingWheel(pane, e){
	const hw = pane.hw;
	if ( !hw ) { return }
	// Ctrl or Cmd (a touchpad's pinch too) always zooms; the plain wheel when it is set to zoom (Shift: it scrolls)
	const zooms = e.ctrlKey || e.metaKey || (handwritingWheelMode() === "zoom" && !e.shiftKey);
	if ( !zooms ) { return }
	e.preventDefault();
	const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? hw.scroll.clientHeight : 1;
	const delta = (e.deltaY || e.deltaX) * unit;
	if ( !delta ) { return }
	zoomHandwriting(pane, hw.zoom * Math.exp(-Math.max(-300, Math.min(300, delta)) * 0.0015), e.clientX, e.clientY);
}

// Space: held, dragging on the canvas moves it (as a pan tool); let go, the tool is back
function spaceTarget(target){
	// typing a space in a field, or pressing a button with it, stays what it is
	return !target?.closest?.('input, textarea, select, button, [contenteditable="true"], [contenteditable="plaintext-only"], [role="menuitem"], [role="option"]');
}

function setSpaceHeld(held){
	if ( handwritingSpaceHeld === held ) { return }
	handwritingSpaceHeld = held;
	syncPanCursor();
}

function syncPanCursor(){
	// the hand: Space held or the Pan tool
	const pan = handwritingSpaceHeld || handwritingState.tool === "pan";
	for ( const pane of panes ) { pane.hw?.surface.classList.toggle("space-pan", pan) }
}

document.addEventListener("keydown", (e) => {
	if ( e.key !== " " || e.ctrlKey || e.metaKey || e.altKey || !handwritingFocused() || !spaceTarget(e.target) ) { return }
	if ( document.querySelector("dialog[open]") ) { return }
	e.preventDefault(); // not a scroll down
	setSpaceHeld(true);
});
document.addEventListener("keyup", (e) => { if ( e.key === " " ) { setSpaceHeld(false) } });

// the tools' keys (as in Krita or Photoshop), over a handwriting document and not while typing in a field
const handwritingToolKeys = {
	v: "pan", n: "ballpen", m: "marker", ",": "highlighter", j: "select-rect", k: "select-lasso", l: "eraser",
};
document.addEventListener("keydown", (e) => {
	if ( e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || !handwritingFocused() ) { return }
	if ( e.target?.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]') ) { return }
	if ( document.querySelector("dialog[open]") ) { return }
	const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
	if ( key === "[" || key === "]" ) {
		e.preventDefault();
		stepHandwritingWidth(key === "]" ? 1 : -1);
	} else if ( (key === "z" || key === "c") && !e.shiftKey ) {
		e.preventDefault();
		stepHandwritingColor(key === "c" ? 1 : -1);
	} else if ( e.repeat || e.shiftKey ) {
		return;
	} else if ( key in handwritingToolKeys ) {
		e.preventDefault();
		pickHandwritingTool(handwritingToolKeys[key]);
	} else if ( key === "x" ) {
		e.preventDefault();
		swapHandwritingColors();
	}
});
window.addEventListener("blur", () => setSpaceHeld(false));

// the right button's circle: the tools on the inner ring, the tool's colors on the outer one, the color in use in
// the middle. A tool keeps it open (to pick its color), a color closes it
function openHandwritingRadial(pane, x, y){
	closeHandwritingRadial();
	if ( pane !== focusedPane ) { focusPane(pane) }
	const radial = document.createElement("div");
	radial.className = "hw-radial";
	radial.setAttribute("role", "menu");
	radial.setAttribute("aria-label", "Tools and colors");
	const size = 264;
	const margin = 8;
	radial.style.left = `${Math.round(Math.min(window.innerWidth - size / 2 - margin, Math.max(size / 2 + margin, x)))}px`;
	// (room under it for "Realign pen", "Image" and "Save", above it for Cut, Copy and Paste)
	radial.style.top = `${Math.round(Math.min(window.innerHeight - size / 2 - margin - 40, Math.max(size / 2 + margin + 40, y)))}px`;
	radial.addEventListener("contextmenu", (e) => e.preventDefault());
	radial.addEventListener("keydown", (e) => {
		if ( e.key === "Escape" ) {
			e.preventDefault();
			closeHandwritingRadial(true);
		}
	});
	document.body.append(radial);
	// where it was opened: where its Paste puts the strokes
	const rect = pane.hw?.surface.getBoundingClientRect();
	const at = rect ? [x - rect.left + pane.hw.surface.scrollLeft, y - rect.top + pane.hw.surface.scrollTop] : null;
	handwritingRadial = { el: radial, pane, at, point: [x, y] };
	renderHandwritingRadial();
	radial.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true }) || radial.querySelector("button")?.focus({ preventScroll: true });
}

function closeHandwritingRadial(refocus=false){
	if ( !handwritingRadial ) { return }
	const { el, pane } = handwritingRadial;
	handwritingRadial = null;
	el.remove();
	if ( refocus ) { pane.hw?.surface.focus({ preventScroll: true }) }
}

function renderHandwritingRadial(){
	const radial = handwritingRadial?.el;
	if ( !radial ) { return }
	const tool = handwritingState.tool;
	const selected = Boolean(handwritingRadial.pane.hw?.selection);
	// with a selection: its strokes' color and width (the colors of the pens, the highlighter's when all of them are one)
	const shared = selected && isSelectTool(tool) ? selectionStyle(handwritingRadial.pane.hw.selection) : null;
	const penTool = shared ? shared.t : penOfTool(tool);
	const current = shared ? shared.c : handwritingState.colors[penTool];
	const width = shared ? shared.w : handwritingState.widths[penTool];
	const colors = penTool === "highlighter" ? handwritingHighlights : handwritingColors;
	const ring = (items, radius) => items.map((item, i) => {
		const angle = -Math.PI / 2 + i * 2 * Math.PI / items.length;
		item.style.left = `calc(50% + ${(Math.cos(angle) * radius).toFixed(1)}px)`;
		item.style.top = `calc(50% + ${(Math.sin(angle) * radius).toFixed(1)}px)`;
		return item;
	});
	const item = (className, label, checked) => {
		const button = document.createElement("button");
		button.type = "button";
		button.className = `hw-radial-item ${className}`;
		button.setAttribute("role", "menuitemradio");
		button.setAttribute("aria-checked", String(checked));
		button.title = label;
		button.setAttribute("aria-label", label);
		return button;
	};
	const refocus = (selector) => radial.querySelector(selector)?.focus({ preventScroll: true });
	const toolNames = ["pan", ...pickableHandwritingTools(), "eraser", ...Object.keys(handwritingShapeTools), ...Object.keys(handwritingSelectTools)];
	const tools = toolNames.map(name => {
		// the toolbar's own icon
		const source = document.querySelector(`#sub-bar [data-hw-tool="${name}"]`);
		const button = item("hw-radial-tool", source?.getAttribute("aria-label") || name, name === tool);
		button.dataset.hwRadialTool = name;
		button.innerHTML = source?.querySelector("svg")?.outerHTML || "";
		markSelectionClear(button, name === tool && selected);
		button.addEventListener("click", () => {
			pickHandwritingTool(name, handwritingRadial.pane);
			renderHandwritingRadial();
			refocus(`[data-hw-radial-tool="${name}"]`);
		});
		return button;
	});
	const swatches = colors.map(color => {
		const button = item("hw-swatch hw-radial-color" + (color === "ink" ? " ink" : "") + (penTool === "highlighter" ? " highlight" : ""),
			color === "ink" ? "Ink (shows on the paper)" : color, tool !== "eraser" && color === current);
		button.dataset.hwRadialColor = color;
		if ( color !== "ink" ) { button.style.setProperty("--swatch", color) }
		button.addEventListener("click", () => {
			setHandwritingColor(color);
			closeHandwritingRadial(true);
		});
		return button;
	});
	// the line's thickness: the dots of the toolbar's Width menu
	const widths = Object.keys(handwritingWidths).map(key => {
		const label = { S: "Thin", M: "Medium", L: "Thick" }[key];
		const button = item("hw-radial-width", `${label} line`, tool !== "eraser" && key === width);
		button.dataset.hwRadialWidth = key;
		button.innerHTML = `<span class="hw-width-dot" style="--dot: ${{ S: 3, M: 6, L: 10 }[key]}px" aria-hidden="true"></span>`;
		button.addEventListener("click", () => {
			setHandwritingWidth(key);
			renderHandwritingRadial();
			refocus(`[data-hw-radial-width="${key}"]`);
		});
		return button;
	});
	const center = document.createElement("button");
	center.type = "button";
	center.className = "hw-radial-center hw-swatch" + (current === "ink" ? " ink" : "");
	if ( current && current !== "ink" ) { center.style.setProperty("--swatch", current) }
	center.title = "Close (Esc)";
	center.setAttribute("aria-label", "Close");
	center.addEventListener("click", () => closeHandwritingRadial(true));
	// below the circle: what a reload would do for the pen
	const realign = document.createElement("button");
	realign.type = "button";
	realign.className = "hw-radial-realign small-btn";
	realign.textContent = "Realign pen";
	realign.title = "The ink lands away from the pen? This puts it back under it (as reloading the page would, Save does it too)";
	realign.addEventListener("click", () => {
		const target = handwritingRadial.pane;
		closeHandwritingRadial();
		realignHandwriting(target, true);
	});
	// next to it: an image (the toolbar's), put where the circle was opened, as its Paste does (images.js)
	const image = document.createElement("button");
	image.type = "button";
	image.className = "hw-radial-image small-btn";
	image.textContent = "Image";
	image.title = "Add an image here (kept on the server; or paste or drop one). Select it to move, resize or delete it";
	image.addEventListener("click", () => {
		const { pane, at } = handwritingRadial;
		closeHandwritingRadial(true);
		insertHandwritingImage(null, pane, at);
	});
	// then the top bar's Save, as it is (saving realigns the pen too)
	const save = document.createElement("button");
	save.type = "button";
	save.className = "hw-radial-save btn primary";
	save.textContent = "Save";
	save.title = "Save the document (as the Save button at the top)";
	save.addEventListener("click", () => {
		closeHandwritingRadial();
		document.getElementById("save-btn")?.click();
	});
	const actions = document.createElement("div");
	actions.className = "hw-radial-actions";
	actions.append(realign, image, save);
	// above it: the selection's Cut and Copy, and Paste where the circle was opened
	const edit = document.createElement("div");
	edit.className = "hw-radial-actions hw-radial-edit";
	const editButton = (label, shortcut, disabled, run) => {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "small-btn";
		button.textContent = label;
		button.title = `${label} (${shortcut})`;
		button.disabled = disabled;
		button.addEventListener("click", () => {
			const { pane, at, point } = handwritingRadial;
			closeHandwritingRadial(true);
			run(pane, at, point);
		});
		return button;
	};
	edit.append(
		editButton("Cut", "Ctrl+X", !selected || Boolean(selectionFixed(handwritingRadial.pane)), (pane) => copyToSystem(pane, true)),
		editButton("Copy", "Ctrl+C", !selected, (pane) => copyToSystem(pane)),
		// (always: the system clipboard may have strokes or an image)
		editButton("Paste", "Ctrl+V", false, (pane, at, point) => pasteFromSystem(pane, at, true, point)),
	);
	radial.replaceChildren(...ring(swatches, 106), ...ring(tools, 66), ...ring(widths, 30), center, edit, actions);
}

document.addEventListener("pointerdown", (e) => {
	if ( handwritingRadial && !handwritingRadial.el.contains(e.target) ) { closeHandwritingRadial() }
}, true);
document.addEventListener("scroll", () => closeHandwritingRadial(), true);
window.addEventListener("resize", () => closeHandwritingRadial());

// the paper of the focused document (the toolbar's Paper menu)
function changePaper(values, pane=focusedPane){
	const hw = pane?.hw;
	if ( !hw ) { return }
	const before = { ...hw.doc.paper };
	const after = normalizePaper({ ...before, ...values });
	if ( JSON.stringify(before) === JSON.stringify(after) ) { return }
	if ( hw.selection ) { clearSelection(pane) }
	// Infinite to a size or back: the page in view stays in view, from its top left
	const switched = isSheet(before) !== isSheet(after);
	if ( switched ) { hw.pageIndex = currentPageIndex(hw) }
	hw.doc.paper = after;
	recordHandwriting(pane, { paper: [before, after] });
	if ( !switched ) { return }
	if ( isSheet(after) ) {
		goToPage(hw.pageIndex, pane);
		// what was drawn past the page's edges is kept (Infinite shows it again), only not shown
		const size = pageSize(after);
		const outside = hw.doc.pages.some(page => page.strokes.some(st => st.box.x1 > size.w || st.box.y1 > size.h || st.box.x0 < 0 || st.box.y0 < 0));
		if ( outside ) { createNotification(`Some of the drawing is past the ${after.size} page's edges: it is kept, but hidden (Infinite or a bigger size shows it again)`, "info", notificationTimeoutLong) }
	} else {
		hw.scroll.scrollTop = 0;
		hw.scroll.scrollLeft = 0;
	}
}

// pages
function oneHandwritingPageShown(hw){
	// Infinite pages always, sheets when set so (Settings > Handwriting)
	return !isSheet(hw.doc.paper) || handwritingPageView() === "single";
}

function currentPageIndex(hw){
	if ( oneHandwritingPageShown(hw) ) { return hw.pageIndex }
	// the page at the top third of the view
	const line = hw.scroll.getBoundingClientRect().top + hw.scroll.clientHeight / 3 - hw.surface.getBoundingClientRect().top;
	let index = 0;
	hw.doc.pages.forEach((page, i) => { if ( page.shown && page.y <= line ) { index = i } });
	return index;
}

function setCurrentPage(hw, index){
	if ( !oneHandwritingPageShown(hw) ) { hw.pageIndex = index }
}

function goToPage(index, pane=focusedPane){
	const hw = pane?.hw;
	if ( !hw ) { return }
	index = Math.max(0, Math.min(index, hw.doc.pages.length - 1));
	if ( hw.selection && oneHandwritingPageShown(hw) && index !== hw.pageIndex ) { clearSelection(pane) }
	showPage(pane, index);
	markCurrentPage();
	renderHandwritingToolbar();
	rememberOpenPage(pane);
	if ( narrowScreen.matches && typeof closeTreeDrawer !== "undefined" ) { closeTreeDrawer() }
}

function showPage(pane, index){
	// the page in view: the only one shown, or scrolled to
	const hw = pane.hw;
	hw.pageIndex = index;
	if ( oneHandwritingPageShown(hw) ) {
		layoutHandwriting(pane);
		hw.scroll.scrollTop = 0;
		hw.scroll.scrollLeft = 0;
	} else {
		const page = hw.doc.pages[index];
		const offset = hw.surface.getBoundingClientRect().top - hw.scroll.getBoundingClientRect().top + hw.scroll.scrollTop;
		hw.scroll.scrollTo({ top: offset + page.y - handwritingPageGap / 2 });
	}
}

// the opened page: each document opens on the page the user had open, on any of their devices (the key goes with
// the settings to the cloud)
function rememberOpenPage(pane){
	const hw = pane?.hw;
	if ( !hw ) { return }
	clearTimeout(hw.openPageTimer);
	hw.openPageTimer = setTimeout(() => {
		const tab = tabById(pane.tabId);
		if ( pane.hw !== hw || !tab?.docId || !validateUserConsent(false) ) { return }
		const id = hw.doc.pages[currentPageIndex(hw)]?.id;
		const opened = readJsonSetting(handwritingOpenPageKey);
		// the first page is where a document opens anyway
		const value = id && id !== hw.doc.pages[0]?.id ? id : undefined;
		if ( opened[tab.docId] === value ) { return }
		value ? opened[tab.docId] = value : delete opened[tab.docId];
		try { localStorage.setItem(handwritingOpenPageKey, JSON.stringify(opened)) } catch ( err ) { return }
		if ( typeof handleRemoteAutosave === "function" && document.body.dataset.user ) { handleRemoteAutosave() } // cloudsync.js
	}, 800);
}

function restoreOpenPage(pane){
	// a document opened: the page remembered, unless what this device scrolled to already shows it
	const hw = pane?.hw;
	const tab = tabById(pane?.tabId);
	if ( !hw || !tab?.docId ) { return }
	const id = readJsonSetting(handwritingOpenPageKey)[tab.docId];
	const index = id ? hw.doc.pages.findIndex(page => page.id === id) : -1;
	if ( index === -1 || index === currentPageIndex(hw) ) { return }
	showPage(pane, index);
	if ( pane === focusedPane ) {
		markCurrentPage();
		renderHandwritingToolbar();
	}
}

function changePages(pane, edit, focusAfter=null){
	// edit: the pages' list changed in place; undoable as one step
	const hw = pane?.hw;
	if ( !hw ) { return }
	if ( hw.selection ) { clearSelection(pane) }
	const before = hw.doc.pages.slice();
	const focusBefore = hw.pageIndex;
	const after = before.slice();
	edit(after);
	if ( !after.length ) { return }
	hw.doc.pages = after;
	if ( focusAfter !== null ) { hw.pageIndex = Math.max(0, Math.min(focusAfter, after.length - 1)) }
	recordHandwriting(pane, { pages: [before, after.slice()], focus: [focusBefore, hw.pageIndex] });
}

function addPage(after=null, pane=focusedPane){
	const hw = pane?.hw;
	if ( !hw ) { return }
	const at = (after ?? hw.doc.pages.length - 1) + 1;
	changePages(pane, pages => pages.splice(at, 0, { id: newPageId(), strokes: [] }), at);
	goToPage(at, pane);
}

function clonePage(index, pane=focusedPane){
	const hw = pane?.hw;
	const source = hw?.doc.pages[index];
	if ( !source ) { return }
	const copy = { id: newPageId(), name: source.name || "", strokes: source.strokes.map(s => strokeBounds({ ...s, box: undefined, p: s.p.map(p => p.slice()) })) };
	changePages(pane, pages => pages.splice(index + 1, 0, copy), index + 1);
	goToPage(index + 1, pane);
}

function deletePage(index, pane=focusedPane){
	const hw = pane?.hw;
	if ( !hw || hw.doc.pages.length < 2 ) { return }
	changePages(pane, pages => pages.splice(index, 1), Math.min(index, hw.doc.pages.length - 2));
	createNotification(`Page ${index + 1} deleted (Ctrl+Z on the canvas or Undo brings it back)`, "info", notificationTimeoutShort);
}

function movePage(from, to, pane=focusedPane){
	const hw = pane?.hw;
	if ( !hw || from === to || to < 0 || to >= hw.doc.pages.length ) { return }
	changePages(pane, pages => pages.splice(to, 0, ...pages.splice(from, 1)), to);
}

// the side bar's table of contents shows the pages of a paged handwriting document (toc.js)
function focusedPagedHandwriting(){
	const hw = focusedPane?.hw;
	return hw && isHandwritingTab(getActiveTab()) ? hw : null;
}

function syncPagesLabels(){
	// "Contents" becomes "Pages", in the side bar only
	const pages = Boolean(focusedPagedHandwriting());
	const tab = document.getElementById("toc-tab");
	if ( tab && tab.textContent !== (pages ? "Pages" : "Contents") ) { tab.textContent = pages ? "Pages" : "Contents" }
	// the side bar's head, and the new window's own panel (docwindow.js)
	for ( const head of document.querySelectorAll("#toc-head .file-tree-title, #doc-window-toc .file-tree-title") ) {
		if ( head.textContent !== (pages ? "Pages" : "Contents") ) { head.textContent = pages ? "Pages" : "Contents" }
	}
	const windowItem = document.querySelector('#doc-window-menu-list [data-action="toc"]');
	const itemLabel = pages ? "Show Pages" : "Show Table of Contents";
	if ( windowItem && windowItem.textContent !== itemLabel ) { windowItem.textContent = itemLabel }
	document.body.classList.toggle("toc-pages", pages);
}

function renderHandwritingPages(){
	// true: the list shows the pages; called first by renderToc
	syncPagesLabels();
	const hw = focusedPagedHandwriting();
	if ( !hw ) { handwritingPagesSignature = null; return false }
	const paper = hw.doc.paper;
	const colors = paperColors(hw);
	// the list itself (its pages, their names, the paper), then what is drawn on them
	const structure = JSON.stringify(paper) + colors.ink + colors.background + hw.doc.pages.map(p => p.id + ":" + (p.name || "") + ":" + (p.lock || "") + ":" + JSON.stringify(p.comments || [])).join()
		+ (typeof sharedAccessSignature === "function" ? sharedAccessSignature() : "");
	const signature = structure + hw.doc.pages.map(p => p.strokes.length + ":" + thumbRevision(p)).join() + "|" + handwritingImagesSettled;
	const lists = document.querySelectorAll("#file-tree .toc-list, #toc-panel .toc-list, #doc-window-toc .toc-list");
	const shown = [...lists].every(l => l.querySelector(".hw-page-row"));
	// the same, or only drawn on while the pen is still going (scheduleHandwritingThumbs brings the thumbnails up to
	// date when it rests)
	const drawnOnly = structure === handwritingPagesStructure && hw.thumbsDeferred;
	if ( shown && (signature === handwritingPagesSignature || drawnOnly) ) { markCurrentPage(); return true }
	handwritingPagesSignature = signature;
	handwritingPagesStructure = structure;
	const size = pageSize(paper);
	// the thumbnails of pages that haven't changed are kept, a changed page's is drawn once for every list, the rest
	// are given back (releaseCanvas)
	const look = JSON.stringify(paper) + colors.ink + colors.background + (window.devicePixelRatio || 1) + "|" + handwritingImagesSettled;
	const drawn = new Map();
	for ( const list of lists ) {
		const focused = [...list.children].findIndex(li => li.contains(document.activeElement));
		const kept = new Map([...list.querySelectorAll("canvas.hw-thumb")].map(c => [c.dataset.key, c]));
		const thumb = (page) => {
			const key = `${look}|${page.id}|${page.strokes.length}:${thumbRevision(page)}`;
			let canvas = kept.get(key);
			if ( canvas ) { kept.delete(key) } else { canvas = pageThumb(hw, page, size, colors, drawn.get(key)) }
			canvas.dataset.key = key;
			drawn.set(key, canvas);
			return canvas;
		};
		list.replaceChildren(...hw.doc.pages.map((page, i) => pageRow(hw, page, i, thumb(page))));
		kept.forEach(releaseCanvas);
		const add = document.createElement("li");
		const button = document.createElement("button");
		button.className = "small-btn hw-add-page";
		button.textContent = "+ Add page";
		button.addEventListener("click", () => addPage());
		add.append(button);
		list.append(add);
		if ( focused !== -1 ) { list.querySelectorAll(".toc-row")[Math.min(focused, hw.doc.pages.length - 1)]?.focus() }
	}
	markCurrentPage();
	return true;
}

function thumbRevision(page){
	// changes when a stroke is added or erased, even with as many strokes as before
	return page.strokes.length ? page.strokes.at(-1).p.length + page.strokes[0].p.length : 0;
}

function infiniteThumbArea(page){
	// an Infinite page's thumbnail: from its top left to what was drawn (at least 800 x 600), in a 4:3 frame
	let w = 800;
	let h = 600;
	for ( const stroke of page.strokes ) {
		w = Math.max(w, stroke.box.x1);
		h = Math.max(h, stroke.box.y1);
	}
	return w / h > 4 / 3 ? { w, h: w * 3 / 4 } : { w: h * 4 / 3, h };
}

function pageThumb(hw, page, size, colors, copyOf=null){
	// a page's thumbnail; copyOf: the same one already drawn (for another list)
	size ||= infiniteThumbArea(page);
	const thumb = document.createElement("canvas");
	thumb.className = "hw-thumb";
	const dpr = window.devicePixelRatio || 1;
	const scale = handwritingThumbWidth / size.w;
	thumb.width = Math.round(size.w * scale * dpr);
	thumb.height = Math.round(size.h * scale * dpr);
	thumb.style.width = `${Math.round(size.w * scale)}px`;
	thumb.style.height = `${Math.round(size.h * scale)}px`;
	thumb.style.setProperty("--paper", colors.background);
	const ctx = thumb.getContext("2d");
	if ( copyOf ) {
		ctx.drawImage(copyOf, 0, 0);
		return thumb;
	}
	ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
	ctx.fillStyle = colors.background;
	ctx.fillRect(0, 0, size.w, size.h);
	drawPattern(ctx, hw.doc.paper, { x: 0, y: 0, w: size.w, h: size.h }, colors, scale * 2);
	drawMargins(ctx, hw.doc.paper, colors, scale * 2);
	handwritingKeepOutlines = false;
	try { drawStrokes(ctx, page.strokes, colors.ink) } finally { handwritingKeepOutlines = true }
	return thumb;
}

function pageRow(hw, page, i, thumb){
	const li = document.createElement("li");
	const row = document.createElement("button");
	row.className = "tree-row toc-row hw-page-row";
	row.dataset.page = i;
	row.title = page.name ? `${page.name} (page ${i + 1}); double-click to rename` : `Page ${i + 1}; double-click to rename`;
	row.draggable = true;
	const label = document.createElement("span");
	label.className = "tree-label";
	fillPageLabel(label, page, i);
	row.append(thumb, label);
	if ( pageLocked(page) ) {
		const lock = document.createElement("span");
		lock.className = "hw-page-lock";
		lock.textContent = "🔒";
		const by = pageLockedBy(page);
		lock.title = by ? `Locked by ${by}` : "Locked";
		row.append(lock);
		row.title += by ? ` · locked by ${by}` : " · locked";
	}
	if ( typeof decoratePageRow === "function" ) { decoratePageRow(row, page) } // its comments (sharing.js)
	row.addEventListener("click", () => goToPage(i));
	row.addEventListener("dblclick", (e) => {
		e.preventDefault();
		startRenamingPage(row, i);
	});
	row.addEventListener("contextmenu", (e) => openContextMenu(e, pageMenuItems(i, row)));
	row.addEventListener("dragstart", (e) => {
		e.dataTransfer.setData("application/x-writejs-page", String(i));
		e.dataTransfer.effectAllowed = "move";
		row.classList.add("dragging");
	});
	row.addEventListener("dragend", () => row.classList.remove("dragging"));
	row.addEventListener("dragover", (e) => {
		if ( !e.dataTransfer.types.includes("application/x-writejs-page") ) { return }
		e.preventDefault();
		const below = e.offsetY > row.offsetHeight / 2;
		row.classList.toggle("drop-before", !below);
		row.classList.toggle("drop-after", below);
	});
	row.addEventListener("dragleave", () => row.classList.remove("drop-before", "drop-after"));
	row.addEventListener("drop", (e) => {
		const from = Number(e.dataTransfer.getData("application/x-writejs-page"));
		const after = row.classList.contains("drop-after");
		row.classList.remove("drop-before", "drop-after");
		if ( Number.isNaN(from) ) { return }
		e.preventDefault();
		let to = i + (after ? 1 : 0);
		if ( from < to ) { to -= 1 }
		movePage(from, to);
	});
	li.append(row);
	return li;
}

function fillPageLabel(label, page, i){
	// "Sketches 2": the user's name, then the page's number in light gray; without a name "Page 2"
	if ( !page.name ) {
		label.textContent = `Page ${i + 1}`;
		return;
	}
	const name = document.createElement("span");
	name.className = "hw-page-name";
	name.textContent = page.name;
	const index = document.createElement("span");
	index.className = "hw-page-index";
	index.textContent = String(i + 1);
	label.replaceChildren(name, " ", index);
}

function startRenamingPage(row, i){
	// the name typed in the row: Enter or leaving it renames, Esc doesn't, an empty name brings "Page 2" back
	const hw = focusedPane?.hw;
	const page = hw?.doc.pages[i];
	if ( !page || !row?.isConnected || row.parentElement.querySelector(".hw-page-rename") ) { return }
	const input = document.createElement("input");
	input.type = "text";
	input.className = "hw-page-rename";
	input.value = page.name || "";
	input.placeholder = `Page ${i + 1}`;
	input.maxLength = 80;
	input.setAttribute("aria-label", `Name of page ${i + 1}`);
	row.classList.add("renaming");
	row.after(input);
	let done = false;
	const finish = (save) => {
		if ( done ) { return }
		done = true;
		const name = input.value;
		input.remove();
		row.classList.remove("renaming");
		if ( save ) { renamePage(i, name) }
	};
	input.addEventListener("keydown", (e) => {
		e.stopPropagation(); // not the side bar's or vi's keys
		if ( e.key === "Enter" ) { e.preventDefault(); finish(true) }
		if ( e.key === "Escape" ) { e.preventDefault(); finish(false) }
	});
	input.addEventListener("blur", () => finish(true));
	input.addEventListener("click", (e) => e.stopPropagation());
	input.focus();
	input.select();
}

function renamePage(index, name, pane=focusedPane){
	const hw = pane?.hw;
	const page = hw?.doc.pages[index];
	if ( !page ) { return }
	const to = cleanPageName(name);
	const from = page.name || "";
	if ( to === from ) { return }
	page.name = to;
	recordHandwriting(pane, { rename: { page, from, to } });
}

function pageMenuItems(i, row=null){
	const count = focusedPane?.hw?.doc.pages.length || 0;
	const page = focusedPane?.hw?.doc.pages[i];
	const by = page && pageLocked(page) ? pageLockedBy(page) : "";
	return [
		{ label: "Go to page", action: () => goToPage(i) },
		{ label: "Rename page", action: () => startRenamingPage(row || document.querySelector(`.hw-page-row[data-page="${i}"]`), i) },
		{ label: "Add page after", action: () => addPage(i) },
		{ label: "Clone page", action: () => clonePage(i) },
		null,
		{ label: "Move up", action: () => movePage(i, i - 1), disabled: i === 0 },
		{ label: "Move down", action: () => movePage(i, i + 1), disabled: i >= count - 1 },
		null,
		{ label: "Delete page", danger: true, action: () => deletePage(i), disabled: count < 2 || pageLocked(page) },
		null,
		pageLocked(page)
			? { label: `Unlock page${by && by !== "you" ? ` (locked by ${by})` : ""}`, action: () => setPageLock(i, false), disabled: !canLockPages(focusedPane) }
			: { label: "Lock page", action: () => setPageLock(i, true), disabled: !canLockPages(focusedPane) },
		...(typeof sharedPageMenuItems === "function" ? sharedPageMenuItems(i) : []), // sharing.js
	];
}

function markCurrentPage(){
	// true: the list shows the pages, and the page in view is marked (markCurrentHeading, toc.js, leaves it)
	const hw = focusedPagedHandwriting();
	if ( !hw ) { return false }
	const current = currentPageIndex(hw);
	for ( const row of document.querySelectorAll(".hw-page-row") ) {
		const active = Number(row.dataset.page) === current;
		if ( row.classList.contains("active") === active ) { continue }
		row.classList.toggle("active", active);
		active ? row.setAttribute("aria-current", "page") : row.removeAttribute("aria-current");
		const list = row.closest(".toc-list");
		if ( active && list?.offsetParent ) { row.scrollIntoView({ block: "nearest" }) }
	}
	const label = document.getElementById("tb-hw-page-label");
	if ( label ) { label.textContent = `${current + 1} / ${hw.doc.pages.length}` }
	syncPageLockButton(hw, current);
	return true;
}

function syncPageLockButton(hw, index){
	// the floating bar's Lock: the page in view's lock
	const button = document.getElementById("tb-hw-lock");
	const page = hw.doc.pages[index];
	if ( !button || !page ) { return }
	const locked = pageLocked(page);
	const by = locked ? pageLockedBy(page) : "";
	button.textContent = locked ? "🔒" : "🔓";
	button.classList.toggle("active", locked);
	button.setAttribute("aria-pressed", String(locked));
	button.disabled = !canLockPages(focusedPane);
	button.title = locked ? `Page locked${by ? ` by ${by}` : ""}: click to unlock it` : "Lock this page: nobody changes it until it is unlocked";
	button.setAttribute("aria-label", locked ? "Unlock page" : "Lock page");
}

// the toolbar: the drawing tools in place of the text ones while a handwriting document is focused
function renderHandwritingToolbar(){
	const shown = handwritingFocused();
	document.body.classList.toggle("handwriting-focused", shown);
	const hw = shown ? focusedPane?.hw : null;
	const paged = Boolean(hw);
	document.body.classList.toggle("handwriting-paged", paged);
	const tool = handwritingState.tool;
	const selected = Boolean(hw?.selection);
	for ( const button of document.querySelectorAll("[data-hw-tool]") ) {
		const active = button.dataset.hwTool === tool;
		button.setAttribute("aria-pressed", String(active));
		markSelectionClear(button, active && selected);
	}
	// the eraser has no color; a selection tool shows its selection's (or the last pen's)
	const restyling = selected && isSelectTool(tool);
	document.body.classList.toggle("handwriting-has-selection", restyling);
	const shared = restyling ? selectionStyle(hw.selection) : null;
	const penTool = restyling ? shared.t : tool === "eraser" || tool === "pan" ? null : penOfTool(tool);
	const color = restyling ? shared.c : penTool ? handwritingState.colors[penTool] : null;
	renderBrushMenu(shared);
	const swatch = document.getElementById("tb-hw-color-swatch");
	if ( swatch ) {
		swatch.classList.toggle("ink", color === "ink");
		color && color !== "ink" ? swatch.style.setProperty("--swatch", color) : swatch.style.removeProperty("--swatch");
		swatch.classList.toggle("highlight", penTool === "highlighter");
	}
	// the second color: the pen's (a selection shows its strokes' color, and the last pen's second one)
	const color2 = tool === "eraser" || tool === "pan" ? null : handwritingState.colors2[restyling ? penOfTool() : penTool] ?? null;
	for ( const el of document.querySelectorAll(".hw-color2-swatch") ) {
		el.hidden = !color2;
		el.classList.toggle("ink", color2 === "ink");
		color2 && color2 !== "ink" ? el.style.setProperty("--swatch", color2) : el.style.removeProperty("--swatch");
	}
	const picker2 = document.getElementById("tb-hw-color2-custom");
	if ( picker2 && color2 && color2 !== "ink" ) { picker2.value = color2 }
	const swap = document.getElementById("tb-hw-color-swap");
	if ( swap ) { swap.disabled = !color2 }
	for ( const option of document.querySelectorAll("[data-hw-color]") ) {
		option.setAttribute("aria-selected", String(option.dataset.hwColor === color));
		option.classList.toggle("second", option.dataset.hwColor === color2);
	}
	const width = restyling ? shared.w : penTool ? handwritingState.widths[penTool] : null;
	const widthLabel = document.getElementById("tb-hw-width-label");
	if ( widthLabel ) { widthLabel.textContent = width || "–" }
	for ( const option of document.querySelectorAll("[data-hw-width]") ) {
		option.setAttribute("aria-selected", String(option.dataset.hwWidth === width));
	}
	const picker = document.getElementById("tb-hw-color-custom");
	if ( picker && color && color !== "ink" ) { picker.value = color }
	const undo = document.getElementById("tb-hw-undo");
	const redo = document.getElementById("tb-hw-redo");
	if ( undo ) { undo.disabled = !hw?.undo.length }
	if ( redo ) { redo.disabled = !hw?.redo.length }
	const cut = document.getElementById("tb-hw-cut");
	if ( cut ) {
		const fixed = selected ? selectionFixed(focusedPane) : "";
		cut.disabled = Boolean(fixed);
		cut.title = fixed ? `Cut: ${fixed}` : "Cut the selection (Ctrl+X)";
	}
	const percent = `${Math.round((hw?.zoom ?? 1) * 100)}%`;
	const zoomValue = document.getElementById("tb-hw-zoom");
	if ( zoomValue && zoomValue.textContent !== percent ) { zoomValue.textContent = percent }
	renderShapesMenu(tool);
	const zoomOut = document.getElementById("tb-hw-zoom-out");
	const zoomIn = document.getElementById("tb-hw-zoom-in");
	if ( zoomOut ) { zoomOut.disabled = (hw?.zoom ?? 1) <= handwritingZoomRange[0] }
	if ( zoomIn ) { zoomIn.disabled = (hw?.zoom ?? 1) >= handwritingZoomRange[1] }
	syncPanCursor();
	for ( const pane of panes ) {
		pane.hw?.surface.classList.toggle("erasing", tool === "eraser");
		pane.hw?.surface.classList.toggle("selecting", isSelectTool(tool));
	}
	renderPaperMenu(hw);
	if ( paged ) {
		const single = oneHandwritingPageShown(hw);
		const index = currentPageIndex(hw);
		document.getElementById("tb-hw-prev").disabled = index <= 0;
		document.getElementById("tb-hw-next").disabled = index >= hw.doc.pages.length - 1;
		document.getElementById("tb-hw-page-label").textContent = `${index + 1} / ${hw.doc.pages.length}`;
		document.getElementById("tb-hw-page-label").title = !isSheet(hw.doc.paper) ? "Infinite pages: one at a time" : single ? "One page at a time (Settings > Handwriting)" : "Pages stacked (Settings > Handwriting)";
		syncPageLockButton(hw, index);
	}
	syncPagesLabels();
	// the icon of the tool in use on Tools; the toolbar is fitted again only when what it shows changed
	const icon = document.getElementById("tb-hw-tools-icon");
	const toolIcon = document.querySelector(`#sub-bar .hw-tools [data-hw-tool="${tool}"] svg`)?.outerHTML
		|| (String(tool).startsWith("shape-") ? document.getElementById("tb-hw-shapes-icon")?.innerHTML : "") || "";
	if ( icon && icon.innerHTML !== toolIcon ) { icon.innerHTML = toolIcon }
	const fitKey = `${shown}|${restyling}`;
	if ( fitKey !== handwritingToolbarFitKey ) { handwritingToolbarFitKey = fitKey; fitHandwritingToolbar() }
}

// Tools and Options: the handwriting tools grouped into two dropdowns when, in a row, they would break the toolbar into
// 2 rows (a narrow screen, or a toolbar sharing its row); back in the row when they fit
let handwritingToolbarFitKey = "";
const handwritingToolGroups = {
	"tb-hw-tools-group": [".hw-tools", "#tb-hw-shapes", "#tb-hw-image"],
	"tb-hw-options-group": ["#tb-hw-brush", "#tb-hw-color", "#tb-hw-width", "#tb-hw-paper"],
};

function setupHandwritingToolGroups(){
	const bar = document.getElementById("sub-bar");
	// each grouped element keeps an empty mark where it goes back to
	for ( const selectors of Object.values(handwritingToolGroups) ) {
		for ( const el of selectors.map(s => bar.querySelector(s)).filter(Boolean) ) {
			const slot = document.createElement("span");
			slot.className = "hw-group-slot";
			slot.hidden = true;
			el.before(slot);
			el.hwSlot = slot;
		}
	}
	// the bars at the editors' bottom left: their size, which the floating toolbar keeps clear of (styles.css)
	const stack = document.getElementById("hw-float-stack");
	if ( stack ) {
		new ResizeObserver(() => {
			const workspace = document.getElementById("workspace");
			const margin = parseFloat(getComputedStyle(stack).marginBottom) || 0;
			workspace.style.setProperty("--hw-float-stack-width", `${stack.offsetWidth}px`);
			workspace.style.setProperty("--hw-float-stack-height", `${stack.offsetHeight ? stack.offsetHeight + margin : 0}px`);
		}).observe(stack);
	}
	// a tool picked from Tools (or its shapes) closes it
	const toolsMenu = document.querySelector("#tb-hw-tools-group > .block-select-menu");
	toolsMenu.addEventListener("click", (e) => {
		if ( !e.target.closest("[data-hw-tool]") ) { return }
		toolsMenu.classList.remove("menu-opened");
		document.querySelector("#tb-hw-tools-group > .block-select-btn").setAttribute("aria-expanded", "false");
	});
	// the toolbar's width changes (the window, docking, a side panel), or beside the editors its height: fitted on the
	// next frame, as fitting a row changes its height, which the observer would otherwise report back in the same frame
	let frame = 0;
	let lastSize = "";
	new ResizeObserver((entries) => {
		const { width, height } = entries[0].contentRect;
		const size = handwritingToolbarInColumn() ? `${Math.round(width)}x${Math.round(height)}` : `${Math.round(width)}`;
		if ( size === lastSize ) { return }
		lastSize = size;
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(fitHandwritingToolbar);
	}).observe(bar);
}

// the steps of the chain, each one taken only when the toolbar still breaks into 2 rows: 0 all in the row, 1 Options
// collapsed, 2 Tools collapsed too, 3 both only as icons
const handwritingGroupSteps = [[], ["tb-hw-options-group"], ["tb-hw-options-group", "tb-hw-tools-group"]];

function setHandwritingToolsGrouped(step){
	const bar = document.getElementById("sub-bar");
	const collapsed = handwritingGroupSteps[Math.min(step, 2)];
	bar.classList.toggle("hw-grouped-tight", step >= 3);
	for ( const [group, selectors] of Object.entries(handwritingToolGroups) ) {
		const grouped = collapsed.includes(group);
		const el = document.getElementById(group);
		if ( el.classList.contains("hw-collapsed") === grouped ) { continue }
		el.classList.toggle("hw-collapsed", grouped);
		const menu = el.querySelector(".block-select-menu");
		for ( const tool of selectors.map(s => bar.querySelector(s)).filter(Boolean) ) {
			grouped ? menu.append(tool) : tool.hwSlot.after(tool);
		}
		if ( !grouped ) {
			menu.classList.remove("menu-opened");
			el.querySelector(".block-select-btn").setAttribute("aria-expanded", "false");
		}
	}
	bar.classList.toggle("hw-grouped", step > 0);
}

function handwritingToolbarInColumn(){
	// beside the editors, the toolbar is a column (or the wide side bar's grid of 2 columns)
	const toolbar = document.querySelector("#sub-bar .toolbar-bar");
	if ( !toolbar ) { return false }
	const style = getComputedStyle(toolbar);
	return style.flexDirection.startsWith("column") || style.display === "grid";
}

function handwritingToolbarOverflows(){
	// beside the editors: its shown items go past the editors' bottom, or the window's; floating, past its place above
	// the bars at the bottom left (the open menus aren't counted)
	const bar = document.getElementById("sub-bar");
	const toolbar = bar.querySelector(".toolbar-bar");
	const items = [...toolbar.children].filter(el => el.offsetParent !== null && el.offsetHeight);
	if ( !items.length ) { return false }
	const floating = getComputedStyle(bar).position === "absolute";
	const area = (floating ? bar : document.getElementById("workspace"))?.getBoundingClientRect();
	const bottom = Math.min((area?.bottom ?? Infinity) - (floating ? parseFloat(getComputedStyle(bar).paddingBottom) : 0), window.innerHeight);
	return items.some(el => el.getBoundingClientRect().bottom > bottom + 1);
}

function handwritingToolbarWraps(){
	// the toolbar's shown items aren't all on the first row
	const items = [...document.querySelectorAll("#sub-bar .toolbar-bar > *")].filter(el => el.offsetParent !== null && el.offsetWidth);
	if ( !items.length ) { return false }
	const firstBottom = Math.min(...items.map(el => el.offsetTop + el.offsetHeight));
	return items.some(el => el.offsetTop >= firstBottom);
}

function fitHandwritingToolbar(){
	const bar = document.getElementById("sub-bar");
	const toolbar = bar?.querySelector(".toolbar-bar");
	if ( !toolbar ) { return }
	// only a handwriting document's toolbar, shown
	if ( !document.body.classList.contains("handwriting-focused") || bar.hidden || bar.offsetParent === null ) {
		setHandwritingToolsGrouped(0);
		return;
	}
	// a chain: all in a row first, then Options collapsed, then Tools too, then both only as icons, until the toolbar
	// is one row; beside the editors, until the column isn't taller than the editors (in one go, nothing is drawn in
	// between)
	const column = handwritingToolbarInColumn();
	const tooBig = column ? handwritingToolbarOverflows : handwritingToolbarWraps;
	let step = 0;
	setHandwritingToolsGrouped(step);
	while ( step < 3 && tooBig() ) { setHandwritingToolsGrouped(++step) }
}

function renderBrushMenu(shared){
	// with a selection: its pens' brush (none checked when they differ); hidden without pens in it
	const select = document.getElementById("tb-hw-brush");
	if ( !select ) { return }
	select.hidden = !shared?.pens;
	for ( const option of select.querySelectorAll("[data-hw-brush]") ) {
		option.setAttribute("aria-selected", String(option.dataset.hwBrush === shared?.t));
	}
	const icon = document.getElementById("tb-hw-brush-icon");
	const name = shared?.t || "mixed";
	if ( icon && icon.dataset.brush !== name ) {
		// a retired pen (the pencil) has no icon on the toolbar: its name
		icon.innerHTML = shared?.t ? document.querySelector(`#sub-bar [data-hw-tool="${shared.t}"] svg`)?.outerHTML
			|| `<span>${handwritingTools[shared.t]?.label || shared.t}</span>` : "<span>Mixed</span>";
		icon.dataset.brush = name;
	}
}

function renderShapesMenu(tool=handwritingState.tool){
	// the Shapes button: pressed with a shape tool, the last shape's icon; its menu: the settings of the shapes
	const shapes = document.getElementById("tb-hw-shapes");
	if ( !shapes ) { return }
	if ( isShapeTool(tool) ) { handwritingState.lastShape = tool }
	const last = handwritingState.lastShape || "shape-rect";
	const icon = document.getElementById("tb-hw-shapes-icon");
	const source = shapes.querySelector(`[data-hw-tool="${last}"] svg`);
	if ( icon && source && icon.dataset.shape !== last ) {
		icon.innerHTML = source.outerHTML;
		icon.dataset.shape = last;
	}
	document.getElementById("tb-hw-shapes-btn").setAttribute("aria-pressed", String(isShapeTool(tool)));
	for ( const option of shapes.querySelectorAll("[data-hw-tool]") ) {
		option.setAttribute("aria-checked", String(option.dataset.hwTool === tool));
	}
	// the line's and the rectangle's own settings, with their shape (all of them before one is picked)
	for ( const setting of shapes.querySelectorAll("[data-shape-for]") ) {
		setting.hidden = isShapeTool(tool) && setting.dataset.shapeFor !== tool;
	}
	// a line has nothing to fill
	document.getElementById("tb-hw-shape-fill-section").hidden = tool === "shape-line";
	const settings = handwritingState.shape;
	const align = document.getElementById("tb-hw-shape-align");
	align.checked = settings.align;
	const snap = document.getElementById("tb-hw-shape-snap");
	if ( document.activeElement !== snap ) { snap.value = String(settings.snap) }
	snap.disabled = !settings.align;
	const radius = document.getElementById("tb-hw-shape-radius");
	if ( document.activeElement !== radius ) { radius.value = String(settings.radius) }
	for ( const swatch of shapes.querySelectorAll("[data-shape-border]") ) {
		swatch.setAttribute("aria-checked", String(swatch.dataset.shapeBorder === handwritingState.colors.shape));
	}
	for ( const swatch of shapes.querySelectorAll("[data-shape-fill]") ) {
		swatch.setAttribute("aria-checked", String(swatch.dataset.shapeFill === settings.fill));
	}
}

function setupShapesMenu(close){
	const shapes = document.getElementById("tb-hw-shapes");
	if ( !shapes ) { return }
	// the shapes' options close the menu (the tool buttons' own click picks the tool, setupHandwritingToolbar)
	shapes.querySelectorAll("[data-hw-tool]").forEach(option => option.addEventListener("click", () => close(shapes)));
	const swatch = (color, attr, label) => {
		const button = document.createElement("button");
		button.type = "button";
		button.setAttribute("role", "radio");
		button.className = "hw-swatch" + (color === "ink" ? " ink" : "") + (color === "none" ? " hw-margin-swatch none" : "");
		button.dataset[attr] = color;
		button.title = label;
		button.setAttribute("aria-label", label);
		if ( color !== "ink" && color !== "none" ) { button.style.setProperty("--swatch", color) }
		return button;
	};
	const border = document.getElementById("tb-hw-shape-border");
	border.replaceChildren(...handwritingColors.map(color => swatch(color, "shapeBorder", color === "ink" ? "Ink (shows on the paper)" : `Border ${color}`)));
	border.insertAdjacentHTML("beforeend", `<label class="hw-custom-color small">Custom <input type="color" id="tb-hw-shape-border-custom" value="#1e5bd8"></label>`);
	const fill = document.getElementById("tb-hw-shape-fill");
	fill.replaceChildren(...handwritingFills.map(color => swatch(color, "shapeFill", color === "none" ? "No fill" : color === "ink" ? "Ink" : `Fill ${color}`)));
	fill.insertAdjacentHTML("beforeend", `<label class="hw-custom-color small">Custom <input type="color" id="tb-hw-shape-fill-custom" value="#ffeb3b"></label>`);
	const setBorder = (color) => {
		if ( !validHandwritingColor(color) ) { return }
		handwritingState.colors.shape = color;
		saveHandwritingState();
		renderHandwritingToolbar();
	};
	border.querySelectorAll("[data-shape-border]").forEach(b => b.addEventListener("click", () => setBorder(b.dataset.shapeBorder)));
	document.getElementById("tb-hw-shape-border-custom").addEventListener("input", (e) => setBorder(e.target.value));
	fill.querySelectorAll("[data-shape-fill]").forEach(b => b.addEventListener("click", () => setShapeSetting({ fill: b.dataset.shapeFill })));
	document.getElementById("tb-hw-shape-fill-custom").addEventListener("input", (e) => setShapeSetting({ fill: e.target.value }));
	document.getElementById("tb-hw-shape-align").addEventListener("change", (e) => setShapeSetting({ align: e.target.checked }));
	// typed numbers: taken when they are numbers (degrees 0 to 45, a radius from 0), marked when they aren't
	const number = (input, key, max) => {
		const take = () => {
			const value = Number(input.value.replace(",", ".").trim());
			const valid = input.value.trim() !== "" && Number.isFinite(value) && value >= 0 && value <= max;
			input.classList.toggle("invalid", !valid);
			input.setAttribute("aria-invalid", String(!valid));
			if ( valid ) { setShapeSetting({ [key]: Math.round(value * 10) / 10 }) }
		};
		input.addEventListener("input", take);
		input.addEventListener("blur", () => {
			input.classList.remove("invalid");
			input.removeAttribute("aria-invalid");
			input.value = String(handwritingState.shape[key]);
		});
	};
	number(document.getElementById("tb-hw-shape-snap"), "snap", 45);
	number(document.getElementById("tb-hw-shape-radius"), "radius", 10000);
	// the text fields take the mouse and the keys (the toolbar keeps the canvas' focus otherwise)
	shapes.querySelectorAll('input[type="text"], input[type="checkbox"], label').forEach(el => {
		el.addEventListener("mousedown", (e) => e.stopPropagation());
	});
	shapes.querySelectorAll('input[type="text"]').forEach(input => input.addEventListener("keydown", (e) => {
		if ( e.key === "Enter" ) { e.preventDefault(); input.blur() }
		if ( e.key !== "Escape" ) { e.stopPropagation() }
	}));
}

function markSelectionClear(button, on){
	// the selection tool in use, with a selection: an × that lets it go
	if ( !isSelectTool(button.dataset.hwTool || button.dataset.hwRadialTool) ) { return }
	button.classList.toggle("has-selection", on);
	button.dataset.label ??= button.getAttribute("aria-label");
	button.setAttribute("aria-label", on ? "Clear selection" : button.dataset.label);
}

function renderPaperMenu(hw){
	const menu = document.getElementById("tb-hw-paper");
	if ( !menu || !hw ) { return }
	const paper = hw.doc.paper;
	for ( const option of menu.querySelectorAll("[data-hw-pattern]") ) {
		option.setAttribute("aria-checked", String(option.dataset.hwPattern === paper.pattern));
	}
	for ( const option of menu.querySelectorAll("[data-paper-color]") ) {
		option.setAttribute("aria-checked", String(option.dataset.paperColor === paper.color));
	}
	// orientation and margins only for a page of a size
	menu.querySelector(".hw-sheet-options").hidden = !isSheet(paper);
	for ( const option of menu.querySelectorAll("[data-hw-size]") ) {
		option.setAttribute("aria-checked", String(option.dataset.hwSize === paper.size));
	}
	for ( const option of menu.querySelectorAll("[data-hw-orientation]") ) {
		option.setAttribute("aria-checked", String(option.dataset.hwOrientation === paper.orientation));
	}
	for ( const option of menu.querySelectorAll("[data-hw-margin]") ) {
		option.setAttribute("aria-checked", String(option.dataset.hwMargin === paper.margin));
	}
	for ( const option of menu.querySelectorAll("[data-margin-color]") ) {
		option.setAttribute("aria-checked", String(option.dataset.marginColor === paper.marginColor));
	}
	for ( const option of menu.querySelectorAll("[data-hw-margin-sides]") ) {
		option.setAttribute("aria-checked", String(option.dataset.hwMarginSides === paper.marginSides));
	}
	menu.querySelector(".hw-margin-swatches").hidden = paper.margin === "none";
	menu.querySelector(".hw-margin-sides-chips").hidden = paper.margin === "none";
	const custom = document.getElementById("tb-hw-paper-custom");
	if ( custom && paper.color !== "theme" ) { custom.value = paper.color }
	const marginCustom = document.getElementById("tb-hw-margin-custom");
	if ( marginCustom && paper.marginColor !== "none" ) { marginCustom.value = paper.marginColor }
}

function setupHandwritingToolbar(){
	const bar = document.getElementById("sub-bar");
	if ( !bar ) { return }
	const close = (select) => {
		select.querySelector(".block-select-menu").classList.remove("menu-opened");
		select.querySelector(".block-select-btn").setAttribute("aria-expanded", "false");
	};
	for ( const button of bar.querySelectorAll("[data-hw-tool]") ) {
		button.addEventListener("click", () => pickHandwritingTool(button.dataset.hwTool));
	}
	document.getElementById("tb-hw-image")?.addEventListener("click", (e) => {
		// (from Tools, when the toolbar groups them: Tools closes)
		const group = e.currentTarget.closest(".block-select");
		if ( group ) { close(group) }
		insertHandwritingImage();
	});
	// dragged around: one undo step for a selection's color
	document.getElementById("tb-hw-color-custom")?.addEventListener("input", (e) => setHandwritingColor(e.target.value, true));
	document.getElementById("tb-hw-color2-custom")?.addEventListener("input", (e) => setHandwritingColor2(e.target.value));
	document.getElementById("tb-hw-color-swap")?.addEventListener("click", () => swapHandwritingColors());
	// the selection's brush: the pens' own icons
	const brushMenu = document.getElementById("tb-hw-brush-menu");
	if ( brushMenu && !brushMenu.children.length ) {
		for ( const tool of pickableHandwritingTools() ) {
			const { label } = handwritingTools[tool];
			const option = document.createElement("button");
			option.setAttribute("role", "option");
			option.setAttribute("aria-selected", "false");
			option.dataset.hwBrush = tool;
			option.innerHTML = (bar.querySelector(`[data-hw-tool="${tool}"] svg`)?.outerHTML || "") + `<span>${label}</span>`;
			option.addEventListener("click", () => {
				setSelectionBrush(tool);
				close(option.closest(".block-select"));
			});
			brushMenu.append(option);
		}
	}
	for ( const option of bar.querySelectorAll("[data-hw-width]") ) {
		option.addEventListener("click", () => {
			setHandwritingWidth(option.dataset.hwWidth);
			close(option.closest(".block-select"));
		});
	}
	document.getElementById("tb-hw-undo")?.addEventListener("click", () => undoHandwriting());
	document.getElementById("tb-hw-redo")?.addEventListener("click", () => redoHandwriting());
	document.getElementById("tb-hw-cut")?.addEventListener("click", () => copyToSystem(focusedPane, true));
	document.getElementById("tb-hw-copy")?.addEventListener("click", () => copyToSystem(focusedPane));
	// (where the strokes were: the pointer is on the clipboard's bar; its box above it, the bar is at the bottom)
	document.getElementById("tb-hw-paste")?.addEventListener("click", (e) => {
		const rect = e.currentTarget.getBoundingClientRect();
		pasteFromSystem(focusedPane, null, false, [rect.left + rect.width / 2, rect.top - 6, "above"]);
	});
	document.getElementById("tb-hw-prev")?.addEventListener("click", () => focusedPane?.hw && goToPage(currentPageIndex(focusedPane.hw) - 1));
	document.getElementById("tb-hw-next")?.addEventListener("click", () => focusedPane?.hw && goToPage(currentPageIndex(focusedPane.hw) + 1));
	document.getElementById("tb-hw-lock")?.addEventListener("click", () => {
		const hw = focusedPane?.hw;
		if ( !hw ) { return }
		const index = currentPageIndex(hw);
		setPageLock(index, !pageLocked(hw.doc.pages[index]));
	});
	document.getElementById("tb-hw-add-page")?.addEventListener("click", () => focusedPane?.hw && addPage(currentPageIndex(focusedPane.hw)));
	setupShapesMenu(close);
	document.getElementById("tb-hw-zoom-out")?.addEventListener("click", () => focusedPane?.hw && zoomHandwriting(focusedPane, focusedPane.hw.zoom / 1.25));
	document.getElementById("tb-hw-zoom-in")?.addEventListener("click", () => focusedPane?.hw && zoomHandwriting(focusedPane, focusedPane.hw.zoom * 1.25));
	document.getElementById("tb-hw-zoom")?.addEventListener("click", () => focusedPane?.hw && zoomHandwriting(focusedPane, 1));
	// the highlighter's own colors next to the pens' ones
	const grid = document.getElementById("tb-hw-swatches");
	if ( grid && !grid.children.length ) {
		for ( const color of [...handwritingColors, ...handwritingHighlights] ) {
			const option = document.createElement("button");
			option.setAttribute("role", "option");
			option.className = "hw-swatch" + (color === "ink" ? " ink" : "") + (handwritingHighlights.includes(color) ? " highlight" : "");
			option.dataset.hwColor = color;
			option.title = (color === "ink" ? "Ink (shows on the paper)" : color) + " (right-click: second color)";
			option.setAttribute("aria-label", color === "ink" ? "Ink" : color);
			if ( color !== "ink" ) { option.style.setProperty("--swatch", color) }
			option.addEventListener("click", () => {
				setHandwritingColor(color);
				close(option.closest(".block-select"));
			});
			option.addEventListener("contextmenu", (e) => {
				e.preventDefault();
				setHandwritingColor2(color);
			});
			grid.append(option);
		}
	}
	// the paper: pattern, color and, with pages, size and orientation
	const paperMenu = document.getElementById("tb-hw-paper-menu");
	if ( paperMenu && !paperMenu.children.length ) {
		const radio = (attr, value, label, extra="") => `<button type="button" role="menuitemradio" ${attr}="${value}" aria-checked="false">${extra}${label}</button>`;
		paperMenu.innerHTML = `
			<div class="hw-menu-title muted small">Background</div>
			${Object.entries(handwritingPatterns).map(([key, label]) => radio("data-hw-pattern", key, label, `<span class="hw-pattern-preview" data-pattern="${key}" aria-hidden="true"></span>`)).join("")}
			<div class="hw-menu-title muted small">Paper color</div>
			<div class="hw-paper-swatches" id="tb-hw-paper-colors">${paperSwatchesHtml("theme", "tb-hw-paper")}</div>
			<div class="hw-paper-sizes">
				<div class="hw-menu-title muted small">Page size</div>
				<div class="hw-chips">${Object.keys(handwritingPaperSizes).map(size => radio("data-hw-size", size, size)).join("")}</div>
				<div class="hw-chips">${radio("data-hw-size", "infinite", "Infinite")}</div>
			</div>
			<div class="hw-sheet-options">
				<div class="hw-chips">${radio("data-hw-orientation", "portrait", "Portrait")}${radio("data-hw-orientation", "landscape", "Landscape")}</div>
				<div class="hw-menu-title muted small">Margins</div>
				<div class="hw-chips hw-margin-chips">${Object.entries(handwritingMargins).map(([key, [label]]) => radio("data-hw-margin", key, label)).join("")}</div>
				<div class="hw-chips hw-margin-chips hw-margin-sides-chips" aria-label="Margin sides">${Object.entries(handwritingMarginSides).map(([key, label]) => radio("data-hw-margin-sides", key, label)).join("")}</div>
				<div class="hw-paper-swatches hw-margin-swatches" aria-label="Margin color">${marginSwatchesHtml("#e57373", "tb-hw-margin")}</div>
			</div>`;
		paperMenu.querySelectorAll("[data-hw-pattern]").forEach(b => b.addEventListener("click", () => changePaper({ pattern: b.dataset.hwPattern })));
		paperMenu.querySelectorAll("[data-hw-size]").forEach(b => b.addEventListener("click", () => changePaper({ size: b.dataset.hwSize })));
		paperMenu.querySelectorAll("[data-hw-orientation]").forEach(b => b.addEventListener("click", () => changePaper({ orientation: b.dataset.hwOrientation })));
		paperMenu.querySelectorAll("[data-hw-margin]").forEach(b => b.addEventListener("click", () => changePaper({ margin: b.dataset.hwMargin })));
		paperMenu.querySelectorAll("[data-hw-margin-sides]").forEach(b => b.addEventListener("click", () => changePaper({ marginSides: b.dataset.hwMarginSides })));
		setupPaperSwatches(paperMenu.querySelector("#tb-hw-paper-colors"), (color) => changePaper({ color }));
		setupMarginSwatches(paperMenu, (marginColor) => changePaper({ marginColor }));
	}
	// mousedown keeps the focus on the canvas (but for the color pickers)
	bar.querySelectorAll(".handwriting-tool").forEach(el => el.addEventListener("mousedown", (e) => { if ( e.target.type !== "color" ) { e.preventDefault() } }));
	renderHandwritingToolbar();
}

// Settings > Handwriting (createSettingsModal, script.js)
function handwritingSettingsHtml(){
	const view = handwritingPageView();
	const wheel = handwritingWheelMode();
	const sideBar = handwritingSideBar();
	const pressure = handwritingPressure;
	return `
	<h3>Handwriting</h3>
	<div class="stack">
		<div>Pages of A6, A5, A4 and Letter documents:
			<label class="check"><input type="radio" name="setting-hw-page-view" value="stacked"${view === "stacked" ? " checked" : ""}>Stacked, scrolled through</label>
			<label class="check"><input type="radio" name="setting-hw-page-view" value="single"${view === "single" ? " checked" : ""}>One page at a time</label>
		</div>
		<p class="muted small">One at a time: the toolbar's arrows, <kbd>PageUp</kbd> / <kbd>PageDown</kbd> on the canvas or the side bar's <em>Pages</em> go to another page.</p>
		<div>Scroll behavior in handwriting documents:
			<label class="check"><input type="radio" name="setting-hw-wheel" value="scroll"${wheel === "scroll" ? " checked" : ""}>Scroll</label>
			<label class="check"><input type="radio" name="setting-hw-wheel" value="zoom"${wheel === "zoom" ? " checked" : ""}>Zoom</label>
		</div>
		<p class="muted small">Scroll: <kbd>Ctrl</kbd> + wheel zooms. Zoom: <kbd>Shift</kbd> + wheel scrolls. Either way, hold <kbd>Space</kbd> (or the middle button) and drag to move the canvas; the toolbar's % goes back to 100%.</p>
		<div>Toolbar beside the editors:
			<label class="check"><input type="radio" name="setting-hw-side-bar" value="wide"${sideBar === "wide" ? " checked" : ""}>Wide, icons in 2 columns</label>
			<label class="check"><input type="radio" name="setting-hw-side-bar" value="narrow"${sideBar === "narrow" ? " checked" : ""}>Narrow, one column</label>
		</div>
		<p class="muted small">Tools: <kbd>V</kbd> Pan, <kbd>N</kbd> Pen, <kbd>M</kbd> Marker, <kbd>,</kbd> Highlighter, <kbd>J</kbd> Rectangle selection, <kbd>K</kbd> Lasso, <kbd>L</kbd> Eraser; <kbd>[</kbd> / <kbd>]</kbd> thinner / thicker; <kbd>Z</kbd> / <kbd>C</kbd> previous / next color; <kbd>X</kbd> swaps the color with the second color (right-click a color to make it the second one).</p>
		<fieldset class="hw-pressure" id="setting-hw-pressure-group">
			<legend>Pressure calibration <span class="muted small">(this device only)</span></legend>
			<label class="check"><input id="setting-hw-pressure" type="checkbox"${pressure.enabled ? " checked" : ""}>A pen's pressure changes the stroke's width</label>
			<div class="hw-pressure-sliders">
				<label for="setting-hw-pressure-strength">Strength</label>
				<input id="setting-hw-pressure-strength" type="range" min="0" max="200" step="10" value="${pressure.strength}">
				<output id="setting-hw-pressure-strength-value" for="setting-hw-pressure-strength">${pressure.strength}%</output>
				<label for="setting-hw-pressure-sensitivity">Sensitivity</label>
				<input id="setting-hw-pressure-sensitivity" type="range" min="-100" max="100" step="10" value="${pressure.sensitivity}">
				<output id="setting-hw-pressure-sensitivity-value" for="setting-hw-pressure-sensitivity">${sensitivityLabel(pressure.sensitivity)}</output>
			</div>
			<canvas class="hw-pressure-pad" id="setting-hw-pressure-pad" aria-label="Try the pen here: light to firm pressure"></canvas>
			<p class="muted small" id="setting-hw-pressure-reading">Draw on the pad with your pen to try it. The sample above it goes from a light touch (left) to pressing firmly (right).</p>
			<button type="button" class="btn" id="setting-hw-pressure-reset">Reset calibration</button>
		</fieldset>
		<label class="check"><input id="setting-hw-pen-only" type="checkbox"${handwritingPenOnly() ? " checked" : ""}>Only a pen draws; fingers scroll and zoom <span class="muted small">(this device only)</span></label>
		<p class="muted small">On by default on tablets and phones, so a resting palm doesn't draw. Off: a finger draws until a pen has been used.</p>
		<label class="check"><input id="setting-hw-debug" type="checkbox"${handwritingDebugOn() ? " checked" : ""}>Show where the pen lands <span class="muted small">(diagnostics, this device only)</span></label>
		<p class="muted small">A crosshair follows the pen: if the ink lands away from it, report it with <code>handwritingDiagnostics()</code> from the console (it copies the numbers).</p>
	</div>`;
}

function sensitivityLabel(value){
	if ( value === 0 ) { return "Normal" }
	return value > 0 ? `Light touch +${value}` : `Firm touch ${value}`;
}

function initHandwritingSettings(){
	document.querySelectorAll('input[name="setting-hw-page-view"]').forEach(input => input.addEventListener("change", (e) => setHandwritingPageView(e.target.value)));
	document.querySelectorAll('input[name="setting-hw-wheel"]').forEach(input => input.addEventListener("change", (e) => setHandwritingWheelMode(e.target.value)));
	document.querySelectorAll('input[name="setting-hw-side-bar"]').forEach(input => input.addEventListener("change", (e) => setHandwritingSideBar(e.target.value)));
	document.getElementById("setting-hw-pen-only")?.addEventListener("change", (e) => setHandwritingPenOnly(e.target.checked));
	document.getElementById("setting-hw-debug")?.addEventListener("change", (e) => {
		try { e.target.checked ? localStorage.setItem(handwritingDebugKey, "1") : localStorage.removeItem(handwritingDebugKey) } catch ( err ) {}
		panes.forEach(pane => { if ( pane.hw ) { pane.hw.debugAt = null; drawLiveStroke(pane) } });
	});
	const enabled = document.getElementById("setting-hw-pressure");
	const strength = document.getElementById("setting-hw-pressure-strength");
	const sensitivity = document.getElementById("setting-hw-pressure-sensitivity");
	const pad = document.getElementById("setting-hw-pressure-pad");
	if ( !enabled || !strength || !sensitivity || !pad ) { return }
	const reading = document.getElementById("setting-hw-pressure-reading");
	let tried = null; // the stroke drawn on the pad, with each point's pen pressure
	const sync = () => {
		const settings = handwritingPressure;
		enabled.checked = settings.enabled;
		strength.value = settings.strength;
		sensitivity.value = settings.sensitivity;
		strength.disabled = sensitivity.disabled = !settings.enabled;
		document.getElementById("setting-hw-pressure-strength-value").textContent = `${settings.strength}%`;
		document.getElementById("setting-hw-pressure-sensitivity-value").textContent = sensitivityLabel(settings.sensitivity);
		drawPressurePad(pad, tried);
	};
	enabled.addEventListener("change", () => { setPressureSettings({ enabled: enabled.checked }); sync() });
	strength.addEventListener("input", () => { setPressureSettings({ strength: Number(strength.value) }); sync() });
	sensitivity.addEventListener("input", () => { setPressureSettings({ sensitivity: Number(sensitivity.value) }); sync() });
	document.getElementById("setting-hw-pressure-reset").addEventListener("click", () => {
		setPressureSettings(defaultPressureSettings());
		tried = null;
		sync();
	});
	// the pad: a stroke drawn on it shows the calibration on the pen's own pressure, its last point's numbers below
	let pointer = null;
	const point = (e) => {
		const rect = pad.getBoundingClientRect();
		const raw = e.pointerType === "pen" || (e.pressure > 0 && e.pressure !== 0.5 && e.pressure !== 1) ? Math.min(1, Math.max(0.05, e.pressure || 0.05)) : null;
		return { x: e.clientX - rect.left, y: e.clientY - rect.top, raw };
	};
	const show = (p) => {
		reading.textContent = p.raw === null
			? "No pressure from this pointer (a mouse or a finger draws at the middle width)."
			: `Pen pressure ${p.raw.toFixed(2)} → drawn as ${calibratePressure(p.raw).toFixed(2)}`;
	};
	pad.addEventListener("pointerdown", (e) => {
		e.preventDefault();
		try { pad.setPointerCapture(e.pointerId) } catch ( err ) {}
		pointer = e.pointerId;
		tried = [point(e)];
		show(tried[0]);
		drawPressurePad(pad, tried);
	});
	pad.addEventListener("pointermove", (e) => {
		if ( e.pointerId !== pointer ) { return }
		for ( const event of e.getCoalescedEvents?.() || [e] ) { tried.push(point(event)) }
		show(tried.at(-1));
		drawPressurePad(pad, tried);
	});
	const end = (e) => { if ( e.pointerId === pointer ) { pointer = null } };
	pad.addEventListener("pointerup", end);
	pad.addEventListener("pointercancel", end);
	requestAnimationFrame(sync); // the pad has its size once the modal is laid out
}

function drawPressurePad(pad, tried){
	// a sample from a light touch to pressing hard, as the calibration draws it, and the stroke tried on the pad
	const width = pad.clientWidth || 280;
	const height = pad.clientHeight || 96;
	const dpr = window.devicePixelRatio || 1;
	pad.width = Math.round(width * dpr);
	pad.height = Math.round(height * dpr);
	const ctx = pad.getContext("2d");
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.clearRect(0, 0, width, height);
	const ink = getComputedStyle(pad).color || "#000";
	const sample = { t: "ballpen", c: "ink", w: 4, p: [] };
	const steps = 40;
	for ( let i = 0; i <= steps; i++ ) {
		const raw = 0.05 + 0.95 * i / steps;
		sample.p.push([16 + (width - 32) * i / steps, 20, calibratePressure(raw)]);
	}
	drawStroke(ctx, sample, ink);
	if ( tried?.length ) {
		drawStroke(ctx, { t: "ballpen", c: "ink", w: 4, p: tried.map(p => [p.x, p.y, p.raw === null ? 0.5 : calibratePressure(p.raw)]) }, ink);
	}
}

setupHandwritingToolGroups();
setupHandwritingToolbar();
applyHandwritingSideBar();
document.getElementById("new-handwriting-btn")?.addEventListener("click", () => createNewHandwritingDocument());
document.getElementById("file-tree-new-handwriting")?.addEventListener("click", () => createNewHandwritingDocument());
// the theme's ink and paper change with the theme
const redrawAllHandwriting = () => {
	panes.forEach(pane => { if ( pane.hw ) { drawHandwriting(pane) } });
	handwritingPagesSignature = null;
	if ( typeof scheduleToc !== "undefined" ) { scheduleToc() }
};
// WebKit: the visual viewport moved (the app follows it, workspace.js) or the page was scrolled: the canvases anew
const realignAllHandwriting = () => panes.forEach(pane => { if ( pane.hw ) { scheduleAutoRealign(pane) } });
window.visualViewport?.addEventListener("resize", realignAllHandwriting);
window.visualViewport?.addEventListener("scroll", realignAllHandwriting);
window.addEventListener("scroll", realignAllHandwriting);
// leaving the page (closed, reloaded, the app hidden): what was drawn last is written and autosaved now
const flushAllHandwriting = () => panes.forEach(pane => flushHandwriting(pane, true));
window.addEventListener("pagehide", flushAllHandwriting);
document.addEventListener("visibilitychange", () => { if ( document.visibilityState === "hidden" ) { flushAllHandwriting() } });
new MutationObserver(redrawAllHandwriting).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-color-mode", "class"] });
window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", redrawAllHandwriting);
// handwriting documents already opened before this file loaded (restored tabs)
panes.forEach(pane => { if ( isHandwritingTab(tabById(pane.tabId)) && !tabIsLocked(tabById(pane.tabId)) ) { renderHandwriting(pane); restoreOpenPage(pane) } });
renderHandwritingToolbar();
