import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../src/server.js';
import { runAudit } from '../src/services/auditService.js';

describe('HTTP server & auditService integration', () => {
  let server = null;

  afterEach(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
  });

  async function startServer(options = {}) {
    server = createAppServer(options);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    return `http://127.0.0.1:${addr.port}`;
  }

  it('serves health endpoint and static frontend assets with security headers', async () => {
    const base = await startServer();

    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');

    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Technical SEO Website Audit Tool/);
  });

  it('blocks SSRF targets via /api/audit with HTTP 400', async () => {
    const base = await startServer();

    for (const badUrl of ['http://127.0.0.1:8080', 'http://localhost', 'http://169.254.169.254/latest/meta-data/', 'file:///etc/passwd']) {
      const res = await fetch(`${base}/api/audit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: badUrl }),
      });
      assert.equal(res.status, 400, `Expected 400 for ${badUrl}`);
      const payload = await res.json();
      assert.ok(payload.error);
    }
  });

  it('runs complete audit pipeline with injected fetcher and exports CSV', async () => {
    const mockPages = {
      'https://sample-seo.example/': {
        statusCode: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!DOCTYPE html><html lang="en"><head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Sample Technical SEO Audit Homepage</title>
          <meta name="description" content="Sample homepage created strictly for automated integration tests of the Technical SEO audit pipeline.">
          <link rel="canonical" href="https://sample-seo.example/">
        </head><body>
          <h1>Sample SEO Home</h1>
          <a href="/features">Features</a>
          <a href="/missing">Missing Page</a>
          <img src="/hero.jpg" alt="Hero image">
        </body></html>`,
      },
      'https://sample-seo.example/features': {
        statusCode: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<html><head><title>Features Page</title></head><body><h1>Features</h1></body></html>',
      },
      'https://sample-seo.example/missing': {
        statusCode: 404,
        contentType: 'text/html; charset=utf-8',
        body: '<html><head><title>Not Found</title></head><body>404</body></html>',
      },
      'https://sample-seo.example/robots.txt': {
        statusCode: 200,
        contentType: 'text/plain',
        body: 'User-agent: *\nDisallow: /admin\nSitemap: https://sample-seo.example/sitemap.xml\n',
      },
      'https://sample-seo.example/sitemap.xml': {
        statusCode: 200,
        contentType: 'application/xml',
        body: '<urlset><url><loc>https://sample-seo.example/</loc></url><url><loc>https://sample-seo.example/features</loc></url></urlset>',
      },
    };

    const mockFetcher = async (url) => {
      const page = mockPages[url];
      if (!page) {
        return {
          finalUrl: url,
          statusCode: 404,
          headers: {},
          contentType: 'text/plain',
          body: '',
          rawBuffer: Buffer.alloc(0),
          truncated: false,
          bytesReceived: 0,
          responseTimeMs: 12,
          redirectChain: [],
        };
      }
      return {
        finalUrl: url,
        statusCode: page.statusCode,
        headers: {},
        contentType: page.contentType,
        body: page.body,
        rawBuffer: Buffer.from(page.body),
        truncated: false,
        bytesReceived: Buffer.byteLength(page.body),
        responseTimeMs: 15,
        redirectChain: [],
      };
    };

    const base = await startServer({
      auditRunner: (url) =>
        runAudit(url, {
          fetcher: mockFetcher,
          dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
        }),
    });

    const auditRes = await fetch(`${base}/api/audit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://sample-seo.example/' }),
    });
    assert.equal(auditRes.status, 200);
    const audit = await auditRes.json();
    assert.equal(audit.summary.totalChecks, 12);
    assert.equal(audit.links.brokenCount, 1);
    assert.equal(audit.sitemap.totalUrlsFound, 2);
    assert.equal(audit.robotsTxt.accessible, true);

    const csvRes = await fetch(`${base}/api/export/csv`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audit }),
    });
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type') || '', /text\/csv/);
    assert.match(csvRes.headers.get('content-disposition') || '', /attachment; filename="seo-audit-/);
    const csvText = await csvRes.text();
    assert.match(csvText, /Broken Internal Links/);
    assert.match(csvText, /https:\/\/sample-seo\.example\/missing/);
  });

  it('prevents directory traversal on static files', async () => {
    const base = await startServer();
    const res = await fetch(`${base}/..%2Fpackage.json`);
    assert.ok(res.status === 403 || res.status === 404);
  });
});
