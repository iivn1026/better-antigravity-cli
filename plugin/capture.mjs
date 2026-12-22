#!/usr/bin/env node
// Self-contained zero-dependency read-only hook observer for agy-deck.
// MUST ALWAYS output strictly "{}\n" to stdout so it never blocks or modifies agy.
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const EDIT_TOOLS = new Set([
  'edit_file',
  'write_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
]);

function getConfigDir() {
  if (process.env.AGY_CONFIG_DIR) return process.env.AGY_CONFIG_DIR;
  if (process.platform === 'win32' && process.env.APPDATA && !process.env.AGY_DECK_HOME) {
    return join(process.env.APPDATA, 'agy-deck');
  }
  const home = process.env.AGY_DECK_HOME || homedir();
  return join(home, '.config', 'agy-deck');
}

function getRuntimeDir() {
  if (process.env.AGY_DECK_RUNTIME_DIR) return process.env.AGY_DECK_RUNTIME_DIR;
  if (!process.env.AGY_DECK_SESSION) return null;
  const sid = process.env.AGY_DECK_SESSION.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'default';
  return join(getConfigDir(), 'runtime', sid);
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

function writeAtomic(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${randomUUID().slice(0, 6)}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  renameSync(tmp, path);
}

function summarizeArgs(name, args) {
  if (!args || typeof args !== 'object') return '';
  if (name === 'run_command') return String(args.toolSummary || args.CommandLine || '').slice(0, 80);
  if (args.Path || args.TargetFile) return String(args.Path || args.TargetFile).split(/[\\/]/).pop() || '';
  if (args.Query || args.query) return String(args.Query || args.query).slice(0, 60);
  if (name === 'update_steps' && Array.isArray(args.steps)) return `${args.steps.length} steps`;
  return '';
}

function extractFilePath(args) {
  if (!args || typeof args !== 'object') return null;
  const p = args.Path || args.TargetFile || args.path || args.filePath;
  return typeof p === 'string' && p.length > 0 ? p : null;
}

function readStdin() {
  return new Promise(resolve => {
    const chunks = [];
    let size = 0;
    const timer = setTimeout(() => resolve(Buffer.concat(chunks).toString('utf8')), 800);
    process.stdin.on('data', c => {
      size += c.length;
      if (size <= 512 * 1024) chunks.push(c);
    });
    process.stdin.on('end', () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString('utf8')); });
    process.stdin.on('error', () => { clearTimeout(timer); resolve(''); });
  });
}

function mergeActivity(prev, payload, now) {
  const convId = typeof payload.conversationId === 'string' ? payload.conversationId : null;
  const sameConv = prev && prev.conversationId === convId;
  const state = sameConv
    ? {
        ...prev,
        recentTools: Array.isArray(prev.recentTools) ? prev.recentTools.slice(-30) : [],
        touchedFiles: Array.isArray(prev.touchedFiles) ? prev.touchedFiles.slice(-40) : [],
        steps: Array.isArray(prev.steps) ? prev.steps : [],
        timeline: Array.isArray(prev.timeline) ? prev.timeline.slice(-40) : [],
      }
    : {
        conversationId: convId,
        cwd: null,
        modelName: null,
        transcriptPath: null,
        state: 'idle',
        activeTool: null,
        recentTools: [],
        touchedFiles: [],
        steps: [],
        timeline: [],
        updatedAt: now,
      };

  if (typeof payload.cwd === 'string' && payload.cwd) state.cwd = payload.cwd;
  if (typeof payload.modelName === 'string' && payload.modelName) state.modelName = payload.modelName;
  if (typeof payload.transcriptPath === 'string' && payload.transcriptPath) state.transcriptPath = payload.transcriptPath;
  state.updatedAt = now;

  const event = payload.hookEventName;
  const tc = payload.toolCall && typeof payload.toolCall === 'object' ? payload.toolCall : null;

  if (event === 'SessionStart') {
    state.state = 'idle';
    state.activeTool = null;
  } else if (event === 'Stop') {
    state.state = 'idle';
    state.activeTool = null;
  } else if (event === 'PreToolUse' && tc) {
    const name = String(tc.name || 'tool');
    const summary = summarizeArgs(name, tc.args);
    state.state = 'tool_use';
    state.activeTool = {
      id: tc.id || null,
      name,
      summary,
      stepIdx: typeof payload.stepIdx === 'number' ? payload.stepIdx : null,
      startedAt: now,
    };

    if (name === 'update_steps' && Array.isArray(tc.args?.steps)) {
      state.steps = tc.args.steps.slice(0, 20).map(s => ({
        title: String(s?.title || '').slice(0, 100),
        status: ['pending', 'in_progress', 'done', 'skipped', 'failed'].includes(s?.status) ? s.status : 'pending',
      }));
    }

    if (EDIT_TOOLS.has(name)) {
      const fp = extractFilePath(tc.args);
      if (fp) {
        const filtered = state.touchedFiles.filter(f => f !== fp);
        filtered.unshift(fp);
        state.touchedFiles = filtered.slice(0, 40);
      }
    }

    state.recentTools.push({
      id: tc.id || null,
      name,
      summary,
      status: 'running',
      stepIdx: typeof payload.stepIdx === 'number' ? payload.stepIdx : null,
      at: now,
    });
    if (state.recentTools.length > 30) state.recentTools = state.recentTools.slice(-30);
  } else if (event === 'PostToolUse' && tc) {
    const name = String(tc.name || 'tool');
    const failed = Boolean(payload.error);
    const summary = summarizeArgs(name, tc.args);
    let durationMs = null;

    if (state.activeTool && (!tc.id || state.activeTool.id === tc.id)) {
      durationMs = Math.max(0, now - (state.activeTool.startedAt || now));
      state.activeTool = null;
    }
    state.state = 'working';

    const matchIdx = state.recentTools.findLastIndex(t => (tc.id ? t.id === tc.id : t.name === name && t.status === 'running'));
    if (matchIdx >= 0) {
      state.recentTools[matchIdx] = {
        ...state.recentTools[matchIdx],
        status: failed ? 'error' : 'ok',
        durationMs,
        error: failed ? String(payload.error).slice(0, 120) : null,
      };
    } else {
      state.recentTools.push({
        id: tc.id || null,
        name,
        summary,
        status: failed ? 'error' : 'ok',
        durationMs,
        stepIdx: typeof payload.stepIdx === 'number' ? payload.stepIdx : null,
        at: now,
      });
    }

    state.timeline.push({
      stepIdx: typeof payload.stepIdx === 'number' ? payload.stepIdx : null,
      name,
      summary,
      status: failed ? 'error' : 'ok',
      durationMs,
      at: now,
    });
    if (state.timeline.length > 40) state.timeline = state.timeline.slice(-40);
  }

  return state;
}

try {
  const raw = await readStdin();
  if (raw.trim()) {
    const payload = JSON.parse(raw);
    const now = Date.now();
    const cfgDir = getConfigDir();
    const latestPath = join(cfgDir, 'latest-activity.json');
    const rtDir = getRuntimeDir();
    const targetPaths = [latestPath];
    if (rtDir) targetPaths.push(join(rtDir, 'activity.json'));

    const prev = readJson(targetPaths[targetPaths.length - 1]) || readJson(latestPath);
    const merged = mergeActivity(prev, payload, now);
    for (const p of targetPaths) {
      writeAtomic(p, merged);
    }
  }
} catch {
  // Intentionally silent: observer hook must never disrupt agy.
}

process.stdout.write('{}\n');
