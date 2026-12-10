// Minimal ustar writer + zstd, producing the same bundle shape pruf uploads
// to the AgentSkillsPro marketplace (a tar of the skill folder, zstd-compressed).

import zlib from 'node:zlib';
import { createHash } from 'node:crypto';

function header(name, size, mtime) {
  const h = Buffer.alloc(512, 0);
  const put = (str, off, len) => h.write(str, off, Math.min(Buffer.byteLength(str), len), 'utf8');
  const octal = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
  if (Buffer.byteLength(name) > 100) throw new Error(`path too long for a tar entry: ${name}`);
  put(name, 0, 100);
  put(octal(0o644, 8), 100, 8);
  put(octal(0, 8), 108, 8);
  put(octal(0, 8), 116, 8);
  put(octal(size, 12), 124, 12);
  put(octal(mtime, 12), 136, 12);
  h.fill(' ', 148, 156); // checksum placeholder
  put('0', 156, 1);
  put('ustar\0', 257, 6);
  put('00', 263, 2);
  let sum = 0;
  for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}

/** files: [{ path, content }] -> tar bytes. Deterministic (fixed mtime). */
export function tar(files, mtime = 0) {
  const parts = [];
  for (const f of files) {
    const data = Buffer.from(f.content, 'utf8');
    parts.push(header(f.path, data.length, mtime), data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad, 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  return Buffer.concat(parts);
}

export function zstd(buf) {
  if (typeof zlib.zstdCompressSync !== 'function') {
    throw new Error(`zstd needs Node 22.15 or newer (this is ${process.versions.node})`);
  }
  return zlib.zstdCompressSync(buf, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 19 } });
}

export function bundle(files) {
  const bytes = zstd(tar(files));
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}
