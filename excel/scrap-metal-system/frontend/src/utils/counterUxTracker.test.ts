import { describe, expect, it, vi } from 'vitest';
import { createCounterUxTracker, type UxBatch } from './counterUxTracker';

/** 時計と送り先を差し替えられる追跡器。🔴 失敗はすべて握りつぶす（営業を止めない） */
function setup(send: (b: UxBatch) => Promise<void> = async () => {}) {
  let t = 1_000_000;
  let n = 0;
  const sent: UxBatch[] = [];
  const tracker = createCounterUxTracker({
    version: 'v1',
    now: () => t,
    uid: () => `uid-${++n}`,
    send: async (b) => { sent.push(b); await send(b); },
  });
  return { tracker, sent, advance: (ms: number) => { t += ms; } };
}

describe('counterUxTracker', () => {
  it('🔴 事象に長さを添えられる（スロットの画面時間）・添えなければ今までどおり・変な値は負にしない', async () => {
    const { tracker, sent } = setup();
    tracker.setPage('outer', 'p17', 's1');
    tracker.event('TAP', 'slot-shown');
    tracker.event('TAP', 'slot-hidden', 7000);
    tracker.event('TAP', 'slot-hidden', -5);
    await tracker.flush();
    const taps = sent[0].events.filter(e => e.type === 'TAP');
    expect(taps.map(e => [e.control, e.dwellMs ?? null])).toEqual([['slot-shown', null], ['slot-hidden', 7000], ['slot-hidden', 0]]);
  });

  it('頁が替わると前の頁の PAGE_LEAVE（停留ミリ秒）と次の PAGE_ENTER を出す', async () => {
    const { tracker, sent, advance } = setup();
    tracker.setPage('outer', 'p03', 's1');
    advance(4200);
    tracker.setPage('outer', 'p04', 's1');
    await tracker.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0].appVersion).toBe('v1');
    expect(sent[0].events.map(e => [e.type, e.page, e.dwellMs ?? null])).toEqual([
      ['PAGE_ENTER', 'p03', null], ['PAGE_LEAVE', 'p03', 4200], ['PAGE_ENTER', 'p04', null],
    ]);
    expect(sent[0].events.every(e => e.sessionId === 's1')).toBe(true);
  });

  it('同じ頁・同じ受付の繰り返しは何も出さない', async () => {
    const { tracker, sent } = setup();
    tracker.setPage('outer', 'p03', 's1');
    tracker.setPage('outer', 'p03', 's1');
    await tracker.flush();
    expect(sent[0].events).toHaveLength(1);
  });

  it('持ち主でない側の null は今の頁を消さない（内側の頁の片付けが外側の新しい頁を消さない）', async () => {
    const { tracker, sent, advance } = setup();
    tracker.setPage('outer', null, 's1');
    tracker.setPage('inner', 'p10', 's1');
    advance(1000);
    tracker.setPage('outer', 'p16', 's1');
    tracker.setPage('inner', null, 's1');
    await tracker.flush();
    expect(sent[0].events.map(e => `${e.type}:${e.page}`)).toEqual(['PAGE_ENTER:p10', 'PAGE_LEAVE:p10', 'PAGE_ENTER:p16']);
  });

  it('🔴 持ち主の null はその場で頁を閉じる（PAGE_LEAVE は 1 本・停留に空白の時間を足さない）', async () => {
    const { tracker, sent, advance } = setup();
    tracker.setPage('outer', 'p10', 's1');
    advance(2500);
    tracker.setPage('outer', null, 's1');
    advance(60_000); // 頁を持たない間（待機など）
    tracker.setPage('outer', 'p16', 's1');
    await tracker.flush();
    expect(sent[0].events.map(e => `${e.type}:${e.page}:${e.dwellMs ?? ''}`)).toEqual([
      'PAGE_ENTER:p10:', 'PAGE_LEAVE:p10:2500', 'PAGE_ENTER:p16:',
    ]);
  });

  it('持ち主でない側の null は頁を閉じない（停留は持ち主が替えるまで続く）', async () => {
    const { tracker, sent, advance } = setup();
    tracker.setPage('outer', 'p10', 's1');
    advance(1000);
    tracker.setPage('inner', null, 's1');
    advance(2000);
    tracker.setPage('outer', 'p16', 's1');
    await tracker.flush();
    expect(sent[0].events.map(e => `${e.type}:${e.page}:${e.dwellMs ?? ''}`)).toEqual([
      'PAGE_ENTER:p10:', 'PAGE_LEAVE:p10:3000', 'PAGE_ENTER:p16:',
    ]);
  });

  it('釦・欄・超時は今の頁に付く。控件名が語彙に無ければ捨てる（客の資料を送らない）', async () => {
    const { tracker, sent } = setup();
    tracker.setPage('outer', 'p10', 's1');
    tracker.event('TAP', 'profile-ok');
    tracker.event('FIELD_EDIT', '山田太郎');
    tracker.event('FIELD_EDIT', '09012345678');
    // 🔴 形は機械の語でも語彙に無い —— ローマ字の氏名・区切りつきの電話（#930 審査）
    tracker.event('FIELD_EDIT', 'yamada-taro');
    tracker.event('TAP', '090-1234-5678');
    tracker.event('TIMEOUT');
    await tracker.flush();
    expect(sent[0].events.map(e => `${e.type}:${e.page}:${e.control ?? ''}`)).toEqual([
      'PAGE_ENTER:p10:', 'TAP:p10:profile-ok', 'TIMEOUT:p10:',
    ]);
  });

  it('🔴 鍵盤の 1 字は鍵盤の名前に束ねる（押した順で電話を復元させない）。語彙に無い頁は入れない', async () => {
    const { tracker, sent } = setup();
    tracker.setPage('outer', 'yamada', 's1');
    tracker.setPage('outer', 'p10', 's1');
    tracker.event('TAP', 'phone-key-0');
    tracker.event('TAP', 'phone-key-9');
    tracker.event('TAP', 'phone-key-back');
    await tracker.flush();
    expect(sent[0].events.map(e => `${e.type}:${e.page}:${e.control ?? ''}`)).toEqual([
      'PAGE_ENTER:p10:', 'TAP:p10:phone-key', 'TAP:p10:phone-key', 'TAP:p10:phone-key-back',
    ]);
  });

  it('頁が無いときの事象は捨てる', async () => {
    const { tracker, sent } = setup();
    tracker.event('TAP', 'go');
    await tracker.flush();
    expect(sent).toHaveLength(0);
  });

  it('🔴 送れなくても投げない。1 回だけ戻して次で送り直し、2 回目も駄目なら捨てる', async () => {
    const send = vi.fn(async () => { throw new Error('offline'); });
    const { tracker, sent } = setup(send);
    tracker.setPage('outer', 'p03', 's1');
    await expect(tracker.flush()).resolves.toBeUndefined();
    await expect(tracker.flush()).resolves.toBeUndefined();
    await tracker.flush();
    expect(sent).toHaveLength(2);
    expect(sent[1].events[0].eventUid).toBe(sent[0].events[0].eventUid);
  });

  it('溜まり過ぎたら古いものから捨てる（端末の記憶を食い潰さない）', async () => {
    const { tracker, sent } = setup();
    tracker.setPage('outer', 'p10', 's1');
    for (let i = 0; i < 1200; i++) tracker.event('TAP', 'go');
    await tracker.flush();
    const total = sent.reduce((a, b) => a + b.events.length, 0);
    expect(total).toBeLessThanOrEqual(500);
    expect(sent.every(b => b.events.length <= 200)).toBe(true);
  });

  it('停留は 1 時間で頭打ち（後端の上限と同じ）', async () => {
    const { tracker, sent, advance } = setup();
    tracker.setPage('outer', 'idle', null);
    advance(5 * 3_600_000);
    tracker.setPage('outer', 'p03', 's1');
    await tracker.flush();
    expect(sent[0].events[1].dwellMs).toBe(3_600_000);
  });

  it('画面が隠れたら頁を閉じ、戻ったら入り直す（隠れていた時間は停留に数えない）', async () => {
    const { tracker, sent, advance } = setup();
    tracker.setPage('outer', 'p10', 's1');
    advance(3000);
    tracker.closePage();
    advance(60_000);
    tracker.resume();
    advance(2000);
    tracker.setPage('outer', 'p16', 's1');
    await tracker.flush();
    expect(sent[0].events.map(e => `${e.type}:${e.page}:${e.dwellMs ?? ''}`)).toEqual([
      'PAGE_ENTER:p10:', 'PAGE_LEAVE:p10:3000', 'PAGE_ENTER:p10:', 'PAGE_LEAVE:p10:2000', 'PAGE_ENTER:p16:',
    ]);
  });

  it('同じ欄を同じ頁で何度打っても FIELD_EDIT は 1 回（電話の鍵盤は 1 字ごとに呼ぶ）。頁が替われば数え直す', async () => {
    const { tracker, sent } = setup();
    tracker.setPage('inner', 'p11_phone', 's1');
    for (let i = 0; i < 11; i++) tracker.event('FIELD_EDIT', 'phone');
    tracker.event('FIELD_EDIT', 'age');
    tracker.setPage('inner', 'p09', 's1');
    tracker.event('FIELD_EDIT', 'phone');
    await tracker.flush();
    expect(sent[0].events.filter(e => e.type === 'FIELD_EDIT').map(e => `${e.page}:${e.control}`))
      .toEqual(['p11_phone:phone', 'p11_phone:age', 'p09:phone']);
  });
  it('🔴 接口の待ち（API）: 今の頁に付き、白名単の名前・範囲内の値だけを送る', async () => {
    const { tracker, sent } = setup();
    tracker.api('api:confirm', 840);                    // 頁が無い → 捨てる
    tracker.setPage('outer', 'p09', 's1');
    tracker.api('api:confirm', 840.6, 120, 200);
    tracker.api('api:postal.code', 75, undefined, 0);   // 後端の ms が無い・通信が切れた
    tracker.api('api:poll', 30_000, 1, 200);            // 白名単の外（長ポーリング）
    tracker.api('api:confirm', -1, 1, 200);             // 壊れた計時
    tracker.api('api:confirm', 600_001, 1, 200);
    tracker.api('api:confirm', Number.NaN, 1, 200);
    tracker.api('api:step', 50, 600_001, 999);          // 範囲外の後端 ms と状態は外す（行は残す）
    await tracker.flush();
    const apis = sent[0].events.filter(e => e.type === 'API');
    expect(apis.map(e => [e.page, e.control, e.dwellMs, e.serverMs ?? null, e.httpStatus ?? null, e.sessionId])).toEqual([
      ['p09', 'api:confirm', 841, 120, 200, 's1'],
      ['p09', 'api:postal.code', 75, null, 0, 's1'],
      ['p09', 'api:step', 50, null, null, 's1'],
    ]);
    expect(Object.keys(apis[0]).sort()).toEqual(['clientTs', 'control', 'dwellMs', 'eventUid', 'httpStatus', 'page', 'serverMs', 'sessionId', 'type']);
  });
});
