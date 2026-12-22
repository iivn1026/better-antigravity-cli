import test from 'node:test';
import assert from 'node:assert/strict';
import { getTheme } from '../src/core/themes.mjs';
import { displayWidth, stripAnsi } from '../src/core/text.mjs';
import { renderSidebarFrame } from '../src/tui/sidebar.mjs';
import { parseInputChunk } from '../src/tui/input.mjs';
import { FileTreeStore } from '../src/data/fs-tree.mjs';
import { buildSessionSettings } from '../src/launcher/agy-runner.mjs';
import { computeNextCycleState, parseTmuxMajorMinor, buildTmuxConfigLines } from '../src/backends/tmux.mjs';

function makeState() {
  return {
    paneFocused: true,
    activeArea: 4,
    area4Tab: 0,
    area5Tab: 0,
    cursor: 0,
    cursor5: 0,
    scroll: 0,
    showHelp: false,
    cdPrompt: null,
    filterMode: false,
    filterInput: '',
    gitShowBranches: false,
    gitDiffText: '',
    scriptOutput: null,
    toast: '',
    tree: new FileTreeStore(process.cwd()),
    git: { isRepo: false },
    bookmarks: [],
    scripts: [],
    telemetry: { model: 'Gemini 4 Neon', state: 'working', context: { usedPercentage: 30 }, tps: 52 },
    activity: { recentTools: [], touchedFiles: [] },
    steps: { steps: [], doneCount: 0, totalCount: 0, timeline: [] },
    swarm: { active: true, title: 'Demo Swarm', members: [], recentPosts: [] },
    history: [],
  };
}

test('parseInputChunk decodes focus_in, focus_out, F2-F5, and Ctrl+]', () => {
  const evs = parseInputChunk('\x1b[I\x1bOQ\x1bOR\x1bOS\x1b[15~\x1d\x1b[O');
  assert.deepEqual(evs, [
    { type: 'focus_in' },
    { type: 'key', name: 'f2' },
    { type: 'key', name: 'f3' },
    { type: 'key', name: 'f4' },
    { type: 'key', name: 'f5' },
    { type: 'key', name: 'ctrl_rb' },
    { type: 'focus_out' },
  ]);
});

test('buildSessionSettings configures zero-invasion native agy settings', () => {
  const s = buildSessionSettings({ backend: 'tmux', themeName: 'tokyo-night', binPath: '/x/agy-deck.mjs', nodeBin: '/usr/bin/node' });
  assert.equal(s.hideActiveItems, true);
  assert.equal(s.showTips, false);
  assert.equal(s.altScreenMode, 'always');
  assert.equal(s.colorScheme, 'tokyo night');
  assert.deepEqual(s.usageIndicators, []);
  assert.ok(s.statusLine.command.includes('statusline --backend tmux'));
});

test('computeNextCycleState cycles left -> 4 -> 5 -> left cleanly', () => {
  assert.deepEqual(
    computeNextCycleState({ activePaneId: '%0', leftPaneId: '%0', rightPaneId: '%1', currentArea: 4 }),
    { targetPaneId: '%1', area: 4, signal: true }
  );
  assert.deepEqual(
    computeNextCycleState({ activePaneId: '%1', leftPaneId: '%0', rightPaneId: '%1', currentArea: 4 }),
    { targetPaneId: '%1', area: 5, signal: true }
  );
  assert.deepEqual(
    computeNextCycleState({ activePaneId: '%1', leftPaneId: '%0', rightPaneId: '%1', currentArea: 5 }),
    { targetPaneId: '%0', area: null, signal: false }
  );
});

test('buildTmuxConfigLines enables invisible spaces divider on tmux >= 3.4', () => {
  const v38 = parseTmuxMajorMinor('tmux 3.8a');
  assert.deepEqual(v38, { major: 3, minor: 8 });
  const cfg38 = buildTmuxConfigLines(v38);
  assert.ok(cfg38.includes('set -g pane-border-lines spaces'));
  assert.ok(cfg38.includes('set -g allow-passthrough on'));

  const v32 = parseTmuxMajorMinor('tmux 3.2a');
  const cfg32 = buildTmuxConfigLines(v32);
  assert.ok(!cfg32.includes('set -g pane-border-lines spaces'));
  assert.ok(cfg32.some(l => l.includes('pane-border-style')));
});

test('sidebar frame renders two separated rounded cards with breathing gap and unified unfocused borders', () => {
  const theme = getTheme('tokyo-night', true);
  const cols = 42;
  const rows = 24;

  // Focused on Card 4
  const st4 = makeState();
  const frame4 = renderSidebarFrame(st4, cols, rows, theme);
  assert.ok(frame4.includes(''), 'Expected explicit 1-line blank gap between Card 4 and Card 5');
  const gapIdx = frame4.indexOf('');
  const card4Top = frame4[0];
  const card5Top = frame4[gapIdx + 1];

  assert.ok(card4Top.includes(theme.raw_borderActive), 'Card 4 should use active highlight border');
  assert.ok(card5Top.includes(theme.raw_borderUnified), 'Card 5 should use unified border');

  // Verify exact column alignment for every non-empty card row
  for (const line of [...frame4.slice(0, gapIdx), ...frame4.slice(gapIdx + 1, -1)]) {
    assert.equal(displayWidth(line), cols, `Card row width mismatch: ${stripAnsi(line)}`);
  }

  // Focused on Card 5
  const st5 = { ...makeState(), activeArea: 5 };
  const frame5 = renderSidebarFrame(st5, cols, rows, theme);
  assert.ok(frame5[0].includes(theme.raw_borderUnified), 'Card 4 should dim when Card 5 is focused');
  assert.ok(frame5[gapIdx + 1].includes(theme.raw_borderActive), 'Card 5 should highlight when focused');

  // Unfocused (focus left sidebar): BOTH Card 4 and Card 5 unify to theme.borderUnified
  const stOut = { ...makeState(), paneFocused: false };
  const frameOut = renderSidebarFrame(stOut, cols, rows, theme);
  assert.ok(frameOut[0].includes(theme.raw_borderUnified), 'Card 4 should unify on focus-out');
  assert.ok(!frameOut[0].includes(theme.raw_borderActive), 'Card 4 must NOT highlight on focus-out');
  assert.ok(frameOut[gapIdx + 1].includes(theme.raw_borderUnified), 'Card 5 should unify on focus-out');
  assert.ok(!frameOut[gapIdx + 1].includes(theme.raw_borderActive), 'Card 5 must NOT highlight on focus-out');
});
