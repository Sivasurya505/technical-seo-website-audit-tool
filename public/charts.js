/* Zero-dependency inline SVG charts for the Technical SEO Audit Dashboard */
window.SeoCharts = (function () {
  function getScoreColor(score) {
    if (score >= 85) return '#059669';
    if (score >= 65) return '#d97706';
    return '#dc2626';
  }

  function renderScoreGauge(score, grade) {
    const safeScore = Math.max(0, Math.min(100, Number(score) || 0));
    const size = 168;
    const stroke = 14;
    const radius = (size - stroke) / 2;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - safeScore / 100);
    const color = getScoreColor(safeScore);

    return `
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="SEO Score ${safeScore} out of 100, Grade ${grade}">
        <circle
          cx="${size / 2}" cy="${size / 2}" r="${radius}"
          fill="none" stroke="#e2e8f0" stroke-width="${stroke}"
        />
        <circle
          cx="${size / 2}" cy="${size / 2}" r="${radius}"
          fill="none" stroke="${color}" stroke-width="${stroke}"
          stroke-linecap="round"
          stroke-dasharray="${circumference.toFixed(2)}"
          stroke-dashoffset="${dashOffset.toFixed(2)}"
          transform="rotate(-90 ${size / 2} ${size / 2})"
        />
        <text x="50%" y="46%" text-anchor="middle" dominant-baseline="middle"
          font-size="38" font-weight="800" fill="#0f172a">${safeScore}</text>
        <text x="50%" y="65%" text-anchor="middle" dominant-baseline="middle"
          font-size="13" font-weight="700" fill="${color}">GRADE ${grade}</text>
      </svg>
    `;
  }

  function renderStatusDonut({ passed, warnings, errors }) {
    const total = Math.max(1, passed + warnings + errors);
    const size = 136;
    const stroke = 20;
    const radius = (size - stroke) / 2;
    const circumference = 2 * Math.PI * radius;

    const segments = [
      { label: 'Passed', count: passed, color: '#059669' },
      { label: 'Warnings', count: warnings, color: '#d97706' },
      { label: 'Errors', count: errors, color: '#dc2626' },
    ];

    let cumulative = 0;
    const circles = segments
      .filter((s) => s.count > 0)
      .map((s) => {
        const segLen = (s.count / total) * circumference;
        const offset = -cumulative;
        cumulative += segLen;
        return `
          <circle
            cx="${size / 2}" cy="${size / 2}" r="${radius}"
            fill="none" stroke="${s.color}" stroke-width="${stroke}"
            stroke-dasharray="${segLen.toFixed(2)} ${(circumference - segLen).toFixed(2)}"
            stroke-dashoffset="${offset.toFixed(2)}"
            transform="rotate(-90 ${size / 2} ${size / 2})"
          />
        `;
      })
      .join('');

    const legend = segments
      .map(
        (s) => `
        <div class="legend-row">
          <span class="legend-dot" style="background:${s.color}"></span>
          <span>${s.label}</span>
          <span class="legend-val">${s.count}</span>
        </div>
      `
      )
      .join('');

    return `
      <div class="donut-layout">
        <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Check results breakdown: ${passed} passed, ${warnings} warnings, ${errors} errors">
          <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="#e2e8f0" stroke-width="${stroke}" />
          ${circles}
          <text x="50%" y="48%" text-anchor="middle" dominant-baseline="middle" font-size="22" font-weight="700" fill="#0f172a">${passed + warnings + errors}</text>
          <text x="50%" y="64%" text-anchor="middle" dominant-baseline="middle" font-size="10.5" font-weight="600" fill="#64748b">CHECKS</text>
        </svg>
        <div class="legend-list">${legend}</div>
      </div>
    `;
  }

  function renderCategoryBars(categories) {
    if (!Array.isArray(categories) || categories.length === 0) {
      return '<div class="inner-empty">No category scores available.</div>';
    }
    return `
      <div class="cat-bars">
        ${categories
          .map((cat) => {
            const color = getScoreColor(cat.score);
            return `
              <div class="cat-bar-row">
                <div class="cat-bar-head">
                  <strong>${escapeText(cat.category)}</strong>
                  <span style="color:${color};font-weight:700">${cat.score}%
                    <span class="muted" style="font-weight:400">(${cat.passed}/${cat.total} passed)</span>
                  </span>
                </div>
                <div class="cat-bar-track">
                  <div class="cat-bar-fill" style="width:${cat.score}%;background:${color}"></div>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function escapeText(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  return {
    getScoreColor,
    renderScoreGauge,
    renderStatusDonut,
    renderCategoryBars,
  };
})();
