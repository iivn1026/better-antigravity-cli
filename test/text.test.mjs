import test from 'node:test';
import assert from 'node:assert/strict';
import { displayWidth, padRightWidth, truncateWidth, stripAnsi } from '../src/core/text.mjs';
import { buildCardLines } from '../src/tui/renderer.mjs';
import { getTheme } from '../src/core/themes.mjs';

test('displayWidth handles ASCII, CJK, emoji, and ANSI', () => {
  assert.equal(displayWidth('abc'), 3);
  assert.equal(displayWidth('中文测试'), 8);
  assert.equal(displayWidth('a中b'), 4);
  assert.equal(displayWidth('\x1b[38;2;122;162;247m高亮\x1b[0m'), 4);
  assert.equal(displayWidth('🚀'), 2);
});

test('plain warning symbols keep the sidebar aligned with adjacent rows', () => {
  assert.equal(displayWidth('⚠︎▶©❤'), 4);
  assert.equal(displayWidth('⚠️'), 2);
  assert.equal(displayWidth('👩‍💻'), 2);
  const lines = buildCardLines({
    width: 69,
    height: 4,
    marginLeft: 0,
    borderFn: s => s,
    lines: ['\x1b[33m⚠ Conversation already open\x1b[0m', '  When you opened this conversation'],
  });
  // For these single-cell characters, count columns independently of displayWidth.
  for (const row of lines.slice(1, 3)) {
    assert.equal(stripAnsi(row).lastIndexOf('│'), 68);
  }
});

test('truncateWidth and padRightWidth respect CJK width bounds', () => {
  const s = '你好世界测试ABC';
  const trunc = truncateWidth(s, 7);
  assert.ok(displayWidth(trunc) <= 7);
  assert.ok(trunc.endsWith('…'));

  const padded = padRightWidth('中文', 10);
  assert.equal(displayWidth(padded), 10);

  // Regression test for Screenshot 2: purple ANSI bg bleed across Box 1
  const colored = padRightWidth('\x1b[48;2;130;80;160mA', 10);
  assert.ok(colored.startsWith('\x1b[48;2;130;80;160mA\x1b[0m '), `Expected ANSI reset before padding spaces, got: ${JSON.stringify(colored)}`);
  assert.equal(displayWidth(colored), 10);
});

test('buildCardLines aligns every rounded border row strictly', () => {
  const theme = getTheme('tokyo-night', true);
  const lines = buildCardLines({
    width: 34,
    height: 6,
    title: '4 [1:树] 2:枝 3:藏 4:令',
    rightMeta: '●',
    lines: ['根目录: 中文项目', '▸ src', '· README_中文.md'],
    borderFn: theme.borderActive,
    titleFn: theme.titleActive,
    marginLeft: 1,
  });

  assert.equal(lines.length, 6);
  for (const line of lines) {
    assert.equal(displayWidth(line), 35, `Row width mismatch: ${stripAnsi(line)}`);
    assert.ok(line.startsWith(' '), 'Expected 1-col left margin');
  }
  assert.ok(stripAnsi(lines[0]).trimStart().startsWith('╭─'));
  assert.ok(stripAnsi(lines[0]).trimEnd().endsWith('╮'));
  assert.ok(stripAnsi(lines[5]).trimStart().startsWith('╰'));
  assert.ok(stripAnsi(lines[5]).trimEnd().endsWith('╯'));
});
