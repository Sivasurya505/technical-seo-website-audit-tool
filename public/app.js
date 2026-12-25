(function () {
  'use strict';

  const HISTORY_KEY = 'techseo_recent_audits_v1';

  const VIEW_META = {
    overview: {
      title: 'Technical SEO Audit Overview',
      subtitle: 'Summary score, check breakdown, and key page health metrics',
    },
    checks: {
      title: 'Technical SEO Checks',
      subtitle: 'Detailed results for every crawlability, indexability, and on-page check',
    },
    links: {
      title: 'Internal Link Health',
      subtitle: 'Broken, redirected, and accessible internal links discovered on the page',
    },
    images: {
      title: 'Images & Alt Attributes',
      subtitle: 'Audit images for missing or empty alt text attributes',
    },
    robots: {
      title: 'Robots.txt Checker',
      subtitle: 'Inspect file accessibility, crawl restrictions, and sitemap directives',
    },
    sitemap: {
      title: 'XML Sitemap Checker',
      subtitle: 'Validate sitemap structure, count total URLs, and inspect indexed locations',
    },
    recommendations: {
      title: 'SEO Recommendations',
      subtitle: 'Plain-language explanations and prioritized fixes for detected issues',
    },
  };

  const state = {
    currentView: 'overview',
    audit: null,
    isLoading: false,
    filters: {
      checksStatus: 'all',
      checksSearch: '',
      linksStatus: 'all',
      linksSearch: '',
      imagesStatus: 'all',
      sitemapSearch: '',
      recsSeverity: 'all',
    },
  };

  // DOM References
  const el = {
    sidebar: document.getElementById('sidebar'),
    sidebarOverlay: document.getElementById('sidebarOverlay'),
    sidebarClose: document.getElementById('sidebarClose'),
    menuBtn: document.getElementById('menuBtn'),
    navList: document.getElementById('navList'),
    viewTitle: document.getElementById('viewTitle'),
    viewSubtitle: document.getElementById('viewSubtitle'),
    auditForm: document.getElementById('auditForm'),
    urlInput: document.getElementById('urlInput'),
    runAuditBtn: document.getElementById('runAuditBtn'),
    exportCsvBtn: document.getElementById('exportCsvBtn'),
    auditMetaBar: document.getElementById('auditMetaBar'),
    alertBanner: document.getElementById('alertBanner'),
    loadingState: document.getElementById('loadingState'),
    emptyState: document.getElementById('emptyState'),
    dashboardContent: document.getElementById('dashboardContent'),
    recentHistoryEmpty: document.getElementById('recentHistoryEmpty'),
    historyList: document.getElementById('historyList'),
    clearHistoryBtn: document.getElementById('clearHistoryBtn'),
    badgeChecks: document.getElementById('badgeChecks'),
    badgeLinks: document.getElementById('badgeLinks'),
    badgeImages: document.getElementById('badgeImages'),
    badgeRecs: document.getElementById('badgeRecs'),
  };

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeExternalHref(url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return esc(parsed.href);
      }
    } catch {
      // ignore invalid URL
    }
    return '';
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function statusBadge(status, labelOverride) {
    const label = labelOverride || status;
    return `<span class="badge badge-${esc(status)}">${esc(label)}</span>`;
  }

  // --- History (real completed audits only, stored in browser localStorage) ---
  function loadHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveToHistory(audit) {
    try {
      const items = loadHistory().filter((item) => item.url !== audit.meta.auditedUrl);
      items.unshift({
        url: audit.meta.auditedUrl,
        score: audit.score,
        grade: audit.grade,
        errors: audit.summary.errors,
        warnings: audit.summary.warnings,
        auditedAt: audit.meta.auditedAt,
      });
      localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 6)));
    } catch {
      // localStorage may be disabled
    }
  }

  function renderHistory() {
    const items = loadHistory();
    if (!items.length) {
      el.recentHistoryEmpty.classList.add('hidden');
      return;
    }
    el.recentHistoryEmpty.classList.remove('hidden');
    el.historyList.innerHTML = items
      .map(
        (item) => `
        <div class="history-row">
          <div>
            <div class="history-url">${esc(item.url)}</div>
            <div class="history-meta">Audited ${esc(new Date(item.auditedAt).toLocaleString())} · ${item.errors} error(s), ${item.warnings} warning(s)</div>
          </div>
          <div class="history-right">
            <span class="badge badge-${item.score >= 80 ? 'pass' : item.score >= 60 ? 'warning' : 'error'}">${item.score}/100 (${esc(item.grade)})</span>
            <button class="btn btn-secondary btn-sm js-rerun-url" type="button" data-url="${esc(item.url)}">Re-audit</button>
          </div>
        </div>
      `
      )
      .join('');
  }

  // --- Alert Banner ---
  function showError(title, message) {
    el.alertBanner.innerHTML = `
      <div>
        <strong>${esc(title)}</strong>
        <span>${esc(message)}</span>
      </div>
      <button class="btn-link" type="button" id="dismissAlertBtn" style="color:#991b1b">Dismiss</button>
    `;
    el.alertBanner.classList.remove('hidden');
    const btn = document.getElementById('dismissAlertBtn');
    if (btn) btn.addEventListener('click', hideError);
  }

  function hideError() {
    el.alertBanner.classList.add('hidden');
    el.alertBanner.innerHTML = '';
  }

  // --- Mobile Sidebar ---
  function toggleSidebar(open) {
    el.sidebar.classList.toggle('open', open);
    el.sidebarOverlay.classList.toggle('open', open);
  }

  // --- Navigation ---
  function switchView(viewName) {
    if (!VIEW_META[viewName]) return;
    state.currentView = viewName;

    el.navList.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    el.viewTitle.textContent = VIEW_META[viewName].title;
    el.viewSubtitle.textContent = VIEW_META[viewName].subtitle;

    document.querySelectorAll('.view-panel').forEach((panel) => {
      panel.classList.toggle('hidden', panel.id !== `view-${viewName}`);
    });

    toggleSidebar(false);
    if (state.audit) renderCurrentView();
  }

  function updateSidebarBadges(audit) {
    if (!audit) {
      el.badgeChecks.textContent = '';
      el.badgeLinks.textContent = '';
      el.badgeImages.textContent = '';
      el.badgeRecs.textContent = '';
      return;
    }

    el.badgeChecks.textContent = `${audit.summary.totalChecks}`;
    el.badgeChecks.className = 'nav-badge';

    if (audit.links.brokenCount > 0) {
      el.badgeLinks.textContent = `${audit.links.brokenCount}`;
      el.badgeLinks.className = 'nav-badge badge-err';
    } else {
      el.badgeLinks.textContent = `${audit.links.checkedCount}`;
      el.badgeLinks.className = 'nav-badge badge-pass';
    }

    if (audit.images.missingAltCount > 0) {
      el.badgeImages.textContent = `${audit.images.missingAltCount}`;
      el.badgeImages.className = 'nav-badge badge-warn';
    } else {
      el.badgeImages.textContent = `${audit.images.total}`;
      el.badgeImages.className = 'nav-badge';
    }

    const recCount = audit.recommendations.length;
    el.badgeRecs.textContent = recCount > 0 ? `${recCount}` : '0';
    el.badgeRecs.className =
      audit.summary.errors > 0
        ? 'nav-badge badge-err'
        : recCount > 0
          ? 'nav-badge badge-warn'
          : 'nav-badge badge-pass';
  }

  function renderAuditMetaBar(audit) {
    const dt = new Date(audit.meta.auditedAt).toLocaleString();
    el.auditMetaBar.innerHTML = `
      <span class="audit-meta-chip"><strong>Target:</strong> <span class="cell-mono">${esc(audit.meta.auditedUrl)}</span></span>
      <span class="audit-meta-chip"><strong>HTTP:</strong> ${esc(audit.page.statusCode)}</span>
      <span class="audit-meta-chip"><strong>Response:</strong> ${esc(audit.page.responseTimeMs ?? '—')} ms</span>
      <span class="audit-meta-chip"><strong>Audit Duration:</strong> ${esc((audit.meta.durationMs / 1000).toFixed(2))}s</span>
      <span class="audit-meta-chip"><strong>Completed:</strong> ${esc(dt)}</span>
    `;
    el.auditMetaBar.classList.remove('hidden');
  }

  // --- View Renderers ---
  function renderOverview(audit) {
    const container = document.getElementById('view-overview');
    const scoreColor = window.SeoCharts.getScoreColor(audit.score);
    const topRecs = audit.recommendations.slice(0, 4);

    container.innerHTML = `
      <div class="grid-kpi">
        <div class="kpi-card">
          <span class="kpi-label">Total Checks</span>
          <span class="kpi-value">${audit.summary.totalChecks}</span>
          <span class="kpi-sub">Technical SEO rules evaluated</span>
        </div>
        <div class="kpi-card kpi-pass">
          <span class="kpi-label">Passed Checks</span>
          <span class="kpi-value">${audit.summary.passed}</span>
          <span class="kpi-sub">${Math.round((audit.summary.passed / Math.max(1, audit.summary.totalChecks)) * 100)}% of total checks</span>
        </div>
        <div class="kpi-card kpi-warn">
          <span class="kpi-label">Warnings</span>
          <span class="kpi-value">${audit.summary.warnings}</span>
          <span class="kpi-sub">Recommended improvements</span>
        </div>
        <div class="kpi-card kpi-err">
          <span class="kpi-label">Errors</span>
          <span class="kpi-value">${audit.summary.errors}</span>
          <span class="kpi-sub">High-impact issues detected</span>
        </div>
      </div>

      <div class="grid-overview-charts">
        <div class="card">
          <div class="card-header">
            <h3>SEO Audit Score</h3>
            ${statusBadge(audit.score >= 80 ? 'pass' : audit.score >= 60 ? 'warning' : 'error', audit.label)}
          </div>
          <div class="score-card-body">
            ${window.SeoCharts.renderScoreGauge(audit.score, audit.grade)}
            <div class="score-label" style="color:${scoreColor}">${esc(audit.label)}</div>
            <p class="score-note">Weighted across 12 crawlability, indexability, security &amp; on-page checks.</p>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3>Check Results &amp; Category Scores</h3>
            <span class="muted" style="font-size:12px">100-point weighted model</span>
          </div>
          <div class="card-body">
            <div class="grid-two-col" style="margin-bottom:0;align-items:center">
              <div>
                ${window.SeoCharts.renderStatusDonut(audit.summary)}
              </div>
              <div>
                ${window.SeoCharts.renderCategoryBars(audit.categories)}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="grid-two-col">
        <div class="card">
          <div class="card-header">
            <h3>Search Result Snippet Preview</h3>
            <span class="muted" style="font-size:12px">Title: ${audit.title.length} ch · Desc: ${audit.metaDescription.length} ch</span>
          </div>
          <div class="card-body">
            <div class="serp-preview">
              <div class="serp-url">${esc(audit.meta.auditedUrl)}</div>
              <div class="serp-title">${esc(audit.title.primary || '(Missing <title> tag)')}</div>
              <p class="serp-desc">${esc(audit.metaDescription.primary || 'No meta description found on this page. Search engines may auto-generate a snippet from page content.')}</p>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3>Page Technical Snapshot</h3>
            <span class="muted" style="font-size:12px">${esc(audit.page.isHttps ? 'HTTPS Secured' : 'HTTP Unsecured')}</span>
          </div>
          <div class="card-body">
            <div class="kv-grid">
              <div class="kv-item">
                <div class="kv-label">HTTP Status</div>
                <div class="kv-value">${esc(audit.page.statusCode)}</div>
              </div>
              <div class="kv-item">
                <div class="kv-label">HTML Size</div>
                <div class="kv-value">${formatBytes(audit.page.bytesReceived)}</div>
              </div>
              <div class="kv-item">
                <div class="kv-label">Word Count</div>
                <div class="kv-value">${esc(audit.page.wordCount)}</div>
              </div>
              <div class="kv-item">
                <div class="kv-label">HTML Lang</div>
                <div class="kv-value">${esc(audit.page.htmlLang || 'Not set')}</div>
              </div>
              <div class="kv-item">
                <div class="kv-label">Sitemap URLs</div>
                <div class="kv-value">${audit.sitemap.accessible ? esc(audit.sitemap.totalUrlsFound) : 'Not found'}</div>
              </div>
              <div class="kv-item">
                <div class="kv-label">Headings</div>
                <div class="kv-value">H1: ${audit.headings.counts.h1} · H2: ${audit.headings.counts.h2} · H3: ${audit.headings.counts.h3}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3>Top Priority Recommendations</h3>
            <p class="card-subtitle">${audit.recommendations.length} issue(s) found requiring attention</p>
          </div>
          <button class="btn btn-secondary btn-sm js-goto-view" type="button" data-view="recommendations">View All Recommendations</button>
        </div>
        ${
          topRecs.length === 0
            ? '<div class="inner-empty">No critical issues or warnings detected across all 12 technical SEO checks.</div>'
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Issue</th>
                      <th>Severity</th>
                      <th>Category</th>
                      <th>Recommended Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${topRecs
                      .map(
                        (r) => `
                        <tr>
                          <td><strong>${esc(r.title)}</strong></td>
                          <td>${statusBadge(r.severity)}</td>
                          <td>${esc(r.category)}</td>
                          <td class="cell-break">${esc(r.action)}</td>
                        </tr>
                      `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;
  }

  function renderChecks(audit) {
    const container = document.getElementById('view-checks');
    const fStatus = state.filters.checksStatus;
    const fQuery = state.filters.checksSearch.trim().toLowerCase();

    const filtered = audit.checks.filter((c) => {
      if (fStatus !== 'all' && c.status !== fStatus) return false;
      if (fQuery) {
        const hay = `${c.name} ${c.category} ${c.summary} ${c.details}`.toLowerCase();
        if (!hay.includes(fQuery)) return false;
      }
      return true;
    });

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h3>All Technical SEO Checks (${filtered.length} of ${audit.checks.length})</h3>
            <p class="card-subtitle">Each check contributes its listed weight toward the 100-point SEO Audit Score.</p>
          </div>
        </div>
        <div class="card-body">
          <div class="toolbar">
            <div class="filter-pills">
              ${['all', 'pass', 'warning', 'error']
                .map(
                  (s) =>
                    `<button type="button" class="pill js-filter-checks ${fStatus === s ? 'active' : ''}" data-status="${s}">${
                      s === 'all' ? 'All' : s === 'pass' ? `Passed (${audit.summary.passed})` : s === 'warning' ? `Warnings (${audit.summary.warnings})` : `Errors (${audit.summary.errors})`
                    }</button>`
                )
                .join('')}
            </div>
            <input type="search" id="checksSearchInput" class="search-input" placeholder="Search checks..." value="${esc(state.filters.checksSearch)}">
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Check</th>
                  <th>Category</th>
                  <th>Status</th>
                  <th>Weight</th>
                  <th>Summary</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                ${
                  filtered.length === 0
                    ? '<tr><td colspan="6" class="inner-empty">No checks match your current filter.</td></tr>'
                    : filtered
                        .map(
                          (c) => `
                        <tr>
                          <td><strong>${esc(c.name)}</strong></td>
                          <td>${esc(c.category)}</td>
                          <td>${statusBadge(c.status)}</td>
                          <td>${c.weight} pts</td>
                          <td class="cell-break">${esc(c.summary)}</td>
                          <td class="cell-break cell-mono muted">${esc(c.details)}</td>
                        </tr>
                      `
                        )
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function renderLinks(audit) {
    const container = document.getElementById('view-links');
    const fStatus = state.filters.linksStatus;
    const fQuery = state.filters.linksSearch.trim().toLowerCase();

    const filtered = (audit.links.results || []).filter((l) => {
      if (fStatus === 'broken' && l.status !== 'broken' && l.status !== 'error') return false;
      if (fStatus === 'redirect' && l.status !== 'redirect') return false;
      if (fStatus === 'ok' && l.status !== 'ok') return false;
      if (fQuery) {
        const hay = `${l.url} ${l.anchorText} ${l.statusCode ?? ''} ${l.error || ''}`.toLowerCase();
        if (!hay.includes(fQuery)) return false;
      }
      return true;
    });

    container.innerHTML = `
      <div class="grid-kpi">
        <div class="kpi-card">
          <span class="kpi-label">Unique Internal Links</span>
          <span class="kpi-value">${audit.links.uniqueInternalCount}</span>
          <span class="kpi-sub">${audit.links.externalCount} external link(s) on page</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Links Checked</span>
          <span class="kpi-value">${audit.links.checkedCount}</span>
          <span class="kpi-sub">${audit.links.skippedCount > 0 ? `${audit.links.skippedCount} skipped (crawl cap)` : 'All unique links checked'}</span>
        </div>
        <div class="kpi-card kpi-pass">
          <span class="kpi-label">Healthy (2xx)</span>
          <span class="kpi-value">${audit.links.okCount}</span>
          <span class="kpi-sub">${audit.links.redirectCount} redirected</span>
        </div>
        <div class="kpi-card kpi-err">
          <span class="kpi-label">Broken / Unreachable</span>
          <span class="kpi-value">${audit.links.brokenCount}</span>
          <span class="kpi-sub">4xx, 5xx, or network error</span>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3>Checked Internal Links (${filtered.length})</h3>
            <p class="card-subtitle">Each link is fetched with SSRF protection and request timeouts.</p>
          </div>
        </div>
        <div class="card-body">
          <div class="toolbar">
            <div class="filter-pills">
              ${[
                ['all', `All (${audit.links.checkedCount})`],
                ['broken', `Broken (${audit.links.brokenCount})`],
                ['redirect', `Redirect (${audit.links.redirectCount})`],
                ['ok', `OK (${audit.links.okCount})`],
              ]
                .map(
                  ([key, label]) =>
                    `<button type="button" class="pill js-filter-links ${fStatus === key ? 'active' : ''}" data-status="${key}">${label}</button>`
                )
                .join('')}
            </div>
            <input type="search" id="linksSearchInput" class="search-input" placeholder="Search URL or anchor text..." value="${esc(state.filters.linksSearch)}">
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>URL</th>
                  <th>Anchor Text</th>
                  <th>HTTP Status</th>
                  <th>State</th>
                  <th>Latency</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                ${
                  filtered.length === 0
                    ? '<tr><td colspan="6" class="inner-empty">No internal links match your filter.</td></tr>'
                    : filtered
                        .map((l) => {
                          const href = safeExternalHref(l.url);
                          const badgeState = l.status === 'broken' || l.status === 'error' ? 'error' : l.status === 'redirect' ? 'warning' : 'pass';
                          return `
                            <tr>
                              <td class="cell-break cell-mono">${href ? `<a href="${href}" target="_blank" rel="noopener noreferrer">${esc(l.url)}</a>` : esc(l.url)}</td>
                              <td class="cell-break">${esc(l.anchorText)}</td>
                              <td>${l.statusCode !== null ? esc(l.statusCode) : '—'}</td>
                              <td>${statusBadge(badgeState, l.status)}</td>
                              <td>${l.responseTimeMs !== null ? `${esc(l.responseTimeMs)} ms` : '—'}</td>
                              <td class="cell-break muted">${esc(l.error || (l.redirectHops ? `Redirected (${l.redirectHops} hop) → ${l.finalUrl}` : l.pageTitle || 'Accessible'))}</td>
                            </tr>
                          `;
                        })
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function renderImages(audit) {
    const container = document.getElementById('view-images');
    const fStatus = state.filters.imagesStatus;

    const filtered = (audit.images.items || []).filter((img) => {
      if (fStatus === 'all') return true;
      return img.altStatus === fStatus;
    });

    container.innerHTML = `
      <div class="grid-kpi">
        <div class="kpi-card">
          <span class="kpi-label">Total Images</span>
          <span class="kpi-value">${audit.images.total}</span>
          <span class="kpi-sub">&lt;img&gt; elements detected</span>
        </div>
        <div class="kpi-card kpi-pass">
          <span class="kpi-label">Descriptive Alt</span>
          <span class="kpi-value">${audit.images.withAltCount}</span>
          <span class="kpi-sub">Non-empty alt text present</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Empty Alt</span>
          <span class="kpi-value">${audit.images.emptyAltCount}</span>
          <span class="kpi-sub">Decorative (alt="")</span>
        </div>
        <div class="kpi-card kpi-err">
          <span class="kpi-label">Missing Alt Attribute</span>
          <span class="kpi-value">${audit.images.missingAltCount}</span>
          <span class="kpi-sub">Requires accessibility/SEO fix</span>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3>Image Alt Attribute Audit (${filtered.length})</h3>
        </div>
        <div class="card-body">
          <div class="toolbar">
            <div class="filter-pills">
              ${[
                ['all', `All (${audit.images.total})`],
                ['missing', `Missing Alt (${audit.images.missingAltCount})`],
                ['empty', `Empty Alt (${audit.images.emptyAltCount})`],
                ['present', `With Alt (${audit.images.withAltCount})`],
              ]
                .map(
                  ([key, label]) =>
                    `<button type="button" class="pill js-filter-images ${fStatus === key ? 'active' : ''}" data-status="${key}">${label}</button>`
                )
                .join('')}
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Image Source</th>
                  <th>Alt Status</th>
                  <th>Alt Text</th>
                  <th>Loading</th>
                </tr>
              </thead>
              <tbody>
                ${
                  filtered.length === 0
                    ? '<tr><td colspan="5" class="inner-empty">No images match your current filter.</td></tr>'
                    : filtered
                        .map((img) => {
                          const badge = img.altStatus === 'missing'
                            ? statusBadge('error', 'Missing')
                            : img.altStatus === 'empty'
                              ? statusBadge('info', 'Empty')
                              : statusBadge('pass', 'Present');
                          return `
                            <tr>
                              <td>${img.index}</td>
                              <td class="cell-break cell-mono">${esc(img.src)}</td>
                              <td>${badge}</td>
                              <td class="cell-break">${img.altStatus === 'missing' ? '<span class="muted">—</span>' : img.altStatus === 'empty' ? '<span class="muted">"" (decorative)</span>' : esc(img.altText)}</td>
                              <td>${esc(img.loading || 'default')}</td>
                            </tr>
                          `;
                        })
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function renderRobots(audit) {
    const container = document.getElementById('view-robots');
    const rt = audit.robotsTxt;
    const parsed = rt.parsed;

    if (!rt.accessible) {
      container.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h3>Robots.txt Status</h3>
            ${statusBadge('warning', 'Inaccessible')}
          </div>
          <div class="card-body">
            <p><strong>URL checked:</strong> <span class="cell-mono">${esc(rt.url)}</span></p>
            <p class="muted">${esc(rt.error || 'Could not retrieve robots.txt.')}</p>
          </div>
        </div>
      `;
      return;
    }

    const pathAllowedAll = parsed.auditedPathCheck?.allBotsAllowed;
    const pathAllowedGoogle = parsed.auditedPathCheck?.googlebotAllowed;

    container.innerHTML = `
      <div class="grid-kpi">
        <div class="kpi-card kpi-pass">
          <span class="kpi-label">File Status</span>
          <span class="kpi-value">HTTP ${esc(rt.statusCode)}</span>
          <span class="kpi-sub">${formatBytes(rt.bytesReceived)}</span>
        </div>
        <div class="kpi-card ${parsed.isRootBlocked ? 'kpi-err' : 'kpi-pass'}">
          <span class="kpi-label">Site Root (/)</span>
          <span class="kpi-value">${parsed.isRootBlocked ? 'Blocked' : 'Allowed'}</span>
          <span class="kpi-sub">For User-agent: *</span>
        </div>
        <div class="kpi-card ${!pathAllowedAll || !pathAllowedGoogle ? 'kpi-err' : 'kpi-pass'}">
          <span class="kpi-label">Audited Path</span>
          <span class="kpi-value">${!pathAllowedAll || !pathAllowedGoogle ? 'Restricted' : 'Allowed'}</span>
          <span class="kpi-sub">${esc(audit.page.pathname)}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Directives</span>
          <span class="kpi-value">${parsed.disallowCount} / ${parsed.allowCount}</span>
          <span class="kpi-sub">Disallow / Allow · ${parsed.sitemaps.length} sitemap(s)</span>
        </div>
      </div>

      <div class="grid-two-col">
        <div class="card">
          <div class="card-header">
            <h3>Crawl Restrictions (${parsed.crawlRestrictions.length})</h3>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>User-Agent</th>
                  <th>Rule</th>
                  <th>Path</th>
                </tr>
              </thead>
              <tbody>
                ${
                  parsed.crawlRestrictions.length === 0
                    ? '<tr><td colspan="3" class="inner-empty">No Allow or Disallow rules declared.</td></tr>'
                    : parsed.crawlRestrictions
                        .map(
                          (r) => `
                          <tr>
                            <td class="cell-mono">${esc(r.userAgent)}</td>
                            <td>${statusBadge(r.type === 'Disallow' ? (r.blocksEntireSite ? 'error' : 'warning') : 'pass', r.type)}</td>
                            <td class="cell-mono">${esc(r.path)}${r.blocksEntireSite ? ' <strong>(blocks entire site)</strong>' : ''}</td>
                          </tr>
                        `
                        )
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3>Sitemaps &amp; Crawl Delays</h3>
          </div>
          <div class="card-body">
            <h4 style="margin:0 0 8px;font-size:13.5px">Sitemap Directives</h4>
            ${
              parsed.sitemaps.length === 0
                ? '<p class="muted" style="margin:0 0 18px">No Sitemap directives declared in robots.txt.</p>'
                : `<ul style="margin:0 0 18px;padding-left:18px">${parsed.sitemaps.map((s) => `<li class="cell-mono" style="word-break:break-all;margin-bottom:4px">${esc(s)}</li>`).join('')}</ul>`
            }
            <h4 style="margin:0 0 8px;font-size:13.5px">Crawl-Delay Directives</h4>
            ${
              parsed.crawlDelays.length === 0
                ? '<p class="muted" style="margin:0">No Crawl-delay rules specified.</p>'
                : `<ul style="margin:0;padding-left:18px">${parsed.crawlDelays.map((d) => `<li><strong>${esc(d.userAgent)}</strong>: ${esc(d.seconds)}s</li>`).join('')}</ul>`
            }
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3>Raw robots.txt Content</h3>
            <p class="card-subtitle cell-mono">${esc(rt.url)}</p>
          </div>
          <button class="btn btn-secondary btn-sm" type="button" id="copyRobotsBtn">Copy Content</button>
        </div>
        <div class="card-body">
          <pre class="code-block">${esc(rt.content || '(empty file)')}</pre>
        </div>
      </div>
    `;
  }

  function renderSitemap(audit) {
    const container = document.getElementById('view-sitemap');
    const sm = audit.sitemap;
    const fQuery = state.filters.sitemapSearch.trim().toLowerCase();

    if (!sm.accessible) {
      container.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h3>XML Sitemap Status</h3>
            ${statusBadge('warning', 'Not Found')}
          </div>
          <div class="card-body">
            <p><strong>Primary URL checked:</strong> <span class="cell-mono">${esc(sm.url)}</span></p>
            <p class="muted">${esc(sm.error || 'No valid XML sitemap was accessible.')}</p>
            ${
              sm.attempts?.length
                ? `<div class="table-wrap" style="margin-top:12px">
                    <table>
                      <thead><tr><th>Candidate URL</th><th>Status</th><th>Error</th></tr></thead>
                      <tbody>
                        ${sm.attempts.map((a) => `<tr><td class="cell-mono cell-break">${esc(a.url)}</td><td>${a.statusCode ?? '—'}</td><td>${esc(a.error || 'OK')}</td></tr>`).join('')}
                      </tbody>
                    </table>
                  </div>`
                : ''
            }
          </div>
        </div>
      `;
      return;
    }

    const filteredUrls = (sm.urls || []).filter((entry) => {
      if (!fQuery) return true;
      return entry.loc.toLowerCase().includes(fQuery);
    });

    container.innerHTML = `
      <div class="grid-kpi">
        <div class="kpi-card kpi-pass">
          <span class="kpi-label">Sitemap Status</span>
          <span class="kpi-value">HTTP ${esc(sm.statusCode)}</span>
          <span class="kpi-sub">Accessible &amp; valid XML</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Sitemap Type</span>
          <span class="kpi-value" style="font-size:22px">${esc(sm.type)}</span>
          <span class="kpi-sub">${sm.type === 'sitemapindex' ? `${sm.childSitemapsFetched}/${sm.childSitemaps.length} child sitemaps fetched` : 'Standard URL set'}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Total URLs Found</span>
          <span class="kpi-value">${esc(sm.totalUrlsFound)}</span>
          <span class="kpi-sub">${sm.truncated ? `Showing first ${sm.displayedCount}` : 'All parsed URLs shown'}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Child Sitemaps</span>
          <span class="kpi-value">${sm.childSitemaps?.length || 0}</span>
          <span class="kpi-sub">${sm.childErrors?.length || 0} fetch error(s)</span>
        </div>
      </div>

      ${
        sm.childSitemaps?.length
          ? `<div class="card">
              <div class="card-header"><h3>Child Sitemaps in Index (${sm.childSitemaps.length})</h3></div>
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Child Sitemap URL</th><th>Last Modified</th></tr></thead>
                  <tbody>
                    ${sm.childSitemaps.map((c) => `<tr><td class="cell-mono cell-break">${esc(c.loc)}</td><td>${esc(c.lastmod || '—')}</td></tr>`).join('')}
                  </tbody>
                </table>
              </div>
            </div>`
          : ''
      }

      <div class="card">
        <div class="card-header">
          <div>
            <h3>Parsed Sitemap URLs (${filteredUrls.length})</h3>
            <p class="card-subtitle cell-mono">${esc(sm.url)}</p>
          </div>
          <input type="search" id="sitemapSearchInput" class="search-input" placeholder="Filter sitemap URLs..." value="${esc(state.filters.sitemapSearch)}">
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>URL (&lt;loc&gt;)</th>
                <th>Last Modified</th>
                <th>Change Freq</th>
                <th>Priority</th>
              </tr>
            </thead>
            <tbody>
              ${
                filteredUrls.length === 0
                  ? '<tr><td colspan="5" class="inner-empty">No sitemap URLs match your filter.</td></tr>'
                  : filteredUrls
                      .map((entry, idx) => {
                        const href = safeExternalHref(entry.loc);
                        return `
                          <tr>
                            <td>${idx + 1}</td>
                            <td class="cell-mono cell-break">${href ? `<a href="${href}" target="_blank" rel="noopener noreferrer">${esc(entry.loc)}</a>` : esc(entry.loc)}</td>
                            <td>${esc(entry.lastmod || '—')}</td>
                            <td>${esc(entry.changefreq || '—')}</td>
                            <td>${esc(entry.priority || '—')}</td>
                          </tr>
                        `;
                      })
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderRecommendations(audit) {
    const container = document.getElementById('view-recommendations');
    const fSev = state.filters.recsSeverity;

    const filtered = audit.recommendations.filter((r) => {
      if (fSev === 'all') return true;
      return r.severity === fSev;
    });

    container.innerHTML = `
      <div class="toolbar">
        <div class="filter-pills">
          ${[
            ['all', `All Issues (${audit.recommendations.length})`],
            ['error', `Errors (${audit.summary.errors})`],
            ['warning', `Warnings (${audit.summary.warnings})`],
          ]
            .map(
              ([key, label]) =>
                `<button type="button" class="pill js-filter-recs ${fSev === key ? 'active' : ''}" data-severity="${key}">${label}</button>`
            )
            .join('')}
        </div>
      </div>

      ${
        filtered.length === 0
          ? `<div class="card"><div class="inner-empty">No recommendations in this category. Great job!</div></div>`
          : `<div class="rec-list">
              ${filtered
                .map(
                  (r) => `
                  <article class="rec-card ${r.severity === 'error' ? 'rec-error' : ''}">
                    <div class="rec-top">
                      <div class="rec-title-group">
                        <h4>${esc(r.title)}</h4>
                        ${statusBadge(r.severity)}
                        ${statusBadge(r.priority.toLowerCase(), `${r.priority} Priority`)}
                        <span class="badge badge-neutral">${esc(r.category)}</span>
                      </div>
                      <span class="muted" style="font-size:12px">Impact: <strong>${esc(r.impact)}</strong></span>
                    </div>
                    <div class="rec-body">
                      <div class="rec-box">
                        <strong>Why this matters</strong>
                        <p>${esc(r.issue)}</p>
                      </div>
                      <div class="rec-box">
                        <strong>How to fix it</strong>
                        <p>${esc(r.action)}</p>
                      </div>
                    </div>
                  </article>
                `
                )
                .join('')}
            </div>`
      }
    `;
  }

  function renderCurrentView() {
    if (!state.audit) return;
    switch (state.currentView) {
      case 'overview': renderOverview(state.audit); break;
      case 'checks': renderChecks(state.audit); break;
      case 'links': renderLinks(state.audit); break;
      case 'images': renderImages(state.audit); break;
      case 'robots': renderRobots(state.audit); break;
      case 'sitemap': renderSitemap(state.audit); break;
      case 'recommendations': renderRecommendations(state.audit); break;
    }
  }

  // --- Audit API Request ---
  async function runWebsiteAudit(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) {
      showError('URL Required', 'Please enter a valid website URL (for example, https://example.com).');
      el.urlInput.focus();
      return;
    }

    hideError();
    state.isLoading = true;
    el.runAuditBtn.disabled = true;
    el.runAuditBtn.innerHTML = '<span class="btn-label">Auditing…</span>';
    el.exportCsvBtn.disabled = true;
    el.loadingState.classList.remove('hidden');
    el.emptyState.classList.add('hidden');
    el.dashboardContent.classList.add('hidden');

    try {
      const response = await fetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const msg = data.error || `Audit failed with status HTTP ${response.status}.`;
        showError('Unable to Audit Website', msg);
        if (state.audit) {
          el.dashboardContent.classList.remove('hidden');
        } else {
          el.emptyState.classList.remove('hidden');
        }
        return;
      }

      state.audit = data;
      // Reset view filters on new audit
      state.filters.checksStatus = 'all';
      state.filters.checksSearch = '';
      state.filters.linksStatus = 'all';
      state.filters.linksSearch = '';
      state.filters.imagesStatus = 'all';
      state.filters.sitemapSearch = '';
      state.filters.recsSeverity = 'all';

      el.urlInput.value = data.meta.auditedUrl;
      renderAuditMetaBar(data);
      updateSidebarBadges(data);
      saveToHistory(data);
      renderHistory();
      el.exportCsvBtn.disabled = false;
      el.dashboardContent.classList.remove('hidden');
      switchView(state.currentView);
    } catch {
      showError('Connection Error', 'Could not reach the audit server. Please make sure the server is running and try again.');
      if (state.audit) {
        el.dashboardContent.classList.remove('hidden');
      } else {
        el.emptyState.classList.remove('hidden');
      }
    } finally {
      state.isLoading = false;
      el.loadingState.classList.add('hidden');
      el.runAuditBtn.disabled = false;
      el.runAuditBtn.innerHTML = '<span class="btn-label">Run Audit</span>';
    }
  }

  // --- CSV Export ---
  async function exportCsvReport() {
    if (!state.audit) return;
    hideError();
    el.exportCsvBtn.disabled = true;

    try {
      const res = await fetch('/api/export/csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audit: state.audit }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        showError('Export Failed', errData.error || 'Could not generate CSV file.');
        return;
      }

      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/i);
      const filename = match ? match[1] : 'seo-audit-report.csv';

      const blob = await res.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    } catch {
      showError('Export Failed', 'Network error while generating CSV report.');
    } finally {
      el.exportCsvBtn.disabled = !state.audit;
    }
  }

  // --- Event Binding ---
  el.auditForm.addEventListener('submit', (e) => {
    e.preventDefault();
    runWebsiteAudit(el.urlInput.value);
  });

  el.exportCsvBtn.addEventListener('click', exportCsvReport);

  el.navList.addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (btn && btn.dataset.view) {
      switchView(btn.dataset.view);
    }
  });

  el.menuBtn.addEventListener('click', () => toggleSidebar(true));
  el.sidebarClose.addEventListener('click', () => toggleSidebar(false));
  el.sidebarOverlay.addEventListener('click', () => toggleSidebar(false));

  el.clearHistoryBtn.addEventListener('click', () => {
    try {
      localStorage.removeItem(HISTORY_KEY);
    } catch {
      // ignore
    }
    renderHistory();
  });

  // Delegated clicks for dynamic view controls
  document.addEventListener('click', (e) => {
    const gotoBtn = e.target.closest('.js-goto-view');
    if (gotoBtn && gotoBtn.dataset.view) {
      switchView(gotoBtn.dataset.view);
      return;
    }

    const rerunBtn = e.target.closest('.js-rerun-url');
    if (rerunBtn && rerunBtn.dataset.url) {
      el.urlInput.value = rerunBtn.dataset.url;
      runWebsiteAudit(rerunBtn.dataset.url);
      return;
    }

    const fCheck = e.target.closest('.js-filter-checks');
    if (fCheck) {
      state.filters.checksStatus = fCheck.dataset.status;
      renderChecks(state.audit);
      return;
    }

    const fLink = e.target.closest('.js-filter-links');
    if (fLink) {
      state.filters.linksStatus = fLink.dataset.status;
      renderLinks(state.audit);
      return;
    }

    const fImg = e.target.closest('.js-filter-images');
    if (fImg) {
      state.filters.imagesStatus = fImg.dataset.status;
      renderImages(state.audit);
      return;
    }

    const fRec = e.target.closest('.js-filter-recs');
    if (fRec) {
      state.filters.recsSeverity = fRec.dataset.severity;
      renderRecommendations(state.audit);
      return;
    }

    if (e.target.id === 'copyRobotsBtn' && state.audit?.robotsTxt?.content) {
      const btn = e.target;
      navigator.clipboard?.writeText(state.audit.robotsTxt.content).then(() => {
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = 'Copy Content'; }, 1600);
      }).catch(() => {});
    }
  });

  // Delegated search input handling (preserving focus/caret position)
  document.addEventListener('input', (e) => {
    if (!state.audit) return;
    if (e.target.id === 'checksSearchInput') {
      state.filters.checksSearch = e.target.value;
      const pos = e.target.selectionStart;
      renderChecks(state.audit);
      const next = document.getElementById('checksSearchInput');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    } else if (e.target.id === 'linksSearchInput') {
      state.filters.linksSearch = e.target.value;
      const pos = e.target.selectionStart;
      renderLinks(state.audit);
      const next = document.getElementById('linksSearchInput');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    } else if (e.target.id === 'sitemapSearchInput') {
      state.filters.sitemapSearch = e.target.value;
      const pos = e.target.selectionStart;
      renderSitemap(state.audit);
      const next = document.getElementById('sitemapSearchInput');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    }
  });

  // Initial load
  renderHistory();
})();
