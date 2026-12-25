/**
 * Escapes a single CSV field following RFC 4180 and neutralizes
 * spreadsheet formula injection (=, +, -, @, tab, CR prefixes).
 */
export function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value).replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  // Guard against Excel/Sheets formula injection
  if (/^[=+\-@\t]/.test(str)) {
    str = `'${str}`;
  }

  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildRow(cells) {
  return cells.map(escapeCsvCell).join(',');
}

/**
 * Generates a comprehensive, analyst-friendly CSV report from a completed audit object.
 */
export function generateAuditCsv(audit) {
  const rows = [];

  // Header
  rows.push(buildRow([
    'Section',
    'Item',
    'Category',
    'Status',
    'Severity / Priority',
    'Weight',
    'Summary / Value',
    'Details / Recommendation',
  ]));

  // Audit Overview Metadata
  rows.push(buildRow(['Overview', 'Audited URL', 'Meta', 'info', '', '', audit.meta?.auditedUrl || '', `Audited at ${audit.meta?.auditedAt || ''}`]));
  rows.push(buildRow(['Overview', 'SEO Audit Score', 'Meta', audit.score >= 80 ? 'pass' : audit.score >= 50 ? 'warning' : 'error', '', '', `${audit.score}/100 (Grade ${audit.grade})`, audit.label || '']));
  rows.push(buildRow(['Overview', 'Total Checks', 'Meta', 'info', '', '', audit.summary?.totalChecks ?? 0, `Passed: ${audit.summary?.passed ?? 0}, Warnings: ${audit.summary?.warnings ?? 0}, Errors: ${audit.summary?.errors ?? 0}`]));
  rows.push(buildRow(['Overview', 'HTTP Status Code', 'Meta', audit.page?.statusCode >= 400 ? 'error' : 'pass', '', '', audit.page?.statusCode ?? '', `Response time: ${audit.page?.responseTimeMs ?? ''} ms`]));

  // Technical SEO Checks
  const checks = Array.isArray(audit.checks) ? audit.checks : [];
  for (const check of checks) {
    rows.push(buildRow([
      'Technical Check',
      check.name,
      check.category,
      check.status,
      check.status === 'error' ? 'High' : check.status === 'warning' ? 'Medium' : 'None',
      check.weight,
      check.summary,
      check.details,
    ]));
  }

  // Recommendations
  const recommendations = Array.isArray(audit.recommendations) ? audit.recommendations : [];
  for (const rec of recommendations) {
    rows.push(buildRow([
      'Recommendation',
      rec.title,
      rec.category,
      rec.severity,
      rec.priority,
      '',
      rec.issue,
      rec.action,
    ]));
  }

  // Internal Links
  const linkResults = Array.isArray(audit.links?.results) ? audit.links.results : [];
  for (const link of linkResults) {
    rows.push(buildRow([
      'Internal Link',
      link.url,
      'Crawlability',
      link.status,
      link.status === 'broken' || link.status === 'error' ? 'High' : 'Low',
      '',
      `HTTP ${link.statusCode ?? 'ERR'} | Anchor: ${link.anchorText || ''}`,
      link.error || (link.redirectHops ? `Redirected (${link.redirectHops} hop(s)) to ${link.finalUrl}` : 'OK'),
    ]));
  }

  // Images missing or empty alt
  const images = Array.isArray(audit.images?.items) ? audit.images.items : [];
  for (const img of images) {
    if (img.altStatus === 'present') continue;
    rows.push(buildRow([
      'Image Alt',
      img.src,
      'Accessibility & SEO',
      img.altStatus === 'missing' ? 'warning' : 'info',
      img.altStatus === 'missing' ? 'Medium' : 'Low',
      '',
      img.altStatus === 'missing' ? 'Missing alt attribute' : 'Empty alt attribute (decorative)',
      img.altStatus === 'missing' ? 'Add descriptive alt text to this image.' : 'Verify image is purely decorative.',
    ]));
  }

  // Robots.txt Summary
  if (audit.robotsTxt) {
    rows.push(buildRow([
      'Robots.txt',
      audit.robotsTxt.url,
      'Crawlability',
      audit.robotsTxt.accessible ? 'pass' : 'warning',
      '',
      '',
      audit.robotsTxt.accessible ? `Accessible (HTTP ${audit.robotsTxt.statusCode})` : 'Inaccessible',
      audit.robotsTxt.accessible
        ? `Disallow rules: ${audit.robotsTxt.parsed?.disallowCount ?? 0}, Allow rules: ${audit.robotsTxt.parsed?.allowCount ?? 0}, Sitemaps: ${audit.robotsTxt.parsed?.sitemaps?.length ?? 0}`
        : (audit.robotsTxt.error || ''),
    ]));
  }

  // XML Sitemap Summary & URLs
  if (audit.sitemap) {
    rows.push(buildRow([
      'XML Sitemap',
      audit.sitemap.url,
      'Crawlability',
      audit.sitemap.accessible ? 'pass' : 'warning',
      '',
      '',
      audit.sitemap.accessible ? `Found ${audit.sitemap.totalUrlsFound} URL(s) (${audit.sitemap.type})` : 'Inaccessible',
      audit.sitemap.error || '',
    ]));
    const smUrls = Array.isArray(audit.sitemap.urls) ? audit.sitemap.urls : [];
    for (const entry of smUrls) {
      rows.push(buildRow([
        'Sitemap URL',
        entry.loc,
        'Crawlability',
        'info',
        '',
        '',
        entry.lastmod ? `Last modified: ${entry.lastmod}` : 'Listed in sitemap',
        entry.priority ? `Priority: ${entry.priority}` : '',
      ]));
    }
  }

  return `\uFEFF${rows.join('\r\n')}\r\n`;
}
