import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { windowsTerminalArgs } from '../src/backends/wt.mjs';
import { standaloneCommands } from '../src/backends/standalone.mjs';
import { buildPowerShellHook, installShellHook, uninstallShellHook, MARKER_START } from '../src/install/shell.mjs';

const launch = {
  binPath: "C:\\Program Files\\O'Brien\\agy-deck.mjs",
  cwd: 'C:\\项目\\demo $x',
  sessionId: 'test-wt',
  agyArgs: ['--resume', 'example', '--add-dir', 'C:\\extra folder'],
};

test('Windows Terminal splits vertically and forwards native arguments only to the left pane', () => {
  const { sidebar, runner } = windowsTerminalArgs(launch);
  assert.deepEqual(sidebar.slice(0, 9), ['-w', '0', 'split-pane', '-V', '-s', '0.40', '-d', launch.cwd, '--']);
  assert.deepEqual(sidebar.slice(-3), [';', 'move-focus', 'left']);
  assert.ok(sidebar.includes(launch.binPath));
  assert.ok(!sidebar.includes('--resume'));
  assert.deepEqual(runner.slice(-5), ['--', ...launch.agyArgs]);
  for (const args of [sidebar, runner]) {
    assert.equal(args[args.indexOf('--session') + 1], launch.sessionId);
    assert.equal(args[args.indexOf('--cwd') + 1], launch.cwd);
  }
});

test('standalone commands quote PowerShell paths and preserve native arguments', () => {
  const { left, right } = standaloneCommands(launch, 'win32');
  for (const cmd of [left, right]) {
    assert.ok(cmd.startsWith("& '"));
    assert.ok(cmd.includes("'C:\\Program Files\\O''Brien\\agy-deck.mjs'"));
    assert.ok(cmd.includes("--cwd 'C:\\项目\\demo $x'"));
  }
  assert.ok(left.endsWith("'--' '--resume' 'example' '--add-dir' 'C:\\extra folder'"));
  assert.ok(!right.includes('--resume'));
});

test('PowerShell hook preserves existing CRLF profiles in both Windows encodings', t => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-profile-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const profile = join(tmp, 'Microsoft.PowerShell_profile.ps1');
  for (const encoding of ['utf16le', 'utf8']) {
    const original = Buffer.from('\ufeff# 测试\r\n$sample = 42', encoding);
    writeFileSync(profile, original);
    installShellHook(profile, launch);
    installShellHook(profile, launch);
    const hook = readFileSync(profile, encoding);
    assert.equal(hook.split(MARKER_START).length, 2);
    assert.ok(hook.includes('function agy {'));
    assert.ok(hook.includes("O''Brien"));
    assert.ok(!hook.replaceAll('\r\n', '').includes('\n'));
    if (process.platform === 'win32') {
      const result = spawnSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        '$ErrorActionPreference = "Stop"; . $env:DECK_TEST_PROFILE; (Get-Command agy).CommandType',
      ], { encoding: 'utf8', env: { ...process.env, DECK_TEST_PROFILE: profile } });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), 'Function');
    }
    uninstallShellHook(profile);
    assert.deepEqual(readFileSync(profile), original);
  }
});

test('PowerShell forwards interactive flags through the agy function', {
  skip: process.platform !== 'win32',
}, t => {
  const tmp = mkdtempSync(join(tmpdir(), 'deck pwsh '));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const binPath = join(tmp, 'launcher.mjs');
  writeFileSync(binPath, 'console.log(JSON.stringify(process.argv.slice(2)))');
  // CI captures stdin and stdout. Simulate console handles for this routing test.
  const hook = buildPowerShellHook({ binPath })
    .replace('[Console]::IsInputRedirected', '$false')
    .replace('[Console]::IsOutputRedirected', '$false');
  const script = join(tmp, 'launch.ps1');
  writeFileSync(script, '\ufeff' + [
    '$ErrorActionPreference = "Stop"', hook, 'agy',
    'agy -c --model flash --add-dir "project folder"',
    'agy -i "-h" --sandbox', 'agy -r sample',
  ].join('\r\n'));
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', script], {
    encoding: 'utf8', env: { ...process.env, AGY_DECK_INSIDE: '' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line)), [
    ['--'], ['--', '-c', '--model', 'flash', '--add-dir', 'project folder'],
    ['--', '-i', '-h', '--sandbox'], ['--', '-r', 'sample'],
  ]);
});
