import { describe, expect, it } from 'vitest';
import { perkIntroVideoView } from './counterPerkIntroView';
import { PERK_NEW_POSTER_SRC } from './counterPerkNew';

describe('perkIntroVideoView（管理頁「開場の動画」欄の出し方）', () => {
  it('新版のときは固定の 1 本を見せ、旧版の 4 択は押せない', () => {
    expect(perkIntroVideoView('NEW')).toEqual({ fixedNew: true, posterSrc: PERK_NEW_POSTER_SRC, choicesEnabled: false });
  });

  it('旧版のときは今まで通り 4 択から選ぶ', () => {
    expect(perkIntroVideoView('CLASSIC')).toEqual({ fixedNew: false, posterSrc: null, choicesEnabled: true });
  });

  it('関・未設定（古い後端）も今まで通り（頁の既定 CLASSIC と同じ口径）', () => {
    expect(perkIntroVideoView('OFF').fixedNew).toBe(false);
    expect(perkIntroVideoView(undefined).fixedNew).toBe(false);
    expect(perkIntroVideoView(null).choicesEnabled).toBe(true);
  });

  it('見せる絵は客の iPad が流す新版の動画と同じ名前（perk-new-1）', () => {
    expect(perkIntroVideoView('NEW').posterSrc).toBe('/perk/perk-new-1.jpg');
  });
});
