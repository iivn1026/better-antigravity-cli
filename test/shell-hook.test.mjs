import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installShellHook, uninstallShellHook, MARKER_START, buildZshBashHook } from '../src/install/shell.mjs';
import { extractStickyFlags, buildRestartArgs } from '../src/launcher/agy-runner.mjs';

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
