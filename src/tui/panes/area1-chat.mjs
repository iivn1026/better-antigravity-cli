import { cellWidth, clusters, truncateWidth } from '../../core/text.mjs';

export function wrapTextWidth(text, maxWidth) {
  const safeW = Math.max(8, maxWidth);
  const out = [];
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    if (!rawLine) {
      out.push('');
      continue;
    }
    let cur = '';
    let used = 0;
    for (const c of clusters(rawLine)) {
      const w = cellWidth(c);
      if (used + w > safeW && cur) {
        out.push(cur);
        cur = c;
        used = w;
      } else {
        cur += c;
        used += w;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

function styleAssistantLine(line, theme) {
  if (/^#{1,3}\s+/.test(line)) {
    return theme.titleActive(line.replace(/^#{1,3}\s+/, ''));
  }
  if (/^\s*[-*]\s+/.test(line)) {
    return line.replace(/^(\s*)[-*]\s+/, `$1${theme.accent('•')} `);
  }
  if (/^\s*```/.test(line)) {
    return theme.muted('────────────────');
  }
  // Light inline code highlight `code`
  return line.replace(/`([^`]+)`/g, (_m, code) => theme.accent(code));
}

export function renderChatPane(state, width, height, theme) {
  const messages = Array.isArray(state.messages) ? state.messages : [];
  const allLines = [];

  if (messages.length === 0) {
    allLines.push(theme.titleActive('AGY Deck · 单终端五框一体化工作台'));
    allLines.push('');
    allLines.push(theme.muted('• 1区保持干净对话，步骤与工具日志自动归入 5区 [步] / [态]'));
    allLines.push(theme.muted('• 按 Tab 在 2(输入) → 4(功能区1) → 5(功能区2) 之间循环切换'));
    allLines.push(theme.muted('• 内置命令: /model  /mode  /theme  /clear  /help  /exit'));
    if (state.connectionStatus) {
      allLines.push('');
      allLines.push(theme.accent(truncateWidth(state.connectionStatus, width)));
    }
  } else {
    for (const msg of messages) {
      if (msg.role === 'user') {
        const wrapped = wrapTextWidth(msg.text, Math.max(6, width - 4));
        wrapped.forEach((l, idx) => {
          allLines.push(`${idx === 0 ? theme.keycap('你: ') : '    '}${theme.text(l)}`);
        });
        allLines.push('');
      } else if (msg.role === 'assistant') {
        const text = msg.text + (msg.streaming ? '▍' : '');
        const wrapped = wrapTextWidth(text, Math.max(6, width - 5));
        wrapped.forEach((l, idx) => {
          const styled = styleAssistantLine(l, theme);
          allLines.push(`${idx === 0 ? theme.accent('AGY: ') : '     '}${styled}`);
        });
        allLines.push('');
      } else if (msg.role === 'system') {
        const wrapped = wrapTextWidth(msg.text, Math.max(6, width - 2));
        for (const l of wrapped) allLines.push(theme.muted(`· ${l}`));
        allLines.push('');
      }
    }
  }

  // Trim single trailing blank line
  while (allLines.length > 0 && allLines[allLines.length - 1] === '') allLines.pop();

  const total = allLines.length;
  const maxScroll = Math.max(0, total - height);
  const offset = Math.max(0, Math.min(state.chatScroll || 0, maxScroll));
  const end = total - offset;
  const start = Math.max(0, end - height);
  const visible = allLines.slice(start, end);

  if (offset > 0 && visible.length > 0) {
    visible[0] = theme.warn(truncateWidth(`↑ 已向上滚动 ${offset} 行 (PgDn 回到底部)`, width));
  }

  return visible;
}
