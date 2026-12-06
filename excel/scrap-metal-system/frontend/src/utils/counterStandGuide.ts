/**
 * P03「証明書を置く」頁の読み取り台の案内。
 *
 * 2026-10-26 から実写の短い動画（D 開場動画 v3・6.8 秒・無音）に替えた（大王 10-26 商用の報告:
 * 「まだ証明書を iPad の画面に押し当てる客がいる」・同日 v3 を問答卡で「可以，交开发」）。頁に入ったとき・読めなかったときに、
 * 取景枠の位置・寸法のまま動画へ差し替え（裁定 111）、字幕は動画に焼かず上に重ねる 3 段（0 / 1.3 / 3.0 秒で切り替え）。
 * 〔大王 10-28 問答卡〕**1.5 倍速で 1 遍だけ**（約 4.5 秒）流し、見終えたら取景（読み取りの画面）へ戻して「読み取る」を脈打たせ続ける
 * （「太慢了…一直重播…看了半天动画才反应过来」。10-27 の「押すまで繰り返す」を覆す）。読めなかった回も同じく 1 遍。
 * 「読み取る」を押した瞬間に止めて読み取りへ進む。動画を押すか右上「スキップ」でも止めて取景へ戻す
 * （10-26 追加裁定「三つの出口はどれが先でも読み取りへ: 動画／スキップを押す・読み取るを押す・台に証明書を検知」・大王 10-27 実機
 * 「点 Skip 也不终止、不回到证件扫描页面」。v3 の「静止図＋もう一度見る」はこの裁定で廃した）。
 * 判断はここに置き、JSX は並べるだけ（.claude/rules/frontend.md）。
 */
import type { ScanCameraState, ScanPhase, StreamVerdict } from './counterScanFace';

export const STAND_VIDEO_SRC = '/counter-p03-guide.mp4';
/** 自動再生が拒まれたときの 1 コマ目（黒い箱にしない）。 */
export const STAND_VIDEO_POSTER = '/counter-p03-guide-poster.jpg';
/** 静止図（台に置いて下の釦を押す絵）。動きを減らす端末に出す。 */
export const STAND_VIDEO_STILL = '/counter-p03-guide-still.jpg';

/** 再生の速さ（大王 10-28「1.5 倍」）。字幕の切れ目は動画の中の秒なので速さに合わせて自然に早まる。 */
export const STAND_VIDEO_RATE = 1.5;

/** 字幕の切れ目（秒）。① 出す ② 置く ③ 押す。 */
export const STAND_VIDEO_CUTS = [0, 1.3, 3.0] as const;
export type StandVideoSegment = 0 | 1 | 2;

export type StandGuideRun = 'FIRST' | 'RETRY';
export type StandGuideView = 'MOTION' | 'STILL' | 'OFF';

/**
 * 段が移ったときに流し始めるか。頁に入った最初の IDLE（prev が null）と、RETRY へ入るたびだけ。
 * 読み取り中から IDLE へ戻るのは「頁に入った」ではない。
 */
export function standGuideStart(prev: ScanPhase | null, next: ScanPhase): StandGuideRun | null {
  if (next === 'RETRY') return prev === 'RETRY' ? null : 'RETRY';
  if (next === 'IDLE' && prev === null) return 'FIRST';
  return null;
}

/** 流してよいのは「読み取る」を押せる間だけ。押した瞬間に段は READING になり止まる。 */
export function standGuideEligible(input: {
  camera: ScanCameraState;
  streamVerdict: StreamVerdict;
  readOk: boolean;
  phase: ScanPhase;
}): boolean {
  if (input.camera !== 'READY') return false;
  if (input.streamVerdict === 'PORTRAIT') return false;
  if (input.readOk) return false;
  return input.phase === 'IDLE' || input.phase === 'RETRY';
}

/** 動きを減らす端末は静止図＋字幕 3 段を並べる。熟客（`isFamiliarQuiet`・大王 10-28 v10）には出さない。 */
export function standGuideView(input: { running: boolean; eligible: boolean; reducedMotion: boolean; familiarQuiet?: boolean }): StandGuideView {
  if (!input.running || !input.eligible || input.familiarQuiet) return 'OFF';
  return input.reducedMotion ? 'STILL' : 'MOTION';
}

/** 再生位置から字幕の段。 */
export function standVideoSegment(seconds: number): StandVideoSegment {
  if (!(seconds >= STAND_VIDEO_CUTS[1])) return 0;
  return seconds < STAND_VIDEO_CUTS[2] ? 1 : 2;
}

/** 動画の間に「読み取る」を脈打たせるか: ③ 押す の段に入ってから。 */
export function standVideoPulse(input: { seconds: number }): boolean {
  return input.seconds >= STAND_VIDEO_CUTS[2];
}

/**
 * 「読み取る」を脈打たせるか（頁全体）。動画の間は ③ の段から、動画を最後まで見て取景へ戻った後は押せる間ずっと（10-28）。
 * スキップ・検知で外した後は脈打たない（客は自分で動いている）。
 */
export function standReadPulse(input: { guideOn: boolean; videoPulse: boolean; finished: boolean; eligible: boolean }): boolean {
  if (input.guideOn) return input.videoPulse;
  return input.finished && input.eligible;
}

export type StandVideoCorner = 'SKIP' | null;

/**
 * 右上に「スキップ」を出すか。流れている間だけ（押せば親が動画を外して取景へ戻す）。
 * 自動再生を拒まれた間は真ん中の再生釦だけ。動きを減らす端末（静止図）は何も出さない。
 */
export function standVideoCorner(input: { view: 'MOTION' | 'STILL'; blocked: boolean }): StandVideoCorner {
  if (input.view !== 'MOTION') return null;
  return input.blocked ? null : 'SKIP';
}
