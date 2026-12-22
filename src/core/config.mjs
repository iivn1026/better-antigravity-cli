import { join } from 'node:path';
import { getConfigDir, readJsonSafe, writeJsonAtomic } from './paths.mjs';
import { isValidTheme } from './themes.mjs';

export const DEFAULT_CONFIG = Object.freeze({
  language: 'zh',
  theme: 'tokyo-night',
  statusLineStyle: 'card',
  sidebarWidthPercent: 40,
  borderStyle: 'rounded',
  showResetRow: true,
  showKeyHintRow: true,
  cdMode: 'ask',
  autoSwitchSwarmTab: true,
  showHiddenFiles: false,
  preferredBackend: 'auto',
});

export function getConfigPath(env = process.env) {
  return join(getConfigDir(env), 'config.json');
}

export function loadConfig(env = process.env) {
  const raw = readJsonSafe(getConfigPath(env), {});
  const cfg = raw && typeof raw === 'object' ? raw : {};
  return {
    language: cfg.language === 'en' ? 'en' : DEFAULT_CONFIG.language,
    theme: isValidTheme(cfg.theme) ? cfg.theme : DEFAULT_CONFIG.theme,
    statusLineStyle: cfg.statusLineStyle === 'compact' ? 'compact' : 'card',
    sidebarWidthPercent: Number.isInteger(cfg.sidebarWidthPercent) && cfg.sidebarWidthPercent >= 18 && cfg.sidebarWidthPercent <= 55
      ? cfg.sidebarWidthPercent
      : DEFAULT_CONFIG.sidebarWidthPercent,
    borderStyle: ['rounded', 'square', 'double'].includes(cfg.borderStyle) ? cfg.borderStyle : DEFAULT_CONFIG.borderStyle,
    showResetRow: typeof cfg.showResetRow === 'boolean' ? cfg.showResetRow : DEFAULT_CONFIG.showResetRow,
    showKeyHintRow: typeof cfg.showKeyHintRow === 'boolean' ? cfg.showKeyHintRow : DEFAULT_CONFIG.showKeyHintRow,
    cdMode: ['ask', 'reload', 'add-dir'].includes(cfg.cdMode) ? cfg.cdMode : DEFAULT_CONFIG.cdMode,
    autoSwitchSwarmTab: typeof cfg.autoSwitchSwarmTab === 'boolean' ? cfg.autoSwitchSwarmTab : DEFAULT_CONFIG.autoSwitchSwarmTab,
    showHiddenFiles: typeof cfg.showHiddenFiles === 'boolean' ? cfg.showHiddenFiles : DEFAULT_CONFIG.showHiddenFiles,
    preferredBackend: ['auto', 'tmux', 'iterm2', 'wezterm', 'wt', 'standalone'].includes(cfg.preferredBackend)
      ? cfg.preferredBackend
      : DEFAULT_CONFIG.preferredBackend,
  };
}

export function saveConfig(partial, env = process.env) {
  const merged = { ...loadConfig(env), ...partial };
  if (!isValidTheme(merged.theme)) merged.theme = DEFAULT_CONFIG.theme;
  if (!['card', 'compact'].includes(merged.statusLineStyle)) merged.statusLineStyle = DEFAULT_CONFIG.statusLineStyle;
  if (!['rounded', 'square', 'double'].includes(merged.borderStyle)) merged.borderStyle = DEFAULT_CONFIG.borderStyle;
  writeJsonAtomic(getConfigPath(env), merged);
  return merged;
}
