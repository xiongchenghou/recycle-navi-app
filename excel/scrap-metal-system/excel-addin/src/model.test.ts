import { describe, expect, it } from 'vitest';
import { applyServerSlip, computeLine, computeTotals, emptyLine, newDraft, saleRate, toCreateRequest, validateForSave, unpricedRows, unpricedNote, isSlipLine } from './model';

const line = (o: Partial<ReturnType<typeof newDraft>['lines'][0]>) => ({ ...newDraft('x').lines[0], ...o });

describe('面板の金額（Web と同じ calculation.ts を使う）', () => {
  it('草稿の 1 行目: 1820-1240, ダスト5% → 引 29.00・正味 551・¥22,040', () => {
    const c = computeLine(line({ productName: '鉄くず', gross: 1820, tare: 1240, dustRate: 5, unitPrice: 40 }), 'PURCHASE');
    expect(c).toEqual({ dustDeduction: 29, netWeight: 551, amount: 22040 });
  });

  it('買取は行ごとに 5 円切下（Web useSlipTabStore・後端 6c107a0a6 と同じ・統括窗「照建议」）', () => {
    const c = computeLine(line({ productName: '雑線', gross: 10.3, unitPrice: 267 }), 'PURCHASE'); // 2750.1 → 2750
    expect(c.amount).toBe(2750);
    const c2 = computeLine(line({ productName: '雑線', gross: 1, unitPrice: 33 }), 'PURCHASE');
    expect(c2.amount).toBe(30);
  });

  it('実例: 116.85kg × ¥33 → ¥3,855（後端で ¥3,856 と食い違った組）', () => {
    const d = newDraft('x');
    d.lines = [line({ productName: '雑線', gross: 116.85, unitPrice: 33 })];
    expect(computeLine(d.lines[0], 'PURCHASE').amount).toBe(3855);
    expect(computeTotals(d).totalAmount).toBe(3855);
  });

  it('2 行 116.95kg × ¥33 → 各行 3,855・合計 ¥7,710（合計だけ切ると 7,715 になる）', () => {
    const d = newDraft('x');
    d.lines = [line({ productName: 'a', gross: 116.95, unitPrice: 33 }), line({ productName: 'b', gross: 116.95, unitPrice: 33 })];
    expect(d.lines.map((l) => computeLine(l, 'PURCHASE').amount)).toEqual([3855, 3855]);
    expect(computeTotals(d).totalAmount).toBe(7710);
  });

  it('保存後の照合も行ごと 5 円切下で比べる（系統 3,855 を「ずれ」と言わない）', () => {
    const d = newDraft('x');
    d.customerName = 'A';
    d.lines = [line({ productName: '雑線', gross: 116.85, unitPrice: 33 })];
    const s = applyServerSlip(d, { id: 1, slipNo: 9001, totalAmount: 3855, taxAmount: 350, totalNetWeight: 116.85,
      items: [{ dustDeduction: 0, netWeight: 116.85, amount: 3855 }] });
    expect(s.saved!.mismatch).toEqual([]);
  });

  it('販売は行の 5 円切下をしない（今まで通り）', () => {
    expect(computeLine(line({ productName: '雑線', gross: 1, unitPrice: 33 }), 'SALE').amount).toBe(33);
  });

  it('合計は 5 円向下取整・内税逆算（SlipTaxCalculator.compute と同じ）', () => {
    const d = newDraft('x');
    d.lines = [line({ productName: 'a', gross: 1, unitPrice: 33 }), line({ productName: 'b', gross: 1, unitPrice: 41 })];
    const t = computeTotals(d);
    expect(t.totalAmount).toBe(70); // 行 30+40 → 70
    expect(t.taxAmount).toBe(6); // round(70*10/110)=6.36→6
  });

  it('空の行は合計にも送信にも入らない', () => {
    const d = newDraft('x');
    d.customerName = 'サンプル';
    d.lines = [line({ productName: '鉄', gross: 100, unitPrice: 40 }), line({})];
    expect(computeTotals(d).totalAmount).toBe(4000);
    expect(toCreateRequest(d, 9001, '2026-11-17').items).toHaveLength(1);
  });
});

describe('送信の形', () => {
  it('正味・金額は送らない（後端が算出し直す）。番号は押さえた番号', () => {
    const d = newDraft('cid');
    d.customerName = ' サンプル工業 ';
    d.plateNo = '300さ1234';
    d.lines = [line({ productId: 7, productName: '鉄くず', gross: 1820, tare: 1240, dustRate: 5, unitPrice: 40 })];
    const r = toCreateRequest(d, 100412, '2026-11-17');
    expect(r).toMatchObject({ slipNo: 100412, slipType: 'PURCHASE', paymentMethod: 'CASH', customerName: 'サンプル工業', plateNo: '300さ1234' });
    expect(r.items[0]).toEqual({ productId: 7, productName: '鉄くず', grossWeight: 1820, emptyWeight: 1240, dustRate: 5, weightDeduction: 0, unitPrice: 40 });
    expect(r.items[0]).not.toHaveProperty('amount');
    expect(r.items[0]).not.toHaveProperty('netWeight');
  });

  it('名前なし・品目なし・皮重 > 総重量は保存前に止める', () => {
    const d = newDraft('x');
    expect(validateForSave(d)).toEqual(['お客様の名前を入れてください', '品目が 1 行もありません']);
    d.customerName = 'A';
    d.lines = [line({ productId: 1, productName: '鉄', gross: 10, tare: 20, unitPrice: 30 })];
    expect(validateForSave(d)).toEqual(['1 行目: 皮重が総重量より大きい']);
  });
});

describe('保存後はサーバーの金額で上書き', () => {
  it('一致すれば mismatch は空、合計はサーバー値', () => {
    const d = newDraft('x');
    d.customerName = 'A';
    d.lines = [line({ productName: '鉄', gross: 100, unitPrice: 40 }), line({})];
    const s = applyServerSlip(d, { id: 5, slipNo: 9001, version: 0, totalAmount: '4000', taxAmount: '364', totalNetWeight: '100.00',
      items: [{ dustDeduction: '0', netWeight: '100.00', amount: '4000' }] });
    expect(s.saved).toMatchObject({ id: 5, totalAmount: 4000, taxAmount: 364, mismatch: [] });
    expect(s.lines).toHaveLength(1);
    expect(computeTotals(s).totalAmount).toBe(4000);
  });

  it('サーバーが違う金額を返したら黙らず名乗る（表示はサーバー値）', () => {
    const d = newDraft('x');
    d.customerName = 'A';
    d.lines = [line({ productName: '鉄', gross: 100, unitPrice: 40 })];
    const s = applyServerSlip(d, { id: 5, slipNo: 9001, totalAmount: 3995, taxAmount: 363, totalNetWeight: 100,
      items: [{ dustDeduction: 0, netWeight: 100, amount: 3995 }] });
    expect(s.saved!.mismatch).toEqual(['1 行目の金額: 面板 ¥4000 → 系統 ¥3995', '合計: 面板 ¥4000 → 系統 ¥3995']);
    expect(computeLine(s.lines[0], s.slipType).amount).toBe(3995);
    expect(computeTotals(s)).toEqual({ totalNetWeight: 100, totalAmount: 3995, taxAmount: 363 });
  });
});

describe('備考', () => {
  it('前後の空白を落として送る・空なら送らない', () => {
    const d = newDraft('c');
    d.customerName = '甲';
    d.lines = [{ ...emptyLine(), productName: '鉄', gross: 10, unitPrice: 40 }];
    expect(toCreateRequest(d, 1, '2026-11-17').remarks).toBeUndefined();
    d.remarks = ' 再計量 ';
    expect(toCreateRequest(d, 1, '2026-11-17').remarks).toBe('再計量');
  });
});

describe('販売の売値', () => {
  it('単価 0 の販売の行は伝票に入らない（Web と同じ。0 円で売らない）', () => {
    const d = { ...newDraft('c'), customerName: '甲', slipType: 'SALE' as const };
    d.lines = [{ ...emptyLine(), productId: 2, productName: '架空銅', gross: 10 }, { ...emptyLine(), productId: 1, productName: '架空鉄', gross: 10, unitPrice: 40 }];
    expect(validateForSave(d)).toEqual([]);
    expect(toCreateRequest(d, 1, '2026-11-18').items.map((x) => x.productName)).toEqual(['架空鉄']);
  });

  it('品目から選んでいない行（打った字だけ）は保存させない', () => {
    const d = { ...newDraft('c'), customerName: '甲' };
    d.lines = [{ ...emptyLine(), productName: '打っただけ', gross: 10, unitPrice: 5 }];
    expect(validateForSave(d)).toEqual(['1 行目: 品名は品目一覧から選んでください']);
    d.lines = [{ ...emptyLine(), productId: 3, productName: '架空鉄', gross: 10, unitPrice: 5 }];
    expect(validateForSave(d)).toEqual([]);
  });
});

describe('販売の税率（客の販売税率・空は会社既定 10%）', () => {
  const sale = (taxRate?: number | null) => ({
    ...newDraft('c'), slipType: 'SALE' as const, taxRate,
    lines: [{ ...emptyLine(), productName: '鉄', gross: 1000, unitPrice: 45 }],
  });
  it('合計は calcSlipTotals(SALE, 和, 客の率) と同じ', () => {
    expect(computeTotals(sale(8))).toEqual({ totalNetWeight: 1000, totalAmount: 48600, taxAmount: 3600 });
    expect(computeTotals(sale(undefined)).taxAmount).toBe(4500);
    expect(computeTotals(sale(0)).taxAmount).toBe(0);
  });
  it('画面に出す率は後端と同じ正規化（空・負・100 超は 10）', () => {
    expect([8, 0, null, undefined, -1, 101].map((r) => saleRate(sale(r)))).toEqual([8, 0, 10, 10, 10, 10]);
  });
  it('販売で率が分かっている時だけ送る（空なら後端が客の率で決める）', () => {
    expect(toCreateRequest(sale(8), 1, '2026-11-17').taxRate).toBe(8);
    expect(toCreateRequest(sale(undefined), 1, '2026-11-17').taxRate).toBeUndefined();
    expect(toCreateRequest({ ...sale(8), slipType: 'PURCHASE' }, 1, '2026-11-17').taxRate).toBeUndefined();
  });
  it('保存後はサーバーの税率を持つ', () => {
    const s = applyServerSlip(sale(undefined), { id: 1, slipNo: 5, totalAmount: 48600, taxAmount: 3600, taxRate: 8, items: [{ amount: 45000 }] });
    expect(s.taxRate).toBe(8);
    expect(s.saved!.mismatch).toEqual(['合計: 面板 ¥49500 → 系統 ¥48600']);
  });
});

describe('単価未入力の行は伝票に入らない（Web と同じ・統括窗 11-18）', () => {
  const d = { ...newDraft('c'), customerName: '甲' };
  d.lines = [
    { ...emptyLine(), productId: 1, productName: '架空鉄', gross: 10, unitPrice: 40 },
    { ...emptyLine(), productId: 2, productName: '架空銅', gross: 5, unitPrice: 0 },
    emptyLine(),
    { ...emptyLine(), productId: 2, productName: '架空銅', gross: 3, unitPrice: 0 },
    { ...emptyLine(), productId: 2, productName: '架空銅' },
  ];
  it('品名・重量あり・単価なしの行番号（空行・品名だけの行＝入力途中は数えない）', () => expect(unpricedRows(d)).toEqual([2, 4]));
  it('販売も同じ', () => expect(unpricedRows({ ...d, slipType: 'SALE' })).toEqual([2, 4]));
  it('送る行に入らない', () => expect(toCreateRequest(d, 1, '2026-11-18').items.map((x) => x.unitPrice)).toEqual([40, 0]));
  it('合計（重量も）に入らない', () => expect(computeTotals(d).totalNetWeight).toBe(10));
  it('isSlipLine', () => expect(d.lines.map(isSlipLine)).toEqual([true, false, false, false, true]));
  it('全部が単価なしなら保存させない', () => expect(validateForSave({ ...d, lines: [d.lines[1]] }).join()).toContain('品目が 1 行もありません'));
  it('文言は Web（ja-JP slip.note.unpricedRows）と同じ', () => expect(unpricedNote(2)).toBe('単価未入力の行 2 件は伝票に入りません'));
});

describe('7 行を超えた伝票の合計は 1 枚ずつ算出して足す（後端は続き伝票を 1 枚ずつ計算する）', () => {
  it('販売 8 行（5＋3）: 外税は 1 枚ずつ丸めるので、全行まとめた丸めとは違うことがある', async () => {
    const { calcSlipTotals } = await import('@calc');
    const d = newDraft('x');
    d.slipType = 'SALE';
    d.taxRate = 10;
    d.lines = Array.from({ length: 8 }, (_, i) => line({ productName: `p${i}`, productId: i + 1, gross: 1, unitPrice: 3 }));
    const sheet = (n: number) => calcSlipTotals('SALE', 3 * n, 10);
    const want = { totalAmount: sheet(5).totalAmount + sheet(3).totalAmount, taxAmount: sheet(5).taxAmount + sheet(3).taxAmount };
    expect(want).not.toEqual(calcSlipTotals('SALE', 24, 10)); // 例として意味がある（違いが出る組）
    expect(computeTotals(d)).toMatchObject(want);
  });
});

describe('保存後: 続き伝票の組をまとめて面板に載せる', () => {
  it('3 枚の返事 → 明細は全 15 行に系統の値・合計は 3 枚の和・枚ごとの id と番号を持つ・ずれなし', async () => {
    const { calcSlipTotals, calculateLine } = await import('@calc');
    const d = newDraft('x');
    d.customerName = 'A';
    d.lines = Array.from({ length: 15 }, (_, i) => line({ productName: `p${i}`, productId: i + 1, gross: 116.85 + i, unitPrice: 33 }));
    const sheets = [0, 1, 2].map((k) => {
      const items = d.lines.slice(k * 5, k * 5 + 5).map((l) => calculateLine(l.gross, 0, 0, 0, 33, true));
      const t = calcSlipTotals('PURCHASE', items.reduce((a, x) => a + x.amount, 0));
      return { id: 70 + k, slipNo: 38901 + k, version: 1, ...t, totalNetWeight: items.reduce((a, x) => a + x.netWeight, 0), items };
    });
    const s = applyServerSlip(d, sheets[0], sheets);
    expect(s.saved!.mismatch).toEqual([]);
    expect(s.saved!.totalAmount).toBe(sheets.reduce((a, x) => a + x.totalAmount, 0));
    expect(s.saved!.sheets).toEqual([{ id: 70, slipNo: 38901 }, { id: 71, slipNo: 38902 }, { id: 72, slipNo: 38903 }]);
    expect(s.lines.every((l) => l.server)).toBe(true);
    expect(s.slipNo).toBe(38901);
  });
  it('1 枚なら sheets も 1 枚（今までと同じ）', () => {
    const d = newDraft('x');
    d.customerName = 'A';
    d.lines = [line({ productName: '鉄', productId: 1, gross: 100, unitPrice: 40 })];
    const s = applyServerSlip(d, { id: 5, slipNo: 9001, totalAmount: 4000, taxAmount: 364, totalNetWeight: 100, items: [{ dustDeduction: 0, netWeight: 100, amount: 4000 }] });
    expect(s.saved!.sheets).toEqual([{ id: 5, slipNo: 9001 }]);
  });
});
