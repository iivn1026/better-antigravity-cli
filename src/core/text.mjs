const ANSI_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)|\x1b\[[0-?]*[ -/]*[@-~]/g;
const segmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

export function stripAnsi(text) {
  return String(text ?? '').replace(ANSI_RE, '');
}

export function clusters(text) {
  const s = String(text ?? '');
  if (!s) return [];
  return segmenter ? [...segmenter.segment(s)].map(item => item.segment) : Array.from(s);
}

export function cellWidth(cluster) {
  if (!cluster) return 0;
  if (/^\p{Mark}+$/u.test(cluster)) return 0;
  if (/[\x00-\x1f\x7f-\x9f]/.test(cluster)) return 0;
  // Text symbols such as ⚠ and ▶ occupy one cell unless styled as emoji.
  if (cluster.includes('\u20e3')) return 2;
  if (cluster.includes('\ufe0f') && /\p{Emoji}/u.test(cluster)) return 2;
  if (!cluster.includes('\ufe0e') && /\p{Emoji_Presentation}/u.test(cluster)) return 2;
  const code = cluster.codePointAt(0);
  if (code === undefined) return 0;
  const wide = code >= 0x1100 && (
    code <= 0x115f ||
    code === 0x2329 || code === 0x232a ||
    (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe10 && code <= 0xfe19) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x20000 && code <= 0x3fffd)
  );
  return wide ? 2 : 1;
}

export function displayWidth(text) {
  return clusters(stripAnsi(text)).reduce((sum, item) => sum + cellWidth(item), 0);
}

/**
 * Truncate plain or ANSI-colored text to at most maxCols visual columns.
 * Always closes any open ANSI style when truncated.
 */
export function truncateWidth(text, maxCols, ellipsis = '…') {
  const s = String(text ?? '');
  if (maxCols <= 0) return '';
  if (displayWidth(s) <= maxCols) return s;

  const ellipsisWidth = displayWidth(ellipsis);
  const target = Math.max(0, maxCols - ellipsisWidth);
  let out = '';
  let used = 0;
  let hasAnsi = false;
  let i = 0;

  while (i < s.length) {
    if (s[i] === '\x1b') {
      ANSI_RE.lastIndex = i;
      const m = ANSI_RE.exec(s);
      if (m && m.index === i) {
        out += m[0];
        hasAnsi = true;
        i += m[0].length;
        continue;
      }
    }
    const nextEsc = s.indexOf('\x1b', i);
    const chunk = nextEsc === -1 ? s.slice(i) : s.slice(i, nextEsc);
    let stopped = false;
    for (const c of clusters(chunk)) {
      const w = cellWidth(c);
      if (used + w > target) {
        stopped = true;
        break;
      }
      out += c;
      used += w;
    }
    if (stopped) {
      return out + ellipsis + (hasAnsi ? '\x1b[0m' : '');
    }
    i = nextEsc === -1 ? s.length : nextEsc;
  }
  return out;
}

export function padRightWidth(text, cols) {
  const truncated = truncateWidth(text, cols);
  const used = displayWidth(truncated);
  const safe = truncated.includes('\x1b') ? `${truncated}\x1b[0m` : truncated;
  return safe + (used < cols ? ' '.repeat(cols - used) : '');
}

export function padLeftWidth(text, cols) {
  const truncated = truncateWidth(text, cols);
  const used = displayWidth(truncated);
  const safe = truncated.includes('\x1b') ? `${truncated}\x1b[0m` : truncated;
  return (used < cols ? ' '.repeat(cols - used) : '') + safe;
}

export function cleanInlineText(value, limit = 120) {
  if (typeof value !== 'string') return '';
  return stripAnsi(value)
    .replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

export function renderMiniBar(percent, width = 6, theme = null) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const filled = Math.round((clamped / 100) * width);
  const fillStr = '█'.repeat(filled);
  const emptyStr = '░'.repeat(Math.max(0, width - filled));
  if (!theme) return fillStr + emptyStr;
  return `${theme.barFill(fillStr)}${theme.barEmpty(emptyStr)}`;
}
