import client from './client';
import { slipApi } from './slips';
import type { Slip } from '../types';

/**
 * 7 行を超えた取引の続き伝票（後端 V124・BOARD #34）。
 *
 * <p>🔴 <b>切り方は後端だけが知っている</b>（`util/SlipContinuationPlan`）。開単頁の分隔線も内場も
 * ここから貰う —— 前端に同じ計算を置くと、片方だけ直った日に画面と保存が違う枚数に切る。</p>
 */

/** 束の 1 枚（作廃は含まない。seq は紙の「1/2」） */
export interface ContinuationGroupSlip {
  id: number;
  slipNo: number;
  seq: number;
  itemCount: number;
  totalAmount: number;
  status: string;
}

export interface ContinuationGroup {
  rootSlipId: number;
  slips: ContinuationGroupSlip[];
  /** 後端が算出した各枚の税込合計の和（画面で計算し直さない） */
  groupTotal: number;
}

/** `GET /slips/{id}/split-bundle` の形（後端 SlipContinuationService.SplitBundle。作廃は入らない） */
interface SplitBundleResponse {
  slips: Omit<ContinuationGroupSlip, 'itemCount'>[];
  groupTotal: number;
  stampCarrierSlipId: number;
}

const planCache = new Map<number, Promise<number[]>>();

/** 行数 n を各枚の行数へ（同じ n は 1 回だけ問い合わせる。切り方は版をまたいで変わらない） */
export function fetchContinuationPlan(rows: number): Promise<number[]> {
  const hit = planCache.get(rows);
  if (hit) return hit;
  const p = client.get<number[]>('/slips/continuation-plan', { params: { rows } })
    .then(res => res.data)
    .catch(err => {
      planCache.delete(rows);   // 失敗は覚えない（次の入力で取り直す）
      throw err;
    });
  planCache.set(rows, p);
  return p;
}

export async function fetchContinuationGroup(slipId: number): Promise<ContinuationGroup> {
  const res = await client.get<ContinuationGroup>(`/slips/${slipId}/continuation-group`);
  return res.data;
}

/**
 * 後日払いの印紙代の判定に使う束。後端 `SlipBundleSql` と同じく続き伝票と拆単（split_group_key）の両方を見る。
 * 拆単の束は `/continuation-group` に出ない（自分 1 枚で返る）ので `/split-bundle`（無ければ 204）も読む。
 * 頭は `stampCarrierSlipId`（未作廃で最初に保存された 1 枚）。itemCount は拆単の窓に無く、判定でも読まない。
 */
export async function fetchStampBundle(slipId: number): Promise<ContinuationGroup> {
  const [group, split] = await Promise.all([
    fetchContinuationGroup(slipId),
    client.get<SplitBundleResponse | ''>(`/slips/${slipId}/split-bundle`).then(res => res.data),
  ]);
  if (!split) return group;
  return {
    rootSlipId: split.stampCarrierSlipId,
    groupTotal: split.groupTotal,
    slips: split.slips.map(s => ({ ...s, itemCount: 0 })),
  };
}

/** テスト用 */
export function clearContinuationPlanCacheForTest(): void {
  planCache.clear();
}

/**
 * 取引履歴から「編集」で開くときの束。どの 1 枚を押しても 1 枚目から開く。
 *
 * <p>1 枚目が作廃されて続きだけ残っている束は、押した 1 枚だけを開く（1 枚目の無い束は作り直せない ——
 * 後端は作廃された 1 枚目への続きを断る）。</p>
 */
export async function loadSlipGroupForEdit(slipId: number): Promise<{ first: Slip; continuation: Slip[] }> {
  let group: ContinuationGroup;
  try {
    group = await fetchContinuationGroup(slipId);
  } catch {
    // 束が引けなくても編集は開ける（押した 1 枚だけ）—— 開けないより良い
    const res = await slipApi.getById(slipId);
    return { first: res.data, continuation: [] };
  }
  const rootLive = group.slips.length > 1 && group.slips[0].id === group.rootSlipId;
  if (!rootLive) {
    const res = await slipApi.getById(slipId);
    return { first: res.data, continuation: [] };
  }
  const slips = await Promise.all(group.slips.map(g => slipApi.getById(g.id).then(r => r.data)));
  return { first: slips[0], continuation: slips.slice(1) };
}

/** 出納帳へ記入する束（取引履歴から 1 枚を押したとき）。{@link ledgerGroupOf} の結果 */
export interface LedgerGroup {
  group: { id: number; no: number | null }[];
  /** 束のうち、これから記入する枚の税込合計の和（客へ渡す額の元） */
  groupTotal: number;
  /**
   * 印紙代の判定に使う額（裁定 73）。1 枚目がこの記入に入るなら束全体の合計、入らないなら 0。
   * 印紙代は 1 枚目の行でしか引かない（後端 CashSpentService.stampDeduction）ので、渡す額の元とは別に持つ。
   */
  stampBasis: number;
}

/**
 * 取引履歴で続き伝票の 1 枚を「出納帳へ記入」したときに、<b>束ごと 1 回で</b>記入する対象。
 *
 * <p>🔴 1 枚ずつ記入させると、印紙代の案内・実際のお支払額（束の合計 − ¥200）が<b>記入のたびに</b>出て、
 * 4 万＋4 万の束で ¥79,800 を 2 回見せる —— 照らして払えば倍払いになる（A 査読 2026-09-27）。
 * 開単頁と同じく束を 1 回で記入し、額も 1 回だけ見せる。</p>
 *
 * <p>既に記入済み・作廃の枚は除く（2 回記入しない）。束でない・引けないときは null（その 1 枚だけ記入）。</p>
 */
export async function ledgerGroupOf(slipId: number): Promise<LedgerGroup | null> {
  let g: ContinuationGroup;
  try {
    g = await fetchContinuationGroup(slipId);
  } catch {
    return null;
  }
  return ledgerGroupFrom(g);
}

/** 読めた束から記入の対象を出す（{@link ledgerGroupOf} と出納帳の未記入一覧で同じ口径） */
export function ledgerGroupFrom(g: ContinuationGroup): LedgerGroup | null {
  // 1 枚目が作廃で続きが 1 枚だけ残ったものは束のまま扱う（後端はこの 1 枚から印紙代を引かない）
  if (g.slips.length === 1 && g.slips[0].id === g.rootSlipId) return null;
  const open = g.slips.filter(s => s.status !== 'LEDGER_CONFIRMED' && s.status !== 'VOID');
  if (open.length === 0) return null;
  return {
    group: open.map(s => ({ id: s.id, no: s.slipNo })),
    groupTotal: open.reduce((a, s) => a + s.totalAmount, 0),
    stampBasis: open.some(s => s.id === g.rootSlipId) ? g.groupTotal : 0,
  };
}
