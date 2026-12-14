/*
 * Where the documents are kept: IndexedDB (database "writejs", store "docs": the document's name → its stored html).
 * It has room for hundreds of MB (a share of the disk), localStorage only for ~5 MB.
 * - every document is read into memory when the page loads, so the app reads and writes them synchronously
 *   (docGet, docSet, docRemove, docNames); a write goes on to IndexedDB in the background
 * - the app's scripts run once they are read: index.html gives them type="text/after-docstore" and runAppScripts
 *   runs them in their order. A "load" or "DOMContentLoaded" listener a script adds after that event has happened
 *   still runs, once every script has run, as it would have
 * - documents from before (localStorage "__doc__" keys) move into IndexedDB the first time the page loads
 * - other tabs of the app hear of every change (BroadcastChannel) and get a "docstorechange" event, as they got the
 *   "storage" event when the documents were in localStorage
 * - a write is journaled in localStorage (the document's "__doc__" key, a deletion's "__docRemoved__" key) until
 *   IndexedDB has it: a write the page didn't live to finish (the tab closed or reloaded right after a save) is
 *   taken from there on the next load, like the documents from before
 * - without IndexedDB (blocked by the browser) the documents stay in localStorage, as before
 * Settings and the other small keys stay in localStorage. storageGet/storageSet/storageRemove take either kind of
 * key (a notebook backup or the cloud's notebook has both).
 */
const docStorePrefix = "__doc__"; // docPrefix (script.js)
const docStoreRemovedPrefix = "__docRemoved__"; // a deletion not yet in IndexedDB
const docStoreDbName = "writejs";
const docStoreName = "docs";
const docStoreDocs = new Map();
const docStoreAssumedQuota = 100 * 1024 * 1024; // shown when the browser doesn't tell its limit (docStoreEstimate)
let docStoreDb = null; // null: localStorage holds the documents
const docStoreChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("writejs-docs") : null;
// a document another user shares with this one (sharing.js) is kept here too, for reading it offline, under
// sharedDocPrefix + {notebook id}:{document id}: never a name a user types. It isn't one of the notebook's documents
// (getDocumentNamesFromLocalStorage, script.js), a backup's or the cloud's; its name is its owner's (sharedDocLabels)
const sharedDocPrefix = "\u0001shared:";
const sharedStateKey = "__shared__"; // what is shared with and by this user, as the server said last (sharing.js), this device only
const sharedDocLabels = new Map(); // a shared document's key: its name

function isSharedDocKey(name){
	return typeof name === "string" && name.startsWith(sharedDocPrefix);
}

function documentLabel(name){
	// the name to show for a document: a shared one's is its owner's
	return isSharedDocKey(name) ? (sharedDocLabels.get(name) || "Shared document") : name;
}

function loadSharedDocLabels(){
	try {
		for ( const doc of JSON.parse(localStorage.getItem(sharedStateKey) || "{}").documents || [] ) {
			sharedDocLabels.set(`${sharedDocPrefix}${doc.notebook_id}:${doc.doc_id}`, doc.name);
		}
	} catch ( err ) {}
}
loadSharedDocLabels();

// reading and writing
function docGet(name){
	return docStoreDocs.has(name) ? docStoreDocs.get(name) : null;
}

function docSet(name, html){
	html = String(html);
	if ( !docStoreDb ) { localStorage.setItem(docStorePrefix + name, html) } // throws when full, like before
	const changed = docStoreDocs.get(name) !== html;
	docStoreDocs.set(name, html);
	// a shared document goes to the others at once (sharing.js)
	if ( changed && typeof onDocumentStored === "function" ) { onDocumentStored(name) }
	if ( docStoreDb ) {
		// journaled until IndexedDB has it (a document too big for localStorage isn't)
		try {
			localStorage.removeItem(docStoreRemovedPrefix + name);
			localStorage.setItem(docStorePrefix + name, html);
		} catch ( err ) { try { localStorage.removeItem(docStorePrefix + name) } catch ( e ) {} }
		docStoreWrite(store => store.put(html, name), name, () => {
			if ( localStorage.getItem(docStorePrefix + name) === html ) { localStorage.removeItem(docStorePrefix + name) }
		});
	}
	docStoreChannel?.postMessage({ name, html });
}

function docRemove(name){
	if ( !docStoreDocs.has(name) ) { return }
	docStoreDocs.delete(name);
	try { localStorage.removeItem(docStorePrefix + name) } catch ( err ) {}
	if ( docStoreDb ) {
		try { localStorage.setItem(docStoreRemovedPrefix + name, "1") } catch ( err ) {}
		docStoreWrite(store => store.delete(name), name, () => {
			if ( !docStoreDocs.has(name) ) { localStorage.removeItem(docStoreRemovedPrefix + name) }
		});
	}
	docStoreChannel?.postMessage({ name, html: null });
}

function docNames(){
	return [...docStoreDocs.keys()];
}

function docClear(){
	for ( const name of docNames() ) { docRemove(name) }
}

function docStoreSize(){
	// characters, as localStorage counted them
	let size = 0;
	for ( const [name, html] of docStoreDocs ) { size += docStorePrefix.length + name.length + html.length }
	return size;
}

// any key: a document's (docPrefix + name) goes to the documents, others to localStorage
function storageGet(key){
	return key.startsWith(docStorePrefix) ? docGet(key.slice(docStorePrefix.length)) : localStorage.getItem(key);
}

function storageSet(key, value){
	key.startsWith(docStorePrefix) ? docSet(key.slice(docStorePrefix.length), value) : localStorage.setItem(key, value);
}

function storageRemove(key){
	key.startsWith(docStorePrefix) ? docRemove(key.slice(docStorePrefix.length)) : localStorage.removeItem(key);
}

function storageEntries(){
	// [key, value] of localStorage and of every document
	const entries = [];
	for ( let i = 0; i < localStorage.length; i++ ) {
		const key = localStorage.key(i);
		// (the journal: the documents are below)
		if ( key.startsWith(docStorePrefix) || key.startsWith(docStoreRemovedPrefix) ) { continue }
		entries.push([key, localStorage.getItem(key)]);
	}
	// (the documents shared with this user are their owners')
	for ( const [name, html] of docStoreDocs ) { if ( !isSharedDocKey(name) ) { entries.push([docStorePrefix + name, html]) } }
	return entries;
}

async function docStoreEstimate(){
	// {used, quota} in bytes: what the browser lets this site keep (IndexedDB), or localStorage's ~5M characters.
	// When IndexedDB has the documents but the browser doesn't say how much it allows (navigator.storage is there
	// only on https and localhost), 100 MB is shown as the limit
	const used = docStoreSize() + storageEntries().filter(([key]) => !key.startsWith(docStorePrefix)).reduce((n, [k, v]) => n + k.length + (v || "").length, 0);
	if ( !docStoreDb ) { return { used, quota: 5 * 1024 * 1024, backend: "localStorage" } }
	try {
		const { usage, quota } = await navigator.storage.estimate();
		if ( quota ) { return { used: usage || used, quota, backend: "IndexedDB" } }
	} catch ( err ) {}
	return { used, quota: docStoreAssumedQuota, backend: "IndexedDB" };
}

// IndexedDB
function idbResult(request){
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

function idbComplete(transaction){
	return new Promise((resolve, reject) => {
		transaction.oncomplete = () => resolve();
		transaction.onerror = transaction.onabort = () => reject(transaction.error);
	});
}

function docStoreWrite(change, name, written){
	try {
		const transaction = docStoreDb.transaction(docStoreName, "readwrite");
		change(transaction.objectStore(docStoreName));
		idbComplete(transaction).then(() => { try { written() } catch ( err ) {} }, err => docStoreWriteFailed(name, err));
	} catch ( err ) { docStoreWriteFailed(name, err) }
}

function docStoreWriteFailed(name, err){
	console.error(`Document '${name}' not written to IndexedDB`, err);
	const full = err?.name === "QuotaExceededError";
	const text = full ? `The browser's storage is full: '${name}' could not be saved on this device.` : `'${name}' could not be saved on this device (${err?.name || err}).`;
	if ( typeof createNotification === "function" ) { createNotification(text, "error", null) }
}

function openDocStoreDb(){
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(docStoreDbName, 1);
		request.onupgradeneeded = () => request.result.createObjectStore(docStoreName);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
		request.onblocked = () => reject(new Error("IndexedDB blocked"));
	});
}

function legacyDocumentKeys(prefix=docStorePrefix){
	// documents from before IndexedDB and the journal's writes (prefix: docStoreRemovedPrefix, its deletions)
	const keys = [];
	for ( let i = 0; i < localStorage.length; i++ ) {
		const key = localStorage.key(i);
		if ( key?.startsWith(prefix) ) { keys.push(key) }
	}
	return keys;
}

async function loadDocStore(){
	let legacy = [], removed = [];
	try { legacy = legacyDocumentKeys(); removed = legacyDocumentKeys(docStoreRemovedPrefix) } catch ( err ) {}
	try {
		if ( typeof indexedDB === "undefined" ) { throw new Error("no IndexedDB") }
		const db = await openDocStoreDb();
		const read = db.transaction(docStoreName, "readonly").objectStore(docStoreName);
		const [names, htmls] = await Promise.all([idbResult(read.getAllKeys()), idbResult(read.getAll())]);
		names.forEach((name, i) => docStoreDocs.set(String(name), htmls[i]));
		if ( legacy.length || removed.length ) {
			// localStorage's are newer than any copy here: the journal's, or a tab of the app from before wrote them
			const write = db.transaction(docStoreName, "readwrite");
			const store = write.objectStore(docStoreName);
			const moved = legacy.map(key => [key.slice(docStorePrefix.length), localStorage.getItem(key)]).filter(([, html]) => html !== null);
			const gone = removed.map(key => key.slice(docStoreRemovedPrefix.length));
			for ( const name of gone ) { store.delete(name) }
			for ( const [name, html] of moved ) { store.put(html, name) }
			await idbComplete(write);
			for ( const name of gone ) { docStoreDocs.delete(name) }
			for ( const [name, html] of moved ) { docStoreDocs.set(name, html) }
			for ( const key of [...legacy, ...removed] ) { localStorage.removeItem(key) }
		}
		db.onversionchange = () => db.close();
		docStoreDb = db;
	} catch ( err ) {
		console.warn("IndexedDB is not available, the documents stay in localStorage", err);
		docStoreDb = null;
		docStoreDocs.clear();
		for ( const key of legacy ) { docStoreDocs.set(key.slice(docStorePrefix.length), localStorage.getItem(key)) }
	}
}

// another tab of the app changed a document
if ( docStoreChannel ) {
	docStoreChannel.onmessage = ({ data }) => {
		if ( typeof data?.name !== "string" ) { return }
		data.html === null ? docStoreDocs.delete(data.name) : docStoreDocs.set(data.name, data.html);
		window.dispatchEvent(new CustomEvent("docstorechange", { detail: data }));
	};
}

// the app's scripts run once the documents are read
function runAppScripts(){
	const scripts = [...document.querySelectorAll('script[type="text/after-docstore"]')];
	const late = [];
	const targets = [window, document];
	const happened = (target, type) => (type === "load" && target === window && document.readyState === "complete")
		|| (type === "DOMContentLoaded" && document.readyState !== "loading");
	for ( const target of targets ) {
		const add = target.addEventListener;
		target.addEventListener = function(type, listener, options){
			if ( happened(target, type) ) { late.push([target, type, listener]); return }
			return add.call(this, type, listener, options);
		};
	}
	const finish = () => {
		for ( const target of targets ) { delete target.addEventListener }
		for ( const type of ["DOMContentLoaded", "load"] ) {
			for ( const [target, lateType, listener] of late ) {
				if ( lateType !== type ) { continue }
				const event = new Event(type);
				try { typeof listener === "function" ? listener.call(target, event) : listener?.handleEvent?.(event) }
				catch ( err ) { setTimeout(() => { throw err }) }
			}
		}
		window.docStoreScriptsRan = true;
	};
	let left = scripts.length;
	if ( !left ) { finish(); return }
	const done = () => { if ( --left === 0 ) { finish() } };
	for ( const original of scripts ) {
		const script = document.createElement("script");
		for ( const { name, value } of original.attributes ) {
			if ( name !== "type" ) { script.setAttribute(name, value) }
		}
		script.async = false; // in order
		script.onload = script.onerror = done;
		original.replaceWith(script);
	}
}

const docStoreReady = loadDocStore().then(runAppScripts);
