import { nativeOptions } from './arguments.mjs';
import { spawn } from 'node:child_process';
import { existsSync, watch } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDir, getRuntimeDir, readJsonSafe, writeJsonAtomic } from '../core/paths.mjs';
import { loadConfig } from '../core/config.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_BIN_PATH = join(__dirname, '..', '..', 'bin', 'agy-deck.mjs');

export function mapThemeToColorScheme(themeName) {
  if (themeName === 'tokyo-night') return 'tokyo night';
  if (themeName === 'mono') return 'terminal';
  return 'dark';
}

export function buildSessionSettings({
  binPath = DEFAULT_BIN_PATH,
  backend = 'tmux',
  themeName = 'tokyo-night',
  nodeBin = process.execPath,
  silentStatusLine = false,
} = {}) {
  return {
    hideActiveItems: true,
    showTips: false,
    showFeedbackSurvey: false,
    usageIndicators: [],
    altScreenMode: 'always',
    colorScheme: mapThemeToColorScheme(themeName),
    statusLine: {
      type: 'command',
      command: `"${nodeBin}" "${binPath}" statusline --backend ${backend}${silentStatusLine ? ' --silent' : ''}`,
      enabled: true,
    },
  };
}

export function writeSessionSettings({
  runtimeDir,
  binPath = DEFAULT_BIN_PATH,
  backend = 'tmux',
  themeName = 'tokyo-night',
  nodeBin = process.execPath,
  silentStatusLine = false,
}) {
  ensureDir(runtimeDir);
  const settingsPath = join(runtimeDir, 'session-settings.json');
  const data = buildSessionSettings({ binPath, backend, themeName, nodeBin, silentStatusLine });
  writeJsonAtomic(settingsPath, data);
  return settingsPath;
}

const STICKY_FLAGS = new Set(['--dangerously-skip-permissions', '--sandbox']);

export function extractStickyFlags(args = []) {
  return Array.from(nativeOptions(args))
    .filter(({ name, value }) => STICKY_FLAGS.has(name) && value === undefined)
    .map(({ name }) => name);
}

export function buildRestartArgs(control, telemetry, stickyFlags = []) {
  const action = control?.action;
  if (action === 'reload_cd') {
    return { cwd: resolve(control.targetDir || process.cwd()), args: [...stickyFlags] };
  }
  if (action === 'reload_add_dir') {
    const args = [...stickyFlags];
    const convId = control.conversationId || telemetry?.conversationId;
    if (convId) args.push('-r', convId);
    if (control.targetDir) args.push('--add-dir', resolve(control.targetDir));
    return { cwd: null, args };
  }
  if (action === 'resume_session') {
    const args = [...stickyFlags];
    if (control.conversationId) args.push('-r', control.conversationId);
    return {
      cwd: control.targetDir && existsSync(control.targetDir) ? resolve(control.targetDir) : null,
      args,
    };
  }
  return null;
}

export async function runAgyRunner({
  sessionId = 'default',
  initialCwd = process.cwd(),
  initialArgs = [],
  backend = 'standalone',
  leftTarget = '',
  silentStatusLine = false,
  env = process.env,
} = {}) {
  const runtimeDir = getRuntimeDir(sessionId, env);
  ensureDir(runtimeDir);
  const controlPath = join(runtimeDir, 'control.json');
  const statePath = join(runtimeDir, 'runner-state.json');
  const telemetryPath = join(runtimeDir, 'telemetry.json');

  let cwd = resolve(initialCwd);
  let args = [...initialArgs];
  const stickyFlags = extractStickyFlags(initialArgs);
  let child = null;
  let lastSeq = 0;
  let restarting = false;
  let exiting = false;
  let finish;
  const finished = new Promise(resolveExit => { finish = resolveExit; });

  const existingCtrl = readJsonSafe(controlPath, null);
  if (existingCtrl && typeof existingCtrl.seq === 'number') {
    lastSeq = existingCtrl.seq;
  }

  const writeState = (running, ended = false) => {
    try {
      writeJsonAtomic(statePath, {
        sessionId,
        controlSeq: lastSeq,
        cwd,
        pid: child?.pid ?? null,
        running,
        ended,
        lastArgs: args,
        backend,
        leftTarget,
        updatedAt: Date.now(),
      });
    } catch {}
  };

  const checkControl = () => {
    if (restarting || exiting) return;
    const ctrl = readJsonSafe(controlPath, null);
    if (!ctrl || typeof ctrl.seq !== 'number' || ctrl.seq <= lastSeq) return;
    lastSeq = ctrl.seq;

    const telemetry = readJsonSafe(telemetryPath, null);
    const next = buildRestartArgs(ctrl, telemetry, stickyFlags);
    if (!next) return;

    restarting = true;
    if (next.cwd && existsSync(next.cwd)) cwd = next.cwd;
    args = next.args;

    if (child && !child.killed) {
      const previous = child;
      const timeout = setTimeout(() => {
        if (previous.exitCode === null && previous.signalCode === null) {
          previous.kill('SIGKILL');
        }
      }, 1500);
      timeout.unref();
      previous.once('exit', () => clearTimeout(timeout));
      previous.kill('SIGTERM');
    } else {
      restarting = false;
      spawnChild();
    }
  };

  const poll = setInterval(checkControl, 300);
  poll.unref();

  let watcher = null;
  try {
    watcher = watch(runtimeDir, (_event, filename) => {
      if (filename === 'control.json') checkControl();
    });
  } catch {}

  const cleanup = () => {
    clearInterval(poll);
    try { watcher?.close(); } catch {}
    finish();
  };

  const withSessionSettings = rawArgs => {
    if (Array.from(nativeOptions(rawArgs)).some(opt => opt.name === '--settings')) return rawArgs;
    const cfg = loadConfig(env);
    const settingsPath = writeSessionSettings({
      runtimeDir,
      binPath: DEFAULT_BIN_PATH,
      backend,
      themeName: cfg.theme,
      silentStatusLine,
    });
    return ['--settings', settingsPath, ...rawArgs];
  };

  const spawnChild = () => {
    const finalArgs = withSessionSettings(args);
    child = spawn('agy', finalArgs, {
      cwd,
      stdio: 'inherit',
      env: {
        ...env,
        AGY_DECK_INSIDE: '1',
        AGY_DECK_SESSION: sessionId,
        AGY_DECK_RUNTIME_DIR: runtimeDir,
        AGY_DECK_BACKEND: backend,
        AGY_DECK_LEFT_TARGET: leftTarget,
      },
    });
    writeState(true, false);

    child.on('error', err => {
      cleanup();
      writeState(false, true);
      process.stderr.write(`agy-deck: failed to launch 'agy': ${err.message}\n`);
      process.exitCode = 1;
    });

    child.on('exit', (code, signal) => {
      if (restarting && !exiting) {
        restarting = false;
        spawnChild();
        return;
      }
      cleanup();
      writeState(false, true);
      if (signal && signal !== 'SIGTERM') {
        process.exitCode = 1;
      } else {
        process.exitCode = typeof code === 'number' ? code : 0;
      }
    });
  };

  process.on('SIGINT', () => {
    if (!child) {
      exiting = true;
      cleanup();
      writeState(false, true);
      process.exit(0);
    }
  });

  const stop = () => {
    if (exiting) return;
    exiting = true;
    cleanup();
    if (child && !child.killed) {
      try { child.kill('SIGTERM'); } catch {}
    }
    writeState(false, true);
  };
  process.on('SIGTERM', stop);
  process.on('SIGHUP', stop);

  spawnChild();
  await finished;
  process.off('SIGTERM', stop);
  process.off('SIGHUP', stop);
}
