/**
 * Parse raw stdin terminal sequences including Focus In/Out, F2-F5, Ctrl+], arrows, and paging.
 */
export function parseInputChunk(chunk) {
  const s = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
  const events = [];
  let i = 0;

  while (i < s.length) {
    const ch = s[i];
    if (ch === '\x1b') {
      if (s.startsWith('\x1b[I', i)) { events.push({ type: 'focus_in' }); i += 3; continue; }
      if (s.startsWith('\x1b[O', i)) { events.push({ type: 'focus_out' }); i += 3; continue; }
      // F-keys (SS3 and CSI variants)
      if (s.startsWith('\x1bOQ', i)) { events.push({ type: 'key', name: 'f2' }); i += 3; continue; }
      if (s.startsWith('\x1bOR', i)) { events.push({ type: 'key', name: 'f3' }); i += 3; continue; }
      if (s.startsWith('\x1bOS', i)) { events.push({ type: 'key', name: 'f4' }); i += 3; continue; }
      if (s.startsWith('\x1b[12~', i)) { events.push({ type: 'key', name: 'f2' }); i += 5; continue; }
      if (s.startsWith('\x1b[13~', i)) { events.push({ type: 'key', name: 'f3' }); i += 5; continue; }
      if (s.startsWith('\x1b[14~', i)) { events.push({ type: 'key', name: 'f4' }); i += 5; continue; }
      if (s.startsWith('\x1b[15~', i)) { events.push({ type: 'key', name: 'f5' }); i += 5; continue; }
      // Arrows
      if (s.startsWith('\x1b[1;2C', i)) { events.push({ type: 'key', name: 'shift_right' }); i += 6; continue; }
      if (s.startsWith('\x1b[1;2D', i)) { events.push({ type: 'key', name: 'shift_left' }); i += 6; continue; }
      if (s.startsWith('\x1b[A', i) || s.startsWith('\x1bOA', i)) { events.push({ type: 'key', name: 'up' }); i += 3; continue; }
      if (s.startsWith('\x1b[B', i) || s.startsWith('\x1bOB', i)) { events.push({ type: 'key', name: 'down' }); i += 3; continue; }
      if (s.startsWith('\x1b[C', i) || s.startsWith('\x1bOC', i)) { events.push({ type: 'key', name: 'right' }); i += 3; continue; }
      if (s.startsWith('\x1b[D', i) || s.startsWith('\x1bOD', i)) { events.push({ type: 'key', name: 'left' }); i += 3; continue; }
      if (s.startsWith('\x1b[Z', i)) { events.push({ type: 'key', name: 'shift_tab' }); i += 3; continue; }
      if (s.startsWith('\x1b[5~', i)) { events.push({ type: 'key', name: 'page_up' }); i += 4; continue; }
      if (s.startsWith('\x1b[6~', i)) { events.push({ type: 'key', name: 'page_down' }); i += 4; continue; }
      if (s.startsWith('\x1b[3~', i)) { events.push({ type: 'key', name: 'delete' }); i += 4; continue; }
      if (s.startsWith('\x1b[H', i) || s.startsWith('\x1b[1~', i)) {
        events.push({ type: 'key', name: 'home' });
        i += s.startsWith('\x1b[1~', i) ? 4 : 3;
        continue;
      }
      if (s.startsWith('\x1b[F', i) || s.startsWith('\x1b[4~', i)) {
        events.push({ type: 'key', name: 'end' });
        i += s.startsWith('\x1b[4~', i) ? 4 : 3;
        continue;
      }
      // Skip unknown CSI sequence safely
      if (s[i + 1] === '[') {
        let j = i + 2;
        while (j < s.length && s.charCodeAt(j) >= 0x20 && s.charCodeAt(j) <= 0x3f) j++;
        if (j < s.length && s.charCodeAt(j) >= 0x40 && s.charCodeAt(j) <= 0x7e) {
          i = j + 1;
          continue;
        }
      }
      events.push({ type: 'key', name: 'esc' });
      i += 1;
      continue;
    }

    if (ch === '\x03') events.push({ type: 'key', name: 'ctrl_c' });
    else if (ch === '\x07') events.push({ type: 'key', name: 'ctrl_g' });
    else if (ch === '\x1d') events.push({ type: 'key', name: 'ctrl_rb' });
    else if (ch === '\x18') events.push({ type: 'key', name: 'ctrl_x' });
    else if (ch === '\x15') events.push({ type: 'key', name: 'ctrl_u' });
    else if (ch === '\x01') events.push({ type: 'key', name: 'ctrl_a' });
    else if (ch === '\x05') events.push({ type: 'key', name: 'ctrl_e' });
    else if (ch === '\t') events.push({ type: 'key', name: 'tab' });
    else if (ch === '\r' || ch === '\n') events.push({ type: 'key', name: 'enter' });
    else if (ch === '\x7f' || ch === '\b') events.push({ type: 'key', name: 'backspace' });
    else {
      const cp = s.codePointAt(i);
      const char = String.fromCodePoint(cp);
      events.push({ type: 'key', name: char });
      i += char.length - 1;
    }
    i += 1;
  }

  return events;
}

// Ctrl+Enter in CSI u and xterm modifyOtherKeys, plus a legacy terminal fallback.
const framedKeys = new Map([
  ['\x1b[13;5u', 'ctrl_enter'],
  ['\x1b[27;5;13~', 'ctrl_enter'],
]);

// Keep native byte sequences intact, even when a read splits a mouse report or UTF-8 character.
export function createFramedInput(dispatch) {
  let pending = '';
  let timer;
  let pasting = false;
  const pasteEnd = '\x1b[201~';

  function consume(chunk, flush = false) {
    clearTimeout(timer);
    pending += chunk.toString('latin1');
    while (pending) {
      if (pasting) {
        const end = pending.indexOf(pasteEnd);
        if (end < 0) return;
        const length = end + pasteEnd.length;
        dispatch({ type: 'paste', raw: Buffer.from(pending.slice(0, length), 'latin1') });
        pending = pending.slice(length);
        pasting = false;
        continue;
      }
      if (pending.startsWith('\x1b[200~')) {
        pasting = true;
        continue;
      }
      if (!flush && /^(?:\x1b|\x1bO|\x1b\[[0-?]*[ -/]*)$/.test(pending)) {
        timer = setTimeout(() => consume(Buffer.alloc(0), true), 45);
        return;
      }
      const token = pending.match(/^(?:\x1b\[[0-?]*[ -/]*[@-~]|\x1bO[A-Z]|\x1b[^\x1b]|[^\x00-\x1f\x7f]+|.)/s)[0];
      pending = pending.slice(token.length);
      const mouse = token.match(/^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/);
      if (mouse) {
        const [, button, x, y, action] = mouse;
        if (action === 'M' && [64, 65].includes(Number(button) & ~28)) {
          dispatch({ type: 'wheel', button: Number(button), x: Number(x), y: Number(y) });
        }
        continue;
      }
      if (token === '\x1b[I' || token === '\x1b[O') continue;
      const raw = Buffer.from(token, 'latin1');
      if (raw[0] >= 32 && raw[0] !== 127) {
        dispatch({ type: 'text', raw });
      } else {
        const alt = token.match(/^\x1b([a-z1-4/?])$/);
        const name = framedKeys.get(token) ?? parseInputChunk(raw)[0]?.name;
        dispatch({ type: 'key', raw, name: alt?.[1] || name });
      }
    }
  }
  return consume;
}
