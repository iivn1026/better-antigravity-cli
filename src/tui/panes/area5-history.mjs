import { visibleRows } from '../renderer.mjs';
import { displayWidth, padRightWidth, truncateWidth } from '../../core/text.mjs';
import { relativeTimeShort } from '../../data/history.mjs';

export function renderHistoryPane(state, width, height, theme) {
  const en = state.language === 'en';
  const list = state.history || [];
  const lines = [theme.muted(en ? `History (${list.length}) · Enter to resume` : `历史会话 (${list.length}) · Enter 恢复`)];
  const bodyH = Math.max(1, height - 1);

  if (list.length === 0) {
    lines.push(theme.muted(en ? '  No conversations found' : '  未找到历史会话'));
    return lines;
  }

  visibleRows(list, bodyH, state.cursor5).forEach(([idx, h]) => {
    const ago = relativeTimeShort(h.modifiedAt);
    const meta = [h.workspaceName, ago].filter(Boolean).join('·');
    const rightSpace = meta ? displayWidth(meta) + 1 : 0;
    const titleW = Math.max(6, width - rightSpace);
    const raw = `${truncateWidth(h.title, titleW)}${meta ? ' ' + meta : ''}`;
    if (idx === state.cursor5 && state.paneFocused && state.activeArea === 5) {
      lines.push(theme.highlightBg(padRightWidth(truncateWidth(raw, width), width)));
    } else {
      lines.push(`${theme.text(truncateWidth(h.title, titleW))}${meta ? ' ' + theme.muted(truncateWidth(meta, Math.max(2, rightSpace))) : ''}`);
    }
  });

  return lines;
}
