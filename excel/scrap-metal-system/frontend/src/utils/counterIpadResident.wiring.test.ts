import { describe, expect, it } from 'vitest';
import slipFormSource from '../components/SlipForm.tsx?raw';
import { counterIpadResidentSession } from '../api/counter';

const err = (status: number, data: unknown) => ({ response: { status, data } });

describe('前のお客様の確認画面が iPad に出たまま（409 IPAD_RESIDENT）', () => {
  it('code と受付 id がそろった 409 だけを拾う（他の 409・形の違う応答は拾わない）', () => {
    expect(counterIpadResidentSession(err(409, { code: 'IPAD_RESIDENT', residentSessionId: 'abc' }))).toBe('abc');
    expect(counterIpadResidentSession(err(409, { code: 'OTHER', residentSessionId: 'abc' }))).toBeNull();
    expect(counterIpadResidentSession(err(500, { code: 'IPAD_RESIDENT', residentSessionId: 'abc' }))).toBeNull();
    expect(counterIpadResidentSession(err(409, { code: 'IPAD_RESIDENT' }))).toBeNull();
    expect(counterIpadResidentSession(new Error('x'))).toBeNull();
  });
  it('開単頁は自動で譲らず、PC の確認（ConfirmDialog）→ 閉じる → 渡し直しの順で配線されている', () => {
    // 判断を JSX に埋めない: 拾う関数・閉じる API・確認文言の 3 点が SlipForm にそろっていること
    expect(slipFormSource).toContain('counterIpadResidentSession(e)');
    expect(slipFormSource).toContain("t('counter.confirm.passNextAsk')");
    const confirmAt = slipFormSource.indexOf('closeCounterIpad(pending.residentSessionId)');
    expect(confirmAt).toBeGreaterThan(0);
    expect(slipFormSource.slice(confirmAt, confirmAt + 200)).toContain('pending.retry()');
  });
});
