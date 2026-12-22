import { basename, join, resolve } from 'node:path';
import { getConfigDir, readJsonSafe, writeJsonAtomic } from '../core/paths.mjs';

export function getBookmarksPath(env = process.env) {
  return join(getConfigDir(env), 'bookmarks.json');
}

export function loadBookmarks(env = process.env) {
  const raw = readJsonSafe(getBookmarksPath(env), []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => item && typeof item.path === 'string' && item.path.length > 0);
}

export function toggleBookmark(dir, label = null, env = process.env) {
  const target = resolve(dir);
  const list = loadBookmarks(env);
  const idx = list.findIndex(b => b.path === target);
  if (idx >= 0) {
    list.splice(idx, 1);
    writeJsonAtomic(getBookmarksPath(env), list);
    return { added: false, list };
  }
  list.unshift({
    path: target,
    label: label || basename(target) || target,
    addedAt: Date.now(),
  });
  writeJsonAtomic(getBookmarksPath(env), list.slice(0, 50));
  return { added: true, list: list.slice(0, 50) };
}

export function removeBookmark(dir, env = process.env) {
  const target = resolve(dir);
  const list = loadBookmarks(env).filter(b => b.path !== target);
  writeJsonAtomic(getBookmarksPath(env), list);
  return list;
}
