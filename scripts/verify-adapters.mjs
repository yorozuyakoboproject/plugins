import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { loadHostAdapter, repoRoot } from './lib/hosts.mjs';
import { hashFileMap, sha256Hex } from './lib/hash.mjs';
import { decodeUtf8Json, validateCommunityFile } from './lib/schema.mjs';
import { buildDeterministicZip, extractZipPackage } from './lib/zip.mjs';

const cacheBase = path.join(repoRoot, '.cache');
await mkdir(cacheBase, { recursive: true });
const tempRoot = await mkdtemp(path.join(cacheBase, 'smoke-'));

try {
  const hakeiAdapter = await loadHostAdapter('hakeidecode');
  const ykAdapter = await loadHostAdapter('yorozuyakobo');
  const dfAdapter = await loadHostAdapter('dataflow');

  // 1. Test hakeidecode decoder & driver templates end-to-end
  for (const tpl of ['hakeidecode-decoder', 'hakeidecode-driver']) {
    const outDir = path.join(tempRoot, tpl);
    const built = await hakeiAdapter.build({
      pluginDir: path.join(repoRoot, 'templates', tpl),
      outDir,
    });
    const zip = buildDeterministicZip(built.files);
    const extracted = extractZipPackage(zip);
    const verified = await hakeiAdapter.verifyPackage({ files: extracted });
    assert.equal(verified.manifest.id, built.manifest.id);
    console.log(`[smoke] ${tpl} verified (${zip.byteLength} B)`);
  }

  // 2. Test yorozuyakobo template + Svelte 5 SFC compilation & permissions check
  {
    const tplOut = path.join(tempRoot, 'yk-template');
    const builtTpl = await ykAdapter.build({
      pluginDir: path.join(repoRoot, 'templates', 'yorozuyakobo-plugin'),
      outDir: tplOut,
    });
    const zip = buildDeterministicZip(builtTpl.files, { maxBytes: ykAdapter.PACKAGE_LIMITS.maxZipBytes });
    const verified = await ykAdapter.verifyPackage({ files: extractZipPackage(zip) });
    assert.equal(verified.manifest.schemaVersion, 2);
    assert.equal(verified.manifest.apiVersion, 2);
    console.log(`[smoke] yorozuyakobo-plugin template verified (${zip.byteLength} B)`);
  }

  {
    const svelteFixtureDir = path.join(tempRoot, 'yk-svelte-fixture');
    await mkdir(path.join(svelteFixtureDir, 'src'), { recursive: true });
    await writeFile(
      path.join(svelteFixtureDir, 'manifest.json'),
      JSON.stringify(
        {
          schemaVersion: 2,
          apiVersion: 2,
          id: 'fixture.svelte-panel',
          name: 'Svelte Fixture',
          version: '1.2.3',
          entry: 'index.js',
          inject: ['ui', 'i2c'],
          provides: [],
          contracts: { ui: 1, i2c: 1 },
          permissions: {
            capabilities: {
              i2c: { instances: [0], pins: '*', addresses: [0x50] },
            },
          },
        },
        null,
        2,
      ),
    );
    await writeFile(
      path.join(svelteFixtureDir, 'src', 'Panel.svelte'),
      `<script lang="ts">\n  let count = $state(0);\n</script>\n<button class="yk-btn" onclick={() => count++}>{count}</button>\n<style>.yk-btn { color: red; }</style>\n`,
    );
    await writeFile(
      path.join(svelteFixtureDir, 'src', 'index.ts'),
      `import { componentSurface, definePlugin, type PluginContext, type UiService } from '@yorozuyakobo/sdk';\nimport Panel from './Panel.svelte';\nexport default definePlugin({\n  apply(ctx: PluginContext) {\n    ctx.effect(ctx.get<UiService>('ui').registerPanel(componentSurface(Panel), { id: 'fixture.panel' }));\n  }\n});\n`,
    );

    const svelteOut = path.join(tempRoot, 'yk-svelte-out');
    const builtSvelte = await ykAdapter.build({ pluginDir: svelteFixtureDir, outDir: svelteOut });
    assert.ok(builtSvelte.files['fixture.svelte-panel.css'], 'Expected extracted Svelte CSS asset');
    const zipA = buildDeterministicZip(builtSvelte.files, { maxBytes: ykAdapter.PACKAGE_LIMITS.maxZipBytes });
    const zipB = buildDeterministicZip(builtSvelte.files, { maxBytes: ykAdapter.PACKAGE_LIMITS.maxZipBytes });
    assert.equal(sha256Hex(zipA), sha256Hex(zipB), 'ZIP output must be deterministic');
    const verified = await ykAdapter.verifyPackage({ files: extractZipPackage(zipA) });
    assert.equal(verified.manifest.id, 'fixture.svelte-panel');
    console.log(`[smoke] yorozuyakobo Svelte 5 fixture verified (${zipA.byteLength} B)`);

    // 3. Test community schema + sha256 + adapter verification without binding a socket
    const communityManifest = validateCommunityFile(
      {
        schemaVersion: 1,
        host: 'yorozuyakobo',
        plugins: [
          {
            id: 'fixture.svelte-panel',
            slug: 'svelte-panel',
            version: '1.2.3',
            repo: 'alice/svelte-panel',
            assetUrl: 'https://github.com/alice/svelte-panel/releases/download/v1.2.3/svelte-panel.zip',
            sha256: sha256Hex(zipA),
            name: { en: 'Svelte Panel', 'zh-CN': 'Svelte 面板' },
            summary: { en: 'Community fixture.', 'zh-CN': '社区测试夹具。' },
            tags: ['i2c'],
          },
        ],
      },
      'yorozuyakobo',
    );
    const entry = communityManifest.plugins[0];
    assert.equal(sha256Hex(zipA), entry.sha256);
    const extractedCommunity = extractZipPackage(zipA, {
      maxCompressedBytes: ykAdapter.PACKAGE_LIMITS.maxZipBytes,
      maxExpandedBytes: ykAdapter.PACKAGE_LIMITS.maxExpandedBytes,
      maxFiles: ykAdapter.PACKAGE_LIMITS.maxFiles,
    });
    const verifiedCommunity = await ykAdapter.verifyPackage({
      files: extractedCommunity,
      manifest: decodeUtf8Json(extractedCommunity['manifest.json'], 'manifest.json'),
    });
    assert.equal(verifiedCommunity.manifest.id, entry.id);
    assert.equal(verifiedCommunity.manifest.version, entry.version);
    console.log('[smoke] community schema + sha256 + adapter verify verified');
  }

  // 4. Verify copy of official package builds cleanly and matches versioned unpacked dist + registry hashes
  const officialOut = path.join(tempRoot, 'official-copy');
  const officialSrc = path.join(tempRoot, 'official-src');
  await cp(path.join(repoRoot, 'packages', 'hakeidecode', 'sipeed-slogic8u2-webusb'), officialSrc, { recursive: true });
  const builtOfficial = await hakeiAdapter.build({
    pluginDir: path.join(repoRoot, 'packages', 'hakeidecode', 'sipeed-slogic8u2-webusb'),
    outDir: officialOut,
  });
  const expectedHashes = hashFileMap(builtOfficial.files);
  const distPkgDir = path.join(
    repoRoot,
    'dist',
    'hakeidecode',
    'official',
    'sipeed-slogic8u2-webusb',
    builtOfficial.manifest.version,
  );
  const distEntries = await readdir(distPkgDir);
  assert.ok(!distEntries.some((name) => name.endsWith('.zip')), 'Dist output must not contain binary .zip files');
  for (const [rel, expectedSha] of Object.entries(expectedHashes.files)) {
    const diskBytes = await readFile(path.join(distPkgDir, rel));
    assert.equal(sha256Hex(diskBytes), expectedSha, `Disk hash mismatch for ${rel}`);
  }
  const registry = decodeUtf8Json(
    await readFile(path.join(repoRoot, 'dist', 'hakeidecode', 'registry.json')),
    'dist/hakeidecode/registry.json',
  );
  const regEntry = registry.plugins.find((item) => item.slug === 'sipeed-slogic8u2-webusb');
  assert.ok(regEntry, 'Expected sipeed-slogic8u2-webusb entry in registry.json');
  assert.equal(regEntry.packageUrl, undefined, 'Registry entry must not emit packageUrl');
  assert.equal(
    regEntry.manifestUrl,
    `./official/sipeed-slogic8u2-webusb/${builtOfficial.manifest.version}/manifest.json`,
  );
  assert.deepEqual(regEntry.files, expectedHashes.files);
  assert.equal(regEntry.sha256, expectedHashes.sha256);
  console.log('[smoke] official sipeed-slogic8u2-webusb unpacked dist + per-file SHA-256 verified');

  // 5. Test dataflow template + official numeric-gauge plugin + built-in ID prefix guard
  {
    const dfTplOut = path.join(tempRoot, 'df-template');
    const builtDfTpl = await dfAdapter.build({
      pluginDir: path.join(repoRoot, 'templates', 'dataflow-plugin'),
      outDir: dfTplOut,
    });
    const zipDf = buildDeterministicZip(builtDfTpl.files, { maxBytes: dfAdapter.PACKAGE_LIMITS.maxZipBytes });
    const verifiedDf = await dfAdapter.verifyPackage({ files: extractZipPackage(zipDf) });
    assert.equal(verifiedDf.manifest.id, 'ext.example.dataflow-widget');
    assert.equal(verifiedDf.manifest.schemaVersion, 1);
    assert.equal(verifiedDf.manifest.apiVersion, 1);
    console.log(`[smoke] dataflow-plugin template verified (${zipDf.byteLength} B)`);

    assert.throws(
      () =>
        dfAdapter.validateManifest({
          schemaVersion: 1,
          apiVersion: 1,
          id: 'wb.plugin.codec-streams',
          name: 'Spoofed Builtin',
          version: '1.0.0',
          entry: 'index.js',
        }),
      /reserved built-in prefix/i,
    );

    const dfOfficialOut = path.join(tempRoot, 'df-official');
    const builtDfOfficial = await dfAdapter.build({
      pluginDir: path.join(repoRoot, 'packages', 'dataflow', 'numeric-gauge'),
      outDir: dfOfficialOut,
    });
    const expectedDfHashes = hashFileMap(builtDfOfficial.files);
    const distDfDir = path.join(
      repoRoot,
      'dist',
      'dataflow',
      'official',
      'numeric-gauge',
      builtDfOfficial.manifest.version,
    );
    for (const [rel, expectedSha] of Object.entries(expectedDfHashes.files)) {
      const diskBytes = await readFile(path.join(distDfDir, rel));
      assert.equal(sha256Hex(diskBytes), expectedSha, `Disk hash mismatch for dataflow ${rel}`);
    }
    const dfRegistry = decodeUtf8Json(
      await readFile(path.join(repoRoot, 'dist', 'dataflow', 'registry.json')),
      'dist/dataflow/registry.json',
    );
    const dfRegEntry = dfRegistry.plugins.find((item) => item.slug === 'numeric-gauge');
    assert.ok(dfRegEntry, 'Expected numeric-gauge entry in dist/dataflow/registry.json');
    assert.deepEqual(dfRegEntry.files, expectedDfHashes.files);
    assert.equal(dfRegEntry.sha256, expectedDfHashes.sha256);
    console.log('[smoke] official dataflow numeric-gauge unpacked dist + per-file SHA-256 verified');
  }
} finally {
  await rm(tempRoot, { recursive: true, force: true });
}
