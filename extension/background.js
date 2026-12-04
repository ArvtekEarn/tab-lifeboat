import { load, save, addGroup, savable, backupPayload } from './store.js';

const LIST = chrome.runtime.getURL('list.html');
const DIR = 'TabLifeboat';

async function openList() {
  const [t] = await chrome.tabs.query({ url: LIST });
  if (t) { await chrome.tabs.update(t.id, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); }
  else await chrome.tabs.create({ url: LIST });
}

export async function saveWindow(windowId, { close = true } = {}) {
  const tabs = (await chrome.tabs.query({ windowId })).filter(t => !t.pinned && savable(t));
  if (!tabs.length) { await openList(); return null; }
  const state = await load();
  const g = addGroup(state, tabs);
  await save(state);
  await openList();
  if (close) await chrome.tabs.remove(tabs.map(t => t.id));
  return g;
}

function dataUrl(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj, null, 1));
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return 'data:application/json;base64,' + btoa(bin);
}

async function download(filename, url) {
  const id = await chrome.downloads.download({ url, filename, conflictAction: 'overwrite', saveAs: false });
  await new Promise(res => {
    const done = d => { if (d.id === id && d.state && d.state.current !== 'in_progress') { chrome.downloads.onChanged.removeListener(done); res(); } };
    chrome.downloads.onChanged.addListener(done);
    setTimeout(res, 15000);
  });
  const [item] = await chrome.downloads.search({ id });
  await chrome.downloads.erase({ id }); // drop from the downloads list; the file stays on disk
  if (!item || item.state !== 'complete') throw new Error((item && item.error) || 'backup download did not finish');
}

export async function backup() {
  const state = await load();
  if (!state.settings.backup) return;
  const day = new Date().toISOString().slice(0, 10);
  const url = dataUrl(backupPayload(state));
  const ui = chrome.downloads.setUiOptions ? enabled => chrome.downloads.setUiOptions({ enabled }).catch(() => {}) : async () => {};
  try {
    await ui(false);
    await download(`${DIR}/tablifeboat-latest.json`, url);
    await download(`${DIR}/tablifeboat-${day}.json`, url);
    state.lastBackup = { at: Date.now(), ok: true };
  } catch (e) {
    state.lastBackup = { at: Date.now(), ok: false, error: String(e.message || e) };
  } finally { await ui(true); }
  await save(state, { changed: false });
}

async function autosave() {
  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const windows = wins.map(w => w.tabs.filter(savable).map(t => ({ url: t.url, title: t.title || '' }))).filter(w => w.length);
  if (!windows.length) return;
  const state = await load();
  const sig = JSON.stringify(windows.map(w => w.map(t => t.url)));
  const last = state.autosaves[0];
  if (last && JSON.stringify(last.windows.map(w => w.map(t => t.url))) === sig) return;
  state.autosaves.unshift({ at: Date.now(), windows });
  state.autosaves = state.autosaves.slice(0, 6);
  await save(state, { changed: false }); // autosaves ride along with the next backup, don't trigger one
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'keep', title: 'Save all tabs, keep them open', contexts: ['action'] });
  chrome.contextMenus.create({ id: 'list', title: 'Open my saved tabs', contexts: ['action'] });
  chrome.alarms.create('autosave', { periodInMinutes: 10 });
  chrome.alarms.create('daily', { periodInMinutes: 24 * 60 });
});
chrome.action.onClicked.addListener(tab => saveWindow(tab.windowId));
chrome.contextMenus.onClicked.addListener((info, tab) => info.menuItemId === 'keep' ? saveWindow(tab.windowId, { close: false }) : openList());
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'backup' || a.name === 'daily') return backup(); if (a.name === 'autosave') return autosave(); });
chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m === 'backup-now') { backup().then(() => reply(true)); return true; }
  if (m === 'autosave-now') { autosave().then(() => reply(true)); return true; }
});
self.TL = { saveWindow, backup, autosave }; // for tests
