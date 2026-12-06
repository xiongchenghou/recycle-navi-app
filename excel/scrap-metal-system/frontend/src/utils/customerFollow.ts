/**
 * お客様フォロー（価格に敏感な客の引き留め・裁定 306〔仮番〕第①便・D 稿 3xwu2Rnk）の判断。
 * 画面（`pages/CustomerFollowPage.tsx`）は描画テストが無いので、出す／出さない・数・文はここで決めて釘を刺す。
 * 🔴 単価は一切動かさない（提示だけ）。比べる値は全部後端が出した物で、ここは並べ方と言い方だけ。
 */
import type {
  RetentionAbsentCustomer, RetentionMonthStats, RetentionOverview, RetentionProductGap,
  RetentionReturnedCustomer, ReviewDecision,
} from '../api/retention';
import { toHalfWidthNum } from './toHalfWidth';

/** 相手の店の符号 → 画面の名前。知らない符号はそのまま出す（黙って消さない） */
export function competitorName(code: string | null | undefined): string {
  if (!code) return '';
  if (code === 'SHINEI') return '新栄';
  return code;
}

/** 価格差 1 つの言い方: 当社が安い時だけ金額（−¥30）・同じか高い時は「同額以上」（D 稿: 高い額は書かない） */
export type GapText = { kind: 'cheaper'; text: string } | { kind: 'notCheaper' };
/** 当社が安いか（差を円に丸めて 1 以上）。行の札・表の赤字・統計卡が同じ口径で判断する */
export function isCheaper(gap: number | null | undefined): gap is number {
  return gap != null && Number.isFinite(gap) && Math.round(gap) > 0;
}

export function gapText(gap: number | null | undefined): GapText {
  // 1 円未満の差は丸めると 0（「−¥0」を出さない）。安いかどうかは丸めた後の額で決める（isCheaper と同じ口径）
  if (!isCheaper(gap)) return { kind: 'notCheaper' };
  return { kind: 'cheaper', text: `−¥${Math.round(gap).toLocaleString('ja-JP')}` };
}

/** 今日の差のいちばん大きい品目（統計卡「今日の新栄との差」）。当社が安い品目が無ければ null */
export function largestGapToday(gaps: RetentionProductGap[] | null | undefined): RetentionProductGap | null {
  let best: RetentionProductGap | null = null;
  for (const g of gaps ?? []) if (isCheaper(g.gap) && (best == null || g.gap > best.gap)) best = g;
  return best;
}

/** 候補（確認待ち）の行。ページを開いた時点で固める（答えても行は消えず、次に開いた時に消える・D 稿②） */
export function candidateRows(overview: RetentionOverview | null | undefined): RetentionAbsentCustomer[] {
  return (overview?.absent ?? []).filter(a => a.candidate);
}

export interface ReviewAnswer {
  decision: ReviewDecision;
  reviewId: number;
  /** 'HH:mm' */
  at: string;
  by?: string | null;
}

/** タブの「候補の確認 n」: 固めた行のうちまだ答えていない数 */
export function pendingCandidateCount(rows: RetentionAbsentCustomer[], answers: ReadonlyMap<number, ReviewAnswer>): number {
  return rows.filter(r => !answers.has(r.customerId)).length;
}

export type AwayScope = 'watched' | 'all';
export type AwayRow =
  | { kind: 'absent'; row: RetentionAbsentCustomer }
  | { kind: 'returned'; row: RetentionReturnedCustomer };

/**
 * 「離れそうな方」の表: 来ていない人を後端の並び（倍率の大きい順）のまま、その後ろに「戻った」人（灰色・7 日）。
 * 「敏感なお客様」では札の付いた人だけ。候補（未確認）は「常連すべて」にだけ出る。
 */
export function awayRows(overview: RetentionOverview | null | undefined, scope: AwayScope): AwayRow[] {
  const absent = (overview?.absent ?? []).filter(a => scope === 'all' || a.watched);
  const returned = (overview?.returned ?? []).filter(r => scope === 'all' || r.watched);
  return [
    ...absent.map(row => ({ kind: 'absent' as const, row })),
    ...returned.map(row => ({ kind: 'returned' as const, row })),
  ];
}

export function awayCounts(overview: RetentionOverview | null | undefined): Record<AwayScope, number> {
  return { watched: awayRows(overview, 'watched').length, all: awayRows(overview, 'all').length };
}

/** 倍率「2.4×」。無ければ「—」 */
export function ratioText(ratio: number | null | undefined): string {
  if (ratio == null || !Number.isFinite(ratio)) return '—';
  return `${ratio.toFixed(1)}×`;
}

/** 「ふだん n 日おき」の n（小数は四捨五入）。無ければ null */
export function usualDays(median: number | null | undefined): number | null {
  if (median == null || !Number.isFinite(median) || median <= 0) return null;
  return Math.max(1, Math.round(median));
}

/** 'YYYY-MM-DD' → 'MM/DD' */
export function shortDate(iso: string | null | undefined): string {
  if (!iso || iso.length < 10) return '—';
  return `${iso.slice(5, 7)}/${iso.slice(8, 10)}`;
}

/** 'YYYY-MM-DDTHH:mm[:ss]' → 'MM/DD HH:mm' */
export function shortDateTime(iso: string | null | undefined): string {
  if (!iso || iso.length < 16) return shortDate(iso);
  return `${shortDate(iso)} ${iso.slice(11, 16)}`;
}

/** 戻った割合（%）。今月一覧に入った人が 0 なら null（0% と書かない） */
export function returnRate(stats: Pick<RetentionMonthStats, 'entered' | 'returned'> | null | undefined): number | null {
  if (!stats || stats.entered <= 0) return null;
  return Math.round((stats.returned / stats.entered) * 100);
}

export const CONTACT_CHANNELS = ['PHONE', 'LINE', 'SMS', 'IN_PERSON'] as const;
export const CONTACT_RESULTS = ['REACHED', 'NO_ANSWER', 'WILL_COME', 'DECLINED', 'OTHER'] as const;
export type ContactFormChannel = typeof CONTACT_CHANNELS[number];
export type ContactFormResult = typeof CONTACT_RESULTS[number];

export interface ContactForm {
  channel: ContactFormChannel | null;
  result: ContactFormResult | null;
  note: string;
}

/** 連絡の記録が押せるか（手段と結果は必須・メモは 500 字まで） */
export function contactFormError(f: ContactForm): 'channel' | 'result' | 'noteTooLong' | null {
  if (!f.channel) return 'channel';
  if (!f.result) return 'result';
  if (f.note.trim().length > 500) return 'noteTooLong';
  return null;
}

/** 'YYYY-MM-DD' に n 日足す（時区を跨がないよう UTC の暦で数える） */
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** 聞いた店頭価格の入れられる日付の幅（後端: 60 日より前・未来は止める） */
export function quoteDateBounds(today: string): { min: string; max: string } {
  return { min: addDays(today, -60), max: today };
}

export interface QuoteForm {
  productId: number | null;
  /** 入力のまま（全角は呼び出し側で半角にしてある） */
  price: string;
  quotedOn: string;
}

/** 店頭価格の記録が押せるか。後端と同じ幅（0 より大きく 100,000 以下・60 日以内・未来でない） */
export function quoteFormError(f: QuoteForm, today: string): 'product' | 'price' | 'date' | null {
  if (f.productId == null) return 'product';
  const p = Number(f.price.trim());
  if (!f.price.trim() || !Number.isFinite(p) || p <= 0 || p > 100000) return 'price';
  const { min, max } = quoteDateBounds(today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.quotedOn) || f.quotedOn < min || f.quotedOn > max) return 'date';
  return null;
}

/**
 * 札に選べる「主に売る品目」: 後端が今日の比較に載せた重点品目（gaps ∪ noPriceProducts）の名前を商品一覧と突き合わせる。
 * 分類の決め事（銅類・真鍮…）を前端に写さないため、後端が重点とした名前だけを使う。
 */
export function focusProductOptions(
  products: ReadonlyArray<{ id: number; name: string }>,
  overview: Pick<RetentionOverview, 'gaps' | 'noPriceProducts'> | null | undefined,
): Array<{ id: number; name: string }> {
  const names = new Set<string>([
    ...(overview?.gaps ?? []).map(g => g.productName),
    ...(overview?.noPriceProducts ?? []),
  ]);
  const byId = new Map<number, { id: number; name: string }>();
  for (const g of overview?.gaps ?? []) byId.set(g.productId, { id: g.productId, name: g.productName });
  for (const p of products) if (names.has(p.name) && !byId.has(p.id)) byId.set(p.id, { id: p.id, name: p.name });
  return [...byId.values()];
}

/** 札の「主に売る品目」を押した時の次の選択（同じ物を押すと外す） */
export function toggleFocus(ids: readonly number[], id: number): number[] {
  return ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
}

/** 'HH:mm'（JST の画面時刻）。Date を受けて文字にするだけ */
export function hhmm(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 電話番号を tel: に入れる形（数字と + だけ）。番号が無ければ null（釦を出さない） */
export function telHref(phone: string | null | undefined): string | null {
  const digits = toHalfWidthNum(phone ?? '').replace(/[^\d+]/g, '');
  return digits.length >= 3 ? `tel:${digits}` : null;
}

const KNOWN_CHANNELS = ['PHONE', 'LINE', 'SMS', 'IN_PERSON', 'OTHER'] as const;
/** 記録の手段・結果の符号を画面の名前の鍵へ。知らない符号は null（呼び出し側が符号のまま出す＝黙って消さない） */
export function channelLabelKey(code: string): `customerFollow.channel.${typeof KNOWN_CHANNELS[number]}` | null {
  const k = KNOWN_CHANNELS.find(x => x === code);
  return k ? `customerFollow.channel.${k}` : null;
}
export function resultLabelKey(code: string): `customerFollow.result.${ContactFormResult}` | null {
  const k = CONTACT_RESULTS.find(x => x === code);
  return k ? `customerFollow.result.${k}` : null;
}

/** 当社が安い時だけ「−¥30」・そうでなければ null（呼び出し側が「同額以上」と書く） */
export function cheaperText(gap: number | null | undefined): string | null {
  const g = gapText(gap);
  return g.kind === 'cheaper' ? g.text : null;
}

/** 前回の来店からの品目ごとの最大差のうち、当社が安かった中でいちばん大きい物（候補行の理由 2 行目） */
export function largestMaxGap<T extends { maxGap: number }>(gaps: readonly T[] | null | undefined): T | null {
  let best: T | null = null;
  for (const g of gaps ?? []) if (isCheaper(g.maxGap) && (best == null || g.maxGap > best.maxGap)) best = g;
  return best;
}
