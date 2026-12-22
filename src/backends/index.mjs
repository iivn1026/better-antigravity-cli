import { hasTmux, launchTmux, sendInputToTmuxLeft, focusTmuxLeft } from './tmux.mjs';
import { isIterm2, launchIterm2, sendInputToIterm2Left, focusIterm2Left } from './iterm2.mjs';
import { isWezTerm, launchWezTerm, sendInputToWezTermLeft, focusWezTermLeft } from './wezterm.mjs';
import { isWindowsTerminal, launchWindowsTerminal, sendInputToWindowsTerminalLeft, focusWindowsTerminalLeft } from './wt.mjs';
import { launchStandalone, sendInputToStandaloneLeft } from './standalone.mjs';

export function detectAvailableBackends(env = process.env) {
  const list = [];
  if (hasTmux()) list.push('tmux');
  if (isIterm2(env)) list.push('iterm2');
  if (isWezTerm(env)) list.push('wezterm');
  if (isWindowsTerminal(env)) list.push('wt');
  list.push('standalone');
  return list;
}

export function detectBestBackend(preferred = 'auto', env = process.env) {
  if (preferred && preferred !== 'auto') return preferred;
  if (env.TMUX && hasTmux()) return 'tmux';
  if (isIterm2(env) && !hasTmux()) return 'iterm2';
  if (hasTmux()) return 'tmux';
  if (isIterm2(env)) return 'iterm2';
  if (isWezTerm(env)) return 'wezterm';
  if (isWindowsTerminal(env)) return 'wt';
  return 'standalone';
}

export function launchBackend(backend, opts) {
  switch (backend) {
    case 'tmux': return launchTmux(opts);
    case 'iterm2': return launchIterm2(opts);
    case 'wezterm': return launchWezTerm(opts);
    case 'wt': return launchWindowsTerminal(opts);
    default: return launchStandalone(opts);
  }
}

export function sendInputToLeft(backend, text, leftTarget) {
  switch (backend) {
    case 'tmux': return sendInputToTmuxLeft(text, leftTarget);
    case 'iterm2': return sendInputToIterm2Left(text, leftTarget);
    case 'wezterm': return sendInputToWezTermLeft(text, leftTarget);
    case 'wt': return sendInputToWindowsTerminalLeft(text);
    default: return sendInputToStandaloneLeft(text);
  }
}

export function focusLeftPane(backend, leftTarget) {
  switch (backend) {
    case 'tmux': return focusTmuxLeft(leftTarget);
    case 'iterm2': return focusIterm2Left(leftTarget);
    case 'wezterm': return focusWezTermLeft(leftTarget);
    case 'wt': return focusWindowsTerminalLeft();
    default: return undefined;
  }
}
