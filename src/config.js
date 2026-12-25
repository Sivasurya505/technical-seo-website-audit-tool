export const CONFIG = {
  PORT: Number.parseInt(process.env.PORT || '3000', 10),
  HOST: process.env.HOST || '127.0.0.1',
  USER_AGENT: 'TechnicalSEOAuditTool/1.0 (+https://github.com/technical-seo-audit-tool)',
  REQUEST_TIMEOUT_MS: 12000,
  AUX_TIMEOUT_MS: 7000,
  LINK_TIMEOUT_MS: 6000,
  MAX_REDIRECTS: 5,
  MAX_HTML_BYTES: 5 * 1024 * 1024, // 5 MB
  MAX_ROBOTS_BYTES: 1 * 1024 * 1024, // 1 MB
  MAX_SITEMAP_BYTES: 5 * 1024 * 1024, // 5 MB
  MAX_LINK_BYTES: 512 * 1024, // 512 KB (for reading HTML titles on internal links)
  MAX_INTERNAL_LINKS_TO_CHECK: 20,
  LINK_CHECK_CONCURRENCY: 5,
  MAX_SITEMAP_INDEX_CHILDREN: 5,
  MAX_SITEMAP_URLS_DISPLAY: 200,
  MAX_JSON_BODY_BYTES: 2 * 1024 * 1024, // 2 MB for CSV export payload
};

export const SEO_THRESHOLDS = {
  TITLE_MIN_LENGTH: 30,
  TITLE_MAX_LENGTH: 60,
  META_DESC_MIN_LENGTH: 70,
  META_DESC_MAX_LENGTH: 160,
  H1_MAX_LENGTH: 70,
};
