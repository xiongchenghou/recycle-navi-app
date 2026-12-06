/**
 * 重量の画面鍵盤（D 草稿 (1)・大王 10-21 問答卡）の判断。系統の鍵盤は出さない（半画面を隠し、英字の鍵もあって手袋で押し違える）。
 * 欄を押すと右に鍵盤が固定で出る。一格一事（大王 10-23 問答卡・D 草稿 BcR4GFore3xSWM3UQuymtp v3）:
 * 押した欄だけを打ち、「決定」で明細へ戻る。次の欄へは自分で押す（「次へ」は無い）。鍵の並びは C 版（右列に ⌫・小数点・「.5」）。
 */
import { calcDustDeduction, calcDustRateFromDeduction } from '../utils/calculation';

export type WeightField = 'gross' | 'tare' | 'dustRate' | 'deduction';
export const WEIGHT_FIELDS: readonly WeightField[] = ['gross', 'tare', 'dustRate', 'deduction'];

/** 一つの欄に打てる長さ（kg の整数 6 桁＋小数・ダスト率もここに収まる） */
const MAX_LEN = 9;

/**
 * 鍵を一つ押した後の値。fresh＝欄を押した直後（最初の数字で前の値を置き換える。消すときは ⌫）。
 * 小数点は 1 つだけ。先頭の「.」は「0.」。
 */
export function pressWeightKey(value: string, key: string, fresh: boolean): string {
  if (key === 'clear') return '';
  if (key === '⌫') return fresh ? '' : value.slice(0, -1);
  if (key === '+') {
    // 入っている値を押した直後の「＋」は消さずに足し始める。足す物が無い（空・0・「＋」の直後）なら効かない
    const last = stripDot(value.slice(value.lastIndexOf('+') + 1));
    if (!(Number(last) > 0) || value.split('+').length >= PAD_PARTS_MAX) return value;
    return value.slice(0, value.lastIndexOf('+') + 1) + last + '+';
  }
  // 「＋」で足している間は、最後の 1 回分だけを打つ（前の回は ⌫ で戻って直す）
  const cut = fresh ? -1 : value.lastIndexOf('+');
  if (cut >= 0) return value.slice(0, cut + 1) + pressWeightKey(value.slice(cut + 1), key, false);
  const base = fresh ? '' : value;
  if (key === '.5') {
    // 小数が無ければ .5 を足し、もう小数があればその小数を .5 に替える（12 → 12.5・12.3 → 12.5）
    const at = base.indexOf('.');
    const whole = at < 0 ? base : base.slice(0, at);
    return (whole === '' ? '0' : whole) + '.5';
  }
  if (key === '.') {
    if (base.includes('.')) return base;
    return base === '' ? '0.' : base + '.';
  }
  if (!/^\d$/.test(key)) return base;
  if (base.length >= MAX_LEN) return base;
  if (base === '0') return key; // 「05」にしない
  return base + key;
}

const stripDot = (s: string): string => (s.endsWith('.') ? s.slice(0, -1) : s);

/**
 * 「＋」で足していく総重量（手套版・D 草稿 KhBhxsTwDTxJV5ApcJZmxm: 同じ品目を何回かに分けて量る）。
 * 鍵盤の字は「120+85+60」。書くのは合計だけで、分けた回数は残さない（2.0 11-10「只记合计」）。
 * 回数の上限は鍵盤の表示に収めるため —— 超えたら「決定」してからまた「＋」で続けられる（止めない）
 */
export const PAD_PARTS_MAX = 8;
/** 「＋」を出す欄は総重量だけ */
export function padPlusAllowed(field: WeightField): boolean {
  return field === 'gross';
}
/** 鍵盤の字の合計（「＋」が無ければ打った字のまま）。小数は整数に直して足す（0.1＋0.2 を 0.30000000000000004 にしない） */
export function padTotal(raw: string): string {
  if (!raw.includes('+')) return stripDot(raw);
  const terms = raw.split('+').map(stripDot).filter((t) => /^\d+(\.\d+)?$/.test(t));
  if (terms.length === 0) return '';
  const digits = Math.max(...terms.map((t) => (t.split('.')[1] ?? '').length));
  const sum = terms.reduce((acc, t) => {
    const [whole, frac = ''] = t.split('.');
    return acc + Number(whole + frac.padEnd(digits, '0'));
  }, 0);
  const s = String(sum).padStart(digits + 1, '0');
  const frac = s.slice(s.length - digits).replace(/0+$/, '');
  return s.slice(0, s.length - digits) + (frac ? `.${frac}` : '');
}

/** 欄を押した直後に鍵盤へ出す値（0 は空で見せる —— 打ち直しやすく） */
export function padStartValue(raw: string): string {
  return raw.trim() === '0' ? '' : raw;
}

/** 離れるときに書く値：総重量以外の空は 0 */
export function padCommitValue(field: WeightField, raw: string): string {
  const s = raw.includes('+') ? padTotal(raw) : stripDot(raw);
  return s === '' && field !== 'gross' ? '0' : s;
}

/** ダスト欄の打ち方。率（%）か、引く重さ（kg）か */
export type DustMode = 'pct' | 'kg';

const num = (s: string): number => {
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};

/** ダストの基礎重量（総重量−皮重）。kg で打てるのはこれが 0 より大きい時だけ（率へ戻せない） */
export function dustBase(gross: string, tare: string): number {
  return num(gross) - num(tare);
}

/**
 * kg で打ったダストを率へ。PC 開単と同じ calcDustRateFromDeduction（小数 4 桁・上限 100%）。
 * 4 桁は後端との契約（仮計量票 TempWeighSlipService が 5 桁以上を 400 で拒否）なので桁は伸ばさない。
 * 基礎重量が 1 万 kg を超えると引く kg が打った値と ±0.01 ずれ得る（15000kg 中 100kg → 0.6667% → 100.01kg）——
 * PC で kg を打った時と同じ口径。格と鍵盤にはこの率が実際に引く kg を出す。率が 0 なら '0'。
 */
export function dustRateFromKg(base: number, kgText: string): string {
  return String(calcDustRateFromDeduction(base, num(kgText)));
}

/** いまの率が引いている kg（鍵盤を kg へ切り替えた時に見せる値）。0 なら空 */
export function dustKgText(base: number, rate: string): string {
  if (!(base > 0)) return '';
  const kg = calcDustDeduction(base, Math.min(100, Math.max(0, num(rate))), 0);
  return kg > 0 ? String(kg) : '';
}

/**
 * 明細でダストを kg で見せる欄か。kg で打った率は小数 3 桁以上になる（例 3kg ÷ 83kg → 3.6145%）。
 * 小数 2 桁に収まる率（5% 等）は % で見せる —— 引く kg は同じなので、どちらで見せても正味は変わらない。
 */
export function isKgDustRate(rate: string): boolean {
  const at = rate.indexOf('.');
  return at >= 0 && rate.slice(at + 1).replace(/0+$/, '').length > 2;
}

/**
 * 全画面の電卓（手套版 PR4・D 草稿 KhBhxsTwDTxJV5ApcJZmxm・2.3 実装方案 第 3 節）の鍵の並び。
 * 電卓の並び（7 8 9 が上）・「.5」は無い・「.」は「0」と同じ幅で大きい。
 * 「＋」は総重量だけ（plus）。出ない欄でも枡は空けておく —— 欄を替えても他の鍵が 1px も動かない（裁定 111）。
 * k=null は空き枡。cls は大きさ（plus は縦 2 段・zero と dot は横 2 列）
 */
export type FullPadKey = { k: string | null; cls: string };
export function fullPadKeys(plus: boolean): readonly FullPadKey[] {
  const d = (k: string): FullPadKey => ({ k, cls: '' });
  return [
    d('7'), d('8'), d('9'), { k: '⌫', cls: 'bs' },
    d('4'), d('5'), d('6'), { k: plus ? '+' : null, cls: 'plus' },
    d('1'), d('2'), d('3'),
    { k: '0', cls: 'zero' }, { k: '.', cls: 'dot' },
  ];
}

/** 「＋」で足している途中の字（「120 + 85 + 60」）。「＋」が無ければ null（合計の行を出さない） */
export function padProcessText(raw: string): string | null {
  if (!raw.includes('+')) return null;
  return raw.split('+').join(' + ').trimEnd();
}
