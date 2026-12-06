import { describe, it, expect } from 'vitest';
import { canActOnLedgerRow, canRemoveLedgerRow } from './cashLedgerRowAction';

describe('canActOnLedgerRow', () => {
  it('ADMIN は操作できる', () => {
    expect(canActOnLedgerRow('ADMIN')).toBe(true);
  });

  it('OPERATOR は操作できない', () => {
    expect(canActOnLedgerRow('OPERATOR')).toBe(false);
  });

  it('role が null/undefined でも操作できない', () => {
    expect(canActOnLedgerRow(null)).toBe(false);
    expect(canActOnLedgerRow(undefined)).toBe(false);
  });
});

describe('canRemoveLedgerRow（大王 2026-10-07: 取消記入は操作員にも）', () => {
  it('ADMIN と OPERATOR はできる（API の @RequireRole と同じ集合）', () => {
    expect(canRemoveLedgerRow('ADMIN')).toBe(true);
    expect(canRemoveLedgerRow('OPERATOR')).toBe(true);
  });
  it('他の role・null・undefined はできない。作廃（canActOnLedgerRow）は ADMIN のまま', () => {
    expect(canRemoveLedgerRow('VIEWER')).toBe(false);
    expect(canRemoveLedgerRow(null)).toBe(false);
    expect(canRemoveLedgerRow(undefined)).toBe(false);
    expect(canActOnLedgerRow('OPERATOR')).toBe(false);
  });
});
