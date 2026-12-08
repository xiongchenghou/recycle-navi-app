/**
 * Web → Excel の拉回（統括窗 11-18・大王 草稿第 3 版「照这版做」・① #1689「Web → Excel 拉回の対照表」）。
 *
 *  - 台帳に無い伝票（Web で開いた）→ 台帳の最後に足す。見たことのない作廃は足さない
 *  - 同期済の伝票で版が進んだ → 中身が違えばその伝票の行を系統の中身で差し替え（行数が違っても）、
 *    中身が同じなら状態だけ（印刷済・記入済＝完了・記入取消）。作廃は行を消さずに「作廃」
 *  - 未同期・要選択・要確認の行がある伝票は触らない。Excel の直しが送られるとき後端が 409 で差を返し、人が選ぶ
 *  - 最後の変更: 「11:42 Web 単価」のように、いつ・どこで・何が
 */
import { CHECK, PENDING, SYNCED, slipKeyOf, type Row, type RowChange } from './ledger';
import { PAYMENT_LABEL, SLIP_TYPE_LABEL, type PaymentMethod, type SlipType } from './model';
import { sentSig } from './sentSnapshot';


export const VOIDED = '作廃';
/** 出納帳へ記入済（Web の confirmed）。Excel では見るだけ */
export const DONE = '完了';
/** Excel の直しと Web の直しがぶつかった。人が選ぶまで送らない（conflict.ts） */
export const PICK = '要選択';

export interface WebItem {
  productId?: number | null; productName: string; grossWeight: number | string; emptyWeight: number | string;
  dustRate?: number | string | null; weightDeduction?: number | string | null; unitPrice: number | string; amount?: number | string | null;
}
/** 後端 SlipDTO のうち拉回で使う所 */
export interface WebSlip {
  id: number; slipNo: number; version: number; status?: string | null; transactionDate?: string | null;
  customerId?: number | null; customerName?: string | null; plateNo?: string | null;
  slipType?: string | null; paymentMethod?: string | null; remarks?: string | null; taxRate?: number | string | null;
  totalAmount?: number | string | null; printedAt?: string | null; ledgerConfirmedAt?: string | null;
  excelProvisionalNo?: string | null; continuationOfSlipId?: number | null; items?: WebItem[];
  /** Excel では触らない欄（直しを送るとき系統の今の値をそのまま返す・reopen.ts editRequest） */
  region?: string | null; plateRegion?: string | null; plateClass?: string | null; plateKana?: string | null; operatorName?: string | null;
}
export interface PullPlan { append: Row[]; replace: { idx: number[]; rows: Row[] }[]; set: RowChange[] }

const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v));
const txt = (v: unknown) => String(v ?? '').trim();

/** 台帳の状態（同期の状態）。作廃・完了は Excel では直せない */
export function ledgerState(s: Pick<WebSlip, 'status'>): string {
  return s.status === 'VOID' ? VOIDED : s.status === 'LEDGER_CONFIRMED' ? DONE : SYNCED;
}

const payLabel = (m?: string | null) => PAYMENT_LABEL[(m ?? 'CASH') as PaymentMethod] ?? (m === 'PAY_LATER' ? '後日払い' : txt(m));

/** 系統の伝票 → 台帳の行（値の列だけ）。単価・ダスト率は「入力」の列へ（台帳の式がそのまま使う） */
export function webSlipRows(s: WebSlip, note: string): Row[] {
  const type = (s.slipType === 'SALE' ? 'SALE' : 'PURCHASE') as SlipType;
  return (s.items ?? []).map((it): Row => ({
    伝票番号: s.slipNo,
    日付: txt(s.transactionDate).slice(0, 10),
    区分: SLIP_TYPE_LABEL[type],
    支払: payLabel(s.paymentMethod),
    車号: txt(s.plateNo),
    顧客入力: txt(s.customerName),
    顧客ID: s.customerId ?? '',
    品名: txt(it.productName),
    総重量: num(it.grossWeight),
    皮重: num(it.emptyWeight),
    ダスト率入力: num(it.dustRate),
    重量引: num(it.weightDeduction),
    単価入力: num(it.unitPrice),
    系統金額: num(it.amount),
    系統合計: num(s.totalAmount),
    version: s.version,
    状態: ledgerState(s),
    最後エラー: '',
    備考: txt(s.remarks),
    税率: type === 'SALE' && s.taxRate != null && s.taxRate !== '' ? Number(s.taxRate) : '',
    仮番: txt(s.excelProvisionalNo),
    最後の変更: note,
  })).map((r) => ({ ...r, 送った中身: sentSig(r) }));
}

/** 中身の比べ方（後端 diff と同じ欄）。違った欄の名前を返す（空＝中身は同じ） */
function contentDiff(old: Row[], fresh: Row[]): string[] {
  const out = new Set<string>();
  const head: Array<[keyof Row, string]> = [['顧客入力', 'お客様'], ['車号', '車号'], ['区分', '区分'], ['支払', '支払'], ['備考', '備考']];
  for (const [k, label] of head) if (txt(old[0]?.[k]) !== txt(fresh[0]?.[k])) out.add(label);
  if (old.length !== fresh.length) out.add('行');
  const line: Array<[keyof Row, string]> = [['品名', '品名'], ['総重量', '重量'], ['皮重', '重量'], ['重量引', '重量'], ['ダスト率入力', 'ダスト率'], ['単価入力', '単価']];
  for (let i = 0; i < Math.min(old.length, fresh.length); i++) {
    for (const [k, label] of line) {
      const a = old[i][k], b = fresh[i][k];
      if (k === '品名' ? txt(a) !== txt(b) : num(a) !== num(b)) out.add(label);
    }
  }
  return [...out];
}

function statusWord(s: WebSlip, wasDone: boolean): string {
  if (s.status === 'LEDGER_CONFIRMED') return '記入済';
  if (wasDone) return '記入取消';
  if (s.status === 'PRINTED' || s.printedAt) return '印刷済';
  return '状態';
}

/** 送っていない Excel の直しがある（補発が受ける） */
const unsent = (r: Row) => r.状態 === PENDING || r.状態 === PICK || r.状態 === CHECK;

/**
 * 拉回の計画（純関数）。when＝'HH:mm'、src＝その変更の出どころの言い方（'Web' / '別の Excel'）。
 * rows は台帳の今（読むたびの行番号）。1 回の拉回で同じ伝票が 2 度来たら新しい版だけ使う
 */
/** today（JST の yyyy-mm-dd）を渡すと、台帳に無い伝票はその日の分だけ足す（台帳に有る行は日付に依らず直す・大王 11-17「本地只放今天的单」） */
export function planPull(rows: Row[], slips: WebSlip[], when: string, src: (s: WebSlip) => string, today?: string): PullPlan {
  const plan: PullPlan = { append: [], replace: [], set: [] };
  const latest = new Map<number, WebSlip>();
  for (const s of slips) if (!latest.has(s.slipNo) || num(latest.get(s.slipNo)!.version) <= num(s.version)) latest.set(s.slipNo, s);
  for (const s of latest.values()) {
    const idx = rows.flatMap((r, i) => (slipKeyOf(r.伝票番号) === s.slipNo ? [i] : []));
    const who = src(s);
    if (!idx.length) {
      if (s.status !== 'VOID' && (!today || txt(s.transactionDate).slice(0, 10) === today)) plan.append.push(...webSlipRows(s, `${when} ${who} で新規`));
      continue;
    }
    const mine = idx.map((i) => rows[i]);
    if (mine.some(unsent)) continue;
    const have = Math.max(...mine.map((r) => num(r.version)));
    if (num(s.version) <= have) continue;
    if (s.status === 'VOID') {
      plan.set.push(...idx.map((i): RowChange => ({ idx: i, set: { 状態: VOIDED, version: s.version, 最後の変更: `${when} ${who} で作廃` } })));
      continue;
    }
    const keep: Row = { clientId: mine[0].clientId ?? '', ...(txt(mine[0].仮番) ? { 仮番: mine[0].仮番 } : {}) };
    const fresh = webSlipRows(s, '').map((r) => ({ ...r, ...keep }));
    const diff = contentDiff(mine, fresh);
    if (diff.length) {
      const note = `${when} ${who} ${diff.join('・')}`;
      plan.replace.push({ idx, rows: fresh.map((r) => ({ ...r, 最後の変更: note })) });
      continue;
    }
    const wasDone = mine.some((r) => r.状態 === DONE);
    const note = `${when} ${who} ${statusWord(s, wasDone)}`;
    plan.set.push(...idx.map((i, j): RowChange => ({
      idx: i, clearRed: true,
      set: { 状態: ledgerState(s), version: s.version, 系統金額: fresh[j]?.系統金額 ?? '', 系統合計: num(s.totalAmount), 最後の変更: note, 送った中身: sentSig(rows[i]) },
    })));
  }
  return plan;
}
