import { execFileSync, spawnSync } from 'node:child_process';
import { copyToClipboard } from './clipboard.mjs';

function shQuote(str) {
  return `'${String(str).replace(/'/g, `'\\''`)}'`;
}

export function isIterm2(env = process.env) {
  return process.platform === 'darwin' && env.TERM_PROGRAM === 'iTerm.app';
}

export function launchIterm2({ binPath, sessionId, cwd, agyArgs = [] }) {
  const nodeBin = process.execPath;
  const sidebarCmd = [shQuote(nodeBin), shQuote(binPath), 'sidebar', '--session', shQuote(sessionId),
    '--cwd', shQuote(cwd), '--backend', 'iterm2', '--unfocused'].join(' ');

  const script = `
on run argv
  set sidebarCmd to item 1 of argv
  tell application "iTerm"
    set leftSess to current session of current window
    set leftId to unique ID of leftSess
    tell leftSess to set rightSess to (split vertically with default profile)
    tell rightSess to write text (sidebarCmd & " --left-target " & quoted form of leftId)
    tell leftSess to select
    return leftId
  end tell
end run
`;
  const leftId = execFileSync('osascript', ['-e', script, sidebarCmd], { encoding: 'utf8' }).trim();
  // Launch directly so the left pane retains the invoking shell's PATH and arguments.
  execFileSync(nodeBin, [
    binPath, 'run', '--session', sessionId, '--cwd', cwd, '--backend', 'iterm2',
    '--left-target', leftId, ...(agyArgs.length ? ['--', ...agyArgs] : []),
  ], { stdio: 'inherit' });
}

export function sendInputToIterm2Left(text, leftTarget) {
  if (!leftTarget) return copyToClipboard(text) ? 'copied' : 'failed';
  const script = `
tell application "iTerm"
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if unique ID of s is ${JSON.stringify(leftTarget)} then
          tell s to write text ${JSON.stringify(text)} newline NO
          return "ok"
        end if
      end repeat
    end repeat
  end repeat
end tell
`;
  const res = spawnSync('osascript', ['-e', script], { encoding: 'utf8', timeout: 2500 });
  if (!res.error && res.status === 0 && (res.stdout || '').includes('ok')) return 'sent';
  return copyToClipboard(text) ? 'copied' : 'failed';
}

export function focusIterm2Left(leftTarget) {
  if (!leftTarget) return;
  const script = `
tell application "iTerm"
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if unique ID of s is ${JSON.stringify(leftTarget)} then
          select s
          return
        end if
      end repeat
    end repeat
  end repeat
end tell
`;
  spawnSync('osascript', ['-e', script], { stdio: 'ignore', timeout: 2000 });
}
