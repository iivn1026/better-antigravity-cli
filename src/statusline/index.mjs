import { join } from 'node:path';
import { getConfigDir, getRuntimeDir, writeJsonAtomic } from '../core/paths.mjs';
import { loadConfig } from '../core/config.mjs';
import { getTheme, colorAllowed } from '../core/themes.mjs';
import { cleanInlineText, displayWidth, padRightWidth, renderMiniBar, truncateWidth } from '../core/text.mjs';
import { conversationKey, loadLedger, saveLedger, updateLedger } from './ledger.mjs';

const VALID_STATES = new Set(['idle', 'thinking', 'working', 'tool_use', 'initializing']);
const KNOWN_QUOTA_IDS = new Set([
  'gemini-5h',
  'gemini-weekly',
  '3p-5h',
  '3p-weekly',
  'gemini-argon-wtu-weekly',
]);

const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const posNum = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const tok = v => (Number.isSafeInteger(v) && v >= 0 ? v : null);

export function computeCacheRate({ input, cacheRead, cacheWrite }) {
  if (input === null || cacheRead === null) return null;
  const total = input + cacheRead + (cacheWrite || 0);
  if (!Number.isSafeInteger(total) || total <= 0) return null;
  return (cacheRead / total) * 100;
}

export function normalizeStatusPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid statusLine payload');
  }
  const context = obj(payload.context_window);
  const usage = obj(context.current_usage);
  const model = obj(payload.model);
  const cost = obj(payload.cost);

  const used = posNum(context.used_percentage);
  const remaining = posNum(context.remaining_percentage);
  const entries = Object.entries(obj(payload.quota));
  const selected = [
    ...entries.filter(([k]) => KNOWN_QUOTA_IDS.has(k)),
    ...entries.filter(([k]) => !KNOWN_QUOTA_IDS.has(k)),
  ].slice(0, 12);

  const quotas = selected.map(([key, raw]) => {
    const q = obj(raw);
    const frac = posNum(q.remaining_fraction);
    const resetMs = typeof q.reset_time === 'string' ? Date.parse(q.reset_time) : NaN;
    return {
      id: cleanInlineText(key, 64),
      disabled: q.disabled === true,
      remaining: q.disabled !== true && frac !== null && frac <= 1 ? frac * 100 : null,
      resetInSeconds: posNum(q.reset_in_seconds),
      resetTime: Number.isFinite(resetMs) ? resetMs : null,
    };
  }).filter(q => q.id);

  const current = {
    input: tok(usage.input_tokens),
    output: tok(usage.output_tokens),
    cacheRead: tok(usage.cache_read_input_tokens),
    cacheWrite: tok(usage.cache_creation_input_tokens),
  };

  return {
    conversationId: cleanInlineText(payload.conversation_id || payload.session_id || '', 128) || null,
    model: cleanInlineText(model.display_name || model.id || '', 64) || null,
    modelId: cleanInlineText(model.id || '', 64) || null,
    state: VALID_STATES.has(payload.agent_state) ? payload.agent_state : null,
    width: Number.isInteger(payload.terminal_width) && payload.terminal_width > 0
      ? Math.min(500, payload.terminal_width)
      : 80,
    context: {
      usedPercentage: used ?? (remaining !== null && remaining <= 100 ? Math.max(0, 100 - remaining) : null),
      capacity: tok(context.context_window_size) || null,
    },
    totals: {
      input: tok(context.total_input_tokens),
      output: tok(context.total_output_tokens),
    },
    inputTokens: current.input,
    outputTokens: current.output,
    cacheReadTokens: current.cacheRead,
    cacheCreationTokens: current.cacheWrite,
    requestCacheRate: computeCacheRate(current),
    cost: {
      usd: posNum(cost.total_usd),
      estimated: cost.estimated === true,
    },
    quotas,
  };
}

export function shortModelName(name) {
  if (!name) return 'Model?';
  return name
    .replace(/^Google\s+/i, '')
    .replace(/^Anthropic\s+/i, '')
    .replace(/\s*\(High\)/i, '·H')
    .replace(/\s*\(Medium\)/i, '·M')
    .replace(/\s*\(Low\)/i, '·L')
    .replace(/\s*\(XHigh\)/i, '·XH')
    .trim();
}

export function formatCountdown(quota, now = Date.now()) {
  const sec = typeof quota?.resetTime === 'number' && Number.isFinite(quota.resetTime)
    ? Math.max(0, (quota.resetTime - now) / 1000)
    : (typeof quota?.resetInSeconds === 'number' && Number.isFinite(quota.resetInSeconds) ? quota.resetInSeconds : null);
  if (sec === null) return '';
  if (sec < 60) return '<1m';
  if (sec < 3600) return `${Math.ceil(sec / 60)}m`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h${Math.floor((sec % 3600) / 60)}m`;
  const days = Math.floor(sec / 86400);
  const hrs = Math.floor((sec % 86400) / 3600);
  return hrs > 0 ? `${days}d${hrs}h` : `${days}d`;
}

function pickPrimaryQuotas(quotas, modelName) {
  const active = Array.isArray(quotas) ? quotas.filter(q => !q.disabled && q.remaining !== null) : [];
  const is3p = /^(claude|gpt|o[134])/i.test(modelName || '');
  const isArgon = /argon/i.test(modelName || '');
  const find = id => active.find(q => q.id === id);

  if (isArgon && find('gemini-argon-wtu-weekly')) {
    return [find('gemini-5h'), find('gemini-argon-wtu-weekly')].filter(Boolean);
  }
  if (is3p && (find('3p-5h') || find('3p-weekly'))) {
    return [find('3p-5h'), find('3p-weekly')].filter(Boolean);
  }
  const gem = [find('gemini-5h'), find('gemini-weekly')].filter(Boolean);
  return gem.length ? gem : active.slice(0, 2);
}

function quotaShortLabel(id, language) {
  if (id.endsWith('-5h')) return '5h';
  if (id.includes('argon')) return 'Ar';
  if (id.endsWith('-weekly')) return language === 'en' ? 'Wk' : '周';
  return id.slice(0, 6);
}

function stateDot(state, theme) {
  if (state === 'thinking' || state === 'working') return theme.ok('●');
  if (state === 'tool_use') return theme.warn('◆');
  if (state === 'initializing') return theme.accent('○');
  return theme.muted('●');
}

function colorPct(value, theme, invert = false) {
  if (value === null || value === undefined) return theme.muted('--');
  const txt = `${Number(value.toFixed(0))}%`;
  if (invert) {
    // Remaining quota: high is good
    return value >= 60 ? theme.ok(txt) : value >= 25 ? theme.warn(txt) : theme.err(txt);
  }
  // Usage (ctx): low is good
  return value < 60 ? theme.ok(txt) : value < 85 ? theme.warn(txt) : theme.err(txt);
}

/**
 * Dedicated Area 3 quota reset countdown row.
 */
export function buildQuotaCountdownRow(metrics, maxWidth, theme, now = Date.now(), language = 'zh') {
  const quotas = pickPrimaryQuotas(metrics?.quotas, metrics?.model);
  if (!quotas.length) {
    return theme.muted(truncateWidth(language === 'en' ? 'Loading quotas…' : '正在获取额度…', maxWidth));
  }
  const segments = quotas.map(q => {
    const label = quotaShortLabel(q.id, language);
    const countdown = formatCountdown(q, now);
    const value = theme.muted(label + ' ') + colorPct(q.remaining, theme, true);
    return { value, reset: countdown ? theme.muted(' ' + countdown + '↻') : '' };
  });
  const full = segments.map(q => q.value + q.reset);
  const wide = full.join(theme.muted(' │ '));
  if (displayWidth(wide) <= maxWidth) return wide;
  const compact = full.join(' ');
  if (displayWidth(compact) <= maxWidth) return compact;
  return truncateWidth(segments.map(q => q.value).join(' '), maxWidth);
}

export function buildKeybindingHint(backend = 'default', maxWidth = 80, theme = getTheme('tokyo-night', false), language = 'zh') {
  const en = language === 'en';
  const framed = backend === 'framed';
  const iterm = backend === 'iterm2';
  const keys = [
    ...(iterm ? [['Cmd+]', en ? 'Sidebar' : '右栏']] : []),
    ['F3', en ? 'Focus' : '切窗'],
    [framed ? '←→' : '1-4', en ? 'Tabs' : '切页'],
    ['Ctrl+G', en ? 'Dir' : '目录'],
    ...(framed ? [['F4', en ? 'Settings' : '设置']] : []),
    ['Esc', en ? 'Chat' : '对话'],
  ];
  const wide = keys.map(([key, label]) => `${theme.keycap('[' + key + ']')} ${label}`).join('  ');
  if (displayWidth(wide) <= maxWidth) return wide;
  const short = keys.map(([key, label]) => theme.keycap(key) + ' ' + label).join(' ');
  if (displayWidth(short) <= maxWidth) return short;
  return truncateWidth(keys.map(([key, label]) => theme.keycap(key) + label).join(' '), maxWidth);
}

export function buildMetricsRow(metrics, stats, maxWidth, theme, now = Date.now(), { includeQuotas = true, language = 'zh' } = {}) {
  const dot = stateDot(metrics.state, theme);
  const model = theme.titleActive(shortModelName(metrics.model));
  const ctxPct = metrics.context?.usedPercentage ?? null;
  const cachePct = stats?.sessionCacheRate ?? metrics.requestCacheRate ?? null;
  const tps = stats?.tps ?? null;
  const qList = includeQuotas ? pickPrimaryQuotas(metrics.quotas, metrics.model) : [];

  const bar = ctxPct !== null ? ` ${renderMiniBar(ctxPct, 5, theme)}` : '';
  const ctxValue = (metrics.context?.estimated ? '~' : '') + colorPct(ctxPct, theme);
  const ctxSeg = theme.muted(language === 'en' ? 'Ctx ' : '上下文 ') + ctxValue;
  const hitValue = cachePct == null ? theme.muted('--') : theme.text(`${cachePct.toFixed(0)}%`);
  const cacheSeg = theme.muted(language === 'en' ? 'Hit ' : '缓存 ') + hitValue;
  const ctxShort = theme.muted('C:') + ctxValue;
  const cacheShort = theme.muted('H:') + hitValue;
  const tpsSeg = `${theme.muted('TPS ')}${tps !== null ? theme.accent(tps.toFixed(1)) : theme.muted('--')}`;
  const tpsShort = tps !== null ? theme.accent(`${tps.toFixed(0)}t/s`) : theme.muted('--');

  const quotaSegs = qList.map(q => {
    const lbl = quotaShortLabel(q.id, language);
    const cd = formatCountdown(q, now);
    return `${theme.muted(lbl + ' ')}${colorPct(q.remaining, theme, true)}${cd ? theme.muted(' ' + cd + '↻') : ''}`;
  });
  const quotaShortSegs = qList.map(q => `${theme.muted(quotaShortLabel(q.id, language) + ' ')}${colorPct(q.remaining, theme, true)}`);
  const div = theme.muted(' │ ');

  const candidates = includeQuotas
    ? [
        [`${dot} ${model}`, ctxSeg + bar, cacheSeg, ...quotaSegs, tpsSeg].join(div),
        [`${dot} ${model}`, ctxSeg, cacheSeg, ...quotaShortSegs, tpsSeg].join(' '),
        [ctxSeg, cacheSeg, ...quotaShortSegs, tpsSeg].join(' '),
        [`${dot} ${model}`, ctxShort, cacheShort, ...quotaShortSegs, tpsShort].join(div),
        [`${dot} ${model}`, ctxShort, cacheShort, ...(quotaShortSegs[0] ? [quotaShortSegs[0]] : [])].join(theme.muted(' ')),
        [`${dot} ${model}`, ctxShort].join(' '),
      ]
    : [
        [`${dot} ${model}`, ctxSeg + bar, cacheSeg, tpsSeg].join(div),
        [`${dot} ${model}`, ctxSeg, cacheSeg, tpsSeg].join(' '),
        [ctxSeg, cacheSeg, tpsSeg].join(' '),
        [`${dot} ${model}`, ctxShort, cacheShort, tpsShort].join(div),
        [`${dot} ${model}`, ctxShort].join(' '),
      ];

  for (const c of candidates) {
    if (displayWidth(c) <= maxWidth) return c;
  }
  return truncateWidth(candidates[candidates.length - 1], maxWidth);
}

/**
 * Render Area 3 as an independent pure rounded card:
 *   1: ╭─────────────────────────────────╮
 *   2: │ metrics row                     │
 *   3: │ quota reset countdown row       │  (when showResetRow)
 *   4: │ clear Chinese keybinding hints  │  (when showKeyHintRow)
 *   5: ╰─────────────────────────────────╯
 */
export function renderStatusLine(metrics, options = {}) {
  const {
    language = 'zh',
    themeName = 'tokyo-night',
    color = true,
    style = 'card',
    width = metrics.width || 80,
    backend = process.env.AGY_DECK_BACKEND || 'default',
    stats = null,
    now = Date.now(),
    showResetRow = true,
    showKeyHintRow = true,
  } = options;

  const w = Math.max(24, Math.min(500, Math.floor(width)));
  const theme = getTheme(themeName, color);
  const useCompact = style === 'compact' || w < 52;

  if (useCompact) {
    const inner = Math.max(10, w - 4);
    const row1 = padRightWidth(buildMetricsRow(metrics, stats, inner, theme, now, { includeQuotas: true, language }), inner);
    const line1 = `${theme.borderUnified('╭')} ${row1} ${theme.borderUnified('╮')}`;
    if (!showKeyHintRow) return line1;
    const line2 = truncateWidth(buildKeybindingHint(backend, w, theme, language), w);
    return `${line1}\n${line2}`;
  }

  const inner = Math.max(12, w - 4);
  const topLine = `${theme.borderUnified('╭' + '─'.repeat(Math.max(0, w - 2)) + '╮')}`;
  const rows = [
    padRightWidth(buildMetricsRow(metrics, stats, inner, theme, now, { includeQuotas: !showResetRow, language }), inner),
  ];
  if (showResetRow) {
    rows.push(padRightWidth(buildQuotaCountdownRow(metrics, inner, theme, now, language), inner));
  }
  if (showKeyHintRow) {
    rows.push(padRightWidth(buildKeybindingHint(backend, inner, theme, language), inner));
  }
  const contentLines = rows.map(r => `${theme.borderUnified('│')} ${r} ${theme.borderUnified('│')}`);
  const bottomLine = `${theme.borderUnified('╰' + '─'.repeat(Math.max(0, w - 2)) + '╯')}`;

  return [topLine, ...contentLines, bottomLine].join('\n');
}

export function previewPayload() {
  return {
    conversation_id: 'demo-preview-session',
    model: { id: 'gemini-4-neon-high', display_name: 'Gemini 4 Neon (High)' },
    agent_state: 'working',
    terminal_width: 96,
    context_window: {
      used_percentage: 38.4,
      context_window_size: 1_048_576,
      total_input_tokens: 92_400,
      total_output_tokens: 18_600,
      current_usage: {
        input_tokens: 24_000,
        output_tokens: 480,
        cache_read_input_tokens: 58_000,
        cache_creation_input_tokens: 0,
      },
    },
    quota: {
      'gemini-5h': { remaining_fraction: 0.78, reset_in_seconds: 8100 },
      'gemini-weekly': { remaining_fraction: 0.91, reset_in_seconds: 432000 },
    },
    cost: { total_usd: 0.28, estimated: true },
  };
}

function readStdinText(maxBytes = 256 * 1024) {
  return new Promise(resolve => {
    const chunks = [];
    let total = 0;
    const timer = setTimeout(() => {
      process.stdin.removeAllListeners();
      resolve(Buffer.concat(chunks).toString('utf8'));
    }, 1500);
    process.stdin.on('data', chunk => {
      total += chunk.length;
      if (total <= maxBytes) chunks.push(chunk);
    });
    process.stdin.on('end', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    process.stdin.on('error', () => {
      clearTimeout(timer);
      resolve('');
    });
  });
}

export function writeTelemetrySnapshot(metrics, stats, env = process.env) {
  const updatedAt = Date.now();
  const snapshot = {
    updatedAt,
    conversationId: metrics.conversationId,
    model: metrics.model,
    modelId: metrics.modelId,
    state: metrics.state,
    context: metrics.context,
    totals: metrics.totals,
    requestCacheRate: metrics.requestCacheRate,
    sessionCacheRate: stats?.sessionCacheRate ?? null,
    tps: stats?.tps ?? null,
    cost: metrics.cost,
    quotas: (metrics.quotas || []).map(q => {
      if (q.resetTime != null || q.resetInSeconds == null) return q;
      return { ...q, resetTime: updatedAt + q.resetInSeconds * 1000 };
    }),
  };
  try {
    writeJsonAtomic(join(getConfigDir(env), 'latest-telemetry.json'), snapshot);
    if (env.AGY_DECK_SESSION || env.AGY_DECK_RUNTIME_DIR) {
      writeJsonAtomic(join(getRuntimeDir(null, env), 'telemetry.json'), snapshot);
    }
  } catch {
    // Never fail statusLine rendering on disk error
  }
}

export async function runStatusLineCli(argv = [], env = process.env) {
  let preview = false;
  let forceNoColor = false;
  let silent = false;
  let widthOverride = null;
  let themeOverride = null;
  let styleOverride = null;
  let backendOverride = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--preview') preview = true;
    else if (arg === '--no-color') forceNoColor = true;
    else if (arg === '--silent') silent = true;
    else if (arg === '--width') widthOverride = Number(argv[++i]);
    else if (arg === '--theme') themeOverride = argv[++i];
    else if (arg === '--style') styleOverride = argv[++i];
    else if (arg === '--backend') backendOverride = argv[++i];
  }

  const cfg = loadConfig(env);
  const color = colorAllowed(env, forceNoColor);
  const themeName = themeOverride || cfg.theme;
  const style = styleOverride || cfg.statusLineStyle;
  const backend = backendOverride || env.AGY_DECK_BACKEND || cfg.preferredBackend;

  try {
    const rawPayload = preview ? previewPayload() : JSON.parse(await readStdinText() || '{}');
    const metrics = normalizeStatusPayload(rawPayload);
    const width = Number.isInteger(widthOverride) && widthOverride >= 24 ? widthOverride : (metrics.width || process.stdout.columns || 80);

    let stats = preview ? { tps: 64.2, sessionCacheRate: 70.7 } : null;
    if (!preview) {
      const key = conversationKey(metrics.conversationId);
      if (key) {
        const prev = loadLedger(key, env);
        const updated = updateLedger(prev, metrics, key);
        stats = updated.summary;
        try { saveLedger(updated.record, env); } catch {}
      }
      writeTelemetrySnapshot(metrics, stats, env);
    }

    if (silent) {
      process.stdout.write('\n');
      return;
    }

    process.stdout.write(renderStatusLine(metrics, {
      themeName,
      color,
      style,
      width,
      backend,
      stats,
      language: cfg.language,
      showResetRow: cfg.showResetRow,
      showKeyHintRow: cfg.showKeyHintRow,
    }) + '\n');
  } catch {
    if (silent) {
      process.stdout.write('\n');
      return;
    }
    const fallback = normalizeStatusPayload({ model: { display_name: 'agy' }, agent_state: 'idle', terminal_width: 80 });
    process.stdout.write(renderStatusLine(fallback, {
      themeName,
      color,
      style,
      width: widthOverride || 80,
      backend,
      language: cfg.language,
      showResetRow: cfg.showResetRow,
      showKeyHintRow: cfg.showKeyHintRow,
    }) + '\n');
  }
}
