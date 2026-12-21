import client from './client';

/**
 * 秤の自動読取（2.5 方案 v1・大王 2026-10-24「随时可切换，不影响营业」）。{@code /scale}。
 *
 * <p>🔴 開関（scale_settings）が OFF の秤は {@code enabled=false} だけが返り、値は来ない。
 * 画面は OFF のとき何も描かない＝今までどおり手で打つ。取り入れの判定（安定・2 秒以内・一度だけ・切り下げ）は後端だけが持つ。</p>
 */

export type ScaleSource = 'small' | 'truck';

/** 秤 1 台の今の姿（後端 ScaleStatusView.One・鍵は常に全部来る） */
export interface ScaleOne {
  enabled: boolean;
  connected: boolean;
  value: number | null;
  stable: boolean;
  seq: number | null;
  taken: boolean;
  ageMs: number | null;
  /** 取り入れの切り下げ単位（kg）。空＝未決定で取り入れは断られる（大秤） */
  step: number | null;
  /**
   * 未接続の理由（秤の横の機械の知らせ・11-09 USB の差し口替えで COM3→COM4）。
   * SEARCHING＝線の口を探している／NOT_FOUND＝刺さっている口に秤が居ない／null＝知らせが無い（機械ごと止まった・旧版）
   */
  line?: 'SEARCHING' | 'NOT_FOUND' | null;
  /**
   * 車が降りた後もまだ取り入れられる直前の安定値（大秤データ活用 第 1 条・大秤だけ・開関 ON で繋がっているときだけ）。
   * 次の車が乗った・60 秒過ぎた・取り入れた → null。旧い後端は鍵ごと来ない
   */
  justLeft?: ScaleJustLeft | null;
  /** 揺れが続いていて取り入れられる値（第 2 条・大秤だけ）。不安定が 10 秒続くまでは null */
  swing?: ScaleSwing | null;
  /** 空なのに 0 に戻っていない分数（大秤だけ・後端が 10 分から出す・旧い後端は鍵ごと来ない）。知らせるだけ */
  emptyMin?: number | null;
}

/** @param seq その安定値の読数の番号（取り入れのとき送り返す） @param remainMs あと何 ms 取り入れられるか（受け取った時点） */
export interface ScaleJustLeft { value: number; seq: number; agoMs: number; remainMs: number }
/** @param mode 直近 30 秒で一番長く出ていた値（生の値・切り下げ前）。取り入れのとき送り返す */
export interface ScaleSwing { min: number; max: number; mode: number }

/** 取り方（裁定 215 の普通の取り入れ＝無し）。JUST_LEFT＝車が降りた後に直前の安定値を／UNSTABLE＝安定する前に揺れの値を */
export type ScaleTakeMode = 'JUST_LEFT' | 'UNSTABLE';

export interface ScaleBoth {
  token: string;
  small: ScaleOne;
  truck: ScaleOne;
}

export type ScaleTakeCode =
  | 'OK' | 'DISABLED' | 'NO_READING' | 'OFFLINE' | 'MOVED' | 'TAKEN'
  | 'UNSTABLE' | 'STALE' | 'NEGATIVE' | 'STEP_UNSET';

export interface ScaleTakeResult {
  ok: boolean;
  code: ScaleTakeCode | string;
  value: number | null;
  seq: number | null;
  /** OK のとき書いた scale_takes.id（第 3 条〔仮番〕・旧い後端は返さない） */
  takeId?: number | null;
}

/** 画面がどこへ入れるか（記録だけ・判定には使わない）。出所の印は伝票明細へ持たず scale_takes で突き合わせる */
export interface ScaleTakeTarget {
  targetRef?: string | null;
  targetSlipId?: number | null;
  targetRow?: number | null;
  targetField?: 'gross' | 'tare' | null;
}

/** 「未反映」の印を付けたか（{@code ok}）・同じ読数をもう一度取れるようにしたか（{@code released}） */
export interface ScaleDiscardResult {
  ok: boolean;
  released: boolean;
}

/** 後端の待ちは最大 25 秒。それより長く待ってから諦める */
const WAIT_TIMEOUT_MS = 35_000;

export const scaleApi = {
  status: async (signal?: AbortSignal): Promise<ScaleBoth> =>
    (await client.get('/scale/status', { signal })).data,
  wait: async (after: string | null, signal: AbortSignal): Promise<ScaleBoth> =>
    (await client.post('/scale/wait', { after }, { signal, timeout: WAIT_TIMEOUT_MS })).data,
  /** {@code recent}（大秤だけ）: JUST_LEFT は seq＝直前の値の番号・UNSTABLE は value＝画面が見た「一番長く出ていた値」 */
  take: async (source: ScaleSource, seq: number, target: ScaleTakeTarget,
    recent?: { mode: ScaleTakeMode; value?: number }): Promise<ScaleTakeResult> =>
    (await client.post('/scale/take', { source, seq, ...target, ...(recent ? { mode: recent.mode, value: recent.value ?? null } : {}) })).data,
  /** 取り入れを認められた値を画面が捨てた（返事を待つ間に行・欄が変わった）—— 後端に「未反映」と返す */
  discard: async (source: ScaleSource, seq: number): Promise<ScaleDiscardResult> =>
    (await client.post('/scale/discard', { source, seq })).data,
  /** 伝票を初めて保存した —— 保存前に取り入れた行へ伝票の番号を書く（裁定 229〔仮番〕） */
  linkSlip: async (targetRef: string, slipId: number): Promise<void> => {
    await client.post('/scale/link-slip', { targetRef, slipId });
  },
};
