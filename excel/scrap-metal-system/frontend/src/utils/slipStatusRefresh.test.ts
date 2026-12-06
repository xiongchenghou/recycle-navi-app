import { describe, expect, it } from 'vitest';
import { adoptServerSlipStatus } from './slipStatusRefresh';

describe('adoptServerSlipStatus（JW-102886: 別画面で刷った伝票をタブへ映す）', () => {
  it('画面は未印刷・後端は記帳済み → 記帳済みを採る', () => {
    expect(adoptServerSlipStatus('SAVED', 'LEDGER_CONFIRMED')).toBe('LEDGER_CONFIRMED');
    expect(adoptServerSlipStatus(undefined, 'PRINTED')).toBe('PRINTED');
    expect(adoptServerSlipStatus('SAVED', 'VOID')).toBe('VOID');
  });
  it('後端がまだ未印刷なら何もしない', () => {
    expect(adoptServerSlipStatus('SAVED', 'SAVED')).toBeNull();
  });
  it('画面が既に印刷済みなら戻さない・上書きしない', () => {
    expect(adoptServerSlipStatus('PRINTED', 'SAVED')).toBeNull();
    expect(adoptServerSlipStatus('PRINTED', 'LEDGER_CONFIRMED')).toBeNull();
  });
  it('未保存の手直しがある画面には採らない（未保存の金額を印刷済みとして錠を掛けない）', () => {
    expect(adoptServerSlipStatus('SAVED', 'PRINTED', true)).toBeNull();
    expect(adoptServerSlipStatus('SAVED', 'LEDGER_CONFIRMED', true)).toBeNull();
  });
});
