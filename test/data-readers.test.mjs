import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileTreeStore } from '../src/data/fs-tree.mjs';
import { runScriptInline, discoverScripts } from '../src/data/scripts.mjs';
import { readSwarmState } from '../src/data/swarm.mjs';
import { toggleBookmark, loadBookmarks, removeBookmark } from '../src/data/bookmarks.mjs';
import { conversationOwner, readConversationHistory } from '../src/data/history.mjs';

test('FileTreeStore ignores node_modules by default and expands dirs', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-fs-'));
  try {
    mkdirSync(join(tmp, 'src'));
    mkdirSync(join(tmp, 'node_modules'));
    writeFileSync(join(tmp, 'src', 'index.js'), '');
    writeFileSync(join(tmp, 'README.md'), '');

    const store = new FileTreeStore(tmp);
    const names = store.rows.map(r => r.name);
    assert.ok(names.includes('src'));
    assert.ok(!names.includes('node_modules'));
    assert.ok(!names.includes('index.js'));

    store.toggleExpand(join(tmp, 'src'));
    assert.ok(store.rows.map(r => r.name).includes('index.js'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('discoverScripts parses package.json, Makefile, and pyproject.toml', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-sc-'));
  try {
    writeFileSync(join(tmp, 'package.json'), JSON.stringify({ scripts: { test: 'node --test', build: 'vite build' } }));
    writeFileSync(join(tmp, 'Makefile'), 'dev:\n\techo dev\n');
    writeFileSync(join(tmp, 'pyproject.toml'), '[project.scripts]\nmycli = "pkg.cli:main"\n');

    const scripts = discoverScripts(tmp);
    assert.ok(scripts.some(s => s.source === 'npm' && s.name === 'test'));
    assert.ok(scripts.some(s => s.source === 'make' && s.name === 'dev'));
    assert.ok(scripts.some(s => s.source === 'py' && s.name === 'mycli'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('readSwarmState parses plan.json, members.json, and board.jsonl', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-sw-'));
  try {
    const swDir = join(tmp, 'brain', 'conv-1', '.system_generated', 'swarm');
    mkdirSync(swDir, { recursive: true });
    writeFileSync(join(swDir, 'plan.json'), JSON.stringify({ goal: { title: 'Test Swarm', line: 'Check board' } }));
    writeFileSync(join(swDir, 'members.json'), JSON.stringify([{ name: 'worker-1', role: 'worker', state: 'working' }]));
    writeFileSync(join(swDir, 'board.jsonl'), JSON.stringify({ seq: 1, from: 'worker-1', text: 'All green' }) + '\n');

    const st = readSwarmState(tmp, 'conv-1');
    assert.equal(st.active, true);
    assert.equal(st.title, 'Test Swarm');
    assert.equal(st.members[0].name, 'worker-1');
    assert.equal(st.recentPosts[0].text, 'All green');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('bookmarks toggle and remove persist cleanly', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-bm-'));
  const env = { AGY_CONFIG_DIR: tmp };
  try {
    toggleBookmark('/tmp/project-a', 'proj-a', env);
    assert.equal(loadBookmarks(env).length, 1);
    removeBookmark('/tmp/project-a', env);
    assert.equal(loadBookmarks(env).length, 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('readConversationHistory reads sqlite conversation_summaries read-only', async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-hist-'));
  try {
    const sqlite = await import('node:sqlite').catch(() => null);
    if (!sqlite) return t.skip('node:sqlite unavailable on this Node version');
    const db = new sqlite.DatabaseSync(join(tmp, 'conversation_summaries.db'));
    db.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id text PRIMARY KEY,
        title text NOT NULL DEFAULT "",
        preview text NOT NULL DEFAULT "",
        step_count integer NOT NULL DEFAULT 0,
        last_modified_time datetime NOT NULL,
        workspace_uris text NOT NULL,
        status text NOT NULL DEFAULT "",
        parent_conversation_id text NOT NULL DEFAULT ""
      );
    `);
    const ins = db.prepare(`INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const workspace = join(tmp, 'sample project', 'demo');
    ins.run('top-1', '主会话中文标题', '', 12, '2026-12-22 10:00:00', JSON.stringify([pathToFileURL(workspace).href]), 'idle', '');
    ins.run('child-1', '子Agent', '', 3, '2026-12-22 11:00:00', '[]', 'idle', 'top-1');
    db.close();

    const rows = await readConversationHistory(tmp, 10);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, 'top-1');
    assert.equal(rows[0].title, '主会话中文标题');
    assert.equal(rows[0].workspaceName, 'demo');
    assert.equal(rows[0].workspacePath, workspace);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('late script output cannot update a dismissed or replaced pane', async () => {
  const state = { tree: { rootDir: process.cwd() } };
  for (const replacement of [null, { lines: [], done: false }]) {
    const proc = runScriptInline(state, { command: 'node --version' }, () => {});
    state.scriptOutput = replacement;
    await new Promise(resolve => proc.once('close', resolve));
    assert.deepEqual(state.scriptOutput, replacement === null ? null : { lines: [], done: false });
  }
});

test('swarm light follows live workers even when the coordinator and board persist', t => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-workers-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const dir = join(tmp, 'brain', 'conv', '.system_generated', 'swarm');
  mkdirSync(dir, { recursive: true });
  const members = { coordinator: { role: 'coordinator', phase: 'RUNNING' } };
  const read = () => {
    writeFileSync(join(dir, 'members.json'), JSON.stringify({ title: 'Demo', members }));
    return readSwarmState(tmp, 'conv');
  };
  writeFileSync(join(dir, 'board.jsonl'), JSON.stringify({ agent: 'scout', text: 'done' }));
  assert.equal(read().active, false);
  members.scout = { role: 'worker', phase: 'RUNNING', killed: true };
  members.watcher = { role: 'worker', phase: 'RUNNING' };
  assert.equal(read().active, true);
  members.watcher.phase = 'KILLED';
  const ended = read();
  assert.equal(ended.active, false);
  assert.equal(ended.ended, true);
  assert.equal(ended.title, 'Demo');
  assert.equal(ended.recentPosts[0].from, 'scout');
  members.watcher.phase = 'RUNNING';
  assert.equal(read().active, true);
});

test('resume detects a live conversation and ignores stale snapshots after restart or exit', t => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-owner-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const env = { AGY_CONFIG_DIR: tmp };
  const dir = join(tmp, 'runtime', 'window');
  mkdirSync(dir, { recursive: true });
  const runner = { running: true, pid: process.pid, updatedAt: 10 };
  const check = () => {
    writeFileSync(join(dir, 'runner-state.json'), JSON.stringify(runner));
    return conversationOwner('example', env);
  };
  writeFileSync(join(dir, 'telemetry.json'), JSON.stringify({ conversationId: 'example', updatedAt: 20 }));
  assert.equal(check(), 'window');
  assert.equal(conversationOwner('other', env), null);
  runner.updatedAt = 30;
  assert.equal(check(), null);
  runner.updatedAt = 10;
  runner.ended = true;
  assert.equal(check(), null);
});
