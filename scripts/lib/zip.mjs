import { zipSync, unzipSync } from 'fflate';

const DETERMINISTIC_MTIME = new Date(1980, 0, 1, 0, 0, 0);

function hasControlChars(value) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function safeRelativePath(value, label = 'path') {
  if (typeof value !== 'string') throw new Error(`${label} must be a string.`);
  if (!value || value.length > 1024)
    throw new Error(`${label} must be a non-empty path no longer than 1024 characters.`);
  if (value !== value.trim()) throw new Error(`${label} must not start or end with whitespace.`);
  if (value.includes('\\')) throw new Error(`${label} must use forward slashes.`);
  if (hasControlChars(value)) throw new Error(`${label} contains control characters.`);
  if (value.includes('?') || value.includes('#')) throw new Error(`${label} must not contain a query or fragment.`);

  let normalized = value;
  while (normalized.startsWith('./')) normalized = normalized.slice(2);
  if (
    !normalized ||
    normalized.startsWith('/') ||
    /^[A-Za-z]:/.test(normalized) ||
    /^[A-Za-z][A-Za-z0-9+.-]*:/.test(normalized)
  ) {
    throw new Error(`${label} must be a relative path inside the package.`);
  }
  validateSegments(normalized, label);
  if (normalized.includes('%')) {
    let decoded;
    try {
      decoded = decodeURIComponent(normalized);
    } catch {
      throw new Error(`${label} contains invalid percent-encoding.`);
    }
    if (decoded.includes('\\') || decoded.startsWith('/') || /^[A-Za-z]:/.test(decoded)) {
      throw new Error(`${label} must not decode to an absolute path.`);
    }
    validateSegments(decoded, label);
  }
  return normalized;
}

function validateSegments(path, label) {
  const segments = path.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..' || seg.includes(':'))) {
    throw new Error(`${label} contains an unsafe path segment.`);
  }
}

export function buildDeterministicZip(fileMap, { maxBytes = 8 * 1024 * 1024 } = {}) {
  const entries = Object.create(null);
  for (const name of Object.keys(fileMap).sort()) {
    const normalized = safeRelativePath(name, 'zip entry');
    const bytes = fileMap[name];
    entries[normalized] = [
      bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
      { mtime: DETERMINISTIC_MTIME, level: 9 },
    ];
  }
  const zip = zipSync(entries, { mtime: DETERMINISTIC_MTIME, level: 9 });
  if (zip.byteLength > maxBytes) {
    throw new Error(`Plugin ZIP (${zip.byteLength} bytes) exceeds limit (${maxBytes} bytes).`);
  }
  return zip;
}

export function extractZipPackage(
  data,
  { maxCompressedBytes = 32 * 1024 * 1024, maxExpandedBytes = 32 * 1024 * 1024, maxFiles = 256 } = {},
) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength > maxCompressedBytes) {
    throw new Error(`Plugin ZIP (${bytes.byteLength} bytes) exceeds compressed limit (${maxCompressedBytes} bytes).`);
  }
  const extracted = unzipSync(bytes, {
    filter: (file) => !file.name.endsWith('/') && !file.name.startsWith('__MACOSX/'),
  });

  const rawFiles = Object.create(null);
  const seenLower = new Set();
  let totalBytes = 0;
  let count = 0;
  for (const [rawName, content] of Object.entries(extracted)) {
    const normalized = safeRelativePath(rawName, 'ZIP entry');
    const lower = normalized.toLowerCase();
    if (seenLower.has(lower)) throw new Error(`Plugin ZIP contains duplicate path "${normalized}".`);
    seenLower.add(lower);
    count++;
    totalBytes += content.byteLength;
    if (count > maxFiles) throw new Error(`Plugin ZIP contains more than ${maxFiles} files.`);
    if (totalBytes > maxExpandedBytes) throw new Error(`Plugin ZIP expanded size exceeds ${maxExpandedBytes} bytes.`);
    rawFiles[normalized] = content;
  }

  return flattenSingleRootDir(rawFiles);
}

function flattenSingleRootDir(files) {
  if (files['manifest.json']) return files;
  const paths = Object.keys(files);
  if (!paths.length) throw new Error('Plugin ZIP is empty.');
  const roots = new Set(paths.map((item) => item.split('/')[0]));
  if (roots.size !== 1) return files;
  const prefix = [...roots][0];
  if (!files[`${prefix}/manifest.json`]) return files;

  const flattened = Object.create(null);
  const seenLower = new Set();
  for (const [path, bytes] of Object.entries(files)) {
    const rel = safeRelativePath(path.slice(prefix.length + 1), 'ZIP entry');
    const lower = rel.toLowerCase();
    if (seenLower.has(lower)) throw new Error(`Plugin ZIP contains duplicate path after flattening: "${rel}".`);
    seenLower.add(lower);
    flattened[rel] = bytes;
  }
  return flattened;
}
