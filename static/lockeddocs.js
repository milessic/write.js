/*
 * Password protected documents: each document can have a password of its own (its metadata widget, workspace.js).
 * A protected document is stored with its id and metadata as before (doclinks.js), its content encrypted:
 * <div style="display:none;" data-locked="v1:{iterations}:{salt}:{iv}:{ciphertext}:{mac}"></div> (base64), so it goes to
 * the cloud, a backup or another device only encrypted and opens offline or online alike. The tree and the tabs show
 * it like any other document.
 *
 * Opened, its editor shows a small lock and a password field instead of the text; the right password unlocks it. The
 * keys stay on its tab (tab.lock) while the tab is opened: saving encrypts the content again, closing the tab (or the
 * page) forgets them, and the document is locked the next time it is opened. A locked tab (tab.lockedHtml, the payload)
 * can't be edited: saving it keeps the stored payload, whatever is in its editor.
 *
 * The cipher needs nothing but SHA-256, here in plain JS: synchronous, so saving stays as it is, and it works where
 * crypto.subtle doesn't (plain http on the local network). The keys come from PBKDF2-HMAC-SHA256 (crypto.subtle's when it
 * is there, the same result), 64 bytes: the encryption key and the MAC key. The content is XORed with
 * HMAC(encKey, iv | counter) blocks (CTR mode with HMAC as the PRF) and authenticated with HMAC(macKey, header | iv |
 * ciphertext), encrypt-then-MAC; a wrong password fails the MAC.
 */
const lockedDocPattern = /^<div style="display:none;" data-locked="([^"]*)"><\/div>$/;
const lockedDocVersion = "v1";
const lockedDocIterations = 100000;

// SHA-256
const sha256K = new Int32Array([
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
	0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
	0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
	0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
	0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
	0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const sha256Init = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
const sha256W = new Int32Array(64);

function sha256Compress(state, bytes, offset){
	// one 64 byte block of bytes from offset into state (Int32Array(8))
	const w = sha256W;
	for ( let i = 0; i < 16; i++ ) {
		const j = offset + i * 4;
		w[i] = (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3];
	}
	for ( let i = 16; i < 64; i++ ) {
		const a = w[i - 15], b = w[i - 2];
		const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
		const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
		w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
	}
	let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4], f = state[5], g = state[6], h = state[7];
	for ( let i = 0; i < 64; i++ ) {
		const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
		const t1 = (h + S1 + ((e & f) ^ (~e & g)) + sha256K[i] + w[i]) | 0;
		const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
		const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
		h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
	}
	state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0; state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
	state[4] = (state[4] + e) | 0; state[5] = (state[5] + f) | 0; state[6] = (state[6] + g) | 0; state[7] = (state[7] + h) | 0;
}

function sha256Finish(start, prefixLength, message){
	// the digest of what start (a state after prefixLength bytes, a multiple of 64) was fed, followed by message
	const state = new Int32Array(start);
	const full = message.length - (message.length % 64);
	for ( let i = 0; i < full; i += 64 ) { sha256Compress(state, message, i) }
	const rest = message.length - full;
	const tail = new Uint8Array(rest < 56 ? 64 : 128);
	tail.set(message.subarray(full));
	tail[rest] = 0x80;
	const bits = (prefixLength + message.length) * 8;
	const view = new DataView(tail.buffer);
	view.setUint32(tail.length - 8, Math.floor(bits / 0x100000000));
	view.setUint32(tail.length - 4, bits >>> 0);
	for ( let i = 0; i < tail.length; i += 64 ) { sha256Compress(state, tail, i) }
	const digest = new Uint8Array(32);
	const out = new DataView(digest.buffer);
	for ( let i = 0; i < 8; i++ ) { out.setInt32(i * 4, state[i]) }
	return digest;
}

function sha256(message){
	return sha256Finish(sha256Init, 0, message);
}

// HMAC-SHA256, with the padded key's blocks hashed once
function hmacKey(key){
	if ( key.length > 64 ) { key = sha256(key) }
	const inner = new Uint8Array(64).fill(0x36);
	const outer = new Uint8Array(64).fill(0x5c);
	key.forEach((byte, i) => { inner[i] ^= byte; outer[i] ^= byte });
	const innerState = new Int32Array(sha256Init);
	const outerState = new Int32Array(sha256Init);
	sha256Compress(innerState, inner, 0);
	sha256Compress(outerState, outer, 0);
	return { innerState, outerState };
}

function hmac(prepared, message){
	return sha256Finish(prepared.outerState, 64, sha256Finish(prepared.innerState, 64, message));
}

// the hot loops (the keystream, PBKDF2) hash short messages: one block each for the inner and the outer hash, in
// buffers that are reused
const hmacShortBlock = new Uint8Array(64);
const hmacShortState = new Int32Array(8);

function hmacShort(prepared, message, out){
	// HMAC of a message of at most 55 bytes into out (32 bytes)
	const block = hmacShortBlock;
	const state = hmacShortState;
	const digestInto = (start, bytes, length) => {
		block.fill(0);
		block.set(bytes.length === length ? bytes : bytes.subarray(0, length));
		block[length] = 0x80;
		const bits = (64 + length) * 8;
		block[62] = bits >>> 8;
		block[63] = bits & 0xff;
		state.set(start);
		sha256Compress(state, block, 0);
		for ( let i = 0; i < 8; i++ ) {
			const v = state[i];
			out[i * 4] = v >>> 24; out[i * 4 + 1] = v >>> 16; out[i * 4 + 2] = v >>> 8; out[i * 4 + 3] = v;
		}
	};
	digestInto(prepared.innerState, message, message.length);
	digestInto(prepared.outerState, out, 32);
	return out;
}

function pbkdf2Sha256(password, salt, iterations, length){
	// plain JS, where crypto.subtle isn't (it gives the same bytes)
	const prepared = hmacKey(password);
	const out = new Uint8Array(length);
	const block = new Uint8Array(salt.length + 4);
	block.set(salt);
	const u = new Uint8Array(32);
	for ( let index = 1, done = 0; done < length; index++, done += 32 ) {
		new DataView(block.buffer).setUint32(salt.length, index);
		u.set(hmac(prepared, block));
		const t = u.slice();
		for ( let i = 1; i < iterations; i++ ) {
			hmacShort(prepared, u, u);
			for ( let j = 0; j < 32; j++ ) { t[j] ^= u[j] }
		}
		out.set(t.subarray(0, Math.min(32, length - done)), done);
	}
	return out;
}

async function deriveDocumentKeys(password, salt, iterations){
	// {enc, mac} (HMAC keys), with the salt and the iterations they came from
	const secret = new TextEncoder().encode(password);
	let bits;
	if ( window.isSecureContext && crypto.subtle ) {
		const base = await crypto.subtle.importKey("raw", secret, "PBKDF2", false, ["deriveBits"]);
		bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, 512));
	} else {
		bits = pbkdf2Sha256(secret, salt, iterations, 64);
	}
	return { enc: hmacKey(bits.subarray(0, 32)), mac: hmacKey(bits.subarray(32)), salt, iterations };
}

function documentKeystream(keys, iv, data){
	// XORs data in place with HMAC(enc, iv | counter) blocks
	const block = new Uint8Array(iv.length + 4);
	block.set(iv);
	const view = new DataView(block.buffer);
	const stream = new Uint8Array(32);
	for ( let offset = 0, counter = 0; offset < data.length; offset += 32, counter++ ) {
		view.setUint32(iv.length, counter);
		hmacShort(keys.enc, block, stream);
		const end = Math.min(32, data.length - offset);
		for ( let i = 0; i < end; i++ ) { data[offset + i] ^= stream[i] }
	}
	return data;
}

function documentMac(keys, header, iv, data){
	const headerBytes = new TextEncoder().encode(header);
	const message = new Uint8Array(headerBytes.length + iv.length + data.length);
	message.set(headerBytes);
	message.set(iv, headerBytes.length);
	message.set(data, headerBytes.length + iv.length);
	return hmac(keys.mac, message);
}

function bytesToBase64(bytes){
	let text = "";
	for ( let i = 0; i < bytes.length; i += 0x8000 ) { text += String.fromCharCode(...bytes.subarray(i, i + 0x8000)) }
	return btoa(text);
}

function base64ToBytes(text){
	const raw = atob(text);
	const bytes = new Uint8Array(raw.length);
	for ( let i = 0; i < raw.length; i++ ) { bytes[i] = raw.charCodeAt(i) }
	return bytes;
}

function lockedHeader(keys){
	return `${lockedDocVersion}:${keys.iterations}:${bytesToBase64(keys.salt)}`;
}

function encryptDocumentHtml(html, keys){
	// the payload div that is stored instead of html
	const iv = crypto.getRandomValues(new Uint8Array(16));
	const data = documentKeystream(keys, iv, new TextEncoder().encode(html));
	const header = lockedHeader(keys);
	const mac = documentMac(keys, header, iv, data);
	return `<div style="display:none;" data-locked="${header}:${bytesToBase64(iv)}:${bytesToBase64(data)}:${bytesToBase64(mac)}"></div>`;
}

function parseLockedPayload(payload){
	const match = (payload ?? "").match(lockedDocPattern);
	const parts = match ? match[1].split(":") : [];
	if ( parts.length !== 6 || parts[0] !== lockedDocVersion ) { return null }
	try {
		return { header: parts.slice(0, 3).join(":"), iterations: Number(parts[1]), salt: base64ToBytes(parts[2]),
			iv: base64ToBytes(parts[3]), data: base64ToBytes(parts[4]), mac: base64ToBytes(parts[5]) };
	} catch ( err ) {
		return null;
	}
}

function decryptDocumentHtml(payload, keys){
	// the document's html, or null: not a payload, or other keys (another password)
	const parsed = parseLockedPayload(payload);
	if ( !parsed || !keys || parsed.header !== lockedHeader(keys) ) { return null }
	const mac = documentMac(keys, parsed.header, parsed.iv, parsed.data);
	if ( mac.length !== parsed.mac.length || mac.some((byte, i) => byte !== parsed.mac[i]) ) { return null }
	return new TextDecoder().decode(documentKeystream(keys, parsed.iv, parsed.data));
}

async function newDocumentKeys(password){
	return deriveDocumentKeys(password, crypto.getRandomValues(new Uint8Array(16)), lockedDocIterations);
}

async function keysForPayload(password, payload){
	// the keys that open the payload with this password, or null
	const parsed = parseLockedPayload(payload);
	if ( !parsed || !password || !(parsed.iterations > 0) ) { return null }
	const keys = await deriveDocumentKeys(password, parsed.salt, parsed.iterations);
	return decryptDocumentHtml(payload, keys) === null ? null : keys;
}

function isLockedHtml(html){
	return lockedDocPattern.test(html ?? "");
}

function documentIsProtected(name){
	return Boolean(name) && documentExists(name) && isLockedHtml(splitDocumentId(localStorage.getItem(docPrefix + name)).html);
}

// tabs
function openLockedContent(tab, html){
	// a stored document's content loaded into its tab (loadPane): decrypted with the tab's keys, else the tab is locked
	// and shows the payload
	if ( !isLockedHtml(html) ) {
		// not protected (any more): an unsaved tab that has a password keeps it for its first save
		if ( documentExists(tab.name) ) { tab.lock = null }
		tab.lockedHtml = null;
		return html;
	}
	const plain = tab.lock ? decryptDocumentHtml(html, tab.lock) : null;
	if ( plain !== null ) {
		tab.lockedHtml = null;
		return plain;
	}
	// another password now (changed on another device), or never unlocked
	tab.lock = null;
	tab.lockedHtml = html;
	return html;
}

function tabIsLocked(tab){
	return tab?.lockedHtml != null;
}

function documentContentToStore(tab, html){
	// what is stored of a tab's content (documentHtmlToStore, doclinks.js)
	if ( tabIsLocked(tab) ) { return tab.lockedHtml }
	if ( tab?.lock ) { return encryptDocumentHtml(html, tab.lock) }
	return html;
}

function readableStoredHtml(tab, html){
	// a stored content as the tab would show it
	return tab?.lock && isLockedHtml(html) ? decryptDocumentHtml(html, tab.lock) ?? html : html;
}

function revealLockedTab(tab, keys, newKeys=keys){
	// keys open the tab's payload; the tab keeps newKeys and shows the text
	const plain = decryptDocumentHtml(tab.lockedHtml, keys);
	if ( plain === null ) { return false }
	tab.lockedHtml = null;
	tab.lock = newKeys;
	tab.html = plain;
	const pane = paneOfTab(tab);
	if ( pane ) {
		loadPane(pane);
		if ( pane === focusedPane ) { showFocusedDocument() }
		renderPanes();
		if ( typeof scheduleLineNumbers !== "undefined" ) { scheduleLineNumbers() }
	}
	renderTabs();
	return true;
}

function renderPaneLock(pane, tab){
	// a locked tab: a small lock and a password field instead of the text
	const locked = tabIsLocked(tab);
	pane.el.classList.toggle("locked", locked);
	pane.editor.contentEditable = locked ? "false" : "true";
	let form = pane.el.querySelector(".lock-screen");
	if ( !locked ) {
		form?.remove();
		return;
	}
	// the focused editor's password field takes the keys, its hidden editor can't
	const focus = () => { if ( pane === focusedPane && !document.querySelector("dialog[open]") ) { form.querySelector("input").focus() } };
	if ( form ) {
		form.querySelector("input").value = "";
		form.querySelector(".lock-error").hidden = true;
		requestAnimationFrame(focus);
		return;
	}
	form = document.createElement("form");
	form.className = "lock-screen";
	form.setAttribute("aria-label", "Locked document");
	form.innerHTML = `
		<svg class="lock-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
		<input type="password" class="lock-password" placeholder="Password" aria-label="Password" autocomplete="off">
		<button type="submit" class="btn primary lock-unlock">Unlock</button>
		<p class="lock-error small" role="alert" hidden>Wrong password</p>`;
	form.addEventListener("submit", (e) => {
		e.preventDefault();
		unlockPane(pane, form);
	});
	pane.editor.before(form);
	requestAnimationFrame(focus);
}

async function unlockPane(pane, form){
	const tab = tabById(pane.tabId);
	const input = form.querySelector("input");
	const error = form.querySelector(".lock-error");
	if ( !tabIsLocked(tab) || form.classList.contains("busy") ) { return }
	if ( !input.value ) { input.focus(); return }
	form.classList.add("busy");
	const payload = tab.lockedHtml;
	let keys = null;
	try {
		keys = await keysForPayload(input.value, payload);
	} finally {
		form.classList.remove("busy");
	}
	// the tab may have been closed, or its document reloaded meanwhile
	if ( !tabs.includes(tab) || tab.lockedHtml !== payload ) { return }
	if ( !keys ) {
		error.hidden = false;
		input.select();
		return;
	}
	revealLockedTab(tab, keys);
	const shown = paneOfTab(tab);
	if ( shown ) { focusPane(shown); caretToEditorStart(shown.editor) }
}

// the metadata widget (workspace.js): set, change or remove a document's password
function passwordTarget(target){
	// {tab, name}: the opened tab of the document (its unlocked one first), and its stored name
	let tab = target.tab || null;
	if ( !tab && target.name ) {
		const own = tabs.filter(t => t.savedName === target.name);
		tab = own.find(t => t.lock) || own[0] || null;
	}
	const name = tab ? tab.savedName : target.name;
	return { tab, name: name && documentExists(name) ? name : "" };
}

function passwordState(target){
	// protected: it has a password; unlocked: its keys are on its tab (no current password needed)
	const { tab, name } = passwordTarget(target);
	const unlocked = Boolean(tab?.lock);
	return { protected: unlocked || tabIsLocked(tab) || documentIsProtected(name), unlocked };
}

async function changeDocumentPassword(target, { protect, current="", password="" }){
	// protect: keep (or set) a password, password: the new one (empty keeps it); returns an error message or ""
	const { tab, name } = passwordTarget(target);
	const stored = name ? splitDocumentId(localStorage.getItem(docPrefix + name)) : null;
	const storedLocked = stored && isLockedHtml(stored.html);
	const payload = tabIsLocked(tab) ? tab.lockedHtml : storedLocked ? stored.html : null;
	let keys = tab?.lock || null;
	if ( !keys && payload ) {
		if ( !current ) { return "Enter the current password" }
		keys = await keysForPayload(current, payload);
		if ( !keys ) { return "Wrong password" }
	}
	if ( protect && !password && !keys ) { return "Enter a password" }
	const newKeys = !protect ? null : password ? await newDocumentKeys(password) : keys;
	// the stored document: written again, encrypted with the new keys or not at all
	if ( stored ) {
		const plain = storedLocked ? decryptDocumentHtml(stored.html, keys) : stored.html;
		if ( plain === null ) { return "The saved document has another password, reopen it" }
		const content = newKeys ? encryptDocumentHtml(plain, newKeys) : plain;
		try {
			localStorage.setItem(docPrefix + name, withDocumentId(content, stored.id || newDocumentId(), stored.meta));
		} catch ( err ) {
			informError("Could not save document!", err);
			return "Could not save the document";
		}
		if ( typeof handleRemoteAutosave !== "undefined" ) { handleRemoteAutosave() } // the change goes to the cloud (cloudsync.js)
	}
	if ( tab ) {
		// the current password unlocks a locked tab too
		if ( tabIsLocked(tab) ) { revealLockedTab(tab, keys, newKeys) } else { tab.lock = newKeys }
	}
	return "";
}
