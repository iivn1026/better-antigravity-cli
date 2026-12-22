import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shellProfiles, installShellHook, uninstallShellHook, MARKER_START, buildZshBashHook } from '../src/install/shell.mjs';
import { extractStickyFlags, buildRestartArgs } from '../src/launcher/agy-runner.mjs';
import { nativeOptions } from '../src/launcher/arguments.mjs';

test('full CLI setup installs and removes the interactive agy entry point', t => {
  const tmp = mkdtempSync(join(tmpdir(), 'deck-install-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const rc = join(tmp, process.platform === 'win32' ? 'profile.ps1' : '.zshrc');
  const bin = fileURLToPath(new URL('../bin/agy-deck.mjs', import.meta.url));
  const env = { ...process.env, AGY_DECK_HOME: tmp, AGY_DECK_SHELL_RC: rc,
    AGY_CONFIG_DIR: join(tmp, 'config'), AGY_APP_DATA: join(tmp, 'data'), AGY_PLUGIN_DIR: join(tmp, 'plugin') };
  for (const cmd of ['install', 'install-shell', 'uninstall']) {
    const result = spawnSync(process.execPath, [bin, cmd], { env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const profile = readFileSync(rc, 'utf8');
    assert.equal(profile.split(MARKER_START).length - 1, cmd === 'uninstall' ? 0 : 1);
  }
});

test('Bash login and regular shells use the same launcher', t => {
  const tmp = mkdtempSync(join(tmpdir(), 'deck-login-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const login = join(tmp, '.bash_login');
  writeFileSync(login, '');
  assert.deepEqual(shellProfiles({ HOME: tmp, SHELL: '/bin/bash' }), [join(tmp, '.bashrc'), login]);
  assert.deepEqual(shellProfiles({ HOME: tmp, SHELL: '/bin/zsh', ZDOTDIR: tmp }), [join(tmp, '.zshrc')]);
});

for (const name of ['bash', 'zsh']) {
  const available = process.platform !== 'win32' && spawnSync(name, ['--version']).status === 0;
  test(`interactive ${name} routes bare agy and agy -c to deck`, { skip: !available }, t => {
    const tmp = mkdtempSync(join(tmpdir(), 'deck-pty-'));
    t.after(() => rmSync(tmp, { recursive: true, force: true }));
    const binPath = join(tmp, 'deck.mjs');
    writeFileSync(binPath, 'console.log("DECK:" + process.argv.slice(2).join(" "))');
    const rc = join(tmp, 'profile');
    writeFileSync(rc, "alias agy='echo OLD'\n");
    installShellHook(rc, { binPath });
    const args = name === 'bash' ? ['--noprofile', '--norc'] : ['-f'];
    const result = spawnSync('python3', ['-c', 'import pty,sys; pty.spawn(sys.argv[1:])',
      name, ...args, '-ic', 'source "$1"; agy; agy -c; agy -i -h --model flash --add-dir "a b"; agy -r sample --sandbox; agy --dangerously-skip-permissions', name, rc], {
      encoding: 'utf8', timeout: 8000, env: { ...process.env, AGY_DECK_INSIDE: '' },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes('DECK:-- -i -h --model flash --add-dir a b'));
    assert.ok(result.stdout.includes('DECK:-- -r sample --sandbox'));
    assert.ok(result.stdout.includes('DECK:-- --dangerously-skip-permissions'));
    assert.match(result.stdout, /DECK:--\r?\nDECK:-- -c/);
  });
}

test('installShellHook is idempotent and uninstallShellHook restores original rc cleanly', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-sh-'));
  const rc = join(tmp, '.zshrc');
  const original = 'export FOO=bar\n# user comment\n';
  try {
    writeFileSync(rc, original, 'utf8');
    installShellHook(rc, { nodeBin: '/usr/local/bin/node', binPath: '/x/agy-deck.mjs' });
    const once = readFileSync(rc, 'utf8');
    assert.ok(once.includes(MARKER_START));
    assert.ok(once.includes('export FOO=bar'));

    // Second install must not duplicate block
    installShellHook(rc, { nodeBin: '/usr/local/bin/node', binPath: '/x/agy-deck.mjs' });
    const twice = readFileSync(rc, 'utf8');
    assert.equal(twice.split(MARKER_START).length - 1, 1);

    uninstallShellHook(rc);
    const after = readFileSync(rc, 'utf8');
    assert.equal(after, original);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('extractStickyFlags preserves --dangerously-skip-permissions and --sandbox across reloads', () => {
  const sticky = extractStickyFlags(['-c', '--dangerously-skip-permissions', '--model', 'flash']);
  assert.deepEqual(sticky, ['--dangerously-skip-permissions']);
  const next = buildRestartArgs({ action: 'reload_cd', targetDir: '/tmp' }, null, sticky);
  assert.deepEqual(next.args, ['--dangerously-skip-permissions']);
});

const shell = process.platform !== 'win32' && ['zsh', 'bash'].find(
  name => spawnSync(name, ['--version'], { stdio: 'ignore' }).status === 0
);

test('POSIX shell hook forwards raw and noninteractive arguments to the native command', { skip: !shell }, t => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-shell-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  writeFileSync(join(tmp, 'agy'), '#!/bin/sh\necho "NATIVE:$*"\n', { mode: 0o755 });
  const hook = buildZshBashHook({ nodeBin: process.execPath, binPath: '/fake/agy-deck.mjs' });
  const script = [hook, 'agy --raw', 'agy --raw --version', 'AGY_DECK_INSIDE=1 agy -c'].join('\n');
  const result = spawnSync(shell, ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, PATH: tmp + ':' + process.env.PATH },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'NATIVE:\nNATIVE:--version\nNATIVE:-c\n');
});

test('interactive option values are distinct from settings, resume and permission flags', () => {
  const args = ['-i', '--resume', '--settings={"key":"a=b"}', '-r', 'demo', '--', '--sandbox'];
  assert.deepEqual(Array.from(nativeOptions(args)), [
    { name: '-i', value: '--resume' },
    { name: '--settings', value: '{"key":"a=b"}' },
    { name: '-r', value: 'demo' },
  ]);
  assert.deepEqual(extractStickyFlags(['-i', '--dangerously-skip-permissions', '--', '--sandbox']), []);
});
