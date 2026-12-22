import { visibleRows } from '../renderer.mjs';
import { padRightWidth, truncateWidth } from '../../core/text.mjs';
import { shortenHome } from '../../core/paths.mjs';

export function renderBookmarksPane(state, width, height, theme) {
  const en = state.language === 'en';
  const list = state.bookmarks || [];
  const removeKey = state.framed ? 'Alt+d' : 'd';
  const lines = [theme.muted(en ? `Bookmarks (${list.length}) Enter · ${removeKey}` : `书签 (${list.length}) · Enter 跳转 · ${removeKey} 删除`)];
  const bodyH = Math.max(1, height - 1);

  if (list.length === 0) {
    lines.push(theme.muted(en ? 'No bookmarks' : '暂无收藏目录'));
    lines.push(theme.muted(en ? 'Alt+b in Files to bookmark' : (state.framed ? '在目录按 Alt+b 收藏' : '在目录按 b 收藏')));
    return lines;
  }

  visibleRows(list, bodyH, state.cursor, state.scroll).forEach(([idx, b]) => {
    const label = `★ ${b.label} ${theme.muted(shortenHome(b.path))}`;
    if (idx === state.cursor && state.paneFocused && state.activeArea === 4) {
      lines.push(theme.highlightBg(padRightWidth(truncateWidth(`★ ${b.label} ${shortenHome(b.path)}`, width), width)));
    } else {
      lines.push(truncateWidth(label, width));
    }
  });
  return lines;
}
