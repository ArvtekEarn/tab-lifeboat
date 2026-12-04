// Finds V8-serialized objects (what Chrome's IndexedDB stores) in raw bytes, without knowing the file layout.
// Works on SQLite pages / WAL frames (current Chrome) and on decoded LevelDB values (older Chrome).
const td16 = new TextDecoder('utf-16le'), td8 = new TextDecoder('utf-8'), tdl = new TextDecoder('latin1');

function varint(b, p) { let r = 0, s = 0, x; do { if (p >= b.length || s > 35) throw 0; x = b[p++]; r += (x & 0x7f) * 2 ** s; s += 7; } while (x & 0x80); return [r, p]; }

// returns [value, nextPos]; throws on anything unexpected
function readValue(b, p, depth) {
  while (b[p] === 0x00) p++; // padding
  const t = b[p++];
  switch (t) {
    case 0x22: { const [n, q] = varint(b, p); if (q + n > b.length) throw 0; return [tdl.decode(b.subarray(q, q + n)), q + n]; }
    case 0x63: { const [n, q] = varint(b, p); if (q + n > b.length || n % 2) throw 0; return [td16.decode(b.subarray(q, q + n)), q + n]; }
    case 0x53: { const [n, q] = varint(b, p); if (q + n > b.length) throw 0; return [td8.decode(b.subarray(q, q + n)), q + n]; }
    case 0x4e: { if (p + 8 > b.length) throw 0; return [new DataView(b.buffer, b.byteOffset + p, 8).getFloat64(0, true), p + 8]; }
    case 0x49: { const [n, q] = varint(b, p); return [(n % 2 ? -(n + 1) / 2 : n / 2), q]; }
    case 0x55: { const [n, q] = varint(b, p); return [n, q]; }
    case 0x54: return [true, p]; case 0x46: return [false, p];
    case 0x5f: return [undefined, p]; case 0x30: return [null, p];
    case 0x41: { // dense array
      if (depth > 3) throw 0;
      let [n, q] = varint(b, p); if (n > 10000) throw 0; const arr = [];
      for (let i = 0; i < n; i++) { let v; [v, q] = readValue(b, q, depth + 1); arr.push(v); }
      while (b[q] === 0x00) q++;
      if (b[q] !== 0x24) throw 0; [, q] = varint(b, q + 1); [, q] = varint(b, q); return [arr, q];
    }
    case 0x6f: return readObject(b, p, depth + 1);
    default: throw 0;
  }
}
function readObject(b, p, depth) {
  if (depth > 4) throw 0;
  const o = {};
  for (let i = 0; i < 200; i++) {
    while (b[p] === 0x00) p++;
    if (b[p] === 0x7b) { const [, q] = varint(b, p + 1); return [o, q]; }
    let k, v; [k, p] = readValue(b, p, depth); if (typeof k !== 'string' && typeof k !== 'number') throw 0;
    [v, p] = readValue(b, p, depth); o[k] = v;
  }
  throw 0;
}

// Yields every object that starts with a string key, e.g. o"\x02id"...
export function scanObjects(b) {
  const out = [];
  for (let i = 0; i < b.length - 3; i++) {
    if (b[i] !== 0x6f || (b[i + 1] !== 0x22 && b[i + 1] !== 0x63)) continue;
    try { const [o, end] = readObject(b, i + 1, 0); if (Object.keys(o).length >= 2) { out.push(o); i = end - 1; } } catch { /* not an object here */ }
  }
  return out;
}

// OneTab 2.x items: {id, type:'tab'|'group', title, url, createDate, modifyDate, parentIds, childIds}
export function onetabV2Groups(objects) {
  const items = new Map();
  for (const o of objects) {
    if (typeof o.id !== 'string' || (o.type !== 'tab' && o.type !== 'group')) continue;
    const prev = items.get(o.id);
    if (!prev || (o.modifyDate || 0) >= (prev.modifyDate || 0)) items.set(o.id, o);
  }
  const groups = new Map();
  for (const it of items.values()) {
    if (it.type !== 'tab' || typeof it.url !== 'string') continue;
    const pid = Array.isArray(it.parentIds) && it.parentIds.length ? it.parentIds[0] : 'none';
    if (!groups.has(pid)) {
      const g = items.get(pid);
      groups.set(pid, { title: pid === 'trash' ? 'From OneTab trash' : (g && typeof g.title === 'string' ? g.title : ''), created: (g && g.createDate) || it.createDate || null, order: g && Array.isArray(g.childIds) ? g.childIds : null, tabs: [] });
    }
    groups.get(pid).tabs.push({ url: it.url, title: typeof it.title === 'string' ? it.title : '', id: it.id, created: it.createDate || 0 });
  }
  const out = [...groups.values()].map(g => {
    if (g.order) { const pos = new Map(g.order.map((id, i) => [id, i])); g.tabs.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9) || a.created - b.created); }
    else g.tabs.sort((a, b) => a.created - b.created);
    return { title: g.title, created: g.created, tabs: g.tabs.map(({ url, title }) => ({ url, title })) };
  });
  return out.sort((a, b) => (b.created || 0) - (a.created || 0));
}
