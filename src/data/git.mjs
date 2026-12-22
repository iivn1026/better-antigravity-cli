import { execFileSync } from 'node:child_process';

function runGit(cwd, args, timeout = 1500) {
  try {
    return execFileSync('git', args, {
      cwd,
      timeout,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trimEnd();
  } catch {
    return null;
  }
}

export function readGitInfo(cwd) {
  const statusRaw = runGit(cwd, ['-c', 'core.quotepath=false', 'status', '--porcelain=v2', '-b']);
  if (statusRaw === null) {
    return {
      isRepo: false,
      branch: null,
      ahead: 0,
      behind: 0,
      files: [],
      branches: [],
      commits: [],
    };
  }

  let branch = 'HEAD';
  let ahead = 0;
  let behind = 0;
  const files = [];

  for (const line of statusRaw.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith('# branch.head ')) {
      branch = line.slice('# branch.head '.length).trim();
    } else if (line.startsWith('# branch.ab ')) {
      const m = line.match(/\+(\d+)\s+-(\d+)/);
      if (m) {
        ahead = Number(m[1]);
        behind = Number(m[2]);
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const parts = line.split(' ');
      const xy = parts[1] || '??';
      const filePath = parts.slice(line.startsWith('2 ') ? 9 : 8).join(' ');
      files.push({ code: xy.replace(/\./g, ' ').trim() || 'M', path: filePath });
    } else if (line.startsWith('? ')) {
      files.push({ code: '?', path: line.slice(2) });
    }
  }

  const branchRaw = runGit(cwd, ['branch', '--format=%(HEAD)\t%(refname:short)']) || '';
  const branches = branchRaw
    .split(/\r?\n/)
    .filter(Boolean)
    .map(l => {
      const [head, name] = l.split('\t');
      return { name: name || '', current: head === '*' };
    })
    .filter(b => b.name);

  const logRaw = runGit(cwd, ['log', '-n', '6', '--pretty=format:%h\t%s']) || '';
  const commits = logRaw
    .split(/\r?\n/)
    .filter(Boolean)
    .map(l => {
      const [hash, ...rest] = l.split('\t');
      return { hash, subject: rest.join('\t') };
    });

  return {
    isRepo: true,
    branch,
    ahead,
    behind,
    files: files.slice(0, 40),
    branches: branches.slice(0, 30),
    commits,
  };
}

export function readFileDiffSummary(cwd, filePath) {
  if (!filePath) return '';
  const diff = runGit(cwd, ['diff', '--stat', '--', filePath]) ||
    runGit(cwd, ['diff', '--cached', '--stat', '--', filePath]) ||
    '';
  if (diff) return diff;
  const full = runGit(cwd, ['diff', '-U1', '--', filePath]);
  return full ? full.split(/\r?\n/).slice(0, 8).join('\n') : '(untracked or no text diff)';
}

export function checkoutBranch(cwd, branch) {
  if (!branch) return { ok: false, error: 'Missing branch' };
  try {
    execFileSync('git', ['checkout', branch], {
      cwd,
      timeout: 4000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.stderr || err?.message || 'checkout failed').trim().slice(0, 80) };
  }
}
