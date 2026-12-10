try {
// Logs this document's done daily tasks to Life Tracker (https://mjrpg.mikrus.dev/docs#/external):
// every checked checkbox under the "Codzienne" heading becomes an activity with the same name, its category taken
// from CATEGORIES, then the "Codzienne" checkboxes are unchecked for the next day.
// Authenticates with the account's script secret LIFE_TRACKER (Settings > Script secrets), a token `lt_…`.

createNotification("Reset codziennych spraw - start")

// checkbox's name -> Life Tracker category (its name, or its id as a number). A checked checkbox that isn't here
// isn't logged (an activity needs a category).
const CATEGORIES = {
	"☕️Kawa": "Higiena",
	"🛏️Pościel łóżko": "Pan domu",
	"📧Skrzynki i kalendarze": "Praca",
	"🚜vr report": "Praca",
	"📋Plan dnia": "Praca",
	"📋Popatrz na projekty": "Higiena",
	"🖥️Gabinet jest czysty": "Higiena",
	"🫧Poranna toaleta": "Higiena",
	"🦮spacer": "Zwierzaczki",
	"🥣śniadanie": "Higiena",
	"🪴Roadmapa": "Higiena",
	"💪rozciąganie 1": "Zdrowie",
	"🗻kreatyna": "Higiena",
	"🧹Odkurzanie": "Pan domu",
	"🚰Zmywarka": "Pan domu",
	"💪rozciąganie 2": "Zdrowie",
	"🦮spacer 2": "Zwierzaczki",
	"🦮spacer 3": "Zwierzaczki",
};
const HEADING = "Codzienne";
const API = "https://mjrpg.mikrus.dev/api/external/v1";
const headers = { Authorization: `Bearer ${secret("LIFE_TRACKER")}` };

// the checked checkboxes of the heading's section
const section = locateHeading(HEADING);
if ( !section ) { throw new Error(`no heading "${HEADING}" in this document`) }
const lists = section.children.filter((el) => el.nodeName === "UL" || el.nodeName === "OL");
const ownText = (li) => [...li.childNodes].filter((n) => n.nodeName !== "UL" && n.nodeName !== "OL").map((n) => n.textContent).join("").trim();
const done = lists.flatMap((list) => getListElements(list, false))
	.filter((item) => item.checked === true)
	.map((item) => ownText(item.element).slice(0, 120))
	.filter(Boolean);
if ( !done.length ) { createNotification(`Nothing checked under "${HEADING}"`, "warning"); return }

const unmapped = done.filter((name) => CATEGORIES[name] === undefined);
const toLog = done.filter((name) => CATEGORIES[name] !== undefined);

// the activities are logged as done yesterday, at this time of day
const pad = (n) => String(n).padStart(2, "0");
const when = new Date();
when.setDate(when.getDate() - 1);
const yesterday = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
const occurredAt = `${yesterday}T${pad(when.getHours())}:${pad(when.getMinutes())}`;

// a stable client_id per name and day, so that running it again the same day doesn't log twice
const clientId = (text) => {
	let h1 = 0x811c9dc5, h2 = 0x01000193;
	for ( const ch of text ) {
		const c = ch.codePointAt(0);
		h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
		h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
	}
	return `writejs:${yesterday}:${h1.toString(16)}${h2.toString(16)}`;
};
const category = (name) => {
	const value = CATEGORIES[name];
	return typeof value === "number" ? { category_id: value } : { category: value };
};

let logged = null;
if ( toLog.length ) {
	logged = await post(`${API}/activities`, {
		activities: toLog.map((name) => ({ name, occurred_at: occurredAt, client_id: clientId(name), ...category(name) })),
	}, headers);
	if ( logged.status === 401 ) { throw new Error("Life Tracker: the LIFE_TRACKER token is wrong or revoked") }
	if ( logged.status >= 300 ) { throw new Error(`Life Tracker: logging activities failed (${logged.status}): ${JSON.stringify(logged.msg)}`) }
}

const failures = (logged?.msg.log || []).filter((line) => line.status === "failed");
const s = logged?.msg.summary;
const text = (s ? `Activities: ${s.created} logged, ${s.ignored} already logged for yesterday, ${s.failed} failed.` : "No activities logged.")
	+ failures.map((line) => `\n- ${toLog[line.index]}: ${line.message}${line.reason ? ` (${line.reason})` : ""}`).join("")
	+ (unmapped.length ? `\nNot in CATEGORIES, not logged: ${unmapped.join(", ")}` : "");
const warn = failures.length || unmapped.length;
createNotification(text, warn ? "warning" : "info", warn ? 0 : undefined);

// reset the list, only when everything went through (otherwise the checks show what is left to log)
if ( !failures.length ) {
	for ( const list of lists ) {
		if ( getListElements(list, false).some((item) => item.checked === true) ) { uncheckCheckbox(list) }
	}
}
} catch (error) {
	createNotification(`There was an error - ${error}`, "error", 0, true)
}
