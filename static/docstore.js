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
 * - without IndexedDB (blocked by the browser) the documents stay in localStorage, as before
 * Settings and the other small keys stay in localStorage. storageGet/storageSet/storageRemove take either kind of
 * key (a notebook backup or the cloud's notebook has both).
 */
const docStorePrefix = "__doc__"; // docPrefix (script.js)
const docStoreDbName = "writejs";
const docStoreName = "docs";
const docStoreDocs = new Map();
const docStoreAssumedQuota = 100 * 1024 * 1024; // shown when the browser doesn't tell its limit (docStoreEstimate)
let docStoreDb = null; // null: localStorage holds the documents
const docStoreChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("writejs-docs") : null;

// reading and writing
function docGet(name){
	return docStoreDocs.has(name) ? docStoreDocs.get(name) : null;
}

function docSet(name, html){
	html = String(html);
	if ( !docStoreDb ) { localStorage.setItem(docStorePrefix + name, html) } // throws when full, like before
	docStoreDocs.set(name, html);
	if ( docStoreDb ) { docStoreWrite(store => store.put(html, name), name) }
	docStoreChannel?.postMessage({ name, html });
}

function docRemove(name){
	if ( !docStoreDocs.has(name) ) { return }
	docStoreDocs.delete(name);
	if ( docStoreDb ) { docStoreWrite(store => store.delete(name), name) } else { localStorage.removeItem(docStorePrefix + name) }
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
		entries.push([key, localStorage.getItem(key)]);
	}
	for ( const [name, html] of docStoreDocs ) { entries.push([docStorePrefix + name, html]) }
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

function docStoreWrite(change, name){
	try {
		const transaction = docStoreDb.transaction(docStoreName, "readwrite");
		change(transaction.objectStore(docStoreName));
		idbComplete(transaction).catch(err => docStoreWriteFailed(name, err));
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

function legacyDocumentKeys(){
	const keys = [];
	for ( let i = 0; i < localStorage.length; i++ ) {
		const key = localStorage.key(i);
		if ( key?.startsWith(docStorePrefix) ) { keys.push(key) }
	}
	return keys;
}

async function loadDocStore(){
	let legacy = [];
	try { legacy = legacyDocumentKeys() } catch ( err ) {}
	try {
		if ( typeof indexedDB === "undefined" ) { throw new Error("no IndexedDB") }
		const db = await openDocStoreDb();
		const read = db.transaction(docStoreName, "readonly").objectStore(docStoreName);
		const [names, htmls] = await Promise.all([idbResult(read.getAllKeys()), idbResult(read.getAll())]);
		names.forEach((name, i) => docStoreDocs.set(String(name), htmls[i]));
		if ( legacy.length ) {
			// localStorage's are newer than any copy here: a tab of the app from before these wrote them
			const write = db.transaction(docStoreName, "readwrite");
			const store = write.objectStore(docStoreName);
			const moved = legacy.map(key => [key.slice(docStorePrefix.length), localStorage.getItem(key)]).filter(([, html]) => html !== null);
			for ( const [name, html] of moved ) { store.put(html, name) }
			await idbComplete(write);
			for ( const [name, html] of moved ) { docStoreDocs.set(name, html) }
			for ( const key of legacy ) { localStorage.removeItem(key) }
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
