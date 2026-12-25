import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeHtml } from '../src/analyzers/htmlAnalyzer.js';
import { evaluateAudit } from '../src/analyzers/scoring.js';

describe('scoring engine', () => {
  it('awards 100/100 Grade A when every technical SEO check passes', () => {
    const html = `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Perfect Technical SEO Audit Sample Page</title>
        <meta name="description" content="This sample page passes every technical SEO audit rule including canonical, robots, viewport, headings, and image alt text.">
        <link rel="canonical" href="https://example.com/">
        <meta name="robots" content="index, follow">
      </head>
      <body>
        <h1>Perfect Sample Page</h1>
        <img src="banner.png" alt="Sample banner">
        <a href="/about">About</a>
      </body>
      </html>
    `;

    const analysis = analyzeHtml({
      html,
      finalUrl: 'https://example.com/',
      statusCode: 200,
      headers: {},
      responseTimeMs: 85,
      bytesReceived: html.length,
    });

    const evaluated = evaluateAudit({
      analysis,
      linkCheck: {
        checkedCount: 1,
        skippedCount: 0,
        okCount: 1,
        redirectCount: 0,
        brokenCount: 0,
        results: [{ url: 'https://example.com/about', status: 'ok', statusCode: 200, pageTitle: 'About Us' }],
      },
      robotsTxt: {
        url: 'https://example.com/robots.txt',
        accessible: true,
        parsed: {
          disallowCount: 0,
          allowCount: 0,
          sitemaps: ['https://example.com/sitemap.xml'],
          isRootBlocked: false,
          isAuditedPathBlocked: false,
        },
      },
      sitemap: {
        url: 'https://example.com/sitemap.xml',
        accessible: true,
        type: 'urlset',
        totalUrlsFound: 5,
      },
    });

    assert.equal(evaluated.score, 100);
    assert.equal(evaluated.grade, 'A');
    assert.equal(evaluated.summary.totalChecks, 12);
    assert.equal(evaluated.summary.passed, 12);
    assert.equal(evaluated.summary.warnings, 0);
    assert.equal(evaluated.summary.errors, 0);
    assert.equal(evaluated.recommendations.length, 0);
  });

  it('flags broken links, duplicate cross-page titles, missing meta/H1/viewport, and sums counts accurately', () => {
    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Shared Duplicate Page Title For Testing</title>
      </head>
      <body>
        <img src="logo.png">
        <a href="/dead">Dead Link</a>
      </body>
      </html>
    `;

    const analysis = analyzeHtml({
      html,
      finalUrl: 'http://example.com/',
      statusCode: 200,
      headers: {},
    });

    const evaluated = evaluateAudit({
      analysis,
      linkCheck: {
        checkedCount: 2,
        skippedCount: 0,
        okCount: 1,
        redirectCount: 0,
        brokenCount: 1,
        results: [
          { url: 'http://example.com/dead', status: 'broken', statusCode: 404, error: 'HTTP 404' },
          { url: 'http://example.com/copy', status: 'ok', statusCode: 200, pageTitle: 'Shared Duplicate Page Title For Testing' },
        ],
      },
      robotsTxt: { url: 'http://example.com/robots.txt', accessible: false, error: '404' },
      sitemap: { url: 'http://example.com/sitemap.xml', accessible: false, error: '404' },
      httpsCheck: { available: false, note: 'Not reachable' },
    });

    assert.equal(
      evaluated.summary.totalChecks,
      evaluated.summary.passed + evaluated.summary.warnings + evaluated.summary.errors
    );
    assert.ok(evaluated.score < 60, `Expected low score, got ${evaluated.score}`);
    assert.ok(evaluated.recommendations.length >= 6);
    assert.equal(evaluated.recommendations[0].severity, 'error');
    assert.equal(evaluated.crossPageDuplicateTitles.length, 1);
  });
});
