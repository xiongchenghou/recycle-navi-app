import { describe, expect, it } from 'vitest';
import { fitDetailsTable, fitDetailsTableWithSublines, DETAILS_SUBLINE_H } from './counterFlow';

describe('fitDetailsTableWithSublines（10-18 大王「放不下就省日语小字」）', () => {
  it('原名込みで収まるなら原名を添える', () => {
    const r = fitDetailsTableWithSublines(800, 3, 3, 62);
    expect(r.showSublines).toBe(true);
    expect(r).toMatchObject(fitDetailsTable(800, 3, 62, 3 * DETAILS_SUBLINE_H));
  });
  it('8 行が原名込みで収まらない高さでは原名を省き、訳名だけで収める', () => {
    const r = fitDetailsTableWithSublines(340, 8, 7, 62);
    expect(r.showSublines).toBe(false);
    expect(r.fits).toBe(true);
    expect(fitDetailsTable(340, 8, 62, 7 * DETAILS_SUBLINE_H).fits).toBe(false);
  });
  it('原名の無い便（日本語・訳名なし）は何も変えない', () => {
    expect(fitDetailsTableWithSublines(200, 8, 0, 62).showSublines).toBe(true);
  });
  it('寸法が未計測の初回は従来どおり添える', () => {
    expect(fitDetailsTableWithSublines(undefined, 8, 7, 62).showSublines).toBe(true);
  });
});
