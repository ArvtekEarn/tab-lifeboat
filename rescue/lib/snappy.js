// Snappy raw-format decompressor (no framing). Enough for LevelDB blocks.
export function snappyDecompress(src) {
  let pos = 0, len = 0, shift = 0;
  for (;;) { const b = src[pos++]; len |= (b & 0x7f) << shift; if (b < 0x80) break; shift += 7; if (shift > 28) throw new Error('bad snappy length'); }
  const out = new Uint8Array(len); let op = 0;
  while (pos < src.length) {
    const tag = src[pos++]; const kind = tag & 3;
    if (kind === 0) {
      let n = tag >> 2;
      if (n >= 60) { const bytes = n - 59; n = 0; for (let i = 0; i < bytes; i++) n |= src[pos++] << (8 * i); }
      n += 1;
      if (pos + n > src.length || op + n > len) throw new Error('snappy literal overflow');
      out.set(src.subarray(pos, pos + n), op); pos += n; op += n;
    } else {
      let n, off;
      if (kind === 1) { n = ((tag >> 2) & 7) + 4; off = ((tag >> 5) << 8) | src[pos++]; }
      else if (kind === 2) { n = (tag >> 2) + 1; off = src[pos] | (src[pos + 1] << 8); pos += 2; }
      else { n = (tag >> 2) + 1; off = (src[pos] | (src[pos + 1] << 8) | (src[pos + 2] << 16) | (src[pos + 3] << 24)) >>> 0; pos += 4; }
      if (off === 0 || off > op || op + n > len) throw new Error('snappy bad copy');
      for (let i = 0; i < n; i++, op++) out[op] = out[op - off];
    }
  }
  if (op !== len) throw new Error('snappy short output');
  return out;
}
