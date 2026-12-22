import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CAPTURE = fileURLToPath(new URL('../plugin/capture.mjs', import.meta.url));

function invokeHook(env, payload) {
  const cleanEnv = { ...process.env, ...env };
  delete cleanEnv.AGY_DECK_RUNTIME_DIR;
  const res = spawnSync(process.execPath, [CAPTURE], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: cleanEnv,
  });
  assert.equal(res.status, 0);
  assert.equal(res.stdout, '{}\n', 'Hook stdout MUST strictly be {}\n');
}

test('hook observer captures update_steps, touchedFiles, and timeline while returning {}', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-hook-'));
  const env = { AGY_CONFIG_DIR: tmp, AGY_DECK_SESSION: 'test-sess' };
  try {
    invokeHook(env, {
      hookEventName: 'SessionStart',
      conversationId: 'conv-hook-1',
      cwd: '/tmp/demo',
      modelName: 'auto',
    });

    invokeHook(env, {
      hookEventName: 'PreToolUse',
      conversationId: 'conv-hook-1',
      stepIdx: 2,
      toolCall: {
        id: 'tc_1',
        name: 'update_steps',
        args: {
          steps: [
            { title: '设计架构', status: 'done' },
            { title: '编写测试', status: 'in_progress' },
          ],
        },
      },
    });

    invokeHook(env, {
      hookEventName: 'PreToolUse',
      conversationId: 'conv-hook-1',
      stepIdx: 3,
      toolCall: {
        id: 'tc_2',
        name: 'edit_file',
        args: { Path: '/tmp/demo/src/app.mjs' },
      },
    });

    invokeHook(env, {
      hookEventName: 'PostToolUse',
      conversationId: 'conv-hook-1',
      stepIdx: 3,
      toolCall: {
        id: 'tc_2',
        name: 'edit_file',
        args: { Path: '/tmp/demo/src/app.mjs' },
      },
    });

    const activity = JSON.parse(readFileSync(join(tmp, 'runtime', 'test-sess', 'activity.json'), 'utf8'));
    assert.equal(activity.steps.length, 2);
    assert.equal(activity.steps[0].status, 'done');
    assert.equal(activity.steps[1].title, '编写测试');
    assert.deepEqual(activity.touchedFiles, ['/tmp/demo/src/app.mjs']);
    assert.equal(activity.activeTool, null);
    assert.equal(activity.timeline.length, 1);
    assert.equal(activity.timeline[0].status, 'ok');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
