import { describe, expect, it } from 'vitest';
import { isOfficeRow, PC_READING_ID_PREFIX } from './fieldModel';

// 内場の行（PC が作った行）: 外場の ✕ は灰色で押すと「PC で削除」の一句（2.0 11-12 裁決・111 で位置は動かさない・画面は 2.3）。
// 見分けは読取 ID の頭。PC の 2 経路（外場へ回す・PC で足した行）は必ず `pc-`、外場は素の UUID（後端 PcReadingIdPrefixParityTest が約定を固定）
describe('isOfficeRow（PC が作った行か）', () => {
  it('pc- で始まる読取は内場の行', () => {
    expect(PC_READING_ID_PREFIX).toBe('pc-');
    expect(isOfficeRow({ readingId: 'pc-0b6c2a4e-1f6e-4d38-9a51-2c2d1f0f7a11' })).toBe(true);
  });
  it('外場の読取（素の UUID）・まだ書いていない行・頭以外に pc- を含む ID は内場の行でない', () => {
    expect(isOfficeRow({ readingId: '0b6c2a4e-1f6e-4d38-9a51-2c2d1f0f7a11' })).toBe(false);
    expect(isOfficeRow({ readingId: null })).toBe(false);
    expect(isOfficeRow({ readingId: 'x-pc-1' })).toBe(false);
    expect(isOfficeRow({ readingId: 'PC-1' })).toBe(false);
  });
});
