import { existsSync, openSync, readSync, closeSync, statSync } from 'node:fs';
import { join } from 'node:path';

function readTailLines(filePath, maxBytes = 64 * 1024) {
  try {
    const st = statSync(filePath);
    if (st.size === 0) return [];
    const start = Math.max(0, st.size - maxBytes);
    const len = st.size - start;
    const buf = Buffer.alloc(len);
    const fd = openSync(filePath, 'r');
    try {
      readSync(fd, buf, 0, len, start);
    } finally {
      closeSync(fd);
    }
    const text = buf.toString('utf8');
    const lines = text.split(/\r?\n/).filter(Boolean);
    return start > 0 ? lines.slice(1) : lines;
  } catch {
    return [];
  }
}

export function readTranscriptTimeline(appDataDir, convId, limit = 20) {
  if (!appDataDir || !convId) return [];
  const p = join(appDataDir, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!existsSync(p)) return [];

  const events = [];
  for (const line of readTailLines(p)) {
    try {
      const obj = JSON.parse(line);
      if (obj.type === 'PLANNER_RESPONSE' && Array.isArray(obj.tool_calls)) {
        for (const tc of obj.tool_calls) {
          events.push({
            stepIdx: typeof obj.step_index === 'number' ? obj.step_index : null,
            name: String(tc.name || tc.tool || 'tool'),
            summary: String(tc.args?.toolSummary || tc.args?.Path || '').slice(0, 60),
            status: 'ok',
            durationMs: null,
          });
        }
      } else if (obj.type === 'USER_INPUT' && obj.content) {
        events.push({
          stepIdx: typeof obj.step_index === 'number' ? obj.step_index : null,
          name: 'user',
          summary: String(obj.content).replace(/\s+/g, ' ').trim().slice(0, 50),
          status: 'ok',
          durationMs: null,
        });
      }
    } catch {}
  }
  return events.slice(-limit);
}

export function readStepsState({ activity, appDataDir, convId }) {
  const steps = Array.isArray(activity?.steps) ? activity.steps : [];
  let timeline = Array.isArray(activity?.timeline) ? activity.timeline : [];
  if (timeline.length === 0 && appDataDir && convId) {
    timeline = readTranscriptTimeline(appDataDir, convId, 20);
  }
  const doneCount = steps.filter(s => s.status === 'done').length;
  return {
    steps,
    doneCount,
    totalCount: steps.length,
    timeline: timeline.slice(-20).reverse(),
  };
}
