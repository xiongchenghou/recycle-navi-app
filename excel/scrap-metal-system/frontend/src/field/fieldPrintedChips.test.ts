import { describe, expect, it } from 'vitest';
import { addPrintedChip, visiblePrintedChips, type FieldPrintedChip } from './fieldPrintedChips';

const AT = Date.UTC(2026, 10, 13, 2, 0); // 11-13 11:00 JST
const chip = (workId: string, at = AT, slipNo: number | null = 101500): FieldPrintedChip => ({ workId, vehicleNo: '77', slipNo, at });

describe('印刷済みの小札（大王 11-08 卡答）', () => {
  it('残すのは最新の 1 枚（前の分は押し出す）', () => {
    let l: FieldPrintedChip[] = [];
    l = addPrintedChip(l, chip('a'));
    l = addPrintedChip(l, chip('b'));
    expect(l.map((c) => c.workId)).toEqual(['b']);
  });

  it('日本時間で日を跨いだ札は出さない（UTC の日付で切らない）', () => {
    const lateNight = Date.UTC(2026, 10, 12, 14, 59); // 11-12 23:59 JST
    const early = Date.UTC(2026, 10, 12, 15, 1);      // 11-13 00:01 JST（UTC ではまだ 11-12）
    const l = [chip('new', early), chip('old', lateNight)];
    expect(visiblePrintedChips(l, AT).map((c) => c.workId)).toEqual(['new']);
    expect(visiblePrintedChips(l, lateNight).map((c) => c.workId)).toEqual(['old']);
  });
});
