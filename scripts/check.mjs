import { execFileSync } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  distRoot,
  listOfficialPackages,
  loadCommunityManifest,
  loadHostAdapter,
  loadRegistryConfig,
  parseCliArgs,
  repoRoot,
} from './lib/hosts.mjs';
import { hashFileMap, sha256Hex } from './lib/hash.mjs';
import { decodeUtf8Json, isRecord, validatePluginMeta } from './lib/schema.mjs';
import { safeRelativePath } from './lib/zip.mjs';

const args = parseCliArgs(process.argv.slice(2));
const targetHost = typeof args.host === 'string' ? args.host : null;
const communityFetch = Boolean(args['community-fetch']);
const allowLocal = Boolean(args['allow-local']);

const config = await loadRegistryConfig();
const hostEntries = Object.entries(config.hosts).filter(([id]) => !targetHost || id === targetHost);
if (targetHost && !hostEntries.length) {
  throw new Error(`Unknown host: ${targetHost}`);
}

async function listFilesRecursive(dir, prefix = '') {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await listFilesRecursive(full, rel)));
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out.sort();
}

let checkedOfficial = 0;

for (const [hostId, hostMeta] of hostEntries) {
  const community = await loadCommunityManifest(hostId);
  const packages = await listOfficialPackages(hostId);

  if (hostMeta.status === 'planned') {
    if (packages.length > 0 || community.plugins.length > 0) {
      throw new Error(`Planned host "${hostId}" must not contain plugins before activation.`);
    }
    continue;
  }

  const adapter = await loadHostAdapter(hostId);
  const seenIds = new Map();
  const seenSlugs = new Map();

  for (const pkg of packages) {
    const metaBytes = await readFile(path.join(pkg.dir, 'plugin.meta.json'));
    const meta = validatePluginMeta(decodeUtf8Json(metaBytes, `${hostId}/${pkg.slug}/plugin.meta.json`), pkg.slug);

    const cachePath = path.join(repoRoot, '.cache', 'build', hostId, `${meta.slug}.json`);
    const cacheStat = await stat(cachePath).catch(() => null);
    if (!cacheStat?.isFile()) {
      throw new Error(`Missing build metadata ${path.relative(repoRoot, cachePath)}; run "npm run build" first.`);
    }
    const record = decodeUtf8Json(await readFile(cachePath), path.relative(repoRoot, cachePath));
    if (typeof record.packageDir !== 'string' || !isRecord(record.files)) {
      throw new Error(`Invalid build metadata in ${path.relative(repoRoot, cachePath)}; run "npm run build" again.`);
    }

    const pkgOutDir = path.join(distRoot, hostId, record.packageDir);
    const dirStat = await stat(pkgOutDir).catch(() => null);
    if (!dirStat?.isDirectory()) {
      throw new Error(`Missing built directory ${path.relative(repoRoot, pkgOutDir)}; run "npm run build" first.`);
    }

    const diskPaths = await listFilesRecursive(pkgOutDir);
    const forbiddenZips = diskPaths.filter((rel) => rel.toLowerCase().endsWith('.zip'));
    if (forbiddenZips.length > 0) {
      throw new Error(
        `Unexpected binary archive(s) in ${path.relative(repoRoot, pkgOutDir)}: ${forbiddenZips.join(', ')}`,
      );
    }

    const files = Object.create(null);
    for (const [rawRel, expectedHash] of Object.entries(record.files)) {
      const rel = safeRelativePath(rawRel, `${meta.slug} file`);
      const fullPath = path.join(pkgOutDir, rel);
      const fileStat = await stat(fullPath).catch(() => null);
      if (!fileStat?.isFile()) {
        throw new Error(`Missing built file ${path.relative(repoRoot, fullPath)}.`);
      }
      const bytes = new Uint8Array(await readFile(fullPath));
      const actualHash = sha256Hex(bytes);
      if (actualHash !== expectedHash) {
        throw new Error(
          `SHA-256 mismatch for ${path.relative(repoRoot, fullPath)}: expected ${expectedHash}, got ${actualHash}`,
        );
      }
      files[rel] = bytes;
    }

    const recomputed = hashFileMap(files);
    if (recomputed.sha256 !== record.sha256 || recomputed.size !== record.size) {
      throw new Error(`Aggregate hash/size mismatch for ${hostId}/official/${meta.slug}.`);
    }

    const manifestBytes = files['manifest.json'];
    if (!manifestBytes) {
      throw new Error(`Built package ${path.relative(repoRoot, pkgOutDir)} is missing manifest.json.`);
    }
    const verified = await adapter.verifyPackage({
      files,
      manifest: decodeUtf8Json(manifestBytes, `${meta.slug}/manifest.json`),
    });

    const id = verified.manifest.id;
    if (seenIds.has(id)) {
      throw new Error(`Duplicate plugin id "${id}" in host "${hostId}" (${seenIds.get(id)} vs official/${meta.slug}).`);
    }
    if (seenSlugs.has(meta.slug)) {
      throw new Error(`Duplicate plugin slug "${meta.slug}" in host "${hostId}".`);
    }
    seenIds.set(id, `official/${meta.slug}`);
    seenSlugs.set(meta.slug, `official/${meta.slug}`);
    checkedOfficial++;
    console.log(
      `[check] ${hostId}/official/${meta.slug} (${id}@${verified.manifest.version}, ${Object.keys(files).length} files) OK`,
    );
  }

  for (const entry of community.plugins) {
    if (seenIds.has(entry.id)) {
      throw new Error(`Community plugin id "${entry.id}" in host "${hostId}" conflicts with ${seenIds.get(entry.id)}.`);
    }
    if (seenSlugs.has(entry.slug)) {
      throw new Error(
        `Community plugin slug "${entry.slug}" in host "${hostId}" conflicts with ${seenSlugs.get(entry.slug)}.`,
      );
    }
    seenIds.set(entry.id, `community/${entry.slug}`);
    seenSlugs.set(entry.slug, `community/${entry.slug}`);
  }
}

if (communityFetch) {
  const syncArgs = [path.join(repoRoot, 'scripts', 'sync-community.mjs'), '--check-only'];
  if (targetHost) syncArgs.push('--host', targetHost);
  if (allowLocal) syncArgs.push('--allow-local');
  execFileSync(process.execPath, syncArgs, { cwd: repoRoot, stdio: 'inherit', windowsHide: true });
}

console.log(`[check] All checks passed (${checkedOfficial} official package(s) verified).`);
