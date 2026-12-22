import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export function getHomeDir(env = process.env) {
  return env.AGY_DECK_HOME || homedir();
}

export function getAppDataDir(env = process.env) {
  if (env.AGY_APP_DATA) return env.AGY_APP_DATA;
  return join(getHomeDir(env), '.gemini', 'antigravity-cli');
}

export function getConfigDir(env = process.env) {
  if (env.AGY_CONFIG_DIR) return env.AGY_CONFIG_DIR;
  if (process.platform === 'win32' && env.APPDATA && !env.AGY_DECK_HOME) {
    return join(env.APPDATA, 'agy-deck');
  }
  return join(getHomeDir(env), '.config', 'agy-deck');
}

export function getPluginDir(env = process.env) {
  if (env.AGY_PLUGIN_DIR) return env.AGY_PLUGIN_DIR;
  return join(getHomeDir(env), '.gemini', 'config', 'plugins', 'agy-deck');
}

export function getSettingsPath(env = process.env) {
  return join(getAppDataDir(env), 'settings.json');
}

export function getRuntimeBaseDir(env = process.env) {
  return join(getConfigDir(env), 'runtime');
}

export function sanitizeSessionId(id) {
  if (!id || typeof id !== 'string') return 'default';
  return id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'default';
}

export function getRuntimeDir(sessionId, env = process.env) {
  if (env.AGY_DECK_RUNTIME_DIR && !sessionId) return env.AGY_DECK_RUNTIME_DIR;
  const sid = sanitizeSessionId(sessionId || env.AGY_DECK_SESSION || 'default');
  return join(getRuntimeBaseDir(env), sid);
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath, data) {
  ensureDir(dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmp, filePath);
}

export function shortenHome(targetPath, env = process.env) {
  if (!targetPath || typeof targetPath !== 'string') return '';
  const home = homedir();
  if (home && targetPath === home) return '~';
  if (home && targetPath.startsWith(home + (process.platform === 'win32' ? '\\' : '/'))) {
    return '~' + targetPath.slice(home.length);
  }
  return targetPath;
}
