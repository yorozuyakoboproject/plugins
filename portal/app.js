import { LOCALE_LABELS, MESSAGES, SUPPORTED_LOCALES } from './i18n.js';

const STORAGE_LANG_KEY = 'yk.plugins.portal.lang.v1';
const STORAGE_THEME_KEY = 'yk.plugins.portal.theme.v1';
const THEME_MODES = ['system', 'light', 'dark'];

const ICONS = {
  copy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  check:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
  external:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
  shield:
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>',
  chevron:
    '<svg class="integrity-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>',
  themeSystem:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
  themeLight:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
  themeDark:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>',
  inbox:
    '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
};

const catalogEl = document.getElementById('catalog-data');
const catalog = JSON.parse(catalogEl ? catalogEl.textContent || '{}' : '{}');

function resolveInitialLocale() {
  const params = new URLSearchParams(window.location.search);
  const fromQuery = params.get('lang');
  if (fromQuery && SUPPORTED_LOCALES.includes(fromQuery)) return fromQuery;

  try {
    const saved = window.localStorage.getItem(STORAGE_LANG_KEY);
    if (saved && SUPPORTED_LOCALES.includes(saved)) return saved;
  } catch {}

  const nav = (navigator.language || '').toLowerCase();
  if (nav.startsWith('zh')) return 'zh-CN';
  if (nav.startsWith('ja')) return 'ja';
  return 'en';
}

function resolveInitialTheme() {
  try {
    const saved = window.localStorage.getItem(STORAGE_THEME_KEY);
    if (saved && THEME_MODES.includes(saved)) return saved;
  } catch {}
  return 'system';
}

let locale = resolveInitialLocale();
let theme = resolveInitialTheme();
let selectedHost = catalog.hosts?.find((h) => h.status === 'active')?.host || catalog.hosts?.[0]?.host || '';
let selectedTier = 'all';
let query = '';
let toastTimer = null;

function msg(key, vars) {
  const dict = MESSAGES[locale] || MESSAGES.en;
  let text = dict[key] ?? MESSAGES.en[key] ?? key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }
  return text;
}

function pickLocalized(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  if (locale === 'zh-CN') return value['zh-CN'] || value.zh || value.en || '';
  if (locale === 'ja') return value.ja || value.en || value['zh-CN'] || '';
  return value.en || value['zh-CN'] || value.ja || '';
}

function formatKind(kind) {
  const map = {
    driver: 'kindDriver',
    decoder: 'kindDecoder',
    ui: 'kindUi',
    service: 'kindService',
    core: 'kindCore',
    plugin: 'kindPlugin',
    widget: 'kindWidget',
    codec: 'kindCodec',
    transport: 'kindTransport',
    tool: 'kindTool',
    theme: 'kindTheme',
    view: 'kindView',
  };
  return map[kind] ? msg(map[kind]) : kind;
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatTimestamp(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return iso.replace('T', ' ').replace('Z', ' UTC');
  }
}

function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(text) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = text;
  toast.classList.add('visible');
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.classList.remove('visible');
  }, 1900);
}

async function copyToClipboard(value, toastMessage, buttonEl, idleHtml) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const area = document.createElement('textarea');
    area.value = value;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  showToast(toastMessage);
  if (buttonEl) {
    buttonEl.innerHTML = `${ICONS.check}<span>${esc(msg('copied'))}</span>`;
    window.setTimeout(() => {
      if (buttonEl.isConnected) buttonEl.innerHTML = idleHtml;
    }, 1500);
  }
}

function applyTheme() {
  const root = document.documentElement;
  if (theme === 'system') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', theme);
  }
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    const icon = theme === 'light' ? ICONS.themeLight : theme === 'dark' ? ICONS.themeDark : ICONS.themeSystem;
    const label = theme === 'light' ? msg('themeLight') : theme === 'dark' ? msg('themeDark') : msg('themeSystem');
    btn.innerHTML = icon;
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }
}

function renderStaticTexts() {
  document.documentElement.lang = locale;
  document.title = msg('pageTitle');
  const metaDesc = document.querySelector('meta[name="description"]');
  if (metaDesc) metaDesc.setAttribute('content', msg('pageDescription'));

  const textMap = {
    'brand-badge': msg('brandBadge'),
    'github-link-label': msg('githubLink'),
    'hero-eyebrow-text': msg('eyebrow'),
    'hero-title': msg('heroTitle'),
    'hero-lead': msg('heroLead'),
    'arch-showcase-title': msg('archShowcaseTitle'),
    'arch-showcase-desc': msg('archShowcaseDesc'),
    'arch-cdn-title': msg('archCdnTitle'),
    'arch-cdn-desc': msg('archCdnDesc'),
    'arch-hash-title': msg('archHashTitle'),
    'arch-hash-desc': msg('archHashDesc'),
    'guide-title': msg('guideTitle'),
    'guide-subtitle': msg('guideSubtitle'),
    'guide-action-label': msg('guideAction'),
    'step-1-title': msg('step1Title'),
    'step-1-desc': msg('step1Desc'),
    'step-2-title': msg('step2Title'),
    'step-2-desc': msg('step2Desc'),
    'step-3-title': msg('step3Title'),
    'step-3-desc': msg('step3Desc'),
    'footer-portal-note': msg('footerPortalNote'),
  };

  for (const [id, text] of Object.entries(textMap)) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  const searchInput = document.getElementById('search-input');
  if (searchInput) {
    searchInput.placeholder = msg('searchPlaceholder');
    searchInput.setAttribute('aria-label', msg('searchAria'));
  }

  const langSelect = document.getElementById('lang-select');
  if (langSelect) {
    langSelect.setAttribute('aria-label', msg('langLabel'));
    langSelect.value = locale;
  }

  const activeHostCount = (catalog.hosts || []).filter((h) => h.status === 'active').length;
  const totalPluginCount = (catalog.hosts || []).reduce((sum, h) => sum + (h.plugins?.length || 0), 0);
  const footerSummary = document.getElementById('footer-summary');
  if (footerSummary) {
    footerSummary.textContent = msg('footerSummary', {
      hosts: activeHostCount,
      plugins: totalPluginCount,
      time: formatTimestamp(catalog.generatedAt),
    });
  }

  applyTheme();
}

function renderHostSection() {
  const hosts = catalog.hosts || [];
  const tabsEl = document.getElementById('host-tabs');
  if (tabsEl) {
    tabsEl.innerHTML = hosts
      .map((host) => {
        const selected = host.host === selectedHost;
        return `<button class="tab" type="button" role="tab" aria-selected="${selected}" data-host="${esc(host.host)}">
          <span>${esc(pickLocalized(host.name))}</span>
          <span class="tab-count">${host.plugins.length}</span>
        </button>`;
      })
      .join('');
    for (const btn of tabsEl.querySelectorAll('button[data-host]')) {
      btn.addEventListener('click', () => {
        if (selectedHost === btn.dataset.host) return;
        selectedHost = btn.dataset.host;
        selectedTier = 'all';
        renderHostSection();
      });
    }
  }

  const host = hosts.find((h) => h.host === selectedHost) || hosts[0];
  const bannerEl = document.getElementById('host-banner');
  const filterRowEl = document.getElementById('filter-row');
  const listEl = document.getElementById('plugin-list');
  if (!host || !bannerEl || !filterRowEl || !listEl) return;

  const isPlanned = host.status !== 'active';
  const copyRegistryIdle = `${ICONS.copy}<span>${esc(msg('copyRegistry'))}</span>`;
  bannerEl.innerHTML = `
    <div class="host-banner-top">
      <div class="host-title-row">
        <h2>${esc(pickLocalized(host.name))}</h2>
        <span class="pill ${isPlanned ? 'planned' : 'active'}">
          <span class="status-dot ${isPlanned ? 'planned' : ''}"></span>
          ${esc(isPlanned ? msg('statusPlanned') : msg('statusActive'))}
        </span>
        <span class="pill">${esc(msg('contract', { api: host.apiVersion, schema: host.manifestSchemaVersion }))}</span>
      </div>
      ${
        host.repoUrl
          ? `<a class="btn sm" href="${esc(host.repoUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.external}<span>${esc(msg('hostRepo'))}</span></a>`
          : ''
      }
    </div>
    <div class="endpoint-box">
      <div class="endpoint-label">
        <span>${esc(msg('registryLabel'))}</span>
      </div>
      <div class="endpoint-row">
        <code>${esc(host.registryUrl)}</code>
        <button class="btn primary sm" type="button" id="copy-registry-btn">${copyRegistryIdle}</button>
      </div>
    </div>
  `;

  const copyRegistryBtn = document.getElementById('copy-registry-btn');
  copyRegistryBtn?.addEventListener('click', () => {
    void copyToClipboard(host.registryUrl, msg('toastCopiedRegistry'), copyRegistryBtn, copyRegistryIdle);
  });

  const q = query.trim().toLowerCase();
  const filtered = host.plugins.filter((plugin) => {
    if (selectedTier !== 'all' && plugin.tier !== selectedTier) return false;
    if (!q) return true;
    const haystack = [
      plugin.id,
      plugin.slug,
      pickLocalized(plugin.name),
      pickLocalized(plugin.summary),
      plugin.author,
      plugin.kind,
      ...(plugin.tags || []),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });

  const tierOptions = [
    { id: 'all', label: msg('filterAll') },
    { id: 'official', label: msg('filterOfficial') },
    { id: 'community', label: msg('filterCommunity') },
  ];

  filterRowEl.innerHTML = `
    <div class="chips" role="group">
      ${tierOptions
        .map(
          (opt) =>
            `<button class="chip" type="button" aria-pressed="${selectedTier === opt.id}" data-tier="${opt.id}">${esc(opt.label)}</button>`,
        )
        .join('')}
    </div>
    <span class="result-count">${esc(msg('resultCount', { shown: filtered.length, total: host.plugins.length }))}</span>
  `;

  for (const chip of filterRowEl.querySelectorAll('button[data-tier]')) {
    chip.addEventListener('click', () => {
      selectedTier = chip.dataset.tier || 'all';
      renderHostSection();
    });
  }

  if (!filtered.length) {
    listEl.innerHTML = `
      <div class="empty-state">
        ${ICONS.inbox}
        <strong>${esc(isPlanned ? msg('emptyPlannedTitle') : msg('emptyActiveTitle'))}</strong>
        <span>${esc(isPlanned ? msg('emptyPlannedDesc') : msg('emptyActiveDesc'))}</span>
      </div>
    `;
    return;
  }

  const copyManifestIdle = `${ICONS.copy}<span>${esc(msg('copyManifest'))}</span>`;
  listEl.innerHTML = `<div class="plugin-grid">${filtered
    .map((plugin, idx) => {
      const fileEntries = Object.entries(plugin.files || {});
      const hashItems = fileEntries
        .map(
          ([rel, digest], fileIdx) => `
            <li class="hash-item">
              <div class="hash-item-head">
                <span>${esc(rel)}</span>
                <button class="hash-copy-btn" type="button" data-copy-hash="${idx}:${fileIdx}">${esc(msg('copySingle'))}</button>
              </div>
              <span class="hash-value">${esc(digest)}</span>
            </li>`,
        )
        .join('');

      const tagsHtml = (plugin.tags || []).map((tag) => `<span class="tag">${esc(tag)}</span>`).join('');
      const tierLabel = plugin.tier === 'official' ? msg('tierOfficial') : msg('tierCommunity');
      const tierClass = plugin.tier === 'official' ? 'official' : 'community';

      return `
        <article class="plugin-card">
          <div class="plugin-head">
            <div>
              <h3>${esc(pickLocalized(plugin.name))}</h3>
              <div class="plugin-id-row">
                <code>${esc(plugin.id)}</code>
                <span>v${esc(plugin.version)}</span>
                <span>·</span>
                <span>${esc(formatBytes(plugin.size))}</span>
              </div>
            </div>
            <span class="pill ${tierClass}">${esc(tierLabel)}</span>
          </div>

          <p class="plugin-summary">${esc(pickLocalized(plugin.summary))}</p>

          <div class="plugin-meta">
            <span>${esc(plugin.author)}</span>
            ${plugin.license ? `<span>·</span><span>${esc(plugin.license)}</span>` : ''}
            <span>·</span>
            <span>${esc(formatKind(plugin.kind))}</span>
          </div>

          ${tagsHtml ? `<div class="tags">${tagsHtml}</div>` : ''}

          <div class="plugin-actions">
            <button class="btn primary sm" type="button" data-copy-manifest="${idx}">${copyManifestIdle}</button>
            ${
              plugin.homepage
                ? `<a class="btn sm" href="${esc(plugin.homepage)}" target="_blank" rel="noopener noreferrer">${ICONS.external}<span>${esc(msg('homepage'))}</span></a>`
                : ''
            }
          </div>

          <div class="integrity-box">
            <button class="integrity-toggle" type="button" aria-expanded="false" data-toggle-integrity="${idx}">
              <span class="integrity-toggle-left">${ICONS.shield}<span>${esc(msg('hashesTitle'))} (${fileEntries.length})</span></span>
              ${ICONS.chevron}
            </button>
            <div class="integrity-panel" data-integrity-panel="${idx}">
              <div class="integrity-inner">
                <div class="integrity-toolbar">
                  <button class="btn soft sm" type="button" data-copy-hashes-json="${idx}">${ICONS.copy}<span>${esc(msg('copyHashesJson'))}</span></button>
                </div>
                <ul class="hash-list">
                  ${hashItems}
                  ${
                    plugin.sha256
                      ? `<li class="hash-item">
                          <div class="hash-item-head">
                            <span>${esc(msg('aggregateDigest'))}</span>
                            <button class="hash-copy-btn" type="button" data-copy-agg="${idx}">${esc(msg('copySingle'))}</button>
                          </div>
                          <span class="hash-value">${esc(plugin.sha256)}</span>
                        </li>`
                      : ''
                  }
                </ul>
              </div>
            </div>
          </div>
        </article>`;
    })
    .join('')}</div>`;

  for (const btn of listEl.querySelectorAll('button[data-copy-manifest]')) {
    btn.addEventListener('click', () => {
      const item = filtered[Number(btn.dataset.copyManifest)];
      if (item) void copyToClipboard(item.cdnManifestUrl, msg('toastCopiedManifest'), btn, copyManifestIdle);
    });
  }

  for (const btn of listEl.querySelectorAll('button[data-toggle-integrity]')) {
    btn.addEventListener('click', () => {
      const panel = listEl.querySelector(`[data-integrity-panel="${btn.dataset.toggleIntegrity}"]`);
      if (!panel) return;
      const open = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', String(!open));
      panel.classList.toggle('open', !open);
    });
  }

  for (const btn of listEl.querySelectorAll('button[data-copy-hashes-json]')) {
    btn.addEventListener('click', () => {
      const item = filtered[Number(btn.dataset.copyHashesJson)];
      if (!item) return;
      const idle = `${ICONS.copy}<span>${esc(msg('copyHashesJson'))}</span>`;
      void copyToClipboard(JSON.stringify(item.files || {}, null, 2), msg('toastCopiedJson'), btn, idle);
    });
  }

  for (const btn of listEl.querySelectorAll('button[data-copy-hash]')) {
    btn.addEventListener('click', () => {
      const [pkgIdx, fileIdx] = (btn.dataset.copyHash || '').split(':').map(Number);
      const item = filtered[pkgIdx];
      const entry = Object.entries(item?.files || {})[fileIdx];
      if (!entry) return;
      void copyToClipboard(entry[1], msg('toastCopiedHash'), null, '');
    });
  }

  for (const btn of listEl.querySelectorAll('button[data-copy-agg]')) {
    btn.addEventListener('click', () => {
      const item = filtered[Number(btn.dataset.copyAgg)];
      if (item?.sha256) void copyToClipboard(item.sha256, msg('toastCopiedHash'), null, '');
    });
  }
}

function initControls() {
  const langSelect = document.getElementById('lang-select');
  if (langSelect) {
    langSelect.innerHTML = SUPPORTED_LOCALES.map(
      (code) => `<option value="${esc(code)}">${esc(LOCALE_LABELS[code])}</option>`,
    ).join('');
    langSelect.value = locale;
    langSelect.addEventListener('change', () => {
      if (!SUPPORTED_LOCALES.includes(langSelect.value)) return;
      locale = langSelect.value;
      try {
        window.localStorage.setItem(STORAGE_LANG_KEY, locale);
      } catch {}
      renderStaticTexts();
      renderHostSection();
    });
  }

  const themeBtn = document.getElementById('theme-toggle');
  themeBtn?.addEventListener('click', () => {
    const nextIdx = (THEME_MODES.indexOf(theme) + 1) % THEME_MODES.length;
    theme = THEME_MODES[nextIdx];
    try {
      window.localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch {}
    applyTheme();
  });

  const searchInput = document.getElementById('search-input');
  searchInput?.addEventListener('input', () => {
    query = searchInput.value;
    renderHostSection();
  });

  window.addEventListener('keydown', (event) => {
    if (!searchInput) return;
    const tag = document.activeElement?.tagName;
    if (event.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
      event.preventDefault();
      searchInput.focus();
    } else if (event.key === 'Escape' && document.activeElement === searchInput) {
      if (searchInput.value) {
        searchInput.value = '';
        query = '';
        renderHostSection();
      } else {
        searchInput.blur();
      }
    }
  });
}

initControls();
renderStaticTexts();
renderHostSection();
