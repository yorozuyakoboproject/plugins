import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build as viteBuild } from 'vite';
import { checkNoDuplicatePackagePaths, decodeUtf8Json, isRecord, runtimeImports } from '../../scripts/lib/schema.mjs';
import { safeRelativePath } from '../../scripts/lib/zip.mjs';

export const hostId = 'dataflow';

export const PACKAGE_LIMITS = {
  maxEntryBytes: 4 * 1024 * 1024,
  maxManifestBytes: 64 * 1024,
  maxZipBytes: 8 * 1024 * 1024,
  maxExpandedBytes: 32 * 1024 * 1024,
  maxFiles: 256,
};

const SCHEMA_VERSION = 1;
const API_VERSION = 1;
const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,127}$/i;
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;
const RUNTIMES = new Set(['main', 'worker', 'hybrid']);
const KINDS = new Set(['widget', 'transport', 'codec', 'tool', 'theme', 'view', 'shell', 'plugin']);
const RESERVED_ID_PREFIXES = ['wb.kernel.', 'wb.plugin.'];
const ALLOWED_EXTERNAL_IMPORTS = new Set(['@workbench/sdk']);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function requiredString(value, field, maxLength) {
  assert(typeof value === 'string' && value.trim() !== '', `manifest.${field} is required.`);
  assert(value.length <= maxLength, `manifest.${field} exceeds max length (${maxLength}).`);
  return value.trim();
}

function optionalString(value, field, maxLength) {
  if (value === undefined) return undefined;
  assert(
    typeof value === 'string' && value.length <= maxLength,
    `manifest.${field} must be a string <= ${maxLength} chars.`,
  );
  return value.trim() || undefined;
}

function inferKind(manifest) {
  if (typeof manifest.kind === 'string' && KINDS.has(manifest.kind)) {
    return manifest.kind;
  }
  const c = manifest.contributes;
  if (isRecord(c)) {
    if (Array.isArray(c.widgets) && c.widgets.length > 0) return 'widget';
    if (Array.isArray(c.nodes) && c.nodes.length > 0) return 'tool';
    if (Array.isArray(c.themes) && c.themes.length > 0) return 'theme';
    if (Array.isArray(c.views) && c.views.length > 0) return 'view';
    if (Array.isArray(c.shells) && c.shells.length > 0) return 'shell';
  }
  return 'plugin';
}

export function validateManifest(raw) {
  assert(isRecord(raw), 'manifest.json must be a JSON object.');
  const schemaVersion = raw.schemaVersion ?? SCHEMA_VERSION;
  const apiVersion = raw.apiVersion ?? API_VERSION;
  assert(schemaVersion === SCHEMA_VERSION, `Unsupported dataflow schemaVersion: ${String(schemaVersion)}`);
  assert(apiVersion === API_VERSION, `Unsupported dataflow apiVersion: ${String(apiVersion)}`);

  const id = requiredString(raw.id, 'id', 128);
  assert(PLUGIN_ID_PATTERN.test(id), `Invalid plugin id: "${id}".`);
  for (const prefix of RESERVED_ID_PREFIXES) {
    assert(!id.startsWith(prefix), `External plugin id "${id}" cannot use reserved built-in prefix "${prefix}".`);
  }

  const name = requiredString(raw.name, 'name', 200);
  const version = requiredString(raw.version, 'version', 64);
  assert(VERSION_PATTERN.test(version), `Invalid plugin version: "${version}".`);
  const sdkVersion = optionalString(raw.sdkVersion, 'sdkVersion', 64) ?? '^1.0.0';
  const runtime = raw.runtime === undefined ? 'main' : raw.runtime;
  assert(typeof runtime === 'string' && RUNTIMES.has(runtime), `Invalid plugin runtime: "${String(runtime)}".`);

  const description = optionalString(raw.description, 'description', 4096);
  const author = optionalString(raw.author, 'author', 128);

  const entry = safeRelativePath(requiredString(raw.entry ?? 'index.js', 'entry', 1024), 'manifest.entry');
  assert(/\.(?:m?js)$/i.test(entry), 'manifest.entry must point to a .js or .mjs file.');

  const style =
    raw.style == null ? undefined : safeRelativePath(requiredString(raw.style, 'style', 1024), 'manifest.style');
  if (style) {
    assert(style.toLowerCase().endsWith('.css'), 'manifest.style must point to a .css file.');
    assert(style !== entry, 'manifest.entry and manifest.style must be different files.');
  }

  let assets;
  if (raw.assets !== undefined) {
    assert(Array.isArray(raw.assets), 'manifest.assets must be an array.');
    assert(raw.assets.length <= 256, 'manifest.assets cannot exceed 256 paths.');
    assets = raw.assets.map((item, idx) => safeRelativePath(item, `manifest.assets[${idx}]`));
    assert(new Set(assets).size === assets.length, 'manifest.assets cannot contain duplicate paths.');
    assert(
      !assets.includes(entry) && (!style || !assets.includes(style)),
      'entry and style must not appear in manifest.assets.',
    );
  }

  const kind = inferKind(raw);
  assert(KINDS.has(kind), `Unsupported plugin kind: "${kind}".`);

  const contributes = isRecord(raw.contributes) ? raw.contributes : undefined;
  const capabilities = isRecord(raw.capabilities) ? raw.capabilities : undefined;

  return {
    schemaVersion: SCHEMA_VERSION,
    apiVersion: API_VERSION,
    id,
    name,
    version,
    sdkVersion,
    runtime,
    kind,
    entry,
    ...(style ? { style } : {}),
    ...(assets?.length ? { assets } : {}),
    ...(description ? { description } : {}),
    ...(author ? { author } : {}),
    ...(contributes ? { contributes } : {}),
    ...(capabilities ? { capabilities } : {}),
  };
}

async function resolveFirstExisting(pluginDir, candidates) {
  for (const rel of candidates) {
    const full = path.join(pluginDir, rel);
    if ((await stat(full).catch(() => null))?.isFile()) return full;
  }
  return null;
}

const SDK_SHIM_DATA_URL = `data:text/javascript;base64,${Buffer.from(
  [
    'export function definePlugin(p) { return p; }',
    'export function isEnglishLang(lang) { return Boolean(lang && String(lang).toLowerCase().startsWith("en")); }',
    'export function bytesToHex(b) { return Array.from(b || [], (x) => x.toString(16).padStart(2, "0").toUpperCase()).join(" "); }',
    'export function decodeBytes(b) { return new TextDecoder().decode(b || new Uint8Array()); }',
    'export function encodeText(t) { return new TextEncoder().encode(String(t || "")); }',
    'export function parseHex() { return new Uint8Array(); }',
    'export function formatBytesPerSec(n) { return `${Math.round(n || 0)} B/s`; }',
  ].join('\n'),
  'utf8',
).toString('base64')}`;

function rewriteSdkImportForVerify(source) {
  return source.replace(/(\bfrom\s*|\bimport\s*\(\s*)(['"])@workbench\/sdk\2/g, `$1"${SDK_SHIM_DATA_URL}"`);
}

export async function build({ pluginDir, outDir }) {
  const manifestPath = path.join(pluginDir, 'manifest.json');
  const manifestBytes = await readFile(manifestPath);
  assert(manifestBytes.byteLength <= PACKAGE_LIMITS.maxManifestBytes, 'manifest.json cannot exceed 64 KiB.');
  const manifest = validateManifest(decodeUtf8Json(manifestBytes, 'manifest.json'));

  const sourceEntry = await resolveFirstExisting(pluginDir, [
    'src/index.ts',
    'src/index.tsx',
    'src/index.js',
    'src/index.mjs',
  ]);
  assert(sourceEntry, `Missing plugin source entry under ${pluginDir}/src/ (expected index.ts or index.js).`);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  await viteBuild({
    configFile: false,
    root: pluginDir,
    publicDir: false,
    appType: 'custom',
    logLevel: 'warn',
    build: {
      target: 'es2022',
      outDir,
      emptyOutDir: true,
      copyPublicDir: false,
      sourcemap: false,
      reportCompressedSize: false,
      minify: false,
      lib: {
        entry: sourceEntry,
        formats: ['es'],
        fileName: () => manifest.entry.replace(/\.m?js$/i, ''),
      },
      rolldownOptions: {
        external: ['@workbench/sdk'],
        output: {
          entryFileNames: manifest.entry,
          codeSplitting: false,
        },
      },
    },
  });

  if (manifest.style) {
    const srcStyle = path.resolve(pluginDir, manifest.style);
    assert(!path.relative(pluginDir, srcStyle).startsWith('..'), 'manifest.style escapes plugin directory.');
    const rawStyle = await readFile(srcStyle, 'utf8');
    assert(rawStyle.length > 0, 'manifest.style file is empty.');
    const destStyle = path.resolve(outDir, manifest.style);
    await mkdir(path.dirname(destStyle), { recursive: true });
    await writeFile(destStyle, rawStyle);
  }

  for (const assetRel of manifest.assets ?? []) {
    const srcAsset = path.resolve(pluginDir, assetRel);
    const destAsset = path.resolve(outDir, assetRel);
    assert(!path.relative(pluginDir, srcAsset).startsWith('..'), `Asset "${assetRel}" escapes plugin directory.`);
    const bytes = await readFile(srcAsset);
    assert(bytes.byteLength > 0, `Asset "${assetRel}" is empty.`);
    await mkdir(path.dirname(destAsset), { recursive: true });
    await copyFile(srcAsset, destAsset);
  }

  await writeFile(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const files = Object.create(null);
  const expectedFiles = new Set([
    'manifest.json',
    manifest.entry,
    ...(manifest.style ? [manifest.style] : []),
    ...(manifest.assets ?? []),
  ]);
  for (const rel of expectedFiles) {
    files[rel] = new Uint8Array(await readFile(path.join(outDir, rel)));
  }

  const verified = await verifyPackage({ files, manifest });
  return { manifest, files, ...verified };
}

export async function verifyPackage({ files, manifest: inputManifest }) {
  const manifestBytes = files['manifest.json'];
  assert(manifestBytes, 'Plugin package must contain manifest.json at its root.');
  assert(manifestBytes.byteLength <= PACKAGE_LIMITS.maxManifestBytes, 'manifest.json exceeds 64 KiB limit.');

  const manifest = validateManifest(inputManifest ?? decodeUtf8Json(manifestBytes, 'manifest.json'));
  checkNoDuplicatePackagePaths(files);

  const fileNames = Object.keys(files);
  assert(
    fileNames.length <= PACKAGE_LIMITS.maxFiles,
    `Plugin package contains more than ${PACKAGE_LIMITS.maxFiles} files.`,
  );
  const expandedBytes = Object.values(files).reduce((sum, b) => sum + b.byteLength, 0);
  assert(expandedBytes <= PACKAGE_LIMITS.maxExpandedBytes, 'Expanded plugin package exceeds 32 MiB limit.');

  const entryBytes = files[manifest.entry];
  assert(entryBytes, `Missing plugin entry "${manifest.entry}".`);
  assert(entryBytes.byteLength <= PACKAGE_LIMITS.maxEntryBytes, 'Plugin entry exceeds 4 MiB limit.');
  if (manifest.style) assert(files[manifest.style], `Missing plugin style "${manifest.style}".`);
  for (const asset of manifest.assets ?? []) {
    assert(files[asset], `Missing plugin asset "${asset}".`);
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const [rel, bytes] of Object.entries(files)) {
    if (!/\.(?:m?js)$/i.test(rel)) continue;
    const source = decoder.decode(bytes);
    const imports = runtimeImports(source);
    for (const spec of imports) {
      if (ALLOWED_EXTERNAL_IMPORTS.has(spec)) continue;
      if (!spec.startsWith('./') && !spec.startsWith('../')) {
        throw new Error(`File "${rel}" contains disallowed external runtime import "${spec}".`);
      }
      const target = safeRelativePath(
        path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec)),
        'import target',
      );
      if (!files[target]) {
        throw new Error(`File "${rel}" imports missing relative module "${spec}".`);
      }
    }
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'df-verify-'));
  try {
    await writeFile(path.join(tempDir, 'package.json'), '{"type":"module"}\n');
    for (const [rel, bytes] of Object.entries(files)) {
      const target = path.join(tempDir, rel);
      await mkdir(path.dirname(target), { recursive: true });
      if (/\.(?:m?js)$/i.test(rel)) {
        await writeFile(target, rewriteSdkImportForVerify(decoder.decode(bytes)), 'utf8');
      } else {
        await writeFile(target, bytes);
      }
    }

    const mod = await import(`${pathToFileURL(path.join(tempDir, manifest.entry)).href}?t=${Date.now()}`);
    const plugin = mod.default && typeof mod.default === 'object' ? mod.default : mod;
    assert(
      plugin && typeof plugin === 'object' && isRecord(plugin.manifest) && typeof plugin.setup === 'function',
      `DataFlow plugin "${manifest.id}" must export { manifest, setup(ctx) } (default or named).`,
    );
    assert(
      plugin.manifest.id === manifest.id,
      `Module manifest.id "${plugin.manifest.id}" must match manifest.json id "${manifest.id}".`,
    );
    assert(
      plugin.manifest.version === manifest.version,
      `Module manifest.version "${plugin.manifest.version}" must match manifest.json version "${manifest.version}".`,
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }

  return { manifest };
}

export function extractHostMeta({ manifest, meta }) {
  return {
    kind: meta?.kind ?? manifest.kind ?? 'plugin',
    apiVersion: manifest.apiVersion,
    manifestSchemaVersion: manifest.schemaVersion,
    hostMeta: {
      runtime: manifest.runtime,
      sdkVersion: manifest.sdkVersion,
      ...(manifest.contributes ? { contributes: manifest.contributes } : {}),
      ...(manifest.capabilities ? { capabilities: manifest.capabilities } : {}),
    },
  };
}
