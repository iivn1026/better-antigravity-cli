import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { getAppDataDir } from '../core/paths.mjs';
import { loadConfig, saveConfig } from '../core/config.mjs';
import { getTheme, colorAllowed, isValidTheme, nextTheme, themeNames } from '../core/themes.mjs';
import { clusters, displayWidth, truncateWidth } from '../core/text.mjs';
import { buildMetricsRow } from '../statusline/index.mjs';
import { AcpClient } from '../acp/client.mjs';
import { fetchAgyUsage } from '../data/usage.mjs';
import { FileTreeStore } from '../data/fs-tree.mjs';
import { readGitInfo, readFileDiffSummary, checkoutBranch } from '../data/git.mjs';
import { loadBookmarks, toggleBookmark, removeBookmark } from '../data/bookmarks.mjs';
import { discoverScripts, runScriptInline } from '../data/scripts.mjs';
import { readSwarmState } from '../data/swarm.mjs';
import { readStepsState } from '../data/steps.mjs';
import { readConversationHistory } from '../data/history.mjs';
import { buildCardLines, formatCompactTabs, ScreenBuffer } from './renderer.mjs';
import { parseInputChunk } from './input.mjs';
import { renderChatPane } from './panes/area1-chat.mjs';
import { renderInputPane } from './panes/area2-input.mjs';
import { renderFilesPane } from './panes/area4-files.mjs';
import { renderGitPane } from './panes/area4-git.mjs';
import { renderBookmarksPane } from './panes/area4-bookmarks.mjs';
import { renderScriptsPane } from './panes/area4-scripts.mjs';
import { renderSessionPane } from './panes/area5-session.mjs';
import { renderStepsPane } from './panes/area5-steps.mjs';
import { renderSwarmPane } from './panes/area5-swarm.mjs';
import { renderHistoryPane } from './panes/area5-history.mjs';

const AREA4_TABS = ['目录', 'Git', '书签', '脚本'];
const AREA5_TABS = ['状态', '步骤', '蜂群', '历史'];

export function computeCockpitLayout(cols, rows) {
  const safeCols = Math.max(72, Math.floor(cols || 116));
  const safeRows = Math.max(20, Math.floor(rows || 32));
  const hGap = safeCols >= 84 ? 2 : 1;
  const rightW = Math.max(28, Math.min(44, Math.floor(safeCols * 0.32)));
  const leftW = Math.max(36, safeCols - rightW - hGap);

  // Left column: Box 1 + 1-line gap + Box 2 + 1-line gap + Box 3 (fixed 4 lines)
  const box3H = 4;
  const box2H = 4;
  const leftGaps = 2;
  const box1H = Math.max(8, safeRows - box2H - box3H - leftGaps);

  // Right column: Box 4 + 1-line gap + Box 5 (exact same total rows as left column)
  const totalH = box1H + 1 + box2H + 1 + box3H;
  const rightUsable = totalH - 1;
  const box4H = Math.max(8, Math.floor(rightUsable * 0.52));
  const box5H = Math.max(8, rightUsable - box4H);

  return {
    cols: safeCols,
    rows: totalH,
    hGap,
    leftW,
    rightW,
    box1H,
    box2H,
    box3H,
    box4H,
    box5H,
    box1InnerW: Math.max(12, leftW - 4),
    box1InnerH: Math.max(4, box1H - 2),
    box2InnerW: Math.max(12, leftW - 4),
    box2InnerH: Math.max(1, box2H - 2),
    box3InnerW: Math.max(12, leftW - 4),
    box4InnerW: Math.max(10, rightW - 4),
    box4InnerH: Math.max(3, box4H - 2),
    box5InnerW: Math.max(10, rightW - 4),
    box5InnerH: Math.max(3, box5H - 2),
  };
}

function buildTabsLabel(labels, activeIdx, isFocusedCard, theme, swarmActive = false) {
  return labels.map((lbl, idx) => {
    const badge = (lbl === '群' && swarmActive) ? '●' : '';
    const text = `${idx + 1}:${lbl}${badge}`;
    if (idx === activeIdx) {
      return isFocusedCard ? theme.tabActive(` ${text} `) : theme.titleMuted(`[${text}]`);
    }
    return lbl === '群' && swarmActive ? theme.ok(` ${text} `) : theme.tabInactive(` ${text} `);
  }).join('');
}

export function buildCockpitKeyHint(maxWidth, theme) {
  const k = text => theme.keycap(text);
  const sep = theme.muted(' → ');
  const prefix = theme.muted('按键: ');
  const variants = [
    [
      `${k('Tab')} 切 2→4→5`,
      `${k('[/]')} 切页`,
      `${k('c')} 切目录(${k('1')}重载/${k('2')}加区)`,
      `${k('t')} 换主题`,
      `${k('Esc')} 返2`,
    ],
    [`${k('Tab')} 2→4→5`, `${k('[/]')} 页`, `${k('c')} 目录`, `${k('t')} 主题`, `${k('Esc')} 返2`],
    [`${k('Tab')} 2→4→5`, `${k('[/]')} 页`, `${k('c')} 目录`, `${k('Esc')} 返2`],
  ];
  for (const list of variants) {
    const candidate = prefix + list.join(sep);
    if (displayWidth(candidate) <= maxWidth) return candidate;
  }
  return truncateWidth(prefix + variants[variants.length - 1].join(' '), maxWidth);
}

function makeDemoCockpitState(cwd) {
  return {
    focusArea: 2,
    paneFocused: false,
    activeArea: 4,
    area4Tab: 0,
    area5Tab: 0,
    cursor: 0,
    cursor5: 0,
    scroll: 0,
    chatScroll: 0,
    inputText: '',
    inputCursor: 0,
    inputHistory: [],
    historyIdx: -1,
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
    sessionId: 'demo-acp-session',
    currentModelId: 'gemini-4-neon-high',
    currentModelName: 'Gemini Neon (High)',
    currentModeId: 'default',
    availableModels: [],
    availableModes: [],
    additionalDirectories: [],
    connectionStatus: '演示模式 (离线预览)',
    messages: [
      { role: 'user', text: '帮我检查 agy-deck 的五框布局是否统一？' },
      {
        role: 'assistant',
        text: '已完成检查：\n- 五个圆角矩形独立绘制，中间保留清晰空隙\n- 按 `Tab` 可在 `2 → 4 → 5 → 2` 之间切换\n- 回到 2 区后，五个框边框恢复全局统一颜色',
      },
    ],
    telemetry: {
      model: 'Gemini Neon (High)',
      state: 'idle',
      context: { usedPercentage: 38.4, capacity: 1_048_576 },
      requestCacheRate: 70.7,
      sessionCacheRate: 70.7,
      tps: 64.2,
      quotas: [
        { id: 'gemini-5h', remaining: 54, resetInSeconds: 12000 },
        { id: 'gemini-weekly', remaining: 25, resetInSeconds: 172800 },
      ],
    },
    activity: {
      state: 'tool_use',
      activeTool: { name: 'run_command', summary: 'npm test' },
      recentTools: [
        { name: 'edit_file', summary: 'cockpit.mjs', status: 'ok', durationMs: 320 },
        { name: 'write_file', summary: 'client.mjs', status: 'ok', durationMs: 180 },
      ],
      touchedFiles: ['src/tui/cockpit.mjs', 'src/acp/client.mjs', 'src/data/usage.mjs'],
      steps: [],
      timeline: [],
    },
    steps: {
      doneCount: 4,
      totalCount: 5,
      steps: [
        { title: '接入官方 agy acp --stdio', status: 'done' },
        { title: '构建 1 区对话与 2 区输入', status: 'done' },
        { title: '复用 4/5 区 8 个功能页', status: 'done' },
        { title: '实现 Tab 2→4→5 统一边框', status: 'done' },
        { title: '运行测试并打开预览窗口', status: 'in_progress' },
      ],
      timeline: [
        { stepIdx: 8, name: 'run_command', summary: 'npm test', status: 'ok' },
        { stepIdx: 7, name: 'write_file', summary: 'cockpit.mjs', status: 'ok' },
      ],
    },
    swarm: {
      active: true,
      title: 'Unified 5-Card UI',
      goalLine: 'Single terminal ACP cockpit',
      members: [
        { name: 'coordinator', role: 'coordinator', state: 'working' },
        { name: 'ui-worker', role: 'worker', state: 'waiting' },
      ],
      recentPosts: [
        { seq: 1, from: 'ui-worker', text: '5 cards aligned & gaps verified' },
      ],
    },
    history: [
      { id: 'conv-1', title: '单终端五框工作台设计', workspaceName: 'agy-deck', modifiedAt: Date.now() - 120_000, steps: 24 },
      { id: 'conv-2', title: 'ACP 协议联调记录', workspaceName: 'agy-deck', modifiedAt: Date.now() - 3600_000, steps: 14 },
    ],
    tree: new FileTreeStore(cwd),
    git: readGitInfo(cwd),
    bookmarks: [{ label: 'agy-deck', path: cwd }],
    scripts: discoverScripts(cwd),
  };
}

/**
 * Pure frame renderer producing ALL FIVE independent rounded cards in one terminal.
 */
export function renderCockpitFrame(state, cols, rows, theme) {
  const L = computeCockpitLayout(cols, rows);
  const f4 = state.focusArea === 4;
  const f5 = state.focusArea === 5;
  const childState = { ...state, paneFocused: f4 || f5, activeArea: f5 ? 5 : 4 };

  // Border unification rule:
  // - Focus on 4 -> ONLY Box 4 highlights; 1/2/3/5 use borderUnified.
  // - Focus on 5 -> ONLY Box 5 highlights; 1/2/3/4 use borderUnified.
  // - Focus on 2 -> ALL FIVE BOXES use borderUnified (global calm unified look).
  const bUnified = theme.borderUnified;
  const b1 = bUnified;
  const b2 = bUnified;
  const b3 = bUnified;
  const b4 = f4 ? theme.borderActive : bUnified;
  const b5 = f5 ? theme.borderActive : bUnified;

  const t1 = theme.titleMuted;
  const t2 = theme.titleMuted;
  const t3 = theme.titleMuted;
  const t4 = f4 ? theme.titleActive : theme.titleMuted;
  const t5 = f5 ? theme.titleActive : theme.titleMuted;

  // Box 1: Main chat (pure clean rectangle)
  const chatLines = renderChatPane(state, L.box1InnerW, L.box1InnerH, theme);
  const box1 = buildCardLines({
    width: L.leftW,
    height: L.box1H,
    title: '',
    rightMeta: '',
    lines: chatLines,
    borderFn: b1,
    marginLeft: 0,
  });

  // Box 2: Prompt input (pure clean rectangle)
  const inputLines = renderInputPane(state, L.box2InnerW, L.box2InnerH, theme);
  const box2 = buildCardLines({
    width: L.leftW,
    height: L.box2H,
    title: '',
    rightMeta: '',
    lines: inputLines,
    borderFn: b2,
    marginLeft: 0,
  });

  // Box 3: Performance card (pure clean rectangle, dedicated last content row for keybinding order)
  const metricsRow = buildMetricsRow(
    state.telemetry || { model: state.currentModelName, state: state.busy ? 'working' : 'idle', context: {}, quotas: [] },
    { tps: state.telemetry?.tps ?? null, sessionCacheRate: state.telemetry?.sessionCacheRate ?? state.telemetry?.requestCacheRate ?? null },
    L.box3InnerW,
    theme
  );
  const keyHintRow = buildCockpitKeyHint(L.box3InnerW, theme);
  const box3 = buildCardLines({
    width: L.leftW,
    height: L.box3H,
    title: '',
    rightMeta: '',
    lines: [metricsRow, keyHintRow],
    borderFn: b3,
    marginLeft: 0,
  });

  const leftCol = [
    ...box1,
    ' '.repeat(L.leftW), // 1-line gap between 1 and 2
    ...box2,
    ' '.repeat(L.leftW), // 1-line gap between 2 and 3
    ...box3,
  ];

  // Box 4: Multifunction 1 ([目录][2][3][4])
  const tabs4 = formatCompactTabs(AREA4_TABS, state.area4Tab, f4, theme);
  let body4;
  if (state.showHelp) {
    body4 = [
      theme.titleActive('快捷键速查'),
      `${theme.keycap('Tab')} 循环 2→4→5→2`,
      `${theme.keycap('[/] h/l')} 切换标签页`,
      `${theme.keycap('j/k ↑↓')} 移动光标`,
      `${theme.keycap('c')} 切目录(1重载/2加区/3浏览)`,
      `${theme.keycap('i')} 插入 @path 到 2 区`,
      `${theme.keycap('b/a//')} 收藏 / 隐文件 / 过滤`,
      `${theme.keycap('t')} 切主题(全5框同步)`,
      `${theme.keycap('Esc')} 返 2 区并统一边框`,
      `${theme.keycap('/model /mode /theme')}`,
    ];
  } else if (state.area4Tab === 0) body4 = renderFilesPane(childState, L.box4InnerW, L.box4InnerH, theme);
  else if (state.area4Tab === 1) body4 = renderGitPane(childState, L.box4InnerW, L.box4InnerH, theme);
  else if (state.area4Tab === 2) body4 = renderBookmarksPane(childState, L.box4InnerW, L.box4InnerH, theme);
  else body4 = renderScriptsPane(childState, L.box4InnerW, L.box4InnerH, theme);

  if (state.cdPrompt) {
    const promptLine = `${theme.warn('cd:')} ${theme.keycap('[1]')}重载 ${theme.keycap('[2]')}加区 ${theme.keycap('[3]')}浏览 ${theme.muted('Esc')}`;
    const trimmed = body4.slice(0, Math.max(0, L.box4InnerH - 1));
    while (trimmed.length < Math.max(0, L.box4InnerH - 1)) trimmed.push('');
    trimmed.push(truncateWidth(promptLine, L.box4InnerW));
    body4 = trimmed;
  } else if (state.filterMode) {
    const filterLine = `${theme.accent('过滤 /')}${theme.text(state.filterInput + '▏')}`;
    const trimmed = body4.slice(0, Math.max(0, L.box4InnerH - 1));
    while (trimmed.length < Math.max(0, L.box4InnerH - 1)) trimmed.push('');
    trimmed.push(truncateWidth(filterLine, L.box4InnerW));
    body4 = trimmed;
  }

  const box4 = buildCardLines({
    width: L.rightW,
    height: L.box4H,
    title: tabs4,
    rightMeta: f4 ? '●' : '',
    lines: body4,
    borderFn: b4,
    titleFn: s => s,
    marginLeft: 0,
  });

  // Box 5: Multifunction 2 ([1][2][蜂群][4])
  const tabs5 = formatCompactTabs(AREA5_TABS, state.area5Tab, f5, theme, Boolean(state.swarm?.active));
  let body5;
  if (state.area5Tab === 0) body5 = renderSessionPane(childState, L.box5InnerW, L.box5InnerH, theme);
  else if (state.area5Tab === 1) body5 = renderStepsPane(childState, L.box5InnerW, L.box5InnerH, theme);
  else if (state.area5Tab === 2) body5 = renderSwarmPane(childState, L.box5InnerW, L.box5InnerH, theme);
  else body5 = renderHistoryPane(childState, L.box5InnerW, L.box5InnerH, theme);

  const box5 = buildCardLines({
    width: L.rightW,
    height: L.box5H,
    title: tabs5,
    rightMeta: f5 ? '●' : '',
    lines: body5,
    borderFn: b5,
    titleFn: s => s,
    marginLeft: 0,
  });

  const rightCol = [
    ...box4,
    ' '.repeat(L.rightW), // 1-line gap between 4 and 5
    ...box5,
  ];

  const gap = ' '.repeat(L.hGap);
  const out = [];
  for (let i = 0; i < Math.max(leftCol.length, rightCol.length); i++) {
    out.push((leftCol[i] ?? ' '.repeat(L.leftW)) + gap + (rightCol[i] ?? ' '.repeat(L.rightW)));
  }
  return out;
}

export async function runCockpitCli(opts = {}, env = process.env) {
  const {
    cwd: initialCwd = process.cwd(),
    demo = false,
    snapshot = false,
    noColor = false,
    width: snapWidth = null,
    height: snapHeight = null,
    focusArea = 2,
  } = opts;

  const cfg = loadConfig(env);
  const appDataDir = getAppDataDir(env);
  let themeName = cfg.theme;
  const useColor = colorAllowed(env, noColor);

  const state = demo
    ? makeDemoCockpitState(resolve(initialCwd))
    : {
        focusArea: [2, 4, 5].includes(focusArea) ? focusArea : 2,
        area4Tab: 0,
        area5Tab: 0,
        cursor: 0,
        cursor5: 0,
        scroll: 0,
        chatScroll: 0,
        inputText: '',
        inputCursor: 0,
        inputHistory: [],
        historyIdx: -1,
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
        sessionId: null,
        currentModelId: null,
        currentModelName: 'connecting…',
        currentModeId: 'default',
        availableModels: [],
        availableModes: [],
        additionalDirectories: [],
        connectionStatus: '正在连接官方 agy acp --stdio …',
        messages: [],
        telemetry: {
          model: 'agy',
          state: 'initializing',
          context: { usedPercentage: null, capacity: null },
          requestCacheRate: null,
          sessionCacheRate: null,
          tps: null,
          quotas: [],
        },
        activity: {
          state: 'idle',
          activeTool: null,
          recentTools: [],
          touchedFiles: [],
          steps: [],
          timeline: [],
        },
        steps: { steps: [], doneCount: 0, totalCount: 0, timeline: [] },
        swarm: { active: false, members: [], recentPosts: [] },
        history: [],
        tree: new FileTreeStore(resolve(initialCwd)),
        git: readGitInfo(resolve(initialCwd)),
        bookmarks: loadBookmarks(env),
        scripts: discoverScripts(resolve(initialCwd)),
      };

  if (snapshot) {
    if (!demo) {
      state.history = await readConversationHistory(appDataDir, 20);
      state.swarm = readSwarmState(appDataDir, state.sessionId);
    }
    const cols = Number(snapWidth) || process.stdout.columns || 116;
    const rows = Number(snapHeight) || process.stdout.rows || 30;
    const theme = getTheme(themeName, useColor);
    process.stdout.write(renderCockpitFrame(state, cols, rows, theme).join('\n') + '\n');
    return;
  }

  let toastTimer = null;
  let turnStartAt = 0;
  let turnChars = 0;
  let acp = null;
  const screen = new ScreenBuffer(process.stdout);

  const draw = () => {
    const theme = getTheme(themeName, useColor);
    const cols = process.stdout.columns || 116;
    const rows = process.stdout.rows || 30;
    screen.render(renderCockpitFrame(state, cols, rows, theme));
  };

  const showToast = msg => {
    state.toast = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { state.toast = ''; draw(); }, 2600);
    draw();
  };

  const pushSystem = text => {
    state.messages.push({ role: 'system', text });
    state.chatScroll = 0;
    draw();
  };

  const refreshUsage = async () => {
    if (demo) return;
    const quotas = await fetchAgyUsage();
    if (quotas.length > 0) {
      state.telemetry.quotas = quotas;
      draw();
    }
  };

  const refreshSideData = async () => {
    if (demo) return;
    state.bookmarks = loadBookmarks(env);
    state.swarm = readSwarmState(appDataDir, state.sessionId);
    if (state.steps.totalCount === 0 && state.sessionId) {
      state.steps = readStepsState({ activity: state.activity, appDataDir, convId: state.sessionId });
    }
    state.history = await readConversationHistory(appDataDir, 30);
    state.git = readGitInfo(state.tree.rootDir);
    state.scripts = discoverScripts(state.tree.rootDir);
    draw();
  };

  const applySessionResult = (res, newCwd) => {
    if (res?.sessionId) state.sessionId = res.sessionId;
    if (newCwd) state.tree.setRoot(newCwd);
    if (res?.models?.availableModels) state.availableModels = res.models.availableModels;
    if (res?.models?.currentModelId) {
      state.currentModelId = res.models.currentModelId;
      const found = state.availableModels.find(m => m.modelId === state.currentModelId);
      state.currentModelName = found?.name || state.currentModelId;
      state.telemetry.model = state.currentModelName;
    }
    if (res?.modes?.availableModes) state.availableModes = res.modes.availableModes;
    if (res?.modes?.currentModeId) state.currentModeId = res.modes.currentModeId;
    state.telemetry.state = 'idle';
    state.connectionStatus = '';
    draw();
  };

  const connectAcp = async () => {
    if (demo) return;
    acp = new AcpClient({ cwd: state.tree.rootDir });

    acp.on('message_chunk', ({ text }) => {
      turnChars += text.length;
      const elapsedSec = Math.max(0.2, (Date.now() - turnStartAt) / 1000);
      state.telemetry.tps = Number(((turnChars / 3.5) / elapsedSec).toFixed(1));
      const last = state.messages[state.messages.length - 1];
      if (last && last.role === 'assistant' && last.streaming) {
        last.text += text;
      } else {
        state.messages.push({ role: 'assistant', text, streaming: true });
      }
      state.chatScroll = 0;
      draw();
    });

    acp.on('plan', ({ steps }) => {
      state.activity.steps = steps;
      state.steps = {
        steps,
        doneCount: steps.filter(s => s.status === 'done').length,
        totalCount: steps.length,
        timeline: state.steps.timeline,
      };
      draw();
    });

    acp.on('tool_event', ({ tool }) => {
      if (tool.status === 'running') {
        state.activity.state = 'tool_use';
        state.activity.activeTool = tool;
        state.telemetry.state = 'tool_use';
      } else {
        state.activity.activeTool = null;
        state.activity.state = 'working';
        state.telemetry.state = 'working';
      }
      if (tool.filePath) {
        state.activity.touchedFiles = [tool.filePath, ...state.activity.touchedFiles.filter(f => f !== tool.filePath)].slice(0, 40);
      }
      const idx = tool.id ? state.activity.recentTools.findLastIndex(t => t.id === tool.id) : -1;
      if (idx >= 0) state.activity.recentTools[idx] = { ...state.activity.recentTools[idx], ...tool };
      else state.activity.recentTools.push(tool);
      if (state.activity.recentTools.length > 30) state.activity.recentTools = state.activity.recentTools.slice(-30);

      if (tool.status !== 'running') {
        state.activity.timeline.push({ name: tool.name, summary: tool.summary, status: tool.status });
        if (state.activity.timeline.length > 40) state.activity.timeline = state.activity.timeline.slice(-40);
        state.steps.timeline = [...state.activity.timeline].reverse().slice(0, 20);
      }
      draw();
    });

    acp.on('usage', ({ usage }) => {
      if (usage.usedPercentage !== null) state.telemetry.context.usedPercentage = usage.usedPercentage;
      if (usage.size !== null) state.telemetry.context.capacity = usage.size;
      if (usage.inputTokens !== null && usage.cacheReadTokens !== null) {
        const total = usage.inputTokens + usage.cacheReadTokens + (usage.cacheCreationTokens || 0);
        if (total > 0) {
          const hit = (usage.cacheReadTokens / total) * 100;
          state.telemetry.requestCacheRate = hit;
          state.telemetry.sessionCacheRate = hit;
        }
      }
      draw();
    });

    acp.on('mode_change', ({ modeId }) => {
      if (modeId) state.currentModeId = modeId;
      draw();
    });

    acp.on('permission_request', ({ id, params }) => {
      state.pendingPermission = { id, params };
      state.focusArea = 2;
      draw();
    });

    acp.on('exit', () => {
      state.telemetry.state = 'idle';
      state.busy = false;
      state.connectionStatus = 'ACP 连接已断开';
      draw();
    });

    try {
      await acp.initialize();
      const res = await acp.newSession({ cwd: state.tree.rootDir });
      applySessionResult(res, state.tree.rootDir);
      void refreshUsage();
      void refreshSideData();
    } catch (err) {
      state.connectionStatus = `连接失败: ${err.message}`;
      pushSystem(`无法启动 agy acp: ${err.message}`);
    }
  };

  const cleanupAndExit = () => {
    clearInterval(usageTimer);
    clearInterval(sideTimer);
    if (toastTimer) clearTimeout(toastTimer);
    try { acp?.close(); } catch {}
    try { process.stdin.setRawMode(false); } catch {}
    process.stdin.pause();
    screen.leave();
    process.exit(0);
  };

  const handleSlashCommand = async raw => {
    const [cmd, ...rest] = raw.trim().split(/\s+/);
    const arg = rest.join(' ').trim();

    if (cmd === '/exit' || cmd === '/quit') {
      cleanupAndExit();
      return true;
    }
    if (cmd === '/clear') {
      state.messages = [];
      state.chatScroll = 0;
      draw();
      return true;
    }
    if (cmd === '/help') {
      pushSystem('命令: /model [id|序号] · /mode [id] · /theme [name] · /clear · /exit\n按键: Tab 切 2→4→5 · Esc 返 2 统一边框 · PgUp/PgDn 滚对话 · Ctrl+X 取消');
      return true;
    }
    if (cmd === '/theme') {
      if (!arg) {
        themeName = nextTheme(themeName);
      } else if (isValidTheme(arg)) {
        themeName = arg;
      } else {
        pushSystem(`可选主题: ${themeNames.join(', ')}`);
        return true;
      }
      saveConfig({ theme: themeName }, env);
      showToast(`主题: ${getTheme(themeName, false).label}`);
      return true;
    }
    if (cmd === '/model') {
      if (!arg) {
        const list = state.availableModels.map((m, i) => `${i + 1}. ${m.modelId} (${m.name})${m.modelId === state.currentModelId ? ' *' : ''}`).join('\n');
        pushSystem(list || '当前无可选模型列表');
        return true;
      }
      const byIdx = /^\d+$/.test(arg) ? state.availableModels[Number(arg) - 1] : null;
      const target = byIdx || state.availableModels.find(m => m.modelId === arg || m.name.toLowerCase().includes(arg.toLowerCase()));
      const modelId = target?.modelId || arg;
      if (acp && state.sessionId) {
        try {
          await acp.setModel(state.sessionId, modelId);
          state.currentModelId = modelId;
          state.currentModelName = target?.name || modelId;
          state.telemetry.model = state.currentModelName;
          showToast(`模型: ${state.currentModelName}`);
        } catch (err) {
          pushSystem(`切换模型失败: ${err.message}`);
        }
      }
      return true;
    }
    if (cmd === '/mode') {
      if (!arg) {
        const list = state.availableModes.map(m => `${m.id} (${m.name})${m.id === state.currentModeId ? ' *' : ''}`).join('\n');
        pushSystem(list || '可选模式: default, accept-edits, auto, plan');
        return true;
      }
      if (acp && state.sessionId) {
        try {
          await acp.setMode(state.sessionId, arg);
          state.currentModeId = arg;
          showToast(`模式: ${arg}`);
        } catch (err) {
          pushSystem(`切换模式失败: ${err.message}`);
        }
      }
      return true;
    }
    return false;
  };

  const submitPrompt = async () => {
    const text = state.inputText.trim();
    if (!text) return;
    state.inputText = '';
    state.inputCursor = 0;
    state.inputHistory.push(text);
    state.historyIdx = -1;

    if (text.startsWith('/')) {
      const handled = await handleSlashCommand(text);
      if (handled) return;
    }

    state.messages.push({ role: 'user', text });
    state.chatScroll = 0;

    if (demo) {
      state.messages.push({ role: 'assistant', text: `（演示模式）已收到：${text}\n按 Tab 可体验 2 → 4 → 5 循环高亮。` });
      draw();
      return;
    }

    if (!acp || !state.sessionId) {
      pushSystem('尚未连接到 agy acp 会话');
      return;
    }

    state.busy = true;
    state.telemetry.state = 'thinking';
    turnStartAt = Date.now();
    turnChars = 0;
    draw();

    try {
      await acp.prompt(state.sessionId, text);
    } catch (err) {
      pushSystem(`执行中断: ${err.message}`);
    } finally {
      const last = state.messages[state.messages.length - 1];
      if (last && last.role === 'assistant') last.streaming = false;
      state.busy = false;
      state.telemetry.state = 'idle';
      state.activity.activeTool = null;
      draw();
      void refreshUsage();
      void refreshSideData();
    }
  };

  const selectedDirForCd = () => {
    if (state.area4Tab === 0) {
      const row = state.tree.rows[state.cursor];
      if (!row) return state.tree.rootDir;
      return row.isDir ? row.path : state.tree.rootDir;
    }
    if (state.area4Tab === 2) return state.bookmarks[state.cursor]?.path || null;
    return null;
  };

  const handleEvent = async ev => {
    if (ev.type !== 'key') return;
    const k = ev.name === 'ctrl_g' && state.focusArea === 4 ? 'c' : ev.name;

    if (k === 'ctrl_c') { cleanupAndExit(); return; }
    if (k === 'ctrl_x' && state.busy) {
      acp?.cancel(state.sessionId);
      showToast('已请求取消');
      return;
    }

    // Inline permission approval takes priority in Box 2
    if (state.pendingPermission) {
      const req = state.pendingPermission;
      const optsList = Array.isArray(req.params?.options) && req.params.options.length > 0
        ? req.params.options.slice(0, 3)
        : [{ optionId: 'allow' }, { optionId: 'reject' }];
      if (k === 'esc') {
        acp?.respondPermission(req.id, null);
        state.pendingPermission = null;
        draw();
      } else if (['1', '2', '3'].includes(k)) {
        const chosen = optsList[Number(k) - 1];
        if (chosen) {
          acp?.respondPermission(req.id, chosen.optionId);
          state.pendingPermission = null;
          draw();
        }
      }
      return;
    }

    // Global Tab cycling: 2 -> 4 -> 5 -> 2 (Shift+Tab reverses)
    if (k === 'tab' && !state.filterMode && !state.cdPrompt) {
      state.focusArea = state.focusArea === 2 ? 4 : state.focusArea === 4 ? 5 : 2;
      draw();
      return;
    }
    if (k === 'shift_tab' && !state.filterMode && !state.cdPrompt) {
      state.focusArea = state.focusArea === 2 ? 5 : state.focusArea === 5 ? 4 : 2;
      draw();
      return;
    }

    if (k === 'page_up') { state.chatScroll = (state.chatScroll || 0) + 6; draw(); return; }
    if (k === 'page_down') { state.chatScroll = Math.max(0, (state.chatScroll || 0) - 6); draw(); return; }

    // ─── Box 2 (Input) editing mode ───────────────────────────────────────────
    if (state.focusArea === 2) {
      const chars = clusters(state.inputText);
      const pos = Math.max(0, Math.min(state.inputCursor, chars.length));
      if (k === 'enter') {
        await submitPrompt();
      } else if (k === 'backspace') {
        if (pos > 0) {
          chars.splice(pos - 1, 1);
          state.inputText = chars.join('');
          state.inputCursor = pos - 1;
        }
      } else if (k === 'delete') {
        if (pos < chars.length) {
          chars.splice(pos, 1);
          state.inputText = chars.join('');
        }
      } else if (k === 'left') {
        state.inputCursor = Math.max(0, pos - 1);
      } else if (k === 'right') {
        state.inputCursor = Math.min(chars.length, pos + 1);
      } else if (k === 'home' || k === 'ctrl_a') {
        state.inputCursor = 0;
      } else if (k === 'end' || k === 'ctrl_e') {
        state.inputCursor = chars.length;
      } else if (k === 'ctrl_u') {
        state.inputText = '';
        state.inputCursor = 0;
      } else if (k === 'up') {
        if (state.inputHistory.length > 0) {
          if (state.historyIdx === -1) state.historyIdx = state.inputHistory.length - 1;
          else state.historyIdx = Math.max(0, state.historyIdx - 1);
          state.inputText = state.inputHistory[state.historyIdx];
          state.inputCursor = clusters(state.inputText).length;
        }
      } else if (k === 'down') {
        if (state.historyIdx !== -1) {
          state.historyIdx += 1;
          if (state.historyIdx >= state.inputHistory.length) {
            state.historyIdx = -1;
            state.inputText = '';
          } else {
            state.inputText = state.inputHistory[state.historyIdx];
          }
          state.inputCursor = clusters(state.inputText).length;
        }
      } else if (k.length >= 1 && k !== 'esc' && !k.startsWith('ctrl_')) {
        chars.splice(pos, 0, k);
        state.inputText = chars.join('');
        state.inputCursor = pos + 1;
      }
      draw();
      return;
    }

    // ─── Box 4 & Box 5 navigation mode ────────────────────────────────────────
    if (state.filterMode) {
      if (k === 'esc') { state.filterMode = false; state.filterInput = ''; state.tree.setFilter(''); }
      else if (k === 'enter') { state.filterMode = false; }
      else if (k === 'backspace') { state.filterInput = state.filterInput.slice(0, -1); state.tree.setFilter(state.filterInput); state.cursor = 0; }
      else if (k.length === 1) { state.filterInput += k; state.tree.setFilter(state.filterInput); state.cursor = 0; }
      draw();
      return;
    }

    if (state.cdPrompt) {
      const target = state.cdPrompt;
      state.cdPrompt = null;
      if (k === '1') {
        state.tree.setRoot(target);
        state.cursor = 0;
        if (acp && !demo) {
          try {
            const res = await acp.newSession({ cwd: target });
            state.additionalDirectories = [];
            applySessionResult(res, target);
            pushSystem(`已重载会话到目录: ${target}`);
          } catch (err) {
            pushSystem(`切换目录失败: ${err.message}`);
          }
        } else {
          showToast('已重载到新目录');
        }
        await refreshSideData();
      } else if (k === '2') {
        if (!state.additionalDirectories.includes(target)) state.additionalDirectories.push(target);
        if (acp && !demo) {
          try {
            const res = await acp.newSession({ cwd: state.tree.rootDir, additionalDirectories: state.additionalDirectories });
            applySessionResult(res, state.tree.rootDir);
            pushSystem(`已附加工作区: ${target}`);
          } catch (err) {
            pushSystem(`附加工作区失败: ${err.message}`);
          }
        } else {
          showToast('已附加工作区');
        }
      } else if (k === '3') {
        state.tree.setRoot(target);
        state.cursor = 0;
        await refreshSideData();
        showToast('已切浏览目录');
      }
      draw();
      return;
    }

    if (state.showHelp) {
      if (k === '?' || k === 'esc' || k === 'q') state.showHelp = false;
      draw();
      return;
    }
    if (state.scriptOutput && k === 'esc') { state.scriptOutput = null; draw(); return; }
    if (state.gitDiffText && k === 'esc') { state.gitDiffText = ''; draw(); return; }

    if (k === 'esc' || k === '2') { state.focusArea = 2; draw(); return; }
    if (k === '4') { state.focusArea = 4; draw(); return; }
    if (k === '5') { state.focusArea = 5; draw(); return; }
    if (k === '?') { state.showHelp = true; draw(); return; }
    if (k === 'q') { cleanupAndExit(); return; }
    if (k === 't') {
      themeName = nextTheme(themeName);
      saveConfig({ theme: themeName }, env);
      showToast(`主题: ${getTheme(themeName, false).label}`);
      return;
    }
    if (k === '[' || k === 'h' || k === 'left') {
      if (state.focusArea === 4) { state.area4Tab = (state.area4Tab + 3) % 4; state.cursor = 0; state.scroll = 0; }
      else { state.area5Tab = (state.area5Tab + 3) % 4; state.cursor5 = 0; }
      draw();
      return;
    }
    if (k === ']' || k === 'l' || k === 'right') {
      if (state.focusArea === 4) { state.area4Tab = (state.area4Tab + 1) % 4; state.cursor = 0; state.scroll = 0; }
      else { state.area5Tab = (state.area5Tab + 1) % 4; state.cursor5 = 0; }
      draw();
      return;
    }
    if (k === 'r') {
      state.tree.refresh();
      await refreshSideData();
      showToast('已刷新');
      return;
    }

    const L = computeCockpitLayout(process.stdout.columns || 116, process.stdout.rows || 30);
    if (k === 'j' || k === 'down') {
      if (state.focusArea === 4) {
        const len = state.area4Tab === 0 ? state.tree.rows.length
          : state.area4Tab === 1 ? (state.gitShowBranches ? state.git.branches.length : state.git.files.length)
            : state.area4Tab === 2 ? state.bookmarks.length : state.scripts.length;
        if (len > 0) state.cursor = Math.min(len - 1, state.cursor + 1);
        const bodyH = Math.max(1, L.box4InnerH - 1);
        if (state.cursor >= state.scroll + bodyH) state.scroll = state.cursor - bodyH + 1;
      } else if (state.area5Tab === 3 && state.history.length > 0) {
        state.cursor5 = Math.min(state.history.length - 1, state.cursor5 + 1);
      }
      draw();
      return;
    }
    if (k === 'k' || k === 'up') {
      if (state.focusArea === 4) {
        state.cursor = Math.max(0, state.cursor - 1);
        if (state.cursor < state.scroll) state.scroll = state.cursor;
      } else if (state.area5Tab === 3) {
        state.cursor5 = Math.max(0, state.cursor5 - 1);
      }
      draw();
      return;
    }

    if (state.focusArea === 4) {
      if (state.area4Tab === 0) {
        if (k === 'a') { state.tree.toggleHidden(); state.cursor = 0; draw(); return; }
        if (k === '/') { state.filterMode = true; state.filterInput = state.tree.filter; draw(); return; }
        if (k === 'b') {
          const target = selectedDirForCd() || state.tree.rootDir;
          const res = toggleBookmark(target, null, env);
          state.bookmarks = res.list;
          showToast(res.added ? '已收藏' : '已取消收藏');
          return;
        }
        if (k === 'i') {
          const row = state.tree.rows[state.cursor];
          if (row && !row.isParent) {
            state.inputText = (state.inputText ? state.inputText + ' ' : '') + `@${row.path} `;
            state.inputCursor = clusters(state.inputText).length;
            state.focusArea = 2;
            showToast('已插入 @path 到 2 区');
          }
          return;
        }
        if (k === 'c') {
          const target = selectedDirForCd();
          if (target) state.cdPrompt = target;
          draw();
          return;
        }
        if (k === 'enter') {
          const row = state.tree.rows[state.cursor];
          if (!row) return;
          if (row.isParent) { state.tree.setRoot(row.path); state.cursor = 0; state.scroll = 0; await refreshSideData(); }
          else if (row.isDir) { state.tree.toggleExpand(row.path); }
          else {
            state.inputText = (state.inputText ? state.inputText + ' ' : '') + `@${row.path} `;
            state.inputCursor = clusters(state.inputText).length;
            state.focusArea = 2;
            showToast('已插入 @path 到 2 区');
          }
          draw();
          return;
        }
      } else if (state.area4Tab === 1) {
        if (k === 's') { state.gitShowBranches = !state.gitShowBranches; state.cursor = 0; draw(); return; }
        if (k === 'enter') {
          if (state.gitShowBranches) {
            const b = state.git.branches[state.cursor];
            if (b) {
              const res = checkoutBranch(state.tree.rootDir, b.name);
              showToast(res.ok ? `已切到 ${b.name}` : res.error);
              state.gitShowBranches = false;
              state.git = readGitInfo(state.tree.rootDir);
            }
          } else {
            const f = state.git.files[state.cursor];
            if (f) state.gitDiffText = readFileDiffSummary(state.tree.rootDir, f.path);
          }
          draw();
          return;
        }
      } else if (state.area4Tab === 2) {
        if (k === 'd') {
          const b = state.bookmarks[state.cursor];
          if (b) { state.bookmarks = removeBookmark(b.path, env); state.cursor = Math.max(0, state.cursor - 1); showToast('已删除书签'); }
          return;
        }
        if (k === 'enter' || k === 'c') {
          const target = selectedDirForCd();
          if (target) state.cdPrompt = target;
          draw();
          return;
        }
      } else if (state.area4Tab === 3 && k === 'enter') {
        const s = state.scripts[state.cursor];
        if (s) runScriptInline(state, s, draw);
      }
    }

    if (state.focusArea === 5 && state.area5Tab === 3 && k === 'enter') {
      const h = state.history[state.cursor5];
      if (h && acp && !demo) {
        try {
          const targetCwd = h.workspacePath && existsSync(h.workspacePath) ? h.workspacePath : state.tree.rootDir;
          const res = await acp.resumeSession({ sessionId: h.id, cwd: targetCwd });
          applySessionResult(res, targetCwd);
          state.focusArea = 2;
          pushSystem(`已恢复历史会话: ${h.title}`);
        } catch (err) {
          pushSystem(`恢复会话失败: ${err.message}`);
        }
      } else if (h) {
        showToast(`恢复: ${truncateWidth(h.title, 16)}`);
      }
    }
  };

  process.on('SIGINT', cleanupAndExit);
  process.on('SIGTERM', cleanupAndExit);
  process.stdout.on('resize', draw);

  screen.enter();
  draw();
  void connectAcp();
  void refreshSideData();

  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('data', chunk => {
    for (const ev of parseInputChunk(chunk)) {
      void handleEvent(ev);
    }
  });

  const usageTimer = setInterval(() => { void refreshUsage(); }, 60_000);
  const sideTimer = setInterval(() => { void refreshSideData(); }, 5000);
}
