import { visibleRows } from '../renderer.mjs';
import { padRightWidth, truncateWidth } from '../../core/text.mjs';

export function renderFilesPane(state, width, height, theme) {
  const en = state.language === 'en';
  const { tree, cursor, scroll } = state;
  const rows = tree.rows || [];
  const header = `${theme.muted(en ? 'Root: ' : '根目录: ')}${theme.accent(truncateWidth(tree.rootName, Math.max(4, width - 10)))}${tree.showHidden ? theme.warn(en ? ' [hidden]' : ' [隐]') : ''}${tree.filter ? theme.warn(` /${tree.filter}`) : ''}`;
  const lines = [header];
  const bodyH = Math.max(1, height - 1);

  if (rows.length === 0) {
    lines.push(theme.muted(en ? '  (Empty or no matches)' : '  (空目录或无匹配项)'));
    return lines;
  }

  visibleRows(rows, bodyH, cursor, scroll).forEach(([absIdx, row]) => {
    const indent = '  '.repeat(Math.min(4, row.depth));
    const icon = row.isParent ? '↑ ' : row.isDir ? (row.expanded ? '▾ ' : '▸ ') : '· ';
    const label = `${indent}${icon}${row.name}`;
    const line = truncateWidth(label, width);
    if (absIdx === cursor && state.paneFocused && state.activeArea === 4) {
      lines.push(theme.highlightBg(padRightWidth(line, width)));
    } else if (row.isDir) {
      lines.push(theme.text(line));
    } else {
      lines.push(theme.muted(line));
    }
  });
  return lines;
}
