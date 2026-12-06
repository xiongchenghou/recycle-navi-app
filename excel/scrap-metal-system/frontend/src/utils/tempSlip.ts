import type { SlipFormItem, SlipTabState } from '../types';
import { emptySlipFormItem } from '../types';
import { calculateLine } from './calculation';
import { toHalfWidthNum } from './toHalfWidth';
import type { TempSlipItem, TempSlipRequestBody, TempSlipRequestItem, TempSlipView } from '../api/tempSlips';
import { snapshotUnit } from './slipItemSummary';

/**
 * 一時計量票（正式な伝票ではない計量の紙・大王 2026-10-05）の画面側の判断を<b>純関数</b>に集めたもの
 * （判断を JSX に埋めない: この画面群には描画テストが少ない）。
 *
 * <p>🔴 <b>金額・正味・税・合計はここで計算して送らない</b>。サーバーが正式伝票と同じ実装で出す
 * （金額・正味・行ごとの税区分を送っても捨てられる）。ここで計算するのは<b>押せるかどうかの事前確認</b>だけで、
 * 最終の判断（正味 0 以下の拒否など）は常にサーバーが持つ。</p>
 *
 * <p>i18n は import しない（返すのは区分コードだけ。文言は描画側が訳す）。</p>
 */

/** 1 枚に載せる行数の上限。後端 {@code TempWeighSlipService.MAX_ITEMS} と同じ数（変えるときは両端同時に） */
export const TEMP_SLIP_MAX_ITEMS = 10;

type RowFields = Pick<SlipFormItem, 'productName' | 'grossWeight' | 'emptyWeight' | 'dustRate' | 'weightDeduction'
  | 'unitPrice' | 'unit'>;

/** 空文字・非数は undefined（0 は 0）。「空」と「0」を区別するための入口 */
export function numOrUndefined(v: string | undefined | null): number | undefined {
  if (v === undefined || v === null) return undefined;
  const t = String(v).trim();
  if (t === '') return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * 一時計量票に載せる行か。<b>品名があり、総重が 0 より大きい</b>行だけ。
 * 単価は要らない（単価の無い行を出せることが目的）。⚠️ 正式伝票の {@code isSubmittableItem}
 * （品名・重量・単価/金額）とは<b>単価の条件だけ</b>意図的に違う。金額だけの調整行（総重なし）は載らない。
 */
export function isTempSlipRow(it: Pick<SlipFormItem, 'productName' | 'grossWeight'>): boolean {
  return it.productName.trim() !== '' && (numOrUndefined(it.grossWeight) ?? 0) > 0;
}

export type TempSlipBlocker = 'NO_ITEM' | 'TOO_MANY' | 'NO_NET';

/** 事前確認で押せない理由（押せるなら null）。サーバーも同じ条件で拒否するので、画面は先に言うだけ */
export function tempSlipBlocker(items: ReadonlyArray<RowFields>): TempSlipBlocker | null {
  const rows = items.filter(isTempSlipRow);
  if (rows.length === 0) return 'NO_ITEM';
  if (rows.length > TEMP_SLIP_MAX_ITEMS) return 'TOO_MANY';
  for (const it of rows) {
    const gross = numOrUndefined(it.grossWeight) ?? 0;
    const empty = numOrUndefined(it.emptyWeight) ?? 0;
    const dust = numOrUndefined(it.dustRate) ?? 0;
    const wd = numOrUndefined(it.weightDeduction) ?? 0;
    // 正式伝票の画面と同じ関数（calculateLine）で正味を出す。単価は正味に影響しないので 0
    if (calculateLine(gross, empty, dust, wd, 0, false).netWeight <= 0) return 'NO_NET';
  }
  return null;
}

type BodyTab = Pick<SlipTabState, 'slipType' | 'plateNo' | 'customerName' | 'salePriceTaxMode' | 'taxRate' | 'items'>;

function rowOf(it: RowFields): TempSlipRequestItem {
  const row: TempSlipRequestItem = {
    productName: it.productName.trim(),
    grossWeight: numOrUndefined(it.grossWeight) as number,
  };
  const empty = numOrUndefined(it.emptyWeight);
  const dust = numOrUndefined(it.dustRate);
  const wd = numOrUndefined(it.weightDeduction);
  // 🔴 単価は「空」なら項目ごと付けない。0 を送ると「単価 0（有効・合計に入る）」になってしまう
  const price = numOrUndefined(it.unitPrice);
  if (empty !== undefined) row.emptyWeight = empty;
  if (dust !== undefined) row.dustRate = dust;
  if (wd !== undefined) row.weightDeduction = wd;
  if (price !== undefined) row.unitPrice = price;
  if (it.unit) row.unit = it.unit;
  return row;
}

/**
 * 発行リクエストの本文。客先・車号は填めたときだけ。販売は<b>整単</b>の税区分と税率、仕入は送らない
 * （仕入は内税 10 固定。送っても後端は無視する）。行ごとの税区分・金額・正味は付けない。
 */
export function buildTempSlipBody(tab: BodyTab, clientRequestId: string): TempSlipRequestBody {
  const body: TempSlipRequestBody = {
    clientRequestId,
    slipType: tab.slipType === 'SALE' ? 'SALE' : 'PURCHASE',
    items: tab.items.filter(isTempSlipRow).map(rowOf),
  };
  const customer = tab.customerName?.trim();
  const plate = tab.plateNo?.trim();
  if (customer) body.customerName = customer;
  if (plate) body.plateNo = plate;
  if (body.slipType === 'SALE') {
    body.salePriceTaxMode = tab.salePriceTaxMode === 'INCL' ? 'INCL' : 'EXCL';
    if (typeof tab.taxRate === 'number') body.taxRate = tab.taxRate;
  }
  return body;
}

/**
 * 鍵を除いた本文の指紋。<b>同じ内容を押し直したときは同じ鍵を使い回す</b>（サーバーは同じ鍵・同じ内容の再送に
 * 元の番号を返す＝二重押しで 2 枚目の番号を取らない）ために使う。内容が変われば別の鍵にする。
 */
export function tempSlipFingerprint(body: TempSlipRequestBody): string {
  const { clientRequestId: _ignored, ...rest } = body;
  void _ignored;
  return JSON.stringify(rest);
}

// ───────────────────────── 記録一覧 ─────────────────────────

/** 状態バッジの区分（文言は描画側が訳す）。草稿どおり 未転記＝琥珀・転記済＝緑ではなく中立（緑は「記入済」専用） */
export function tempSlipStatusKind(status: TempSlipView['status']): 'pending' | 'converted' | 'void' {
  if (status === 'CONVERTED') return 'converted';
  if (status === 'VOID') return 'void';
  return 'pending';
}

/** 「正式開単へ続ける」を出してよいのは未転記だけ（転記済み・作廃は出さない） */
export function canContinueFromTemp(view: Pick<TempSlipView, 'status'>): boolean {
  return view.status === 'ISSUED';
}

/** 一覧の「正味重量」。小数 2 位まで・末尾の 0 は落とす・kg を付ける */
export function formatNetWeight(kg: number): string {
  return `${Number(kg.toFixed(2)).toLocaleString('en-US', { maximumFractionDigits: 2 })}kg`;
}

// ───────────────────────── 正式開単へ続ける ─────────────────────────

/**
 * 仮条の行から、正式開単の行を作る。<b>単価は入れない</b>（空のまま・大王 2026-10-05 裁定 (a)）。
 * 仮条の単価は参考表示（{@link referencePrices}）に出すだけ。品名・総重・皮重・ダスト率・重量引・単位だけを写す。
 */
export function tempItemsToFormItems(items: ReadonlyArray<TempSlipItem>): SlipFormItem[] {
  return items.map(it => {
    const empty = it.emptyWeight ?? 0;
    const dust = it.dustRate ?? 0;
    const wd = it.weightDeduction ?? 0;
    // 通常のタブが総重を入れたときに出す正味・ダスト引と同じ関数（calculateLine）。単価は入れないので金額は空のまま
    const calc = calculateLine(it.grossWeight, empty, dust, wd, 0, false);
    return {
      ...emptySlipFormItem(),
      productName: it.productName,
      grossWeight: String(it.grossWeight),
      emptyWeight: empty !== 0 ? String(empty) : '',
      dustRate: dust !== 0 ? String(dust) : '',
      dustDeduction: calc.dustDeduction > 0 ? String(calc.dustDeduction) : '',
      weightDeduction: wd !== 0 ? String(wd) : '',
      netWeight: String(calc.netWeight),
      unitPrice: '',
      amount: '',
      ...(it.unit ? { unit: it.unit } : {}),
    };
  });
}

/** 単価の表示。符号は前（{@code -¥100}）・小数は 2 位まで。0 は「¥0」（空とは別物） */
export function formatUnitPrice(price: number): string {
  const abs = Math.abs(price).toLocaleString('ja-JP', { maximumFractionDigits: 2 });
  return price < 0 ? `-¥${abs}` : `¥${abs}`;
}

/** 「仮条の単価（参考）」: 品名と単価の対。単価が空の行は {@code price: null}（0 は 0 と出す） */
export function referencePrices(items: ReadonlyArray<TempSlipItem>): Array<{ name: string; price: number | null }> {
  return items.map(it => ({ name: it.productName, price: it.unitPrice === undefined ? null : it.unitPrice }));
}

// ───────────────────────── 発行の鍵 ─────────────────────────

/**
 * 1 回の押下ごとの鍵（UUID v4）。<b>同じ内容の押し直しは同じ鍵を使い回す</b>のは呼び出し側の仕事
 * （{@link tempSlipFingerprint} と対）。{@code crypto.randomUUID} は https / localhost でしか無いので、
 * 無い環境（古い WebView・http）では乱数で作る。
 */
export function newClientRequestId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = Math.floor(Math.random() * 16);
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/**
 * 「2026-10-05T14:32:00」→「10/05 14:32」。<b>Date を通さない</b>（後端は JST の壁時計を時区なしで返すので、
 * Date にすると端末の時区で時刻がずれる）。読めない形は空文字。
 */
export function formatTempDateTime(iso: string | undefined | null): string {
  const m = /^\d{4}-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(iso ?? '');
  return m ? `${m[1]}/${m[2]} ${m[3]}:${m[4]}` : '';
}

/**
 * 未転記と転記済みの 2 本の一覧を、新しい順（発行時刻の降順・同時刻は id の降順）に 1 本へ混ぜる。
 * 同じ id が両方に載っていたら 1 件にする（取得の合間に状態が変わっても二重に出さない・後に来た方＝転記済みを採る）。
 */
export function mergeTempRecords(pending: ReadonlyArray<TempSlipView>, converted: ReadonlyArray<TempSlipView>): TempSlipView[] {
  const byId = new Map<number, TempSlipView>();
  for (const r of pending) byId.set(r.id, r);
  for (const r of converted) byId.set(r.id, r);
  return [...byId.values()].sort((a, b) =>
    a.issuedAt < b.issuedAt ? 1 : a.issuedAt > b.issuedAt ? -1 : b.id - a.id);
}

// ───────────────────────── 伝票 № で転記済みにする（手動） ─────────────────────────

/** 伝票番号の入力。全角数字は半角へ。前後の空白は許す。数字以外が混ざる・空・0・桁あふれは無効（9 桁まで＝後端の Integer に収まる） */
export function parseSlipNoInput(raw: string): number | null {
  const t = toHalfWidthNum(String(raw ?? '')).trim();
  if (!/^\d{1,9}$/.test(t)) return null;
  const n = Number(t);
  return n > 0 ? n : null;
}

/**
 * 転記（link）が失敗した理由の区分。文言は描画側が訳す。
 * 🔴 後端の例外文言（{@code TempWeighSlipService.link}）を部分一致で種類へ分けている。後端の語が変わったら
 * ここも直す —— 後端の {@code linkFailureMessagesAreTheContractTheFrontendMaps} が語を固定している。
 * 判断（どの検証に落ちたか）は常にサーバーが持つ。ここは<b>言い換えるだけ</b>で、自分で検証しない。
 */
export type TempLinkFailureKind =
  | 'slipNotFound' | 'slipVoid' | 'typeMismatch' | 'slipEarlier' | 'slipClaimed'
  | 'alreadyConverted' | 'tempVoid' | 'tempNotFound' | 'unreachable' | 'unknown';

export function classifyLinkFailure(status: number | undefined, message: string | undefined): TempLinkFailureKind {
  if (status === undefined) return 'unreachable'; // 応答が無い（通信失敗・タイムアウト）＝転記できたか分からない
  const m = message ?? '';
  if (status === 404) return m.includes('一時計量票が見つかりません') ? 'tempNotFound' : 'slipNotFound';
  if (status === 409) {
    if (m.includes('作廃済みの伝票へは関連づけられません')) return 'slipVoid';
    if (m.includes('仕入／販売の種別')) return 'typeMismatch';
    if (m.includes('より前に作られた')) return 'slipEarlier';
    if (m.includes('別の一時計量票に関連づけ済み')) return 'slipClaimed';
    if (m.includes('別の伝票へ転記済み')) return 'alreadyConverted';
    if (m.includes('作廃済みの一時計量票')) return 'tempVoid';
  }
  return 'unknown';
}

/**
 * 正式伝票の品目の要約。仮条の一覧の要約（後端 {@code summary}）と同じ形「先頭の品名 正味+単位 他N件」にそろえて、
 * 並べて見比べられるようにする。品目が無ければ空。
 */
export function slipItemSummary(items: ReadonlyArray<{ productName: string; netWeight: number; unit?: string | null }> | undefined | null): string {
  if (!items || items.length === 0) return '';
  const first = items[0];
  const net = Number(Number(first.netWeight).toFixed(2));
  let s = `${first.productName} ${net}${snapshotUnit(first)}`;
  if (items.length > 1) s += ` 他${items.length - 1}件`;
  return s;
}

/** 転記済みの行に出す「伝票 No. 100245（手動・10/06 09:12）」。番号が無ければ null（出さない）。自動は番号だけ */
export function convertedLineParts(
  view: Pick<TempSlipView, 'status' | 'convertedSlipNo' | 'convertSource' | 'convertedAt'>,
): { slipNo: number; manual: boolean; at: string } | null {
  if (view.status !== 'CONVERTED' || view.convertedSlipNo === undefined || view.convertedSlipNo === null) return null;
  return { slipNo: view.convertedSlipNo, manual: view.convertSource === 'MANUAL', at: formatTempDateTime(view.convertedAt) };
}
