import { describe, expect, it } from 'vitest';
import {
  addDrinkBigBoxSeen, counterDrinkBigBoxAmount, counterDrinkBigBoxEligible, counterDrinkBigBoxOpens,
  DRINK_BIG_BOX_MS, DRINK_BIG_BOX_SHRINK_MS, readDrinkBigBoxSeen, writeDrinkBigBoxSeen,
} from './counterDrinkBigBox';

/** PC の counterDetailsSnapshot が送る形（買取） */
const purchase = (total: string) => JSON.stringify({
  items: [{ name: '銅', amount: total }], total, summary: { slipType: 'PURCHASE', taxRate: '10' },
});

describe('飲み物の大枠を出す金額（D 草稿 U8wR34・大王 2026-10-26）', () => {
  it('5,000 円以上 10 万円未満だけ（下限を渡さないとき）。5,000 ちょうどは出す・99,999 は出す', () => {
    expect(counterDrinkBigBoxAmount(4_999)).toBe(false);
    expect(counterDrinkBigBoxAmount(5_000)).toBe(true);
    expect(counterDrinkBigBoxAmount(50_000)).toBe(true);
    expect(counterDrinkBigBoxAmount(99_999)).toBe(true);
    expect(counterDrinkBigBoxAmount(null)).toBe(false);
  });

  it('🔴 特典の下限が 10 万なら、5 万〜99,999 は大枠を出す（特典と大枠の間に空きを作らない・V185）', () => {
    expect(counterDrinkBigBoxAmount(50_000, 100_000)).toBe(true);
    expect(counterDrinkBigBoxAmount(99_999, 100_000)).toBe(true);
    expect(counterDrinkBigBoxAmount(100_000, 100_000)).toBe(false);
    expect(counterDrinkBigBoxEligible(purchase('¥87,463'), false, 100_000)).toBe(true);
    expect(counterDrinkBigBoxEligible(purchase('¥100,000'), false, 100_000)).toBe(false);
    expect(counterDrinkBigBoxEligible(purchase('¥40,000'), false, 30_000)).toBe(false);
  });

  it('🔴 10 万円以上は特典（#1110）の画面なので大枠を出さない（2 つの層を重ねない）', () => {
    expect(counterDrinkBigBoxAmount(100_000)).toBe(false);
    expect(counterDrinkBigBoxAmount(123_456)).toBe(false);
    expect(counterDrinkBigBoxEligible(purchase('¥100,000'))).toBe(false);
    expect(counterDrinkBigBoxEligible(purchase('¥187,463'))).toBe(false);
    expect(counterDrinkBigBoxEligible(purchase('¥87,463'))).toBe(true);
  });

  it('明細で判定: 買取 ¥12,345 は出す・販売・¥4,999・読めない合計は出さない', () => {
    expect(counterDrinkBigBoxEligible(purchase('¥12,345'))).toBe(true);
    expect(counterDrinkBigBoxEligible(purchase('¥4,999'))).toBe(false);
    expect(counterDrinkBigBoxEligible(JSON.stringify({ mode: 'SALE', total: '¥12,345', summary: { slipType: 'SALE' } }))).toBe(false);
    expect(counterDrinkBigBoxEligible(purchase('12345'))).toBe(false);
    expect(counterDrinkBigBoxEligible(null)).toBe(false);
  });

  it('法人の快速（表示 JSON に種別なし）も帯と同じく買取とみなす', () => {
    expect(counterDrinkBigBoxEligible(JSON.stringify({ total: '¥8,000' }), true)).toBe(true);
    expect(counterDrinkBigBoxEligible(JSON.stringify({ total: '¥8,000' }), false)).toBe(false);
  });

  it('約 8 秒出して 0.5 秒で縮む', () => {
    expect(DRINK_BIG_BOX_MS).toBe(8_000);
    expect(DRINK_BIG_BOX_SHRINK_MS).toBe(500);
  });
});

describe('同じ受付で 1 回だけ', () => {
  it('対象で、まだ見せていない受付なら開く', () => {
    expect(counterDrinkBigBoxOpens({ eligible: true, sessionId: 's1', seen: [] })).toBe(true);
    expect(counterDrinkBigBoxOpens({ eligible: true, sessionId: 's1', seen: ['s0'] })).toBe(true);
  });

  it('見せた受付（PC の送り直しでもう一度「確定する」）は開かない・対象外・受付なしも開かない', () => {
    expect(counterDrinkBigBoxOpens({ eligible: true, sessionId: 's1', seen: ['s1'] })).toBe(false);
    expect(counterDrinkBigBoxOpens({ eligible: false, sessionId: 's1', seen: [] })).toBe(false);
    expect(counterDrinkBigBoxOpens({ eligible: true, sessionId: null, seen: [] })).toBe(false);
  });

  it('見せた受付は端末に残る（再読み込みの後も開かない）・20 件まで・壊れた値は空', () => {
    const box = new Map<string, string>();
    const storage = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => { box.set(k, v); } };
    let seen = readDrinkBigBoxSeen(storage);
    expect(seen).toEqual([]);
    seen = addDrinkBigBoxSeen(seen, 's1');
    writeDrinkBigBoxSeen(seen, storage);
    expect(readDrinkBigBoxSeen(storage)).toEqual(['s1']);
    expect(counterDrinkBigBoxOpens({ eligible: true, sessionId: 's1', seen: readDrinkBigBoxSeen(storage) })).toBe(false);

    let many: string[] = [];
    for (let i = 0; i < 25; i++) many = addDrinkBigBoxSeen(many, `s${i}`);
    expect(many).toHaveLength(20);
    expect(many[19]).toBe('s24');
    expect(addDrinkBigBoxSeen(['a', 'b'], 'a')).toEqual(['b', 'a']);

    box.set('counter.drinkBigBox.seen', '{broken');
    expect(readDrinkBigBoxSeen(storage)).toEqual([]);
    const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(readDrinkBigBoxSeen(throwing)).toEqual([]);
    expect(() => writeDrinkBigBoxSeen(['x'], throwing)).not.toThrow();
  });
});
