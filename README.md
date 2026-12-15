# Write.JS
A rich-text notebook in the browser: documents in folders, tabs and split editors, vi keybindings, checklists, tables, comments, scripts and scheduled scripts (cron), offline use and cloud sync for logged in users.
The backend is [FastAPI](https://fastapi.tiangolo.com/) with authorization and localizations.

### Table of contents
1. Features
2. About Project
3. Environment Setup
4. Testing

# Features
## Workspace
- **File Explorer**: a tree of documents and folders (sub-folders nest up to a set depth). It can be docked left, right, top or bottom by drag-and-drop or from its right-click menu, and resized
- folders can get a **color**, which also tints their sub-folders and the tabs of their documents
- a folder can be **hidden in search** (its menu): its documents and those of its sub-folders don't show in the document search tray and vi's `:e`
- several documents can be selected with Ctrl/Cmd+click and Shift+click, then opened, moved, dragged or deleted together
- **Duplicate** a document (tree or tab menu) as `name (copy)`, unsaved edits included
- double click a document to **reveal it in the tree**
- **Tabs** for opened documents, docked on the top or the bottom; the tab tooltip shows the document's path
- **Split view**: up to 4 editor panes
- every document remembers its **scroll position and caret**, across visits once saved
- **Open in New Window**: a document in a browser tab of its own (always in focus mode, with its own table of contents, search and export menu)
- **Focus mode**: only the text and the word count, for the focused document or for every opened tab
- **Document title**: a document can show its name as a title above the text (line 0); editing it renames the document
- **Document metadata** (a document's menu): a compact widget for its title and scripts switches, its **Owner** and **Authors**, and its id; several documents selected in the tree are changed together. A logged in user saving a document becomes its owner when it has none, and one of its authors
- layout, opened tabs and split editors are kept as preferences

## Editor
- formatting toolbar: text, Heading 1-4, horizontal rule, inline code, code block, table, link, soft return, tab; docked above, below, left or right of the editors by dragging its grip, or from its right-click menu
- **Open hyperlinks** (Settings > Editor): *In Write.JS* (default) leaves links as they are; *In system browser* makes `https://` links of the installed app (Add to Dock, Install) open in the main browser
- **Auto detect** (Settings > Auto detect): Markdown typed into the editor turns into formatting
  - line start: `* ` bullets, `1. ` numbers, `- [ ]` / `- [x]` checklist items, `---` rule, `#`-`####` headings
  - inline: `**bold**`, `*italic*` / `_italic_`, `__underline__`, `` `code` ``
  - ` ``` ` + Enter opens and closes a code block
  - each rule can be turned off; Ctrl/Cmd+Z reverts a conversion
- **Line numbers** (Settings > Editor or vi `:lines`): click a number to select its line, Shift+click or drag to select a range
- **Search in Document** (Ctrl/Cmd+F): live highlighting, Enter / Shift+Enter to go through matches, case sensitivity toggle; opens collapsed sections that hold a match
- **Copy button** on code blocks
- spell check and autosave can be turned on and off
- word counter

## Checklists and lists
- checklist items are items of bulleted lists, so a list can mix bullets and checkboxes; click the box or press Ctrl/Cmd+Enter to toggle
- Tab / Shift+Tab nests and un-nests items
- a parent item can be **checked automatically** when all its nested items are (Settings > Lists)
- copying checklist items gives Markdown (`- [ ] a`, `- [x] a`); pasting Markdown checklists or text lines into a list makes items
- Cmd+Ctrl+Up/Down (or k/j) moves items up and down

## Folding
- **headings** collapse the lines under them, up to the next heading of the same or higher level
- **lists** (bulleted, numbered, checklists) collapse their nested items
- both can be turned off in Settings > Headings / Lists
- Settings > Save folding state decides whether folds are saved in the document and whether Contents folds are kept on this device

## Table of Contents
- the headings of the focused document; a click scrolls to a heading and the heading being read is marked
- shown as a tab next to the tree, as its own panel (left, right, top, bottom) or split with the tree; moved by drag-and-drop
- heading levels to list are picked in Settings; top-level checklist items can be listed too
- entries can be folded independently of the document; keyboard navigation with arrows or j/k, Enter, Esc, left/right

## Tables
- insert from the toolbar (columns, rows, header row), edit from a cell's right-click menu (add/remove rows and columns, remove the table)
- Tab / Shift+Tab moves between cells, Tab in the last cell adds a row
- spreadsheet-like cell selection (drag, Shift+click, Shift+arrows, Ctrl/Cmd+click)
- copying cells gives Markdown or HTML text (Settings > Tables); HTML and Markdown tables can be pasted
- rows can be moved with Cmd+Ctrl+Up/Down

## Images
- logged in users add images (PNG, JPEG, GIF, WebP, up to 10 MB): the toolbar's **Image**, or an image pasted or dropped onto the document; the image is kept on the server, the document keeps only its address
- in a text document an image is a **line of its own**: under the caret's line (in its place when the line is empty), the caret goes to the line under it; Ctrl/Cmd+Z takes it away
- in a handwriting document it is a **picture on the page**, under the ink: placed where it was pasted or dropped, else in the middle of the page in view, made smaller to fit it, and selected
  - a selection tool selects it (a click on it, or a rectangle or a lasso around it): a drag inside **moves** it, its corners' handles **resize** it (in its proportions, Shift: freely), Delete **deletes** it; all undoable, copied and pasted like strokes
  - the eraser leaves images, it erases only what is drawn over them
- Markdown and HTML exports point to the server's images by their full address; once shown, an image is kept for offline use (`static/sw.js`)

## Handwriting
- the **circle of tools** (colors, tools, widths, Cut / Copy / Paste) opens with the right button, or by holding a pen (or a drawing finger) still on the canvas for 1.4 seconds
- **Cut, Copy and Paste** (Ctrl/Cmd+X, C, V, the toolbar and the circle) go through the system clipboard: strokes copied in one tab or window of Write.JS paste in another, and an image in the clipboard is pasted as a picture (logged in). **Paste** is always on the toolbar and in the circle; where the browser doesn't let the app read the clipboard, it pastes what was last copied in the window

## Links between documents
- every document has a hidden unique id, so **Insert Link > Write.JS doc** keeps working after the target is renamed or moved
- a click opens the linked document, Ctrl/middle click opens it in a new browser tab
- internal links are removed from exports

## Comments
- hover a line and click the `+` on its right to comment it
- a line with comments gets an icon in the margin: red while any comment is unresolved, green when all are resolved
- comments are saved and synced with the document

## Sharing
- logged in, a document or a folder is shared with other users (by username or email) from its menu (*Share...*, *Share folder...*) as an **Author** (edits, locks sections, shares it further), a **Commenter** (adds comments) or a **Viewer** (reads); the owner and authors change roles and stop sharing, anyone can *Remove from Shared* what was shared with them
- what is shared with the user is in the **🌐Shared** folder at the top of the tree: the shared folders with their sub-folders, then the documents shared one by one. A shared document has a blue **s** before its name, for the people it is shared with and for its owner; hovering it shows its **Owner**
- **live**: the server tells the moment a shared document changes (`/api/shares/events`, server-sent events); it is fetched and merged into the open editor, the caret stays. What is typed is saved and sent a moment later, autosave or not. Changes in different places merge (lines, then words, comments by their ids; handwriting by pages and strokes); both changing the same words opens the conflict resolver
- **locked sections**: an author locks a heading's section (Contents' menu of the heading, or the tab's menu for the caret's section): only they change it, heading included, the others still comment it. In a handwriting document a page is locked (the Pages' menu); pages get comments too
- **offline** (or while the server can't be reached) shared documents are read-only
- password protected documents stay protected: they are shared encrypted, opening one needs its password
- Export keeps links to shared documents, as links to the app (`?doc={id}`); links to the others are removed as before
- the server keeps to the roles: viewers can't write, a commenter's change may only add (or resolve their own) comments, a locked section changes only by its locker (`utils/docs/shared_content.py`; a password protected document is encrypted, so for it this is the app's job)
- shared documents are kept on the device for reading offline, never as the user's own (not in the notebook, a backup or the cloud); logging out removes them

## Scripting
- a document with scripts enabled (document menu) gets a **Script** button in the toolbar
- the Script wizard adds a script button to the text: display name, border and JavaScript code (async, `await` works)
- the code gets `scope` (its own variables), `editor` (the document's element) and helper functions from `static/scriptapi.js`; the wizard's help lists them
- a right click on a line's `+` gives it an element id for scripts to use
- script changes can be undone/redone (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y, vi `u` / `Ctrl+r`)
- scripts can't use `localStorage` / `sessionStorage`, nor reach the page around their document; this is a guard, not a sandbox
- the Script wizard belongs to its document's tab: hidden while another tab is shown, back where it was with its tab
- scripts are left out of exports
- notebook level functions work on the whole notebook, e.g. `duplicateDocument({directory: "Daily", index: -1})` duplicates the last document (by name) of the folder `Daily`
  - `directory`: a folder's path (`Work/Daily`, a folder's path is its id) or name, `""` for documents outside of folders, `null` for all
  - `doc`: a document's name or id, `index`: `0, 1, 2, ...` or `-1` (last), `-2` (second last), ...; fails when nothing or several documents match
- `secret("NAME", defaultValue=null)` reads a script secret (Settings > **Script secrets**), throws when there is none and no default; a secret is local (this browser only) or synced (logged in: kept with the account, `/api/secrets`, on every device); a local secret can be made synced but not back, its value can be changed and it can be deleted
- `await get(url, headers={})` and `await post(url, payload={}, headers={})` send HTTP requests and return `{status, msg}`, `msg` being the response's body (parsed for JSON, else text); a `post` object payload is sent as JSON; the other server has to allow CORS
- `getAllCheckboxes(checked=false)` lists the unchecked checkboxes (`true` the checked ones, `null` all) as a tree, `[{name, level, checked, children, element}]`, `level` 0 for items of lists that aren't nested
- `createNotification(text, type, timeout, timestamp=false)`: with `timestamp` the heading gets the time, `HH:MM:SS dd-mm-YYYY`; the text can have new lines (`\n`), `**bold**`, `*italic*` and `[text](link)` links, a link being a url or a document's id
- a script's `document` (and `window.document`) is its own document: `querySelector`, `getElementById` and the like only find what is in it, the rest of the app isn't reachable from it

## Notebook Cron
- turned on in Settings > Notebook cron; off, nothing is fetched or run, and the jobs stay as they are
- logged in, syncs before each run; sync errors stop the job. Settings > **Run cron regardless conflicts** defaults to **No**, stopping jobs when conflicts need review; **Yes** allows running with conflicts.
- menu > **Notebook Cron** lists the jobs, add/remove them, each with: document, script (the display name of a script button in it), cron, executor (*Set this browser*), *Run*, next execution and *Enabled*; below them the log of the last 100 runs
- a job runs only in its executor browser, while the app is open there (one tab runs them); the document doesn't have to be opened, what the script changes is saved with it
- cron: `minute hour day month weekday`, with `*`, numbers, ranges `1-5`, lists `1,3` and steps `*/15`
- `_` runs once in the period if not yet executed, whenever the app is open: `_ * * * *` every hour, `_ _ * * *` every day, `_ _ * * 2` on Tuesdays (whether the app is opened at 7 or at 11), `_ _ _ * *` every month
- a job that should have run while the app was closed gets a `!` until it runs again, and the executor shows one notification *You have missed some cron jobs* that opens the jobs
- logged in, the jobs and the log are kept in the cloud (tables `notebook_crons`, `notebook_cron_log`), otherwise in the browser

## Vi mode
Settings > Vi mode turns on vi keybindings modeled on Neovim / VSCodeVim:
- NORMAL, INSERT, VISUAL, V-LINE and REPLACE modes, with the mode shown top right
- motions (`h j k l w b e 0 ^ $ gg G { } % f t ; ,` ...), `]m` / `[m` to jump between headings of the same level, `]]m` / `[[m` through every heading, counts, operators (`d c y > <`), `dc` deletes a list item with its nested items, `.` repeat, `/` `?` `n` `N` `*` `#` search
- scrolled with the wheel or the scrollbar, the cursor stays in sight; `G` / `gg` scroll to the very end / start
- command line history: Up / Down go through the previous commands and searches (the ones starting with what is typed), Settings > Vi mode > Command history keeps 0-9999 of them
- word-wrap navigation (j/k follow wrapped lines), can be turned off
- panels: `Ctrl+w` to move between split editors and the tree, `gt` / `gT` for tabs
- ex commands: `:w`, `:wa`, `:q`, `:qa`, `:wq`, `:e`, `:sp` / `:vs`, `:tree`, `:toc`, `:table`, `:script`, `:focus`, `:lines`, `:noh`, `:help`, `:{range}d` / `:{range}y`, `:12` to go to a line; commands are completed after one character
- the File Explorer and the Script wizard's code editor work with vi too
- optional Esc button on mobiles

## Import and export
- import HTML or Markdown documents, insert or append HTML / Markdown into a document
- export as Markdown, copy as Markdown, export as HTML or PDF
- export / import the whole notebook to a file (pako-compressed)

## Mobile
- the tree and the Table of Contents are a drawer, which can be pinned and resized; the contents can split the drawer with the documents (the contents tab's menu or Settings)
- tap and hold for context menus, touch friendly checklists

## Offline and storage
- documents are stored in `localStorage`; the app can be installed (PWA) and used offline (service worker, `static/sw.js`)
- usage monitor and storage consent

## Themes
- styling comes from [milessic-themes](http://mbs.local:9312/) when ``MILESSIC-THEMES`` is set, otherwise the bundled Write.js theme (`static/themes/writejs.css`) is used

# About project
## Project Structure
```
.
├── routers
├── scripts
├── static          (the web app: index.html, script.js, workspace.js, vi.js, ... one file per feature)
│   ├── legal
│   └── themes
├── templates/
│   └── mailing
├── tests
│   └── e2e
└── utils/
    ├── auth
    ├── db
    ├── docs
    ├── localizations
    ├── mailing
    ├── templates
    └── zlib_util
```

## Authorization
- project uses jwt access tokens + refresh tokens that are also stored in Database


## Notebooks and cloud sync
- every user has a ``Default`` notebook (``routers/notebooks.py``, tables ``user_notebooks`` and ``notebook_documents``); it is not shown in the UI yet
- each document is its own row, known by the uuid the client keeps in it, with its name, its pako-compressed content and a version; deleted documents stay as tombstones
- the folders and the settings are the notebook's ``meta``, versioned the same way
- every write carries the version the client last saw, a stale one gets ``409`` and the client shows the conflict resolver
- the client (``static/cloudsync.js``) auto-syncs 5 s after the last save, at most once a minute; *Settings > Cloud sync* shows each document's status and has *Resync*
- a notebook stored as a whole before (``/api/notebooks/notebook``) is moved to documents by the first device that syncs
- the Notebook Cron jobs and their log are kept apart, in ``notebook_crons`` and ``notebook_cron_log`` (``/api/notebooks/{id}/crons``), they don't sync with the documents


## Sharing (server)
- ``routers/shares.py`` (``/api/shares``), table ``document_shares``: a document (its uuid) or a folder (its path in the owner's meta) of a notebook, shared with a user with a role; a folder share covers its sub-folders, as the owner's synced folders have them
- a shared document stays in the owner's notebook: writes go to it against its version (``409`` on a stale one) and are checked against the writer's role (``403``)
- ``/api/shares/events`` streams the user's manifest (what is shared with them and by them, with versions) whenever it may have changed; the stream ends every 25 seconds (a server restart waits for open streams) and the browser opens it again

## Images (server)
- ``routers/images.py`` (``/api/images``), table ``user_images``: ``POST`` uploads an image (logged in, ``multipart/form-data``, field ``file``), its type is read from its first bytes (no SVG); up to 10 MB an image, 500 MB an account
- ``GET /api/images/{id}`` serves it without logging in: the id is a random uuid, known only to who has the document (the users it is shared with, an export); cached as immutable
- the files are on disk, in ``IMAGES_DIR`` (``.env``, default ``user_images/``); an image taken out of a document stays (an undo, a copy or another document may still use it), a deleted account takes its images with it


## Localizations
- Translation files are stored as ``json`` files under ``utils/localizations/translations/``
- to create new empty translation file, run ``utils/localizations/generate_new_translation_file.py``
- to test your translation configuration, run test ``tests/test_localizations.py``
- no need to reload server after update on existing ``json`` file, there is an observer that reloads translations when it detects changes in ``*.json`` files under translations directory


# Environment setup
1. install python3
2. create venv
3. install ``requirements.txt``
4. create ``.env`` file:
```
HOST= host, e.g. localhost:8000

SECRET_KEY= secure secret
ALGORITHM=HS256 or any other
ACCESS_TOKEN_EXPIRES_MINUTES=30
REFRESH_TOKEN_EXPIRES_MINUTES=1200

FORGOTTEN_PASSWORD_EXPIRES_MINUTES=60
MAX_LOGIN_ATTEMPTS=5

MAILING_ACCOUNT_EMAIL= your-smtp@mail.com
MAILING_ACCOUNT_PASSWORD= pasword to mail that will be used for SMTP
MAILING_SMTP_SERVER= smtp server
MAILING_SMTP_PORT= smtp port
MAILING_SMTP_TIMEOUT= smtp timeout

SWAGGER_URL=/docs or comment to disable
REDOC_URL=/redoc or comment to disable
OPENAPI_URL=/openapi.json or comment to disable

PASSWORD_MIN_LEN=7
PASSWORD_MAX_LEN=32

MILESSIC-THEMES= milessic-themes server url, e.g. http://mbs.local:9312/ (optional, falls back to the bundled Write.js theme)

IMAGES_DIR= where uploaded images are kept (optional, default user_images/ in the project)
```
5. run as uvicorn ``python3 -m uvicorn main:app --reload --host 0.0.0.0 --port 8990``, you can change host or port for your needs


# Testing
### Unit tests
You can run tests with [pytest](https://docs.pytest.org/en/stable/) - ``python3 -m pytest -v``

### Browser tests
``tests/e2e`` drive the app in Chromium with [Playwright](https://playwright.dev/python/) (vi mode), they start the server themselves:
```
pip install -r requirements-dev.txt && playwright install chromium
python3 -m pytest tests/e2e -v
```

### Web app
The Write.JS app (with register/login/logout) is served on the ``/`` endpoint. Just go to ``http://localhost:8990`` after following steps described under __Environment setup__ and you will be able to test all functionalities.

### Swagger
There is also the ``Swagger`` interface located under ``/docs`` endpoint

### CLI register/login
To test the login/register/token functionalities you can do it via web application, accessible from ``localhost:port`` leveraging browser authentication functionality (via auth cookie) or via REST calls, you can use scripts placed under ``./scripts/`` directory, e.g. ``./scripts/register_user_via_rest.py/`` that use ``requests`` library (which is not included in ``requirements.txt`` file.

