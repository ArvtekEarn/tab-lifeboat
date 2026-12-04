"""End-to-end in real Chromium: save a window, backup file in Downloads, wipe storage, restore from the file,
autosave, and the rescue page on the real LevelDB fixture.
Run: PLAYWRIGHT_BROWSERS_PATH=... python3 tests/e2e.py  (needs full chromium: extensions don't load in headless-shell)."""
import asyncio, subprocess, json, os, shutil, tempfile, threading, http.server, functools, pathlib, glob
from playwright.async_api import async_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
EXT = str(ROOT / 'extension')
import hashlib
EXT_ID = ''.join(chr(ord('a') + int(c, 16)) for c in hashlib.sha256(EXT.encode()).hexdigest()[:32])  # unpacked id = hash of path

def serve(directory):
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    h = functools.partial(Quiet, directory=directory)
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv

async def main():
    ud = tempfile.mkdtemp(); dl = tempfile.mkdtemp()
    os.makedirs(f'{ud}/Default'); json.dump({'download': {'default_directory': dl, 'prompt_for_download': False}}, open(f'{ud}/Default/Preferences', 'w'))
    pages = tempfile.mkdtemp()
    for i in range(3): open(f'{pages}/p{i}.html', 'w').write(f'<title>Test page {i}</title>hello {i}')
    web = serve(pages); base = f'http://127.0.0.1:{web.server_port}'
    rs = serve(str(ROOT / 'rescue'))
    async with async_playwright() as p:
        # Launch Chromium ourselves and attach over CDP: Playwright's own launch reroutes downloads (GUID names, no folders).
        exe = p.chromium.executable_path
        import socket; so = socket.socket(); so.bind(('127.0.0.1', 0)); port = so.getsockname()[1]; so.close()
        proc = subprocess.Popen([exe, '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', f'--user-data-dir={ud}', f'--remote-debugging-port={port}', '--no-first-run',
                                 '--no-default-browser-check', f'--disable-extensions-except={EXT}', f'--load-extension={EXT}', 'about:blank'],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(150):
            try: browser = await p.chromium.connect_over_cdp(f'http://127.0.0.1:{port}'); break
            except Exception: await asyncio.sleep(0.2)
        try:
            await run(browser, ud, dl, base, rs)
        finally:
            proc.kill(); proc.wait()
    shutil.rmtree(ud, ignore_errors=True)
    print('e2e OK')

async def run(browser, ud, dl, base, rs):
    if True:
        # Playwright reroutes downloads to its artifacts dir (GUID names); give Chrome its normal behaviour back.
        await (await browser.new_browser_cdp_session()).send('Browser.setDownloadBehavior', {'behavior': 'default'})
        ctx = browser.contexts[0]
        ours = lambda w: w.url == f'chrome-extension://{EXT_ID}/background.js'
        sw = next((w for w in ctx.service_workers if ours(w)), None) or await ctx.wait_for_event('serviceworker', predicate=ours)
        ext = sw.url.split('/')[2]
        for i in range(3):
            pg = await ctx.new_page(); await pg.goto(f'{base}/p{i}.html')
        wid = await sw.evaluate("async () => (await chrome.tabs.query({})).find(t => (t.url||'').startsWith('http://127.0.0.1')).windowId")
        g = await sw.evaluate(f"async () => self.TL.saveWindow({wid})")
        assert len(g['tabs']) == 3 and g['tabs'][0]['title'].startswith('Test page'), g
        left = await sw.evaluate("async () => (await chrome.tabs.query({})).filter(t => (t.url||'').startsWith('http://127.0.0.1')).length")
        assert left == 0, f'{left} tabs not closed'
        # backup file
        await sw.evaluate("async () => self.TL.backup()")
        files = sorted(os.listdir(f'{dl}/TabLifeboat'))
        assert 'tablifeboat-latest.json' in files and len(files) == 2, files
        data = json.load(open(f'{dl}/TabLifeboat/tablifeboat-latest.json'))
        assert data['app'] == 'tab-lifeboat' and len(data['groups'][0]['tabs']) == 3
        st = await sw.evaluate("async () => (await chrome.storage.local.get('tl')).tl.lastBackup")
        assert st['ok'], st
        erased = await sw.evaluate("async () => (await chrome.downloads.search({})).length")
        assert erased == 0, 'downloads list should be cleaned'
        # second backup overwrites (no "latest (1).json")
        await sw.evaluate("async () => self.TL.backup()")
        assert sorted(os.listdir(f'{dl}/TabLifeboat')) == files, os.listdir(f'{dl}/TabLifeboat')
        # disaster: storage wiped; restore from the file via the list page
        await sw.evaluate("async () => chrome.storage.local.clear()")
        lp = await ctx.new_page(); await lp.goto(f'chrome-extension://{ext}/list.html')
        await lp.wait_for_selector('#count'); assert (await lp.text_content('#count')).startswith('0 tabs')
        await lp.click('#imp'); await lp.set_input_files('#dlgFile', f'{dl}/TabLifeboat/tablifeboat-latest.json')
        await lp.wait_for_function("document.getElementById('dlgText').value.length > 10"); await lp.click('#dlgOk')
        await lp.wait_for_function("document.getElementById('count').textContent.startsWith('3 tabs')")
        # open a single link: removed from list (default), group gone when empty is not tested here
        await lp.click('.g li a'); await lp.wait_for_function("document.getElementById('count').textContent.startsWith('2 tabs')")
        # delete -> trash -> restore
        await lp.click('.g .gh button:has-text("Delete")'); await lp.wait_for_function("document.getElementById('count').textContent.startsWith('0 tabs')")
        await lp.click('#trash button'); await lp.wait_for_function("document.getElementById('count').textContent.startsWith('2 tabs')")
        # OneTab import
        await lp.click('#imp'); await lp.fill('#dlgText', 'https://example.com/a | A\nhttps://example.com/b | B'); await lp.click('#dlgOk')
        await lp.wait_for_function("document.getElementById('count').textContent.startsWith('4 tabs')")
        # autosave of open windows
        await sw.evaluate("async () => self.TL.autosave()")
        n = await sw.evaluate("async () => (await chrome.storage.local.get('tl')).tl.autosaves.length")
        assert n == 1, n
        await lp.screenshot(path=str(ROOT / 'dist/list-page.png'), full_page=True)
        # rescue page on the real LevelDB fixture
        rp = await ctx.new_page(); await rp.goto(f'http://127.0.0.1:{rs.server_port}/index.html')
        await rp.set_input_files('#pick', sorted(glob.glob(str(ROOT / 'tests/fixtures/chrome-storage/*'))))
        await rp.wait_for_function("document.getElementById('summary').textContent.includes('Found')")
        s = await rp.text_content('#summary'); assert '2100' in s and '70 groups' in s, s
        txt = await rp.input_value('#text'); assert txt.count('\n\n') == 69, txt.count('\n\n')
        await rp.screenshot(path=str(ROOT / 'dist/rescue-page.png'), full_page=True)
        await rp.reload(); await rp.set_input_files('#pick', sorted(glob.glob(str(ROOT / 'tests/fixtures/onetab-v2-sqlite/*'))))
        await rp.wait_for_function("document.getElementById('summary').textContent.includes('Found')")
        s = await rp.text_content('#summary'); assert 'Found 100 tabs' in s, s

asyncio.run(main())
