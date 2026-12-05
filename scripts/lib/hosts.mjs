import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeUtf8Json, validateCommunityFile, validateRegistryConfig } from './schema.mjs';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const distRoot = path.join(repoRoot, 'dist');

export async function loadRegistryConfig(baseUrlOverride) {
  const bytes = await readFile(path.join(repoRoot, 'registry.config.json'));
  const config = validateRegistryConfig(decodeUtf8Json(bytes, 'registry.config.json'));
  if (baseUrlOverride) {
    config.baseUrl = baseUrlOverride.replace(/\/+$/, '');
  }
  return config;
}

export async function loadHostAdapter(hostId) {
  const adapterPath = path.join(repoRoot, 'hosts', hostId, 'adapter.mjs');
  const info = await stat(adapterPath).catch(() => null);
  if (!info?.isFile()) {
    throw new Error(`Missing host adapter: hosts/${hostId}/adapter.mjs`);
  }
  return import(pathToFileURL(adapterPath).href);
}

export async function listOfficialPackages(hostId) {
  const hostPackagesDir = path.join(repoRoot, 'packages', hostId);
  const entries = await readdir(hostPackagesDir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      hostId,
      slug: entry.name,
      dir: path.join(hostPackagesDir, entry.name),
    }))
    .sort((a, b) => a.slug.localeCompare(b.slug));
}

export async function loadCommunityManifest(hostId) {
  const filePath = path.join(repoRoot, 'community', `${hostId}.json`);
  const info = await stat(filePath).catch(() => null);
  if (!info?.isFile()) return { schemaVersion: 1, host: hostId, plugins: [] };
  const bytes = await readFile(filePath);
  return validateCommunityFile(decodeUtf8Json(bytes, `community/${hostId}.json`), hostId);
}

export function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq > 2) {
      args[token.slice(2, eq)] = token.slice(eq + 1);
    } else {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}
