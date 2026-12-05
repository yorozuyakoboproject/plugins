import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { distRoot, loadRegistryConfig, parseCliArgs, repoRoot } from './lib/hosts.mjs';
import { decodeUtf8Json } from './lib/schema.mjs';

const args = parseCliArgs(process.argv.slice(2));
const baseUrlArg = typeof args['base-url'] === 'string' ? args['base-url'] : process.env.REGISTRY_BASE_URL;
const config = await loadRegistryConfig(baseUrlArg);
const siteRoot = path.join(repoRoot, 'site');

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

const totalPlugins = hostsData.reduce((sum, host) => sum + host.plugins.length, 0);
const activeHosts = hostsData.filter((host) => host.status === 'active').length;

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>YorozuyaKobo Embedded Web Plugins</title>
  <meta name="description" content="Multi-host plugin catalog for YorozuyaKobo embedded web tools. Distribution served via jsDelivr CDN with per-file SHA-256 verification." />
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f7f9;
      --surface: #ffffff;
      --surface-2: #f0f2f6;
      --text: #161a23;
      --muted: #5a6475;
      --border: #dde2ec;
      --accent: #2563eb;
      --accent-soft: rgba(37, 99, 235, 0.1);
      --ok: #15803d;
      --ok-soft: rgba(21, 128, 61, 0.12);
      --warn: #b45309;
      --warn-soft: rgba(180, 83, 9, 0.12);
      --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      --sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0f1218;
        --surface: #171c26;
        --surface-2: #1f2633;
        --text: #edf1f7;
        --muted: #9aa4b8;
        --border: #2a3242;
        --accent: #60a5fa;
        --accent-soft: rgba(96, 165, 250, 0.14);
        --ok: #4ade80;
        --ok-soft: rgba(74, 222, 128, 0.14);
        --warn: #fbbf24;
        --warn-soft: rgba(251, 191, 36, 0.14);
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: var(--sans);
      background: var(--bg);
      color: var(--text);
      line-height: 1.55;
    }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .container { max-width: 1020px; margin: 0 auto; padding: 28px 20px 60px; }
    header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      margin-bottom: 20px;
    }
    .title-block h1 { margin: 0 0 6px; font-size: 1.75rem; letter-spacing: -0.02em; }
    .title-block p { margin: 0; color: var(--muted); font-size: 0.95rem; }
    .header-actions { display: flex; gap: 8px; align-items: center; }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 7px 12px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font-size: 0.85rem;
      font-weight: 500;
      cursor: pointer;
      transition: border-color 0.15s, background 0.15s;
    }
    .btn:hover { border-color: var(--accent); text-decoration: none; }
    .btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    .notice {
      background: var(--surface);
      border: 1px solid var(--border);
      border-left: 4px solid var(--accent);
      border-radius: 10px;
      padding: 12px 16px;
      margin-bottom: 22px;
      font-size: 0.9rem;
      color: var(--muted);
    }
    .notice strong { color: var(--text); }
    .stats {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-bottom: 20px;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 0.8rem;
      font-weight: 600;
      background: var(--surface-2);
      color: var(--muted);
    }
    .pill.active { background: var(--ok-soft); color: var(--ok); }
    .pill.planned { background: var(--warn-soft); color: var(--warn); }
    .pill.official { background: var(--accent-soft); color: var(--accent); }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 16px;
    }
    .tabs { display: flex; flex-wrap: wrap; gap: 8px; }
    .tab {
      padding: 8px 14px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font-size: 0.88rem;
      font-weight: 600;
      cursor: pointer;
    }
    .tab[aria-selected="true"] {
      background: var(--accent);
      border-color: var(--accent);
      color: #fff;
    }
    .search {
      min-width: 220px;
      flex: 0 1 280px;
      padding: 8px 12px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font-size: 0.9rem;
    }
    .host-panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px 18px;
      margin-bottom: 18px;
    }
    .host-head {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      margin-bottom: 10px;
    }
    .host-head h2 { margin: 0; font-size: 1.1rem; }
    .url-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 8px 10px;
    }
    .url-row code {
      flex: 1 1 260px;
      font-family: var(--mono);
      font-size: 0.82rem;
      word-break: break-all;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
      gap: 14px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .card-top {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 8px;
    }
    .card h3 { margin: 0; font-size: 1.02rem; }
    .card .meta { color: var(--muted); font-size: 0.82rem; }
    .card .summary { margin: 0; font-size: 0.9rem; color: var(--text); }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; }
    .tag {
      font-size: 0.76rem;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--surface-2);
      color: var(--muted);
    }
    .card-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: auto;
      padding-top: 4px;
    }
    details {
      border-top: 1px solid var(--border);
      padding-top: 8px;
      font-size: 0.8rem;
      color: var(--muted);
    }
    summary { cursor: pointer; font-weight: 500; }
    .hash-list {
      margin: 8px 0 0;
      padding: 0;
      list-style: none;
      display: grid;
      gap: 6px;
      font-family: var(--mono);
      font-size: 0.74rem;
      word-break: break-all;
    }
    .empty {
      background: var(--surface);
      border: 1px dashed var(--border);
      border-radius: 12px;
      padding: 28px 18px;
      text-align: center;
      color: var(--muted);
    }
    footer {
      margin-top: 34px;
      padding-top: 16px;
      border-top: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 12px;
      font-size: 0.84rem;
      color: var(--muted);
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="title-block">
        <h1 id="page-title">YorozuyaKobo Embedded Web Plugins</h1>
        <p id="page-subtitle">多宿主嵌入式 Web 工具插件目录 · 展示与文档站</p>
      </div>
      <div class="header-actions">
        <button id="lang-toggle" class="btn" type="button">EN / 中文</button>
        <a class="btn" href="${escapeHtml(catalogData.repository)}" target="_blank" rel="noopener noreferrer">GitHub</a>
      </div>
    </header>

    <div class="notice" id="cdn-notice"></div>

    <div class="stats">
      <span class="pill active" id="stat-hosts">${activeHosts} active host(s)</span>
      <span class="pill official" id="stat-plugins">${totalPlugins} plugin(s)</span>
      <span class="pill" id="stat-updated">Updated: ${escapeHtml(catalogData.generatedAt)}</span>
    </div>

    <div class="toolbar">
      <div class="tabs" id="host-tabs" role="tablist"></div>
      <input id="search-input" class="search" type="search" placeholder="搜索插件名称、ID、标签..." />
    </div>

    <section class="host-panel" id="host-panel"></section>
    <section id="plugin-list"></section>

    <footer>
      <span id="footer-note"></span>
      <a href="${escapeHtml(catalogData.repository)}#submitting-a-community-diy-plugin" target="_blank" rel="noopener noreferrer" id="footer-submit">Submit Community Plugin</a>
    </footer>
  </div>

  <script id="catalog-data" type="application/json">${safeJsonForScript(catalogData)}</script>
  <script>
    const catalog = JSON.parse(document.getElementById('catalog-data').textContent);
    let locale = (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
    let selectedHost = catalog.hosts.find((h) => h.status === 'active')?.host || catalog.hosts[0]?.host || '';
    let query = '';

    const i18n = {
      'zh-CN': {
        subtitle: '多宿主嵌入式 Web 工具插件目录 · 仅用于浏览与文档展示',
        notice: '<strong>分发说明：</strong>本 GitHub Pages 站点仅用于展示插件目录与校验信息，不直接提供插件下载。宿主插件市场统一从 <strong>jsDelivr CDN (@dist 分支)</strong> 拉取展开文件，并按 <code>registry.json</code> 中的逐文件 SHA-256 进行完整性校验。',
        activeHosts: (n) => n + ' 个活跃宿主',
        pluginCount: (n) => n + ' 个已发布插件',
        updated: (t) => '构建时间：' + t,
        searchPlaceholder: '搜索插件名称、ID、标签...',
        registryLabel: 'jsDelivr 插件源地址（填入宿主插件管理器）',
        copySource: '复制源地址',
        copyManifest: '复制 manifestUrl',
        copied: '已复制',
        homepage: '源码 / 主页',
        hashes: 'SHA-256 逐文件校验表',
        aggregate: '整包指纹',
        empty: '当前宿主暂无匹配插件。',
        planned: '规划中',
        active: '已启用',
        official: '官方',
        community: '社区',
        footerNote: '插件产物托管于 dist 分支并通过 jsDelivr 分发，不含二进制 .zip。',
        footerSubmit: '提交社区 DIY 插件',
        contract: (api, schema) => 'API v' + api + ' · Schema v' + schema,
      },
      en: {
        subtitle: 'Multi-host embedded web plugin catalog · Documentation & showcase only',
        notice: '<strong>Distribution Note:</strong> This GitHub Pages site is a human-readable catalog only and does not serve plugin files. Host apps fetch unpacked artifacts from <strong>jsDelivr CDN (@dist branch)</strong> and verify per-file SHA-256 hashes declared in <code>registry.json</code>.',
        activeHosts: (n) => n + ' active host(s)',
        pluginCount: (n) => n + ' published plugin(s)',
        updated: (t) => 'Generated: ' + t,
        searchPlaceholder: 'Search by name, id, or tag...',
        registryLabel: 'jsDelivr Registry URL (paste into host Plugin Manager)',
        copySource: 'Copy Registry URL',
        copyManifest: 'Copy manifestUrl',
        copied: 'Copied',
        homepage: 'Source / Homepage',
        hashes: 'Per-file SHA-256 hashes',
        aggregate: 'Aggregate digest',
        empty: 'No matching plugins for this host yet.',
        planned: 'Planned',
        active: 'Active',
        official: 'Official',
        community: 'Community',
        footerNote: 'Artifacts are published unpacked to the dist branch and served via jsDelivr without binary .zip archives.',
        footerSubmit: 'Submit a Community Plugin',
        contract: (api, schema) => 'API v' + api + ' · Schema v' + schema,
      },
    };

    function pickText(value) {
      if (typeof value === 'string') return value;
      if (!value || typeof value !== 'object') return '';
      return locale === 'zh-CN' ? (value['zh-CN'] || value.en || '') : (value.en || value['zh-CN'] || '');
    }

    function formatBytes(bytes) {
      if (typeof bytes !== 'number') return '';
      if (bytes < 1024) return bytes + ' B';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KiB';
      return (bytes / (1024 * 1024)).toFixed(2) + ' MiB';
    }

    function esc(text) {
      return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    async function copyText(button, value, idleLabel) {
      const t = i18n[locale];
      try {
        await navigator.clipboard.writeText(value);
        button.textContent = t.copied;
        setTimeout(() => { button.textContent = idleLabel; }, 1400);
      } catch {
        window.prompt(idleLabel, value);
      }
    }

    function render() {
      const t = i18n[locale];
      document.documentElement.lang = locale;
      document.getElementById('page-subtitle').textContent = t.subtitle;
      document.getElementById('cdn-notice').innerHTML = t.notice;
      document.getElementById('stat-hosts').textContent = t.activeHosts(catalog.hosts.filter((h) => h.status === 'active').length);
      document.getElementById('stat-plugins').textContent = t.pluginCount(catalog.hosts.reduce((s, h) => s + h.plugins.length, 0));
      document.getElementById('stat-updated').textContent = t.updated(catalog.generatedAt.replace('T', ' ').replace('Z', ' UTC'));
      document.getElementById('search-input').placeholder = t.searchPlaceholder;
      document.getElementById('footer-note').textContent = t.footerNote;
      document.getElementById('footer-submit').textContent = t.footerSubmit;

      const tabsEl = document.getElementById('host-tabs');
      tabsEl.innerHTML = catalog.hosts.map((host) => {
        const active = host.host === selectedHost;
        return '<button class="tab" type="button" role="tab" aria-selected="' + active + '" data-host="' + esc(host.host) + '">' +
          esc(pickText(host.name)) + ' (' + host.plugins.length + ')</button>';
      }).join('');
      for (const btn of tabsEl.querySelectorAll('button[data-host]')) {
        btn.addEventListener('click', () => {
          selectedHost = btn.dataset.host;
          render();
        });
      }

      const host = catalog.hosts.find((h) => h.host === selectedHost) || catalog.hosts[0];
      const hostPanel = document.getElementById('host-panel');
      if (!host) {
        hostPanel.innerHTML = '';
        return;
      }
      hostPanel.innerHTML =
        '<div class="host-head">' +
          '<h2>' + esc(pickText(host.name)) + ' <span class="pill ' + esc(host.status) + '">' + esc(host.status === 'active' ? t.active : t.planned) + '</span></h2>' +
          '<span class="pill">' + esc(t.contract(host.apiVersion, host.manifestSchemaVersion)) + '</span>' +
        '</div>' +
        '<div class="meta" style="margin-bottom:6px;font-size:0.82rem;color:var(--muted);">' + esc(t.registryLabel) + '</div>' +
        '<div class="url-row">' +
          '<code>' + esc(host.registryUrl) + '</code>' +
          '<button class="btn primary" type="button" id="copy-registry-btn">' + esc(t.copySource) + '</button>' +
        '</div>';
      document.getElementById('copy-registry-btn').addEventListener('click', (ev) => {
        copyText(ev.currentTarget, host.registryUrl, t.copySource);
      });

      const q = query.trim().toLowerCase();
      const filtered = host.plugins.filter((p) => {
        if (!q) return true;
        const haystack = [
          p.id,
          p.slug,
          pickText(p.name),
          pickText(p.summary),
          p.author,
          ...(p.tags || []),
        ].join(' ').toLowerCase();
        return haystack.includes(q);
      });

      const listEl = document.getElementById('plugin-list');
      if (!filtered.length) {
        listEl.innerHTML = '<div class="empty">' + esc(t.empty) + '</div>';
        return;
      }

      listEl.innerHTML = '<div class="grid">' + filtered.map((p, idx) => {
        const fileRows = Object.entries(p.files || {}).map(([rel, hash]) =>
          '<li><strong>' + esc(rel) + '</strong><br/>' + esc(hash) + '</li>'
        ).join('');
        const tagsHtml = (p.tags || []).map((tag) => '<span class="tag">' + esc(tag) + '</span>').join('');
        return '<article class="card">' +
          '<div class="card-top">' +
            '<div>' +
              '<h3>' + esc(pickText(p.name)) + '</h3>' +
              '<div class="meta"><code>' + esc(p.id) + '</code> · v' + esc(p.version) + ' · ' + esc(formatBytes(p.size)) + '</div>' +
            '</div>' +
            '<span class="pill ' + esc(p.tier === 'official' ? 'official' : '') + '">' + esc(p.tier === 'official' ? t.official : t.community) + '</span>' +
          '</div>' +
          '<p class="summary">' + esc(pickText(p.summary)) + '</p>' +
          '<div class="meta">' + esc(p.author) + (p.license ? ' · ' + esc(p.license) : '') + ' · ' + esc(p.kind) + '</div>' +
          (tagsHtml ? '<div class="tags">' + tagsHtml + '</div>' : '') +
          '<div class="card-actions">' +
            '<button class="btn primary" type="button" data-copy-manifest="' + idx + '">' + esc(t.copyManifest) + '</button>' +
            (p.homepage ? '<a class="btn" href="' + esc(p.homepage) + '" target="_blank" rel="noopener noreferrer">' + esc(t.homepage) + '</a>' : '') +
          '</div>' +
          '<details>' +
            '<summary>' + esc(t.hashes) + ' (' + Object.keys(p.files || {}).length + ')</summary>' +
            '<ul class="hash-list">' +
              fileRows +
              '<li><strong>' + esc(t.aggregate) + '</strong><br/>' + esc(p.sha256 || '') + '</li>' +
            '</ul>' +
          '</details>' +
        '</article>';
      }).join('') + '</div>';

      for (const btn of listEl.querySelectorAll('button[data-copy-manifest]')) {
        btn.addEventListener('click', () => {
          const item = filtered[Number(btn.dataset.copyManifest)];
          if (item) copyText(btn, item.cdnManifestUrl, t.copyManifest);
        });
      }
    }

    document.getElementById('lang-toggle').addEventListener('click', () => {
      locale = locale === 'zh-CN' ? 'en' : 'zh-CN';
      render();
    });
    document.getElementById('search-input').addEventListener('input', (ev) => {
      query = ev.target.value;
      render();
    });

    render();
  </script>
</body>
</html>
`;

await rm(siteRoot, { recursive: true, force: true });
await mkdir(siteRoot, { recursive: true });
await writeFile(path.join(siteRoot, '.nojekyll'), '');
await writeFile(path.join(siteRoot, 'index.html'), html);
console.log(`[site] Generated portal at site/index.html (${hostsData.length} host(s), ${totalPlugins} plugin(s)).`);
