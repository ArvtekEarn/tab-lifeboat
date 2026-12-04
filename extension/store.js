// Data model, shared by the service worker and the list page.
// state = {groups:[{id, created, title, locked, tabs:[{url,title}]}], trash:[{...group, deleted}], autosaves:[{at, windows:[[{url,title}]]}], settings:{backup:true, keepAfterOpen:false}, lastBackup:{at, ok, error}}
export const DEFAULT = { groups: [], trash: [], autosaves: [], settings: { backup: true, keepAfterOpen: false }, lastBackup: null };
export async function load() { const s = await chrome.storage.local.get('tl'); return { ...structuredClone(DEFAULT), ...(s.tl || {}) }; }
export async function save(state, { changed = true } = {}) {
  await chrome.storage.local.set({ tl: state });
  if (changed) await chrome.alarms.create('backup', { delayInMinutes: 0.5 }); // debounced: re-creating resets the timer
}
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const savable = t => t.url && !/^(chrome|edge|brave|about|chrome-extension|devtools):/i.test(t.url);
export const TRASH_DAYS = 30;
export function pruneTrash(state, now = Date.now()) { state.trash = state.trash.filter(g => now - g.deleted < TRASH_DAYS * 864e5); }
export function addGroup(state, tabs, title = '') {
  const g = { id: uid(), created: Date.now(), title, locked: false, tabs: tabs.map(t => ({ url: t.url, title: t.title || '' })) };
  state.groups.unshift(g); return g;
}
export function deleteGroup(state, id) {
  const i = state.groups.findIndex(g => g.id === id); if (i < 0) return;
  const [g] = state.groups.splice(i, 1); state.trash.unshift({ ...g, deleted: Date.now() }); pruneTrash(state);
}
export function restoreFromTrash(state, id) {
  const i = state.trash.findIndex(g => g.id === id); if (i < 0) return;
  const [g] = state.trash.splice(i, 1); delete g.deleted; state.groups.unshift(g);
}
export function backupPayload(state) {
  return { app: 'tab-lifeboat', version: 1, exported: new Date().toISOString(), groups: state.groups, trash: state.trash, autosaves: state.autosaves };
}
// Accepts our backup JSON, OneTab text, or a plain list of URLs. Returns groups (not yet added).
export function parseImport(text, parseOneTabText) {
  const t = text.trim();
  if (t.startsWith('{')) {
    const j = JSON.parse(t);
    if (j.app === 'tab-lifeboat' && Array.isArray(j.groups)) return j.groups.map(g => ({ ...g, id: uid() }));
    throw new Error('Unknown JSON file');
  }
  return parseOneTabText(t).map(g => ({ id: uid(), created: Date.now(), title: g.title || 'Imported', locked: false, tabs: g.tabs }));
}
export function mergeGroups(state, groups) {
  const have = new Set(state.groups.map(g => g.created + '|' + g.tabs.map(t => t.url).join()));
  let n = 0;
  for (const g of groups) { const k = g.created + '|' + g.tabs.map(t => t.url).join(); if (!have.has(k)) { state.groups.push(g); have.add(k); n++; } }
  state.groups.sort((a, b) => b.created - a.created); return n;
}
