import { visibleRows } from '../renderer.mjs';
import { padRightWidth, truncateWidth } from '../../core/text.mjs';

export function renderScriptsPane(state, width, height, theme) {
  const en = state.language === 'en';
  const list = state.scripts || [];
  if (state.scriptOutput) {
    const lines = [theme.accent(`$ ${truncateWidth(state.scriptOutput.command, Math.max(4, width - 2))}`)];
    const body = state.scriptOutput.lines.slice(-(Math.max(1, height - 2)));
    for (const l of body) lines.push(theme.text(truncateWidth(l, width)));
    lines.push(theme.muted(state.scriptOutput.done ? (en ? 'Done (Esc to return)' : '完成 (Esc 返回)') : (en ? 'Running…' : '运行中…')));
    return lines;
  }

  const lines = [theme.muted(en ? `Scripts (${list.length}) · Enter to run` : `脚本 (${list.length}) · Enter 执行`)];
  const bodyH = Math.max(1, height - 1);
  if (list.length === 0) {
    lines.push(theme.muted(en ? 'No scripts found' : '未检测到 package.json / Makefile / pyproject'));
    return lines;
  }

  visibleRows(list, bodyH, state.cursor, state.scroll).forEach(([idx, s]) => {
    const plain = `[${s.source}] ${s.name}`;
    if (idx === state.cursor && state.paneFocused && state.activeArea === 4) {
      lines.push(theme.highlightBg(padRightWidth(truncateWidth(plain, width), width)));
    } else {
      lines.push(`${theme.accent(`[${s.source}]`)} ${theme.text(truncateWidth(s.name, Math.max(4, width - s.source.length - 3)))}`);
    }
  });
  return lines;
}
