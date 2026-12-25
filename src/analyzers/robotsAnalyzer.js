import { CONFIG } from '../config.js';
import { safeFetch } from '../net/safeFetcher.js';

function patternToRegex(pattern) {
  let regexStr = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '*') {
      regexStr += '.*';
    } else if (ch === '$' && i === pattern.length - 1) {
      regexStr += '$';
    } else {
      regexStr += ch.replace(/[.+?^{}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(regexStr);
}

/**
 * Evaluates whether a path is allowed or disallowed by a set of rules
 * using standard longest-match precedence (Allow wins ties).
 */
export function evaluateRobotsPath(rules, targetPath) {
  const path = targetPath || '/';
  let bestMatch = null;

  for (const rule of rules) {
    if (!rule.path) continue;
    const regex = patternToRegex(rule.path);
    if (regex.test(path)) {
      const length = rule.path.length;
      if (
        !bestMatch ||
        length > bestMatch.length ||
        (length === bestMatch.length && rule.type === 'allow')
      ) {
        bestMatch = { ...rule, length };
      }
    }
  }

  if (!bestMatch) {
    return { allowed: true, matchedRule: null };
  }
  return {
    allowed: bestMatch.type === 'allow',
    matchedRule: `${bestMatch.type === 'allow' ? 'Allow' : 'Disallow'}: ${bestMatch.path}`,
  };
}

/**
 * Parses raw robots.txt content into structured user-agent groups, rules, and sitemaps.
 */
export function parseRobotsTxt(content, auditedPath = '/') {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const groups = [];
  const sitemaps = [];
  let host = null;

  let currentAgents = [];
  let currentRules = [];
  let currentCrawlDelay = null;
  let sawRuleInGroup = false;

  const flushGroup = () => {
    if (currentAgents.length === 0) return;
    groups.push({
      userAgents: currentAgents,
      rules: currentRules,
      crawlDelay: currentCrawlDelay,
    });
    currentAgents = [];
    currentRules = [];
    currentCrawlDelay = null;
    sawRuleInGroup = false;
  };

  for (const rawLine of lines) {
    const commentIndex = rawLine.indexOf('#');
    const line = (commentIndex >= 0 ? rawLine.slice(0, commentIndex) : rawLine).trim();
    if (!line) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      if (sawRuleInGroup) {
        flushGroup();
      }
      if (value) currentAgents.push(value.toLowerCase());
    } else if (directive === 'disallow' || directive === 'allow') {
      sawRuleInGroup = true;
      if (currentAgents.length === 0) {
        currentAgents.push('*');
      }
      // Empty Disallow means "allow everything"
      if (value) {
        currentRules.push({ type: directive, path: value });
      }
    } else if (directive === 'crawl-delay') {
      sawRuleInGroup = true;
      const parsedDelay = Number.parseFloat(value);
      if (Number.isFinite(parsedDelay) && parsedDelay >= 0) {
        currentCrawlDelay = parsedDelay;
      }
    } else if (directive === 'sitemap') {
      if (value && /^https?:\/\//i.test(value)) {
        if (!sitemaps.includes(value)) sitemaps.push(value);
      }
    } else if (directive === 'host') {
      host = value || null;
    }
  }
  flushGroup();

  // Gather rules applicable to wildcard (*) and googlebot
  const wildcardGroups = groups.filter((g) => g.userAgents.includes('*'));
  const googlebotGroups = groups.filter((g) => g.userAgents.includes('googlebot'));

  const wildcardRules = wildcardGroups.flatMap((g) => g.rules);
  const googlebotRules = googlebotGroups.length > 0
    ? googlebotGroups.flatMap((g) => g.rules)
    : wildcardRules;

  const rootCheckAll = evaluateRobotsPath(wildcardRules, '/');
  const pathCheckAll = evaluateRobotsPath(wildcardRules, auditedPath);
  const pathCheckGooglebot = evaluateRobotsPath(googlebotRules, auditedPath);

  // Build readable restriction summary
  const crawlRestrictions = [];
  for (const group of groups) {
    const disallows = group.rules.filter((r) => r.type === 'disallow');
    const allows = group.rules.filter((r) => r.type === 'allow');
    for (const r of disallows) {
      crawlRestrictions.push({
        userAgent: group.userAgents.join(', '),
        type: 'Disallow',
        path: r.path,
        blocksEntireSite: r.path === '/',
      });
    }
    for (const r of allows) {
      crawlRestrictions.push({
        userAgent: group.userAgents.join(', '),
        type: 'Allow',
        path: r.path,
        blocksEntireSite: false,
      });
    }
  }

  const crawlDelayValues = groups
    .map((g) => (g.crawlDelay !== null ? { userAgent: g.userAgents.join(', '), seconds: g.crawlDelay } : null))
    .filter(Boolean);

  return {
    groups,
    sitemaps,
    host,
    crawlRestrictions,
    crawlDelays: crawlDelayValues,
    isRootBlocked: !rootCheckAll.allowed,
    isAuditedPathBlocked: !pathCheckAll.allowed || !pathCheckGooglebot.allowed,
    auditedPathCheck: {
      allBotsAllowed: pathCheckAll.allowed,
      allBotsMatchedRule: pathCheckAll.matchedRule,
      googlebotAllowed: pathCheckGooglebot.allowed,
      googlebotMatchedRule: pathCheckGooglebot.matchedRule,
    },
    disallowCount: crawlRestrictions.filter((r) => r.type === 'Disallow').length,
    allowCount: crawlRestrictions.filter((r) => r.type === 'Allow').length,
  };
}

/**
 * Fetches and analyzes /robots.txt for the target origin.
 */
export async function checkRobotsTxt(origin, auditedPath = '/', { fetcher = safeFetch } = {}) {
  const robotsUrl = `${origin}/robots.txt`;
  try {
    const res = await fetcher(robotsUrl, {
      timeoutMs: CONFIG.AUX_TIMEOUT_MS,
      maxBytes: CONFIG.MAX_ROBOTS_BYTES,
      accept: 'text/plain,*/*;q=0.8',
    });

    if (res.statusCode >= 200 && res.statusCode < 300) {
      // Guard against servers returning HTML 404 pages with 200 status
      const looksLikeHtml =
        /text\/html/i.test(res.contentType) && /<!doctype html|<html/i.test(res.body.slice(0, 500));
      if (looksLikeHtml) {
        return {
          url: robotsUrl,
          accessible: false,
          statusCode: res.statusCode,
          error: 'Server returned an HTML page instead of a valid robots.txt file.',
          content: '',
          parsed: null,
        };
      }

      const parsed = parseRobotsTxt(res.body, auditedPath);
      return {
        url: robotsUrl,
        accessible: true,
        statusCode: res.statusCode,
        error: null,
        content: res.body,
        bytesReceived: res.bytesReceived,
        truncated: res.truncated,
        parsed,
      };
    }

    return {
      url: robotsUrl,
      accessible: false,
      statusCode: res.statusCode,
      error: `robots.txt returned HTTP ${res.statusCode}.`,
      content: '',
      parsed: null,
    };
  } catch (err) {
    return {
      url: robotsUrl,
      accessible: false,
      statusCode: null,
      error: err.message || 'Could not fetch robots.txt.',
      content: '',
      parsed: null,
    };
  }
}
