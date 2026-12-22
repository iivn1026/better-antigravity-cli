import { truncateWidth } from '../../core/text.mjs';

function workerBadge(state, theme) {
  if (state === 'working') return theme.ok('●');
  if (state === 'waiting') return theme.warn('◐');
  if (state === 'killed') return theme.err('✗');
  return theme.muted('○');
}

export function renderSwarmPane(state, width, height, theme) {
  const en = state.language === 'en';
  const swarm = state.swarm || { active: false };
  if (!swarm.active && !swarm.ended) {
    return [
      theme.muted(en ? 'No active swarm' : '蜂群未启动'),
      '',
      theme.muted(en ? 'Use /swarm to start a team.' : '使用 /swarm 启动多 Agent 协作后'),
      theme.muted(en ? 'Its board will appear here.' : '此处将自动高亮并显示略缩看板'),
    ];
  }

  const lines = [];
  if (swarm.ended) {
    const label = en ? 'Swarm ended' : '蜂群已结束';
    lines.push(theme.muted(truncateWidth([label, swarm.title].filter(Boolean).join(' · '), width)));
  } else {
    lines.push(`${theme.ok('●')} ${theme.titleActive(truncateWidth(swarm.title || 'Active Swarm', Math.max(4, width - 2)))}`);
  }
  if (swarm.goalLine) {
    lines.push(theme.muted(truncateWidth(swarm.goalLine, width)));
  }

  const members = (swarm.members || []).filter(m => !swarm.ended || m.role !== 'coordinator');
  if (members.length > 0) {
    lines.push(theme.muted(en ? `─ Members (${members.length}) ─` : `─ 成员 (${members.length}) ─`));
    const memberCap = Math.min(members.length, Math.max(2, Math.floor((height - lines.length) * 0.6)));
    for (const m of members.slice(0, memberCap)) {
      const role = m.role && m.role !== 'worker' ? theme.muted(` (${m.role})`) : '';
      lines.push(`${workerBadge(m.state, theme)} ${theme.text(truncateWidth(m.name, Math.max(4, width - 10)))}${role}`);
    }
  }

  const posts = swarm.recentPosts || [];
  if (posts.length > 0 && lines.length < height - 1) {
    lines.push(theme.muted(en ? '─ Board ─' : '─ 黑板 ─'));
    for (const p of posts.slice(-(Math.max(1, height - lines.length)))) {
      lines.push(`${theme.accent(truncateWidth(p.from, 8))}: ${theme.text(truncateWidth(p.text, Math.max(4, width - 10)))}`);
    }
  }

  return lines.slice(0, height);
}
