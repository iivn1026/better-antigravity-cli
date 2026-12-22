import { copyToClipboard } from './clipboard.mjs';
import { quotePowerShell } from '../install/shell.mjs';

export function standaloneCommands({ binPath, sessionId, cwd, agyArgs = [] }, platform = process.platform) {
  const powershell = platform === 'win32';
  const quote = powershell ? quotePowerShell : value => "'" + String(value).replaceAll("'", "'\\''") + "'";
  const prefix = (powershell ? '& ' : '') + quote(process.execPath) + ' ' + quote(binPath);
  const shared = '--session ' + quote(sessionId) + ' --cwd ' + quote(cwd) + ' --backend standalone';
  const passThrough = agyArgs.length ? ' ' + ['--', ...agyArgs].map(quote).join(' ') : '';
  return {
    left: prefix + ' run ' + shared + passThrough,
    right: prefix + ' sidebar ' + shared,
  };
}

export function launchStandalone(opts) {
  const { left, right } = standaloneCommands(opts);
  const windows = process.platform === 'win32';
  process.stdout.write([
    '',
    '  agy-deck standalone mode (works in any terminal):',
    windows ? '  Run one command in each PowerShell pane:' : '  Run one command in each shell pane:',
    '',
    `  Left  (1/2/3): ${left}`,
    `  Right (4/5):   ${right}`,
    '',
    windows
      ? '  Windows Terminal can split panes automatically when wt.exe is available.'
      : '  Install tmux or launch inside iTerm2 or WezTerm for automatic splitting.',
    '',
  ].join('\n'));
}

export function sendInputToStandaloneLeft(text) {
  return copyToClipboard(text) ? 'copied' : 'failed';
}
