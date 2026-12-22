import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyToClipboard } from './clipboard.mjs';

function weztermBin() {
  const exe = process.env.WEZTERM_EXECUTABLE?.replace(/wezterm-gui(\.exe)?$/i, 'wezterm$1');
  if (exe && existsSync(exe)) return exe;
  const app = '/Applications/WezTerm.app/Contents/MacOS/wezterm';
  return process.platform === 'darwin' && existsSync(app) ? app : 'wezterm';
}

export function isWezTerm(env = process.env) {
  return Boolean(env.WEZTERM_PANE);
}

export function launchWezTerm({ binPath, sessionId, cwd, agyArgs = [], sidebarWidthPercent = 30 }) {
  const nodeBin = process.execPath;
  const leftPane = process.env.WEZTERM_PANE || '';
  const pct = Math.max(20, Math.min(50, sidebarWidthPercent));

  execFileSync(
    weztermBin(),
    [
      'cli', 'split-pane',
      '--right',
      '--percent', String(pct),
      '--cwd', cwd,
      '--',
      nodeBin, binPath, 'sidebar', '--session', sessionId, '--cwd', cwd, '--backend', 'wezterm', '--left-target', leftPane, '--unfocused',
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] }
  );
  focusWezTermLeft(leftPane);

  execFileSync(
    nodeBin,
    [binPath, 'run', '--session', sessionId, '--cwd', cwd, '--backend', 'wezterm', '--left-target', leftPane, ...(agyArgs.length > 0 ? ['--', ...agyArgs] : [])],
    { stdio: 'inherit' }
  );
}

export function sendInputToWezTermLeft(text, leftTarget) {
  if (!leftTarget) return copyToClipboard(text) ? 'copied' : 'failed';
  const res = spawnSync(weztermBin(), ['cli', 'send-text', '--pane-id', leftTarget, '--no-paste'], {
    input: text,
    timeout: 1500,
  });
  return !res.error && res.status === 0 ? 'sent' : (copyToClipboard(text) ? 'copied' : 'failed');
}

export function focusWezTermLeft(leftTarget) {
  if (!leftTarget) return;
  spawnSync(weztermBin(), ['cli', 'activate-pane', '--pane-id', leftTarget], { stdio: 'ignore', timeout: 1500 });
}
