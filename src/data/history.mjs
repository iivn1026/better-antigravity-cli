import { existsSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRuntimeBaseDir, readJsonSafe } from '../core/paths.mjs';

// Runtime files outlive their processes. Only consider a live runner and a
// conversation reported since that particular native child was launched.
export function conversationOwner(id, env = process.env) {
  if (!id) return null;
  const base = getRuntimeBaseDir(env);
  let dirs;
  try {
    dirs = readdirSync(base, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    const path = join(base, dir.name);
    const runner = readJsonSafe(join(path, 'runner-state.json'), null);
    if (!runner?.running || runner.ended || !Number.isInteger(runner.pid) || runner.pid <= 0) continue;
    const telemetry = readJsonSafe(join(path, 'telemetry.json'), null);
    if (telemetry?.conversationId !== id || !(telemetry.updatedAt >= runner.updatedAt)) continue;
    try {
      process.kill(runner.pid, 0);
      return dir.name;
    } catch {
      // A closed window may have left a stale runner-state.json.
    }
  }
  return null;
}


function parseWorkspacePath(raw) {
  try {
    const entries = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const first = Array.isArray(entries) ? entries[0] : null;
    if (!first || typeof first !== 'string') return null;
    return /^file:/i.test(first) ? fileURLToPath(first) : decodeURIComponent(first);
  } catch {
    return null;
  }
}

function normalizeRow(row) {
  const workspacePath = parseWorkspacePath(row.workspace_uris);
  return {
    id: String(row.conversation_id || ''),
    title: String(row.title || row.preview || 'Untitled').replace(/\s+/g, ' ').trim(),
    steps: Number(row.step_count || 0),
    modifiedAt: row.last_modified_time || '',
    workspaceName: workspacePath ? basename(workspacePath) : '',
    workspacePath,
    status: String(row.status || ''),
  };
}

export async function readConversationHistory(appDataDir, limit = 30) {
  if (!appDataDir) return [];
  const dbPath = join(appDataDir, 'conversation_summaries.db');
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));

  // 1. Primary: Node built-in node:sqlite (read-only)
  if (existsSync(dbPath)) {
    try {
      const sqlite = await import('node:sqlite');
      if (typeof sqlite.DatabaseSync === 'function') {
        const db = new sqlite.DatabaseSync(dbPath, { readOnly: true });
        try {
          const stmt = db.prepare(
            `SELECT conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status
             FROM conversation_summaries
             WHERE parent_conversation_id = ''
             ORDER BY last_modified_time DESC
             LIMIT ?`
          );
          return stmt.all(safeLimit).map(normalizeRow).filter(r => r.id);
        } finally {
          db.close();
        }
      }
    } catch {
      // Fall through to sqlite3 CLI fallback
    }

    // 2. Fallback: system sqlite3 CLI
    try {
      const out = execFileSync(
        'sqlite3',
        [
          '-readonly',
          '-json',
          dbPath,
          `SELECT conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status FROM conversation_summaries WHERE parent_conversation_id = '' ORDER BY last_modified_time DESC LIMIT ${safeLimit};`,
        ],
        { timeout: 2000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      const rows = JSON.parse(out || '[]');
      if (Array.isArray(rows)) return rows.map(normalizeRow).filter(r => r.id);
    } catch {
      // Fall through to directory scan
    }
  }

  // 3. Last-resort fallback: scan conversations/*.db by mtime
  const convDir = join(appDataDir, 'conversations');
  if (!existsSync(convDir)) return [];
  try {
    return readdirSync(convDir)
      .filter(f => f.endsWith('.db'))
      .map(f => {
        const full = join(convDir, f);
        const st = statSync(full);
        return {
          id: f.slice(0, -3),
          title: f.slice(0, 12),
          steps: 0,
          modifiedAt: st.mtime.toISOString(),
          workspaceName: '',
          workspacePath: null,
          status: '',
        };
      })
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
      .slice(0, safeLimit);
  } catch {
    return [];
  }
}

export function relativeTimeShort(isoOrDate) {
  const t = typeof isoOrDate === 'number' ? isoOrDate : Date.parse(String(isoOrDate || '').replace(' ', 'T'));
  if (!Number.isFinite(t)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}
