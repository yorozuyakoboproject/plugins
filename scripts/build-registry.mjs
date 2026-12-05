import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { distRoot, loadRegistryConfig, parseCliArgs, repoRoot } from './lib/hosts.mjs';
import { sha256Hex } from './lib/hash.mjs';
import { decodeUtf8Json, isRecord } from './lib/schema.mjs';
import { safeRelativePath } from './lib/zip.mjs';

const args = parseCliArgs(process.argv.slice(2));
const baseUrlArg = typeof args['base-url'] === 'string' ? args['base-url'] : process.env.REGISTRY_BASE_URL;
const config = await loadRegistryConfig(baseUrlArg);
const generatedAt = new Date().toISOString();

async function readCacheRecords(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const records = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const full = path.join(dir, entry.name);
    records.push(decodeUtf8Json(await readFile(full), path.relative(repoRoot, full)));
  }
  return records;
}

await mkdir(distRoot, { recursive: true });
await rm(path.join(distRoot, '.nojekyll'), { force: true });
await writeFile(path.join(distRoot, '.gitattributes'), '* -text\n');

const hostIndex = [];

for (const [hostId, hostMeta] of Object.entries(config.hosts)) {
  const officialRecords = await readCacheRecords(path.join(repoRoot, '.cache', 'build', hostId));
  const communityRecords = await readCacheRecords(path.join(repoRoot, '.cache', 'community', hostId));
  const combined = [...officialRecords, ...communityRecords].sort((a, b) =>
    a.tier === b.tier ? a.slug.localeCompare(b.slug) : a.tier === 'official' ? -1 : 1,
  );

  const plugins = [];
  for (const item of combined) {
    if (typeof item.packageDir !== 'string' || !isRecord(item.files)) {
      throw new Error(`Invalid cached metadata for ${hostId}/${item.slug}; rebuild plugins first.`);
    }
    const manifestAbs = path.join(distRoot, hostId, item.manifestFile);
    if (!(await stat(manifestAbs).catch(() => null))?.isFile()) {
      throw new Error(`Missing manifest artifact for registry entry ${hostId}/${item.slug}: ${item.manifestFile}`);
    }

    const verifiedFiles = Object.create(null);
    for (const rawRel of Object.keys(item.files).sort()) {
      const rel = safeRelativePath(rawRel, `${hostId}/${item.slug} file`);
      const fileAbs = path.join(distRoot, hostId, item.packageDir, rel);
      const bytes = await readFile(fileAbs).catch(() => null);
      if (!bytes) {
        throw new Error(`Missing artifact file for ${hostId}/${item.slug}: ${item.packageDir}/${rel}`);
      }
      const actualSha = sha256Hex(bytes);
      if (actualSha !== item.files[rawRel]) {
        throw new Error(
          `SHA-256 mismatch for ${hostId}/${item.slug}/${rel}: expected ${item.files[rawRel]}, got ${actualSha}`,
        );
      }
      verifiedFiles[rel] = actualSha;
    }

    plugins.push({
      id: item.id,
      slug: item.slug,
      tier: item.tier,
      host: hostId,
      kind: item.kind,
      version: item.version,
      apiVersion: item.apiVersion,
      manifestSchemaVersion: item.manifestSchemaVersion,
      name: item.name,
      summary: item.summary,
      tags: item.tags,
      author: item.author,
      ...(item.repo ? { repo: item.repo } : {}),
      ...(item.homepage ? { homepage: item.homepage } : {}),
      ...(item.license ? { license: item.license } : {}),
      manifestUrl: `./${item.manifestFile}`,
      ...(item.iconFile ? { iconUrl: `./${item.iconFile}` } : {}),
      files: verifiedFiles,
      size: item.size,
      sha256: item.sha256,
      hostMeta: item.hostMeta,
    });
  }

  const hostOutDir = path.join(distRoot, hostId);
  await mkdir(hostOutDir, { recursive: true });
  const registryPayload = {
    registrySchema: 1,
    host: hostId,
    repository: config.repository,
    generatedAt,
    plugins,
  };
  await writeFile(path.join(hostOutDir, 'registry.json'), `${JSON.stringify(registryPayload, null, 2)}\n`);

  hostIndex.push({
    host: hostId,
    name: hostMeta.name,
    status: hostMeta.status,
    apiVersion: hostMeta.apiVersion,
    manifestSchemaVersion: hostMeta.manifestSchemaVersion,
    registryUrl: `${config.baseUrl}/${hostId}/registry.json`,
    pluginCount: plugins.length,
  });
  console.log(`[registry] ${hostId}/registry.json (${plugins.length} plugin(s))`);
}

const indexPayload = {
  registrySchema: 1,
  repository: config.repository,
  baseUrl: config.baseUrl,
  generatedAt,
  hosts: hostIndex,
};
await writeFile(path.join(distRoot, 'index.json'), `${JSON.stringify(indexPayload, null, 2)}\n`);
console.log(`[registry] dist/index.json generated for ${hostIndex.length} host(s).`);
