/**
 * 大秤の面の色・6 档（大王 11-19 問答卡「每台电脑记住」「6 档里挑」「Excel 也能挑」）。
 * 値は Web frontend/src/utils/scaleMeterColor.ts の SCALE_METER_PALETTES の写し（import しない）。
 * 替えるのは面・枠・読数窓・小字の 9 変数だけ。状態の色・大きさは替えない。
 * この PC に 1 つ（人で分けない）。面板と大窓は同じ localStorage を読む。読めない・壊れた値は黙って炭灰。
 */
export type ScaleMeterColorId = 'charcoal' | 'navy' | 'gray' | 'green' | 'blue' | 'wine';
export const SCALE_METER_COLOR_KEY = 'jinwa:scale-meter-color';
const VARS = ['bg-top', 'bg-bottom', 'line', 'line-strong', 'window', 'window-line', 'track', 'text', 'dim'] as const;
type Nine = [string, string, string, string, string, string, string, string, string];
export const SCALE_METER_PALETTES: ReadonlyArray<{ id: ScaleMeterColorId; name: string; colors: Nine }> = [
  { id: 'charcoal', name: '炭灰（標準）', colors: ['#383d47', '#262b34', '#4d525a', '#62676e', '#13161b', '#0f1215', '#40464f', '#d5d6d8', '#999ca1'] },
  { id: 'navy', name: '深い藍黒（前の色）', colors: ['#141e30', '#0b1220', '#243350', '#33435f', '#060b14', '#0b111c', '#1b2740', '#c6d0de', '#707e94'] },
  { id: 'gray', name: '深灰', colors: ['#464b54', '#333840', '#5a5f66', '#6d7278', '#1a1d21', '#15171a', '#4e535b', '#d8d9db', '#a8abaf'] },
  { id: 'green', name: '深緑', colors: ['#2c463b', '#1b3328', '#435a4f', '#596d64', '#0e1a15', '#0b1511', '#354e43', '#d2d8d5', '#93a09b'] },
  { id: 'blue', name: '深青', colors: ['#2c3b5a', '#1a2946', '#42506b', '#59657d', '#0e1524', '#0b111c', '#354461', '#d2d5dc', '#939bab'] },
  { id: 'wine', name: 'ワインレッド', colors: ['#492f35', '#361e23', '#5c454a', '#6f5b60', '#1b0f12', '#160c0e', '#50383e', '#d8d3d4', '#a29598'] },
];
const DEFAULT: ScaleMeterColorId = 'charcoal';
type Get = { getItem(k: string): string | null };
type GetSet = Get & { setItem(k: string, v: string): void };

export function readScaleMeterColor(s: Get): ScaleMeterColorId {
  try {
    const v = s.getItem(SCALE_METER_COLOR_KEY);
    return SCALE_METER_PALETTES.some((p) => p.id === v) ? (v as ScaleMeterColorId) : DEFAULT;
  } catch { return DEFAULT; }
}
export function writeScaleMeterColor(s: GetSet, id: ScaleMeterColorId): void {
  try { s.setItem(SCALE_METER_COLOR_KEY, id); } catch { /* 残せなくても今の画面は替える */ }
}
export function applyScaleMeterColor(el: { style: { setProperty(k: string, v: string): void } }, id: ScaleMeterColorId): void {
  const p = SCALE_METER_PALETTES.find((x) => x.id === id) ?? SCALE_METER_PALETTES[0];
  VARS.forEach((k, i) => el.style.setProperty(`--scale-meter-${k}`, p.colors[i]));
}
