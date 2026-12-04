// Minimal read-only LevelDB parser: .ldb/.sst tables and .log write-ahead logs.
// Returns records {key: Uint8Array, value: Uint8Array|null, seq: number, deleted: bool, source}.
import { snappyDecompress } from './snappy.js';

function varint(buf, pos) {
  let r = 0, shift = 0, b;
  do { if (pos >= buf.length) throw new Error('varint past end'); b = buf[pos++]; r += (b & 0x7f) * 2 ** shift; shift += 7; } while (b & 0x80);
  return [r, pos];
}
const u32 = (b, p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;

function readBlock(file, off, size) {
  const raw = file.subarray(off, off + size);
  const type = file[off + size];
  if (type === 0) return raw;
  if (type === 1) return snappyDecompress(raw);
  throw new Error('unknown block compression ' + type);
}

function blockEntries(block) {
  const n = u32(block, block.length - 4);
  const end = block.length - 4 - 4 * n;
  const out = []; let pos = 0; let last = new Uint8Array(0);
  while (pos < end) {
    let shared, nonShared, vlen;
    [shared, pos] = varint(block, pos); [nonShared, pos] = varint(block, pos); [vlen, pos] = varint(block, pos);
    const key = new Uint8Array(shared + nonShared);
    key.set(last.subarray(0, shared)); key.set(block.subarray(pos, pos + nonShared), shared); pos += nonShared;
    out.push([key, block.subarray(pos, pos + vlen)]); pos += vlen; last = key;
  }
  return out;
}

function splitInternalKey(ik) {
  const k = ik.subarray(0, ik.length - 8); const t = ik.subarray(ik.length - 8);
  const tag = Number(new DataView(t.buffer, t.byteOffset, 8).getBigUint64(0, true));
  return { key: k, seq: Math.floor(tag / 256), deleted: (tag & 0xff) === 0 };
}

export function parseTable(file, source = 'table') {
  if (file.length < 48) throw new Error('too small for a LevelDB table');
  const f = file.length - 48;
  if (u32(file, file.length - 8) !== 0x8b80fb57 || u32(file, file.length - 4) !== 0xdb477524) throw new Error('not a LevelDB table (magic)');
  let p = f, mo, ms, io, is;
  [mo, p] = varint(file, p); [ms, p] = varint(file, p); [io, p] = varint(file, p); [is, p] = varint(file, p);
  const recs = [];
  for (const [, handle] of blockEntries(readBlock(file, io, is))) {
    let q = 0, bo, bs; [bo, q] = varint(handle, q); [bs, q] = varint(handle, q);
    for (const [ik, v] of blockEntries(readBlock(file, bo, bs))) {
      const s = splitInternalKey(ik); recs.push({ ...s, value: s.deleted ? null : v, source });
    }
  }
  return recs;
}

export function parseLog(file, source = 'log') {
  const BLOCK = 32768; const payloads = []; let cur = null; let pos = 0;
  while (pos + 7 <= file.length) {
    const left = BLOCK - (pos % BLOCK);
    if (left < 7) { pos += left; continue; }
    const len = file[pos + 4] | (file[pos + 5] << 8); const type = file[pos + 6];
    if (type === 0 && len === 0) { pos += left; continue; } // zero padding / preallocated
    const data = file.subarray(pos + 7, pos + 7 + len); pos += 7 + len;
    if (type === 1) payloads.push(data);               // FULL
    else if (type === 2) cur = [data];                 // FIRST
    else if (type === 3 && cur) cur.push(data);        // MIDDLE
    else if (type === 4 && cur) { cur.push(data); const t = cur.reduce((a, b) => a + b.length, 0); const m = new Uint8Array(t); let o = 0; for (const c of cur) { m.set(c, o); o += c.length; } payloads.push(m); cur = null; }
    else cur = null;
  }
  const recs = [];
  for (const b of payloads) {
    if (b.length < 12) continue;
    let seq = Number(new DataView(b.buffer, b.byteOffset, 8).getBigUint64(0, true));
    const count = u32(b, 8); let p = 12;
    try {
      for (let i = 0; i < count; i++) {
        const t = b[p++]; let kl, vl; [kl, p] = varint(b, p); const key = b.subarray(p, p + kl); p += kl;
        if (t === 1) { [vl, p] = varint(b, p); recs.push({ key, value: b.subarray(p, p + vl), seq: seq + i, deleted: false, source }); p += vl; }
        else recs.push({ key, value: null, seq: seq + i, deleted: true, source });
      }
    } catch { /* truncated batch: keep what we got */ }
  }
  return recs;
}

// Best effort: route by name, then by content; never throws.
export function parseAny(name, bytes) {
  const lower = name.toLowerCase();
  const tryTable = () => { try { return parseTable(bytes, name); } catch { return null; } };
  const tryLog = () => { try { return parseLog(bytes, name); } catch { return null; } };
  if (lower.endsWith('.log')) return tryLog() || [];
  if (lower.endsWith('.ldb') || lower.endsWith('.sst')) return tryTable() || [];
  return tryTable() || [];
}
