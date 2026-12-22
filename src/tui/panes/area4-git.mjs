import { visibleRows } from '../renderer.mjs';
import { padRightWidth, truncateWidth } from '../../core/text.mjs';

export function renderGitPane(state, width, height, theme) {
  const en = state.language === 'en';
  const git = state.git;
  if (!git || !git.isRepo) {
    return [theme.muted(en ? 'No Git repository' : '当前目录不是 Git 仓库'), '', theme.muted(en ? 'Use Ctrl+G in Files to switch folders' : '在目录按 Ctrl+G 切换项目')];
  }

  const ab = [
    git.ahead > 0 ? theme.ok(`↑${git.ahead}`) : '',
    git.behind > 0 ? theme.warn(`↓${git.behind}`) : '',
  ].filter(Boolean).join(' ');
  const modeTag = state.gitShowBranches ? theme.warn(en ? ' [Branches]' : ' [分支]') : '';
  const lines = [`${theme.accent('⎇ ' + git.branch)}${ab ? ' ' + ab : ''}${modeTag}`];
  const bodyH = Math.max(1, height - 1);

  if (state.gitShowBranches) {
    const branches = git.branches || [];
    visibleRows(branches, bodyH, state.cursor, state.scroll).forEach(([idx, b]) => {
      const text = `${b.current ? '* ' : '  '}${b.name}`;
      const line = truncateWidth(text, width);
      lines.push(
        idx === state.cursor && state.paneFocused && state.activeArea === 4
          ? theme.highlightBg(padRightWidth(line, width))
          : (b.current ? theme.ok(line) : theme.text(line))
      );
    });
    return lines;
  }

  if (state.gitDiffText) {
    lines.push(theme.muted(en ? '─ Diff (Esc to return) ─' : '─ Diff 摘要 (Esc 返回) ─'));
    for (const d of state.gitDiffText.split(/\r?\n/).slice(0, bodyH - 1)) {
      lines.push(theme.text(truncateWidth(d, width)));
    }
    return lines;
  }

  const files = git.files || [];
  if (files.length === 0) {
    lines.push(theme.ok(en ? '✓ Working tree clean' : '✓ 工作区干净'));
    if (git.commits?.length) {
      lines.push(theme.muted(en ? 'Recent commits:' : '最近提交:'));
      for (const c of git.commits.slice(0, Math.max(1, bodyH - 2))) {
        lines.push(`${theme.accent(c.hash)} ${theme.muted(truncateWidth(c.subject, Math.max(4, width - 8)))}`);
      }
    }
    return lines;
  }

  visibleRows(files, bodyH, state.cursor, state.scroll).forEach(([idx, f]) => {
    const badge = f.code === '?' ? theme.warn('?') : theme.accent(f.code.padEnd(2));
    const raw = `${f.code.padEnd(2)} ${f.path}`;
    const line = truncateWidth(raw, width);
    if (idx === state.cursor && state.paneFocused && state.activeArea === 4) {
      lines.push(theme.highlightBg(padRightWidth(line, width)));
    } else {
      lines.push(`${badge} ${theme.text(truncateWidth(f.path, Math.max(4, width - 3)))}`);
    }
  });
  return lines;
}
