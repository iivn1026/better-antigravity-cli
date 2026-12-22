const RESET = '\x1b[0m';

const fg24 = (r, g, b, bold = false, dim = false) => {
  const prefix = `${bold ? '1;' : ''}${dim ? '2;' : ''}`;
  return `\x1b[${prefix}38;2;${r};${g};${b}m`;
};

const bg24 = (r, g, b) => `\x1b[48;2;${r};${g};${b}m`;

const wrap = (open, enabled = true) => text => (enabled ? `${open}${text}${RESET}` : String(text));

const rawThemes = {
  'tokyo-night': {
    name: 'tokyo-night',
    label: 'Tokyo Night',
    borderUnified: fg24(86, 95, 137),
    borderActive: fg24(122, 162, 247, true),
    titleActive: fg24(125, 207, 255, true),
    titleMuted: fg24(130, 140, 180),
    tabActive: `${bg24(41, 46, 66)}${fg24(125, 207, 255, true)}`,
    tabInactive: fg24(110, 118, 156),
    accent: fg24(122, 162, 247),
    keycap: fg24(187, 154, 247, true),
    ok: fg24(158, 206, 106),
    warn: fg24(224, 175, 104),
    err: fg24(247, 118, 142),
    muted: fg24(120, 128, 162),
    text: fg24(192, 202, 245),
    highlightBg: `${bg24(40, 52, 87)}${fg24(220, 228, 255, true)}`,
    barFill: fg24(122, 162, 247),
    barEmpty: fg24(65, 72, 104),
  },
  catppuccin: {
    name: 'catppuccin',
    label: 'Catppuccin',
    borderUnified: fg24(108, 112, 134),
    borderActive: fg24(203, 166, 247, true),
    titleActive: fg24(245, 194, 231, true),
    titleMuted: fg24(147, 153, 178),
    tabActive: `${bg24(49, 50, 68)}${fg24(203, 166, 247, true)}`,
    tabInactive: fg24(127, 132, 156),
    accent: fg24(137, 180, 250),
    keycap: fg24(249, 226, 175, true),
    ok: fg24(166, 227, 161),
    warn: fg24(249, 226, 175),
    err: fg24(243, 139, 168),
    muted: fg24(127, 132, 156),
    text: fg24(205, 214, 244),
    highlightBg: `${bg24(56, 58, 80)}${fg24(235, 240, 255, true)}`,
    barFill: fg24(203, 166, 247),
    barEmpty: fg24(69, 71, 90),
  },
  nord: {
    name: 'nord',
    label: 'Nord',
    borderUnified: fg24(76, 86, 106),
    borderActive: fg24(136, 192, 208, true),
    titleActive: fg24(143, 188, 187, true),
    titleMuted: fg24(129, 141, 161),
    tabActive: `${bg24(59, 66, 82)}${fg24(136, 192, 208, true)}`,
    tabInactive: fg24(107, 118, 140),
    accent: fg24(129, 161, 193),
    keycap: fg24(235, 203, 139, true),
    ok: fg24(163, 190, 140),
    warn: fg24(235, 203, 139),
    err: fg24(191, 97, 106),
    muted: fg24(107, 118, 140),
    text: fg24(216, 222, 233),
    highlightBg: `${bg24(67, 76, 94)}${fg24(236, 239, 244, true)}`,
    barFill: fg24(136, 192, 208),
    barEmpty: fg24(67, 76, 94),
  },
  mono: {
    name: 'mono',
    label: 'Mono',
    borderUnified: '\x1b[2;37m',
    borderActive: '\x1b[1;97m',
    titleActive: '\x1b[1;97m',
    titleMuted: '\x1b[2;37m',
    tabActive: '\x1b[7;1m',
    tabInactive: '\x1b[2;37m',
    accent: '\x1b[1;37m',
    keycap: '\x1b[1;97m',
    ok: '\x1b[37m',
    warn: '\x1b[1;37m',
    err: '\x1b[1;4;37m',
    muted: '\x1b[2;37m',
    text: '\x1b[37m',
    highlightBg: '\x1b[7m',
    barFill: '\x1b[97m',
    barEmpty: '\x1b[2;37m',
  },
};

export const themeNames = Object.keys(rawThemes);

export function isValidTheme(name) {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(rawThemes, name);
}

export function nextTheme(current) {
  const idx = themeNames.indexOf(current);
  return themeNames[(idx + 1) % themeNames.length];
}

export function getTheme(name = 'tokyo-night', color = true) {
  const spec = rawThemes[name] || rawThemes['tokyo-night'];
  const s = {};
  for (const [k, v] of Object.entries(spec)) {
    if (k === 'name' || k === 'label') {
      s[k] = v;
    } else {
      s[k] = wrap(v, color);
      s[`raw_${k}`] = color ? v : '';
    }
  }
  s.color = color;
  s.reset = color ? RESET : '';
  return s;
}

export function colorAllowed(env = process.env, forceNoColor = false) {
  if (forceNoColor) return false;
  if (env.NO_COLOR) return false;
  if (env.TERM === 'dumb') return false;
  return true;
}
