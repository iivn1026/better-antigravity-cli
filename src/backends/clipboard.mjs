import { spawnSync } from 'node:child_process';

// Decode UTF-8 explicitly, independent of the active Windows console code page.
const clipboardScript = [
  '[Console]::InputEncoding = [Text.Encoding]::UTF8',
  'Set-Clipboard -Value ([Console]::In.ReadToEnd()) -ErrorAction Stop',
].join('; ');

export function copyToClipboard(text) {
  const candidates = process.platform === 'darwin'
    ? [['pbcopy', []]]
    : process.platform === 'win32'
      ? ['powershell.exe', 'pwsh.exe'].map(cmd => [cmd, ['-NoProfile', '-NonInteractive', '-Command', clipboardScript]])
      : [
          ['wl-copy', []],
          ['xclip', ['-selection', 'clipboard']],
          ['xsel', ['--clipboard', '--input']],
        ];

  for (const [cmd, args] of candidates) {
    const res = spawnSync(cmd, args, {
      input: String(text),
      encoding: 'utf8',
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
      timeout: process.platform === 'win32' ? 4000 : 1500,
    });
    if (!res.error && res.status === 0) return true;
  }
  return false;
}
