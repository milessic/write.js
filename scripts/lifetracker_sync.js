// Syncs this document's projects to Life Tracker goals (http://mbs.local:1514/docs#/external):
// 1. every level-0 checkbox becomes a "milestone" goal with the same name, its category taken from the heading above it
// 2. every checked level-0 checkbox completes its goal (Life Tracker marks it achieved today)
// Authenticates with the account's script secret LIFE_TRACKER (Settings > Script secrets), a token `lt_…`.

// Write.JS heading -> Life Tracker category (its name, or its id as a number). Fill in by hand;
// a heading that isn't here creates its goals without a category.
const CATEGORIES = {
	"Health": "Health",
	"Creative 👨‍🎨": "Creative",
	"Motofreak 🚗": "Motofreak",
	"Computer 💻": "Computer",
	"Mieszkanie 🏡": "Mieszkanie",
};
const API = "http://mbs.local:1514/api/external/v1";
const headers = { Authorization: `Bearer ${secret("LIFE_TRACKER")}` };

// the level-0 checkboxes, each with the heading it is under
const headingOf = new Map(); // li -> the text of the heading above it
let heading = null;
for ( const el of editor.querySelectorAll("h1, h2, h3, h4, h5, h6, li") ) {
	if ( el.nodeName === "LI" ) { headingOf.set(el, heading) } else { heading = el.textContent.trim() }
}
const items = getAllCheckboxes(null)
	.map((box) => ({ title: box.name.slice(0, 160), heading: headingOf.get(box.element), checked: box.checked }))
	.filter((it) => it.title);
if ( !items.length ) { createNotification("No level-0 checkboxes in this document", "warning"); return }

// a stable client_id per title, so that re-running doesn't create duplicates
const clientId = (text) => {
	let h1 = 0x811c9dc5, h2 = 0x01000193;
	for ( const ch of text ) {
		const c = ch.codePointAt(0);
		h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
		h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
	}
	return `writejs:${h1.toString(16)}${h2.toString(16)}`;
};
const category = (heading) => {
	const value = CATEGORIES[heading];
	if ( typeof value === "number" ) { return { category_id: value } }
	return value ? { category: value } : {};
};

// 1. create the goals (already created ones come back as ignored / duplicate)
const created = await post(`${API}/goals`, {
	goals: items.map((it) => ({ title: it.title, kind: "milestone", client_id: clientId(it.title), ...category(it.heading) })),
}, headers);
if ( created.status === 401 ) { throw new Error("Life Tracker: the LIFE_TRACKER token is wrong or revoked") }
if ( created.status >= 300 ) { throw new Error(`Life Tracker: creating goals failed (${created.status}): ${JSON.stringify(created.msg)}`) }

// 2. complete the checked ones (already achieved ones come back as ignored / unchanged)
const checked = items.filter((it) => it.checked);
let completed = null;
if ( checked.length ) {
	completed = await post(`${API}/goals/complete`, { goals: checked.map((it) => ({ title: it.title, achieved: true })) }, headers);
	if ( completed.status >= 300 ) { throw new Error(`Life Tracker: completing goals failed (${completed.status}): ${JSON.stringify(completed.msg)}`) }
}

const failures = [...created.msg.log, ...(completed?.msg.log || [])].filter((line) => line.status === "failed");
const c = created.msg.summary, d = completed?.msg.summary;
const text = `Goals: ${c.created} created, ${c.ignored} already there, ${c.failed} failed.`
	+ (d ? ` Completed: ${d.updated} now, ${d.ignored} already done or missing, ${d.failed} failed.` : "")
	+ failures.map((line) => `\n- ${line.message}${line.reason ? ` (${line.reason})` : ""}`).join("");
createNotification(text, failures.length ? "warning" : "info", failures.length ? 0 : undefined);
