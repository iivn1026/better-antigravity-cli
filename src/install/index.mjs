import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureDir, getConfigDir, getPluginDir, getSettingsPath, readJsonSafe, writeJsonAtomic } from '../core/paths.mjs';
import { detectAvailableBackends, detectBestBackend } from '../backends/index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(__dirname, '..', '..');
export const SOURCE_PLUGIN_DIR = join(REPO_ROOT, 'plugin');
export const BIN_PATH = join(REPO_ROOT, 'bin', 'agy-deck.mjs');

function getBackupPath(env = process.env) {
  return join(getConfigDir(env), 'backup.json');
}

export function installDeck(env = process.env) {
  const pluginDir = getPluginDir(env);
  const settingsPath = getSettingsPath(env);
  const backupPath = getBackupPath(env);

  const settings = readJsonSafe(settingsPath, existsSync(settingsPath) ? null : {});
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error(`Cannot read valid settings from ${settingsPath}`);
  }

  // 1. Copy standalone native plugin to ~/.gemini/config/plugins/agy-deck/
  ensureDir(dirname(pluginDir));
  if (existsSync(pluginDir)) rmSync(pluginDir, { recursive: true, force: true });
  cpSync(SOURCE_PLUGIN_DIR, pluginDir, { recursive: true });

  // 2. Backup existing statusLine once (never overwrite an existing backup)
  if (!existsSync(backupPath)) {
    writeJsonAtomic(backupPath, {
      backedUpAt: Date.now(),
      hadStatusLine: Object.prototype.hasOwnProperty.call(settings, 'statusLine'),
      previousStatusLine: settings.statusLine ?? null,
    });
  }

  // 3. Configure official statusLine command
  const nodeBin = process.execPath;
  const cmd = `"${nodeBin}" "${BIN_PATH}" statusline`;
  settings.statusLine = {
    type: 'command',
    command: cmd,
    enabled: true,
  };
  writeJsonAtomic(settingsPath, settings);

  return { pluginDir, settingsPath, backupPath, command: cmd };
}

export function uninstallDeck(env = process.env) {
  const pluginDir = getPluginDir(env);
  const settingsPath = getSettingsPath(env);
  const backupPath = getBackupPath(env);

  const settings = readJsonSafe(settingsPath, null);
  const backup = readJsonSafe(backupPath, null);
  let restored = false;

  if (settings && backup) {
    if (backup.hadStatusLine) {
      settings.statusLine = backup.previousStatusLine;
    } else {
      delete settings.statusLine;
    }
    writeJsonAtomic(settingsPath, settings);
    rmSync(backupPath, { force: true });
    restored = true;
  }

  if (existsSync(pluginDir)) {
    rmSync(pluginDir, { recursive: true, force: true });
  }

  return { pluginDir, settingsPath, restored };
}

export async function runDoctor(env = process.env) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  add('node', nodeMajor >= 20, `${process.version} (requires >=20)`);

  let hasNodeSqlite = false;
  try {
    const sqlite = await import('node:sqlite');
    hasNodeSqlite = typeof sqlite.DatabaseSync === 'function';
  } catch {}
  add('node:sqlite', true, hasNodeSqlite ? 'built-in available' : 'missing (will fallback to sqlite3 CLI)');

  const agyRes = spawnSync('agy', ['--version'], { encoding: 'utf8', timeout: 2000 });
  add('agy CLI', !agyRes.error && agyRes.status === 0, !agyRes.error ? (agyRes.stdout || '').trim().split(/\r?\n/)[0] : 'not found in PATH');

  const backends = detectAvailableBackends(env);
  const best = detectBestBackend('auto', env);
  add('backends', true, `available=[${backends.join(', ')}] best=${best}`);

  const pluginDir = getPluginDir(env);
  add('plugin', existsSync(join(pluginDir, 'plugin.json')) && existsSync(join(pluginDir, 'hooks.json')),
    existsSync(pluginDir) ? `installed at ${pluginDir}` : 'not installed yet (run: agy-deck install)');

  const settings = readJsonSafe(getSettingsPath(env), {});
  const slCmd = settings?.statusLine?.command || '';
  add('statusLine', slCmd.includes('agy-deck'),
    slCmd.includes('agy-deck') ? 'configured for agy-deck' : (slCmd ? `currently: ${slCmd}` : 'not configured'));

  const ok = checks.filter(c => c.name === 'node' || c.name === 'agy CLI').every(c => c.ok);
  return { ok, checks };
}
