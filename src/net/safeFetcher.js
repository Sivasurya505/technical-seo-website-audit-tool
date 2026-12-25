import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { CONFIG } from '../config.js';
import { validateAndResolveUrl, UrlValidationError } from '../security/urlValidator.js';

export class FetchError extends Error {
  constructor(message, code = 'FETCH_ERROR', statusCode = null) {
    super(message);
    this.name = 'FetchError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function decompressBody(buffer, contentEncoding) {
  if (!contentEncoding || buffer.length === 0) return buffer;
  const encoding = String(contentEncoding).toLowerCase().trim();
  try {
    if (encoding.includes('br')) return zlib.brotliDecompressSync(buffer, { maxOutputLength: CONFIG.MAX_HTML_BYTES * 2 });
    if (encoding.includes('gzip')) return zlib.gunzipSync(buffer, { maxOutputLength: CONFIG.MAX_HTML_BYTES * 2 });
    if (encoding.includes('deflate')) return zlib.inflateSync(buffer, { maxOutputLength: CONFIG.MAX_HTML_BYTES * 2 });
  } catch {
    // Fallback to raw buffer if decompression fails
  }
  return buffer;
}

function singlePinnedRequest({ target, method, timeoutMs, maxBytes, accept, headers: extraHeaders }) {
  return new Promise((resolve, reject) => {
    const isHttps = target.url.protocol === 'https:';
    const transport = isHttps ? https : http;
    const port = target.url.port
      ? Number.parseInt(target.url.port, 10)
      : isHttps
        ? 443
        : 80;

    let settled = false;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };

    // Pin DNS lookup to the already-validated IP address to prevent DNS rebinding
    const pinnedLookup = (_hostname, options, callback) => {
      if (typeof options === 'function') {
        options(null, target.address, target.family);
        return;
      }
      if (options && options.all) {
        callback(null, [{ address: target.address, family: target.family }]);
        return;
      }
      callback(null, target.address, target.family);
    };

    const req = transport.request(
      {
        protocol: target.url.protocol,
        hostname: target.hostname,
        port,
        path: `${target.url.pathname}${target.url.search}`,
        method,
        servername: isHttps ? target.hostname : undefined,
        lookup: pinnedLookup,
        timeout: timeoutMs,
        headers: {
          Host: target.url.host,
          'User-Agent': CONFIG.USER_AGENT,
          Accept: accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.8',
          'Accept-Encoding': 'gzip, deflate, br',
          Connection: 'close',
          ...extraHeaders,
        },
      },
      (res) => {
        const chunks = [];
        let totalBytes = 0;
        let truncated = false;

        res.on('data', (chunk) => {
          if (method === 'HEAD') return;
          if (totalBytes + chunk.length > maxBytes) {
            const remaining = maxBytes - totalBytes;
            if (remaining > 0) {
              chunks.push(chunk.subarray(0, remaining));
              totalBytes += remaining;
            }
            truncated = true;
            res.destroy();
            return;
          }
          chunks.push(chunk);
          totalBytes += chunk.length;
        });

        const finalize = () => {
          const rawBuffer = Buffer.concat(chunks);
          const decoded = truncated
            ? rawBuffer
            : decompressBody(rawBuffer, res.headers['content-encoding']);

          done(resolve, {
            statusCode: res.statusCode || 0,
            statusMessage: res.statusMessage || '',
            headers: res.headers,
            rawBuffer: decoded,
            body: decoded.toString('utf8'),
            truncated,
            bytesReceived: totalBytes,
          });
        };

        res.on('end', finalize);
        res.on('close', () => {
          if (truncated) finalize();
        });
        res.on('error', (err) => {
          if (truncated) {
            finalize();
            return;
          }
          done(reject, new FetchError(`Response stream failed: ${err.message}`, 'RESPONSE_ERROR'));
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new FetchError(`Request timed out after ${Math.round(timeoutMs / 1000)}s.`, 'TIMEOUT'));
    });

    req.on('error', (err) => {
      if (err instanceof FetchError) {
        done(reject, err);
        return;
      }
      if (err.code === 'ECONNREFUSED') {
        done(reject, new FetchError('Connection refused by the target server.', 'CONNECTION_REFUSED'));
        return;
      }
      if (err.code === 'ENOTFOUND') {
        done(reject, new FetchError(`Domain "${target.hostname}" could not be found.`, 'DNS_ERROR'));
        return;
      }
      if (err.code === 'CERT_HAS_EXPIRED' || err.code === 'ERR_TLS_CERT_ALTNAME_INVALID' || err.code?.startsWith('UNABLE_TO_VERIFY')) {
        done(reject, new FetchError(`SSL/TLS certificate error: ${err.message}`, 'TLS_ERROR'));
        return;
      }
      done(reject, new FetchError(`Network error: ${err.message}`, 'NETWORK_ERROR'));
    });

    req.end();
  });
}

/**
 * Fetches a URL safely with full SSRF protection, pinned DNS resolution,
 * manual redirect hop validation, request timeouts, and response size caps.
 */
export async function safeFetch(rawUrl, options = {}) {
  const {
    method = 'GET',
    timeoutMs = CONFIG.REQUEST_TIMEOUT_MS,
    maxBytes = CONFIG.MAX_HTML_BYTES,
    maxRedirects = CONFIG.MAX_REDIRECTS,
    accept,
    headers,
    allowAutoScheme = false,
    dnsLookup,
  } = options;

  let currentUrl = rawUrl;
  const redirectChain = [];
  const visited = new Set();
  const startedAt = Date.now();

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const target = await validateAndResolveUrl(currentUrl, {
      allowAutoScheme: hop === 0 && allowAutoScheme,
      dnsLookup,
    });

    const normalizedHref = target.url.href;
    if (visited.has(normalizedHref)) {
      throw new FetchError('Redirect loop detected while fetching the URL.', 'REDIRECT_LOOP');
    }
    visited.add(normalizedHref);

    const elapsed = Date.now() - startedAt;
    const remainingTimeout = Math.max(1500, timeoutMs - elapsed);

    const response = await singlePinnedRequest({
      target,
      method,
      timeoutMs: remainingTimeout,
      maxBytes,
      accept,
      headers,
    });

    const isRedirect = response.statusCode >= 300 && response.statusCode < 400 && response.headers.location;
    if (isRedirect) {
      if (hop === maxRedirects) {
        throw new FetchError(
          `Too many redirects (exceeded maximum of ${maxRedirects}).`,
          'TOO_MANY_REDIRECTS'
        );
      }

      let nextUrl;
      try {
        nextUrl = new URL(response.headers.location, target.url).href;
      } catch {
        throw new FetchError('Server returned an invalid redirect Location header.', 'INVALID_REDIRECT');
      }

      redirectChain.push({
        from: normalizedHref,
        to: nextUrl,
        statusCode: response.statusCode,
      });

      currentUrl = nextUrl;
      continue;
    }

    const totalMs = Date.now() - startedAt;
    return {
      initialUrl: rawUrl,
      finalUrl: normalizedHref,
      statusCode: response.statusCode,
      statusMessage: response.statusMessage,
      headers: response.headers,
      contentType: String(response.headers['content-type'] || ''),
      body: response.body,
      rawBuffer: response.rawBuffer,
      truncated: response.truncated,
      bytesReceived: response.bytesReceived,
      responseTimeMs: totalMs,
      redirectChain,
    };
  }

  throw new UrlValidationError('Unexpected redirect termination.', 'TOO_MANY_REDIRECTS');
}
