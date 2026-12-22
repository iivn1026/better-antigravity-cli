import { displayWidth, padRightWidth, truncateWidth } from '../../core/text.mjs';

export const SETTINGS_ITEMS = [
  {
    key: 'language',
    label: '界面语言',
    labelEn: 'Language',
    descEn: 'Change the agy-deck interface language',
    desc: '切换 agy-deck 界面语言',
    options: [
      { value: 'zh', label: '中文' },
      { value: 'en', label: 'English' },
    ],
  },
  {
    key: 'theme',
    label: '配色主题',
    labelEn: 'Theme',
    descEn: 'Apply a theme to all five panels',
    desc: '切换全部 5 个框的统一配色方案',
    options: [
      { value: 'tokyo-night', label: 'Tokyo Night' },
      { value: 'catppuccin', label: 'Catppuccin' },
      { value: 'nord', label: 'Nord' },
      { value: 'mono', label: '极简黑白', labelEn: 'Mono' },
    ],
  },
  {
    key: 'sidebarWidthPercent',
    label: '左右分栏比例',
    labelEn: 'Layout',
    descEn: 'Adjust the chat and sidebar widths',
    desc: '调整左侧对话区与右侧功能区的宽度比例',
    options: [
      { value: 40, label: '60 / 40' },
      { value: 35, label: '65 / 35' },
      { value: 30, label: '70 / 30' },
      { value: 45, label: '55 / 45' },
    ],
  },
  {
    key: 'borderStyle',
    label: '边框样式',
    labelEn: 'Borders',
    descEn: 'Choose a border for all panels',
    desc: '切换五个卡片外框的线条风格',
    options: [
      { value: 'rounded', label: '圆角 ╭─╮', labelEn: 'Rounded ╭─╮' },
      { value: 'square', label: '直角 ┌─┐', labelEn: 'Square ┌─┐' },
      { value: 'double', label: '双线 ╔═╗', labelEn: 'Double ╔═╗' },
    ],
  },
  {
    key: 'showResetRow',
    label: '显示配额重置倒计时',
    labelEn: 'Quota resets',
    descEn: 'Show the 5-hour and weekly reset countdowns',
    desc: '在 3 栏单独显示 5 小时与每周额度的重置倒计时',
    options: [
      { value: true, label: '开启', labelEn: 'On' },
      { value: false, label: '关闭', labelEn: 'Off' },
    ],
  },
  {
    key: 'showKeyHintRow',
    label: '显示底部按键提示',
    labelEn: 'Key hints',
    descEn: 'Show keyboard shortcuts below the metrics',
    desc: '在 3 栏最后一行显示简洁的操作按键说明',
    options: [
      { value: true, label: '开启', labelEn: 'On' },
      { value: false, label: '关闭', labelEn: 'Off' },
    ],
  },
  {
    key: 'cdMode',
    label: '目录切换行为 (Ctrl+G)',
    labelEn: 'Directory (Ctrl+G)',
    descEn: 'Choose the default action for Ctrl+G in Files',
    desc: '在目录树按 Ctrl+G 时的默认动作',
    options: [
      { value: 'ask', label: '每次询问', labelEn: 'Ask' },
      { value: 'reload', label: '直接重载进入', labelEn: 'New session' },
      { value: 'add-dir', label: '直接填入 /add-dir', labelEn: 'Insert /add-dir' },
    ],
  },
  {
    key: 'autoSwitchSwarmTab',
    label: '蜂群激活自动切页',
    labelEn: 'Auto-open Swarm',
    descEn: 'Switch to Swarm when a swarm starts',
    desc: '检测到 /swarm 启动时自动切到右侧蜂群页',
    options: [
      { value: true, label: '开启', labelEn: 'On' },
      { value: false, label: '关闭', labelEn: 'Off' },
    ],
  },
  {
    key: 'showHiddenFiles',
    label: '目录树默认显示隐藏文件',
    labelEn: 'Hidden files',
    descEn: 'Show hidden files and folders by default',
    desc: '控制以 . 开头的隐藏文件/目录是否默认可见',
    options: [
      { value: false, label: '关闭', labelEn: 'Off' },
      { value: true, label: '开启', labelEn: 'On' },
    ],
  },
];

export function cycleSettingValue(cfg, itemKey, delta = 1) {
  const item = SETTINGS_ITEMS.find(s => s.key === itemKey);
  if (!item) return cfg;
  const curIdx = item.options.findIndex(o => o.value === cfg[itemKey]);
  const baseIdx = curIdx >= 0 ? curIdx : 0;
  const nextIdx = (baseIdx + delta + item.options.length) % item.options.length;
  return { ...cfg, [itemKey]: item.options[nextIdx].value };
}

export function renderSettingsCard(state, width, height, theme) {
  const en = state.language === 'en';
  const cursor = Math.max(0, Math.min(SETTINGS_ITEMS.length - 1, state.settingsCursor || 0));
  const lines = [
    theme.titleActive(en ? 'Settings' : '设置'),
    theme.muted('─'.repeat(Math.max(4, width))),
  ];

  SETTINGS_ITEMS.forEach((item, idx) => {
    const opt = item.options.find(o => o.value === state[item.key]) || item.options[0];
    const selected = idx === cursor;
    const valTxt = `‹ ${en ? opt.labelEn || opt.label : opt.label} ›`;
    const leftText = `${selected ? '▸ ' : '  '}${en ? item.labelEn : item.label}`;
    const labelWidth = Math.max(1, width - displayWidth(valTxt));
    const label = padRightWidth(truncateWidth(leftText, labelWidth - 1), labelWidth);
    lines.push(selected ? theme.highlightBg(label + valTxt) : theme.text(label) + theme.accent(valTxt));
  });

  const activeItem = SETTINGS_ITEMS[cursor];
  while (lines.length < Math.max(2, height - 3)) {
    lines.push('');
  }
  lines.push(theme.muted('─'.repeat(Math.max(4, width))));
  lines.push(theme.muted(truncateWidth(en ? activeItem.descEn : activeItem.desc, width)));
  lines.push(en ? '↑↓ Select  ←→ Change  Esc Close' : `${theme.keycap('↑↓')} 选择  ${theme.keycap('←→ / Enter')} 修改  ${theme.keycap('Esc / F4')} 保存关闭`);

  return lines.slice(0, height);
}
