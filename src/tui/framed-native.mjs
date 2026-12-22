import { StringDecoder } from 'node:string_decoder';
import { randomUUID } from 'node:crypto';
import { existsSync, statSync, watch } from 'node:fs';
import { join, resolve } from 'node:path';
import { ensureDir, getAppDataDir, getConfigDir, getRuntimeDir, readJsonSafe, writeJsonAtomic } from '../core/paths.mjs';
import { loadConfig, saveConfig } from '../core/config.mjs';
import { getTheme, colorAllowed, nextTheme } from '../core/themes.mjs';
import { truncateWidth } from '../core/text.mjs';
import { buildKeybindingHint, buildMetricsRow, buildQuotaCountdownRow } from '../statusline/index.mjs';
import { CompactionTracker } from '../data/compaction.mjs';
import { fetchAgyUsage } from '../data/usage.mjs';
import { FileTreeStore } from '../data/fs-tree.mjs';
import { readGitInfo, readFileDiffSummary, checkoutBranch } from '../data/git.mjs';
import { loadBookmarks, toggleBookmark, removeBookmark } from '../data/bookmarks.mjs';
import { discoverScripts, runScriptInline } from '../data/scripts.mjs';
import { readSwarmState } from '../data/swarm.mjs';
import { readStepsState } from '../data/steps.mjs';
import { conversationOwner, readConversationHistory } from '../data/history.mjs';
import { splitNativeAgyScreen, TmuxNativeBridge } from '../backends/tmux-frame.mjs';
import { buildCardLines, formatAddDirCommand, formatCompactTabs, ScreenBuffer } from './renderer.mjs';
import { createFramedInput } from './input.mjs';
import { renderFilesPane } from './panes/area4-files.mjs';
import { renderGitPane } from './panes/area4-git.mjs';
import { renderBookmarksPane } from './panes/area4-bookmarks.mjs';
import { renderScriptsPane } from './panes/area4-scripts.mjs';
import { renderSessionPane } from './panes/area5-session.mjs';
import { renderStepsPane } from './panes/area5-steps.mjs';
import { renderSwarmPane } from './panes/area5-swarm.mjs';
import { renderHistoryPane } from './panes/area5-history.mjs';
import { SETTINGS_ITEMS, cycleSettingValue, renderSettingsCard } from './panes/settings-modal.mjs';

const AREA4_TABS = ['目录', 'Git', '书签', '脚本'];
const AREA5_TABS = ['状态', '步骤', '蜂群', '历史'];

/**
 * The prompt grows into the chat area while the status card stays anchored.
 */
export function computeFramedLayout(cols, rows, {
  sidebarCollapsed = false,
  rightPercent = 40,
  inputContentRows = 1,
  showResetRow = true,
  showKeyHintRow = true,
} = {}) {
  const safeCols = Math.max(60, Math.floor(cols || 120));
  const safeRows = Math.max(20, Math.floor(rows || 32));
  const hGap = sidebarCollapsed ? 0 : (safeCols >= 84 ? 2 : 1);
  const rightW = sidebarCollapsed ? 0 : Math.min(safeCols - hGap - 36, Math.max(28, Math.round((safeCols - hGap) * (rightPercent / 100))));
  const leftW = sidebarCollapsed ? safeCols : Math.max(36, safeCols - rightW - hGap);

  const box3ContentRows = 1 + (showResetRow ? 1 : 0) + (showKeyHintRow ? 1 : 0);
  const box3H = box3ContentRows + 2;
  const maxInputInner = Math.max(1, safeRows - box3H - 8);
  const box2InnerH = Math.max(1, Math.min(maxInputInner, inputContentRows || 1));
  const box2H = box2InnerH + 2;
  const box1H = Math.max(6, safeRows - box2H - box3H);
  const totalH = box1H + box2H + box3H;

  // Fixed PTY dimensions per terminal resize so toggling autocomplete dropdowns never thrashes native agy
  const ptyW = Math.max(24, leftW - 4);
  const ptyH = Math.max(10, totalH - box3H - 2);

  const rightUsable = totalH - 1;
  const box4H = Math.max(6, Math.floor(rightUsable * 0.52));
  const box5H = Math.max(6, rightUsable - box4H);

  return {
    cols: safeCols,
    rows: totalH,
    sidebarCollapsed,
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
    box2InnerH,
    box3InnerW: Math.max(12, leftW - 4),
    box4InnerW: Math.max(10, rightW - 4),
    box4InnerH: Math.max(3, box4H - 2),
    box5InnerW: Math.max(10, rightW - 4),
    box5InnerH: Math.max(3, box5H - 2),
    ptyW,
    ptyH,
  };
}

function makeDemoFramedState(cwd) {
  return {
    focusArea: 2,
    sidebarCollapsed: false,
    showSettings: false,
    settingsCursor: 0,
    theme: 'tokyo-night',
    borderStyle: 'rounded',
    showResetRow: true,
    showKeyHintRow: true,
    cdMode: 'ask',
    autoSwitchSwarmTab: true,
    showHiddenFiles: false,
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
      '  ▄▀▀▄      Antigravity CLI 1.6.2',
      ' ▀▀▀▀▀▀     Orchestrator (Neon)',
      '▄▀▀  ▀▀▄    ~/projects/demo',
      '',
      '──────────────────────────────────────────────────────────────',
      '> Auto mode: edits & safe commands auto-approved (shift+tab)',
      '──────────────────────────────────────────────────────────────',
    ],
    nativeCursor: { x: 2, y: 5, visible: true },
    telemetry: {
      model: 'Orchestrator (Neon)',
      state: 'idle',
      context: { usedPercentage: 38.4, capacity: 1_048_576 },
      sessionCacheRate: 70.7,
      tps: 64.2,
      quotas: [
        { id: 'gemini-5h', remaining: 54, resetInSeconds: 9700 },
        { id: 'gemini-weekly', remaining: 25, resetInSeconds: 172800 },
      ],
    },
    activity: {
      state: 'tool_use',
      activeTool: { name: 'run_command', summary: 'npm test' },
      recentTools: [
        { name: 'edit_file', summary: 'tmux-frame.mjs', status: 'ok', durationMs: 320 },
        { name: 'write_file', summary: 'framed-native.mjs', status: 'ok', durationMs: 180 },
      ],
      touchedFiles: ['src/backends/tmux-frame.mjs', 'src/tui/framed-native.mjs'],
    },
    steps: {
      doneCount: 4,
      totalCount: 5,
      steps: [
        { title: '60/40 布局比例与静默 statusLine', status: 'done' },
        { title: 'tmux -C 控制模式零延迟桥接', status: 'done' },
        { title: '1/2 原生 agy 套独立圆角框', status: 'done' },
        { title: 'F3、F4、Ctrl+G 快捷键', status: 'done' },
        { title: '运行测试并打开新窗口', status: 'in_progress' },
      ],
      timeline: [{ stepIdx: 12, name: 'run_command', summary: 'npm test', status: 'ok' }],
    },
    swarm: {
      active: true,
      title: 'Framed Native 5-Card',
      goalLine: '60% Left / 40% Right',
      members: [
        { name: 'coordinator', role: 'coordinator', state: 'working' },
        { name: 'ui-worker', role: 'worker', state: 'waiting' },
      ],
      recentPosts: [{ seq: 1, from: 'ui-worker', text: 'All 5 cards framed cleanly' }],
    },
    history: [
      { id: 'conv-1', title: 'v0.4 60/40 五框原生套壳', workspaceName: 'agy-deck', modifiedAt: Date.now() - 120_000, steps: 24 },
      { id: 'conv-2', title: '安装预编译 tmux 3.8a', workspaceName: 'agy-deck', modifiedAt: Date.now() - 1800_000, steps: 14 },
    ],
    tree: new FileTreeStore(cwd),
    git: readGitInfo(cwd),
    bookmarks: [{ label: 'agy-deck', path: cwd }],
    scripts: discoverScripts(cwd),
  };
}

/**
 * Pure renderer producing ALL FIVE separated rounded boxes (60% Left / 40% Right)
 * around real native `agy` CLI output (Areas 1 & 2) + unified Areas 3, 4 & 5.
 */
export function renderFramedNative(state, cols, rows, theme) {
  const split = splitNativeAgyScreen(state.capturedLines || [], state.nativeCursor || { x: 0, y: 0, visible: true });
  const inputContentRows = split.overlay ? 1 : Math.max(1, split.inputLines.length);
  const showResetRow = state.showResetRow !== false;
  const showKeyHintRow = state.showKeyHintRow !== false;
  const borderStyle = state.borderStyle || 'rounded';
  const L = computeFramedLayout(cols, rows, {
    sidebarCollapsed: Boolean(state.sidebarCollapsed),
    rightPercent: state.rightPercent || 40,
    inputContentRows,
    showResetRow,
    showKeyHintRow,
  });

  const en = state.language === 'en';
  const f4 = !state.showSettings && !L.sidebarCollapsed && state.focusArea === 4;
  const f5 = !state.showSettings && !L.sidebarCollapsed && state.focusArea === 5;
  const childState = { ...state, framed: true, paneFocused: f4 || f5, activeArea: f5 ? 5 : 4 };

  // Global border unification:
  // - Focus on 4 -> ONLY Box 4 highlights; 1/2/3/5 use borderUnified.
  // - Focus on 5 -> ONLY Box 5 highlights; 1/2/3/4 use borderUnified.
  // - Focus on 2 -> ALL FIVE BOXES use borderUnified!
  const bUnified = theme.borderUnified;
  const b4 = f4 ? theme.borderActive : bUnified;
  const b5 = f5 ? theme.borderActive : bUnified;

  const modelLabel = state.telemetry?.model || 'Antigravity CLI';
  let leftTop;
  let cursorPos = { row: 1, col: 1, visible: false };

  if (state.showSettings) {
    const mergedH = L.box1H + L.box2H;
    const settingsLines = renderSettingsCard(
      { ...state, sidebarWidthPercent: state.rightPercent || 40 },
      L.box1InnerW,
      mergedH - 2,
      theme
    );
    leftTop = buildCardLines({
      width: L.leftW,
      height: mergedH,
      title: '',
      rightMeta: '',
      lines: settingsLines,
      borderFn: theme.borderActive,
      borderStyle,
      marginLeft: 0,
    });
  } else if (split.overlay) {
    const mergedH = L.box1H + L.box2H;
    const mergedInnerH = mergedH - 2;
    const visible = split.fullLines.slice(0, mergedInnerH);
    leftTop = buildCardLines({
      width: L.leftW,
      height: mergedH,
      title: '',
      rightMeta: '',
      lines: visible,
      borderFn: bUnified,
      borderStyle,
      marginLeft: 0,
    });
    if (state.focusArea === 2 && split.cursor.visible) {
      cursorPos = {
        row: 2 + Math.max(0, Math.min(mergedInnerH - 1, split.cursor.y)),
        col: 3 + Math.max(0, Math.min(L.box1InnerW - 1, split.cursor.x)),
        visible: true,
      };
    }
  } else {
    const chatSlice = split.chatLines.slice(-L.box1InnerH);
    const box1 = buildCardLines({
      width: L.leftW,
      height: L.box1H,
      title: '',
      rightMeta: '',
      lines: chatSlice,
      borderFn: bUnified,
      borderStyle,
      marginLeft: 0,
    });

    const inputStart = split.cursor.area === 2 ? Math.max(0, split.cursor.y + 1 - L.box2InnerH) : 0;
    const inputSlice = split.inputLines.slice(inputStart, inputStart + L.box2InnerH);
    const box2 = buildCardLines({
      width: L.leftW,
      height: L.box2H,
      title: '',
      rightMeta: '',
      lines: inputSlice,
      borderFn: bUnified,
      borderStyle,
      marginLeft: 0,
    });

    leftTop = [...box1, ...box2];

    if (state.focusArea === 2 && split.cursor.visible) {
      if (split.cursor.area === 1) {
        const offset = Math.max(0, split.chatLines.length - L.box1InnerH);
        const mappedY = split.cursor.y - offset;
        cursorPos = {
          row: 2 + Math.max(0, Math.min(L.box1InnerH - 1, mappedY)),
          col: 3 + Math.max(0, Math.min(L.box1InnerW - 1, split.cursor.x)),
          visible: true,
        };
      } else {
        const box2StartRow = L.box1H + 1; // 1-indexed screen row of box2 top border
        cursorPos = {
          row: box2StartRow + 1 + Math.max(0, Math.min(L.box2InnerH - 1, split.cursor.y - inputStart)),
          col: 3 + Math.max(0, Math.min(L.box2InnerW - 1, split.cursor.x)),
          visible: true,
        };
      }
    }
  }

  // Box 3: Metrics + dedicated reset countdown row + clear Chinese hints (no theme mention)
  const metricsRow = buildMetricsRow(
    state.telemetry || { model: modelLabel, state: 'idle', context: {}, quotas: [] },
    { tps: state.telemetry?.tps ?? null, sessionCacheRate: state.telemetry?.sessionCacheRate ?? state.telemetry?.requestCacheRate ?? null },
    L.box3InnerW,
    theme,
    Date.now(),
    { includeQuotas: !showResetRow, language: state.language }
  );
  const box3Lines = [metricsRow];
  if (showResetRow) {
    box3Lines.push(buildQuotaCountdownRow(state.telemetry || { model: modelLabel, quotas: [] }, L.box3InnerW, theme, Date.now(), state.language));
  }
  if (showKeyHintRow) {
    box3Lines.push(buildKeybindingHint('framed', L.box3InnerW, theme, state.language));
  }
  const box3 = buildCardLines({
    width: L.leftW,
    height: L.box3H,
    title: '',
    rightMeta: '',
    lines: box3Lines,
    borderFn: bUnified,
    borderStyle,
    marginLeft: 0,
  });

  const leftCol = [...leftTop, ...box3];

  if (L.sidebarCollapsed) {
    return { lines: leftCol, cursorPos, layout: L };
  }

  // Box 4: Multifunction 1 ([目录][2][3][4])
  const paneHeight = L.box4InnerH - (state.cdPrompt || state.filterMode || (state.toast && !state.showSettings) ? 1 : 0);
  const tabs4 = formatCompactTabs(en ? ['Files', 'Git', 'Bookmarks', 'Scripts'] : AREA4_TABS, state.area4Tab, f4, theme);
  let body4;
  if (state.showHelp) {
    body4 = [
      theme.titleActive(en ? 'Shortcuts' : '快捷键'),
      theme.keycap('F3') + '  1/2 → 4 → 5 → 1/2',
      theme.keycap('←→') + (en ? ' Tabs' : ' 切换标签页'),
      theme.keycap('↑↓') + (en ? ' Move' : ' 移动光标'),
      theme.keycap('Ctrl+G') + (en ? ' Dir' : ' 目录'),
      theme.keycap('Shift+←→') + (en ? ' Fold / expand' : ' 收起 / 展开'),
      theme.keycap('Alt+i') + (en ? ' Insert @path' : ' 插入 @path'),
      theme.keycap('Alt+/') + (en ? ' Filter' : ' 过滤目录'),
      theme.keycap('Esc') + (en ? ' Chat' : ' 返回对话'),
    ];
  } else if (state.area4Tab === 0) body4 = renderFilesPane(childState, L.box4InnerW, paneHeight, theme);
  else if (state.area4Tab === 1) body4 = renderGitPane(childState, L.box4InnerW, paneHeight, theme);
  else if (state.area4Tab === 2) body4 = renderBookmarksPane(childState, L.box4InnerW, paneHeight, theme);
  else body4 = renderScriptsPane(childState, L.box4InnerW, paneHeight, theme);

  if (state.cdPrompt) {
    const promptLine = en ? '[1]New [2]Add [3]Browse' : '[1]新建 [2]添加 [3]浏览';
    const trimmed = body4.slice(0, Math.max(0, L.box4InnerH - 1));
    while (trimmed.length < Math.max(0, L.box4InnerH - 1)) trimmed.push('');
    trimmed.push(truncateWidth(promptLine, L.box4InnerW));
    body4 = trimmed;
  } else if (state.filterMode) {
    const filterLine = `${theme.accent(en ? 'Filter /' : '过滤 /')}${theme.text(state.filterInput + '▏')}`;
    const trimmed = body4.slice(0, Math.max(0, L.box4InnerH - 1));
    while (trimmed.length < Math.max(0, L.box4InnerH - 1)) trimmed.push('');
    trimmed.push(truncateWidth(filterLine, L.box4InnerW));
    body4 = trimmed;
  }

  if (state.toast && !state.cdPrompt && !state.filterMode && !state.showSettings) {
    body4 = body4.slice(0, L.box4InnerH - 1);
    body4.push(theme.accent(truncateWidth(state.toast, L.box4InnerW)));
  }

  const box4 = buildCardLines({
    width: L.rightW,
    height: L.box4H,
    title: tabs4,
    rightMeta: f4 ? '●' : '',
    lines: body4,
    borderFn: b4,
    titleFn: s => s,
    borderStyle,
    marginLeft: 0,
  });

  // Box 5: Multifunction 2 ([1][2][蜂群][4])
  const tabs5 = formatCompactTabs(en ? ['Status', 'Steps', 'Swarm', 'History'] : AREA5_TABS, state.area5Tab, f5, theme, Boolean(state.swarm?.active));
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
    borderStyle,
    marginLeft: 0,
  });

  const rightCol = [...box4, ' '.repeat(L.rightW), ...box5];
  const gap = ' '.repeat(L.hGap);
  const out = [];
  for (let i = 0; i < Math.max(leftCol.length, rightCol.length); i++) {
    out.push((leftCol[i] ?? ' '.repeat(L.leftW)) + gap + (rightCol[i] ?? ' '.repeat(L.rightW)));
  }

  return { lines: out, cursorPos, layout: L };
}

export function nativeWheel(event, layout) {
  if (event.x < 1 || event.y < 1 || event.x > layout.leftW || event.y > layout.box1H) return null;
  const x = Math.max(1, Math.min(layout.ptyW, event.x - 2));
  const y = Math.max(1, Math.min(layout.ptyH, event.y - 1));
  return Buffer.from('\x1b[<' + event.button + ';' + x + ';' + y + 'M');
}

export async function runFramedNativeCli(opts = {}, env = process.env) {
  const {
    binPath,
    sessionId = randomUUID().slice(0, 8),
    cwd: initialCwd = process.cwd(),
    agyArgs = [],
    demo = false,
    snapshot = false,
    noColor = false,
    width: snapWidth = null,
    height: snapHeight = null,
    focusArea = 2,
  } = opts;

  const cfg = loadConfig(env);
  const appDataDir = getAppDataDir(env);
  const configDir = getConfigDir(env);
  const runtimeDir = getRuntimeDir(sessionId, env);
  if (!demo && !snapshot) ensureDir(runtimeDir);
  let themeName = cfg.theme;
  const useColor = colorAllowed(env, noColor);

  const state = demo
    ? { ...makeDemoFramedState(resolve(initialCwd)), focusArea: [2, 4, 5].includes(focusArea) ? focusArea : 2, rightPercent: cfg.sidebarWidthPercent, theme: cfg.theme, borderStyle: cfg.borderStyle, showResetRow: cfg.showResetRow, showKeyHintRow: cfg.showKeyHintRow, cdMode: cfg.cdMode, autoSwitchSwarmTab: cfg.autoSwitchSwarmTab, showHiddenFiles: cfg.showHiddenFiles }
    : {
        focusArea: [2, 4, 5].includes(focusArea) ? focusArea : 2,
        sidebarCollapsed: false,
        showSettings: false,
        settingsCursor: 0,
        theme: cfg.theme,
        borderStyle: cfg.borderStyle,
        showResetRow: cfg.showResetRow,
        showKeyHintRow: cfg.showKeyHintRow,
        cdMode: cfg.cdMode,
        autoSwitchSwarmTab: cfg.autoSwitchSwarmTab,
        showHiddenFiles: cfg.showHiddenFiles,
        rightPercent: cfg.sidebarWidthPercent,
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
        capturedLines: [cfg.language === 'en' ? 'Starting agy CLI…' : '正在启动原生 agy CLI …'],
        nativeCursor: { x: 0, y: 0, visible: true },
        telemetry: null,
        activity: null,
        steps: { steps: [], doneCount: 0, totalCount: 0, timeline: [] },
        swarm: { active: false, members: [], recentPosts: [] },
        history: [],
        tree: new FileTreeStore(resolve(initialCwd)),
        git: readGitInfo(resolve(initialCwd)),
        bookmarks: loadBookmarks(env),
        scripts: discoverScripts(resolve(initialCwd)),
      };
  state.language = cfg.language;
  if (state.showHiddenFiles && state.tree && !state.tree.showHidden) {
    state.tree.toggleHidden();
  }

  if (snapshot || (demo && !process.stdin.isTTY)) {
    const cols = Number(snapWidth) || process.stdout.columns || 120;
    const rows = Number(snapHeight) || process.stdout.rows || 30;
    const theme = getTheme(themeName, useColor);
    const { lines } = renderFramedNative(state, cols, rows, theme);
    process.stdout.write(lines.join('\n') + '\n');
    return;
  }

  let toastTimer = null;
  let lastSwarmActive = false;
  const screen = new ScreenBuffer(process.stdout);

  const colsNow = () => process.stdout.columns || 120;
  const rowsNow = () => process.stdout.rows || 30;

  const initialLayout = computeFramedLayout(colsNow(), rowsNow(), {
    sidebarCollapsed: state.sidebarCollapsed,
    rightPercent: state.rightPercent,
    showResetRow: state.showResetRow,
    showKeyHintRow: state.showKeyHintRow,
  });
  const bridge = demo ? null : new TmuxNativeBridge({
    binPath,
    sessionId,
    cwd: state.tree.rootDir,
    agyArgs,
    width: initialLayout.ptyW,
    height: initialLayout.ptyH,
  });

  let compaction = new CompactionTracker();
  let layout = initialLayout;
  const draw = () => {
    const theme = getTheme(themeName, useColor);
    if (colsNow() < 60 || rowsNow() < 20) {
      const hint = state.language === 'en' ? 'Resize terminal to 60×20' : '请将窗口调至至少 60×20';
      screen.render([truncateWidth(hint, colsNow())]);
      process.stdout.write('\x1b[?25l');
      return;
    }
    const telemetry = compaction.apply(state.telemetry);
    const { lines, cursorPos, layout: renderedLayout } = renderFramedNative({ ...state, telemetry }, colsNow(), rowsNow(), theme);
    layout = renderedLayout;
    screen.render(lines);
    if (cursorPos.visible) {
      process.stdout.write(`\x1b[${cursorPos.row};${cursorPos.col}H\x1b[?25h`);
    } else {
      process.stdout.write('\x1b[?25l');
    }
  };

  const showToast = (zh, en) => {
    const msg = state.language === 'en' ? en : zh;
    state.toast = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { state.toast = ''; draw(); }, 2200);
    draw();
  };

  let restartSeq = null;
  let restartDialog = false;
  const pendingInput = [];
  const sendInput = bytes => {
    if (demo) return showToast('离线演示，Ctrl+C 退出', 'Offline demo · Ctrl+C to exit');
    if (restartSeq === null) bridge.sendRawBytes(bytes);
    else pendingInput.push(bytes);
  };

  const sendControl = payload => {
    if (demo) return;
    const ctrlPath = join(runtimeDir, 'control.json');
    const prev = readJsonSafe(ctrlPath, { seq: 0 });
    const seq = (prev?.seq || 0) + 1;
    writeJsonAtomic(ctrlPath, { ...payload, seq, at: Date.now() });
    restartSeq = seq;
    restartDialog = false;
    compaction = new CompactionTracker();
    pendingInput.length = 0;
    state.scroll = 0;
  };

  let lastSyncedRunnerCwd = resolve(initialCwd);
  const refreshFast = () => {
    if (demo) return;
    const runner = readJsonSafe(join(runtimeDir, 'runner-state.json'), null);
    if (runner?.cwd) {
      const resolvedRunnerCwd = resolve(runner.cwd);
      // Only sync when agy's own cwd actually changes — never overwrite manual browsing (e.g. ↑ .. or c→3)!
      if (resolvedRunnerCwd !== lastSyncedRunnerCwd && existsSync(resolvedRunnerCwd)) {
        lastSyncedRunnerCwd = resolvedRunnerCwd;
        state.tree.setRoot(resolvedRunnerCwd);
        state.cursor = state.scroll = 0;
        state.git = readGitInfo(state.tree.rootDir);
        state.scripts = discoverScripts(state.tree.rootDir);
      }
    }
    const local = readJsonSafe(join(runtimeDir, 'telemetry.json'), null);
    const latest = readJsonSafe(join(configDir, 'latest-telemetry.json'), null);
    const activity = readJsonSafe(join(runtimeDir, 'activity.json'), null);
    const currentId = local?.conversationId || activity?.conversationId;
    state.telemetry = currentId && latest?.conversationId === currentId && latest.updatedAt > (local?.updatedAt || 0)
      ? latest : local;
    const latestActivity = readJsonSafe(join(configDir, 'latest-activity.json'), null);
    state.activity = currentId && latestActivity?.conversationId === currentId && latestActivity.updatedAt > (activity?.updatedAt || 0)
      ? latestActivity : activity;
    if (state.telemetry?.conversationId && state.activity?.conversationId !== state.telemetry.conversationId) {
      state.activity = null;
    }
    const convId = state.telemetry?.conversationId || state.activity?.conversationId;
    state.swarm = readSwarmState(appDataDir, convId);
    if (state.swarm.active && !lastSwarmActive && state.autoSwitchSwarmTab) {
      state.area5Tab = 2;
    }
    lastSwarmActive = state.swarm.active;
    state.steps = readStepsState({ activity: state.activity, appDataDir, convId });
    state.bookmarks = loadBookmarks(env);
  };

  const refreshHeavy = async () => {
    state.git = readGitInfo(state.tree.rootDir);
    state.scripts = discoverScripts(state.tree.rootDir);
    if (!demo) state.history = await readConversationHistory(appDataDir, 30);
  };

  const syncNativeFrame = async () => {
    const requestedSeq = restartSeq;
    const runner = requestedSeq === null ? null : readJsonSafe(join(runtimeDir, 'runner-state.json'), null);
    const frame = await bridge.captureFrame();
    if (!frame) return;
    if (frame.dead) {
      cleanupAndExit();
      return;
    }
    if (Array.isArray(frame.lines) && frame.lines.length > 0) {
      state.capturedLines = frame.lines;
      state.nativeCursor = frame.cursor;
      if (restartSeq === null) {
        const result = compaction.observe(frame.lines, state.telemetry);
        if (result) {
          refreshFast();
          void fetchAgyUsage().then(quotas => {
            if (!quotas.length || compaction.completed !== result) return;
            const updates = new Map(quotas.map(q => [q.id, q]));
            const previous = state.telemetry?.quotas ?? [];
            result.quotas = [...previous.filter(q => !updates.has(q.id)), ...quotas];
            draw();
          });
        }
      }
      if (requestedSeq !== null && requestedSeq === restartSeq && runner?.controlSeq === requestedSeq && runner.running) {
        // Only replay queued text into the native prompt, never into a workspace trust dialog.
        if (splitNativeAgyScreen(frame.lines, frame.cursor).overlay) {
          restartDialog = frame.alternate && frame.lines.some(line => line.trim());
        } else {
          restartSeq = null;
          restartDialog = false;
          for (const bytes of pendingInput.splice(0)) bridge.sendRawBytes(bytes);
        }
      }
      draw();
    }
  };

  const resizeNative = () => {
    const L = computeFramedLayout(colsNow(), rowsNow(), {
      sidebarCollapsed: state.sidebarCollapsed,
      rightPercent: state.rightPercent,
      showResetRow: state.showResetRow,
      showKeyHintRow: state.showKeyHintRow,
    });
    bridge?.resize(L.ptyW, L.ptyH);
    draw();
    if (bridge) setTimeout(() => { void syncNativeFrame(); }, 60).unref();
  };

  const cleanupAndExit = () => {
    clearInterval(fastTimer);
    clearInterval(slowTimer);
    clearInterval(captureTimer);
    if (toastTimer) clearTimeout(toastTimer);
    try { watcher?.close(); } catch {}
    try { bridge?.close(); } catch {}
    try { process.stdin.setRawMode(false); } catch {}
    process.stdin.pause();
    process.stdout.write('\x1b[?2004l\x1b[?1006l\x1b[?1000l');
    screen.leave();
    process.exit(0);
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

  const handleSettingsKey = k => {
    if (k === 'esc') {
      state.showSettings = false;
      state.focusArea = 2;
      draw();
      return;
    }
    if (k === 'up' || k === 'k') {
      state.settingsCursor = (state.settingsCursor - 1 + SETTINGS_ITEMS.length) % SETTINGS_ITEMS.length;
      draw();
      return;
    }
    if (k === 'down' || k === 'j') {
      state.settingsCursor = (state.settingsCursor + 1) % SETTINGS_ITEMS.length;
      draw();
      return;
    }
    const delta = (k === 'left' || k === 'h') ? -1 : (k === 'right' || k === 'l' || k === 'enter' || k === ' ') ? 1 : 0;
    if (delta !== 0) {
      const item = SETTINGS_ITEMS[state.settingsCursor];
      const currentCfg = {
        language: state.language,
        theme: themeName,
        sidebarWidthPercent: state.rightPercent,
        borderStyle: state.borderStyle,
        showResetRow: state.showResetRow,
        showKeyHintRow: state.showKeyHintRow,
        cdMode: state.cdMode,
        autoSwitchSwarmTab: state.autoSwitchSwarmTab,
        showHiddenFiles: state.showHiddenFiles,
      };
      const updated = cycleSettingValue(currentCfg, item.key, delta);
      if (!demo) saveConfig({ [item.key]: updated[item.key] }, env);
      themeName = updated.theme;
      state.language = updated.language;
      state.theme = updated.theme;
      state.borderStyle = updated.borderStyle;
      state.showResetRow = updated.showResetRow;
      state.showKeyHintRow = updated.showKeyHintRow;
      state.cdMode = updated.cdMode;
      state.autoSwitchSwarmTab = updated.autoSwitchSwarmTab;
      if (state.showHiddenFiles !== updated.showHiddenFiles) {
        state.showHiddenFiles = updated.showHiddenFiles;
        state.tree.showHidden = updated.showHiddenFiles;
        state.tree.refresh();
      }
      if (['sidebarWidthPercent', 'showResetRow', 'showKeyHintRow'].includes(item.key)) {
        state.rightPercent = updated.sidebarWidthPercent;
        resizeNative();
      } else {
        draw();
      }
    }
  };

  const changeDirectory = async (target, action) => {
    try {
      if (!statSync(target).isDirectory()) return showToast('请选择目录', 'Select a directory');
    } catch {
      return showToast('目录不存在或无法访问', 'Directory unavailable');
    }
    if (action === 'reload') {
      state.tree.setRoot(target);
      state.cursor = 0;
      sendControl({ action: 'reload_cd', targetDir: target });
      state.focusArea = 2;
      showToast('已触发重载进入目录', 'Starting a new session…');
    } else if (action === 'add-dir') {
      const cmd = formatAddDirCommand(target);
      if (cmd) sendInput(Buffer.from(cmd));
      state.focusArea = 2;
      showToast('已填入 /add-dir 命令，回车确认', 'Press Enter to confirm /add-dir');
    } else if (action === 'browse') {
      state.area4Tab = 0;
      state.scroll = 0;
      state.tree.setRoot(target);
      state.cursor = 0;
      await refreshHeavy();
      draw();
    }
  };

  let filterDecoder = new StringDecoder('utf8');
  const handleSidebarKey = async k => {
    if (k === 'ctrl_c') { cleanupAndExit(); return; }

    if (state.filterMode) {
      if (k === 'esc') { state.filterMode = false; state.filterInput = ''; state.tree.setFilter(''); }
      else if (k === 'enter') { state.filterMode = false; }
      else if (k === 'backspace') { state.filterInput = Array.from(state.filterInput).slice(0, -1).join(''); state.tree.setFilter(state.filterInput); state.cursor = 0; }
      draw();
      return;
    }

    if (state.cdPrompt) {
      const target = state.cdPrompt;
      state.cdPrompt = null;
      const action = { 1: 'reload', 2: 'add-dir', 3: 'browse' }[k];
      if (action) return changeDirectory(target, action);
      draw();
      return;
    }

    if (state.showHelp) {
      if (k === '?' || k === 'esc' || k === 'q') state.showHelp = false;
      draw();
      return;
    }
    if (state.focusArea === 4 && state.area4Tab === 3 && state.scriptOutput && k === 'esc') { state.scriptOutput = null; draw(); return; }
    if (state.focusArea === 4 && state.area4Tab === 1 && state.gitDiffText && k === 'esc') { state.gitDiffText = ''; draw(); return; }

    if (k === 'esc') { state.focusArea = 2; draw(); return; }
    if (['1', '2', '3', '4'].includes(k)) {
      const idx = Number(k) - 1;
      if (state.focusArea === 4) { state.area4Tab = idx; state.cursor = 0; state.scroll = 0; }
      else { state.area5Tab = idx; state.cursor5 = 0; }
      draw();
      return;
    }
    if (k === '?') { state.showHelp = true; draw(); return; }
    if (k === 'q') { cleanupAndExit(); return; }
    if (k === 't') {
      themeName = nextTheme(themeName);
      state.theme = themeName;
      if (!demo) saveConfig({ theme: themeName }, env);
      showToast(`主题: ${getTheme(themeName, false).label}`, `Theme: ${themeName}`);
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
      state.cursor = state.scroll = 0;
      refreshFast();
      await refreshHeavy();
      showToast('已刷新', 'Refreshed');
      return;
    }

    const L = layout;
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
      if (demo && ((state.area4Tab === 0 && k === 'b') || (state.area4Tab === 2 && k === 'd'))) return;
      if (state.area4Tab === 0) {
        if (k === 'a') { state.tree.toggleHidden(); state.cursor = 0; draw(); return; }
        if (k === '/') { filterDecoder = new StringDecoder('utf8'); state.filterMode = true; state.filterInput = state.tree.filter; draw(); return; }
        if (k === 'b') {
          const target = selectedDirForCd() || state.tree.rootDir;
          const res = toggleBookmark(target, null, env);
          state.bookmarks = res.list;
          showToast(res.added ? '已收藏' : '已取消收藏', res.added ? 'Bookmarked' : 'Bookmark removed');
          return;
        }
        const row = state.tree.rows[state.cursor];
        if (k === 'shift_left' || k === 'shift_right') {
          if (row?.isDir && !row.isParent && row.expanded !== (k === 'shift_right')) {
            state.tree.toggleExpand(row.path);
            draw();
          }
          return;
        }
        if (k === 'enter' && row?.isDir) return changeDirectory(row.path, 'browse');
        if (k === 'i' || k === 'enter') {
          if (row && !row.isParent) {
            sendInput(Buffer.from(`@${row.path} `));
            state.focusArea = 2;
            showToast('已插入 @path', 'Inserted @path');
          }
          return;
        }
      } else if (state.area4Tab === 1) {
        if (k === 's') { state.gitShowBranches = !state.gitShowBranches; state.cursor = 0; draw(); return; }
        if (k === 'enter') {
          if (state.gitShowBranches) {
            const b = state.git.branches[state.cursor];
            if (b) {
              if (demo) return showToast('离线演示', 'Offline demo');
              const res = checkoutBranch(state.tree.rootDir, b.name);
              showToast(res.ok ? `已切到 ${b.name}` : res.error, res.ok ? `Switched to ${b.name}` : res.error);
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
          if (b) { state.bookmarks = removeBookmark(b.path, env); state.cursor = Math.max(0, state.cursor - 1); showToast('已删除书签', 'Bookmark removed'); }
          return;
        }
      } else if (state.area4Tab === 3 && k === 'enter') {
        const s = state.scripts[state.cursor];
        if (demo) return showToast('离线演示', 'Offline demo');
        if (s) runScriptInline(state, s, draw);
      }
    }

    const directoryKey = k === 'ctrl_enter' || k === 'ctrl_g' || k === 'c';
    const openBookmark = state.area4Tab === 2 && k === 'enter';
    if (state.focusArea === 4 && (directoryKey || openBookmark)) {
      const target = selectedDirForCd();
      if (!target) return;
      if (state.cdMode !== 'ask') return changeDirectory(target, state.cdMode);
      state.cdPrompt = target;
      draw();
      return;
    }

    if (state.focusArea === 5 && state.area5Tab === 3 && k === 'enter') {
      const h = state.history[state.cursor5];
      if (h) {
        if (restartSeq !== null) return;
        const owner = demo ? null : conversationOwner(h.id, env);
        if (owner === sessionId) {
          state.focusArea = 2;
          draw();
          return;
        }
        if (owner) return showToast('该对话已在其他窗口打开', 'Open in another window');
        sendControl({ action: 'resume_session', conversationId: h.id, targetDir: h.workspacePath });
        state.focusArea = 2;
        showToast(`正在恢复: ${truncateWidth(h.title, 16)}`, `Resuming: ${truncateWidth(h.title, 16)}`);
      }
    }
  };

  // A failed backend start must leave the terminal in its original mode.
  bridge?.on('dirty', () => { void syncNativeFrame(); });
  bridge?.on('exit', cleanupAndExit);
  bridge?.start();
  screen.enter({ focusEvents: false });
  process.stdout.write('\x1b[?1000h\x1b[?1006h\x1b[?2004h');
  refreshFast();
  void refreshHeavy();
  draw();
  if (bridge) setTimeout(() => { void syncNativeFrame(); }, 180).unref();

  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('data', createFramedInput(event => {
    const { name, raw } = event;
    if (colsNow() < 60 || rowsNow() < 20) {
      if (name === 'ctrl_c') cleanupAndExit();
      return;
    }
    if (demo && name === 'ctrl_c') return cleanupAndExit();
    if (event.type === 'wheel') {
      if (!state.showSettings && restartSeq === null) {
        const bytes = nativeWheel(event, layout);
        if (bytes) bridge?.sendRawBytes(bytes);
      }
      return;
    }
    if (name === 'f4') {
      state.showSettings = !state.showSettings;
      if (state.showSettings) state.settingsCursor = 0;
      state.cdPrompt = null;
      state.filterMode = false;
      state.showHelp = false;
      if (!state.showSettings) state.focusArea = 2;
      draw();
      return;
    }
    if (state.showSettings) {
      if (name === 'ctrl_c') return cleanupAndExit();
      if (event.type === 'key') handleSettingsKey(name);
      else if (event.type === 'text' && raw.toString() === ' ') handleSettingsKey(' ');
      return;
    }
    if (name === 'f3' || name === 'ctrl_rb') {
      state.cdPrompt = null;
      state.filterMode = false;
      state.showHelp = false;
      state.focusArea = state.focusArea === 2 ? 4 : state.focusArea === 4 ? 5 : 2;
      draw();
      return;
    }
    if (state.focusArea === 2) {
      if (name === 'ctrl_c' && restartSeq !== null) return cleanupAndExit();
      if (restartDialog && ['up', 'down', 'enter', 'esc', 'tab'].includes(name)) {
        bridge.sendRawBytes(raw);
      } else {
        sendInput(raw);
      }
      return;
    }
    if (state.filterMode) {
      if (event.type === 'key') {
        if (name) void handleSidebarKey(name);
      } else {
        const text = event.type === 'paste' ? raw.subarray(6, -6).toString() : filterDecoder.write(raw);
        state.filterInput += text.replace(/[\x00-\x1f\x7f]/g, '');
        state.tree.setFilter(state.filterInput);
        state.cursor = 0;
        state.scroll = 0;
        draw();
      }
      return;
    }
    if (event.type === 'key' && name !== 'tab') {
      if (name) void handleSidebarKey(name);
      return;
    }
    if (state.cdPrompt && event.type === 'text' && /^[123]/.test(raw.toString())) {
      void handleSidebarKey(String.fromCharCode(raw[0]));
      if (raw.length === 1) return;
      sendInput(raw.subarray(1));
    } else {
      sendInput(raw);
    }
    state.cdPrompt = null;
    state.filterMode = false;
    state.showHelp = false;
    state.focusArea = 2;
    draw();
  }));

  process.on('SIGINT', cleanupAndExit);
  process.on('SIGTERM', cleanupAndExit);
  process.on('SIGHUP', cleanupAndExit);
  process.on('SIGWINCH', resizeNative);

  const captureTimer = bridge && setInterval(() => { void syncNativeFrame(); }, 250);
  const fastTimer = setInterval(() => { refreshFast(); draw(); }, 700);
  const slowTimer = setInterval(() => { void refreshHeavy(); }, 5000);

  let watcher = null;
  try {
    if (bridge) watcher = watch(runtimeDir, () => { refreshFast(); draw(); });
  } catch {}
}
