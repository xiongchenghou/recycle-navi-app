import { describe, expect, it } from 'vitest';
import tabletSource from './CounterTabletPage.tsx?raw';

/**
 * 接線: iPad の頁は住所・担当者の生年月日を<b>客がその場で入れた値と今回の証件だけ</b>から決める
 * （根の裁定表 2026-09-25・Q-20 大王 2026-09-26「住址、生日不显示」）。主档の控え（display の値）を渡す形へ戻さない。
 */
describe('主档の住所・生年月日を iPad に出さない（接線）', () => {
  it('母数: 頁の源が読めている', () => {
    expect(tabletSource.length).toBeGreaterThan(10_000);
  });

  it('住所は「その場の値・証明書で一意に当たった主档・今回の証明書」だけ（PC が送る値は使わない）', () => {
    expect(tabletSource).toContain('shownCustomerAddress(editedAddress, returningPlate?.address, idDoc?.address)');
    expect(tabletSource).not.toMatch(/display\.address/);
  });

  it('担当者の生年月日も「その場の値・今回の証明書」だけ', () => {
    expect(tabletSource).toContain('shownContactBirthDateFor(editedContactBirthDate, idDoc?.birthDate)');
    expect(tabletSource).not.toMatch(/display\.contact\?\.birthDate/);
  });
});
