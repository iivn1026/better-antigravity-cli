import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ensureDir, getRuntimeDir, readJsonSafe, sanitizeSessionId, writeJsonAtomic } from '../core/paths.mjs';
import { copyToClipboard } from './clipboard.mjs';

const SOCKET = process.env.AGY_DECK_TMUX_SOCKET || 'agy-deck';

export function resolveTmuxBin() {
  // WSL runs the Linux build of Node. Native Windows cannot host our Unix PTY.
  if (process.platform === 'win32') return null;
  const candidates = [
    'tmux',
    join(homedir(), '.local', 'bin', 'tmux'),
    '/opt/homebrew/bin/tmux',
    '/usr/local/bin/tmux',
    '/usr/bin/tmux',
    '/home/linuxbrew/.linuxbrew/bin/tmux',
    '/opt/anaconda3/envs/tmux-bin/bin/tmux',
    '/opt/anaconda3/bin/tmux',
  ];
  for (const candidate of candidates) {
    if (candidate !== 'tmux' && !existsSync(candidate)) continue;
    const v = getTmuxVersion(candidate);
    if (v && (v.major > 3 || (v.major === 3 && v.minor >= 2))) return candidate;
  }
  return null;
}

export function parseTmuxMajorMinor(versionStr) {
  const m = String(versionStr || '').match(/(\d+)\.(\d+)/);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]) };
}

export function getTmuxVersion(bin = resolveTmuxBin()) {
  if (!bin) return null;
  const res = spawnSync(bin, ['-V'], { encoding: 'utf8', timeout: 1000 });
  if (res.error || res.status !== 0) return null;
  return parseTmuxMajorMinor(res.stdout);
}

export function hasTmux() {
  return Boolean(resolveTmuxBin());
}

function shQuote(str) {
  return `'${String(str).replace(/'/g, `'\\''`)}'`;
}

/**
 * Pure state transition for Ctrl+] cycle: left (1/2) -> 4 -> 5 -> left (1/2).
 */
export function computeNextCycleState({ activePaneId, leftPaneId, rightPaneId, currentArea = 4 }) {
  if (activePaneId === leftPaneId) {
    return { targetPaneId: rightPaneId, area: 4, signal: true };
  }
  if (activePaneId === rightPaneId && currentArea === 4) {
    return { targetPaneId: rightPaneId, area: 5, signal: true };
  }
  return { targetPaneId: leftPaneId, area: null, signal: false };
}

export function handleTmuxCycle({ runtimeDir, tmuxSession, leftPaneId, rightPaneId }) {
  const tmux = resolveTmuxBin();
  if (!tmux) return;
  let activePaneId = '';
  try {
    activePaneId = execFileSync(
      tmux,
      ['-L', SOCKET, 'display-message', '-p', '-t', tmuxSession + ':', '#{pane_id}'],
      { encoding: 'utf8', timeout: 1500 }
    ).trim();
  } catch {
    return;
  }

  const sb = readJsonSafe(join(runtimeDir, 'sidebar-state.json'), null);
  const sig = readJsonSafe(join(runtimeDir, 'focus-signal.json'), null);
  const currentArea = sb?.activeArea === 5 ? 5 : sb?.activeArea === 4 ? 4 : (sig?.area === 5 ? 5 : 4);

  const next = computeNextCycleState({ activePaneId, leftPaneId, rightPaneId, currentArea });
  if (next.signal && next.area) {
    writeJsonAtomic(join(runtimeDir, 'focus-signal.json'), { area: next.area, at: Date.now() });
  }
  if (next.targetPaneId && next.targetPaneId !== activePaneId) {
    spawnSync(tmux, ['-L', SOCKET, 'select-pane', '-t', next.targetPaneId], { stdio: 'ignore', timeout: 1500 });
  }
}

export function buildTmuxConfigLines(version = null) {
  const lines = [
    '# agy-deck isolated tmux configuration (does not touch ~/.tmux.conf)',
    'set -g focus-events on',
    'set -g mouse on',
    'set -g escape-time 10',
    'set -g status off',
    'set -g default-terminal "screen-256color"',
    'set -ga terminal-overrides ",*:Tc"',
  ];

  if (version && (version.major > 3 || (version.major === 3 && version.minor >= 3))) {
    lines.push('set -g allow-passthrough on');
  }
  if (version && (version.major > 3 || (version.major === 3 && version.minor >= 4))) {
    lines.push('set -g pane-border-lines spaces');
  } else {
    lines.push('set -g pane-border-style "fg=#1f2335"');
    lines.push('set -g pane-active-border-style "fg=#1f2335"');
  }
  return lines;
}

function writeBaseTmuxConfig(runtimeDir, version) {
  const confPath = join(runtimeDir, 'tmux.conf');
  writeFileSync(confPath, buildTmuxConfigLines(version).join('\n') + '\n', 'utf8');
  return confPath;
}

function bindExactPaneKeys({ tmux, socket, runtimeDir, tmuxSession, leftPaneId, rightPaneId, nodeBin, binPath }) {
  const cycleCmd = [
    shQuote(nodeBin),
    shQuote(binPath),
    '_tmux-cycle',
    shQuote(runtimeDir),
    shQuote(tmuxSession),
    shQuote(leftPaneId),
    shQuote(rightPaneId),
  ].join(' ');

  // Single F3 cycle (plus Ctrl+] fallback): left (1/2) -> 4 -> 5 -> left (1/2).
  // Zero Tab hijack: Tab passes 100% untouched to native agy autocomplete!
  const bindings = [
    ['F3', 'run-shell', cycleCmd],
    ['C-]', 'run-shell', cycleCmd],
  ];

  for (const args of bindings) {
    spawnSync(tmux, ['-L', socket, 'bind-key', '-n', ...args], { stdio: 'ignore', timeout: 1500 });
  }
}

export function launchTmux({ binPath, sessionId, cwd, agyArgs = [], sidebarWidthPercent = 30 }) {
  const tmux = resolveTmuxBin();
  if (!tmux) {
    throw new Error('tmux 3.2 or newer is required');
  }
  const version = getTmuxVersion(tmux);
  const runtimeDir = getRuntimeDir(sessionId);
  ensureDir(runtimeDir);
  const tmuxSession = 'deck-' + sanitizeSessionId(sessionId);
  // Bindings belong to the server. Isolate sessions so shortcuts cannot redirect
  // focus to a different open deck. Detach from any enclosing tmux environment.
  const socket = 'agy-' + tmuxSession;
  const env = { ...process.env, AGY_DECK_TMUX_SOCKET: socket };
  // Relocatable ncurses builds may carry a non-existent compile-time database.
  if (process.platform === 'darwin') env.TERMINFO_DIRS ??= ':/usr/share/terminfo';
  delete env.TMUX;
  delete env.TMUX_PANE;
  const pct = Math.max(20, Math.min(50, sidebarWidthPercent));
  const nodeBin = process.execPath;

  const leftCmd = [
    shQuote(nodeBin), shQuote(binPath), 'run',
    '--session', shQuote(sessionId),
    '--cwd', shQuote(cwd),
    '--backend', 'tmux',
    ...(agyArgs.length > 0 ? ['--', ...agyArgs.map(shQuote)] : []),
  ].join(' ');

  const confPath = writeBaseTmuxConfig(runtimeDir, version);

  const execTmux = args => execFileSync(tmux, ['-u', '-L', socket, ...args], {
    env, encoding: 'utf8', timeout: 5000,
  }).trim();
  const leftPaneId = execTmux([
    '-f', confPath, 'new-session', '-d', '-x', '160', '-y', '42',
    '-s', tmuxSession, '-c', cwd, '-P', '-F', '#{pane_id}', leftCmd,
  ]);
  try {
    const rightCmd = [
      shQuote(nodeBin), shQuote(binPath), 'sidebar',
      '--session', shQuote(sessionId),
      '--cwd', shQuote(cwd),
      '--backend', 'tmux',
      '--left-target', shQuote(leftPaneId),
      '--unfocused',
    ].join(' ');
    const rightPaneId = execTmux([
      'split-window', '-h', '-l', pct + '%', '-t', leftPaneId, '-c', cwd,
      '-P', '-F', '#{pane_id}', rightCmd,
    ]);
    writeJsonAtomic(join(runtimeDir, 'tmux-panes.json'), { socket, tmuxSession, leftPaneId, rightPaneId });
    bindExactPaneKeys({ tmux, socket, runtimeDir, tmuxSession, leftPaneId, rightPaneId, nodeBin, binPath });
    execTmux(['select-pane', '-t', leftPaneId]);

    const result = spawnSync(tmux, ['-u', '-L', socket, 'attach-session', '-t', tmuxSession], {
      env, stdio: 'inherit',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Failed to attach the tmux split');
  } finally {
    spawnSync(tmux, ['-L', socket, 'kill-session', '-t', '=' + tmuxSession], {
      stdio: 'ignore', timeout: 1500,
    });
  }
}

export function sendInputToTmuxLeft(text, leftTarget) {
  const tmux = resolveTmuxBin();
  if (!tmux) return copyToClipboard(text) ? 'copied' : 'failed';
  const target = leftTarget || '0.0';
  const res = spawnSync(tmux, ['-L', SOCKET, 'send-keys', '-t', target, '-l', '--', text], {
    stdio: 'ignore',
    timeout: 1500,
  });
  return !res.error && res.status === 0 ? 'sent' : (copyToClipboard(text) ? 'copied' : 'failed');
}

export function focusTmuxLeft(leftTarget) {
  const tmux = resolveTmuxBin();
  if (!tmux) return;
  const target = leftTarget || '0.0';
  spawnSync(tmux, ['-L', SOCKET, 'select-pane', '-t', target], { stdio: 'ignore', timeout: 1000 });
}
