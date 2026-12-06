import { describe, expect, it } from 'vitest';
import { counterWeighingCount, weighingToSend } from './counterWeighing';

describe('G3 計量中の品目数', () => {
  it('品名の入った行だけ数える', () => {
    expect(counterWeighingCount([{ productName: '銅' }, { productName: '' }, { productName: '  ' }, {}, { productName: null }, { productName: '真鍮' }])).toBe(2);
    expect(counterWeighingCount([])).toBe(0);
  });

  it('受付が無ければ送らない', () => {
    expect(weighingToSend({ sessionId: 's', count: 1 }, { sessionId: null, count: 3 })).toBeNull();
  });

  it('受付が替わった直後: 1 以上なら送る・0 は送らない', () => {
    expect(weighingToSend({ sessionId: null, count: 0 }, { sessionId: 's', count: 2 })).toBe(2);
    expect(weighingToSend({ sessionId: 'a', count: 2 }, { sessionId: 'b', count: 2 })).toBe(2);
    expect(weighingToSend({ sessionId: null, count: 0 }, { sessionId: 's', count: 0 })).toBeNull();
  });

  it('同じ受付: 変わったときだけ（0 へ戻すのも送る）', () => {
    expect(weighingToSend({ sessionId: 's', count: 2 }, { sessionId: 's', count: 2 })).toBeNull();
    expect(weighingToSend({ sessionId: 's', count: 2 }, { sessionId: 's', count: 3 })).toBe(3);
    expect(weighingToSend({ sessionId: 's', count: 2 }, { sessionId: 's', count: 0 })).toBe(0);
  });

  it('🔴 送り損ねた印（count -1）の後は、同じ件数でも送り直す', () => {
    expect(weighingToSend({ sessionId: 's', count: -1 }, { sessionId: 's', count: 1 })).toBe(1);
    expect(weighingToSend({ sessionId: 's', count: -1 }, { sessionId: 's', count: 0 })).toBe(0);
  });
});
