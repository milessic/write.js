const baseTitle = "Write.JS";
const userLoggedInKey = "__userLoggedIn__";
const userConsentKey = "__userConsent__";
const lastOpenedKey= "__lastOpened__";
const docPrefix = "__doc__";
const autosaveKey = "__autosave__"; // "1" when documents are saved as they are typed (Settings), goes with the notebook
const spellcheckKey = "__spellcheck__"; // "0" when the browser's spell check is off in the editors (Settings), goes with the notebook
const focusModeKey = "__focusMode__"; // "editors" when focus mode shows every opened tab, else only the focused document (Settings), goes with the notebook
const formattingBarKey = "__formattingBar__"; // "0" when the formatting toolbar is hidden (Settings), goes with the notebook
const openedDocsModeKey = "__openedDocsMode__"; // {desktop, handheld}: "tabs" or "hamburger", how the opened documents are shown (Settings, workspace.js), goes with the notebook
const topBarKey = "__topBar__"; // "1" when the top navigation bar is shown, else Save and the menu are on the toolbar (Settings), goes with the notebook
const headingBreaksKey = "__headingBreaks__"; // "0" disables automatic heading rules (Settings), goes with the notebook
const headingBreakLevelsKey = "__headingBreakLevels__"; // comma-separated heading tags, H1 by default
const syncPendingKey = "__syncPending__"; // set while there are changes that couldn't reach the cloud (offline)
const syncBaseKey = "__syncBase__"; // {key: hash} of what the cloud held at the last sync of the notebook as a whole, before cloudsync.js
const cloudSyncKey = "__cloudSync__"; // {notebookId, meta, docs: {id: {version, hash}}, lastSync}: what the cloud held at the last sync (cloudsync.js)
const themeCookie = "theme";
const viModeKey = "__viMode__"; // "1" when the vi keybindings are on (Settings), this device only
const autoDetectKey = "__autoDetect__"; // {enabled, rules} for markdown typed into formatting (Settings, autodetect.js), goes with the notebook
const headingFoldingKey = "__headingFolding__"; // "0" when collapsing sections by their headings is off (Settings, folding.js), goes with the notebook
const saveDocumentFoldsKey = "__saveDocumentFolds__"; // "0" when collapsed headings and list items aren't saved with the document (Settings, folding.js), goes with the notebook
const saveContentsFoldsKey = "__saveContentsFolds__"; // "0" when what is collapsed in the table of contents isn't remembered (Settings, toc.js), goes with the notebook
const listFoldingKey = "__listFolding__"; // "0" when collapsing list items with nested items is off (Settings, folding.js), goes with the notebook
const autoCheckParentsKey = "__autoCheckParents__"; // "0" when a checklist item isn't checked with all its nested items (Settings, checklist.js), goes with the notebook
const lineNumbersKey = "__lineNumbers__"; // "1" when the line numbers show left of the text (Settings, linenumbers.js), goes with the notebook
const tocHeadingsKey = "__tocHeadings__"; // the heading levels listed in the table of contents, e.g. [1, 2] (Settings, toc.js), goes with the notebook
const tableCopyKey = "__tableCopy__"; // "html" when a copied table's text is its HTML, else Markdown (Settings, tables.js), goes with the notebook
const viWrapNavigationKey = "__viWrapNavigation__"; // "0" when vi's j / k move by the lines of the text like Vim, not by the wrapped lines (Settings), goes with the notebook
const viAltEscKey = "__viAltEsc__"; // the keys that also work as Esc in vi, e.g. ["j", "k"] or ["<C-Space>"] (Settings), goes with the notebook
const viHistoryLimitKey = "__viHistoryLimit__"; // how many commands and searches vi's command line remembers, 0-9999 (Settings), goes with the notebook
const viHistoryKey = "__viHistory__"; // {":": [command], "/": [search]}, oldest first: vi's command line history, this device only
const viHistoryLimitDefault = 100;
const openLinksKey = "__openLinks__"; // "browser" when https:// links of the installed app (Add to Dock, Install) open in the system's browser, else as links always did (Settings), goes with the notebook
const viEscButtonKey = "__viEscButton__"; // "1" shows the vi Esc button on touch screens, this device only
const viScriptUrl = document.currentScript?.dataset.viSrc || "static/vi.js"; // content-versioned by the server, see utils/static_files.py
const docWindowParam = "window";
// ?window={document id}: the document on its own, in a browser window (tab) of its own (docwindow.js)
const docWindowId = new URLSearchParams(window.location.search).get(docWindowParam);
const isDocWindow = Boolean(docWindowId);

let autosaveEnabled = 0;
let documentNames = [];
let caretPosition = null;
let lastEditorRange = null; // last caret/selection inside #editor, kept while focus is elsewhere (e.g. a modal)
let selection = null;
let wordCounterEnabled = true;
let indentSize = 4;
let userLoggedIn = getUserLoggedIn();

const notificationTimeoutShort = 1500;
const notificationTimeout = 3000;
const notificationTimeoutLong = 10000;
const base64icon = `data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9ImN1cnJlbnRDb2xvciIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGNsYXNzPSJmZWF0aGVyIGZlYXRoZXItZWRpdCI+PHBhdGggZD0iTTExIDRINGEyIDIgMCAwIDAtMiAydjE0YTIgMiAwIDAgMCAyIDJoMTRhMiAyIDAgMCAwIDItMnYtNyI+PC9wYXRoPjxwYXRoIGQ9Ik0xOC41IDIuNWEyLjEyMSAyLjEyMSAwIDAgMSAzIDNMMTIgMTVsLTQgMSAxLTQgOS41LTkuNXoiPjwvcGF0aD48L3N2Zz4=`
const softReturnText = `
`


// Apple devices (iPadOS says it is a Mac) put window controls top-left: focus mode's x goes there (styles.css)
document.body.classList.toggle("apple-platform",
	/mac|iphone|ipad|ipod/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent));
// set before anything is drawn: the document window never shows the app around the document
document.body.classList.toggle("doc-window", isDocWindow);

let userConsent = localStorage.getItem(userConsentKey);

document.querySelector("body").classList.add("transitions-enabled");
const fontStyleMark = `
	<link rel="preconnect" href="https://fonts.googleapis.com">
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
	<link href="https://fonts.googleapis.com/css2?family=Cousine:ital,wght@0,400;0,700;1,400;1,700&display=swap" rel="stylesheet">`

if ( userConsent ){
	loadAutosaveSetting();
	documentNames = getDocumentNamesFromLocalStorage();
}

let boldState = false;
let italicState = false;
let underlineState = false;
let isLowWidthViewport = false;
applySpellcheckSetting();
handleWidth();

// Setup elements
let editorObject = document.getElementById("editor"); // the focused editor; workspace.js moves it between split editors
const documentNameObject = document.getElementById("doc-name");



// set document onload
window.addEventListener("load", function() { 
	userConsentModal();
	if ( userConsent ) { isDocWindow ? openDocWindow() : loadLastOpenedDocument() } // docwindow.js
	applyViMode();
	if ( wordCounterEnabled ){
		handleWordCounter();
	};
	handleQueries();
	setTimeout(()=>{
		createNotification("This is a development environemnt!<hr>In case of questions: <button class='btn small' id='this-is-dev-btn'>Contact Write.JS</button>","warning", notificationTimeoutLong*2, true);
		document.getElementById("this-is-dev-btn").addEventListener("click", () => {
			const a = document.createElement("a");
			a.href = 'mailto:writejs.help@gmail.com?subject=Write.JS question';
			document.body.appendChild(a);
			a.click();
			a.remove();
		})
	}, 4000)
})

// Setup Events
window.addEventListener("resize", handleWidth);
window.addEventListener("keydown", handleMobileScrollEvent);
document.getElementById("editor-grid").addEventListener('keydown', (e) => {performAutoSave();changeTabBehavior(e);handleHeadingBreakEnter(e);handleCodeBlockArrowDown(e)});
// capture: before the caret moves with the arrow
document.getElementById("editor-grid").addEventListener('keydown', handleListItemMove, true);
document.getElementById("editor-grid").addEventListener('click', updateCaretPosition);
document.getElementById("editor-grid").addEventListener('paste', handlePasteLinkOnSelection);
document.getElementById("editor-grid").addEventListener('paste', handlePasteListIntoList);
// formatting shortcuts and undo change the line's style without moving the caret
document.getElementById("editor-grid").addEventListener('input', updateBlockSelect);
// Chrome's styled spans, before anything else reads the line
document.getElementById("editor-grid").addEventListener('input', (e) => { if ( e.target.classList?.contains("editor") ) { removeInlineStyles(e.target) } }, true);
document.getElementById("editor-grid").addEventListener("beforeinput", handleRuleInput);
document.getElementById("editor-grid").addEventListener('beforeinput', handleListItemBackspace);
document.getElementById("editor-grid").addEventListener('keyup', (e) => {updateCaretPosition();handleWordCounter()});
document.getElementById("new-doc-btn").addEventListener('click', createNewDocument);
document.getElementById('editor-grid').addEventListener('click', focusEditor);
document.getElementById("settings-btn").addEventListener("click", createSettingsModal);
document.getElementById("offline-btn").addEventListener("click", createOfflineModal);
document.addEventListener("selectionchange", () => {
	const selection = window.getSelection();
	if ( selection.rangeCount && document.getElementById("editor").contains(selection.anchorNode) ){
		lastEditorRange = selection.getRangeAt(0).cloneRange();
		updateBlockSelect();
	}
	revealCaretBetweenBlocks();
});

function revealCaretBetweenBlocks(){
	// a caret right in an editor, between two of its lines (on a rule): Safari scrolls to the document's first rule
	// instead of to it, so the view jumps to the top. The line next to the caret is brought back into sight.
	const selection = window.getSelection();
	if ( !selection.rangeCount || !selection.isCollapsed ) { return }
	const editor = selection.focusNode;
	if ( editor?.nodeType !== Node.ELEMENT_NODE || !editor.classList.contains("editor") ) { return }
	const offset = selection.focusOffset;
	requestAnimationFrame(() => {
		if ( selection.focusNode !== editor || selection.focusOffset !== offset ) { return }
		const line = [editor.childNodes[offset], editor.childNodes[offset - 1]].find(n => n?.nodeType === Node.ELEMENT_NODE && n.getClientRects().length);
		const scroller = editor.closest(".pane-scroll");
		if ( !line || !scroller ) { return }
		const rect = line.getBoundingClientRect();
		const box = scroller.getBoundingClientRect();
		const top = box.top + (parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
		if ( rect.bottom <= top || rect.top >= box.bottom ) { line.scrollIntoView({ block: "nearest" }) }
	});
}
document.getElementById("hamburger-menu").addEventListener("click", toggleMenu);
// document.getElementById("export-btn").addEventListener("click", exportDocument);
document.getElementById("save-btn").addEventListener("click", saveDocumentToLocalStorage);
// workspace.js loads after this file, so its functions are looked up on click
// the explorer has no close button of its own: this item opens and closes it (workspace.js)
document.getElementById("open-doc-btn").addEventListener("click", () => toggleFileTree());
document.getElementById("toc-btn").addEventListener("click", () => openTableOfContents()); // toc.js
document.getElementById("import-doc-btn").addEventListener("click", importDocument);
applyFormattingBarSetting(); // also places Save and the menu (applyTopBarSetting)
document.getElementById("focus-mode-btn").addEventListener("click", () => toggleFocusMode(true));
// the document window's x closes the window (docwindow.js)
document.getElementById("focus-exit-btn").addEventListener("click", () => isDocWindow ? closeDocWindow() : toggleFocusMode(false));
document.addEventListener("keydown", handleFocusModeEscape);
// capture, and registered before vi.js loads: Esc closes the pop-ups before vi or anything else reads it
document.addEventListener("keydown", handlePopupEscape, true);
document.getElementById("contact").addEventListener("click", () => createNotification("Thank you!", 'info'))
documentNameObject.addEventListener("change", updateTitle);
// toolbar
document.querySelectorAll(".block-select").forEach(initBlockSelect);
document.getElementById("tb-btn-hr").addEventListener("click", () => { formatText("hr") } );
document.getElementById("tb-btn-code").addEventListener("click", () => { formatText("code") } );
document.getElementById("tb-btn-bold").addEventListener("click", () => { formatText("bold") } );
document.getElementById("tb-btn-italic").addEventListener("click", () => { formatText("italic") } );
document.getElementById("tb-btn-underline").addEventListener("click", () => { formatText("underline") } );
document.getElementById("tb-btn-link").addEventListener("click", () => { formatText("a") } );


function formatText(command) {
    const editor = document.getElementById("editor");

    if (command === "bold") {
        document.execCommand("bold", false, null);
    } else if (command === "italic") {
        document.execCommand("italic", false, null);
    } else if (command === "underline") {
        document.execCommand("underline", false, null);
    } else if (["h1", "h2", "h3", "h4", "div"].includes(command)) {
		formatBlockWithHeadingBreaks(command);
	} else if (command === "ul") {
		// on checklist items it only takes the checkboxes away (checklist.js)
		if ( !taskItemsToBullets() ) { document.execCommand("insertUnorderedList", false, null) }
    } else if (command === "ol") {
        document.execCommand("insertOrderedList", false, null);
    } else if (command === "hr") {
        document.execCommand("insertHorizontalRule", false, null);
		simulateEnter()
		moveRulesOutOfLines(document.getElementById("editor"));
    } else if (command === "code") {
        document.execCommand("formatBlock", false, "pre");
    } else if (command === "table") {
		// the widget or the table's menu keep the focus (tables.js)
		openTableTool();
		return
    } else if (command === "inline-code") {
        document.execCommand("formatBlock", false, "code");
    } else if (command === "a"){
		createInsertLinkModal();
	} else if ( command === "image" ) {
		// picked, uploaded, then added as a line (images.js)
		insertImageIntoText();
		return
	} else if ( command === "script" ) {
		// the wizard keeps the focus (scripting.js)
		openScriptWizard();
		return
	} else if (command === "softreturn"){
		injectIntoDocument(softReturnText, false);
		adjustSelectionRange(1);
	} else if (command === "inserttab") {
		insertTab();
	} else if ( command === "checkbox" ) {
		toggleChecklist();
	} else {
		console.error("Not supported command - ", command);
	}
	focusEditor();
	performAutoSave();
}

// toolbar dropdowns (text style, lists, more): each option runs its data-block through formatText.
// The text style one also follows the block under the caret (updateBlockSelect)
function initBlockSelect(select){
	const btn = select.querySelector(".block-select-btn");
	const menu = select.querySelector(".block-select-menu");
	const options = [...menu.querySelectorAll("[data-block]")];
	const close = () => {
		menu.classList.remove("menu-opened");
		btn.setAttribute("aria-expanded", "false");
	};
	const open = () => {
		menu.classList.add("menu-opened");
		btn.setAttribute("aria-expanded", "true");
	};
	// mousedown keeps the editor's selection (and the phone keyboard) while picking
	select.addEventListener("mousedown", (e) => e.preventDefault());
	btn.addEventListener("click", () => menu.classList.contains("menu-opened") ? close() : open());
	for ( const option of options ) {
		option.addEventListener("click", () => {
			close();
			formatText(option.dataset.block);
		});
	}
	select.addEventListener("keydown", (e) => {
		const index = options.indexOf(document.activeElement);
		if ( e.key === "Escape" ) {
			close();
			btn.focus();
		} else if ( e.key === "ArrowDown" || e.key === "ArrowUp" ) {
			e.preventDefault();
			open();
			const step = e.key === "ArrowDown" ? 1 : -1;
			const selected = options.findIndex(o => o.getAttribute("aria-selected") === "true");
			const next = index !== -1 ? index + step : selected !== -1 ? selected : step === 1 ? 0 : -1;
			options[(next + options.length) % options.length].focus();
		}
	});
	document.addEventListener("click", (e) => { if ( !select.contains(e.target) ) { close() } });
}

function updateBlockSelect(){
	// the text style of the caret's line; with the focus elsewhere, of where the caret was in the focused editor
	const selection = window.getSelection();
	const editor = document.getElementById("editor");
	let node = null;
	if ( selection.rangeCount && editor.contains(selection.anchorNode) ) {
		node = selection.anchorNode;
	} else if ( lastEditorRange && editor.contains(lastEditorRange.startContainer) ) {
		node = lastEditorRange.startContainer;
	}
	const element = node && (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement);
	const heading = element?.closest("h1, h2, h3, h4");
	const block = heading && editor.contains(heading) ? heading.tagName.toLowerCase() : "div";
	for ( const option of document.querySelectorAll("#tb-block-select [data-block]") ) {
		const selected = option.dataset.block === block;
		option.setAttribute("aria-selected", String(selected));
		if ( selected ) { document.getElementById("tb-block-label").textContent = option.dataset.label }
	}
}

function headingBreaksEnabled(){
	return !validateUserConsent(false) || localStorage.getItem(headingBreaksKey) !== "0";
}

function headingBreakLevels(){
	const stored = validateUserConsent(false) ? localStorage.getItem(headingBreakLevelsKey) : null;
	// Keep the previous all-headings behavior for notebooks that explicitly enabled it.
	return (stored ?? (validateUserConsent(false) && localStorage.getItem(headingBreaksKey) === "1" ? "h1,h2,h3,h4" : "h1"))
		.split(",").filter(tag => /^h[1-4]$/.test(tag));
}

function headingNeedsBreak(heading){
	return headingBreaksEnabled() && headingBreakLevels().includes(heading.tagName.toLowerCase());
}

function isHeadingBreak(el){
	return el?.tagName === "HR" && el.classList.contains("heading-break");
}

function headingsInSelection(editor){
	const selection = window.getSelection();
	if ( !selection.rangeCount ) { return [] }
	const range = selection.getRangeAt(0);
	return [...editor.querySelectorAll("h1, h2, h3, h4")].filter(h => range.intersectsNode(h));
}

function formatBlockWithHeadingBreaks(tag){
	// the auto-inserted <hr> (.heading-break) goes away with its heading; a manually inserted one stays
	restoreEditorSelection();
	const editor = document.getElementById("editor");
	// checklist items are only ever Text (checklist.js)
	if ( tag !== "div" && selectionHasTaskItems(editor) ) { return }
	// so is a line with a script's button (scripting.js)
	if ( tag !== "div" && typeof selectionHasScriptActivators === "function" && selectionHasScriptActivators(editor) ) {
		createNotification("A line with a script's button stays text, it can't be a heading", "warning", notificationTimeout);
		return
	}
	const breaks = headingsInSelection(editor).map(h => h.nextElementSibling).filter(isHeadingBreak);
	document.execCommand("formatBlock", false, tag);
	moveHeadingsOutOfLines(editor);
	for ( const hr of breaks ) {
		if ( !hr.previousElementSibling?.matches("h1, h2, h3, h4") || !headingNeedsBreak(hr.previousElementSibling) ) { hr.remove() }
	}
	if ( tag === "div" || !headingBreaksEnabled() ) { return }
	for ( const heading of headingsInSelection(editor) ) {
		if ( !headingNeedsBreak(heading) || heading.nextElementSibling?.tagName === "HR" ) { continue }
		const hr = document.createElement("hr");
		hr.className = "heading-break";
		heading.after(hr);
	}
}

function handleHeadingBreakEnter(e){
	// Enter at the end of a heading starts the new line under its break, not between the two
	if ( e.key !== "Enter" || e.shiftKey || e.defaultPrevented ) { return }
	const selection = window.getSelection();
	if ( !selection.rangeCount || !selection.isCollapsed ) { return }
	const range = selection.getRangeAt(0);
	const node = range.startContainer;
	const heading = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).closest("h1, h2, h3, h4");
	if ( !heading || !document.getElementById("editor").contains(heading) ) { return }
	const hr = heading.nextElementSibling;
	if ( hr?.tagName !== "HR" ) { return }
	const rest = document.createRange();
	rest.selectNodeContents(heading);
	rest.setStart(range.startContainer, range.startOffset);
	if ( rest.toString() !== "" ) { return }
	e.preventDefault();
	const line = document.createElement("div");
	line.appendChild(document.createElement("br"));
	hr.after(line);
	const caret = document.createRange();
	caret.setStart(line, 0);
	caret.collapse(true);
	selection.removeAllRanges();
	selection.addRange(caret);
	performAutoSave();
}

function handleCodeBlockArrowDown(e){
	// ArrowDown on the last line of a code block that ends the document leaves it for a new plain line
	if ( e.key !== "ArrowDown" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented ) { return }
	const selection = window.getSelection();
	if ( !selection.rangeCount || !selection.isCollapsed ) { return }
	const editor = document.getElementById("editor");
	const node = selection.anchorNode;
	const pre = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest("pre");
	if ( !pre || !editor.contains(pre) ) { return }
	// with anything under the block, the browser moves there by itself
	for ( let el = pre; el !== editor; el = el.parentNode ) {
		for ( let next = el.nextSibling; next; next = next.nextSibling ) {
			if ( next.nodeType === Node.ELEMENT_NODE || next.textContent.trim() !== "" ) { return }
		}
	}
	const range = selection.getRangeAt(0);
	const rest = document.createRange();
	rest.setStart(range.startContainer, range.startOffset);
	rest.setEnd(pre, pre.childNodes.length);
	const after = rest.cloneContents();
	if ( after.lastChild?.nodeName === "BR" ) { after.lastChild.remove() } // the browser's filler of an empty last line
	if ( after.querySelector("br") || after.textContent.includes("\n") ) { return }
	// a long last line wraps: only its bottom row leaves the block
	const caretRect = range.getBoundingClientRect();
	const endRect = rest.getBoundingClientRect();
	if ( caretRect.height && endRect.height && caretRect.bottom < endRect.bottom - 2 ) { return }
	e.preventDefault();
	const line = document.createElement("div");
	line.appendChild(document.createElement("br"));
	pre.after(line);
	const caret = document.createRange();
	caret.setStart(line, 0);
	caret.collapse(true);
	selection.removeAllRanges();
	selection.addRange(caret);
	performAutoSave();
}

function themeSettingsHtml(){
	// milessic-themes license: the styling must credit milessic-themes with a link to its server
	const themesOrigin = document.body.dataset.themesUrl;
	if ( typeof MilessicThemes === "undefined" ) {
		return `<p class="muted small">Themes are unavailable right now, using the default Write.js theme.</p>`;
	}
	return `<div id="theme-picker"></div>`
		+ (themesOrigin ? `<p class="muted small">Themes from <a id="themes-attribution" href="${themesOrigin}" target="_blank" rel="noopener">milessic-themes</a></p>` : "");
}

function colorModeSettingsHtml(){
	// colormode.js: Auto follows the device's light/dark mode
	if ( typeof WriteColorMode === "undefined" ) { return "" }
	const mode = WriteColorMode.get();
	return `<label class="color-mode-setting">Light mode
		<select id="setting-color-mode">
			${[["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]].map(([value, label]) => `<option value="${value}"${mode === value ? " selected" : ""}>${label}</option>`).join("")}
		</select> <span class="muted small">(this device only)</span></label>
	<p class="muted small">Auto follows the device's light or dark mode; Light and Dark keep the theme in that mode whatever the device is set to.</p>`;
}

function initColorModeSettings(){
	document.getElementById("setting-color-mode")?.addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.value = WriteColorMode.get(); return }
		WriteColorMode.set(e.target.value);
	});
}

function initThemeSettings(){
	const picker = document.getElementById("theme-picker");
	if ( !picker ) { return }
	MilessicThemes.mountPicker(picker, {onChange: saveTheme})
		.catch(() => { picker.replaceWith(Object.assign(document.createElement("p"), { className: "muted small", textContent: "Could not load themes!" })) });
}

function createSettingsModal(){
	// a search at the top hides the settings that don't match it (filterSettings)
	const modal = createModal("Settings", `<input type="search" id="settings-search" class="settings-search" placeholder="Search settings" aria-label="Search settings" autocomplete="off" spellcheck="false">
	<p class="muted small settings-empty" hidden>No settings match.</p>`
	+ ( typeof cloudSyncSettingsHtml !== "undefined" ? cloudSyncSettingsHtml() : "" ) // logged in only (cloudsync.js)
	+ `
	<h3>Theme</h3>
	<div class="stack">
		${themeSettingsHtml()}
		${colorModeSettingsHtml()}
	</div>
	<h3>Editor</h3>
	<div class="stack">
		<label class="check"><input id="setting-autosave" type="checkbox"${autosaveEnabled ? " checked" : ""}>Autosave</label>
		<p class="muted small">Saves the document as you type; turned off, <em>Save</em> (or <kbd>:w</kbd> in vi mode) saves it.</p>
		<label class="check"><input id="setting-spellcheck" type="checkbox"${spellcheckEnabled() ? " checked" : ""}>Spell check</label>
		<label class="check"><input id="setting-formatting-bar" type="checkbox"${formattingBarEnabled() ? " checked" : ""}>Formatting toolbar</label>
		<p class="muted small">The bar with text styles, lists and the like above the editors; turned off, the keyboard shortcuts still format.</p>
		<div class="opened-docs-setting">Opened documents mode:
			${["desktop", "handheld"].map(device => `<div>${device === "desktop" ? "Desktop" : "Handheld"}:
				${["tabs", "hamburger"].map(mode => `<label class="check"><input type="radio" name="setting-opened-docs-${device}" value="${mode}"${openedDocsMode(device) === mode ? " checked" : ""}>${mode === "tabs" ? "Tabs" : "Hamburger"}</label>`).join("")}</div>`).join("")}
		</div>
		<p class="muted small">Tabs shows the opened documents side by side; Hamburger shows a ☰ button with the current document's name, opening the opened documents as a tray. Handheld is a narrow screen (under 1000px), Desktop any wider one.</p>
		<label class="check"><input id="setting-top-bar" type="checkbox"${topBarEnabled() ? " checked" : ""}>Top navigation bar</label>
		<p class="muted small">The bar with the document's name, <em>Save</em> and the menu. Turned off, <em>Save</em> and the menu are at the end of the formatting toolbar and the word count is in the bottom right corner. Either way a document is renamed with a right click on it (in Documents, on its tab) and <em>Rename</em>.</p>
		${lineNumbersSettingsHtml()}
		<div class="open-links-setting">Open hyperlinks:
			<label class="check"><input type="radio" name="setting-open-links" value="app"${openLinksInApp() ? " checked" : ""}>In Write.JS</label>
			<label class="check"><input type="radio" name="setting-open-links" value="browser"${openLinksInApp() ? "" : " checked"}>In system browser</label>
		</div>
		<p class="muted small">Only <code>https://</code> links, and only when Write.JS runs as an installed app (Safari's <em>Add to Dock</em>, Chrome's or Edge's <em>Install</em>): in system browser they open in a tab of your main browser instead of a window of the app. In a browser tab links work the same either way.</p>
	</div>
	<h3>Table of contents</h3>
	<div class="stack">
		${tocSettingsHtml()}
	</div>
	${typeof handwritingSettingsHtml !== "undefined" ? handwritingSettingsHtml() : ""}
	<h3>Vi mode</h3>
	<div class="stack">
		<label class="check"><input id="setting-vi-mode" type="checkbox"${viModeEnabled() ? " checked" : ""}>Vi keybindings (like Neovim) <span class="muted small">(this device only)</span></label>
		<label class="check"><input id="setting-vi-wrap" type="checkbox"${viWrapNavigationEnabled() ? " checked" : ""}${viModeEnabled() ? "" : " disabled"}>Word-wrap navigation</label>
		<p class="muted small"><kbd>j</kbd> / <kbd>k</kbd> go through the wrapped lines; turned off, through the lines of the text, like Vim, and <kbd>gj</kbd> / <kbd>gk</kbd> through the wrapped ones.</p>
		<div class="vi-alt-esc-setting">Alternate Esc: <span id="setting-vi-alt-esc-keys">${viAltEscLabel(viAltEscKeys())}</span>
			<button type="button" class="btn small" id="setting-vi-alt-esc-set"${viModeEnabled() ? "" : " disabled"}>Set</button>
			<button type="button" class="btn small" id="setting-vi-alt-esc-clear"${viModeEnabled() && viAltEscKeys().length ? "" : " hidden"}>Clear</button>
			<button type="button" class="btn small" id="setting-vi-alt-esc-cancel" hidden>Cancel</button></div>
		<p class="muted small">Click <em>Set</em>, press the keys, then <em>Save</em>: one key (like <kbd>Ctrl+Space</kbd>) or keys typed one after another (like <kbd>j</kbd><kbd>k</kbd>, within a second). <kbd>Backspace</kbd> takes back the last key.</p>
		<label class="vi-history-setting">Command history <input id="setting-vi-history" type="number" min="0" max="9999" step="1" value="${viHistoryLimit()}"${viModeEnabled() ? "" : " disabled"}></label>
		<p class="muted small">How many <kbd>:</kbd> commands and <kbd>/</kbd> searches are remembered; <kbd>↑</kbd> / <kbd>↓</kbd> in the command line go through them (the ones starting with what is typed). 0 keeps none.</p>
		<label class="check"><input id="setting-vi-esc" type="checkbox"${localStorage.getItem(viEscButtonKey) === "1" ? " checked" : ""}${viModeEnabled() ? "" : " disabled"}>Show Esc on mobiles <span class="muted small">(this device only)</span></label>
		<p class="muted small">Starts in NORMAL mode: <kbd>i</kbd> to type, <kbd>Esc</kbd> to go back, <kbd>v</kbd> / <kbd>V</kbd> to select, <kbd>:w</kbd> saves, <kbd>:q</kbd> closes the tab, <kbd>:help</kbd> lists all the commands. The mode is shown in the top right corner.</p>
	</div>
	<h3>Focus mode</h3>
	<div class="stack">
		<label class="check"><input type="radio" name="setting-focus-mode" value="single"${focusModeShowsEditors() ? "" : " checked"}>Single document</label>
		<label class="check"><input type="radio" name="setting-focus-mode" value="editors"${focusModeShowsEditors() ? " checked" : ""}>Opened editors</label>
		<p class="muted small">Single document shows only the document you are in. Opened editors shows every opened document side by side (up to 4); drag an editor's name onto another to swap them. Documents are opened and closed after leaving focus mode.</p>
		${focusTitleSettingsHtml()}
	</div>
	<h3>Headings</h3>
	<div class="stack">
		${floatingHeadingsSettingsHtml()}
		<label class="check"><input id="setting-heading-breaks" type="checkbox"${headingBreaksEnabled() ? " checked" : ""}>Auto-insert break lines under headings</label>
		${[1, 2, 3, 4].map(level => `<label class="check"><input id="setting-heading-break-h${level}" type="checkbox"${headingBreakLevels().includes(`h${level}`) ? " checked" : ""}>Heading ${level} break line</label>`).join("")}
		${headingFoldingSettingsHtml()}
	</div>
	<h3>Lists</h3>
	<div class="stack">
		${listFoldingSettingsHtml()}
		${autoCheckParentsSettingsHtml()}
	</div>
	<h3>Save folding state</h3>
	<div class="stack">
		${foldStateSettingsHtml()}
	</div>
	<h3>Tables</h3>
	<div class="stack">
		${tableSettingsHtml()}
	</div>
	<h3>Notebook cron</h3>
	<div class="stack">
		${cronSettingsHtml()}
	</div>
	<h3>Script secrets</h3>
	<div class="stack">
		${scriptSecretsSettingsHtml()}
	</div>` + autoDetectSettingsHtml());
	modal.classList.add("settings-modal");
	initSettingsSearch(modal);
	initThemeSettings();
	initColorModeSettings();
	initFloatingHeadingsSettings(); // floatingheadings.js
	if ( typeof initCloudSyncSettings !== "undefined" ) { initCloudSyncSettings() }
	initLineNumbersSettings();
	initTocSettings();
	if ( typeof initHandwritingSettings !== "undefined" ) { initHandwritingSettings() } // handwriting.js
	initHeadingFoldingSettings();
	initListFoldingSettings();
	initFoldStateSettings();
	initAutoCheckParentsSettings();
	initTableSettings();
	initAutoDetectSettings();
	initCronSettings();
	initScriptSecretsSettings(); // secrets.js
	document.querySelectorAll('input[name="setting-open-links"]').forEach((input) => input.addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.checked = false; return }
		localStorage.setItem(openLinksKey, e.target.value);
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes to the cloud with the notebook
	}));
	document.querySelectorAll('input[name="setting-focus-mode"]').forEach((input) => input.addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.checked = false; return }
		localStorage.setItem(focusModeKey, e.target.value);
		// already in focus mode: it shows the new way
		if ( document.body.classList.contains("focus-mode") ) { toggleFocusMode(false); toggleFocusMode(true) }
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes to the cloud with the notebook
	}));
	document.getElementById("setting-autosave").addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.checked = false; return }
		autosaveEnabled = e.target.checked ? 1 : 0;
		saveAutosaveSetting();
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes to the cloud with the notebook
	});
	document.getElementById("setting-spellcheck").addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.checked = !e.target.checked; return }
		localStorage.setItem(spellcheckKey, e.target.checked ? "1" : "0");
		applySpellcheckSetting();
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes to the cloud with the notebook
	});
	document.getElementById("setting-formatting-bar").addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.checked = !e.target.checked; return }
		localStorage.setItem(formattingBarKey, e.target.checked ? "1" : "0");
		applyFormattingBarSetting();
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes to the cloud with the notebook
	});
	document.querySelectorAll('input[name^="setting-opened-docs-"]').forEach((input) => input.addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.checked = false; return }
		const modes = { desktop: openedDocsMode("desktop"), handheld: openedDocsMode("handheld") };
		modes[e.target.name.replace("setting-opened-docs-", "")] = e.target.value;
		localStorage.setItem(openedDocsModeKey, JSON.stringify(modes));
		applyOpenedDocsMode(); // workspace.js
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes to the cloud with the notebook
	}));
	document.getElementById("setting-top-bar").addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.checked = !e.target.checked; return }
		localStorage.setItem(topBarKey, e.target.checked ? "1" : "0");
		applyFormattingBarSetting();
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes to the cloud with the notebook
	});
	document.getElementById("setting-heading-breaks").addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.checked = false; return }
		localStorage.setItem(headingBreakLevelsKey, headingBreakLevels().join(","));
		localStorage.setItem(headingBreaksKey, e.target.checked ? "1" : "0");
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes to the cloud with the notebook
	});
	for ( const level of [1, 2, 3, 4] ) {
		document.getElementById(`setting-heading-break-h${level}`).addEventListener("change", (e) => {
			if ( !validateUserConsent() ) { e.target.checked = !e.target.checked; return }
			const levels = [1, 2, 3, 4].filter(n => document.getElementById(`setting-heading-break-h${n}`).checked).map(n => `h${n}`);
			localStorage.setItem(headingBreakLevelsKey, levels.join(","));
			if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() }
		});
	}
	document.getElementById("setting-vi-mode").addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.checked = false; return }
		localStorage.setItem(viModeKey, e.target.checked ? "1" : "0");
		document.getElementById("setting-vi-esc").disabled = !e.target.checked;
		document.getElementById("setting-vi-wrap").disabled = !e.target.checked;
		document.getElementById("setting-vi-alt-esc-set").disabled = !e.target.checked;
		document.getElementById("setting-vi-history").disabled = !e.target.checked;
		applyViMode();
	});
	document.getElementById("setting-vi-esc").addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.checked = false; return }
		localStorage.setItem(viEscButtonKey, e.target.checked ? "1" : "0");
		window.WriteVi?.setEscButton(e.target.checked);
	});
	initViAltEscSettings();
	document.getElementById("setting-vi-history").addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.value = viHistoryLimit(); return }
		const limit = Math.round(Number(e.target.value));
		if ( e.target.value === "" || !Number.isFinite(limit) ) { e.target.value = viHistoryLimit(); return }
		e.target.value = Math.min(9999, Math.max(0, limit));
		localStorage.setItem(viHistoryLimitKey, e.target.value);
		window.WriteVi?.trimHistory();
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes to the cloud with the notebook
	});
	document.getElementById("setting-vi-wrap").addEventListener("change", (e) => {
		if ( !validateUserConsent() ) { e.target.checked = !e.target.checked; return }
		localStorage.setItem(viWrapNavigationKey, e.target.checked ? "1" : "0");
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes to the cloud with the notebook
	});
}

function initSettingsSearch(modal){
	const input = modal.querySelector("#settings-search");
	input.addEventListener("input", () => filterSettings(modal, input.value));
	input.addEventListener("keydown", (e) => {
		// Esc clears the search first, then closes Settings (handlePopupEscape)
		if ( e.key === "Escape" && input.value ) { e.preventDefault(); e.stopPropagation(); input.value = ""; filterSettings(modal, "") }
	});
	input.focus({ preventScroll: true });
}

function filterSettings(modal, query){
	// a section (an h3 and what follows it) whose title matches is shown whole; otherwise only its settings that match,
	// each with the help text right after it. Hidden by the search with .search-hidden, so what is hidden for other
	// reasons stays hidden
	query = query.trim().toLowerCase();
	const matches = (el) => el.textContent.toLowerCase().includes(query);
	const hide = (el, hidden) => el.classList.toggle("search-hidden", hidden);
	const content = modal.querySelector(".modal-content");
	const sections = [];
	for ( const el of content.children ) {
		if ( el.nodeName === "H3" ) { sections.push({ heading: el, parts: [] }) }
		else if ( sections.length ) { sections.at(-1).parts.push(el) }
	}
	let anyShown = false;
	for ( const { heading, parts } of sections ) {
		const whole = !query || matches(heading);
		let sectionShown = whole;
		// a help text goes with the setting before it
		const show = (item, previousShown) => whole || matches(item) || (item.matches("p.muted") && previousShown);
		let previousShown = false;
		for ( const part of parts ) {
			let partShown = false;
			if ( part.classList.contains("stack") ) {
				// a .stack holds the settings, each of its children is one
				let previous = false;
				for ( const item of part.children ) {
					const shown = show(item, previous);
					if ( !item.matches("p.muted") ) { previous = shown }
					hide(item, !shown);
					partShown ||= shown;
				}
			} else {
				partShown = show(part, previousShown);
			}
			if ( !part.matches("p.muted") ) { previousShown = partShown }
			hide(part, !partShown);
			sectionShown ||= partShown;
		}
		hide(heading, !sectionShown);
		anyShown ||= sectionShown;
	}
	content.querySelector(".settings-empty").hidden = anyShown;
}

function initViAltEscSettings(){
	// Set: the keys pressed next are recorded (not typed), Save stores them, Cancel or Esc leaves them as they were
	const label = document.getElementById("setting-vi-alt-esc-keys");
	const setButton = document.getElementById("setting-vi-alt-esc-set");
	const clearButton = document.getElementById("setting-vi-alt-esc-clear");
	const cancelButton = document.getElementById("setting-vi-alt-esc-cancel");
	let recorded = null;
	const show = () => {
		const keys = recorded ?? viAltEscKeys();
		label.innerHTML = recorded && !recorded.length ? `<span class="muted">press the keys…</span>` : viAltEscLabel(keys);
		setButton.textContent = recorded ? "Save" : "Set";
		setButton.disabled = !viModeEnabled() || (recorded !== null && !recorded.length);
		cancelButton.hidden = !recorded;
		clearButton.hidden = Boolean(recorded) || !viAltEscKeys().length;
	};
	const record = (e) => {
		if ( !label.isConnected ) { stop(); return }
		const name = viAltEscKeyName(e);
		if ( name === null ) { return }
		e.preventDefault();
		e.stopImmediatePropagation();
		if ( name === "Escape" ) { stop(); return }
		if ( name === "Backspace" ) { recorded.pop() } else if ( recorded.length < 4 ) { recorded.push(name) }
		show();
	};
	const stop = () => {
		recorded = null;
		window.removeEventListener("keydown", record, true);
		if ( label.isConnected ) { show() }
	};
	setButton.addEventListener("click", () => {
		if ( !validateUserConsent() ) { return }
		if ( recorded === null ) {
			recorded = [];
			// window, capture: before the pop-ups' Esc and vi's keys
			window.addEventListener("keydown", record, true);
			setButton.blur(); // Enter / Space don't press it again
			show();
			return
		}
		localStorage.setItem(viAltEscKey, JSON.stringify(recorded));
		stop();
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes to the cloud with the notebook
	});
	cancelButton.addEventListener("click", stop);
	clearButton.addEventListener("click", () => {
		if ( !validateUserConsent() ) { return }
		localStorage.removeItem(viAltEscKey);
		show();
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the setting goes to the cloud with the notebook
	});
}

function viAltEscKeys(){
	try {
		const keys = JSON.parse(localStorage.getItem(viAltEscKey));
		return Array.isArray(keys) ? keys.filter((key) => typeof key === "string" && key) : [];
	} catch {
		return [];
	}
}

function viAltEscKeyName(e){
	// a key as the alternate Esc stores it: a typed character as itself ("j"), anything else Vim-like ("<C-Space>", "<F2>");
	// null for a modifier alone and phone keyboards' keys, which don't tell the key on keydown
	if ( ["Shift", "Control", "Alt", "Meta", "AltGraph", "Dead", "Unidentified", "Process"].includes(e.key) || e.keyCode === 229 ) { return null }
	if ( e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey ) { return "Escape" }
	if ( e.key === "Backspace" && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey ) { return "Backspace" }
	const base = e.key === " " ? "Space" : e.key;
	if ( base.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey ) { return base }
	const mods = (e.ctrlKey ? "C-" : "") + (e.altKey ? "A-" : "") + (e.metaKey ? "M-" : "") + (e.shiftKey && base.length > 1 ? "S-" : "");
	return `<${mods}${base.length === 1 && (e.ctrlKey || e.altKey) ? base.toLowerCase() : base}>`;
}

function viAltEscLabel(keys){
	if ( !keys.length ) { return `<span class="muted">none</span>` }
	return keys.map((key) => {
		const text = key.length === 1 ? key : key.slice(1, -1).replace(/^((?:[CAMS]-)*)/, (mods) =>
			mods.replace("C-", "Ctrl+").replace("A-", "Alt+").replace("M-", "Meta+").replace("S-", "Shift+"));
		return `<kbd>${escapeHtmlText(text)}</kbd>`;
	}).join("");
}

function viHistoryLimit(){
	const limit = parseInt(localStorage.getItem(viHistoryLimitKey));
	return Number.isFinite(limit) ? Math.min(9999, Math.max(0, limit)) : viHistoryLimitDefault;
}

function viWrapNavigationEnabled(){
	// on unless turned off: j / k follow the wrapped lines
	return localStorage.getItem(viWrapNavigationKey) !== "0";
}

function viModeEnabled(){
	return validateUserConsent(false) && localStorage.getItem(viModeKey) === "1";
}

function applyViMode(){
	// vi.js is only downloaded once vi mode is on
	if ( window.WriteVi ) {
		viModeEnabled() ? WriteVi.enable() : WriteVi.disable();
		return
	}
	if ( !viModeEnabled() || document.getElementById("vi-script") ) { return }
	const script = document.createElement("script");
	script.id = "vi-script";
	script.src = viScriptUrl;
	script.onerror = () => {
		script.remove();
		createNotification("Could not load vi mode!", "error");
	};
	document.head.appendChild(script);
}

function saveTheme(key){
	// the server validates the key and renders it into the page on the next load
	document.cookie = `${themeCookie}=${encodeURIComponent(key)}; path=/; max-age=31536000; SameSite=Lax`;
}

function focusEditor(e){
    // Focus on the 'editable' div
	document.getElementById('menu').classList.remove("menu-opened");
	// a button over the editor (a comment icon, comments.js) keeps its own focus: focusing the editor would put
	// the caret at its start and scroll there
	if ( e?.target.closest?.("button") ) { return }
	// so does the document's title (workspace.js), and a handwriting canvas (handwriting.js)
	if ( e?.target.closest?.(".doc-title, .hw-surface") ) { return }
    document.getElementById('editor').focus({preventScroll: true});
}

function toggleMenu(){
    const menu = document.getElementById("menu");
    //menu.style.display = menu.style.display === "grid" ? "none" : "grid";
	menu.classList.toggle("menu-opened");
	if ( isLowWidthViewport && menu.classList.contains("menu-opened")) { 
		document.getElementById("word-counter-container").classList.add("hidden")
	} else if ( !menu.classList.contains("menu-opened") && wordCounterEnabled){
		document.getElementById("word-counter-container").classList.remove("hidden")
	}
}

function getDocumntContentToExport(){
	// same theme + skeleton as the app (class before id: stripImportToOnlyContent matches `id="content">`)
	const theme = document.documentElement.dataset.theme;
	return `<!DOCTYPE html><html data-theme="${theme}"><head><meta charset="UTF-8"><style>${getStyles()}</style>${fontStyleMark}</head><body><div class="container" id="content-container"><div class="card editor" id="content">${withAbsoluteImages(withoutScripts(withoutDocumentLinks(document.getElementById("editor").innerHTML)))}</div></div></body></html>`;
}
function exportDocument(){
	try {
		if (!validateDocumentName()){return}
    	const docName = document.getElementById("doc-name").value || "Untitled Document";
    	const content = getDocumntContentToExport();
    	const blob = new Blob([content], { type: "html" });
    	const link = document.createElement("a");
    	link.href = URL.createObjectURL(blob);
		link.download = assignFileExtension(docName, "html");
		/*
		if ( docName.endsWith(".html")){
    		link.download = docName;
		} else{
    		link.download = `${docName}.html`;
		}
		*/
    	link.click();
		createNotification(`Document '${link.download}' saved on the machine!`, 'info')
	} catch ( err ) {
		informError("C,.markdown,.MD,mdould not export file as HTML!\n\nPlease report a bug", err)
	}
}

function importDocument(){
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".html,.markdown,.MD,md";
    input.onchange = (e) => {
        const file = e.target.files[0];
        if (file) {
        	const fileType = file.type;
            const reader = new FileReader();
            reader.onload = (event) => {
				let documentContent = stripImportToOnlyContent(event.target.result)
				// Markdown
				if ( fileType === "text/markdown"){
					if (window.confirm("Load Markdown as HTML?")){
						documentContent = markdownToHtml(documentContent);

					}
				}
                openNewTab(file.name, documentContent, true);
            };
            reader.readAsText(file);
        }
    };
    input.click();
}

function fillDocName(name){
	// a shared document's name is its owner's to change (sharing.js)
	documentNameObject.value = documentLabel(name);
	documentNameObject.readOnly = isSharedDocKey(name);
	updateTitle();
}
function fillEditorWithHTML(html, append=false){
	if (append){
		insertHTMLAtLastCaret(html);
		return
	}
    document.getElementById("editor").innerHTML = html;
	moveListsOutOfItems(document.getElementById("editor"));
	moveHeadingsOutOfLines(document.getElementById("editor"));
	moveRulesOutOfLines(document.getElementById("editor"));
	moveTablesOutOfLines(document.getElementById("editor")); // tables.js
	removeInlineStyles(document.getElementById("editor"));
	normalizeChecklists(document.getElementById("editor"));
	document.getElementById("editor").closest(".pane-scroll").scrollTo(0, 1000);
}
function insertHTMLAtLastCaret(html){
	// execCommand keeps the insertion on the browser's undo stack, so Ctrl/Cmd+Z reverts it
	const editor = document.getElementById("editor");
	const selection = window.getSelection();
	editor.focus();
	selection.removeAllRanges();
	if ( lastEditorRange && editor.contains(lastEditorRange.commonAncestorContainer) ){
		selection.addRange(lastEditorRange);
	} else {
		// no caret recorded yet - put it at the end of the document
		const range = document.createRange();
		range.selectNodeContents(editor);
		range.collapse(false);
		selection.addRange(range);
	}
	document.execCommand("insertHTML", false, html);
	moveLinesOutOfLines(editor);
	moveHeadingsOutOfLines(editor);
	updateCaretPosition();
	performAutoSave();
	handleWordCounter();
}

function formattingBarEnabled(){
	// on until turned off
	return localStorage.getItem(formattingBarKey) !== "0";
}

function applyFormattingBarSetting(){
	applyTopBarSetting();
	// without the top bar the toolbar stays for Save and the menu, with Opened documents mode Hamburger for the opened
	// documents' button (workspace.js); only its tools are hidden
	const subBar = document.getElementById("sub-bar");
	subBar.hidden = !formattingBarEnabled() && topBarEnabled() && !document.body.classList.contains("tabs-hamburger");
	subBar.classList.toggle("tools-hidden", !formattingBarEnabled());
}

function openedDocsMode(device){
	// "tabs" (the default) or "hamburger", for "desktop" or "handheld"
	let modes = {};
	try { modes = JSON.parse(localStorage.getItem(openedDocsModeKey)) || {} } catch ( err ) { modes = {} }
	return modes[device] === "hamburger" ? "hamburger" : "tabs";
}

function topBarEnabled(){
	// off until turned on
	return localStorage.getItem(topBarKey) === "1";
}

function applyTopBarSetting(){
	// without the top bar: no name field nor document search (a document is renamed from its right-click menu,
	// workspace.js), Save and the menu at the toolbar's end, the word count as in focus mode (styles.css)
	const on = topBarEnabled();
	document.body.classList.toggle("no-topbar", !on);
	const save = document.getElementById("save-btn");
	const hamburger = document.getElementById("hamburger-menu");
	if ( on ) {
		document.getElementById("doc-name-field").after(save);
		document.querySelector(".topbar-end").append(hamburger);
	} else {
		document.getElementById("toolbar-end").append(save, hamburger);
	}
	if ( typeof fitHandwritingToolbar !== "undefined" ) { fitHandwritingToolbar() } // handwriting.js
}

function spellcheckEnabled(){
	// on until turned off; stored, so the browser's own default (which iOS Safari drops) doesn't decide it
	return !validateUserConsent(false) || localStorage.getItem(spellcheckKey) !== "0";
}

function applySpellcheckSetting(){
	// every editor, the split ones too (addPane, workspace.js, copies it)
	const spellcheck = spellcheckEnabled();
	document.querySelectorAll("#editor-grid .editor").forEach((editor) => { editor.spellcheck = spellcheck });
}

function getDocumentText(withHtml=true){
	if ( typeof flushPendingHandwriting !== "undefined" ) { flushPendingHandwriting() } // workspace.js
	return withHtml ? editorObject.innerHTML : editorObject.innerText;
}


function getDocumentName(){
	// a document shared with this user is known by its key, its name field shows its owner's name (sharing.js)
	const tab = typeof getActiveTab === "function" ? getActiveTab() : null;
	if ( isSharedDocKey(tab?.name) ) { return tab.name }
	return documentNameObject.value.trim();
}

function createModal(title, html){
	// milessic-themes contract: <dialog class="modal-container">, title + close in a .section-head.
	// show() (not showModal()) keeps notifications above it; #overlay stays the backdrop.
	let modalContainer = document.createElement("dialog");
	modalContainer.setAttribute("id","modal");
	modalContainer.classList.add("modal-container");
	modalContainer.innerHTML =`
	<div class="section-head">
		<h2>${title}</h2>
		<button class="small-btn" aria-label="Close" onclick="closeAllModals()">✕</button>
	</div>
	<div class="modal-content stack">
		${html}
	</div>
`
	createOverlay();
	document.body.appendChild(modalContainer)
	modalContainer.show();
	return modalContainer;
}
function saveDocumentToLocalStorage(){
	if ( !validateUserConsent() ) { return }
	let documentNameValue = ''
	try { 
		// without the name field (applyTopBarSetting) an untitled document is named here
		if ( !getDocumentName() && !topBarEnabled() && !promptNameForUntitledDocument() ) { return }
		documentNameValue = getDocumentName();
		if ( !validateDocumentName() ){return}
		if ( !focusedDocumentConsistent("save") ) { return }
		let documentText = documentHtmlToStore();
		docSet(documentNameValue, documentText);
		setUserLoggedIn(null);
		setUserConsent(userConsent);
		saveAsLastOpenedDocument(documentNameValue);
		markActiveTabSaved();
	} catch ( err ) {
		informError("Could not save document!", err)
	}
	// a handwriting document's pen is realigned, as a reload would (handwriting.js)
	if ( typeof realignHandwriting !== "undefined" && focusedPane?.hw ) { realignHandwriting(focusedPane) }
	try{
		createNotification(`Document '${documentLabel(documentNameValue)}' saved!`, "info");
	} catch ( err ) {
		informError("Could not create notification that confirms that document is saved ( document is saved )", err)
	}
}

function promptNameForUntitledDocument(){
	// true when the focused document got a name
	const typed = window.prompt("Document name:", "");
	if ( typed === null ) { return false }
	const name = typed.trim();
	if ( !name ) { return validateDocumentName() }
	if ( checkIfDocumentNameExists(name) ) {
		createNotification(`A document named '${name}' already exists!`, "error", notificationTimeoutLong);
		return false;
	}
	documentNameObject.value = name;
	documentNameObject.dispatchEvent(new Event("input")); // the tab takes the name (workspace.js)
	updateTitle();
	return true;
}

function getDocumentNamesFromLocalStorage(){
	if ( !validateUserConsent() ) { return }
	// the notebook's documents: not the ones shared with this user (docstore.js, sharing.js)
	return docNames().filter(name => !isSharedDocKey(name)); // docstore.js
}

function checkIfDocumentNameExists(name){
	if ( !validateUserConsent() ) { return }
	return getDocumentNamesFromLocalStorage().includes(name);
}

function performAutoSave(){
	// a shared document is saved (and sent to the others) as it is typed, autosave or not (sharing.js)
	if ( !autosaveEnabled && !(typeof liveDocumentFocused === "function" && liveDocumentFocused()) ) { return }
	if ( !validateUserConsent() ) { return }
	try {
		if (!validateDocumentName(false)){return};
		let name = getDocumentName();
		if (!getDocumentText()){return}
		if ( !focusedDocumentConsistent("autosave") ) { return }
		docSet(name, documentHtmlToStore());
		saveAsLastOpenedDocument(name)
		markActiveTabSaved();
		if ( typeof handleRemoteAutosave !== "undefined" ){
			handleRemoteAutosave();
		}
	} catch ( err ) {
		informError("Autosave failure!\n\nPlease save manually!\n\nyou may report a bug or disable autosave", err)
	}
}

function validateDocumentName(isShowAlert=true){
	// returns true or false
	if ( !getDocumentName() ){
		if ( isShowAlert ) {createNotification("Document name is empty!", "error", notificationTimeoutLong)}
		return false
	}
	return true
	
}


function showAlert(text, type){
	// type: info, warning, error
	// TODO alert handlings
	window.alert(text);
}

function showConfirm(text){
	// type: info, warning, error
	// TODO alert handlings
	return confirm(text);
}
function createOverlay(){
	let overlay = document.createElement("div");
	overlay.setAttribute("id","overlay");
	overlay.setAttribute("onclick", "closeAllModals()")
	document.body.appendChild(overlay);
}

function deleteOverlay(){
	document.querySelectorAll("#overlay").forEach((e) => e.remove());
}

function getDocumentTextFromLocalStorage(name){
	if ( !validateUserConsent() ) { return }
	let text = docGet(name);
	if (!text) {
		informError(`Document with name "${name}" has not been found!`, '');
		return null
	}
	return text;
}

function loadDocumentFromLocalStorage(name){
	// opens the document in its tab (workspace.js)
	if ( !validateUserConsent() ) { return }
	return openDocumentInTab(name);
}

function deleteDocumentInLocalStorage(name){
	if ( !validateUserConsent() ) { return }
	if ( showConfirm(`Delete document '${name}' ?`) ){
		docRemove(name);
		forgetDocumentFolder(name);
		closeTabsOfDocument(name);
		refreshFileTree();
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the delete goes to the cloud (cloudsync.js)
		closeAllModals();
	}
}

function closeAllModals(...excludeTitles){
	if ( excludeTitles.length ){
		document.querySelectorAll(".modal-container").forEach((e) => {
			excludeTitles.forEach( (t) => {
				if ( !e.querySelector(".section-head h2").innerText.startsWith(t)){
					if ( e.canClose && !e.canClose() ) { return }
					e.remove();
					deleteOverlay();
				} 
			})
		})
		return
	}
	document.querySelectorAll(".modal-container").forEach((e) => {
		if ( !e.canClose || e.canClose() ) { e.remove() }
	})
	deleteOverlay();
}

function openPopups(){
	// modals, the hamburger menu, the toolbar dropdowns and the context menu (workspace.js) that are open
	// (not the Script wizard of a tab that isn't shown, scripting.js)
	return [...document.querySelectorAll(".modal-container:not(.script-window-away), .menu.menu-opened, .block-select-menu.menu-opened, .tabs.tray-opened")];
}

function closeAllPopups(){
	const popups = openPopups();
	if ( !popups.length ) { return false }
	const focusWasInPopup = popups.some((el) => el.contains(document.activeElement)) || document.activeElement === document.body;
	closeAllModals();
	if ( document.getElementById("menu").classList.contains("menu-opened") ) { toggleMenu() } // also brings back the word counter
	if ( typeof closeDocWindowMenu !== "undefined" ) { closeDocWindowMenu() } // docwindow.js
	if ( typeof closeDocSearch !== "undefined" ) { closeDocSearch() } // workspace.js
	if ( typeof closeTabsTray !== "undefined" ) { closeTabsTray() } // workspace.js
	document.querySelectorAll(".block-select-menu.menu-opened").forEach((menu) => {
		menu.classList.remove("menu-opened");
		menu.closest(".block-select")?.querySelector(".block-select-btn")?.setAttribute("aria-expanded", "false");
	});
	if ( typeof closeContextMenu !== "undefined" ) { closeContextMenu() }
	// typing goes on where it was
	if ( focusWasInPopup && !popups.some((el) => el.isConnected && el.classList.contains("modal-container")) ) { restoreEditorSelection() }
	return true
}

function handlePopupEscape(e){
	// Esc closes every open pop-up, in any vi mode; vi's own command line handles its Esc
	if ( e.key !== "Escape" || e.isComposing || e.target.closest?.("#vi-root") || !openPopups().length ) { return }
	// in vi, Esc in the Script wizard's code only changes the mode (scripting.js)
	if ( viModeEnabled() && e.target.closest?.(".vi-editable") ) { return }
	e.preventDefault();
	e.stopImmediatePropagation(); // one Esc: vi doesn't change mode and focus mode stays on
	closeAllPopups();
}

function saveAsLastOpenedDocument(name=null){
	// the document window leaves the app's last opened document as it is
	if ( !validateUserConsent() || isDocWindow ) { return }
	if ( name === null ) {
		name = getDocumentName();
	}
	localStorage.setItem(lastOpenedKey, name)
}

function loadLastOpenedDocument(){
	if ( !validateUserConsent() ) { return }
	let documentName = localStorage.getItem(lastOpenedKey);
	if ( documentName && documentName != "null"){
		if ( loadDocumentFromLocalStorage(documentName)) {return};
		saveAsLastOpenedDocument(null);
		return
	}  else {
	saveAsLastOpenedDocument(null);
	}
}

function markdownToHtml(markdown) {
	// a line break in the Markdown is a line in the document, as typed
	const converter = new showdown.Converter({ tasklists: true, simpleLineBreaks: true, noHeaderId: true, tables: true });
	return sanitizeStyles(markdownTaskItemsToChecklist(converter.makeHtml(widenMarkdownTableSeparators(markdown)))); // tables.js
}

const sanitizedRenames = { STRONG: "b", EM: "i", H5: "h4", H6: "h4" };
const sanitizedAttributes = { A: ["href"], LI: ["data-checked"], OL: ["start"], IMG: ["src", "alt", "title"] };

function sanitizeStyles(html){
	// imported markup as the editor makes it when typing: lines are <div>s (an empty one between paragraphs), <b>/<i>,
	// h1-h4, <pre> of plain text, nested lists after their item, no ids, classes or styles. The newlines showdown puts
	// between tags go too: .editor is white-space: pre-wrap, they would show as blank lines
	const template = document.createElement("template");
	template.innerHTML = html;
	const root = template.content;
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const texts = [];
	while ( walker.nextNode() ) { texts.push(walker.currentNode) }
	for ( const text of texts ) {
		if ( text.parentElement?.closest("pre") ) { continue }
		if ( text.textContent.includes("\n") && text.textContent.trim() === "" ) { text.remove(); continue }
		text.textContent = text.textContent.replace(/\n[ \t]*/g, "");
		if ( !text.textContent ) { text.remove() }
	}
	for ( const pre of root.querySelectorAll("pre") ) { pre.textContent = pre.textContent.replace(/\n$/, "") }
	for ( const p of root.querySelectorAll("li > p") ) { p.replaceWith(...p.childNodes) }
	for ( const p of root.querySelectorAll("p") ) {
		if ( p.previousElementSibling?.nodeName === "P" ) { p.before(emptyLine()) }
	}
	for ( const p of root.querySelectorAll("p") ) {
		// a <br> in a paragraph starts the next line
		const lines = [document.createElement("div")];
		for ( const node of [...p.childNodes] ) {
			node.nodeName === "BR" ? lines.push(document.createElement("div")) : lines.at(-1).appendChild(node);
		}
		for ( const line of lines ) { if ( !line.firstChild ) { line.appendChild(document.createElement("br")) } }
		p.replaceWith(...lines);
	}
	// a quote has no style in the editor: its lines keep the "> " they were typed with
	for ( const quote of [...root.querySelectorAll("blockquote")].reverse() ) {
		for ( const line of quote.children ) { if ( line.nodeName === "DIV" ) { line.prepend("> ") } }
		quote.replaceWith(...quote.childNodes);
	}
	for ( const el of [...root.querySelectorAll("*")].reverse() ) {
		if ( el.nodeName === "SPAN" || el.nodeName === "FONT" ) { el.replaceWith(...el.childNodes); continue }
		const keep = sanitizedAttributes[el.nodeName] || [];
		for ( const attribute of [...el.attributes] ) {
			if ( !keep.includes(attribute.name) ) { el.removeAttribute(attribute.name) }
		}
		const tag = sanitizedRenames[el.nodeName];
		if ( tag ) {
			const renamed = document.createElement(tag);
			renamed.append(...el.childNodes);
			el.replaceWith(renamed);
		}
	}
	moveListsOutOfItems(root);
	// tables as the editor makes them (tables.js)
	for ( const table of [...root.querySelectorAll("table")].filter((t) => !t.parentElement?.closest("table")) ) {
		const clean = document.createElement("template");
		clean.innerHTML = normalizedTableHtml(table);
		table.replaceWith(clean.content);
	}
	if ( headingBreaksEnabled() ) {
		for ( const heading of root.querySelectorAll("h1, h2, h3, h4") ) {
			if ( !headingNeedsBreak(heading) || heading.nextElementSibling?.tagName === "HR" ) { continue }
			const hr = document.createElement("hr");
			hr.className = "heading-break";
			heading.after(hr);
		}
	}
	return template.innerHTML;
}

function emptyLine(){
	const line = document.createElement("div");
	line.appendChild(document.createElement("br"));
	return line;
}


function exportMarkdown(){
	try {
		if (!validateDocumentName()){return}
		const docName = documentLabel(getDocumentName());
		const mdContent = getContentAsMarkdown(withoutScripts(withoutDocumentLinks(getDocumentText()))); // doclinks.js, scripting.js
		const blob = new Blob([mdContent], { type: "text"});
		const link = document.createElement("a");
		link.href = URL.createObjectURL(blob);
		fileName = assignFileExtension(docName,"markdown");
		link.download = fileName;
		link.click();
		createNotification(`Document '${link.download}' saved on the machine!`, 'info')
	} catch ( err ) {
		informError("Cannot export Markdown!\n\nPlese report this bug", err);
	}
	
}

function generatePDF(){
	createNotification("PDFs are not yet supported :(","warning")
}

function getStyles(){
	// the theme bundle + styles.css; the bundle link is crossorigin, a sheet that still can't be read is skipped
	let css = "";
	for ( const sheet of document.styleSheets ){
		const href = sheet.href || "";
		if ( !sheet.ownerNode.hasAttribute("data-milessic-theme") && !href.includes("styles.css") ){ continue }
		try {
			css += Array.from(sheet.cssRules).map(rule => rule.cssText).join(' ');
		} catch ( err ) {
			console.warn("Cannot read stylesheet for export", href, err);
		}
	}
	return css;

}
function stripImportToOnlyContent(html){
	let output = html.replace(/[\s\S]*id="content">/, "")
	return output = output.replace("</div></div></body></html>", "")

}

function handleWordCounter(){
	const counterEl = document.getElementById("word-counter-container")
	const focusCounterEl = document.getElementById("focus-word-counter")
	if ( wordCounterEnabled ){
		try {
			const wordCount = countWords();
			counterEl.innerText = `${wordCount} word` + (!wordCount || wordCount > 1 ? 's' : '');
			focusCounterEl.innerText = counterEl.innerText;
			counterEl.classList.remove("hidden");
		} catch ( err ) {
			informError("Word Counter error occured!", err)
		}

	} else {
		counterEl.classList.add("hidden");
		focusCounterEl.innerText = "";
	}
}

function focusModeShowsEditors(){
	return localStorage.getItem(focusModeKey) === "editors";
}

function toggleFocusMode(force){
	// Focus mode: only the text, the word count (if enabled) and a faint x to leave it (top-left on Apple devices);
	// left with Esc, or with Esc Esc in vi NORMAL (vi.js), or with :focus.
	// Settings > Focus mode: the focused document only, or every opened tab in its own editor (workspace.js)
	const was = document.body.classList.contains("focus-mode");
	const on = force ?? !was;
	// the document window is always in focus mode, its x closes the window (docwindow.js)
	if ( on === was || (isDocWindow && !on) ) { return }
	if ( on ) {
		document.body.classList.toggle("focus-editors", !isDocWindow && focusModeShowsEditors() && enterFocusEditors());
	} else {
		leaveFocusEditors();
		document.body.classList.remove("focus-editors");
	}
	document.body.classList.toggle("focus-mode", on);
	closeContextMenu();
	// the CSS hides the documents; the phone drawer closes so it isn't open when leaving, unless it is pinned (workspace.js)
	if ( on ) { document.body.classList.remove("tree-drawer-open"); handleWordCounter() }
	else if ( treePinned ) { document.body.classList.add("tree-drawer-open") }
	// vi places its mode indicator from the editors' position
	window.dispatchEvent(new Event("resize"));
	document.getElementById("editor").focus({preventScroll: true});
}

function handleFocusModeEscape(e){
	// with vi on, Esc changes the vi mode: Esc Esc in NORMAL leaves focus mode instead (vi.js)
	if ( e.key !== "Escape" || !document.body.classList.contains("focus-mode") ) { return }
	if ( document.body.classList.contains("vi-enabled") || document.querySelector(".modal-container") ) { return }
	e.preventDefault();
	toggleFocusMode(false);
}

function updateWordCounter(){
	document.getElementById("word-counter-container").innerText = countWords();
}


function loadAutosaveSetting(){
	if ( !validateUserConsent() ) { return }
	let ls_setting = parseInt(localStorage.getItem(autosaveKey));

	if ( ls_setting ){
		autosaveEnabled = 1;
	} else {
		autosaveEnabled = 0;
	}
}
function saveAutosaveSetting(){
	if ( !validateUserConsent() ) { return }
	localStorage.setItem(autosaveKey, autosaveEnabled);
}
function createNewDocument(){
	let previousAutosave = autosaveEnabled;
	try {
		autosaveEnabled = false;
		openNewTab();
	} catch(error){
		createNotification("There were some problems with new document creation!", "error")
	} finally {
		autosaveEnabled = previousAutosave;
	}
}

function getContentAsMarkdown(content = getDocumentText()){
	const parser = new DOMParser();
    const doc = parser.parseFromString(content, "text/html");

    function traverse(element) {
        let markdown = "";

        for (const child of element.childNodes) {
            if (child.nodeType === Node.TEXT_NODE) {
                markdown += child.nodeValue;
            } else if (child.nodeType === Node.ELEMENT_NODE) {
                const tagName = child.tagName.toLowerCase();

                switch (tagName) {
                    case "h1":
                        markdown += `# ${traverse(child)}\n`;
                        break;
                    case "h2":
                        markdown += `## ${traverse(child)}\n`;
                        break;
                    case "h3":
                        markdown += `### ${traverse(child)}\n`;
                        break;
                    case "h4":
                        markdown += `#### ${traverse(child)}\n`;
                        break;
                    case "hr":
                        markdown += "---\n";
                        break;
                    case "div":
                        markdown += traverse(child) + "\n";
                        break;
                    case "p":
                        markdown += traverse(child) + "\n";
                        break;
                    case "pre":
                        markdown += `\`\`\`\n${traverse(child)}\n\`\`\`\n`;
                        break;
                    case "b":
                        markdown += `__${traverse(child)}__`;
                        break;
                    case "i":
                        markdown += `_${traverse(child)}_`;
                        break;
                    case "b" && "i":
                    case "i" && "b":
                        markdown += `***${traverse(child)}***`;
                        break;
                    case "u":
                        markdown += `<ins>${traverse(child)}</ins>`;
                        break;
                    case "code": {
                        const code = traverse(child);
                        const ticks = code.includes("`") ? "``" : "`";
                        markdown += `${ticks}${code}${ticks}`;
                        break;
                    }
                    case "ol":
                    case "ul":
                        markdown += listToMarkdown(child, 0);
                        break;
                    case "table":
                        markdown += tableToMarkdown(child, markdown);
                        break;
                    case "li":
                        markdown += traverse(child) + "\n";
                        break;
                    case "br":
                        markdown += "\n";
                        break;
					case "img": {
						// the server's images by their full url (images.js)
						const src = child.getAttribute("src") || "";
						const url = typeof imageIdOfUrl === "function" && imageIdOfUrl(src) ? new URL(src, location.origin).href : src;
						markdown += `![${(child.getAttribute("alt") || "").replace(/[\[\]]/g, "")}](${url})`;
						break;
					}
					case "a":
						const href = child.getAttribute("href") || "#";
						const text = traverse(child).trim();
						markdown += `[${text}](${href})`
						break;
                    default:
                        markdown += traverse(child);
                        break;
                }
            }
        }

        return markdown;
    }

    function tableToMarkdown(table, before) {
        // a blank line around it; Markdown needs a header row: an empty one for a table without headers
        const rows = [...table.rows].filter(tr => tr.closest("table") === table);
        if (!rows.length) { return "" }
        const cell = (c) => traverse(c).replace(/\n+$/, "").replace(/\n/g, "<br>").replace(/\|/g, "\\|").trim();
        const line = (cells) => `| ${cells.join(" | ")} |\n`;
        const columns = Math.max(...rows.map(tr => tr.cells.length));
        const fit = (cells) => [...cells, ...Array(columns - cells.length).fill("")];
        const hasHead = rows[0].parentElement.tagName === "THEAD" || [...rows[0].cells].every(c => c.tagName === "TH");
        const head = hasHead ? fit([...rows.shift().cells].map(cell)) : Array(columns).fill("");
        const gap = before && !before.endsWith("\n\n") ? (before.endsWith("\n") ? "\n" : "\n\n") : "";
        return gap + line(head) + line(Array(columns).fill("---")) + rows.map(tr => line(fit([...tr.cells].map(cell)))).join("") + "\n";
    }

    function listToMarkdown(list, depth) {
        // nested lists (inside an <li>, or directly in the list as execCommand("indent") makes them) are indented
        let markdown = "";
        let i = 1;
        const isOrdered = list.tagName.toLowerCase() === "ol";
        for (const child of list.children) {
            const tagName = child.tagName.toLowerCase();
            if (tagName === "ul" || tagName === "ol") {
                markdown += listToMarkdown(child, depth + 1);
            } else if (tagName === "li") {
                const sublists = [...child.children].filter(c => ["ul", "ol"].includes(c.tagName.toLowerCase()));
                const item = child.cloneNode(true);
                item.querySelectorAll(":scope > ul, :scope > ol").forEach(c => c.remove());
                const checkbox = child.hasAttribute("data-checked") ? (child.dataset.checked === "true" ? "[x] " : "[ ] ") : "";
                markdown += `${"    ".repeat(depth)}${isOrdered ? `${i++}.` : "-"} ${checkbox}${traverse(item).trim()}\n`;
                for (const sublist of sublists) {
                    markdown += listToMarkdown(sublist, depth + 1);
                }
            }
        }
        return markdown;
    }

    return traverse(doc.body).trim();
}


function assignFileExtension(name, extension){
	const removeExtensions = ["html", "txt", "md", "markdown"]
	for ( let e of removeExtensions ){
		name = name.replace(`.${e}`, "");
	}
	name += `.${extension}`
	return name
	

}

function simulateEnter() {
    const editor = document.querySelector("#editor");
    const newLine = document.createElement("div");
    newLine.innerHTML = "<br>";

    editor.appendChild(newLine);

    // Optionally, move the focus to the new line
    const range = document.createRange();
    const sel = window.getSelection();
    range.setStart(newLine, 0);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
}

function isDeviceOnlyKey(key){
	// state of this device that never goes to the cloud or a notebook backup
	// (the workspace.js keys are looked up on call, that file loads after this one)
	return [userLoggedInKey, syncPendingKey, syncBaseKey, cloudSyncKey, sharedStateKey, viModeKey, viEscButtonKey, viHistoryKey, openedTabsKey, openedEditorsKey, tocSplitKey, treeWidthKey, treeWidthMobileKey, treeHeightKey, treePinnedKey, layoutKey, tocWidthKey, tocHeightKey, docPositionsKey, tocFoldsKey, cronExecutorKey, cronLastTickKey, cronLocalKey, scriptSecretsKey, "__caretTrace__", "__caretTraceLog__",
		"__handwritingZoom__", "__handwritingPressure__", "__handwritingDebug__"].includes(key); // the caret trace: carettrace.js; handwriting.js
}

function getAllLocalStorageItems() {
	if ( !validateUserConsent() ) { return [] }
	// the settings (localStorage) and the documents (docstore.js)
	const data = {}
	for ( const [key, value] of storageEntries() ) {
		if ( isDeviceOnlyKey(key) ) { continue }
		data[key] = value;
	}
	return data
}

function loadDataFromLocalStorageJson(jsonObject, excludeCurrentDocument=false, loadLastOpened=true, fromCloud=false){
	// fromCloud: a pulled notebook is checked against the last sync. A document changed only in the cloud
	// is taken without asking, one changed only here is kept (the next push sends it), and one changed
	// on both sides is shown side by side to pick from. From a backup every differing document is shown.
	if ( !validateUserConsent() ) { return }
	let dataObject = JSON.parse(jsonObject);
	if ( typeof(dataObject) != 'object' ){
		// this is a check for complex documents
		dataObject = JSON.parse(dataObject);
	}
	const base = fromCloud ? readSyncBase() : {};
	const synced = {};
	const conflicts = [];

	for ( const [key, value] of Object.entries(dataObject) ){
		if ( key  === lastOpenedKey ) { continue }
		if ( key === docPrefix + getDocumentName() && excludeCurrentDocument ) { console.log('skipping current doc');continue }
		if ( isDeviceOnlyKey(key) ) { continue }
		if ( key === foldersKey ) {
			// folders changed only on this device (e.g. a document was moved) stay as they are
			if ( fromCloud && base[key] === hashText(value) ) { continue }
			mergeFolders(value);
			if ( fromCloud ) { synced[key] = value }
			continue
		}
		const name = key.startsWith(docPrefix) ? key.replace(docPrefix, "") : null;
		const unsaved = name === null ? null : unsavedDocumentHtml(name);
		const existingDocument = storageGet(key)
		if ( existingDocument === value ) { synced[key] = value; continue }
		if ( fromCloud && base[key] === hashText(value) ) { continue } // only this device changed it
		const editedHere = existingDocument != null && ( !fromCloud || unsaved !== null || base[key] !== hashText(existingDocument) );
		if ( editedHere && name !== null ) {
			conflicts.push({ key, name, local: unsaved ?? existingDocument, remote: value });
			continue
		}
		if ( editedHere && !showConfirm(`!Do you want to overwrite '${key}'?`) ) { continue }

		// set remote value
		storageSet(key, value);
		synced[key] = value;
		if ( name !== null ) { reloadDocumentTabs(name) }
	}
	if ( fromCloud ) { rememberSynced(synced) }
	ensureDocumentIds(); // documents from before the ids (doclinks.js)
	// the settings may have come with the notebook
	applyFoldingSettings();
	applyLineNumbersSetting();
	applyFormattingBarSetting();
	scheduleToc(); // the headings it lists may have come with the notebook (toc.js)
	applyViMode();
	applyCronSetting(); // cron.js
	refreshFileTree();
	if (loadLastOpened){
		loadLastOpenedDocument();
	}
	resolveSyncConflicts(conflicts, fromCloud ? "Cloud" : "Backup", fromCloud);
	// a backup's documents and settings go to the cloud (cloudsync.js)
	if ( !fromCloud && typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() }
}

function resolveSyncConflicts(conflicts, sourceLabel, fromCloud, onResolved=null){
	// one document at a time: this device's version and the incoming one side by side (stacked on phones).
	// Closing the modal keeps this device's versions of the rest; a cloud conflict is asked again on the next sync.
	// onResolved(conflict, pick): the cloud sync (cloudsync.js) remembers what was picked
	const conflict = conflicts.shift();
	if ( !conflict ) { return }
	const {key, name, local, remote} = conflict;
	closeAllModals();
	createModal("Sync conflict", `
	<p class="sync-compare-info"></p>
	<p class="diff-summary"></p>
	<div class="compare-grid">
		<section class="compare-side"><h3>This device</h3><div class="compare-view"></div></section>
		<section class="compare-side"><h3>${sourceLabel}</h3><div class="compare-view"></div></section>
	</div>
	<div class="row">
		<button class="btn" data-pick="local">Keep this device's</button>
		<button class="btn primary" data-pick="remote">Use ${sourceLabel.toLowerCase()}'s</button>
		<button class="btn" data-pick="both">Keep both</button>
	</div>
	<p class="sync-review-count muted small">You have ${conflicts.length + 1} document(s) to review</p>`);
	const modal = document.getElementById("modal");
	modal.classList.add("sync-compare-modal");
	modal.querySelector(".sync-compare-info").textContent = conflict.info ||
		`'${documentLabel(name)}' was changed on this device and ${fromCloud ? "in the cloud since the last sync" : "differs from the backup"}. Pick the version to keep.`;
	const views = modal.querySelectorAll(".compare-view");
	const diff = renderLineDiff(views[0], views[1], splitDocumentId(local).html, splitDocumentId(remote).html);
	const summary = modal.querySelector(".diff-summary");
	if ( diff.removed || diff.added ) {
		summary.innerHTML = `<span class="diff-count-removed">−${diff.removed}</span>`
			+ ` <span class="diff-count-added">+${diff.added}</span>`
			+ ` <span class="diff-count-same">lines · ${diff.unchanged} unchanged</span>`;
	} else {
		summary.textContent = "No visible differences.";
	}
	syncScroll(...views);

	modal.querySelectorAll("[data-pick]").forEach((btn) => btn.addEventListener("click", () => {
		const pick = btn.dataset.pick;
		if ( pick === "remote" ) {
			storageSet(key, remote);
			reloadDocumentTabs(name, true);
		} else if ( pick === "both" ) {
			// (a shared document's copy is this user's, named after it: documentLabel, docstore.js)
			let copyName = `${documentLabel(name)} (${sourceLabel.toLowerCase()})`;
			for ( let i = 2; documentExists(copyName); i++ ) { copyName = `${documentLabel(name)} (${sourceLabel.toLowerCase()} ${i})` }
			docSet(copyName, withDocumentId(remote, newDocumentId()));
			const folder = folderOfDocument(name);
			if ( folder ) { assignDocumentFolder(copyName, folder) }
		}
		if ( onResolved ) { onResolved(conflict, pick) } else if ( fromCloud ) { rememberSynced({ [key]: remote }) }
		ensureDocumentIds();
		refreshFileTree();
		// the picked version or the copy goes to the cloud with the next sync
		if ( !onResolved && typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() }
		closeAllModals();
		resolveSyncConflicts(conflicts, sourceLabel, fromCloud, onResolved);
	}));
}

const inlineTags = new Set(["A", "ABBR", "B", "CODE", "EM", "I", "INPUT", "KBD", "LABEL", "MARK", "S", "SMALL", "SPAN", "STRIKE", "STRONG", "SUB", "SUP", "U"]);

function documentLines(html){
	// a document's lines: each top-level block, or a run of inline nodes up to a <br>, wrapped in a <div>
	const source = document.createElement("div");
	source.innerHTML = html;
	const lines = [];
	let run = null;
	const endRun = () => {
		if ( run && ( run.textContent.trim() !== "" || run.querySelector("input, img") ) ) { lines.push(run) }
		run = null;
	};
	for ( const node of [...source.childNodes] ) {
		const inline = node.nodeType === Node.TEXT_NODE || inlineTags.has(node.nodeName);
		if ( inline ) {
			run ??= document.createElement("div");
			run.appendChild(node);
		} else if ( node.nodeName === "BR" ) {
			if ( run ) { run.appendChild(node); endRun() }
		} else if ( node.nodeType === Node.ELEMENT_NODE ) {
			endRun();
			lines.push(node);
		}
	}
	endRun();
	return lines;
}

function renderLineDiff(localView, remoteView, localHtml, remoteHtml){
	// fills both views with their document, marking lines only on this device as removed (red)
	// and lines only in the incoming version as added (green); returns the counts for the summary
	const a = documentLines(localHtml), b = documentLines(remoteHtml);
	const ka = a.map((n) => n.outerHTML), kb = b.map((n) => n.outerHTML);
	// longest common subsequence, after trimming the shared start and end
	let start = 0;
	while ( start < ka.length && start < kb.length && ka[start] === kb[start] ) { start++ }
	let endA = ka.length, endB = kb.length;
	while ( endA > start && endB > start && ka[endA - 1] === kb[endB - 1] ) { endA--; endB-- }
	const n = endA - start, m = endB - start;
	const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
	for ( let i = n - 1; i >= 0; i-- ) {
		for ( let j = m - 1; j >= 0; j-- ) {
			lcs[i][j] = ka[start + i] === kb[start + j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
		}
	}
	let removed = 0, added = 0;
	for ( let i = 0, j = 0; i < n || j < m; ) {
		if ( i < n && j < m && ka[start + i] === kb[start + j] ) { i++; j++ }
		else if ( j < m && ( i === n || lcs[i][j + 1] >= lcs[i + 1][j] ) ) { b[start + j++].classList.add("diff-added"); added++ }
		else { a[start + i++].classList.add("diff-removed"); removed++ }
	}
	localView.replaceChildren(...a);
	remoteView.replaceChildren(...b);
	return { removed, added, unchanged: a.length - removed };
}

function syncScroll(a, b){
	// scrolling one view scrolls the other to the same relative position
	let leader = null;
	const follow = (from, to) => from.addEventListener("scroll", () => {
		if ( leader && leader !== from ) { return }
		leader = from;
		const range = from.scrollHeight - from.clientHeight;
		to.scrollTop = range > 0 ? from.scrollTop / range * (to.scrollHeight - to.clientHeight) : 0;
		requestAnimationFrame(() => requestAnimationFrame(() => { leader = null }));
	});
	follow(a, b);
	follow(b, a);
}

function hashText(text){
	// cyrb53: a short fingerprint of a document, enough to tell whether it changed since the last sync
	let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
	for ( let i = 0; i < text.length; i++ ) {
		const ch = text.charCodeAt(i);
		h1 = Math.imul(h1 ^ ch, 2654435761);
		h2 = Math.imul(h2 ^ ch, 1597334677);
	}
	h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function readSyncBase(){
	try { return JSON.parse(localStorage.getItem(syncBaseKey)) || {} } catch ( err ) { return {} }
}

function rememberSynced(entries, replace=false){
	// entries: {key: value} the cloud holds now; replace after a push, when the cloud holds exactly them
	const base = replace ? {} : readSyncBase();
	for ( const [key, value] of Object.entries(entries) ) { base[key] = hashText(value) }
	localStorage.setItem(syncBaseKey, JSON.stringify(base));
}


function notebookDataHtml(){
	// in Account, logged in or not (script2.js / script3.js): the notebook in this browser
	return `
	<h3>Notebook data</h3>
	<div class="stack">
		<div class="row">
			<button class="btn" type="button" id="backup-btn" onclick="saveBackup()">Export Notebook</button>
			<button class="btn" type="button" id="restore-btn" onclick="loadBackup()">Import Notebook</button>
			<button class="btn danger" type="button" id="clearall-btn" onclick="purgeLocalStorage()">Clear localStorage</button>
		</div>
		<p class="muted small">Export saves every document and setting of this browser to a <em>.writejs</em> file, Import replaces them with one. Clear deletes them from this browser.</p>
	</div>
	${typeof caretTraceHtml === "function" ? caretTraceHtml() : ""}`;
}

function purgeLocalStorage(doConfirm=true){
	if ( !doConfirm || confirm("Do you really want to delete everything from Browser?") ){
		localStorage.clear();
		docClear();
	}
	setUserLoggedIn(userLoggedIn);
	refreshFileTree();
}

function handleWidth(){
	const width = (window.innerWidth > 0) ? window.innerWidth : screen.width;
	isLowWidthViewport = ( width < 1000 ) ? true : false;
	if (  isLowWidthViewport && document.getElementById("menu").classList.contains("menu-opened") ) {
		document.getElementById("word-counter-container").classList.add("hidden");
	} else if ( wordCounterEnabled ){
		document.getElementById("word-counter-container").classList.remove("hidden");
	}
}

function handleMobileScrollEvent(e){
	// FIXME doesn't work well on Chrome mobile :'( But where is the issue? Maybe in Chrome itself?
	return
	if ( !isLowWidthViewport ) { return }

	if ( e.keyCode === 13 ){
		// Enter
		const lastElement = document.querySelector("#editor > :last-child");
		if ( isElementInViewport(lastElement)){ return}
			window.alert('scrolll');
			lastElement.scrollIntoView();
		
	}

}
function isElementInViewport (el) {

    // Special bonus for those using jQuery
    if (typeof jQuery === "function" && el instanceof jQuery) {
        el = el[0];
    }

    var rect = el.getBoundingClientRect();

    return (
        rect.top >= 0 &&
        rect.left >= 0 &&
        rect.bottom <= (window.innerHeight || document.documentElement.clientHeight) && /* or $(window).height() */
        rect.right <= (window.innerWidth || document.documentElement.clientWidth) /* or $(window).width() */
    );
}

function createNotification( text, type, timeout=notificationTimeout, isHtml=false) {
	// type: info, warning, error  (milessic-themes classes: notification-info/-warn/-error)
	type = type === "warning" ? "warn" : type;
	handleExistingNotifications(text, type, isHtml);
	try {
		const n_div = document.createElement("div");
		// notification-container is only a JS hook; the look comes from the theme
		n_div.setAttribute("class" ,`notification-container notification-${type}`);
		n_div.setAttribute("role", type === "error" ? "alert" : "status");

		const div_text = document.createElement("div");
		div_text.setAttribute("class", "notification-text");
		if ( isHtml ){
			div_text.innerHTML = text;
		} else {
			div_text.innerText = text;
			// handle bold
			div_text.innerHTML = div_text.innerHTML.replace(/__/, "<strong>").replace(/__/, "</strong>");
		}


		const close = document.createElement("button");
		close.setAttribute("class", "small-btn");
		close.setAttribute("aria-label", "Close");
		close.innerText = "✕";
		close.addEventListener("click", () => {closeNotification(n_div)});


		
		n_div.appendChild(div_text);
		n_div.appendChild(close);

		document.querySelector("#notifications-container").appendChild(n_div)

		if ( timeout ){
			setTimeout(() => closeNotification(n_div), timeout);
		}
		return n_div;
	} catch ( err ) {
		window.alert(`${text}\n\n\n${err}`)
	}
}

function closeNotification(notificationDiv){
	notificationDiv.classList.add("hidden");
	setTimeout(() => notificationDiv.remove(), 800)
}

function handleExistingNotifications(text, type, isHtml){
	try {
		document.querySelectorAll(".notification-container").forEach((e) => {
			if ( e.classList.contains(`notification-${type}`) && (e.childNodes[0].innerText === text || e.childNodes[0].innerHTML === text ) ) {
				e.remove();
			} 
		})
	} catch (err) {
		console.error(isHtml, err);
	}
}

function closeAllNotifications(){
	document.querySelectorAll(".notification-container").forEach((e) => {closeNotification(e)})
}
function informError(notificationText, error, type="error"){
	console.error(notificationText, error);
	createNotification(notificationText, type, notificationTimeoutLong);
}

function createInsertLinkModal(){
	if ( document.querySelector(".insert-link-modal") ) { closeInsertLinkModal();return }
	const c_div = document.createElement("dialog");
	c_div.setAttribute("class","modal-container insert-link-modal");
	try {
		c_div.innerHTML = `
		<div class="stack">
			<label>Link Text<input id='link-name' type='text' value="${caretPosition.cloneContents().textContent}"></label>
			<label>Link url<input id='link-href' type='text'></label>
			<label>Write.JS doc<input id='link-doc' type='text' list='link-doc-options' placeholder='Link a document instead of a url' autocomplete='off'></label>
			<datalist id='link-doc-options'></datalist>
		</div>
		`
	} catch ( err ) {
		informError("First, point where the link shuold be inserted", err, "warning")
		return
	}
	fillDocumentLinkOptions(c_div.querySelector("#link-doc-options"));
	// a picked document is linked instead of the url, its name is the text unless one is typed
	c_div.querySelector("#link-doc").addEventListener("input", (e) => {
		c_div.querySelector("#link-href").disabled = Boolean(e.target.value);
	});
	const b_div = document.createElement("div");
	b_div.classList.add("row");
	b_div.style.marginTop = ".8rem";

	const btn = document.createElement("button");
	btn.classList.add("btn", "primary");
	btn.innerText = "Add";
	btn.addEventListener("click", insertLink);

	const cnl = document.createElement("button");
	cnl.classList.add("btn");
	cnl.innerText = "Cancel";
	cnl.addEventListener("click", closeInsertLinkModal);

	b_div.appendChild(btn);
	b_div.appendChild(cnl);

	c_div.appendChild(b_div)
	document.body.appendChild(c_div)
	c_div.show();
}

function insertLink(){
	const docName = document.getElementById("link-doc").value;
	if ( docName ) {
		if ( insertDocumentLink(docName, document.getElementById("link-name").value) ) { closeInsertLinkModal() }
		return
	}
	const href = document.getElementById("link-href").value;
	const text = document.getElementById("link-name").value;
	if ( !href || !text ) { informError("Both Text and Link have to be provided!","");return}
	const html = `<a contenteditable="false" href="${href}" target="about:blank">${text}</a>`
	injectHtml(html)
	document.execCommand('createlink', false, href)
	closeInsertLinkModal();
}

function handlePasteLinkOnSelection(e){
	// pasting an http(s) url while text is selected turns the selection into a link
	const url = (e.clipboardData?.getData("text/plain") || "").trim();
	if ( !/^https?:\/\/\S+$/i.test(url) ) { return }
	const selection = window.getSelection();
	if ( !selection.rangeCount || selection.isCollapsed || !selection.toString().trim() ) { return }
	if ( !e.target.closest('[contenteditable="true"]') ) { return }
	e.preventDefault();
	document.execCommand('createlink', false, url);
	const anchor = selection.anchorNode?.parentElement?.closest("a");
	if ( anchor ) { anchor.setAttribute("target", "about:blank") }
}

// https:// links of the documents and of the notifications: in the installed app, opened in the system's browser (Settings)
document.addEventListener("click", handleHyperlinkClick);

function openLinksInApp(){
	// on until "In system browser" is picked: links work as they always did
	return localStorage.getItem(openLinksKey) !== "browser";
}

function runsAsInstalledApp(){
	// a window of its own: Safari's Add to Dock / Add to Home Screen, an installed Chrome or Edge app
	return ["standalone", "minimal-ui", "window-controls-overlay", "fullscreen"].some((mode) => window.matchMedia(`(display-mode: ${mode})`).matches)
		|| navigator.standalone === true;
}

function handleHyperlinkClick(e){
	// a plain click; Ctrl/Cmd, Shift and the middle button are left to the browser
	if ( openLinksInApp() || !runsAsInstalledApp() ) { return }
	const link = e.target.closest?.("a[href]");
	if ( !link || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey ) { return }
	// a link that is edited as text (pasted over a selection) only takes the caret, as it did before
	if ( !link.closest(".editor, #notifications-container, .compare-view") || link.isContentEditable ) { return }
	const href = link.getAttribute("href");
	if ( !/^https:\/\//i.test(href) ) { return }
	e.preventDefault();
	// a new top-level browsing context, not tied to the app (noopener): the installed app hands it to the main browser
	// (Safari's web apps to the default browser, Chrome and Edge to a tab of their browser window)
	window.open(href, "_blank", "noopener,noreferrer");
}

function closeInsertLinkModal(){
	document.querySelectorAll('.insert-link-modal').forEach((e) => e.remove());
}


function injectHtml(html){
	// inserts HTML into pointer place
	injectIntoDocument(html, true);
}

function injectIntoDocument(content, isHtml){
	if ( caretPosition ) {
		try { 
			let newNode = null;
			if ( isHtml ){
				newNode = document.createElement("span");
				newNode.innerHTML = content;
				caretPosition.deleteContents(); // delete selected text if it's selected
			} else {
				newNode = document.createTextNode(content);
			}
			caretPosition.insertNode(newNode);
		} catch ( err ) {
			informError("Cannot perform action!", err)
		}
	} else {
		let newNode = null;
		if ( isHtml ){
			newNode = document.createElement("div");
			newNode.innerHTML = content;
		} else {
			newNode = document.createTextNode(content);
		}
		document.querySelector("#editor").appendChild(newNode)
	}
	updateCaretPosition();
}
function updateCaretPosition(){
	selection = window.getSelection();
	if ( selection.rangeCount > 0 ) {
		caretPosition = selection.getRangeAt(0);
	}
}

function countWords() {
  	docTextAsArray = getDocumentText(false).trim().split(/\s+/);
	if ( docTextAsArray.length === 1 && !docTextAsArray[0]){
		return 0
	}
	return docTextAsArray.length
}

function saveSetting(key, value){
	if ( !validateUserConsent() ) { return }
	localStorage.setItem(key, value);
}

function adjustSelectionRange(n) {
    const selectionThis = window.getSelection();
    if (!selection.rangeCount) {
        console.warn("No selection found.");
        return;
    }

    const range = selectionThis.getRangeAt(0); // Get the current range
    const newStart = range.startOffset + n;
    const newEnd = range.endOffset + n;

    // Ensure the new range stays within the bounds of the selected node's text
    const textContent = range.startContainer.textContent;
    if (newStart < 0 || newEnd > textContent.length) {
        console.warn("New range exceeds text bounds.");
        return;
    }

    // Update the range
    range.setStart(range.startContainer, newStart);
    range.setEnd(range.endContainer, newEnd);

    // Apply the updated range to the selection
    selectionThis.removeAllRanges();
    selectionThis.addRange(range);
}

function changeTabBehavior(e){
	// in a table, Tab moves between the cells (tables.js)
	if ( e.key === "Tab" && !e.defaultPrevented ){
		e.preventDefault();
		e.shiftKey ? removeTab() : insertTab();
    }
}

function getCaretListItem(){
	// the <li> holding the caret in the focused editor, or null
	const editor = document.getElementById("editor");
	const selection = window.getSelection();
	if ( !selection.rangeCount ) { return null }
	const node = selection.getRangeAt(0).startContainer;
	const li = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest("li");
	return li && editor.contains(li) ? li : null;
}

function handleListItemMove(e){
	// Cmd+Ctrl+ArrowUp/ArrowDown (or k/j) moves the caret's list item, or the selected ones, above / below its neighbour
	if ( !e.metaKey || !e.ctrlKey || e.altKey || e.shiftKey ) { return }
	const up = e.key === "ArrowUp" || e.key.toLowerCase() === "k";
	if ( !up && e.key !== "ArrowDown" && e.key.toLowerCase() !== "j" ) { return }
	const editor = e.target.closest?.(".editor");
	const li = editor && getCaretListItem();
	if ( !li || !editor.contains(li) ) { return }
	e.preventDefault();
	e.stopPropagation();
	moveListItems(editor, li, up);
}

function listItemUnit(li){
	// an item with the lists nested under it: inside it, or right after it (execCommand("indent") nests them so)
	const unit = [li];
	for ( let next = li.nextElementSibling; next && (next.nodeName === "UL" || next.nodeName === "OL"); next = next.nextElementSibling ) {
		unit.push(next);
	}
	return unit;
}

function isListElement(el){
	return el?.nodeName === "UL" || el?.nodeName === "OL";
}

function nestedListsOf(li){
	// the lists nested under an item, inside it or right after it (listItemUnit)
	return [...[...li.children].filter(isListElement), ...listItemUnit(li).slice(1)];
}

function listOwner(list){
	// the item a nested list is under: the one it is in, or the one right before it (and its other nested lists)
	if ( list.parentElement?.nodeName === "LI" ) { return list.parentElement }
	let prev = list.previousElementSibling;
	while ( isListElement(prev) ) { prev = prev.previousElementSibling }
	return prev?.nodeName === "LI" && isListElement(list.parentElement) ? prev : null;
}

function moveListsOutOfItems(editor){
	// a list nested inside an item goes right after it, as Tab nests them: Chrome's Enter at the end of an item
	// moves a list inside it into the new item, and Shift+Tab breaks one. Only for a loaded document, before any
	// edit: nodes moved by hand would break the browser's undo
	for ( const li of editor.querySelectorAll("li") ) {
		const first = [...li.childNodes].findIndex(isListElement);
		if ( first === -1 ) { continue }
		const rest = [...li.childNodes].slice(first);
		if ( !rest.every((node) => isListElement(node) || (node.nodeType === Node.TEXT_NODE && node.textContent.trim() === "")) ) { continue }
		// an item that is only its lists (left by Enter or undo) shows as checkboxes or bullets side by side: it goes
		if ( [...li.childNodes].slice(0, first).every((node) => node.nodeName === "BR" || node.textContent.trim() === "") ) {
			li.replaceWith(...rest);
			continue
		}
		li.after(...rest);
	}
}

function moveHeadingsOutOfLines(editor){
	// a heading inside a line <div> (formatBlock on a line nested in another one makes them) goes up to the editor,
	// splitting the lines around it, so it folds (folding.js) and counts as a heading; not out of lists, quotes or tables
	const blank = (nodes) => nodes.every((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() === "");
	for ( const heading of editor.querySelectorAll("h1, h2, h3, h4") ) {
		const lines = [];
		for ( let el = heading.parentElement; el && el !== editor; el = el.parentElement ) { lines.push(el) }
		if ( !lines.length || !lines.every((el) => el.nodeName === "DIV") ) { continue }
		while ( heading.parentElement !== editor ) {
			const line = heading.parentElement;
			const after = line.cloneNode(false);
			while ( heading.nextSibling ) { after.appendChild(heading.nextSibling) }
			// the heading's break line stays right under it
			const hr = [...after.childNodes].find((node) => !blank([node]));
			const headingBreak = isHeadingBreak(hr) ? hr : null;
			line.after(heading);
			if ( headingBreak ) { heading.after(headingBreak) }
			if ( !blank([...after.childNodes]) ) { (headingBreak || heading).after(after) }
			if ( blank([...line.childNodes]) ) { line.remove() }
		}
	}
}

function moveLinesOutOfLines(editor){
	// a line holding lines, headings or lists (insertHTML on an empty line puts them inside it) is replaced by them;
	// text beside them gets its own line
	for ( const line of [...editor.children] ) {
		if ( line.nodeName !== "DIV" || ![...line.children].some(isBlockNode) ) { continue }
		splitLineIntoBlocks(line);
	}
}

function moveRulesOutOfLines(editor){
	// a rule inside a line (--- typed on a line, or inserted into one: <div><hr><div>text</div></div>) is a line of its
	// own, so a heading's section can start with it (folding.js) and vi and the line numbers count it; the caret stays
	const hasRule = (line) => line.nodeName === "DIV" && [...line.children].some((el) => el.nodeName === "HR");
	const selection = window.getSelection();
	const saved = selection.rangeCount ? [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset] : null;
	let moved = false;
	for ( let lines; (lines = [...editor.children].filter(hasRule)).length; ) {
		lines.forEach(splitLineIntoBlocks);
		moved = true;
	}
	if ( moved && saved && editor.contains(saved[0]) && editor.contains(saved[2]) ) { selection.setBaseAndExtent(...saved) }
}

function isEmptyLine(el){
	return el?.nodeName === "DIV" && el.textContent === "" && !el.querySelector(":not(br)");
}

function ruleAtCaret(node, offset){
	// the rule the caret is on: right before or after it, between the editor's lines (the browser's caret gets there
	// with the arrow keys, vi's sits before it)
	if ( node?.nodeType !== Node.ELEMENT_NODE ) { return null }
	return [node.childNodes[offset], node.childNodes[offset - 1]].find((n) => n?.nodeName === "HR") || null;
}

function removeRule(rule){
	// a rule is deleted like one character: the lines around it stay as they are
	const range = document.createRange();
	range.selectNode(rule);
	const selection = window.getSelection();
	selection.removeAllRanges();
	selection.addRange(range);
	document.execCommand("delete");
}

function removeLinesAfterRule(rule, last){
	// the lines from the one under the rule to last go. execCommand("delete") next to a rule merges what follows into
	// the deleted lines (an empty line's <br> goes into a checklist item, a heading becomes a line), so the rule goes
	// with them and comes back with insertHTML at the end of the line over it: both stay on the browser's undo stack
	const before = rule.previousElementSibling;
	const html = rule.outerHTML;
	const selection = window.getSelection();
	const range = document.createRange();
	if ( !before || !/^(DIV|H[1-6])$/.test(before.nodeName) || before.textContent === "" ) {
		// no line over it the rule could come back after: the lines go by hand, out of the undo stack
		while ( rule.nextSibling && rule.nextSibling !== last ) { rule.nextSibling.remove() }
		last.remove();
		return
	}
	range.setStartBefore(rule);
	range.setEndAfter(last);
	selection.removeAllRanges();
	selection.addRange(range);
	document.execCommand("delete");
	range.selectNodeContents(before);
	range.collapse(false);
	if ( before.lastChild?.nodeName === "BR" ) { range.setStartBefore(before.lastChild) }
	selection.removeAllRanges();
	selection.addRange(range);
	document.execCommand("insertHTML", false, html);
}

function atLineEdge(block, node, offset, end){
	// the caret is at the start (or end) of block: nothing but a trailing <br> or empty text between them
	const ignorable = (n) => n && ((n.nodeType === Node.TEXT_NODE && n.data === "") || (end && n.nodeName === "BR" && !n.nextSibling));
	const length = node.nodeType === Node.TEXT_NODE ? node.data.length : node.childNodes.length;
	if ( node.nodeType === Node.TEXT_NODE ? offset !== (end ? length : 0) : [...node.childNodes].slice(end ? offset : 0, end ? length : offset).some((n) => !ignorable(n)) ) { return false }
	for ( ; node !== block; node = node.parentNode ) {
		for ( let n = end ? node.nextSibling : node.previousSibling; n; n = end ? n.nextSibling : n.previousSibling ) {
			if ( !ignorable(n) ) { return false }
		}
	}
	return true
}

function handleRuleInput(e){
	// a rule is one character: Backspace / Delete next to it take it, nothing can be typed on it, and the empty line
	// under it goes without the browser merging the line after into the rule's place
	const editor = e.target.closest?.(".editor");
	const selection = window.getSelection();
	if ( !editor || e.defaultPrevented || !selection.rangeCount || !selection.isCollapsed ) { return }
	const {focusNode: node, focusOffset: offset} = selection;
	if ( !editor.contains(node) ) { return }
	const backward = e.inputType === "deleteContentBackward";
	const forward = e.inputType === "deleteContentForward";
	const onRule = ruleAtCaret(node, offset);
	if ( onRule ) {
		if ( !backward && !forward && !e.inputType.startsWith("insert") ) { return }
		e.preventDefault();
		if ( backward || forward ) {
			removeRule(onRule);
			performAutoSave();
		}
		return
	}
	if ( !backward && !forward ) { return }
	let line = node;
	while ( line.parentNode !== editor ) { line = line.parentNode }
	if ( line.nodeType !== Node.ELEMENT_NODE || !atLineEdge(line, node, offset, forward) ) { return }
	const caret = [node, offset];
	if ( backward && line.previousElementSibling?.nodeName === "HR" ) {
		e.preventDefault();
		removeRule(line.previousElementSibling);
	} else if ( backward && isEmptyLine(line.previousElementSibling) && line.previousElementSibling.previousElementSibling?.nodeName === "HR" ) {
		e.preventDefault();
		const empty = line.previousElementSibling;
		removeLinesAfterRule(empty.previousElementSibling, empty);
	} else if ( forward && line.nextElementSibling?.nodeName === "HR" ) {
		e.preventDefault();
		removeRule(line.nextElementSibling);
	} else if ( forward && isEmptyLine(line) && line.previousElementSibling?.nodeName === "HR" && line.nextElementSibling ) {
		e.preventDefault();
		const next = line.nextElementSibling;
		removeLinesAfterRule(line.previousElementSibling, line);
		let start = next;
		while ( start.firstChild && start.firstChild.nodeType === Node.ELEMENT_NODE && start.firstChild.nodeName !== "BR" ) { start = start.firstChild }
		caret.splice(0, 2, start, 0);
	} else {
		return
	}
	if ( editor.contains(caret[0]) ) { selection.collapse(...caret) }
	performAutoSave();
}

function splitLineIntoBlocks(line){
	const parts = [];
	let text = null;
	for ( const node of [...line.childNodes] ) {
		if ( isBlockNode(node) ) { text = null; parts.push(node); continue }
		// the <br> that kept the line open goes with it
		if ( node.nodeName === "BR" && !text ) { continue }
		if ( !text ) { text = document.createElement("div"); parts.push(text) }
		text.appendChild(node);
	}
	line.replaceWith(...parts);
}

function removeInlineStyles(editor){
	// Chrome keeps the look of text moved between blocks (Backspace/Delete joining a heading and a line, formatBlock,
	// list items) by wrapping it in <span style="font-size: 1.3em; ..."> with the old block's computed style, so a line
	// takes a heading's size and the other way round; the editor never makes styled spans itself, so they go away
	// (and <b style>, <i style>, ... from insertHTML)
	for ( const el of editor.querySelectorAll("[style]") ) {
		// Table dimensions are document content; discard other imported presentation.
		if ( el.matches("td, th, tr") ) {
			const property = el.nodeName === "TR" ? "height" : "width";
			const value = el.style[property];
			el.removeAttribute("style");
			if ( /^\d+(?:\.\d+)?px$/.test(value) && parseFloat(value) > 0 ) {
				el.style[property] = value;
				if ( property === "width" ) {
					el.style.minWidth = value;
					el.style.maxWidth = value;
					el.style.overflowWrap = "anywhere";
				}
			}
			continue;
		}
		if ( el.nodeName === "SPAN" && el.attributes.length === 1 ) { el.replaceWith(...el.childNodes) }
		else { el.removeAttribute("style") }
	}
}

// pasting a list (or lines of text) into a list: its items become items of that list, where the caret is (before, after,
// or splitting its item), nested ones nested as Tab nests them; into a checklist, items without a checkbox get one
const pastedListLine = /^([ \t]*)([-*+]|\d+[.)])[ \t]+(?:\[([ xX]?)\](?:[ \t]+|$))?(.*)$/;
const pastedInlineTags = new Set(["B", "STRONG", "I", "EM", "U", "S", "STRIKE", "CODE", "A"]);

function pastedItemsFromText(text){
	// "- a", "* a", "1. a", "- [ ] a", "- [] a", "- [x] a" lines, nested by their indent; any other line is an item
	// of its own too, when there is more than one line; null for one line that isn't one
	const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((line) => line.trim() !== "");
	if ( !lines.length || (lines.length === 1 && !pastedListLine.test(lines[0])) ) { return null }
	const root = { children: [], indent: -1 };
	const stack = [root];
	for ( const line of lines ) {
		const [, space, marker, box, content] = line.match(pastedListLine) || [null, line.match(/^[ \t]*/)[0], "", undefined, line.trim()];
		const indent = space.replace(/\t/g, " ".repeat(indentSize)).length;
		while ( stack.length > 1 && stack.at(-1).indent >= indent ) { stack.pop() }
		const parent = stack.at(-1);
		const item = { html: escapeHtmlText(content), checked: box === undefined ? null : box.trim() !== "", children: [], indent, ordered: /\d/.test(marker) };
		parent.children.push(item);
		stack.push(item);
	}
	return root.children;
}

function pastedItemsFromHtml(html){
	// the clipboard's HTML when it is a list (and nothing else but whitespace); parsed inert, only text and simple
	// formatting are kept
	const doc = new DOMParser().parseFromString(html, "text/html");
	const blocks = [...doc.body.childNodes].filter((node) => node.nodeType === Node.ELEMENT_NODE || node.textContent.trim() !== "");
	if ( !blocks.length || !blocks.every(isListElement) ) { return null }
	return blocks.flatMap(pastedListItems);
}

function pastedListItems(list){
	// items of a pasted list, with the lists nested in them or right after them
	const items = [];
	for ( const child of list.children ) {
		if ( child.nodeName === "LI" ) {
			const checkbox = child.querySelector(':scope > input[type="checkbox"]');
			const checked = child.hasAttribute("data-checked") ? child.dataset.checked === "true" : checkbox ? checkbox.checked : null;
			const own = [...child.childNodes].filter((node) => !isListElement(node) && node !== checkbox);
			items.push({ html: own.map(safeInlineHtml).join("").trim(), checked, children: [], ordered: list.nodeName === "OL" });
			for ( const nested of [...child.children].filter(isListElement) ) { items.at(-1).children.push(...pastedListItems(nested)) }
		} else if ( isListElement(child) ) {
			const nested = pastedListItems(child);
			items.length ? items.at(-1).children.push(...nested) : items.push(...nested);
		}
	}
	return items;
}

function safeInlineHtml(node){
	if ( node.nodeType === Node.TEXT_NODE ) { return escapeHtmlText(node.textContent.replace(/\s+/g, " ")) }
	if ( node.nodeType !== Node.ELEMENT_NODE ) { return "" }
	const inner = [...node.childNodes].map(safeInlineHtml).join("");
	if ( !pastedInlineTags.has(node.nodeName) ) { return inner }
	const tag = node.nodeName.toLowerCase();
	if ( tag !== "a" ) { return `<${tag}>${inner}</${tag}>` }
	const href = node.getAttribute("href") || "";
	return /^(https?:|mailto:)/i.test(href) ? `<a href="${escapeHtmlText(href)}" target="about:blank">${inner}</a>` : inner;
}

function escapeHtmlText(text){
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function pastedItemsHtml(items, asTask){
	return items.map((item) => {
		const checked = item.checked !== null ? item.checked : asTask ? false : null;
		const nested = item.children.length ? item.children[0].ordered ? "ol" : "ul" : "";
		return `<li${checked === null ? "" : ` data-checked="${checked}"`}>${item.html || "<br>"}</li>`
			+ (nested ? `<${nested}>${pastedItemsHtml(item.children, asTask)}</${nested}>` : "");
	}).join("");
}

function handlePasteListIntoList(e){
	if ( e.defaultPrevented ) { return }
	const editor = e.target.closest?.(".editor");
	const selection = window.getSelection();
	if ( !editor || !selection.rangeCount ) { return }
	const range = selection.getRangeAt(0);
	const itemOf = (node) => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest("li");
	const li = itemOf(range.startContainer);
	if ( !li || !editor.contains(li) || itemOf(range.endContainer)?.parentElement !== li.parentElement ) { return }
	const html = e.clipboardData?.getData("text/html");
	const items = (html && pastedItemsFromHtml(html)) || pastedItemsFromText(e.clipboardData?.getData("text/plain") || "");
	if ( !items?.length ) { return }
	e.preventDefault();
	document.execCommand("insertHTML", false, pastedItemsHtml(items, li.hasAttribute("data-checked")));
}

function moveListItems(editor, li, up){
	const selection = window.getSelection();
	const range = selection.getRangeAt(0);
	const [startNode, startOffset, endNode, endOffset] = [range.startContainer, range.startOffset, range.endContainer, range.endOffset];
	const list = li.parentElement;
	// the selected items of the caret's list, first to last; an end in a nested item counts as its parent item
	const itemIn = (node) => {
		let el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
		while ( el && el.parentElement !== list ) { el = el.parentElement }
		while ( el && el.nodeName !== "LI" ) { el = el.previousElementSibling } // a nested list right after its item
		return el;
	};
	const first = itemIn(range.startContainer) || li;
	const last = itemIn(range.endContainer) || li;
	const items = [];
	for ( let el = first; el; el = el.nextElementSibling ) {
		if ( el.nodeName === "LI" ) { items.push(...listItemUnit(el)) }
		if ( el === last ) { break }
	}
	if ( !items.length ) { return }
	if ( up ) {
		let prev = items[0].previousElementSibling;
		while ( prev && prev.nodeName !== "LI" ) { prev = prev.previousElementSibling }
		if ( !prev ) { return }
		prev.before(...items);
	} else {
		let next = items.at(-1).nextElementSibling;
		if ( next?.nodeName !== "LI" ) { return }
		listItemUnit(next).at(-1).after(...items);
	}
	// moving the nodes drops the selection: it comes back on the same text
	const moved = document.createRange();
	moved.setStart(startNode, startOffset);
	moved.setEnd(endNode, endOffset);
	selection.removeAllRanges();
	selection.addRange(moved);
	updateCaretPosition();
	items[0].scrollIntoView({ block: "nearest" });
	// a change like after an edit (unsaved tab, autosave)
	editor.dispatchEvent(new Event("input", { bubbles: true }));
	if ( editor.id === "editor" ) { performAutoSave() }
}

function restoreEditorSelection(){
	// toolbar buttons may take the focus: bring the caret back into the editor
	const editor = document.getElementById("editor");
	const selection = window.getSelection();
	if ( selection.rangeCount && editor.contains(selection.anchorNode) ) { return }
	if ( lastEditorRange && editor.contains(lastEditorRange.commonAncestorContainer) ){
		// focusing the editor scrolls to its top: the caret's place is where the view stays
		editor.focus({preventScroll: true});
		selection.removeAllRanges();
		selection.addRange(lastEditorRange);
	}
}

function insertTab(){
	restoreEditorSelection();
	// in a list, Tab nests the item (moves the bullet right)
	if ( getCaretListItem() ) {
		keepTaskItemState(() => document.execCommand("indent", false, null));
		updateCaretPosition();
		return
	}
	updateCaretPosition();
	// delete selection
    caretPosition.deleteContents();
	
	// create text node for indent
    const tabNode = document.createTextNode(" ".repeat(indentSize));
	caretPosition.insertNode(tabNode);

	// move the caret
	caretPosition.setStartAfter(tabNode);
	caretPosition.setEndAfter(tabNode);
	selection.removeAllRanges();
	selection.addRange(caretPosition);
}

function removeTab(){
	restoreEditorSelection();
	// in a list, Shift+Tab un-nests the item (moves the bullet left)
	if ( getCaretListItem() ) {
		keepTaskItemState(() => document.execCommand("outdent", false, null));
		updateCaretPosition();
		return
	}
	// elsewhere it removes up to one indent of spaces before the caret
	const selection = window.getSelection();
	if ( !selection.rangeCount || !selection.isCollapsed ) { return }
	const range = selection.getRangeAt(0);
	const node = range.startContainer;
	if ( node.nodeType !== Node.TEXT_NODE ) { return }
	const before = node.textContent.slice(0, range.startOffset);
	const spaces = before.length - before.replace(/[ \u00a0]+$/, "").length;
	const n = Math.min(spaces, indentSize);
	if ( !n ) { return }
	range.setStart(node, range.startOffset - n);
	selection.removeAllRanges();
	selection.addRange(range);
	document.execCommand("delete", false, null);
	updateCaretPosition();
}

function handleListItemBackspace(e){
	// mobile: Backspace at the beginning of a nested list item un-nests it, like Shift+Tab; at the beginning of
	// an item of a top-level list it stays the browser's: it merges into the item above (taking it out of the list
	// would split the list in two), only the first item leaves the list
	if ( !isLowWidthViewport || e.inputType !== "deleteContentBackward" || !e.cancelable ) { return }
	const selection = window.getSelection();
	if ( !selection.rangeCount || !selection.isCollapsed ) { return }
	const li = getCaretListItem();
	if ( !li ) { return }
	const nested = Boolean(li.parentElement.parentElement?.closest("ul, ol, li"));
	let prev = li.previousElementSibling;
	while ( prev && prev.nodeName !== "LI" ) { prev = prev.previousElementSibling }
	if ( !nested && prev ) { return }
	const beforeCaret = document.createRange();
	beforeCaret.setStart(li, 0);
	beforeCaret.setEnd(selection.anchorNode, selection.anchorOffset);
	if ( beforeCaret.toString().replace(/\u200b/g, "") !== "" ) { return }
	e.preventDefault();
	removeTab();
	performAutoSave();
}

function copyMarkdown(){
	navigator.clipboard.writeText(
		getContentAsMarkdown(withoutScripts(getDocumentText())) // scripting.js
	);
}

function userConsentModal(force=false){
	// force: opened from the menu, so it shows (and allows withdrawing) an already given consent
	if ( userConsent == 1 && !force ) { return }
	const given = userConsent == 1;
	const html = `
	<div class="stack">
		<p>Write.JS keeps your work in your browser. To do that, it needs your consent to store
		<strong>documents and settings</strong> in your browser's LocalStorage (documents, folders, autosave, layout, last opened document).</p>
		<p class="muted small">
			Some cookies are set only when you use the feature that needs them: a theme cookie when you pick a theme,
			and session cookies when you log in. Write.JS uses no analytics, tracking or advertising cookies.
		</p>
		<div class="modal-bottom stack">
			${given ? `<p><strong>You have agreed.</strong> Withdrawing stops saving new data; documents already saved stay until you use <em>Clear localStorage</em>.</p>` : ""}
			<div class="row">
				<button class="btn primary" onclick="setUserConsent(1)">${given ? "Keep agreeing" : "Agree"}</button>
				<button class="btn" onclick="setUserConsent(0)">${given ? "Withdraw consent" : "Decline"}</button>
			</div>
			${given ? "" : `<p class="small">Without consent this dialog shows on every visit, and saving documents and autosave won't work.
			<strong>If you have already written something, agree, then save it or enable AutoSave.</strong></p>`}
			<p class="small">
				<a href="/privacy" target="_blank">Privacy Policy</a> ·
				<a href="/terms" target="_blank">Terms of Service</a>
			</p>
		</div>
	</div>
	`
	createModal("Your data in Write.JS", html)
}

function setUserConsent(value, reloadAfter=false){
	if ( value == 1 ){
		userConsent = 1
		localStorage.setItem(userConsentKey, value);
		closeAllModals("Login");
		if ( reloadAfter ) {
			window.location.reload()
		}
	} else {
		userConsent = 0;
		// forget a previously given consent, so it isn't restored on the next visit
		localStorage.removeItem(userConsentKey);
		closeAllModals();
	}
}

function validateUserConsent(showMessage=true){
	if ( userConsent == 1 ){
		return true
	} else if ( showMessage ) {
		const html = `
			<span>For this action, you need to consent to store data!</span>
			<button class="btn small" onclick="userConsentModal()">Change Settings</button>
		`
		createNotification(html, "warning", notificationTimeoutLong, true)
	}
	return false
}

function updateTitle(){
	// updates title due with document name
	const docName = documentLabel(getDocumentName());
	let newName = new String();
	if  ( docName ) {
		newName = docName + " - " + baseTitle;
	} else {
		newName = baseTitle;
	}
	document.title = newName;
}

function loadBackup(){
	const inp = document.createElement("input");
	inp.type = "file";
	inp.setAttribute("accept", ".writejs");

	inp.addEventListener("change", (e) => {
		const reader = new FileReader();
		const file = e.target.files[0];
		if ( file ) {
			reader.readAsText(file)
			reader.onload = ( () => {
				if ( showConfirm(`Do you want to REPLACE your notebook with ${file.name}`) ) {
					const obj = `${reader.result}`;
					loadNotebookFromJson(obj,false)
				}
			})
		}
	})

	document.body.appendChild(inp);
	inp.click();
	document.body.removeChild(inp);

}
function saveBackup(){
	try {
		const data = JSON.stringify(getAllLocalStorageItems());
		const compressedData = compressObject(data);
		const blob = new Blob([compressedData], { type: "writejs"});
		const link = document.createElement("a");
		link.href = URL.createObjectURL(blob);
		link.download = "writejs_backup.writejs";
		link.click();
		createNotification("Backup 'writejs_backup.writejs' has been created!<br>To laod it use console and function <b>loadDataFromLocalStorageJson(backupAsString)</b>", "info", notificationTimeoutLong, true);
	} catch ( err ) {
		informError("Cannot save backup!", err)
	}

}

function simulateKeyPress(key, code, keyCode, which, howManyTimes=1) {
	console.warn("doenst work in contenteditable")
	for ( let i=0; i < howManyTimes; i++){
    	const event = new KeyboardEvent('keydown', {
    	    key: key,
    	    code: code,
    	    keyCode: keyCode,
    	    which: which,
    	    bubbles: true,
    	    cancelable: true
    	});
		caretPosition.commonAncestorContainer.parentNode.dispatchEvent(event)
	}

}


function moveCaretToNextElement() {
	locator = 'span, input, button, textarea, select, a[href], [tabindex]:not([tabindex="-1"])'
	locator = 'span, div,input, button, textarea, select, a[href], [tabindex]:not([tabindex="-1"])'
    const focusableElements = Array.from(
        document.querySelectorAll(locator)
    ).filter(el => !el.disabled && el.offsetParent !== null); // Exclude disabled/hidden elements

    const currentIndex = focusableElements.indexOf(document.activeElement);
    if (currentIndex !== -1 && currentIndex < focusableElements.length - 1) {
		const newEl = focusableElements[currentIndex + 1]
		newEl.focus()
    } 
}

function moveCaretToEndById(elementId) {
    const element = document.getElementById(elementId);
    if (!element) {
        console.error(`Element with ID "${elementId}" not found.`);
        return;
    }
    
    element.focus(); // Focus the element
    
    if (window.getSelection && document.createRange) {
        range = caretPosition
        selection = window.getSelection();
        
        range.selectNodeContents(element);
        range.collapse(false); // Move to end
        
        selection.removeAllRanges();
        selection.addRange(range);
    } else if (document.selection && document.body.createTextRange) { // For older IE
        const range = document.body.createTextRange();
        range.moveToElementText(element);
        range.collapse(false);
        range.select();
    }
}



async function sendLoginRequest(){
	try {
		const loginEl = document.getElementById("account-login");
		const passwEl = document.getElementById("account-password");
		const payload = {
			"username": loginEl.value,
			"password": passwEl.value
		}
		const resp = fetch("/api/auth/login/submit", {
			"method": "POST",
			"headers": {"Content-Type": "application/x-www-form-urlencoded"},
			"body": new URLSearchParams(payload)
		})
		const respTest = await resp.json()
	} catch ( err ) {
		informError("Cannot login!", err);
	}
}

function compressObject(input) {
	const b64 = bytesToBase64(pako.deflate(input));
	return b64.replace(/\//g,"_").replace(/\+/g,"-");
}

function bytesToBase64(bytes){
	// in chunks: one String.fromCharCode(...bytes) of a big notebook overflows the call stack
	let binary = "";
	for ( let i = 0; i < bytes.length; i += 0x8000 ) { binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)) }
	return btoa(binary);
}

function decompressObject(compressed) {
	const b64 = compressed.replace(/-/g, "+").replace(/_/g, "/");
    const binaryString = atob(b64); // Decode Base64
    const byteArray = Uint8Array.from(binaryString, c => c.charCodeAt(0)); // Convert to Uint8Array
    return pako.inflate(byteArray, { to: 'string' }); // Decompress
}

function handleQueries(){
	const params = new URLSearchParams(window.location.search);
	if (params.get("status") === "success"){
		const text = "Congratulations!"
			+ "You can login as "
			+ `${params.get('username')}`;
		createNotification(text, "info");
		removeParams('status', 'username');
	} else if ( params.get("msg") === "loginsuccess" ){
		createNotification("You logged in.", "info", notificationTimeoutLong);
		removeParams('msg');
		if ( typeof firstLoginOnDevice !== 'undefined'){
			setTimeout(firstLoginOnDevice, 500);
		}
	} else if ( params.get("status") === "unknownfailure" ){
		const text = "Unfortunately there were some unexpeted error!"
		createNotification(text, "error")
		removeParams('status');
	} else if ( params.get("logout")) {
		if ( typeof createAccountLoginModal !== 'undefined') {
			if ( params.get("logout") === "p" ) {
				createNotification(`You have been logged out.`, 'info');
			} else if ( params.get("logout") === "o" ) {
				createLoginExpiredNotification();
			} else if ( params.get("logout") === "i" ) {
				createAccountDeletedNotification();
			} else if ( params.get("logout") === "3" ) {
				// 401 while syncing is an expired session: handleSessionExpired (script2.js) lets the user keep the documents
			} else {
				const tempUserConsent = userConsent
				purgeLocalStorage(false);
				const logoutOption = params.get("logout");
				setUserConsent(tempUserConsent, false);
				removeParams('logout');
				const postLogoutA = document.createElement("a");
				postLogoutA.href="?logout=" + (logoutOption === "3" ? "o" : logoutOption === "4" ? "i" : "p"); // 3 is in case of 401, 4 is in case of delete, remaining ones are casual loggout
				document.body.appendChild(postLogoutA);
				postLogoutA.click();
				setUserLoggedIn(false);
			}
		} else {
			console.warn('logout param for authenticated user:','params logout', params.get("logout"))
			//createNotification(`Have someone tried to log you out?\nPlease be safe!`, "warning", null)  // this is commented as it looks that browser can add some shady params during reload
		}
		removeParams('logout');
	} else if ( newPass = params?.get("newpassword") ) {
		createNotification(`Your new password is __${newPass}__\nChange it immedeitaly after login!`, "info", null)
		removeParams('newpassword');
	} else if ( params.get("passwordresetsent") ) {
		createNotification(`Password reset mail has been sent!`, 'info');
		removeParams('passwordresetsent');
	} else if ( params.get("status") === "failure" ){
		for ( let key of params.keys()){
			removeParams('status');
			if ( key === "status" ) { continue } 
			switch ( key ) {
				case "password":
					createNotification(`<p><strong>Password</strong> has to be:</p>
						<ul>
						<li>at least 6 characters long</li>
						<li>at max 32 characters longlong</li>
						</ul>`, "error", notificationTimeoutLong, true)
					removeParams('password');
					break;
				case "email":
					createNotification(`This <strong>Email</strong> is already taken`, "error", notificationTimeoutLong, true)
					removeParams('email');
					break
				case "username":
					createNotification(`This <strong>Username</strong> is already taken`, "error", notificationTimeoutLong, true)
					removeParams('username');
					break
				case "message":
					if ( params.get(key) === "invalidpassword" ){
						createNotification(`Invalid Password for user __${params.get('login')}__`, "error", notificationTimeoutLong)
						removeParams('message', 'login');
						return
					} else if ( params.get(key) === 'forgotpassworderror' ){
						createNotification(`Cannot perform password reset!\nIf you wanted to reset your password, do it again`, "error", notificationTimeoutLong)
						removeParams('message');
						return
					} else if ( params.get(key) === "invaliduseroremail" ){
						createAccountLoginModal()
						createNotification(`Cannot login with this login! Try again!`, "error", null, false)
						removeParams('message');
						return
					} else if ( params.get(key) === "userisblocked"){
						createNotification(`Please wait 15 minutes and try again.`, 'error', null, false);
						removeParams('message');
						removeParams('login');
						removeParams("status");
						return
					}
					createNotification(`There was some other issue, sorry!`, 'error', notificationTimeoutLong)
					removeParams('message');
				default:
					createNotification(`There was some other issue, sorry!`, 'error', notificationTimeoutLong)
					removeParams("status");
					break;
			}
		}
	}
}

function removeParams(...params) {
	for ( let paramName of params ){
    	let searchParams = new URLSearchParams(window.location.search);
    	searchParams.delete(paramName);
    	if (history.replaceState) {
    	    let searchString = searchParams.toString().length > 0 ? '?' + searchParams.toString() : '';
    	    let newUrl = window.location.protocol + "//" + window.location.host + window.location.pathname +  searchString + window.location.hash;
    	    history.replaceState(null, '', newUrl);
    	}
	}
}

function setEventForFilteringChildrenNodes(relatedInput, baseElQuerySelector, clearButtonQuerySelector=null){
	const inpu = document.querySelector(relatedInput);
	const elements = document.querySelectorAll(`${baseElQuerySelector}`)
	if ( clearButtonQuerySelector ){
		document.querySelector(clearButtonQuerySelector).addEventListener("click", () => {inpu.value = "";elements.forEach((e)=>{e.classList.remove("burried")})})
	}
	inpu.addEventListener("input",() =>{
			elements.forEach((e) => {
			const searchEl = e.childNodes[0]
			const reg = new RegExp(inpu.value, "i");
			if ( !searchEl.innerText.match(reg) ) { e.classList.add("burried") }
			else {e.classList.remove("burried") }
		})
	})
}

function getUserLoggedIn(){
	const val = localStorage.getItem(userLoggedInKey);
	return val === "1" ? true : val === "0" ? false : null
}

function setUserLoggedIn(state){
	"set true, false or null"
	const stateAsStr = state === true ? "1" : state === false ? "0" : "null";
	userLoggedIn = state;
	localStorage.setItem(userLoggedInKey, stateAsStr)
}

function createLoginExpiredNotification(){
	setTimeout( () => {
		createNotification(`Your session has expired!  <button class='btn small' onclick='createAccountLoginModal()'>Login again</button>`, 'error', null, true);
		setUserConsent(userConsent);
	}, 100);
}


function createAccountDeletedNotification(){
	setTimeout( () => {
		createNotification(`Your account is deleted. <button class="btn small" onclick="createRegisterModal()">You can create a new account</button>`, 'error', null, true);
		setUserConsent(userConsent);
	}, 100);
}

function countDocuments(){
	return docNames().length;
}

function loadNotebookFromJson(json, excludeCurrentDocument=true, loadLastOpened=true, fromCloud=false){
	jsonObject = decompressObject(json);
	loadDataFromLocalStorageJson(jsonObject, excludeCurrentDocument, loadLastOpened, fromCloud);
	if (loadLastOpened){
		loadLastOpenedDocument(excludeCurrentDocument, loadLastOpened);
	}
}

function createFlashcardByQuerySelector(selector, text1="key",text2="value"){
	const e = document.createElement("div");
	e.classList.add("flashcard");
	e.innerHTML = `<flashcard><key class='key'>${text1}</key><value class='val'>${text2}</value></flashcard>
	`
	document.querySelector(selector).appendChild(e)
}

function createInsertHtmlModal(){
	const html = `
	<label>Insert HTML into textarea below:<textarea id="htmltobeappended" rows="12"></textarea></label>
	<div class="row">
		<button class="btn primary" id="append-html">Append HTML into document</button>
		<button class="btn danger" id="insertinto-html">Replace current document with provided HTML</button>
	</div>
	`
	createModal("Insert HTML", html);
	document.getElementById("insertinto-html").addEventListener("click",() => { fillEditorWithHTML(document.getElementById(`htmltobeappended`).value, false);closeAllModals() })
	document.getElementById("append-html").addEventListener("click",() => { fillEditorWithHTML(document.getElementById(`htmltobeappended`).value, true) ; closeAllModals()})
}



function createInsertMarkdownModal(){
	const html = `
	<label>Insert Markdown into textarea below:<textarea id="markdowntobeappended" rows="12"></textarea></label>
	<div class="row">
		<button class="btn primary" id="append-markdown">Append Markdown into document</button>
		<button class="btn danger" id="insertinto-markdown">Replace current document with provided Markdown</button>
	</div>
	`
	createModal("Insert Markdown", html);
	document.getElementById("insertinto-markdown").addEventListener("click",() => { 
		const generatedHtml = markdownToHtml(document.getElementById(`markdowntobeappended`).value);
		fillEditorWithHTML(generatedHtml, false);
		closeAllModals() 
	})
	document.getElementById("append-markdown").addEventListener("click",() => { 
		const generatedHtml = markdownToHtml(document.getElementById(`markdowntobeappended`).value);
		fillEditorWithHTML(generatedHtml, true);
		closeAllModals()
	})
}

// offline support: the service worker caches the app, see static/sw.js
let installPrompt = null; // Chrome/Edge/Android hand it over, so the app can be installed from the menu
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e });
window.addEventListener("appinstalled", () => { installPrompt = null });

function createOfflineModal(){
	const ua = navigator.userAgent;
	const isIos = /iPad|iPhone|iPod/.test(ua) || ( ua.includes("Macintosh") && navigator.maxTouchPoints > 1 );
	const isAndroid = /Android/.test(ua);
	const isSafari = /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox/.test(ua);
	const isFirefox = /Firefox/.test(ua);
	const platform = isIos ? "ios" : isAndroid ? "android" : isSafari ? "safari" : isFirefox ? "firefox" : "desktop";
	const installed = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
	const ready = !!navigator.serviceWorker?.controller;

	const status = !( "serviceWorker" in navigator )
		? `<p class="danger">This browser can't keep Write.JS offline. Try a recent Chrome, Edge, Firefox or Safari.</p>`
		: installed
			? `<p><strong>✓ You are using the installed app.</strong> It opens without internet.</p>`
			: ready
				? `<p><strong>✓ This browser is ready.</strong> Write.JS opens without internet, at this same address.</p>`
				: `<p><strong>Almost ready:</strong> reload the page once while online to finish preparing offline mode.</p>`;
	const section = (key, title, steps) => `
	<details ${key === platform ? "open" : ""}>
		<summary>${title}${key === platform ? " (this device)" : ""}</summary>
		<ol>${steps.map((s) => `<li>${s}</li>`).join("")}</ol>
	</details>`;

	createModal("Install / Use offline", `
	${status}
	${installPrompt && !installed ? `<div class="row"><button class="btn primary" id="install-app-btn">Install Write.JS</button></div>` : ""}
	<p>Once Write.JS has been opened here online, it also opens without internet. Installing it adds an app icon and keeps your documents safer from automatic browser clean-ups.</p>
	${section("desktop", "Chrome / Edge on a computer", [
		"Click the install icon at the right end of the address bar (or open the browser menu and choose <em>Install Write.JS</em> / <em>Apps → Install</em>).",
		"Write.JS opens in its own window and appears in your apps / Start menu.",
	])}
	${section("android", "Android", [
		"Open the browser menu <strong>⋮</strong>.",
		"Tap <em>Install app</em> or <em>Add to Home screen</em>.",
	])}
	${section("ios", "iPhone / iPad", [
		"Open Write.JS in <strong>Safari</strong>.",
		"Tap <em>Share</em> <strong>⎙</strong>, then <em>Add to Home Screen</em>.",
		"Open Write.JS from the home screen icon. Safari may delete data of sites not visited for a few weeks, the home screen app is kept.",
	])}
	${section("safari", "Safari on a Mac", [
		"Choose <em>File → Add to Dock</em> (or <em>Share → Add to Dock</em>).",
	])}
	${section("firefox", "Firefox", [
		"Firefox can't install apps, but works offline in the browser: just open the same address without internet.",
	])}
	<h3>Good to know</h3>
	<ul>
		<li>Offline, documents are saved in this browser / app only.</li>
		<li>Logged in? Changes made offline are uploaded to the cloud automatically when you are back online.</li>
		<li>Clearing the browser data deletes the documents stored here, use <em>Export Notebook</em> for a backup.</li>
	</ul>`);

	document.getElementById("install-app-btn")?.addEventListener("click", async () => {
		installPrompt.prompt();
		const { outcome } = await installPrompt.userChoice;
		installPrompt = null;
		closeAllModals();
		if ( outcome === "accepted" ) { createNotification("Write.JS installed!", "info") }
	});
}

if ( "serviceWorker" in navigator ) {
	window.addEventListener("load", () => {
		navigator.serviceWorker.register("/sw.js").catch((err) => console.warn("Service worker not registered", err));
	});
	// installed app: ask the browser not to evict the documents (Safari clears storage of unused sites)
	if ( navigator.storage?.persist && window.matchMedia("(display-mode: standalone)").matches ) {
		navigator.storage.persist();
	}
}
