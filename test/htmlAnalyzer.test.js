import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeHtml } from '../src/analyzers/htmlAnalyzer.js';

describe('htmlAnalyzer — Cheerio parsing checks', () => {
  it('extracts all core SEO signals from a well-optimized HTML document', () => {
    const html = `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Technical SEO Guide for Modern Websites</title>
        <meta name="description" content="Learn how to audit crawlability, indexability, metadata, headings, and internal links to improve technical SEO performance.">
        <link rel="canonical" href="https://example.com/guide">
        <meta name="robots" content="index, follow">
      </head>
      <body>
        <h1>Technical SEO Guide</h1>
        <h2>Crawlability</h2>
        <p>Helpful content with clear structure.</p>
        <img src="/hero.png" alt="SEO dashboard overview" loading="lazy">
        <img src="/divider.svg" alt="">
        <a href="/about">About</a>
        <a href="https://example.com/pricing">Pricing</a>
        <a href="https://external.org/docs">External Docs</a>
        <a href="mailto:hello@example.com">Email</a>
        <a href="#top">Back to top</a>
      </body>
      </html>
    `;

    const result = analyzeHtml({
      html,
      finalUrl: 'https://example.com/guide',
      statusCode: 200,
      headers: { 'strict-transport-security': 'max-age=31536000' },
      contentType: 'text/html; charset=utf-8',
      responseTimeMs: 120,
      bytesReceived: html.length,
    });

    assert.equal(result.page.isHttps, true);
    assert.equal(result.page.hstsEnabled, true);
    assert.equal(result.page.htmlLang, 'en');
    assert.equal(result.title.count, 1);
    assert.equal(result.title.primary, 'Technical SEO Guide for Modern Websites');
    assert.equal(result.metaDescription.count, 1);
    assert.equal(result.canonical.count, 1);
    assert.equal(result.canonical.primary.matchesFinalUrl, true);
    assert.equal(result.canonical.primary.isCrossDomain, false);
    assert.equal(result.robots.hasNoindex, false);
    assert.equal(result.robots.hasNofollow, false);
    assert.equal(result.headings.h1Count, 1);
    assert.equal(result.viewport.hasDeviceWidth, true);
    assert.equal(result.images.total, 2);
    assert.equal(result.images.missingAltCount, 0);
    assert.equal(result.images.emptyAltCount, 1);
    assert.equal(result.images.withAltCount, 1);
    assert.equal(result.links.uniqueInternalCount, 2);
    assert.equal(result.links.externalCount, 1);
  });

  it('detects duplicate titles, missing alt attributes, multiple H1s, and noindex via X-Robots-Tag', () => {
    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>First Title</title>
        <title>Second Title</title>
        <link rel="canonical" href="https://other.com/page">
        <meta name="robots" content="index, follow">
      </head>
      <body>
        <h1>Heading One</h1>
        <h1>Heading Two</h1>
        <img src="photo1.jpg">
        <img src="photo2.jpg">
      </body>
      </html>
    `;

    const result = analyzeHtml({
      html,
      finalUrl: 'http://example.com/page',
      statusCode: 200,
      headers: { 'x-robots-tag': 'noindex, nofollow' },
    });

    assert.equal(result.page.isHttps, false);
    assert.equal(result.title.count, 2);
    assert.equal(result.metaDescription.count, 0);
    assert.equal(result.canonical.primary.isCrossDomain, true);
    assert.equal(result.robots.hasNoindex, true);
    assert.equal(result.robots.hasNofollow, true);
    assert.equal(result.robots.hasConflict, true);
    assert.equal(result.headings.h1Count, 2);
    assert.equal(result.viewport.count, 0);
    assert.equal(result.images.missingAltCount, 2);
  });
});
