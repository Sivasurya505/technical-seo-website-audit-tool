# Technical SEO Website Audit Tool

A standalone, SSRF-protected web application that helps SEO analysts audit any publicly accessible website for crawlability, indexability, security, and on-page technical SEO issues — powered by **Node.js**, **Cheerio**, and vanilla **HTML5 / CSS3 / JavaScript**.

---

## Key Features

- **Website URL Audit**: Validates and fetches live HTML from any accessible public URL with timeouts, size limits, and safe redirect handling.
- **12 Weighted Technical SEO Checks**:
  1. HTTP status codes & redirect chains
  2. HTTPS availability (plus HSTS detection)
  3. Title tag (missing, duplicate on-page `<title>` tags, cross-page duplicate titles across checked internal links, length)
  4. Meta description (missing, multiple, empty, length)
  5. Canonical tags (missing, multiple, empty/invalid, relative, cross-domain, non-self-referencing)
  6. Robots meta tags & HTTP `X-Robots-Tag` (`noindex`, `nofollow`, conflicts)
  7. H1 heading availability (missing, empty, multiple H1s, length)
  8. Broken internal links (same-origin link check with bounded concurrency)
  9. Image `alt` attributes (missing attribute vs decorative empty `alt=""` vs descriptive `alt`)
  10. Viewport meta tag (`width=device-width` check)
  11. `robots.txt` accessibility and crawl restriction analysis
  12. XML sitemap availability, parsing, and total URL count
- **Robots.txt Checker**: Displays raw `robots.txt` content, parses `User-agent`, `Allow`, `Disallow`, `Crawl-delay`, and `Sitemap` directives, and checks whether `/` or the audited path is blocked.
- **XML Sitemap Checker**: Checks `Sitemap:` directives declared in `robots.txt` first (falling back to `/sitemap.xml`), parses both `<urlset>` and `<sitemapindex>` (with child sitemap fetching), handles gzipped XML, and counts total URLs found.
- **SEO Audit Dashboard**: Clean sidebar navigation, responsive desktop/mobile layout, KPI cards, inline SVG score gauge, status donut chart, category breakdown bars, SERP snippet preview, and filterable tables.
- **Actionable SEO Recommendations**: Plain-language explanations of every detected error and warning alongside prioritized steps to fix them.
- **CSV Report Export**: Downloads a structured, RFC-4180 compliant CSV report (with spreadsheet formula-injection protection) covering overview metrics, checks, recommendations, internal links, missing image `alt` tags, `robots.txt`, and XML sitemap URLs.
- **Real Data Only**: No mock audit scores or hardcoded SEO results. Every metric comes from live HTTP fetches and HTML/XML parsing.

---

## Security & Reliability

- **SSRF Protection**: Blocks non-`http`/`https` protocols, embedded credentials, dangerous non-HTTP ports, `localhost`, `.local`/`.internal` hostnames, single-label hostnames, numeric IP encodings, private/loopback/link-local/CGNAT/multicast/reserved IPv4 ranges, and IPv6 equivalents (including IPv4-mapped `::ffff:0:0/96`, NAT64, 6to4, ULA, and link-local addresses).
- **DNS Rebinding Prevention**: Resolves DNS first, verifies every returned IP address is public, and pins the outgoing HTTP/HTTPS socket connection to the validated IP while preserving `Host` headers and TLS SNI.
- **Redirect Safety**: Follows redirects manually (up to 5 hops) and re-validates every redirect target before connecting.
- **Timeouts & Size Caps**: Enforces per-request timeouts and strict response byte limits for HTML, `robots.txt`, sitemaps, and internal links.
- **XSS & CSV Safety**: Escapes all rendered page text on the frontend and neutralizes spreadsheet formula prefixes (`=`, `+`, `-`, `@`) during CSV export.

---

## How It Works

1. The user enters a website URL in the dashboard and submits the audit form.
2. `POST /api/audit` validates the URL syntax and resolves DNS through `src/security/urlValidator.js`.
3. `src/net/safeFetcher.js` safely fetches the target HTML page using pinned IP connections and manual redirect checks.
4. `src/analyzers/htmlAnalyzer.js` parses the HTML with **Cheerio** to extract metadata, canonicals, robots directives, headings, viewport tags, images, and internal/external links.
5. In parallel, the backend fetches `/robots.txt` (`robotsAnalyzer.js`), scans a bounded set of unique internal links (`linkChecker.js`), and probes HTTPS if the page loaded over HTTP.
6. `src/analyzers/sitemapAnalyzer.js` checks sitemap URLs from `robots.txt` (or `/sitemap.xml`) and parses `<urlset>` / `<sitemapindex>` documents.
7. `src/analyzers/scoring.js` evaluates all 12 weighted checks (totaling 100 points), computes summary counts (`passed`, `warnings`, `errors`), builds category scores, and generates plain-language recommendations.
8. The dashboard renders the live results with interactive filtering and SVG charts. Clicking **Export CSV** posts the audit results to `POST /api/export/csv` to download a complete report.

---

## Technologies Used

- **Backend**: Node.js (built-in `http`, `https`, `dns`, `net`, `zlib`)
- **HTML / XML Parsing**: Cheerio
- **Frontend**: HTML5, CSS3, Vanilla JavaScript (inline SVG charts, zero CDN dependencies)
- **Testing**: Node.js Test Runner (`node:test` + `node:assert/strict`)

---

## Project Structure

```text
technical-seo-audit-tool/
├── package.json
├── README.md
├── src/
│   ├── server.js                 # HTTP server, static hosting, REST API endpoints
│   ├── config.js                 # Timeouts, size caps, crawl limits, SEO thresholds
│   ├── security/
│   │   └── urlValidator.js       # URL validation & SSRF protection
│   ├── net/
│   │   └── safeFetcher.js        # DNS-pinned, timeout-bounded HTTP/HTTPS fetcher
│   ├── analyzers/
│   │   ├── htmlAnalyzer.js       # Cheerio HTML parser & signal extractor
│   │   ├── linkChecker.js        # Internal link status & cross-page title checker
│   │   ├── robotsAnalyzer.js     # robots.txt fetcher, parser & path evaluator
│   │   ├── sitemapAnalyzer.js    # XML sitemap & sitemapindex parser
│   │   └── scoring.js            # 100-point weighted scoring & recommendations
│   ├── services/
│   │   └── auditService.js       # End-to-end audit orchestrator
│   └── utils/
│       └── csvExporter.js        # Safe RFC-4180 CSV report builder
├── public/
│   ├── index.html                # Responsive dashboard shell
│   ├── styles.css                # Clean modern dashboard stylesheet
│   ├── charts.js                 # Zero-dependency inline SVG charts
│   └── app.js                    # Interactive UI logic, filters, API & CSV export
└── test/
    ├── urlValidator.test.js
    ├── htmlAnalyzer.test.js
    ├── robotsAnalyzer.test.js
    ├── sitemapAnalyzer.test.js
    ├── scoring.test.js
    ├── csvExporter.test.js
    └── server.test.js
```

---

## Getting Started

### Prerequisites
- Node.js **v20 or higher** (tested on Node.js v23.7.0)

### Installation

```bash
cd technical-seo-audit-tool
npm install
```

### Run the Application

```bash
npm start
```

Open your browser at `http://127.0.0.1:3000`.

For auto-reload during development:

```bash
npm run dev
```

You can also customize the port or host via environment variables:

```bash
PORT=4000 HOST=127.0.0.1 npm start
```

### Run Automated Tests

```bash
npm test
```
