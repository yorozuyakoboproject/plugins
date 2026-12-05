import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  distRoot,
  listOfficialPackages,
  loadHostAdapter,
  loadRegistryConfig,
  parseCliArgs,
  repoRoot,
} from './lib/hosts.mjs';
import { hashFileMap } from './lib/hash.mjs';
import { assertSafeVersionSegment, decodeUtf8Json, validatePluginMeta } from './lib/schema.mjs';
import { safeRelativePath } from './lib/zip.mjs';

const args = parseCliArgs(process.argv.slice(2));
const config = await loadRegistryConfig(typeof args['base-url'] === 'string' ? args['base-url'] : undefined);
const targetHost = typeof args.host === 'string' ? args.host : null;
const targetPlugin = typeof args.plugin === 'string' ? args.plugin : null;

const hostIds = Object.entries(config.hosts)
  .filter(([id, meta]) => meta.status === 'active' && (!targetHost || id === targetHost))
  .map(([id]) => id);

if (targetHost && !hostIds.length) {
  throw new Error(`Unknown or inactive host: ${targetHost}`);
}

const cacheRoot = path.join(repoRoot, '.cache', 'build');
const stageRoot = path.join(repoRoot, '.cache', 'stage');
let builtCount = 0;

for (const hostId of hostIds) {
  const adapter = await loadHostAdapter(hostId);
  const packages = await listOfficialPackages(hostId);
  const selected = targetPlugin ? packages.filter((pkg) => pkg.slug === targetPlugin) : packages;

  if (!targetPlugin) {
    await rm(path.join(cacheRoot, hostId), { recursive: true, force: true });
    await rm(path.join(distRoot, hostId, 'official'), { recursive: true, force: true });
  }
  await mkdir(path.join(cacheRoot, hostId), { recursive: true });

  for (const pkg of selected) {
    const metaBytes = await readFile(path.join(pkg.dir, 'plugin.meta.json'));
    const meta = validatePluginMeta(decodeUtf8Json(metaBytes, `${hostId}/${pkg.slug}/plugin.meta.json`), pkg.slug);
    const stageDir = path.join(stageRoot, hostId, meta.slug);
    await rm(stageDir, { recursive: true, force: true });
    await mkdir(stageDir, { recursive: true });

    const built = await adapter.build({ pluginDir: pkg.dir, outDir: stageDir, meta });
    const version = assertSafeVersionSegment(built.manifest.version, `${hostId}/${meta.slug} manifest.version`);
    const packageDir = `official/${meta.slug}/${version}`;
    const outDir = path.join(distRoot, hostId, packageDir);
    await rm(path.join(distRoot, hostId, 'official', meta.slug), { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });

    const writtenFiles = Object.create(null);
    for (const rawName of Object.keys(built.files).sort()) {
      const rel = safeRelativePath(rawName, `${hostId}/${meta.slug} built file`);
      const bytes =
        built.files[rawName] instanceof Uint8Array ? built.files[rawName] : new Uint8Array(built.files[rawName]);
      const dest = path.join(outDir, rel);
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, bytes);
      writtenFiles[rel] = bytes;
    }

    if (meta.icon && !writtenFiles[meta.icon]) {
      const srcIcon = path.resolve(pkg.dir, meta.icon);
      const relIcon = path.relative(pkg.dir, srcIcon);
      if (relIcon.startsWith('..') || path.isAbsolute(relIcon)) {
        throw new Error(`Icon "${meta.icon}" escapes plugin directory.`);
      }
      const destIcon = path.join(outDir, meta.icon);
      await mkdir(path.dirname(destIcon), { recursive: true });
      await copyFile(srcIcon, destIcon);
    }

    await rm(stageDir, { recursive: true, force: true });

    const { files: fileHashes, size, sha256 } = hashFileMap(writtenFiles);
    const hostInfo = adapter.extractHostMeta({
      manifest: built.manifest,
      files: writtenFiles,
      component: built.component,
      meta,
    });

    const record = {
      id: built.manifest.id,
      slug: meta.slug,
      tier: 'official',
      host: hostId,
      kind: hostInfo.kind,
      version,
      apiVersion: hostInfo.apiVersion,
      manifestSchemaVersion: hostInfo.manifestSchemaVersion,
      name: meta.name,
      summary: meta.summary,
      tags: meta.tags,
      author: meta.author,
      ...(meta.homepage ? { homepage: meta.homepage } : {}),
      ...(meta.license ? { license: meta.license } : {}),
      packageDir,
      manifestFile: `${packageDir}/manifest.json`,
      ...(meta.icon ? { iconFile: `${packageDir}/${meta.icon}` } : {}),
      files: fileHashes,
      size,
      sha256,
      hostMeta: hostInfo.hostMeta,
    };

    await writeFile(path.join(cacheRoot, hostId, `${meta.slug}.json`), `${JSON.stringify(record, null, 2)}\n`);
    builtCount++;
    console.log(
      `[build] ${hostId}/${meta.slug} (${built.manifest.id}@${version}, ${Object.keys(fileHashes).length} files, ${size} B)`,
    );
  }
}

console.log(`[build] Built ${builtCount} official plugin package(s).`);
