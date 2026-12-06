import { describe, expect, it, vi } from 'vitest';
import type { CounterPageCueInput } from './counterPageCue';
import {
  counterTabletNoticeFlags, counterTabletNoticeKey, counterTabletNoticePage,
  emitCounterTabletSignal, onCounterTabletSignal,
} from './counterTabletNotice';

const base: CounterPageCueInput = {
  face: 'serving', sale: false, saleSigning: false, quick: false, step: 'PROFILE',
  profilePage: 'scan', idFace: '', scanPhase: 'IDLE', camera: 'READY', noIdSent: false, takeBackApplies: false,
} as unknown as CounterPageCueInput;
const page = (o: Partial<CounterPageCueInput>) => counterTabletNoticePage({ ...base, ...o } as CounterPageCueInput);

describe('counterTabletNoticePage（PC へ知らせる頁）', () => {
  it('受付中でなければ送らない', () => {
    expect(page({ face: 'idle' as never })).toBeNull();
  });
  it('買取の順: 証明書→確認→署名→明細', () => {
    expect(page({})).toBe('scan');
    expect(page({ profilePage: 'confirm' })).toBe('profile');
    expect(page({ step: 'SIGNATURE' })).toBe('sign');
    expect(page({ step: 'DETAILS' })).toBe('details');
  });
  it('係員待ち（読めず係員を待つ・係員が代わりに打つ）は wait', () => {
    expect(page({ scanPhase: 'WAITING_STAFF' as never })).toBe('wait');
    expect(page({ idFace: 'WAIT' })).toBe('wait');
  });
  it('販売・法人の速い便・法人の顔', () => {
    expect(page({ sale: true })).toBe('details');
    expect(page({ sale: true, saleSigning: true })).toBe('sign');
    expect(page({ quick: true, step: 'X' })).toBe('sign');
    expect(page({ companyFace: 'waiting' } as never)).toBe('wait');
    expect(page({ companyFace: 'list' } as never)).toBe('profile');
  });
});

describe('counterTabletNoticeFlags', () => {
  const f = (o: Partial<Parameters<typeof counterTabletNoticeFlags>[0]>) => counterTabletNoticeFlags({
    page: 'scan', scanPhase: 'RETRY', scanFailCount: 0, camera: 'READY', contactMissing: false, ...o });

  it('読めなかったのが 3 回目から赤（2 回目まではまだ）', () => {
    expect(f({ scanFailCount: 2 })).toEqual([]);
    expect(f({ scanFailCount: 3 })).toEqual(['SCAN_FAIL_3']);
    // 撮り直しへ戻った（RETRY でない）ら下ろす
    expect(f({ scanFailCount: 3, scanPhase: 'AIM' })).toEqual([]);
  });
  it('カメラが使えない', () => {
    expect(f({ scanPhase: 'AIM', camera: 'UNAVAILABLE' })).toEqual(['CAMERA_BLOCKED']);
    expect(f({ scanPhase: 'AIM', camera: 'DENIED' })).toEqual(['CAMERA_BLOCKED']);
    // 縦向きの流は画面がカメラの案内（係員がご案内します）を出すので PC も赤（Codex #1537 P2）
    expect(f({ scanPhase: 'AIM', camera: 'READY', streamVerdict: 'PORTRAIT' })).toEqual(['CAMERA_BLOCKED']);
    expect(f({ scanPhase: 'AIM', camera: 'READY', streamVerdict: 'LOW_RESOLUTION' })).toEqual([]);
  });
  it('頁に合わない状態は送らない', () => {
    expect(f({ page: 'profile', scanFailCount: 5, camera: 'DENIED' })).toEqual([]);
    expect(f({ page: 'scan', contactMissing: true, scanPhase: 'AIM' })).toEqual([]);
    expect(f({ page: 'profile', contactMissing: true })).toEqual(['CONTACT_MISSING']);
  });
});

describe('counterTabletNoticeKey', () => {
  it('受付か頁が無ければ送らない・状態の並びに依らない', () => {
    expect(counterTabletNoticeKey(null, 'scan', [], false)).toBeNull();
    expect(counterTabletNoticeKey('s', null, [], false)).toBeNull();
    expect(counterTabletNoticeKey('s', 'scan', ['SCAN_FAIL_3', 'CAMERA_BLOCKED'], true))
      .toBe(counterTabletNoticeKey('s', 'scan', ['CAMERA_BLOCKED', 'SCAN_FAIL_3'], true));
    expect(counterTabletNoticeKey('s', 'scan', [], true)).not.toBe(counterTabletNoticeKey('s', 'scan', [], false));
  });
});

describe('合図', () => {
  it('聞き手が投げても他の聞き手へ届く・解除できる', () => {
    const bad = onCounterTabletSignal(() => { throw new Error('x'); });
    const fn = vi.fn();
    const off = onCounterTabletSignal(fn);
    emitCounterTabletSignal({ kind: 'plateNotMine' });
    expect(fn).toHaveBeenCalledWith({ kind: 'plateNotMine' });
    off(); bad();
    emitCounterTabletSignal({ kind: 'plateNotMine' });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
