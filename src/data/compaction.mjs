import { stripAnsi } from '../core/text.mjs';

// Native agy reports the estimate before the next statusLine usage sample.
// e.g. "context 451.2k → ~24.3k (8.1k summary)".
const RESULT = /\bcontext\s+[\d,.]+[km]?\s*→\s*~\s*([\d,.]+)([km]?)\s*\([^)]{1,32}\bsummary\)/gi;

export class CompactionTracker {
  pending = null;
  completed = null;

  observe(lines, telemetry) {
    if (this.pending && this.pending.conversationId !== telemetry?.conversationId) this.pending = null;
    const text = lines.map(line => stripAnsi(line).trim()).join(' ');
    const inProgress = /Compacting conversation/i.test(text);
    const requested = /(?:^|\s)>\s*\/compact\b/i.test(text);
    if (!this.pending && !inProgress && !requested) return null;
    const match = [...text.matchAll(RESULT)].at(-1);
    if (!this.pending) {
      this.pending = {
        previous: match?.[0],
        conversationId: telemetry?.conversationId,
        usage: telemetry?.context?.usedPercentage,
      };
    }
    // Keep the request across transient blank frames between the spinner and the result.
    if (inProgress || requested) this.pending.lastSeen = Date.now();
    if (/Compaction (?:cancelled|failed)/i.test(text.slice(-300))) {
      this.pending = null;
      return null;
    }
    if (!match || match[0] === this.pending.previous) {
      if (Date.now() - this.pending.lastSeen > 5000) this.pending = null;
      return null;
    }

    const scale = { k: 1000, m: 1000000 }[match[2].toLowerCase()] || 1;
    const tokens = Number(match[1].replaceAll(',', '')) * scale;
    if (!Number.isFinite(tokens)) return null;
    this.completed = { ...this.pending, tokens, quotas: null };
    this.pending = null;
    return this.completed;
  }

  apply(telemetry) {
    const result = this.completed;
    if (!result || !telemetry) return telemetry;
    const { context, conversationId } = telemetry;
    if (conversationId !== result.conversationId ||
        (context?.usedPercentage != null && context.usedPercentage !== result.usage)) {
      this.completed = null;
      return telemetry;
    }
    const capacity = context?.capacity;
    return {
      ...telemetry,
      quotas: result.quotas ?? telemetry.quotas,
      context: capacity > 0 ? { ...context, estimated: true, usedPercentage: result.tokens * 100 / capacity } : context,
    };
  }
}
