import { spawnSync } from 'node:child_process';
import { copyToClipboard } from './clipboard.mjs';
import { launchStandalone } from './standalone.mjs';

export function isWindowsTerminal(env = process.env) {
  return process.platform === 'win32' && Boolean(env.WT_SESSION);
}

export function windowsTerminalArgs({ binPath, sessionId, cwd, agyArgs = [], sidebarWidthPercent = 40 }) {
  const frac = (Math.max(18, Math.min(55, sidebarWidthPercent)) / 100).toFixed(2);
  const shared = ['--session', sessionId, '--cwd', cwd, '--backend', 'wt'];
  return {
    sidebar: [
      '-w', '0', 'split-pane', '-V', '-s', frac, '-d', cwd, '--',
      process.execPath, binPath, 'sidebar', ...shared,
      ';', 'move-focus', 'left',
    ],
    runner: [binPath, 'run', ...shared, ...(agyArgs.length ? ['--', ...agyArgs] : [])],
  };
}

export function launchWindowsTerminal(opts) {
  // wt treats semicolons in argv as action separators, including inside paths.
  if (!isWindowsTerminal() || [opts.cwd, opts.binPath, opts.sessionId, process.execPath].some(s => s.includes(';'))) {
    return launchStandalone(opts);
  }
  const { sidebar, runner } = windowsTerminalArgs(opts);
  const split = spawnSync('wt.exe', sidebar, { stdio: 'inherit' });
  if (split.error || split.status !== 0) {
    process.stderr.write('agy-deck: Windows Terminal could not split this pane.\n');
    return launchStandalone(opts);
  }
  const result = spawnSync(process.execPath, runner, { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

export function focusWindowsTerminalLeft() {
  if (isWindowsTerminal()) {
    spawnSync('wt.exe', ['-w', '0', 'move-focus', 'left'], { stdio: 'ignore', timeout: 2000 });
  }
}

export function sendInputToWindowsTerminalLeft(text) {
  return copyToClipboard(text) ? 'copied' : 'failed';
}
