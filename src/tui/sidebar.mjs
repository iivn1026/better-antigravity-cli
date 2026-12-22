import { existsSync, watch } from 'node:fs';
import { join, resolve } from 'node:path';
import { getAppDataDir, getRuntimeDir, readJsonSafe, writeJsonAtomic } from '../core/paths.mjs';
import { loadConfig, saveConfig } from '../core/config.mjs';
import { getTheme, colorAllowed, nextTheme } from '../core/themes.mjs';
import { truncateWidth } from '../core/text.mjs';
import { FileTreeStore } from '../data/fs-tree.mjs';
import { readGitInfo, readFileDiffSummary, checkoutBranch } from '../data/git.mjs';
import { loadBookmarks, toggleBookmark, removeBookmark } from '../data/bookmarks.mjs';
import { discoverScripts, runScriptInline } from '../data/scripts.mjs';
import { readSwarmState } from '../data/swarm.mjs';
import { readStepsState } from '../data/steps.mjs';
import { conversationOwner, readConversationHistory } from '../data/history.mjs';
import { sendInputToLeft, focusLeftPane } from '../backends/index.mjs';
import { buildCardLines, computeSidebarLayout, formatAddDirCommand, formatCompactTabs, ScreenBuffer } from './renderer.mjs';
import { parseInputChunk } from './input.mjs';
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

function makeDemoState(cwd) {
  return {
    telemetry: {
      model: 'Gemini 4 Neon (High)',
      state: 'working',
      context: { usedPercentage: 38.4, capacity: 1_048_576 },
      sessionCacheRate: 70.7,
      tps: 64.2,
      conversationId: 'demo-conv',
    },
    activity: {
      state: 'tool_use',
      activeTool: { name: 'run_command', summary: 'npm test', stepIdx: 12 },
      recentTools: [
        { name: 'edit_file', summary: 'renderer.mjs', status: 'ok', durationMs: 320 },
        { name: 'write_file', summary: 'sidebar.mjs', status: 'ok', durationMs: 180 },
      ],
      touchedFiles: ['src/tui/renderer.mjs', 'src/statusline/index.mjs', 'plugin/capture.mjs'],
    },
    steps: {
      doneCount: 4,
      totalCount: 6,
      steps: [
        { title: '创建核心工具与主题系统', status: 'done' },
        { title: '实现 3 区 statusLine 卡片', status: 'done' },
        { title: '实现原生只读 Hook 插件', status: 'done' },
        { title: '构建数据读取模块', status: 'done' },
        { title: '构建 4/5 双独立卡片 TUI', status: 'in_progress' },
        { title: '运行测试与插件校验', status: 'pending' },
      ],
      timeline: [
        { stepIdx: 12, name: 'run_command', summary: 'npm test', status: 'ok' },
        { stepIdx: 11, name: 'edit_file', summary: 'renderer.mjs', status: 'ok' },
      ],
    },
    swarm: {
      active: true,
      title: 'Refactor split cards',
      goalLine: 'Audit layout, verify CJK width & focus events',
      members: [
        { name: 'coordinator', role: 'coordinator', state: 'working' },
        { name: 'ui-worker', role: 'worker', state: 'working' },
        { name: 'verifier', role: 'worker', state: 'waiting' },
      ],
      recentPosts: [
        { seq: 1, from: 'ui-worker', text: 'Dual rounded cards & 1-line gap ready' },
        { seq: 2, from: 'verifier', text: 'Waiting for focus-out snapshot check' },
      ],
    },
    history: [
      { id: 'conv-1', title: 'AGY 五区工作台架构设计', workspaceName: 'demo', modifiedAt: Date.now() - 120_000, steps: 24 },
      { id: 'conv-2', title: '修复中文边框对齐问题', workspaceName: 'agy-deck', modifiedAt: Date.now() - 3600_000, steps: 14 },
      { id: 'conv-3', title: '调研高星 CLI 插件', workspaceName: 'demo', modifiedAt: Date.now() - 86400_000, steps: 9 },
    ],
    tree: new FileTreeStore(cwd),
    git: readGitInfo(cwd),
    bookmarks: [{ label: 'agy-deck', path: cwd }],
    scripts: discoverScripts(cwd),
  };
}

/**
 * Pure frame renderer for both live TUI and automated snapshot tests.
 */
export function renderSidebarFrame(state, cols, rows, theme) {
  const en = state.language === 'en';
  const layout = computeSidebarLayout(cols, rows);
  const card4Focused = state.paneFocused && state.activeArea === 4;
  const card5Focused = state.paneFocused && state.activeArea === 5;

  // Global unified border color when focus leaves the sidebar
  const card4Border = card4Focused ? theme.borderActive : theme.borderUnified;
  const card5Border = card5Focused ? theme.borderActive : theme.borderUnified;

  const swarmActive = Boolean(state.swarm?.active);
  const tabs4 = formatCompactTabs(en ? ['Files', 'Git', 'Bookmarks', 'Scripts'] : AREA4_TABS, state.area4Tab, card4Focused, theme);
  const tabs5 = formatCompactTabs(en ? ['Status', 'Steps', 'Swarm', 'History'] : AREA5_TABS, state.area5Tab, card5Focused, theme, swarmActive);

  let body4;
  if (state.area4Tab === 0) body4 = renderFilesPane(state, layout.card4InnerWidth, layout.card4InnerHeight, theme);
  else if (state.area4Tab === 1) body4 = renderGitPane(state, layout.card4InnerWidth, layout.card4InnerHeight, theme);
  else if (state.area4Tab === 2) body4 = renderBookmarksPane(state, layout.card4InnerWidth, layout.card4InnerHeight, theme);
  else body4 = renderScriptsPane(state, layout.card4InnerWidth, layout.card4InnerHeight, theme);

  let body5;
  if (state.area5Tab === 0) body5 = renderSessionPane(state, layout.card5InnerWidth, layout.card5InnerHeight, theme);
  else if (state.area5Tab === 1) body5 = renderStepsPane(state, layout.card5InnerWidth, layout.card5InnerHeight, theme);
  else if (state.area5Tab === 2) body5 = renderSwarmPane(state, layout.card5InnerWidth, layout.card5InnerHeight, theme);
  else body5 = renderHistoryPane(state, layout.card5InnerWidth, layout.card5InnerHeight, theme);

  if (state.showHelp) {
    body4 = en ? [
      theme.titleActive('Sidebar shortcuts'),
      'F3  Switch pane',
      '1–4  Select tab',
      '↑↓  Move',
      'Ctrl+G  Change directory',
      'i  Insert file path',
      'Esc  Return to chat',
    ] : [
      theme.titleActive('快捷键速查 (不抢 Tab 补全)'),
      `${theme.keycap('F3')} 轮换 1/2 → 4 → 5 → 1/2`,
      `${theme.keycap('1-4 / [/]')} 切换标签页`,
      `${theme.keycap('j/k ↑↓')} 移动光标`,
      `${theme.keycap('Ctrl+G')} 切目录(1重载/2插入add-dir/3浏览)`,
      `${theme.keycap('i')} 插入 @path 到对话框`,
      `${theme.keycap('t')} 切主题  ${theme.keycap('Esc')} 返左统一`,
    ];
  }

  const card4 = buildCardLines({
    width: layout.cardWidth,
    height: layout.card4Height,
    title: tabs4,
    rightMeta: card4Focused ? '●' : '',
    lines: body4,
    borderFn: card4Border,
    titleFn: s => s,
    marginLeft: layout.marginLeft,
  });

  const card5 = buildCardLines({
    width: layout.cardWidth,
    height: layout.card5Height,
    title: tabs5,
    rightMeta: card5Focused ? '●' : '',
    lines: body5,
    borderFn: card5Border,
    titleFn: s => s,
    marginLeft: layout.marginLeft,
  });

  const pad = layout.marginLeft > 0 ? ' '.repeat(layout.marginLeft) : '';
  let footer;
  if (state.cdPrompt) {
    footer = en ? '[1]New [2]Add [3]Browse Esc' : `${pad}${theme.warn('cd: ')}${theme.keycap('[1]')}重载 ${theme.keycap('[2]')}add-dir ${theme.keycap('[3]')}浏览 ${theme.muted('Esc取消')}`;
  } else if (state.filterMode) {
    footer = `${pad}${theme.accent(en ? 'Filter /' : '过滤 /')}${theme.text(state.filterInput + '▏')}`;
  } else if (state.toast) {
    footer = `${pad}${theme.ok(state.toast)}`;
  } else if (!state.paneFocused) {
    footer = `${pad}${theme.muted(en ? 'F3 Focus · Ctrl+G Directory' : `已统一边框 · 主题:${theme.label} · F3 轮换高亮`)}`;
  } else {
    footer = `${pad}${theme.muted(en ? 'F3 Focus  1-4 Tabs  Ctrl+G Dir  Esc Chat' : 'F3 切窗 1-4 切页 Ctrl+G 目录 Esc 对话')}`;
  }

  return [
    ...card4,
    '', // Explicit 1-line vertical breathing gap between Card 4 and Card 5
    ...card5,
    truncateWidth(footer, layout.cols),
  ];
}

export async function runSidebarCli(opts = {}, env = process.env) {
  const {
    sessionId = env.AGY_DECK_SESSION || 'default',
    cwd: initialCwd = process.cwd(),
    backend = env.AGY_DECK_BACKEND || 'standalone',
    leftTarget = env.AGY_DECK_LEFT_TARGET || '',
    demo = false,
    snapshot = false,
    unfocused = false,
    noColor = false,
    width: snapWidth = null,
    height: snapHeight = null,
    focusArea = 4,
  } = opts;

  const cfg = loadConfig(env);
  const appDataDir = getAppDataDir(env);
  const runtimeDir = getRuntimeDir(sessionId, env);
  let themeName = cfg.theme;
  const useColor = colorAllowed(env, noColor);

  const state = {
    language: cfg.language,
    paneFocused: !unfocused,
    activeArea: focusArea === 5 ? 5 : 4,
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
    toastTimer: null,
    lastSwarmActive: false,
    tree: new FileTreeStore(initialCwd),
    git: readGitInfo(initialCwd),
    bookmarks: loadBookmarks(env),
    scripts: discoverScripts(initialCwd),
    telemetry: null,
    activity: null,
    steps: { steps: [], doneCount: 0, totalCount: 0, timeline: [] },
    swarm: { active: false, members: [], recentPosts: [] },
    history: [],
  };

  if (demo) {
    Object.assign(state, makeDemoState(initialCwd));
  }

  if (snapshot) {
    if (!demo) {
      state.history = await readConversationHistory(appDataDir, 20);
      state.telemetry = readJsonSafe(join(runtimeDir, 'telemetry.json'), null);
      state.activity = readJsonSafe(join(runtimeDir, 'activity.json'), null);
      const convId = state.telemetry?.conversationId || state.activity?.conversationId;
      state.swarm = readSwarmState(appDataDir, convId);
      state.steps = readStepsState({ activity: state.activity, appDataDir, convId });
    }
    const cols = Number(snapWidth) || process.stdout.columns || 46;
    const rows = Number(snapHeight) || process.stdout.rows || 28;
    const theme = getTheme(themeName, useColor);
    process.stdout.write(renderSidebarFrame(state, cols, rows, theme).join('\n') + '\n');
    return;
  }

  const en = cfg.language === 'en';
  const showToast = msg => {
    state.toast = msg;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => { state.toast = ''; draw(); }, 2500);
  };

  const sendControl = payload => {
    if (demo) return;
    const ctrlPath = join(runtimeDir, 'control.json');
    const prev = readJsonSafe(ctrlPath, { seq: 0 });
    const next = { ...payload, seq: (prev?.seq || 0) + 1, at: Date.now() };
    writeJsonAtomic(ctrlPath, next);
  };

  const persistSidebarState = () => {
    if (demo) return;
    try {
      writeJsonAtomic(join(runtimeDir, 'sidebar-state.json'), {
        activeArea: state.activeArea,
        paneFocused: state.paneFocused,
        updatedAt: Date.now(),
      });
    } catch {}
  };

  let lastSignalAt = 0;

  let lastSyncedRunnerCwd = resolve(initialCwd);
  const refreshData = async () => {
    if (demo) return;
    const runner = readJsonSafe(join(runtimeDir, 'runner-state.json'), null);
    if (runner?.cwd) {
      const resolvedRunnerCwd = resolve(runner.cwd);
      if (resolvedRunnerCwd !== lastSyncedRunnerCwd && existsSync(resolvedRunnerCwd)) {
        lastSyncedRunnerCwd = resolvedRunnerCwd;
        state.tree.setRoot(resolvedRunnerCwd);
        state.git = readGitInfo(state.tree.rootDir);
        state.scripts = discoverScripts(state.tree.rootDir);
      }
    }
    state.telemetry = readJsonSafe(join(runtimeDir, 'telemetry.json'), null);
    state.activity = readJsonSafe(join(runtimeDir, 'activity.json'), null);
    const convId = state.telemetry?.conversationId || state.activity?.conversationId;
    state.swarm = readSwarmState(appDataDir, convId);
    if (state.swarm.active && !state.lastSwarmActive && cfg.autoSwitchSwarmTab) {
      state.area5Tab = 2; // Auto highlight/switch to 群
    }
    state.lastSwarmActive = state.swarm.active;
    state.steps = readStepsState({ activity: state.activity, appDataDir, convId });
    state.bookmarks = loadBookmarks(env);

    // Check tmux focus-signal.json for direct F3 / F4 / Ctrl+] targeting
    const sigPath = join(runtimeDir, 'focus-signal.json');
    const sig = readJsonSafe(sigPath, null);
    if (sig && typeof sig.at === 'number' && sig.at > lastSignalAt && (sig.area === 4 || sig.area === 5)) {
      lastSignalAt = sig.at;
      state.activeArea = sig.area;
      state.paneFocused = true;
      persistSidebarState();
    }
  };

  const refreshHeavy = async () => {
    if (demo) return;
    state.git = readGitInfo(state.tree.rootDir);
    state.scripts = discoverScripts(state.tree.rootDir);
    state.history = await readConversationHistory(appDataDir, 30);
  };

  const screen = new ScreenBuffer(process.stdout);
  const draw = () => {
    const theme = getTheme(themeName, useColor);
    const cols = process.stdout.columns || 42;
    const rows = process.stdout.rows || 28;
    screen.render(renderSidebarFrame(state, cols, rows, theme));
  };

  const cleanupAndExit = () => {
    clearInterval(fastTimer);
    clearInterval(slowTimer);
    try { process.stdin.setRawMode(false); } catch {}
    process.stdin.pause();
    screen.leave();
    process.exit(0);
  };

  process.on('SIGINT', cleanupAndExit);
  process.on('SIGTERM', cleanupAndExit);
  process.stdout.on('resize', draw);

  const selectedDirForCd = () => {
    if (state.area4Tab === 0) {
      const row = state.tree.rows[state.cursor];
      if (!row) return state.tree.rootDir;
      return row.isDir ? row.path : state.tree.rootDir;
    }
    if (state.area4Tab === 2) {
      return state.bookmarks[state.cursor]?.path || null;
    }
    return null;
  };

  const insertText = text => {
    if (demo) return 'failed';
    const result = sendInputToLeft(backend, text, leftTarget);
    if (result === 'sent') showToast(en ? 'Inserted' : '已插入输入框');
    else if (result === 'copied') showToast(en ? 'Copied. Paste in the left pane.' : '已复制，请在左栏粘贴');
    else showToast(en ? 'Clipboard unavailable' : '剪贴板不可用');
    return result;
  };

  const handleEvent = async ev => {
    if (ev.type === 'focus_in') {
      state.paneFocused = true;
      persistSidebarState();
      draw();
      return;
    }
    if (ev.type === 'focus_out') {
      state.paneFocused = false;
      persistSidebarState();
      draw();
      return;
    }

    const k = ev.name === 'ctrl_g' && !state.filterMode ? 'c' : ev.name;
    if (k === 'ctrl_c') { cleanupAndExit(); return; }

    // Filter input mode
    if (state.filterMode) {
      if (k === 'esc') { state.filterMode = false; state.filterInput = ''; state.tree.setFilter(''); }
      else if (k === 'enter') { state.filterMode = false; }
      else if (k === 'backspace') { state.filterInput = state.filterInput.slice(0, -1); state.tree.setFilter(state.filterInput); state.cursor = 0; }
      else if (k.length === 1) { state.filterInput += k; state.tree.setFilter(state.filterInput); state.cursor = 0; }
      draw();
      return;
    }

    // Inline cd mode choice (1=reload, 2=add-dir, 3=browse only)
    if (state.cdPrompt) {
      const target = state.cdPrompt;
      state.cdPrompt = null;
      if (k === '1') {
        state.tree.setRoot(target);
        state.cursor = 0;
        sendControl({ action: 'reload_cd', targetDir: target });
        showToast(en ? 'Starting a new session…' : '已触发重载进入目录');
      } else if (k === '2') {
        const cmd = formatAddDirCommand(target);
        if (!cmd || insertText(cmd) === 'failed') { draw(); return; }
        state.paneFocused = false;
        persistSidebarState();
        draw();
        focusLeftPane(backend, leftTarget);
        return;
      } else if (k === '3') {
        state.tree.setRoot(target);
        state.cursor = 0;
        await refreshHeavy();
        showToast(en ? 'Browsing directory' : '已切换右侧浏览目录');
      }
      draw();
      return;
    }

    if (state.showHelp) {
      if (k === '?' || k === 'esc' || k === 'q') state.showHelp = false;
      draw();
      return;
    }

    if (state.scriptOutput && k === 'esc') {
      state.scriptOutput = null;
      draw();
      return;
    }

    if (state.gitDiffText && k === 'esc') {
      state.gitDiffText = '';
      draw();
      return;
    }

    if (k === 'q') { cleanupAndExit(); return; }
    if (k === '?') { state.showHelp = true; draw(); return; }
    if (k === 't') {
      themeName = nextTheme(themeName);
      if (!demo) saveConfig({ theme: themeName }, env);
      showToast(en ? `Theme: ${themeName}` : `主题已切换: ${getTheme(themeName, false).label}`);
      draw();
      return;
    }

    // Return focus to left pane & unify all borders
    if (k === 'esc') {
      state.paneFocused = false;
      persistSidebarState();
      draw();
      focusLeftPane(backend, leftTarget);
      return;
    }

    if (k === 'f3' || k === 'ctrl_rb') {
      if (state.activeArea === 4) {
        state.paneFocused = true;
        state.activeArea = 5;
        persistSidebarState();
        draw();
      } else {
        state.paneFocused = false;
        persistSidebarState();
        draw();
        focusLeftPane(backend, leftTarget);
      }
      return;
    }

    if (['1', '2', '3', '4'].includes(k)) {
      const idx = Number(k) - 1;
      state.paneFocused = true;
      if (state.activeArea === 4) { state.area4Tab = idx; state.cursor = 0; state.scroll = 0; }
      else { state.area5Tab = idx; state.cursor5 = 0; }
      draw();
      return;
    }

    if (k === '[' || k === 'h' || k === 'left') {
      state.paneFocused = true;
      if (state.activeArea === 4) { state.area4Tab = (state.area4Tab + 3) % 4; state.cursor = 0; state.scroll = 0; }
      else { state.area5Tab = (state.area5Tab + 3) % 4; state.cursor5 = 0; }
      draw();
      return;
    }
    if (k === ']' || k === 'l' || k === 'right') {
      state.paneFocused = true;
      if (state.activeArea === 4) { state.area4Tab = (state.area4Tab + 1) % 4; state.cursor = 0; state.scroll = 0; }
      else { state.area5Tab = (state.area5Tab + 1) % 4; state.cursor5 = 0; }
      draw();
      return;
    }

    if (k === 'r') {
      state.tree.refresh();
      await refreshHeavy();
      await refreshData();
      showToast(en ? 'Refreshed' : '已刷新');
      draw();
      return;
    }

    const layout = computeSidebarLayout(process.stdout.columns || 42, process.stdout.rows || 28);
    if (k === 'j' || k === 'down') {
      state.paneFocused = true;
      if (state.activeArea === 4) {
        const len = state.area4Tab === 0 ? state.tree.rows.length
          : state.area4Tab === 1 ? (state.gitShowBranches ? state.git.branches.length : state.git.files.length)
            : state.area4Tab === 2 ? state.bookmarks.length : state.scripts.length;
        if (len > 0) state.cursor = Math.min(len - 1, state.cursor + 1);
        const bodyH = Math.max(1, layout.card4InnerHeight - 1);
        if (state.cursor >= state.scroll + bodyH) state.scroll = state.cursor - bodyH + 1;
      } else if (state.area5Tab === 3 && state.history.length > 0) {
        state.cursor5 = Math.min(state.history.length - 1, state.cursor5 + 1);
      }
      draw();
      return;
    }
    if (k === 'k' || k === 'up') {
      state.paneFocused = true;
      if (state.activeArea === 4) {
        state.cursor = Math.max(0, state.cursor - 1);
        if (state.cursor < state.scroll) state.scroll = state.cursor;
      } else if (state.area5Tab === 3) {
        state.cursor5 = Math.max(0, state.cursor5 - 1);
      }
      draw();
      return;
    }

    // Area 4 actions
    if (state.activeArea === 4) {
      if (state.area4Tab === 0) {
        if (k === 'a') { state.tree.toggleHidden(); state.cursor = 0; draw(); return; }
        if (k === '/') { state.filterMode = true; state.filterInput = state.tree.filter; draw(); return; }
        if (k === 'b') {
          const target = selectedDirForCd() || state.tree.rootDir;
          if (demo) return;
          const res = toggleBookmark(target, null, env);
          state.bookmarks = res.list;
          showToast(res.added ? (en ? 'Bookmarked' : '已收藏目录') : (en ? 'Bookmark removed' : '已取消收藏'));
          draw();
          return;
        }
        if (k === 'i') {
          const row = state.tree.rows[state.cursor];
          if (row && !row.isParent) {
            insertText(`@${row.path} `);
            draw();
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
          if (row.isParent) { state.tree.setRoot(row.path); state.cursor = 0; state.scroll = 0; await refreshHeavy(); }
          else if (row.isDir) { state.tree.toggleExpand(row.path); }
          else {
            insertText(`@${row.path} `);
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
              if (demo) return;
              const res = checkoutBranch(state.tree.rootDir, b.name);
              showToast(res.ok ? (en ? `Switched to ${b.name}` : `已切到 ${b.name}`) : res.error);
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
          if (b) {
            if (demo) return;
            state.bookmarks = removeBookmark(b.path, env);
            state.cursor = Math.max(0, state.cursor - 1);
            showToast(en ? 'Bookmark removed' : '已删除书签');
            draw();
          }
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
        if (s && !demo) runScriptInline(state, s, draw);
        return;
      }
    }

    // Area 5 actions
    if (state.activeArea === 5 && state.area5Tab === 3 && k === 'enter') {
      const h = state.history[state.cursor5];
      if (h) {
        const owner = conversationOwner(h.id, env);
        if (owner) return showToast(en ? 'Conversation already open' : '该对话已打开');
        sendControl({ action: 'resume_session', conversationId: h.id, targetDir: h.workspacePath });
        showToast((en ? 'Resuming: ' : '正在恢复: ') + truncateWidth(h.title, 18));
        draw();
      }
    }
  };

  await refreshHeavy();
  await refreshData();
  persistSidebarState();
  screen.enter();
  draw();

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
  }
  process.stdin.resume();
  process.stdin.on('data', chunk => {
    for (const ev of parseInputChunk(chunk)) {
      void handleEvent(ev);
    }
  });

  const fastTimer = setInterval(async () => {
    await refreshData();
    draw();
    const runner = readJsonSafe(join(runtimeDir, 'runner-state.json'), null);
    if (!demo && runner?.ended && Date.now() - (runner.updatedAt || 0) < 10_000) {
      cleanupAndExit();
    }
  }, 600);

  const slowTimer = setInterval(async () => {
    await refreshHeavy();
    draw();
  }, 5000);

  try {
    watch(runtimeDir, () => {
      void refreshData().then(draw);
    });
  } catch {}
}
