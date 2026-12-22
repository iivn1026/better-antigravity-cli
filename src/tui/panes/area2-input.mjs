import { clusters, displayWidth, truncateWidth } from '../../core/text.mjs';

export function renderInputPane(state, width, height, theme) {
  const lines = [];

  // Inline ACP permission approval inside Box 2
  if (state.pendingPermission) {
    const req = state.pendingPermission;
    const title = req.params?.toolCall?.title || req.params?.toolCall?.name || '工具调用需要确认';
    lines.push(`${theme.warn('⚠ 确认: ')}${theme.text(truncateWidth(title, Math.max(4, width - 8)))}`);
    const opts = Array.isArray(req.params?.options) && req.params.options.length > 0
      ? req.params.options.slice(0, 3)
      : [
          { optionId: 'allow', name: '允许' },
          { optionId: 'reject', name: '拒绝' },
        ];
    const bar = opts.map((o, idx) => `${theme.keycap(`[${idx + 1}]`)}${o.name || o.optionId}`).join('  ') + `  ${theme.muted('[Esc]取消')}`;
    lines.push(truncateWidth(bar, width));
    return lines.slice(0, height);
  }

  const focused = state.focusArea === 2;
  const promptPrefix = focused ? theme.keycap('> ') : theme.muted('> ');
  const text = String(state.inputText || '');

  if (!text) {
    const placeholder = state.busy
      ? theme.muted('生成中… 可继续输入下一条，Ctrl+X 取消当前轮')
      : theme.muted('输入消息，Enter 发送，/model 切模型，Tab 切 4/5 区');
    lines.push(`${promptPrefix}${focused ? theme.accent('▏') : ''}${truncateWidth(placeholder, Math.max(4, width - 4))}`);
    return lines.slice(0, height);
  }

  const avail = Math.max(6, width - 3);
  const chars = clusters(text);
  const cursorIdx = Math.max(0, Math.min(state.inputCursor ?? chars.length, chars.length));
  const before = chars.slice(0, cursorIdx).join('');
  const after = chars.slice(cursorIdx).join('');
  const rendered = focused ? `${before}▏${after}` : text;

  // Keep tail visible if line exceeds box width
  let shown = rendered;
  if (displayWidth(shown) > avail) {
    const rChars = clusters(rendered);
    let buf = '';
    let used = 0;
    for (let i = rChars.length - 1; i >= 0; i--) {
      const cw = displayWidth(rChars[i]);
      if (used + cw > avail) break;
      buf = rChars[i] + buf;
      used += cw;
    }
    shown = buf;
  }

  lines.push(`${promptPrefix}${theme.text(shown)}`);
  return lines.slice(0, height);
}
