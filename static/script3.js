setUserLoggedIn(true);
/*
 * This script file is authenticated user
 */


let remoteAutoSaveEnabled = true;
const remoteAutoSaveValue = 5000; // auto-sync this long after the last save (cloudsync.js)
const remoteForceAutoSaveValue = 60000; // but not sooner than this after the last sync
const refreshTokensTimeout = 360000

// Events
document.getElementById("save-btn").addEventListener("click", sendNotebook);
document.getElementById("load-notebook-btn").addEventListener("click", sendNotebook);

//window.addEventListener("load", loadNotebook)
//window.addEventListener("load", refreshTokens)
window.addEventListener("load", (e) => {
	if ( navigator.onLine ) { refreshTokens() }
})
// back online: renew the session, then catch up with what was skipped while offline
window.addEventListener("online", async () => {
	createNotification("Back online, syncing notebook", "info", notificationTimeoutShort);
	await refreshTokens();
	await syncCloud();
})
window.addEventListener("offline", () => {
	createNotification("You are offline, documents are saved in this browser and will sync when you are back online", "warning", notificationTimeoutLong);
})

document.getElementById("account-btn").addEventListener('click', createAccountModal);


function getNotebookWordCount(){
	let total = 0;
	for ( const name of getDocumentNamesFromLocalStorage() || [] ){
		const html = docGet(name) || "";
		// block tags and line breaks separate words, other tags (b, i, span...) don't
		const spaced = html.replace(/<(br|\/?(p|div|li|ul|ol|h[1-6]|tr|td|th|blockquote|pre))\b[^>]*>/gi, " ");
		const text = new DOMParser().parseFromString(spaced, "text/html").body.textContent.trim();
		if ( text ) { total += text.split(/\s+/).length }
	}
	return total;
}

async function getNotebookUsage(){
	// what this site keeps on the device, of what the browser lets it keep (docstore.js)
	const { used, quota, backend } = await docStoreEstimate();
	return { used, limit: quota, percent: used / quota * 100, backend };
}

function formatBytes(n){
	if ( n < 1024 ) { return `${n} B` }
	if ( n < 1024 * 1024 ) { return `${(n / 1024).toFixed(1)} KB` }
	if ( n < 1024 * 1024 * 1024 ) { return `${(n / 1024 / 1024).toFixed(2)} MB` }
	return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`
}
async function createAccountModal(){
	const usage = await getNotebookUsage();
	const html = `
	<h3>Notebook</h3>
	<div class="stack">
		<div class="row usage-row"><span class="muted">Total words count</span><strong>${getNotebookWordCount()}</strong></div>
		<div class="usage-meter">
			<div class="row usage-row"><span class="muted">Notebook usage</span><span>${formatBytes(usage.used)} / ${formatBytes(usage.limit)} (${usage.percent.toFixed(usage.percent < 1 ? 2 : 1)}%)</span></div>
			<div class="usage-bar" role="progressbar" aria-label="Notebook usage" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(usage.percent)}">
				<div class="usage-bar-fill${usage.percent >= 90 ? ' danger' : ''}" style="width: ${Math.min(usage.percent, 100)}%"></div>
			</div>
			<p class="muted small">Kept in ${usage.backend} on this device${usage.backend === "localStorage" ? " (this browser blocks IndexedDB)" : ""}.</p>
		</div>
	</div>
	${notebookDataHtml()}
	<h3>Logout</h3>
	<div class="row">
		<form method="GET" action="/api/auth/user/logout/">
			<button class="btn" type="submit">Logout</button>
		</form>
		<form method="GET" action="/api/auth/user/logout/all">
			<button class="btn" type="submit">Logout from All devices</button>
		</form>
	</div>
	<h3>Update Password</h3>
	<form class="stack" id="form-update-password">
		<label>Old Password<input name="old_password" id="old_password" placeholder="your current password" required type="password"></label>
		<label>New Password<input name="new_password" id="new_password" placeholder="your new password" required type="password"></label>
		<div class="row"><button class="btn primary" type="submit">Update password</button></div>
	</form>
	<div class="danger-zone">
		<h3>Delete account</h3>
		<form class="stack" id="form-delete-account">
			<label>Password<input name="old_password" id="password" placeholder="your current password" required type="password"></label>
			<label class="check"><input name="are_you_sure" id="are_you_sure" required type="checkbox">I'm sure</label>
			<div class="row"><button class="btn danger" type="submit">Delete</button></div>
		</form>
	</div>
	<h3>Who am I?</h3>
	<div id="user-info">
		<pre></pre>
	</div>
	`
	createModal("Account", html)
	// set events
	// Who am i
	 try{
		const resp = await fetch("/api/auth/me", 
			{
				method: "GET",
				credentials: "include"
			});
		const respText = await resp.json();
		if (resp.ok){
			const txt = `${respText.username}\n${respText.email}`
			document.querySelector("#user-info pre").innerText = txt;
		} else {
			console.error(resp);
			createNotification("Cannot fetch info about you, sorry!", "error", notificationTimeoutLong)
		}
	 } catch (err){
			informError('Cannot fetch user data', err, 'error');
		}
	// udpate password
	document.querySelector("#form-update-password").addEventListener("submit", async (e) => {
		e.preventDefault();
		const oldEl = document.getElementById("old_password");
		const newEl = document.getElementById("new_password");
		try {
			const payload = {
				old_password: oldEl.value,
				new_password: newEl.value
			}
			// send request
			const resp = await fetch("/api/auth/user/password/update", {
				method: "POST",
				body: JSON.stringify(payload),
				headers: {"Content-Type": "application/json"},
				credentials: "include"
			})
			const respText = await resp.json();
			if ( resp.status === 200 ){
				closeAllModals();
				createNotification("Password changed succesfully!", "info")
				oldEl.classList.remove("error");
				newEl.classList.remove("error");
				return
			}
			createNotification(`Cannot change password, due to\n${JSON.stringify(respText, null, "\t")}`,  "error", notificationTimeoutLong)
			oldEl.classList.add("error");
			newEl.classList.add("error");
		} catch ( err ) {
			informError("Cannot change password!",err)
		}
	})
	// delete password
	document.querySelector("#form-delete-account").addEventListener("submit", async (e) => {
		e.preventDefault();
		if ( !showConfirm("Do you really want to delete your account and ALL your documents?")){ return }
		const oldEl = document.getElementById("password");
		const newEl = document.getElementById("are_you_sure");
		try {
			const payload = {
				old_password: oldEl.value,
				are_you_sure: newEl.value
			}
			// send request
			const resp = await fetch("/api/auth/delete", {
				method: "POST",
				body: JSON.stringify(payload),
				headers: {"Content-Type": "application/json"},
				credentials: "include"
			})
			if ( resp.status === 204 ){
				window.location = "?logout=4"
				return
			}
			createNotification(`Cannot delete user!`,  "error", notificationTimeoutLong)
			oldEl.classList.add("error");
			newEl.classList.add("error");
		} catch ( err ) {
			informError("Cannot change password!",err)
		}
	})
}

async function sendNotebook(){
	// Save button and Load Remote notebook: a manual sync (cloudsync.js), pull and push
	return await syncCloud({ manual: true });
}

function createChangePasswordModal(){
	// assign enter events
	try{
		document.getElementById("old-password").addEventListener("keypress", (e) => { if ( e.key === "Enter"){changePassword()}})
		document.getElementById("new-password").addEventListener("keypress", (e) => { if ( e.key === "Enter"){changePassword()}})
	} catch (err) {
		informError("Cannot open Change Password modal!", err, "error")

	}
}

async function fetchUserData(){
	try{
		const resp = await fetch("/api/auth/me", {
			"method": "GET",
			"credentials": "include"
		});
		const respData = await resp.json();
		if ( resp.status !== 200 ){
			createNotification(`Status of /api/auth/me was ${resp.status} instead of 200!`,"error", notificationTimeoutLong)
		}
		return respData
	} catch (err) {
		window.alert("UserData" + err)
	}

}

async function startRefreshTokenProcess(){
	try {
		const resp = await fetch("/api/auth/token", {
			"method": "GET",
			"credentials": "include"
		});
		const respData = await resp.json();
		startRefreshTokenTimer(respData);
	} catch (err) {
		window.alert("StartRefreshToken" + err)
	}
}

let tokenRefresh = null; // the running refresh: it invalidates the old access token, so requests sent meanwhile get 401 (cloudsync.js retries them)
let tokenRefreshes = 0;

function refreshTokens(){
	if ( !tokenRefresh ) { tokenRefreshes++ }
	return tokenRefresh ??= requestNewTokens().finally(() => { tokenRefresh = null });
}

async function requestNewTokens(){
	console.log('QWE refresh tokens start');
	try {
		const resp = await fetch("/api/auth/token/refresh", {
			"method": "POST",
			"credentials": "include"
		});
		if ( resp.redirected ) {
			window.location.href = resp.url;  // Manually follow the redirect
			return;
		}
		const respData = await resp.json();
		if ( resp.status === 400 ){ // scenario for to fast refresh TODO - make it better
			return
		} else if ( resp.status != 200 ){
			createNotification(`Cannot read refresh tokens!`, "error", notificationTimeoutLong)
			throw new Error("Refresh Token response is not 200!");
		}
		startRefreshTokenTimer(respData);
	} catch (err) {
		if ( !navigator.onLine ) { return } // the "online" listener refreshes them
		window.alert("RefreshToken" + err)
		setTimeout( 
			() => { refreshTokens() },
			refreshTokensTimeout
			
		)
	}
}


function startRefreshTokenTimer(respObj){
		const accessTokenExpiresMs = respObj["access_token_expires"]* 1000
		const sleepTime = ( accessTokenExpiresMs - Date.now() ) - 60000
		console.log(sleepTime)
		setTimeout( 
			() => { refreshTokens() },
			sleepTime
		)
}


async function changePassword(){
	try {
		const oldPasswordElement = document.getElementById("old-password");
		const newPasswordElement = document.getElementById("new-password");
		const payload = {
			"old_password": oldPasswordElement.value,
			"new_password": newPasswordElement.value
		}
		if ( !payload.old_password || !payload.new_password ){
			oldPasswordElement.classList.add("field-error");
			newPasswordElement.classList.add("field-error");
			createNotification("Passwords have to be filled in!","error", null)
			return
		}
		oldPasswordElement.classList.remove("error");
		newPasswordElement.classList.remove("error");
		const resp = await fetch("/api/auth/user/password/update", {
			"method": "POST",
			"credentials": "include",
			"headers": {"Content-Type": "application/json"},
			"body": JSON.stringify(payload)
		});
		const respData = await resp.json();
		if ( resp.status != 200 ){
			createNotification(`${JSON.stringify(respData)}`,"error", notificationTimeoutLong)
			document.getElementById("user-info-container").innerText = JSON.stringify(respData, null, "\t")
			throw new Error("Cannot  change password!")
		}
		if ( resp.status === 200 ) {
			createNotification(`Password changed!`, 'success', notificationTimeoutLong)
			document.getElementById("user-info-container").innerText = JSON.stringify({"msg":"password changed"}, null, "\t")
		}
	} catch ( err ) {
		console.error(err)
		createNotification("Cannot send changePassword!", "error", null)
	}
}


function firstLoginOnDevice(){
	// fresh user scenario
	closeAllModals();
	if ( !countDocuments ) { return }
	startRefreshTokenTimer({"access_token_expires": 63});
	createNotification("Welcome back!", "info")
}

function createNewNotebookModal(){
	closeAllModals();
	const html = `
	<h3>Welcome to Write.JS!</h3>
	<p>Check contents of menu to see what functions can you use!</p>
	<div class="row">
		<button class="btn primary" id="welcome-ok"><img src="${base64icon}" alt="">Start your Write.JS journey right now!</button>
	</div>
	`
	createModal("Welcome", html);
	// events
	document.getElementById("welcome-ok").addEventListener("click",() => {closeAllModals()})
}
