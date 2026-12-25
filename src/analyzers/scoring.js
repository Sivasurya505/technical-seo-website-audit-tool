import { SEO_THRESHOLDS } from '../config.js';

function getGrade(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 65) return 'C';
  if (score >= 50) return 'D';
  return 'F';
}

function getScoreLabel(score) {
  if (score >= 90) return 'Excellent';
  if (score >= 80) return 'Good';
  if (score >= 65) return 'Needs Improvement';
  if (score >= 50) return 'Poor';
  return 'Critical Issues';
}

/**
 * Evaluates all technical SEO checks, computes deterministic score (0-100),
 * summary counts, category breakdowns, and plain-language recommendations.
 */
export function evaluateAudit({ analysis, linkCheck, robotsTxt, sitemap, httpsCheck = null }) {
  const { page, title, metaDescription, canonical, robots, headings, viewport, images } = analysis;
  const checks = [];
  const recommendations = [];

  const addCheck = ({
    id,
    name,
    category,
    weight,
    status,
    summary,
    details,
    impact = 'Medium',
    explanation = null,
    recommendation = null,
  }) => {
    checks.push({ id, name, category, weight, status, summary, details });
    if (status === 'error' || status === 'warning') {
      recommendations.push({
        id: `rec-${id}`,
        checkId: id,
        title: name,
        category,
        severity: status,
        priority: status === 'error' ? 'High' : weight >= 8 ? 'Medium' : 'Low',
        impact,
        issue: explanation || summary,
        action: recommendation || 'Review and fix this technical SEO element.',
      });
    }
  };

  // 1. HTTP Status Code (15)
  const sc = page.statusCode;
  if (sc >= 200 && sc < 300) {
    const hasRedirects = page.redirectChain && page.redirectChain.length > 0;
    addCheck({
      id: 'http-status',
      name: 'HTTP Status Code',
      category: 'Crawlability',
      weight: 15,
      status: hasRedirects && page.redirectChain.length > 1 ? 'warning' : 'pass',
      summary: hasRedirects
        ? `Returned HTTP ${sc} after ${page.redirectChain.length} redirect hop(s).`
        : `Page returned HTTP ${sc} OK directly.`,
      details: hasRedirects
        ? `Redirect chain: ${page.redirectChain.map((r) => `${r.from} (${r.statusCode})`).join(' → ')} → ${page.finalUrl}`
        : `Direct ${sc} response in ${page.responseTimeMs ?? '—'} ms.`,
      impact: 'High',
      explanation: 'Multiple redirects slow down crawling, waste crawl budget, and increase page load time for users.',
      recommendation: 'Update internal links and canonical URLs to point directly to the final destination URL to eliminate redirect chains.',
    });
  } else if (sc >= 300 && sc < 400) {
    addCheck({
      id: 'http-status',
      name: 'HTTP Status Code',
      category: 'Crawlability',
      weight: 15,
      status: 'warning',
      summary: `Page responded with redirect status HTTP ${sc}.`,
      details: `The server did not return a final 200 OK page.`,
      impact: 'High',
      explanation: 'Pages that end in a redirect cannot be indexed cleanly as final content.',
      recommendation: 'Verify the target URL redirects cleanly to a 200 OK page with a single 301 redirect.',
    });
  } else {
    addCheck({
      id: 'http-status',
      name: 'HTTP Status Code',
      category: 'Crawlability',
      weight: 15,
      status: 'error',
      summary: `Page returned error status HTTP ${sc}.`,
      details: `Search engines cannot reliably index pages returning HTTP ${sc}.`,
      impact: 'Critical',
      explanation: `An HTTP ${sc} error tells search engines the page is missing, forbidden, or experiencing server problems.`,
      recommendation: sc === 404 || sc === 410
        ? 'Restore the page if it was removed by mistake, or add a 301 redirect to the most relevant live URL.'
        : 'Investigate server configuration, firewall rules, or application errors so the page returns HTTP 200 OK.',
    });
  }

  // 2. HTTPS Availability (10)
  if (page.isHttps) {
    addCheck({
      id: 'https',
      name: 'HTTPS Availability',
      category: 'Security',
      weight: 10,
      status: 'pass',
      summary: page.hstsEnabled
        ? 'Page is served securely over HTTPS with HSTS enabled.'
        : 'Page is served securely over HTTPS.',
      details: page.hstsEnabled
        ? `Strict-Transport-Security: ${page.hstsHeader}`
        : 'No Strict-Transport-Security (HSTS) header detected (optional enhancement).',
    });
  } else {
    const httpsAvailable = httpsCheck?.available === true;
    addCheck({
      id: 'https',
      name: 'HTTPS Availability',
      category: 'Security',
      weight: 10,
      status: 'error',
      summary: httpsAvailable
        ? 'Page is served over insecure HTTP, though HTTPS is available.'
        : 'Page is served over insecure HTTP without HTTPS.',
      details: httpsCheck?.note || 'Google uses HTTPS as a ranking signal and browsers mark HTTP pages as "Not secure".',
      impact: 'High',
      explanation: 'Unencrypted HTTP connections expose visitors to security risks and hurt search trust and rankings.',
      recommendation: httpsAvailable
        ? 'Configure a permanent 301 redirect from HTTP to HTTPS across the entire website and update internal links.'
        : 'Install a valid SSL/TLS certificate (for example via Let\'s Encrypt) and redirect all HTTP traffic to HTTPS.',
    });
  }

  // 3. Title Tag (missing, duplicate on page, duplicate across internal pages, length) (12)
  const crossPageDuplicates = [];
  if (title.primary && linkCheck?.results?.length) {
    const normalizedPrimary = title.primary.toLowerCase();
    for (const lr of linkCheck.results) {
      if (lr.pageTitle && lr.pageTitle.toLowerCase() === normalizedPrimary) {
        crossPageDuplicates.push(lr.url);
      }
    }
  }

  if (title.count === 0 || !title.primary) {
    addCheck({
      id: 'title-tag',
      name: 'Title Tag',
      category: 'On-Page SEO',
      weight: 12,
      status: 'error',
      summary: title.count === 0 ? 'Missing <title> tag.' : 'The <title> tag is empty.',
      details: 'No descriptive title text was found in the HTML <head>.',
      impact: 'High',
      explanation: 'The title tag is one of the strongest on-page SEO signals and serves as the clickable headline in search results.',
      recommendation: 'Add a unique, descriptive <title> tag between 30 and 60 characters summarizing the main topic of the page.',
    });
  } else if (title.count > 1) {
    addCheck({
      id: 'title-tag',
      name: 'Title Tag',
      category: 'On-Page SEO',
      weight: 12,
      status: 'error',
      summary: `Duplicate <title> tags detected (${title.count} found on this page).`,
      details: title.all.map((t, i) => `#${i + 1}: "${t || '(empty)'}"`).join(' | '),
      impact: 'High',
      explanation: 'Having more than one <title> tag on the same page confuses search engines about which headline to index and display.',
      recommendation: 'Remove extra <title> tags so each HTML document has exactly one unique <title> element inside <head>.',
    });
  } else if (crossPageDuplicates.length > 0) {
    addCheck({
      id: 'title-tag',
      name: 'Title Tag',
      category: 'On-Page SEO',
      weight: 12,
      status: 'warning',
      summary: `Duplicate title shared with ${crossPageDuplicates.length} checked internal page(s).`,
      details: `Title "${title.primary}" also found on: ${crossPageDuplicates.slice(0, 3).join(', ')}`,
      impact: 'Medium',
      explanation: 'Multiple pages with identical title tags compete against each other in search results and reduce click-through rates.',
      recommendation: 'Rewrite the <title> tag on each page so every URL has a distinct title tailored to its specific content.',
    });
  } else if (title.length < SEO_THRESHOLDS.TITLE_MIN_LENGTH || title.length > SEO_THRESHOLDS.TITLE_MAX_LENGTH) {
    const isShort = title.length < SEO_THRESHOLDS.TITLE_MIN_LENGTH;
    addCheck({
      id: 'title-tag',
      name: 'Title Tag',
      category: 'On-Page SEO',
      weight: 12,
      status: 'warning',
      summary: isShort
        ? `Title tag is short (${title.length} characters; recommended ${SEO_THRESHOLDS.TITLE_MIN_LENGTH}–${SEO_THRESHOLDS.TITLE_MAX_LENGTH}).`
        : `Title tag is long (${title.length} characters; recommended ${SEO_THRESHOLDS.TITLE_MIN_LENGTH}–${SEO_THRESHOLDS.TITLE_MAX_LENGTH}).`,
      details: `"${title.primary}"`,
      impact: 'Low',
      explanation: isShort
        ? 'Very short titles often miss opportunities to include relevant target keywords and clarify the page value.'
        : 'Titles longer than ~60 characters are frequently truncated in search engine result snippets.',
      recommendation: `Adjust the title tag to roughly ${SEO_THRESHOLDS.TITLE_MIN_LENGTH}–${SEO_THRESHOLDS.TITLE_MAX_LENGTH} characters while keeping the primary keyword near the beginning.`,
    });
  } else {
    addCheck({
      id: 'title-tag',
      name: 'Title Tag',
      category: 'On-Page SEO',
      weight: 12,
      status: 'pass',
      summary: `Single unique title tag found (${title.length} characters).`,
      details: `"${title.primary}"`,
    });
  }

  // 4. Meta Description (8)
  if (metaDescription.count === 0 || !metaDescription.primary) {
    addCheck({
      id: 'meta-description',
      name: 'Meta Description',
      category: 'On-Page SEO',
      weight: 8,
      status: 'error',
      summary: metaDescription.count === 0
        ? 'Missing meta description tag.'
        : 'Meta description tag is empty.',
      details: 'No <meta name="description" content="..."> value found.',
      impact: 'Medium',
      explanation: 'Without a meta description, search engines automatically generate snippets that may be less compelling or accurate.',
      recommendation: `Add a single compelling meta description between ${SEO_THRESHOLDS.META_DESC_MIN_LENGTH} and ${SEO_THRESHOLDS.META_DESC_MAX_LENGTH} characters that summarizes the page and encourages clicks.`,
    });
  } else if (metaDescription.count > 1) {
    addCheck({
      id: 'meta-description',
      name: 'Meta Description',
      category: 'On-Page SEO',
      weight: 8,
      status: 'warning',
      summary: `Multiple meta description tags detected (${metaDescription.count} found).`,
      details: `Primary: "${metaDescription.primary}"`,
      impact: 'Low',
      explanation: 'Duplicate meta description tags on a single page can cause search engines to pick an unintended snippet.',
      recommendation: 'Keep only one <meta name="description"> element per page inside the <head>.',
    });
  } else if (
    metaDescription.length < SEO_THRESHOLDS.META_DESC_MIN_LENGTH ||
    metaDescription.length > SEO_THRESHOLDS.META_DESC_MAX_LENGTH
  ) {
    const isShort = metaDescription.length < SEO_THRESHOLDS.META_DESC_MIN_LENGTH;
    addCheck({
      id: 'meta-description',
      name: 'Meta Description',
      category: 'On-Page SEO',
      weight: 8,
      status: 'warning',
      summary: isShort
        ? `Meta description is short (${metaDescription.length} characters; recommended ${SEO_THRESHOLDS.META_DESC_MIN_LENGTH}–${SEO_THRESHOLDS.META_DESC_MAX_LENGTH}).`
        : `Meta description is long (${metaDescription.length} characters; recommended ${SEO_THRESHOLDS.META_DESC_MIN_LENGTH}–${SEO_THRESHOLDS.META_DESC_MAX_LENGTH}).`,
      details: `"${metaDescription.primary}"`,
      impact: 'Low',
      explanation: isShort
        ? 'A short meta description may not provide enough context to convince searchers to click.'
        : 'Descriptions over ~160 characters are commonly cut off with an ellipsis in search results.',
      recommendation: `Refine the meta description to approximately ${SEO_THRESHOLDS.META_DESC_MIN_LENGTH}–${SEO_THRESHOLDS.META_DESC_MAX_LENGTH} characters.`,
    });
  } else {
    addCheck({
      id: 'meta-description',
      name: 'Meta Description',
      category: 'On-Page SEO',
      weight: 8,
      status: 'pass',
      summary: `Meta description is present and well-sized (${metaDescription.length} characters).`,
      details: `"${metaDescription.primary}"`,
    });
  }

  // 5. Canonical Tag (8)
  if (canonical.count === 0) {
    addCheck({
      id: 'canonical-tag',
      name: 'Canonical Tag',
      category: 'Indexability',
      weight: 8,
      status: 'warning',
      summary: 'No canonical tag found.',
      details: 'Add <link rel="canonical" href="..."> to specify the preferred URL.',
      impact: 'Medium',
      explanation: 'Missing canonical tags increase the risk of duplicate content issues caused by URL parameters, HTTP/HTTPS, or trailing slashes.',
      recommendation: `Add a self-referencing <link rel="canonical" href="${page.finalUrl}"> tag in the <head> section.`,
    });
  } else if (canonical.count > 1) {
    addCheck({
      id: 'canonical-tag',
      name: 'Canonical Tag',
      category: 'Indexability',
      weight: 8,
      status: 'error',
      summary: `Multiple canonical tags found (${canonical.count}).`,
      details: canonical.all.map((c) => c.raw || '(empty)').join(' | '),
      impact: 'High',
      explanation: 'Conflicting or multiple canonical tags cause search engines to ignore all canonical signals on the page.',
      recommendation: 'Remove duplicate canonical link tags and retain only a single authoritative canonical URL.',
    });
  } else if (!canonical.primary.isValid) {
    addCheck({
      id: 'canonical-tag',
      name: 'Canonical Tag',
      category: 'Indexability',
      weight: 8,
      status: 'error',
      summary: 'Canonical tag has an empty or invalid URL.',
      details: `Found href="${canonical.primary.raw}"`,
      impact: 'High',
      explanation: 'An empty or malformed canonical URL cannot be processed by search engines.',
      recommendation: `Set a valid absolute URL such as "${page.finalUrl}" in the canonical tag href attribute.`,
    });
  } else if (canonical.primary.isCrossDomain) {
    addCheck({
      id: 'canonical-tag',
      name: 'Canonical Tag',
      category: 'Indexability',
      weight: 8,
      status: 'warning',
      summary: 'Canonical tag points to a different domain.',
      details: `Canonical URL: ${canonical.primary.resolved} (Page: ${page.finalUrl})`,
      impact: 'Medium',
      explanation: 'A cross-domain canonical instructs search engines to index the external domain instead of this page.',
      recommendation: 'Confirm this cross-domain canonical is intentional (for syndicated content). Otherwise, point it to this page\'s own URL.',
    });
  } else if (!canonical.primary.matchesFinalUrl) {
    addCheck({
      id: 'canonical-tag',
      name: 'Canonical Tag',
      category: 'Indexability',
      weight: 8,
      status: 'warning',
      summary: 'Canonical tag points to a different URL on the same site.',
      details: `Canonical URL: ${canonical.primary.resolved} (Page: ${page.finalUrl})`,
      impact: 'Medium',
      explanation: 'Search engines will consolidate ranking signals onto the canonical URL rather than indexing the audited URL.',
      recommendation: 'Verify that this page is intentionally a duplicate/variant of the target canonical URL.',
    });
  } else if (canonical.primary.isRelative) {
    addCheck({
      id: 'canonical-tag',
      name: 'Canonical Tag',
      category: 'Indexability',
      weight: 8,
      status: 'warning',
      summary: 'Canonical tag uses a relative URL.',
      details: `Found "${canonical.primary.raw}" (resolved to ${canonical.primary.resolved}).`,
      impact: 'Low',
      explanation: 'Relative canonical URLs can occasionally be misinterpreted across protocol or subdomain variations.',
      recommendation: `Use an absolute canonical URL: <link rel="canonical" href="${canonical.primary.resolved}">.`,
    });
  } else {
    addCheck({
      id: 'canonical-tag',
      name: 'Canonical Tag',
      category: 'Indexability',
      weight: 8,
      status: 'pass',
      summary: 'Valid self-referencing absolute canonical tag found.',
      details: canonical.primary.resolved,
    });
  }

  // 6. Robots Meta & X-Robots-Tag (10)
  if (robots.hasConflict) {
    addCheck({
      id: 'robots-meta',
      name: 'Robots Meta Tag',
      category: 'Indexability',
      weight: 10,
      status: 'error',
      summary: 'Conflicting robots directives detected.',
      details: `Directives: ${robots.directives.join(', ')}`,
      impact: 'High',
      explanation: 'Combining contradictory directives like index + noindex creates ambiguous instructions; search engines usually obey the most restrictive rule.',
      recommendation: 'Remove conflicting robots meta or X-Robots-Tag directives so the intended indexing rule is unambiguous.',
    });
  } else if (robots.hasNoindex) {
    addCheck({
      id: 'robots-meta',
      name: 'Robots Meta Tag',
      category: 'Indexability',
      weight: 10,
      status: 'error',
      summary: 'Page is blocked from indexing (noindex / none directive found).',
      details: `Directives: ${robots.directives.join(', ')}`,
      impact: 'Critical',
      explanation: 'The noindex directive tells search engines not to include this page in search results.',
      recommendation: 'If this page should attract organic traffic, remove "noindex" (or "none") from the robots meta tag and X-Robots-Tag header.',
    });
  } else if (robots.hasNofollow) {
    addCheck({
      id: 'robots-meta',
      name: 'Robots Meta Tag',
      category: 'Indexability',
      weight: 10,
      status: 'warning',
      summary: 'Page has a nofollow directive restricting link equity flow.',
      details: `Directives: ${robots.directives.join(', ')}`,
      impact: 'Medium',
      explanation: 'A page-level nofollow directive discourages search engines from following links found on this page.',
      recommendation: 'Confirm whether all links on this page should be nofollowed. Otherwise, remove "nofollow" from the robots directive.',
    });
  } else {
    addCheck({
      id: 'robots-meta',
      name: 'Robots Meta Tag',
      category: 'Indexability',
      weight: 10,
      status: 'pass',
      summary: robots.directives.length > 0
        ? `Page is indexable (${robots.directives.join(', ')}).`
        : 'No restrictive robots meta tags detected (indexable by default).',
      details: robots.metaTags.length > 0
        ? robots.metaTags.map((m) => `<meta name="${m.name}" content="${m.content}">`).join(' ')
        : 'No robots meta tag or X-Robots-Tag restriction found.',
    });
  }

  // 7. H1 Heading Availability (8)
  if (headings.h1Count === 0 || headings.h1NonEmptyCount === 0) {
    addCheck({
      id: 'h1-heading',
      name: 'H1 Heading',
      category: 'On-Page SEO',
      weight: 8,
      status: 'error',
      summary: headings.h1Count === 0 ? 'Missing H1 heading.' : 'H1 heading is empty.',
      details: 'No readable <h1> heading text was found on the page.',
      impact: 'Medium',
      explanation: 'The H1 heading clearly introduces the main subject of a page for both visitors and search engines.',
      recommendation: 'Add a clear, visible <h1> heading containing the primary topic or keyword of the page.',
    });
  } else if (headings.h1Count > 1) {
    addCheck({
      id: 'h1-heading',
      name: 'H1 Heading',
      category: 'On-Page SEO',
      weight: 8,
      status: 'warning',
      summary: `Multiple H1 headings detected (${headings.h1Count} found).`,
      details: headings.h1Texts.map((t, i) => `#${i + 1}: "${t || '(empty)'}"`).slice(0, 4).join(' | '),
      impact: 'Low',
      explanation: 'Using multiple H1 tags can dilute the document structure and make the primary heading less clear.',
      recommendation: 'Keep a single primary <h1> heading for the main title and use <h2>–<h6> tags for subsections.',
    });
  } else if (headings.primaryH1.length > SEO_THRESHOLDS.H1_MAX_LENGTH) {
    addCheck({
      id: 'h1-heading',
      name: 'H1 Heading',
      category: 'On-Page SEO',
      weight: 8,
      status: 'warning',
      summary: `H1 heading is quite long (${headings.primaryH1.length} characters).`,
      details: `"${headings.primaryH1}"`,
      impact: 'Low',
      explanation: 'Overly long H1 headings are harder for users to scan quickly and may feel cluttered on mobile screens.',
      recommendation: `Consider shortening the H1 heading to under ${SEO_THRESHOLDS.H1_MAX_LENGTH} characters while preserving the core message.`,
    });
  } else {
    addCheck({
      id: 'h1-heading',
      name: 'H1 Heading',
      category: 'On-Page SEO',
      weight: 8,
      status: 'pass',
      summary: `Single H1 heading found (${headings.primaryH1.length} characters).`,
      details: `"${headings.primaryH1}"`,
    });
  }

  // 8. Broken Internal Links (10)
  if (!linkCheck || linkCheck.checkedCount === 0) {
    addCheck({
      id: 'internal-links',
      name: 'Broken Internal Links',
      category: 'Crawlability',
      weight: 10,
      status: 'pass',
      summary: 'No external-target internal links to check on this page.',
      details: `${analysis.links.uniqueInternalCount} unique internal URL(s) discovered.`,
    });
  } else if (linkCheck.brokenCount > 0) {
    addCheck({
      id: 'internal-links',
      name: 'Broken Internal Links',
      category: 'Crawlability',
      weight: 10,
      status: 'error',
      summary: `${linkCheck.brokenCount} broken or unreachable internal link(s) out of ${linkCheck.checkedCount} checked.`,
      details: linkCheck.results
        .filter((r) => r.status === 'broken' || r.status === 'error')
        .slice(0, 5)
        .map((r) => `${r.url} (${r.error || `HTTP ${r.statusCode}`})`)
        .join(' | '),
      impact: 'High',
      explanation: 'Broken internal links frustrate visitors, waste crawl budget, and break the flow of link equity across your site.',
      recommendation: 'Fix broken URLs by updating the href to valid live pages, removing dead links, or adding 301 redirects where appropriate.',
    });
  } else if (linkCheck.redirectCount > 0) {
    addCheck({
      id: 'internal-links',
      name: 'Broken Internal Links',
      category: 'Crawlability',
      weight: 10,
      status: 'warning',
      summary: `0 broken links found, but ${linkCheck.redirectCount} of ${linkCheck.checkedCount} checked links redirect.`,
      details: `Updating redirected internal links improves crawl efficiency.`,
      impact: 'Low',
      explanation: 'Internal links pointing through redirects add unnecessary latency for users and search engine crawlers.',
      recommendation: 'Update those internal links to point directly to their final 200 OK destination URLs.',
    });
  } else {
    addCheck({
      id: 'internal-links',
      name: 'Broken Internal Links',
      category: 'Crawlability',
      weight: 10,
      status: 'pass',
      summary: `All ${linkCheck.checkedCount} checked internal link(s) returned valid responses.`,
      details: linkCheck.skippedCount > 0
        ? `Additional ${linkCheck.skippedCount} internal link(s) were not fetched due to the per-audit crawl cap.`
        : 'Every discovered internal link responded cleanly.',
    });
  }

  // 9. Image Alt Attributes (6)
  if (images.total === 0) {
    addCheck({
      id: 'image-alt',
      name: 'Image Alt Attributes',
      category: 'Accessibility & SEO',
      weight: 6,
      status: 'pass',
      summary: 'No <img> elements found on this page.',
      details: 'Nothing missing.',
    });
  } else if (images.missingAltCount > 0) {
    const severity = images.missingAltCount >= Math.ceil(images.total / 2) ? 'error' : 'warning';
    addCheck({
      id: 'image-alt',
      name: 'Image Alt Attributes',
      category: 'Accessibility & SEO',
      weight: 6,
      status: severity,
      summary: `${images.missingAltCount} of ${images.total} image(s) are missing the alt attribute.`,
      details: `${images.withAltCount} with descriptive alt, ${images.emptyAltCount} decorative (empty alt=""), ${images.missingAltCount} missing alt.`,
      impact: severity === 'error' ? 'Medium' : 'Low',
      explanation: 'Images without alt attributes cannot be understood by screen readers and miss opportunities to rank in image search.',
      recommendation: 'Add concise, descriptive alt text to informative images. Use alt="" intentionally only for purely decorative images.',
    });
  } else {
    addCheck({
      id: 'image-alt',
      name: 'Image Alt Attributes',
      category: 'Accessibility & SEO',
      weight: 6,
      status: 'pass',
      summary: `All ${images.total} image(s) include an alt attribute.`,
      details: `${images.withAltCount} with descriptive alt, ${images.emptyAltCount} decorative (empty alt="").`,
    });
  }

  // 10. Viewport Meta Tag (5)
  if (viewport.count === 0 || !viewport.content) {
    addCheck({
      id: 'viewport-meta',
      name: 'Viewport Meta Tag',
      category: 'Mobile Friendliness',
      weight: 5,
      status: 'error',
      summary: 'Missing viewport meta tag.',
      details: 'No <meta name="viewport"> declaration found.',
      impact: 'High',
      explanation: 'Without a viewport meta tag, mobile devices zoom out and display a cramped desktop layout, hurting mobile rankings.',
      recommendation: 'Add <meta name="viewport" content="width=device-width, initial-scale=1.0"> inside the <head> section.',
    });
  } else if (!viewport.hasDeviceWidth) {
    addCheck({
      id: 'viewport-meta',
      name: 'Viewport Meta Tag',
      category: 'Mobile Friendliness',
      weight: 5,
      status: 'warning',
      summary: 'Viewport meta tag is missing "width=device-width".',
      details: `content="${viewport.content}"`,
      impact: 'Medium',
      explanation: 'A viewport tag without width=device-width may not adapt properly to mobile screen sizes.',
      recommendation: 'Update the tag to include width=device-width, e.g. <meta name="viewport" content="width=device-width, initial-scale=1.0">.',
    });
  } else {
    addCheck({
      id: 'viewport-meta',
      name: 'Viewport Meta Tag',
      category: 'Mobile Friendliness',
      weight: 5,
      status: 'pass',
      summary: 'Responsive viewport meta tag is properly configured.',
      details: `content="${viewport.content}"`,
    });
  }

  // 11. Robots.txt Check (4)
  if (!robotsTxt.accessible) {
    addCheck({
      id: 'robots-txt',
      name: 'Robots.txt File',
      category: 'Crawlability',
      weight: 4,
      status: 'warning',
      summary: 'robots.txt is missing or inaccessible.',
      details: robotsTxt.error || robotsTxt.url,
      impact: 'Low',
      explanation: 'A missing robots.txt file makes it harder to guide search engine bots and advertise your XML sitemap location.',
      recommendation: `Publish a valid robots.txt file at ${robotsTxt.url} that permits crawling of public pages and includes a Sitemap directive.`,
    });
  } else if (robotsTxt.parsed?.isRootBlocked || robotsTxt.parsed?.isAuditedPathBlocked) {
    const rootBlocked = robotsTxt.parsed.isRootBlocked;
    addCheck({
      id: 'robots-txt',
      name: 'Robots.txt File',
      category: 'Crawlability',
      weight: 4,
      status: 'error',
      summary: rootBlocked
        ? 'robots.txt blocks crawling of the entire website (Disallow: /).'
        : 'robots.txt blocks crawling of the audited URL path.',
      details: `Matched rule: ${robotsTxt.parsed.auditedPathCheck?.googlebotMatchedRule || robotsTxt.parsed.auditedPathCheck?.allBotsMatchedRule || 'Disallow: /'}`,
      impact: 'Critical',
      explanation: 'Blocking search engines in robots.txt prevents them from crawling your content and discovering important pages.',
      recommendation: 'Update robots.txt rules to remove unintended Disallow directives blocking public pages or essential CSS/JS assets.',
    });
  } else {
    addCheck({
      id: 'robots-txt',
      name: 'Robots.txt File',
      category: 'Crawlability',
      weight: 4,
      status: 'pass',
      summary: 'robots.txt is accessible and allows crawling this page.',
      details: `${robotsTxt.parsed.disallowCount} Disallow rule(s), ${robotsTxt.parsed.allowCount} Allow rule(s), ${robotsTxt.parsed.sitemaps.length} Sitemap directive(s).`,
    });
  }

  // 12. XML Sitemap Check (4)
  if (!sitemap.accessible) {
    addCheck({
      id: 'xml-sitemap',
      name: 'XML Sitemap',
      category: 'Crawlability',
      weight: 4,
      status: 'warning',
      summary: 'XML sitemap was not found or could not be parsed.',
      details: sitemap.error || sitemap.url,
      impact: 'Medium',
      explanation: 'Without an XML sitemap, search engines may take longer to discover new or deeply nested pages on your site.',
      recommendation: 'Create a valid XML sitemap listing all canonical, indexable URLs and reference it in your robots.txt file.',
    });
  } else if (sitemap.totalUrlsFound === 0) {
    addCheck({
      id: 'xml-sitemap',
      name: 'XML Sitemap',
      category: 'Crawlability',
      weight: 4,
      status: 'warning',
      summary: 'XML sitemap is accessible but contains 0 valid URLs.',
      details: sitemap.childErrors?.length ? sitemap.childErrors.join(' | ') : sitemap.url,
      impact: 'Medium',
      explanation: 'An empty sitemap does not help search engines discover your content.',
      recommendation: 'Ensure your sitemap generator outputs valid <url><loc>...</loc></url> entries for all indexable pages.',
    });
  } else {
    addCheck({
      id: 'xml-sitemap',
      name: 'XML Sitemap',
      category: 'Crawlability',
      weight: 4,
      status: 'pass',
      summary: `Accessible XML sitemap (${sitemap.type}) with ${sitemap.totalUrlsFound} URL(s) found.`,
      details: sitemap.url,
    });
  }

  // Calculate score & summary counts
  let totalWeight = 0;
  let earnedWeight = 0;
  let passedCount = 0;
  let warningCount = 0;
  let errorCount = 0;

  const categoryMap = new Map();

  for (const check of checks) {
    totalWeight += check.weight;
    if (check.status === 'pass') {
      earnedWeight += check.weight;
      passedCount += 1;
    } else if (check.status === 'warning') {
      earnedWeight += check.weight * 0.55;
      warningCount += 1;
    } else {
      errorCount += 1;
    }

    if (!categoryMap.has(check.category)) {
      categoryMap.set(check.category, {
        category: check.category,
        total: 0,
        passed: 0,
        warnings: 0,
        errors: 0,
        maxWeight: 0,
        earnedWeight: 0,
      });
    }
    const cat = categoryMap.get(check.category);
    cat.total += 1;
    cat.maxWeight += check.weight;
    if (check.status === 'pass') {
      cat.passed += 1;
      cat.earnedWeight += check.weight;
    } else if (check.status === 'warning') {
      cat.warnings += 1;
      cat.earnedWeight += check.weight * 0.55;
    } else {
      cat.errors += 1;
    }
  }

  const score = totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 100) : 0;

  const categories = Array.from(categoryMap.values()).map((c) => ({
    ...c,
    score: c.maxWeight > 0 ? Math.round((c.earnedWeight / c.maxWeight) * 100) : 0,
  }));

  // Sort recommendations: errors first, then warnings by priority weight
  const priorityOrder = { High: 0, Medium: 1, Low: 2 };
  recommendations.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1;
    return (priorityOrder[a.priority] ?? 3) - (priorityOrder[b.priority] ?? 3);
  });

  return {
    score,
    grade: getGrade(score),
    label: getScoreLabel(score),
    summary: {
      totalChecks: checks.length,
      passed: passedCount,
      warnings: warningCount,
      errors: errorCount,
    },
    categories,
    checks,
    recommendations,
    crossPageDuplicateTitles: crossPageDuplicates,
  };
}
