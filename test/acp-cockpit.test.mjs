import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSessionUpdate } from '../src/acp/client.mjs';
import { parseUsageOutput } from '../src/data/usage.mjs';
import { getTheme } from '../src/core/themes.mjs';
import { displayWidth, stripAnsi } from '../src/core/text.mjs';
import { computeCockpitLayout, renderCockpitFrame } from '../src/tui/cockpit.mjs';
import { FileTreeStore } from '../src/data/fs-tree.mjs';

test('parseSessionUpdate handles message, thought, plan, tool_call, and usage_update', () => {
  assert.deepEqual(
    parseSessionUpdate({ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hello' } } }),
    { type: 'message_chunk', text: 'hello' }
  );
  assert.deepEqual(
    parseSessionUpdate({ update: { sessionUpdate: 'agent_thought_chunk', content: { text: 'thinking' } } }),
    { type: 'thought_chunk', text: 'thinking' }
  );
  const planEv = parseSessionUpdate({
    update: {
      sessionUpdate: 'plan',
      entries: [
        { content: 'Step A', status: 'completed' },
        { content: 'Step B', status: 'in_progress' },
      ],
    },
  });
  assert.deepEqual(planEv, {
    type: 'plan',
    steps: [
      { title: 'Step A', status: 'done' },
      { title: 'Step B', status: 'in_progress' },
    ],
  });

  const toolEv = parseSessionUpdate({
    update: {
      sessionUpdate: 'tool_call',
      toolCallId: 't1',
      title: 'edit_file',
      status: 'completed',
      locations: [{ path: '/tmp/foo.mjs' }],
    },
  });
  assert.equal(toolEv.type, 'tool_event');
  assert.equal(toolEv.tool.filePath, '/tmp/foo.mjs');
  assert.equal(toolEv.tool.status, 'ok');

  const usageEv = parseSessionUpdate({
    update: { sessionUpdate: 'usage_update', used: 25000, size: 100000 },
  });
  assert.equal(usageEv.type, 'usage');
  assert.equal(usageEv.usage.usedPercentage, 25);
});

test('parseUsageOutput parses real agy usage tab-separated output', () => {
  const sample = [
    'Gemini Models\tWeekly Limit Remaining\t25%\t2026-12-24T13:43:50Z',
    'Gemini Models\tFive Hour Limit Remaining\t54%\t2026-12-22T16:17:32Z',
    'Claude and GPT models\tWeekly Limit Remaining\t96%\t2026-12-28T11:57:59Z',
    'Claude and GPT models\tFive Hour Limit Remaining\t99%\t2026-12-22T16:48:21Z',
  ].join('\n');
  const parsed = parseUsageOutput(sample);
  assert.equal(parsed.length, 4);
  assert.equal(parsed.find(q => q.id === 'gemini-5h').remaining, 54);
  assert.equal(parsed.find(q => q.id === 'gemini-weekly').remaining, 25);
  assert.equal(parsed.find(q => q.id === '3p-5h').remaining, 99);
});

function makeState(focusArea = 2) {
  return {
    focusArea,
    area4Tab: 0,
    area5Tab: 0,
    cursor: 0,
    cursor5: 0,
    scroll: 0,
    chatScroll: 0,
    inputText: '',
    inputCursor: 0,
    busy: false,
    showHelp: false,
    cdPrompt: null,
    filterMode: false,
    filterInput: '',
    gitShowBranches: false,
    gitDiffText: '',
    scriptOutput: null,
    pendingPermission: null,
    toast: '',
    sessionId: 'sess-1234',
    currentModelName: 'Gemini Neon (High)',
    currentModeId: 'default',
    additionalDirectories: [],
    messages: [{ role: 'user', text: '测试五框布局' }, { role: 'assistant', text: '已渲染五个独立圆角矩形' }],
    telemetry: {
      model: 'Gemini Neon (High)',
      state: 'idle',
      context: { usedPercentage: 38 },
      sessionCacheRate: 71,
      tps: 64.2,
      quotas: [{ id: 'gemini-5h', remaining: 54, resetInSeconds: 3600 }],
    },
    activity: { activeTool: null, recentTools: [], touchedFiles: [] },
    steps: { steps: [{ title: 'step 1', status: 'done' }], doneCount: 1, totalCount: 1, timeline: [] },
    swarm: { active: true, title: 'Demo', members: [], recentPosts: [] },
    history: [],
    tree: new FileTreeStore(process.cwd()),
    git: { isRepo: false },
    bookmarks: [],
    scripts: [],
  };
}

test('renderCockpitFrame draws 5 separated rounded cards with exact alignment and unified focus-out borders', () => {
  const theme = getTheme('tokyo-night', true);

  for (const [cols, rows] of [[120, 32], [96, 28]]) {
    const L = computeCockpitLayout(cols, rows);

    // Focus on Box 2 (exited 4/5): ALL 5 boxes share unified border color; NO borderActive anywhere
    const f2Lines = renderCockpitFrame(makeState(2), cols, rows, theme);
    assert.equal(f2Lines.length, L.rows);
    for (const line of f2Lines) {
      assert.equal(displayWidth(line), cols, `Row width mismatch at ${cols}x${rows}: ${stripAnsi(line)}`);
      assert.ok(!line.includes(theme.raw_borderActive), 'No box should highlight when focusArea === 2');
    }

    // Verify dedicated Box 3 keybinding row exists
    const box3HintLine = stripAnsi(f2Lines[f2Lines.length - 2]);
    assert.ok(box3HintLine.includes('按键:'), 'Box 3 must reserve its last content row for keybinding hints');
    assert.ok(box3HintLine.includes('Tab'));

    // Verify vertical blank gaps on left column between 1-2 and 2-3
    const leftGap1 = stripAnsi(f2Lines[L.box1H]).slice(0, L.leftW);
    const leftGap2 = stripAnsi(f2Lines[L.box1H + 1 + L.box2H]).slice(0, L.leftW);
    assert.equal(leftGap1.trim(), '', 'Expected blank gap between Box 1 and Box 2');
    assert.equal(leftGap2.trim(), '', 'Expected blank gap between Box 2 and Box 3');

    // Focus on Box 4: Box 4 top border highlights; Box 5 top border stays unified
    const f4Lines = renderCockpitFrame(makeState(4), cols, rows, theme);
    assert.ok(f4Lines[0].includes(theme.raw_borderActive), 'Box 4 top border must highlight when focused');
    assert.ok(!f4Lines[L.box4H + 1].includes(theme.raw_borderActive), 'Box 5 top border must stay unified when Box 4 is focused');

    // Focus on Box 5: Box 5 top border highlights; Box 4 top border stays unified
    const f5Lines = renderCockpitFrame(makeState(5), cols, rows, theme);
    assert.ok(!f5Lines[0].includes(theme.raw_borderActive), 'Box 4 top border must stay unified when Box 5 is focused');
    assert.ok(f5Lines[L.box4H + 1].includes(theme.raw_borderActive), 'Box 5 top border must highlight when focused');
  }
});
