// Handwriting documents: drawn with a mouse, a pen (Wacom, Apple Pencil, S Pen: pressure) or a finger.
// A handwriting document has {type: "handwriting"} in its metadata (doclinks.js) and its content is one hidden div
// whose data-handwriting holds the drawing as JSON, so saving, autosave, sync, duplicating and password protection
// work on it as on any document (they read the editor's innerHTML):
//   {v: 2, paper: {size, orientation, pattern, color}, strokes: [stroke]}            pageless
//   {v: 2, paper: {...}, pages: [{id, strokes: [stroke]}]}                            A6, A5, A4, Letter
//   stroke: {t: tool, c: "ink" | "#rrggbb", w: width multiplier, p: [[x, y, pressure], ...]}, x and y in the page's px
// The paper is asked for when the document is created, its pattern and color can be changed later (the toolbar).
// Pageless: the canvas is as big as what has been drawn, plus room to go on, and never smaller than the editor.
// Pages: stacked under each other, or one at a time (Settings > Handwriting), scaled down to fit the editor's width;
// the side bar's table of contents lists them as "Pages", where they are added, cloned, deleted and dragged around.
// Only the visible part of the surface is a <canvas>, redrawn on scroll, so a big drawing doesn't hit the browsers'
// canvas limits.

const handwritingType = "handwriting";
const handwritingToolsKey = "__handwritingTools__"; // the tools' colors and widths
const handwritingNewPaperKey = "__handwritingNewPaper__"; // the paper last picked for a new document
const handwritingPageViewKey = "__handwritingPageView__"; // "stacked" or "single"
const handwritingPressureKey = "__handwritingPressure__"; // the pen's pressure calibration (this device only)
const handwritingWheelKey = "__handwritingWheel__"; // the mouse wheel over a canvas: "scroll" or "zoom"
const handwritingZoomRange = [0.25, 4];
const handwritingTools = {
	// base width (px at the M width), how the pressure changes it, the opacity, the caps
	pencil:      { label: "Pencil",      width: 1.8, pressure: [0.45, 1.25], alpha: 0.8,  round: true },
	ballpen:     { label: "Ballpen",     width: 2.2, pressure: [0.8, 1.2],   alpha: 1,    round: true },
	marker:      { label: "Marker",      width: 7,   pressure: [0.85, 1.15], alpha: 1,    round: true },
	highlighter: { label: "Highlighter", width: 18,  pressure: [1, 1],       alpha: 0.35, round: false },
};
const handwritingWidths = { S: 0.6, M: 1, L: 1.8 };
const handwritingEraserRadius = 10;
const handwritingColors = ["ink", "#000000", "#1e5bd8", "#d32f2f", "#2e7d32", "#ef6c00", "#7b1fa2"];
const handwritingHighlights = ["#ffeb3b", "#69f0ae", "#ff80ab", "#80d8ff", "#ffab40"];
// paper: sizes in mm (portrait), patterns, colors ("theme": the theme's own surface)
const handwritingPaperSizes = { A6: [105, 148], A5: [148, 210], A4: [210, 297], Letter: [215.9, 279.4] };
const handwritingSizeNames = ["A6", "A5", "A4", "Letter", "pageless"];
const handwritingPatterns = { lines: "Lines", grid: "Kratka", dots: "Dots", blank: "Blank" };
const handwritingPaperColors = ["theme", "#ffffff", "#fdf6e3", "#fff8c5", "#e8f1fb", "#eaf6e6", "#ececec", "#2b2d31", "#1f3a2e"];
// a page's margins (mm, every side): the pattern stays inside them, their lines in the margin color ("none": no lines)
const handwritingMargins = { none: ["None", 0], narrow: ["Narrow", 12.7], normal: ["Normal", 20], wide: ["Wide", 30] };
const handwritingMarginColors = ["none", "#e57373", "#64b5f6", "#9e9e9e", "#81c784"];
const handwritingPx = 96 / 25.4; // CSS px in a mm
const handwritingPageGap = 24;
const handwritingThumbWidth = 96;
let handwritingPenSeen = false;
let handwritingPagesSignature = null;
let handwritingSpaceHeld = false; // Space down over a handwriting document: dragging pans
let handwritingRadial = null; // the right button's circle of tools and colors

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
	return { size: "pageless", orientation: "portrait", pattern: "blank", color: "theme", margin: "none", marginColor: "#e57373" };
}

function normalizePaper(paper){
	const base = defaultPaper();
	if ( !paper || typeof paper !== "object" ) { return base }
	return {
		size: handwritingSizeNames.includes(paper.size) ? paper.size : base.size,
		orientation: paper.orientation === "landscape" ? "landscape" : "portrait",
		pattern: paper.pattern in handwritingPatterns ? paper.pattern : base.pattern,
		color: validPaperColor(paper.color) ? paper.color : base.color,
		margin: paper.margin in handwritingMargins ? paper.margin : base.margin,
		marginColor: validMarginColor(paper.marginColor) ? paper.marginColor : base.marginColor,
	};
}

function validMarginColor(color){
	return color === "none" || /^#[0-9a-f]{6}$/i.test(color ?? "");
}

function pageMargin(paper){
	// the margin in the page's px, 0 without pages
	return isPaged(paper) ? handwritingMargins[paper.margin][1] * handwritingPx : 0;
}

function validPaperColor(color){
	return color === "theme" || /^#[0-9a-f]{6}$/i.test(color ?? "");
}

function isPaged(paper){
	return paper.size !== "pageless";
}

function pageSize(paper){
	// the page in CSS px, null without pages
	const mm = handwritingPaperSizes[paper.size];
	if ( !mm ) { return null }
	const [w, h] = mm.map(n => Math.round(n * handwritingPx));
	return paper.orientation === "landscape" ? { w: h, h: w } : { w, h };
}

function newPageId(){
	return Math.random().toString(36).slice(2, 10);
}

function cleanStrokes(strokes){
	return Array.isArray(strokes) ? strokes.filter(s => Array.isArray(s?.p) && s.p.length) : [];
}

function readHandwriting(editor){
	// {paper, pages: [{id, strokes}]}; pageless has one page, without bounds
	let parsed = {};
	try { parsed = JSON.parse(editor.querySelector("[data-handwriting]")?.dataset.handwriting || "{}") || {} } catch ( err ) {}
	const paper = normalizePaper(parsed.paper);
	if ( !isPaged(paper) ) { return { paper, pages: [{ id: "pageless", strokes: cleanStrokes(parsed.strokes) }] } }
	const pages = (Array.isArray(parsed.pages) ? parsed.pages : []).map(p => ({ id: String(p?.id || newPageId()), strokes: cleanStrokes(p?.strokes) }));
	// strokes drawn before it had pages go on the first page
	if ( !pages.length ) { pages.push({ id: newPageId(), strokes: cleanStrokes(parsed.strokes) }) }
	return { paper, pages };
}

function handwritingJson(doc){
	const strokes = (list) => list.map(({ t, c, w, p }) => ({ t, c, w, p }));
	const data = { v: 2, paper: doc.paper };
	if ( isPaged(doc.paper) ) {
		data.pages = doc.pages.map(page => ({ id: page.id, strokes: strokes(page.strokes) }));
	} else {
		data.strokes = strokes(doc.pages[0].strokes);
	}
	return JSON.stringify(data);
}

function handwritingHtml(doc){
	return `<div class="hw-data" hidden data-handwriting="${escapeHtmlText(handwritingJson(doc))}"></div>`;
}

function emptyHandwritingHtml(paper=defaultPaper()){
	paper = normalizePaper(paper);
	return handwritingHtml({ paper, pages: [{ id: isPaged(paper) ? newPageId() : "pageless", strokes: [] }] });
}

function writeHandwriting(editor, doc){
	let data = editor.querySelector("[data-handwriting]");
	if ( !data ) {
		editor.innerHTML = handwritingHtml(doc);
		return;
	}
	data.dataset.handwriting = handwritingJson(doc);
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
		localStorage.setItem(docPrefix + name, documentHtmlToStore());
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
				<div class="row">${radios("hw-size", handwritingSizeNames.map(s => [s, s === "pageless" ? "Pageless" : s]), paper.size)}</div>
			</fieldset>
			<fieldset class="hw-field hw-paged-field" id="hw-new-orientation"><legend>Orientation</legend>
				<div class="row">${radios("hw-orientation", [["portrait", "Portrait"], ["landscape", "Landscape"]], paper.orientation)}</div>
			</fieldset>
			<fieldset class="hw-field hw-paged-field" id="hw-new-margins"><legend>Margins</legend>
				<div class="row">${radios("hw-margin", Object.entries(handwritingMargins).map(([key, [label]]) => [key, label]), paper.margin)}</div>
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
		const pageless = form.elements["hw-size"].value === "pageless";
		form.querySelectorAll(".hw-paged-field").forEach(field => { field.disabled = pageless });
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
	const state = { tool: "ballpen", colors: {}, widths: {} };
	for ( const tool of Object.keys(handwritingTools) ) {
		state.colors[tool] = tool === "highlighter" ? handwritingHighlights[0] : "ink";
		state.widths[tool] = "M";
	}
	try {
		const saved = JSON.parse(localStorage.getItem(handwritingToolsKey) || "{}");
		if ( saved.tool in handwritingTools || saved.tool === "eraser" ) { state.tool = saved.tool }
		for ( const tool of Object.keys(handwritingTools) ) {
			if ( validHandwritingColor(saved.colors?.[tool]) ) { state.colors[tool] = saved.colors[tool] }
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

function setHandwritingTool(tool){
	handwritingState.tool = tool;
	saveHandwritingState();
	renderHandwritingToolbar();
}

function setHandwritingColor(color){
	if ( !validHandwritingColor(color) ) { return }
	if ( handwritingState.tool === "eraser" ) { handwritingState.tool = "ballpen" }
	handwritingState.colors[handwritingState.tool] = color;
	saveHandwritingState();
	renderHandwritingToolbar();
}

function setHandwritingWidth(width){
	if ( !(width in handwritingWidths) ) { return }
	if ( handwritingState.tool === "eraser" ) { handwritingState.tool = "ballpen" }
	handwritingState.widths[handwritingState.tool] = width;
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
	pane.hw?.observer.disconnect();
	pane.hw = null;
	pane.el.classList.remove("handwriting");
	pane.el.querySelector(".hw-surface")?.remove();
}

function renderHandwriting(pane){
	clearHandwriting(pane);
	pane.el.classList.add("handwriting");
	pane.editor.contentEditable = "false";
	if ( !pane.editor.querySelector("[data-handwriting]") ) { pane.editor.innerHTML = emptyHandwritingHtml() }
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
	pane.editor.before(surface);
	const scroll = pane.el.querySelector(".pane-scroll");
	const doc = readHandwriting(pane.editor);
	doc.pages.forEach(page => page.strokes.forEach(strokeBounds));
	const hw = {
		surface, pagesLayer, base, live, scroll, doc,
		pageIndex: 0,
		zoom: clampZoom(tabById(pane.tabId)?.hwZoom ?? 1),
		undo: [], redo: [],
		current: null, currentPage: null, erasing: null, touches: new Map(), panning: null, dragPan: null,
		view: { x: 0, y: 0, w: 0, h: 0 },
		observer: new ResizeObserver(() => layoutHandwriting(pane)),
	};
	pane.hw = hw;
	hw.observer.observe(scroll);
	scroll.addEventListener("scroll", () => {
		if ( pane.hw !== hw ) { return }
		placeHandwritingCanvas(pane);
		markCurrentPage();
	}, { passive: true });
	surface.addEventListener("pointerdown", (e) => handwritingPointerDown(pane, e));
	surface.addEventListener("pointermove", (e) => handwritingPointerMove(pane, e));
	surface.addEventListener("pointerup", (e) => handwritingPointerUp(pane, e));
	surface.addEventListener("pointercancel", (e) => handwritingPointerUp(pane, e, true));
	surface.addEventListener("keydown", (e) => handwritingKeydown(pane, e));
	surface.addEventListener("wheel", (e) => handwritingWheel(pane, e), { passive: false });
	// the middle button pans (and doesn't start the browser's autoscroll)
	surface.addEventListener("mousedown", (e) => { if ( e.button === 1 ) { e.preventDefault() } });
	// the right button: the circle of tools and colors; a long touch: nothing (the finger draws)
	surface.addEventListener("contextmenu", (e) => {
		e.preventDefault();
		e.stopPropagation();
		if ( e.pointerType === "touch" ) { return }
		openHandwritingRadial(pane, e.clientX, e.clientY);
	});
	surface.classList.toggle("space-pan", handwritingSpaceHeld);
	layoutHandwriting(pane);
	if ( typeof scheduleToc !== "undefined" ) { scheduleToc() }
}

function layoutHandwriting(pane){
	// where each page is on the surface (x, y, its scale); pageless: the surface fills the editor (CSS), and grows to
	// what was drawn plus half an editor to go on drawing
	const hw = pane.hw;
	if ( !hw ) { return }
	const { paper, pages } = hw.doc;
	hw.surface.classList.toggle("paged", isPaged(paper));
	paper.color === "theme" ? hw.surface.style.removeProperty("--paper") : hw.surface.style.setProperty("--paper", paper.color);
	if ( !isPaged(paper) ) {
		const page = pages[0];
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
	hw.pageIndex = Math.max(0, Math.min(hw.pageIndex, pages.length - 1));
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
}

function placeHandwritingCanvas(pane){
	// the canvases cover the part of the surface in view, and are drawn at the screen's resolution
	const hw = pane.hw;
	const scrollRect = hw.scroll.getBoundingClientRect();
	const rect = hw.surface.getBoundingClientRect();
	const x0 = Math.max(0, Math.floor(scrollRect.left - rect.left));
	const y0 = Math.max(0, Math.floor(scrollRect.top - rect.top));
	const x1 = Math.min(rect.width, Math.ceil(scrollRect.left + hw.scroll.clientWidth - rect.left));
	const y1 = Math.min(rect.height, Math.ceil(scrollRect.top + hw.scroll.clientHeight - rect.top));
	const view = { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
	const dpr = window.devicePixelRatio || 1;
	for ( const canvas of [hw.base, hw.live] ) {
		canvas.style.left = `${view.x}px`;
		canvas.style.top = `${view.y}px`;
		canvas.style.width = `${view.w}px`;
		canvas.style.height = `${view.h}px`;
		canvas.width = Math.round(view.w * dpr);
		canvas.height = Math.round(view.h * dpr);
	}
	hw.view = view;
	drawHandwriting(pane);
	drawLiveStroke(pane);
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
	// the page on the surface; pageless: the whole surface
	if ( !isPaged(hw.doc.paper) ) { return { x: 0, y: 0, w: Infinity, h: Infinity } }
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
	if ( isPaged(hw.doc.paper) ) {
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
		drawStrokes(ctx, page.strokes.filter(s => boxesMeet(s.box, region)), colors.ink);
		ctx.restore();
	}
}

function drawStrokes(ctx, strokes, ink){
	// the highlighter goes under the ink
	for ( const stroke of strokes ) { if ( stroke.t === "highlighter" ) { drawStroke(ctx, stroke, ink) } }
	for ( const stroke of strokes ) { if ( stroke.t !== "highlighter" ) { drawStroke(ctx, stroke, ink) } }
}

function drawLiveStroke(pane){
	const hw = pane.hw;
	const ctx = viewContext(hw.live, hw.view);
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
	const margin = pageMargin(paper);
	if ( margin ) {
		const size = pageSize(paper);
		x0 = Math.max(x0, margin);
		y0 = Math.max(y0, margin);
		x1 = Math.min(x1, size.w - margin);
		y1 = Math.min(y1, size.h - margin);
		if ( x1 <= x0 || y1 <= y0 ) { return }
	}
	const first = (from) => Math.ceil(from / step) * step;
	ctx.save();
	if ( paper.pattern === "lines" ) {
		ctx.strokeStyle = colors.dark ? "rgba(140, 180, 255, .28)" : "rgba(70, 120, 200, .35)";
		ctx.lineWidth = hair;
		ctx.beginPath();
		const top = isPaged(paper) ? step * 2 : step;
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
	// a page's margin lines, across the whole page like a notebook's
	const margin = pageMargin(paper);
	if ( !margin || paper.marginColor === "none" ) { return }
	const size = pageSize(paper);
	ctx.save();
	ctx.strokeStyle = paper.marginColor;
	ctx.globalAlpha = colors.dark ? 0.75 : 0.65;
	ctx.lineWidth = 1 / Math.max(scale, 0.01);
	ctx.beginPath();
	for ( const x of [margin, size.w - margin] ) {
		ctx.moveTo(x, 0);
		ctx.lineTo(x, size.h);
	}
	for ( const y of [margin, size.h - margin] ) {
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
	const pad = strokeRadius(stroke, 1) + 1;
	const xs = stroke.p.map(p => p[0]);
	const ys = stroke.p.map(p => p[1]);
	stroke.box = { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad };
	return stroke;
}

function drawStroke(ctx, stroke, ink){
	// the stroke's outline, with each point as wide as its pressure, filled once: its own overlaps don't darken
	const tool = handwritingTools[stroke.t] || handwritingTools.ballpen;
	const points = stroke.p;
	ctx.globalAlpha = tool.alpha;
	ctx.fillStyle = stroke.c === "ink" ? ink : stroke.c;
	ctx.beginPath();
	if ( points.length === 1 ) {
		const [x, y, p] = points[0];
		const r = strokeRadius(stroke, p);
		tool.round ? ctx.arc(x, y, r, 0, Math.PI * 2) : ctx.rect(x - r / 3, y - r, r * 2 / 3, r * 2);
		ctx.fill();
		ctx.globalAlpha = 1;
		return;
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
		const r = strokeRadius(stroke, points[i][2]);
		left.push([points[i][0] + nx * r, points[i][1] + ny * r]);
		right.push([points[i][0] - nx * r, points[i][1] - ny * r]);
		angles.push(Math.atan2(ny, nx));
	}
	const last = points.length - 1;
	ctx.moveTo(left[0][0], left[0][1]);
	smoothThrough(ctx, left);
	if ( tool.round ) {
		ctx.arc(points[last][0], points[last][1], strokeRadius(stroke, points[last][2]), angles[last], angles[last] - Math.PI, true);
	} else {
		ctx.lineTo(right[last][0], right[last][1]);
	}
	smoothThrough(ctx, right.slice().reverse());
	if ( tool.round ) {
		ctx.arc(points[0][0], points[0][1], strokeRadius(stroke, points[0][2]), angles[0] + Math.PI, angles[0], true);
	}
	ctx.closePath();
	ctx.fill();
	ctx.globalAlpha = 1;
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
	const rect = pane.hw.surface.getBoundingClientRect();
	return [e.clientX - rect.left, e.clientY - rect.top];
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

function capturePointer(el, id){
	// the stroke goes on outside the canvas; a pointer already gone can't be captured
	try { el.setPointerCapture(id) } catch ( err ) {}
}

function handwritingPointerDown(pane, e){
	const hw = pane.hw;
	if ( !hw ) { return }
	closeHandwritingRadial();
	// Space held (like a pan tool) or the middle button: the drag moves the canvas
	const panButton = e.pointerType !== "touch" && (e.button === 0 || e.button === 1) && (handwritingSpaceHeld || e.button === 1);
	if ( e.pointerType === "mouse" && e.button !== 0 && e.button !== 5 && !panButton ) { return }
	if ( pane !== focusedPane ) { focusPane(pane) }
	hw.surface.focus({ preventScroll: true });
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
		// two fingers, or a finger once a pen has been used (a resting palm): scrolling
		if ( hw.touches.size > 1 || handwritingPenSeen ) {
			cancelHandwritingStroke(pane);
			hw.panning = true;
			capturePointer(hw.surface, e.pointerId);
			e.preventDefault();
			return;
		}
	}
	if ( hw.current || hw.erasing ) { return }
	const at = surfacePoint(pane, e);
	const page = pageAt(hw, at);
	// between the pages: nothing to draw on
	if ( !page ) { return }
	e.preventDefault();
	capturePointer(hw.surface, e.pointerId);
	hw.pointerId = e.pointerId;
	if ( isPaged(hw.doc.paper) ) { setCurrentPage(hw, hw.doc.pages.indexOf(page)) }
	// the pen's eraser end, or its eraser button
	if ( handwritingState.tool === "eraser" || (e.buttons & 32) || e.button === 5 ) {
		hw.erasing = { removed: [], last: at };
		eraseAt(pane, at, at);
		return;
	}
	const tool = handwritingState.tool;
	hw.currentPage = page;
	hw.current = { t: tool, c: handwritingState.colors[tool], w: handwritingWidths[handwritingState.widths[tool]], p: [pagePoint(page, at, eventPressure(e))] };
	scheduleLiveStroke(pane);
}

function handwritingPointerMove(pane, e){
	const hw = pane.hw;
	if ( !hw ) { return }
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
	if ( e.pointerId !== hw.pointerId ) { return }
	const events = e.getCoalescedEvents?.() || [];
	for ( const event of events.length ? events : [e] ) {
		const at = surfacePoint(pane, event);
		if ( hw.erasing ) {
			eraseAt(pane, hw.erasing.last, at);
			hw.erasing.last = at;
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
		return;
	}
	if ( hw.touches.delete(e.pointerId) ) {
		if ( !hw.touches.size ) { hw.panning = null }
		if ( hw.panning || e.pointerId !== hw.pointerId ) { return }
	}
	if ( e.pointerId !== hw.pointerId ) { return }
	hw.pointerId = null;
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
	strokeBounds(stroke);
	page.strokes.push(stroke);
	drawLiveStroke(pane);
	recordHandwriting(pane, { add: stroke, page });
}

function touchesSpread(hw){
	// two fingers: how far apart, and their middle
	if ( hw.touches.size !== 2 ) { return null }
	const [a, b] = [...hw.touches.values()];
	const distance = Math.hypot(a.x - b.x, a.y - b.y);
	return distance > 10 ? { distance, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
}

function cancelHandwritingStroke(pane){
	const hw = pane.hw;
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
		if ( !boxesMeet(stroke.box, reach) ) { return false }
		const reachOf = r + strokeRadius(stroke, 0.5);
		const points = stroke.p;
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

// changes: kept, undoable, saved. A change is {add, page}, {erase: [{stroke, page, index}]},
// {pages: [before, after]} (pages added, deleted, cloned, moved) or {paper: [before, after]}
function recordHandwriting(pane, change){
	pane.hw.undo.push(change);
	pane.hw.redo = [];
	commitHandwriting(pane);
}

function applyHandwritingChange(hw, change, undo){
	if ( change.add ) {
		const strokes = change.page.strokes;
		undo ? strokes.splice(strokes.lastIndexOf(change.add), 1) : strokes.push(change.add);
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
}

function undoHandwriting(pane=focusedPane){
	const hw = pane?.hw;
	const change = hw?.undo.pop();
	if ( !change ) { return false }
	applyHandwritingChange(hw, change, true);
	hw.redo.push(change);
	commitHandwriting(pane);
	return true;
}

function redoHandwriting(pane=focusedPane){
	const hw = pane?.hw;
	const change = hw?.redo.pop();
	if ( !change ) { return false }
	applyHandwritingChange(hw, change, false);
	hw.undo.push(change);
	commitHandwriting(pane);
	return true;
}

function commitHandwriting(pane){
	writeHandwriting(pane.editor, pane.hw.doc);
	layoutHandwriting(pane);
	renderHandwritingToolbar();
	if ( typeof scheduleToc !== "undefined" ) { scheduleToc() } // the pages' thumbnails (toc.js)
	const tab = tabById(pane.tabId);
	if ( tab && !tab.dirty ) {
		tab.dirty = true;
		renderTabs();
		renderPanes();
	}
	if ( pane === focusedPane ) { performAutoSave() } // script.js
}

function handwritingKeydown(pane, e){
	const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
	const key = e.key.toLowerCase();
	if ( mod && key === "z" ) {
		e.preventDefault();
		e.shiftKey ? redoHandwriting(pane) : undoHandwriting(pane);
	} else if ( mod && key === "y" && !e.shiftKey ) {
		e.preventDefault();
		redoHandwriting(pane);
	} else if ( mod && (e.key === "0" || e.key === "=" || e.key === "+" || e.key === "-") ) {
		// Ctrl+0: 100%, Ctrl+= / Ctrl+-: zoom in and out
		e.preventDefault();
		zoomHandwriting(pane, e.key === "0" ? 1 : pane.hw.zoom * (e.key === "-" ? 1 / 1.25 : 1.25));
	} else if ( !mod && !e.altKey && isPaged(pane.hw.doc.paper) && (e.key === "PageDown" || e.key === "PageUp") && handwritingPageView() === "single" ) {
		e.preventDefault();
		goToPage(pane.hw.pageIndex + (e.key === "PageDown" ? 1 : -1), pane);
	}
}

// zoom: the drawing bigger or smaller on the screen (what is stored stays in the page's px); kept by the tab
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
	if ( tab ) { tab.hwZoom = zoom }
	layoutHandwriting(pane);
	const rect = hw.surface.getBoundingClientRect();
	const left = rect.left - scrollRect.left + hw.scroll.scrollLeft + page.x + local[0] * page.scale;
	const top = rect.top - scrollRect.top + hw.scroll.scrollTop + page.y + local[1] * page.scale;
	hw.scroll.scrollLeft = left - (clientX - scrollRect.left);
	hw.scroll.scrollTop = top - (clientY - scrollRect.top);
	placeHandwritingCanvas(pane);
	renderHandwritingToolbar();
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
	for ( const pane of panes ) { pane.hw?.surface.classList.toggle("space-pan", held) }
}

document.addEventListener("keydown", (e) => {
	if ( e.key !== " " || e.ctrlKey || e.metaKey || e.altKey || !handwritingFocused() || !spaceTarget(e.target) ) { return }
	if ( document.querySelector("dialog[open]") ) { return }
	e.preventDefault(); // not a scroll down
	setSpaceHeld(true);
});
document.addEventListener("keyup", (e) => { if ( e.key === " " ) { setSpaceHeld(false) } });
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
	const size = 216;
	const margin = 8;
	radial.style.left = `${Math.round(Math.min(window.innerWidth - size / 2 - margin, Math.max(size / 2 + margin, x)))}px`;
	radial.style.top = `${Math.round(Math.min(window.innerHeight - size / 2 - margin, Math.max(size / 2 + margin, y)))}px`;
	radial.addEventListener("contextmenu", (e) => e.preventDefault());
	radial.addEventListener("keydown", (e) => {
		if ( e.key === "Escape" ) {
			e.preventDefault();
			closeHandwritingRadial(true);
		}
	});
	document.body.append(radial);
	handwritingRadial = { el: radial, pane };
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
	const penTool = tool === "eraser" ? "ballpen" : tool;
	const current = handwritingState.colors[penTool];
	const colors = penTool === "highlighter" ? handwritingHighlights : handwritingColors;
	const ring = (items, radius) => items.map((item, i) => {
		const angle = -Math.PI / 2 + i * 2 * Math.PI / items.length;
		item.style.left = `calc(50% + ${(Math.cos(angle) * radius).toFixed(1)}px)`;
		item.style.top = `calc(50% + ${(Math.sin(angle) * radius).toFixed(1)}px)`;
		return item;
	});
	const tools = ["pencil", "ballpen", "marker", "highlighter", "eraser"].map(name => {
		// the toolbar's own icon
		const source = document.querySelector(`#sub-bar [data-hw-tool="${name}"]`);
		const button = document.createElement("button");
		button.type = "button";
		button.className = "hw-radial-item hw-radial-tool";
		button.setAttribute("role", "menuitemradio");
		button.setAttribute("aria-checked", String(name === tool));
		button.title = source?.title.split(" (")[0] || name;
		button.setAttribute("aria-label", button.title);
		button.dataset.hwRadialTool = name;
		button.innerHTML = source?.querySelector("svg")?.outerHTML || "";
		button.addEventListener("click", () => {
			setHandwritingTool(name);
			renderHandwritingRadial();
			radial.querySelector(`[data-hw-radial-tool="${name}"]`)?.focus({ preventScroll: true });
		});
		return button;
	});
	const swatches = colors.map(color => {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "hw-radial-item hw-swatch hw-radial-color" + (color === "ink" ? " ink" : "") + (penTool === "highlighter" ? " highlight" : "");
		button.setAttribute("role", "menuitemradio");
		button.setAttribute("aria-checked", String(tool !== "eraser" && color === current));
		button.title = color === "ink" ? "Ink (shows on the paper)" : color;
		button.setAttribute("aria-label", button.title);
		button.dataset.hwRadialColor = color;
		if ( color !== "ink" ) { button.style.setProperty("--swatch", color) }
		button.addEventListener("click", () => {
			if ( tool === "eraser" ) { handwritingState.tool = penTool }
			setHandwritingColor(color);
			closeHandwritingRadial(true);
		});
		return button;
	});
	const center = document.createElement("button");
	center.type = "button";
	center.className = "hw-radial-center hw-swatch" + (current === "ink" ? " ink" : "");
	if ( current !== "ink" ) { center.style.setProperty("--swatch", current) }
	center.title = "Close (Esc)";
	center.setAttribute("aria-label", "Close");
	center.addEventListener("click", () => closeHandwritingRadial(true));
	radial.replaceChildren(...ring(swatches, 82), ...ring(tools, 46), center);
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
	// pageless stays pageless, pages stay pages: the drawing would not fit
	if ( isPaged(before) !== isPaged(after) ) { after.size = before.size }
	if ( JSON.stringify(before) === JSON.stringify(after) ) { return }
	hw.doc.paper = after;
	recordHandwriting(pane, { paper: [before, after] });
}

// pages
function currentPageIndex(hw){
	if ( handwritingPageView() === "single" ) { return hw.pageIndex }
	// the page at the top third of the view
	const line = hw.scroll.getBoundingClientRect().top + hw.scroll.clientHeight / 3 - hw.surface.getBoundingClientRect().top;
	let index = 0;
	hw.doc.pages.forEach((page, i) => { if ( page.shown && page.y <= line ) { index = i } });
	return index;
}

function setCurrentPage(hw, index){
	if ( handwritingPageView() !== "single" ) { hw.pageIndex = index }
}

function goToPage(index, pane=focusedPane){
	const hw = pane?.hw;
	if ( !hw || !isPaged(hw.doc.paper) ) { return }
	index = Math.max(0, Math.min(index, hw.doc.pages.length - 1));
	hw.pageIndex = index;
	if ( handwritingPageView() === "single" ) {
		layoutHandwriting(pane);
		hw.scroll.scrollTop = 0;
	} else {
		const page = hw.doc.pages[index];
		const offset = hw.surface.getBoundingClientRect().top - hw.scroll.getBoundingClientRect().top + hw.scroll.scrollTop;
		hw.scroll.scrollTo({ top: offset + page.y - handwritingPageGap / 2 });
	}
	markCurrentPage();
	renderHandwritingToolbar();
	if ( narrowScreen.matches && typeof closeTreeDrawer !== "undefined" ) { closeTreeDrawer() }
}

function changePages(pane, edit, focusAfter=null){
	// edit: the pages' list changed in place; undoable as one step
	const hw = pane?.hw;
	if ( !hw || !isPaged(hw.doc.paper) ) { return }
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
	const copy = { id: newPageId(), strokes: source.strokes.map(s => strokeBounds({ t: s.t, c: s.c, w: s.w, p: s.p.map(p => p.slice()) })) };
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
	return hw && isPaged(hw.doc.paper) && isHandwritingTab(getActiveTab()) ? hw : null;
}

function syncPagesLabels(){
	// "Contents" becomes "Pages", in the side bar only
	const pages = Boolean(focusedPagedHandwriting());
	const tab = document.getElementById("toc-tab");
	if ( tab && tab.textContent !== (pages ? "Pages" : "Contents") ) { tab.textContent = pages ? "Pages" : "Contents" }
	const head = document.querySelector("#toc-head .file-tree-title");
	if ( head && head.textContent !== (pages ? "Pages" : "Contents") ) { head.textContent = pages ? "Pages" : "Contents" }
	document.body.classList.toggle("toc-pages", pages);
}

function renderHandwritingPages(){
	// true: the list shows the pages; called first by renderToc
	syncPagesLabels();
	const hw = focusedPagedHandwriting();
	if ( !hw ) { handwritingPagesSignature = null; return false }
	const paper = hw.doc.paper;
	const colors = paperColors(hw);
	const signature = JSON.stringify(paper) + colors.ink + colors.background + hw.doc.pages.map(p => p.id + ":" + p.strokes.length + ":" + thumbRevision(p)).join();
	const lists = document.querySelectorAll("#file-tree .toc-list, #toc-panel .toc-list");
	if ( signature === handwritingPagesSignature && [...lists].every(l => l.querySelector(".hw-page-row")) ) { markCurrentPage(); return true }
	handwritingPagesSignature = signature;
	const size = pageSize(paper);
	for ( const list of lists ) {
		const focused = [...list.children].findIndex(li => li.contains(document.activeElement));
		list.replaceChildren(...hw.doc.pages.map((page, i) => pageRow(hw, page, i, size, colors)));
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

function pageRow(hw, page, i, size, colors){
	const li = document.createElement("li");
	const row = document.createElement("button");
	row.className = "tree-row toc-row hw-page-row";
	row.dataset.page = i;
	row.title = `Page ${i + 1}`;
	row.draggable = true;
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
	ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
	ctx.fillStyle = colors.background;
	ctx.fillRect(0, 0, size.w, size.h);
	drawPattern(ctx, hw.doc.paper, { x: 0, y: 0, w: size.w, h: size.h }, colors, scale * 2);
	drawMargins(ctx, hw.doc.paper, colors, scale * 2);
	drawStrokes(ctx, page.strokes, colors.ink);
	const label = document.createElement("span");
	label.className = "tree-label";
	label.textContent = `Page ${i + 1}`;
	row.append(thumb, label);
	row.addEventListener("click", () => goToPage(i));
	row.addEventListener("contextmenu", (e) => openContextMenu(e, pageMenuItems(i)));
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

function pageMenuItems(i){
	const count = focusedPane?.hw?.doc.pages.length || 0;
	return [
		{ label: "Go to page", action: () => goToPage(i) },
		{ label: "Add page after", action: () => addPage(i) },
		{ label: "Clone page", action: () => clonePage(i) },
		null,
		{ label: "Move up", action: () => movePage(i, i - 1), disabled: i === 0 },
		{ label: "Move down", action: () => movePage(i, i + 1), disabled: i >= count - 1 },
		null,
		{ label: "Delete page", danger: true, action: () => deletePage(i), disabled: count < 2 },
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
	return true;
}

// the toolbar: the drawing tools in place of the text ones while a handwriting document is focused
function renderHandwritingToolbar(){
	const shown = handwritingFocused();
	document.body.classList.toggle("handwriting-focused", shown);
	const hw = shown ? focusedPane?.hw : null;
	const paged = Boolean(hw && isPaged(hw.doc.paper));
	document.body.classList.toggle("handwriting-paged", paged);
	const tool = handwritingState.tool;
	for ( const button of document.querySelectorAll("[data-hw-tool]") ) {
		button.setAttribute("aria-pressed", String(button.dataset.hwTool === tool));
	}
	const penTool = tool === "eraser" ? null : tool;
	const color = penTool ? handwritingState.colors[penTool] : null;
	const swatch = document.getElementById("tb-hw-color-swatch");
	if ( swatch ) {
		swatch.classList.toggle("ink", color === "ink");
		color && color !== "ink" ? swatch.style.setProperty("--swatch", color) : swatch.style.removeProperty("--swatch");
		swatch.classList.toggle("highlight", penTool === "highlighter");
	}
	for ( const option of document.querySelectorAll("[data-hw-color]") ) {
		option.setAttribute("aria-selected", String(option.dataset.hwColor === color));
	}
	const width = penTool ? handwritingState.widths[penTool] : null;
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
	const zoom = document.getElementById("tb-hw-zoom");
	if ( zoom ) { zoom.textContent = `${Math.round((hw?.zoom ?? 1) * 100)}%` }
	for ( const pane of panes ) { pane.hw?.surface.classList.toggle("erasing", tool === "eraser") }
	renderPaperMenu(hw);
	if ( paged ) {
		const single = handwritingPageView() === "single";
		const index = currentPageIndex(hw);
		document.getElementById("tb-hw-prev").disabled = index <= 0;
		document.getElementById("tb-hw-next").disabled = index >= hw.doc.pages.length - 1;
		document.getElementById("tb-hw-page-label").textContent = `${index + 1} / ${hw.doc.pages.length}`;
		document.getElementById("tb-hw-page-label").title = single ? "One page at a time (Settings > Handwriting)" : "Pages stacked (Settings > Handwriting)";
	}
	syncPagesLabels();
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
	const sizes = menu.querySelector(".hw-paper-sizes");
	sizes.hidden = !isPaged(paper);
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
	menu.querySelector(".hw-margin-swatches").hidden = paper.margin === "none";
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
		button.addEventListener("click", () => setHandwritingTool(button.dataset.hwTool));
	}
	document.getElementById("tb-hw-color-custom")?.addEventListener("input", (e) => setHandwritingColor(e.target.value));
	for ( const option of bar.querySelectorAll("[data-hw-width]") ) {
		option.addEventListener("click", () => {
			setHandwritingWidth(option.dataset.hwWidth);
			close(option.closest(".block-select"));
		});
	}
	document.getElementById("tb-hw-undo")?.addEventListener("click", () => undoHandwriting());
	document.getElementById("tb-hw-redo")?.addEventListener("click", () => redoHandwriting());
	document.getElementById("tb-hw-prev")?.addEventListener("click", () => focusedPane?.hw && goToPage(currentPageIndex(focusedPane.hw) - 1));
	document.getElementById("tb-hw-next")?.addEventListener("click", () => focusedPane?.hw && goToPage(currentPageIndex(focusedPane.hw) + 1));
	document.getElementById("tb-hw-add-page")?.addEventListener("click", () => focusedPane?.hw && addPage(currentPageIndex(focusedPane.hw)));
	document.getElementById("tb-hw-zoom")?.addEventListener("click", () => zoomHandwriting(focusedPane, 1));
	// the highlighter's own colors next to the pens' ones
	const grid = document.getElementById("tb-hw-swatches");
	if ( grid && !grid.children.length ) {
		for ( const color of [...handwritingColors, ...handwritingHighlights] ) {
			const option = document.createElement("button");
			option.setAttribute("role", "option");
			option.className = "hw-swatch" + (color === "ink" ? " ink" : "") + (handwritingHighlights.includes(color) ? " highlight" : "");
			option.dataset.hwColor = color;
			option.title = color === "ink" ? "Ink (shows on the paper)" : color;
			option.setAttribute("aria-label", option.title);
			if ( color !== "ink" ) { option.style.setProperty("--swatch", color) }
			option.addEventListener("click", () => {
				setHandwritingColor(color);
				close(option.closest(".block-select"));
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
				<div class="hw-chips">${radio("data-hw-orientation", "portrait", "Portrait")}${radio("data-hw-orientation", "landscape", "Landscape")}</div>
				<div class="hw-menu-title muted small">Margins</div>
				<div class="hw-chips hw-margin-chips">${Object.entries(handwritingMargins).map(([key, [label]]) => radio("data-hw-margin", key, label)).join("")}</div>
				<div class="hw-paper-swatches hw-margin-swatches" aria-label="Margin color">${marginSwatchesHtml("#e57373", "tb-hw-margin")}</div>
			</div>`;
		paperMenu.querySelectorAll("[data-hw-pattern]").forEach(b => b.addEventListener("click", () => changePaper({ pattern: b.dataset.hwPattern })));
		paperMenu.querySelectorAll("[data-hw-size]").forEach(b => b.addEventListener("click", () => changePaper({ size: b.dataset.hwSize })));
		paperMenu.querySelectorAll("[data-hw-orientation]").forEach(b => b.addEventListener("click", () => changePaper({ orientation: b.dataset.hwOrientation })));
		paperMenu.querySelectorAll("[data-hw-margin]").forEach(b => b.addEventListener("click", () => changePaper({ margin: b.dataset.hwMargin })));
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
	</div>`;
}

function sensitivityLabel(value){
	if ( value === 0 ) { return "Normal" }
	return value > 0 ? `Light touch +${value}` : `Firm touch ${value}`;
}

function initHandwritingSettings(){
	document.querySelectorAll('input[name="setting-hw-page-view"]').forEach(input => input.addEventListener("change", (e) => setHandwritingPageView(e.target.value)));
	document.querySelectorAll('input[name="setting-hw-wheel"]').forEach(input => input.addEventListener("change", (e) => setHandwritingWheelMode(e.target.value)));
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
	const sample = { t: "pencil", c: "ink", w: 4, p: [] };
	const steps = 40;
	for ( let i = 0; i <= steps; i++ ) {
		const raw = 0.05 + 0.95 * i / steps;
		sample.p.push([16 + (width - 32) * i / steps, 20, calibratePressure(raw)]);
	}
	drawStroke(ctx, sample, ink);
	if ( tried?.length ) {
		drawStroke(ctx, { t: "pencil", c: "ink", w: 4, p: tried.map(p => [p.x, p.y, p.raw === null ? 0.5 : calibratePressure(p.raw)]) }, ink);
	}
}

setupHandwritingToolbar();
document.getElementById("new-handwriting-btn")?.addEventListener("click", () => createNewHandwritingDocument());
document.getElementById("file-tree-new-handwriting")?.addEventListener("click", () => createNewHandwritingDocument());
// the theme's ink and paper change with the theme
const redrawAllHandwriting = () => {
	panes.forEach(pane => { if ( pane.hw ) { drawHandwriting(pane) } });
	handwritingPagesSignature = null;
	if ( typeof scheduleToc !== "undefined" ) { scheduleToc() }
};
new MutationObserver(redrawAllHandwriting).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", redrawAllHandwriting);
// handwriting documents already opened before this file loaded (restored tabs)
panes.forEach(pane => { if ( isHandwritingTab(tabById(pane.tabId)) && !tabIsLocked(tabById(pane.tabId)) ) { renderHandwriting(pane) } });
renderHandwritingToolbar();
