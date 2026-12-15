/*
 * Merging what several people changed in a shared document at the same time (sharing.js): base is what they all had,
 * mine this device's version, theirs the one the server has now.
 * - text: by the document's top-level blocks (lines, headings, lists, tables...); a block both changed is merged by its
 *   words and tags, and two versions of a tag by its attributes, a line's comments (data-comments) by their ids. Both
 *   adding at the same place keeps both, theirs first. Both changing the same words is a conflict: null
 * - handwriting: by the pages (their order, names, locks, comments) and their strokes, as sets: what one adds stays,
 *   what one erases goes. Never a conflict. The strokes this device has keep being the same objects (undo)
 * - metadata: key by key, a value both changed is this device's
 */
const mergeMaxCells = 4e6; // a longest common subsequence is never worked out on more (the middle part that differs)

function mergeLcsPairs(x, y){
	// [[i, j]]: the items x[i] === y[j] of a longest common subsequence, in order; null when it would be too big
	let start = 0;
	while ( start < x.length && start < y.length && x[start] === y[start] ) { start++ }
	let endX = x.length, endY = y.length;
	while ( endX > start && endY > start && x[endX - 1] === y[endY - 1] ) { endX--; endY-- }
	const pairs = [];
	for ( let i = 0; i < start; i++ ) { pairs.push([i, i]) }
	const n = endX - start, m = endY - start;
	if ( n && m ) {
		if ( n * m > mergeMaxCells ) { return null }
		// lengths[i][j]: of the longest common subsequence of x[start + i..] and y[start + j..]
		const lengths = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
		for ( let i = n - 1; i >= 0; i-- ) {
			for ( let j = m - 1; j >= 0; j-- ) {
				lengths[i][j] = x[start + i] === y[start + j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
			}
		}
		for ( let i = 0, j = 0; i < n && j < m; ) {
			if ( x[start + i] === y[start + j] ) { pairs.push([start + i, start + j]); i++; j++ }
			else if ( lengths[i + 1][j] >= lengths[i][j + 1] ) { i++ }
			else { j++ }
		}
	}
	for ( let k = 0; k < x.length - endX; k++ ) { pairs.push([endX + k, endY + k]) }
	return pairs;
}

function mergeSame(a, b){
	return a.length === b.length && a.every((item, i) => item === b[i]);
}

function diff3Merge(base, mine, theirs, resolve){
	// the merged list of strings, or null; resolve(baseChunk, mineChunk, theirsChunk) merges a part both changed (or null)
	const toMine = mergeLcsPairs(base, mine), toTheirs = mergeLcsPairs(base, theirs);
	if ( !toMine || !toTheirs ) { return null }
	const inMine = new Map(toMine), inTheirs = new Map(toTheirs);
	const out = [];
	let b = 0, m = 0, t = 0;
	const chunk = (endB, endM, endT) => {
		const cb = base.slice(b, endB), cm = mine.slice(m, endM), ct = theirs.slice(t, endT);
		if ( mergeSame(cm, cb) ) { out.push(...ct) }
		else if ( mergeSame(ct, cb) || mergeSame(cm, ct) ) { out.push(...cm) }
		else {
			const merged = resolve(cb, cm, ct);
			if ( merged === null ) { return false }
			out.push(...merged);
		}
		return true;
	};
	for ( let i = 0; i < base.length; i++ ) {
		// a part of the base both kept
		if ( !inMine.has(i) || !inTheirs.has(i) ) { continue }
		const im = inMine.get(i), it = inTheirs.get(i);
		if ( im < m || it < t ) { continue }
		if ( !chunk(i, im, it) ) { return null }
		out.push(base[i]);
		b = i + 1; m = im + 1; t = it + 1;
	}
	return chunk(base.length, mine.length, theirs.length) ? out : null;
}

function mergeAround(cb, cm, ct, mergeOne){
	// a part both changed: one by one when it has as many items everywhere, both insertions (theirs first), or one
	// side's change with the other's additions before or after it
	if ( !cb.length ) { return [...ct, ...cm.filter(item => !ct.includes(item))] }
	if ( cm.length === cb.length && ct.length === cb.length ) {
		const out = [];
		for ( let i = 0; i < cb.length; i++ ) {
			const merged = cm[i] === ct[i] ? cm[i] : cm[i] === cb[i] ? ct[i] : ct[i] === cb[i] ? cm[i] : mergeOne(cb[i], cm[i], ct[i]);
			if ( merged === null ) { return null }
			out.push(merged);
		}
		return out;
	}
	const startsWith = (list, part) => part.every((item, i) => list[i] === item);
	const endsWith = (list, part) => part.every((item, i) => list[list.length - part.length + i] === item);
	// one side changed the part in place, the other only added before or after it
	for ( const [changed, added] of [[cm, ct], [ct, cm]] ) {
		if ( changed.length !== cb.length || added.length <= cb.length ) { continue }
		if ( startsWith(added, cb) ) { return [...changed, ...added.slice(cb.length)] }
		if ( endsWith(added, cb) ) { return [...added.slice(0, added.length - cb.length), ...changed] }
	}
	return null;
}

// text
function htmlBlocks(html){
	// the top-level nodes, as HTML; text between them that is only white space is left out
	const template = document.createElement("template");
	template.innerHTML = html;
	const holder = document.createElement("div");
	const blocks = [];
	for ( const node of template.content.childNodes ) {
		if ( node.nodeType === Node.TEXT_NODE ) {
			if ( !node.data.trim() ) { continue }
			holder.replaceChildren(node.cloneNode());
			blocks.push(holder.innerHTML);
		} else if ( node.nodeType === Node.ELEMENT_NODE ) {
			blocks.push(node.outerHTML);
		}
	}
	return blocks;
}

const mergeTokenPattern = /<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<\s]+|\s+/g;
const mergeAttributePattern = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

function mergeTag(base, mine, theirs){
	// one tag changed on both sides: attribute by attribute, comments by their ids
	const parse = (tag) => {
		const match = tag.match(/^<([A-Za-z][A-Za-z0-9:-]*)([\s\S]*?)\/?>$/);
		if ( !match ) { return null }
		const attributes = new Map();
		for ( const [, name, ...values] of match[2].matchAll(mergeAttributePattern) ) { attributes.set(name.toLowerCase(), values.find(v => v !== undefined) ?? null) }
		return { name: match[1].toLowerCase(), attributes };
	};
	const b = parse(base), m = parse(mine), t = parse(theirs);
	if ( !b || !m || !t || m.name !== t.name || b.name !== m.name ) { return null }
	const names = [...new Set([...m.attributes.keys(), ...t.attributes.keys(), ...b.attributes.keys()])];
	const out = [];
	for ( const name of names ) {
		const vb = b.attributes.get(name), vm = m.attributes.get(name), vt = t.attributes.get(name);
		let value;
		if ( name === "data-comments" ) {
			value = mergeCommentsAttribute(vb, vm, vt);
		} else {
			value = vm === vt ? vm : vm === vb ? vt : vt === vb ? vm : vm;
		}
		if ( value === undefined ) { continue }
		out.push(value === null ? name : `${name}="${value}"`);
	}
	return `<${m.name}${out.map(a => " " + a).join("")}>`;
}

function parseCommentsAttribute(value){
	if ( value === undefined || value === null ) { return [] }
	try {
		const list = JSON.parse(unescapeHtmlAttribute(value));
		return Array.isArray(list) ? list.filter(c => c && typeof c === "object" && c.id) : [];
	} catch ( err ) { return [] }
}

function mergeCommentLists(base, mine, theirs){
	// every comment either side has (one removed on one side and kept on the other stays); resolved on one side is resolved
	const removed = new Set(base.map(c => c.id).filter(id => !mine.some(c => c.id === id) || !theirs.some(c => c.id === id)));
	const byId = new Map();
	for ( const comment of [...theirs, ...mine] ) {
		const other = byId.get(comment.id);
		byId.set(comment.id, other ? { ...other, resolved: Boolean(other.resolved || comment.resolved) } : comment);
	}
	// gone on one side and unchanged on the other: gone
	for ( const id of removed ) {
		const kept = mine.find(c => c.id === id) || theirs.find(c => c.id === id);
		const before = base.find(c => c.id === id);
		if ( kept && JSON.stringify(kept) === JSON.stringify(before) ) { byId.delete(id) }
	}
	return [...byId.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

function mergeCommentsAttribute(base, mine, theirs){
	const merged = mergeCommentLists(parseCommentsAttribute(base), parseCommentsAttribute(mine), parseCommentsAttribute(theirs));
	return merged.length ? escapeHtmlText(JSON.stringify(merged)) : undefined;
}

function mergeBlock(base, mine, theirs){
	// a block both changed: its words and tags
	const tokens = (html) => html.match(mergeTokenPattern) || [];
	const merged = diff3Merge(tokens(base), tokens(mine), tokens(theirs), (cb, cm, ct) => mergeAround(cb, cm, ct, (b, m, t) => {
		return b.startsWith("<") && m.startsWith("<") && t.startsWith("<") ? mergeTag(b, m, t) : null;
	}));
	return merged === null ? null : merged.join("");
}

function mergeTextDocument(base, mine, theirs){
	// the merged HTML, or null on a conflict
	if ( mine === theirs || theirs === base ) { return mine }
	if ( mine === base ) { return theirs }
	const merged = diff3Merge(htmlBlocks(base), htmlBlocks(mine), htmlBlocks(theirs), (cb, cm, ct) => mergeAround(cb, cm, ct, mergeBlock));
	return merged === null ? null : merged.join("");
}

// handwriting
function strokeMergeKey(stroke){
	const points = typeof stroke.p === "string" ? stroke.p : encodePoints(stroke.p); // handwriting.js
	return JSON.stringify([stroke.t, stroke.c, stroke.w, stroke.k ?? null, stroke.f ?? null, stroke.r ?? null, stroke.u ?? null, points]);
}

function mergeStrokes(base, mine, theirs){
	// as multisets: what one side added stays, what one side erased goes; theirs in their order, then mine's new ones
	const count = (list) => {
		const counts = new Map();
		for ( const stroke of list ) { const key = strokeMergeKey(stroke); counts.set(key, (counts.get(key) || 0) + 1) }
		return counts;
	};
	const cb = count(base), cm = count(mine), ct = count(theirs);
	const left = new Map();
	for ( const key of new Set([...cm.keys(), ...ct.keys()]) ) { left.set(key, Math.max(0, (cm.get(key) || 0) + (ct.get(key) || 0) - (cb.get(key) || 0))) }
	// this device's own objects where it has them
	const mineByKey = new Map();
	for ( const stroke of mine ) {
		const key = strokeMergeKey(stroke);
		if ( !mineByKey.has(key) ) { mineByKey.set(key, []) }
		mineByKey.get(key).push(stroke);
	}
	const out = [];
	const take = (stroke, key) => {
		if ( !(left.get(key) > 0) ) { return }
		left.set(key, left.get(key) - 1);
		out.push(mineByKey.get(key)?.shift() ?? stroke);
	};
	for ( const stroke of theirs ) { take(stroke, strokeMergeKey(stroke)) }
	for ( const stroke of mine ) {
		const key = strokeMergeKey(stroke);
		if ( mineByKey.get(key)?.includes(stroke) ) { take(stroke, key) }
	}
	return out;
}

function mergeValue(base, mine, theirs){
	const b = JSON.stringify(base ?? null), m = JSON.stringify(mine ?? null), t = JSON.stringify(theirs ?? null);
	return m === b ? theirs : t === b ? mine : mine;
}

function mergeHandwritingDocument(base, mine, theirs){
	// {paper, pages}: the pages of mine are its own objects, the result's pages are plain ({id, name, strokes, lock, comments})
	const ids = (doc) => doc.pages.map(p => p.id);
	const byId = (doc) => new Map(doc.pages.map(p => [p.id, p]));
	const pb = byId(base), pm = byId(mine), pt = byId(theirs);
	const changed = (page, before) => JSON.stringify([page.name || "", page.lock || "", page.comments || [], page.strokes.map(strokeMergeKey)])
		!== JSON.stringify([before.name || "", before.lock || "", before.comments || [], before.strokes.map(strokeMergeKey)]);
	const kept = (id) => {
		const b = pb.get(id), m = pm.get(id), t = pt.get(id);
		if ( m && t ) { return true }
		if ( !b ) { return Boolean(m || t) } // added on one side
		// deleted on one side: gone, unless the other changed it
		return m ? changed(m, b) : t ? changed(t, b) : false;
	};
	let order = diff3Merge(ids(base), ids(mine), ids(theirs), (cb, cm, ct) => [...ct, ...cm.filter(id => !ct.includes(id))]) || ids(theirs);
	for ( const id of [...ids(theirs), ...ids(mine)] ) { if ( !order.includes(id) ) { order.push(id) } }
	order = [...new Set(order)].filter(kept);
	const empty = { strokes: [] };
	const pages = order.map((id) => {
		const b = pb.get(id) || empty, m = pm.get(id) || b, t = pt.get(id) || b;
		const comments = mergeCommentLists(b.comments || [], m.comments || [], t.comments || []);
		const page = { id, name: mergeValue(b.name || "", m.name || "", t.name || ""), strokes: mergeStrokes(b.strokes, m.strokes, t.strokes) };
		const lock = mergeValue(b.lock || "", m.lock || "", t.lock || "");
		if ( lock ) { page.lock = lock }
		if ( comments.length ) { page.comments = comments }
		return page;
	});
	return { paper: mergeValue(base.paper, mine.paper, theirs.paper), pages };
}

function mergeDocumentMeta(base, mine, theirs){
	const merged = {};
	for ( const key of new Set([...Object.keys(mine), ...Object.keys(theirs), ...Object.keys(base)]) ) {
		const value = mergeValue(base[key], mine[key], theirs[key]);
		if ( value !== undefined && value !== null ) { merged[key] = value }
	}
	return merged;
}
