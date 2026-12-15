/*
 * Vi mode for the editors, modeled on Neovim / VSCodeVim.
 * Loaded by script.js (applyViMode) only when "Vi mode" is on in Settings; WriteVi.enable()/disable() toggle it later.
 *
 *  - modes: NORMAL, INSERT, VISUAL, V-LINE, REPLACE, and a command line for : / ?
 *  - h j k l (and the arrows) move like the arrow keys in the browser (Selection.modify), so j/k follow wrapped lines;
 *    with "Word-wrap navigation" off in Settings j/k go through the lines of the text, like Vim
 *  - everything else works on a plain-text model of the editor (textModel): blocks and <br> are "\n",
 *    and indexes into that text are mapped back to DOM positions
 *  - edits go through document.execCommand, so they stay on the browser's undo stack (u / Ctrl+r)
 *  - one mode for all the split editors; the mode is shown top right, colored by mode
 *  - a .vi-editable element outside of the editors (the Script wizard's code, scripting.js) gets vi too: its mode and
 *    cursor show over it, q doesn't close it, and its ex commands go to it first as a cancelable "vi-command" event
 */
(() => {
if ( window.WriteVi ) { return }

const modeLabels = {normal: "NORMAL", insert: "INSERT", visual: "VISUAL", vline: "V-LINE", replace: "REPLACE", command: "COMMAND", tree: "TREE"};
const blockTags = new Set(["ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P", "PRE", "SECTION", "TABLE", "TBODY", "TD", "TH", "THEAD", "TR", "UL"]);
const operators = new Set(["d", "c", "y", ">", "<"]);
const caseOperators = {"g~": "toggle", "gu": "lower", "gU": "upper"};
// commands that change the text, remembered for "."
const changeCommands = new Set(["s", "i", "a", "I", "A", "o", "O", "R"]);
// on a rule (one character, like "-") these would type into it: it can only be deleted, or lines opened next to it
const ruleLockedCommands = new Set(["i", "a", "I", "A", "gi", "R", "s", "S", "C", "r", "~", "J", "gJ"]);
const ruleLockedMessage = "A rule (---) can't be edited: x or dd deletes it, o / O opens a line next to it";
const brackets = {"(": ")", "[": "]", "{": "}", "<": ">"};
const closingBrackets = {")": "(", "]": "[", "}": "{", ">": "<"};
const incomplete = Symbol("incomplete");
const unknown = Symbol("unknown");      // keys that aren't a command: reported in the message line
const textObjectKinds = new Set(["w", "W", "\"", "'", "`", "b", "(", ")", "[", "]", "B", "{", "}", "<", ">", "p"]);

let enabled = false;
let mode = "normal";
let pending = [];                       // keys of the command being typed in NORMAL / VISUAL
let register = {text: "", linewise: false, items: null}; // items: the lines' formats (linewise), see lineFormatsOf
let lastFind = null;                    // {key: "f", char} for ; and ,
let lastSearch = null;                  // {pattern, backward}
let searchHighlight = false;            // hlsearch: matches of lastSearch stay highlighted until :noh
let lastChange = null;                  // {count, keys, text, visual} for .
let recording = null;                  // the change being recorded while in INSERT
let replaying = false;
let visualAnchor = 0;                   // VISUAL: text indexes, both ends inclusive
let visualHead = 0;
let expectedSelection = null;           // the selection vi set itself, other changes come from the mouse
let applying = false;                   // an execCommand is running (vi's or the toolbar's), not typing
const nativeExecCommand = document.execCommand;
let composing = null;                   // IME composition started outside INSERT (phone keyboards)
let commandLine = null;                 // {input, editor, index, kind, visual}
let lastEditor = null;                  // the editor the mobile Esc button goes back to
let lastRange = null;                   // and its selection when it lost the focus
let treePending = [];                   // keys of a file tree command being typed (g, Ctrl+W)
const editorRanges = new WeakMap();     // each editor's selection, for going back to it with Ctrl+W h j k l
let escapeAt = -Infinity;               // when vi got an Esc in an editor
let normalEscapeAt = -Infinity;         // the last Esc in NORMAL with nothing pending: Esc Esc leaves focus mode
let pointerAt = -Infinity;              // the last click / tap: a focus change that comes after one is the user's
let altEscTyped = [];                  // the last keys of INSERT that may start the alternate Esc (Settings): {key, char, original, at}
let softKey = false;                    // the last key came from a phone keyboard: its character comes as beforeinput
let lineColumn = null;                  // {editor, index, column}: j / k by the lines of the text keep the column they started from

const ui = {};


// public API (script.js)
window.WriteVi = {
	enable(){
		if ( enabled ) { return }
		enabled = true;
		// Firefox and Safari fire beforeinput for execCommand: edits made by scripts (vi, the toolbar)
		// must not be blocked in NORMAL or read as keys
		document.execCommand = function(...args){
			applying = true;
			try {
				return nativeExecCommand.apply(this, args);
			} finally {
				applying = false;
			}
		};
		buildUi();
		document.addEventListener("keydown", onKeydown, true);
		document.addEventListener("keyup", onKeyup, true);
		document.addEventListener("pointerdown", onPointerDown, true);
		document.addEventListener("click", onTreeClick);
		document.addEventListener("beforeinput", onBeforeInput, true);
		document.addEventListener("compositionstart", onCompositionStart, true);
		document.addEventListener("compositionend", onCompositionEnd, true);
		document.addEventListener("selectionchange", onSelectionChange);
		document.addEventListener("focusin", onFocusIn);
		document.addEventListener("focusout", onFocusOut);
		document.addEventListener("scroll", renderCursor, true);
		document.addEventListener("scroll", onScroll, true);
		document.addEventListener("wheel", onUserScroll, {capture: true, passive: true});
		document.addEventListener("touchmove", onUserScroll, {capture: true, passive: true});
		document.addEventListener("pointerdown", onScrollbarPress, true);
		document.addEventListener("input", renderSearch, true);
		window.addEventListener("resize", onResize);
		// the editors change size without the window: a side panel opened, closed or resized
		layoutObserver.observe(document.getElementById("editor-grid") || document.body);
		setMode("normal");
		WriteVi.setEscButton(localStorage.getItem(viEscButtonKey) === "1");
	},
	disable(){
		if ( !enabled ) { return }
		closeCommandLine(false);
		document.removeEventListener("keydown", onKeydown, true);
		document.removeEventListener("keyup", onKeyup, true);
		document.removeEventListener("pointerdown", onPointerDown, true);
		document.removeEventListener("click", onTreeClick);
		document.removeEventListener("beforeinput", onBeforeInput, true);
		document.removeEventListener("compositionstart", onCompositionStart, true);
		document.removeEventListener("compositionend", onCompositionEnd, true);
		document.removeEventListener("selectionchange", onSelectionChange);
		document.removeEventListener("focusin", onFocusIn);
		document.removeEventListener("focusout", onFocusOut);
		document.removeEventListener("scroll", renderCursor, true);
		document.removeEventListener("scroll", onScroll, true);
		document.removeEventListener("wheel", onUserScroll, {capture: true, passive: true});
		document.removeEventListener("touchmove", onUserScroll, {capture: true, passive: true});
		document.removeEventListener("pointerdown", onScrollbarPress, true);
		document.removeEventListener("input", renderSearch, true);
		window.removeEventListener("resize", onResize);
		layoutObserver.disconnect();
		clearSearchHighlight();
		document.execCommand = nativeExecCommand;
		mode = "insert";
		setTypingAttributes(true);
		document.body.classList.remove("vi-enabled", "vi-block-caret", "vi-esc-enabled");
		ui.root?.remove();
		enabled = false;
	},
	relayout(){
		// the editors moved (a side panel docked on the other side, workspace.js): the cursor and the mode follow
		onResize();
	},
	setEscButton(show){
		document.body.classList.toggle("vi-esc-enabled", show);
	},
	selectLines(editor, anchor, head){
		// V-LINE from the line of anchor to the line of head ({node, offset}): a click on the line numbers (linenumbers.js)
		if ( !enabled ) { return false }
		closeCommandLine(false);
		const model = textModel(editor);
		visualAnchor = indexAt(model, anchor.node, anchor.offset) ?? 0;
		visualHead = indexAt(model, head.node, head.offset) ?? visualAnchor;
		setMode("vline");
		renderVisual(editor);
		return true;
	},
	trimHistory(){
		// the limit changed (Settings)
		saveHistory(loadHistory());
	},
	get mode(){ return mode },
};


// UI: mode indicator, block cursor, Esc button
function buildUi(){
	if ( ui.root ) {
		document.body.appendChild(ui.root);
		document.body.classList.add("vi-enabled");
		placeIndicator();
		return
	}
	const style = document.createElement("style");
	style.textContent = `
		/* fixed colors, like a statusline: theme accents can be the same hue for two modes */
		/* one block: [ Esc | MODE ], the Esc segment only on phones (Settings) */
		/* over the editors, under the rest of the UI (top bar 5, menus 10+, dropdowns and modals 20+) */
		.vi-bar { position: fixed; z-index: 4; display: flex; align-items: center; gap: .4rem; pointer-events: none; }
		.vi-mode { --vi-color: #2f7de1; display: flex; align-items: stretch; overflow: hidden; border-radius: calc(var(--radius, 10px) / 3); background: var(--vi-color); color: #fff; font: 700 .7rem/1.5 var(--font-mono, monospace);
			letter-spacing: .06em; box-shadow: 0 1px 4px rgba(0, 0, 0, .25); pointer-events: none; user-select: none; transition: background-color .12s; }
		.vi-mode[data-mode="insert"] { --vi-color: #1f9d48; }
		.vi-mode[data-mode="visual"] { --vi-color: #9b4fe0; }
		.vi-mode[data-mode="vline"] { --vi-color: #c2410c; }
		.vi-mode[data-mode="replace"] { --vi-color: #d03b3b; }
		.vi-mode[data-mode="command"] { --vi-color: #3a3a3a; pointer-events: auto; }
		.vi-mode[data-mode="tree"] { --vi-color: #0f766e; }
		.vi-mode-body { display: flex; align-items: center; gap: .4rem; padding: .15rem .55rem; }
		.vi-mode-keys:empty, .vi-mode-cmd { display: none; }
		.vi-mode-keys { font-weight: 400; opacity: .85; }
		.vi-mode[data-mode="command"] .vi-mode-cmd { display: flex; align-items: center; }
		.vi-mode-cmd input:focus, .vi-mode-cmd input:focus-visible { outline: none; box-shadow: none; border: 0; }
		.vi-mode-cmd input { all: unset; width: min(16rem, 60vw); padding-left: .15rem; color: inherit; caret-color: currentColor; font: 400 .8rem/1.5 var(--font-mono, monospace); }
		.vi-message { max-width: min(28rem, 55vw); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: .15rem .55rem; border-radius: calc(var(--radius, 10px) / 3);
			background: #3a3a3a; color: #fff; font: 400 .72rem/1.5 var(--font-mono, monospace); box-shadow: 0 1px 4px rgba(0, 0, 0, .25); }
		.vi-message[hidden] { display: none; }
		.vi-complete { position: fixed; z-index: 4; margin: 0; padding: .2rem 0; list-style: none; min-width: 12rem; max-width: min(28rem, 80vw); max-height: 50vh; overflow-y: auto;
			border-radius: calc(var(--radius, 10px) / 3); background: #3a3a3a; color: #fff; font: 400 .78rem/1.5 var(--font-mono, monospace); box-shadow: 0 2px 8px rgba(0, 0, 0, .3); }
		.vi-complete[hidden] { display: none; }
		.vi-complete li { padding: .1rem .6rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
		.vi-complete li:hover { background: rgba(255, 255, 255, .1); }
		.vi-complete li[aria-selected="true"] { background: #2f7de1; }
		.vi-complete li.vi-complete-empty { opacity: .65; cursor: default; background: none; }
		.vi-complete .vi-complete-hint { margin-left: 1rem; opacity: .6; font-size: .9em; }
		.vi-complete mark { background: none; color: inherit; font-weight: 700; text-decoration: underline; }
		.vi-message[data-type="error"] { background: #d03b3b; }
		.vi-message[data-type="warning"] { background: #b45309; }
		::highlight(vi-search) { background-color: rgba(245, 196, 0, .35); }
		::highlight(vi-search-current) { background-color: #f5c400; color: #000; }
		.vi-help { table-layout: fixed; }
		.vi-help td:first-child { width: 40%; }
		.vi-help kbd { white-space: nowrap; }
		.vi-cursor { position: fixed; z-index: 3; pointer-events: none; display: none; border-radius: 1px;
			background: color-mix(in srgb, var(--vi-color, #2f7de1) 55%, transparent); }
		.vi-esc { all: unset; display: none; min-height: 2rem; padding: 0 .6rem 0 .75rem; pointer-events: auto; cursor: pointer;
			border-right: 1px solid rgba(255, 255, 255, .45); color: inherit; font: 700 .75rem/1 var(--font-mono, monospace); letter-spacing: .04em; }
		.vi-esc:active { background: rgba(0, 0, 0, .18); }
		.vi-esc:focus-visible { outline: 2px solid #fff; outline-offset: -3px; }
		@media (pointer: coarse) {
			.vi-esc-enabled .vi-esc { display: flex; align-items: center; }
		}
		.vi-block-caret #editor-grid .editor, .vi-block-caret .vi-editable { caret-color: transparent; }
		/* over the window of a .vi-editable (scripting.js's windows stack up from 31) */
		.vi-in-window :is(.vi-bar, .vi-complete, .vi-cursor) { z-index: 100000; }
		/* focus mode: only the command line shows, and the phone Esc in gray */
		.focus-mode .vi-mode:not([data-mode="command"]) { background: none; box-shadow: none; }
		.focus-mode .vi-mode:not([data-mode="command"]) .vi-mode-body { display: none; }
		.focus-mode .vi-mode:not([data-mode="command"]) .vi-esc { border-right: 0; color: var(--muted, #888); opacity: .6; }
	`;
	ui.root = document.createElement("div");
	ui.root.id = "vi-root";
	ui.indicator = document.createElement("div");
	ui.indicator.className = "vi-mode";
	ui.indicator.setAttribute("role", "group");
	ui.indicator.setAttribute("aria-label", "Vi mode");
	ui.indicator.innerHTML = `<span class="vi-mode-body"><span class="vi-mode-name" role="status"></span><span class="vi-mode-keys"></span><span class="vi-mode-cmd"><span class="vi-mode-prefix"></span><input type="text" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Vi command"></span></span>`;
	ui.cursor = document.createElement("div");
	ui.cursor.className = "vi-cursor";
	ui.esc = document.createElement("button");
	ui.esc.className = "vi-esc";
	ui.esc.type = "button";
	ui.esc.textContent = "Esc";
	ui.esc.setAttribute("aria-label", "Escape (vi)");
	// keeps the focus (and the phone keyboard) in the editor: Chrome on Android still focuses a tapped
	// button when only pointerdown is cancelled, a cancelled touchstart stops the tap (and its click) entirely
	ui.esc.tabIndex = -1;
	ui.esc.addEventListener("touchstart", (e) => e.preventDefault(), {passive: false});
	ui.esc.addEventListener("touchend", (e) => {
		e.preventDefault();
		const touch = e.changedTouches[0];
		if ( touch && ui.esc.contains(document.elementFromPoint(touch.clientX, touch.clientY)) ) { pressEsc() }
	});
	ui.esc.addEventListener("mousedown", (e) => e.preventDefault());
	ui.esc.addEventListener("click", pressEsc);
	const input = ui.indicator.querySelector("input");
	input.addEventListener("keydown", onCommandLineKeydown);
	input.addEventListener("input", updateCompletions);
	ui.completions = document.createElement("ul");
	ui.completions.className = "vi-complete";
	ui.completions.setAttribute("role", "listbox");
	ui.completions.hidden = true;
	// keeps the focus in the command line, a blur would close it
	ui.completions.addEventListener("mousedown", (e) => e.preventDefault());
	ui.completions.addEventListener("click", onCompletionClick);
	input.addEventListener("blur", () => { if ( commandLine ) { closeCommandLine(false) } });
	ui.bar = document.createElement("div");
	ui.bar.className = "vi-bar";
	ui.message = document.createElement("span");
	ui.message.className = "vi-message";
	ui.message.hidden = true;
	ui.message.setAttribute("role", "status");
	ui.indicator.prepend(ui.esc);
	ui.bar.append(ui.message, ui.indicator);
	ui.root.append(style, ui.bar, ui.completions, ui.cursor);
	document.body.appendChild(ui.root);
	document.body.classList.add("vi-enabled");
	placeIndicator();
}

function placeIndicator(){
	// in a .vi-editable: at its top right
	const editable = viEditable();
	document.body.classList.toggle("vi-in-window", Boolean(editable));
	if ( editable ) {
		const box = editable.getBoundingClientRect();
		ui.bar.style.top = `${Math.round(box.top + 4)}px`;
		ui.bar.style.right = `${Math.round(window.innerWidth - box.right + 18)}px`;
		return
	}
	// top right of the editors, under the editor headers of a split view and clear of the scrollbar
	const grid = document.getElementById("editor-grid").getBoundingClientRect();
	const head = document.querySelector("#editor-grid .pane-head");
	const headHeight = head?.offsetHeight ? head.getBoundingClientRect().height : 0;
	ui.bar.style.top = `${Math.round(grid.top + headHeight + 6)}px`;
	ui.bar.style.right = `${Math.round(window.innerWidth - grid.right + 20)}px`;
}

function undoScriptChangeIn(editor){
	return typeof undoScriptChange === "function" && undoScriptChange(editor);
}

function redoScriptChangeIn(editor){
	return typeof redoScriptChange === "function" && redoScriptChange(editor);
}

function viEditable(){
	// the .vi-editable vi is in, also while its command line has the focus
	const editor = commandLine?.editor ?? focusedEditor();
	return editor?.classList.contains("vi-editable") ? editor : null;
}

function onResize(){
	if ( !enabled ) { return }
	placeIndicator();
	renderCursor();
}
const layoutObserver = new ResizeObserver(onResize);

function setMode(next){
	const wasInsert = mode === "insert" || mode === "replace";
	mode = next;
	if ( mode !== "command" ) { pending = [] }
	altEscTyped = [];
	const isInsert = mode === "insert" || mode === "replace";
	if ( isInsert !== wasInsert ) { setTypingAttributes(isInsert) }
	render();
}

function render(){
	if ( !ui.root ) { return }
	placeIndicator();
	const shown = inTree() ? "tree" : mode;
	ui.indicator.dataset.mode = shown;
	ui.indicator.querySelector(".vi-mode-name").textContent = modeLabels[shown];
	ui.indicator.querySelector(".vi-mode-keys").textContent = (inTree() ? treePending : pending).map(displayKey).join("");
	const color = getComputedStyle(ui.indicator).getPropertyValue("--vi-color");
	ui.root.style.setProperty("--vi-color", color);
	document.body.classList.toggle("vi-block-caret", mode !== "insert" && mode !== "replace");
	renderCursor();
	renderSearch();
}

function displayKey(key){
	return key.length === 1 ? key : `<${key.replace(/^<|>$/g, "")}>`;
}

function renderCursor(){
	// a block over the character under the cursor; the native caret is hidden outside INSERT
	if ( !ui.cursor ) { return }
	const editor = focusedEditor();
	if ( !editor || mode === "insert" || mode === "replace" || mode === "command" ) {
		ui.cursor.style.display = "none";
		return
	}
	const model = textModel(editor);
	const index = mode === "normal" ? caretIndex(model) : visualHead;
	if ( index === null ) {
		ui.cursor.style.display = "none";
		return
	}
	const rect = characterRect(model, index);
	// scrolled out of the editor: it would be drawn over the toolbar
	const view = (editor.closest(".pane-scroll") || (editor.classList.contains("vi-editable") ? editor : null))?.getBoundingClientRect();
	if ( !rect || (view && (rect.bottom <= view.top || rect.top >= view.bottom)) ) {
		ui.cursor.style.display = "none";
		return
	}
	Object.assign(ui.cursor.style, {
		display: "block",
		left: `${rect.left}px`,
		top: `${rect.top}px`,
		width: `${Math.max(rect.width, 2)}px`,
		height: `${rect.height}px`,
	});
}

function characterRect(model, index){
	const char = model.text[index];
	const start = positionAt(model, index);
	const range = document.createRange();
	range.setStart(start.node, start.offset);
	const fontSize = parseFloat(getComputedStyle(elementOf(start.node)).fontSize) || 16;
	const rule = ruleAt(model, index);
	if ( rule ) {
		// on a rule: at its start, as tall as it
		const box = rule.getBoundingClientRect();
		return box.height ? {left: box.left, top: box.top, width: fontSize * .6, height: box.height} : null;
	}
	if ( char !== undefined && char !== "\n" ) {
		const end = positionAt(model, index + 1);
		range.setEnd(end.node, end.offset);
		// a range across a line wrap has two rects: the character is in the last one
		const rects = [...range.getClientRects()].filter(r => r.width > 0);
		if ( rects.length ) { return rects[rects.length - 1] }
	}
	range.collapse(true);
	let rect = range.getClientRects()[0] || range.getBoundingClientRect();
	if ( !rect || (!rect.height && !rect.left && !rect.top) ) {
		// an empty line (<div><br></div>): the caret sits at the start of its block
		const block = elementOf(start.node);
		const box = block.getBoundingClientRect();
		const style = getComputedStyle(block);
		const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.4;
		return {left: box.left + parseFloat(style.paddingLeft || 0), top: box.top + parseFloat(style.paddingTop || 0), width: fontSize * .6, height: lineHeight};
	}
	return {left: rect.left, top: rect.top, width: fontSize * .6, height: rect.height};
}

function setTypingAttributes(typing){
	// phone keyboards compose words (and their keys can't be cancelled) unless the corrections are off
	for ( const editor of document.querySelectorAll("#editor-grid .editor") ) {
		if ( typing ) {
			if ( editor.dataset.viSpellcheck !== undefined ) {
				editor.spellcheck = editor.dataset.viSpellcheck === "true";
				delete editor.dataset.viSpellcheck;
			}
			editor.removeAttribute("autocorrect");
			editor.removeAttribute("autocapitalize");
		} else {
			if ( editor.dataset.viSpellcheck === undefined ) { editor.dataset.viSpellcheck = String(editor.spellcheck) }
			editor.spellcheck = false;
			editor.setAttribute("autocorrect", "off");
			editor.setAttribute("autocapitalize", "off");
		}
	}
}


// events
function editorOf(node){
	const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
	const editable = el?.closest(".vi-editable");
	if ( editable ) { return editable }
	const editor = el?.closest(".editor");
	return editor && editor.closest("#editor-grid") ? editor : null;
}

function focusedEditor(){
	return editorOf(document.activeElement);
}

function keyName(e){
	if ( ["Shift", "Control", "Alt", "Meta", "CapsLock", "AltGraph", "Dead", "Unidentified", "Process"].includes(e.key) ) { return null }
	if ( e.ctrlKey && !e.altKey ) {
		if ( e.key === "[" ) { return "Escape" }
		return e.key.length === 1 ? `<C-${e.key.toLowerCase()}>` : null;
	}
	return e.key;
}

const ctrlKeys = new Set(["<C-r>", "<C-d>", "<C-u>", "<C-w>"]);
const namedKeys = new Set(["Escape", "Enter", "Backspace", "Delete", "Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

function onKeydown(e){
	if ( closePopupsWithQ(e) ) { return }
	// the table of contents in the tree (toc.js) has keys of its own
	if ( !commandLine && e.target.closest?.("#file-tree") && !e.target.closest(".toc-body") ) { onTreeKeydown(e); return }
	const editor = editorOf(e.target);
	if ( !editor || commandLine ) { return }
	softKey = e.isComposing || e.keyCode === 229;
	if ( softKey ) { return }   // phone keyboard: comes as beforeinput
	const altKey = viAltEscKeyName(e);
	if ( altKey && takeAltEsc(altKey, editor) ) {
		e.preventDefault();
		e.stopPropagation();
		handleKey("Escape", editor);
		return
	}
	const key = keyName(e);
	if ( !key || e.metaKey ) { return }
	if ( key === "Escape" ) { escapeAt = performance.now() }
	if ( mode === "insert" || mode === "replace" ) {
		if ( key === "Escape" ) {
			e.preventDefault();
			e.stopPropagation();
			handleKey("Escape", editor);
		} else if ( mode === "replace" && key.length === 1 && !e.ctrlKey && !e.altKey ) {
			e.preventDefault();
			e.stopPropagation();
			rememberAltEsc(altKey, key, replaceChar(editor, key));
		} else {
			rememberAltEsc(altKey, key.length === 1 && !e.ctrlKey ? key : "", "");
		}
		return
	}
	// NORMAL / VISUAL: browser shortcuts that vi doesn't use pass through (Ctrl+S, Ctrl+\, Alt+...)
	// after Ctrl+W any key is its window command (Ctrl+W Ctrl+V splits)
	if ( e.altKey || (key.startsWith("<C-") && !ctrlKeys.has(key) && pending.at(-1) !== "<C-w>") ) { return }
	if ( key.length > 1 && !key.startsWith("<C-") && !namedKeys.has(key) ) { return }
	e.preventDefault();
	e.stopPropagation();
	handleKey(key, editor);
}

function closePopupsWithQ(e){
	// q closes every open pop-up (script.js), unless it is typed: in INSERT, in a field, after a pending key
	if ( e.key !== "q" || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || commandLine ) { return false }
	if ( typeof openPopups !== "function" || !openPopups().length ) { return false }
	const editor = editorOf(e.target);
	// a .vi-editable's window closes with :q
	if ( editor?.classList.contains("vi-editable") ) { return false }
	const typing = editor ? mode === "insert" || mode === "replace" || pending.length > 0
		: e.target.closest?.('input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=reset], [type=range], [type=color], [type=file]), textarea, select, [contenteditable]:not([contenteditable="false"])');
	if ( typing ) { return false }
	e.preventDefault();
	e.stopPropagation();
	closeAllPopups();
	render();
	return true
}

function onKeyup(e){
	if ( e.key === "Escape" && editorOf(e.target) && !commandLine ) {
		e.preventDefault();
		e.stopPropagation();
	}
}

function onPointerDown(e){
	// clicks in the editor don't move the focus away from it
	if ( !editorOf(e.target) ) { pointerAt = performance.now() }
}

function onBeforeInput(e){
	const editor = editorOf(e.target);
	if ( !editor || applying ) { return }
	if ( mode === "insert" || mode === "replace" ) {
		// a phone keyboard's key, one character at a time, may be the alternate Esc
		if ( softKey && e.inputType === "insertText" && e.data?.length === 1 && e.cancelable ) {
			const altKey = e.data === " " ? "<Space>" : e.data;
			if ( takeAltEsc(altKey, editor) ) {
				e.preventDefault();
				handleKey("Escape", editor);
				return
			}
			rememberAltEsc(altKey, e.data, "");
		}
		if ( recording && !replaying ) { recordInput(e) }
		return
	}
	// NORMAL / VISUAL: the text only changes through vi; formatting and the browser's undo stay usable
	if ( e.inputType.startsWith("format") || e.inputType.startsWith("history") ) { return }
	if ( e.inputType === "insertCompositionText" ) { return }   // can't be cancelled, see onCompositionEnd
	if ( e.cancelable ) { e.preventDefault() }
	// phone keyboards don't tell the key on keydown, they insert it
	if ( e.inputType === "insertText" && e.data ) {
		for ( const char of e.data ) { handleKey(char, editor) }
	} else if ( e.inputType === "insertParagraph" || e.inputType === "insertLineBreak" ) {
		handleKey("Enter", editor);
	} else if ( e.inputType === "deleteContentBackward" ) {
		handleKey("Backspace", editor);
	}
}

function onCompositionStart(e){
	const editor = editorOf(e.target);
	if ( !editor || mode === "insert" || mode === "replace" ) { return }
	composing = {editor, index: caretIndex(textModel(editor))};
}

function onCompositionEnd(e){
	if ( !composing ) { return }
	const {editor, index} = composing;
	composing = null;
	if ( !e.data || mode === "insert" || mode === "replace" ) { return }
	// a phone keyboard composed the key into the text: take it out again and run it
	const model = textModel(editor);
	const end = caretIndex(model);
	if ( end !== null && end > index ) {
		selectRange(model, index, end);
		exec("delete");
		setCaret(textModel(editor), index);
	}
	for ( const char of e.data.slice(-1) ) { handleKey(char, editor) }
}

function onSelectionChange(){
	const selection = window.getSelection();
	const editor = editorOf(selection.focusNode);
	if ( !editor || mode === "command" ) { renderCursor(); return }
	if ( isExpectedSelection(selection) ) { renderCursor(); return }
	// the mouse (or Ctrl+A) changed the selection
	if ( mode === "normal" && !selection.isCollapsed ) {
		const model = textModel(editor);
		visualAnchor = indexAt(model, selection.anchorNode, selection.anchorOffset);
		const focus = indexAt(model, selection.focusNode, selection.focusOffset);
		visualHead = focus > visualAnchor ? focus - 1 : focus;
		setMode("visual");
		return
	}
	if ( (mode === "visual" || mode === "vline") ) {
		const model = textModel(editor);
		if ( selection.isCollapsed ) {
			setMode("normal");
			return
		}
		visualAnchor = indexAt(model, selection.anchorNode, selection.anchorOffset);
		const focus = indexAt(model, selection.focusNode, selection.focusOffset);
		visualHead = focus > visualAnchor ? focus - 1 : focus;
	}
	renderCursor();
}

// the alternate Esc (Settings, script.js): one key, or keys typed one after another like jk
const altEscTimeout = 1000;   // ms between its keys, like Vim's timeoutlen

function rememberAltEsc(key, char, original){
	// a key of INSERT / REPLACE, char the character it typed ("" for none), over original in REPLACE
	const keys = viAltEscKeys();
	if ( keys.length < 2 || !key ) { altEscTyped = []; return }
	altEscTyped.push({key, char, original, at: performance.now()});
	altEscTyped = altEscTyped.slice(-(keys.length - 1));
}

function takeAltEsc(key, editor){
	// true when key ends the alternate Esc; the text its keys before typed is taken out again
	const keys = viAltEscKeys();
	if ( !keys.length ) { return false }
	// NORMAL / VISUAL: a single key that types nothing (Ctrl+Space), a typed one stays a vi command
	if ( mode !== "insert" && mode !== "replace" ) { return keys.length === 1 && key.length > 1 && keys[0] === key }
	const before = altEscTyped;
	if ( before.length !== keys.length - 1 || keys.at(-1) !== key || before.some((k, i) => k.key !== keys[i]) ) { return false }
	const times = [...before.map((k) => k.at), performance.now()];
	if ( times.some((at, i) => i && at - times[i - 1] > altEscTimeout) ) { return false }
	const typed = before.filter((k) => k.char);
	altEscTyped = [];
	if ( !typed.length ) { return true }
	const text = typed.map((k) => k.char).join("");
	const model = textModel(editor);
	const i = caretIndex(model);
	// the caret moved away from what was typed: it is only text
	if ( i === null || i < text.length || model.text.slice(i - text.length, i) !== text ) { return false }
	const original = typed.map((k) => k.original).join("");
	selectRange(model, i - text.length, i);
	original ? exec("insertText", original) : exec("delete");
	setCaret(textModel(editor), i - text.length);
	if ( recording ) { recording.text = (recording.text || "").slice(0, -text.length) }
	changed();
	return true
}

function pressEsc(){
	if ( commandLine ) { closeCommandLine(false); return }
	const editor = focusedEditor() || (lastEditor?.isConnected && lastEditor) || document.getElementById("editor");
	if ( !editor ) { return }
	if ( document.activeElement !== editor ) {
		// the focus got away anyway: back to the editor, with its cursor
		editor.focus({preventScroll: true});
		if ( lastRange && editor.contains(lastRange.startContainer) ) {
			const selection = window.getSelection();
			selection.removeAllRanges();
			selection.addRange(lastRange);
		}
	}
	handleKey("Escape", editor);
}

function onFocusIn(e){
	if ( editorOf(e.target) ) { lastEditor = editorOf(e.target) }
	// editors opened by splitting need the same typing attributes
	setTypingAttributes(mode === "insert" || mode === "replace");
	render();
}

function onFocusOut(e){
	const selection = window.getSelection();
	const editor = editorOf(e.target);
	if ( editor && selection.rangeCount ) {
		lastRange = selection.getRangeAt(0).cloneRange();
		editorRanges.set(editor, lastRange);
	}
	// Esc must only change the mode, but browser extensions (Vimium, Surfingkeys, ...) take the Esc key before
	// the page and blur the editor: the focus going nowhere, without a click, Tab or switching windows, is that Esc
	if ( editor && e.target === editor && !e.relatedTarget && !commandLine && performance.now() - pointerAt > 500 ) {
		const range = lastRange;
		const seenEscape = performance.now() - escapeAt < 1000;
		escapeAt = -Infinity;
		setTimeout(() => {
			if ( !enabled || !editor.isConnected || !document.hasFocus() ) { return }
			if ( document.activeElement && document.activeElement !== document.body ) { return }
			editor.focus({preventScroll: true});
			if ( range && editor.contains(range.startContainer) ) {
				const selection = window.getSelection();
				selection.removeAllRanges();
				selection.addRange(range);
			}
			if ( !seenEscape && (mode === "insert" || mode === "replace") ) { handleKey("Escape", editor) }
			renderCursor();
		});
	}
	// the focus may go to a toolbar button and come back, so only the cursor goes
	requestAnimationFrame(render);
}

function isExpectedSelection(selection){
	const e = expectedSelection;
	return e && selection.anchorNode === e.anchorNode && selection.anchorOffset === e.anchorOffset
		&& selection.focusNode === e.focusNode && selection.focusOffset === e.focusOffset;
}

function rememberSelection(){
	const s = window.getSelection();
	expectedSelection = {anchorNode: s.anchorNode, anchorOffset: s.anchorOffset, focusNode: s.focusNode, focusOffset: s.focusOffset};
}


// text model: the editor as plain text, block boundaries and <br> are "\n"; a rule (<hr>) is a line of one ruleChar,
// before it the DOM position before the <hr>, after it the one after (so dd, yy and p take it like any line); an image
// (<img>, images.js) is one imageChar on its line, the same way
const ruleChar = "\u2500";
const imageChar = "\ufffc";

// Scrolling and selection changes reuse the model. Drain pending records as well
// so synchronous edits in the same task cannot read an outdated model.
const textModels = new WeakMap();
function textModel(editor){
	let cached = textModels.get(editor);
	if ( !cached ) {
		cached = {model: null};
		cached.observer = new MutationObserver(() => { cached.model = null });
		cached.observer.observe(editor, {subtree: true, childList: true, characterData: true});
		textModels.set(editor, cached);
	}
	if ( cached.observer.takeRecords().length ) { cached.model = null }
	if ( cached.model ) { return cached.model }
	let text = "";
	const segments = [];   // {node, start, length, kind: "text" | "br" | "empty" | "rule" | "image"}
	let lineOpen = false;      // the current line has something on it
	let pendingBreak = false;  // a block ended: the next content starts a new line
	const emit = (node, kind, string) => {
		if ( pendingBreak ) {
			text += "\n";
			pendingBreak = false;
		}
		segments.push({node, start: text.length, length: string.length, kind});
		text += string;
		lineOpen = true;
	};
	const breakLine = () => {
		if ( lineOpen ) {
			pendingBreak = true;
			lineOpen = false;
		}
	};
	const walk = (parent) => {
		for ( const node of parent.childNodes ) {
			if ( node.nodeType === Node.TEXT_NODE ) {
				if ( !isLayoutWhitespace(node) ) { emit(node, "text", node.data) }
			} else if ( node.nodeType !== Node.ELEMENT_NODE ) {
				continue
			} else if ( node.tagName === "BR" ) {
				// a <br> at the end of a block only holds an empty line open, it doesn't add one
				emit(node, "br", isTrailing(node) ? "" : "\n");
			} else if ( node.tagName === "HR" ) {
				breakLine();
				emit(node, "rule", ruleChar);
				breakLine();
			} else if ( node.tagName === "IMG" ) {
				emit(node, "image", imageChar);
			} else if ( blockTags.has(node.tagName) ) {
				breakLine();
				const count = segments.length;
				walk(node);
				if ( segments.length === count && !["UL", "OL", "DL", "TABLE", "TBODY", "THEAD", "TR"].includes(node.tagName) ) {
					emit(node, "empty", "");
				}
				breakLine();
			} else {
				walk(node);
			}
		}
	};
	walk(editor);
	return cached.model = {editor, text, segments};
}

function isTrailing(node){
	let next = node.nextSibling;
	while ( next && next.nodeType === Node.TEXT_NODE && (next.data === "" || isLayoutWhitespace(next)) ) { next = next.nextSibling }
	if ( next ) { return next.nodeType === Node.ELEMENT_NODE && blockTags.has(next.tagName) }
	// the last thing in an inline element (<b>text<br></b>) trails if the element does
	const parent = node.parentNode;
	return parent.nodeType !== Node.ELEMENT_NODE || blockTags.has(parent.tagName) || parent.classList.contains("editor") || isTrailing(parent);
}

function isLayoutWhitespace(node){
	// indentation between blocks in imported HTML isn't text the user sees
	if ( node.data.trim() !== "" || !node.data.includes("\n") ) { return false }
	const isBlock = (n) => !n || (n.nodeType === Node.ELEMENT_NODE && blockTags.has(n.tagName));
	return isBlock(node.previousSibling) && isBlock(node.nextSibling);
}

function elementOf(node){
	return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
}

function positionAt(model, index){
	// the DOM position before the character at index
	index = Math.max(0, Math.min(index, model.text.length));
	let found = null;
	for ( const segment of model.segments ) {
		if ( segment.start > index ) { break }
		found = segment;
	}
	if ( !found ) { return {node: model.editor, offset: 0} }
	if ( found.kind === "text" ) {
		// Script buttons (and other noneditable inline elements) are indivisible: editing commands
		// must run beside them, never in their label, where Enter can clone their attributes.
		const atomic = found.node.parentElement.closest('[contenteditable="false"]');
		if ( atomic && model.editor.contains(atomic) ) {
			const after = index >= found.start + found.length;
			return {node: atomic.parentNode, offset: [...atomic.parentNode.childNodes].indexOf(atomic) + (after ? 1 : 0)};
		}
		return {node: found.node, offset: Math.min(index - found.start, found.length)}
	}
	if ( found.kind === "br" || found.kind === "rule" || found.kind === "image" ) {
		const parent = found.node.parentNode;
		// before the <br> is the end of its line, after it the start of the next one; the rule is between the two
		return {node: parent, offset: [...parent.childNodes].indexOf(found.node) + (index > found.start ? 1 : 0)};
	}
	return {node: found.node, offset: 0};
}

function indexAt(model, node, offset){
	if ( !node || !model.editor.contains(node) ) { return null }
	// Safari may keep a selection's offset past the end of its node for a moment after the document changed
	offset = Math.min(offset, node.nodeType === Node.ELEMENT_NODE ? node.childNodes.length : node.length);
	if ( node.nodeType === Node.TEXT_NODE ) {
		const segment = model.segments.find(s => s.node === node);
		if ( segment ) { return segment.start + offset }
	}
	const point = document.createRange();
	point.setStart(node, offset);
	let index = 0;
	for ( const segment of model.segments ) {
		const [n, o] = segmentPoint(segment);
		const order = point.comparePoint(n, o);
		if ( order > 0 ) { break }
		if ( order === 0 ) { return segment.start }
		index = segment.start + segment.length;
	}
	return Math.min(index, model.text.length);
}

function segmentPoint(segment){
	if ( segment.kind === "br" || segment.kind === "rule" || segment.kind === "image" ) {
		const parent = segment.node.parentNode;
		return [parent, [...parent.childNodes].indexOf(segment.node)];
	}
	return [segment.node, 0];
}

function caretIndex(model){
	const selection = window.getSelection();
	if ( !selection.rangeCount ) { return null }
	return indexAt(model, selection.focusNode, selection.focusOffset);
}

function setCaret(model, index){
	const p = positionAt(model, index);
	window.getSelection().collapse(p.node, p.offset);
	rememberSelection();
}

function selectRange(model, from, to){
	const a = positionAt(model, from);
	const b = positionAt(model, to);
	window.getSelection().setBaseAndExtent(a.node, a.offset, b.node, b.offset);
	rememberSelection();
}

function lineStart(text, i){ return text.lastIndexOf("\n", i - 1) + 1 }
function lineEnd(text, i){
	const end = text.indexOf("\n", i);
	return end === -1 ? text.length : end;
}
function firstNonBlank(text, i){
	let j = lineStart(text, i);
	const end = lineEnd(text, i);
	while ( j < end && isBlank(text[j]) ) { j++ }
	return j;
}
function lastCharOfLine(text, i){ return Math.max(lineStart(text, i), lineEnd(text, i) - 1) }
function lineNumber(text, i){
	let n = 0;
	for ( let j = 0; j < i; j++ ) { if ( text[j] === "\n" ) { n++ } }
	return n;
}
function lineStartOfNumber(text, n){
	let i = 0;
	for ( let line = 0; line < n; line++ ) {
		const next = text.indexOf("\n", i);
		if ( next === -1 ) { break }
		i = next + 1;
	}
	return i;
}
function lineCount(text){ return text.split("\n").length }

function isBlank(c){ return c === " " || c === "\t" || c === "\u00a0" }
function isSpace(c){ return c === undefined || c === "\n" || isBlank(c) }
function charClass(c, bigWord){
	if ( isSpace(c) ) { return 0 }
	if ( bigWord ) { return 1 }
	return /[\p{L}\p{N}_]/u.test(c) ? 2 : 1;
}
function isEmptyLine(text, i){ return lineStart(text, i) === lineEnd(text, i) }


// edits: execCommand keeps them on the undo stack
function exec(command, value=null){
	// Chrome copies the computed style into merged lines: the hidden caret must not end up in the document
	const hidden = document.body.classList.contains("vi-block-caret");
	document.body.classList.remove("vi-block-caret");
	document.execCommand(command, false, value);
	if ( hidden ) { document.body.classList.add("vi-block-caret") }
}

function insertLines(lines, items=null){
	// with the yanked lines' formats (lineFormatsOf), a line with inline styles goes in as its HTML
	lines.forEach((line, i) => {
		if ( i ) { exec("insertParagraph") }
		if ( items?.[i]?.html ) { exec("insertHTML", items[i].html) } else if ( line ) { exec("insertText", line) }
	});
}

function deleteRange(model, from, to){
	if ( to <= from ) { return }
	selectRange(model, from, to);
	exec("delete");
}

function changed(){
	if ( typeof performAutoSave === "function" ) { performAutoSave() }
	if ( typeof handleWordCounter === "function" ) { handleWordCounter() }
}


// keys
function handleKey(key, editor){
	hideMessage();
	if ( mode === "insert" || mode === "replace" ) {
		if ( key === "Escape" ) { leaveInsert(editor) }
		return
	}
	if ( key === "Escape" && mode === "normal" && !pending.length && document.body.classList.contains("focus-mode") ) {
		if ( performance.now() - normalEscapeAt < 500 ) {
			normalEscapeAt = -Infinity;
			toggleFocusMode(false);
			render();
			return
		}
		normalEscapeAt = performance.now();
	} else {
		normalEscapeAt = -Infinity;
	}
	pending.push(key);
	let result;
	try {
		result = mode === "normal" ? runNormal(editor, pending) : runVisual(editor, pending);
	} catch ( err ) {
		if ( err !== incomplete ) {
			console.error("vi:", err);
			pending = [];
		}
		render();
		return
	}
	if ( result === unknown ) { showMessage(`Unknown command: ${pending.map(displayKey).join("")} (:help lists the commands)`, "error") }
	pending = [];
	if ( result?.change && !replaying ) {
		lastChange = {count: result.count, keys: result.keys, text: null, visual: result.visual};
		if ( mode === "insert" || mode === "replace" ) { recording = lastChange }
	}
	render();
}

function reader(keys){
	let p = 0;
	const reader = {
		next(){
			if ( p >= keys.length ) { throw incomplete }
			return keys[p++];
		},
		peek(){ return keys[p] },
		count(){
			let digits = "";
			while ( p < keys.length && /^[0-9]$/.test(keys[p]) && !(keys[p] === "0" && !digits) ) { digits += keys[p++] }
			if ( p >= keys.length && digits ) { throw incomplete }
			return digits ? parseInt(digits) : null;
		},
		get rest(){ return keys.slice(p) },
		get position(){ return p },
	};
	return reader;
}

function runNormal(editor, keys){
	const r = reader(keys);
	const count1 = r.count();
	const start = r.position;
	let key = r.next();
	const count = count1 || 1;
	const model = textModel(editor);
	const text = model.text;
	const i = caretIndex(model) ?? 0;
	const keysAfterCount = () => keys.slice(start);

	if ( key === "Escape" ) { return }
	if ( key === "g" ) {
		const second = r.next();
		key = "g" + second;
		if ( caseOperators[key] ) { return runOperator(editor, model, i, key, count1, r, keysAfterCount) }
	}
	if ( operators.has(key) ) { return runOperator(editor, model, i, key, count1, r, keysAfterCount) }
	// Space on a heading or a list item with nested items folds / unfolds it, elsewhere it moves like l
	if ( key === " " && toggleFoldAtCaret(editor) ) { return }

	const motion = parseMotion(key, r);
	if ( motion ) {
		moveCaret(editor, model, i, motion, count1);
		return
	}
	if ( ruleAt(model, i) && ruleLockedCommands.has(key) ) {
		if ( key === "r" ) { r.next() }
		showMessage(ruleLockedMessage);
		return
	}
	if ( ["f", "F", "t", "T"].includes(key) || (["]", "["].includes(key) && keys.at(-1) === "Escape") ) { return }   // f<Esc>, ]<Esc>

	switch ( key ) {
	// INSERT
	case "i": enterInsert(model, i); break;
	case "a": enterInsert(model, text[i] !== undefined && text[i] !== "\n" ? i + 1 : i); break;
	// with "Word-wrap navigation" on, I and A work on the wrapped line, like j and k
	case "I": enterInsert(model, wrapNavigation() ? wrappedLineStart(model, i) : firstNonBlank(text, i)); break;
	case "A": enterInsert(model, wrapNavigation() ? wrappedLineEnd(model, i) : lineEnd(text, i)); break;
	case "o": openLine(editor, model, i, false); break;
	case "O": openLine(editor, model, i, true); break;
	case "R": setMode("replace"); break;
	case "s": {
		const end = Math.min(i + count, lineEnd(text, i));
		yank(text.slice(i, end), false);
		deleteRange(model, i, end);
		enterInsert(textModel(editor), i);
		changed();
		break;
	}
	case "S": return runOperator(editor, model, i, "c", count1, reader(["c"]), () => keysAfterCount(), true);
	case "C": return runOperator(editor, model, i, "c", count1, reader(["$"]), keysAfterCount);
	case "D": return runOperator(editor, model, i, "d", count1, reader(["$"]), keysAfterCount);
	case "Y": return runOperator(editor, model, i, "y", count1, reader(["$"]), keysAfterCount);
	// changes
	case "x":
	case "Delete": {
		// a caret after the line's last character (a click there) is on that character, as in vim
		const from = i === lineEnd(text, i) && i > lineStart(text, i) ? i - 1 : i;
		const end = Math.min(from + count, lineEnd(text, from));
		if ( end <= from ) { return }
		yank(text.slice(from, end), false);
		deleteRange(model, from, end);
		clampCaret(editor);
		changed();
		return {change: true, count: count1, keys: ["x"]};
	}
	case "X": {
		const from = Math.max(lineStart(text, i), i - count);
		if ( from >= i ) { return }
		yank(text.slice(from, i), false);
		deleteRange(model, from, i);
		changed();
		return {change: true, count: count1, keys: ["X"]};
	}
	case "r": {
		const char = r.next();
		if ( char === "Escape" ) { return }
		const end = i + count;
		if ( end > lineEnd(text, i) ) { return }
		selectRange(model, i, end);
		if ( char === "Enter" ) { exec("insertParagraph") } else if ( char.length === 1 ) { exec("insertText", char.repeat(count)) }
		setCaret(textModel(editor), char === "Enter" ? i + 1 : end - 1);
		changed();
		return {change: true, count: count1, keys: ["r", char]};
	}
	case "~": {
		const end = Math.min(i + count, lineEnd(text, i));
		if ( end <= i ) { return }
		replacePerLine(editor, i, end, toggleCase);
		setCaret(textModel(editor), Math.min(end, lastCharOfLine(textModel(editor).text, i)));
		changed();
		return {change: true, count: count1, keys: ["~"]};
	}
	case "J": joinLines(editor, model, i, Math.max(count, 2)); changed(); return {change: true, count: count1, keys: ["J"]};
	case "p":
	case "P": put(editor, model, i, key === "P", count); changed(); return {change: true, count: count1, keys: [key]};
	// a script's changes to the document are undone and redone apart from the browser's (scripting.js)
	case "u": for ( let n = 0; n < count; n++ ) { if ( !undoScriptChangeIn(editor) ) { exec("undo") } } clampCaret(editor); changed(); return;
	case "<C-r>": for ( let n = 0; n < count; n++ ) { if ( !redoScriptChangeIn(editor) ) { exec("redo") } } changed(); return;
	case ".": repeatLastChange(editor, count1); return;
	case "Tab": {
		// checks / unchecks the checklist item of the cursor's line, like Ctrl+Enter (checklist.js)
		const item = selectedListItems(editor).find(isTaskItem);
		if ( !item ) { return }
		setTaskItemsChecked([item], !isChecked(item));
		return {change: true, count: null, keys: ["Tab"]};
	}
	// VISUAL
	case "v":
	case "V":
		visualAnchor = visualHead = i;
		setMode(key === "v" ? "visual" : "vline");
		renderVisual(editor);
		return;
	// command line, search
	case ":": openCommandLine(editor, ":", count1 ? `.,.+${count1 - 1}` : ""); return;
	case "/":
	case "?": openCommandLine(editor, key); return;
	case "n":
	case "N":
		if ( !lastSearch ) { showMessage("E35: No previous regular expression", "error"); return }
		searchMove(editor, model, i, lastSearch.pattern, lastSearch.backward !== (key === "N"), count);
		return;
	case "*":
	case "#": {
		const [from, to] = wordObject(text, i, false, false);
		const word = text.slice(from, to).trim();
		if ( !word ) { return }
		lastSearch = {pattern: `\\b${escapeRegExp(word)}\\b`, backward: key === "#"};
		searchMove(editor, model, i, lastSearch.pattern, lastSearch.backward, count);
		return;
	}
	// scrolling
	case "<C-d>":
	case "<C-u>": {
		const lines = Math.max(1, Math.floor(editor.closest(".pane-scroll").clientHeight / 2 / lineHeightOf(editor)));
		const selection = window.getSelection();
		for ( let n = 0; n < lines; n++ ) { selection.modify("move", key === "<C-d>" ? "forward" : "backward", "line") }
		rememberSelection();
		scrollCaret(editor, "center");
		return;
	}
	case "z": {
		const where = r.next();
		scrollCaret(editor, {z: "center", t: "start", b: "end", Enter: "start", ".": "center", "-": "end"}[where] || "center");
		return;
	}
	case "gi": enterInsert(model, i); return;
	// windows (editors side by side) and tabs
	case "<C-w>": {
		const command = r.next().replace(/^<C-(.)>$/, "$1");
		const directions = {h: "left", j: "down", k: "up", l: "right", ArrowLeft: "left", ArrowDown: "down", ArrowUp: "up", ArrowRight: "right"};
		if ( command === "Escape" ) { return }
		if ( directions[command] ) { focusEditorTowards(editor, directions[command], count) }
		else if ( command === "w" || command === "W" ) { focusNextEditor(editor, command === "w" ? count : -count) }
		else if ( ["s", "S", "v"].includes(command) ) { splitEditor() }
		else if ( command === "q" || command === "c" ) { closeEditorWindow(editor) }
		else { return unknown }
		return;
	}
	case "gt":
	case "gT": goToTab(key === "gT" ? -count : count1 ? count1 : 1, key === "gt" && count1 > 0); return;
	case "gJ": joinLines(editor, model, i, Math.max(count, 2), false); changed(); return {change: true, count: count1, keys: ["g", "J"]};
	default: return unknown;
	}
	if ( changeCommands.has(key) ) { return {change: true, count: count1, keys: keysAfterCount()} }
}

function toggleFoldAtCaret(editor){
	// folds / unfolds the heading or list item the cursor is on (folding.js); false when it doesn't fold
	if ( typeof toggleHeadingFold !== "function" ) { return false }
	const line = caretLine(editor)?.line;
	if ( document.body.classList.contains("heading-folding") && isFoldableHeading(line) ) {
		toggleHeadingFold(line);
		return true;
	}
	const li = caretItem(editor)?.li;
	if ( document.body.classList.contains("list-folding") && isFoldableItem(li) ) {
		toggleListFold(li);
		return true;
	}
	return false;
}

function runOperator(editor, model, i, op, count1, r, keysAfterCount, wholeLine=false){
	const text = model.text;
	const count2 = r.count();
	const count = (count1 || 1) * (count2 || 1);
	let from, to, linewise = false;
	let key = wholeLine ? op : r.next();
	if ( key === "Escape" ) { return }
	if ( key === "g" && op.startsWith("g") ) {
		key = "g" + r.next();
	}
	if ( op === "d" && key === "c" ) {
		// dc: the list item of the cursor's line with its nested items (bulleted, numbered, checklists)
		const range = listItemLines(model, i);
		if ( !range ) { showMessage("dc deletes a list item with its nested items: the cursor isn't on one"); return }
		yank(text.slice(range[0], range[1]), true, model, range[0]);
		deleteListItem(editor, model, range);
		changed();
		return {change: true, count: count1, keys: keysAfterCount()};
	}
	if ( key === op || key === op.slice(-1) || (op.startsWith("g") && key === op) ) {
		// dd, cc, yy, >>, <<, g~~, guu, gUU: count lines from here
		from = lineStart(text, i);
		const last = lineStartOfNumber(text, lineNumber(text, i) + count - 1);
		to = lineEnd(text, last);
		linewise = true;
	} else if ( key === "i" || key === "a" ) {
		const kind = r.next();
		if ( kind === "Escape" ) { return }
		if ( !textObjectKinds.has(kind) ) { return unknown }
		const object = textObject(text, i, key === "a", kind);
		if ( !object ) { return }
		[from, to] = object;
	} else {
		const motion = parseMotion(key, r);
		if ( !motion ) { return motion === null && !["f", "F", "t", "T"].includes(key) ? unknown : undefined }
		const target = evalMotion(editor, model, i, motion, count2 || count1 ? count : null, true);
		if ( target === null ) { return }
		linewise = target.linewise;
		if ( linewise ) {
			from = lineStart(text, Math.min(i, target.index));
			to = lineEnd(text, Math.max(i, target.index));
		} else {
			from = Math.min(i, target.index);
			to = Math.max(i, target.index) + (target.inclusive ? 1 : 0);
			to = Math.min(to, text.length);
			// dw on the last word of a line stops at the line end, cw works like ce
			if ( motion.key === "w" || motion.key === "W" ) {
				if ( op === "c" && !isSpace(text[i]) ) {
					const end = evalMotion(editor, model, i, {key: motion.key === "w" ? "e" : "E"}, count, true);
					to = end.index + 1;
				} else if ( to > lineEnd(text, i) && i < lineEnd(text, i) ) {
					to = lineEnd(text, i);
				}
			}
		}
	}
	if ( ruleAt(model, i) && (op === "c" || caseOperators[op]) ) {
		showMessage(ruleLockedMessage);
		return
	}
	if ( op === "d" && !linewise && ruleAt(model, i) ) {
		// dw, d$, ... on a rule: the rule goes, like x (the motion would take the line under it too)
		from = i;
		to = i + 1;
		linewise = true;
	}
	applyOperator(editor, model, op, from, to, linewise, i);
	const change = op !== "y";
	return change ? {change: true, count: count1, keys: keysAfterCount()} : undefined;
}

function listItemLines(model, i){
	// [from, to] of the lines of the item on the line of i and of its nested items, null when the line isn't an item
	const text = model.text;
	const start = lineStart(text, i);
	const first = model.segments.find(s => s.start >= start && s.start <= lineEnd(text, i));
	const li = first && elementOf(first.node)?.closest("li");
	if ( !li || !model.editor.contains(li) ) { return null }
	const unit = [li, ...nestedListsOf(li)];
	const last = model.segments.findLast(s => unit.some(el => el.contains(s.node)));
	return [start, lineEnd(text, Math.max(start, last?.start ?? start))];
}

function deleteListItem(editor, model, [from, to]){
	// the item and the lists nested under it go as elements, so the items around them keep their nesting: the browser's
	// delete would merge what is left. Out of its undo stack, so on the one of the scripts' changes, undone by u (scripting.js)
	const li = elementOf(model.segments.find(s => s.start >= from).node).closest("li");
	const unit = listItemUnit(li);
	// all of its list: the list goes too
	while ( isListElement(unit[0].parentElement) && unit[0].parentElement !== editor
		&& !unit[0].previousElementSibling && !unit.at(-1).nextElementSibling ) {
		unit.splice(0, unit.length, unit[0].parentElement);
	}
	const before = editor.innerHTML;
	const beforeKey = typeof scriptHistoryKey === "function" ? scriptHistoryKey(editor) : before;
	unit.forEach(el => el.remove());
	if ( !editor.firstChild ) { editor.append(Object.assign(document.createElement("div"), {innerHTML: "<br>"})) }
	const after = textModel(editor);
	setCaret(after, firstNonBlank(after.text, lineStart(after.text, Math.min(from, after.text.length))));
	if ( typeof rememberScriptChange === "function" ) {
		rememberScriptChange(editor, {before, beforeKey, after: editor.innerHTML, afterKey: scriptHistoryKey(editor), activator: -1});
	}
	editor.dispatchEvent(new Event("input", {bubbles: true}));
}

function applyOperator(editor, model, op, from, to, linewise, cursor){
	const text = model.text;
	switch ( op ) {
	case "y":
		yank(text.slice(from, to), linewise, model, from);
		// the cursor goes to the start of what was yanked, yy and yj leave it where it is
		setCaret(model, linewise && lineStart(text, cursor) === from ? cursor : from);
		flashRange(model, from, to);
		return;
	case "d":
		yank(text.slice(from, to), linewise, model, from);
		if ( linewise ) {
			deleteLines(editor, model, from, to);
		} else {
			deleteRange(model, from, to);
			clampCaret(editor);
		}
		changed();
		return;
	case "c":
		yank(text.slice(from, to), linewise, model, from);
		if ( linewise ) {
			// keeps the line (and its indent), only its text goes
			const start = firstNonBlank(text, from);
			deleteRange(model, start, to);
			enterInsert(textModel(editor), start);
		} else {
			deleteRange(model, from, to);
			enterInsert(textModel(editor), from);
		}
		changed();
		return;
	case ">":
	case "<":
		indentLines(editor, model, from, to, op === ">");
		changed();
		return;
	default:
		if ( caseOperators[op] ) {
			replacePerLine(editor, from, to, {toggle: toggleCase, lower: (s) => s.toLowerCase(), upper: (s) => s.toUpperCase()}[caseOperators[op]]);
			setCaret(textModel(editor), from);
			changed();
		}
	}
}

function deleteLines(editor, model, from, to){
	const text = model.text;
	const rules = [];
	for ( let s = from; s <= to; s = lineEnd(text, s) + 1 ) {
		rules.push(ruleAt(model, s));
		if ( lineEnd(text, s) >= text.length ) { break }
	}
	const above = from > 0 ? ruleAt(model, lineStart(text, from - 1)) : null;
	const below = to < text.length ? ruleAt(model, to + 1) : null;
	if ( rules.every(Boolean) ) {
		// only rules: they go, the lines around them stay as they are
		const range = document.createRange();
		range.setStartBefore(rules[0]);
		range.setEndAfter(rules.at(-1));
		const selection = window.getSelection();
		selection.removeAllRanges();
		selection.addRange(range);
		exec("delete");
		const after = textModel(editor);
		setCaret(after, from < after.text.length ? firstNonBlank(after.text, from) : firstNonBlank(after.text, Math.max(0, from - 1)));
	} else if ( !above && from === 0 && below ) {
		// the first lines, over a rule: their text goes (a delete up to the rule takes it too), then their emptied line
		deleteRange(model, 0, to);
		const left = below.previousSibling;
		if ( left?.nodeType === Node.ELEMENT_NODE && !left.previousSibling && left.textContent === "" && !left.querySelector(":not(br)") ) { left.remove() }
		setCaret(textModel(editor), 0);
	} else if ( above && to < text.length ) {
		// under a rule: whole lines of the editor go with removeLinesAfterRule (script.js), as a delete next to a rule
		// merges the line after them into their place; else from its start to the next line's, so the rule stays
		const last = topBlock(editor, positionAt(model, to).node);
		if ( above.parentNode === editor && last && last !== topBlock(editor, positionAt(model, to + 1).node) ) {
			removeLinesAfterRule(above, last);
		} else {
			deleteRange(model, from, to + 1);
		}
		const after = textModel(editor);
		setCaret(after, firstNonBlank(after.text, Math.min(from, after.text.length)));
	} else if ( above ) {
		// the last lines, under a rule: their blocks go, the rule stays
		const start = positionAt(model, from);
		const range = document.createRange();
		range.setStartAfter(above);
		range.setEnd(editor, editor.childNodes.length);
		if ( above.parentNode !== editor ) { range.setStart(start.node, start.offset) }
		const selection = window.getSelection();
		selection.removeAllRanges();
		selection.addRange(range);
		exec("delete");
		// the browser keeps an empty line after the rule
		const left = above.nextSibling;
		if ( left?.nodeType === Node.ELEMENT_NODE && !left.nextSibling && left.textContent === "" && !left.querySelector(":not(br)") ) { left.remove() }
		const after = textModel(editor);
		setCaret(after, lineStart(after.text, after.text.length));
	} else if ( from > 0 ) {
		// from the end of the line above, so the line above keeps its block (a heading stays a heading)
		deleteRange(model, from - 1, to);
		const after = textModel(editor);
		setCaret(after, from < after.text.length ? firstNonBlank(after.text, from) : firstNonBlank(after.text, Math.max(0, from - 1)));
	} else if ( to < text.length ) {
		// the line below merges into the first line's block: it gets its own block back (a heading isn't left)
		const block = lineListItem(model, to + 1) ? null : lineBlockTag(model, to + 1);
		deleteRange(model, from, to + 1);
		const after = textModel(editor);
		if ( block && !lineListItem(after, 0) && lineBlockTag(after, 0) !== block ) {
			setCaret(after, 0);
			exec("formatBlock", block.toLowerCase());
		}
		setCaret(textModel(editor), firstNonBlank(textModel(editor).text, 0));
	} else {
		deleteRange(model, from, to);
		setCaret(textModel(editor), 0);
	}
}

function indentLines(editor, model, from, to, indent){
	const text = model.text;
	const starts = [];
	for ( let s = lineStart(text, from); s <= to; s = lineEnd(text, s) + 1 ) {
		starts.push(s);
		if ( lineEnd(text, s) >= text.length ) { break }
	}
	const size = typeof indentSize === "number" ? indentSize : 4;
	// from the last line up, so the indexes above stay valid
	for ( const s of starts.reverse() ) {
		const current = textModel(editor);
		const position = positionAt(current, s);
		const li = elementOf(position.node).closest("li");
		if ( li && editor.contains(li) ) {
			setCaret(current, s);
			if ( indent && typeof unfoldBeforeIndent === "function" ) { unfoldBeforeIndent(editor) } // folding.js
			const move = () => exec(indent ? "indent" : "outdent");
			typeof keepTaskItemState === "function" ? keepTaskItemState(move) : move(); // checklist.js
			continue
		}
		if ( indent ) {
			if ( isEmptyLine(current.text, s) ) { continue }
			setCaret(current, s);
			exec("insertText", " ".repeat(size));
		} else {
			let end = s;
			while ( end < s + size && isBlank(current.text[end]) ) { end++ }
			deleteRange(current, s, end);
		}
	}
	const after = textModel(editor);
	setCaret(after, firstNonBlank(after.text, Math.min(from, after.text.length)));
}

function joinLines(editor, model, i, count, withSpace=true){
	for ( let n = 1; n < count; n++ ) {
		const current = n === 1 ? model : textModel(editor);
		const text = current.text;
		const end = lineEnd(text, i);
		if ( end >= text.length ) { break }
		const start = lineStart(text, i);
		if ( ruleAt(current, start) || ruleAt(current, end + 1) ) { break }
		const above = start > 0 ? ruleAt(current, lineStart(text, start - 1)) : null;
		const line = topBlock(editor, positionAt(current, start).node);
		if ( start === end && above?.parentNode === editor && line && line !== topBlock(editor, positionAt(current, end + 1).node) ) {
			// an empty line under a rule: it goes, the line after it takes its place (see deleteLines)
			removeLinesAfterRule(above, line);
			setCaret(textModel(editor), start);
			continue
		}
		let next = end + 1;
		if ( withSpace ) { while ( next < text.length && isBlank(text[next]) ) { next++ } }
		const needsSpace = withSpace && end > lineStart(text, i) && !isBlank(text[end - 1]) && text[next] !== "\n" && next < text.length && text[next] !== ")";
		selectRange(current, end, next);
		if ( needsSpace ) { exec("insertText", " ") } else { exec("delete") }
		setCaret(textModel(editor), end);
	}
}

function openLine(editor, model, i, above){
	openEmptyLine(editor, model, i, above);
	setMode("insert");
	changed();
}

function openEmptyLine(editor, model, i, above){
	// a new empty line under (or over) the line at i, the caret in it
	const text = model.text;
	// a new line next to a checklist item is an unchecked checklist item (checklist.js)
	const insertParagraph = () => typeof withNewTaskItemsUnchecked === "function"
		? withNewTaskItemsUnchecked(editor, () => exec("insertParagraph"))
		: exec("insertParagraph");
	// in a table the whole table is the line: an empty text line goes right before or after it
	const cell = elementOf(positionAt(model, i).node)?.closest("td, th");
	if ( cell && editor.contains(cell) ) {
		openLineByTable(editor, cell.closest("table"), above);
		rememberSelection();
		return
	}
	// under a collapsed item: the new one goes after its hidden items, at its level (folding.js)
	const li = lineListItem(model, i);
	if ( !above && isCollapsedItem(li) && document.body.classList.contains("list-folding") && openItemAfterFold(editor, li) ) {
		rememberSelection();
		return
	}
	const start = lineStart(text, i);
	const next = above ? start : lineEnd(text, i) + 1; // the line the new one goes before (past the text: none)
	const prev = next - 1;                            // the end of the line it goes after (-1: none)
	const prevRule = prev >= 0 ? ruleAt(model, lineStart(text, prev)) : null;
	const nextRule = next <= text.length ? ruleAt(model, next) : null;
	if ( prev >= 0 && !prevRule ) {
		// Enter at the end of the line above
		setCaret(model, prev);
		insertParagraph();
	} else if ( next <= text.length && !nextRule ) {
		// Enter at the start of the line below, back to the line it made
		setCaret(model, next);
		insertParagraph();
		window.getSelection().modify("move", "backward", "character");
	} else {
		// between rules, or a rule and the document's start or end: the browser can't split a rule, the line is made here
		const line = document.createElement("div");
		line.appendChild(document.createElement("br"));
		prevRule ? prevRule.after(line) : nextRule.before(line);
		window.getSelection().collapse(line, 0);
	}
	rememberSelection();
}

function openLineByTable(editor, table, above){
	// not by Enter in the line next to it, which would make a heading, a list item or a code line of it: an empty
	// line inserted between the editor's lines (one undo), by hand where the browser puts it into a list
	let block = table;
	while ( block.parentElement !== editor ) { block = block.parentElement }
	const at = [...editor.childNodes].indexOf(block) + (above ? 0 : 1);
	const selection = window.getSelection();
	selection.collapse(editor, at);
	exec("insertHTML", "<div><br></div>");
	let line = above ? block.previousElementSibling : block.nextElementSibling;
	if ( line?.nodeName !== "DIV" || line.textContent !== "" || line.querySelector(":not(br)") ) {
		exec("undo");
		line = document.createElement("div");
		line.appendChild(document.createElement("br"));
		above ? block.before(line) : block.after(line);
	}
	selection.collapse(line, 0);
}

function restoreRules(editor){
	// the put lines that were rules (ruleChar) become rules again
	for ( const line of editor.querySelectorAll("div, p") ) {
		if ( line.textContent !== ruleChar || line.querySelector(":not(br)") ) { continue }
		line.replaceWith(document.createElement("hr"));
	}
}

function repeatedItems(count){
	return register.items && Array(count).fill(register.items).flat();
}

function put(editor, model, i, before, count){
	if ( !register.text && !register.linewise ) { return }
	const text = model.text;
	const lines = Array(count).fill(register.text).join(register.linewise ? "\n" : "").split("\n");
	if ( register.linewise ) {
		openEmptyLine(editor, model, i, before);
		const first = caretIndex(textModel(editor));
		const items = repeatedItems(count);
		insertLines(lines, items);
		restoreLineFormats(editor, first, items);
		restoreRules(editor);
		const after = textModel(editor);
		setCaret(after, firstNonBlank(after.text, first));
		return
	}
	const at = before || text[i] === undefined || text[i] === "\n" ? i : i + 1;
	setCaret(model, at);
	insertLines(lines);
	const length = lines.join("\n").length;
	setCaret(textModel(editor), Math.max(at, at + length - 1));
}

function replacePerLine(editor, from, to, transform){
	// line by line from the end, so each block keeps its element
	const text = textModel(editor).text;
	const parts = [];
	for ( let s = from; s < to; ) {
		const end = Math.min(lineEnd(text, s), to);
		if ( end > s ) { parts.push([s, end]) }
		s = end + 1;
	}
	for ( const [s, e] of parts.reverse() ) {
		const model = textModel(editor);
		const original = model.text.slice(s, e);
		const replaced = transform(original);
		if ( replaced === original ) { continue }
		selectRange(model, s, e);
		exec("insertText", replaced);
	}
}

function toggleCase(s){
	return [...s].map(c => c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()).join("");
}

function replaceChar(editor, char){
	// REPLACE: overwrites the character under the caret, appends at the line end
	const model = textModel(editor);
	const i = caretIndex(model);
	if ( i === null ) { return }
	const original = model.text[i] !== undefined && model.text[i] !== "\n" ? model.text[i] : "";
	if ( original ) { selectRange(model, i, i + 1) }
	exec("insertText", char);
	if ( recording ) { recording.text = (recording.text || "") + char }
	changed();
	return original
}

function yank(text, linewise, model=null, from=0){
	// whole lines keep what makes them list items (checklist state, nesting level), headings or quotes, and their
	// inline styles, so p puts them back as they were
	register = {text, linewise, items: linewise && model ? lineFormatsOf(model, from, text.split("\n").length) : null};
}

function listDepth(editor, li){
	// the lists it is in: a nested list can be in its item or right after it (as Tab nests them)
	let depth = -1;
	for ( let el = li.parentElement; el && el !== editor; el = el.parentElement ) {
		if ( el.nodeName === "UL" || el.nodeName === "OL" ) { depth++ }
	}
	return depth;
}

function lineListItem(model, index){
	const li = elementOf(positionAt(model, index).node)?.closest("li");
	return li && model.editor.contains(li) && li.parentElement?.nodeName === "UL" ? li : null;
}

const formatBlockTags = new Set(["H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE"]);

function lineBlockTag(model, index){
	// the block a line is: a heading, a quote, a code block, or a plain line ("DIV")
	let el = elementOf(positionAt(model, index).node);
	for ( ; el && el !== model.editor; el = el.parentElement ) {
		if ( formatBlockTags.has(el.nodeName) ) { return el.nodeName }
		if ( el.nodeName === "LI" || el.nodeName === "TD" || el.nodeName === "TH" ) { break }
	}
	return "DIV";
}

function lineHTML(model, start, end){
	// the line's inline styles (<b>, <i>, links...) as HTML, null when it is just text
	if ( end <= start ) { return null }
	const a = positionAt(model, start);
	const b = positionAt(model, end);
	const range = document.createRange();
	range.setStart(a.node, a.offset);
	range.setEnd(b.node, b.offset);
	const box = document.createElement("div");
	box.append(range.cloneContents());
	// the blocks the line is in come along partly: only what is inside them
	for ( let block; (block = box.querySelector([...blockTags].join(","))); ) { block.replaceWith(...block.childNodes) }
	box.querySelectorAll("br").forEach((br) => br.remove());
	return box.querySelector("*") ? box.innerHTML : null;
}

function lineFormatsOf(model, from, count){
	// per line: {depth, checked} for an item of a bulleted list (checked: "true" / "false" for a checklist item, null for
	// a bullet), {block} for any other line (lineBlockTag), and the line's html if it has inline styles
	const first = lineNumber(model.text, from);
	const items = [];
	for ( let n = 0; n < count; n++ ) {
		const start = lineStartOfNumber(model.text, first + n);
		const li = lineListItem(model, start);
		const html = lineHTML(model, start, lineEnd(model.text, start));
		items.push(li ? {depth: listDepth(model.editor, li), checked: li.getAttribute("data-checked"), html}
			: {block: lineBlockTag(model, start), html});
	}
	return items;
}

function restoreLineFormats(editor, from, items){
	// the pasted lines from the line at from on become the list items, headings, quotes they were yanked from
	if ( !items ) { return }
	const first = lineNumber(textModel(editor).text, from);
	const restoredChecks = [];
	let depthOffset = 0;
	items.forEach((item, n) => {
		if ( item.block ) {
			const model = textModel(editor);
			const start = lineStartOfNumber(model.text, first + n);
			// a line put into a list stays an item of it
			if ( lineListItem(model, start) || lineBlockTag(model, start) === item.block ) { return }
			setCaret(model, start);
			exec("formatBlock", item.block.toLowerCase());
			return
		}
		const lineAt = () => {
			const model = textModel(editor);
			setCaret(model, lineStartOfNumber(model.text, first + n));
			return lineListItem(model, lineStartOfNumber(model.text, first + n));
		};
		let li = lineAt();
		if ( !li ) {
			exec("insertUnorderedList");
			li = lineAt();
		}
		// Keep descendants relative to the root if it cannot retain its original depth.
		const targetDepth = Math.max(0, item.depth + depthOffset);
		for ( let guard = 0; li && guard < 32; guard++ ) {
			const depth = listDepth(editor, li);
			if ( depth === targetDepth ) { break }
			// the first item of a list has nothing to be nested under
			if ( depth < targetDepth && !li.previousElementSibling?.matches("li, ul, ol") ) { break }
			exec(depth < targetDepth ? "indent" : "outdent");
			li = lineAt();
			if ( !li || listDepth(editor, li) === depth ) { break }
		}
		if ( !li ) { return }
		if ( n === 0 ) { depthOffset = listDepth(editor, li) - item.depth }
		if ( item.checked === null ) { li.removeAttribute("data-checked") } else { li.dataset.checked = item.checked }
		restoredChecks.push([li, item.checked]);
	});
	if ( typeof normalizeChecklists === "function" ) { normalizeChecklists(editor) } // checklist.js
	// Building the pasted tree adds children in stages; keep the copied checkbox states once it is complete.
	for ( const [li, checked] of restoredChecks ) {
		if ( checked !== null ) { li.dataset.checked = checked }
	}
}

function flashRange(model, from, to){
	// a short highlight of what was yanked, like Neovim's vim.highlight.on_yank
	if ( to <= from ) { return }
	const a = positionAt(model, from);
	const b = positionAt(model, to);
	const range = document.createRange();
	range.setStart(a.node, a.offset);
	range.setEnd(b.node, b.offset);
	const flashes = [...range.getClientRects()].map((rect) => {
		const el = document.createElement("div");
		el.className = "vi-cursor";
		Object.assign(el.style, {display: "block", left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, transition: "opacity .3s", opacity: ".8"});
		ui.root.appendChild(el);
		return el;
	});
	setTimeout(() => flashes.forEach((el) => { el.style.opacity = "0" }), 150);
	setTimeout(() => flashes.forEach((el) => el.remove()), 500);
}

function enterInsert(model, index){
	setCaret(model, index);
	setMode("insert");
}

function leaveInsert(editor){
	// 3iab<Esc> inserts ab three times
	if ( recording && !replaying && recording.count > 1 && insertRepeats(recording) && recording.text ) {
		insertAgain(editor, recording, recording.count - 1);
		changed();
	}
	// like Vim, the cursor steps back onto the last typed character
	if ( recording ) { recording = null }
	setMode("normal");
	const model = textModel(editor);
	const i = caretIndex(model);
	if ( i !== null && i > lineStart(model.text, i) ) { setCaret(model, i - 1) }
	render();
}

function insertRepeats(change){
	// the commands where a count repeats the inserted text (3ihi, 3ohi), not 3s or 3cw
	return change.keys.length === 1 && ["i", "a", "I", "A", "o", "O"].includes(change.keys[0]);
}

function insertAgain(editor, change, times){
	// after the text inserted once: o / O add it as new lines (checklist items unchecked, checklist.js)
	const newLine = change.keys[0] === "o" || change.keys[0] === "O";
	for ( let n = 0; n < times; n++ ) {
		if ( newLine ) {
			typeof withNewTaskItemsUnchecked === "function" ? withNewTaskItemsUnchecked(editor, () => exec("insertParagraph")) : exec("insertParagraph");
		}
		insertLines(change.text.split("\n"));
	}
}

function clampCaret(editor){
	// NORMAL keeps the cursor on a character, not after the last one
	const model = textModel(editor);
	const i = caretIndex(model);
	if ( i === null ) { return }
	const end = lineEnd(model.text, i);
	if ( i === end && end > lineStart(model.text, i) ) { setCaret(model, end - 1) } else { rememberSelection() }
}

function recordInput(e){
	if ( e.inputType === "insertText" && e.data ) {
		recording.text = (recording.text || "") + e.data;
	} else if ( e.inputType === "insertParagraph" || e.inputType === "insertLineBreak" ) {
		recording.text = (recording.text || "") + "\n";
	} else if ( e.inputType === "deleteContentBackward" ) {
		recording.text = (recording.text || "").slice(0, -1);
	} else if ( e.inputType === "deleteWordBackward" ) {
		recording.text = (recording.text || "").replace(/\S*\s*$/, "");
	} else if ( ["insertFromPaste", "insertFromDrop", "insertReplacementText"].includes(e.inputType) ) {
		// contenteditable has the text in dataTransfer, not in data
		const text = e.data ?? e.dataTransfer?.getData("text/plain") ?? "";
		recording.text = (recording.text || "") + text.replace(/\r\n?/g, "\n");
	} else if ( e.inputType === "insertCompositionText" ) {
		// recorded on compositionend
	}
}
document.addEventListener("compositionend", (e) => {
	if ( enabled && recording && !replaying && (mode === "insert" || mode === "replace") && e.data ) {
		recording.text = (recording.text || "") + e.data;
	}
});

function repeatLastChange(editor, count){
	if ( !lastChange ) { return }
	const change = lastChange;
	const digits = (n) => n ? String(n).split("") : [];
	replaying = true;
	try {
		pending = [];
		if ( change.visual ) {
			// a VISUAL change: as many lines or characters from the cursor, the count stays the change's
			const model = textModel(editor);
			const text = model.text;
			const i = caretIndex(model) ?? 0;
			visualAnchor = i;
			visualHead = change.visual.lines
				? lineStartOfNumber(text, Math.min(lineNumber(text, i) + change.visual.lines - 1, lineCount(text) - 1))
				: Math.min(i + change.visual.chars - 1, Math.max(text.length - 1, 0));
			setMode(change.visual.lines ? "vline" : "visual");
			for ( const key of [...digits(change.count), ...change.keys] ) { handleKey(key, editor) }
		} else {
			for ( const key of [...digits(count || change.count), ...change.keys] ) { handleKey(key, editor) }
		}
		if ( mode === "insert" || mode === "replace" ) {
			if ( change.text ) {
				if ( mode === "replace" ) {
					for ( const char of change.text ) { replaceChar(editor, char) }
				} else {
					insertLines(change.text.split("\n"));
					const times = insertRepeats(change) ? count || change.count || 1 : 1;
					if ( times > 1 ) { insertAgain(editor, change, times - 1) }
				}
			}
			leaveInsert(editor);
		}
	} finally {
		replaying = false;
	}
	changed();
}


// motions
function parseMotion(key, r){
	switch ( key ) {
	case "h": case "j": case "k": case "l": case "w": case "W": case "b": case "B": case "e": case "E":
	case "0": case "^": case "$": case "G": case "{": case "}": case "%": case ";": case ",": case "_":
	case "ArrowLeft": case "ArrowRight": case "ArrowUp": case "ArrowDown": case "Home": case "End":
	case "Backspace": case " ": case "Enter": case "+": case "-": case "|":
	case "gg": case "ge": case "gE": case "gj": case "gk": case "g0": case "g$": case "g_":
		return {key};
	case "f": case "F": case "t": case "T": {
		const char = r.next();
		if ( char === "Escape" || char.length !== 1 ) { return null }
		return {key, char};
	}
	case "g": return parseMotion("g" + r.next(), r);
	case "]": case "[": {
		// ]m [m by the level of the section, ]]m [[m through every heading
		const second = r.next();
		if ( second === "m" ) { return {key: key + "m"} }
		return second === key && r.next() === "m" ? {key: key + key + "m"} : null;
	}
	default: return null;
	}
}

const browserMotions = {
	h: ["backward", "character"], ArrowLeft: ["backward", "character"], Backspace: ["backward", "character"],
	l: ["forward", "character"], ArrowRight: ["forward", "character"], " ": ["forward", "character"],
	j: ["forward", "line"], ArrowDown: ["forward", "line"], gj: ["forward", "line"],
	k: ["backward", "line"], ArrowUp: ["backward", "line"], gk: ["backward", "line"],
	g0: ["backward", "lineboundary"], Home: ["backward", "lineboundary"],
	"g$": ["forward", "lineboundary"], End: ["forward", "lineboundary"],
};

// j k and the arrows by the lines of the text when "Word-wrap navigation" is off; gj gk always by the wrapped lines
const textLineMotions = new Set(["j", "k", "ArrowDown", "ArrowUp"]);

function wrapNavigation(){
	return typeof viWrapNavigationEnabled !== "function" || viWrapNavigationEnabled();
}

function byTextLines(key){
	return textLineMotions.has(key) && !wrapNavigation();
}

function wrappedLineStart(model, i){
	// the first character of the wrapped line, the first non-blank one on the line's first part
	const start = browserTarget(model, i, ["backward", "lineboundary"], 1);
	return start <= lineStart(model.text, i) ? firstNonBlank(model.text, i) : start;
}

function wrappedLineEnd(model, i){
	// the end of the wrapped line: where the line wraps, before the spaces it wraps at
	// (after them is the same place as the start of the next part)
	const text = model.text;
	let end = Math.min(browserTarget(model, i, ["forward", "lineboundary"], 1), lineEnd(text, i));
	if ( end >= lineEnd(text, i) ) { return lineEnd(text, i) }
	while ( end > i && isBlank(text[end - 1]) ) { end-- }
	return end;
}

// in a table h j k l and the arrows go from cell to cell: past its top or left edge to the line before the table,
// past its bottom or right edge to the line after it
const tableMotions = {h: "left", ArrowLeft: "left", l: "right", ArrowRight: "right", k: "up", ArrowUp: "up", j: "down", ArrowDown: "down"};

function cellSpan(model, cell){
	// [start, end] of the cell's text in the model
	const own = model.segments.filter((segment) => cell.contains(segment.node));
	return own.length ? [own[0].start, own.at(-1).start + own.at(-1).length] : null;
}

function tableMotionTarget(model, i, key){
	// the index one step takes the cursor to; undefined outside a table or when it moves inside the cell
	const direction = tableMotions[key];
	const node = direction && positionAt(model, i).node;
	const cell = node && elementOf(node)?.closest("td, th");
	if ( !cell || !model.editor.contains(cell) ) { return undefined }
	const span = cellSpan(model, cell);
	if ( !span ) { return undefined }
	const text = model.text;
	const [start, end] = span;
	if ( direction === "left" && i > start ) { return undefined }
	if ( direction === "right" && i < end - 1 ) { return undefined }
	if ( direction === "up" && lineNumber(text, i) > lineNumber(text, start) ) { return undefined }
	if ( direction === "down" && lineNumber(text, i) < lineNumber(text, end) ) { return undefined }
	const table = cell.closest("table");
	const rows = [...table.rows].filter((tr) => tr.closest("table") === table);
	const row = rows.indexOf(cell.parentElement);
	const column = [...cell.parentElement.cells].indexOf(cell);
	const step = { left: [0, -1], right: [0, 1], up: [-1, 0], down: [1, 0] }[direction];
	const next = rows[row + step[0]]?.cells[column + step[1]];
	if ( next ) {
		const [nextStart, nextEnd] = cellSpan(model, next) || [];
		if ( nextStart === undefined ) { return null }
		return direction === "left" ? Math.max(nextStart, nextEnd - 1) : nextStart;
	}
	// out of the table
	const cells = [...table.querySelectorAll("td, th")].map((c) => cellSpan(model, c)).filter(Boolean);
	if ( !cells.length ) { return null }
	if ( direction === "left" || direction === "up" ) {
		const line = lineNumber(text, cells[0][0]) - 1;
		return line < 0 ? null : firstNonBlank(text, lineStartOfNumber(text, line));
	}
	const line = lineNumber(text, cells.at(-1)[1]) + 1;
	return line >= lineCount(text) ? null : firstNonBlank(text, lineStartOfNumber(text, line));
}

function moveCaret(editor, model, i, motion, count){
	if ( tableMotions[motion.key] && tableMotionTarget(model, i, motion.key) !== undefined ) {
		// step by step: the steps inside a cell move like the keys do anywhere
		let index = i;
		for ( let n = 0; n < (count || 1); n++ ) {
			const target = tableMotionTarget(model, index, motion.key);
			if ( target === null ) { break }
			if ( target === undefined ) { index = evalMotion(editor, model, index, motion, 1, true)?.index ?? index; continue }
			index = target;
		}
		setCaret(model, index);
		// a wide table scrolls sideways to the cell (tables.js)
		revealCell(elementOf(positionAt(model, index).node)?.closest("td, th"));
		scrollCaret(editor);
		return
	}
	const browser = !byTextLines(motion.key) && browserMotions[motion.key];
	if ( browser ) {
		// exactly like the arrow keys: wrapped lines, the remembered column, crossing to the next line
		const selection = window.getSelection();
		if ( !selection.isCollapsed ) { selection.collapseToEnd() }
		for ( let n = 0; n < (count || 1); n++ ) { browserMove(selection, ...browser) }
		// NORMAL keeps the cursor on a character: the browser's caret stops after a line's last one (l, j / k on a
		// longer line), where Space or an edit acts on no character, next to a collapsed item's hidden ones
		if ( motion.key === "g$" || motion.key === "End" || mode === "normal" ) { clampCaret(editor) } else { rememberSelection() }
		scrollCaret(editor);
		return
	}
	const target = evalMotion(editor, model, i, motion, count, false);
	if ( target === null ) { return }
	setCaret(model, target.index);
	scrollCaret(editor);
	// G and gg show the end / start of the document, not only the cursor's line
	const scroller = !count && (motion.key === "G" || motion.key === "gg") && editor.closest(".pane-scroll");
	if ( scroller ) { scroller.scrollTop = motion.key === "G" ? scroller.scrollHeight : 0 }
}

function evalMotion(editor, model, i, motion, count, forOperator){
	// {index, linewise, inclusive} of the motion's target in the text, null when it can't move
	const text = model.text;
	const n = count || 1;
	const key = motion.key;
	if ( browserMotions[key] && !forOperator ) {
		if ( byTextLines(key) ) { return textLineTarget(model, i, key === "j" || key === "ArrowDown" ? 1 : -1, n) }
		const target = browserTarget(model, i, browserMotions[key], n);
		return {index: target};
	}
	switch ( key ) {
	case "h": case "ArrowLeft": case "Backspace":
		return {index: Math.max(lineStart(text, i), i - n)};
	case "l": case "ArrowRight": case " ":
		return {index: Math.min(lineEnd(text, i), i + n)};
	case "j": case "ArrowDown": case "gj": case "+": case "Enter": case "_": {
		const steps = key === "_" ? n - 1 : n;
		const line = Math.min(lineNumber(text, i) + steps, lineCount(text) - 1);
		if ( forOperator && line === lineNumber(text, i) && steps ) { return null }
		return {index: firstNonBlank(text, lineStartOfNumber(text, line)), linewise: true};
	}
	case "k": case "ArrowUp": case "gk": case "-": {
		const line = lineNumber(text, i) - n;
		if ( line < 0 ) { return null }
		return {index: firstNonBlank(text, lineStartOfNumber(text, line)), linewise: true};
	}
	case "0": case "Home": case "g0": return {index: lineStart(text, i)};
	case "^": return {index: firstNonBlank(text, i)};
	case "|": return {index: Math.min(lineStart(text, i) + n - 1, lineEnd(text, i))};
	case "$": case "End": case "g$": {
		const line = lineStartOfNumber(text, lineNumber(text, i) + n - 1);
		return forOperator ? {index: lineEnd(text, line)} : {index: lastCharOfLine(text, line), inclusive: true};
	}
	case "g_": {
		let end = lineEnd(text, lineStartOfNumber(text, lineNumber(text, i) + n - 1)) - 1;
		while ( end > lineStart(text, i) && isBlank(text[end]) ) { end-- }
		return {index: Math.max(end, lineStart(text, i)), inclusive: true};
	}
	case "gg": case "G": {
		const line = count ? Math.min(count, lineCount(text)) - 1 : key === "gg" ? 0 : lineCount(text) - 1;
		return {index: firstNonBlank(text, lineStartOfNumber(text, line)), linewise: true};
	}
	case "w": case "W": {
		let j = i;
		for ( let s = 0; s < n; s++ ) { j = nextWordStart(text, j, key === "W") }
		return {index: j};
	}
	case "e": case "E": {
		let j = i;
		for ( let s = 0; s < n; s++ ) { j = nextWordEnd(text, j, key === "E") }
		return {index: j, inclusive: true};
	}
	case "b": case "B": {
		let j = i;
		for ( let s = 0; s < n; s++ ) { j = prevWordStart(text, j, key === "B") }
		return {index: j};
	}
	case "ge": case "gE": {
		let j = i;
		for ( let s = 0; s < n; s++ ) { j = prevWordEnd(text, j, key === "gE") }
		return {index: j, inclusive: true};
	}
	case "{": case "}": {
		let j = i;
		for ( let s = 0; s < n; s++ ) { j = key === "}" ? nextParagraph(text, j) : prevParagraph(text, j) }
		return {index: j};
	}
	case "]m": case "[m": {
		const target = headingMotion(model, i, key === "]m", n);
		return target === null ? null : {index: target};
	}
	case "]]m": case "[[m": {
		const target = anyHeadingMotion(model, i, key === "]]m", n);
		return target === null ? null : {index: target};
	}
	case "%": {
		const match = matchBracket(text, i);
		return match === null ? null : {index: match, inclusive: true};
	}
	case "f": case "F": case "t": case "T":
		lastFind = motion;
		return findInLine(text, i, motion.key, motion.char, n, false);
	case ";": case ",": {
		if ( !lastFind ) { return null }
		const reverse = {f: "F", F: "f", t: "T", T: "t"};
		return findInLine(text, i, key === ";" ? lastFind.key : reverse[lastFind.key], lastFind.char, n, true);
	}
	default: return null;
	}
}

function textLineTarget(model, i, step, count){
	// like Vim's j / k: count lines of the text up or down (the folded ones skipped), in the column the moves started from
	const text = model.text;
	const column = lineColumn?.editor === model.editor && lineColumn.index === i ? lineColumn.column : i - lineStart(text, i);
	const lines = lineCount(text);
	let line = lineNumber(text, i);
	let moved = 0;
	for ( let l = line + step; l >= 0 && l < lines && moved < count; l += step ) {
		if ( lineVisible(model, lineStartOfNumber(text, l)) ) {
			line = l;
			moved++;
		}
	}
	if ( !moved ) { return null }
	const start = lineStartOfNumber(text, line);
	const index = Math.min(start + column, lastCharOfLine(text, start));
	lineColumn = {editor: model.editor, index, column};
	return {index};
}

function lineVisible(model, start){
	// a line in a collapsed section or list item isn't shown
	const segment = model.segments.find(s => s.start >= start);
	if ( !segment ) { return true }
	const element = segment.kind === "text" || segment.kind === "br" ? segment.node.parentElement : segment.node;
	return element.getClientRects().length > 0;
}

function headingMotion(model, i, forward, count){
	// ]m: the next heading of the same level or higher (an h2 goes to the next h2, or to the next h1 when its h1 ends);
	// [m: the start of the cursor's section first, then the previous heading of the same level or higher.
	// From a line under a heading the level is that heading's, before the first heading any heading goes.
	const headings = headingsOf(model);
	let j = i;
	for ( let n = 0; n < count; n++ ) {
		const section = headings.findLast(h => h.index <= j);
		const level = section?.level ?? 6;
		let target;
		if ( forward ) {
			target = headings.find(h => h.index > j && h.level <= level);
		} else if ( section && section.index < j ) {
			target = section;
		} else {
			target = headings.findLast(h => h.index < j && h.level <= level);
		}
		if ( !target ) { break }
		j = target.index;
	}
	return j === i ? null : j;
}

function anyHeadingMotion(model, i, forward, count){
	// ]]m / [[m: the next / previous heading, whatever its level
	const headings = headingsOf(model);
	let j = i;
	for ( let n = 0; n < count; n++ ) {
		const target = forward ? headings.find(h => h.index > j) : headings.findLast(h => h.index < j);
		if ( !target ) { break }
		j = target.index;
	}
	return j === i ? null : j;
}

function headingsOf(model){
	// [{index, level}] of the shown headings, index at the start of the heading's line
	const headings = [];
	let last = null;
	for ( const segment of model.segments ) {
		const heading = elementOf(segment.node).closest("h1, h2, h3, h4, h5, h6");
		if ( !heading || heading === last || !model.editor.contains(heading) ) { continue }
		last = heading;
		if ( heading.getClientRects().length ) {
			headings.push({index: lineStart(model.text, segment.start), level: Number(heading.tagName[1])});
		}
	}
	return headings;
}

function browserTarget(model, i, [direction, granularity], count){
	// runs a browser motion from index i on a collapsed selection and reads where it lands
	setCaret(model, i);
	const selection = window.getSelection();
	for ( let n = 0; n < count; n++ ) { browserMove(selection, direction, granularity) }
	return indexAt(model, selection.focusNode, selection.focusOffset) ?? i;
}

function browserMove(selection, direction, granularity){
	if ( granularity !== "line" ) {
		selection.modify("move", direction, granularity);
		return
	}
	// a rule is a line the browser's caret skips: a line move stops on the first one it crosses, and leaves one by the model
	const editor = elementOf(selection.focusNode)?.closest(".editor");
	if ( !editor ) {
		selection.modify("move", direction, granularity);
		return
	}
	const model = textModel(editor);
	const i = indexAt(model, selection.focusNode, selection.focusOffset);
	if ( i !== null && ruleAt(model, i) ) {
		const text = model.text;
		let target = null;
		if ( direction === "forward" ) {
			if ( lineEnd(text, i) < text.length ) { target = lineEnd(text, i) + 1 }
		} else if ( i > 0 ) {
			target = lineStart(text, i - 1);
		}
		if ( target !== null ) {
			const p = positionAt(model, target);
			selection.collapse(p.node, p.offset);
		}
		return
	}
	const from = document.createRange();
	from.setStart(selection.focusNode, selection.focusOffset);
	selection.modify("move", direction, granularity);
	const crossed = document.createRange();
	if ( direction === "forward" ) {
		crossed.setStart(from.startContainer, from.startOffset);
		crossed.setEnd(selection.focusNode, selection.focusOffset);
	} else {
		crossed.setStart(selection.focusNode, selection.focusOffset);
		crossed.setEnd(from.startContainer, from.startOffset);
	}
	const rules = [...editor.querySelectorAll("hr")].filter((hr) => crossed.intersectsNode(hr) && hr.getClientRects().length);
	const rule = direction === "forward" ? rules[0] : rules.at(-1);
	if ( rule ) {
		selection.collapse(rule.parentNode, [...rule.parentNode.childNodes].indexOf(rule));
		return
	}
	// after a rule is the end of its line: the cursor is on the rule
	const after = textModel(editor);
	const j = indexAt(after, selection.focusNode, selection.focusOffset);
	if ( j > 0 && ruleAt(after, j - 1) ) {
		const p = positionAt(after, j - 1);
		selection.collapse(p.node, p.offset);
	}
}

function topBlock(editor, node){
	// the line (block) of the editor node is in, null for a node right in the editor
	while ( node && node.parentNode !== editor ) { node = node.parentNode }
	return node?.nodeType === Node.ELEMENT_NODE ? node : null;
}

function ruleAt(model, index){
	// the <hr> of the rule line at index
	return model.segments.find(s => s.kind === "rule" && s.start === index)?.node || null;
}

function findInLine(text, i, key, char, count, repeat){
	const start = lineStart(text, i);
	const end = lineEnd(text, i);
	let j = i;
	for ( let n = 0; n < count; n++ ) {
		if ( key === "f" || key === "t" ) {
			// ; after t starts past the character it stopped before
			let from = j + 1 + (key === "t" && repeat && n === 0 && text[j + 1] === char ? 1 : 0);
			const found = text.indexOf(char, from);
			if ( found === -1 || found >= end ) { return null }
			j = found;
		} else {
			let from = j - 1 - (key === "T" && repeat && n === 0 && text[j - 1] === char ? 1 : 0);
			const found = from < 0 ? -1 : text.lastIndexOf(char, from);
			if ( found < start ) { return null }
			j = found;
		}
	}
	if ( key === "t" ) { return {index: j - 1, inclusive: true} }
	if ( key === "T" ) { return {index: j + 1} }
	return {index: j, inclusive: key === "f"};
}

function nextWordStart(text, i, bigWord){
	const length = text.length;
	if ( i >= length ) { return length }
	const cls = charClass(text[i], bigWord);
	let j = i;
	if ( cls !== 0 ) { while ( j < length && charClass(text[j], bigWord) === cls ) { j++ } }
	// an empty line counts as a word
	while ( j < length && isSpace(text[j]) ) {
		if ( text[j] === "\n" && text[j + 1] === "\n" ) { return j + 1 }
		j++;
	}
	return j;
}

function nextWordEnd(text, i, bigWord){
	const length = text.length;
	let j = i + 1;
	while ( j < length && isSpace(text[j]) ) { j++ }
	if ( j >= length ) { return Math.max(0, length - 1) }
	const cls = charClass(text[j], bigWord);
	while ( j + 1 < length && charClass(text[j + 1], bigWord) === cls ) { j++ }
	return j;
}

function prevWordStart(text, i, bigWord){
	let j = i - 1;
	while ( j > 0 && isSpace(text[j]) ) {
		if ( text[j] === "\n" && text[j - 1] === "\n" ) { return j }
		j--;
	}
	if ( j <= 0 ) { return 0 }
	const cls = charClass(text[j], bigWord);
	while ( j > 0 && charClass(text[j - 1], bigWord) === cls ) { j-- }
	return j;
}

function prevWordEnd(text, i, bigWord){
	const cls = charClass(text[i], bigWord);
	let j = i;
	if ( cls !== 0 ) { while ( j > 0 && charClass(text[j], bigWord) === cls ) { j-- } }
	while ( j > 0 && isSpace(text[j]) ) { j-- }
	return Math.max(0, j);
}

function nextParagraph(text, i){
	let j = lineEnd(text, i);
	while ( j < text.length && isEmptyLine(text, j + 1) ) { j = lineEnd(text, j + 1) }
	while ( j < text.length ) {
		const next = j + 1;
		if ( isEmptyLine(text, next) ) { return next }
		j = lineEnd(text, next);
	}
	return text.length;
}

function prevParagraph(text, i){
	let j = lineStart(text, i);
	while ( j > 0 && isEmptyLine(text, j - 1) ) { j = lineStart(text, j - 1) }
	while ( j > 0 ) {
		const previous = lineStart(text, j - 1);
		if ( isEmptyLine(text, previous) ) { return previous }
		j = previous;
	}
	return 0;
}

function matchBracket(text, i){
	// from the cursor to the first bracket on the line, then to its pair
	let j = i;
	const end = lineEnd(text, i);
	while ( j < end && !brackets[text[j]] && !closingBrackets[text[j]] ) { j++ }
	if ( j >= end ) { return null }
	const char = text[j];
	const forward = !!brackets[char];
	const pair = forward ? brackets[char] : closingBrackets[char];
	let depth = 0;
	for ( let k = j; forward ? k < text.length : k >= 0; k += forward ? 1 : -1 ) {
		if ( text[k] === char ) { depth++ }
		else if ( text[k] === pair && --depth === 0 ) { return k }
	}
	return null;
}


// text objects: iw aw iW aW i" a" i' a' i` a` i( a( ib i[ i{ iB i< ...
function textObject(text, i, around, kind){
	if ( kind === "w" || kind === "W" ) { return wordObject(text, i, around, kind === "W") }
	if ( kind === "\"" || kind === "'" || kind === "`" ) { return quoteObject(text, i, around, kind) }
	const open = {b: "(", "(": "(", ")": "(", "[": "[", "]": "[", B: "{", "{": "{", "}": "{", "<": "<", ">": "<"}[kind];
	if ( open ) { return bracketObject(text, i, around, open) }
	if ( kind === "p" ) { return paragraphObject(text, i, around) }
	return null;
}

function wordObject(text, i, around, bigWord){
	const start = lineStart(text, i);
	const end = lineEnd(text, i);
	if ( i >= end ) { return [i, i] }
	const cls = charClass(text[i], bigWord);
	let from = i;
	let to = i + 1;
	while ( from > start && charClass(text[from - 1], bigWord) === cls ) { from-- }
	while ( to < end && charClass(text[to], bigWord) === cls ) { to++ }
	if ( around ) {
		if ( cls !== 0 && to < end && isBlank(text[to]) ) {
			while ( to < end && isBlank(text[to]) ) { to++ }
		} else if ( cls !== 0 ) {
			while ( from > start && isBlank(text[from - 1]) ) { from-- }
		} else {
			const c = charClass(text[to], bigWord);
			while ( to < end && c !== 0 && charClass(text[to], bigWord) === c ) { to++ }
		}
	}
	return [from, to];
}

function quoteObject(text, i, around, quote){
	const start = lineStart(text, i);
	const end = lineEnd(text, i);
	const quotes = [];
	for ( let j = start; j < end; j++ ) { if ( text[j] === quote && text[j - 1] !== "\\" ) { quotes.push(j) } }
	for ( let q = 0; q + 1 < quotes.length; q += 2 ) {
		const [open, close] = [quotes[q], quotes[q + 1]];
		if ( i <= close ) {
			if ( around ) {
				let to = close + 1;
				while ( to < end && isBlank(text[to]) ) { to++ }
				return [open, to];
			}
			return [open + 1, close];
		}
	}
	return null;
}

function bracketObject(text, i, around, open){
	const close = brackets[open];
	let depth = 0;
	let from = -1;
	for ( let j = text[i] === close ? i - 1 : i; j >= 0; j-- ) {
		if ( text[j] === close ) { depth++ }
		else if ( text[j] === open ) {
			if ( depth === 0 ) { from = j; break }
			depth--;
		}
	}
	if ( from === -1 ) { return null }
	depth = 0;
	for ( let j = from + 1; j < text.length; j++ ) {
		if ( text[j] === open ) { depth++ }
		else if ( text[j] === close ) {
			if ( depth === 0 ) { return around ? [from, j + 1] : [from + 1, j] }
			depth--;
		}
	}
	return null;
}

function paragraphObject(text, i, around){
	const empty = isEmptyLine(text, i);
	let from = lineStart(text, i);
	let to = lineEnd(text, i);
	while ( from > 0 && isEmptyLine(text, from - 1) === empty ) { from = lineStart(text, from - 1) }
	while ( to < text.length && isEmptyLine(text, to + 1) === empty ) { to = lineEnd(text, to + 1) }
	if ( around ) { while ( to < text.length && isEmptyLine(text, to + 1) !== empty ) { to = lineEnd(text, to + 1) } }
	return [from, to];
}


// VISUAL / V-LINE
function visualRange(text){
	const from = Math.min(visualAnchor, visualHead);
	const to = Math.max(visualAnchor, visualHead);
	if ( mode === "vline" ) { return [lineStart(text, from), lineEnd(text, to), true] }
	return [from, Math.min(to + 1, text.length), false];
}

function renderVisual(editor){
	const model = textModel(editor);
	const [from, to] = visualRange(model.text);
	// the selection runs from the anchor to the head, so the browser scrolls to the head
	if ( visualHead >= visualAnchor ) { selectRange(model, from, to) } else { selectRange(model, to, from) }
}

function runVisual(editor, keys){
	const r = reader(keys);
	const count1 = r.count();
	const start = r.position;
	let key = r.next();
	const count = count1 || 1;
	const model = textModel(editor);
	const text = model.text;
	const [from, to, linewise] = visualRange(text);
	// "." repeats it on as much text from its cursor: as many lines, or characters
	const change = () => ({change: true, count: count1, keys: keys.slice(start),
		visual: linewise ? {lines: lineNumber(text, to) - lineNumber(text, from) + 1} : {chars: to - from}});
	const leave = (index) => {
		setMode("normal");
		setCaret(textModel(editor), index);
		clampCaret(editor);
	};

	if ( key === "Escape" || (key === "v" && mode === "visual") || (key === "V" && mode === "vline") ) {
		leave(visualHead);
		return
	}
	if ( key === "v" || key === "V" ) {
		setMode(key === "v" ? "visual" : "vline");
		renderVisual(editor);
		return
	}
	if ( key === "g" ) {
		key = "g" + r.next();
	}
	if ( key === "i" || key === "a" ) {
		const object = textObject(text, visualHead, key === "a", r.next());
		if ( object && object[1] > object[0] ) {
			visualAnchor = Math.min(object[0], visualAnchor);
			visualHead = object[1] - 1;
			renderVisual(editor);
		}
		return
	}
	const motion = parseMotion(key, r);
	if ( !motion && ["f", "F", "t", "T"].includes(key) ) { return }   // f<Esc>
	if ( motion ) {
		const target = evalMotion(editor, model, visualHead, motion, count1, false);
		if ( target ) { visualHead = Math.min(target.index, Math.max(text.length - 1, 0)) }
		renderVisual(editor);
		scrollCaret(editor);
		return
	}
	switch ( key ) {
	case "o":
		[visualAnchor, visualHead] = [visualHead, visualAnchor];
		renderVisual(editor);
		return;
	case "y":
		setMode("normal");
		applyOperator(editor, model, "y", from, to, linewise, from);
		return;
	case "d": case "x": case "Delete":
		setMode("normal");
		applyOperator(editor, model, "d", from, to, linewise, from);
		return change();
	case "D": case "X":
		setMode("normal");
		applyOperator(editor, model, "d", lineStart(text, from), lineEnd(text, to - (linewise ? 0 : 1)), true, from);
		return change();
	case "c": case "s":
		applyOperator(editor, model, "c", from, to, linewise, from);
		return change();
	case "C": case "S": case "R":
		applyOperator(editor, model, "c", lineStart(text, from), lineEnd(text, Math.max(from, to - 1)), true, from);
		return change();
	case ">": case "<":
		setMode("normal");
		for ( let n = 0; n < count; n++ ) { indentLines(editor, textModel(editor), from, to, key === ">") }
		changed();
		return change();
	case "~": case "u": case "U": case "g~": case "gu": case "gU":
		setMode("normal");
		applyOperator(editor, model, {"~": "g~", u: "gu", U: "gU"}[key] || key, from, to, false, from);
		return change();
	case "J": case "gJ":
		setMode("normal");
		joinLines(editor, model, from, Math.max(2, lineNumber(text, to) - lineNumber(text, from) + 1), key === "J");
		changed();
		return change();
	case "r": {
		const char = r.next();
		setMode("normal");
		if ( char.length !== 1 ) { leave(from); return }
		replacePerLine(editor, from, to, (s) => char.repeat([...s].length));
		setCaret(textModel(editor), from);
		changed();
		return change();
	}
	case "p": case "P": {
		const replaced = {text: text.slice(from, to), linewise, items: linewise ? lineFormatsOf(model, from, text.slice(from, to).split("\n").length) : null};
		const pasted = register;
		setMode("normal");
		if ( linewise ) {
			deleteLines(editor, model, from, to);
			const after = textModel(editor);
			const at = Math.min(from, after.text.length);
			register = pasted;
			put(editor, after, at, from < after.text.length || !after.text, count);
		} else {
			deleteRange(model, from, to);
			register = pasted;
			const after = textModel(editor);
			if ( pasted.linewise ) {
				setCaret(after, from);
				exec("insertParagraph");
				insertLines(pasted.text.split("\n"), pasted.items);
				restoreLineFormats(editor, from + 1, pasted.items);
			} else {
				setCaret(after, from);
				insertLines(pasted.text.split("\n"));
			}
		}
		if ( key === "p" ) { register = replaced }
		changed();
		return change();
	}
	case "I":
		setMode("normal");
		enterInsert(textModel(editor), linewise ? firstNonBlank(text, from) : from);
		return change();
	case "A":
		setMode("normal");
		enterInsert(textModel(editor), linewise ? lineEnd(text, to) : to);
		return change();
	case ":":
		openCommandLine(editor, ":", "'<,'>", [lineStart(text, from), lineEnd(text, Math.max(from, to - 1))]);
		return;
	case "*": case "#": {
		const word = text.slice(from, to);
		if ( !word.trim() ) { return }
		lastSearch = {pattern: escapeRegExp(word), backward: key === "#"};
		setMode("normal");
		searchMove(editor, textModel(editor), from, lastSearch.pattern, lastSearch.backward, count);
		return;
	}
	default:
		return unknown;
	}
}


// command line ( : / ? )
function openCommandLine(editor, kind, value="", visual=null){
	const model = textModel(editor);
	commandLine = {editor, kind, index: mode === "visual" || mode === "vline" ? Math.min(visualAnchor, visualHead) : caretIndex(model) ?? 0, previousMode: mode, visual, history: null};
	setMode("command");
	ui.indicator.querySelector(".vi-mode-prefix").textContent = kind;
	const input = ui.indicator.querySelector("input");
	input.value = value;
	input.focus();
}

function closeCommandLine(restoreCaret=true){
	if ( !commandLine ) { return }
	const {editor, index} = commandLine;
	commandLine = null;
	hideCompletions();
	setMode("normal");
	if ( !enabled ) { return }
	editor.focus({preventScroll: true});
	if ( restoreCaret ) {
		const model = textModel(editor);
		setCaret(model, Math.min(index, model.text.length));
		clampCaret(editor);
	}
	render();
}

function onCommandLineKeydown(e){
	const input = e.target;
	if ( e.key === "Escape" || (e.ctrlKey && e.key === "[") || (e.key === "Backspace" && !input.value) ) {
		e.preventDefault();
		closeCommandLine(true);
		return
	}
	// Tab would move the focus out and close the command line, Ctrl+N / Ctrl+P open a window / print
	// Up / Down go through the history (the entries starting with what was typed), the listed commands once one is picked
	if ( (e.key === "ArrowUp" || e.key === "ArrowDown") && !e.ctrlKey && !e.altKey && !e.metaKey && !(completions?.selected >= 0) ) {
		if ( browseHistory(input, e.key === "ArrowUp" ? -1 : 1) ) {
			e.preventDefault();
			return
		}
	}
	const next = (e.ctrlKey && e.key === "n") || (completions && e.key === "ArrowDown") || (e.key === "Tab" && !e.shiftKey);
	const previous = (e.ctrlKey && e.key === "p") || (completions && e.key === "ArrowUp") || (e.key === "Tab" && e.shiftKey);
	if ( next || previous ) {
		e.preventDefault();
		if ( completions ) { selectCompletion(previous ? -1 : 1) }
		return
	}
	if ( e.key !== "Enter" ) { return }
	e.preventDefault();
	const {editor, kind, visual} = commandLine;
	const value = input.value;
	closeCommandLine(true);
	remember(kind, value);
	if ( kind === ":" ) {
		runExCommand(editor, value, visual);
	} else if ( value ) {
		lastSearch = {pattern: value, backward: kind === "?"};
		const model = textModel(editor);
		searchMove(editor, model, caretIndex(model) ?? 0, value, kind === "?", 1);
	} else if ( lastSearch ) {
		lastSearch.backward = kind === "?";
		const model = textModel(editor);
		searchMove(editor, model, caretIndex(model) ?? 0, lastSearch.pattern, lastSearch.backward, 1);
	}
	render();
}

// history: the commands and searches run from the command line, oldest first, Settings limits how many (script.js)
function historyLimit(){
	return typeof viHistoryLimit === "function" ? viHistoryLimit() : 100;
}

function loadHistory(){
	try {
		const history = JSON.parse(localStorage.getItem(viHistoryKey));
		if ( history && typeof history === "object" ) { return {":": Array.isArray(history[":"]) ? history[":"] : [], "/": Array.isArray(history["/"]) ? history["/"] : []} }
	} catch {}
	return {":": [], "/": []};
}

function saveHistory(history){
	if ( typeof validateUserConsent === "function" && !validateUserConsent(false) ) { return }
	const limit = historyLimit();
	for ( const kind of [":", "/"] ) { history[kind] = limit ? history[kind].slice(-limit) : [] }
	if ( !history[":"].length && !history["/"].length ) { localStorage.removeItem(viHistoryKey); return }
	localStorage.setItem(viHistoryKey, JSON.stringify(history));
}

function remember(kind, value){
	// / and ? share one history, like in Vim; the same entry again moves to the end
	if ( !value.trim() ) { return }
	const history = loadHistory();
	const list = history[kind === ":" ? ":" : "/"].filter(entry => entry !== value);
	list.push(value);
	history[kind === ":" ? ":" : "/"] = list;
	saveHistory(history);
}

function browseHistory(input, step){
	// false when there is nothing (more) to go to: the key does what it would do without the history
	const list = loadHistory()[commandLine.kind === ":" ? ":" : "/"];
	commandLine.history ??= {prefix: input.value, index: list.length};
	const {prefix} = commandLine.history;
	let index = commandLine.history.index;
	do { index += step } while ( index >= 0 && index < list.length && !list[index].startsWith(prefix) );
	if ( index < 0 ) { return list.length > 0 && commandLine.history.index < list.length }
	if ( index >= list.length ) {
		if ( commandLine.history.index >= list.length ) { return false }
		// past the newest one: back to what was typed
		commandLine.history.index = list.length;
		input.value = prefix;
	} else {
		commandLine.history.index = index;
		input.value = list[index];
	}
	hideCompletions();
	input.setSelectionRange(input.value.length, input.value.length);
	return true;
}

// completion: after the first character of a command its matching commands, after the first character of an :e name
// the documents with it in their name; Tab / Ctrl+N / Down next, Shift+Tab / Ctrl+P / Up previous, or a click
let completions = null;                 // {items: [{value, label, at, length, description, argument}], selected}

// the commands of runExCommand, the first name is the one listed when several match
const exCommands = [
	[["write"], "save"],
	[["wall"], "save all documents"],
	[["quit", "close"], "close the tab"],
	[["qall", "quitall"], "close all tabs but the unsaved ones"],
	[["wq", "xit", "exit"], "save and close the tab"],
	[["edit", "tabedit", "tabnew"], "open a document", true],
	[["split", "vsplit", "vsp", "new", "vnew"], "split the editor"],
	[["tree", "FileExplorer"], "show the documents and go to them"],
	[["toc", "TableOfContents"], "show the table of contents and go to it"],
	[["table"], "add a table: :table columns rows headers", true],
	[["script"], "add a script's button: :script, run one: :script name", true],
	[["focus"], "focus mode on / off"],
	[["lines"], "line numbers on / off"],
	[["nohlsearch", "noh"], "hide the search highlight"],
	[["help"], "vi help"],
	[["delete"], "delete lines"],
	[["yank"], "yank lines"],
	[["substitute"], "replace: :s/a/b/g", true],
];

function updateCompletions(){
	// typing starts a new history search from what is typed
	if ( commandLine ) { commandLine.history = null }
	const value = commandLine?.kind === ":" ? ui.indicator.querySelector("input").value : "";
	const open = value.match(/^\s*(e|edit|tabe|tabedit|tabnew)\s+(.*\S)\s*$/);
	const name = value.match(/^\s*([A-Za-z]+)$/);
	if ( open ) {
		const query = open[2].toLowerCase();
		// without the documents of folders hidden in search (workspace.js)
		const hidden = typeof isHiddenInSearch === "function" ? isHiddenInSearch : () => false;
		const names = (getDocumentNamesFromLocalStorage() || []).filter(name => (typeof documentMatchesSearch === "function" ? documentMatchesSearch(name, query) : name.toLowerCase().includes(query)) && !hidden(name));
		const starts = (name) => name.toLowerCase().startsWith(query);
		names.sort((a, b) => starts(b) - starts(a) || a.localeCompare(b));
		const items = names.map(name => {
			const at = name.toLowerCase().indexOf(query);
			return {value: `${open[1]} ${name}`, label: name, at: Math.max(0, at), length: at < 0 ? 0 : query.length};
		});
		showCompletions(items, "No matching documents");
	} else if ( name ) {
		const query = name[1].toLowerCase();
		const items = [];
		for ( const [names, description, argument] of exCommands ) {
			const match = names.find(n => n.toLowerCase().startsWith(query));
			if ( match ) { items.push({value: match, label: match, at: 0, length: query.length, description, argument}) }
		}
		if ( items.length ) { showCompletions(items) } else { hideCompletions() }
	} else {
		hideCompletions();
	}
}

function showCompletions(items, emptyText){
	completions = {items, selected: -1};
	const list = ui.completions;
	list.replaceChildren();
	if ( !items.length ) {
		const empty = document.createElement("li");
		empty.className = "vi-complete-empty";
		empty.textContent = emptyText;
		list.append(empty);
	}
	for ( const [i, {label, at, length, description}] of items.entries() ) {
		const item = document.createElement("li");
		item.setAttribute("role", "option");
		item.dataset.index = i;
		item.title = description ? `${label}: ${description}` : label;
		const mark = document.createElement("mark");
		mark.textContent = label.slice(at, at + length);
		item.append(label.slice(0, at), mark, label.slice(at + length));
		if ( description ) {
			const hint = document.createElement("span");
			hint.className = "vi-complete-hint";
			hint.textContent = description;
			item.append(hint);
		}
		list.append(item);
	}
	list.hidden = false;
	const bar = ui.bar.getBoundingClientRect();
	list.style.top = `${Math.round(bar.bottom + 4)}px`;
	list.style.right = ui.bar.style.right;
	markSelectedCompletion();
}

function hideCompletions(){
	completions = null;
	if ( ui.completions ) { ui.completions.hidden = true }
}

function selectCompletion(step){
	// like the wildmenu: the picked item goes into the command line
	const count = completions.items.length;
	if ( !count ) { return }
	completions.selected = completions.selected === -1 && step < 0 ? count - 1 : (completions.selected + step + count) % count;
	ui.indicator.querySelector("input").value = completions.items[completions.selected].value;
	markSelectedCompletion();
}

function markSelectedCompletion(){
	for ( const item of ui.completions.querySelectorAll("li[role=option]") ) {
		const selected = Number(item.dataset.index) === completions.selected;
		item.setAttribute("aria-selected", selected);
		if ( selected ) { item.scrollIntoView({block: "nearest"}) }
	}
}

function onCompletionClick(e){
	const item = e.target.closest("li[role=option]");
	if ( !item || !commandLine ) { return }
	const {value, argument} = completions.items[Number(item.dataset.index)];
	const input = ui.indicator.querySelector("input");
	if ( argument ) {
		// a command that needs more (:e name, :s/a/b/): it goes into the command line to finish
		input.value = value === "substitute" ? "s/" : `${value} `;
		updateCompletions();
		return
	}
	const {editor, visual} = commandLine;
	closeCommandLine(true);
	remember(":", value);
	runExCommand(editor, value, visual);
	render();
}

function closeAllTabs(force){
	// :qa closes the tabs without unsaved changes, :qa! all of them
	const kept = tabs.filter(t => t.dirty && !force);
	for ( const tab of tabs.filter(t => !kept.includes(t)) ) {
		tab.dirty = false;
		closeTab(tab.id);
	}
	if ( kept.length ) { showMessage(`${kept.length} tab${kept.length > 1 ? "s" : ""} with unsaved changes kept (:qa! closes them)`, "warning") }
}

function runExCommand(editor, value, visual){
	const model = textModel(editor);
	const text = model.text;
	const i = caretIndex(model) ?? 0;
	let command = value.trim();
	// range: % . $ N 'a,'b (only what the commands below need)
	let range = null;
	const rangeMatch = command.match(/^(%|'<,'>|[.$]|\d+)(?:,([.$]|\.?[+-]\d+|\d+))?/);
	if ( rangeMatch && rangeMatch[0] ) {
		const line = (spec) => {
			if ( spec === "." ) { return lineNumber(text, i) }
			if ( spec === "$" ) { return lineCount(text) - 1 }
			const relative = spec.match(/^\.?([+-]\d+)$/);
			if ( relative ) { return lineNumber(text, i) + parseInt(relative[1]) }
			return Math.max(0, parseInt(spec) - 1);
		};
		if ( rangeMatch[1] === "%" ) {
			range = [0, lineCount(text) - 1];
		} else if ( rangeMatch[1] === "'<,'>" && visual ) {
			range = [lineNumber(text, visual[0]), lineNumber(text, visual[1])];
		} else if ( rangeMatch[1] !== "'<,'>" ) {
			range = [line(rangeMatch[1]), rangeMatch[2] ? line(rangeMatch[2]) : line(rangeMatch[1])];
		}
		command = command.slice(rangeMatch[0].length).trim();
	}
	if ( !command ) {
		// :N goes to line N
		if ( range ) { setCaret(model, firstNonBlank(text, lineStartOfNumber(text, Math.min(range[1], lineCount(text) - 1)))); scrollCaret(editor, "center") }
		return
	}
	const substitute = command.match(/^s(?:ubstitute)?([/#|!])(.*)$/);
	if ( substitute ) {
		substituteLines(editor, model, range || [lineNumber(text, i), lineNumber(text, i)], substitute[1], substitute[2]);
		return
	}
	const heading = command.match(/^h(\d+)$/);
	if ( heading ) {
		setHeading(editor, model, range || [lineNumber(text, i), lineNumber(text, i)], parseInt(heading[1]), i);
		return
	}
	const [name, ...args] = command.split(/\s+/);
	const arg = args.join(" ");
	// a .vi-editable handles the commands it knows (the Script wizard's :w, :q), the others are the app's
	if ( editor.classList.contains("vi-editable") ) {
		const handled = !editor.dispatchEvent(new CustomEvent("vi-command", {cancelable: true, detail: {name, arg}}));
		if ( handled ) { return }
	}
	switch ( name ) {
	case "w": case "write": case "w!":
		saveDocumentToLocalStorage();
		return;
	case "wa": case "wall": case "wa!": case "wall!":
		saveAllTabs();
		return;
	case "q": case "quit": case "q!": case "quit!": case "close":
		closeActiveTab(name.endsWith("!"));
		return;
	case "qa": case "qall": case "qa!": case "qall!": case "quitall": case "quitall!":
		closeAllTabs(name.endsWith("!"));
		return;
	case "wq": case "x": case "xit": case "exit": case "wq!": case "x!":
		saveDocumentToLocalStorage();
		closeActiveTab(false);
		return;
	case "e": case "edit": case "tabe": case "tabedit": case "tabnew":
		if ( !arg ) { if ( name.startsWith("tab") ) { createNewDocument() } return }
		if ( documentExists(arg) ) { openDocumentFromTree(arg) } else { showMessage(`No document "${arg}"`, "error") }
		return;
	case "sp": case "split": case "vs": case "vsp": case "vsplit": case "new": case "vnew":
		splitEditor();
		return;
	case "tree": case "FileExplorer":
		// shows the file tree and goes to it, like Ctrl+w h (its documents, not the table of contents)
		showFileTree();
		focusTree();
		return;
	case "toc": case "TableOfContents":
		// shows the table of contents and goes to it (toc.js): j / k, Enter goes to the heading, Esc back
		openTableOfContents(true);
		return;
	case "table": {
		// :table columns rows [headers] adds the table at the cursor, :table alone opens the widget (tables.js)
		const options = tableCommandOptions(args.filter(Boolean));
		if ( typeof options === "string" ) { showMessage(options, "error"); return }
		if ( !options.columns || !options.rows ) { createInsertTableModal(options); return }
		// under the cursor's line, not splitting it
		setCaret(model, lineEnd(text, i));
		insertTable(options.columns, options.rows, options.headers ?? true);
		return;
	}
	case "script": {
		// :script opens the Script wizard for a button at the end of the cursor's line, :script name runs the
		// document's script button of that name (scripting.js)
		if ( arg ) {
			const activator = [...editor.querySelectorAll(".script-activator")].find(el => el.textContent.trim() === arg.trim());
			if ( activator ) { runScript(activator) } else { showMessage(`No script "${arg}"`, "error") }
			return;
		}
		if ( !scriptsEnabled(editor) ) { showMessage("Scripts are disabled in this document", "error"); return }
		setCaret(model, lineEnd(text, i));
		const selection = window.getSelection();
		openScriptWizard(null, selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null);
		return;
	}
	case "f": case "focus":
		toggleFocusMode();
		return;
	case "lines":
		// shows or hides the line numbers (linenumbers.js), like Settings > Editor
		if ( toggleLineNumbers() ) { showMessage(lineNumbersEnabled() ? "Line numbers on" : "Line numbers off") }
		return;
	case "noh": case "nohlsearch":
		searchHighlight = false;
		renderSearch();
		return;
	case "h": case "help":
		showHelp();
		return;
	case "d": case "delete": case "y": case "yank": {
		const [a, b] = range || [lineNumber(text, i), lineNumber(text, i)];
		const from = lineStartOfNumber(text, a);
		const to = lineEnd(text, lineStartOfNumber(text, Math.min(b, lineCount(text) - 1)));
		applyOperator(editor, model, name[0], from, to, true, from);
		return;
	}
	default:
		showMessage(`E492: Not an editor command: ${command}`, "error");
	}
}

function setHeading(editor, model, [first, last], level, cursor){
	// :h0 text, :h1-:h4 headings, like the toolbar's text style (and its break lines under headings)
	if ( level > 4 ) {
		showMessage(`E474: Invalid argument: h${level} (h0 is text, h1 to h4 headings)`, "error");
		return
	}
	// line by line: one formatBlock over several lines makes them a single heading
	for ( let line = Math.max(0, first); line <= Math.min(last, lineCount(model.text) - 1); line++ ) {
		const current = textModel(editor);
		const start = lineStartOfNumber(current.text, line);
		selectRange(current, start, lineEnd(current.text, start));
		formatText(level ? `h${level}` : "div");
	}
	// the text didn't change, so the cursor index is still valid
	setCaret(textModel(editor), cursor);
	clampCaret(editor);
}

function closeActiveTab(force){
	const tab = getActiveTab();
	if ( !tab ) { return }
	// like Vim: :q leaves a tab with unsaved changes open, :q! closes it
	if ( tab.dirty && !force ) { showMessage("E37: No write since last change (add ! to override)", "error"); return }
	tab.dirty = false;
	closeTab(tab.id);
}

function substituteLines(editor, model, [first, last], separator, rest){
	// :s/pattern/replacement/flags with JavaScript regular expressions; & and \1 in the replacement
	const parts = splitUnescaped(rest, separator);
	const pattern = parts[0] || lastSearch?.pattern;
	if ( !pattern ) { showMessage("E35: No previous regular expression", "error"); return }
	const replacement = (parts[1] || "").replace(/\\(\d)/g, "$$$1").replace(/(^|[^\\])&/g, "$1$$&").replace(/\\&/g, "&").replace(/\\n/g, "\n");
	const flags = parts[2] || "";
	const regex = buildRegExp(pattern, flags.includes("g"), flags.includes("i") ? true : flags.includes("I") ? false : null);
	lastSearch = {pattern, backward: false};
	searchHighlight = true;
	const text = model.text;
	let total = 0;
	let lastLine = null;
	const substitutedLines = [];
	for ( let line = Math.min(last, lineCount(text) - 1); line >= first; line-- ) {
		const current = textModel(editor);
		const start = lineStartOfNumber(current.text, line);
		const end = lineEnd(current.text, start);
		const original = current.text.slice(start, end);
		regex.lastIndex = 0;
		let count = 0;
		const replaced = original.replace(regex, (...m) => { count++; return m[0].replace(new RegExp(regex.source, regex.flags.replace("g", "")), replacement) });
		if ( !count ) { continue }
		total += count;
		lastLine = line;
		substitutedLines.push(line);
		if ( replaced.includes("\n") ) {
			selectRange(current, start, end);
			insertLines(replaced.split("\n"));
		} else {
			// only the changed middle, so the formatting around it stays
			let a = 0;
			while ( a < original.length && a < replaced.length && original[a] === replaced[a] ) { a++ }
			let b = 0;
			while ( b < original.length - a && b < replaced.length - a && original[original.length - 1 - b] === replaced[replaced.length - 1 - b] ) { b++ }
			selectRange(current, start + a, end - b);
			const middle = replaced.slice(a, replaced.length - b);
			if ( middle ) { exec("insertText", middle) } else { exec("delete") }
		}
	}
	if ( !total ) { showMessage(`E486: Pattern not found: ${pattern}`, "error"); return }
	const after = textModel(editor);
	setCaret(after, firstNonBlank(after.text, lineStartOfNumber(after.text, lastLine)));
	changed();
	if ( total > 1 ) { showMessage(`${total} substitutions on ${new Set(substitutedLines).size} lines`) }
}

function splitUnescaped(s, separator){
	const parts = [""];
	for ( let j = 0; j < s.length; j++ ) {
		if ( s[j] === "\\" && s[j + 1] === separator ) { parts[parts.length - 1] += separator; j++; continue }
		if ( s[j] === separator ) { parts.push(""); continue }
		parts[parts.length - 1] += s[j];
	}
	return parts;
}


// search
function escapeRegExp(s){ return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") }

function buildRegExp(pattern, global=true, ignoreCase=null){
	// smartcase: case-insensitive unless the pattern has a capital letter
	const insensitive = ignoreCase ?? !/[A-Z]/.test(pattern.replace(/\\./g, ""));
	const flags = (global ? "g" : "") + (insensitive ? "i" : "") + "u";
	try {
		return new RegExp(pattern.replace(/\\</g, "\\b").replace(/\\>/g, "\\b"), flags);
	} catch {
		return new RegExp(escapeRegExp(pattern), flags);
	}
}

function searchMove(editor, model, i, pattern, backward, count){
	const text = model.text;
	const regex = buildRegExp(pattern);
	const matches = [];
	for ( const match of text.matchAll(regex) ) {
		matches.push(match.index);
		if ( !match[0].length ) { regex.lastIndex++ }
	}
	if ( !matches.length ) { showMessage(`E486: Pattern not found: ${pattern}`, "error"); return }
	let j = i;
	let wrapped = false;
	for ( let n = 0; n < count; n++ ) {
		let next = backward ? [...matches].reverse().find(m => m < j) : matches.find(m => m > j);
		if ( next === undefined ) {
			next = backward ? matches[matches.length - 1] : matches[0];
			wrapped = true;
		}
		j = next;
	}
	searchHighlight = true;
	if ( wrapped ) { showMessage(backward ? "search hit TOP, continuing at BOTTOM" : "search hit BOTTOM, continuing at TOP", "warning") }
	setCaret(model, j);
	scrollCaret(editor, "center");
}

function searchMatches(text, pattern, limit=2000){
	const regex = buildRegExp(pattern);
	const matches = [];
	for ( const match of text.matchAll(regex) ) {
		if ( !match[0].length ) { regex.lastIndex++; continue }
		matches.push({start: match.index, end: match.index + match[0].length});
		if ( matches.length >= limit ) { break }
	}
	return matches;
}

function renderSearch(){
	// highlights the whole matches without touching the DOM (CSS Custom Highlight API):
	// while typing / or ? the matches of the typed pattern (incsearch), then those of the last search (hlsearch)
	if ( !window.CSS?.highlights || typeof Highlight !== "function" ) { return }
	const typing = commandLine && commandLine.kind !== ":" ? ui.indicator.querySelector("input").value : "";
	const pattern = typing || (searchHighlight && !commandLine ? lastSearch?.pattern : "");
	const editor = commandLine?.editor ?? focusedEditor();
	if ( !pattern || !editor ) { clearSearchHighlight(); return }
	const model = textModel(editor);
	const matches = searchMatches(model.text, pattern);
	let current = null;
	if ( typing ) {
		// the match the search will jump to
		const from = commandLine.index;
		current = commandLine.kind === "?"
			? [...matches].reverse().find(m => m.start < from) ?? matches[matches.length - 1]
			: matches.find(m => m.start > from) ?? matches[0];
	} else if ( mode === "normal" ) {
		const caret = caretIndex(model);
		current = matches.find(m => m.start === caret);
	}
	const all = new Highlight();
	const active = new Highlight();
	for ( const match of matches ) {
		const start = positionAt(model, match.start);
		const end = positionAt(model, match.end);
		const range = document.createRange();
		try {
			range.setStart(start.node, start.offset);
			range.setEnd(end.node, end.offset);
		} catch { continue }
		(match === current ? active : all).add(range);
	}
	CSS.highlights.set("vi-search", all);
	CSS.highlights.set("vi-search-current", active);
}

function clearSearchHighlight(){
	CSS.highlights?.delete("vi-search");
	CSS.highlights?.delete("vi-search-current");
}


// windows and tabs (workspace.js)
function editorPanes(){
	return [...document.querySelectorAll("#editor-grid .editor-pane")].filter(pane => pane.querySelector(".editor"));
}

function focusEditorTowards(editor, direction, count=1){
	// the nearest editor on that side that is level with this one, like Neovim's Ctrl+W h j k l
	for ( let n = 0; n < count; n++ ) {
		const from = editor.closest(".editor-pane").getBoundingClientRect();
		const horizontal = direction === "left" || direction === "right";
		let best = null;
		for ( const pane of editorPanes() ) {
			const to = pane.getBoundingClientRect();
			const gap = {left: from.left - to.right, right: to.left - from.right, up: from.top - to.bottom, down: to.top - from.bottom}[direction];
			const overlap = horizontal ? Math.min(from.bottom, to.bottom) - Math.max(from.top, to.top) : Math.min(from.right, to.right) - Math.max(from.left, to.left);
			if ( gap < -1 || overlap <= 0 ) { continue }
			if ( !best || gap < best.gap - 1 || (Math.abs(gap - best.gap) <= 1 && overlap > best.overlap) ) { best = {pane, gap, overlap} }
		}
		if ( !best ) {
			if ( treeTowards(from, direction) ) { focusTree(); return }
			break
		}
		editor = best.pane.querySelector(".editor");
	}
	enterEditor(editor);
}

function focusNextEditor(editor, step){
	const editors = editorPanes().map(pane => pane.querySelector(".editor"));
	const i = editors.indexOf(editor);
	enterEditor(editors[((i + step) % editors.length + editors.length) % editors.length]);
}

function closeEditorWindow(editor){
	// Ctrl+W q: closes the editor, its document stays open in the tab bar
	const pane = typeof panes !== "undefined" && panes.find(p => p.editor === editor);
	if ( !pane ) { return }
	if ( panes.length < 2 ) { showMessage("E444: Cannot close last window", "error"); return }
	closePane(pane);
	enterEditor(focusedPane?.editor);
}

function enterEditor(editor){
	// focuses an editor with its cursor where it was left
	if ( !editor || editor === document.activeElement ) { return }
	editor.focus({preventScroll: true});
	const range = editorRanges.get(editor);
	if ( range && editor.contains(range.startContainer) ) {
		const selection = window.getSelection();
		selection.removeAllRanges();
		selection.addRange(range);
		rememberSelection();
	} else {
		setCaret(textModel(editor), 0);
	}
	clampCaret(editor);
	render();
}

function goToTab(step, absolute=false){
	// gt gT: the next / previous tab, {count}gt: tab number count, in the order of the tab bar
	if ( typeof tabs === "undefined" || !tabs.length ) { return }
	const i = tabs.indexOf(getActiveTab());
	const target = absolute ? step - 1 : ((i + step) % tabs.length + tabs.length) % tabs.length;
	if ( !tabs[target] ) { return }
	switchToTab(tabs[target].id);
	const editor = focusedPane?.editor;
	if ( !editor ) { return }
	if ( editor !== document.activeElement ) { enterEditor(editor) } else {
		// switchToTab restores this tab's saved caret in the reused editor.
		rememberSelection();
		clampCaret(editor);
		render();
	}
}


// the file tree, like Neovim's NeoTree: j k to move, l / Enter to open, h to close, / to filter, Ctrl+W to leave
function inTree(){
	// not the table of contents in it (toc.js)
	return !!document.activeElement?.closest?.("#file-tree") && !document.activeElement.closest(".toc-body");
}

function treeTowards(from, direction){
	// the file tree is on that side of the editor (shown, or hidden on that side)
	const tree = document.getElementById("file-tree");
	if ( !tree ) { return false }
	const side = document.body.dataset.treeSide || "left";
	if ( typeof isFileTreeVisible === "function" && !isFileTreeVisible() ) {
		if ( side !== ({up: "top", down: "bottom"}[direction] || direction) ) { return false }
		showFileTree();
		return true;
	}
	const to = tree.getBoundingClientRect();
	if ( !to.width ) { return false }
	return {left: to.right <= from.left + 1, right: to.left >= from.right - 1, up: to.bottom <= from.top + 1, down: to.top >= from.bottom - 1}[direction];
}

function treeRows(){
	return [...document.querySelectorAll("#file-tree-list .tree-row")].filter(row => row.offsetParent !== null);
}

function focusTree(row=null){
	// the tree showing the table of contents (toc.js): Ctrl+w goes to it
	if ( !row && typeof tocShownInTree === "function" && tocShownInTree() ) { focusTableOfContents(); return }
	const rows = treeRows();
	row = row || rows.find(r => r.classList.contains("active")) || rows[0];
	if ( !row ) { document.getElementById("file-tree-search")?.focus(); return }
	row.focus();
	row.scrollIntoView({block: "nearest"});
	render();
}

function leaveTree(){
	treePending = [];
	if ( typeof closeTreeDrawer === "function" ) { closeTreeDrawer() }
	enterEditor((typeof focusedPane !== "undefined" && focusedPane?.editor) || (lastEditor?.isConnected && lastEditor) || document.getElementById("editor"));
	render();
}

function refocusTreeRow(selector){
	// opening and closing folders rebuilds the tree
	const row = document.querySelector(`#file-tree-list ${selector}`);
	focusTree(row);
}

function onTreeClick(e){
	// a document opened with a click goes to the editor, like l / Enter: the clicked row is rebuilt and the
	// focus would fall to the page, where vi gets no keys (Ctrl / Shift+click only select)
	// the path still has the row after the click rebuilt the tree
	const row = e.composedPath().find(el => el.classList?.contains("tree-document"));
	if ( e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || !row?.dataset.name ) { return }
	leaveTree();
}

function openTreeRow(row){
	if ( row.classList.contains("tree-folder") ) {
		const folder = row.parentElement.dataset.folder;
		row.click();
		refocusTreeRow(`[data-folder="${CSS.escape(folder)}"] > .tree-row`);
	} else if ( row.dataset.name ) {
		openDocumentFromTree(row.dataset.name);
		leaveTree();
	}
}

function onTreeKeydown(e){
	const search = e.target.id === "file-tree-search";
	const key = keyName(e);
	if ( !key || e.metaKey || e.altKey ) { return }
	const take = () => { e.preventDefault(); e.stopPropagation() };
	if ( treePending[0] === "<C-w>" ) {
		take();
		treePending = [];
		const command = key.replace(/^<C-(.)>$/, "$1");
		if ( ["h", "j", "k", "l", "w", "W", "p", "ArrowLeft", "ArrowDown", "ArrowUp", "ArrowRight"].includes(command) ) { leaveTree() } else { render() }
		return
	}
	if ( key === "<C-w>" ) { take(); treePending = ["<C-w>"]; render(); return }
	if ( search ) {
		// the filter: typing filters the tree, Enter opens the first match, Esc / arrows go back to the rows
		if ( key === "Enter" ) {
			take();
			const first = treeRows().find(row => row.dataset.name);
			if ( first ) { openTreeRow(first) }
		} else if ( key === "ArrowDown" || key === "<C-n>" || key === "<C-j>" ) {
			take();
			focusTree(treeRows()[0]);
		} else if ( key === "Escape" ) {
			take();
			focusTree();
		}
		return
	}
	if ( !e.target.classList.contains("tree-row") ) { return }
	const row = e.target;
	const rows = treeRows();
	const i = rows.indexOf(row);
	const pendingG = treePending[0] === "g";
	treePending = [];
	switch ( key ) {
	case "j": case "ArrowDown": take(); focusTree(rows[Math.min(i + 1, rows.length - 1)]); return;
	case "k": case "ArrowUp": take(); focusTree(rows[Math.max(i - 1, 0)]); return;
	case "G": take(); focusTree(rows[rows.length - 1]); return;
	case "g":
		take();
		if ( pendingG ) { focusTree(rows[0]) } else { treePending = ["g"]; render() }
		return;
	case "l": case "o": case "Enter": case "ArrowRight": {
		take();
		const expanded = row.parentElement.getAttribute("aria-expanded") === "true";
		if ( key !== "Enter" && key !== "o" && row.classList.contains("tree-folder") && expanded ) { focusTree(rows[i + 1]); return }
		openTreeRow(row);
		return;
	}
	case "h": case "ArrowLeft": {
		take();
		if ( row.classList.contains("tree-folder") && row.parentElement.getAttribute("aria-expanded") === "true" ) { openTreeRow(row); return }
		const parent = row.parentElement.parentElement.closest("[data-folder]");
		if ( parent ) { focusTree(parent.querySelector(":scope > .tree-row")) }
		return;
	}
	case "/": take(); document.getElementById("file-tree-search").focus(); return;
	case "Escape": render(); return;   // workspace.js clears the selection
	}
}


// scrolling
let scrollFollowFrame = 0;
let userScrollAt = -Infinity;           // the last wheel turn or finger move: the scrolls after it are the user's
let scrollbarPressed = false;           // a scrollbar is held

function onUserScroll(){
	userScrollAt = performance.now();
}

function onScrollbarPress(e){
	// a press on the scroller itself, not on what is in it: its scrollbar
	if ( !e.target.classList?.contains("pane-scroll") ) { return }
	scrollbarPressed = true;
	document.addEventListener("pointerup", () => { scrollbarPressed = false }, {once: true, capture: true});
}

function onScroll(e){
	// like Vim: scrolled out of sight by the user (the wheel, a finger, the scrollbar), the cursor goes to the top / bottom
	// line in sight; the app's own scrolls (to a heading, a match) leave it
	if ( mode !== "normal" || pending.length || scrollFollowFrame ) { return }
	if ( !scrollbarPressed && performance.now() - userScrollAt > 600 ) { return }
	const editor = focusedEditor();
	const scroller = editor?.closest(".pane-scroll");
	if ( !scroller || e.target !== scroller ) { return }
	scrollFollowFrame = requestAnimationFrame(() => {
		scrollFollowFrame = 0;
		if ( mode === "normal" && focusedEditor() === editor ) { keepCaretInSight(editor, scroller) }
	});
}

function keepCaretInSight(editor, scroller){
	const model = textModel(editor);
	const index = caretIndex(model);
	if ( index === null ) { return }
	const rect = characterRect(model, index);
	const box = scroller.getBoundingClientRect();
	// the floating headings cover the top (floatingheadings.js)
	const top = box.top + (parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
	if ( !rect || (rect.bottom > top && rect.top < box.bottom) ) { return }
	const above = rect.bottom <= top;
	const lineHeight = lineHeightOf(editor);
	const style = getComputedStyle(editor);
	const editorBox = editor.getBoundingClientRect();
	const x = editorBox.left + (parseFloat(style.paddingLeft) || 0) + 1;
	// from the edge inwards, a line at a time, to the first point on the text
	for ( let n = 0; n < 20; n++ ) {
		const y = above ? top + lineHeight * (n + .5) : box.bottom - lineHeight * (n + .5);
		if ( y < top || y > box.bottom ) { break }
		const point = pointAt(x, y);
		if ( !point || !editor.contains(point.node) ) { continue }
		const target = indexAt(model, point.node, point.offset);
		if ( target === null || target === undefined ) { continue }
		const targetRect = characterRect(model, target);
		// a line cut by the edge isn't in sight
		if ( targetRect && (targetRect.top < top - 1 || targetRect.bottom > box.bottom + 1) ) { continue }
		setCaret(model, target);
		clampCaret(editor);
		renderCursor();
		return
	}
}

function pointAt(x, y){
	// {node, offset} of the text at a point of the window
	if ( document.caretPositionFromPoint ) {
		const position = document.caretPositionFromPoint(x, y);
		return position ? {node: position.offsetNode, offset: position.offset} : null;
	}
	const range = document.caretRangeFromPoint?.(x, y);
	return range ? {node: range.startContainer, offset: range.startOffset} : null;
}

function lineHeightOf(editor){
	const style = getComputedStyle(editor);
	return parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 16) * 1.4;
}

function scrollCaret(editor, block="nearest"){
	const scroller = editor.closest(".pane-scroll");
	const selection = window.getSelection();
	if ( !scroller || !selection.rangeCount ) { return }
	const range = selection.getRangeAt(0).cloneRange();
	range.collapse(selection.focusNode === range.startContainer && selection.focusOffset === range.startOffset);
	// a caret between blocks (on a rule) has no rect of its own: the editor's would scroll to its top. Safari even
	// gives one, at the document's first rule, so a caret in an element (not in text) is measured by the model
	let rect = selection.focusNode.nodeType === Node.TEXT_NODE ? range.getClientRects()[0] : null;
	if ( !rect || (!rect.height && !rect.top && !rect.left) ) {
		const model = textModel(editor);
		const index = caretIndex(model);
		rect = (index !== null && characterRect(model, index)) || elementOf(selection.focusNode).getBoundingClientRect();
	}
	const box = scroller.getBoundingClientRect();
	const margin = lineHeightOf(editor) * 2;
	let delta = 0;
	if ( block === "center" ) { delta = rect.top - (box.top + box.height / 2) }
	else if ( block === "start" ) { delta = rect.top - box.top - margin }
	else if ( block === "end" ) { delta = rect.bottom - box.bottom + margin }
	else if ( rect.top < box.top + margin ) { delta = rect.top - box.top - margin }
	else if ( rect.bottom > box.bottom - margin ) { delta = rect.bottom - box.bottom + margin }
	if ( delta ) { scroller.scrollTop += delta }
}

function showMessage(text, type="info"){
	// Vim's message line: next to the mode, gone after a moment or with the next key
	ui.message.textContent = text;
	ui.message.title = text;
	ui.message.dataset.type = type;
	ui.message.hidden = false;
	clearTimeout(ui.messageTimer);
	ui.messageTimer = setTimeout(hideMessage, type === "error" ? 4000 : 2500);
}

function hideMessage(){
	if ( ui.message ) { ui.message.hidden = true }
}


// :help
const helpSections = [
	["Modes", [
		["i a I A o O", "INSERT before / after the cursor, at the line start / end (of the wrapped line with Word-wrap navigation on), on a new line below / above"],
		["Esc, Ctrl+[", "back to NORMAL (the Esc button on phones, see Settings)"],
		["v V", "VISUAL, V-LINE"],
		["R", "REPLACE: typing overwrites"],
		[": / ?", "command line, search forward / backward"],
	]],
	["Moving (with a count: 3j, 2w)", [
		["h j k l, arrows", "like the arrow keys: j / k follow wrapped lines (lines of the text with Word-wrap navigation off in Settings)"],
		["h j k l, arrows in a table", "from cell to cell; past the top or left edge to the line before the table, past the bottom or right edge to the line after it"],
		["gj gk", "down / up a wrapped line"],
		["w b e ge, W B E gE", "words, WORDS (separated by spaces only)"],
		["0 ^ $ g_", "line start, first character, line end, last character"],
		["gg G, 5G, :5", "first / last line, line 5"],
		["{ }", "previous / next empty line"],
		["]m [m", "next heading of the same level or higher, start of the section / previous heading"],
		["]]m [[m", "next / previous heading of any level"],
		["f F t T + char, ; ,", "to / before a character on the line, repeat, repeat backward"],
		["%", "matching bracket"],
		["Ctrl+d Ctrl+u, zz zt zb", "half a page down / up, scroll the cursor to the middle / top / bottom"],
		["Space", "on a heading or a list item with nested items: fold / unfold it"],
	]],
	["Editing", [
		["x X, s S", "delete a character after / before, change a character / the line"],
		["r + char, ~", "replace a character, toggle its case"],
		["dd cc yy >> <<", "delete, change, yank (copy), indent, outdent lines"],
		["dc", "delete the list item with its nested items (bulleted, numbered, checklists)"],
		["D C Y", "delete, change, yank to the line end"],
		["p P", "paste after / before"],
		["J gJ", "join with the next line, without the space"],
		["u Ctrl+r", "undo, redo"],
		[".", "repeat the last change"],
		["Tab", "check / uncheck the checklist item"],
	]],
	["Operators", [
		["d c y > < g~ gu gU", "delete, change, yank, indent, outdent, toggle case, lower case, upper case"],
		["+ a motion", "dw, c$, y2j, gUiw ..."],
		["+ a text object", "iw aw (word), i\" a\" i' a' (quotes), i( a( i[ i{ i< (brackets), ip ap (paragraph)"],
	]],
	["VISUAL", [
		["motions, iw ap ...", "grow the selection"],
		["o", "go to the other end"],
		["d y c > < ~ u U J r p", "act on the selection"],
		[":", "command on the selected lines ( :'<,'>s/a/b/ )"],
	]],
	["Search", [
		["/text ?text", "search forward / backward: regular expressions, case-insensitive unless there's a capital letter"],
		["n N", "next / previous match"],
		["* #", "the word under the cursor, forward / backward"],
	]],
	["Editors and tabs", [
		["Ctrl+w h j k l", "go to the editor on the left / below / above / on the right"],
		["Ctrl+w w W", "next / previous editor"],
		["Ctrl+w s v", "split the editor"],
		["Ctrl+w q c", "close the editor, its document stays in the tab bar"],
		["gt gT, 3gt", "next / previous tab, tab 3"],
	]],
	["Documents (TREE, like NeoTree)", [
		["Ctrl+w h l k j", "from the editor next to it: go to the documents (left / right / above / below), opened if hidden"],
		["j k, gg G", "next / previous row, first / last row"],
		["l Enter o, h", "open the document or folder, close the folder / go to its folder"],
		["/", "filter the documents: Enter opens the first one, Esc goes back to the rows"],
		["Ctrl+w h l k j w", "back to the editor"],
	]],
	["Commands", [
		[":w", "save"],
		[":wa", "save all documents"],
		[":q :q!", "close the tab (not with unsaved changes), close it anyway"],
		[":qa :qa!", "close all tabs but the unsaved ones, close all tabs"],
		[":wq :x", "save and close the tab"],
		[":e name", "open a document: the matching documents are listed, Tab / Shift+Tab, Ctrl+N / Ctrl+P or arrows pick one"],
		[":vs :sp", "split the editor"],
		[":s/a/b/g :%s/a/b/gi", "replace on the line / everywhere (g: all on a line, i: ignore case)"],
		[":d :y, :2,5d", "delete, yank lines"],
		[":5", "go to line 5"],
		[":h0 :h1 :h2 :h3 :h4", "text, heading 1 to 4 (on the selected lines from VISUAL)"],
		[":tree :FileExplorer", "show the documents and go to them (TREE)"],
		[":toc :TableOfContents", "show the table of contents and go to it: j / k, Enter goes to the heading, Esc back"],
		[":table 3 2 :table 3 2 no", "add a table: columns, rows, headers (true / false, yes / no, 1 / 0); :table alone opens the widget"],
		[":script :script name", "add a script's button at the end of the line with the Script wizard, run the script of that name"],
		[":lines", "line numbers on / off"],
		[":f :focus", "focus mode on / off: only the text; Esc Esc in NORMAL or the faint x leaves it"],
		[":h :help", "this help"],
		[":ab", "after the first letter the matching commands are listed: Ctrl+N / Ctrl+P, Tab or arrows pick one, a click runs it"],
		["Up Down", "in the command line: the previous / next command or search that starts with what is typed (Settings: Command history)"],
		["q, Esc", "close pop-ups (this help, Settings, menus); Esc in any mode"],
	]],
];

function showHelp(){
	const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
	const keys = (s) => s.split(/(, | )/).map(part => /^(, | )$/.test(part) || part === "+" || /^[a-z]+$/.test(part) && part.length > 2 ? escape(part) : `<kbd>${escape(part)}</kbd>`).join("");
	const html = helpSections.map(([title, rows]) => `
		<h3>${escape(title)}</h3>
		<table class="data vi-help"><tbody>
			${rows.map(([k, description]) => `<tr><td>${keys(k)}</td><td>${escape(description)}</td></tr>`).join("")}
		</tbody></table>`).join("");
	closeAllModals();
	createModal("Vi help", `<p class="muted small">Vi mode works like Neovim. Turn it off in Settings.</p>${html}`);
}

if ( typeof viModeEnabled !== "function" || viModeEnabled() ) { WriteVi.enable() }
})();
