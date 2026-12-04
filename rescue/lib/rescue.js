// Turn LevelDB records (or any raw bytes) into tab groups.
// Handles: chrome.storage.local (key "state", value = JSON of a JSON string),
// old Local Storage (key "_chrome-extension://...\0\1state", value prefixed 0x00 UTF-16LE / 0x01 Latin-1),
// and a raw URL scan as last resort.
import { parseAny } from './leveldb.js';
import { scanObjects, onetabV2Groups } from './v8scan.js';

const utf8 = new TextDecoder('utf-8', { fatal: false });
const latin1 = new TextDecoder('latin1');
const utf16 = new TextDecoder('utf-16le');

export function decodeValue(v) {
  if (!v || !v.length) return '';
  if (v[0] === 0 && v.length > 1) return utf16.decode(v.subarray(1));
  if (v[0] === 1 && v.length > 1) return latin1.decode(v.subarray(1));
  return utf8.decode(v);
}

function deepParse(s) {
  let x = s;
  for (let i = 0; i < 4 && typeof x === 'string'; i++) { try { x = JSON.parse(x); } catch { return null; } }
  return typeof x === 'object' ? x : null;
}

// OneTab state: {tabGroups:[{id, createDate, label?, locked?, starred?, tabsMeta:[{id,url,title}]}]}
export function groupsFromState(obj) {
  if (!obj || !Array.isArray(obj.tabGroups)) return null;
  return obj.tabGroups.map(g => ({
    title: g.label || '',
    created: typeof g.createDate === 'number' ? g.createDate : null,
    tabs: (g.tabsMeta || g.tabs || []).filter(t => t && t.url).map(t => ({ url: String(t.url), title: String(t.title || '') })),
  })).filter(g => g.tabs.length);
}

const URL_RE = /https?:\/\/[^\s"'<>\\\x00-\x1f\x7f]{3,2048}/g;
export function scanUrls(text) {
  const seen = new Set(); const out = [];
  for (const m of text.matchAll(URL_RE)) {
    const u = m[0].replace(/[),.;\]}]+$/, '');
    if (!seen.has(u)) { seen.add(u); out.push(u); }
  }
  return out;
}

export function keyName(k) { return latin1.decode(k); }

// files: [{name, bytes: Uint8Array}]
export function rescue(files) {
  const records = []; let parsedFiles = 0; const rawTexts = [];
  for (const f of files) {
    const r = parseAny(f.name, f.bytes);
    if (r.length) parsedFiles++;
    records.push(...r);
    rawTexts.push(latin1.decode(f.bytes));
  }
  // snapshots of the OneTab "state" key, newest first
  const snapshots = [];
  for (const r of records) {
    if (r.deleted || !r.value) continue;
    const k = keyName(r.key);
    if (!/(^|\x01)state(MigratedToIDB(-\d+)?)?$/.test(k)) continue;  // OneTab 1.x, and the copy 2.x keeps after migrating
    const groups = groupsFromState(deepParse(decodeValue(r.value)));
    if (groups) snapshots.push({ seq: r.seq, source: r.source, groups, tabCount: groups.reduce((a, g) => a + g.tabs.length, 0) });
  }
  snapshots.sort((a, b) => b.seq - a.seq);
  // union of every tab ever seen in any snapshot (the rescue goal), newest title wins
  const byUrl = new Map(); const merged = [];
  for (const s of snapshots) for (const g of s.groups) {
    const key = (g.created || 0) + '|' + g.title;
    let mg = merged.find(m => m.key === key);
    if (!mg) { mg = { key, title: g.title, created: g.created, tabs: [] }; merged.push(mg); }
    for (const t of g.tabs) if (!byUrl.has(t.url)) { byUrl.set(t.url, t); mg.tabs.push(t); }
  }
  // OneTab 2.x: IndexedDB items (V8-serialized), in SQLite pages/WAL or LevelDB values
  const objs = [];
  for (const f of files) objs.push(...scanObjects(f.bytes));
  for (const r of records) if (r.value && r.value.length > 8) objs.push(...scanObjects(r.value));
  const v2 = onetabV2Groups(objs);
  for (const g of v2) {
    const fresh = g.tabs.filter(t => !byUrl.has(t.url));
    for (const t of fresh) byUrl.set(t.url, t);
    if (fresh.length) merged.push({ key: 'v2|' + (g.created || 0) + '|' + merged.length, title: g.title, created: g.created, tabs: fresh });
  }
  merged.sort((a, b) => (b.created || 0) - (a.created || 0));
  // last resort: URLs found anywhere (values + raw bytes), not already in a group
  // only when no OneTab state was readable (raw bytes also hold escaped copies of grouped URLs)
  const loose = [];
  if (!byUrl.size) {
  const texts = records.filter(r => r.value).map(r => decodeValue(r.value)).concat(rawTexts);
  for (const t of texts) for (const u of scanUrls(t)) if (!byUrl.has(u) && !loose.includes(u)) loose.push(u);
  }
  return {
    parsedFiles, records: records.length,
    v2Items: objs.filter(o => o.type === 'tab').length,
    snapshots: snapshots.map(s => ({ seq: s.seq, source: s.source, tabCount: s.tabCount, groupCount: s.groups.length })),
    groups: merged.filter(g => g.tabs.length).map(({ key, ...g }) => g),
    looseUrls: loose,
  };
}

// OneTab text format: "url | title" lines, blank line between groups. Importable by OneTab and Tab Lifeboat.
export function toOneTabText(groups) {
  return groups.map(g => g.tabs.map(t => t.title ? `${t.url} | ${t.title}` : t.url).join('\n')).join('\n\n') + '\n';
}

export function parseOneTabText(text) {
  const groups = []; let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { cur = null; continue; }
    const i = line.indexOf(' | ');
    const url = (i >= 0 ? line.slice(0, i) : line).trim(); const title = i >= 0 ? line.slice(i + 3).trim() : '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) continue;
    if (!cur) { cur = { title: '', created: null, tabs: [] }; groups.push(cur); }
    cur.tabs.push({ url, title });
  }
  return groups;
}
