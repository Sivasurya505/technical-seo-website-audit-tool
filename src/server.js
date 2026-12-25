import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from './config.js';
import { UrlValidationError } from './security/urlValidator.js';
import { FetchError } from './net/safeFetcher.js';
import { runAudit } from './services/auditService.js';
import { generateAuditCsv } from './utils/csvExporter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '../public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'"
  );
}

function sendJson(res, statusCode, payload) {
  setSecurityHeaders(res);
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = CONFIG.MAX_JSON_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooLarge = false;

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        tooLarge = true;
        req.destroy();
        reject(Object.assign(new Error('Request payload is too large.'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON request body.'), { statusCode: 400 }));
      }
    });

    req.on('error', (err) => {
      if (!tooLarge) reject(err);
    });
  });
}

function sanitizeFilename(rawHost) {
  const safe = String(rawHost || 'website')
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return safe || 'website';
}

async function serveStaticFile(reqPath, res) {
  const cleanPath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  let decoded;
  try {
    decoded = decodeURIComponent(cleanPath);
  } catch {
    sendJson(res, 400, { error: 'Invalid path encoding.' });
    return;
  }

  const resolvedPath = path.resolve(PUBLIC_DIR, decoded);
  if (!resolvedPath.startsWith(`${PUBLIC_DIR}${path.sep}`) && resolvedPath !== PUBLIC_DIR) {
    sendJson(res, 403, { error: 'Access denied.' });
    return;
  }

  try {
    const stat = await fs.stat(resolvedPath);
    if (!stat.isFile()) {
      sendJson(res, 404, { error: 'File not found.' });
      return;
    }
    const ext = path.extname(resolvedPath).toLowerCase();
    const content = await fs.readFile(resolvedPath);
    setSecurityHeaders(res);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': content.length,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    res.end(content);
  } catch {
    sendJson(res, 404, { error: 'Not found.' });
  }
}

export function createAppServer({ auditRunner = runAudit } = {}) {
  return http.createServer(async (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    let reqUrl;
    try {
      reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      sendJson(res, 400, { error: 'Malformed request URL.' });
      return;
    }

    const pathname = reqUrl.pathname;

    // Health check endpoint
    if (pathname === '/api/health' && method === 'GET') {
      sendJson(res, 200, { status: 'ok', service: 'technical-seo-audit-tool' });
      return;
    }

    // Run Technical SEO Audit
    if (pathname === '/api/audit' && method === 'POST') {
      let body;
      try {
        body = await readJsonBody(req, 16 * 1024);
      } catch (err) {
        sendJson(res, err.statusCode || 400, { error: err.message });
        return;
      }

      const targetUrl = body?.url;
      if (typeof targetUrl !== 'string' || !targetUrl.trim()) {
        sendJson(res, 400, {
          error: 'Please provide a valid website URL in the "url" field.',
          code: 'EMPTY_URL',
        });
        return;
      }

      try {
        const result = await auditRunner(targetUrl);
        sendJson(res, 200, result);
      } catch (err) {
        if (err instanceof UrlValidationError) {
          sendJson(res, 400, { error: err.message, code: err.code });
          return;
        }
        if (err instanceof FetchError) {
          const status = err.code === 'TIMEOUT' ? 504 : 502;
          sendJson(res, status, { error: err.message, code: err.code });
          return;
        }
        if (err?.code === 'NON_HTML_CONTENT') {
          sendJson(res, 422, { error: err.message, code: err.code });
          return;
        }
        console.error('Audit error:', err);
        sendJson(res, 500, {
          error: 'An unexpected error occurred while auditing the website.',
          code: 'INTERNAL_ERROR',
        });
      }
      return;
    }

    // Export Audit Results as CSV
    if (pathname === '/api/export/csv' && method === 'POST') {
      let body;
      try {
        body = await readJsonBody(req, CONFIG.MAX_JSON_BODY_BYTES);
      } catch (err) {
        sendJson(res, err.statusCode || 400, { error: err.message });
        return;
      }

      const audit = body?.audit;
      if (!audit || typeof audit !== 'object' || !Array.isArray(audit.checks)) {
        sendJson(res, 400, { error: 'Valid audit data is required to generate a CSV report.' });
        return;
      }

      let host = 'website';
      try {
        host = new URL(audit.meta?.auditedUrl || '').hostname;
      } catch {
        // default filename
      }
      const dateStamp = new Date().toISOString().slice(0, 10);
      const filename = `seo-audit-${sanitizeFilename(host)}-${dateStamp}.csv`;

      const csv = generateAuditCsv(audit);
      const csvBuf = Buffer.from(csv, 'utf8');

      setSecurityHeaders(res);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': csvBuf.length,
        'Cache-Control': 'no-store',
      });
      res.end(csvBuf);
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'API endpoint not found.' });
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method not allowed.' });
      return;
    }

    await serveStaticFile(pathname, res);
  });
}

// Start server when executed directly
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const server = createAppServer();
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `Port ${CONFIG.PORT} is already in use on ${CONFIG.HOST}.\n` +
        `Either open the running server at http://${CONFIG.HOST}:${CONFIG.PORT}, stop that process, or run with another port:\n` +
        `  $env:PORT=3002; npm start`
      );
      process.exit(1);
    }
    console.error('Server error:', err);
    process.exit(1);
  });
  server.listen(CONFIG.PORT, CONFIG.HOST, () => {
    console.log(`Technical SEO Website Audit Tool running at http://${CONFIG.HOST}:${CONFIG.PORT}`);
  });
}
