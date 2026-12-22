#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { conversationOwner } from '../src/data/history.mjs';
import { loadConfig, saveConfig } from '../src/core/config.mjs';
import { isValidTheme, themeNames } from '../src/core/themes.mjs';
import { detectBestBackend, launchBackend } from '../src/backends/index.mjs';
import { handleTmuxCycle, hasTmux } from '../src/backends/tmux.mjs';
import { runStatusLineCli } from '../src/statusline/index.mjs';
import { runAgyRunner } from '../src/launcher/agy-runner.mjs';
import { runSidebarCli } from '../src/tui/sidebar.mjs';
import { runCockpitCli } from '../src/tui/cockpit.mjs';
import { runFramedNativeCli } from '../src/tui/framed-native.mjs';
import { BIN_PATH, installDeck, runDoctor, uninstallDeck } from '../src/install/index.mjs';
import { getDefaultShellRc, installShellHook, uninstallShellHook } from '../src/install/shell.mjs';

const VERSION = '0.5.0';
const HELP = `agy-deck v${VERSION} — Terminal interface for Antigravity CLI

Usage:
  agy-deck [options] [-- agy args...]   Use framed mode with tmux or an available split backend
  agy-deck --split [options]            Launch unframed split-pane mode (tmux/iterm2/wezterm/wt/standalone)
  agy-deck --acp [options]              Launch optional single-terminal ACP cockpit
  agy-deck run [options] [-- agy args]  Run native agy runner
  agy-deck sidebar [options]            Run right dual-card TUI pane (split mode)
  agy-deck statusline [options]         Render Area 3 statusLine card (official stdin JSON)
  agy-deck install                      Install optional read-only plugin & backup/set statusLine
  agy-deck uninstall                    Remove plugin & restore original statusLine
  agy-deck install-shell                Make \`agy\` (incl. -c, --dangerously-skip-permissions, etc.) launch agy-deck
  agy-deck uninstall-shell              Remove the \`agy\` shell wrapper cleanly
  agy-deck doctor                       Check Node, sqlite, agy, tmux, and backends
  agy-deck language [zh|en]             Show or set the interface language
  agy-deck theme [name]                 Show or set theme (${themeNames.join(' | ')})

Framed mode shortcuts:
  F3        Cycle focus: 1/2 -> 4 -> 5 -> 1/2
  F4        Open or close settings
  Left/Right or Alt+1-4    Switch sidebar tabs
  Enter     Browse a directory or insert a file path in Files
  Ctrl+G    Change directory in Files or Bookmarks
  Esc       Return to native agy (1/2) & unify all 5 card borders

Options:
  --split             Use unframed split-pane backend
  --acp               Use optional ACP mode
  --silent            Write telemetry snapshot without printing statusLine card
  --silent-statusline Run agy-runner with --silent statusLine
  --backend <auto|tmux|iterm2|wezterm|wt|standalone>
  --session <id>      Runtime session ID
  --cwd <dir>         Initial working directory
  --demo              Use synthetic offline data
  --snapshot          Print a single rendered frame and exit
  --unfocused         Render sidebar snapshot with unified unfocused borders
  --focus <2|4|5>     Initial focused card for snapshot
  --width <cols>      Override width for statusline/snapshot
  --height <rows>     Override height for snapshot
  --no-color          Disable ANSI color output
  --help, -h          Show this help
  --version, -v       Show version
`;

function parseFlags(args) {
  const opts = { rest: [] };
  let afterDash = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (afterDash) { opts.rest.push(a); continue; }
    if (a === '--') { afterDash = true; continue; }
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--version' || a === '-v') opts.version = true;
    else if (a === '--acp') opts.acp = true;
    else if (a === '--split') opts.split = true;
    else if (a === '--silent') opts.silent = true;
    else if (a === '--silent-statusline') opts.silentStatusLine = true;
    else if (a === '--demo') opts.demo = true;
    else if (a === '--snapshot') opts.snapshot = true;
    else if (a === '--unfocused') opts.unfocused = true;
    else if (a === '--no-color') opts.noColor = true;
    else if (a === '--preview') opts.preview = true;
    else if (a === '--backend') opts.backend = args[++i];
    else if (a === '--session') opts.session = args[++i];
    else if (a === '--cwd') opts.cwd = args[++i];
    else if (a === '--left-target') opts.leftTarget = args[++i];
    else if (a === '--theme') opts.theme = args[++i];
    else if (a === '--style') opts.style = args[++i];
    else if (a === '--width') opts.width = Number(args[++i]);
    else if (a === '--height') opts.height = Number(args[++i]);
    else if (a === '--focus') opts.focus = Number(args[++i]);
    else opts.rest.push(a);
  }
  return opts;
}

const rawArgs = process.argv.slice(2);
const sub = rawArgs[0] && !rawArgs[0].startsWith('-') ? rawArgs[0] : 'launch';
const subArgs = sub === 'launch' ? rawArgs : rawArgs.slice(1);
const opts = parseFlags(subArgs);

if (opts.version) {
  process.stdout.write(`agy-deck ${VERSION}\n`);
  process.exit(0);
}
if (opts.help) {
  process.stdout.write(HELP);
  process.exit(0);
}

const cfg = loadConfig();

if (sub === '_tmux-cycle') {
  const [runtimeDir, tmuxSession, leftPaneId, rightPaneId] = opts.rest;
  handleTmuxCycle({ runtimeDir, tmuxSession, leftPaneId, rightPaneId });
} else if (sub === 'statusline') {
  const slArgs = [];
  if (opts.preview) slArgs.push('--preview');
  if (opts.noColor) slArgs.push('--no-color');
  if (opts.silent) slArgs.push('--silent');
  if (opts.width) slArgs.push('--width', String(opts.width));
  if (opts.theme) slArgs.push('--theme', opts.theme);
  if (opts.style) slArgs.push('--style', opts.style);
  if (opts.backend) slArgs.push('--backend', opts.backend);
  await runStatusLineCli(slArgs);
} else if (sub === 'run') {
  await runAgyRunner({
    sessionId: opts.session || process.env.AGY_DECK_SESSION || randomUUID().slice(0, 8),
    initialCwd: resolve(opts.cwd || process.cwd()),
    initialArgs: opts.rest,
    backend: opts.backend || process.env.AGY_DECK_BACKEND || 'standalone',
    leftTarget: opts.leftTarget || process.env.AGY_DECK_LEFT_TARGET || '',
    silentStatusLine: Boolean(opts.silentStatusLine),
  });
} else if (sub === 'sidebar') {
  await runSidebarCli({
    sessionId: opts.session || process.env.AGY_DECK_SESSION || 'default',
    cwd: resolve(opts.cwd || process.cwd()),
    backend: opts.backend || process.env.AGY_DECK_BACKEND || 'standalone',
    leftTarget: opts.leftTarget || process.env.AGY_DECK_LEFT_TARGET || '',
    demo: Boolean(opts.demo),
    snapshot: Boolean(opts.snapshot),
    unfocused: Boolean(opts.unfocused),
    noColor: Boolean(opts.noColor),
    width: opts.width || null,
    height: opts.height || null,
    focusArea: opts.focus === 5 ? 5 : 4,
  });
} else if (sub === 'install') {
  const res = installDeck();
  process.stdout.write([
    'agy-deck installed cleanly (zero client patching):',
    `  Plugin:     ${res.pluginDir}`,
    `  Settings:   ${res.settingsPath}`,
    `  Backup:     ${res.backupPath}`,
    `  statusLine: ${res.command}`,
    '',
    'Run `agy-deck uninstall` anytime to restore your exact original statusLine.',
    '',
  ].join('\n'));
} else if (sub === 'install-shell') {
  const res = installShellHook(getDefaultShellRc(), { nodeBin: process.execPath, binPath: BIN_PATH });
  process.stdout.write([
    `agy-deck shell hook installed in ${res.rcPath}`,
    'Open a new terminal to load the shell hook.',
    'Interactive agy commands now use agy-deck.',
    'Use `agy --raw ...` anytime to bypass to bare native agy.',
    '',
  ].join('\n'));
} else if (sub === 'uninstall-shell') {
  const res = uninstallShellHook(getDefaultShellRc());
  process.stdout.write(`agy-deck shell hook ${res.removed ? 'removed from' : 'not found in'} ${res.rcPath}\n`);
} else if (sub === 'uninstall') {
  const res = uninstallDeck();
  process.stdout.write([
    'agy-deck uninstalled:',
    `  Removed plugin: ${res.pluginDir}`,
    `  Restored statusLine: ${res.restored ? 'yes' : 'no backup found'}`,
    '',
  ].join('\n'));
} else if (sub === 'doctor') {
  const { ok, checks } = await runDoctor();
  for (const c of checks) {
    process.stdout.write(`${c.ok ? 'OK  ' : 'WARN'} ${c.name.padEnd(12)} ${c.detail}\n`);
  }
  process.exitCode = ok ? 0 : 1;
} else if (sub === 'language') {
  const language = opts.rest[0];
  if (!language) process.stdout.write(cfg.language + '\n');
  else if (language === 'en' || language === 'zh') saveConfig({ language });
  else {
    process.stderr.write('Expected zh or en.\n');
    process.exitCode = 1;
  }
} else if (sub === 'theme') {
  const name = opts.rest[0];
  if (!name) {
    process.stdout.write(`Current theme: ${cfg.theme}\nAvailable: ${themeNames.join(', ')}\n`);
  } else if (!isValidTheme(name)) {
    process.stderr.write(`Unknown theme '${name}'. Available: ${themeNames.join(', ')}\n`);
    process.exitCode = 1;
  } else {
    saveConfig({ theme: name });
    process.stdout.write(`Theme set to: ${name}\n`);
  }
} else if (opts.acp) {
  await runCockpitCli({
    cwd: resolve(opts.cwd || process.cwd()),
    demo: Boolean(opts.demo),
    snapshot: Boolean(opts.snapshot),
    noColor: Boolean(opts.noColor),
    width: opts.width || null,
    height: opts.height || null,
    focusArea: [2, 4, 5].includes(opts.focus) ? opts.focus : 2,
  });
} else if (opts.backend && !['auto', 'tmux', 'iterm2', 'wezterm', 'wt', 'standalone'].includes(opts.backend)) {
  process.stderr.write('Unknown backend. See agy-deck --help.\n');
  process.exitCode = 1;
} else if (!opts.split && (opts.demo || opts.snapshot || ((!opts.backend || opts.backend === 'auto') && hasTmux()))) {
  if (!opts.demo && !opts.snapshot) {
    const resume = opts.rest.findIndex(arg => /^(?:-r|--resume|--conversation)(?:=|$)/.test(arg));
    if (resume >= 0) {
      const id = opts.rest[resume].split('=')[1] || opts.rest[resume + 1];
      if (conversationOwner(id)) {
        process.stderr.write(cfg.language === 'en'
          ? 'This conversation is already open. Return to its window.\n'
          : '该对话已打开，请返回原窗口继续。\n');
        process.exit(1);
      }
    }
  }
  await runFramedNativeCli({
    binPath: BIN_PATH,
    sessionId: opts.session || randomUUID().slice(0, 8),
    cwd: resolve(opts.cwd || process.cwd()),
    agyArgs: opts.rest,
    demo: Boolean(opts.demo),
    snapshot: Boolean(opts.snapshot),
    noColor: Boolean(opts.noColor),
    width: opts.width || null,
    height: opts.height || null,
    focusArea: [2, 4, 5].includes(opts.focus) ? opts.focus : 2,
  });
} else {
  // Fallback / explicit --split mode
  const backend = detectBestBackend(opts.backend || cfg.preferredBackend);
  const sessionId = opts.session || randomUUID().slice(0, 8);
  const cwd = resolve(opts.cwd || process.cwd());
  launchBackend(backend, {
    binPath: BIN_PATH,
    sessionId,
    cwd,
    agyArgs: opts.rest,
    sidebarWidthPercent: cfg.sidebarWidthPercent,
  });
}
