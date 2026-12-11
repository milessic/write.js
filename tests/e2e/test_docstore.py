import pytest

# documents live in IndexedDB (docstore.js), read into memory when the page loads; settings stay in localStorage


@pytest.fixture
def context(browser):
	context = browser.new_context(viewport={"width": 1400, "height": 900})
	yield context
	context.close()


def open_page(context, server):
	page = context.new_page()
	page.errors = []
	page.on("pageerror", lambda e: page.errors.append(str(e)))
	page.goto(server)
	page.wait_for_function("window.docStoreScriptsRan")
	return page


def idb_docs(page):
	# what IndexedDB holds, read directly
	return page.evaluate("""() => new Promise((resolve, reject) => {
		const open = indexedDB.open('writejs');
		open.onsuccess = () => {
			const store = open.result.transaction('docs').objectStore('docs');
			const keys = store.getAllKeys(), values = store.getAll();
			values.onsuccess = () => { resolve(Object.fromEntries(keys.result.map((k, i) => [k, values.result[i]]))); open.result.close() };
			values.onerror = () => reject(values.error);
		};
		open.onerror = () => reject(open.error);
	})""")


def wait_written(page, name, html):
	page.wait_for_function("""([name, html]) => new Promise(resolve => {
		const open = indexedDB.open('writejs');
		open.onsuccess = () => {
			const get = open.result.transaction('docs').objectStore('docs').get(name);
			get.onsuccess = () => { resolve(get.result === html); open.result.close() };
		};
	})""", arg=[name, html])


def seeded(context, server):
	# a browser with documents in localStorage, as before IndexedDB
	page = open_page(context, server)
	page.evaluate("""() => {
		localStorage.clear();
		localStorage.setItem('__userConsent__', '1');
		localStorage.setItem('__autosave__', '0');
		storageSet('__doc__alpha', '<div>alpha text</div>');
		storageSet('__doc__beta', '<div>beta text</div>');
		localStorage.setItem('__lastOpened__', 'alpha');
	}""")
	page.reload()
	page.wait_for_function("window.docStoreScriptsRan && getActiveTab()?.name === 'alpha'")
	return page


def test_localstorage_documents_move_to_indexeddb(context, server):
	page = seeded(context, server)
	assert sorted(page.evaluate("docNames()")) == ["alpha", "beta"]
	assert "alpha text" in page.inner_text("#editor")
	docs = idb_docs(page)
	assert set(docs) >= {"alpha", "beta"} and "beta text" in docs["beta"]
	# gone from localStorage, the settings stay
	# (once the writes made on load, the documents' ids, are in IndexedDB the journal is empty)
	page.wait_for_function("Object.keys(localStorage).filter(k => k.startsWith('__doc__') || k.startsWith('__docRemoved__')).length === 0")
	assert page.evaluate("localStorage.getItem('__lastOpened__')") == "alpha"
	assert page.errors == []


def test_saved_documents_survive_a_reload(context, server):
	page = seeded(context, server)
	page.click("#editor")
	page.keyboard.press("End")
	page.keyboard.type(" more")
	page.click("#save-btn")
	saved = page.evaluate("docGet('alpha')")
	assert "more" in saved
	wait_written(page, "alpha", saved)
	page.reload()
	page.wait_for_function("window.docStoreScriptsRan && getActiveTab()?.name === 'alpha'")
	assert "alpha text more" in page.inner_text("#editor")
	assert page.errors == []


def test_other_tabs_hear_of_changes(context, server):
	first = seeded(context, server)
	second = open_page(context, server)
	second.wait_for_function("getActiveTab()?.name === 'alpha'")
	first.evaluate("docSet('gamma', '<div>from the first tab</div>')")
	second.wait_for_function("docGet('gamma') === '<div>from the first tab</div>'")
	second.wait_for_function("getDocumentNamesFromLocalStorage().includes('gamma')")
	first.evaluate("docRemove('gamma')")
	second.wait_for_function("docGet('gamma') === null")
	assert first.errors == [] and second.errors == []


def test_backup_has_the_documents_and_clear_removes_them(context, server):
	page = seeded(context, server)
	items = page.evaluate("getAllLocalStorageItems()")
	assert items["__doc__beta"].endswith("<div>beta text</div>")
	assert items["__lastOpened__"] == "alpha"
	# a backup brings them back
	backup = page.evaluate("JSON.stringify(getAllLocalStorageItems())")
	page.evaluate("purgeLocalStorage(false)")
	assert page.evaluate("docNames()") == []
	page.wait_for_function("""() => new Promise(resolve => {
		const open = indexedDB.open('writejs');
		open.onsuccess = () => { const c = open.result.transaction('docs').objectStore('docs').count(); c.onsuccess = () => { resolve(c.result === 0); open.result.close() } };
	})""")
	page.evaluate("localStorage.setItem('__userConsent__', '1')")
	page.evaluate("(json) => loadDataFromLocalStorageJson(json, false, false)", backup)
	restored = page.evaluate("docGet('beta')")
	assert restored.endswith("<div>beta text</div>")
	wait_written(page, "beta", restored)


def test_late_load_listeners_still_run(context, server):
	# a script that ran after the window's load still gets its load listener called (runAppScripts)
	page = open_page(context, server)
	assert page.evaluate("document.readyState") == "complete"
	assert page.evaluate("typeof openDocumentFromQuery") == "function"
	assert page.evaluate("document.querySelectorAll('script[type=\"text/after-docstore\"]').length") == 0


def test_a_write_the_page_did_not_live_to_finish_is_kept(context, server):
	# saved, then reloaded at once: the journal in localStorage brings what IndexedDB may not have got
	page = seeded(context, server)
	page.evaluate("""() => {
		for ( let i = 0; i < 40; i++ ) { docSet('quick ' + i, '<div>quick ' + i + '</div>') }
		docRemove('beta');
	}""")
	page.reload()
	page.wait_for_function("window.docStoreScriptsRan")
	names = page.evaluate("docNames()")
	assert all(f"quick {i}" in names for i in range(40))
	assert "beta" not in names
	page.wait_for_function("Object.keys(localStorage).filter(k => k.startsWith('__doc__') || k.startsWith('__docRemoved__')).length === 0")
	assert "beta" not in idb_docs(page)
	assert page.errors == []
