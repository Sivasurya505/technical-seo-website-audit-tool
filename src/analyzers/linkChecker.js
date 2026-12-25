import * as cheerio from 'cheerio';
import { CONFIG } from '../config.js';
import { safeFetch } from '../net/safeFetcher.js';

/**
 * Checks a bounded set of internal links for HTTP status codes and broken links.
 * Also reads HTML <title> tags when available to detect cross-page duplicate titles.
 */
export async function checkInternalLinks(
  internalLinks,
  {
    fetcher = safeFetch,
    maxLinks = CONFIG.MAX_INTERNAL_LINKS_TO_CHECK,
    concurrency = CONFIG.LINK_CHECK_CONCURRENCY,
  } = {}
) {
  const candidates = internalLinks.filter((link) => !link.isSelf).slice(0, maxLinks);
  const skippedCount = Math.max(0, internalLinks.filter((l) => !l.isSelf).length - candidates.length);
  const results = new Array(candidates.length);

  let nextIndex = 0;

  async function worker() {
    while (nextIndex < candidates.length) {
      const idx = nextIndex;
      nextIndex += 1;
      const link = candidates[idx];

      try {
        const res = await fetcher(link.url, {
          method: 'GET',
          timeoutMs: CONFIG.LINK_TIMEOUT_MS,
          maxBytes: CONFIG.MAX_LINK_BYTES,
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        });

        let pageTitle = null;
        if (
          res.statusCode >= 200 &&
          res.statusCode < 300 &&
          /text\/html|application\/xhtml\+xml/i.test(res.contentType) &&
          res.body
        ) {
          const $ = cheerio.load(res.body);
          const t = $('title').first().text().replace(/\s+/g, ' ').trim();
          if (t) pageTitle = t;
        }

        const isBroken = res.statusCode >= 400;
        const wasRedirected = Array.isArray(res.redirectChain) && res.redirectChain.length > 0;

        results[idx] = {
          url: link.url,
          finalUrl: res.finalUrl || link.url,
          anchorText: link.anchorText,
          statusCode: res.statusCode,
          status: isBroken ? 'broken' : wasRedirected ? 'redirect' : 'ok',
          redirectHops: wasRedirected ? res.redirectChain.length : 0,
          responseTimeMs: res.responseTimeMs,
          pageTitle,
          error: isBroken ? `HTTP ${res.statusCode}` : null,
        };
      } catch (err) {
        results[idx] = {
          url: link.url,
          finalUrl: link.url,
          anchorText: link.anchorText,
          statusCode: null,
          status: 'error',
          redirectHops: 0,
          responseTimeMs: null,
          pageTitle: null,
          error: err.message || 'Unable to reach link.',
        };
      }
    }
  }

  const workerCount = Math.min(concurrency, Math.max(1, candidates.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const brokenLinks = results.filter((r) => r.status === 'broken' || r.status === 'error');
  const redirectedLinks = results.filter((r) => r.status === 'redirect');
  const okLinks = results.filter((r) => r.status === 'ok');

  return {
    checkedCount: results.length,
    skippedCount,
    okCount: okLinks.length,
    redirectCount: redirectedLinks.length,
    brokenCount: brokenLinks.length,
    results,
  };
}
