import { execFileSync } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { loadRegistryConfig, repoRoot } from './lib/hosts.mjs';

const tscBin = path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');
const config = await loadRegistryConfig();

const projects = [];
for (const hostId of Object.keys(config.hosts)) {
  const hostSdkTsconfig = path.join(repoRoot, 'hosts', hostId, 'sdk', 'tsconfig.json');
  if ((await stat(hostSdkTsconfig).catch(() => null))?.isFile()) {
    projects.push(hostSdkTsconfig);
  }
  const hostPkgDir = path.join(repoRoot, 'packages', hostId);
  const dirs = await readdir(hostPkgDir, { withFileTypes: true }).catch(() => []);
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    const tsconfig = path.join(hostPkgDir, dir.name, 'tsconfig.json');
    if ((await stat(tsconfig).catch(() => null))?.isFile()) {
      projects.push(tsconfig);
    }
  }
}

for (const project of projects) {
  console.log(`[typecheck] ${path.relative(repoRoot, project)}`);
  execFileSync(process.execPath, [tscBin, '-p', project, '--noEmit'], {
    cwd: repoRoot,
    stdio: 'inherit',
    windowsHide: true,
  });
}

console.log(`[typecheck] Checked ${projects.length} TypeScript project(s).`);
