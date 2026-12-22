import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe } from '../core/paths.mjs';

const finishedStates = new Set([
  'killed', 'terminated', 'stopped', 'done', 'completed', 'finished', 'failed',
  'cancelled', 'canceled', 'exited', 'shutdown', 'closed', 'succeeded',
]);

function memberState(member) {
  if (member.killed === true) return 'killed';
  const phase = String(member.phase || member.state || member.status || member.desired_state || 'unknown').trim().toLowerCase();
  return phase === 'running' ? 'working' : phase;
}

export function readSwarmState(appDataDir, convId) {
  if (!appDataDir || !convId) return { active: false, members: [], recentPosts: [], threads: [] };
  const swarmDir = join(appDataDir, 'brain', convId, '.system_generated', 'swarm');
  if (!existsSync(swarmDir)) return { active: false, members: [], recentPosts: [], threads: [] };

  const plan = readJsonSafe(join(swarmDir, 'plan.json'), null);
  const membersRaw = readJsonSafe(join(swarmDir, 'members.json'), null);
  const boardPath = join(swarmDir, 'board.jsonl');

  const roster = membersRaw?.members ?? membersRaw ?? {};
  const members = [];
  for (const [key, member] of Object.entries(roster)) {
    if (!member || typeof member !== 'object' || Array.isArray(member)) continue;
    const name = String(member.name || (Array.isArray(roster) ? member.id || 'worker' : key));
    const role = member.role || (name === 'coordinator' ? 'coordinator' : 'worker');
    members.push({
      name,
      role: String(role).toLowerCase(),
      model: String(member.model || member.applied_model || member.desired_model || ''),
      state: memberState(member),
    });
  }

  // agy keeps the coordinator, plan and board on disk after the workers exit.
  const workers = members.filter(member => member.role !== 'coordinator');
  const active = workers.some(member => member.state !== 'unknown' && !finishedStates.has(member.state));
  const ended = workers.length > 0 && workers.every(member => finishedStates.has(member.state));

  const recentPosts = [];
  if (existsSync(boardPath)) {
    try {
      const lines = readFileSync(boardPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
      for (const line of lines.slice(-6)) {
        try {
          const p = JSON.parse(line);
          recentPosts.push({
            seq: p.seq ?? recentPosts.length + 1,
            from: String(p.from || p.agent || p.sender || p.author || 'member'),
            text: String(p.text || p.message || p.content || '').replace(/\s+/g, ' ').trim().slice(0, 100),
            ts: p.ts || p.time || p.timestamp || null,
          });
        } catch {}
      }
    } catch {}
  }

  return {
    active,
    ended,
    title: String(plan?.goal?.title || membersRaw?.title || (active ? 'Active Swarm' : '')),
    goalLine: plan?.goal?.line ? String(plan.goal.line) : '',
    threads: Array.isArray(plan?.threads) ? plan.threads.slice(0, 6) : [],
    members,
    recentPosts: recentPosts.slice(-4),
  };
}
