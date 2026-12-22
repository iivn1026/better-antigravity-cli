import { renderMiniBar, truncateWidth } from '../../core/text.mjs';

function stepIcon(status, theme) {
  if (status === 'done') return theme.ok('✓');
  if (status === 'in_progress') return theme.warn('▶');
  if (status === 'failed') return theme.err('✗');
  if (status === 'skipped') return theme.muted('⊘');
  return theme.muted('○');
}

export function renderStepsPane(state, width, height, theme) {
  const en = state.language === 'en';
  const { steps = [], doneCount = 0, totalCount = 0, timeline = [] } = state.steps || {};
  const lines = [];

  if (totalCount > 0) {
    const pct = Math.round((doneCount / totalCount) * 100);
    lines.push(`${theme.accent(en ? 'Progress' : '进度')} ${renderMiniBar(pct, Math.min(10, Math.max(4, width - 16)), theme)} ${theme.text(`${doneCount}/${totalCount}`)}`);
    const maxChecklist = Math.min(steps.length, Math.max(2, Math.floor(height * 0.6)));
    for (const s of steps.slice(0, maxChecklist)) {
      lines.push(`${stepIcon(s.status, theme)} ${theme.text(truncateWidth(s.title, Math.max(4, width - 2)))}`);
    }
  } else {
    lines.push(theme.muted(en ? 'No steps yet' : '暂无 update_steps 清单'));
  }

  if (timeline.length > 0 && lines.length < height - 1) {
    lines.push(theme.muted(en ? '─ Timeline ─' : '─ 执行时间轴 ─'));
    const avail = Math.max(1, height - lines.length);
    for (const ev of timeline.slice(0, avail)) {
      const idx = ev.stepIdx != null ? theme.muted(`#${ev.stepIdx} `) : '';
      const ic = ev.status === 'error' ? theme.err('✗') : theme.ok('·');
      lines.push(`${ic} ${idx}${theme.text(truncateWidth(`${ev.name}${ev.summary ? ' ' + ev.summary : ''}`, Math.max(4, width - 8)))}`);
    }
  }

  return lines.slice(0, height);
}
