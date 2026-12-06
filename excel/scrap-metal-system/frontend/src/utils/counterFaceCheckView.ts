/**
 * 顧客詳細の「受付の顔照合」1 行（お客様の申し出で顔を消す・再開する）。
 * 受付ごとに勝手に撮って比べる隠形版（V216）の PC 表示は 2026-11-23 に撤去した（大王「收掉，只留扫脸页」）。
 */

/** 顧客詳細の 1 行の文と釦（読み込み中・失敗は釦を出さない＝押して何も起きない釦を作らない） */
export function faceOptOutLine(s: { hasFace: boolean; capturedAt?: string | null; optedOut: boolean; optedOutAt?: string | null } | null, failed: boolean): {
  textKey: 'faceCheck.optOut.loading' | 'faceCheck.optOut.failed' | 'faceCheck.optOut.stopped' | 'faceCheck.optOut.hasFace' | 'faceCheck.optOut.noFace';
  at: string; action: 'stop' | 'resume' | null;
} {
  const day = (v?: string | null) => (v ?? '').slice(0, 10).replace(/-/g, '/');
  if (failed) return { textKey: 'faceCheck.optOut.failed', at: '', action: null };
  if (!s) return { textKey: 'faceCheck.optOut.loading', at: '', action: null };
  if (s.optedOut) return { textKey: 'faceCheck.optOut.stopped', at: day(s.optedOutAt), action: 'resume' };
  if (s.hasFace) return { textKey: 'faceCheck.optOut.hasFace', at: day(s.capturedAt), action: 'stop' };
  return { textKey: 'faceCheck.optOut.noFace', at: '', action: 'stop' };
}
