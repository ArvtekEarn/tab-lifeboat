import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path';
import { rescue, toOneTabText, parseOneTabText, groupsFromState } from '../lib/rescue.js';
import { parseAny } from '../lib/leveldb.js';
import { parseImport, mergeGroups, deleteGroup, restoreFromTrash, pruneTrash, backupPayload, savable, DEFAULT } from '../extension/store.js';
const fx = path.join(import.meta.dirname, 'fixtures/chrome-storage');
const files = () => fs.readdirSync(fx).map(n => ({ name: n, bytes: new Uint8Array(fs.readFileSync(path.join(fx, n))) }));

test('reads real Chromium LevelDB tables (snappy) and logs', () => {
  const byFile = Object.fromEntries(files().map(f => [f.name, parseAny(f.name, f.bytes).length]));
  assert.ok(byFile['000005.ldb'] > 10 && byFile['000007.ldb'] > 10 && byFile['000006.log'] > 3, JSON.stringify(byFile));
  assert.equal(byFile['CURRENT'], 0);
});

test('rescue: newest state is empty (the loss), older versions give back all 2100 tabs', () => {
  const r = rescue(files());
  assert.equal(r.snapshots[0].tabCount, 0);
  assert.equal(r.groups.reduce((a, g) => a + g.tabs.length, 0), 2100);
  assert.equal(r.groups.length, 70);
  assert.equal(r.looseUrls.length, 0);
  const t = r.groups.flatMap(g => g.tabs).find(t => t.url === 'https://example3.org/page/7?q=é');
  assert.equal(t.title, 'Page 7 of group 3 — ünïcode');
  assert.equal(r.groups.find(g => g.title === 'Group 5').tabs.length, 30);
});

test('rescue: garbage and a single truncated file do not throw', () => {
  const junk = new Uint8Array(5000).map((_, i) => (i * 37) & 255);
  assert.doesNotThrow(() => rescue([{ name: 'x.ldb', bytes: junk }, { name: 'y.log', bytes: junk }]));
  const f = files().find(f => f.name === '000006.log');
  const r = rescue([{ name: f.name, bytes: f.bytes.subarray(0, 600000) }]);
  assert.ok(r.groups.length > 0);
});

test('rescue: falls back to raw URLs when no state is readable', () => {
  const bytes = new TextEncoder().encode('xx https://a.example/1 yy "https://b.example/2?x=1" zz https://a.example/1');
  const r = rescue([{ name: 'odd.bin', bytes }]);
  assert.deepEqual(r.looseUrls, ['https://a.example/1', 'https://b.example/2?x=1']);
});

test('old Local Storage value prefixes (UTF-16LE and Latin-1)', async () => {
  const { decodeValue } = await import('../lib/rescue.js');
  const s = '{"tabGroups":[]}';
  const u16 = new Uint8Array(1 + s.length * 2); u16[0] = 0; for (let i = 0; i < s.length; i++) u16[1 + 2 * i] = s.charCodeAt(i);
  assert.equal(decodeValue(u16), s);
  assert.equal(decodeValue(new Uint8Array([1, ...new TextEncoder().encode(s)])), s);
  assert.deepEqual(groupsFromState({ tabGroups: [{ tabsMeta: [{ url: 'https://x', title: 't' }] }] })[0].tabs, [{ url: 'https://x', title: 't' }]);
});

test('OneTab text round trip', () => {
  const g = [{ title: '', tabs: [{ url: 'https://a/1', title: 'A | pipe' }, { url: 'https://a/2', title: '' }] }, { title: '', tabs: [{ url: 'file:///x', title: 'X' }] }];
  const back = parseOneTabText(toOneTabText(g));
  assert.deepEqual(back.map(x => x.tabs), g.map(x => x.tabs));
  assert.equal(parseOneTabText('not a url\n\nhttps://ok | fine').length, 1);
});

test('store: import our backup, OneTab text; merge skips duplicates; trash restore and expiry', () => {
  const s = structuredClone(DEFAULT);
  s.groups.push({ id: 'a', created: 1, title: 'x', locked: false, tabs: [{ url: 'https://1', title: '' }] });
  const json = JSON.stringify(backupPayload(s));
  assert.equal(mergeGroups(s, parseImport(json, parseOneTabText)), 0);
  assert.equal(mergeGroups(s, parseImport('https://2 | two\n\nhttps://3', parseOneTabText)), 2);
  assert.equal(s.groups.length, 3);
  assert.throws(() => parseImport('{"foo":1}', parseOneTabText));
  deleteGroup(s, 'a'); assert.equal(s.trash.length, 1); restoreFromTrash(s, 'a'); assert.ok(s.groups.some(g => g.id === 'a'));
  deleteGroup(s, 'a'); pruneTrash(s, Date.now() + 31 * 864e5); assert.equal(s.trash.length, 0);
  assert.ok(!savable({ url: 'chrome://settings' }) && savable({ url: 'https://x' }));
});

test('rescue: real OneTab 2.24 IndexedDB on SQLite (Chrome 156): 100 imported tabs, titles intact', () => {
  const dir = path.join(import.meta.dirname, 'fixtures/onetab-v2-sqlite');
  const fs2 = fs.readdirSync(dir).map(n => ({ name: n, bytes: new Uint8Array(fs.readFileSync(path.join(dir, n))) }));
  const r = rescue(fs2);
  const tabs = r.groups.flatMap(g => g.tabs);
  assert.equal(tabs.length, 100);
  assert.equal(new Set(tabs.map(t => t.url)).size, 100);
  const t = tabs.find(t => t.url === 'https://rescue-test2.example.org/item/7?%C3%BC=1');
  assert.equal(t.title, 'OneTab v2 tab 7 of group 2 — ünï');
  const g2 = r.groups.find(g => g.tabs.some(x => x.url.includes('rescue-test2')));
  assert.deepEqual(g2.tabs.slice(0, 3).map(x => x.url.split('/item/')[1]), ['0?%C3%BC=1', '1?%C3%BC=1', '2?%C3%BC=1']);
});
