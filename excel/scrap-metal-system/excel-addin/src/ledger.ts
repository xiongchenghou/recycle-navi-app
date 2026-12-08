/**
 * 伝票台帳（工作簿の表 1 行 = 明細 1 行）と後端の間の、Excel に依らない部分。
 *
 *  - 面板で開いた伝票 → 台帳の行（状態「未同期」で先に書く。送るのはその後）
 *  - 台帳の「未同期」と、面板なしで手で足した行 → 伝票ごとにまとめて送る形へ
 *  - 後端の返事 → 行ごとの書き戻し（系統金額・version・状態）。台帳の式の金額と違えば赤（黙って直さない）
 */
import { applyServerSlip, isSlipLine, PAYMENT_LABEL, SLIP_TYPE_LABEL, type Draft, type Line, type PaymentMethod } from './model';
import { KIND_SALE, type LedgerColumn } from './formulas';
import { ApiError } from './api';
import { continuationSizes, ROWS_PER_SLIP } from './continuation';
import { baseOf, isProvisionalKey, type SlipKey } from './provisional';
import { parseStamp } from './ledgerConfirm';
import { sentSig } from './sentSnapshot';


export type Row = Partial<Record<LedgerColumn, string | number | null>>;
export interface CachedCustomer { plateNo: string; name: string; id: number }
export interface CachedProduct { name: string; id: number }

export const PENDING = '未同期';
export const SYNCED = '同期済';
export const CHECK = '要確認';
/** 台帳・_顧客 の「証件」列の印（断網で証件の写しの無い個人に開いた伝票） */
export const ID_MISSING = '未登録';

/**
 * 面板の下書き → 台帳の行（値の列だけ。式の列は工作簿側が持つ）。
 * 7 行を超えたら続き伝票: 番号を枚数ぶん渡し、後端と同じ切り方（continuation.ts）で行ごとに番号を振る。clientId は組で 1 つ
 */
export function draftToRows(d: Draft, slipNos: SlipKey | SlipKey[], date: string, o: { idMissing?: boolean } = {}): Row[] {
  const lines = d.lines.filter(isSlipLine);
  const nos = Array.isArray(slipNos) ? slipNos : [slipNos];
  const sizes = continuationSizes(lines.length);
  if (nos.length !== Math.max(sizes.length, 1)) throw new Error(`${lines.length} 行は ${sizes.length} 枚に分かれます（番号が ${nos.length} 個）`);
  const noOf = sizes.flatMap((n, k) => Array(n).fill(nos[k]) as SlipKey[]);
  const prov = isProvisionalKey(nos[0]) ? baseOf(nos[0]) : '';
  return lines.map((l, i) => ({
    伝票番号: noOf[i] ?? nos[0],
    clientId: d.clientId,
    日付: date,
    区分: SLIP_TYPE_LABEL[d.slipType],
    支払: PAYMENT_LABEL[d.paymentMethod],
    車号: d.plateNo.trim(),
    顧客入力: d.customerName.trim(),
    顧客ID: d.customerId ?? '',
    品名: l.productName.trim(),
    総重量: l.gross,
    皮重: l.tare,
    ダスト率入力: l.dustRate,
    重量引: l.weightDeduction,
    単価入力: l.unitPrice,
    状態: PENDING,
    備考: d.remarks?.trim() ?? '',
    税率: d.slipType === 'SALE' && d.taxRate != null ? d.taxRate : '',
    仮番: prov,
    証件: o.idMissing && d.slipType !== 'SALE' ? ID_MISSING : '',
  }));
}

const blank = (v: unknown) => v == null || String(v).trim() === '';
const n = (v: unknown) => (blank(v) ? 0 : Number(v));

/** Excel の日付（1900 系の通し番号）か 'YYYY-MM-DD' / 'YYYY/M/D' → 'YYYY-MM-DD' */
export function parseDate(v: unknown): string | undefined {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return d.toISOString().slice(0, 10);
  }
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(String(v ?? '').trim());
  if (!m) return undefined;
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

export interface PendingSlip {
  /** 1 枚目の番号（仮番の伝票は 1 枚目の仮番） */
  slipNo: SlipKey;
  /** 組の番号（続き伝票が無ければ [slipNo]）。仮番なら枚ごとの鍵（仮-…-001・仮-…-001-2） */
  slipNos: SlipKey[];
  /** 仮番の伝票: 組の仮番。送るときは slipNo を空にしてこれを送り、番号は後端が振る */
  provisionalNo?: string;
  rowIdx: number[];
  /** 枚ごとの行（rowIdx を枚で区切ったもの） */
  sheetRows: number[][];
  /** 既に台帳にある clientId。無ければ（手で足した行）送る前に作って書き戻す */
  clientId?: string;
  date?: string;
  draft?: Draft;
  /** 送れない理由（要確認に回す） */
  problem?: string;
  /** 証件の写しの無い個人の伝票（台帳の「証件」＝未登録）。画面に出すだけで後端へは送らない（後端は写しから実時間で判定する） */
  idMissing?: boolean;
  /**
   * 単価 0 で外した行（統括窗 11-18: 断網中に台帳で 0 にされた行。後端は 400 で拒む）。
   * idx＝台帳の行、lines＝伝票の中で何行目か（1 始まり）。送れたら残りの行も要確認にする
   */
  dropped?: { idx: number[]; lines: number[] };
  /** 断網中に「印刷成功」を押した時刻（後端 localPrintedAt の形）。無ければ SAVED で入る */
  localPrintedAt?: string;
  /** 断網中に「出納帳へ記入」を押した時刻（入った後に /cash/ledger/confirm の confirmedAt） */
  ledgerAt?: string;
  /** 「この伝票を直す」の直し: 開いたときの系統の版（PUT /excel/slips/{no} の baseVersion・reopen.ts） */
  baseVersion?: number;
}

/** 送る対象: 状態が「未同期」の行と、状態が空で番号と品名がある行（面板なしで手で足した行） */
export function isPendingRow(r: Row): boolean {
  if (r.状態 === PENDING) return true;
  return blank(r.状態) && !blank(r.伝票番号) && !blank(r.品名);
}

/** 台帳の伝票番号 → 組み分けの鍵（正式番号は整数・仮番は文字のまま）。どちらでもなければ undefined */
export function slipKeyOf(v: unknown): SlipKey | undefined {
  const s = String(v ?? '').trim();
  if (isProvisionalKey(s)) return s;
  const no = Number(v);
  return s !== '' && Number.isInteger(no) && no > 0 ? no : undefined;
}

const unreadable = (k: SlipKey) => typeof k === 'number' && k < 0;

export function collectPending(rows: Row[], customers: CachedCustomer[], products: CachedProduct[]): PendingSlip[] {
  const groups = new Map<SlipKey, number[]>();
  const order: SlipKey[] = [];
  rows.forEach((r, i) => {
    if (!isPendingRow(r)) return;
    const k = slipKeyOf(r.伝票番号) ?? -1 - i; // 番号が読めない行は 1 行ずつ要確認
    if (!groups.has(k)) { groups.set(k, []); order.push(k); }
    groups.get(k)!.push(i);
  });
  // 同じ clientId の番号は 1 組（続き伝票）として 1 回で送る
  const cid = (k: SlipKey) => (unreadable(k) ? '' : String(rows[groups.get(k)![0]].clientId ?? '').trim());
  const merged: SlipKey[][] = [];
  const byCid = new Map<string, SlipKey[]>();
  for (const k of order) {
    const c = cid(k);
    if (c && byCid.has(c)) { byCid.get(c)!.push(k); continue; }
    const g = [k];
    if (c) byCid.set(c, g);
    merged.push(g);
  }
  return merged.map((ks) => buildGroup(ks, groups, rows, customers, products));
}

function buildGroup(ks: SlipKey[], groups: Map<SlipKey, number[]>, rows: Row[], customers: CachedCustomer[], products: CachedProduct[]): PendingSlip {
  const sheetRows = ks.map((k) => groups.get(k)!);
  const p = buildSlip(ks[0], sheetRows.flat(), rows, customers, products);
  p.slipNos = ks;
  p.sheetRows = sheetRows;
  if (p.problem) return p;
  if (p.dropped) {
    // 外した後の行数で切り直す（後端と同じ切り方）。番号は先頭から使う（余った番号は使わない）
    const sizes = continuationSizes(p.rowIdx.length);
    if (sizes.length > ks.length) {
      return { ...p, rowIdx: [...p.rowIdx, ...p.dropped.idx], problem: `単価 0 の行を外しても ${sizes.length} 枚に分かれます（番号は ${ks.length} 個）。直しは Web で` };
    }
    let at = 0;
    p.sheetRows = sizes.map((n) => p.rowIdx.slice(at, (at += n)));
    p.slipNos = ks.slice(0, sizes.length);
    return p;
  }
  const provs = new Set(ks.map((k) => (typeof k === 'string' ? baseOf(k) : '')));
  if (provs.size > 1) return { ...p, problem: '同じ伝票（clientId）に正式番号と仮番、または別の仮番が混ざっています' };
  const want = continuationSizes(p.rowIdx.length);
  const have = sheetRows.map((r) => r.length);
  if (ks.length === 1 && have[0] > ROWS_PER_SLIP) {
    return { ...p, problem: `1 枚は ${ROWS_PER_SLIP} 行まで（${have[0]} 行あります）。面板で開き直すか Web で入れてください` };
  }
  if (have.join('+') !== want.join('+')) {
    return { ...p, problem: `続き伝票の行の数（${have.join('＋')}）が切り方（${want.join('＋')}）と違います。直しは Web で` };
  }
  return p;
}

function buildSlip(k: SlipKey, idx: number[], rows: Row[], customers: CachedCustomer[], products: CachedProduct[]): PendingSlip {
  const out: PendingSlip = { slipNo: k, slipNos: [k], rowIdx: idx, sheetRows: [idx] };
  if (unreadable(k)) return { ...out, problem: '伝票番号が数字ではありません' };
  if (typeof k === 'string') out.provisionalNo = baseOf(k);
  const rs = idx.map((i) => rows[i]);
  const ids = [...new Set(rs.map((r) => String(r.clientId ?? '').trim()).filter(Boolean))];
  if (ids.length > 1) return { ...out, problem: '同じ伝票番号に別の伝票（clientId）が混ざっています' };
  out.clientId = ids[0];
  if (rows.some((r, i) => !idx.includes(i) && slipKeyOf(r.伝票番号) === k && r.状態 === SYNCED)) {
    return { ...out, problem: '同期済の伝票に行が足されています（直しは Web で）' };
  }
  // 版のある正式番号の未同期＝「この伝票を直す」の直し（版の無い数字の未同期は号池の頃の行）
  if (typeof k === 'number' && !blank(rs[0].version)) out.baseVersion = Number(rs[0].version);
  if (typeof k === 'number' && !out.clientId && out.baseVersion == null) {
    return { ...out, problem: '手で書いた伝票は数字の番号では送れません（正式番号はサーバーが振ります）。台帳 A1 の「次の手書き仮番」を全行に入れてください' };
  }
  const date = parseDate(rs[0].日付);
  if (!date) return { ...out, problem: '日付がありません' };
  out.date = date;
  // 組のどの行に書いてあっても同じ（面板は全行に書く）
  out.localPrintedAt = rs.map((r) => parseStamp(r.印刷時刻)).find(Boolean);
  out.ledgerAt = rs.map((r) => parseStamp(r.記入時刻)).find(Boolean);
  if (rs.some((r) => String(r.証件 ?? '').trim() === ID_MISSING)) out.idMissing = true;
  const first = rs[0];
  const name = String(first.顧客 ?? first.顧客入力 ?? '').trim();
  if (!name) return { ...out, problem: 'お客様がわかりません（名前を入れてください）' };
  if (name.startsWith('※')) return { ...out, problem: '車号に客が複数います（名前を入れてください）' };
  const plate = String(first.車号 ?? '').trim();
  let customerId: number | undefined = blank(first.顧客ID) ? undefined : Number(first.顧客ID);
  if (customerId == null && blank(first.顧客入力) && plate) {
    const hits = customers.filter((c) => c.plateNo === plate);
    if (hits.length === 1) customerId = hits[0].id;
  }
  const lines: Line[] = [];
  const keptIdx: number[] = [];
  const dropped = { idx: [] as number[], lines: [] as number[] };
  for (const [j, r] of rs.entries()) {
    const g = n(r.総重量), t = n(r.皮重), wd = n(r.重量引), price = n(r.単価 ?? r.単価入力), rate = n(r.ダスト率 ?? r.ダスト率入力);
    if ([g, t, wd, price, rate].some((x) => Number.isNaN(x))) return { ...out, problem: `${j + 1} 行目: 数字でない値があります` };
    if (g < t) return { ...out, problem: `${j + 1} 行目: 皮重が総重量より大きい` };
    const productName = String(r.品名 ?? '').trim();
    // Web と同じ: 単価の無い行（品名と総重量はある）は伝票に入れない（販売の売値なしも同じ）
    if (productName && g && !price) { dropped.idx.push(idx[j]); dropped.lines.push(j + 1); continue; }
    keptIdx.push(idx[j]);
    lines.push({
      productId: products.find((p) => p.name === productName)?.id,
      productName, gross: g, tare: t, dustRate: rate, weightDeduction: wd, unitPrice: price,
    });
  }
  if (!lines.length) {
    const what = String(first.区分 ?? '').trim() === KIND_SALE ? '売値' : '単価';
    return { ...out, problem: `${what}がすべて 0 です（系統に入れられません）。${what}を入れ直すか Web で入れてください` };
  }
  if (dropped.idx.length) { out.rowIdx = keptIdx; out.dropped = dropped; }
  const kind = String(first.区分 ?? '').trim();
  const taxRate = blank(first.税率) ? undefined : Number(first.税率);
  if (taxRate != null && (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100)) {
    return { ...out, problem: `税率「${first.税率}」が読めません（0〜100 の数字か空）` };
  }
  const pay = String(first.支払 ?? '').trim();
  const payCode = (Object.entries(PAYMENT_LABEL).find(([, v]) => v === pay)?.[0] ?? (pay ? undefined : 'CASH')) as PaymentMethod | undefined;
  if (!payCode) return { ...out, problem: `支払「${pay}」が読めません（現金・月結・振込）` };
  if (kind && kind !== KIND_SALE && kind !== SLIP_TYPE_LABEL.PURCHASE) return { ...out, problem: `区分「${kind}」が読めません（買取・販売）` };
  out.draft = {
    clientId: out.clientId ?? '', slipNo: typeof k === 'number' ? k : undefined, customerId, customerName: name, plateNo: plate,
    slipType: kind === KIND_SALE ? 'SALE' : 'PURCHASE', paymentMethod: payCode, lines,
    remarks: String(first.備考 ?? '').trim() || undefined,
    taxRate: kind === KIND_SALE ? taxRate : undefined,
  };
  return out;
}

export interface RowChange { idx: number; set: Row; red?: LedgerColumn[]; clearRed?: boolean }

type ServerSlip = Parameters<typeof applyServerSlip>[1];

/** 仮番が撞いたとき後端が返す、先に在った伝票 */
export interface ProvisionalConflict { slipNo?: number | null; deviceId?: string | null }

/**
 * 送れた（組）: 枚ごとに、その枚の系統の値を書く。slips が無い（古い後端・1 枚）ときは slip だけ。
 * 仮番の伝票は、伝票番号を後端の振った正式番号へ書き換える（「仮番」列は残す）。
 * 仮番が撞いた: 伝票は入っている（同期済）。最後エラーに撞いた番号を書き、伝票番号を赤に（Web 側でも要確認）
 */
export function groupSuccessChanges(p: PendingSlip, rows: Row[], slip: ServerSlip, slips?: ServerSlip[], conflict?: ProvisionalConflict[]): RowChange[] {
  const ch = groupSheets(p, rows, slip, slips);
  if (!p.provisionalNo || ch.some((c) => c.set.状態 !== SYNCED)) return ch;
  const sheets = slips && slips.length ? slips : [slip];
  const noAt = new Map<number, number>();
  p.sheetRows.forEach((idx, k) => idx.forEach((i) => noAt.set(i, sheets[k]?.slipNo ?? sheets[0].slipNo)));
  const hit = (conflict ?? []).map((c) => (c.slipNo != null ? `No.${c.slipNo}` : '番号なし')).join('・');
  for (const c of ch) {
    c.set.伝票番号 = noAt.get(c.idx)!;
    c.set.仮番 = p.provisionalNo;
    if (hit) {
      c.red = [...(c.red ?? []), '伝票番号'];
      const before = String(c.set.最後エラー ?? '');
      c.set.最後エラー = `仮番が他の伝票と重なりました（${hit}）。両方とも系統に入っています。Web で確かめてください${before ? ` / ${before}` : ''}`.slice(0, 200);
    }
  }
  return ch;
}

function groupSheets(p: PendingSlip, rows: Row[], slip: ServerSlip, slips?: ServerSlip[]): RowChange[] {
  if (p.sheetRows.length <= 1) return successChanges(p, rows, slips?.[0] ?? slip);
  if (!slips || slips.length !== p.sheetRows.length) {
    return failureChanges(p, new ApiError(422, `系統の返事が ${slips?.length ?? 1} 枚（台帳は ${p.sheetRows.length} 枚）`));
  }
  let at = 0;
  return p.sheetRows.flatMap((idx, k) => {
    const lines = p.draft!.lines.slice(at, at + idx.length);
    at += idx.length;
    const sheet: PendingSlip = { ...p, slipNo: p.slipNos[k], slipNos: [p.slipNos[k]], rowIdx: idx, sheetRows: [idx], draft: { ...p.draft!, lines } };
    return successChanges(sheet, rows, slips[k]);
  });
}

/** 送れた: 系統の値を横に書き、状態を同期済に。台帳の式の金額と違うセルは赤 */
export function successChanges(p: PendingSlip, rows: Row[], server: ServerSlip): RowChange[] {
  const applied = applyServerSlip(p.draft!, server);
  const total = applied.saved!.totalAmount;
  const diffs: string[] = [];
  const changes = p.rowIdx.map((idx, j) => {
    const amt = applied.lines[j]?.server?.amount ?? 0;
    const red: LedgerColumn[] = [];
    if (n(rows[idx].金額) !== amt) { red.push('系統金額'); diffs.push(`${j + 1} 行目 台帳 ¥${n(rows[idx].金額)} → 系統 ¥${amt}`); }
    if (n(rows[idx].伝票合計) !== total) red.push('系統合計');
    return {
      idx, clearRed: true, red,
      set: { 系統金額: amt, 系統合計: total, version: applied.saved!.version, 状態: SYNCED, 最後エラー: '', 送った中身: sentSig(rows[idx]) } as Row,
    };
  });
  if (diffs.length || changes.some((c) => c.red!.length)) {
    for (const c of changes) c.set.最後エラー = `系統と金額が違います（台帳は直していません）: ${diffs.join(' / ') || '合計'}`;
  }
  return changes;
}

/**
 * 送れなかった。409（番号の押さえが無い・使用済み）と 400 は何度送っても同じなので要確認。
 * それ以外（断網・5xx・ログイン切れ）は未同期のまま、次の補発で送り直す。
 */
/**
 * 台帳に今ある値と同じ書き込みは落とす。11-19 jinwa-pc: 送れない仮番が残っている間、20 秒ごとの補発が同じ失敗を毎回書き
 * →そのたびに自動保存→Excel の「ファイル→印刷」画面が閉じて表へ戻された。中身が変わらない書き込みは工作簿に触らない
 */
export function onlyChanged(rows: Row[], ch: RowChange[]): RowChange[] {
  return ch.filter((c) => c.clearRed || (c.red?.length ?? 0) > 0
    || Object.entries(c.set).some(([k, v]) => String((rows[c.idx] as any)?.[k] ?? '') !== String(v ?? '')));
}

export function failureChanges(p: PendingSlip, err: unknown): RowChange[] {
  const status = err instanceof ApiError ? err.status : 0;
  const final = status === 409 || status === 400 || status === 422;
  const text = err instanceof Error ? err.message : String(err);
  // 単価 0 で外した行も同じ状態に（1 枚の伝票が未同期と要確認に割れない）
  return [...p.rowIdx, ...(p.dropped?.idx ?? [])].map((idx) => ({
    idx, set: { 状態: final ? CHECK : PENDING, 最後エラー: `${final ? `[${status}] ` : ''}${text}`.slice(0, 200) },
  }));
}

/**
 * 単価 0 の行を外して送れた伝票: 残りの行は系統の値を書いたうえで要確認（何行目を外したか）、外した行も要確認。
 * 正式番号の伝票は、切り直した枚の番号へ残りの行の伝票番号を揃える（仮番の伝票は groupSuccessChanges が正式番号へ）
 */
export function droppedChanges(p: PendingSlip, ch: RowChange[], firstNo: number): RowChange[] {
  if (!p.dropped) return ch;
  const which = `${p.dropped.lines.join('・')} 行目`;
  const sheetNo = new Map<number, SlipKey>();
  p.sheetRows.forEach((idx, k) => idx.forEach((i) => sheetNo.set(i, p.slipNos[k])));
  const kept = ch.map((c) => ({
    ...c,
    set: {
      ...c.set,
      ...(p.provisionalNo || c.set.状態 !== SYNCED ? {} : { 伝票番号: sheetNo.get(c.idx) ?? p.slipNo }),
      状態: CHECK,
      最後エラー: `系統に入りました（No.${firstNo}）。単価 0 の ${which}を外しています（台帳の単価を直しても系統には入りません・Web で）${c.set.最後エラー ? ` / ${c.set.最後エラー}` : ''}`.slice(0, 200),
    },
  }));
  const gone = p.dropped.idx.map((idx, k): RowChange => ({ idx, set: { 状態: CHECK, 最後エラー: `単価 0 のため系統に入れていません（No.${firstNo} の ${p.dropped!.lines[k]} 行目）` } }));
  return [...kept, ...gone];
}

/** 伝票は入ったが出納帳への記入が送れなかった: 同期済のまま、最後エラーに書いて記入時刻を赤（Web の未記入から記入してもらう） */
export function ledgerFailChanges(p: PendingSlip, err: unknown, firstNo: number): RowChange[] {
  const text = err instanceof Error ? err.message : String(err);
  return [...p.rowIdx, ...(p.dropped?.idx ?? [])].map((idx) => ({
    idx, red: ['記入時刻'] as LedgerColumn[],
    set: { 最後エラー: `伝票は系統に入りました（No.${firstNo}）。出納帳への記入を送れませんでした（${text}）。Web の出納帳の未記入から記入してください`.slice(0, 200) },
  }));
}

export function problemChanges(p: PendingSlip): RowChange[] {
  return p.rowIdx.map((idx) => ({ idx, set: { 状態: CHECK, 最後エラー: p.problem! } }));
}

/**
 * 断網で台帳に残した伝票の印刷画面の見出し。保存した瞬間の言葉のままにせず、台帳の今の状態から出す
 * （補発が済んだのに「（未同期）」と出続けていた）。全行が同期済で番号が数字なら正式番号だけ
 */
export function keptTitle(rows: Row[], clientId: string, key: SlipKey, check: boolean): string {
  const mine = rows.filter((r) => r.clientId === clientId);
  const label = (k: SlipKey) => (typeof k === 'number' ? `No.${k}` : k);
  if (mine.some((r) => r.状態 === CHECK)) return `${label(key)}（要確認）`;
  const nos = [...new Set(mine.map((r) => r.伝票番号))];
  if (mine.length && mine.every((r) => r.状態 === SYNCED) && nos.every((n) => /^\d+$/.test(String(n)))) return `No.${nos.join('・')}`;
  return `${label(key)}（${check ? '要確認' : '未同期'}）`;
}

/** keptTitle が正式番号だけ（＝補発が済んだ）なら、印刷画面の説明を差し替える文。まだなら undefined（保存時の説明のまま） */
export function keptSyncedNote(title: string): string | undefined {
  return /^No\.[\d・]+$/.test(title) ? `${title} で系統に入りました。紙は仮番のままで大丈夫です（Web では仮番でも探せます）。` : undefined;
}
