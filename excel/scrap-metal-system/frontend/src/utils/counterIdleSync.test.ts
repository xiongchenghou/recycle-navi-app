import { describe, it, expect } from 'vitest';
import {
  decideCounterIdleSync,
  nextLastSent,
  nextRejectedDeclared,
  COUNTER_IDLE_SYNC_MS,
} from './counterIdleSync';

const base = { current: '{"declared":{"phone":"090"}}', lastSent: null, hasSession: true, inFlight: false };

describe('decideCounterIdleSync — 停筆 1 秒で送るか', () => {
  it('中身が在って初めてなら送る', () => {
    expect(decideCounterIdleSync(base)).toEqual({ kind: 'send', payload: base.current });
  });

  it('前回と同じなら送らない（同じ字を何度も往復させない）', () => {
    expect(decideCounterIdleSync({ ...base, lastSent: base.current }))
      .toEqual({ kind: 'skip', why: 'unchanged' });
  });

  it('1 文字でも違えば送る', () => {
    expect(decideCounterIdleSync({ ...base, lastSent: '{"declared":{"phone":"09"}}' }).kind)
      .toBe('send');
  });

  it('受付が無ければ送らない（終わった受付へ書きに行かない）', () => {
    expect(decideCounterIdleSync({ ...base, hasSession: false }))
      .toEqual({ kind: 'skip', why: 'no-session' });
  });

  it('まだ何も無ければ送らない', () => {
    for (const current of [null, '']) {
      expect(decideCounterIdleSync({ ...base, current }))
        .toEqual({ kind: 'skip', why: 'nothing-yet' });
    }
  });

  /**
   * 送信中は送らない（順に送る＝順序が入れ替わらない）。
   *
   * ⚠️ これは**挙動**の試験であって順序の守衛ではない。`in-flight` を
   * `unchanged` の後ろへ移す変異では**赤くならない**（実測 2026-09-20）——
   * どちらの並びでも「送らない」に変わりはなく、違うのは `why` だけだから。
   * 順序が本当に効くのは `no-session` だけで、それは次の試験が守っている。
   */
  it('送信中は、内容が変わっていても送らない', () => {
    expect(decideCounterIdleSync({ ...base, inFlight: true, lastSent: 'ちがう' }))
      .toEqual({ kind: 'skip', why: 'in-flight' });
  });

  it('🔴 受付が無いことを最初に見る —— 後ろへ回すと終わった受付へ送ってしまう（変異で赤くなる）', () => {
    expect(decideCounterIdleSync({ ...base, hasSession: false, inFlight: true }))
      .toEqual({ kind: 'skip', why: 'no-session' });
  });
});

describe('nextLastSent — 失敗を成功として控えない', () => {
  /**
   * 🔴 失敗を「送った」と控えると、同じ内容のまま停筆しても `unchanged` で降り、
   * **二度と送られない**。接客が終わるまで PC にその字は出ない。
   */
  it('失敗したら控えを進めない（次の停筆でもう一度送れる）', () => {
    expect(nextLastSent('まえ', 'あたらしい', false)).toBe('まえ');
    // 進めていないので、次の判断はまた「送る」になる
    expect(decideCounterIdleSync({ ...base, current: 'あたらしい', lastSent: 'まえ' }).kind)
      .toBe('send');
  });

  it('成功したら控えを進める', () => {
    expect(nextLastSent('まえ', 'あたらしい', true)).toBe('あたらしい');
    expect(decideCounterIdleSync({ ...base, current: 'あたらしい', lastSent: 'あたらしい' }))
      .toEqual({ kind: 'skip', why: 'unchanged' });
  });
});

describe('待ち時間', () => {
  /** 裁定 D-4「打鍵ごとではなく停止 1 秒でまとめて送る」 */
  it('1 秒（打鍵ごとではない）', () => {
    expect(COUNTER_IDLE_SYNC_MS).toBe(1_000);
  });
});

describe('nextRejectedDeclared — サーバが断った申告を毎秒送り直さない', () => {
  const payload = base.current;
  const http = (status: number, code?: string) => ({ response: { status, data: { code } } });

  it.each([
    ['受付が終わった 404', http(404)],
    ['法人快速・売買違いの 409', http(409)],
    ['中身が通らない 400', http(400)],
  ])('%s は同じ中身を控える', (_label, error) => {
    expect(nextRejectedDeclared(null, payload, error)).toBe(payload);
  });

  it.each([
    ['網の断', new Error('Network Error')],
    ['500', http(500)],
    ['503', http(503)],
    ['408', http(408)],
    ['429', http(429)],
    ['401（資格は巡回側が扱う）', http(401)],
    ['403（資格は巡回側が扱う）', http(403)],
    ['会社待ちの 400（PC が会社を選べば同じ中身を送り直す）', http(400, 'COMPANY_SELECTION_REQUIRED')],
  ])('%s は控えない（送り直してよい）', (_label, error) => {
    expect(nextRejectedDeclared(null, payload, error)).toBeNull();
    expect(nextRejectedDeclared('前の申告', payload, error)).toBe('前の申告');
  });

  it('送れたら控えを消す', () => {
    expect(nextRejectedDeclared(payload, payload, null)).toBeNull();
  });

  it('断られた中身と同じなら送らない・客が直せば 1 回送る', () => {
    expect(decideCounterIdleSync({ ...base, rejected: payload })).toEqual({ kind: 'skip', why: 'rejected' });
    expect(decideCounterIdleSync({ ...base, rejected: '{"declared":{"phone":"080"}}' }))
      .toEqual({ kind: 'send', payload });
  });

  it('生産の形（終わった受付へ 38 分で 1184 回）: 404 を 1 回受けたら次の周回で止まる', () => {
    let rejected: string | null = null;
    let sends = 0;
    for (let i = 0; i < 30; i += 1) {
      const decision = decideCounterIdleSync({ ...base, rejected });
      if (decision.kind !== 'send') continue;
      sends += 1;
      rejected = nextRejectedDeclared(rejected, decision.payload, http(404));
    }
    expect(sends).toBe(1);
  });

  it('網が切れている間は周回ごとに送り直す（打った字を失わない）', () => {
    let rejected: string | null = null;
    let sends = 0;
    for (let i = 0; i < 5; i += 1) {
      const decision = decideCounterIdleSync({ ...base, rejected });
      if (decision.kind !== 'send') continue;
      sends += 1;
      rejected = nextRejectedDeclared(rejected, decision.payload, new Error('Network Error'));
    }
    expect(sends).toBe(5);
  });
});
