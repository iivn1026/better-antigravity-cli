import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function discoverScripts(cwd) {
  const items = [];

  // 1. package.json scripts
  const pkgPath = join(cwd, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      if (pkg?.scripts && typeof pkg.scripts === 'object') {
        for (const [name, cmd] of Object.entries(pkg.scripts)) {
          if (typeof cmd === 'string') {
            items.push({ source: 'npm', name, command: `npm run ${name}`, preview: cmd });
          }
        }
      }
    } catch {}
  }

  // 2. Makefile targets
  for (const mkName of ['Makefile', 'makefile']) {
    const mkPath = join(cwd, mkName);
    if (!existsSync(mkPath)) continue;
    try {
      const text = readFileSync(mkPath, 'utf8');
      const seen = new Set();
      for (const line of text.split(/\r?\n/)) {
        const m = line.match(/^([a-zA-Z0-9][a-zA-Z0-9_.-]*)\s*:/);
        if (!m) continue;
        const target = m[1];
        if (target.startsWith('.') || seen.has(target)) continue;
        seen.add(target);
        items.push({ source: 'make', name: target, command: `make ${target}`, preview: `target: ${target}` });
      }
      break;
    } catch {}
  }

  // 3. pyproject.toml [project.scripts] / [tool.poetry.scripts]
  const pyPath = join(cwd, 'pyproject.toml');
  if (existsSync(pyPath)) {
    try {
      const text = readFileSync(pyPath, 'utf8');
      let section = '';
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const sec = line.match(/^\[([^\]]+)\]$/);
        if (sec) {
          section = sec[1].trim();
          continue;
        }
        if (section === 'project.scripts' || section === 'tool.poetry.scripts') {
          const kv = line.match(/^([a-zA-Z0-9_.-]+)\s*=\s*["']([^"']+)["']/);
          if (kv) {
            items.push({ source: 'py', name: kv[1], command: kv[1], preview: kv[2] });
          }
        }
      }
    } catch {}
  }

  return items.slice(0, 40);
}

export function runScriptInline(state, item, draw) {
  const output = { command: item.command, lines: [], done: false };
  state.scriptOutput = output;
  draw();
  const proc = spawn(item.command, { cwd: state.tree.rootDir, shell: true });
  const push = chunk => {
    // Esc can dismiss this run or another script can replace it before it exits.
    if (state.scriptOutput !== output) return;
    const lines = chunk.split(/\r?\n/).filter(Boolean);
    output.lines = output.lines.concat(lines).slice(-80);
    draw();
  };
  proc.stdout?.setEncoding('utf8').on('data', push);
  proc.stderr?.setEncoding('utf8').on('data', push);
  proc.on('error', error => push(error.message));
  proc.on('close', (code, signal) => {
    output.done = true;
    push(`[exit ${signal || code}]`);
  });
  return proc;
}
