import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { svelte, vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { build as viteBuild } from 'vite';
import { checkNoDuplicatePackagePaths, decodeUtf8Json, isRecord, runtimeImports } from '../../scripts/lib/schema.mjs';
import { safeRelativePath } from '../../scripts/lib/zip.mjs';

export const hostId = 'yorozuyakobo';

export const PACKAGE_LIMITS = {
  maxEntryBytes: 4 * 1024 * 1024,
  maxManifestBytes: 64 * 1024,
  maxZipBytes: 8 * 1024 * 1024,
  maxExpandedBytes: 32 * 1024 * 1024,
  maxFiles: 256,
};

const PLUGIN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;
const SERVICE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/;
const CAPABILITY_NAME_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/;
const PIN_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const MODE_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const HOST_PERMISSION_KEYS = ['device', 'transport', 'managePlugins'];
const RESERVED_CONTEXT_NAMES = new Set([
  'manifest',
  'signal',
  'permissions',
  'storage',
  'assets',
  'logger',
  'effect',
  'provide',
  'get',
  'has',
]);

const sdkEntry = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'sdk/index.ts');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function requiredString(value, field, maxLength) {
  assert(typeof value === 'string' && value.trim() !== '', `manifest.${field} is required.`);
  assert(value.length <= maxLength, `manifest.${field} is too long.`);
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

function serviceNames(value, field) {
  assert(Array.isArray(value), `manifest.${field} must be an array.`);
  assert(value.length <= 256, `manifest.${field} cannot contain more than 256 entries.`);
  const seen = new Set();
  for (const name of value) {
    assert(
      typeof name === 'string' && SERVICE_NAME_PATTERN.test(name),
      `manifest.${field} contains invalid service "${name}".`,
    );
    assert(!RESERVED_CONTEXT_NAMES.has(name), `manifest.${field} cannot use reserved name "${name}".`);
    assert(!seen.has(name), `manifest.${field} contains duplicate service "${name}".`);
    seen.add(name);
  }
  return [...value];
}

function validateNumberSelector(value, label, maxItems, maxValue) {
  if (value === '*') return '*';
  assert(
    Array.isArray(value) &&
      value.length > 0 &&
      value.length <= maxItems &&
      value.every((n) => Number.isInteger(n) && n >= 0 && n <= maxValue),
    `Invalid ${label}.`,
  );
  return [...new Set(value)];
}

function validateStringSelector(value, label, maxItems, pattern) {
  if (value === '*') return '*';
  assert(
    Array.isArray(value) &&
      value.length > 0 &&
      value.length <= maxItems &&
      value.every((s) => typeof s === 'string' && pattern.test(s)),
    `Invalid ${label}.`,
  );
  return [...new Set(value)];
}

function validatePermissions(raw) {
  assert(isRecord(raw), 'Invalid plugin permissions.');
  const allowedTop = new Set([...HOST_PERMISSION_KEYS, 'capabilities']);
  assert(
    Object.keys(raw).every((k) => allowedTop.has(k)),
    'Unknown plugin permission key.',
  );

  const out = {};
  for (const key of HOST_PERMISSION_KEYS) {
    if (raw[key] === undefined) continue;
    assert(typeof raw[key] === 'boolean', `Invalid ${key} permission.`);
    if (raw[key]) out[key] = true;
  }
  if (raw.capabilities !== undefined) {
    assert(isRecord(raw.capabilities), 'Invalid capability permissions.');
    const entries = Object.entries(raw.capabilities);
    assert(entries.length <= 32, 'Too many capability permissions.');
    if (entries.length) {
      const caps = {};
      for (const [name, scope] of entries) {
        assert(CAPABILITY_NAME_PATTERN.test(name), `Invalid capability name "${name}".`);
        assert(isRecord(scope), `Invalid ${name} capability permission.`);
        assert(
          Object.keys(scope).every((k) => ['hardware', 'instances', 'pins', 'addresses', 'modes'].includes(k)),
          `Unknown field in ${name} capability permission.`,
        );
        const grant = {};
        if (scope.hardware !== undefined) {
          assert(
            typeof scope.hardware === 'string' && PLUGIN_ID_PATTERN.test(scope.hardware),
            `Invalid ${name} hardware binding.`,
          );
          grant.hardware = scope.hardware;
        }
        if (scope.instances !== undefined)
          grant.instances = validateNumberSelector(scope.instances, `${name}.instances`, 256, 0xffff);
        if (scope.pins !== undefined)
          grant.pins = validateStringSelector(scope.pins, `${name}.pins`, 512, PIN_NAME_PATTERN);
        if (scope.addresses !== undefined)
          grant.addresses = validateNumberSelector(scope.addresses, `${name}.addresses`, 1024, 0x3ff);
        if (scope.modes !== undefined)
          grant.modes = validateStringSelector(scope.modes, `${name}.modes`, 64, MODE_NAME_PATTERN);
        assert(
          grant.instances !== undefined ||
            grant.pins !== undefined ||
            grant.addresses !== undefined ||
            grant.modes !== undefined,
          `Capability permission "${name}" must specify at least one scope.`,
        );
        caps[name] = grant;
      }
      out.capabilities = caps;
    }
  }
  return out;
}

export function validateManifest(raw) {
  assert(isRecord(raw), 'manifest.json must be an object.');
  assert(raw.schemaVersion === 2, 'manifest.schemaVersion must be 2.');
  assert(raw.apiVersion === 2, 'manifest.apiVersion must be 2.');
  assert(!('required' in raw), 'manifest.required is no longer supported.');

  const id = requiredString(raw.id, 'id', 128);
  assert(PLUGIN_ID_PATTERN.test(id), 'manifest.id is invalid.');
  const name = requiredString(raw.name, 'name', 200);
  const version = requiredString(raw.version, 'version', 64);
  assert(VERSION_PATTERN.test(version), 'manifest.version contains unsupported characters.');

  const description = optionalString(raw.description, 'description', 4096);
  const author = optionalString(raw.author, 'author', 256);
  const homepage = optionalString(raw.homepage, 'homepage', 2048);
  const icon = optionalString(raw.icon, 'icon', 256);

  const inject = serviceNames(raw.inject, 'inject');
  const provides = serviceNames(raw.provides, 'provides');
  const optional = raw.optional === undefined ? [] : serviceNames(raw.optional, 'optional');
  assert(!provides.includes('host'), 'host is owned by the kernel.');
  assert(!inject.some((n) => provides.includes(n)), 'A service cannot be both injected and provided.');
  assert(!optional.some((n) => inject.includes(n) || provides.includes(n)), 'optional services must be distinct.');

  const names = [...inject, ...provides, ...optional];
  assert(isRecord(raw.contracts), 'manifest.contracts is required.');
  assert(
    Object.keys(raw.contracts).every((n) => names.includes(n)),
    'Undeclared contract in manifest.contracts.',
  );
  const contracts = {};
  for (const service of names) {
    const ver = raw.contracts[service];
    assert(Number.isSafeInteger(ver) && ver > 0, `Missing or invalid contract version for ${service}.`);
    contracts[service] = ver;
  }

  let order = 1000;
  if (raw.order !== undefined) {
    assert(typeof raw.order === 'number' && Number.isFinite(raw.order), 'manifest.order must be a finite number.');
    order = raw.order;
  }

  const entry = safeRelativePath(requiredString(raw.entry, 'entry', 1024), 'manifest.entry');
  assert(entry.toLowerCase().endsWith('.js'), 'manifest.entry must point to a .js file.');
  const style =
    raw.style == null ? undefined : safeRelativePath(requiredString(raw.style, 'style', 1024), 'manifest.style');
  assert(raw.assets == null || Array.isArray(raw.assets), 'manifest.assets must be an array.');
  assert(raw.assets == null || raw.assets.length <= 256, 'manifest.assets cannot contain more than 256 paths.');
  const assets = raw.assets?.map((item, idx) => safeRelativePath(item, `manifest.assets[${idx}]`));
  if (assets) {
    assert(new Set(assets).size === assets.length, 'manifest.assets cannot contain duplicate paths.');
  }
  assert(!style || style !== entry, 'manifest.entry and manifest.style must be different files.');
  assert(
    !assets || (!assets.includes(entry) && (!style || !assets.includes(style))),
    'entry and style must not appear in assets.',
  );

  const permissions = validatePermissions(raw.permissions ?? {});

  return {
    schemaVersion: 2,
    apiVersion: 2,
    id,
    name,
    version,
    ...(description ? { description } : {}),
    ...(author ? { author } : {}),
    ...(homepage ? { homepage } : {}),
    ...(icon ? { icon } : {}),
    order,
    entry,
    ...(style ? { style } : {}),
    ...(assets?.length ? { assets } : {}),
    inject,
    provides,
    permissions,
    contracts,
    optional,
  };
}

export async function build({ pluginDir, outDir }) {
  const manifestPath = path.join(pluginDir, 'manifest.json');
  const manifestBytes = await readFile(manifestPath);
  assert(manifestBytes.byteLength <= PACKAGE_LIMITS.maxManifestBytes, 'manifest.json cannot exceed 64 KiB.');
  const manifest = validateManifest(decodeUtf8Json(manifestBytes, 'manifest.json'));

  const sourceEntry = path.join(pluginDir, 'src', 'index.ts');
  assert((await stat(sourceEntry).catch(() => null))?.isFile(), 'Plugin source entry src/index.ts is missing.');

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const built = await viteBuild({
    configFile: false,
    root: pluginDir,
    publicDir: false,
    appType: 'custom',
    logLevel: 'warn',
    resolve: {
      alias: {
        '@yorozuyakobo/sdk': sdkEntry,
      },
    },
    plugins: [
      svelte({
        configFile: false,
        preprocess: vitePreprocess(),
      }),
    ],
    build: {
      target: 'es2022',
      outDir,
      emptyOutDir: true,
      copyPublicDir: false,
      sourcemap: false,
      cssCodeSplit: false,
      reportCompressedSize: false,
      minify: 'oxc',
      lib: {
        entry: sourceEntry,
        formats: ['es'],
        fileName: () => manifest.entry.replace(/\.js$/i, ''),
      },
      rolldownOptions: {
        external: [],
        output: {
          entryFileNames: manifest.entry,
          codeSplitting: false,
        },
      },
    },
  });

  const outputs = Array.isArray(built) ? built : [built];
  const generatedStyles = outputs.flatMap((output) =>
    output.output
      .filter((file) => file.type === 'asset' && file.fileName.endsWith('.css'))
      .map((file) => (typeof file.source === 'string' ? file.source : new TextDecoder().decode(file.source))),
  );
  // Remove auto-emitted Vite CSS files before writing merged style artifact
  for (const output of outputs) {
    for (const file of output.output) {
      if (file.type === 'asset' && file.fileName.endsWith('.css')) {
        await rm(path.join(outDir, file.fileName), { force: true });
      }
    }
  }

  const styles = [];
  if (manifest.style) {
    const srcStyle = path.resolve(pluginDir, manifest.style);
    assert(!path.relative(pluginDir, srcStyle).startsWith('..'), 'manifest.style escapes plugin directory.');
    const rawStyle = await readFile(srcStyle, 'utf8');
    assert(rawStyle.length > 0, 'manifest.style file is empty.');
    styles.push(rawStyle);
  }
  styles.push(...generatedStyles);
  const outputStylePath = manifest.style ?? (styles.length ? `${manifest.id}.css` : undefined);
  if (outputStylePath) {
    const destStyle = path.resolve(outDir, outputStylePath);
    await mkdir(path.dirname(destStyle), { recursive: true });
    await writeFile(destStyle, styles.join('\n'));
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

  const normalizedManifest = {
    ...manifest,
    ...(outputStylePath ? { style: outputStylePath } : {}),
  };
  await writeFile(path.join(outDir, 'manifest.json'), `${JSON.stringify(normalizedManifest, null, 2)}\n`);

  const files = Object.create(null);
  const expectedFiles = new Set([
    'manifest.json',
    normalizedManifest.entry,
    ...(normalizedManifest.style ? [normalizedManifest.style] : []),
    ...(normalizedManifest.assets ?? []),
  ]);
  for (const rel of expectedFiles) {
    files[rel] = new Uint8Array(await readFile(path.join(outDir, rel)));
  }

  const verified = await verifyPackage({ files, manifest: normalizedManifest });
  return { manifest: normalizedManifest, files, ...verified };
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

  const entrySource = new TextDecoder('utf-8', { fatal: true }).decode(entryBytes);
  const imports = runtimeImports(entrySource);
  assert(imports.length === 0, `Built entry must be self-contained; found imports: ${imports.join(', ')}`);

  // Best-effort export sanity check in Node (skipping DOM-dependent module top-level errors if any)
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'yk-verify-'));
  try {
    await writeFile(path.join(tempDir, 'package.json'), '{"type":"module"}\n');
    const tempEntry = path.join(tempDir, manifest.entry);
    await mkdir(path.dirname(tempEntry), { recursive: true });
    await writeFile(tempEntry, entryBytes);
    try {
      const mod = await import(`${pathToFileURL(tempEntry).href}?t=${Date.now()}`);
      const applyFn = mod.apply ?? mod.default?.apply;
      if (typeof applyFn !== 'function') {
        throw new Error(`Plugin "${manifest.id}" must export apply(ctx) or default.apply(ctx).`);
      }
    } catch (error) {
      if (
        !(
          error instanceof ReferenceError &&
          /\b(?:window|document|navigator|HTMLElement|localStorage)\b/.test(error.message)
        )
      ) {
        throw error;
      }
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }

  return { manifest };
}

export function extractHostMeta({ manifest, meta }) {
  const inferredKind = manifest.provides.length > 0 ? 'service' : manifest.style ? 'ui' : 'plugin';
  return {
    kind: meta?.kind ?? inferredKind,
    apiVersion: manifest.apiVersion,
    manifestSchemaVersion: manifest.schemaVersion,
    hostMeta: {
      inject: manifest.inject,
      provides: manifest.provides,
      permissions: manifest.permissions ?? {},
    },
  };
}
