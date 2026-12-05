import { createHash } from 'node:crypto';
import { safeRelativePath } from './zip.mjs';

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function hashFileMap(fileMap) {
  const entries = [];
  const aggregate = createHash('sha256');
  let size = 0;

  for (const rawName of Object.keys(fileMap).sort()) {
    const rel = safeRelativePath(rawName, 'package file');
    const raw = fileMap[rawName];
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    const digest = sha256Hex(bytes);
    entries.push([rel, digest]);
    size += bytes.byteLength;
    aggregate.update(`${rel}\0${digest}\n`);
  }

  return {
    files: Object.fromEntries(entries),
    size,
    sha256: aggregate.digest('hex'),
  };
}
