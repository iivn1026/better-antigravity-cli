import { getTheme } from '../src/core/themes.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { displayWidth, stripAnsi } from '../src/core/text.mjs';
import { buildQuotaCountdownRow, normalizeStatusPayload, previewPayload, renderStatusLine, writeTelemetrySnapshot } from '../src/statusline/index.mjs';
import { updateLedger } from '../src/statusline/ledger.mjs';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('card mode outputs 5-line pure rounded card with reset countdown and clear Chinese hints', () => {
  const metrics = normalizeStatusPayload(previewPayload());
  const out = renderStatusLine(metrics, {
    themeName: 'tokyo-night',
    color: true,
    style: 'card',
    width: 100,
    backend: 'framed',
    stats: { tps: 64.2, sessionCacheRate: 70.7 },
  });
  const lines = out.split('\n');
  assert.equal(lines.length, 5);
  for (const l of lines) {
    assert.equal(displayWidth(l), 100, `Width mismatch: ${stripAnsi(l)}`);
  }
  assert.ok(stripAnsi(lines[0]).startsWith('╭───'));
  assert.ok(!stripAnsi(lines[0]).includes('性能'), 'Box 3 must be a pure rounded rectangle without title');
  assert.ok(stripAnsi(lines[1]).includes('上下文') || stripAnsi(lines[1]).includes('Ctx'));
  assert.ok(stripAnsi(lines[1]).includes('TPS 64.2'));
  assert.ok(stripAnsi(lines[2]).includes('↻'), 'Row 2 must show quota reset countdown');
  assert.ok(stripAnsi(lines[3]).includes('F3'), 'Row 3 must show clear F3 keybinding hint');
  assert.ok(stripAnsi(lines[3]).includes('F4'), 'Row 3 must show F4 settings hint');
  assert.ok(!stripAnsi(lines[3]).includes('主题'), 'Row 3 must not mention theme');
  assert.ok(stripAnsi(lines[4]).startsWith('╰'));
});

test('compact mode outputs 2 lines with keybinding hint on line 2', () => {
  const metrics = normalizeStatusPayload(previewPayload());
  const out = renderStatusLine(metrics, {
    themeName: 'catppuccin',
    color: false,
    style: 'compact',
    width: 60,
    backend: 'iterm2',
    stats: { tps: 45, sessionCacheRate: 50 },
  });
  const lines = out.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].startsWith('╭'));
  assert.ok(lines[1].includes('Cmd+]'));
  assert.ok(displayWidth(lines[1]) <= 60);
});

test('narrow default backend never overflows width with CJK hints', () => {
  const metrics = normalizeStatusPayload(previewPayload());
  const out = renderStatusLine(metrics, {
    themeName: 'nord',
    color: false,
    style: 'card',
    width: 54,
    backend: 'standalone',
  });
  const lines = out.split('\n');
  assert.equal(lines.length, 5);
  for (const l of lines) {
    assert.equal(displayWidth(l), 54, `Width overflow: ${l}`);
  }
  assert.ok(lines[2].includes('5h'));
  assert.ok(lines[3].includes('F3'));
});

test('updateLedger computes TPS across working samples and telemetry writes atomically', () => {
  const m1 = normalizeStatusPayload({
    model: { display_name: 'Gemini 4 Neon' },
    agent_state: 'working',
    context_window: { total_input_tokens: 1000, total_output_tokens: 100 },
  });
  const r1 = updateLedger(null, m1, 'abc123abc123abc123abc123', 1000);
  const m2 = normalizeStatusPayload({
    model: { display_name: 'Gemini 4 Neon' },
    agent_state: 'working',
    context_window: { total_input_tokens: 1000, total_output_tokens: 200 },
  });
  const r2 = updateLedger(r1.record, m2, 'abc123abc123abc123abc123', 3000);
  assert.equal(r2.summary.tps, 50);

  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-sl-'));
  try {
    writeTelemetrySnapshot(m2, r2.summary, { AGY_CONFIG_DIR: tmp, AGY_DECK_SESSION: 's1' });
    const latest = JSON.parse(readFileSync(join(tmp, 'latest-telemetry.json'), 'utf8'));
    assert.equal(latest.tps, 50);
    assert.equal(latest.model, 'Gemini 4 Neon');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('quota countdown uses only the duration and reset arrow', () => {
  const now = new Date(2026, 11, 18, 12).getTime();
  const quotas = [
    { id: 'gemini-5h', remaining: 10, resetInSeconds: 840 },
    { id: 'gemini-weekly', remaining: 10, resetInSeconds: 45 * 3600 },
  ];
  const theme = getTheme('mono', false);
  assert.equal(buildQuotaCountdownRow({ quotas }, 80, theme, now), '5h 10% 14m↻ │ 周 10% 1d21h↻');
  assert.equal(buildQuotaCountdownRow({ quotas }, 80, theme, now, 'en'), '5h 10% 14m↻ │ Wk 10% 1d21h↻');
});

test('relative quota resets keep counting down between telemetry samples', t => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-reset-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const quotas = [{ id: 'gemini-5h', remaining: 10, resetInSeconds: 600 }];
  writeTelemetrySnapshot({ quotas }, null, { AGY_CONFIG_DIR: tmp });
  const snapshot = JSON.parse(readFileSync(join(tmp, 'latest-telemetry.json'), 'utf8'));
  assert.equal(buildQuotaCountdownRow(snapshot, 80, getTheme('mono', false), snapshot.updatedAt + 120000), '5h 10% 8m↻');
});
