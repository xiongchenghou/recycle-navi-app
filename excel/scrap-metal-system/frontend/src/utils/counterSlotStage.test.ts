import { describe, expect, it } from 'vitest';
import {
  slotAfterPerkDone,
  SLOT_STAGE_CAP_MS, slotEndDelayMs, slotHoldEndMs, slotReturnsAfterConfirm, slotSignLen, slotStageEligible, slotStageOn, slotVoiceOnEnter,
} from './counterSlotStage';

const base = { pageStateCurrent: true, step: 'DETAILS', eligible: true, detailsReady: false, awaitingPc: false, spinning: false, capped: false, afterHere: false, viewingDetails: false };

describe('全屏の機台を出すか', () => {
  it('明細待ちの客には出す', () => expect(slotStageOn(base)).toBe(true));
  it('🔴 回していない客は明細が届いたら即座に明細へ', () => expect(slotStageOn({ ...base, detailsReady: true })).toBe(false));
  it('🔴 回している客は明細が届いても転び終わるまで機台のまま', () => expect(slotStageOn({ ...base, detailsReady: true, spinning: true })).toBe(true));
  it('🔴 8 秒の上限を越えたら回っていても明細へ', () => expect(slotStageOn({ ...base, detailsReady: true, spinning: true, capped: true })).toBe(false));
  it('🔴 確定の後、遊んでいない客は機台へ戻る', () => expect(slotStageOn({ ...base, detailsReady: true, awaitingPc: true, afterHere: true })).toBe(true));
  it('確定の後でも「明細を見る」を押している間は明細', () => expect(slotStageOn({ ...base, detailsReady: true, awaitingPc: true, afterHere: true, viewingDetails: true })).toBe(false));
  it('🔴 確定の後、もう遊んだ客（afterHere でない）は明細に留まる', () => expect(slotStageOn({ ...base, detailsReady: true, awaitingPc: true })).toBe(false));
  it('対象外・別の頁・段の未同期では出さない', () => {
    expect(slotStageOn({ ...base, eligible: false })).toBe(false);
    expect(slotStageOn({ ...base, step: 'SIGNATURE' })).toBe(false);
    expect(slotStageOn({ ...base, pageStateCurrent: false })).toBe(false);
  });
});

describe('対象の客', () => {
  const ok = { show: true, sale: false, splitTurn: null, splitResign: false };
  it('普通の買取はサーバが出すと言えば対象', () => expect(slotStageEligible(ok)).toBe(true));
  it('🔴 販売・サーバが出さない客は対象外', () => {
    expect(slotStageEligible({ ...ok, sale: true })).toBe(false);
    expect(slotStageEligible({ ...ok, show: false })).toBe(false);
  });
  it('🔴 拆単は順番中も合流の署名し直しも対象外（裁定 194⑧・飲み物の頁で機会がある）', () => {
    expect(slotStageEligible({ ...ok, splitTurn: { index: 1 } })).toBe(false);
    expect(slotStageEligible({ ...ok, splitResign: true })).toBe(false);
  });
});

describe('確定の後に戻るか', () => {
  it('🔴 対象で遊んでいない客だけ', () => {
    expect(slotReturnsAfterConfirm({ eligible: true, played: false })).toBe(true);
    expect(slotReturnsAfterConfirm({ eligible: true, played: true })).toBe(false);
    expect(slotReturnsAfterConfirm({ eligible: false, played: false })).toBe(false);
  });
});

describe('確定の後、特典の客が機台へ戻ってよいか', () => {
  it('🔴 特典の客は盆が帯へ下りてから', () => {
    for (const phase of [null, 'open', 'pick', 'confirm']) expect(slotAfterPerkDone('special', phase)).toBe(false);
    expect(slotAfterPerkDone('special', 'band')).toBe(true);
  });
  it('特典でない客は待たない', () => {
    for (const tier of ['none', 'self', 'staff']) expect(slotAfterPerkDone(tier, null)).toBe(true);
  });
});

describe('転び終わるまでの時間（声も言い切る）', () => {
  it('🔴 大王に見せた時刻の根拠: 当たりは効果音の 2.4 秒後より声が長ければ声まで', () => {
    expect(slotHoldEndMs(['cola', 'cola', 'cola'], 'COLA', 'MID')).toBeGreaterThanOrEqual(550 + 1900 + 2600 + 2400);
  });
  it('🔴 外れの声（約 3.4 秒）を切らない', () => {
    expect(slotHoldEndMs(['tea', 'water', 'cola'], 'NONE', 'OVER_100K')).toBe(550 + 2500 + 500 + 3500);
  });
  it('リーチの無い短い外れは 8 秒より十分短い', () => {
    expect(slotHoldEndMs(['tea', 'water', 'cola'], 'NONE', 'UNDER_5K')).toBeLessThan(SLOT_STAGE_CAP_MS);
  });
});

describe('PC が放した時に「ありがとう」を待つ時間', () => {
  it('回っていなければ待たない', () => expect(slotEndDelayMs(null, 1000)).toBe(0));
  it('🔴 回っていれば残り時間', () => expect(slotEndDelayMs(4000, 1000)).toBe(3000));
  it('🔴 どんな値でも 8 秒を越えない（営業を止めない）', () => expect(slotEndDelayMs(99999, 0)).toBe(SLOT_STAGE_CAP_MS));
  it('過ぎていれば 0', () => expect(slotEndDelayMs(500, 1000)).toBe(0));
});

describe('入った時の案内の声', () => {
  it('遊べる客には言う', () => expect(slotVoiceOnEnter({ phase: 'ready', after: false, pageCue: null })).toBe(true));
  it('🔴 確定の直後はお礼・飲み物の声を切らない', () => expect(slotVoiceOnEnter({ phase: 'ready', after: true, pageCue: 'p17_drink_cash' })).toBe(false));
  it('頁の声が無い確定の後は言う', () => expect(slotVoiceOnEnter({ phase: 'ready', after: true, pageCue: null })).toBe(true));
  it('遊び終えた機台では言わない', () => expect(slotVoiceOnEnter({ phase: 'done', after: false, pageCue: null })).toBe(false));
});

describe('看板の字の大きさ', () => {
  it('字数で 3 段', () => {
    expect(slotSignLen('スタート！')).toBe('s');
    expect(slotSignLen('レバーを引いて運試し！')).toBe('s');
    expect(slotSignLen('当たり！コーラをもう 1 本')).toBe('m');
    expect(slotSignLen('Pull the lever and try your luck!')).toBe('l');
  });
});
