/**
 * 新しい配置の大秤メーターの地の色。
 *
 * <p>経緯: 大王 2026-11-19 問答卡「每台电脑记住（推荐）」「6 档里挑（推荐）」「Excel 也能挑」（草稿 KdP2JkEqF71t3Ps5JHgKkx）で深い 6 色。
 * 11-22 大王「黑色的太难看了，不舒服」「色盘也得让我可以换任意一种颜色」→ D 草稿 v4（4opjSL1mHesJpLyNozE76G）の問答卡で
 * <b>既定を明るい白（A #f5f6f8）</b>・明るい 3 色＋もとの深い 6 色＋<b>自選（どの色でも）</b>。</p>
 *
 * <p>🔴 <b>端末（このパソコンのブラウザ）ごと</b>に憶える —— 人ごとではない。読めない値・壊れた値は<b>黙って既定</b>。開単は止めない。</p>
 *
 * <p>🔴 既定の白だけは<b>頁の明暗に従う</b>: 暗い頁では tokens.css の炭灰をそのまま使う（暗い頁に白い板が浮くのを避ける・大王裁定①）。
 * わざわざ選んだ色（明るい 2 色・深い 6 色・自選）は明暗どちらでも選んだとおり。</p>
 *
 * <p>🔴 11-22 より前に深い色を選んでいた端末は、<b>一度だけ</b>白へ戻す（大王裁定②・「已迁移」の印を残して二度としない）。
 * その後にまた深い色を選んだら、そのまま憶える。</p>
 *
 * <p>数字の色の<b>意味</b>（安定＝緑・変動＝琥珀・入れました＝濃い字・直前＝青・空＝薄い灰）はどの色でも同じ。
 * 明るい地では同じ意味の<b>濃い</b>緑・琥珀・青へ寄せる（白地で読めないため）。カードの大きさ・段の高さも変わらない（裁定 111）。</p>
 *
 * <p>Excel 加載項は明るい 3 色だけを写して持つ（包をまたいで import しない・自選は無い・大王裁定③）。
 * 値を変えるときは Excel② の窓へも渡す。</p>
 */

export const SCALE_METER_LIGHT_COLORS = ['white', 'lightblue', 'beige'] as const;
export const SCALE_METER_DARK_COLORS = ['charcoal', 'navy', 'gray', 'green', 'blue', 'wine'] as const;
/** 菜単に並ぶ順（明るい 3 → 深い 6）。快捷键もこの順に回し、自選があれば最後に自選 */
export const SCALE_METER_COLORS = [...SCALE_METER_LIGHT_COLORS, ...SCALE_METER_DARK_COLORS] as const;
export type ScaleMeterLightColor = (typeof SCALE_METER_LIGHT_COLORS)[number];
export type ScaleMeterDarkColor = (typeof SCALE_METER_DARK_COLORS)[number];
export type ScaleMeterPreset = (typeof SCALE_METER_COLORS)[number];
/** 自選は `custom:#rrggbb`（小文字 6 桁）で 1 つの鍵に入れる */
export type ScaleMeterCustom = `custom:#${string}`;
export type ScaleMeterColor = ScaleMeterPreset | ScaleMeterCustom;
export const DEFAULT_SCALE_METER_COLOR: ScaleMeterPreset = 'white';

/** もとの深い 6 色が持つ 9 個（11-19 から不変・tokens.css の炭灰と同じ形） */
export interface ScaleMeterPalette {
  bgTop: string;
  bgBottom: string;
  line: string;
  lineStrong: string;
  window: string;
  windowLine: string;
  track: string;
  text: string;
  dim: string;
}

/** メーターに載せる全部（地の 9 個＋強い字・釦・窓の影・光り方・6 つの数字の色） */
export interface ScaleMeterFace extends ScaleMeterPalette {
  /** 名前・去向句の強い字 */
  strong: string;
  /** 入れる釦・歩みの「いま」の地と字 */
  btnBg: string;
  btnFg: string;
  /** 読数窓の内側の影 */
  inset: string;
  /** 数字の光り（color-mix の割合・明るい地は 0%）と状態の灯のにじみ */
  glow: string;
  led: string;
  ready: string;
  moving: string;
  taken: string;
  left: string;
  zero: string;
  off: string;
}

const VAR_NAME: Record<keyof ScaleMeterFace, string> = {
  bgTop: '--scale-meter-bg-top',
  bgBottom: '--scale-meter-bg-bottom',
  line: '--scale-meter-line',
  lineStrong: '--scale-meter-line-strong',
  window: '--scale-meter-window',
  windowLine: '--scale-meter-window-line',
  track: '--scale-meter-track',
  text: '--scale-meter-text',
  dim: '--scale-meter-dim',
  strong: '--scale-meter-strong',
  btnBg: '--scale-meter-btn-bg',
  btnFg: '--scale-meter-btn-fg',
  inset: '--scale-meter-inset',
  glow: '--scale-meter-glow',
  led: '--scale-meter-led',
  ready: '--scale-meter-ready',
  moving: '--scale-meter-moving',
  taken: '--scale-meter-taken',
  left: '--scale-meter-left',
  zero: '--scale-meter-zero',
  off: '--scale-meter-off',
};

/**
 * もとの 6 色の実値（一つも変えない・大王 v4「原 6 档深色值一个不改」）。炭灰＝tokens.css（PR #1751）・深蓝黑＝11-18 の上線版。
 * 残り 4 色は 11-19 草稿の式で出した値。
 */
export const SCALE_METER_PALETTES: Record<ScaleMeterDarkColor, ScaleMeterPalette> = {
  charcoal: { bgTop: '#383d47', bgBottom: '#262b34', line: '#4d525a', lineStrong: '#62676e', window: '#13161b', windowLine: '#0f1215', track: '#40464f', text: '#d5d6d8', dim: '#999ca1' },
  navy: { bgTop: '#141e30', bgBottom: '#0b1220', line: '#243350', lineStrong: '#33435f', window: '#060b14', windowLine: '#0b111c', track: '#1b2740', text: '#c6d0de', dim: '#707e94' },
  gray: { bgTop: '#464b54', bgBottom: '#333840', line: '#5a5f66', lineStrong: '#6d7278', window: '#1a1d21', windowLine: '#15171a', track: '#4e535b', text: '#d8d9db', dim: '#a8abaf' },
  green: { bgTop: '#2c463b', bgBottom: '#1b3328', line: '#435a4f', lineStrong: '#596d64', window: '#0e1a15', windowLine: '#0b1511', track: '#354e43', text: '#d2d8d5', dim: '#93a09b' },
  blue: { bgTop: '#2c3b5a', bgBottom: '#1a2946', line: '#42506b', lineStrong: '#59657d', window: '#0e1524', windowLine: '#0b111c', track: '#354461', text: '#d2d5dc', dim: '#939bab' },
  wine: { bgTop: '#492f35', bgBottom: '#361e23', line: '#5c454a', lineStrong: '#6f5b60', window: '#1b0f12', windowLine: '#160c0e', track: '#50383e', text: '#d8d3d4', dim: '#a29598' },
};

/** 明るい 3 色の元の色（ここから deriveScaleMeterFace で全部を出す） */
export const SCALE_METER_LIGHT_BASES: Record<ScaleMeterLightColor, string> = {
  white: '#ffffff',
  lightblue: '#e4edf8',
  beige: '#f2ece0',
};

/** 深い地の数字の色（tokens.css の値・11-18 第 2 稿から不変） */
const DARK_TONES = { ready: '#3fe08e', moving: '#ffb224', taken: '#f3f6fa', left: '#5cb1ff', zero: '#4c5a72', off: '#5f6b7e' } as const;
const DARK_INSET = 'inset 0 2px 12px rgba(0, 0, 0, .45)';
const LIGHT_INSET = 'inset 0 1px 4px rgba(0, 0, 0, .07)';

// ── 色の計算（D 草稿 v4 の式をそのまま移した。値を変えると Excel の写しとずれる）──
type Rgb = [number, number, number];
const toRgb = (hex: string): Rgb => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)) as Rgb;
};
const toHex = (rgb: number[]): string => '#' + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
/** a から b へ t の割合で寄せる */
export const mixHex = (a: string, b: string, t: number): string => {
  const A = toRgb(a), B = toRgb(b);
  return toHex(A.map((v, i) => v + (B[i] - v) * t));
};
const luminance = (hex: string): number => {
  const c = toRgb(hex).map(v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
/** WCAG のコントラスト比 */
export const contrastRatio = (a: string, b: string): number => {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** fg を bg に対して target に届くまで to へ寄せる */
const push = (fg: string, bg: string, target: number, to: string): string => {
  let c = fg;
  for (let i = 0; i < 40 && contrastRatio(c, bg) < target; i++) c = mixHex(c, to, 0.06);
  return c;
};
const INK = '#1d1d1f';
/** 濃い字のほうが読める地か（そうでなければ白い字） */
const isLightBase = (b: string): boolean => contrastRatio(b, INK) >= contrastRatio(b, '#ffffff');
/**
 * 中くらいの明るさ（濃い字でも白い字でも 6 に届かない色）は、地だけ少し明るく／暗く寄せて使う。
 * 選んだ色が十分明るい／暗いならそのまま返す。
 */
export function safeScaleMeterBase(picked: string): string {
  const light = isLightBase(picked);
  let x = picked;
  for (let i = 0; i < 40 && contrastRatio(x, light ? INK : '#ffffff') < 6; i++) x = mixHex(x, light ? '#ffffff' : '#000000', 0.05);
  return x;
}

/** 選んだ色が明るい地（濃い字・濃い釦）になるか */
export const isLightScaleMeterHex = (picked: string): boolean => isLightBase(safeScaleMeterBase(picked));

/** 任意の 1 色から計器の全部を出す（明るい地＝濃い字・濃い釦・光らない／深い地＝白い字・白い釦・数字が光る） */
export function deriveScaleMeterFace(picked: string): ScaleMeterFace {
  const base = safeScaleMeterBase(picked);
  if (isLightBase(base)) {
    const win = mixHex(base, '#ffffff', 0.8);
    const text = push(mixHex(INK, base, 0.12), base, 7, '#000000');
    const tint = (c: string) => mixHex(win, c, 0.07);
    const tone = (c: string, t: number) => { let x = c; for (let i = 0; i < 40 && contrastRatio(x, tint(x)) < t; i++) x = mixHex(x, '#000000', 0.06); return x; };
    return {
      bgTop: mixHex(base, '#ffffff', 0.55), bgBottom: base, line: mixHex(base, '#000000', 0.12), lineStrong: mixHex(base, '#000000', 0.24),
      window: win, windowLine: mixHex(base, '#000000', 0.14), track: mixHex(base, '#000000', 0.08),
      text, dim: push(mixHex(base, '#000000', 0.42), base, 4.5, '#000000'), strong: text,
      btnBg: text, btnFg: '#ffffff', inset: LIGHT_INSET, glow: '0%', led: '0px',
      ready: tone('#1a7f37', 4.6), moving: tone('#a15c00', 4.6), taken: text, left: tone('#0062c4', 4.6),
      zero: push(mixHex(base, '#000000', 0.3), win, 3.4, '#000000'), off: push(mixHex(base, '#000000', 0.35), win, 3.4, '#000000'),
    };
  }
  const win = mixHex(base, '#000000', 0.55);
  const bgTop = mixHex(base, '#ffffff', 0.06);
  return {
    bgTop, bgBottom: base, line: mixHex(base, '#ffffff', 0.16), lineStrong: mixHex(base, '#ffffff', 0.26),
    window: win, windowLine: mixHex(base, '#000000', 0.65), track: mixHex(base, '#ffffff', 0.1),
    text: push(mixHex(base, '#ffffff', 0.8), bgTop, 4.6, '#ffffff'), dim: push(mixHex(base, '#ffffff', 0.45), bgTop, 4.6, '#ffffff'), strong: '#ffffff',
    btnBg: '#ffffff', btnFg: base, inset: DARK_INSET, glow: '40%', led: '8px',
    ready: push(DARK_TONES.ready, win, 4.8, '#ffffff'), moving: push(DARK_TONES.moving, win, 4.8, '#ffffff'), taken: DARK_TONES.taken,
    left: push(DARK_TONES.left, win, 4.8, '#ffffff'), zero: push(DARK_TONES.zero, win, 3.4, '#ffffff'), off: push(DARK_TONES.off, win, 3.4, '#ffffff'),
  };
}

/** もとの深い 6 色の全部（9 個はそのまま・残りは 11-18 第 2 稿の白い字・白い釦・光る数字） */
function darkPresetFace(color: ScaleMeterDarkColor): ScaleMeterFace {
  const p = SCALE_METER_PALETTES[color];
  return { ...p, strong: '#ffffff', btnBg: '#ffffff', btnFg: p.bgBottom, inset: DARK_INSET, glow: '40%', led: '8px', ...DARK_TONES };
}

const CUSTOM_RE = /^custom:#[0-9a-f]{6}$/;
export const isScaleMeterCustom = (c: ScaleMeterColor): c is ScaleMeterCustom => c.startsWith('custom:');
/** `#RRGGBB`（大小文字どちらでも）→ 自選の値。形が違えば null */
export function scaleMeterCustom(hex: string): ScaleMeterCustom | null {
  const v = `custom:${hex.trim().toLowerCase()}`;
  return CUSTOM_RE.test(v) ? (v as ScaleMeterCustom) : null;
}
export const scaleMeterCustomHex = (c: ScaleMeterCustom): string => c.slice('custom:'.length);
const isDark = (c: string): c is ScaleMeterDarkColor => (SCALE_METER_DARK_COLORS as readonly string[]).includes(c);
const isLight = (c: string): c is ScaleMeterLightColor => (SCALE_METER_LIGHT_COLORS as readonly string[]).includes(c);

/**
 * 既定の白＝「純白＋LINE 緑」（大王 2026-11-24 問答卡「① LINE 绿＋白字」「取代默认白（推荐）」・草稿 FDZQr6RVHKGCWD8U1EdBZm の v2）。
 * 頁は白・字と釦は黒・線は薄い灰。<b>全体で鮮やかな色は「安定」の LINE 緑 #06c755 だけ</b>（読数の窓を緑で塗り白い数字）。
 * 窓を塗る形は CSS の `[data-meter-face='line']`（styles/entry-compact.css）が持つ。ここは変数の値だけ。
 * 11-22 の白（#f5f6f8・式で出した濃い緑の数字）はこれで置き換え。明るい 2 色・深い 6 色・自選は不変。
 */
export const SCALE_METER_LINE_FACE: ScaleMeterFace = {
  bgTop: '#ffffff', bgBottom: '#ffffff', line: '#e5e7eb', lineStrong: '#d1d5db',
  window: '#f9fafb', windowLine: '#e5e7eb', track: '#f3f4f6', text: '#111111', dim: '#6b7280', strong: '#111111',
  btnBg: '#111111', btnFg: '#ffffff', inset: 'none', glow: '0%', led: '0px',
  ready: '#06c755', moving: '#ffb300', taken: '#111111', left: '#0062c4', zero: '#9ca3af', off: '#9ca3af',
};

/** 選んだ色（プリセット・自選）の計器の全部 */
export function scaleMeterFace(color: ScaleMeterColor): ScaleMeterFace {
  if (isScaleMeterCustom(color)) return deriveScaleMeterFace(scaleMeterCustomHex(color));
  if (isDark(color)) return darkPresetFace(color);
  if (color === 'white') return SCALE_METER_LINE_FACE;
  return deriveScaleMeterFace(SCALE_METER_LIGHT_BASES[color]);
}

/**
 * 計器の顔の型。'line' ＝既定の白を明るい頁で使うとき（安定で窓を LINE 緑に塗る）。
 * それ以外（明るい 2 色・深い 6 色・自選・暗い頁の白＝炭灰）は従来どおり数字の色だけで状態を出す。
 */
export function scaleMeterFaceKind(color: ScaleMeterColor, theme: 'light' | 'dark' = 'light'): 'line' | 'standard' {
  return color === DEFAULT_SCALE_METER_COLOR && theme === 'light' ? 'line' : 'standard';
}

/** 端末ごとの 1 つの鍵（人の id を入れない） */
export const SCALE_METER_COLOR_KEY = 'jinwa:scale-meter-color';
/** 最後に選んだ自選（快捷键で回すとき・色板を開いたときの初めの色） */
export const SCALE_METER_CUSTOM_KEY = 'jinwa:scale-meter-custom';
/** 11-22 の「深い色を一度だけ白へ」を済ませた印（大王裁定②） */
export const SCALE_METER_MIGRATED_KEY = 'jinwa:scale-meter-color-light-migrated';

export function sanitizeScaleMeterColor(raw: unknown): ScaleMeterColor {
  if (typeof raw !== 'string') return DEFAULT_SCALE_METER_COLOR;
  if (isDark(raw) || isLight(raw)) return raw;
  return CUSTOM_RE.test(raw) ? (raw as ScaleMeterCustom) : DEFAULT_SCALE_METER_COLOR;
}

/**
 * 端末の色を読む。🔴 まだ移していない端末で深い 6 色のどれかが入っていれば、<b>一度だけ</b>白へ書き換えて印を残す。
 * 書けない環境（プライベート窓など）でもこの画面の間は白で描く。
 */
export function readScaleMeterColor(): ScaleMeterColor {
  try {
    const raw = localStorage.getItem(SCALE_METER_COLOR_KEY);
    if (localStorage.getItem(SCALE_METER_MIGRATED_KEY) === null) {
      const migrateToWhite = raw !== null && isDark(raw);
      try {
        if (migrateToWhite) localStorage.setItem(SCALE_METER_COLOR_KEY, DEFAULT_SCALE_METER_COLOR);
        localStorage.setItem(SCALE_METER_MIGRATED_KEY, '1');
      } catch { /* 書けなければ今回だけ白で描く */ }
      if (migrateToWhite) return DEFAULT_SCALE_METER_COLOR;
    }
    return sanitizeScaleMeterColor(raw);
  } catch {
    return DEFAULT_SCALE_METER_COLOR;
  }
}

export function readScaleMeterCustomHex(): string | null {
  try {
    const v = scaleMeterCustom(localStorage.getItem(SCALE_METER_CUSTOM_KEY) ?? '');
    return v ? scaleMeterCustomHex(v) : null;
  } catch {
    return null;
  }
}

export function writeScaleMeterColor(color: ScaleMeterColor): void {
  try {
    localStorage.setItem(SCALE_METER_COLOR_KEY, color);
    if (isScaleMeterCustom(color)) localStorage.setItem(SCALE_METER_CUSTOM_KEY, scaleMeterCustomHex(color));
    // 移す前に選び直した端末も、後から読み直して白へ戻さない
    localStorage.setItem(SCALE_METER_MIGRATED_KEY, '1');
  } catch {
    /* 書けない環境（プライベート窓など）。この画面の間だけ効いて、憶えるのは諦める */
  }
}

/** 快捷键で押したときの次の色: 明るい 3 → 深い 6 →（自選を一度でも選んでいれば）自選 → 最初へ */
export function nextScaleMeterColor(color: ScaleMeterColor, lastCustomHex: string | null = null): ScaleMeterColor {
  const customHex = isScaleMeterCustom(color) ? scaleMeterCustomHex(color) : lastCustomHex;
  const custom = customHex ? scaleMeterCustom(customHex) : null;
  const order: ScaleMeterColor[] = [...SCALE_METER_COLORS, ...(custom ? [custom] : [])];
  const i = isScaleMeterCustom(color) ? order.length - 1 : order.indexOf(color);
  return order[(i + 1) % order.length];
}

/**
 * メーターの要素へ直に載せる CSS 変数。何も載せない（＝tokens.css の炭灰がそのまま効く）のは
 * 「炭灰を選んだとき」と「既定の白のまま頁が暗いとき」の 2 つだけ。
 */
export function scaleMeterColorVars(color: ScaleMeterColor, theme: 'light' | 'dark' = 'light'): Record<string, string> | undefined {
  if (color === 'charcoal') return undefined;
  if (color === DEFAULT_SCALE_METER_COLOR && theme === 'dark') return undefined;
  const face = scaleMeterFace(color);
  const out: Record<string, string> = {};
  (Object.keys(VAR_NAME) as (keyof ScaleMeterFace)[]).forEach(k => { out[VAR_NAME[k]] = face[k]; });
  return out;
}

/** 菜単の色見本（カードの下側の色＝いちばん面積が大きい色） */
export function scaleMeterSwatch(color: ScaleMeterColor): string {
  return scaleMeterFace(color).bgBottom;
}

export const SCALE_METER_VAR_NAMES = VAR_NAME;

// ── 自選の色板（D 草稿 v4: よく使う 27 色・色あい・明るさ。鮮やかさは 40 で固定）──
/** HSL（h 0–360・s/l 0–100）→ #rrggbb */
export function hslHex(h: number, s: number, l: number): string {
  const S = s / 100, L = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  const f = (n: number) => L - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}
/** #rrggbb → [色あい 0–360, 明るさ 0–100]（色板の 2 本の位置） */
export function hexHueLightness(hex: string): [number, number] {
  const [r, g, b] = toRgb(hex).map(v => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  let h = 0;
  if (mx !== mn) {
    const d = mx - mn;
    h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [Math.round(h), Math.round(l * 100)];
}
export const SCALE_METER_PICK_SATURATION = 40;
export const SCALE_METER_PICK_LIGHTNESS_MIN = 8;
export const SCALE_METER_PICK_LIGHTNESS_MAX = 97;
const PICK_HUES = [0, 25, 45, 140, 175, 210, 240, 285, -1];
/** よく使う 27 色（明るい 9・中くらい 9・深い 9。最後の列は灰） */
export const SCALE_METER_PICK_PRESETS: readonly string[] = [
  ...PICK_HUES.map(h => (h < 0 ? hslHex(0, 0, 94) : hslHex(h, 45, 92))),
  ...PICK_HUES.map(h => (h < 0 ? hslHex(0, 0, 78) : hslHex(h, 42, 78))),
  ...PICK_HUES.map(h => (h < 0 ? hslHex(0, 0, 20) : hslHex(h, 32, 18))),
];
