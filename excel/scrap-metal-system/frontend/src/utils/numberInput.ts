/**
 * 数値入力欄のフィルタ / 整形 — PC 版(SlipForm)とモバイル版(MobileSlipItemCard)で共用。
 *
 * 方針:
 *  - 入力中は「打てる文字」を制限するだけで数値そのものは書き換えない
 *    （かつて blur 時に toFixed(1) していたため 0.29 → 0.3 と計量値が黙って変わっていた）
 *  - 半角化は toHalfWidthNum に委譲（全角数字・．・－ を吸収）
 */
import { toHalfWidthNum } from './toHalfWidth';

/** 小数部を maxDecimals 桁までに切り、小数点は最初の1個だけ残す */
function limitDecimals(s: string, maxDecimals: number): string {
  const dot = s.indexOf('.');
  if (dot === -1) return s;
  const intPart = s.slice(0, dot);
  const decPart = s.slice(dot + 1).replace(/\./g, '').slice(0, maxDecimals);
  return `${intPart}.${decPart}`;
}

/** 重量欄(総重量・皮重・重量引): 半角化 → 数字と小数点のみ → 小数2桁まで */
export function filterWeight(raw: string): string {
  return limitDecimals(toHalfWidthNum(raw).replace(/[^0-9.]/g, ''), 2);
}

/**
 * 重量欄の blur 整形 — 見た目だけ整えて数値は変えない。
 * '1.' → '1'、'.5' → '0.5'、'' → ''、'0.29' → '0.29'（丸めない）
 */
export function normalizeWeightBlur(v: string): string {
  if (!v) return '';
  let s = v;
  if (s.startsWith('.')) s = `0${s}`;
  if (s.endsWith('.')) s = s.slice(0, -1);
  return s;
}

/**
 * ダスト率欄: 半角化 → 数字＋小数2桁まで → 0〜100 に丸め込む。
 *
 * 以前は整数しか通していなかったが、dust_rate は DB も後端(BigDecimal)も
 * NUMERIC(10,4) を受けられる。kg から率を逆算する入口（calcDustRateFromDeduction）を
 * 足したことで小数の率が普通に発生するため、手入力側も同じ域を通す。
 * 手打ちは 2 桁まで — 逆算が作る 4 桁は表示側で丸める。
 */
export function filterDustRate(raw: string): string {
  const body = limitDecimals(toHalfWidthNum(raw).replace(/[^0-9.]/g, ''), 2);
  if (!body || body === '.') return '';

  const dot = body.indexOf('.');
  const intRaw = dot === -1 ? body : body.slice(0, dot);
  const decRaw = dot === -1 ? null : body.slice(dot + 1);

  // 先頭ゼロは整数部だけ正規化する。小数部は打っている途中の字面なので触らない
  //（"12.50" の 0 を消すと 2 桁目が打てなくなる）
  const intPart = intRaw === '' ? '0' : String(parseInt(intRaw, 10) || 0);

  const n = parseFloat(decRaw ? `${intPart}.${decRaw}` : intPart);
  if (Number.isFinite(n) && n > 100) return '100';

  // 入力途中の "12." はそのまま返す（ここで切ると小数点が打てない）
  return decRaw === null ? intPart : `${intPart}.${decRaw}`;
}

/** 単価欄: 半角化 → 先頭のマイナス1個を許可 → 数字＋小数2桁まで */
export function filterUnitPrice(raw: string): string {
  const half = toHalfWidthNum(raw);
  const negative = half.trimStart().startsWith('-');
  const body = limitDecimals(half.replace(/[^0-9.]/g, ''), 2);
  return negative ? `-${body}` : body;
}

/**
 * 単価の非フォーカス時表示。
 * かつて parseInt していたため 12.7 が ¥12、負数も不正確に見えていた。
 */
export function formatUnitPriceDisplay(v: string): string {
  if (!v) return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return `¥${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

/** 金額欄: 半角化 → 先頭のマイナス1個を許可 → 整数のみ（円に小数はない） */
export function filterAmountInput(raw: string): string {
  const half = toHalfWidthNum(raw);
  const negative = half.trimStart().startsWith('-');
  const body = half.replace(/[^0-9]/g, '');
  return negative ? `-${body}` : body;
}

/**
 * ダスト率（%）の<b>表示用</b>の字面（Q-20261009-01）。整数・小数 1 桁の率はそのまま、kg から逆算した長い率は小数 1 位へ。
 * 🔴 表示だけで、保存する率は変えない（丸めた率から kg を計算し直さない）。数字でなければそのまま返す。
 */
export function formatDustRateDisplay(raw: string): string {
  if (!raw) return raw;
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  return Math.abs(n * 10 - Math.round(n * 10)) < 1e-9 ? String(n) : n.toFixed(1);
}
