import { describe, expect, it } from 'vitest';
import {
  splitChainHolds, splitSameNext,
  counterSplitPage, nextSplitMember, parseSplitTurn, splitBandStatus, splitDetachTargets, splitForceSteps, splitPrintCount, splitPrintPlan,
  splitRetryNeedsCancel, splitReturnTargets, splitHandoffReady, splitTurnOf, splitWaitExpired, SPLIT_NEXT_TIMEOUT_MS,
  type SplitPrintPlan,
  counterDisplayHeld, displayDetailsRev, splitBandSelfFirst, splitConfirmFailureStays, splitSignedReady, splitMineStillSeen, splitDetailsAwaitsPc, splitResignOf, splitSameBand, splitSameTarget,
} from './slipSplitTurn';

const group = { originId: 'a', slips: 2, members: [{ tabId: 'a', no: 1 }, { tabId: 'b', no: 2 }] };
const three = { originId: 'a', slips: 3, members: [...group.members, { tabId: 'c', no: 3 }] };

describe('splitTurnOf（iPad の「N 人目 ／ M 人」）', () => {
  it('分けていない伝票・販売・法人の簡易受付には付けない', () => {
    expect(splitTurnOf(null, 'a', new Set(), 'PURCHASE')).toBeNull();
    expect(splitTurnOf(group, 'a', new Set(), 'SALE')).toBeNull();
    expect(splitTurnOf(group, 'a', new Set(), 'PURCHASE', true)).toBeNull();
  });
  it('N は署名を終えた他の人の数＋1（第 2 のタブから先に渡しても 1 人目）', () => {
    expect(splitTurnOf(group, 'a', new Set(), 'PURCHASE')).toEqual({ no: 1, of: 2 });
    expect(splitTurnOf(group, 'b', new Set(), 'PURCHASE')).toEqual({ no: 1, of: 2 });
    expect(splitTurnOf(group, 'b', new Set(['a']), 'PURCHASE')).toEqual({ no: 2, of: 2 });
  });
  it('自分の署名では数が増えない（署名後に明細を送り直しても 1 人目のまま）', () => {
    expect(splitTurnOf(group, 'a', new Set(['a']), 'PURCHASE')).toEqual({ no: 1, of: 2 });
  });
});

describe('nextSplitMember', () => {
  it('署名していない次の人。全員済みなら null', () => {
    expect(nextSplitMember(three, 'a', new Set(['a']))).toBe('b');
    expect(nextSplitMember(three, 'b', new Set(['b']))).toBe('a');
    expect(nextSplitMember(three, 'b', new Set(['a', 'b']))).toBe('c');
    expect(nextSplitMember(group, 'b', new Set(['a', 'b']))).toBeNull();
    expect(nextSplitMember(null, 'a', new Set())).toBeNull();
  });
});

describe('counterSplitPage（iPad のどの頁を割り込ませるか）', () => {
  const base = { step: 'SIGNATURE' as const, mineSeen: false, nextPressed: false };
  it('分けていない受付は何も割り込まない（普通の流れは不変）', () => {
    expect(counterSplitPage({ ...base, turn: null })).toBeNull();
    expect(counterSplitPage({ ...base, turn: null, step: 'DETAILS' })).toBeNull();
  });
  it('署名の前に自分の分を見る。見たら署名へ', () => {
    expect(counterSplitPage({ ...base, turn: { no: 1, of: 2 } })).toBe('mine');
    expect(counterSplitPage({ ...base, turn: { no: 1, of: 2 }, mineSeen: true })).toBeNull();
  });
  it('読み取り・確認の段では割り込まない', () => {
    expect(counterSplitPage({ ...base, turn: { no: 1, of: 2 }, step: 'IDENTITY' })).toBeNull();
    expect(counterSplitPage({ ...base, turn: { no: 1, of: 2 }, step: 'PROFILE' })).toBeNull();
  });
  it('署名した人のうち最後の人だけ明細に残る（裁定 194）', () => {
    expect(counterSplitPage({ ...base, turn: { no: 1, of: 2 }, step: 'DETAILS' })).toBe('next');
    expect(counterSplitPage({ ...base, turn: { no: 2, of: 2 }, step: 'DETAILS', nextPressed: true })).toBeNull();
    expect(counterSplitPage({ ...base, turn: { no: 2, of: 3 }, step: 'DETAILS', nextPressed: true })).toBe('next');
  });
  it('2 人目以降は「次の方 はじめる」を押すまで始めない', () => {
    expect(counterSplitPage({ ...base, turn: { no: 2, of: 2 }, step: 'IDENTITY' })).toBe('next');
    expect(counterSplitPage({ ...base, turn: { no: 2, of: 2 }, step: 'IDENTITY', nextPressed: true })).toBeNull();
    expect(counterSplitPage({ ...base, turn: { no: 2, of: 2 }, step: 'PROFILE' })).toBe('next');
  });
});

describe('parseSplitTurn（客の画面の白名単）', () => {
  it('正しい形だけ通す', () => {
    expect(parseSplitTurn({ no: 1, of: 2 })).toEqual({ no: 1, of: 2 });
    for (const bad of [null, 'x', {}, { no: 0, of: 2 }, { no: 3, of: 2 }, { no: 1, of: 1 }, { no: 1.5, of: 2 }, { no: '1', of: 2 }]) {
      expect(parseSplitTurn(bad)).toBeUndefined();
    }
  });
});

describe('splitHandoffReady（PC が次の人へ渡してよいか）', () => {
  const live = { id: 's', status: 'COMPLETED', signedAt: 't', mode: 'PURCHASE', receptionMode: 'STANDARD' };
  it('買取の署名が終わって確認まで済んだときだけ', () => {
    expect(splitHandoffReady(live)).toBe(true);
    expect(splitHandoffReady(null)).toBe(false);
    expect(splitHandoffReady({ ...live, status: 'IN_PROGRESS' })).toBe(false);
    expect(splitHandoffReady({ ...live, signedAt: undefined })).toBe(false);
    expect(splitHandoffReady({ ...live, mode: 'SALE' })).toBe(false);
    expect(splitHandoffReady({ ...live, receptionMode: 'CORPORATE_QUICK' })).toBe(false);
    expect(splitHandoffReady({ ...live, status: 'CANCELLED' })).toBe(false);
  });
});

describe('splitWaitExpired（次の方が来ないまま 3 分）', () => {
  it('進みが無いまま 3 分で true。進んだら数え直す', () => {
    let seen = null as { key: string; since: number } | null;
    const at = (key: string, now: number) => {
      const r = splitWaitExpired(seen, key, now);
      seen = r.seen;
      return r.expired;
    };
    expect(at('s|IDENTITY|', 0)).toBe(false);
    expect(at('s|IDENTITY|', SPLIT_NEXT_TIMEOUT_MS - 1)).toBe(false);
    expect(at('s|IDENTITY|', SPLIT_NEXT_TIMEOUT_MS)).toBe(true);
    expect(at('s|PROFILE|', SPLIT_NEXT_TIMEOUT_MS + 1)).toBe(false);
  });
});

describe('splitBandStatus（細帯の字の材料）', () => {
  it('署名済み・進行中・これから・時間切れ', () => {
    const live = { step: 'SIGNATURE' as const, status: 'IN_PROGRESS' };
    expect(splitBandStatus(group, 'b', new Set(['a']), live, false)).toEqual([
      { no: 1, state: 'signed' }, { no: 2, state: 'signing' },
    ]);
    expect(splitBandStatus(group, 'a', new Set(), null, false)).toEqual([
      { no: 1, state: 'later' }, { no: 2, state: 'later' },
    ]);
    expect(splitBandStatus(group, 'b', new Set(['a']), { step: 'IDENTITY', status: 'PENDING' }, false)[1].state).toBe('waiting');
    expect(splitBandStatus(group, 'b', new Set(['a']), { step: 'IDENTITY', status: 'IN_PROGRESS' }, false)[1].state).toBe('reading');
    expect(splitBandStatus(group, 'b', new Set(['a']), { step: 'PROFILE', status: 'IN_PROGRESS', intakeId: 7 }, false)[1].state).toBe('checking');
    // 受付の既定の段は PROFILE。読み取る前を「確認中」と言わない
    expect(splitBandStatus(group, 'b', new Set(['a']), { step: 'PROFILE', status: 'IN_PROGRESS', intakeId: null }, false)[1].state).toBe('reading');
    expect(splitBandStatus(group, 'b', new Set(['a']), { step: 'IDENTITY', status: 'IN_PROGRESS' }, true)[1].state).toBe('timedOut');
    expect(splitBandStatus(group, 'b', new Set(['a']), { step: 'IDENTITY', status: 'CANCELLED' }, false)[1].state).toBe('later');
    expect(splitBandStatus(group, 'b', new Set(['a', 'b']), { step: 'DETAILS', status: 'COMPLETED' }, false)[1].state).toBe('signed');
  });
});

describe('iPad の接線（ソースを読む・11-04 に次の人の受付を署名なしで確定した形）', () => {
  const page = import.meta.glob('../pages/CounterTabletPage.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const src = Object.values(page)[0] ?? '';
  it('段が新しい受付へ揃う前の step で判断しない', () => {
    expect(src.length).toBeGreaterThan(10000);
    expect(src).toContain('const splitStep = pageStateCurrent && (!splitResign || splitResignEnteredFor === splitSeenKey) ? step : null;');
    expect(src).toContain('counterSplitPage({ resign: splitResign?.kind, turn: splitTurn, step: splitStep,');
    expect(src).toMatch(/if \(!session \|\| \(!splitTurn && !splitResign\) \|\| splitStep !== 'DETAILS' \|\| awaitingPc \|\| awaitingPcRef\.current \|\| busy\) return;/);
  });
  it('揃う前（step=null）は、1 人目は普通の頁・2 人目以降は「次の方」', () => {
    expect(counterSplitPage({ turn: { no: 1, of: 2 }, step: null, mineSeen: false, nextPressed: false })).toBeNull();
    expect(counterSplitPage({ turn: { no: 2, of: 2 }, step: null, mineSeen: false, nextPressed: false })).toBe('next');
    expect(counterSplitPage({ turn: { no: 2, of: 2 }, step: null, mineSeen: false, nextPressed: true })).toBeNull();
  });
});

describe('次の方が始めないまま受付が期限切れ（実測: サーバは PC の 3 分より先に閉じる）', () => {
  const group = { originId: 'a', slips: 2, members: [{ tabId: 'a', no: 1 }, { tabId: 'b', no: 2 }] };
  it('🔴 期限切れの受付は「これから」でなく時間切れ（もう一度渡すの出口が消えない）', () => {
    expect(splitBandStatus(group, 'b', new Set(['a']), { status: 'EXPIRED', step: 'PROFILE' }, false).map(r => r.state)).toEqual(['signed', 'timedOut']);
  });
  it('🔴 受付がタブから消えた後（live なし）も時間切れのまま', () => {
    expect(splitBandStatus(group, 'b', new Set(['a']), null, true).map(r => r.state)).toEqual(['signed', 'timedOut']);
  });
  it('他の人の枚は「これから」のまま', () => {
    expect(splitBandStatus(group, 'a', new Set(), { status: 'EXPIRED' }, false).map(r => r.state)).toEqual(['timedOut', 'later']);
  });
  it('🔴 終わった受付は取り消さずに渡し直す', () => {
    expect(splitRetryNeedsCancel('EXPIRED')).toBe(false);
    expect(splitRetryNeedsCancel('CANCELLED')).toBe(false);
    expect(splitRetryNeedsCancel('PENDING')).toBe(true);
  });
});

describe('splitPrintPlan（全員が署名してから一緒に印刷・裁定 194）', () => {
  const tabs = (a: object, b: object, c?: object) => [
    { id: 'a', slipType: 'PURCHASE', ...a }, { id: 'b', slipType: 'PURCHASE', ...b },
    ...(c ? [{ id: 'c', slipType: 'PURCHASE', ...c }] : []),
  ];
  const signed = { splitSignedSession: 's' };
  const printed = { slipStatus: 'PRINTED' };

  it('分けていない・誰も署名していない（iPad を使っていない）・販売は止めない', () => {
    expect(splitPrintPlan(null, tabs({}, {}), 'a').kind).toBe('none');
    expect(splitPrintPlan(group, tabs({}, {}), 'a').kind).toBe('none');
    expect(splitPrintPlan(group, tabs({ ...signed, slipType: 'SALE' }, {}), 'a').kind).toBe('none');
  });
  it('1 人目だけ署名: どちらのタブで押しても札を出し、待っている人と刷れる人を分ける', () => {
    for (const self of ['a', 'b']) {
      const plan = splitPrintPlan(group, tabs(signed, {}), self);
      expect(plan).toMatchObject({ kind: 'wait', waiting: [{ tabId: 'b', no: 2 }], ready: [{ tabId: 'a', no: 1 }] });
    }
  });
  it('3 人で 1 人だけ署名: 残り 2 人とも待ち', () => {
    const plan = splitPrintPlan(three, tabs(signed, {}, {}), 'a');
    expect(plan.kind === 'wait' && plan.waiting.map(m => m.no)).toEqual([2, 3]);
  });
  it('全員署名: 枚の順に全部刷る（最後の人のタブで押しても 1 枚目から）', () => {
    expect(splitPrintPlan(group, tabs(signed, signed), 'b')).toMatchObject({ kind: 'all', ready: [{ tabId: 'a' }, { tabId: 'b' }] });
  });
  it('1 枚目が印刷済みで残りが押したタブだけなら普通に刷る', () => {
    expect(splitPrintPlan(group, tabs({ ...signed, ...printed }, signed), 'b').kind).toBe('none');
  });
  it('刷れる人が居ない（署名した人はもう印刷済み）なら止めない（待っても何も進まない）', () => {
    expect(splitPrintPlan(group, tabs({ ...signed, ...printed }, {}), 'b').kind).toBe('none');
  });
  it('印刷済みのタブ（再印刷）は止めない', () => {
    expect(splitPrintPlan(group, tabs(printed, {}), 'a').kind).toBe('none');
  });
});

describe('splitChainHolds（連打の間はチェックを戻さない）', () => {
  it('先頭の枚だけ保つ・組の外は普通に戻す', () => {
    expect(splitChainHolds([{ tabId: 'a' }, { tabId: 'b' }], 'a')).toBe(true);
    expect(splitChainHolds([{ tabId: 'b' }], 'a')).toBe(false);
    expect(splitChainHolds([], 'a')).toBe(false);
  });
});

describe('splitPrintCount（釦の「N 枚を印刷」）', () => {
  it('全員署名で 2 枚以上残っているときだけ N。札が出る間・1 枚だけは普通の字', () => {
    expect(splitPrintCount({ kind: 'all', ready: [{ tabId: 'a', no: 1 }, { tabId: 'b', no: 2 }] })).toBe(2);
    expect(splitPrintCount({ kind: 'all', ready: [{ tabId: 'b', no: 2 }] })).toBeNull();
    expect(splitPrintCount({ kind: 'wait', waiting: [{ tabId: 'b', no: 2 }], ready: [{ tabId: 'a', no: 1 }] })).toBeNull();
    expect(splitPrintCount({ kind: 'none' })).toBeNull();
  });
});

describe('札の 3 つの出口', () => {
  const wait: Extract<SplitPrintPlan, { kind: 'wait' }> = { kind: 'wait', waiting: [{ tabId: 'b', no: 2 }], ready: [{ tabId: 'a', no: 1 }] };
  it('強制印刷: 枚の順に全部。署名していない人だけ強制', () => {
    expect(splitForceSteps(wait)).toEqual([{ tabId: 'a', forced: false }, { tabId: 'b', forced: true }]);
    expect(splitForceSteps({ kind: 'wait', waiting: [{ tabId: 'a', no: 1 }], ready: [{ tabId: 'b', no: 2 }] }))
      .toEqual([{ tabId: 'a', forced: true }, { tabId: 'b', forced: false }]);
  });
  it('切り離す: 待っている枚を外す。元のタブが待っているなら署名済みの枚の方を外す（元のタブは外せない）', () => {
    expect(splitDetachTargets(group, wait)).toEqual(['b']);
    expect(splitDetachTargets(three, { kind: 'wait', waiting: [{ tabId: 'a', no: 1 }, { tabId: 'c', no: 3 }], ready: [{ tabId: 'b', no: 2 }] }))
      .toEqual(['b', 'c']);
  });
  it('元へ戻す: 元のタブが待っているときは戻す先が署名していないので出さない', () => {
    expect(splitReturnTargets(group, wait)).toEqual(['b']);
    expect(splitReturnTargets(group, { kind: 'wait', waiting: [{ tabId: 'a', no: 1 }], ready: [{ tabId: 'b', no: 2 }] })).toEqual([]);
  });
});

describe('会社クイック＋個人（裁定 194 ⑦・A 審 #1320 F2）', () => {
  const group = { originId: 'A', slips: 2, members: [{ tabId: 'A', no: 1 }, { tabId: 'B', no: 2 }] };
  const quickSigned = { status: 'IN_PROGRESS', signedAt: '2026-11-05T10:00:00', mode: 'PURCHASE', receptionMode: 'CORPORATE_QUICK' };
  it('🔴 クイックの署名も「署名した人」に数える。自動の接力はしない', () => {
    expect(splitSignedReady(quickSigned)).toBe(true);
    expect(splitHandoffReady({ ...quickSigned, status: 'COMPLETED' })).toBe(false);
    expect(splitSignedReady({ ...quickSigned, signedAt: null })).toBe(false);
    expect(splitSignedReady({ ...quickSigned, status: 'CANCELLED' })).toBe(false);
    expect(splitSignedReady({ ...quickSigned, status: 'EXPIRED' })).toBe(false);
    expect(splitSignedReady({ status: 'IN_PROGRESS', signedAt: 'x', mode: 'PURCHASE', receptionMode: 'STANDARD' })).toBe(false);
    expect(splitSignedReady({ status: 'COMPLETED', signedAt: 'x', mode: 'PURCHASE', receptionMode: 'STANDARD' })).toBe(true);
    expect(splitSignedReady({ status: 'COMPLETED', signedAt: 'x', mode: 'SALE' })).toBe(false);
  });
  it('🔴 会社クイックが先: 個人は最後の人（「次の方」を出さず、会社へ受付を作り直さない）', () => {
    const signed = new Set(['A']);
    expect(splitTurnOf(group, 'B', signed, 'PURCHASE')).toEqual({ no: 2, of: 2 });
    expect(nextSplitMember(group, 'B', new Set(['A', 'B']))).toBeNull();
    expect(counterSplitPage({ turn: { no: 2, of: 2 }, step: 'DETAILS', mineSeen: true, nextPressed: true })).toBeNull();
  });
  it('個人が先: 会社の枚へ渡す（押してクイックへ替えられる）。会社が署名したら全員済み', () => {
    expect(splitTurnOf(group, 'B', new Set(), 'PURCHASE')).toEqual({ no: 1, of: 2 });
    expect(nextSplitMember(group, 'B', new Set(['B']))).toBe('A');
    expect(splitTurnOf(group, 'A', new Set(['B']), 'PURCHASE', true)).toBeNull();
    expect(nextSplitMember(group, 'A', new Set(['A', 'B']))).toBeNull();
  });
  it('🔴 接線: 印はクイックも含め、接力はクイックを含めない', () => {
    const forms = import.meta.glob('../components/SlipForm.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const src = Object.values(forms)[0] ?? '';
    expect(src).toContain('const splitLiveCurrent = withoutVoidedSignature(splitLive);');
    expect(src).toContain('const splitSignedId = splitGrouped && splitSignedReady(splitLiveCurrent)');
    expect(src).toContain('store.setSplitRelay(tabId, { splitSignedSession: splitSignedId })');
    expect(src).toContain('const splitDone = splitGrouped && splitHandoffReady(splitLiveCurrent);');
    expect(src).toContain('if (!splitDoneId || !splitOwnerActive) return;');
  });
});

describe('細帯の並び（A 審 #1320 F3）', () => {
  it('開いている枚の人を先に出す', () => {
    const rows = [{ no: 1 }, { no: 2 }, { no: 3 }];
    expect(splitBandSelfFirst(rows, 2).map(r => r.no)).toEqual([2, 1, 3]);
    expect(splitBandSelfFirst(rows, undefined).map(r => r.no)).toEqual([1, 2, 3]);
  });
});

describe('客が見た明細と違うまま署名させない（A 審 #1320）', () => {
  it('🔴 拆単の署名の頁は明細を預からない', () => {
    expect(counterDisplayHeld('SIGNATURE', null, true)).toBe(false);
    expect(counterDisplayHeld('SIGNATURE', null, false)).toBe(true);
  });
  it('🔴 見た版と違えば「自分の分」をもう一度見せる', () => {
    const seen = { id: 's', rev: 'A' };
    expect(splitMineStillSeen(seen, 's', 'A')).toBe(true);
    expect(splitMineStillSeen(seen, 's', 'B')).toBe(false);
    expect(splitMineStillSeen(seen, 'other', 'A')).toBe(false);
    expect(splitMineStillSeen(null, 's', 'A')).toBe(false);
  });
  it('🔴 確定を断られた人は「次の方」へ送らず、明細で見直す', () => {
    const turn = { no: 1, of: 2 };
    expect(counterSplitPage({ turn, step: 'DETAILS', mineSeen: true, nextPressed: false })).toBe('next');
    expect(counterSplitPage({ turn, step: 'DETAILS', mineSeen: true, nextPressed: false, recheck: true })).toBeNull();
  });
  it('🔴 見直しの面でも送れないときは客を止めたままにしない（更に変わった時だけ留まる）', () => {
    expect(splitConfirmFailureStays(false, '通信エラー')).toBe(true);
    expect(splitConfirmFailureStays(true, '明細が更新されています。新しい明細を見て確認してください')).toBe(true);
    expect(splitConfirmFailureStays(true, '通信エラー')).toBe(false);
  });
  it('displayDetailsRev: 読めなければ undefined（作らない）', () => {
    expect(displayDetailsRev('{"detailsRev":"r1"}')).toBe('r1');
    expect(displayDetailsRev('{"detailsRev":3}')).toBeUndefined();
    expect(displayDetailsRev('{壊れ')).toBeUndefined();
    expect(displayDetailsRev(null)).toBeUndefined();
  });
  it('🔴 接線: 拆単の受付は開いているタブでなくても明細を自動で送る（送らないと客の見る金額が古いまま・A 審 M35）', () => {
    const forms = import.meta.glob('../components/SlipForm.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const form = forms['../components/SlipForm.tsx'];
    expect(form).toMatch(/saleAutoPushDelay\(\{\s*slipType: tab\?\.slipType,\s*splitReceipt,/);
    expect(form).toContain('!(isActive || splitReceipt)');
  });
  it('🔴 接線: 開き直した受付は新しい明細が届くまで押させず、PC は必ず送り直す（Codex #1323）', () => {
    const pages = import.meta.glob('../pages/CounterTabletPage.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const forms = import.meta.glob('../components/SlipForm.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const faces = import.meta.glob('../components/counter/CounterSplitFaces.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(pages['../pages/CounterTabletPage.tsx']).toContain('const splitHandbackReady = displayDetailsRev(session?.displayJson) !== undefined;');
    expect(pages['../pages/CounterTabletPage.tsx']).toContain('<CounterSplitHandBackFace ready={splitHandbackReady}');
    expect(faces['../components/counter/CounterSplitFaces.tsx']).toContain('disabled={!ready} testId="counter-split-resign-go"');
    expect(forms['../components/SlipForm.tsx']).toContain('if (saleAutoPushLive?.splitResign && resignRevRef.current && !liveDetailsRev && !saleAutoPushLive.details?.withdrawnRev) saleAutoPushAttemptRef.current = null;');
    expect(forms['../components/SlipForm.tsx']).toContain('const splitChildRead = !!splitLive?.intakeId;');
  });
  it('🔴 接線: 確定は見た版を添え、断られたら受付を閉じない', () => {
    const page = import.meta.glob('../pages/CounterTabletPage.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const src = Object.values(page)[0] ?? '';
    expect(src.length).toBeGreaterThan(10000);
    expect(src).toContain('[choiceVersion || undefined, seenDetailsRev] as const');
    expect(src).toContain('if (!sent && (splitTurn || splitResign) && splitConfirmFailureStays(splitRecheckFor === splitSeenKey, failure)) { setSplitRecheckFor(splitSeenKey); return; }');
    expect(src).toContain('if (splitMineSeenFor?.id !== splitSeenKey) { setSplitRecheckFor(splitSeenKey);');
    expect(src).toContain('counterDisplayHeld(step, splitPage, splitTurn != null || splitResign != null)');
  });
});

describe('counterDisplayHeld（筆の下で明細を当てない・Codex #1320 P1）', () => {
  it('書いている間だけ預かる', () => {
    expect(counterDisplayHeld('SIGNATURE', null)).toBe(true);
  });
  it('🔴 自分の分を見ている頁は段が SIGNATURE でも当てる（空のままだと署名へ進めない・古い金額を確認してしまう）', () => {
    expect(counterDisplayHeld('SIGNATURE', 'mine')).toBe(false);
    expect(counterDisplayHeld('SIGNATURE', 'next')).toBe(false);
  });
  it('署名の段でなければ当てる', () => {
    expect(counterDisplayHeld('PROFILE', null)).toBe(false);
    expect(counterDisplayHeld('DETAILS', null)).toBe(false);
  });
});

describe('splitDetailsAwaitsPc（明細の面の「確認済み」・Codex #1320 P2）', () => {
  const turn = { no: 2, of: 2 };
  it('分けていない受付は今まで通り', () => {
    expect(splitDetailsAwaitsPc({ awaitingPc: false, turn: null, autoDone: false })).toBe(false);
    expect(splitDetailsAwaitsPc({ awaitingPc: true, turn: null, autoDone: false })).toBe(true);
  });
  it('自動の確定が済むまでは釦を見せない', () => {
    expect(splitDetailsAwaitsPc({ awaitingPc: false, turn, autoDone: false })).toBe(true);
  });
  it('確定して PC を待っている間は確認済み', () => {
    expect(splitDetailsAwaitsPc({ awaitingPc: true, turn, autoDone: true })).toBe(true);
  });
  it('🔴 係員が明細を直して送り直した（受付が開き直った）: 確定の釦を返す', () => {
    expect(splitDetailsAwaitsPc({ awaitingPc: false, turn, autoDone: true })).toBe(false);
  });
});

describe('開き直した受付（同じ方でした／元へ戻した）', () => {
  const base = { turn: null, step: 'SIGNATURE', mineSeen: false, nextPressed: false };
  it('同じ方: 明細→署名（渡し直しの頁は要らない・本人が前に居る）', () => {
    expect(counterSplitPage({ ...base, resign: 'same' })).toBe('mine');
    expect(counterSplitPage({ ...base, resign: 'same', mineSeen: true })).toBeNull();
  });
  it('元へ戻した: 1 人目へ渡す頁→明細→署名', () => {
    expect(counterSplitPage({ ...base, resign: 'return' })).toBe('handback');
    expect(counterSplitPage({ ...base, resign: 'return', nextPressed: true })).toBe('mine');
    expect(counterSplitPage({ ...base, resign: 'return', nextPressed: true, mineSeen: true })).toBeNull();
    // 開き直すと申告が消え、iPad は確認の頁から始まる（11-05 実測: 渡し直しが出ないまま確認の頁へ飛んだ）
    expect(counterSplitPage({ ...base, resign: 'return', step: 'PROFILE' })).toBe('handback');
    expect(counterSplitPage({ ...base, resign: 'return', step: 'PROFILE', nextPressed: true })).toBeNull();
    expect(counterSplitPage({ ...base, resign: 'same', step: 'PROFILE' })).toBeNull();
    expect(counterSplitPage({ ...base, resign: 'return', step: null })).toBeNull();
  });
  it('署名した後は開き直しの頁を出さない', () => {
    expect(counterSplitPage({ ...base, resign: 'same', step: 'DETAILS' })).toBeNull();
  });
  it('🔴 署名の後に分けて署名し直した人: 後の人が居れば「次の方」（裁定 146⑤・194②。11-06 実測: 「完了しました」が先に出た）', () => {
    const first = { ...base, resign: 'return' as const, turn: { no: 1, of: 2 }, step: 'DETAILS', nextPressed: true, mineSeen: true };
    expect(counterSplitPage(first)).toBe('next');
    // 同じ方でまとめても、3 人目が残っていれば次の方へ
    expect(counterSplitPage({ ...first, resign: 'same', turn: { no: 1, of: 3 } })).toBe('next');
    // 最後の人は PC の記入まで明細に残る。見直しの面も同じ（普通の受付と同じ規則）
    expect(counterSplitPage({ ...first, turn: { no: 2, of: 2 } })).toBeNull();
    expect(counterSplitPage({ ...first, recheck: true })).toBeNull();
    // 元へ戻して 1 枚になった受付（PC が順番を送らない）
    expect(counterSplitPage({ ...first, turn: null })).toBeNull();
    // 署名の前は今までどおり明細の頁
    expect(counterSplitPage({ ...first, step: 'SIGNATURE', mineSeen: false })).toBe('mine');
  });
  it('預からない: 渡す頁・明細の頁は PC の明細を当てる', () => {
    expect(counterDisplayHeld('SIGNATURE', 'handback')).toBe(false);
  });
  it('splitResignOf: 知らない値は無視・開き直すたびに key が変わる', () => {
    expect(splitResignOf('{"splitResign":"x"}')).toBeNull();
    expect(splitResignOf('壊れた')).toBeNull();
    const a = splitResignOf('{"splitResign":"same","signatureRevision":{"voidedAt":"t1"}}');
    const b = splitResignOf('{"splitResign":"same","signatureRevision":{"voidedAt":"t2"}}');
    expect(a?.kind).toBe('same');
    expect(a?.key).not.toBe(b?.key);
  });
  it('確定の釦は開き直した便でも出さない（署名の後は自動）', () => {
    expect(splitDetailsAwaitsPc({ awaitingPc: false, turn: null, resign: true, autoDone: false })).toBe(true);
    expect(splitDetailsAwaitsPc({ awaitingPc: false, turn: null, resign: true, autoDone: true })).toBe(false);
    expect(splitDetailsAwaitsPc({ awaitingPc: false, turn: null, autoDone: false })).toBe(false);
  });
});

describe('SlipForm の接線（ソースを読む・11-05 実測で開単が白くなった形）', () => {
  const form = import.meta.glob('../components/SlipForm.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const src = Object.values(form)[0] ?? '';
  it('splitSameTarget は毎回新しい対象を返すので、選択器では素の値まで絞る（対象のままだと無限描画）', () => {
    expect(src.length).toBeGreaterThan(10000);
    const uses = src.split('\n').filter(l => l.includes('useSlipTabStore(') && l.includes('splitSameTarget('));
    expect(uses.length).toBe(1);
    expect(uses[0]).toMatch(/splitSameTarget\(s\.tabs, tabId\)\?\.firstSessionId \?\? null\)/);
  });
});

describe('splitSameTarget（同じ方か比べる相手）', () => {
  const origin = { id: 'a', splitGen: 'g', splitSignedSession: 's1', slipType: 'PURCHASE' };
  const child = { id: 'b', slipType: 'PURCHASE', splitOrigin: { tabId: 'a', part: 1, gen: 'g', party: 'OTHER_PERSONAL' } };
  it('別の方の枚で 1 人目が署名済みなら比べる', () => {
    expect(splitSameTarget([origin, child], 'b')).toEqual({ originId: 'a', firstSessionId: 's1' });
  });
  it('🔴 販売の枚は比べない（買取だけ・裁定 194）', () => {
    expect(splitSameTarget([origin, { ...child, slipType: 'SALE' }], 'b')).toBeNull();
  });
  it('元のタブ自身は比べない', () => {
    expect(splitSameTarget([origin, child], 'a')).toBeNull();
  });
  it('1 人目が署名前なら比べない', () => {
    expect(splitSameTarget([{ ...origin, splitSignedSession: undefined }, child], 'b')).toBeNull();
  });
  it('会社の名義は比べない（⑦）', () => {
    expect(splitSameTarget([origin, { ...child, splitOrigin: { ...child.splitOrigin, party: 'OTHER_CORPORATE' } }], 'b')).toBeNull();
  });
  it('客が「別の方」と言った後は比べない（⑨）', () => {
    expect(splitSameTarget([{ ...origin, splitSame: { denied: true } }, child], 'b')).toBeNull();
  });
  it('印刷した枚は比べない', () => {
    expect(splitSameTarget([{ ...origin, slipStatus: 'PRINTED' }, child], 'b')).toBeNull();
  });
  it('この人が署名済みなら比べない', () => {
    expect(splitSameTarget([origin, { ...child, splitSignedSession: 's2' }], 'b')).toBeNull();
  });
  it('splitSameBand: 分けを消したら出さない・「別の方」を優先', () => {
    expect(splitSameBand({ splitSame: { payAligned: false } })).toBeNull();
    expect(splitSameBand({ split: {}, splitSame: { payAligned: false } })).toBe('same');
    expect(splitSameBand({ split: {}, splitSame: { payAligned: true } })).toBe('sameAligned');
    expect(splitSameBand({ split: {}, splitSame: { payAligned: true, denied: true } })).toBe('denied');
  });
});

describe('同じ方でしたの判断（別の 2 人を 1 枚に併せない）', () => {
  it('🔴 併せるのは読み終わって同じと答えたときだけ', () => {
    expect(splitSameNext({ ready: true, same: true }, 1, 5)).toBe('merge');
    expect(splitSameNext({ ready: true, same: false }, 1, 5)).toBe('stop');
  });
  it('🔴 読み取り中は同じと答えていても併せない', () => {
    expect(splitSameNext({ ready: false, same: true }, 1, 5)).toBe('retry');
  });
  it('🔴 通信の失敗を同じ方と見なさない（聞き直し、回数が尽きたら別の方のまま）', () => {
    expect(splitSameNext(null, 1, 5)).toBe('retry');
    expect(splitSameNext(null, 5, 5)).toBe('stop');
    expect(splitSameNext({ ready: false, same: false }, 5, 5)).toBe('stop');
  });
  it('🔴 SlipForm は判断をこの関数に任せ、通信の失敗を null で渡す', () => {
    const forms = import.meta.glob('../components/SlipForm.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const src = Object.values(forms)[0] ?? '';
    expect(src).toContain('getSplitSamePerson(splitSameFirst, splitChildId).catch(() => null)');
    expect(src).toContain('const next = splitSameNext(read, ++tries, SPLIT_SAME_MAX_TRIES);');
    expect(src).toContain("if (next !== 'merge') return;");
    expect(src).not.toContain('read.same');
  });
});

describe('元へ戻した受付を開き直した iPad（11-05 実測・再読込）', () => {
  it('🔴 もう署名を終えた人（明細・完了）へ渡し直しを出し直さない', () => {
    for (const step of ['DETAILS', 'DONE']) {
      expect(counterSplitPage({ resign: 'return', turn: null, step, mineSeen: false, nextPressed: false })).toBeNull();
    }
  });
  it('署名の前の段では渡し直しを出す', () => {
    for (const step of ['IDENTITY', 'PROFILE', 'SIGNATURE']) {
      expect(counterSplitPage({ resign: 'return', turn: null, step, mineSeen: false, nextPressed: false })).toBe('handback');
    }
  });
});
