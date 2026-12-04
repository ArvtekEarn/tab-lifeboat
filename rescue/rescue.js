import { rescue, toOneTabText } from './lib/rescue.js';
const $ = id => document.getElementById(id);
const drop = $('drop'), pick = $('pick');
drop.onclick = () => pick.click();
drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') pick.click(); };
pick.onchange = () => run([...pick.files]);
drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = async e => {
  e.preventDefault(); drop.classList.remove('over');
  const files = [];
  const walk = async entry => {
    if (entry.isFile) files.push(await new Promise((ok, ko) => entry.file(ok, ko)));
    else if (entry.isDirectory) { const r = entry.createReader(); let batch; do { batch = await new Promise(ok => r.readEntries(ok)); for (const x of batch) await walk(x); } while (batch.length); }
  };
  const items = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (items.length) for (const it of items) await walk(it); else files.push(...e.dataTransfer.files);
  run(files);
};
let lastText = '', lastGroups = [];
async function run(fileList) {
  const files = [];
  for (const f of fileList) { if (f.size > 200e6) continue; files.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }); }
  const r = rescue(files);
  const n = r.groups.reduce((a, g) => a + g.tabs.length, 0);
  $('out').hidden = false;
  if (n) {
    lastGroups = r.groups; lastText = toOneTabText(r.groups);
    const newest = r.snapshots[0];
    $('summary').innerHTML = `<span class="ok">Found <b>${n}</b> tabs in <b>${r.groups.length}</b> groups.</span>` +
      (r.snapshots.length ? ` ${r.snapshots.length} saved version(s) of an old-format list were read` + (newest && newest.tabCount < n ? `; the newest held only ${newest.tabCount} tabs, so older copies filled the gap.` : '.') : '') +
      ' Tabs you had deleted on purpose may show up too.';
  } else if (r.looseUrls.length) {
    lastGroups = [{ title: '', tabs: r.looseUrls.map(url => ({ url, title: '' })) }]; lastText = toOneTabText(lastGroups);
    $('summary').innerHTML = `<span class="warn">No readable OneTab list, but <b>${r.looseUrls.length}</b> web addresses were found in the files.</span> Titles and groups are lost; the links are below.`;
  } else {
    lastGroups = []; lastText = '';
    $('summary').innerHTML = `<span class="warn">Nothing found in ${files.length} file(s).</span> Check you dropped the files from the OneTab folder (step 1), and try the <code>Local Storage/leveldb</code> files too.`;
  }
  $('text').value = lastText;
}
const save = (name, type, data) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); };
$('copy').onclick = async () => { await navigator.clipboard.writeText(lastText); $('copy').textContent = 'Copied ✓'; };
$('dl').onclick = () => save('onetab-rescued.txt', 'text/plain', lastText);
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
$('html').onclick = () => save('onetab-rescued.html', 'text/html', '<!doctype html><meta charset="utf-8"><title>Rescued tabs</title>' +
  lastGroups.map(g => `<h3>${esc(g.title || (g.created ? new Date(g.created).toLocaleString() : 'Group'))} (${g.tabs.length})</h3><ul>` +
    g.tabs.map(t => /^https?:/i.test(t.url) ? `<li><a href="${esc(t.url)}">${esc(t.title || t.url)}</a></li>` : `<li>${esc(t.url)}</li>`).join('') + '</ul>').join(''));
