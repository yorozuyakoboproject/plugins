import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  distRoot,
  loadCommunityManifest,
  loadHostAdapter,
  loadRegistryConfig,
  parseCliArgs,
  repoRoot,
} from './lib/hosts.mjs';
import { hashFileMap, sha256Hex } from './lib/hash.mjs';
import { assertHttpsUrl, assertSafeVersionSegment, decodeUtf8Json } from './lib/schema.mjs';
import { extractZipPackage, safeRelativePath } from './lib/zip.mjs';

const FETCH_TIMEOUT_MS = 30_000;
const args = parseCliArgs(process.argv.slice(2));
const checkOnly = Boolean(args['check-only']);
const allowLocal = Boolean(args['allow-local']);
const targetHost = typeof args.host === 'string' ? args.host : null;

const config = await loadRegistryConfig();
const hostIds = Object.entries(config.hosts)
  .filter(([id, meta]) => meta.status === 'active' && (!targetHost || id === targetHost))
  .map(([id]) => id);

const cacheRoot = path.join(repoRoot, '.cache', 'community');

async function fetchBytes(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: 'application/zip, application/octet-stream, */*' },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} while downloading ${url}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

let verifiedCount = 0;

for (const hostId of hostIds) {
  const adapter = await loadHostAdapter(hostId);
  const community = await loadCommunityManifest(hostId);

  if (!checkOnly) {
    await rm(path.join(cacheRoot, hostId), { recursive: true, force: true });
    await rm(path.join(distRoot, hostId, 'community'), { recursive: true, force: true });
    await mkdir(path.join(cacheRoot, hostId), { recursive: true });
  }

  for (const entry of community.plugins) {
    const assetUrl = assertHttpsUrl(entry.assetUrl, `community/${hostId} ${entry.id}.assetUrl`, {
      allowLocalhost: allowLocal,
    });
    const zipBytes = await fetchBytes(assetUrl);
    const actualSha = sha256Hex(zipBytes);
    if (actualSha !== entry.sha256) {
      throw new Error(
        `SHA-256 mismatch for community plugin ${hostId}/${entry.id}@${entry.version}: expected ${entry.sha256}, got ${actualSha}`,
      );
    }

    const files = extractZipPackage(zipBytes, {
      maxCompressedBytes: adapter.PACKAGE_LIMITS?.maxZipBytes ?? 32 * 1024 * 1024,
      maxExpandedBytes: adapter.PACKAGE_LIMITS?.maxExpandedBytes ?? 32 * 1024 * 1024,
      maxFiles: adapter.PACKAGE_LIMITS?.maxFiles ?? 256,
    });
    const manifestBytes = files['manifest.json'];
    if (!manifestBytes) {
      throw new Error(`Community ZIP ${hostId}/${entry.id} is missing manifest.json.`);
    }
    const rawManifest = decodeUtf8Json(manifestBytes, `${entry.id}/manifest.json`);
    const verified = await adapter.verifyPackage({ files, manifest: rawManifest });
    if (verified.manifest.id !== entry.id) {
      throw new Error(
        `Community manifest id mismatch for ${entry.slug}: expected "${entry.id}", got "${verified.manifest.id}".`,
      );
    }
    if (verified.manifest.version !== entry.version) {
      throw new Error(
        `Community manifest version mismatch for ${entry.id}: expected "${entry.version}", got "${verified.manifest.version}".`,
      );
    }

    const hostInfo = adapter.extractHostMeta({
      manifest: verified.manifest,
      files,
      component: verified.component,
      meta: entry,
    });

    if (!checkOnly) {
      const version = assertSafeVersionSegment(verified.manifest.version, `community/${hostId}/${entry.slug} version`);
      const packageDir = `community/${entry.slug}/${version}`;
      const mirrorDir = path.join(distRoot, hostId, packageDir);
      await mkdir(mirrorDir, { recursive: true });

      const normalizedManifestBytes = new TextEncoder().encode(`${JSON.stringify(verified.manifest, null, 2)}\n`);
      const writtenFiles = Object.create(null);
      for (const rawName of Object.keys(files).sort()) {
        const rel = safeRelativePath(rawName, `community/${hostId}/${entry.slug} file`);
        if (rel.toLowerCase().endsWith('.zip')) continue;
        const bytes =
          rel === 'manifest.json'
            ? normalizedManifestBytes
            : files[rawName] instanceof Uint8Array
              ? files[rawName]
              : new Uint8Array(files[rawName]);
        const dest = path.join(mirrorDir, rel);
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, bytes);
        writtenFiles[rel] = bytes;
      }

      const { files: fileHashes, size, sha256 } = hashFileMap(writtenFiles);

      const record = {
        id: verified.manifest.id,
        slug: entry.slug,
        tier: 'community',
        host: hostId,
        kind: hostInfo.kind,
        version,
        apiVersion: hostInfo.apiVersion,
        manifestSchemaVersion: hostInfo.manifestSchemaVersion,
        name: entry.name,
        summary: entry.summary,
        tags: entry.tags,
        author: entry.author,
        repo: entry.repo,
        upstreamAssetUrl: entry.assetUrl,
        upstreamSha256: actualSha,
        homepage: entry.homepage,
        ...(entry.license ? { license: entry.license } : {}),
        packageDir,
        manifestFile: `${packageDir}/manifest.json`,
        files: fileHashes,
        size,
        sha256,
        hostMeta: hostInfo.hostMeta,
      };
      await writeFile(path.join(cacheRoot, hostId, `${entry.slug}.json`), `${JSON.stringify(record, null, 2)}\n`);
    }

    verifiedCount++;
    console.log(`[sync-community] Verified ${hostId}/${entry.slug} (${entry.id}@${entry.version})`);
  }
}

console.log(`[sync-community] Verified ${verifiedCount} community plugin(s).`);
