import { describe, expect, it } from 'vitest';
import {
  STAND_VIDEO_CUTS, STAND_VIDEO_RATE, standGuideEligible, standGuideStart, standGuideView, standReadPulse, standVideoCorner,
  standVideoPulse, standVideoSegment,
} from './counterStandGuide';

const ready = { camera: 'READY' as const, streamVerdict: 'OK' as const, readOk: false };

describe('開場動画の字幕と「読み取る」の脈（D 開場動画 v3・10-26）', () => {
  it('字幕は 0 / 1.3 / 3.0 秒で ① 出す → ② 置く → ③ 押す', () => {
    expect(STAND_VIDEO_CUTS).toEqual([0, 1.3, 3.0]);
    expect(standVideoSegment(0)).toBe(0);
    expect(standVideoSegment(1.299)).toBe(0);
    expect(standVideoSegment(1.3)).toBe(1);
    expect(standVideoSegment(2.999)).toBe(1);
    expect(standVideoSegment(3.0)).toBe(2);
    expect(standVideoSegment(6.8)).toBe(2);
    // 読めない値（読み込み前の NaN）は最初の段
    expect(standVideoSegment(Number.NaN)).toBe(0);
  });

  it('1.5 倍で流す（大王 10-28「太慢了」）', () => {
    expect(STAND_VIDEO_RATE).toBe(1.5);
  });

  it('動画の間「読み取る」は ③ の段から脈打つ', () => {
    expect(standVideoPulse({ seconds: 2.99 })).toBe(false);
    expect(standVideoPulse({ seconds: 3.0 })).toBe(true);
  });

  it('動画を見終えて取景へ戻った後は、押せる間ずっと脈打つ。スキップ・検知で外した後・押せない間は脈打たない（10-28）', () => {
    expect(standReadPulse({ guideOn: true, videoPulse: false, finished: false, eligible: true })).toBe(false);
    expect(standReadPulse({ guideOn: true, videoPulse: true, finished: false, eligible: true })).toBe(true);
    expect(standReadPulse({ guideOn: false, videoPulse: false, finished: true, eligible: true })).toBe(true);
    expect(standReadPulse({ guideOn: false, videoPulse: false, finished: true, eligible: false })).toBe(false);
    expect(standReadPulse({ guideOn: false, videoPulse: true, finished: false, eligible: true })).toBe(false);
  });

  it('右上は流れている間だけ「スキップ」。再生釦の間・静止図では出さない（「もう一度見る」は無い・10-26 三つの出口）', () => {
    expect(standVideoCorner({ view: 'MOTION', blocked: false })).toBe('SKIP');
    expect(standVideoCorner({ view: 'MOTION', blocked: true })).toBeNull();
    expect(standVideoCorner({ view: 'STILL', blocked: false })).toBeNull();
  });
});

describe('読み取り台の案内（P03・D 草稿 B・大王 10-25）', () => {

  it('頁に入った瞬間（置くのを待つ段）に 1 回目を演じる', () => {
    expect(standGuideStart(null, 'IDLE')).toBe('FIRST');
  });

  it('読めなかった段へ入るたびに演じ直す（失敗を何度繰り返しても毎回）', () => {
    expect(standGuideStart('READING', 'RETRY')).toBe('RETRY');
    expect(standGuideStart('IDLE', 'RETRY')).toBe('RETRY');
    expect(standGuideStart(null, 'RETRY')).toBe('RETRY');
  });

  it('同じ段の描き直し・読み取り中・係員待ちでは演じない', () => {
    expect(standGuideStart('RETRY', 'RETRY')).toBeNull();
    expect(standGuideStart('IDLE', 'IDLE')).toBeNull();
    expect(standGuideStart('IDLE', 'READING')).toBeNull();
    expect(standGuideStart('RETRY', 'WAITING_STAFF')).toBeNull();
    // 読み取り中から置く段へ戻っても「頁に入った」とは数えない
    expect(standGuideStart('READING', 'IDLE')).toBeNull();
  });

  it('演じてよいのは「読み取る」を押せる間だけ（カメラが動いていない・縦向き・読めた・押した後は出さない）', () => {
    expect(standGuideEligible({ ...ready, phase: 'IDLE' })).toBe(true);
    expect(standGuideEligible({ ...ready, phase: 'RETRY' })).toBe(true);
    // 客が「読み取る」を押した瞬間に段は READING —— 動画は止まる
    expect(standGuideEligible({ ...ready, phase: 'READING' })).toBe(false);
    expect(standGuideEligible({ ...ready, phase: 'WAITING_STAFF' })).toBe(false);
    expect(standGuideEligible({ ...ready, phase: 'IDLE', readOk: true })).toBe(false);
    expect(standGuideEligible({ ...ready, phase: 'IDLE', camera: 'OPENING' })).toBe(false);
    expect(standGuideEligible({ ...ready, phase: 'IDLE', camera: 'DENIED' })).toBe(false);
    expect(standGuideEligible({ ...ready, phase: 'IDLE', camera: 'UNAVAILABLE' })).toBe(false);
    expect(standGuideEligible({ ...ready, phase: 'IDLE', streamVerdict: 'PORTRAIT' })).toBe(false);
  });

  it('動きを減らす設定の端末は静止図、それ以外は動画。演じていなければ出さない', () => {
    expect(standGuideView({ running: true, eligible: true, reducedMotion: false })).toBe('MOTION');
    expect(standGuideView({ running: true, eligible: true, reducedMotion: true })).toBe('STILL');
    expect(standGuideView({ running: false, eligible: true, reducedMotion: false })).toBe('OFF');
    expect(standGuideView({ running: true, eligible: false, reducedMotion: false })).toBe('OFF');
  });

  it('🔴 熟客（familiarQuiet）は動画も静止図も出さない（大王 10-28 v10・判断は isFamiliarQuiet）', () => {
    expect(standGuideView({ running: true, eligible: true, reducedMotion: false, familiarQuiet: true })).toBe('OFF');
    expect(standGuideView({ running: true, eligible: true, reducedMotion: true, familiarQuiet: true })).toBe('OFF');
    expect(standGuideView({ running: true, eligible: true, reducedMotion: false, familiarQuiet: false })).toBe('MOTION');
  });
});
