import { describe, expect, it } from 'vitest';
import { autoCloseOverdue, autoCloseSecondsLeft, nextAutoCloseDeadline, awaitPollDelayMs, endedAction, endedUxEvent, idleStateWhileServing, ignoreClearedSession, nextIdleMs, reopenedForReconfirm, shouldClearForIdle } from './counterAwaitPc';

/**
 * 客が明細を確認した後、iPad は明細を出したまま PC を待つ（Q-17・大王 2026-09-26・草稿 E）。
 * 後端の答え（/counter-agent/session の ended）を見て、居続ける／ありがとう／次の客へ譲る／従来どおり終える を決める。
 */
describe('受付の行方への応じ方', () => {
  it('🔴 待っている間に「まだ PC 待ち」なら居続ける（明細を出したまま）', () => {
    expect(endedAction('AWAITING_PC', true)).toBe('STAY');
  });
  it('🔴 待っている間に「戻ってよい」なら ありがとう → 待機', () => {
    expect(endedAction('COMPLETED', true)).toBe('THANKS');
  });
  it('🔴 次のお客様が来たら、ありがとうを出さずにすぐ譲る', () => {
    expect(endedAction('COMPLETED_NEXT', true)).toBe('YIELD');
  });
  it('終わっていなければ何もしない', () => {
    expect(endedAction(null, false)).toBe('STAY');
    expect(endedAction(undefined, true)).toBe('STAY');
  });
  it('陽性対照: 待っていない便の取消・中断などは従来どおり終える', () => {
    expect(endedAction('CANCELLED', false)).toBe('END');
    expect(endedAction('SUSPENDED', false)).toBe('END');
    expect(endedAction('COMPLETED', false)).toBe('END');
  });
  it('待っている間に取消されたら従来どおり終える', () => {
    expect(endedAction('CANCELLED', true)).toBe('END');
  });
});

describe('待っている間の問い合わせ間隔', () => {
  it('🔴 待っている間は 2 秒おき（PC の記入は受付の版を動かさないので長ポーリングでは起きない）', () => {
    expect(awaitPollDelayMs(true)).toBe(2000);
  });
  it('待っていなければ従来の決め方に任せる', () => {
    expect(awaitPollDelayMs(false)).toBeNull();
  });
});

describe('客が離れた覆い', () => {
  it('🔴 PC を待っている間は覆わない（明細を見せ続ける）', () => {
    expect(idleStateWhileServing(10 * 60 * 1000, true)).toBe('active');
  });
  it('陽性対照: 待っていなければ従来どおり 3 分で覆う', () => {
    expect(idleStateWhileServing(3 * 60 * 1000, false)).toBe('veiled');
  });
});

import pageSource from '../pages/CounterTabletPage.tsx?raw';

describe('接線: iPad の頁が PC 待ちを実際に使っている', () => {
  it('母数: 頁の源が読めている', () => {
    expect(pageSource.length).toBeGreaterThan(10_000);
  });
  it('🔴 確認を送れたら待つ（送れなかったら従来どおり帰す）', () => {
    // 送れた枝の先頭で待つ（飲み物の大枠 2026-10-26 で枝が塊になった）
    expect(pageSource).toMatch(/if \(sent\) \{?\s*setAwaitingPc\(true\);/);
    expect(pageSource).toMatch(/\} else if \(!quick\) finish\(\);/);
  });
  it('🔴 受付の行方は endedAction で決める・待つ間は版を名乗らず 2 秒おき', () => {
    expect(pageSource).toContain('endedAction(ended, awaitingPcRef.current)');
    expect(pageSource).toContain('if (awaitingPcRef.current) version = null;');
    expect(pageSource).toContain('awaitPollDelayMs(awaitingPcRef.current)');
  });
  it('🔴 明細の面へ渡し、覆いも止める', () => {
    expect(pageSource).toContain('awaitingPc={splitDetailsAwaitsPc({ awaitingPc, turn: splitTurn, resign: splitResign != null, autoDone: splitAutoDoneFor === session?.id })}');
    expect(pageSource).toContain('idleStateWhileServing(idleMs, awaitingPc)');
  });
});

describe('reopenedForReconfirm（明細を直して送り直されたら、確認の釦を戻す・大王 2026-09-27）', () => {
  const base = { awaitingPc: true, sessionId: 's1', freshId: 's1', freshDisplayJson: '{"rev":"B"}', confirmedDisplayJson: '{"rev":"A"}' };

  it('確認した後に同じ受付が新しい明細で戻ってきたら、開き直す', () => {
    expect(reopenedForReconfirm(base)).toBe(true);
  });

  it('🔴 確認する前に出ていた問い合わせの答え（同じ明細）では開き直さない（確認済みを青へ戻さない）', () => {
    expect(reopenedForReconfirm({ ...base, freshDisplayJson: '{"rev":"A"}' })).toBe(false);
  });

  it('待っていない・別の受付・受付が無い なら開き直さない', () => {
    expect(reopenedForReconfirm({ ...base, awaitingPc: false })).toBe(false);
    expect(reopenedForReconfirm({ ...base, freshId: 's2' })).toBe(false);
    expect(reopenedForReconfirm({ ...base, freshId: null })).toBe(false);
  });

  it('🔴 5 万円未満で支払方法だけ変えて送り直したら開き直さない（印紙の行が出入りしない・飲み物の文だけ変わる）', () => {
    const cash = '{"rev":"A","total":"¥10,000","paymentMethod":"CASH"}';
    const transfer = '{"rev":"A","total":"¥10,000","paymentMethod":"TRANSFER"}';
    expect(reopenedForReconfirm({ ...base, confirmedDisplayJson: cash, freshDisplayJson: transfer })).toBe(false);
    expect(reopenedForReconfirm({ ...base, confirmedDisplayJson: '{"rev":"A"}', freshDisplayJson: transfer.replace('"total":"¥10,000",', '') })).toBe(false);
    // 🔴 明細の行だけ変わった（合計・版は同じ）なら、支払方法を外して比べても開き直す（外すのは paymentMethod だけ）
    const rowsA = '{"rev":"A","items":[{"name":"上銅","amount":"¥10,000"}],"total":"¥10,000","paymentMethod":"CASH"}';
    const rowsB = '{"rev":"A","items":[{"name":"真鍮","amount":"¥10,000"}],"total":"¥10,000","paymentMethod":"CASH"}';
    expect(reopenedForReconfirm({ ...base, confirmedDisplayJson: rowsA, freshDisplayJson: rowsB })).toBe(true);
    expect(reopenedForReconfirm({ ...base, confirmedDisplayJson: rowsA, freshDisplayJson: rowsB.replace('"CASH"', '"TRANSFER"') })).toBe(true);
    // 陽性対照: 金額が変われば支払方法が一緒に変わっても開き直す
    expect(reopenedForReconfirm({ ...base, confirmedDisplayJson: cash, freshDisplayJson: transfer.replace('10,000', '12,000') })).toBe(true);
  });

  it('🔴 5 万円以上で現金↔振込を切り替えたら開き直す（客に見せる印紙の行＝実際のお支払額が変わる・裁定 72・PC の版も変わる）', () => {
    const cash = '{"rev":"A","total":"¥80,000","stampDuty":"¥200","actualPayment":"¥79,800","paymentMethod":"CASH"}';
    const transfer = '{"rev":"B","total":"¥80,000","paymentMethod":"TRANSFER"}';
    expect(reopenedForReconfirm({ ...base, confirmedDisplayJson: cash, freshDisplayJson: transfer })).toBe(true);
    expect(reopenedForReconfirm({ ...base, confirmedDisplayJson: transfer, freshDisplayJson: cash })).toBe(true);
    // 版が同じでも印紙の行が違えば開き直す（版だけに頼らない）
    expect(reopenedForReconfirm({ ...base, confirmedDisplayJson: cash, freshDisplayJson: transfer.replace('"rev":"B"', '"rev":"A"') })).toBe(true);
  });

  it('🔴 履歴の車の印だけ変わっても開き直さない（裁定 223・明細ではない。後端も確認を保つ）', () => {
    const plain = '{"rev":"A","total":"¥10,000"}';
    const marked = '{"rev":"A","total":"¥10,000","historyCar":{"customerId":77,"plateNo":"45"}}';
    expect(reopenedForReconfirm({ ...base, confirmedDisplayJson: plain, freshDisplayJson: marked })).toBe(false);
    expect(reopenedForReconfirm({ ...base, confirmedDisplayJson: marked, freshDisplayJson: plain })).toBe(false);
    // 陽性対照: 印と一緒に金額が変われば開き直す
    expect(reopenedForReconfirm({ ...base, confirmedDisplayJson: plain, freshDisplayJson: marked.replace('10,000', '12,000') })).toBe(true);
  });
});

describe('③ 10 分の無操作で待機へ（裁定 181）', () => {
  it('スロットが画面に在る間は数えない（0 へ戻す）', () => {
    expect(nextIdleMs(9 * 60_000, false)).toBe(9 * 60_000 + 1_000);
    expect(nextIdleMs(9 * 60_000, true)).toBe(0);
  });
  it('接客中・discarded・受付ありのときだけ片付ける', () => {
    expect(shouldClearForIdle({ serving: true, idleState: 'discarded', sessionId: 's1' })).toBe(true);
    expect(shouldClearForIdle({ serving: true, idleState: 'veiled', sessionId: 's1' })).toBe(false);
    expect(shouldClearForIdle({ serving: false, idleState: 'discarded', sessionId: 's1' })).toBe(false);
    expect(shouldClearForIdle({ serving: true, idleState: 'discarded', sessionId: null })).toBe(false);
  });
  it('PC 待ち（確認済み）は 10 分経っても片付けない（66）', () => {
    expect(shouldClearForIdle({ serving: true, idleState: idleStateWhileServing(11 * 60_000, true), sessionId: 's1' })).toBe(false);
    expect(shouldClearForIdle({ serving: true, idleState: idleStateWhileServing(10 * 60_000, false), sessionId: 's1' })).toBe(true);
  });
  it('片付けた受付が戻ってきても拾わない・別の受付は拾う', () => {
    expect(ignoreClearedSession('s1', 's1')).toBe(true);
    expect(ignoreClearedSession('s1', 's2')).toBe(false);
    expect(ignoreClearedSession(null, 's1')).toBe(false);
  });
});

describe('確認済みの明細を閉じる秒読み（裁定 253〔仮番〕）', () => {
  it('印刷を出していなければ秒読みなし（null）', () => {
    expect(nextAutoCloseDeadline(null, null, 1_000)).toBeNull();
    expect(nextAutoCloseDeadline(50_000, undefined, 1_000)).toBeNull();
    expect(autoCloseSecondsLeft(null, 1_000)).toBeNull();
    expect(autoCloseOverdue(null, 9e12)).toBe(false);
  });
  it('初めて届いたら今＋残りで刻む。2 秒おきの答えの小さなずれでは刻み直さない（秒が戻らない）', () => {
    const first = nextAutoCloseDeadline(null, 30_000, 1_000);
    expect(first).toBe(31_000);
    expect(nextAutoCloseDeadline(first, 27_600, 3_000)).toBe(31_000);
    expect(nextAutoCloseDeadline(first, 29_400, 3_000)).toBe(31_000);
  });
  it('刷り直し・再表示で大きく変わったら刻み直す', () => {
    expect(nextAutoCloseDeadline(31_000, 30_000, 20_000)).toBe(50_000);
    expect(nextAutoCloseDeadline(31_000, -500, 40_000)).toBe(40_000);
  });
  it('見せる秒は切り上げ・最後は 1 のまま（0 や負を見せない）', () => {
    expect(autoCloseSecondsLeft(31_000, 1_000)).toBe(30);
    expect(autoCloseSecondsLeft(31_000, 1_001)).toBe(30);
    expect(autoCloseSecondsLeft(31_000, 30_500)).toBe(1);
    expect(autoCloseSecondsLeft(31_000, 35_000)).toBe(1);
  });
  it('後端の合図が来なくても、時刻＋3 秒を過ぎたら iPad が自分で閉じる', () => {
    expect(autoCloseOverdue(31_000, 33_999)).toBe(false);
    expect(autoCloseOverdue(31_000, 34_000)).toBe(true);
  });
});

describe('受付が終わったときに統計へ残す出来事', () => {
  it('🔴 PC が別のお客様へ切り替えた時も「店が終わらせた」と残す（客が途中で離れた数に混ぜない）', () => {
    expect(endedUxEvent('REPLACED')).toBe('CANCEL');
    expect(endedUxEvent('CANCELLED')).toBe('CANCEL');
  });
  it('時間切れは時間切れ。普通に終わった受付には何も残さない', () => {
    expect(endedUxEvent('EXPIRED')).toBe('TIMEOUT');
    for (const ended of ['COMPLETED', 'COMPLETED_NEXT', 'AWAITING_PC', 'GONE']) expect(endedUxEvent(ended)).toBeNull();
  });
  it('🔴 切り替えは「取消されました」の画面を通らず、次の受付へ移る', () => {
    expect(endedAction('REPLACED', false)).toBe('END');
    expect(endedAction('REPLACED', true)).toBe('END');
  });
});
