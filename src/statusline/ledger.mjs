import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { getConfigDir, readJsonSafe, writeJsonAtomic } from '../core/paths.mjs';

const MAX_GAP_MS = 120_000;
const GENERATING = state => state === 'thinking' || state === 'working';

export function conversationKey(id) {
  if (typeof id !== 'string' || !id || id.length > 200) return null;
  return createHash('sha256').update('agy-deck:' + id).digest('hex').slice(0, 24);
}

export function ledgerPath(key, env = process.env) {
  return join(getConfigDir(env), 'ledger', `${key}.json`);
}

function emptyRecord(key, now) {
  return {
    schema: 1,
    key,
    firstSeen: now,
    lastSeen: now,
    last: null,
    genMs: 0,
    totalOutDelta: 0,
    cacheRead: 0,
    cacheBase: 0,
    turn: { startedAt: now, genMs: 0, outDelta: 0, active: false },
  };
}

const delta = (cur, prev) =>
  typeof cur === 'number' && typeof prev === 'number' && cur >= prev ? cur - prev : 0;

export function updateLedger(previous, metrics, key, now = Date.now()) {
  const rec = previous && previous.schema === 1 && previous.key === key
    ? structuredClone(previous)
    : emptyRecord(key, now);

  const prev = rec.last;
  const totalIn = metrics.totals?.input ?? null;
  const totalOut = metrics.totals?.output ?? null;
  const usageKey = [
    metrics.inputTokens ?? '',
    metrics.outputTokens ?? '',
    metrics.cacheReadTokens ?? '',
    metrics.cacheCreationTokens ?? '',
  ].join(',');

  const dOut = prev ? delta(totalOut, prev.out) : 0;
  const dGen = prev && GENERATING(prev.state) ? Math.max(0, Math.min(MAX_GAP_MS, now - prev.t)) : 0;

  if (dOut > 0) rec.totalOutDelta += dOut;
  if (dGen > 0) rec.genMs += dGen;

  if (metrics.state && GENERATING(metrics.state) && !rec.turn.active) {
    rec.turn = { startedAt: now, genMs: 0, outDelta: 0, active: true };
  }
  if (rec.turn.active) {
    rec.turn.genMs += dGen;
    rec.turn.outDelta += dOut;
  }
  if (metrics.state === 'idle' && rec.turn.active && dOut === 0) {
    rec.turn.active = false;
  }

  if (prev && usageKey !== prev.usageKey && metrics.inputTokens !== null && metrics.cacheReadTokens !== null) {
    const base = metrics.inputTokens + metrics.cacheReadTokens + (metrics.cacheCreationTokens || 0);
    if (base > 0) {
      rec.cacheRead += metrics.cacheReadTokens;
      rec.cacheBase += base;
    }
  }

  rec.lastSeen = now;
  rec.last = {
    t: now,
    state: metrics.state,
    in: totalIn,
    out: totalOut,
    usageKey,
  };

  const sessionTps = rec.genMs >= 800 && rec.totalOutDelta > 0
    ? Number((rec.totalOutDelta / (rec.genMs / 1000)).toFixed(1))
    : null;
  const turnTps = rec.turn.genMs >= 500 && rec.turn.outDelta > 0
    ? Number((rec.turn.outDelta / (rec.turn.genMs / 1000)).toFixed(1))
    : null;
  const sessionCacheRate = rec.cacheBase > 0
    ? Number(((rec.cacheRead / rec.cacheBase) * 100).toFixed(1))
    : null;

  return {
    record: rec,
    summary: {
      tps: turnTps ?? sessionTps,
      sessionTps,
      turnTps,
      sessionCacheRate,
    },
  };
}

export function loadLedger(key, env = process.env) {
  if (!key) return null;
  return readJsonSafe(ledgerPath(key, env), null);
}

export function saveLedger(record, env = process.env) {
  if (!record?.key) return;
  writeJsonAtomic(ledgerPath(record.key, env), record);
}
