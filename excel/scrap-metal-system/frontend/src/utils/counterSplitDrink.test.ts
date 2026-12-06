import { describe, expect, it } from 'vitest';
import {
  SPLIT_DRINK_CUE_MS, SPLIT_DRINK_TO_PERK_MS, SPLIT_NEXT_GUARD_MS, splitDrinkCell, splitDrinkCueOn, splitDrinkDisplayTier, splitDrinkDrop, splitDrinkEntryDue,
  splitDrinkHintKey, splitDrinkInviteKey, splitDrinkPageNeeded, splitDrinkPerkAutoDue, splitDrinkPerkOpensAtEntry, splitDrinkPreviewKey, splitDrinkPrimaryKey, splitDrinkRole,
  splitDrinkSubKey, splitDrinkTimeoutSendsNotYet, splitNextGuardPasses, splitSlotPrefetchActive, splitDrinkMachineAtEntry, splitDrinkDropsOnEnd } from './counterSplitDrink';
import { SLOT_TIMING } from './counterSlot';

describe('splitDrinkRole', () => {
  it('最後でない人は次へ・最後の人と開き直した人は明細へ', () => {
    expect(splitDrinkRole({ turn: { no: 1, of: 2 }, resign: false })).toBe('next');
    expect(splitDrinkRole({ turn: { no: 2, of: 3 }, resign: false })).toBe('next');
    expect(splitDrinkRole({ turn: { no: 2, of: 2 }, resign: false })).toBe('back');
    expect(splitDrinkRole({ turn: { no: 1, of: 2 }, resign: true })).toBe('back');
    expect(splitDrinkRole({ turn: null, resign: true })).toBe('back');
  });
  it('分けていない受付は頁を持たない', () => {
    expect(splitDrinkRole({ turn: null, resign: false })).toBeNull();
    expect(splitDrinkRole({ turn: undefined, resign: false })).toBeNull();
  });
});

describe('splitDrinkEntryDue', () => {
  const base = { role: 'next' as const, step: 'DETAILS', splitPage: 'next' as const, autoDone: false, awaitingPc: false, doneAlready: false };
  it('第 1 位は確定の返事を待たず「次の方」と同じ瞬間に入る', () => {
    expect(splitDrinkEntryDue(base)).toBe(true);
  });
  it('段が DETAILS でなければ入らない（新しい受付の最初の描画は null）', () => {
    expect(splitDrinkEntryDue({ ...base, step: null })).toBe(false);
    expect(splitDrinkEntryDue({ ...base, step: 'SIGNATURE' })).toBe(false);
  });
  it('見直しで明細に居る第 1 位は入らない', () => {
    expect(splitDrinkEntryDue({ ...base, splitPage: null })).toBe(false);
  });
  it('明細へ戻る人は確定が送れてから', () => {
    const back = { ...base, role: 'back' as const, splitPage: null };
    expect(splitDrinkEntryDue(back)).toBe(false);
    expect(splitDrinkEntryDue({ ...back, autoDone: true })).toBe(false);
    expect(splitDrinkEntryDue({ ...back, awaitingPc: true })).toBe(false);
    expect(splitDrinkEntryDue({ ...back, autoDone: true, awaitingPc: true })).toBe(true);
  });
  it('済ませた頁へは戻らない', () => {
    expect(splitDrinkEntryDue({ ...base, doneAlready: true })).toBe(false);
  });
  it('役が無ければ入らない', () => {
    expect(splitDrinkEntryDue({ ...base, role: null })).toBe(false);
  });
});

describe('splitDrinkPageNeeded', () => {
  it('機械か飲み物のどちらかが在れば出す', () => {
    expect(splitDrinkPageNeeded(true, 'none')).toBe(true);
    expect(splitDrinkPageNeeded(false, 'self')).toBe(true);
    expect(splitDrinkPageNeeded(false, 'special')).toBe(true);
    expect(splitDrinkPageNeeded(false, 'none')).toBe(false);
  });
});

describe('splitDrinkDrop', () => {
  const base = { role: 'next' as const, holdId: 'A', holdKey: 'A', sessionId: 'A', seenKey: 'A', resign: false, inSplit: true, recheck: false };
  it('第 1 位: 自分の受付の間は残る', () => expect(splitDrinkDrop(base)).toBe(false));
  it('第 1 位: PC が閉じて受付が無くても残る', () => expect(splitDrinkDrop({ ...base, sessionId: null, seenKey: null })).toBe(false));
  it('第 1 位: 次の人の受付が届いても残る', () => expect(splitDrinkDrop({ ...base, sessionId: 'B', seenKey: 'B' })).toBe(false));
  it('第 1 位: 分けていない別の客が来たら畳む', () => expect(splitDrinkDrop({ ...base, sessionId: 'C', seenKey: 'C', inSplit: false })).toBe(true));
  it('第 1 位: 確定が断られて見直すなら畳む', () => expect(splitDrinkDrop({ ...base, recheck: true })).toBe(true));
  it('次の人の受付で見直しの印が残っていても畳まない', () => expect(splitDrinkDrop({ ...base, sessionId: 'B', seenKey: 'B', recheck: true })).toBe(false));
  it('元へ戻した: 開き直した受付の渡し直しを先に', () => {
    expect(splitDrinkDrop({ ...base, resign: true, seenKey: 'A:return:1' })).toBe(true);
    expect(splitDrinkDrop({ ...base, sessionId: 'B', resign: true, seenKey: 'B:return:1' })).toBe(true);
  });
  it('開き直した受付で頁に入った人は、同じ開き直しの間は畳まない', () => {
    expect(splitDrinkDrop({ ...base, role: 'back', resign: true, holdKey: 'A:same:1', seenKey: 'A:same:1' })).toBe(false);
  });
  it('明細へ戻る人: PC が受付を閉じたら畳む（いつもの完了へ）', () => {
    const back = { ...base, role: 'back' as const };
    expect(splitDrinkDrop(back)).toBe(false);
    expect(splitDrinkDrop({ ...back, sessionId: null, seenKey: null })).toBe(true);
    expect(splitDrinkDrop({ ...back, sessionId: 'B', seenKey: 'B' })).toBe(true);
  });
});

describe('splitDrinkCell', () => {
  it('段ごとの第 1 格', () => {
    expect(splitDrinkCell('none', false)).toBeNull();
    expect(splitDrinkCell('self', false)).toBe('drink');
    expect(splitDrinkCell('self', true)).toBe('drink');
    expect(splitDrinkCell('special', false)).toBe('perkPreview');
    expect(splitDrinkCell('special', true)).toBe('perkChosen');
  });
});

describe('主釦と案内', () => {
  it('選ぶ前の 10 万以上だけ「選ぶ」', () => {
    expect(splitDrinkPrimaryKey('next', 'perkPreview')).toBe('counterTablet.split.drink.primaryPerk');
    expect(splitDrinkPrimaryKey('back', 'perkPreview')).toBe('counterTablet.split.drink.primaryPerk');
    expect(splitDrinkHintKey('next', 'perkPreview')).toBe('counterTablet.split.drink.hintPerk');
  });
  it('それ以外は役で分ける（選び終えたら原地で次へ）', () => {
    for (const cell of ['drink', 'perkChosen', null] as const) {
      expect(splitDrinkPrimaryKey('next', cell)).toBe('counterTablet.split.drink.primaryNext');
      expect(splitDrinkPrimaryKey('back', cell)).toBe('counterTablet.perk.backToDetails');
      expect(splitDrinkHintKey('next', cell)).toBe('counterTablet.split.drink.hintNext');
      expect(splitDrinkHintKey('back', cell)).toBe('counterTablet.split.drink.hintBack');
    }
  });
  it('飲み物の小字は第 1 位がお支払いの話・明細へ戻る人は現金だけ代金を言う', () => {
    expect(splitDrinkSubKey('next', 'CASH')).toBe('counterTablet.split.next.takeNote');
    expect(splitDrinkSubKey('next', 'SLIP')).toBe('counterTablet.split.next.takeNote');
    expect(splitDrinkSubKey('back', 'CASH')).toBe('counterTablet.split.drink.subCash');
    expect(splitDrinkSubKey('back', 'SLIP')).toBe('counterTablet.split.drink.subSlip');
  });
  it('盆に品物があれば「お品」と言う', () => {
    expect(splitDrinkPrimaryKey('next', 'perkPreview', false)).toBe('counterTablet.split.drink.primaryPerkItem');
    expect(splitDrinkHintKey('next', 'perkPreview', false)).toBe('counterTablet.split.drink.hintPerkItem');
    expect(splitDrinkPreviewKey(false)).toBe('counterTablet.split.drink.perkPreviewItem');
    expect(splitDrinkPreviewKey(true)).toBe('counterTablet.split.drink.perkPreview');
  });
});

describe('splitDrinkInviteKey', () => {
  const base = { phase: 'ready' as const, tier: 'self' as const, slotTier: null, slotResult: null };
  it('待ちは誘い・5 千未満だけ「お飲み物を 1 本」', () => {
    expect(splitDrinkInviteKey(base).title).toBe('counterTablet.split.drink.inviteTitle');
    expect(splitDrinkInviteKey(base).sub).toBe('counterTablet.split.drink.inviteSubOver');
    expect(splitDrinkInviteKey({ ...base, tier: 'special' }).sub).toBe('counterTablet.split.drink.inviteSubOver');
    expect(splitDrinkInviteKey({ ...base, tier: 'none' }).sub).toBe('counterTablet.split.drink.inviteSubUnder');
  });
  it('回転中は「進んでよい」', () => {
    expect(splitDrinkInviteKey({ ...base, phase: 'spinning' }).title).toBe('counterTablet.split.drink.spinTitle');
  });
  it('結果は招牌と同じ文', () => {
    expect(splitDrinkInviteKey({ ...base, phase: 'done', slotTier: 'MID', slotResult: 'COLA' }).title).toBe('counterTablet.slot.cola.over.title');
    expect(splitDrinkInviteKey({ ...base, phase: 'done', slotTier: 'OVER_100K', slotResult: 'NONE' }).title).toBe('counterTablet.slot.miss.top.title');
    expect(splitDrinkInviteKey({ ...base, phase: 'done', slotTier: 'UNDER_5K', slotResult: 'NONE' }).title).toBe('counterTablet.slot.miss.under.title');
  });
  it('答えが来ていない done は誘いのまま（文が空にならない）', () => {
    expect(splitDrinkInviteKey({ ...base, phase: 'done' }).title).toBe('counterTablet.split.drink.inviteTitle');
  });
});

describe('splitDrinkCueOn', () => {
  it('機械の無い頁は最初から（裁定 3 の偏離なし）', () => {
    expect(splitDrinkCueOn({ machine: false, slotDone: false, waitedMs: 0 })).toBe(true);
  });
  it('機械の有る頁は摇り終えるか 30 秒', () => {
    expect(splitDrinkCueOn({ machine: true, slotDone: false, waitedMs: SPLIT_DRINK_CUE_MS - 1 })).toBe(false);
    expect(splitDrinkCueOn({ machine: true, slotDone: false, waitedMs: SPLIT_DRINK_CUE_MS })).toBe(true);
    expect(splitDrinkCueOn({ machine: true, slotDone: true, waitedMs: 0 })).toBe(true);
  });
});

describe('10 万以上の外れの声を切らない', () => {
  it('🔴 結果から声まで 0.5 秒＋slot_miss_perk の一番長い録音 3.41 秒（ja）より後に開く', () => {
    expect(SPLIT_DRINK_TO_PERK_MS).toBeGreaterThanOrEqual(SLOT_TIMING.resultCueDelayMs.miss + 3_410);
  });
});

describe('頁に機械を出すか', () => {
  it('摇っていなければ出す・設定が閉なら出さない・サーバが抽き済みと言えば出さない', () => {
    expect(splitDrinkMachineAtEntry({ show: true, initial: null, drawnHere: false })).toBe(true);
    expect(splitDrinkMachineAtEntry({ show: false, initial: null, drawnHere: false })).toBe(false);
    expect(splitDrinkMachineAtEntry({ show: true, initial: { tier: 'MID' }, drawnHere: false })).toBe(false);
  });
  it('同じ方でした: 前の頁で摇った人に 2 回目の機械を出さない', () => {
    expect(splitDrinkMachineAtEntry({ show: true, initial: null, drawnHere: true })).toBe(false);
  });
});

describe('10 万以上の外れ', () => {
  it('選び終えたら招牌は「ざんねん」', () => {
    expect(splitDrinkDisplayTier('OVER_100K', true, 'special')).toBe('UNDER_5K');
    expect(splitDrinkDisplayTier('OVER_100K', false, 'special')).toBeUndefined();
    expect(splitDrinkDisplayTier('MID', true, 'special')).toBeUndefined();
    expect(splitDrinkDisplayTier(null, true, 'special')).toBeUndefined();
  });
  it('並べる特典が 1 つも無い日は「お選びください」と言わない（盆が開かない）', () => {
    expect(splitDrinkDisplayTier('OVER_100K', false, 'self')).toBe('UNDER_5K');
    expect(splitDrinkDisplayTier('OVER_100K', false, 'none')).toBe('UNDER_5K');
  });
  it('外れを摇り終えたら自動で開く・もう開いた／選んだ後は開かない', () => {
    const base = { tier: 'OVER_100K' as const, result: 'NONE' as const, perkArmed: false, perkDone: false, perkTier: 'special' as const };
    expect(splitDrinkPerkAutoDue(base)).toBe(true);
    expect(splitDrinkPerkAutoDue({ ...base, perkArmed: true })).toBe(false);
    expect(splitDrinkPerkAutoDue({ ...base, perkDone: true })).toBe(false);
    expect(splitDrinkPerkAutoDue({ ...base, tier: 'MID' })).toBe(false);
    expect(splitDrinkPerkAutoDue({ ...base, result: 'COLA' })).toBe(false);
    expect(splitDrinkPerkAutoDue({ ...base, result: null })).toBe(false);
    expect(splitDrinkPerkAutoDue({ ...base, perkTier: 'self' })).toBe(false);
  });
  it('機械の無い 10 万以上は入った時に開く', () => {
    expect(splitDrinkPerkOpensAtEntry(false, 'special')).toBe(true);
    expect(splitDrinkPerkOpensAtEntry(true, 'special')).toBe(false);
    expect(splitDrinkPerkOpensAtEntry(false, 'self')).toBe(false);
  });
  it('時間切れで「まだ」を写すのは第 1 位の未選択だけ', () => {
    expect(splitDrinkTimeoutSendsNotYet('next', 'perkPreview')).toBe(true);
    expect(splitDrinkTimeoutSendsNotYet('next', 'perkChosen')).toBe(false);
    expect(splitDrinkTimeoutSendsNotYet('next', 'drink')).toBe(false);
    expect(splitDrinkTimeoutSendsNotYet('back', 'perkPreview')).toBe(false);
  });
});

describe('splitNextGuardPasses', () => {
  it('入って 1 秒は捨てる', () => {
    expect(splitNextGuardPasses(0)).toBe(false);
    expect(splitNextGuardPasses(SPLIT_NEXT_GUARD_MS - 1)).toBe(false);
    expect(splitNextGuardPasses(SPLIT_NEXT_GUARD_MS)).toBe(true);
  });
});

describe('splitSlotPrefetchActive', () => {
  const base = { pageStateCurrent: true, step: 'SIGNATURE', turn: { no: 1, of: 2 }, resign: false, holding: false };
  it('署名の段から聞く', () => {
    expect(splitSlotPrefetchActive(base)).toBe(true);
    expect(splitSlotPrefetchActive({ ...base, step: 'DETAILS' })).toBe(true);
    expect(splitSlotPrefetchActive({ ...base, turn: null, resign: true })).toBe(true);
  });
  it('スキャンの段・段が揃う前・分けていない受付は聞かない', () => {
    expect(splitSlotPrefetchActive({ ...base, step: 'SCAN' })).toBe(false);
    expect(splitSlotPrefetchActive({ ...base, pageStateCurrent: false })).toBe(false);
    expect(splitSlotPrefetchActive({ ...base, turn: null })).toBe(false);
  });
  it('頁を持っている間は受付が移っても聞いたまま', () => {
    expect(splitSlotPrefetchActive({ ...base, step: 'SCAN', pageStateCurrent: false, turn: null, holding: true })).toBe(true);
  });
});

describe('splitDrinkDropsOnEnd（Codex #1343）', () => {
  it('🔴 取消・中断・期限切れは頁を畳む。受け取り済みは畳まない', () => {
    for (const ended of ['CANCELLED', 'SUSPENDED', 'EXPIRED']) expect(splitDrinkDropsOnEnd(ended), ended).toBe(true);
    expect(splitDrinkDropsOnEnd('COMPLETED')).toBe(false);
  });
});
