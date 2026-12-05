import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build as viteBuild } from 'vite';
import { checkNoDuplicatePackagePaths, decodeUtf8Json, isRecord, runtimeImports } from '../../scripts/lib/schema.mjs';
import { safeRelativePath } from '../../scripts/lib/zip.mjs';

export const hostId = 'hakeidecode';

export const PACKAGE_LIMITS = {
  maxZipBytes: 32 * 1024 * 1024,
  maxExpandedBytes: 32 * 1024 * 1024,
  maxFiles: 256,
};

const KERNEL_SCHEMA_VERSION = 1;
const KERNEL_API_VERSION = 1;
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const COMPONENT_ID_PATTERN = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;
const SERVICE_PATTERN = /^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/;
const KINDS = new Set(['core', 'ui', 'decoder', 'driver']);

function stringList(input, field) {
  if (input === undefined) return [];
  if (!Array.isArray(input)) throw new Error(`Manifest ${field} must be an array.`);
  const seen = new Set();
  const out = [];
  for (const item of input) {
    if (typeof item !== 'string' || !SERVICE_PATTERN.test(item)) {
      throw new Error(`Invalid entry in manifest ${field}: ${String(item)}`);
    }
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

export function validateManifest(raw) {
  if (!isRecord(raw)) throw new Error('Plugin manifest must be a JSON object.');
  const schemaVersion = raw.schemaVersion ?? KERNEL_SCHEMA_VERSION;
  const apiVersion = raw.apiVersion ?? KERNEL_API_VERSION;
  if (schemaVersion !== KERNEL_SCHEMA_VERSION) {
    throw new Error(`Unsupported plugin schemaVersion: ${String(schemaVersion)}`);
  }
  if (apiVersion !== KERNEL_API_VERSION) {
    throw new Error(`Unsupported plugin apiVersion: ${String(apiVersion)}`);
  }
  if (typeof raw.id !== 'string' || !ID_PATTERN.test(raw.id)) {
    throw new Error(`Invalid plugin id: ${String(raw.id)}`);
  }
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.trim().length > 100) {
    throw new Error(`Invalid plugin name: ${String(raw.name)}`);
  }
  if (typeof raw.version !== 'string' || !raw.version.trim() || raw.version.trim().length > 40) {
    throw new Error(`Invalid plugin version: ${String(raw.version)}`);
  }
  if (typeof raw.kind !== 'string' || !KINDS.has(raw.kind)) {
    throw new Error(`Invalid plugin kind: ${String(raw.kind)}`);
  }

  const entry = safeRelativePath(raw.entry, 'manifest.entry');
  const workerEntry =
    raw.workerEntry === undefined ? undefined : safeRelativePath(raw.workerEntry, 'manifest.workerEntry');
  const style = raw.style === undefined ? undefined : safeRelativePath(raw.style, 'manifest.style');
  let assets;
  if (raw.assets !== undefined) {
    if (!Array.isArray(raw.assets)) throw new Error('Manifest assets must be an array.');
    assets = raw.assets.map((item, idx) => safeRelativePath(item, `manifest.assets[${idx}]`));
  }

  const inject = stringList(raw.inject, 'inject');
  const optional = stringList(raw.optional, 'optional');
  const provides = stringList(raw.provides, 'provides');
  const contracts = {};
  if (raw.contracts !== undefined) {
    if (!isRecord(raw.contracts)) throw new Error('Manifest contracts must be an object.');
    for (const [service, version] of Object.entries(raw.contracts)) {
      if (!SERVICE_PATTERN.test(service) || typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
        throw new Error(`Invalid contract for ${service}`);
      }
      contracts[service] = version;
    }
  }
  const order = raw.order === undefined ? 500 : Number(raw.order);
  if (!Number.isFinite(order)) throw new Error('Manifest order must be a finite number.');
  const description =
    typeof raw.description === 'string' && raw.description.trim() ? raw.description.trim().slice(0, 300) : undefined;
  const author = typeof raw.author === 'string' && raw.author.trim() ? raw.author.trim().slice(0, 80) : undefined;

  return {
    schemaVersion: 1,
    apiVersion: 1,
    id: raw.id,
    name: raw.name.trim(),
    version: raw.version.trim(),
    kind: raw.kind,
    entry,
    ...(workerEntry ? { workerEntry } : {}),
    ...(style ? { style } : {}),
    ...(assets?.length ? { assets } : {}),
    inject,
    optional,
    provides,
    contracts,
    order,
    ...(description ? { description } : {}),
    ...(author ? { author } : {}),
  };
}

function isDecoderComponent(value) {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    Boolean(value.descriptor) &&
    typeof value.descriptor.id === 'string' &&
    Boolean(value.ui) &&
    Array.isArray(value.ui.inputs) &&
    Array.isArray(value.ui.rows)
  );
}

function isDriverComponent(value) {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    Boolean(value.descriptor) &&
    typeof value.descriptor.id === 'string' &&
    Boolean(value.descriptor.capabilities) &&
    !value.ui
  );
}

function createMockWorkerSdk() {
  class ComponentError extends Error {
    constructor(key, params = {}) {
      super(key);
      this.key = key;
      this.params = params;
    }
  }
  return Object.freeze({
    Decoder: class {},
    EventRuntime: class {},
    BinaryStore: class {},
    resultMemory: (annotationsBytes = 0, framesBytes = 0, binaryBytes = 0) => ({
      annotationsBytes,
      framesBytes,
      binaryBytes,
      totalBytes: annotationsBytes + framesBytes + binaryBytes,
    }),
    createStandardWorker: (spec) => spec,
    OUTPUT_ANN: 0,
    OUTPUT_BINARY: 1,
    OUTPUT_LOGIC: 2,
    OUTPUT_META: 3,
    OUTPUT_PYTHON: 4,
    SRD_CONF_SAMPLERATE: 0,
    createSignalWindow: () => ({}),
    createValuesWindow: () => ({}),
    createPackedWindow: () => ({}),
    createEdgeWindow: () => ({}),
    createEdgesWindow: () => ({}),
    ComponentError,
    sampleRatio: (a, b) => Number(a) / Number(b),
    sampleIndex: (v) => BigInt(v),
    compareSamples: (a, b) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0),
    minSample: (a, b) => (a < b ? a : b),
    maxSample: (a, b) => (a > b ? a : b),
    validateDeviceConfiguration: () => {},
    resolveDeviceConfiguration: (_device, configuration) => ({ configuration, capabilities: {} }),
    defaultDeviceConfiguration: () => ({}),
    deviceChannelIndices: (configuration, kind) =>
      configuration[`${kind}ChannelIndices`] ??
      Array.from({ length: configuration[`${kind}Channels`] ?? 0 }, (_, i) => i),
    packedLogicSampleBytes: (chunk) =>
      chunk.encoding === 'raw16' ? 2 : chunk.encoding === 'raw24' ? 3 : chunk.encoding === 'raw32' ? 4 : 1,
    createSampleChunk: (chunk) => chunk,
  });
}

async function resolveFirstExisting(pluginDir, candidates) {
  for (const rel of candidates) {
    const full = path.join(pluginDir, rel);
    if ((await stat(full).catch(() => null))?.isFile()) return full;
  }
  return null;
}

async function bundleEntry({ pluginDir, entryFile, outDir, outFileName, emptyOutDir }) {
  await viteBuild({
    configFile: false,
    root: pluginDir,
    publicDir: false,
    logLevel: 'warn',
    build: {
      target: 'es2022',
      outDir,
      emptyOutDir,
      minify: false,
      sourcemap: false,
      reportCompressedSize: false,
      lib: {
        entry: entryFile,
        formats: ['es'],
        fileName: () => outFileName.replace(/\.js$/i, ''),
      },
      rolldownOptions: {
        external: [],
        output: {
          entryFileNames: outFileName,
          codeSplitting: false,
        },
      },
    },
  });
}

export async function build({ pluginDir, outDir }) {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const manifestFile = path.join(pluginDir, 'manifest.json');
  const hasManifestJson = (await stat(manifestFile).catch(() => null))?.isFile() ?? false;
  const rawStaticManifest = hasManifestJson ? decodeUtf8Json(await readFile(manifestFile), 'manifest.json') : null;

  const entrySource = await resolveFirstExisting(pluginDir, [
    'src/package-entry.ts',
    'src/package-entry.js',
    'src/index.ts',
    'src/index.js',
  ]);
  if (!entrySource) {
    throw new Error(`Missing plugin entry under ${pluginDir}/src/ (expected package-entry.ts or index.ts).`);
  }

  let initialEntryName = rawStaticManifest?.entry
    ? safeRelativePath(rawStaticManifest.entry, 'manifest.entry')
    : '__entry__.js';
  await bundleEntry({
    pluginDir,
    entryFile: entrySource,
    outDir,
    outFileName: initialEntryName,
    emptyOutDir: true,
  });

  const tempEntryPath = path.join(outDir, initialEntryName);
  const loadedMod = await import(`${pathToFileURL(tempEntryPath).href}?t=${Date.now()}`);
  const mergedManifestInput = {
    ...(loadedMod.manifest && typeof loadedMod.manifest === 'object' ? loadedMod.manifest : {}),
    ...(rawStaticManifest ?? {}),
  };
  const manifest = validateManifest(mergedManifestInput);

  if (initialEntryName !== manifest.entry) {
    const finalEntryPath = path.join(outDir, manifest.entry);
    await mkdir(path.dirname(finalEntryPath), { recursive: true });
    await writeFile(finalEntryPath, await readFile(tempEntryPath));
    await rm(tempEntryPath, { force: true });
  }

  if (manifest.workerEntry && manifest.workerEntry !== manifest.entry) {
    const workerSource = await resolveFirstExisting(pluginDir, ['src/worker.ts', 'src/worker.js']);
    if (!workerSource) {
      throw new Error(
        `Manifest declares distinct workerEntry "${manifest.workerEntry}", but src/worker.ts is missing.`,
      );
    }
    const workerOutDir = path.join(outDir, '.worker-tmp');
    await bundleEntry({
      pluginDir,
      entryFile: workerSource,
      outDir: workerOutDir,
      outFileName: path.basename(manifest.workerEntry),
      emptyOutDir: true,
    });
    const destWorker = path.join(outDir, manifest.workerEntry);
    await mkdir(path.dirname(destWorker), { recursive: true });
    await writeFile(destWorker, await readFile(path.join(workerOutDir, path.basename(manifest.workerEntry))));
    await rm(workerOutDir, { recursive: true, force: true });
  }

  for (const rel of [manifest.style, ...(manifest.assets ?? [])].filter(Boolean)) {
    const srcPath = path.resolve(pluginDir, rel);
    const dstPath = path.resolve(outDir, rel);
    const relFromRoot = path.relative(pluginDir, srcPath);
    if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
      throw new Error(`Referenced file "${rel}" escapes plugin directory.`);
    }
    await mkdir(path.dirname(dstPath), { recursive: true });
    await copyFile(srcPath, dstPath);
  }

  const manifestBytes = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(path.join(outDir, 'manifest.json'), manifestBytes);

  const files = Object.create(null);
  const packagePaths = new Set(
    ['manifest.json', manifest.entry, manifest.workerEntry, manifest.style, ...(manifest.assets ?? [])].filter(Boolean),
  );
  for (const rel of packagePaths) {
    files[rel] = new Uint8Array(await readFile(path.join(outDir, rel)));
  }

  const verified = await verifyPackage({ files, manifest });
  return { manifest, files, ...verified };
}

function validateComponentMessages(kind, id, component) {
  const prefix = `${kind}.${id}.`;
  const messages = component.messages;
  if (!isRecord(messages) || !isRecord(messages.en)) {
    throw new Error(`Component ${id} must provide messages.en.`);
  }
  if (typeof messages.en[`${prefix}name`] !== 'string' || !messages.en[`${prefix}name`].trim()) {
    throw new Error(`Component ${id} is missing messages.en["${prefix}name"].`);
  }
  for (const [locale, dict] of Object.entries(messages)) {
    if (locale !== 'en' && locale !== 'zh-CN') {
      throw new Error(`Unsupported component locale "${locale}" in ${id}.`);
    }
    if (!isRecord(dict)) throw new Error(`Component messages.${locale} must be an object.`);
    for (const [key, value] of Object.entries(dict)) {
      if (typeof value !== 'string') throw new Error(`Invalid message value for "${key}" in ${id}.`);
    }
  }
}

export async function verifyPackage({ files, manifest: inputManifest }) {
  if (!files['manifest.json']) throw new Error('Plugin package is missing manifest.json.');
  const manifest = validateManifest(inputManifest ?? decodeUtf8Json(files['manifest.json'], 'manifest.json'));
  checkNoDuplicatePackagePaths(files);

  const names = Object.keys(files);
  if (names.length > PACKAGE_LIMITS.maxFiles) {
    throw new Error(`Plugin package contains ${names.length} files (limit ${PACKAGE_LIMITS.maxFiles}).`);
  }
  const totalBytes = Object.values(files).reduce((sum, b) => sum + b.byteLength, 0);
  if (totalBytes > PACKAGE_LIMITS.maxExpandedBytes) {
    throw new Error(`Plugin package expanded size (${totalBytes} bytes) exceeds 32 MiB.`);
  }

  for (const requiredPath of [manifest.entry, manifest.workerEntry, manifest.style, ...(manifest.assets ?? [])].filter(
    Boolean,
  )) {
    if (!files[requiredPath]) {
      throw new Error(`Missing declared file "${requiredPath}" in package.`);
    }
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const [rel, bytes] of Object.entries(files)) {
    if (!/\.(?:m?js)$/i.test(rel)) continue;
    const source = decoder.decode(bytes);
    const imports = runtimeImports(source);
    for (const spec of imports) {
      if (!spec.startsWith('./') && !spec.startsWith('../')) {
        throw new Error(`File "${rel}" contains external runtime import "${spec}".`);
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

  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'hakei-verify-'));
  try {
    for (const [rel, bytes] of Object.entries(files)) {
      const target = path.join(tempDir, rel);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, bytes);
    }
    if (!files['package.json']) {
      await writeFile(path.join(tempDir, 'package.json'), '{"type":"module"}\n');
    }

    const entryMod = await import(`${pathToFileURL(path.join(tempDir, manifest.entry)).href}?t=${Date.now()}`);
    const workerMod =
      manifest.workerEntry && manifest.workerEntry !== manifest.entry
        ? await import(`${pathToFileURL(path.join(tempDir, manifest.workerEntry)).href}?t=${Date.now()}`)
        : entryMod;

    let component = entryMod.component ?? null;
    if (manifest.kind === 'driver' || manifest.kind === 'decoder') {
      if (manifest.kind === 'driver' && !isDriverComponent(component)) {
        throw new Error(`Driver plugin "${manifest.id}" must export a valid DriverDefinition component.`);
      }
      if (manifest.kind === 'decoder' && !isDecoderComponent(component)) {
        throw new Error(`Decoder plugin "${manifest.id}" must export a valid DecoderDefinition component.`);
      }
      const cid = component.descriptor.id;
      if (!COMPONENT_ID_PATTERN.test(cid)) {
        throw new Error(`Component descriptor.id "${cid}" is invalid.`);
      }
      validateComponentMessages(manifest.kind, cid, component);
      if (manifest.kind === 'decoder') {
        const annCount = component.descriptor.annotations?.length ?? 0;
        for (const row of component.ui.rows) {
          for (const cls of row.classes) {
            if (!Number.isInteger(cls) || cls < 0 || cls >= annCount) {
              throw new Error(`Decoder "${cid}" annotation class index ${cls} is out of bounds.`);
            }
          }
        }
      }

      if (!manifest.workerEntry) {
        throw new Error(`${manifest.kind} plugin "${manifest.id}" must declare workerEntry.`);
      }
      const mockSdk = createMockWorkerSdk();
      const worker =
        typeof workerMod.createWorker === 'function'
          ? await workerMod.createWorker(mockSdk)
          : (workerMod.worker ?? workerMod.default);
      if (!worker || typeof worker !== 'object' || worker.id !== cid) {
        throw new Error(`Worker exported by "${manifest.id}" must have id === "${cid}".`);
      }
      if (manifest.kind === 'driver' && typeof worker.createDevice !== 'function') {
        throw new Error(`Driver worker "${cid}" is missing createDevice().`);
      }
      if (
        manifest.kind === 'decoder' &&
        (typeof worker.createRuntime !== 'function' ||
          typeof worker.csvHeader !== 'string' ||
          typeof worker.csvRow !== 'function')
      ) {
        throw new Error(`Decoder worker "${cid}" must expose createRuntime(), csvHeader, and csvRow().`);
      }
    } else if (typeof entryMod.setup !== 'function') {
      throw new Error(`${manifest.kind} plugin "${manifest.id}" must export setup(ctx).`);
    }

    return { manifest, component };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export function extractHostMeta({ manifest, component }) {
  return {
    kind: manifest.kind,
    apiVersion: manifest.apiVersion,
    manifestSchemaVersion: manifest.schemaVersion,
    hostMeta: {
      hasWorker: Boolean(manifest.workerEntry || manifest.kind === 'decoder' || manifest.kind === 'driver'),
      ...(component?.descriptor?.id ? { componentId: component.descriptor.id } : {}),
    },
  };
}
