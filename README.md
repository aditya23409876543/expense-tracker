# Expense Tracker (split files)

This workspace contains a simple expense tracker UI. I split the previous single `index.html` into separate files:

- `index.html` — the HTML shell and Tailwind CDN link
- `styles.css` — small custom CSS
- `db.js` — Firebase initialization helper and re-exports for Firestore/Auth helpers
- `app.js` — main application logic (imports from `db.js`)

Quick run (recommended):

1. Start a simple static file server from the project folder. Using PowerShell with Python installed:

```powershell
# serve on port 8000
python -m http.server 8000
```

2. Open http://localhost:8000 in your browser.

Notes:
- The app expects the hosting environment to provide `__firebase_config` and `__app_id` (these were referenced in the original file). If you don't have server-side injection, open `app.js` and replace the lines that parse `__firebase_config` / `__app_id` with concrete values.
- The project still uses Firestore (via CDN imports). If you want a purely local DB instead (IndexedDB/localStorage or a server-side SQLite), tell me and I can swap it out.
