import { safeFetch } from '../net/safeFetcher.js';
import { validateAndResolveUrl } from '../security/urlValidator.js';
import { analyzeHtml } from '../analyzers/htmlAnalyzer.js';
import { checkRobotsTxt } from '../analyzers/robotsAnalyzer.js';
import { checkSitemap } from '../analyzers/sitemapAnalyzer.js';
import { checkInternalLinks } from '../analyzers/linkChecker.js';
import { evaluateAudit } from '../analyzers/scoring.js';
import { CONFIG } from '../config.js';

/**
 * Checks whether an HTTP URL also serves a reachable HTTPS version.
 */
async function probeHttpsAvailability(finalUrl, fetcher) {
  try {
    const parsed = new URL(finalUrl);
    if (parsed.protocol === 'https:') {
      return { available: true, note: 'Already served over HTTPS.' };
    }
    const httpsCandidate = `https://${parsed.host}${parsed.pathname}${parsed.search}`;
    const res = await fetcher(httpsCandidate, {
      method: 'HEAD',
      timeoutMs: CONFIG.AUX_TIMEOUT_MS,
      maxBytes: 1024,
    });
    if (res.statusCode >= 200 && res.statusCode < 400) {
      return {
        available: true,
        note: `HTTPS version responded with HTTP ${res.statusCode} at ${res.finalUrl}.`,
      };
    }
    return {
      available: false,
      note: `HTTPS probe returned HTTP ${res.statusCode}.`,
    };
  } catch (err) {
    return {
      available: false,
      note: `HTTPS version could not be reached (${err.message}).`,
    };
  }
}

/**
 * Runs a complete, live Technical SEO audit for a given URL.
 */
export async function runAudit(rawUrl, options = {}) {
  const { fetcher = safeFetch, dnsLookup } = options;
  const startedAt = Date.now();

  // 1. Validate URL syntax + SSRF protection + DNS check
  const validated = await validateAndResolveUrl(rawUrl, {
    allowAutoScheme: true,
    dnsLookup,
  });

  // 2. Fetch main HTML page safely
  const mainResponse = await fetcher(validated.url.href, {
    method: 'GET',
    timeoutMs: CONFIG.REQUEST_TIMEOUT_MS,
    maxBytes: CONFIG.MAX_HTML_BYTES,
    allowAutoScheme: false,
    dnsLookup,
  });

  // Ensure content is HTML-ish (or still report status code if 4xx/5xx error page)
  const contentType = mainResponse.contentType || '';
  const isHtml = /text\/html|application\/xhtml\+xml/i.test(contentType) ||
    /<!doctype html|<html/i.test((mainResponse.body || '').slice(0, 1000));

  if (!isHtml && mainResponse.statusCode >= 200 && mainResponse.statusCode < 300) {
    const err = new Error(
      `The URL returned "${contentType || 'non-HTML content'}" instead of an HTML webpage.`
    );
    err.code = 'NON_HTML_CONTENT';
    throw err;
  }

  // 3. Parse and analyze HTML with Cheerio
  const analysis = analyzeHtml({
    html: mainResponse.body,
    finalUrl: mainResponse.finalUrl,
    statusCode: mainResponse.statusCode,
    headers: mainResponse.headers,
    contentType: mainResponse.contentType,
    responseTimeMs: mainResponse.responseTimeMs,
    bytesReceived: mainResponse.bytesReceived,
    redirectChain: mainResponse.redirectChain,
  });

  // 4. Run robots.txt check, internal link check, and optional HTTPS probe in parallel
  const [robotsTxt, linkCheck, httpsCheck] = await Promise.all([
    checkRobotsTxt(analysis.page.origin, analysis.page.pathname, { fetcher }),
    checkInternalLinks(analysis.links.internalLinks, { fetcher }),
    analysis.page.isHttps
      ? Promise.resolve({ available: true, note: 'Already served over HTTPS.' })
      : probeHttpsAvailability(analysis.page.finalUrl, fetcher),
  ]);

  // 5. Run XML sitemap check (uses Sitemap directives from robots.txt first, then /sitemap.xml)
  const robotsSitemaps = robotsTxt.accessible && robotsTxt.parsed?.sitemaps
    ? robotsTxt.parsed.sitemaps
    : [];
  const sitemap = await checkSitemap(analysis.page.origin, robotsSitemaps, { fetcher });

  // 6. Score audit & build recommendations
  const evaluation = evaluateAudit({
    analysis,
    linkCheck,
    robotsTxt,
    sitemap,
    httpsCheck,
  });

  const durationMs = Date.now() - startedAt;

  return {
    meta: {
      inputUrl: rawUrl,
      auditedUrl: analysis.page.finalUrl,
      origin: analysis.page.origin,
      auditedAt: new Date().toISOString(),
      durationMs,
    },
    score: evaluation.score,
    grade: evaluation.grade,
    label: evaluation.label,
    summary: evaluation.summary,
    categories: evaluation.categories,
    checks: evaluation.checks,
    recommendations: evaluation.recommendations,
    page: analysis.page,
    title: analysis.title,
    metaDescription: analysis.metaDescription,
    canonical: analysis.canonical,
    robots: analysis.robots,
    headings: analysis.headings,
    viewport: analysis.viewport,
    images: analysis.images,
    links: {
      totalLinks: analysis.links.totalLinks,
      uniqueInternalCount: analysis.links.uniqueInternalCount,
      externalCount: analysis.links.externalCount,
      nofollowInternalCount: analysis.links.nofollowInternalCount,
      checkedCount: linkCheck.checkedCount,
      skippedCount: linkCheck.skippedCount,
      okCount: linkCheck.okCount,
      redirectCount: linkCheck.redirectCount,
      brokenCount: linkCheck.brokenCount,
      results: linkCheck.results,
    },
    social: analysis.social,
    robotsTxt,
    sitemap,
  };
}
