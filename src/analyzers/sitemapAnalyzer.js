import zlib from 'node:zlib';
import * as cheerio from 'cheerio';
import { CONFIG } from '../config.js';
import { safeFetch } from '../net/safeFetcher.js';

function decodeMaybeGzip(res) {
  const buf = res.rawBuffer;
  if (buf && buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    try {
      return zlib.gunzipSync(buf, { maxOutputLength: CONFIG.MAX_SITEMAP_BYTES * 3 }).toString('utf8');
    } catch {
      return res.body || '';
    }
  }
  return res.body || '';
}

/**
 * Parses an XML sitemap string (<urlset> or <sitemapindex>).
 */
export function parseSitemapXml(xmlString) {
  const trimmed = String(xmlString || '').trim();
  if (!trimmed) {
    return { type: 'invalid', urls: [], childSitemaps: [], error: 'Sitemap file is empty.' };
  }

  // Basic HTML detection (soft-404 returning HTML page for /sitemap.xml)
  if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return {
      type: 'invalid',
      urls: [],
      childSitemaps: [],
      error: 'URL returned an HTML page instead of XML sitemap data.',
    };
  }

  const $ = cheerio.load(trimmed, { xmlMode: true });

  const hasUrlset = $('urlset').length > 0;
  const hasSitemapIndex = $('sitemapindex').length > 0;

  if (hasSitemapIndex) {
    const childSitemaps = [];
    $('sitemapindex > sitemap, sitemap').each((_, el) => {
      const loc = $(el).find('loc').first().text().trim();
      const lastmod = $(el).find('lastmod').first().text().trim() || null;
      if (loc && /^https?:\/\//i.test(loc)) {
        childSitemaps.push({ loc, lastmod });
      }
    });
    return {
      type: 'sitemapindex',
      urls: [],
      childSitemaps,
      error: childSitemaps.length === 0 ? 'Sitemap index contains no valid <loc> entries.' : null,
    };
  }

  if (hasUrlset) {
    const urls = [];
    $('urlset > url, url').each((_, el) => {
      const loc = $(el).find('loc').first().text().trim();
      if (!loc || !/^https?:\/\//i.test(loc)) return;
      urls.push({
        loc,
        lastmod: $(el).find('lastmod').first().text().trim() || null,
        changefreq: $(el).find('changefreq').first().text().trim() || null,
        priority: $(el).find('priority').first().text().trim() || null,
      });
    });
    return {
      type: 'urlset',
      urls,
      childSitemaps: [],
      error: null,
    };
  }

  return {
    type: 'invalid',
    urls: [],
    childSitemaps: [],
    error: 'XML document does not contain a valid <urlset> or <sitemapindex> root element.',
  };
}

/**
 * Checks sitemap availability using robots.txt Sitemap directives first,
 * then falling back to /sitemap.xml. Parses URLs and child sitemap indexes.
 */
export async function checkSitemap(origin, robotsSitemaps = [], { fetcher = safeFetch } = {}) {
  const candidates = [];
  for (const sm of robotsSitemaps) {
    if (sm && /^https?:\/\//i.test(sm) && !candidates.includes(sm)) {
      candidates.push(sm);
    }
  }
  const defaultSitemap = `${origin}/sitemap.xml`;
  if (!candidates.includes(defaultSitemap)) {
    candidates.push(defaultSitemap);
  }

  const attempts = [];
  let activeSitemapUrl = null;
  let activeStatusCode = null;
  let activeType = null;
  let childSitemaps = [];
  const allUrlsMap = new Map();
  const childErrors = [];

  for (const candidateUrl of candidates) {
    try {
      const res = await fetcher(candidateUrl, {
        timeoutMs: CONFIG.AUX_TIMEOUT_MS,
        maxBytes: CONFIG.MAX_SITEMAP_BYTES,
        accept: 'application/xml,text/xml,*/*;q=0.8',
      });

      if (res.statusCode < 200 || res.statusCode >= 300) {
        attempts.push({ url: candidateUrl, statusCode: res.statusCode, error: `HTTP ${res.statusCode}` });
        continue;
      }

      const xml = decodeMaybeGzip(res);
      const parsed = parseSitemapXml(xml);

      if (parsed.type === 'invalid') {
        attempts.push({ url: candidateUrl, statusCode: res.statusCode, error: parsed.error });
        continue;
      }

      activeSitemapUrl = res.finalUrl || candidateUrl;
      activeStatusCode = res.statusCode;
      activeType = parsed.type;
      attempts.push({ url: candidateUrl, statusCode: res.statusCode, error: null });

      if (parsed.type === 'urlset') {
        for (const entry of parsed.urls) {
          if (!allUrlsMap.has(entry.loc)) allUrlsMap.set(entry.loc, entry);
        }
      } else if (parsed.type === 'sitemapindex') {
        childSitemaps = parsed.childSitemaps;
        const childrenToFetch = parsed.childSitemaps.slice(0, CONFIG.MAX_SITEMAP_INDEX_CHILDREN);
        for (const child of childrenToFetch) {
          try {
            const childRes = await fetcher(child.loc, {
              timeoutMs: CONFIG.AUX_TIMEOUT_MS,
              maxBytes: CONFIG.MAX_SITEMAP_BYTES,
              accept: 'application/xml,text/xml,*/*;q=0.8',
            });
            if (childRes.statusCode >= 200 && childRes.statusCode < 300) {
              const childXml = decodeMaybeGzip(childRes);
              const childParsed = parseSitemapXml(childXml);
              if (childParsed.type === 'urlset') {
                for (const entry of childParsed.urls) {
                  if (!allUrlsMap.has(entry.loc)) allUrlsMap.set(entry.loc, entry);
                }
              } else {
                childErrors.push(`${child.loc}: ${childParsed.error || 'Unsupported nested sitemap'}`);
              }
            } else {
              childErrors.push(`${child.loc}: HTTP ${childRes.statusCode}`);
            }
          } catch (childErr) {
            childErrors.push(`${child.loc}: ${childErr.message}`);
          }
        }
      }

      break;
    } catch (err) {
      attempts.push({ url: candidateUrl, statusCode: null, error: err.message });
    }
  }

  const allUrls = Array.from(allUrlsMap.values());
  const accessible = Boolean(activeSitemapUrl);

  return {
    url: activeSitemapUrl || defaultSitemap,
    accessible,
    statusCode: activeStatusCode,
    type: activeType,
    totalUrlsFound: allUrls.length,
    displayedCount: Math.min(allUrls.length, CONFIG.MAX_SITEMAP_URLS_DISPLAY),
    truncated: allUrls.length > CONFIG.MAX_SITEMAP_URLS_DISPLAY,
    urls: allUrls.slice(0, CONFIG.MAX_SITEMAP_URLS_DISPLAY),
    childSitemaps,
    childSitemapsFetched: Math.min(childSitemaps.length, CONFIG.MAX_SITEMAP_INDEX_CHILDREN),
    childErrors,
    attempts,
    error: accessible ? null : (attempts[0]?.error || 'XML sitemap not found or inaccessible.'),
  };
}
