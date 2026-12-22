import { basename } from 'node:path';
import { truncateWidth } from '../../core/text.mjs';

export function renderSessionPane(state, width, height, theme) {
  const en = state.language === 'en';
  const tel = state.telemetry || {};
  const act = state.activity || {};
  const st = tel.state || act.state || 'idle';
  const dot = (st === 'thinking' || st === 'working')
    ? theme.ok('● ' + st)
    : st === 'tool_use'
      ? theme.warn('◆ tool')
      : theme.muted('● idle');

  const lines = [];
  const modelTxt = tel.model ? theme.titleActive(truncateWidth(tel.model, Math.max(6, width - 12))) : theme.muted('--');
  lines.push(`${dot}  ${modelTxt}`);

  const ctx = tel.context?.usedPercentage;
  const cache = tel.sessionCacheRate ?? tel.requestCacheRate;
  const tps = tel.tps;
  const metrics = [
    `Ctx ${ctx != null ? ctx.toFixed(0) + '%' : '--'}`,
    `Hit ${cache != null ? cache.toFixed(0) + '%' : '--'}`,
    tps != null ? `${tps.toFixed(1)}t/s` : '--',
  ].join(' · ');
  lines.push(theme.text(truncateWidth(metrics, width)));

  // Active tool or recent tool stream
  lines.push(theme.muted(en ? '─ Tool activity ─' : '─ 工具活动 ─'));
  if (act.activeTool) {
    lines.push(`${theme.warn('▸')} ${theme.text(truncateWidth(`${act.activeTool.name} ${act.activeTool.summary || ''}`, Math.max(4, width - 2)))}`);
  }
  const tools = Array.isArray(act.recentTools) ? [...act.recentTools].reverse() : [];
  const rem = Math.max(0, height - lines.length);
  const touched = Array.isArray(act.touchedFiles) ? act.touchedFiles : [];
  const toolSlots = touched.length > 0 ? Math.max(1, Math.min(3, Math.floor(rem / 2))) : rem;

  if (!act.activeTool && tools.length === 0) {
    lines.push(theme.muted(en ? '  Waiting for tools…' : '  等待工具调用…'));
  } else {
    for (const t of tools.slice(0, toolSlots)) {
      const icon = t.status === 'error' ? theme.err('✗') : t.status === 'running' ? theme.warn('▸') : theme.ok('✓');
      const dur = typeof t.durationMs === 'number' ? theme.muted(` ${(t.durationMs / 1000).toFixed(1)}s`) : '';
      lines.push(`${icon} ${truncateWidth(`${t.name}${t.summary ? ' ' + t.summary : ''}`, Math.max(4, width - 8))}${dur}`);
    }
  }

  if (touched.length > 0 && lines.length < height) {
    lines.push(theme.muted(en ? `─ Changes (${touched.length}) ─` : `─ 本次改动 (${touched.length}) ─`));
    for (const fp of touched.slice(0, Math.max(0, height - lines.length))) {
      lines.push(theme.accent('  ✎ ') + theme.text(truncateWidth(basename(fp), Math.max(4, width - 4))));
    }
  }

  return lines.slice(0, height);
}
