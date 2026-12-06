import { describe, it, expect } from 'vitest';
import { counterDisplayItems, counterDisplayTotal } from './counterTablet';

/**
 * 🔴 <b>単位が違うと単価の意味まで変わる</b>。
 *
 * <p>ここは長らく {@code `${netWeight} kg`} の決め打ちで、本で数える行（タイヤ）が
 * 客の iPad に「3 kg」と出ていた —— そのとき単価 ¥1,300 は「1 本 1,300 円」なのに
 * 「1kg あたり 1,300 円」に読める。桁が違う額を客が確かめたことになる。</p>
 */
describe('iPad へ見せる明細の整形', () => {
  it('🔴 控えの単位を使う —— 本で数える行が kg にならない', () => {
    const rows = counterDisplayItems([
      { productName: '銅パイプ', netWeight: '128.5', unitPrice: '1180', amount: 151630, unit: 'kg' },
      { productName: 'タイヤ小（14-15インチ）', netWeight: '3', unitPrice: '1300', amount: 3900, unit: '本' },
    ]);
    expect(rows[0].netWeight).toBe('128.5kg');
    expect(rows[1].netWeight).toBe('3.0本');
  });

  /** 大王 10-09「単位は kg か 本だけ。空は kg、品名にタイヤなら本」。紙の伝票（PdfService）も同じ便で同じ口径にした（OCR と紙を揃える） */
  it('単位の無い行は、品名にタイヤを含めば本・それ以外は kg（紙の伝票と同じ）', () => {
    const rows = counterDisplayItems([
      { productName: 'タイヤ大', netWeight: '2', emptyWeight: '1', unit: null },
      { productName: '鉄スクラップ H2', netWeight: '640.0', unit: null },
      { productName: 'タイヤ小', netWeight: '3', unit: '　' },
    ]);
    expect(rows[0].netWeight).toBe('2.0本');
    expect(rows[0].emptyWeight).toBe('1.0本');
    expect(rows[1].netWeight).toBe('640.0kg');
    expect(rows[2].netWeight).toBe('3.0本');
  });

  it('金額と単価には ¥ と桁区切りを付ける', () => {
    const [row] = counterDisplayItems([
      { productName: '銅', netWeight: '1', unitPrice: '1180', amount: 151630 },
    ]);
    expect(row.unitPrice).toBe('¥1,180');
    expect(row.amount).toBe('¥151,630');
  });

  // 2026-10-01: この画面は同版 PDF の表記に揃える（共有 money.ts は変えない）。
  it('控除の行（負の金額）は PDF の ¥- 表記に揃える', () => {
    const [row] = counterDisplayItems([{ productName: '運賃', amount: -3000 }]);
    expect(row.amount).toBe('¥-3,000');
    expect(row.netWeight).toBeUndefined();   // 重量なしの調整行
  });

  it('値引き行（負の単価）も同じ形', () => {
    const [row] = counterDisplayItems([
      { productName: 'ダスト費', netWeight: '10', unitPrice: '-500', amount: -5000 },
    ]);
    expect(row.unitPrice).toBe('¥-500');
    expect(row.amount).toBe('¥-5,000');
  });

  it('数として読めない金額は ¥NaN ではなく「-」', () => {
    const [row] = counterDisplayItems([{ productName: '銅', amount: 'abc' as unknown as number }]);
    expect(row.amount).toBe('-');
  });

  it('品名が空の枠は落とす（入力枠は常に 10 行ある）', () => {
    expect(counterDisplayItems([
      { productName: '', netWeight: '5' },
      { productName: '   ', netWeight: '5' },
      { productName: '銅', netWeight: '5' },
    ])).toHaveLength(1);
  });

  describe('counterDisplayTotal（合計も明細と同じ口径）', () => {
    it('負の合計も PDF と同じ表記', () => {
      expect(counterDisplayTotal(-3000)).toBe('¥-3,000');
    });
    it('通常の合計', () => {
      expect(counterDisplayTotal(155530)).toBe('¥155,530');
      expect(counterDisplayTotal('155530')).toBe('¥155,530');
    });
    it('0 は ¥0（帯は出す）', () => {
      expect(counterDisplayTotal(0)).toBe('¥0');
    });
    it('値が無ければ undefined（帯を出さない）', () => {
      expect(counterDisplayTotal(null)).toBeUndefined();
      expect(counterDisplayTotal(undefined)).toBeUndefined();
      expect(counterDisplayTotal('')).toBeUndefined();
    });
  });
});
