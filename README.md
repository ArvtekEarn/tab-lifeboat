# Tab Lifeboat

- **OneTab Rescue** (`rescue/`): get lost OneTab tabs back from the browser's files, in the browser, nothing uploaded.
  Reads OneTab 1.x and 2.x data (LevelDB, chrome.storage, IndexedDB on LevelDB or SQLite).
- **Tab Lifeboat** (`extension/`): one-click tab saver that also keeps a backup file in `Downloads/TabLifeboat`.

Build: `./build.sh` (copies `lib/` into both, zips the extension to `dist/`).
Tests: `node --test tests/` and `python3 tests/e2e.py` (full Chromium needed: `playwright install chromium`).

MIT licence. Not affiliated with OneTab.
