import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseSitemapXml, checkSitemap } from '../src/analyzers/sitemapAnalyzer.js';

describe('sitemapAnalyzer', () => {
  it('parses standard <urlset> XML sitemaps', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url>
          <loc>https://example.com/</loc>
          <lastmod>2026-12-01</lastmod>
          <changefreq>daily</changefreq>
          <priority>1.0</priority>
        </url>
        <url>
          <loc>https://example.com/about</loc>
        </url>
      </urlset>`;

    const parsed = parseSitemapXml(xml);
    assert.equal(parsed.type, 'urlset');
    assert.equal(parsed.urls.length, 2);
    assert.equal(parsed.urls[0].loc, 'https://example.com/');
    assert.equal(parsed.urls[0].priority, '1.0');
  });

  it('follows <sitemapindex> child sitemaps and deduplicates URLs', async () => {
    const responses = {
      'https://example.com/custom-sitemap.xml': `
        <sitemapindex>
          <sitemap><loc>https://example.com/sm-1.xml</loc><lastmod>2026-12-01</lastmod></sitemap>
          <sitemap><loc>https://example.com/sm-2.xml</loc></sitemap>
        </sitemapindex>`,
      'https://example.com/sm-1.xml': `
        <urlset>
          <url><loc>https://example.com/</loc></url>
          <url><loc>https://example.com/pricing</loc></url>
        </urlset>`,
      'https://example.com/sm-2.xml': `
        <urlset>
          <url><loc>https://example.com/pricing</loc></url>
          <url><loc>https://example.com/contact</loc></url>
        </urlset>`,
    };

    const result = await checkSitemap('https://example.com', ['https://example.com/custom-sitemap.xml'], {
      fetcher: async (url) => ({
        statusCode: responses[url] ? 200 : 404,
        finalUrl: url,
        body: responses[url] || '',
        rawBuffer: Buffer.from(responses[url] || ''),
      }),
    });

    assert.equal(result.accessible, true);
    assert.equal(result.type, 'sitemapindex');
    assert.equal(result.totalUrlsFound, 3);
    assert.equal(result.childSitemaps.length, 2);
  });

  it('rejects HTML soft-404 pages instead of XML', () => {
    const parsed = parseSitemapXml('<!DOCTYPE html><html><body>404</body></html>');
    assert.equal(parsed.type, 'invalid');
    assert.match(parsed.error, /HTML page/i);
  });
});
