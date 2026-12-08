import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { distRoot, loadRegistryConfig, parseCliArgs, repoRoot } from './lib/hosts.mjs';
import { decodeUtf8Json } from './lib/schema.mjs';

const args = parseCliArgs(process.argv.slice(2));
const baseUrlArg = typeof args['base-url'] === 'string' ? args['base-url'] : process.env.REGISTRY_BASE_URL;
const config = await loadRegistryConfig(baseUrlArg);
const siteRoot = path.join(repoRoot, 'site');
const portalRoot = path.join(repoRoot, 'portal');

const HOST_REPO_MAP = {
  hakeidecode: 'https://github.com/yorozuyakoboproject/libhakeidecode',
  yorozuyakobo: 'https://github.com/yorozuyakoboproject/YorozuyaKobo-Web',
  dataflow: 'https://github.com/yorozuyakoboproject/YorozuyaKobo-DataFlow',
};

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function escapeInlineScript(source) {
  return source.replace(/<\/script/gi, '<\\/script');
}

const indexPath = path.join(distRoot, 'index.json');
const indexDoc = decodeUtf8Json(await readFile(indexPath), 'dist/index.json');
const cdnBaseUrl = (baseUrlArg || indexDoc.baseUrl || config.baseUrl).replace(/\/+$/, '');

const hostsData = [];
for (const hostEntry of indexDoc.hosts) {
  const regPath = path.join(distRoot, hostEntry.host, 'registry.json');
  const regDoc = decodeUtf8Json(await readFile(regPath), `dist/${hostEntry.host}/registry.json`);
  const registryUrl = `${cdnBaseUrl}/${hostEntry.host}/registry.json`;
  const plugins = regDoc.plugins.map((plugin) => ({
    ...plugin,
    cdnManifestUrl: new URL(plugin.manifestUrl, registryUrl).href,
  }));
  hostsData.push({
    ...hostEntry,
    repoUrl: HOST_REPO_MAP[hostEntry.host] || null,
    registryUrl,
    generatedAt: regDoc.generatedAt,
    plugins,
  });
}

const catalogData = {
  repository: indexDoc.repository || config.repository,
  baseUrl: cdnBaseUrl,
  generatedAt: indexDoc.generatedAt,
  hosts: hostsData,
};

const [stylesCss, i18nSource, appSource] = await Promise.all([
  readFile(path.join(portalRoot, 'styles.css'), 'utf8'),
  readFile(path.join(portalRoot, 'i18n.js'), 'utf8'),
  readFile(path.join(portalRoot, 'app.js'), 'utf8'),
]);

const bundledScript = [
  '(function () {',
  "  'use strict';",
  i18nSource.replace(/^\s*export\s+/gm, ''),
  appSource.replace(/^\s*import\s+[^;]+;\s*$/gm, ''),
  '})();',
].join('\n');

const totalPlugins = hostsData.reduce((sum, host) => sum + host.plugins.length, 0);
const repoUrl = escapeHtml(catalogData.repository);

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>YorozuyaKobo · Embedded Web Plugins</title>
  <meta name="description" content="Multi-host embedded web plugin showcase portal. Distribution is served via jsDelivr CDN with per-file SHA-256 verification." />
  <script>
    (function () {
      try {
        var t = localStorage.getItem('yk.plugins.portal.theme.v1');
        if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
      } catch (e) {}
    })();
  </script>
  <style>${stylesCss}</style>
</head>
<body>
  <div class="backdrop-grid" aria-hidden="true"></div>

  <header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="#top">
        <span class="brand-mark" aria-hidden="true">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="7" y="7" width="10" height="10" rx="2"/>
            <path d="M9 1v3m6-3v3M9 20v3m6-3v3M20 9h3M20 15h3M1 9h3M1 15h3"/>
          </svg>
        </span>
        <span>YorozuyaKobo</span>
        <span class="brand-badge" id="brand-badge">Plugins</span>
      </a>

      <div class="topbar-controls">
        <div class="lang-select-wrap">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10"/>
            <line x1="2" y1="12" x2="22" y2="12"/>
            <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
          </svg>
          <select id="lang-select" class="lang-select" aria-label="Select language"></select>
          <svg class="lang-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </div>

        <button id="theme-toggle" class="icon-btn" type="button" aria-label="Switch theme"></button>

        <a class="btn" href="${repoUrl}" target="_blank" rel="noopener noreferrer">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.11.79-.25.79-.56v-2c-3.2.7-3.88-1.54-3.88-1.54-.52-1.34-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.47.11-3.06 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.79 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.77.11 3.06.74.8 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.26 5.67.42.36.79 1.07.79 2.16v3.2c0 .31.21.68.8.56A11.5 11.5 0 0 0 12 .5Z"/>
          </svg>
          <span id="github-link-label">GitHub</span>
        </a>
      </div>
    </div>
  </header>

  <main class="container" id="top">
    <section class="hero">
      <div class="hero-eyebrow">
        <span class="status-dot"></span>
        <span id="hero-eyebrow-text">YorozuyaKobo Project · Official &amp; Community Catalog</span>
      </div>
      <h1 id="hero-title">Embedded Web Plugins Catalog</h1>
      <p class="hero-lead" id="hero-lead"></p>

      <div class="arch-grid">
        <div class="arch-card">
          <div class="arch-icon" aria-hidden="true">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="18" height="14" rx="2"/>
              <line x1="8" y1="21" x2="16" y2="21"/>
              <line x1="12" y1="18" x2="12" y2="21"/>
            </svg>
          </div>
          <div>
            <h2 id="arch-showcase-title">Pages for Showcase Only</h2>
            <p id="arch-showcase-desc"></p>
          </div>
        </div>

        <div class="arch-card">
          <div class="arch-icon copper" aria-hidden="true">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="9"/>
              <path d="M3.6 9h16.8M3.6 15h16.8M11.5 3a17 17 0 0 0 0 18M12.5 3a17 17 0 0 1 0 18"/>
            </svg>
          </div>
          <div>
            <h2 id="arch-cdn-title">Unpacked jsDelivr Delivery</h2>
            <p id="arch-cdn-desc"></p>
          </div>
        </div>

        <div class="arch-card">
          <div class="arch-icon good" aria-hidden="true">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
              <path d="m9 12 2 2 4-4"/>
            </svg>
          </div>
          <div>
            <h2 id="arch-hash-title">Per-file SHA-256 Integrity</h2>
            <p id="arch-hash-desc"></p>
          </div>
        </div>
      </div>
    </section>

    <section class="catalog-section">
      <div class="controls-bar">
        <div class="tabs" id="host-tabs" role="tablist"></div>
        <div class="search-group">
          <div class="search-wrap">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="8"/>
              <line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
            <input id="search-input" class="search-input" type="search" autocomplete="off" />
            <span class="kbd-hint" aria-hidden="true">/</span>
          </div>
        </div>
      </div>

      <div class="host-banner" id="host-banner"></div>
      <div class="filter-row" id="filter-row"></div>
      <div id="plugin-list"></div>
    </section>

    <section class="guide-section">
      <div class="guide-head">
        <div>
          <h2 id="guide-title">Submit a Community DIY Plugin</h2>
          <p id="guide-subtitle"></p>
        </div>
        <a class="btn soft" href="${repoUrl}#submitting-a-community-diy-plugin" target="_blank" rel="noopener noreferrer">
          <span id="guide-action-label">Read Guide</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
            <polyline points="15 3 21 3 21 9"/>
            <line x1="10" y1="14" x2="21" y2="3"/>
          </svg>
        </a>
      </div>

      <div class="steps-grid">
        <div class="step-card">
          <span class="step-num">1</span>
          <h3 id="step-1-title"></h3>
          <p id="step-1-desc"></p>
        </div>
        <div class="step-card">
          <span class="step-num">2</span>
          <h3 id="step-2-title"></h3>
          <p id="step-2-desc"></p>
        </div>
        <div class="step-card">
          <span class="step-num">3</span>
          <h3 id="step-3-title"></h3>
          <p id="step-3-desc"></p>
        </div>
      </div>
    </section>

    <footer>
      <span id="footer-summary"></span>
      <div class="footer-links">
        <span id="footer-portal-note"></span>
      </div>
    </footer>
  </main>

  <div class="toast" id="toast" role="status" aria-live="polite"></div>

  <script id="catalog-data" type="application/json">${safeJsonForScript(catalogData)}</script>
  <script>${escapeInlineScript(bundledScript)}</script>
</body>
</html>
`;

await rm(siteRoot, { recursive: true, force: true });
await mkdir(siteRoot, { recursive: true });
await writeFile(path.join(siteRoot, '.nojekyll'), '');
await writeFile(path.join(siteRoot, 'index.html'), html);
console.log(`[site] Generated portal at site/index.html (${hostsData.length} host(s), ${totalPlugins} plugin(s)).`);
