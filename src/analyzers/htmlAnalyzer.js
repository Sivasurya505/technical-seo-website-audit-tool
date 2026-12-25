import * as cheerio from 'cheerio';

function normalizeUrlForComparison(rawUrl) {
  try {
    const u = new URL(rawUrl);
    u.hash = '';
    // Normalize trailing slash on root vs non-root consistently
    const pathname = u.pathname === '/' ? '/' : u.pathname.replace(/\/+$/, '');
    return `${u.protocol}//${u.host.toLowerCase()}${pathname}${u.search}`;
  } catch {
    return rawUrl;
  }
}

function resolveSafeHttpUrl(rawHref, baseUrl) {
  if (!rawHref || typeof rawHref !== 'string') return null;
  const trimmed = rawHref.trim();
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    /^(javascript|mailto|tel|data|blob|ftp|file|sms):/i.test(trimmed)
  ) {
    return null;
  }
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    resolved.hash = '';
    return resolved;
  } catch {
    return null;
  }
}

function parseRobotsDirectives(rawValues) {
  const directives = new Set();
  for (const raw of rawValues) {
    if (!raw) continue;
    // Handle X-Robots-Tag prefixes like "googlebot: noindex"
    const cleaned = String(raw).toLowerCase();
    const parts = cleaned.split(/[,;]+/);
    for (const part of parts) {
      const token = part.trim().replace(/^[a-z0-9_-]+\s*:\s*/, '').trim();
      if (token) {
        // Take directive keyword (strip values like max-snippet:-1)
        const baseToken = token.split(/\s+/)[0];
        if (baseToken) directives.add(baseToken);
      }
    }
  }
  return Array.from(directives);
}

/**
 * Parses HTML with Cheerio and extracts all core technical SEO signals.
 */
export function analyzeHtml({
  html,
  finalUrl,
  statusCode,
  headers = {},
  contentType = '',
  responseTimeMs = null,
  bytesReceived = 0,
  redirectChain = [],
}) {
  const $ = cheerio.load(html || '');
  const parsedFinalUrl = new URL(finalUrl);
  const origin = parsedFinalUrl.origin;

  // Respect <base href="..."> when resolving relative links if valid
  let baseUrl = finalUrl;
  const baseHref = $('base[href]').first().attr('href');
  if (baseHref) {
    const resolvedBase = resolveSafeHttpUrl(baseHref, finalUrl);
    if (resolvedBase) baseUrl = resolvedBase.href;
  }

  // --- Title tags ---
  const titleElements = $('title').toArray();
  const titles = titleElements.map((el) => $(el).text().replace(/\s+/g, ' ').trim());
  const primaryTitle = titles[0] ?? '';

  // --- Meta descriptions ---
  const metaDescElements = $('meta[name]')
    .toArray()
    .filter((el) => String($(el).attr('name') || '').trim().toLowerCase() === 'description');
  const metaDescriptions = metaDescElements.map((el) =>
    String($(el).attr('content') || '').replace(/\s+/g, ' ').trim()
  );
  const primaryMetaDescription = metaDescriptions[0] ?? '';

  // --- Canonical tags ---
  const canonicalElements = $('link[rel]')
    .toArray()
    .filter((el) => {
      const relTokens = String($(el).attr('rel') || '').toLowerCase().split(/\s+/);
      return relTokens.includes('canonical');
    });

  const canonicals = canonicalElements.map((el) => {
    const rawHref = String($(el).attr('href') || '').trim();
    const resolved = rawHref ? resolveSafeHttpUrl(rawHref, baseUrl) : null;
    const isRelative = Boolean(rawHref && !/^https?:\/\//i.test(rawHref));
    return {
      raw: rawHref,
      resolved: resolved ? resolved.href : null,
      isValid: Boolean(resolved),
      isRelative,
      isCrossDomain: Boolean(resolved && resolved.origin.toLowerCase() !== origin.toLowerCase()),
      matchesFinalUrl: Boolean(
        resolved && normalizeUrlForComparison(resolved.href) === normalizeUrlForComparison(finalUrl)
      ),
    };
  });

  // --- Robots meta tags & X-Robots-Tag header ---
  const robotsMetaElements = $('meta[name]')
    .toArray()
    .filter((el) => {
      const name = String($(el).attr('name') || '').trim().toLowerCase();
      return name === 'robots' || name === 'googlebot';
    });

  const robotsMetaTags = robotsMetaElements.map((el) => ({
    name: String($(el).attr('name') || '').trim().toLowerCase(),
    content: String($(el).attr('content') || '').trim(),
  }));

  const xRobotsHeaderRaw = headers['x-robots-tag'];
  const xRobotsValues = Array.isArray(xRobotsHeaderRaw)
    ? xRobotsHeaderRaw
    : xRobotsHeaderRaw
      ? [String(xRobotsHeaderRaw)]
      : [];

  const allRobotsDirectives = parseRobotsDirectives([
    ...robotsMetaTags.map((t) => t.content),
    ...xRobotsValues,
  ]);

  const hasNoindex = allRobotsDirectives.some((d) => d === 'noindex' || d === 'none');
  const hasNofollow = allRobotsDirectives.some((d) => d === 'nofollow' || d === 'none');
  const hasIndexDirective = allRobotsDirectives.includes('index') || allRobotsDirectives.includes('all');
  const hasFollowDirective = allRobotsDirectives.includes('follow') || allRobotsDirectives.includes('all');
  const hasRobotsConflict =
    (hasIndexDirective && hasNoindex) || (hasFollowDirective && hasNofollow);

  // --- Headings ---
  const h1Elements = $('h1').toArray();
  const h1Texts = h1Elements.map((el) => $(el).text().replace(/\s+/g, ' ').trim());
  const nonEmptyH1s = h1Texts.filter((t) => t.length > 0);
  const headingCounts = {
    h1: h1Elements.length,
    h2: $('h2').length,
    h3: $('h3').length,
    h4: $('h4').length,
    h5: $('h5').length,
    h6: $('h6').length,
  };

  // --- Viewport meta tag ---
  const viewportElements = $('meta[name]')
    .toArray()
    .filter((el) => String($(el).attr('name') || '').trim().toLowerCase() === 'viewport');
  const viewportContent = viewportElements.length > 0
    ? String($(viewportElements[0]).attr('content') || '').trim()
    : '';
  const hasDeviceWidth = /width\s*=\s*device-width/i.test(viewportContent);

  // --- Images & Alt attributes ---
  const images = $('img')
    .toArray()
    .map((el, index) => {
      const attribs = el.attribs || {};
      const hasAltAttr = Object.prototype.hasOwnProperty.call(attribs, 'alt');
      const altText = hasAltAttr ? String(attribs.alt || '').trim() : null;
      const rawSrc = String(attribs.src || attribs['data-src'] || '').trim();
      const isDataUri = /^data:/i.test(rawSrc);
      const resolvedSrc = !isDataUri && rawSrc ? resolveSafeHttpUrl(rawSrc, baseUrl)?.href || rawSrc : rawSrc;

      let altStatus = 'present';
      if (!hasAltAttr) altStatus = 'missing';
      else if (altText === '') altStatus = 'empty';

      return {
        index: index + 1,
        src: isDataUri ? `${rawSrc.slice(0, 48)}...` : (resolvedSrc || '(missing src)'),
        altStatus,
        altText: hasAltAttr ? altText : null,
        loading: attribs.loading || null,
      };
    });

  const missingAltImages = images.filter((img) => img.altStatus === 'missing');
  const emptyAltImages = images.filter((img) => img.altStatus === 'empty');

  // --- Links (extract internal & external counts) ---
  const internalLinkMap = new Map();
  let externalLinksCount = 0;
  let totalLinksCount = 0;
  let nofollowInternalCount = 0;

  $('a[href]').each((_, el) => {
    const rawHref = String($(el).attr('href') || '').trim();
    const resolved = resolveSafeHttpUrl(rawHref, baseUrl);
    if (!resolved) return;

    totalLinksCount += 1;
    const rel = String($(el).attr('rel') || '').toLowerCase();
    const anchorText = $(el).text().replace(/\s+/g, ' ').trim().slice(0, 120);

    if (resolved.origin.toLowerCase() === origin.toLowerCase()) {
      if (rel.includes('nofollow')) nofollowInternalCount += 1;
      const key = normalizeUrlForComparison(resolved.href);
      // Skip self-referencing link to exact current page for broken-link checks
      const isSelf = key === normalizeUrlForComparison(finalUrl);
      if (!internalLinkMap.has(key)) {
        internalLinkMap.set(key, {
          url: resolved.href,
          anchorText: anchorText || '(no anchor text)',
          isSelf,
          nofollow: rel.includes('nofollow'),
        });
      }
    } else {
      externalLinksCount += 1;
    }
  });

  const internalLinks = Array.from(internalLinkMap.values());

  // --- Extra technical metadata ---
  const htmlLang = String($('html').attr('lang') || '').trim() || null;
  const hasCharset = Boolean(
    $('meta[charset]').length > 0 ||
    /charset=/i.test(String($('meta[http-equiv="content-type" i]').attr('content') || '')) ||
    /charset=/i.test(contentType)
  );
  const ogTitle = String($('meta[property="og:title"]').attr('content') || '').trim() || null;
  const ogDescription = String($('meta[property="og:description"]').attr('content') || '').trim() || null;
  const hstsHeader = headers['strict-transport-security'] ? String(headers['strict-transport-security']) : null;

  // Approximate visible body word count (excluding scripts, styles, noscript)
  const $bodyClone = $('body').clone();
  $bodyClone.find('script, style, noscript, svg').remove();
  const visibleText = $bodyClone.text().replace(/\s+/g, ' ').trim();
  const wordCount = visibleText ? visibleText.split(' ').length : 0;

  return {
    page: {
      finalUrl,
      origin,
      pathname: parsedFinalUrl.pathname,
      isHttps: parsedFinalUrl.protocol === 'https:',
      statusCode,
      contentType,
      responseTimeMs,
      bytesReceived,
      redirectChain,
      htmlLang,
      hasCharset,
      hstsEnabled: Boolean(hstsHeader),
      hstsHeader,
      wordCount,
    },
    title: {
      count: titleElements.length,
      primary: primaryTitle,
      length: primaryTitle.length,
      all: titles,
    },
    metaDescription: {
      count: metaDescElements.length,
      primary: primaryMetaDescription,
      length: primaryMetaDescription.length,
      all: metaDescriptions,
    },
    canonical: {
      count: canonicals.length,
      primary: canonicals[0] || null,
      all: canonicals,
    },
    robots: {
      metaTags: robotsMetaTags,
      xRobotsHeader: xRobotsValues,
      directives: allRobotsDirectives,
      hasNoindex,
      hasNofollow,
      hasConflict: hasRobotsConflict,
    },
    headings: {
      h1Count: h1Elements.length,
      h1NonEmptyCount: nonEmptyH1s.length,
      h1Texts,
      primaryH1: nonEmptyH1s[0] || '',
      counts: headingCounts,
    },
    viewport: {
      count: viewportElements.length,
      content: viewportContent,
      hasDeviceWidth,
    },
    images: {
      total: images.length,
      missingAltCount: missingAltImages.length,
      emptyAltCount: emptyAltImages.length,
      withAltCount: images.length - missingAltImages.length - emptyAltImages.length,
      items: images,
    },
    links: {
      totalLinks: totalLinksCount,
      uniqueInternalCount: internalLinks.length,
      externalCount: externalLinksCount,
      nofollowInternalCount,
      internalLinks,
    },
    social: {
      ogTitle,
      ogDescription,
    },
  };
}
