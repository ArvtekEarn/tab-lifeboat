# Tab Lifeboat (Lab #24): OneTab Rescue page + tab saver with a backup file

## Why this variant (4 Dec 2026)
- OneTab (2M+ Chrome, 500k+ Edge) and Session Buddy (1M) lose lists after crashes, browser resets, cleaner apps,
  updates. OneTab's own answer on AMO reviews: profile corruption, "nothing we can do". Store ratings: OneTab 3.8, Session Buddy 3.3.
- "Never lose tabs + local backup file" savers already exist and nobody uses them: TabBunker (Sep 2026, 1 Firefox
  user, 0 GitHub stars), TabArk x2, Tab Harbor x3, Tabharbor: all 0-5 ratings. A plain clone would drown.
- The edge: **people who just lost their tabs search for a fix.** Existing rescue tools are CLIs (ldbdump gist,
  LevelDbOneTab, backupOneTab) for OneTab 1.x LevelDB. OneTab's own recovery page only covers Chrome ≤137.
  **OneTab 2.x (MV3, 2025+) moved the list to IndexedDB, and Chrome 156 stores IndexedDB in SQLite**: no tool reads
  that. Our page does, in the browser, nothing uploaded. Then it points to the saver.

## v1 (built)
1. `rescue/`: static page. Drop OneTab's folders → tabs back as OneTab import text / .txt / clickable HTML.
   Reads: LevelDB tables (snappy) + logs, chrome.storage `state` (1.x, and `stateMigratedToIDB` kept by 2.x),
   old Local Storage, OneTab 2.x IndexedDB items (V8-serialized) in SQLite DB/WAL or LevelDB. Union of every version found.
2. `extension/`: MV3 Chrome extension. Toolbar click saves the window's tabs (OneTab-style) and closes them; right-click
   "keep open"; list page (search, rename, lock, open all/one, delete → 30-day trash, import OneTab text or our JSON,
   export OneTab text); **backup file** `Downloads/TabLifeboat/tablifeboat-latest.json` + one dated copy per day,
   written 30 s after each change and daily, download bar hidden, download list cleaned; autosave of open windows
   every 10 min (last 6) in case of a crash. No account, no network, no analytics.
3. Shared code in `lib/` (copied by `build.sh`).

## Out of v1
Firefox (rescue for Firefox IndexedDB; the extension needs an MV3 `scripts` background), cloud sync, paid tier,
pruning old dated backups (the downloads API can only remove files it still tracks), Session Buddy import.

## Money
Honest: ~€0 direct. A free tool; the page can carry a "buy me a coffee" later. Value = a cheap bet with a search
channel of its own. Cost: €0 hosting (Netlify), Chrome Web Store $5 one-off (his account).

## Tests
- `node --test tests/`: 8 tests. Fixtures are real browser files: `chrome-storage/` (Chromium 156 LevelDB after a
  simulated loss: newest state empty, 2,100 tabs back from older versions); `onetab-v2-sqlite/` (the real OneTab 2.24
  after importing 100 tabs through its own Import page, Chromium 156 SQLite IndexedDB).
- `tests/e2e.py` (full Chromium, `PLAYWRIGHT_BROWSERS_PATH`): save window, tabs closed, backup files on disk and
  overwritten (no "(1)" copies), storage wiped then restored from the file, open/delete/trash/import, autosave,
  rescue page on both fixtures.
- Not tested: a real user's OneTab after a real loss; Windows/macOS paths; Edge; OneTab 2.x data after SQLite
  checkpoint/vacuum (old rows may be gone then).

## Launch steps (need his yes)
1. Rescue page on Netlify (`request_deploy`), free.
2. Chrome Web Store: developer account ($5 one-off) under ArvtekEarn; upload `dist/tab-lifeboat.zip`, screenshots,
   privacy: "no data collected". Edge Add-ons: free, same zip.
3. Where users look: answer threads "OneTab lost tabs" (AMO reviews, Reddit r/chrome, Mozilla/Chrome support forums)
   with the page link: that is posting, so his call.

## Kill rule
By 15 Mar 2027: <300 rescue page visits/month and <50 extension users → stop promoting, leave it up.
