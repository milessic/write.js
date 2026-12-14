/*
 * Sharing (logged in users, routers/shares.py): a document or a folder is shared with other users as an Author (edits,
 * locks sections, shares it further), a Commenter (adds comments) or a Viewer (reads). The documents stay their owner's.
 * - what is shared with the user is under "🌐Shared", a folder of its own at the top of the tree: the shared folders
 *   with their sub-folders, then the documents shared one by one. The documents are kept on this device (docstore.js,
 *   under sharedDocPrefix) so they open offline, never as the user's own (not in the notebook, a backup or the cloud)
 * - a shared document has a blue "s" before its name, for the people it is shared with and for its owner; hovering it
 *   shows its Owner
 * - live: the server tells (/api/shares/events, server-sent events) the moment a shared document changes, the app
 *   fetches it and merges it into what is shown (sharemerge.js), the caret stays where it is. What is typed is saved
 *   and sent a moment later, autosave or not. Both sides changing the same words is a conflict, shown in the conflict
 *   resolver (script.js)
 * - the owner's own shared documents go the same way, besides the cloud sync (cloudsync.js), which is kept up to date
 * - offline (or while the server can't be reached) shared documents are read-only
 * - a section (a heading and what is under it, up to the next heading of the same or a higher level) can be locked by
 *   an author: only they change it, the others still comment it (Contents' or the tab's menu). In a handwriting
 *   document a page is locked (the Pages' menu), and pages get comments too
 * - a password protected document stays protected: it is shared encrypted, whoever opens it needs its password
 * - presence: the others who have the document open show where they are, a caret in a text document, a pointer over
 *   a handwriting one, each with a small label of their username in a color of their own
 */
const sharingSaveDelay = 400; // typing stops this long: the document is saved (and sent)
const sharingPushDelay = 150;
const sharingOfflineGrace = 4000; // the live updates are gone this long: offline
const sharingFetchChunk = 200; // MAX_FETCH in routers/notebooks.py
const sharedRootKey = "\u0001shared"; // the 🌐Shared folder's entry in layout.collapsedFolders (workspace.js)
const sharingRoles = { author: "Author", commenter: "Commenter", viewer: "Viewer" };
const sharingRoleHints = { author: "can edit", commenter: "can comment", viewer: "can view", owner: "owner" };

let sharing = readSharingState();
const sharingBase = new Map(); // "notebook:document": the stored document both sides had at the last sync
const sharingQueues = new Map(); // "notebook:document": the push or pull running for it, the next waits
const sharingPushTimers = new Map();
const sharingConflicts = new Set(); // documents waiting in the conflict resolver: not merged meanwhile
const sharingSaveTimers = new Map(); // tab id: its save after typing
let sharingEvents = null;
let sharingConnected = false;
let sharingOfflineTimer = 0;
let sharingApplying = false; // a document stored from the server: not sent back
let sharingTreeSignatureCache = "";

// state
function readSharingState(){
	let state = {};
	try { state = JSON.parse(localStorage.getItem(sharedStateKey) || "{}") || {} } catch ( err ) {}
	return {
		user: state.user ?? null,
		documents: Array.isArray(state.documents) ? state.documents : [],
		folders: Array.isArray(state.folders) ? state.folders : [],
		mine: Array.isArray(state.mine) ? state.mine : [],
		docs: state.docs && typeof state.docs === "object" ? state.docs : {}, // ref: {version, hash} of the last sync
	};
}

function writeSharingState(){
	try { localStorage.setItem(sharedStateKey, JSON.stringify(sharing)) } catch ( err ) { console.error(err) }
}

function sharingUser(){
	return document.body.dataset.user || null;
}

function sharedKey(notebookId, docId){
	return `${sharedDocPrefix}${notebookId}:${docId}`;
}

function sharingRef(notebookId, docId){
	return `${notebookId}:${docId}`;
}

function sharedManifestDocument(key){
	return sharing.documents.find(d => sharedKey(d.notebook_id, d.doc_id) === key) || null;
}

function ownSharedEntry(docId){
	// the user's notebook the document is shared from, with its version
	return docId ? sharing.mine.find(entry => entry.versions && docId in entry.versions) || null : null;
}

function sharingRecordFor(name){
	// {key, ref, notebookId, docId, role, own, owner}: how the document is shared, null when it isn't
	if ( !name || !sharingUser() ) { return null }
	if ( isSharedDocKey(name) ) {
		const doc = sharedManifestDocument(name);
		if ( !doc ) { return null }
		return { key: name, ref: sharingRef(doc.notebook_id, doc.doc_id), notebookId: doc.notebook_id, docId: doc.doc_id, role: doc.role, own: false, owner: doc.owner };
	}
	if ( !documentExists(name) ) { return null }
	const docId = documentIdOf(name);
	const entry = ownSharedEntry(docId);
	if ( !entry ) { return null }
	return { key: name, ref: sharingRef(entry.notebook_id, docId), notebookId: entry.notebook_id, docId, role: "owner", own: true, owner: sharingUser() };
}

function isLiveDocument(name){
	return Boolean(sharingRecordFor(name));
}

function sharingOnline(){
	return navigator.onLine && sharingConnected;
}

function canEditDocument(name){
	// a document that isn't shared always; a shared one by its owner and authors, while online
	const record = sharingRecordFor(name);
	return !record || (sharingOnline() && (record.role === "owner" || record.role === "author"));
}

function canCommentDocument(name){
	const record = sharingRecordFor(name);
	return !record || (sharingOnline() && record.role !== "viewer");
}

function liveDocumentFocused(){
	// the focused document is shared and the user may change it: it is saved as it is typed (performAutoSave, script.js)
	const name = getActiveTab()?.name;
	return isLiveDocument(name) && canCommentDocument(name);
}

function sharedDocumentKeys(){
	// the documents shared with the user that this device has
	return sharing.documents.map(d => sharedKey(d.notebook_id, d.doc_id)).filter(key => docGet(key) !== null);
}

function hasSharedItems(){
	// something is shared with the user: the 🌐Shared folder shows, even when the user has no documents of their own
	return Boolean(sharingUser()) && (sharing.folders.length > 0 || sharedDocumentKeys().length > 0);
}

function sharedDocumentKeyById(id){
	return sharedDocumentKeys().find(key => key.endsWith(":" + id)) || null;
}

function isSharedDocumentId(id){
	return sharing.documents.some(d => d.doc_id === id) || Boolean(ownSharedEntry(id));
}

function sharedTreeSignature(){
	// the tree is drawn again when what is shared, what this device has of it, or online changes
	return sharingTreeSignatureCache + sharedDocumentKeys().length + (sharingOnline() ? "1" : "0");
}

function sharedAccessSignature(){
	// what the user may do with the focused document (Contents and Pages are drawn again when it changes)
	const name = getActiveTab()?.name;
	return isLiveDocument(name) ? `|${canEditDocument(name)}${canCommentDocument(name)}` : "";
}

function documentOwner(name){
	// the document's Owner (its metadata), or the account it is shared from
	const meta = documentExists(name) ? splitDocumentId(docGet(name)).meta : {};
	return (typeof meta.owner === "string" && meta.owner) || sharingRecordFor(name)?.owner || sharingUser();
}

// requests
function sharingRequest(path, options={}){
	return apiRequest(`/api/shares${path}`, options); // cloudsync.js
}

function runExclusive(ref, task){
	// one push or pull of a document at a time
	const run = (sharingQueues.get(ref) || Promise.resolve()).then(task, task).catch((err) => console.error(err));
	sharingQueues.set(ref, run);
	run.finally(() => { if ( sharingQueues.get(ref) === run ) { sharingQueues.delete(ref) } });
	return run;
}

// the live updates
function connectSharing(){
	if ( !sharingUser() || typeof EventSource === "undefined" ) { return }
	sharingEvents?.close();
	const events = new EventSource(`/api/shares/events?client=${encodeURIComponent(sharingClientId)}`);
	sharingEvents = events;
	// (a stream that ends takes the tab's presence with it: said again on the new one)
	events.addEventListener("open", () => { if ( sharingEvents === events ) { resendPresence() } });
	events.addEventListener("presence", (e) => {
		if ( sharingEvents !== events ) { return }
		try { sharingPresence = JSON.parse(e.data) || {} } catch ( err ) { return }
		schedulePresenceRender();
	});
	events.addEventListener("manifest", (e) => {
		if ( sharingEvents !== events ) { return }
		clearTimeout(sharingOfflineTimer);
		let manifest;
		try { manifest = JSON.parse(e.data) } catch ( err ) { return }
		setSharingConnected(true);
		handleManifest(manifest);
	});
	events.addEventListener("error", () => {
		if ( sharingEvents !== events ) { return }
		// the stream ends every 25 seconds and opens again by itself: offline only when it stays away
		clearTimeout(sharingOfflineTimer);
		sharingOfflineTimer = setTimeout(() => setSharingConnected(false), sharingOfflineGrace);
		if ( events.readyState === EventSource.CLOSED ) {
			// refused (an expired session): new tokens (script3.js), then again
			setTimeout(async () => {
				if ( sharingEvents !== events ) { return }
				if ( typeof refreshTokens === "function" && navigator.onLine ) { await refreshTokens().catch(() => {}) }
				connectSharing();
			}, 3000);
		}
	});
}

function setSharingConnected(connected){
	if ( sharingConnected === connected ) { return }
	sharingConnected = connected;
	refreshSharedAccess();
	schedulePresenceRender();
}

function refreshSharedAccess(){
	// online or offline, roles changed: every editor shows what its user may do
	panes.forEach(pane => applySharedAccess(pane, tabById(pane.tabId)));
	renderTabs();
	refreshFileTree(true);
	if ( typeof scheduleToc !== "undefined" ) { scheduleToc() }
	if ( typeof scheduleComments !== "undefined" ) { scheduleComments() }
}

function handleManifest(manifest){
	if ( manifest.user && sharing.user && manifest.user !== sharing.user ) { purgeSharedDocuments() }
	const before = JSON.stringify([sharing.documents.map(d => [d.doc_id, d.role]), sharing.mine.map(m => [m.documents, m.folders])]);
	sharing.user = manifest.user;
	sharing.documents = manifest.documents || [];
	sharing.folders = manifest.folders || [];
	sharing.mine = manifest.mine || [];
	sharingTreeSignatureCache = JSON.stringify([sharing.documents.map(d => [d.doc_id, d.name, d.folder, d.role]), sharing.folders, sharing.mine.map(m => [m.documents, m.folders])]);
	for ( const doc of sharing.documents ) { sharedDocLabels.set(sharedKey(doc.notebook_id, doc.doc_id), doc.name) }
	// no longer shared with the user: gone from this device
	const shared = new Set(sharing.documents.map(d => sharedKey(d.notebook_id, d.doc_id)));
	for ( const key of docNames().filter(isSharedDocKey) ) {
		if ( shared.has(key) ) { continue }
		const label = documentLabel(key);
		closeTabsOfDocument(key);
		docRemove(key);
		sharedDocLabels.delete(key);
		createNotification(`'${label}' is no longer shared with you`, "info", notificationTimeoutLong);
	}
	for ( const ref of Object.keys(sharing.docs) ) {
		const [notebookId, docId] = ref.split(":");
		if ( !shared.has(sharedKey(notebookId, docId)) && !ownSharedEntry(docId) ) { delete sharing.docs[ref] }
	}
	writeSharingState();
	// what changed elsewhere comes here, what changed here (offline, or not sent yet) goes there
	const pull = [];
	const records = [
		...sharing.documents.map(d => ({ record: sharingRecordFor(sharedKey(d.notebook_id, d.doc_id)), version: d.version })),
		...sharing.mine.flatMap(entry => Object.entries(entry.versions).map(([docId, version]) => {
			const name = documentNameById(docId);
			return { record: name ? sharingRecordFor(name) : null, version };
		})),
	];
	for ( const { record, version } of records ) {
		if ( !record || sharingConflicts.has(record.ref) ) { continue }
		const info = sharingInfo(record);
		if ( docGet(record.key) === null || info.version !== version ) {
			pull.push(record);
		} else if ( info.hash !== hashText(docGet(record.key)) ) {
			schedulePush(record);
		}
	}
	if ( pull.length ) { pullLive(pull) }
	const after = JSON.stringify([sharing.documents.map(d => [d.doc_id, d.role]), sharing.mine.map(m => [m.documents, m.folders])]);
	if ( before !== after ) { refreshSharedAccess() } else { refreshFileTree() }
}

function purgeSharedDocuments(){
	// another user (or none) on this device: what was shared with the one before goes
	for ( const key of docNames().filter(isSharedDocKey) ) {
		closeTabsOfDocument(key);
		docRemove(key);
	}
	sharedDocLabels.clear();
	sharing = { user: sharingUser(), documents: [], folders: [], mine: [], docs: {} };
	writeSharingState();
}

// what this device last synced
function sharingInfo(record){
	// {version, hash}: the server's version this device has, and the hash of the stored document then
	const known = sharing.docs[record.ref];
	if ( known ) { return known }
	if ( record.own && typeof readCloudState === "function" ) {
		// the owner's document, as the cloud sync left it: unchanged since then, it is the base of a merge
		const synced = readCloudState().docs[record.docId];
		const stored = docGet(record.key);
		if ( synced && stored !== null && synced.hash === documentSyncHash(cloudManifest.get(record.docId)?.name ?? record.key, stored) ) {
			sharingBase.set(record.ref, stored);
			return { version: synced.version, hash: hashText(stored) };
		}
		return { version: synced?.version ?? cloudManifest.get(record.docId)?.version ?? 0, hash: null };
	}
	return { version: 0, hash: null };
}

function sharingBaseOf(record){
	if ( sharingBase.has(record.ref) ) { return sharingBase.get(record.ref) }
	// after a reload: the stored document, when it hasn't changed since the last sync
	const stored = docGet(record.key);
	const info = sharingInfo(record);
	return stored !== null && info.hash === hashText(stored) ? stored : null;
}

function rememberSharedSync(record, version, stored){
	sharing.docs[record.ref] = { version, hash: hashText(stored) };
	sharingBase.set(record.ref, stored);
	writeSharingState();
	if ( record.own && typeof readCloudState === "function" ) {
		// the cloud sync knows it is in sync (a rename here still goes with it)
		const state = readCloudState();
		const cloudName = cloudManifest.get(record.docId)?.name ?? record.key;
		state.docs[record.docId] = { version, hash: documentSyncHash(cloudName, stored) };
		writeCloudState(state);
		cloudManifest.set(record.docId, { ...cloudManifest.get(record.docId), doc_id: record.docId, name: cloudName, version, deleted: false });
		const entry = ownSharedEntry(record.docId);
		if ( entry ) { entry.versions[record.docId] = version }
	}
}

// sending
function onDocumentStored(name){
	// docstore.js: a document was written; a shared one goes to the others
	if ( sharingApplying || !sharingUser() ) { return }
	const record = sharingRecordFor(name);
	if ( record ) { schedulePush(record) }
}

function schedulePush(record){
	clearTimeout(sharingPushTimers.get(record.ref));
	sharingPushTimers.set(record.ref, setTimeout(() => {
		sharingPushTimers.delete(record.ref);
		runExclusive(record.ref, () => pushLive(record));
	}, sharingPushDelay));
}

async function pushLive(record, attempt=0){
	record = sharingRecordFor(record.key) || (record.own ? sharingRecordFor(documentNameById(record.docId)) : null);
	if ( !record || sharingConflicts.has(record.ref) ) { return }
	const stored = docGet(record.key);
	if ( stored === null || record.role === "viewer" ) { return }
	const info = sharingInfo(record);
	if ( info.hash === hashText(stored) ) { return }
	if ( !sharingOnline() ) { return } // sent when the live updates come back (handleManifest)
	try {
		const resp = await sharingRequest(`/documents/${record.notebookId}/${record.docId}`, { method: "PUT", body: { content: compressObject(stored), base_version: info.version } });
		// what is stored now may be newer than what was sent: it goes with the next push
		rememberSharedSync(record, resp.version, stored);
		if ( docGet(record.key) !== stored ) { schedulePush(record) }
	} catch ( err ) {
		if ( !(err instanceof CloudHttpError) ) {
			// the server can't be reached: again in a moment (offline is what the live updates say)
			setTimeout(() => schedulePush(record), 3000);
			return;
		}
		if ( err.status === 409 && attempt < 3 ) {
			// changed by another meanwhile: merged, then sent
			await pullDocuments([record]);
			return pushLive(record, attempt + 1);
		}
		if ( err.status === 403 ) {
			createNotification(`Not saved: ${err.body?.detail || "you can't change this"}. The document shows what the others have.`, "error", notificationTimeoutLong);
			await pullDocuments([record], true);
			return;
		}
		if ( err.status !== 404 ) { console.error(err) }
	}
}

// receiving
function pullLive(records){
	for ( const record of records ) { runExclusive(record.ref, () => pullDocuments([record])) }
}

async function pullDocuments(records, discardLocal=false){
	const documents = [];
	for ( let i = 0; i < records.length; i += sharingFetchChunk ) {
		const refs = records.slice(i, i + sharingFetchChunk).map(r => ({ notebook_id: r.notebookId, doc_id: r.docId }));
		try {
			documents.push(...(await sharingRequest("/documents/fetch", { method: "POST", body: { documents: refs } })).documents);
		} catch ( err ) {
			if ( !(err instanceof CloudHttpError) ) { setTimeout(() => pullLive(records), 3000) }
			return;
		}
	}
	for ( const remote of documents ) {
		const record = records.find(r => r.docId === remote.doc_id && r.notebookId === remote.notebook_id);
		if ( record ) { applyRemote(record, remote, discardLocal) }
	}
}

function storedPlain(html, keys){
	// a stored content as text to merge: a password protected one opened with the keys of its tab (lockeddocs.js)
	if ( !isLockedHtml(html) ) { return html }
	return keys ? decryptDocumentHtml(html, keys) : null;
}

function handwritingDocOf(html){
	const template = document.createElement("template");
	template.innerHTML = html;
	return readHandwriting(template.content); // handwriting.js
}

function applyRemote(record, remote, discardLocal=false){
	// the server's version of the document: merged with this device's changes, stored and shown
	// this device has it already (a push of its own came back)
	if ( !discardLocal && sharing.docs[record.ref]?.version === remote.version && docGet(record.key) !== null ) { return }
	const remoteStored = decompressObject(remote.content);
	const key = record.key;
	const storedNow = docGet(key);
	const tab = tabs.find(t => t.name === key || t.savedName === key);
	const pane = paneOfTab(tab);
	discardLocal ||= record.role === "viewer";
	const base = sharingBaseOf(record);
	const info = sharingInfo(record);
	const dirty = !discardLocal && Boolean(tab?.dirty) && Boolean(pane || tab.html !== null);
	const storedChanged = !discardLocal && storedNow !== null && (base !== null ? storedNow !== base : hashText(storedNow) !== info.hash);
	let next = remoteStored;
	let mergedDoc = null; // a handwriting document merged with the drawing shown
	if ( (dirty || storedChanged) && storedNow !== remoteStored ) {
		const keys = tab?.lock || null;
		const R = splitDocumentId(remoteStored);
		const B = base === null ? null : splitDocumentId(base);
		const S = splitDocumentId(storedNow ?? "");
		if ( pane ) { flushPendingHandwriting() }
		const mineHtml = dirty ? withoutFolds(pane ? pane.editor.innerHTML : tab.html) : storedPlain(S.html, keys);
		const mineMeta = dirty ? (tab.meta ?? {}) : S.meta;
		const basePlain = B && storedPlain(B.html, keys);
		const remotePlain = storedPlain(R.html, keys);
		let merged = null;
		if ( mineHtml !== null && mineHtml === remotePlain ) {
			merged = remotePlain;
		} else if ( basePlain !== null && basePlain !== undefined && remotePlain !== null && mineHtml !== null ) {
			if ( mineHtml === basePlain ) {
				merged = remotePlain;
			} else if ( isHandwritingMeta(R.meta) || isHandwritingMeta(mineMeta) ) {
				mergedDoc = mergeHandwritingDocument(handwritingDocOf(basePlain), pane?.hw ? pane.hw.doc : handwritingDocOf(mineHtml), handwritingDocOf(remotePlain));
				merged = handwritingHtml(mergedDoc);
			} else {
				merged = mergeTextDocument(basePlain, mineHtml, remotePlain);
			}
		}
		if ( merged === null ) {
			raiseSharingConflict(record, remote, remoteStored, dirty ? withDocumentId(documentContentToStore(tab, mineHtml), record.docId, mineMeta) : storedNow);
			return;
		}
		const meta = mergeDocumentMeta(B?.meta ?? {}, mineMeta, R.meta);
		if ( merged !== remotePlain || JSON.stringify(meta) !== JSON.stringify(R.meta) ) {
			const content = isLockedHtml(R.html) && keys ? encryptDocumentHtml(merged, keys) : merged;
			next = withDocumentId(content, R.id || record.docId, meta);
		}
	}
	sharingApplying = true;
	try { docSet(key, next) } finally { sharingApplying = false }
	rememberSharedSync(record, remote.version, remoteStored);
	if ( next !== remoteStored ) { schedulePush(record) }
	showStoredDocument(key, next, mergedDoc);
}

function showStoredDocument(key, stored, mergedDoc=null){
	// the document's tabs show what is stored now, an editor without reloading it (the caret and the view stay)
	let shown = false;
	for ( const tab of tabs.filter(t => t.name === key || t.savedName === key) ) {
		const pane = paneOfTab(tab);
		const { html, meta } = splitDocumentId(stored);
		tab.dirty = false;
		tab.meta = meta;
		shown = true;
		if ( !pane ) { tab.html = null; continue }
		if ( tabIsLocked(tab) || (isLockedHtml(html) && !tab.lock) ) { rememberPanePosition(pane); loadPane(pane); continue }
		const plain = storedPlain(html, tab.lock);
		if ( plain === null ) { rememberPanePosition(pane); loadPane(pane); continue }
		if ( pane.hw ) {
			// (merged with what is shown: its strokes stay the same objects, for undo)
			replaceHandwritingDoc(pane, mergedDoc || mergeHandwritingDocument(pane.hw.doc, pane.hw.doc, handwritingDocOf(plain))); // handwriting.js
		} else {
			applyHtmlToEditor(pane.editor, plain);
			snapshotLockedSections(pane);
		}
		renderPaneTitle(pane, tab);
		applySharedAccess(pane, tab);
	}
	schedulePresenceRender();
	if ( shown ) {
		renderTabs();
		if ( typeof scheduleToc !== "undefined" ) { scheduleToc() }
		if ( typeof scheduleLineNumbers !== "undefined" ) { scheduleLineNumbers() }
		handleWordCounter();
	}
	refreshFileTree();
}

function raiseSharingConflict(record, remote, remoteStored, mine){
	// both changed the same words: one version is picked in the conflict resolver (script.js)
	if ( document.querySelector(".sync-compare-modal") ) { return } // asked again with the next change
	sharingConflicts.add(record.ref);
	const label = documentLabel(record.key);
	const conflict = { key: docPrefix + record.key, name: record.key, local: mine, remote: remoteStored, id: record.docId, version: remote.version,
		info: `'${label}' was changed by you and by someone else at the same place. Pick the version to keep.` };
	// what is typed is kept meanwhile, stored without being sent
	sharingApplying = true;
	try { docSet(record.key, mine) } finally { sharingApplying = false }
	resolveSyncConflicts([conflict], "Shared", true, (resolved, pick) => {
		sharingConflicts.delete(record.ref);
		// the server's version is the base now: this device's goes on top of it, unless theirs was picked
		rememberSharedSync(record, remote.version, remoteStored);
		if ( pick !== "remote" ) { schedulePush(record) }
	});
	// closed without a pick: asked again with the next change
	const modal = document.querySelector(".sync-compare-modal");
	if ( modal ) {
		new MutationObserver((_, observer) => {
			if ( modal.isConnected ) { return }
			observer.disconnect();
			sharingConflicts.delete(record.ref);
		}).observe(document.body, { childList: true });
	}
}

function nodeKey(node){
	// a node as it is stored: without the folds, which stay on this device
	if ( node.nodeType === Node.TEXT_NODE ) { return "#" + node.data }
	if ( node.nodeType !== Node.ELEMENT_NODE ) { return "" }
	return withoutFolds(node.outerHTML);
}

function applyHtmlToEditor(editor, html){
	// the editor shows html, changing only the nodes that differ: the caret, the view and the folds of the rest stay
	const template = document.createElement("template");
	template.innerHTML = html;
	const fresh = [...template.content.childNodes];
	const old = [...editor.childNodes];
	const oldKeys = old.map(nodeKey), freshKeys = fresh.map(nodeKey);
	let start = 0;
	while ( start < old.length && start < fresh.length && oldKeys[start] === freshKeys[start] ) { start++ }
	let endOld = old.length, endFresh = fresh.length;
	while ( endOld > start && endFresh > start && oldKeys[endOld - 1] === freshKeys[endFresh - 1] ) { endOld--; endFresh-- }
	if ( start === endOld && start === endFresh ) { return }
	// the caret in what is replaced: as far into the new nodes as it was into the old ones
	const selection = window.getSelection();
	const replaced = old.slice(start, endOld);
	let offset = null;
	if ( selection.rangeCount && replaced.some(n => n.contains(selection.anchorNode)) ) {
		const range = document.createRange();
		range.setStartBefore(replaced[0]);
		range.setEnd(selection.anchorNode, selection.anchorOffset);
		offset = range.toString().length;
	}
	const after = old[endOld] || null;
	replaced.forEach(n => n.remove());
	const added = fresh.slice(start, endFresh);
	for ( const node of added ) { editor.insertBefore(node, after) }
	if ( offset !== null && added.length ) { placeCaretAtOffset(added, offset) }
	if ( typeof applyHeadingFolds !== "undefined" ) { applyHeadingFolds(editor); normalizeListFolds(editor) } // folding.js
	if ( typeof normalizeChecklists !== "undefined" ) { normalizeChecklists(editor) } // checklist.js
}

function textNodesOf(node){
	if ( node.nodeType === Node.TEXT_NODE ) { return [node] }
	const texts = [];
	const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
	for ( let text = walker.nextNode(); text; text = walker.nextNode() ) { texts.push(text) }
	return texts;
}

function placeCaretAtOffset(nodes, offset){
	let left = offset;
	for ( const node of nodes ) {
		for ( const text of textNodesOf(node) ) {
			if ( left <= text.data.length ) {
				const range = document.createRange();
				range.setStart(text, left);
				range.collapse(true);
				const selection = window.getSelection();
				selection.removeAllRanges();
				selection.addRange(range);
				return;
			}
			left -= text.data.length;
		}
	}
	// past the end: at the end of the last one
	const range = document.createRange();
	range.selectNodeContents(nodes[nodes.length - 1]);
	range.collapse(false);
	const selection = window.getSelection();
	selection.removeAllRanges();
	selection.addRange(range);
}

// saving as it is typed
function saveLiveTab(tab){
	const pane = paneOfTab(tab);
	if ( !pane || !tabs.includes(tab) || !tab.dirty || !canCommentDocument(tab.name) ) { return }
	if ( pane === focusedPane ) { performAutoSave(); return } // script.js
	flushPendingHandwriting();
	try {
		docSet(tab.name, documentHtmlToStore(tab, tab.name, pane.editor.innerHTML));
		markTabSaved(tab, tab.name);
		renderTabs();
	} catch ( err ) {
		informError("Could not save the shared document!", err);
	}
}

document.getElementById("editor-grid").addEventListener("input", (e) => {
	const pane = paneOfEditor(e.target.closest?.(".editor"));
	const tab = pane && tabById(pane.tabId);
	if ( !tab || !isLiveDocument(tab.name) ) { return }
	restoreLockedSections(pane);
	clearTimeout(sharingSaveTimers.get(tab.id));
	sharingSaveTimers.set(tab.id, setTimeout(() => saveLiveTab(tab), sharingSaveDelay));
});

// what the user may do in an editor
function applySharedAccess(pane, tab){
	const name = tab?.name;
	const record = sharingRecordFor(name);
	let banner = pane.el.querySelector(".share-banner");
	if ( !record ) {
		banner?.remove();
		pane.el.classList.remove("shared-readonly");
		return;
	}
	const editable = canEditDocument(name);
	if ( !tabIsLocked(tab) && !pane.hw && !(typeof isHandwritingTab !== "undefined" && isHandwritingTab(tab)) ) { pane.editor.contentEditable = editable ? "true" : "false" }
	pane.el.classList.toggle("shared-readonly", !editable);
	const text = !sharingOnline() ? "Offline: shared documents are read-only until you are back online"
		: record.own ? "" : `Shared by ${record.owner} · you ${sharingRoleHints[record.role]}`;
	if ( !text ) { banner?.remove(); return }
	if ( !banner ) {
		banner = document.createElement("p");
		banner.className = "share-banner small";
		banner.setAttribute("role", "status");
		pane.editor.before(banner);
	}
	banner.classList.toggle("offline", !sharingOnline());
	banner.textContent = text;
	snapshotLockedSections(pane);
	schedulePresenceRender();
}

// locked sections
function topLevelOf(editor, node){
	while ( node && node.parentNode !== editor ) { node = node.parentNode }
	return node;
}

function enclosingSectionHeadings(block){
	// the headings whose sections the top-level block is in: its own (a heading), then the ones above it
	const found = [];
	let level = Infinity;
	for ( let el = block; el; el = el.previousSibling ) {
		const own = el.nodeType === Node.ELEMENT_NODE ? headingLevel(el) : 0; // folding.js
		if ( own && own < level ) {
			found.push(el);
			level = own;
			if ( level === 1 ) { break }
		}
	}
	return found;
}

function lockedByOther(editor, node){
	// who locked the section the node is in, when it isn't the user
	const block = topLevelOf(editor, node);
	if ( !block ) { return null }
	const heading = enclosingSectionHeadings(block).find(h => h.dataset.lockedBy && h.dataset.lockedBy !== sharingUser());
	return heading ? heading.dataset.lockedBy : null;
}

function sectionBlocks(heading){
	const blocks = [heading];
	const level = headingLevel(heading);
	for ( let el = heading.nextSibling; el; el = el.nextSibling ) {
		const own = el.nodeType === Node.ELEMENT_NODE ? headingLevel(el) : 0;
		if ( own && own <= level ) { break }
		blocks.push(el);
	}
	return blocks;
}

function sectionSnapshot(heading){
	// the section as a lock keeps it: comments and folds aside
	const holder = document.createElement("div");
	for ( const node of sectionBlocks(heading) ) { holder.append(node.cloneNode(true)) }
	holder.querySelectorAll("[data-comments]").forEach(el => el.removeAttribute("data-comments"));
	return withoutFolds(holder.innerHTML);
}

const lockedSectionSnapshots = new WeakMap(); // editor: Map(lock id: {html, nodes})

function snapshotLockedSections(pane){
	const editor = pane.editor;
	const sections = new Map();
	for ( const heading of editor.querySelectorAll(":scope > [data-locked-by]") ) {
		if ( heading.dataset.lockedBy === sharingUser() || !heading.dataset.lockId ) { continue }
		sections.set(heading.dataset.lockId, sectionSnapshot(heading));
	}
	lockedSectionSnapshots.set(editor, sections);
}

function restoreLockedSections(pane){
	// whatever changed a section locked by another (vi, the toolbar...) is taken back; the server would refuse it
	const sections = lockedSectionSnapshots.get(pane.editor);
	if ( !sections?.size ) { return }
	for ( const [lockId, html] of sections ) {
		const heading = pane.editor.querySelector(`:scope > [data-lock-id="${CSS.escape(lockId)}"]`);
		if ( !heading || sectionSnapshot(heading) === html ) { continue }
		const template = document.createElement("template");
		template.innerHTML = html;
		const blocks = sectionBlocks(heading);
		blocks[0].before(template.content);
		blocks.forEach(n => n.remove());
		createNotification(`That section is locked by ${heading.dataset.lockedBy}`, "warning", notificationTimeoutShort);
	}
}

let lockNoticeAt = 0;
function refuseLockedEdit(by){
	if ( Date.now() - lockNoticeAt > 1500 ) {
		lockNoticeAt = Date.now();
		createNotification(`This section is locked by ${by}: you can comment it`, "warning", notificationTimeoutShort);
	}
}

function lockedTarget(e){
	// the user of the section locked by another that the edit would change, or null
	const editor = e.target.closest?.(".editor");
	const pane = editor && paneOfEditor(editor);
	if ( !pane || !isLiveDocument(tabById(pane.tabId)?.name) ) { return null }
	const ranges = e.getTargetRanges?.().length ? e.getTargetRanges() : (window.getSelection().rangeCount ? [window.getSelection().getRangeAt(0)] : []);
	for ( const range of ranges ) {
		const first = topLevelOf(editor, range.startContainer === editor ? editor.childNodes[range.startOffset] || editor.lastChild : range.startContainer);
		const last = topLevelOf(editor, range.endContainer === editor ? editor.childNodes[Math.max(0, range.endOffset - 1)] || editor.lastChild : range.endContainer);
		for ( let node = first; node; node = node.nextSibling ) {
			const by = lockedByOther(editor, node);
			if ( by ) { return by }
			if ( node === last ) { break }
		}
	}
	return null;
}

for ( const type of ["beforeinput", "paste", "cut", "drop"] ) {
	document.getElementById("editor-grid").addEventListener(type, (e) => {
		const by = lockedTarget(e);
		if ( !by ) { return }
		e.preventDefault();
		e.stopImmediatePropagation();
		refuseLockedEdit(by);
	}, true);
}

function canLock(name){
	const record = sharingRecordFor(name);
	return Boolean(record) && sharingOnline() && (record.role === "owner" || record.role === "author");
}

function setSectionLock(heading, lock){
	const editor = heading.closest(".editor");
	if ( lock ) {
		heading.dataset.lockId = newDocumentId();
		heading.dataset.lockedBy = sharingUser();
	} else {
		heading.removeAttribute("data-lock-id");
		heading.removeAttribute("data-locked-by");
	}
	editor.dispatchEvent(new Event("input", { bubbles: true }));
	if ( typeof scheduleToc !== "undefined" ) { scheduleToc() }
	createNotification(lock ? `Section '${heading.textContent.trim()}' locked: only you edit it` : `Section '${heading.textContent.trim()}' unlocked`, "info", notificationTimeoutShort);
}

function sectionLockMenuItems(heading){
	// Contents' menu of a heading
	const editor = heading?.closest?.(".editor");
	const pane = editor && paneOfEditor(editor);
	const record = pane && sharingRecordFor(tabById(pane.tabId)?.name);
	if ( !record || heading.parentNode !== editor ) { return [] }
	const by = heading.dataset.lockedBy;
	const allowed = canLock(record.key);
	if ( by ) {
		const mine = by === sharingUser() || record.role === "owner";
		return [{ label: `Unlock section${by !== sharingUser() ? ` (locked by ${by})` : ""}`, action: () => setSectionLock(heading, false), disabled: !allowed || !mine }];
	}
	// a section inside one locked by another is theirs too
	const outer = enclosingSectionHeadings(heading).find(h => h !== heading && h.dataset.lockedBy && h.dataset.lockedBy !== sharingUser());
	return [{ label: "Lock section", action: () => setSectionLock(heading, true), disabled: !allowed || Boolean(outer) }];
}

function caretHeading(pane){
	// the heading of the section the caret is in
	const selection = window.getSelection();
	if ( !selection.rangeCount || !pane.editor.contains(selection.anchorNode) ) { return null }
	const block = topLevelOf(pane.editor, selection.anchorNode);
	return block ? enclosingSectionHeadings(block)[0] || null : null;
}

// handwriting pages: locks and comments
function sharedPageMenuItems(index){
	const pane = focusedPane;
	const page = pane?.hw?.doc.pages[index];
	if ( !page ) { return [] }
	const name = tabById(pane.tabId)?.name;
	const record = sharingRecordFor(name);
	const count = (page.comments || []).length;
	const items = [null, { label: `Comments${count ? ` (${count})` : ""}`, action: () => openPageComments(pane, page) }];
	if ( record ) {
		const allowed = canLock(name);
		items.push(page.lock
			? { label: `Unlock page${page.lock !== sharingUser() ? ` (locked by ${page.lock})` : ""}`, action: () => setPageLock(pane, page, null), disabled: !allowed || (page.lock !== sharingUser() && record.role !== "owner") }
			: { label: "Lock page", action: () => setPageLock(pane, page, sharingUser()), disabled: !allowed });
	}
	return items;
}

function setPageLock(pane, page, by){
	if ( !pane.hw ) { return }
	by ? page.lock = by : delete page.lock;
	commitHandwriting(pane); // handwriting.js: saved and sent
	if ( typeof scheduleToc !== "undefined" ) { scheduleToc() }
	createNotification(by ? "Page locked: only you draw on it" : "Page unlocked", "info", notificationTimeoutShort);
}

function decoratePageRow(row, page){
	if ( page.lock ) {
		const lock = document.createElement("span");
		lock.className = "hw-page-lock";
		lock.textContent = "🔒";
		lock.title = `Locked by ${page.lock}`;
		row.append(lock);
		row.title += ` · locked by ${page.lock}`;
	}
	const comments = page.comments || [];
	if ( comments.length ) {
		const badge = document.createElement("span");
		badge.className = "hw-page-comments" + (comments.every(c => c.resolved) ? " resolved" : "");
		badge.textContent = comments.length;
		badge.title = `${comments.length} comment${comments.length === 1 ? "" : "s"}`;
		row.append(badge);
	}
}

function openPageComments(pane, page){
	const name = tabById(pane.tabId)?.name;
	const allowed = canCommentDocument(name);
	closeAllModals();
	createModal("Page comments", `
		<ul class="comments-list page-comments"></ul>
		<textarea class="comment-input" rows="3" maxlength="${commentMaxLength}" placeholder="Add a comment" aria-label="New comment"${allowed ? "" : " hidden"}></textarea>
		<div class="row"${allowed ? "" : " hidden"}><button class="btn primary page-comment-add" type="button">Comment</button><span class="muted small">Ctrl+Enter</span></div>`);
	const modal = document.getElementById("modal");
	const list = modal.querySelector(".page-comments");
	const input = modal.querySelector(".comment-input");
	const render = () => {
		const comments = [...(page.comments || [])].sort((a, b) => String(b.date).localeCompare(String(a.date)));
		list.replaceChildren(...comments.map((comment) => {
			const item = document.createElement("li");
			item.className = "comment" + (comment.resolved ? " resolved" : "");
			const meta = document.createElement("div");
			meta.className = "comment-meta";
			const by = document.createElement("strong");
			by.textContent = comment.by;
			const date = document.createElement("time");
			date.textContent = formatCommentDate(comment.date); // comments.js
			meta.append(by, date);
			if ( comment.resolved ) {
				const badge = document.createElement("span");
				badge.className = "comment-badge";
				badge.textContent = "Resolved";
				meta.append(badge);
			} else if ( comment.by === commentUser() && allowed ) {
				const resolve = document.createElement("button");
				resolve.type = "button";
				resolve.className = "small-btn comment-resolve";
				resolve.textContent = "Resolve";
				resolve.addEventListener("click", () => {
					comment.resolved = true;
					commitHandwriting(pane);
					render();
				});
				meta.append(resolve);
			}
			const text = document.createElement("div");
			text.className = "comment-text";
			text.textContent = comment.text;
			item.append(meta, text);
			return item;
		}));
		if ( !comments.length ) { list.innerHTML = `<li class="muted small">No comments on this page yet.</li>` }
	};
	const add = () => {
		const text = sanitizeCommentText(input.value);
		if ( !text || !pane.hw ) { return }
		page.comments = [...(page.comments || []), { id: newCommentId(), by: commentUser(), date: new Date().toISOString(), text, resolved: false }];
		commitHandwriting(pane);
		input.value = "";
		render();
		if ( typeof scheduleToc !== "undefined" ) { scheduleToc() }
	};
	modal.querySelector(".page-comment-add").addEventListener("click", add);
	input.addEventListener("keydown", (e) => { if ( e.key === "Enter" && (e.ctrlKey || e.metaKey) ) { e.preventDefault(); add() } });
	render();
	if ( allowed ) { input.focus() }
}

// the tree
function decorateSharedRow(row, name, isTab=false){
	// the blue "s" before a shared document's name, its Owner on hover
	if ( !name || !sharingUser() ) { return }
	const record = sharingRecordFor(name);
	if ( !record ) { return }
	const mark = document.createElement("span");
	mark.className = "share-mark";
	mark.textContent = "s";
	mark.setAttribute("aria-label", "Shared");
	const label = row.querySelector(".tree-label, .tab-name");
	label ? label.before(mark) : row.prepend(mark);
	row.classList.add("shared-doc");
	const owner = documentOwner(name);
	row.title = `${row.title || documentLabel(name)} · Owner: ${owner}`;
	if ( isTab ) { return }
	if ( record.own ) { return }
	row.title += ` · you ${sharingRoleHints[record.role]}`;
}

function decorateSharedFolderRow(row, folder){
	const shared = sharing.mine.some(entry => entry.folders.includes(folder));
	if ( !shared ) { return }
	const mark = document.createElement("span");
	mark.className = "share-mark";
	mark.textContent = "s";
	mark.setAttribute("aria-label", "Shared");
	row.querySelector(".tree-label")?.before(mark);
	row.title += " · shared";
}

function renderSharedTree(list){
	// 🌐Shared: the shared folders (as their owners have them), then the documents shared one by one
	const keys = new Set(sharedDocumentKeys());
	if ( !sharingUser() || !keys.size && !sharing.folders.length ) { return }
	const collapsed = layout.collapsedFolders.includes(sharedRootKey);
	const li = document.createElement("li");
	li.setAttribute("role", "treeitem");
	li.setAttribute("aria-expanded", String(!collapsed));
	li.className = "shared-root";
	const row = treeRow("tree-folder shared-root-row", "🌐Shared", 0);
	row.title = sharingOnline() ? "Shared with you" : "Shared with you · offline, read-only";
	row.addEventListener("click", () => toggleFolder(sharedRootKey));
	row.addEventListener("contextmenu", (e) => openContextMenu(e, treePanelMenuItems()));
	li.append(row);
	list.append(li);
	if ( collapsed ) { return }
	const group = document.createElement("ul");
	group.setAttribute("role", "group");
	li.append(group);
	// a label two owners give their folders: with the owner
	const labels = new Map();
	for ( const folder of sharing.folders ) { labels.set(folder.label, (labels.get(folder.label) || 0) + 1) }
	for ( const folder of [...sharing.folders].sort((a, b) => a.label.localeCompare(b.label)) ) {
		const label = labels.get(folder.label) > 1 ? `${folder.label} (${folder.owner})` : folder.label;
		const docs = sharing.documents.filter(d => d.notebook_id === folder.notebook_id && d.root === folder.path && keys.has(sharedKey(d.notebook_id, d.doc_id)));
		group.append(sharedFolderItem(folder, label, folder.label, docs, 1, true));
	}
	for ( const doc of sharing.documents.filter(d => !d.root).sort((a, b) => a.name.localeCompare(b.name)) ) {
		const key = sharedKey(doc.notebook_id, doc.doc_id);
		if ( keys.has(key) ) { group.append(treeDocumentItem(key, doc.name, 1)) }
	}
}

function sharedFolderItem(root, label, path, docs, depth, isRoot){
	// path: the folder as its documents' folder says it ("Work/Daily"), from the shared folder's name
	const collapseKey = `${sharedRootKey}/${root.notebook_id}/${root.path}/${path}`;
	const collapsed = layout.collapsedFolders.includes(collapseKey);
	const li = document.createElement("li");
	li.setAttribute("role", "treeitem");
	li.setAttribute("aria-expanded", String(!collapsed));
	const row = treeRow("tree-folder shared-folder", label, depth);
	const mark = document.createElement("span");
	mark.className = "share-mark";
	mark.textContent = "s";
	row.querySelector(".tree-label").before(mark);
	row.title = `${path.split(folderSeparator).join(" / ")} · Owner: ${root.owner} · you ${sharingRoleHints[root.role] || "can view"}`;
	row.addEventListener("click", () => toggleFolder(collapseKey));
	row.addEventListener("contextmenu", (e) => openContextMenu(e, [
		...(isRoot || root.role === "author" ? [{ label: root.role === "author" ? "Share folder..." : "People", action: () => openShareDialog({ notebookId: root.notebook_id, kind: "folder", target: isRoot ? root.path : root.path + path.slice(root.label.length), label }) }] : []),
		...(isRoot ? [{ label: "Remove from Shared", danger: true, action: () => leaveShare({ notebookId: root.notebook_id, kind: "folder", target: root.path, label }) }] : []),
		null,
		...treePanelMenuItems(),
	]));
	li.append(row);
	if ( collapsed ) { return li }
	const group = document.createElement("ul");
	group.setAttribute("role", "group");
	const children = root.subfolders.filter(f => f.startsWith(path + folderSeparator) && !f.slice(path.length + 1).includes(folderSeparator));
	for ( const child of children.sort((a, b) => a.localeCompare(b)) ) {
		group.append(sharedFolderItem(root, folderLabel(child), child, docs, depth + 1, false));
	}
	for ( const doc of docs.filter(d => d.folder === path).sort((a, b) => a.name.localeCompare(b.name)) ) {
		group.append(treeDocumentItem(sharedKey(doc.notebook_id, doc.doc_id), doc.name, depth + 1));
	}
	if ( !group.children.length ) { group.append(treeMessage("Empty folder", depth + 1)) }
	li.append(group);
	return li;
}

// menus
function shareMenuItems(name, tab=null){
	// a document's (the tree's, a tab's): share it, see who has it, leave it, lock the caret's section
	if ( !sharingUser() || !name ) { return [] }
	const items = [];
	if ( isSharedDocKey(name) ) {
		const doc = sharedManifestDocument(name);
		if ( !doc ) { return [] }
		items.push({ label: doc.role === "author" ? "Share..." : "People", action: () => openShareDialog({ notebookId: doc.notebook_id, kind: "document", target: doc.doc_id, label: doc.name }) });
		if ( !doc.root ) { items.push({ label: "Remove from Shared", danger: true, action: () => leaveShare({ notebookId: doc.notebook_id, kind: "document", target: doc.doc_id, label: doc.name }) }) }
	} else if ( documentExists(name) ) {
		items.push({ label: "Share...", action: () => shareOwnDocument(name) });
	}
	const pane = tab && paneOfTab(tab);
	if ( pane && !pane.hw && isLiveDocument(name) ) {
		const heading = caretHeading(pane);
		if ( heading ) { items.push(...sectionLockMenuItems(heading).map(item => ({ ...item, label: `${item.label}: ${heading.textContent.trim().slice(0, 40) || "heading"}` }))) }
	}
	return items;
}

function shareFolderMenuItems(folder){
	return sharingUser() ? [{ label: "Share folder...", action: () => shareOwnFolder(folder) }] : [];
}

async function shareOwnDocument(name){
	// the document is in the cloud first (cloudsync.js)
	if ( tabs.some(t => t.name === name && t.dirty) ) {
		createNotification(`Save '${name}' first to share it`, "warning");
		return;
	}
	if ( !navigator.onLine ) { createNotification("You are offline: sharing needs the server", "warning"); return }
	ensureDocumentIds();
	const docId = documentIdOf(name);
	if ( !cloudManifest.has(docId) || readCloudState().docs[docId]?.hash !== documentSyncHash(name, docGet(name)) ) { await syncCloud() }
	openShareDialog({ notebookId: null, kind: "document", target: docId, label: name });
}

async function shareOwnFolder(folder){
	if ( !navigator.onLine ) { createNotification("You are offline: sharing needs the server", "warning"); return }
	await syncCloud(); // the folders and their documents are in the cloud
	openShareDialog({ notebookId: null, kind: "folder", target: folder, label: displayFolder(folder) });
}

async function leaveShare({ notebookId, kind, target, label }){
	if ( !showConfirm(`Remove '${label}' from Shared? Its owner can share it with you again.`) ) { return }
	try {
		const people = await sharingRequest(`/people?${new URLSearchParams({ notebook_id: notebookId, kind, target })}`);
		const mine = people.people.find(p => p.username === sharingUser() && !p.inherited);
		if ( mine ) { await sharingRequest(`/${mine.share_id}`, { method: "DELETE" }) }
	} catch ( err ) {
		informError("Could not remove it from Shared!", err);
	}
}

function openShareDialog(target){
	// who has the document or the folder, with their roles; the owner and authors add people and change roles
	closeAllModals();
	const what = target.kind === "folder" ? "folder" : "document";
	createModal(`Share ${what}`, `
		<p class="share-target muted small"></p>
		<ul class="share-people" aria-label="People with access"></ul>
		<form class="share-add" hidden>
			<input type="text" class="share-user" placeholder="Username or email" aria-label="Username or email" autocomplete="off" spellcheck="false" required>
			<select class="share-role" aria-label="Role">${Object.entries(sharingRoles).map(([role, label]) => `<option value="${role}"${role === "viewer" ? " selected" : ""}>${label}</option>`).join("")}</select>
			<button class="btn primary" type="submit">Share</button>
		</form>
		<p class="share-error small" role="alert" hidden></p>
		<p class="muted small">Authors edit, lock sections and share further, commenters add comments, viewers read. ${what === "folder" ? "Everything in the folder and its sub-folders is shared. " : ""}A password protected document needs its password to be opened.</p>`);
	const modal = document.getElementById("modal");
	modal.classList.add("share-modal");
	modal.querySelector(".share-target").textContent = target.label;
	const list = modal.querySelector(".share-people");
	const form = modal.querySelector(".share-add");
	const error = modal.querySelector(".share-error");
	const query = new URLSearchParams({ kind: target.kind, target: target.target });
	if ( target.notebookId !== null ) { query.set("notebook_id", target.notebookId) }
	const fail = (err) => {
		error.textContent = err?.body?.detail ? String(err.body.detail) : "Something went wrong, try again";
		error.hidden = false;
	};
	const load = async () => {
		let people;
		try { people = await sharingRequest(`/people?${query}`) } catch ( err ) { fail(err); return }
		form.hidden = !people.can_manage;
		const rows = [personRow(people.owner, "Owner")];
		for ( const person of people.people ) {
			const row = personRow(person.username, null);
			if ( person.inherited ) {
				row.querySelector(".share-person-role").textContent = `${sharingRoles[person.role]} · through folder ${displayFolder(person.target)}`;
			} else if ( people.can_manage ) {
				const select = document.createElement("select");
				select.className = "share-role";
				select.setAttribute("aria-label", `${person.username}'s role`);
				select.innerHTML = Object.entries(sharingRoles).map(([role, label]) => `<option value="${role}"${role === person.role ? " selected" : ""}>${label}</option>`).join("");
				select.addEventListener("change", async () => {
					try { await sharingRequest(`/${person.share_id}`, { method: "PATCH", body: { role: select.value } }) } catch ( err ) { fail(err) }
					load();
				});
				row.querySelector(".share-person-role").replaceWith(select);
			} else {
				row.querySelector(".share-person-role").textContent = sharingRoles[person.role];
			}
			if ( !person.inherited && (people.can_manage || person.username === sharingUser()) ) {
				const remove = document.createElement("button");
				remove.type = "button";
				remove.className = "small-btn share-remove";
				remove.title = person.username === sharingUser() ? "Leave" : `Stop sharing with ${person.username}`;
				remove.setAttribute("aria-label", remove.title);
				remove.textContent = "✕";
				remove.addEventListener("click", async () => {
					try { await sharingRequest(`/${person.share_id}`, { method: "DELETE" }) } catch ( err ) { fail(err) }
					load();
				});
				row.append(remove);
			}
			rows.push(row);
		}
		list.replaceChildren(...rows);
	};
	form.addEventListener("submit", async (e) => {
		e.preventDefault();
		error.hidden = true;
		const user = form.querySelector(".share-user");
		try {
			const body = { kind: target.kind, target: target.target, user: user.value.trim(), role: form.querySelector(".share-role").value };
			if ( target.notebookId !== null ) { body.notebook_id = target.notebookId }
			const shared = await sharingRequest("", { method: "POST", body });
			createNotification(`Shared with ${shared.username} as ${sharingRoles[shared.role]}`, "info", notificationTimeoutShort);
			user.value = "";
		} catch ( err ) {
			fail(err);
		}
		load();
	});
	load();
	form.querySelector(".share-user").focus();
}

function personRow(username, role){
	const li = document.createElement("li");
	li.className = "share-person";
	const name = document.createElement("span");
	name.className = "share-person-name";
	name.textContent = username + (username === sharingUser() ? " (you)" : "");
	const label = document.createElement("span");
	label.className = "share-person-role muted small";
	label.textContent = role || "";
	li.append(name, label);
	return li;
}

// the owner's folders changed (workspace.js): its shares follow
let sharingFolderSyncTimer = 0;
function sharedFoldersWritten(){
	// a document moved into or out of a folder, a folder added...: while some of the user's folders are shared, the
	// folders go to the cloud now, not with the next sync (up to a minute later), so the people see it at once
	if ( !sharingUser() || !sharing.mine.some(entry => entry.folders.length) ) { return }
	clearTimeout(sharingFolderSyncTimer);
	sharingFolderSyncTimer = setTimeout(() => { if ( navigator.onLine ) { syncCloud() } }, 1000);
}

function sharedFolderMoved(from, to){
	if ( !sharing.mine.some(entry => entry.folders.some(f => isInFolder(f, from))) ) { return }
	sharingRequest("/folders/move", { method: "POST", body: { source: from, destination: to } }).catch(err => console.error(err));
}

function sharedFolderRemoved(folder){
	if ( !sharing.mine.some(entry => entry.folders.some(f => isInFolder(f, folder))) ) { return }
	sharingRequest("/folders/remove", { method: "POST", body: { path: folder } }).catch(err => console.error(err));
}

// presence: where the others are in the shared documents opened here (routers/shares.py)
const presenceSendInterval = 100; // ms between two reports of where the user is
const presenceHeartbeat = 10000; // said again this often (the server forgets a silent one after 30 s)
const sharingClientId = newDocumentId(); // this tab: one presence
let sharingPresence = {}; // ref: [{user, caret}], the others'
let presenceSent = ""; // what the server was told last
let presenceQueued = null;
let presenceTimer = 0;
let presenceSentAt = 0;
let presenceRef = null; // the document the user is in, as the server was told
let presenceFrame = 0;

function presenceColor(user){
	// a color of the user's own, the same on every device
	let hue = 0;
	for ( const char of user ) { hue = (hue * 31 + char.codePointAt(0)) % 360 }
	return `hsl(${hue} 70% 42%)`;
}

function reportPresence(record, caret, force=false){
	// where the user is in the shared document (caret: {b, o} in a text, {p, x, y} on a page), or that they left it
	const body = record && caret
		? { client: sharingClientId, notebook_id: record.notebookId, doc_id: record.docId, caret }
		: { client: sharingClientId };
	presenceRef = record && caret ? record.ref : null;
	const key = JSON.stringify(body);
	if ( key === presenceSent && !force ) { presenceQueued = null; return }
	presenceQueued = body;
	if ( !presenceTimer ) { presenceTimer = setTimeout(sendPresence, Math.max(0, presenceSentAt + presenceSendInterval - Date.now())) }
}

function sendPresence(){
	presenceTimer = 0;
	const body = presenceQueued;
	presenceQueued = null;
	if ( !body || !sharingOnline() ) { return }
	presenceSent = JSON.stringify(body);
	presenceSentAt = Date.now();
	sharingRequest("/presence", { method: "POST", body }).catch(() => { presenceSent = "" });
}

function resendPresence(){
	if ( presenceSent ) { presenceQueued = JSON.parse(presenceSent); presenceSent = ""; sendPresence() }
}

function presenceBlocks(editor){
	// the editor's top-level nodes, as sharemerge.js counts them (white space between them left out)
	return [...editor.childNodes].filter(n => n.nodeType === Node.ELEMENT_NODE || (n.nodeType === Node.TEXT_NODE && n.data.trim()));
}

function textCaret(editor){
	// {b, o}: the caret's top-level block and the characters before it there
	const selection = window.getSelection();
	if ( !selection.rangeCount || !editor.contains(selection.focusNode) ) { return null }
	const node = selection.focusNode === editor ? editor.childNodes[selection.focusOffset] || editor.lastChild : selection.focusNode;
	const block = topLevelOf(editor, node);
	const b = presenceBlocks(editor).indexOf(block);
	if ( b === -1 ) { return null }
	let o = 0;
	if ( selection.focusNode !== editor ) {
		const range = document.createRange();
		block.nodeType === Node.TEXT_NODE ? range.setStart(block, 0) : range.setStartBefore(block);
		range.setEnd(selection.focusNode, selection.focusOffset);
		o = range.toString().length;
	}
	return { b, o };
}

function caretRectAt(editor, { b, o }){
	// where a caret {b, o} is on the screen: {left, top, height}, null when its line isn't shown (folded, gone)
	const block = presenceBlocks(editor)[b];
	if ( !block ) { return null }
	const element = block.nodeType === Node.ELEMENT_NODE ? block : null;
	if ( element && !element.getClientRects().length ) { return null }
	const range = document.createRange();
	let left = o;
	const texts = textNodesOf(block);
	for ( const text of texts ) {
		if ( left > text.data.length ) { left -= text.data.length; continue }
		// the character before the caret's right edge, or the one after's left (a collapsed range has no box at a wrap)
		if ( left > 0 ) {
			range.setStart(text, left - 1);
			range.setEnd(text, left);
			const rects = range.getClientRects();
			const rect = rects[rects.length - 1];
			if ( rect?.height ) { return { left: rect.right, top: rect.top, height: rect.height } }
		}
		if ( left < text.data.length ) {
			range.setStart(text, left);
			range.setEnd(text, left + 1);
			const rect = range.getClientRects()[0];
			if ( rect?.height ) { return { left: rect.left, top: rect.top, height: rect.height } }
		}
		break;
	}
	// an empty line, or past what this device has of it: its end
	const last = texts.findLast?.(t => t.data.length) ?? null;
	if ( last ) {
		range.setStart(last, last.data.length - 1);
		range.setEnd(last, last.data.length);
		const rects = range.getClientRects();
		const rect = rects[rects.length - 1];
		if ( rect?.height ) { return { left: rect.right, top: rect.top, height: rect.height } }
	}
	if ( !element ) { return null }
	const rect = element.getClientRects()[0];
	const lineHeight = parseFloat(getComputedStyle(element).lineHeight) || rect.height;
	return { left: rect.left + (parseFloat(getComputedStyle(element).paddingLeft) || 0), top: rect.top, height: Math.min(rect.height, lineHeight) };
}

function schedulePresenceRender(){
	if ( presenceFrame ) { return }
	presenceFrame = requestAnimationFrame(() => {
		presenceFrame = 0;
		renderPresence();
	});
}

function renderPresence(){
	for ( const pane of panes ) {
		const tab = tabById(pane.tabId);
		const record = sharingRecordFor(tab?.name);
		const others = record && sharingOnline() && !tabIsLocked(tab) ? sharingPresence[record.ref] || [] : [];
		renderTextPresence(pane, pane.hw ? [] : others.filter(e => "b" in e.caret));
		if ( pane.hw ) { renderHandwritingPresence(pane, others.filter(e => "p" in e.caret)) }
	}
}

function presenceLayer(parent, className, shown){
	let layer = parent?.querySelector(`:scope > .${className}`);
	if ( !shown ) { layer?.remove(); return null }
	if ( !layer && parent ) {
		layer = document.createElement("div");
		layer.className = className;
		layer.setAttribute("aria-hidden", "true");
		parent.append(layer);
	}
	return layer;
}

function placeMarkers(layer, markers, className){
	// markers: [{user, left, top, height?}]; a user's marker stays the same element, so it glides to where they went
	const kept = new Map([...layer.children].map(m => [m.dataset.key, m]));
	const seen = new Map();
	const shown = markers.map(({ user, left, top, height }) => {
		const count = (seen.get(user) || 0) + 1;
		seen.set(user, count);
		const key = `${user}\n${count}`;
		let marker = kept.get(key);
		kept.delete(key);
		if ( !marker ) {
			marker = document.createElement("div");
			marker.className = className;
			marker.dataset.key = key;
			marker.style.setProperty("--presence-color", presenceColor(user));
			if ( className === "hw-presence" ) {
				marker.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16"><path d="M1 1l5 14 2-6 6-2z"/></svg>`;
			}
			const label = document.createElement("span");
			label.className = "presence-label";
			label.textContent = user;
			marker.append(label);
		}
		marker.style.left = `${left}px`;
		marker.style.top = `${top}px`;
		if ( height ) { marker.style.height = `${height}px` }
		return marker;
	});
	kept.forEach(m => m.remove());
	for ( const marker of shown ) { if ( marker.parentElement !== layer ) { layer.append(marker) } }
}

function renderTextPresence(pane, others){
	const layer = presenceLayer(pane.editor.closest(".editor-card"), "presence-layer", others.length > 0);
	if ( !layer ) { return }
	const origin = layer.getBoundingClientRect();
	const markers = [];
	for ( const { user, caret } of others ) {
		const rect = caretRectAt(pane.editor, caret);
		if ( rect ) { markers.push({ user, left: rect.left - origin.left, top: rect.top - origin.top, height: rect.height }) }
	}
	placeMarkers(layer, markers, "presence-caret");
}

function renderHandwritingPresence(pane, others){
	const hw = pane.hw;
	const layer = presenceLayer(hw?.surface, "hw-presence-layer", others.length > 0);
	if ( !layer ) { return }
	const markers = [];
	for ( const { user, caret } of others ) {
		const page = hw.doc.pages.find(p => p.id === caret.p);
		if ( page?.shown ) { markers.push({ user, left: page.x + caret.x * page.scale, top: page.y + caret.y * page.scale }) }
	}
	placeMarkers(layer, markers, "hw-presence");
}

function focusedLiveRecord(){
	return sharingRecordFor(getActiveTab()?.name);
}

// where the user is: the caret in a text, the pointer over a handwriting document
document.addEventListener("selectionchange", () => {
	const pane = focusedPane;
	if ( !pane || pane.hw || !sharingUser() ) { return }
	const record = sharingRecordFor(tabById(pane.tabId)?.name);
	if ( !record ) { if ( presenceRef ) { reportPresence(null) } return }
	const caret = textCaret(pane.editor);
	if ( caret ) { reportPresence(record, caret) }
});
document.getElementById("editor-grid").addEventListener("pointermove", (e) => {
	const surface = e.target.closest?.(".hw-surface");
	const pane = surface && panes.find(p => p.hw?.surface === surface);
	const record = pane && sharingRecordFor(tabById(pane.tabId)?.name);
	if ( !record ) { return }
	const at = surfacePoint(pane, e); // handwriting.js
	const page = pageAt(pane.hw, at);
	if ( !page ) { return }
	const [x, y] = pagePoint(page, at, 0);
	reportPresence(record, { p: page.id, x, y });
}, { capture: true, passive: true });
document.getElementById("editor-grid").addEventListener("pointerout", (e) => {
	// off the canvas: gone from it
	const surface = e.target.closest?.(".hw-surface");
	if ( !surface || surface.contains(e.relatedTarget) || !presenceRef ) { return }
	const pane = panes.find(p => p.hw?.surface === surface);
	if ( sharingRecordFor(tabById(pane?.tabId)?.name)?.ref === presenceRef ) { reportPresence(null) }
}, true);
document.getElementById("editor-grid").addEventListener("input", schedulePresenceRender);
window.addEventListener("resize", schedulePresenceRender);

// start
if ( !sharingUser() ) {
	// logged out: nothing shared stays on this device
	if ( sharing.user || docNames().some(isSharedDocKey) ) { purgeSharedDocuments() }
} else {
	if ( sharing.user && sharing.user !== sharingUser() ) { purgeSharedDocuments() }
	sharingTreeSignatureCache = JSON.stringify([sharing.documents.map(d => [d.doc_id, d.name, d.folder, d.role]), sharing.folders, sharing.mine.map(m => [m.documents, m.folders])]);
	connectSharing();
	// another document opened: gone from the one before; and said again now and then
	setInterval(() => {
		if ( presenceRef && focusedLiveRecord()?.ref !== presenceRef ) { reportPresence(null) }
	}, 1000);
	setInterval(() => { if ( presenceRef ) { resendPresence() } }, presenceHeartbeat);
	window.addEventListener("online", () => { refreshSharedAccess(); if ( sharingEvents?.readyState === EventSource.CLOSED ) { connectSharing() } });
	window.addEventListener("offline", refreshSharedAccess);
	window.addEventListener("load", () => refreshFileTree(true));
}
