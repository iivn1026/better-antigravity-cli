import { valueFlags } from '../launcher/arguments.mjs';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

export const MARKER_START = '# >>> agy-deck shell hook >>>';
export const MARKER_END = '# <<< agy-deck shell hook <<<';

export function quotePowerShell(value) {
  return "'" + String(value).replaceAll("'", "''") + "'";
}

function getPowerShellProfile(env) {
  // Resolve the actual Documents folder (it may be redirected to OneDrive).
  const usesPwsh = /[\\/]PowerShell[\\/]Modules/i.test(env.PSModulePath || '');
  const shells = usesPwsh ? ['pwsh.exe', 'powershell.exe'] : ['powershell.exe', 'pwsh.exe'];
  for (const shell of shells) {
    const profile = spawnSync(shell, [
      '-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8; $PROFILE.CurrentUserCurrentHost',
    ], { env, encoding: 'utf8', windowsHide: true, timeout: 5000 });
    if (profile.status === 0 && profile.stdout.trim()) return profile.stdout.trim();
  }
  throw new Error('PowerShell profile unavailable. Set AGY_DECK_SHELL_RC to a .ps1 profile path.');
}

export function getDefaultShellRc(env = process.env) {
  if (env.AGY_DECK_SHELL_RC) return env.AGY_DECK_SHELL_RC;
  const shell = String(env.SHELL || '');
  if (process.platform === 'win32' && !/\b(?:bash|zsh)(?:\.exe)?$/i.test(shell)) return getPowerShellProfile(env);
  const home = env.HOME || homedir();
  if (shell.includes('bash') || (!shell && process.platform === 'linux')) return join(home, '.bashrc');
  return join(env.ZDOTDIR || home, '.zshrc');
}

// Bash login shells read the first existing login file instead of .bashrc.
export function shellProfiles(env = process.env) {
  const rc = getDefaultShellRc(env);
  if (env.AGY_DECK_SHELL_RC || !rc.endsWith('.bashrc')) return [rc];
  const login = ['.bash_profile', '.bash_login', '.profile']
    .map(name => join(dirname(rc), name)).find(existsSync);
  return [rc, login || join(dirname(rc), '.bash_profile')];
}

// Keep both shell adapters in sync. Values such as "-h" after -i are prompts.
const directCommands = [
  'acp', 'agent', 'agents', 'agentview', 'changelog', 'conversations', 'help',
  'install', 'login', 'logout', 'mcp', 'mic-serve', 'models', 'plugin', 'plugins',
  'remote-control', 'server', 'update', 'usage',
];
const directFlags = [
  '-p', '--print', '--prompt', '--help', '-h', '--version', '-v', '--hub',
  '--hub-port', '--output-format', '--input-format', '--json-schema',
];

export function buildZshBashHook({ nodeBin, binPath }) {
  const esc = s => String(s).replace(/["\\$`]/g, '\\$&');
  return [
    MARKER_START,
    'unalias agy 2>/dev/null || true',
    'agy() {',
    '  if [ "${1:-}" = "--raw" ]; then',
    '    shift',
    '    command agy "$@"',
    '    return $?',
    '  fi',
    '  if [ -n "${AGY_DECK_INSIDE:-}" ] || [ ! -t 0 ] || [ ! -t 1 ]; then',
    '    command agy "$@"',
    '    return $?',
    '  fi',
    '  case "${1:-}" in',
    `    ${directCommands.join('|')})`,
    '      command agy "$@"',
    '      return $?',
    '      ;;',
    '  esac',
    '  local _a _value=0',
    '  for _a in "$@"; do',
    '    if [ "$_value" = 1 ]; then _value=0; continue; fi',
    '    case "$_a" in',
    '      --) break ;;',
    `      ${valueFlags.join('|')}) _value=1 ;;`,
    `      ${directFlags.map(flag => flag + '|' + flag + '=*').join('|')})`,
    '        command agy "$@"',
    '        return $?',
    '        ;;',
    '    esac',
    '  done',
    `  "${esc(nodeBin)}" "${esc(binPath)}" -- "$@"`,
    '}',
    MARKER_END,
  ].join('\n');
}

export function buildPowerShellHook({ nodeBin = process.execPath, binPath }) {
  return [
    MARKER_START,
    'if (Test-Path Alias:agy) { Remove-Item Alias:agy }',
    'function agy {',
    '  $raw = $args.Count -gt 0 -and $args[0] -eq "--raw"',
    `  $direct = @(${directCommands.map(quotePowerShell).join(',')})`,
    '  $nonInteractive = $false',
    '  for ($i = 0; $i -lt $args.Count; $i++) {',
    '    if ($args[$i] -eq "--") { break }',
    `    if ($args[$i] -cmatch '^(${valueFlags.join('|')})$') { $i++; continue }`,
    `    if ($args[$i] -cmatch '^(${directFlags.join('|')})(=|$)') { $nonInteractive = $true; break }`,
    '  }',
    '  $subcommand = $args.Count -gt 0 -and $direct -contains $args[0]',
    '  if ($raw -or $env:AGY_DECK_INSIDE -or $subcommand -or $nonInteractive -or $MyInvocation.ExpectingInput -or [Console]::IsInputRedirected -or [Console]::IsOutputRedirected) {',
    '    $native = (Get-Command agy -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source',
    '    $passArgs = $args',
    '    if ($raw) { $passArgs = @($args | Select-Object -Skip 1) }',
    '    if ($MyInvocation.ExpectingInput) { $input | & $native @passArgs } else { & $native @passArgs }',
    '    return',
    '  }',
    `  & ${quotePowerShell(nodeBin)} ${quotePowerShell(binPath)} '--' @args`,
    '}',
    MARKER_END,
  ].join('\n');
}

function readProfile(rcPath) {
  const isPowerShell = /\.ps1$/i.test(rcPath);
  const bytes = existsSync(rcPath) ? readFileSync(rcPath) : Buffer.alloc(0);
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8';
  const decoded = bytes.toString(encoding);
  if (!Buffer.from(decoded, encoding).equals(bytes)) {
    throw new Error('Unsupported profile encoding. Use UTF-8 or UTF-16LE with a BOM.');
  }
  const bom = decoded.startsWith('\ufeff') || (!bytes.length && isPowerShell) ? '\ufeff' : '';
  const newline = decoded.includes('\r\n') || (!decoded && isPowerShell) ? '\r\n' : '\n';
  const text = decoded.replace(/^\ufeff/, '').replaceAll('\r\n', '\n');
  const save = value => writeFileSync(rcPath, bom + value.replaceAll('\n', newline), encoding);
  return { text, save, isPowerShell };
}

function stripExistingBlock(content) {
  const startIdx = content.indexOf(MARKER_START);
  const endIdx = content.indexOf(MARKER_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) return content;
  // Remove only the separator inserted with the block, preserving user spacing.
  const before = content.slice(0, startIdx).replace(/\n$/, '');
  const after = content.slice(endIdx + MARKER_END.length).replace(/^\n/, '');
  if (before && after && !before.endsWith('\n')) return before + '\n' + after;
  return before + after;
}

export function installShellHook(rcPath, { nodeBin = process.execPath, binPath }) {
  mkdirSync(dirname(rcPath), { recursive: true });
  const profile = readProfile(rcPath);
  const cleaned = stripExistingBlock(profile.text);
  const buildHook = profile.isPowerShell ? buildPowerShellHook : buildZshBashHook;
  let block = buildHook({ nodeBin, binPath });
  if (rcPath === join(dirname(rcPath), '.profile')) {
    block = block.replace(MARKER_START, MARKER_START + '\nif [ -n "${BASH_VERSION:-}" ]; then')
      .replace(MARKER_END, 'fi\n' + MARKER_END);
  }
  const next = (cleaned ? cleaned + '\n' : '') + block + '\n';
  profile.save(next);
  return { rcPath, installed: true };
}

export function uninstallShellHook(rcPath) {
  if (!existsSync(rcPath)) return { rcPath, removed: false };
  const profile = readProfile(rcPath);
  const next = stripExistingBlock(profile.text);
  if (next === profile.text) return { rcPath, removed: false };
  profile.save(next);
  return { rcPath, removed: true };
}
