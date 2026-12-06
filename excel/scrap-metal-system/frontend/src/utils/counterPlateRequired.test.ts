import { describe, expect, it } from 'vitest';
import { counterPlateRequired, counterPlateRowFace, counterProfileGate } from './counterFlow';

/**
 * 🔴 大王 2026-09-27 16:0x「车牌详细改回可选」: 09:3x の「必須」（#374）を覆し、裁定 39-3「ナンバーは必須にしない」へ戻す。
 * iPad で客が埋めるナンバーの 3 枠（地名・分類番号・かな）は空でも「この内容で進む」を押せる。赤札も出さない。
 */
const FULL = { region: '相模', plateClass: '300', kana: 'さ', plateNo: '8888' };
const EMPTY = { region: '', plateClass: '', kana: '', plateNo: '8888' };
const person = (plate?: NonNullable<Parameters<typeof counterPlateRequired>[0]>) =>
  counterProfileGate({ name: '架空 太郎', address: '架空県架空市1-2-3', phone: '09000000000', plate });

describe('ナンバーは任意（車で来た受付でも求めない）', () => {
  it('車号が在っても必須にしない', () => {
    expect(counterPlateRequired({ plateNo: '8888' })).toBe(false);
    expect(counterPlateRequired({ plateNo: '0' })).toBe(false);
  });

  it('🔴 三枠が空でも・一枠欠けでも進める', () => {
    expect(person(EMPTY)).toMatchObject({ canGo: true, blocking: null });
    expect(person({ ...FULL, region: '' })).toMatchObject({ canGo: true, blocking: null });
    expect(person({ ...FULL, kana: '' })).toMatchObject({ canGo: true, blocking: null });
    expect(person(FULL)).toMatchObject({ canGo: true, blocking: null });
  });

  it('行の赤札は出さない', () => {
    expect(counterPlateRowFace(EMPTY).showRequired).toBe(false);
    expect(counterPlateRowFace({ ...FULL, region: '' }).showRequired).toBe(false);
  });
});
