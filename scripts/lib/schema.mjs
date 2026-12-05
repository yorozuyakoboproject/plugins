import { safeRelativePath } from './zip.mjs';

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;
const TEXT_DECODER = new TextDecoder('utf-8', { fatal: true });

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function decodeUtf8Json(bytes, label) {
  let text;
  try {
    text = TEXT_DECODER.decode(bytes);
  } catch {
    throw new Error(`${label} is not valid UTF-8.`);
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
}

export function runtimeImports(source) {
  const imports = [];
  const staticImports = /\b(?:import|export)\s+(?:[^"'`;]*?\s+from\s+)?["']([^"']+)["']/g;
  const dynamicImports = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const pattern of [staticImports, dynamicImports]) {
    for (const match of source.matchAll(pattern)) imports.push(match[1]);
  }
  return [...new Set(imports)];
}

export function normalizeLocalizedText(value, field) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    assert(trimmed.length > 0, `${field} cannot be empty.`);
    return { en: trimmed };
  }
  assert(isRecord(value), `${field} must be a string or localized object { en, zh-CN }.`);
  const en = typeof value.en === 'string' ? value.en.trim() : '';
  const zhCn = typeof value['zh-CN'] === 'string' ? value['zh-CN'].trim() : '';
  const zh = typeof value.zh === 'string' ? value.zh.trim() : '';
  assert(en.length > 0, `${field}.en is required.`);
  const out = { en };
  if (zhCn || zh) out['zh-CN'] = zhCn || zh;
  return out;
}

export function assertHttpsUrl(value, field, { allowLocalhost = false } = {}) {
  assert(typeof value === 'string' && value.trim().length > 0, `${field} is required.`);
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error(`${field} is not a valid URL.`);
  }
  const host = parsed.hostname.toLowerCase();
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (parsed.protocol !== 'https:' && !(allowLocalhost && parsed.protocol === 'http:' && isLocal)) {
    throw new Error(`${field} must use HTTPS${allowLocalhost ? ' (or HTTP on localhost)' : ''}.`);
  }
  assert(!parsed.username && !parsed.password, `${field} must not contain credentials.`);
  return parsed.href;
}

export function validatePluginMeta(raw, fallbackSlug, label = 'plugin.meta.json') {
  assert(isRecord(raw), `${label} must be an object.`);
  const slug = typeof raw.slug === 'string' && raw.slug.trim() ? raw.slug.trim() : fallbackSlug;
  assert(SLUG_PATTERN.test(slug), `${label}.slug "${slug}" must match /^[a-z0-9][a-z0-9-]{0,63}$/.`);
  const name = normalizeLocalizedText(raw.name, `${label}.name`);
  const summary = normalizeLocalizedText(raw.summary, `${label}.summary`);
  assert(
    Array.isArray(raw.tags) && raw.tags.every((t) => typeof t === 'string' && t.trim().length > 0),
    `${label}.tags must be an array of non-empty strings.`,
  );
  const tags = [...new Set(raw.tags.map((t) => t.trim()))];
  const author = typeof raw.author === 'string' ? raw.author.trim() : '';
  assert(author.length > 0, `${label}.author is required.`);
  const license = typeof raw.license === 'string' && raw.license.trim() ? raw.license.trim() : undefined;
  const homepage = raw.homepage ? assertHttpsUrl(raw.homepage, `${label}.homepage`) : undefined;
  const icon = raw.icon ? safeRelativePath(raw.icon, `${label}.icon`) : undefined;
  const kind = typeof raw.kind === 'string' && raw.kind.trim() ? raw.kind.trim() : undefined;
  return {
    slug,
    name,
    summary,
    tags,
    author,
    ...(license ? { license } : {}),
    ...(homepage ? { homepage } : {}),
    ...(icon ? { icon } : {}),
    ...(kind ? { kind } : {}),
  };
}

export function validateCommunityFile(raw, expectedHost, label = `community/${expectedHost}.json`) {
  assert(isRecord(raw), `${label} must be an object.`);
  assert(raw.schemaVersion === 1, `${label}.schemaVersion must be 1.`);
  assert(raw.host === expectedHost, `${label}.host must equal "${expectedHost}".`);
  assert(Array.isArray(raw.plugins), `${label}.plugins must be an array.`);

  const seenIds = new Set();
  const seenSlugs = new Set();
  const plugins = raw.plugins.map((entry, idx) => {
    const itemLabel = `${label}.plugins[${idx}]`;
    assert(isRecord(entry), `${itemLabel} must be an object.`);
    assert(typeof entry.id === 'string' && entry.id.trim().length > 0, `${itemLabel}.id is required.`);
    const id = entry.id.trim();
    assert(!seenIds.has(id), `${itemLabel} duplicates id "${id}".`);
    seenIds.add(id);

    assert(typeof entry.slug === 'string' && SLUG_PATTERN.test(entry.slug.trim()), `${itemLabel}.slug is invalid.`);
    const slug = entry.slug.trim();
    assert(!seenSlugs.has(slug), `${itemLabel} duplicates slug "${slug}".`);
    seenSlugs.add(slug);

    assert(
      typeof entry.version === 'string' && VERSION_PATTERN.test(entry.version.trim()),
      `${itemLabel}.version is invalid.`,
    );
    const version = entry.version.trim();

    assert(
      typeof entry.repo === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(entry.repo.trim()),
      `${itemLabel}.repo must be "owner/repo".`,
    );
    const repo = entry.repo.trim();

    const assetUrl = assertHttpsUrl(entry.assetUrl, `${itemLabel}.assetUrl`, { allowLocalhost: true });
    assert(
      typeof entry.sha256 === 'string' && SHA256_PATTERN.test(entry.sha256.trim()),
      `${itemLabel}.sha256 must be a 64-char lowercase hex string.`,
    );
    const sha256 = entry.sha256.trim();

    const name = normalizeLocalizedText(entry.name, `${itemLabel}.name`);
    const summary = normalizeLocalizedText(entry.summary, `${itemLabel}.summary`);
    const tags = Array.isArray(entry.tags)
      ? [...new Set(entry.tags.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim()))]
      : [];
    const author = typeof entry.author === 'string' && entry.author.trim() ? entry.author.trim() : repo.split('/')[0];
    const homepage = entry.homepage
      ? assertHttpsUrl(entry.homepage, `${itemLabel}.homepage`)
      : `https://github.com/${repo}`;
    const license = typeof entry.license === 'string' && entry.license.trim() ? entry.license.trim() : undefined;
    const kind = typeof entry.kind === 'string' && entry.kind.trim() ? entry.kind.trim() : undefined;

    return {
      id,
      slug,
      version,
      repo,
      assetUrl,
      sha256,
      name,
      summary,
      tags,
      author,
      homepage,
      ...(license ? { license } : {}),
      ...(kind ? { kind } : {}),
    };
  });

  return { schemaVersion: 1, host: expectedHost, plugins };
}

export function validateRegistryConfig(raw) {
  assert(isRecord(raw), 'registry.config.json must be an object.');
  assert(raw.schemaVersion === 1, 'registry.config.json schemaVersion must be 1.');
  const repository = assertHttpsUrl(raw.repository, 'registry.config.json repository');
  const baseUrl = assertHttpsUrl(raw.baseUrl, 'registry.config.json baseUrl', { allowLocalhost: true }).replace(
    /\/+$/,
    '',
  );
  assert(isRecord(raw.hosts), 'registry.config.json hosts must be an object.');
  const hosts = {};
  for (const [hostId, meta] of Object.entries(raw.hosts)) {
    assert(SLUG_PATTERN.test(hostId), `Invalid host id "${hostId}" in registry.config.json.`);
    assert(isRecord(meta), `Host config "${hostId}" must be an object.`);
    assert(
      meta.status === 'active' || meta.status === 'planned',
      `Host "${hostId}" status must be "active" or "planned".`,
    );
    hosts[hostId] = {
      id: hostId,
      name: normalizeLocalizedText(meta.name, `hosts.${hostId}.name`),
      status: meta.status,
      apiVersion: Number(meta.apiVersion ?? 1),
      manifestSchemaVersion: Number(meta.manifestSchemaVersion ?? 1),
    };
  }
  return { schemaVersion: 1, repository, baseUrl, hosts };
}

export function assertSafeVersionSegment(value, label = 'version') {
  assert(
    typeof value === 'string' && VERSION_PATTERN.test(value.trim()),
    `${label} "${String(value)}" must match ${VERSION_PATTERN}.`,
  );
  const normalized = value.trim();
  assert(normalized !== '.' && normalized !== '..', `${label} cannot be "." or "..".`);
  return normalized;
}

export function checkNoDuplicatePackagePaths(files) {
  const seen = new Set();
  for (const name of Object.keys(files)) {
    const normalized = safeRelativePath(name, 'package file');
    const lower = normalized.toLowerCase();
    assert(!seen.has(lower), `Package contains case-insensitive duplicate path "${normalized}".`);
    seen.add(lower);
  }
}
