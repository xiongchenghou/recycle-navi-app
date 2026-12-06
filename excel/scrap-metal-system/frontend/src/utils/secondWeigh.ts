import axios from 'axios';
import type { DraftMovedMark, SaveSlipDraftRequest, SlipDraft, SlipFormItem, SlipTabState } from '../types';

/**
 * 二回計量の合算「⏸ 第2回待ち」（V179・大王 2026-10-24 問答卡＋D 草稿 v1）の判断だけを置く純関数。
 *
 * <p>客が 1 回目を量って精算せずに戻り、2 回目を積んで来て 1 枚で精算する。その間の伝票を
 * サーバーへ置き（全員に見える）、同じ車号を入れたら知らせて続けて入れる。
 * 金額・税・印紙・印刷快照には触れない —— 行に付ける回数の印は画面の札だけに使う。</p>
 */

/** 待ちにできる行 = 品名と金額がある行（D 草稿「品名と金額のある行が 1 行も無いと灰色」） */
export function isWaitableItem(it: Pick<SlipFormItem, 'productName' | 'amount'>): boolean {
  return !!it.productName?.trim() && (Number(it.amount) || 0) !== 0;
}

/** 何か入っている行（回数の印を付ける対象） */
export function hasRowContent(it: SlipFormItem): boolean {
  return !!(it.productName || it.grossWeight || it.emptyWeight || it.dustRate
    || it.weightDeduction || it.unitPrice || it.amount);
}

export type SecondWeighBlocker = 'SAVED' | 'NO_ITEM' | 'MOVED';

/** 釦を押せない理由。無ければ null */
export function secondWeighBlocker(
  tab: Pick<SlipTabState, 'savedSlipId' | 'items' | 'draftMoved'>,
): SecondWeighBlocker | null {
  if (tab.draftMoved) return 'MOVED';
  if (tab.savedSlipId) return 'SAVED';
  return tab.items.some(isWaitableItem) ? null : 'NO_ITEM';
}

/*
 * 回数の数え方（大王 2026-12-05 卡答「按客人真来的次数」・草稿 9s9NQ2HyptR2R666mAuxur v1・裁定 345〔仮番〕）。
 * 回数 = 客が実際に来た回数。「終わった回の数」はタブの visitsDone（待ちにした時に記録）が正本、
 * 今の回 = その + 1。行を消しても終わった回は減らない（Codex #1930: 第 1 回の行を全部消すと回が 1 つ減った）。
 * visitsDone を持たない古い下書き（12-05 以前）だけは行の印の種類から数え、印も並べた順で 1, 2, 3… に読み替える
 * （以前は釦を押した回数で上げていたので番号が飛んだ: 本番 No.9733 の 1・2・4）。次に待ちにした時点で新しい形になる。
 */

/** 回数を数える材料（タブの一部） */
export type VisitTab = Pick<SlipTabState, 'items' | 'visitsDone'>;

/** 量った行 = 重さか金額がある（品名だけ選んだ行は、まだこの回に量っていない） */
export function isWeighedItem(it: Pick<SlipFormItem, 'grossWeight' | 'emptyWeight' | 'netWeight' | 'amount'>): boolean {
  const n = (v: string | number | null | undefined) => Number(v) || 0;
  return n(it.grossWeight) !== 0 || n(it.emptyWeight) !== 0 || n(it.netWeight) !== 0 || n(it.amount) !== 0;
}

/** 行の印 → 何回目か（1 から連番）。印の無い伝票は空。古い下書きの読み替えにだけ使う */
export function roundOrder(items: readonly Pick<SlipFormItem, 'weighRound'>[]): Map<number, number> {
  const distinct = [...new Set(items.map(i => i.weighRound).filter((r): r is number => r != null))].sort((a, b) => a - b);
  return new Map(distinct.map((r, i) => [r, i + 1]));
}

/** 古い下書き（visitsDone を持たない） */
function isLegacy(tab: VisitTab): boolean {
  return tab.visitsDone == null;
}

/** 終わった回の数（客が来て量り終えた回数） */
export function visitsDone(tab: VisitTab): number {
  return isLegacy(tab) ? roundOrder(tab.items).size : tab.visitsDone!;
}

/** 今の回（客がいま来ている／次に来る回）= 終わった回の数 + 1 */
export function currentVisit(tab: VisitTab): number {
  return visitsDone(tab) + 1;
}

/** 行の印が何回目か（新しい形は印そのもの・古い下書きは並べた順） */
function roundNumber(tab: VisitTab, r: number): number {
  return isLegacy(tab) ? (roundOrder(tab.items).get(r) ?? 1) : r;
}

/** この回に量った行（印がまだ無い量った行）があるか */
function hasNewWeighed(items: readonly SlipFormItem[]): boolean {
  return items.some(it => it.weighRound == null && isWeighedItem(it));
}

/**
 * 釦の「第 N 回待ち」。この回に量った行があれば次の回、無ければ今の回のまま
 * （押し直しても回数は上がらない・押せば内容をサーバーへ置き直すだけ）。待ちにした後の visitsDone = これ − 1。
 */
export function nextWaitRound(tab: VisitTab): number {
  const cur = currentVisit(tab);
  return Math.min(99, hasNewWeighed(tab.items) ? cur + 1 : cur);
}

/**
 * 待ちにするとき: まだ印の無い量った行へ「今の回」と時刻を付ける。古い下書きは前の印を 1, 2, 3… に詰め直す。
 * 品名だけの行・空行には付けない（客が戻ってから量る行）。{@code at} は端末の時刻 'yyyy-MM-ddTHH:mm'。
 */
export function tagItemsForWait(tab: VisitTab, at: string): SlipFormItem[] {
  const cur = currentVisit(tab);
  return tab.items.map(it => {
    if (it.weighRound != null) {
      const n = roundNumber(tab, it.weighRound);
      return n === it.weighRound ? it : { ...it, weighRound: n };
    }
    return isWeighedItem(it) ? { ...it, weighRound: cur, weighRoundAt: at } : it;
  });
}

export interface RoundTag {
  /** 何回目 */
  n: number;
  /** その回を待ちにした時刻 'HH:mm'（今の回・古い印は ''） */
  at: string;
  /** 今の回の行 */
  now: boolean;
}

/**
 * 行の「第 N 回」の札（画面だけ・印刷にも快照にも出ない）。1 回しか来ていない伝票には出さない。
 * 2 回目以降は入力のある全部の行に出す —— 前の回は時刻つき、今の回は「この回」。
 */
export function rowRoundTag(item: SlipFormItem, tab: VisitTab): RoundTag | null {
  if (visitsDone(tab) === 0) return null;
  if (item.weighRound != null) return { n: roundNumber(tab, item.weighRound), at: hhmm(item.weighRoundAt), now: false };
  return hasRowContent(item) ? { n: currentVisit(tab), at: '', now: true } : null;
}

/** 端末の今の時刻 'yyyy-MM-ddTHH:mm'（hhmm／monthDay と同じ形・UTC の toISOString は使わない） */
export function localStamp(d: Date = new Date()): string {
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 一覧の「来た回数」: 客を待っている間は待ちの回 − 1、続けて入れている最中は待ちの回（客が来ている） */
export function visitsSoFar(row: Pick<SlipDraft, 'pendingRound' | 'resumedAt'>): number {
  const r = row.pendingRound ?? 2;
  return isWaiting(row) ? r - 1 : r;
}

/** 客を待っている（誰も続けて入れていない）待ち */
export function isWaiting(row: Pick<SlipDraft, 'pendingRound' | 'resumedAt'>): boolean {
  return row.pendingRound != null && !row.resumedAt;
}

function normPlate(p: string | null | undefined): string {
  return (p ?? '').trim();
}

/**
 * 車号の知らせに出す待ち。車号が完全に同じで、このタブ自身の下書きではない物。
 * 続けて入れている最中（resumedAt あり）も出す —— 別の PC に置き去りになったタブから取り戻せるように
 * （D 草稿「別の PC で開いている」：知らせにそう書き、続けるとあちらは読み取り専用）。
 */
export function pendingMatchesForPlate(
  rows: readonly SlipDraft[], plateNo: string | null | undefined, ownDraftId: number | null | undefined,
): SlipDraft[] {
  const plate = normPlate(plateNo);
  if (!plate) return [];
  return rows.filter(r => r.pendingRound != null && normPlate(r.plateNo) === plate && r.id !== ownDraftId);
}

/** 知らせを出してよいタブか —— まだ何も入れておらず、伝票にも下書きにもなっていない（打ち始めた伝票を差し替えない） */
export function canOfferPendingNotice(
  tab: Pick<SlipTabState, 'savedSlipId' | 'serverDraftId' | 'items' | 'draftMoved'>,
): boolean {
  return !tab.savedSlipId && !tab.serverDraftId && !tab.draftMoved && !tab.items.some(hasRowContent);
}

/** 「⏸ 待合算 N（昨日以前 M）」の数。N = 客を待っている件数、M = そのうち今日より前に待ちにした件数 */
export function pendingCounts(rows: readonly SlipDraft[], todayYmd: string): { waiting: number; older: number } {
  const waiting = rows.filter(isWaiting);
  return {
    waiting: waiting.length,
    older: waiting.filter(r => (r.pendingAt ?? '').slice(0, 10) < todayYmd).length,
  };
}

/** 一覧・知らせ用の車牌詳細（湘南 432 せ） */
export function plateDetailOfTab(
  tab: Pick<SlipTabState, 'pendingPlateRegion' | 'pendingPlateClass' | 'pendingPlateKana'>,
): string | null {
  const s = [tab.pendingPlateRegion, tab.pendingPlateClass, tab.pendingPlateKana]
    .map(x => (x ?? '').trim()).filter(Boolean).join(' ');
  return s ? s.slice(0, 60) : null;
}

/** サーバー下書きへ送る本文（「下書き保存」・自動の控え・待ちの共通） */
export function buildDraftBody(tab: SlipTabState, kind: 'MANUAL' | 'AUTO'): SaveSlipDraftRequest {
  const filled = tab.items.filter(it => it.productName || it.grossWeight || it.unitPrice);
  return {
    kind,
    plateNo: tab.plateNo || null,
    plateDetail: plateDetailOfTab(tab),
    customerName: tab.customerName || null,
    itemCount: filled.length,
    totalAmount: tab.totalAmount || null,
    payloadJson: JSON.stringify({ tab }),
    version: tab.serverDraftVersion ?? undefined,
    holderToken: tab.holderToken ?? null,
  };
}

/**
 * 待ちのタブを読み取り専用にする 409 —— 別の PC が続けて入れた（SLIP_DRAFT_MOVED）／
 * 別の PC で伝票になった（SLIP_DRAFT_FINALIZED・誰が・いつ・何番）。違えば null
 */
export function draftMovedMark(err: unknown): DraftMovedMark | null {
  if (!axios.isAxiosError(err) || err.response?.status !== 409) return null;
  const data = err.response.data as {
    code?: string; holderName?: string | null; finalizedByName?: string | null; finalizedAt?: string | null; finalizedSlipNo?: number | null;
  } | undefined;
  if (data?.code === 'SLIP_DRAFT_MOVED') return { holderName: data.holderName ?? null };
  if (data?.code === 'SLIP_DRAFT_FINALIZED') {
    return { finalized: { byName: data.finalizedByName ?? null, at: data.finalizedAt ?? null, slipNo: data.finalizedSlipNo ?? null } };
  }
  return null;
}

/** 人の保存を自動の控えで上書きしようとした 409（後端 ManualDraftKeptException） */
export function isManualKept(err: unknown): boolean {
  return axios.isAxiosError(err) && err.response?.status === 409
    && (err.response.data as { code?: string } | undefined)?.code === 'SLIP_DRAFT_MANUAL_KEPT';
}

/** 待ちに関わるタブ —— 自分で待ちにした／続けて入れている（伝票になった・移ったタブは除く） */
export function isWaitTab(
  t: Pick<SlipTabState, 'serverDraftId' | 'savedSlipId' | 'draftMoved' | 'pendingWait' | 'weighRound'>,
): boolean {
  return !!t.serverDraftId && !t.savedSlipId && !t.draftMoved && (!!t.pendingWait || (t.weighRound ?? 1) >= 2);
}

/** 待ちに関わるタブの行が全員の一覧に無い —— 伝票になった・取りやめ・消えたのどれかなのでサーバーへ問い合わせる */
export function isWaitMissing(
  t: Pick<SlipTabState, 'serverDraftId' | 'savedSlipId' | 'draftMoved' | 'pendingWait' | 'weighRound'>, rows: readonly SlipDraft[],
): boolean {
  return isWaitTab(t) && !rows.some(r => r.id === t.serverDraftId);
}

/**
 * 自分が待ちを持っているはずのタブで、サーバーの持ち主の印が違う ＝ 別の PC が続けて入れた。
 * 待ちでない下書き・印の無い古い行・このブラウザで開いている同じ印は移っていない。
 */
export function isMovedAway(
  tab: Pick<SlipTabState, 'serverDraftId' | 'holderToken' | 'draftMoved'>, rows: readonly SlipDraft[],
): SlipDraft | null {
  if (!tab.serverDraftId || !tab.holderToken || tab.draftMoved) return null;
  const row = rows.find(r => r.id === tab.serverDraftId);
  if (!row || row.pendingRound == null || !row.holderToken) return null;
  return row.holderToken !== tab.holderToken ? row : null;
}

/** 'yyyy-MM-ddTHH:mm…' → 'HH:mm'（サーバーは JST の LocalDateTime を返す） */
export function hhmm(at: string | null | undefined): string {
  const m = /T(\d{2}:\d{2})/.exec(at ?? '');
  return m ? m[1] : '';
}

/** 'yyyy-MM-ddTHH:mm…' → 'M/D' */
export function monthDay(at: string | null | undefined): string {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(at ?? '');
  return m ? `${Number(m[1])}/${Number(m[2])}` : '';
}
