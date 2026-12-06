/**
 * 外場モードの画面の判断（純関数）。JSX には並べるだけを置き、判断はここで vitest に釘を刺す（frontend.md）。
 *
 * 外場は PC の開単頁と同じ姿（タブ・車番・明細）だが、単価・金額・合計金額・顧客欄は持たない（大王 10-17）。
 * 重量の口径は PC と同じ `utils/calculation.ts`（ダスト引 = Round(基礎重量 × 率 / 100, 2)・正味は 0 未満にしない）。
 */
import { calcDustDeduction, calcNetWeight } from '../utils/calculation';
import { GARBAGE_PRODUCT_ID, type FieldSnapshot } from '../utils/fieldSharedWorkSnapshot';
import { enteredLineOrder, readingValuesOf } from '../utils/fieldOrderTabs';
import { type FieldCopy } from './fieldCopy';
import type { FieldByField } from './realFieldLaunch';

export type FieldPlateValue = { region: string; plateClass: string; kana: string };

export type FieldRow = {
  /** 画面の行キー（読取 ID が付く前は仮キー） */
  key: string;
  readingId: string | null;
  lineId: string | null;
  productId: string | null;
  productName: string;
  gross: string;
  tare: string;
  dustRate: string;
  deduction: string;
  /** 後端へ書けずに画面に残った新しい行が、書くときに試した読取（後端が記録していれば、作り直した画面でもそれに結ぶ・二重にしない） */
  attempt?: string | null;
};

/** 'new'＝車番を入れる前（⓪）。'back' と 'lock' は内場の合図で決まる */
export type FieldTabStatus = 'new' | 'input' | 'sent' | 'back' | 'lock';

export type FieldTab = {
  key: string;
  workId: string | null;
  vehicleNo: string;
  plate: FieldPlateValue;
  rows: FieldRow[];
  remark: string;
  /** remark がこの端末にだけあり、後端へまだ届いていない（送信の失敗後も字は残すので、字の比較では見分けられない） */
  remarkUnsent?: boolean;
  status: FieldTabStatus;
  /** 送信した後に何か直したか（直すまで送信釦は灰色・直したら「もう一度送信」） */
  dirtySinceSend: boolean;
  /** 内場がいま入力中の行（灰色の行＋札） */
  officeBusyRowKeys: string[];
  /** 内場が直した欄（黄色で約 2 秒光らせる）。キーは `${rowKey}:${欄}` */
  officeChangedCells: string[];
  /**
   * 「内場が変更」の札を出す欄（裁定 278〔仮番〕・大王 11-13 卡答）。キーは officeChangedCells と同じ。
   * 光る officeChangedCells はその読み直しの差分だけ（すぐ消える）、こちらは外場がその格で「決定」するまで残る。
   * 平板の内存だけ（port が車ごとに覚える・刷新で消える）。無い＝光る差分と同じ（旧い port）
   */
  officeMarkedCells?: string[];
  /** 最後に送信した時刻（後端 extras.sentAtMs・D 草稿 v5 の「20分以上未処理」）。未送信・分からなければ null／無い */
  sentAtMs?: number | null;
  /** 内場（PC）がこの来場のタブを開いた（後端 extras.pcOpened・削除の確認の ⚠） */
  pcOpened?: boolean;
  /** 内場（PC）のタブの客の名（後端 extras.customerLabel・名前だけ）。null＝出さない（枠は残す・裁定 111）。画面は 2.3 */
  customerLabel?: string | null;
  /** 内場（PC）が「外場へ回す」で作った来場（後端 extras.origin='PC'・D 草稿 7ZMZzo7fqxi1DYqiDz9zd4）。外場で外しても伝票は内場に残る */
  fromOffice?: boolean;
  /** 作成順（呼出日＋呼出番号・文字列で比べられる形）。同車号の ①② に使う。分からない（まだ作業 ID が無い）は null／無い */
  createdOrder?: string | null;
  /**
   * 自分が最後に書いた格を別の書き手が変えた（被盖・2.0 11-09 ②）。seq は端末の中で増える番号 —— 同じ seq は一度だけ鳴らす
   * （タブを写し替えても二度鳴らない）。cells は officeChangedCells にも入る（黄色に光る）
   */
  officeOverwrote?: { seq: number; cells: string[] } | null;
  /** 外場の端末がした分（extras.byField・大王 11-10 卡答 A）。無い＝全部内場（旧い後端・まだ読めていない） */
  byField?: FieldByField | null;
};

export type FieldCell = 'product' | 'gross' | 'tare' | 'dust' | 'deduction';

const num = (s: string): number => {
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};

/**
 * ゴミの行（外場ゴミ 案 1・D 草稿 3DUeBkSRfLW89pU7cvmnpo・契約 field-gomi-contract §1／§7）。品目 ID は予約の 'gomi'（品目一覧には出さない）。
 * 外場は総重量と皮重だけを打つ（ダスト・重量引は 0 のまま）。単価・金額は外場に出さず、内場（PC）が −150/kg 等で扱う。
 * 明細の最下段に沈み、自動の 7 行には数えない。重量の合計・品目の数にも入れない（PC の「重量計（ゴミ含まず）」と同じ）。
 * 売り・買いの区別は外場には無い —— 販売の伝票は PC と後端が断る（2.0 10-31・草稿の「販売では出さない」を覆す）
 */
export const GOMI_PRODUCT_ID = GARBAGE_PRODUCT_ID;
export function isGomiRow(row: Pick<FieldRow, 'productId'>): boolean {
  return row.productId === GOMI_PRODUCT_ID;
}
/**
 * 「その他」だけ量った行（大王 11-08 卡答「主档没有的货选『その他』只称重，品名由内场定，不自动建商品」）。
 * productId は ''（後端・協議の「品名未入力」＝裁定 141 の itemId ""・快照から来る行も ''）。null は「まだ選んでいない」。
 * 品目を選んだ行として送る・数える。PC では品名の欄が赤い「品名未入力」で、保存・印刷の門が品名を入れるまで止める
 */
export const OTHER_PRODUCT_ID = '';
export function isOtherRow(row: Pick<FieldRow, 'productId'>): boolean {
  return row.productId === OTHER_PRODUCT_ID;
}
/** 品目を選んだ行（本物の品目・ゴミ・その他）。null だけが「まだ選んでいない」 */
export function hasProduct(row: Pick<FieldRow, 'productId'>): boolean {
  return row.productId !== null;
}
/**
 * PC（内場）が作った行か。PC の 2 経路（外場へ回す＝FieldHandoverService・PC で足す＝fieldPcEdit）は読取に `pc-` を付け、
 * 外場は素の UUID で作る（2.0 11-12 裁決①・協議は変えない。後端 PcReadingIdPrefixParityTest が両端の約束を固定）。
 * 内場の行は外場で行ごと消さない（✕ は灰色・押すと「内場の行は PC で削除してください」）
 */
export const PC_READING_ID_PREFIX = 'pc-';
export function isOfficeRow(row: Pick<FieldRow, 'readingId'>): boolean {
  return !!row.readingId && row.readingId.startsWith(PC_READING_ID_PREFIX);
}
/** 皮重が総重量以上（正味 0 以下）のゴミの行。後端は断る（INVALID_READING）ので書かずに行へ赤字を出す。他の行は止めない */
export function gomiBlocked(row: FieldRow): boolean {
  if (!isGomiRow(row) || row.gross.trim() === '' || !(num(row.gross) > 0)) return false;
  return num(row.tare) >= num(row.gross);
}
/** ゴミの新しい行（「＋ ゴミ」で足す・端末の中だけに在り、総重量を打って「決定」で書く） */
export function gomiRow(key: string): FieldRow {
  return { key, readingId: null, lineId: null, productId: GOMI_PRODUCT_ID, productName: 'ゴミ', gross: '', tare: '', dustRate: '0', deduction: '0' };
}

/** 1 行の重量（ダスト引 kg・正味 kg）。総重量が無い行は計算しない */
export function rowWeights(row: Pick<FieldRow, 'gross' | 'tare' | 'dustRate' | 'deduction'>): { dustKg: number; net: number } | null {
  if (row.gross.trim() === '' || !(num(row.gross) > 0)) return null;
  const base = num(row.gross) - num(row.tare);
  const dustKg = calcDustDeduction(base, Math.min(100, Math.max(0, num(row.dustRate))), 0);
  return { dustKg, net: calcNetWeight(num(row.gross), num(row.tare), dustKg, num(row.deduction)) };
}

/**
 * 品名より先に重量を打った行（大王 10-23「没有先后顺序」：車が来たらまず総重量、何を売るかは後で）。
 * 後端の読取は品目が無いと作れないので、品名を選ぶまでこの端末の中だけに在る（画面に「品名を選ぶと保存」）
 */
export function rowNeedsProduct(row: FieldRow): boolean {
  if (hasProduct(row)) return false;
  return row.gross.trim() !== '' || num(row.tare) !== 0 || num(row.dustRate) !== 0 || num(row.deduction) !== 0;
}

/**
 * 品名も重量もそろっているのに後端の読取がまだ無い行（書いている最中か、書けなかった）。
 * 書けなかった行が画面にだけ残り、送信が通って伝票から抜けた（8606 2026-10-25）—— 送信の前に書き直し、残れば送らない
 */
export function rowUnsaved(row: FieldRow): boolean {
  return !row.readingId && hasProduct(row) && rowWeights(row) !== null && !gomiBlocked(row);
}

/**
 * 画面にだけ残った行のうち、試した読取を後端が同じ品目・同じ重量で記録して届けた行のキー（#1115）。
 * 書けなかった後に後端が別の道（端末の読取の書き直し・輪詢）で記録まで済ませた —— その行は書けているので赤を下ろして画面から外す。
 * 値が違う（書けなかった後に直した）行は残す（送信の書き直しが記録した行を直す）
 */
export function settledLocalRows(server: readonly FieldRow[], local: readonly FieldRow[]): string[] {
  const n = (v: string) => Number(v || 0);
  return local.filter((r) => !r.readingId && r.attempt && server.some((s) => s.readingId === r.attempt
    && s.productId === r.productId && n(s.gross) === n(r.gross) && n(s.tare) === n(r.tare)
    && n(s.dustRate) === n(r.dustRate) && n(s.deduction) === n(r.deduction))).map((r) => r.key);
}

/**
 * 品名を選んだ行。品名より先に打ったダスト・重量引は、品目の既定値で上書きしない（打った値が先）。
 * 「打った」は値が 0 かどうかでなく欄が空でないかで見る —— 端末で足した行のダスト・重量引は空（未入力）で始まり、
 * 鍵盤の「決定」で初めて値が入る（空で決定すれば 0）。だから明示した 0 も既定の 5% に化けない
 */
export function withPickedProduct(
  row: FieldRow,
  p: { id: string; name: string; defaultDustRate: string | null; defaultDeduction: string | null },
): FieldRow {
  const same = row.productId === p.id;
  const typedFirst = row.productId === null;
  const typed = (s: string) => s.trim() !== '';
  return {
    ...row, productId: p.id, productName: p.name,
    dustRate: same || (typedFirst && typed(row.dustRate)) ? row.dustRate : (p.defaultDustRate ?? '0'),
    deduction: same || (typedFirst && typed(row.deduction))
      ? row.deduction
      : (p.defaultDeduction ?? (typed(row.deduction) ? row.deduction : '0')),
  };
}

/** 品目と総重量がそろった行＝送れる行（ゴミだけでは送れない・ゴミは品目に数えない） */
export function isFilledRow(row: FieldRow): boolean {
  return hasProduct(row) && !isGomiRow(row) && rowWeights(row) !== null;
}

export function tabTotals(tab: Pick<FieldTab, 'rows'>): { net: number; count: number } {
  let net = 0;
  let count = 0;
  for (const r of tab.rows) {
    if (isGomiRow(r)) continue; // ゴミは重量の合計にも品目の数にも入れない（紙に出ない・PC の重量計と同じ）
    const w = rowWeights(r);
    if (!w) continue;
    // 正味は品名より先に量った行も足す（画面の行と合計を合わせる・大王 10-23）。品目の数は品名のある行だけ
    net += w.net;
    if (hasProduct(r)) count += 1;
  }
  return { net: Math.round(net * 100) / 100, count };
}

/** 重量の見せ方（小数は必要なときだけ・桁区切り） */
export function formatKg(n: number): string {
  return n.toLocaleString('ja-JP', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
}

/** 打っていない欄の見せ方：重量は小数 1 桁（PC と同じ「120.0」）・0 は空（薄い「0.0」が出る）・率は数字のまま */
export function weightCellText(field: 'gross' | 'tare' | 'deduction' | 'dustRate', raw: string): string {
  const s = raw.trim();
  if (s === '' || !Number.isFinite(Number(s)) || Number(s) === 0) return '';
  if (field === 'dustRate') return s;
  const n = Number(s);
  return Number.isInteger(n * 10) ? n.toFixed(1) : String(n);
}

export type SendButton = { kind: 'send' | 'resend' | 'check'; enabled: boolean };

/** 下の帯の主釦（③ 送信済みは直すまで灰色 → 直したら「もう一度送信」・⑥ オフラインは「結果を確認」） */
export function sendButtonOf(tab: FieldTab, online: boolean): SendButton {
  if (!online) return { kind: 'check', enabled: true };
  if (tab.status === 'new' || tab.status === 'lock') return { kind: 'send', enabled: false };
  // 車番があれば送れる（明細の中身は見ない）。空は送れない・「0」＝ナンバーなしは送れる（11-08 大王「至少得有一个车号吧」・後端も PLATE_REQUIRED で断る）
  const plated = !vehicleNoMissing(tab);
  if (tab.status === 'back') return { kind: 'resend', enabled: plated };
  if (tab.status === 'sent') return tab.dirtySinceSend ? { kind: 'resend', enabled: plated } : { kind: 'send', enabled: false };
  return { kind: 'send', enabled: plated };
}

/**
 * 送信釦を実心の青で塗るか（紙のメモ版・大王 11-12 問答卡「全部照稿」: 最後の一歩で初めて実心）。押せるかどうかは sendButtonOf のまま（249）—— これは色だけ。
 * 入力中でまだ欠けがある（品名・重さ・明細なし）間は白地に青枠で、押せば送れる。そろった・直して再送待ち・結果を確認は実心
 */
export function sendButtonSolid(tab: FieldTab, btn: SendButton): boolean {
  if (!btn.enabled) return false;
  if (btn.kind !== 'send' || tab.status !== 'input') return true;
  return sendReadinessOf(tab.rows)?.kind === 'ready';
}

/**
 * 差し戻しで「修正する」→「決定」まで押した来場は、値が前と同じでも「直した」と同じに扱う（大王 10-24 問答卡「按过修正就能再送」）。
 * 外場が見直して「このままで合っている」も答え —— 削除／修正のままだと、内場が戻しを取り消すまで送り返せなかった（視頻 84 秒）。
 * 覚えは画面のメモリだけ（読み直したら、もう一度「修正する」を押せばよい）
 */
export function withBackReviewed(tab: FieldTab, reviewed: ReadonlySet<string>): FieldTab {
  if (tab.status !== 'back' || tab.dirtySinceSend || !tab.workId || !reviewed.has(tab.workId)) return tab;
  return { ...tab, dirtySinceSend: true };
}

/** 戻りでなくなった来場（送り直した・内場が取り消した・消えた）の覚えを捨てる。次にまた戻されたら、もう一度確かめさせる */
export function keepReviewed(reviewed: ReadonlySet<string>, tabs: readonly Pick<FieldTab, 'status' | 'workId'>[]): Set<string> {
  const back = new Set(tabs.filter((t) => t.status === 'back' && t.workId).map((t) => t.workId as string));
  return new Set([...reviewed].filter((id) => back.has(id)));
}

/** 下の帯の一行の説明 */
/**
 * 送信の釦の横に書く「まだ何が足りないか」（外場改動清单 第 6 条・大王 10-31「改」・D 草稿 aft-main）。
 * 上から見て最初に足りない行だけを言う（品名より先に量った行＝品名がまだ／品名だけの行＝総重量がまだ）。
 * 足りない行が無く送れる行があれば「全部入りました 送信できます」（合計 kg・品目数は言わない＝裁定 259〔仮番〕⑥）。何も入っていなければ null（いつもの一言）
 */
export type SendReadiness =
  | { kind: 'missProduct' | 'missGross'; row: number }
  | { kind: 'gomiBlocked' }
  | { kind: 'ready'; count: number; net: number }
  | null;

export function sendReadinessOf(rows: readonly FieldRow[]): SendReadiness {
  // 行の番号は画面の番号（品目の行だけ・ゴミは最下段で番号を持たない）
  const goods = rows.filter((r) => !isGomiRow(r));
  for (let i = 0; i < goods.length; i++) {
    const r = goods[i];
    if (rowNeedsProduct(r)) return { kind: 'missProduct', row: i + 1 };
    if (hasProduct(r) && rowWeights(r) === null) return { kind: 'missGross', row: i + 1 };
  }
  if (rows.some(gomiBlocked)) return { kind: 'gomiBlocked' };
  if (!rows.some(isFilledRow)) return null;
  const t = tabTotals({ rows: [...rows] });
  return { kind: 'ready', count: t.count, net: t.net };
}

/**
 * 明細に出す行の数。画面の行が埋まっても空行を 1 つ残す（大王 10-23）—— ただし 7 行まで（外場改動清单 第 7 条「最多 7 行」）。
 * 8 行目からは「＋ 行を追加」で足す（釦は残す）。自動で下へ滾らせない（裁定 122）
 */
export const FIELD_AUTO_ROWS_MAX = 7;
export function viewRowCount(rowCount: number, screenRows: number, blankOpen: boolean): number {
  return Math.max(screenRows, rowCount, blankOpen && rowCount < FIELD_AUTO_ROWS_MAX ? rowCount + 1 : 0);
}

/**
 * 明細の並び: 品目の行 → 空行 → ゴミの行（最下段に沈む・後から品目を足してもゴミの上に入る・PC v3 ⑤と同じ）。
 * 空行の数は品目の行だけで数える（ゴミは 7 行に数えない）。ゴミの行の分だけ画面の空行を減らす（表の高さは変えない）
 */
export function fieldRowView(rows: readonly FieldRow[], screenRows: number, blankOpen: boolean): (FieldRow | null)[] {
  const goods = rows.filter((r) => !isGomiRow(r));
  const gomi = rows.filter(isGomiRow);
  return [...paddedRows(goods, viewRowCount(goods.length, Math.max(0, screenRows - gomi.length), blankOpen)), ...gomi];
}

export function statusLineOf(tab: FieldTab, online: boolean, copy: FieldCopy): { text: string; tone: 'plain' | 'ok' | 'warn' | 'lock' | 'off' | 'back' | 'ready' } {
  if (!online) return { text: copy.lineOffline, tone: 'off' };
  // 送信釦が車番のせいだけで灰色のときは、その理由を同じ一行に出す（行を足さない・裁定 111）
  if (vehicleNoMissing(tab) && (tab.status === 'input' || ((tab.status === 'back' || tab.status === 'sent') && tab.dirtySinceSend))) return { text: copy.sendNeedsPlate, tone: 'warn' };
  switch (tab.status) {
    case 'new': return { text: copy.hintPlate, tone: 'plain' };
    // 送った後に直した（行末の × も）＝橙「直しました。もう一度送ってください」（D 草稿 v5 ①）
    case 'sent': return tab.dirtySinceSend ? { text: copy.lineResend, tone: 'warn' } : { text: copy.lineSent, tone: 'ok' };
    // 差し戻し＝赤。戻した理由は後端に無いので決まった文（D 草稿 v5 の「原因」は理由の欄が出来てから）。直した後は橙の再送待ち
    case 'back': return tab.dirtySinceSend ? { text: copy.lineResend, tone: 'warn' } : { text: copy.lineBackShort, tone: 'back' };
    case 'lock': return { text: copy.lineLock, tone: 'lock' };
    default: {
      const r = sendReadinessOf(tab.rows);
      // 紙のメモ版（大王 11-12 問答卡「照这 4 句」・259 ⑥ の「N 行目：…がまだです は残す」を覆す）: 次に何をするかを短く 1 句。
      // 何行目かは言わない —— 光っている格（nextSpotOf）がその行を示す。合計 kg・品目数も言わない（259 ⑥ は不変）
      if (!r) return { text: copy.hintProduct, tone: 'plain' };
      if (r.kind === 'ready') return { text: copy.hintReady, tone: 'ready' };
      if (r.kind === 'gomiBlocked') return { text: copy.gomiBlocked, tone: 'warn' };
      return { text: r.kind === 'missGross' ? copy.hintWeight : copy.hintProduct, tone: 'warn' };
    }
  }
}

/** 送信から何分で「内場でまだ処理されていない」とみなすか（D 草稿 v5：20 分） */
export const FIELD_STALE_MS = 20 * 60_000;

/** 送信から経った分（送っていない・時刻が分からない・直して再送待ちなら null） */
export function minutesSinceSent(tab: Pick<FieldTab, 'status' | 'sentAtMs' | 'dirtySinceSend'>, nowMs: number): number | null {
  if (tab.status !== 'sent' || tab.dirtySinceSend || tab.sentAtMs == null) return null;
  return Math.max(0, Math.floor((nowMs - tab.sentAtMs) / 60_000));
}

export type FieldChipTone = 'gray' | 'green' | 'orange' | 'red' | 'lock' | 'office';
/**
 * タブの小札（D 草稿 v5）：入力中＝灰／送信済み＝緑／直した・再送待ち＝橙／送信から 20 分以上＝橙「20分以上未処理」／差し戻し＝赤。
 * 札の大きさは変えない（字と色だけ・裁定 111）
 */
export function tabChipView(tab: Pick<FieldTab, 'status' | 'sentAtMs' | 'dirtySinceSend' | 'fromOffice'>, nowMs: number, copy: FieldCopy): { text: string; tone: FieldChipTone } {
  // 内場から回ってきた来場は、送るまで「内場から」（青い枠・白地）。送った後・差し戻し・採用は従来どおり
  if (tab.fromOffice && (tab.status === 'new' || tab.status === 'input')) return { text: copy.stFromOffice, tone: 'office' };
  switch (tab.status) {
    case 'back': return { text: copy.stBack, tone: 'red' };
    case 'lock': return { text: copy.stLock, tone: 'lock' };
    case 'sent': {
      if (tab.dirtySinceSend) return { text: copy.stResend, tone: 'orange' };
      const min = minutesSinceSent(tab, nowMs);
      return min !== null && min * 60_000 >= FIELD_STALE_MS ? { text: copy.stStale, tone: 'orange' } : { text: copy.stSent, tone: 'green' };
    }
    case 'new': return { text: copy.stNew, tone: 'gray' };
    default: return { text: copy.stInput, tone: 'gray' };
  }
}

/** 来場の削除の確認に並べる ⚠（有るだけ・D 草稿 v5）。空なら「この来場を削除しますか？」だけ */
export function discardRisks(tab: FieldTab, nowMs: number, copy: FieldCopy): string[] {
  const out: string[] = [];
  // 内場から回ってきた来場は外場から外すだけ（伝票は内場に残る）—— それを先頭に。PC が開いているのは当たり前なので「開かれました」は言わない
  if (tab.fromOffice) out.push(copy.riskOfficeKept);
  const count = tabTotals(tab).count;
  if (count > 0) out.push(copy.riskItems.replace('{n}', String(count)));
  // 差し戻し中は「送信済み」ではなく「差し戻されています」だけを言う（D 草稿 v5 の差し戻しの例）
  const sentOnce = tab.status === 'sent' || tab.sentAtMs != null;
  if (sentOnce && tab.status !== 'back') out.push(copy.riskSent);
  if (tab.pcOpened && !tab.fromOffice) out.push(copy.riskOpened);
  const min = minutesSinceSent(tab, nowMs);
  if (min !== null && min * 60_000 >= FIELD_STALE_MS) out.push(copy.riskStale.replace('{min}', String(min)));
  if (tab.status === 'back') out.push(copy.riskBack);
  return out;
}

/**
 * 内場が「外場へ回す」で作った来場の到着（D 草稿 7ZMZzo7fqxi1DYqiDz9zd4：チン＋「内場から N が届きました」）。
 * seen が空（最初の一覧）なら覚えるだけで null —— 開いた時点で在った来場は鳴らさない。初めて見えた内場からの来場を 1 つ返す（何台同時でも鳴るのは 1 回）
 */
export function officeArrivals(seen: { current: Set<string> | null }, tabs: Pick<FieldTab, 'workId' | 'fromOffice' | 'vehicleNo'>[]): Pick<FieldTab, 'workId' | 'fromOffice' | 'vehicleNo'> | null {
  const ids = tabs.flatMap((t) => (t.workId ? [t.workId] : []));
  if (seen.current === null) { seen.current = new Set(ids); return null; }
  let hit: Pick<FieldTab, 'workId' | 'fromOffice' | 'vehicleNo'> | null = null;
  for (const t of tabs) {
    if (!t.workId || seen.current.has(t.workId)) continue;
    seen.current.add(t.workId);
    if (t.fromOffice && hit === null) hit = t;
  }
  return hit;
}

/** タブが消えた後に開くタブ（消えたタブの隣＝右、無ければ左・D 草稿 v5「旁边那张」） */
export function neighbourKey(before: Pick<FieldTab, 'key'>[], goneKey: string): string | null {
  const i = before.findIndex((t) => t.key === goneKey);
  if (i < 0) return before[0]?.key ?? null;
  return before[i + 1]?.key ?? before[i - 1]?.key ?? null;
}

/** 明細の表示行：入っている行＋空行を足して画面の行数に揃える（行数より多ければそのまま全部） */
export function paddedRows(rows: readonly FieldRow[], viewRows: number): (FieldRow | null)[] {
  const out: (FieldRow | null)[] = [...rows];
  while (out.length < viewRows) out.push(null);
  return out;
}

/**
 * 次に押す重量の格（青枠・一か所だけ）: 総重量が空の最初の行、無ければ最初の空行。押せない行は飛ばす。-1＝出さない
 * （裁定 122 ③・D 草稿 GRNvKW4 C＋③。満屏で隠れた行へ自動で滾らせない代わりの印）
 */
export function nextWeightRow(view: (FieldRow | null)[], canPress: (row: FieldRow | null) => boolean): number {
  return view.findIndex((r) => (r === null || weightCellText('gross', r.gross) === '') && canPress(r));
}

/**
 * 行を直せるか（印刷済み＝採用済みは見るだけ）。内場が入力中の行も直せる —— 格ごとに後から書いた方が勝つ
 * （同時編集・2.0 11-09・設計 v3 §2「不变灰、不锁、不关键盘」）。札「内場が入力中」は出すだけ
 */
export function rowEditable(tab: FieldTab, _row: FieldRow | null): boolean {
  return !(tab.status === 'lock' || tab.status === 'new');
}

/** 鍵盤を開いた行（後端の読取）が、開いた来場のまま後端から消えた＝内場が消した（2.0 11-09 ③）。端末だけの行は数えない */
export function padRowGone(open: { tabKey: string; readingId: string | null } | null, tab: FieldTab | null): boolean {
  if (!open || !open.readingId || !tab || tab.key !== open.tabKey) return false;
  return !tab.rows.some((r) => r.readingId === open.readingId);
}

/** 鍵盤を開いている格を内場が変えた: 開いた時と違う後端の値（鍵盤の字は変えない・設計 v3 §5）。変わっていなければ null */
export function padOfficeValue(opened: FieldRow, field: 'gross' | 'tare' | 'dustRate' | 'deduction', serverRows: FieldRow[]): string | null {
  if (!opened.readingId) return null;
  const now = serverRows.find((r) => r.readingId === opened.readingId);
  return now && now[field] !== opened[field] ? now[field] : null;
}

/** 同時編集で相手が誰か（大王 11-10 卡答 A）: 内場（PC）か別の外場端末か */
export type CoeditActor = 'office' | 'field';
/** その読取を最後に書いたのは誰か（変更の札・鍵盤の「○○が {v} に変更」・3 回重なった）。分からなければ内場（今までの言い方） */
export function writtenBy(tab: Pick<FieldTab, 'byField'> | null, readingId: string | null): CoeditActor {
  return readingId && tab?.byField?.written.includes(readingId) ? 'field' : 'office';
}
/** その行をいま触っているのは誰か（「○○が入力中」の札） */
export function busyBy(tab: Pick<FieldTab, 'byField'> | null, lineId: string | null): CoeditActor {
  return lineId && tab?.byField?.busyLines.includes(lineId) ? 'field' : 'office';
}
/** その読取を消したのは誰か（鍵盤の「○○がこの行を削除しました」） */
export function deletedBy(tab: Pick<FieldTab, 'byField'> | null, readingId: string | null): CoeditActor {
  return readingId && tab?.byField?.deleted.includes(readingId) ? 'field' : 'office';
}
const FIELD_VARIANT = {
  busy: 'busyField', changed: 'changedField', coeditStopped: 'coeditStoppedField', padOfficeValue: 'padFieldValue', padRowGone: 'padRowGoneField',
} as const satisfies Record<string, keyof FieldCopy>;
/** 同時編集の 5 つの言葉を、相手に合わせて選ぶ（内場＝今までの文・外場＝「別の外場端末が…」） */
export function coeditText(copy: FieldCopy, key: keyof typeof FIELD_VARIANT, by: CoeditActor): string {
  return by === 'field' ? copy[FIELD_VARIANT[key]] : copy[key];
}

/** まだ鳴らしていない被盖の一番新しい番号（無ければ null）。鳴らすのは一度に 1 回だけ（何格・何タブ同時でも） */
export function unsoundedOverwrite(tabs: Pick<FieldTab, 'officeOverwrote'>[], lastSeq: number): number | null {
  const top = Math.max(lastSeq, ...tabs.map((t) => t.officeOverwrote?.seq ?? 0));
  return top > lastSeq ? top : null;
}

const MINE_CELLS: [FieldCell, 'productId' | 'gross' | 'tare' | 'dustRate' | 'deduction'][] = [
  ['product', 'productId'], ['gross', 'gross'], ['tare', 'tare'], ['dust', 'dustRate'], ['deduction', 'deduction'],
];

/**
 * 自分が書いた格を覚える（`${readingId}:${欄}` → 書いた値）。直した格だけ —— 直していない格は内場の物（設計 v3 §6）。
 * 覚えは端末の memory だけ（再読込で消える＝その後の上書きは知らせない）
 */
/**
 * 送る直前に端末が読み直した後端の最新（latest）へ、<b>外場がこの行で直した格だけ</b>重ねる（11-09 ② 同時編集・設計稿 v3 §1）。
 * 直した格＝画面に出ていた値（seen）と違う格。画面が古いまま（内場の直しをまだ映していない）送っても、内場が直した別の格を黙って戻さない。
 * 版がずれて断られた時の重ね直し（規約 resendAfterConflict）と同じ考えを、<b>断られる前</b>（送る前に読み直して版が合ってしまう時）にも効かせる。
 * seen／latest が無い（新しい行・読み直せない）ならそのまま
 */
export function overlayOwnRowCells(row: FieldRow, seen: FieldRow | undefined, latest: FieldRow | undefined): FieldRow {
  if (!seen || !latest) return row;
  const out: FieldRow = { ...row };
  for (const [, k] of MINE_CELLS) {
    const same = k === 'productId' ? (row[k] ?? '') === (seen[k] ?? '') : Number(row[k] || 0) === Number(seen[k] || 0);
    if (!same) continue;
    if (k === 'productId') { out.productId = latest.productId; out.productName = latest.productName; } else out[k] = latest[k];
  }
  return out;
}

export function rememberMine(mine: Map<string, string>, before: FieldRow | null, written: FieldRow): void {
  if (!written.readingId) return;
  for (const [cell, k] of MINE_CELLS) {
    const v = written[k] ?? '';
    const was = before ? before[k] ?? '' : null;
    if (was === null ? v !== '' && !(k !== 'gross' && k !== 'productId' && v === '0') : v !== was) mine.set(`${written.readingId}:${cell}`, v);
  }
}

/**
 * 自分が最後に書いた格を、後から別の書き手が変えた（＝被盖）。返すのは `${行キー}:${欄}`（黄色に光らせ、外場は一度鳴らす）。
 * 知らせた格は覚えを後端の値へ替える（同じ上書きで二度鳴らさない）。行が消えた格は覚えを捨てる（消えたのは別の札）
 */
export function overwrittenCells(mine: Map<string, string>, rows: FieldRow[]): string[] {
  const byReading = new Map(rows.filter((r) => r.readingId).map((r) => [r.readingId as string, r]));
  const out: string[] = [];
  for (const [key, v] of [...mine]) {
    const cut = key.lastIndexOf(':');
    const readingId = key.slice(0, cut);
    const cell = key.slice(cut + 1) as FieldCell;
    const row = byReading.get(readingId);
    if (!row) { mine.delete(key); continue; }
    const k = MINE_CELLS.find(([c]) => c === cell)?.[1];
    if (!k) continue;
    const now = row[k] ?? '';
    if (now !== v) { out.push(`${row.key}:${cell}`); mine.set(key, now); }
  }
  return out;
}

/** 車番の入力（1〜4 桁・0＝ナンバーなし）。全角数字は半角へ */
/** 車番の見せ方：0 は「ナンバーなし」（業務の約束・未入力ではない。D 10-18）・空は「車番 未入力」（10-26 裁定 140「車番はあとで」） */
/** 車番を後で入れる来場か（空＝未入力。「0」はナンバーなしで別物） */
export function vehicleNoMissing(tab: Pick<FieldTab, 'vehicleNo'>): boolean {
  return tab.vehicleNo === '';
}

export function vehicleLabel(vehicleNo: string, copy: Pick<FieldCopy, 'noPlate' | 'plateNotYet'>): string {
  return vehicleNo === '0' ? copy.noPlate : vehicleNo === '' ? copy.plateNotYet : vehicleNo;
}

export function normalizeVehicleNo(raw: string): string {
  const half = raw.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\D/g, '');
  return half.slice(0, 4);
}
export function vehicleNoValid(v: string): boolean {
  return /^\d{1,4}$/.test(v) && Number(v) >= 0 && Number(v) <= 9999;
}
/**
 * 車番の鍵盤で「決定」を押さなくても進むか（手套版・大王 11-10 Q2「4 桁目で自動決定」）。4 桁目を打ったその一押しだけ。
 * 1〜3 桁と 0（ナンバーなし）は「決定」を押す —— 0000 も 0 と同じに扱い進めない。開いた時点で 4 桁だった・⌫ で減らした、では進めない
 */
export function vehicleNoAutoDecides(before: string, after: string): boolean {
  return before.length < 4 && after.length === 4 && vehicleNoValid(after) && Number(after) > 0;
}

/**
 * 共有単のスナップショット → 外場のタブ。
 * - 採用済み（どれかの行が CORE_LOCKED）または lifecycle=final → lock
 * - 外場部分が complete → sent
 * - それ以外 → input
 * 「内場から戻り」の合図はまだ後端に無い（② の後半で足す）。
 */
export function tabFromSnapshot(
  snapshot: FieldSnapshot,
  productName: (productId: string) => string | null,
  previous: FieldTab | null,
  myHolderRef: string | null,
  // 別の外場端末がいま触っている行（後端 extras.byField.busyLines・本人の端末は後端が除いてある）。
  // 外場の借りはどの端末も holderRef が「現場」なので、上の myHolderRef では自分と見分けられない（#1494 Codex）
  otherFieldBusy: readonly string[] = [],
): FieldTab {
  const state = snapshot.kernel.result.state;
  const summary = snapshot.kernel.result.summary;
  const values = readingValuesOf(snapshot, productName);
  const rows: FieldRow[] = [];
  // 行は外場で打った順（id は randomUUID なので字の順に並べると毎回ばらばら）
  const lineIds = Object.keys(state.lines).sort(enteredLineOrder(snapshot));
  for (const lineId of lineIds) {
    const line = state.lines[lineId];
    for (const readingId of Object.keys(line.readings).sort((a, b) => a.localeCompare(b))) {
      if (state.deletedReadingIds.includes(readingId)) continue;
      const v = values.get(readingId);
      if (!v) continue;
      rows.push({
        key: `r:${readingId}`, readingId, lineId,
        productId: v.productId, productName: v.productName,
        gross: v.gross, tare: v.tare ?? '0', dustRate: v.dustRate ?? '0', deduction: v.deduction,
      });
    }
  }
  const locked = state.lifecycle === 'final' || snapshot.fieldState.sourceStates.some((s) => s.coreGate === 'CORE_LOCKED');
  const complete = snapshot.fieldState.fieldPart.status === 'complete';
  const status: FieldTabStatus = locked ? 'lock' : complete ? 'sent' : 'input';
  const busyLines = new Set([
    ...snapshot.kernel.result.leases.filter((l) => l.held && l.holderRef !== null && l.holderRef !== myHolderRef).map((l) => l.lineId),
    ...otherFieldBusy,
  ]);
  // 「変更」を光らせるのは自分以外（内場・別の外場端末）が借りを持っていた行だけ。自分の書き込みが戻ってきた差分は光らせない
  const changed: string[] = [];
  if (previous) {
    const before = new Map(previous.rows.map((r) => [r.key, r]));
    for (const r of rows) {
      const b = before.get(r.key);
      const byOffice = (r.lineId !== null && busyLines.has(r.lineId)) || previous.officeBusyRowKeys.includes(r.key);
      if (!b || !byOffice) continue;
      if (b.productId !== r.productId) changed.push(`${r.key}:product`);
      if (b.gross !== r.gross) changed.push(`${r.key}:gross`);
      if (b.tare !== r.tare) changed.push(`${r.key}:tare`);
      if (b.dustRate !== r.dustRate) changed.push(`${r.key}:dust`);
      if (b.deduction !== r.deduction) changed.push(`${r.key}:deduction`);
    }
  }
  return {
    key: previous?.key ?? `w:${snapshot.workId}`,
    workId: snapshot.workId,
    vehicleNo: summary.plate.number,
    plate: { region: summary.plate.region ?? '', plateClass: summary.plate.class ?? '', kana: summary.plate.kana ?? '' },
    rows,
    remark: previous?.remark ?? '',
    status,
    dirtySinceSend: status === 'sent' ? (previous?.status === 'sent' ? previous.dirtySinceSend : false) : false,
    officeBusyRowKeys: rows.filter((r) => r.lineId && busyLines.has(r.lineId)).map((r) => r.key),
    officeChangedCells: changed,
    createdOrder: `${summary.callDate}#${String(summary.callNumber).padStart(6, '0')}`,
  };
}

const EDITABLE_FIELDS = ['gross', 'tare', 'dustRate', 'deduction'] as const;

/**
 * 外場が打ち始めた時点の行（base）から変えた欄だけを、いま後端にある行（latest）へ重ねる（#983 Codex P1）。
 * 打っている間に内場が別の欄を直していても、その値は戻さない。何も変えていなければ latest をそのまま返す。
 */
export function mergeEdited(latest: FieldRow, base: FieldRow, edited: FieldRow): FieldRow {
  let next = latest;
  if (edited.productId !== base.productId) next = { ...next, productId: edited.productId, productName: edited.productName };
  for (const f of EDITABLE_FIELDS) {
    if (edited[f] !== base[f]) next = { ...next, [f]: edited[f] };
  }
  return next;
}

/**
 * 画面が見ていた車番（tab）と最新の姿の車番が違うか（2.0 11-09 ①）。違えば誰か（内場の手直し）が先に変えたので、外場の直しを送らない。
 * 空の地域・分類・かなは null と同じに数える（後端は空を null で持つ）
 */
export function plateChanged(tab: Pick<FieldTab, 'vehicleNo' | 'plate'>, view: FieldSnapshot): boolean {
  const p = view.kernel.result.summary.plate;
  return p.number !== tab.vehicleNo || (p.region ?? '') !== tab.plate.region || (p.class ?? '') !== tab.plate.plateClass || (p.kana ?? '') !== tab.plate.kana;
}
