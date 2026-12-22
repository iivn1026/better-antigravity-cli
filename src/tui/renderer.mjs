import { displayWidth, padRightWidth, truncateWidth } from '../core/text.mjs';

export function computeSidebarLayout(cols, rows) {
  const safeCols = Math.max(22, Math.floor(cols || 40));
  const safeRows = Math.max(12, Math.floor(rows || 30));
  const marginLeft = safeCols >= 26 ? 1 : 0;
  const cardWidth = safeCols - marginLeft;
  const footerHeight = 1;
  const gapHeight = 1;
  const usableHeight = Math.max(10, safeRows - footerHeight - gapHeight);
  const card4Height = Math.max(5, Math.floor(usableHeight * 0.52));
  const card5Height = Math.max(5, usableHeight - card4Height);
  return {
    cols: safeCols,
    rows: safeRows,
    marginLeft,
    cardWidth,
    footerHeight,
    gapHeight,
    card4Height,
    card5Height,
    card4InnerWidth: Math.max(8, cardWidth - 4),
    card5InnerWidth: Math.max(8, cardWidth - 4),
    card4InnerHeight: Math.max(1, card4Height - 2),
    card5InnerHeight: Math.max(1, card5Height - 2),
  };
}

export function formatCompactTabs(labels, activeIdx, isFocusedCard, theme, swarmActive = false) {
  return labels.map((lbl, idx) => {
    const badge = (idx === 2 && swarmActive) ? '●' : '';
    if (idx === activeIdx) {
      const txt = `[${lbl}${badge}]`;
      return isFocusedCard ? theme.tabActive(txt) : theme.titleMuted(txt);
    }
    const txt = `[${idx + 1}${badge}]`;
    return badge ? theme.ok(txt) : theme.tabInactive(txt);
  }).join('');
}

export function formatAddDirCommand(targetPath) {
  const p = String(targetPath || '').trim();
  if (!p) return '';
  return `/add-dir ${/\s/.test(p) ? JSON.stringify(p) : p}`;
}

export const BORDER_GLYPHS = Object.freeze({
  rounded: { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' },
  square: { tl: '┌', tr: '┐', bl: '└', br: '┘', h: '─', v: '│' },
  double: { tl: '╔', tr: '╗', bl: '╚', br: '╝', h: '═', v: '║' },
});

/**
 * Draw an independent card with exact CJK-safe border alignment and ANSI bleed guard.
 */
export function buildCardLines({
  width,
  height,
  title = '',
  rightMeta = '',
  lines = [],
  borderFn,
  titleFn = s => s,
  borderStyle = 'rounded',
  marginLeft = 1,
}) {
  const g = BORDER_GLYPHS[borderStyle] || BORDER_GLYPHS.rounded;
  const pad = marginLeft > 0 ? ' '.repeat(marginLeft) : '';
  const safeW = Math.max(12, width);
  const safeH = Math.max(3, height);
  const innerW = Math.max(4, safeW - 4);
  const innerH = safeH - 2;

  let topLine;
  if (!title && !rightMeta) {
    topLine = pad + borderFn(g.tl + g.h.repeat(Math.max(0, safeW - 2)) + g.tr);
  } else {
    const titleChunk = title ? ` ${title} ` : '';
    const metaChunk = rightMeta ? ` ${rightMeta} ` : '';
    const maxHeaderInner = Math.max(0, safeW - 4);
    let tText = titleChunk;
    let mText = metaChunk;
    if (displayWidth(tText) + displayWidth(mText) > maxHeaderInner) {
      if (displayWidth(tText) > maxHeaderInner) {
        tText = truncateWidth(tText, maxHeaderInner);
        mText = '';
      } else {
        mText = truncateWidth(mText, Math.max(0, maxHeaderInner - displayWidth(tText)));
      }
    }
    const dashCount = Math.max(0, safeW - 4 - displayWidth(tText) - displayWidth(mText));
    topLine =
      pad +
      borderFn(g.tl + g.h) +
      (tText ? titleFn(tText) : '') +
      borderFn(g.h.repeat(dashCount)) +
      (mText ? borderFn(mText) : '') +
      borderFn(g.h + g.tr);
  }

  const out = [topLine];

  for (let i = 0; i < innerH; i++) {
    const raw = lines[i] ?? '';
    const content = padRightWidth(raw, innerW);
    out.push(`${pad}${borderFn(g.v)} ${content} ${borderFn(g.v)}`);
  }

  out.push(pad + borderFn(g.bl + g.h.repeat(Math.max(0, safeW - 2)) + g.br));
  return out;
}

// Keep the selected row in view after a resize or a change in list length.
export function visibleRows(rows, height, cursor = 0, scroll = 0) {
  const first = Math.max(0, Math.min(scroll, cursor), cursor - height + 1);
  const start = Math.min(first, Math.max(0, rows.length - height));
  return rows.slice(start, start + height).map((item, index) => [start + index, item]);
}

export class ScreenBuffer {
  constructor(stream = process.stdout) {
    this.stream = stream;
    this.prevLines = [];
    this.active = false;
  }

  enter({ focusEvents = true } = {}) {
    if (this.active) return;
    this.active = true;
    this.focusEvents = focusEvents;
    this.prevLines = [];
    // Alternate screen, hide cursor, optional terminal focus-in/focus-out events
    this.stream.write(`\x1b[?1049h\x1b[?25l${focusEvents ? '\x1b[?1004h' : ''}\x1b[2J\x1b[H`);
  }

  leave() {
    if (!this.active) return;
    this.active = false;
    this.stream.write(`${this.focusEvents ? '\x1b[?1004l' : ''}\x1b[?25h\x1b[?1049l`);
  }

  render(lines) {
    if (!this.active) return;
    let buf = '';
    const max = Math.min(this.stream.rows || Infinity, Math.max(this.prevLines.length, lines.length));
    for (let i = 0; i < max; i++) {
      const next = lines[i] ?? '';
      if (this.prevLines[i] !== next) {
        buf += `\x1b[${i + 1};1H\x1b[2K${next}`;
      }
    }
    if (buf) this.stream.write(buf);
    this.prevLines = lines.slice();
  }
}
