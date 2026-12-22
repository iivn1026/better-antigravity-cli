import { execFile } from 'node:child_process';

/**
 * Parse tab-separated output of `agy usage`:
 *   Gemini Models\tFive Hour Limit Remaining\t54%\t2026-12-22T16:17:32Z
 *   Gemini Models\tWeekly Limit Remaining\t25%\t2026-12-24T13:43:50Z
 */
export function parseUsageOutput(stdout) {
  const quotas = [];
  for (const rawLine of String(stdout || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = line.split('\t').map(s => s.trim());
    if (cols.length < 3) continue;
    const [family, windowLabel, pctStr, resetIso] = cols;
    const m = pctStr.match(/(\d+(?:\.\d+)?)\s*%/);
    if (!m) continue;
    const remaining = Math.max(0, Math.min(100, Number(m[1])));
    const isGemini = /gemini/i.test(family);
    const is3p = /(claude|gpt|3p)/i.test(family);
    const is5h = /(five\s*hour|5\s*h)/i.test(windowLabel);
    const isWeek = /week/i.test(windowLabel);
    let id = `${family}-${windowLabel}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (isGemini && is5h) id = 'gemini-5h';
    else if (isGemini && isWeek) id = 'gemini-weekly';
    else if (is3p && is5h) id = '3p-5h';
    else if (is3p && isWeek) id = '3p-weekly';

    const resetMs = resetIso ? Date.parse(resetIso) : NaN;
    quotas.push({
      id,
      disabled: false,
      remaining,
      resetInSeconds: Number.isFinite(resetMs) ? Math.max(0, Math.round((resetMs - Date.now()) / 1000)) : null,
      resetTime: Number.isFinite(resetMs) ? resetMs : null,
    });
  }
  return quotas;
}

export function fetchAgyUsage(timeoutMs = 8000) {
  return new Promise(resolve => {
    execFile('agy', ['usage'], { timeout: timeoutMs, encoding: 'utf8' }, (err, stdout) => {
      if (err || !stdout) {
        resolve([]);
        return;
      }
      resolve(parseUsageOutput(stdout));
    });
  });
}
