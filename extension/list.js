import { load, save, deleteGroup, restoreFromTrash, parseImport, mergeGroups, uid } from './store.js';
import { parseOneTabText, toOneTabText } from './lib/rescue.js';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const when = ts => new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const ago = ts => { const m = Math.round((Date.now() - ts) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; };
let state;

async function mutate(fn) { state = await load(); fn(state); await save(state); render(); }

function tabRow(g, t, i) {
  const a = el('a', { href: t.url, textContent: t.title || t.url, title: t.url });
  a.onclick = async e => {
    e.preventDefault(); await chrome.tabs.create({ url: t.url, active: false });
    if (!state.settings.keepAfterOpen && !g.locked) await mutate(s => { const gg = s.groups.find(x => x.id === g.id); if (gg) { gg.tabs.splice(i, 1); if (!gg.tabs.length) s.groups = s.groups.filter(x => x !== gg); } });
  };
  const x = el('button', { className: 'x', textContent: '✕', title: 'Remove' });
  x.onclick = () => mutate(s => { const gg = s.groups.find(z => z.id === g.id); gg.tabs.splice(i, 1); if (!gg.tabs.length) deleteGroup(s, gg.id); });
  let host = ''; try { host = new URL(t.url).hostname; } catch {}
  return el('li', {}, el('img', { src: `https://www.google.com/s2/favicons?domain=${host}&sz=16`, alt: '', loading: 'lazy' }), a, g.locked ? '' : x);
}

function groupCard(g, q) {
  const tabs = g.tabs.map((t, i) => [t, i]).filter(([t]) => !q || (t.title + ' ' + t.url).toLowerCase().includes(q));
  if (q && !tabs.length) return null;
  const title = el('input', { className: 't', value: g.title, placeholder: when(g.created) });
  title.onchange = () => mutate(s => { s.groups.find(x => x.id === g.id).title = title.value.trim(); });
  const openAll = el('button', { textContent: 'Open all' });
  openAll.onclick = async () => {
    for (const t of g.tabs) await chrome.tabs.create({ url: t.url, active: false });
    if (!state.settings.keepAfterOpen && !g.locked) mutate(s => deleteGroup(s, g.id));
  };
  const lock = el('button', { textContent: g.locked ? '🔒 Locked' : 'Lock', title: 'Locked groups stay when opened and cannot be deleted' });
  lock.onclick = () => mutate(s => { const x = s.groups.find(z => z.id === g.id); x.locked = !x.locked; });
  const del = el('button', { textContent: 'Delete' }); del.disabled = g.locked;
  del.onclick = () => mutate(s => deleteGroup(s, g.id));
  return el('div', { className: 'g' },
    el('div', { className: 'gh' }, title, el('span', { className: 'meta', textContent: `${g.tabs.length} tabs · ${when(g.created)}` }), openAll, lock, del),
    el('ul', {}, ...tabs.map(([t, i]) => tabRow(g, t, i))));
}

function render() {
  const q = $('q').value.trim().toLowerCase();
  const n = state.groups.reduce((a, g) => a + g.tabs.length, 0);
  $('count').textContent = `${n} tabs in ${state.groups.length} groups`;
  const cards = state.groups.map(g => groupCard(g, q)).filter(Boolean);
  $('groups').replaceChildren(...(cards.length ? cards : [el('p', { className: 'meta', textContent: q ? 'No match.' : 'Nothing saved yet. Click the ⛵ toolbar button to save the tabs of a window.' })]));
  const b = state.lastBackup;
  $('status').replaceChildren(!state.settings.backup ? el('span', { className: 'bad', textContent: 'Backup file off' })
    : !b ? el('span', { className: 'meta', textContent: 'No backup file yet' })
    : b.ok ? el('span', { className: 'ok', textContent: `Backup file saved ${ago(b.at)}` })
    : el('span', { className: 'bad', textContent: `Backup failed ${ago(b.at)}: ${b.error}` }));
  $('setBackup').checked = state.settings.backup; $('setKeep').checked = state.settings.keepAfterOpen;
  $('autos').replaceChildren(...(state.autosaves.length ? [el('h2', { textContent: 'Windows open recently (autosaved every 10 min, in case of a crash)' }),
    ...state.autosaves.map(a => { const k = el('button', { textContent: 'Save to list' });
      k.onclick = () => mutate(s => { for (const w of a.windows) s.groups.unshift({ id: uid(), created: a.at, title: 'Autosave ' + when(a.at), locked: false, tabs: w }); });
      return el('div', { className: 'meta' }, `${when(a.at)}: ${a.windows.length} window(s), ${a.windows.flat().length} tabs `, k); })] : []));
  $('trash').replaceChildren(...(state.trash.length ? [el('h2', { textContent: 'Deleted (kept 30 days)' }),
    ...state.trash.map(g => { const r = el('button', { textContent: 'Restore' }); r.onclick = () => mutate(s => restoreFromTrash(s, g.id));
      return el('div', { className: 'meta' }, `${g.title || when(g.created)} · ${g.tabs.length} tabs · deleted ${ago(g.deleted)} `, r); })] : []));
}

function dialog(title, text, onOk) {
  $('dlgTitle').textContent = title; $('dlgText').value = text; $('dlgFile').hidden = !onOk; $('dlgOk').hidden = !onOk;
  $('dlgFile').value = ''; $('dlgFile').onchange = async () => { $('dlgText').value = await $('dlgFile').files[0].text(); };
  $('dlgOk').onclick = async () => { try { await onOk($('dlgText').value); $('dlg').close(); } catch (e) { alert('Could not import: ' + e.message); } };
  $('dlgCancel').onclick = () => $('dlg').close(); $('dlg').showModal();
}
$('imp').onclick = () => dialog('Paste a OneTab export ("url | title" lines), or pick a tablifeboat-*.json backup file.', '', async text => {
  const groups = parseImport(text, parseOneTabText); let added = 0;
  await mutate(s => { added = mergeGroups(s, groups); }); $('status').textContent = `Imported ${added} group(s)`;
});
$('exp').onclick = () => dialog('OneTab-compatible text. The full backup (with groups, dates, trash) is the file in Downloads/TabLifeboat.', toOneTabText(state.groups));
$('bk').onclick = async () => { $('status').textContent = 'Backing up…'; await chrome.runtime.sendMessage('backup-now'); state = await load(); render(); };
$('q').oninput = render;
$('setBackup').onchange = () => mutate(s => { s.settings.backup = $('setBackup').checked; });
$('setKeep').onchange = () => mutate(s => { s.settings.keepAfterOpen = $('setKeep').checked; });
chrome.storage.onChanged.addListener(async () => { state = await load(); render(); });
state = await load(); render();
