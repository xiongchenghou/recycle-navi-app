import { describe, it, expect } from 'vitest';
import {
  canOfferPendingNotice, currentVisit, isMovedAway, isWaitMissing, isWaitTab, nextWaitRound, pendingCounts, pendingMatchesForPlate, rowRoundTag,
  secondWeighBlocker, tagItemsForWait, buildDraftBody, hhmm, monthDay,
} from './secondWeigh';
import { emptySlipFormItem } from '../types';
import type { SlipDraft, SlipFormItem, SlipTabState } from '../types';

/**
 * 「⏸ 第2回待ち」（V179・大王 2026-10-24＋D 草稿 v1）の判断。
 * 守りたい性質: 押せる条件／回数が自動で上がる／前の回の札は画面だけ／車号の知らせは空のタブにだけ／
 * 数は客を待っている物だけ・昨日以前を別に数える／別の PC へ移ったことを持ち主の印で見分ける。
 */

const items = (...rows: Partial<SlipFormItem>[]): SlipFormItem[] => {
  const base = Array.from({ length: 7 }, () => emptySlipFormItem());
  rows.forEach((r, i) => { base[i] = { ...base[i], ...r }; });
  return base;
};
const tab = (patch: Partial<SlipTabState> = {}): SlipTabState => ({
  id: 't1', plateNo: '', customerName: '', remarks: '', items: items(), savedSlipId: null, serverDraftId: null,
  pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '', totalAmount: 0, ...patch,
} as SlipTabState);
const row = (patch: Partial<SlipDraft>): SlipDraft => ({
  id: 1, plateNo: '1234', customerName: null, itemCount: 2, totalAmount: 40470, version: 0,
  pendingRound: 2, pendingAt: '2026-10-24T10:32:00', ...patch,
} as unknown as SlipDraft);

describe('secondWeighBlocker — 釦を押せる条件', () => {
  it('品名と金額のある行が無ければ押せない（総重だけの行は数えない）', () => {
    expect(secondWeighBlocker(tab({ items: items({ productName: '鉄', grossWeight: '120' }) }))).toBe('NO_ITEM');
  });
  it('品名と金額のある行が 1 行あれば押せる（車号・客が空でも）', () => {
    expect(secondWeighBlocker(tab({ items: items({ productName: '鉄', amount: '4200' }) }))).toBeNull();
  });
  it('伝票になったタブ・別の PC へ移ったタブは押せない', () => {
    const it1 = items({ productName: '鉄', amount: '4200' });
    expect(secondWeighBlocker(tab({ items: it1, savedSlipId: 9 }))).toBe('SAVED');
    expect(secondWeighBlocker(tab({ items: it1, draftMoved: { holderName: '佐藤' } }))).toBe('MOVED');
  });
});

describe('終わった回の数は待ちにした時に記録し、行を消しても減らない（Codex #1930 指摘・裁定 345）', () => {
  const at = '2026-12-05T15:10';
  it('🔴 第 1 回の行を全部消しても、今は 3 回目のまま。次の待ちで第 3 回の行は 3 と印される', () => {
    // 2 回量って待ち（visitsDone=2）→ 戻って 3 回目を量っている最中に、第 1 回の唯一の行を消した
    const rows = items({ productName: '銅', amount: '2', weighRound: 2 }, { productName: '真鍮', amount: '3' });
    const t = tab({ items: rows, visitsDone: 2 });
    expect(currentVisit(t)).toBe(3);
    expect(rowRoundTag(rows[0], t)).toMatchObject({ n: 2, now: false });
    expect(rowRoundTag(rows[1], t)).toMatchObject({ n: 3, now: true });
    expect(nextWaitRound(t)).toBe(4);
    expect(tagItemsForWait(t, at).map(i => i.weighRound).slice(0, 2)).toEqual([2, 3]);
  });
  it('🔴 後の回の行が先に並んでいても、古い下書きは小さい印から 1, 2… と数える（A nit①）', () => {
    const rows = items({ productName: '銅', amount: '2', weighRound: 4 }, { productName: '鉄', amount: '1', weighRound: 1 });
    expect(rowRoundTag(rows[0], { items: rows })?.n).toBe(2);
    expect(rowRoundTag(rows[1], { items: rows })?.n).toBe(1);
  });
  it('新しい形の印は読み替えない（印 1・3 で visitsDone=3 なら 1・3 のまま、今は 4 回目）', () => {
    const rows = items({ productName: '鉄', amount: '1', weighRound: 1 }, { productName: '銅', amount: '2', weighRound: 3 });
    const t = tab({ items: rows, visitsDone: 3 });
    expect([rowRoundTag(rows[0], t)?.n, rowRoundTag(rows[1], t)?.n]).toEqual([1, 3]);
    expect(currentVisit(t)).toBe(4);
    expect(nextWaitRound(t)).toBe(4);
  });
});

describe('回数と行の札 — 客が実際に来た回数（大王 2026-12-05 卡答・草稿 9s9NQ2Hy v1）', () => {
  const at = '2026-12-05T12:35';
  it('はじめは「第2回待ち」、2 回目を量った後は「第3回待ち」', () => {
    expect(nextWaitRound(tab({ items: items({ productName: '鉄', amount: '4200' }) }))).toBe(2);
    expect(nextWaitRound(tab({ items: items({ productName: '鉄', amount: '1', weighRound: 1 }, { productName: '銅', amount: '2' }) }))).toBe(3);
  });
  it('🔴 この回に何も量っていなければ、押し直しても回数は上がらない（第3回が抜ける原因）', () => {
    const it1 = items({ productName: '鉄', amount: '1', weighRound: 1 }, { productName: '銅', amount: '2', weighRound: 2 });
    expect(nextWaitRound(tab({ items: it1, weighRound: 3 }))).toBe(3);
    // 品名だけ選んで、まだ量っていない行は「この回に量った」に数えない
    const it2 = items({ productName: '鉄', amount: '1', weighRound: 1 }, { productName: 'ステンレス' });
    expect(nextWaitRound(tab({ items: it2, weighRound: 2 }))).toBe(2);
  });
  it('🔴 前の版で飛んだ番号（1・2・4）は 1・2・3 として数える（No.9733 の実データ）', () => {
    const it1 = items(
      { productName: 'ピカ銅', amount: '24975', weighRound: 1 }, { productName: '砲金', amount: '24000', weighRound: 2 },
      { productName: 'ステンレス', amount: '7200', weighRound: 2 }, { productName: '鉄くず', amount: '3420', weighRound: 4 },
      { productName: 'ステンレス', grossWeight: '40', weighRound: 4 },
    );
    expect(currentVisit({ items: it1 })).toBe(4);
    expect([0, 1, 2, 3, 4, 5].map(i => rowRoundTag(it1[i], { items: it1 })?.n ?? null)).toEqual([1, 2, 2, 3, 3, null]);
  });
  it('待ちにすると量った行にだけ今の回と時刻を付け、品名だけの行・空行には付けない。飛んだ番号は詰める', () => {
    const tagged = tagItemsForWait({ items: items(
      { productName: '鉄', amount: '1', weighRound: 1 }, { productName: '銅', amount: '2', weighRound: 4 },
      { productName: '真鍮', grossWeight: '30' }, { productName: 'ステンレス' },
    ) }, at);
    expect(tagged.map(i => i.weighRound)).toEqual([1, 2, 3, undefined, undefined, undefined, undefined]);
    expect(tagged[2].weighRoundAt).toBe(at);
    expect(tagged[0].weighRoundAt).toBeUndefined();
  });
  it('札: 1 回しか来ていない伝票には出さない。2 回目以降は全部の行に出し、今の回は「この回」', () => {
    const one = items({ productName: '鉄', amount: '1' });
    expect(rowRoundTag(one[0], { items: one })).toBeNull();
    const two = items({ productName: '鉄', amount: '1', weighRound: 1, weighRoundAt: at }, { productName: '銅' });
    expect(rowRoundTag(two[0], { items: two })).toEqual({ n: 1, at: '12:35', now: false });
    expect(rowRoundTag(two[1], { items: two })).toEqual({ n: 2, at: '', now: true });
    expect(rowRoundTag(two[2], { items: two })).toBeNull();
  });
});

describe('車号の知らせ', () => {
  const rows = [row({ id: 1, plateNo: '1234' }), row({ id: 2, plateNo: '12' }), row({ id: 3, plateNo: '1234', pendingRound: null as unknown as number })];
  it('車号が完全に同じ待ちだけ（途中の「12」で「1234」は出ない・待ちでない下書きは出ない）', () => {
    expect(pendingMatchesForPlate(rows, '1234', null).map(r => r.id)).toEqual([1]);
    expect(pendingMatchesForPlate(rows, ' 1234 ', null).map(r => r.id)).toEqual([1]);
    // 「1234」の途中で「12」と打った瞬間に、車号 1234 の待ちを出さない（12 の待ちだけ）
    expect(pendingMatchesForPlate(rows, '12', null).map(r => r.id)).toEqual([2]);
  });
  it('車号が無ければ何も出さない・このタブ自身の待ちは出さない', () => {
    expect(pendingMatchesForPlate(rows, '', null)).toEqual([]);
    expect(pendingMatchesForPlate(rows, '1234', 1)).toEqual([]);
  });
  it('続けて入れている最中の待ちも出す（別の PC に置き去りのタブから取り戻す）', () => {
    expect(pendingMatchesForPlate([row({ resumedAt: '2026-10-24T11:00:00' })], '1234', null)).toHaveLength(1);
  });
  it('知らせは何も入れていないタブにだけ —— 打ち始めた伝票・下書き・伝票は差し替えない', () => {
    expect(canOfferPendingNotice(tab({ plateNo: '1234' }))).toBe(true);
    expect(canOfferPendingNotice(tab({ plateNo: '1234', items: items({ productName: '鉄' }) }))).toBe(false);
    expect(canOfferPendingNotice(tab({ plateNo: '1234', serverDraftId: 5 }))).toBe(false);
    expect(canOfferPendingNotice(tab({ plateNo: '1234', savedSlipId: 5 }))).toBe(false);
  });
});

describe('「⏸ 待合算 N（昨日以前 M）」', () => {
  it('続けて入れている物は数えず、昨日以前を別に数える（自動では消さない）', () => {
    const rows = [
      row({ id: 1, pendingAt: '2026-10-24T09:00:00' }),
      row({ id: 2, pendingAt: '2026-10-23T17:00:00' }),
      row({ id: 3, pendingAt: '2026-10-24T09:30:00', resumedAt: '2026-10-24T10:00:00' }),
    ];
    expect(pendingCounts(rows, '2026-10-24')).toEqual({ waiting: 2, older: 1 });
  });
});

describe('別の PC へ移った', () => {
  const mine = tab({ serverDraftId: 1, holderToken: 'me' });
  it('サーバーの持ち主の印が違えば移った', () => {
    expect(isMovedAway(mine, [row({ id: 1, holderToken: 'other', holderName: '佐藤' })])?.holderName).toBe('佐藤');
  });
  it('同じ印・待ちでない・印の無い古い行・既に印を付けたタブは移っていない', () => {
    expect(isMovedAway(mine, [row({ id: 1, holderToken: 'me' })])).toBeNull();
    expect(isMovedAway(mine, [row({ id: 1, holderToken: 'other', pendingRound: null as unknown as number })])).toBeNull();
    expect(isMovedAway(mine, [row({ id: 1 })])).toBeNull();
    expect(isMovedAway({ ...mine, draftMoved: {} }, [row({ id: 1, holderToken: 'other' })])).toBeNull();
  });
});

describe('一覧から消えた待ち（A 審査 #1088 ②）', () => {
  it('待ちにした・続けて入れているタブだけが対象（伝票・移った・控えだけのタブは対象外）', () => {
    expect(isWaitTab(tab({ serverDraftId: 1, pendingWait: { round: 2, at: 'x' } }))).toBe(true);
    expect(isWaitTab(tab({ serverDraftId: 1, weighRound: 2 }))).toBe(true);
    expect(isWaitTab(tab({ serverDraftId: 1 }))).toBe(false);
    expect(isWaitTab(tab({ weighRound: 2 }))).toBe(false);
    expect(isWaitTab(tab({ serverDraftId: 1, weighRound: 2, savedSlipId: 9 }))).toBe(false);
    expect(isWaitTab(tab({ serverDraftId: 1, weighRound: 2, draftMoved: {} }))).toBe(false);
  });
  it('一覧に自分の行が無いときだけ問い合わせる', () => {
    const t = tab({ serverDraftId: 1, weighRound: 2 });
    expect(isWaitMissing(t, [row({ id: 2 })])).toBe(true);
    expect(isWaitMissing(t, [row({ id: 1 })])).toBe(false);
  });
});

describe('サーバーへ送る本文', () => {
  it('車牌詳細と持ち主の印を載せ、金額は画面の合計のまま（計算しない）', () => {
    const body = buildDraftBody(tab({
      plateNo: '1234', pendingPlateRegion: '湘南', pendingPlateClass: '432', pendingPlateKana: 'せ',
      holderToken: 'tok', totalAmount: 40470, items: items({ productName: '鉄', grossWeight: '1' }),
    }), 'AUTO');
    expect(body).toMatchObject({ kind: 'AUTO', plateNo: '1234', plateDetail: '湘南 432 せ', holderToken: 'tok', totalAmount: 40470, itemCount: 1 });
  });
  it('時刻の見せ方', () => {
    expect(hhmm('2026-10-24T09:05:33')).toBe('09:05');
    expect(monthDay('2026-10-04T09:05:33')).toBe('10/4');
  });
});
