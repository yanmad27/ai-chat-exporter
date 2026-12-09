// Minimal store-only (method 0) zip writer. No ZIP64: oversize input is rejected with an explicit error.

export const MAX_ZIP_BYTES = 200 * 1024 * 1024;
const MAX_ENTRIES = 0xffff;
const U32 = 0x100000000;
// Fixed, valid DOS timestamp: 2026-01-01 00:00:00.
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
const DOS_TIME = 0;

export class ZipError extends Error {
  constructor(code) { super(code); this.name = 'ZipError'; this.code = code; }
}

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** Unsigned CRC-32 of a byte array. */
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const enc = new TextEncoder();

/** Fixed per-archive and per-entry overhead (no extra fields), for budgeting. */
export const EOCD_BYTES = 22;
export const entryOverhead = (nameBytes) => 30 + 46 + 2 * nameBytes;

/**
 * Store-only archive as an array of parts (no concatenated copy): per entry a local header, then the
 * caller's data array as is, then one central-directory part. `new Blob(parts)` is the intended consumer.
 * @param {{name:string, data:Uint8Array|string}[]} entries
 * @param {{maxBytes?:number}} [opts] cap on the WHOLE archive
 * @returns {{parts:Uint8Array[], size:number}}
 */
export function createZipParts(entries, { maxBytes = MAX_ZIP_BYTES } = {}) {
  if (entries.length >= MAX_ENTRIES) throw new ZipError('zip64'); // 65535 is the ZIP64 sentinel
  const items = entries.map((e) => {
    const name = enc.encode(e.name);
    const data = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    if (name.length > 0xffff) throw new ZipError('name-too-long');
    return { name, data, crc: crc32(data) };
  });
  let total = EOCD_BYTES;
  for (const it of items) {
    total += entryOverhead(it.name.length) + it.data.length;
    if (total >= U32) throw new ZipError('zip64');
    if (total > maxBytes) throw new ZipError('too-large');
  }
  const parts = [];
  const offsets = [];
  let off = 0;
  for (const it of items) {
    const h = new Uint8Array(30 + it.name.length);
    const dv = new DataView(h.buffer);
    dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true); dv.setUint16(8, 0, true);
    dv.setUint16(10, DOS_TIME, true); dv.setUint16(12, DOS_DATE, true);
    dv.setUint32(14, it.crc, true); dv.setUint32(18, it.data.length, true); dv.setUint32(22, it.data.length, true);
    dv.setUint16(26, it.name.length, true); dv.setUint16(28, 0, true);
    h.set(it.name, 30);
    offsets.push(off);
    parts.push(h, it.data);
    off += h.length + it.data.length;
  }
  const cdSize = items.reduce((n, it) => n + 46 + it.name.length, 0);
  const cd = new Uint8Array(cdSize + EOCD_BYTES);
  const dv = new DataView(cd.buffer);
  let p = 0;
  items.forEach((it, i) => {
    dv.setUint32(p, 0x02014b50, true); dv.setUint16(p + 4, 20, true); dv.setUint16(p + 6, 20, true); dv.setUint16(p + 8, 0x0800, true);
    dv.setUint16(p + 10, 0, true); dv.setUint16(p + 12, DOS_TIME, true); dv.setUint16(p + 14, DOS_DATE, true);
    dv.setUint32(p + 16, it.crc, true); dv.setUint32(p + 20, it.data.length, true); dv.setUint32(p + 24, it.data.length, true);
    dv.setUint16(p + 28, it.name.length, true); dv.setUint32(p + 42, offsets[i], true);
    cd.set(it.name, p + 46);
    p += 46 + it.name.length;
  });
  dv.setUint32(p, 0x06054b50, true); dv.setUint16(p + 8, items.length, true); dv.setUint16(p + 10, items.length, true);
  dv.setUint32(p + 12, cdSize, true); dv.setUint32(p + 16, off, true);
  parts.push(cd);
  return { parts, size: total };
}

/** Single-buffer variant (tests, small archives). */
export function createZip(entries, opts) {
  const { parts, size } = createZipParts(entries, opts);
  const out = new Uint8Array(size);
  let p = 0;
  for (const x of parts) { out.set(x, p); p += x.length; }
  return out;
}

/**
 * Case-insensitively unique file name. `used` holds lowercase names and is updated.
 * Suffixes are checked against `used` too, so a title that already looks like "x (2)" cannot collide.
 */
export function uniqueName(name, used) {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let candidate = name;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}
