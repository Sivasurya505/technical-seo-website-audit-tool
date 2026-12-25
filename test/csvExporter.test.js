import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { escapeCsvCell, generateAuditCsv } from '../src/utils/csvExporter.js';

describe('csvExporter', () => {
  it('escapes commas, quotes, newlines, and neutralizes formula injection', () => {
    assert.equal(escapeCsvCell('plain'), 'plain');
    assert.equal(escapeCsvCell('hello, world'), '"hello, world"');
    assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""');
    assert.equal(escapeCsvCell('line1\nline2'), '"line1\nline2"');
    assert.equal(escapeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
    assert.equal(escapeCsvCell('+SUM(A1:A2)'), "'+SUM(A1:A2)");
    assert.equal(escapeCsvCell('@evil'), "'@evil");
  });

  it('produces structured CSV with UTF-8 BOM and all audit sections', () => {
    const csv = generateAuditCsv({
      meta: { auditedUrl: 'https://example.com/', auditedAt: '2026-12-25T10:00:00.000Z' },
      score: 92,
      grade: 'A',
      label: 'Excellent',
      summary: { totalChecks: 1, passed: 1, warnings: 0, errors: 0 },
      page: { statusCode: 200, responseTimeMs: 95 },
      checks: [
        { name: 'Title Tag', category: 'On-Page SEO', status: 'pass', weight: 12, summary: 'Single title', details: '"Example"' },
      ],
      recommendations: [],
      links: { results: [{ url: 'https://example.com/about', status: 'ok', statusCode: 200, anchorText: 'About' }] },
      images: { items: [{ src: 'https://example.com/a.png', altStatus: 'missing' }] },
      robotsTxt: { url: 'https://example.com/robots.txt', accessible: true, statusCode: 200, parsed: { disallowCount: 1, allowCount: 0, sitemaps: [] } },
      sitemap: { url: 'https://example.com/sitemap.xml', accessible: true, type: 'urlset', totalUrlsFound: 1, urls: [{ loc: 'https://example.com/', lastmod: '2026-12-01', priority: '1.0' }] },
    });

    assert.equal(csv.startsWith('\uFEFFSection,Item,Category,Status'), true);
    assert.match(csv, /Technical Check,Title Tag/);
    assert.match(csv, /Internal Link,https:\/\/example\.com\/about/);
    assert.match(csv, /Image Alt,https:\/\/example\.com\/a\.png/);
    assert.match(csv, /Sitemap URL,https:\/\/example\.com\//);
  });
});
