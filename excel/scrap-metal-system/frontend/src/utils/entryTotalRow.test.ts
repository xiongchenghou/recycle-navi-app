import { describe, expect, it } from 'vitest';
import { entryTotalRowFace } from './entryTotalRow';

const kg = (quantity: number) => [{ unit: 'kg', quantity }];

describe('entryTotalRowFace（合計行の名前・算式の記号・0 を薄く）', () => {
  it('大王 11-21 の画面の数: 999.0 − 3.0 − 280.9 − 0.0 = 715.1 は成り立つ → 記号を出す・0 の前の記号と 0 は薄く', () => {
    const face = entryTotalRowFace(
      { gross: kg(999), tare: kg(3), dust: kg(1.22 + 279.68), weightDeduction: kg(0), net: kg(120.78 + 594.32), amount: 1073125 },
      'kg', { overflow: false });
    expect([face.gross.text, face.tare.text, face.dust.text, face.weightDeduction.text, face.net.text])
      .toEqual(['999.0', '3.0', '280.9', '0.0', '715.1']);
    expect(face.ops).toEqual({ tare: 'strong', dust: 'strong', weightDeduction: 'faint', net: 'strong' });
    expect([face.gross.zero, face.tare.zero, face.dust.zero, face.weightDeduction.zero, face.net.zero])
      .toEqual([false, false, false, true, false]);
    expect(face.amount).toEqual({ value: 1073125, zero: false });
  });

  it('何も引かない → 引く 3 つは薄い・「=」は濃い', () => {
    const face = entryTotalRowFace({ gross: kg(540), tare: [], dust: [], weightDeduction: [], net: kg(540), amount: 64800 }, 'kg', { overflow: false });
    expect(face.ops).toEqual({ tare: 'faint', dust: 'faint', weightDeduction: 'faint', net: 'strong' });
    expect(face.tare).toEqual({ text: '0.0', zero: true });
  });

  it('白紙の伝票 → 全部 0・全部薄い（記号は 0 − 0 − 0 − 0 = 0 で成り立つので出す）', () => {
    const face = entryTotalRowFace({ gross: [], tare: [], dust: [], weightDeduction: [], net: kg(0), amount: 0 }, 'kg', { overflow: false });
    expect(face.ops).toEqual({ tare: 'faint', dust: 'faint', weightDeduction: 'faint', net: 'faint' });
    expect(face.gross).toEqual({ text: '0.0', zero: true });
    expect(face.amount).toEqual({ value: 0, zero: true });
  });

  it('足し引きが合わない（正味だけ直接入れた行がある）→ 記号を出さない。名前は画面側がいつも出す', () => {
    const face = entryTotalRowFace({ gross: kg(300), tare: [], dust: kg(15), weightDeduction: [], net: kg(435), amount: 52200 }, 'kg', { overflow: false });
    expect(face.ops).toEqual({ tare: null, dust: null, weightDeduction: null, net: null });
    expect(face.net).toEqual({ text: '435.0', zero: false });
  });

  it('小数 2 桁（ダスト引の丸め）まで合っていれば成り立つ・1 銭でも違えば出さない', () => {
    const ok = entryTotalRowFace({ gross: kg(123), tare: kg(1), dust: kg(1.22), weightDeduction: [], net: kg(120.78), amount: 1 }, 'kg', { overflow: false });
    expect(ok.ops.net).toBe('strong');
    const off = entryTotalRowFace({ gross: kg(123), tare: kg(1), dust: kg(1.22), weightDeduction: [], net: kg(120.79), amount: 1 }, 'kg', { overflow: false });
    expect(off.ops.net).toBeNull();
  });

  it('上限超過のとき（正味の格が赤字に替わる）は記号を出さない', () => {
    const face = entryTotalRowFace({ gross: kg(104200), tare: kg(4120), dust: [], weightDeduction: [], net: kg(100080), amount: 1 }, 'kg', { overflow: true });
    expect(face.ops).toEqual({ tare: null, dust: null, weightDeduction: null, net: null });
  });

  it('単位が混ざる表・kg でない表は記号を出さない（違う単位を引き算の形に並べない）・数は今までどおり単位つき', () => {
    const mixed = entryTotalRowFace(
      { gross: [{ unit: 'kg', quantity: 100 }, { unit: '個', quantity: 3 }], tare: [], dust: [], weightDeduction: [], net: [{ unit: 'kg', quantity: 100 }, { unit: '個', quantity: 3 }], amount: 1 },
      null, { overflow: false });
    expect(mixed.ops.net).toBeNull();
    expect(mixed.gross.text).toBe('100.0 kg · 3 個');
    const pieces = entryTotalRowFace(
      { gross: [{ unit: '個', quantity: 3 }], tare: [], dust: [], weightDeduction: [], net: [{ unit: '個', quantity: 3 }], amount: 1 },
      '個', { overflow: false });
    expect(pieces.ops.net).toBeNull();
    expect(pieces.gross.text).toBe('3');
  });

  it('負の金額（運賃・ダスト費の控除だけの伝票）は 0 ではない', () => {
    const face = entryTotalRowFace({ gross: [], tare: [], dust: [], weightDeduction: [], net: kg(0), amount: -1200 }, 'kg', { overflow: false });
    expect(face.amount).toEqual({ value: -1200, zero: false });
  });
});
