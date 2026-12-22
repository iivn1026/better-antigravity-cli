import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installDeck, uninstallDeck } from '../src/install/index.mjs';

test('installDeck backs up original statusLine and uninstallDeck restores it losslessly', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-inst-'));
  const appData = join(tmp, 'appData');
  const configDir = join(tmp, 'config');
  const pluginDir = join(tmp, 'plugins', 'agy-deck');
  const env = {
    AGY_DECK_HOME: tmp,
    AGY_APP_DATA: appData,
    AGY_CONFIG_DIR: configDir,
    AGY_PLUGIN_DIR: pluginDir,
  };

  try {
    mkdirSync(appData, { recursive: true });
    const original = {
      model: 'Gemini 4 Neon',
      statusLine: { type: 'command', command: '/usr/bin/node /old/statusline.mjs', enabled: true },
    };
    writeFileSync(join(appData, 'settings.json'), JSON.stringify(original, null, 2));

    installDeck(env);
    assert.ok(existsSync(join(pluginDir, 'plugin.json')));
    assert.ok(existsSync(join(pluginDir, 'hooks.json')));
    assert.ok(existsSync(join(pluginDir, 'capture.mjs')));

    const afterInstall = JSON.parse(readFileSync(join(appData, 'settings.json'), 'utf8'));
    assert.ok(afterInstall.statusLine.command.includes('agy-deck'));

    uninstallDeck(env);
    assert.ok(!existsSync(pluginDir));

    const afterUninstall = JSON.parse(readFileSync(join(appData, 'settings.json'), 'utf8'));
    assert.deepEqual(afterUninstall, original);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('an invalid settings file stops installation before replacing any files', t => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-deck-invalid-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const settings = join(tmp, 'settings.json');
  writeFileSync(settings, '{bad');
  const env = { AGY_APP_DATA: tmp, AGY_DECK_HOME: tmp, AGY_CONFIG_DIR: tmp, AGY_PLUGIN_DIR: join(tmp, 'plugin') };
  assert.throws(() => installDeck(env), /valid settings/);
  assert.equal(readFileSync(settings, 'utf8'), '{bad');
  assert.equal(existsSync(env.AGY_PLUGIN_DIR), false);
});
