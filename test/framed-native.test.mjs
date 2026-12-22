import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { splitNativeAgyScreen, TmuxNativeBridge } from '../src/backends/tmux-frame.mjs';
import { hasTmux } from '../src/backends/tmux.mjs';
import { computeFramedLayout, nativeWheel, renderFramedNative } from '../src/tui/framed-native.mjs';
import { formatAddDirCommand, formatCompactTabs } from '../src/tui/renderer.mjs';
import { cycleSettingValue } from '../src/tui/panes/settings-modal.mjs';
import { createFramedInput } from '../src/tui/input.mjs';
import { getTheme } from '../src/core/themes.mjs';
import { displayWidth, stripAnsi } from '../src/core/text.mjs';
import { CompactionTracker } from '../src/data/compaction.mjs';
import { FileTreeStore } from '../src/data/fs-tree.mjs';

test('splitNativeAgyScreen splits native agy output into Box 1 chat, Box 2 prompt + dropdown, and maps cursor', () => {
  const sample = [
    '  Antigravity CLI 1.6.2',
    '  Orchestrator (Neon)',
    '',
    '──────────────────────────────',
    '> /mod',
    '──────────────────────────────',
    '  /model  Switch model',
    '  /mode   Switch mode',
    '',
  ];
  const res = splitNativeAgyScreen(sample, { x: 6, y: 4, visible: true });
  assert.equal(res.overlay, false);
  assert.equal(res.chatLines.length, 2);
  assert.deepEqual(res.inputLines, ['> /mod', '  /model  Switch model', '  /mode   Switch mode']);
  assert.deepEqual(res.cursor, { area: 2, x: 6, y: 0, visible: true });

  // No dividers -> overlay mode
  const ov = splitNativeAgyScreen(['Help screen line 1', 'line 2'], { x: 1, y: 1, visible: false });
  assert.equal(ov.overlay, true);

  // Regression test for Screenshot 1: /model and /resume rendered below botDiv -> overlay mode!
  const modelPicker = [
    '  Exited /model command',
    '──────────────────────────────',
    '>',
    '──────────────────────────────',
    'Switch Model',
    '  Search: ',
    '> Gemini Carbon',
    '  Gemini Helium',
    '  Thinking effort: High',
  ];
  const modelSplit = splitNativeAgyScreen(modelPicker, { x: 10, y: 5, visible: true });
  assert.equal(modelSplit.overlay, true, '/model picker must expand to full overlay card');

  const resumePicker = [
    '──────────────────────────────',
    '>',
    '──────────────────────────────',
    'Resume Conversation',
    '  1. Recent session A',
    '  2. Recent session B',
  ];
  const resumeSplit = splitNativeAgyScreen(resumePicker, { x: 2, y: 4, visible: true });
  assert.equal(resumeSplit.overlay, true, '/resume picker must expand to full overlay card');
});

test('computeFramedLayout produces 60% Left / 40% Right and matching column heights', () => {
  const L = computeFramedLayout(120, 32);
  assert.equal(L.hGap, 2);
  assert.ok(L.leftW >= 69 && L.leftW <= 72, `Expected ~60% leftW, got ${L.leftW}`);
  assert.ok(L.rightW >= 46 && L.rightW <= 49, `Expected ~40% rightW, got ${L.rightW}`);
  assert.equal(L.leftW + L.hGap + L.rightW, 120);
  assert.equal(L.box1H + L.box2H + L.box3H, L.box4H + 1 + L.box5H);

  const collapsed = computeFramedLayout(120, 32, { sidebarCollapsed: true });
  assert.equal(collapsed.leftW, 120);
  assert.equal(collapsed.rightW, 0);
});

function makeState(focusArea = 2) {
  return {
    focusArea,
    sidebarCollapsed: false,
    rightPercent: 40,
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
    capturedLines: [
      '  Antigravity CLI 1.6.2',
      '  中文项目目录测试',
      '──────────────────────────────',
      '> hello',
      '──────────────────────────────',
    ],
    nativeCursor: { x: 7, y: 3, visible: true },
    telemetry: {
      model: 'Orchestrator (Neon)',
      state: 'idle',
      context: { usedPercentage: 38 },
      sessionCacheRate: 71,
      tps: 64.2,
      quotas: [{ id: 'gemini-5h', remaining: 54, resetInSeconds: 3600 }],
    },
    activity: { activeTool: null, recentTools: [], touchedFiles: [] },
    steps: { steps: [], doneCount: 0, totalCount: 0, timeline: [] },
    swarm: { active: true, title: 'Demo', members: [], recentPosts: [] },
    history: [],
    tree: new FileTreeStore(process.cwd()),
    git: { isRepo: false },
    bookmarks: [],
    scripts: [],
  };
}

test('renderFramedNative draws ALL 5 independent rounded boxes with global border unification', () => {
  const theme = getTheme('tokyo-night', true);

  for (const [cols, rows] of [[120, 32], [100, 28]]) {
    const f2 = renderFramedNative(makeState(2), cols, rows, theme);
    const L = f2.layout;
    assert.equal(f2.lines.length, L.rows);
    for (const line of f2.lines) {
      assert.equal(displayWidth(line), cols, `Row width mismatch at ${cols}x${rows}: ${stripAnsi(line)}`);
      assert.ok(!line.includes(theme.raw_borderActive), 'ALL 5 boxes must use unified border when focusArea === 2');
    }

    // Cursor visible inside Box 2 when focused on native agy
    assert.equal(f2.cursorPos.visible, true);

    // Pure rectangles on Boxes 1, 2, 3 (no box numbers or names)
    assert.ok(stripAnsi(f2.lines[0]).startsWith('╭───'), 'Box 1 top border should be pure rectangle');
    assert.ok(!stripAnsi(f2.lines[0]).includes('对话'));
    assert.ok(!stripAnsi(f2.lines[f2.lines.length - 4]).includes('性能'));

    // Compact tabs on Boxes 4 & 5 ([目录][2][3][4] and [状态][2][3●][4], no 4/5 prefix)
    const strippedTop = stripAnsi(f2.lines[0]);
    assert.ok(strippedTop.includes('[目录][2][3][4]'), `Expected compact tabs in: ${strippedTop}`);
    assert.ok(!strippedTop.includes('4 ['));

    // Box 3 reset countdown row + clear Chinese keybinding row (NO theme mention, WITH F4)
    const resetLine = stripAnsi(f2.lines[f2.lines.length - 3]);
    const hintLine = stripAnsi(f2.lines[f2.lines.length - 2]);
    assert.ok(resetLine.includes('5h') && resetLine.includes('↻'), `Expected reset countdown in: ${resetLine}`);
    assert.ok(hintLine.includes('F3'), `Expected F3 in: ${hintLine}`);
    assert.ok(hintLine.includes('F4'), `Expected F4 in: ${hintLine}`);
    assert.ok(!hintLine.includes('主题'), 'Box 3 hints must not mention theme');

    // Settings modal renders cleanly with exact column alignment
    const fSet = renderFramedNative({ ...makeState(2), showSettings: true, settingsCursor: 0 }, cols, rows, theme);
    for (const line of fSet.lines) {
      assert.equal(displayWidth(line), cols, `Settings row width mismatch at ${cols}x${rows}: ${stripAnsi(line)}`);
    }
    assert.ok(fSet.lines.some(l => stripAnsi(l).includes('配色主题')));
    assert.ok(fSet.lines.some(l => stripAnsi(l).includes('显示配额重置倒计时')));

    // Focus 4 highlights ONLY Box 4
    const f4 = renderFramedNative(makeState(4), cols, rows, theme);
    assert.ok(f4.lines[0].includes(theme.raw_borderActive));
    assert.ok(!f4.lines[L.box4H + 1].includes(theme.raw_borderActive));
    assert.equal(f4.cursorPos.visible, false);

    // Focus 5 highlights ONLY Box 5
    const f5 = renderFramedNative(makeState(5), cols, rows, theme);
    assert.ok(!f5.lines[0].includes(theme.raw_borderActive));
    assert.ok(f5.lines[L.box4H + 1].includes(theme.raw_borderActive));
  }
});

test('cycleSettingValue cycles theme, ratio, borderStyle, and boolean toggles', () => {
  const base = { theme: 'tokyo-night', sidebarWidthPercent: 40, borderStyle: 'rounded', showResetRow: true };
  assert.equal(cycleSettingValue(base, 'theme', 1).theme, 'catppuccin');
  assert.equal(cycleSettingValue(base, 'sidebarWidthPercent', 1).sidebarWidthPercent, 35);
  assert.equal(cycleSettingValue(base, 'borderStyle', 1).borderStyle, 'square');
  assert.equal(cycleSettingValue(base, 'showResetRow', 1).showResetRow, false);
});

test('formatCompactTabs renders [1][2][蜂群][4] and formatAddDirCommand quotes spaces', () => {
  const theme = getTheme('tokyo-night', false);
  assert.equal(formatCompactTabs(['状态', '步骤', '蜂群', '历史'], 2, true, theme, false), '[1][2][蜂群][4]');
  assert.equal(formatCompactTabs(['状态', '步骤', '蜂群', '历史'], 2, true, theme, true), '[1][2][蜂群●][4]');
  assert.equal(formatAddDirCommand('/Users/test/src'), '/add-dir /Users/test/src');
  assert.equal(formatAddDirCommand('/Users/test/my folder'), '/add-dir "/Users/test/my folder"');
});

test('TmuxNativeBridge sends ASCII + CJK UTF-8 bytes and captures frame without queue desync', { skip: !hasTmux() }, async () => {
  const bridge = new TmuxNativeBridge({
    binPath: '/unused',
    sessionId: `test-${Date.now().toString(36)}`,
    cwd: process.cwd(),
    customCommand: 'cat',
    width: 60,
    height: 16,
  });
  try {
    bridge.start();
    await new Promise(r => setTimeout(r, 150));
    bridge.sendRawBytes(Buffer.from('hello 中文\r', 'utf8'));
    await new Promise(r => setTimeout(r, 200));
    const frame = await bridge.captureFrame();
    assert.ok(frame, 'Expected captureFrame to return a frame');
    assert.ok(frame.lines.some(l => l.includes('hello 中文')), `Expected echoed line in: ${JSON.stringify(frame.lines.slice(0, 6))}`);
    assert.equal(typeof frame.cursor.x, 'number');
    assert.equal(typeof frame.cursor.y, 'number');
    assert.equal(frame.dead, false);
  } finally {
    bridge.close();
  }
});

test('chat and prompt share space as completions grow without moving the status card', () => {
  const state = makeState();
  const theme = getTheme('mono', false);
  const single = renderFramedNative(state, 120, 26, theme);
  assert.equal(single.layout.box2H, 3);
  state.capturedLines.push(...Array.from({ length: 8 }, (_, i) => '/command' + i));
  const expanded = renderFramedNative(state, 120, 26, theme);
  const { box1H, box2H, box3H, ptyH } = expanded.layout;
  assert.equal(box1H + box2H + box3H, 26);
  assert.equal(box2H, 11);
  assert.equal(ptyH, single.layout.ptyH);
  assert.equal(expanded.cursorPos.row, box1H + 2);
  assert.match(expanded.lines[box1H], /^╭/);
  assert.match(expanded.lines[box1H + box2H], /^╭/);
  assert.match(expanded.lines[box1H + 9], /command7/);
});

test('framed input preserves split UTF-8, paste, shortcuts and mouse reports', () => {
  const events = [];
  const consume = createFramedInput(event => events.push(event));
  const text = Buffer.from('中文');
  consume(Buffer.from('\x1bOR/test\x1b[<64;'));
  consume(Buffer.from('8;6M\x1b[<65;100;7M\x1b[<0;9;3m'));
  consume(text.subarray(0, 2));
  consume(text.subarray(2));
  consume(Buffer.from('\x1b[200~c/中文\x1b[20'));
  consume(Buffer.from('1~\r\x1b[1;2C\x1b[1;2D'));
  assert.equal(events[0].name, 'f3');
  assert.equal(events[1].raw.toString(), '/test');
  const layout = computeFramedLayout(120, 26);
  assert.equal(nativeWheel(events[2], layout).toString(), '\x1b[<64;6;5M');
  assert.equal(nativeWheel(events[3], layout), null);
  assert.equal(nativeWheel({ ...events[2], y: layout.box1H + 1 }, layout), null);
  assert.deepEqual(Buffer.concat([events[4].raw, events[5].raw]), text);
  assert.equal(events[6].type, 'paste');
  assert.equal(events[6].raw.toString(), '\x1b[200~c/中文\x1b[201~');
  assert.deepEqual(events.slice(7).map(event => event.name), ['enter', 'shift_right', 'shift_left']);
});

test('switching to English updates all framed tabs, metrics and settings', () => {
  const state = cycleSettingValue({ ...makeState(), language: 'zh' }, 'language');
  const theme = getTheme('mono', false);
  for (let tab = 0; tab < 4; tab++) {
    const { lines } = renderFramedNative({ ...state, area4Tab: tab, area5Tab: tab }, 120, 26, theme);
    assert.match(lines.at(-4), /Ctx .*Hit .*TPS /);
    assert.doesNotMatch(lines.slice(3).join(''), /\p{Script=Han}/u);
  }
  const settings = renderFramedNative({ ...state, showSettings: true }, 100, 22, theme);
  assert.match(settings.lines.join('\n'), /Language.*English/);
});

test('manual /compact refreshes context until native usage catches up', () => {
  const tracker = new CompactionTracker();
  const state = makeState();
  const tel = { ...state.telemetry, conversationId: 'abc', context: { capacity: 1000000, usedPercentage: 45 } };
  const result = ['Conversation compacted · context 451.2k →', '\x1b[36m~24.3k\x1b[0m (8.1k summary)'];
  assert.equal(tracker.observe(result, tel), null);
  tracker.observe(['> /compact'], tel);
  tracker.observe(['Compacting conversation...'], tel);
  tracker.observe([''], tel);
  assert.equal(tracker.observe(result, tel).tokens, 24300);
  assert.equal(tracker.observe(result, tel), null);
  const telemetry = tracker.apply({ ...tel, updatedAt: Date.now() });
  const frame = renderFramedNative({ ...state, telemetry }, 120, 26, getTheme('mono', false));
  assert.match(frame.lines.at(-4), /上下文 ~2%/);
  const next = { ...tel, context: { ...tel.context, usedPercentage: 3 } };
  assert.equal(tracker.apply(next), next);
  assert.equal(tracker.apply(tel), tel);
  tracker.observe(['Compacting conversation...'], tel);
  tracker.observe(['Compaction cancelled. Conversation was not compacted.'], tel);
  assert.equal(tracker.observe(result, tel), null);
});

test('framed directory shortcuts stay distinct from ordinary Enter and newline', () => {
  const keys = [];
  const consume = createFramedInput(event => keys.push(event.name));
  consume(Buffer.from('\r\n\x1b[13;'));
  consume(Buffer.from('5u\x1b[27;5;13~\x07'));
  assert.deepEqual(keys, ['enter', 'enter', 'ctrl_enter', 'ctrl_enter', 'ctrl_g']);
});

test('Ctrl+G is the primary hint and long sidebar lists keep the selected item visible', () => {
  const theme = getTheme('mono', false);
  const entries = Array.from({ length: 25 }, (_, i) => ({
    name: 'item-' + i, path: 'item-' + i, label: 'item-' + i, title: 'item-' + i, code: 'M', source: 'npm',
  }));
  for (const language of ['en', 'zh']) {
    for (const area4Tab of [1, 2, 3]) {
      const state = {
        ...makeState(4), language, area4Tab, area5Tab: 3, cursor: 19, cursor5: 20,
        git: { isRepo: true, branch: 'main', files: entries },
        bookmarks: entries, scripts: entries, history: entries,
      };
      const { lines } = renderFramedNative(state, 110, 22, theme);
      assert.match(lines.at(-2), /Ctrl\+G/);
      assert.doesNotMatch(lines.at(-2), /Ctrl\+Enter/);
      assert.match(lines.join('\n'), /item-19/);
      assert.match(lines.join('\n'), /item-20/);
    }
  }
});

test('losing the control client releases the private tmux session', { skip: !hasTmux(), timeout: 6000 }, async () => {
  const bridge = new TmuxNativeBridge({
    sessionId: `drop-${Date.now().toString(36)}`,
    cwd: process.cwd(),
    customCommand: 'cat',
  });
  bridge.start();
  const args = ['-L', 'agy-deck-frame'];
  const target = '=' + bridge.tmuxSession;
  const exists = () => spawnSync(bridge.tmux, [...args, 'has-session', '-t', target]).status === 0;
  try {
    assert.ok(exists());
    assert.deepEqual(await bridge.exec('show-options -v destroy-unattached'), ['on']);
    const exited = once(bridge, 'exit');
    bridge.ctrlProc.kill('SIGKILL');
    await exited;
    for (let i = 0; i < 20 && exists(); i++) await delay(50);
    assert.equal(exists(), false);
  } finally {
    bridge.close();
    if (exists()) spawnSync(bridge.tmux, [...args, 'kill-session', '-t', target]);
  }
});
