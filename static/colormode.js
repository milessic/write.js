// Light mode override (Settings > Theme): "auto" follows the device's light/dark mode, "light" / "dark" force one.
// The themes (and styles.css) switch with @media (prefers-color-scheme: ...) rules, so a forced mode that differs from
// the device's swaps "dark" and "light" in those rules' queries: the rules for the other mode then apply. Loaded in
// <head> after the stylesheets (a script waits for them), so the page is never painted in the device's mode first.
// This device only.
const colorModeKey = "__colorMode__";
const colorModes = ["auto", "light", "dark"];

const WriteColorMode = (() => {
	const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)");
	const originalMedia = new WeakMap(); // CSSMediaRule: its media text as the stylesheet has it

	function get(){
		const mode = localStorage.getItem(colorModeKey);
		return colorModes.includes(mode) ? mode : "auto";
	}

	// whether the rules for the other mode have to apply
	function swapped(){
		const mode = get();
		return mode !== "auto" && (mode === "dark") !== Boolean(systemDark?.matches);
	}

	function swapSchemes(text){
		return text.replace(/(prefers-color-scheme\s*:\s*)(dark|light)/gi, (_, feature, scheme) => feature + (scheme.toLowerCase() === "dark" ? "light" : "dark"));
	}

	function rewriteRules(rules, swap){
		for ( const rule of rules ) {
			if ( rule instanceof CSSImportRule ) {
				let imported = null;
				try { imported = rule.styleSheet?.cssRules } catch ( err ) {}
				if ( imported ) { rewriteRules(imported, swap) }
				continue
			}
			if ( rule instanceof CSSMediaRule ) {
				if ( !originalMedia.has(rule) ) { originalMedia.set(rule, rule.media.mediaText) }
				const original = originalMedia.get(rule);
				if ( /prefers-color-scheme/i.test(original) ) {
					const text = swap ? swapSchemes(original) : original;
					if ( rule.media.mediaText !== text ) { rule.media.mediaText = text }
				}
			}
			// nested rules (@media in @media, @supports, CSS nesting)
			if ( rule.cssRules?.length ) { rewriteRules(rule.cssRules, swap) }
		}
	}

	function apply(){
		const mode = get();
		document.documentElement.dataset.colorMode = mode;
		const swap = swapped();
		for ( const sheet of document.styleSheets ) {
			let rules = null;
			// a cross-origin sheet without CORS (Google Fonts) can't be read: it has no color scheme rules anyway
			try { rules = sheet.cssRules } catch ( err ) {}
			if ( rules ) { rewriteRules(rules, swap) }
		}
	}

	function set(mode){
		localStorage.setItem(colorModeKey, colorModes.includes(mode) ? mode : "auto");
		apply();
	}

	// a stylesheet loaded later (another theme from the picker, its fallback) gets the same treatment
	document.addEventListener("load", (e) => { if ( e.target instanceof HTMLLinkElement && e.target.rel === "stylesheet" ) { apply() } }, true);
	document.addEventListener("milessic:themechange", apply);
	systemDark?.addEventListener?.("change", apply);
	apply();

	return { get, set, apply, isDark: () => get() === "auto" ? Boolean(systemDark?.matches) : get() === "dark" };
})();
