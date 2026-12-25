import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseRobotsTxt, evaluateRobotsPath, checkRobotsTxt } from '../src/analyzers/robotsAnalyzer.js';

describe('robotsAnalyzer', () => {
  it('parses groups, crawl delays, restrictions, and sitemaps', () => {
    const content = `
      # Sample robots file
      User-agent: *
      Disallow: /admin/
      Disallow: /private
      Allow: /private/public-page
      Crawl-delay: 2

      User-agent: Googlebot
      Disallow: /secret/

      Sitemap: https://example.com/sitemap.xml
      Sitemap: https://example.com/sitemap-blog.xml
    `;

    const parsed = parseRobotsTxt(content, '/private/public-page');
    assert.equal(parsed.isRootBlocked, false);
    assert.equal(parsed.isAuditedPathBlocked, false);
    assert.equal(parsed.disallowCount, 3);
    assert.equal(parsed.allowCount, 1);
    assert.deepEqual(parsed.sitemaps, [
      'https://example.com/sitemap.xml',
      'https://example.com/sitemap-blog.xml',
    ]);
    assert.equal(parsed.crawlDelays[0].seconds, 2);
  });

  it('detects site-wide root block and wildcard/end-anchor matching', () => {
    const parsed = parseRobotsTxt('User-agent: *\nDisallow: /', '/blog');
    assert.equal(parsed.isRootBlocked, true);
    assert.equal(parsed.isAuditedPathBlocked, true);

    const rules = [
      { type: 'disallow', path: '/*.pdf$' },
      { type: 'allow', path: '/public/' },
    ];
    assert.equal(evaluateRobotsPath(rules, '/docs/report.pdf').allowed, false);
    assert.equal(evaluateRobotsPath(rules, '/docs/report.pdf?download=1').allowed, true);
    assert.equal(evaluateRobotsPath(rules, '/public/index.html').allowed, true);
  });

  it('rejects soft-404 HTML returned with HTTP 200', async () => {
    const res = await checkRobotsTxt('https://example.com', '/', {
      fetcher: async () => ({
        statusCode: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!DOCTYPE html><html><body>Not found</body></html>',
        bytesReceived: 48,
        truncated: false,
      }),
    });
    assert.equal(res.accessible, false);
    assert.match(res.error, /HTML page/i);
  });
});
