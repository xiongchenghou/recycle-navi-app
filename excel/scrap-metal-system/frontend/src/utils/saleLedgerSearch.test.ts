import { describe, expect, it } from 'vitest';
import { ledgerHitView, ledgerSearchHits, ledgerSearchKey, ledgerSearchParams, parseLedgerSearch, samePlate, searchableOf, type SearchableRow } from './saleLedgerSearch';
import type { SlipGroup } from './saleInspection';
import type { InspectionSlip } from '../api/salesRecords';

const none = { amount: null, slipNo: null, plate: null, text: null };

describe('parseLedgerSearch（検索欄の字を 4 通りに読む）', () => {
  it('空・空白だけは検索しない', () => {
    expect([parseLedgerSearch(''), parseLedgerSearch('　 '), parseLedgerSearch(null), parseLedgerSearch(undefined)]).toEqual([null, null, null, null]);
  });
  it('数字だけは 2 通りに読む: 1〜4 桁＝車番＋金額／5 桁以上＝伝票番号＋金額（線主 11-12 の口径）', () => {
    expect(parseLedgerSearch('539759')).toEqual({ ...none, raw: '539759', amount: { lo: 539759, hi: 539759 }, slipNo: 539759 });
    expect(parseLedgerSearch('10051')).toEqual({ ...none, raw: '10051', amount: { lo: 10051, hi: 10051 }, slipNo: 10051 });
    // 4 桁までは伝票番号として読まない（番号は 5 桁から）
    expect(parseLedgerSearch(' 5678 ')).toEqual({ ...none, raw: '5678', amount: { lo: 5678, hi: 5678 }, plate: '5678' });
    // 車番は頭の 0 を落として比べる（0012 と 12 は同じ車）
    expect(parseLedgerSearch('0012')?.plate).toBe('12');
    expect(parseLedgerSearch('12345')?.plate).toBeNull();
    // 車番 0 は「番号なし」なので車番としては探さない（後端は 1〜9999 だけを受ける）。金額 0 円としては探す
    expect(parseLedgerSearch('0')).toEqual({ ...none, raw: '0', amount: { lo: 0, hi: 0 } });
    expect(parseLedgerSearch('0000')?.plate).toBeNull();
    // 4 桁以下の番号を探すなら No. を付ける
    expect(parseLedgerSearch('No.512')).toEqual({ ...none, raw: 'No.512', slipNo: 512 });
  });
  it('全角の数字・記号は半角にして読む', () => {
    expect(parseLedgerSearch('５３９７５９')).toEqual(parseLedgerSearch('539759'));
    expect(parseLedgerSearch('￥５３９，７５９')).toEqual({ ...none, raw: '¥539,759', amount: { lo: 539759, hi: 539759 } });
    expect(parseLedgerSearch('Ｎｏ．１００５１２')).toEqual({ ...none, raw: 'No.100512', slipNo: 100512 });
  });
  it('¥・桁区切り・「円」が付いていれば金額としてだけ読む（1 円も違わない）', () => {
    for (const s of ['¥539,759', '539,759', '539759円', '¥539759', '\\539,759']) {
      expect(parseLedgerSearch(s)).toEqual({ ...none, raw: s, amount: { lo: 539759, hi: 539759 } });
    }
  });
  it('伝票番号の上限（integer）を超える数は番号として送らない（送ると後端が 400 を返し「読み込み失敗」と出てしまう）', () => {
    // ちょうど上限は番号でも探す
    expect(parseLedgerSearch('2147483647')).toEqual({ ...none, raw: '2147483647', amount: { lo: 2147483647, hi: 2147483647 }, slipNo: 2147483647 });
    // 1 つ超えたら金額としてだけ
    expect(parseLedgerSearch('2147483648')).toEqual({ ...none, raw: '2147483648', amount: { lo: 2147483648, hi: 2147483648 } });
    expect(ledgerSearchParams(parseLedgerSearch('9999999999')!)).toEqual({ amountLo: 9999999999, amountHi: 9999999999 });
    // No. 付きは番号としてしか読まないので、在り得ない番号は字として探す（0 件と言う・失敗とは言わない）
    expect(parseLedgerSearch('No.2147483647')).toEqual({ ...none, raw: 'No.2147483647', slipNo: 2147483647 });
    expect(parseLedgerSearch('No.2147483648')).toEqual({ ...none, raw: 'No.2147483648', text: 'no.2147483648' });
    expect(ledgerSearchParams(parseLedgerSearch('#9999999999')!)).toEqual({ text: '#9999999999' });
  });
  it('「No.」「#」が付いていれば伝票番号としてだけ読む', () => {
    for (const s of ['No.100512', 'no100512', 'NO. 100512', '#100512', '№100512']) {
      expect(parseLedgerSearch(s)).toMatchObject({ ...none, slipNo: 100512 });
    }
  });
  it('「53万」は 53 万台（530,000〜539,999）。小数を打てばその桁まで絞る', () => {
    expect(parseLedgerSearch('53万')).toEqual({ ...none, raw: '53万', amount: { lo: 530000, hi: 539999 } });
    expect(parseLedgerSearch('53万円')?.amount).toEqual({ lo: 530000, hi: 539999 });
    expect(parseLedgerSearch('53.9万')?.amount).toEqual({ lo: 539000, hi: 539999 });
    expect(parseLedgerSearch('53.97万')?.amount).toEqual({ lo: 539700, hi: 539799 });
    expect(parseLedgerSearch('53.9759万')?.amount).toEqual({ lo: 539759, hi: 539759 });
    expect(parseLedgerSearch('0.5万')?.amount).toEqual({ lo: 5000, hi: 5999 });
  });
  it('それ以外は品名（小文字にして含むかで探す）。崩れた数は品名として読み、金額にしない', () => {
    expect(parseLedgerSearch('アルミ')).toEqual({ ...none, raw: 'アルミ', text: 'アルミ' });
    expect(parseLedgerSearch('H2')).toEqual({ ...none, raw: 'H2', text: 'h2' });
    // 半角カナは全角へ寄せる
    expect(parseLedgerSearch('ｱﾙﾐ')?.text).toBe('アルミ');
    expect(parseLedgerSearch('53,97')).toEqual({ ...none, raw: '53,97', text: '53,97' });
    expect(parseLedgerSearch('12345678901')).toEqual({ ...none, raw: '12345678901', text: '12345678901' });
    expect(parseLedgerSearch('-500')?.amount).toBeNull();
  });
});

describe('ledgerSearchHits（組のどこに当たったか）', () => {
  const row: SearchableRow = {
    total: 539759,
    slips: [
      { slipNo: 100512, total: 424424, plateNo: '5678', productNames: ['アルミ缶', 'アルミサッシ'] },
      { slipNo: 100513, total: 115335, plateNo: '0', productNames: ['アルミ缶', 'H2'] },
    ],
    payments: [{ paymentId: 9, amount: 538879, date: '2026-11-30' }, { paymentId: 9, amount: 538879, date: '2026-11-30' }],
  };
  const hits = (s: string) => ledgerSearchHits(row, parseLedgerSearch(s)!);

  it('金額は組の合計・1 枚の伝票の合計・入金 1 回の額の 3 つを見る', () => {
    expect(hits('539759')).toEqual([{ kind: 'total', amount: 539759 }]);
    expect(hits('¥115,335')).toEqual([{ kind: 'slipTotal', slipNo: 100513, amount: 115335 }]);
    // 同じ入金が 2 枚の伝票に出ていても 1 回だけ言う
    expect(hits('538879')).toEqual([{ kind: 'payment', paymentId: 9, amount: 538879, date: '2026-11-30' }]);
    expect(hits('539758')).toEqual([]);
  });
  it('仕切書の合計（紙の数字）でも当たる。組の合計と同じ額なら両方言う', () => {
    const withPaper: SearchableRow = { ...row, statement: 539900 };
    expect(ledgerSearchHits(withPaper, parseLedgerSearch('539900')!)).toEqual([{ kind: 'statement', amount: 539900 }]);
    expect(ledgerSearchHits({ ...row, statement: 539759 }, parseLedgerSearch('539759')!)).toEqual([{ kind: 'total', amount: 539759 }, { kind: 'statement', amount: 539759 }]);
    // 打っていない（null）仕切書は 0 円として当てない
    expect(ledgerSearchHits({ ...row, statement: null }, parseLedgerSearch('0')!)).toEqual([]);
  });
  it('画面の計算と違う「保存の合計」で当たる伝票は、保存の額で返す（後端が見つけた組を黙って落とさない）', () => {
    const legacy: SearchableRow = { total: 1000, slips: [{ slipNo: 49001, total: 1000, saved: 1003, plateNo: null, productNames: [] }], payments: [] };
    expect(ledgerSearchHits(legacy, parseLedgerSearch('1003円')!)).toEqual([{ kind: 'total', amount: 1003 }]);
    expect(ledgerSearchHits(legacy, parseLedgerSearch('1000円')!)).toEqual([{ kind: 'total', amount: 1000 }]);
    const two: SearchableRow = { total: 3000, slips: [{ slipNo: 49001, total: 1000, saved: 1003, plateNo: null, productNames: [] }, { slipNo: 49002, total: 2000, saved: 2000, plateNo: null, productNames: [] }], payments: [] };
    expect(ledgerSearchHits(two, parseLedgerSearch('1003円')!)).toEqual([{ kind: 'slipTotal', slipNo: 49001, amount: 1003 }]);
    expect(ledgerSearchHits(two, parseLedgerSearch('3003円')!)).toEqual([{ kind: 'total', amount: 3003 }]);
    // 保存の額が 1 枚でも分からなければ、保存の合計としては当てない
    const unknown: SearchableRow = { total: 3000, slips: [{ ...two.slips[0], saved: null }, two.slips[1]], payments: [] };
    expect(ledgerSearchHits(unknown, parseLedgerSearch('2000円')!)).toEqual([{ kind: 'slipTotal', slipNo: 49002, amount: 2000 }]);
    expect(ledgerSearchHits(unknown, parseLedgerSearch('3003円')!)).toEqual([]);
  });
  it('「53万」は組の合計と入金の両方に当たる（範囲）', () => {
    expect(hits('53万')).toEqual([{ kind: 'total', amount: 539759 }, { kind: 'payment', paymentId: 9, amount: 538879, date: '2026-11-30' }]);
    expect(hits('54万')).toEqual([]);
  });
  it('伝票が 1 枚の組は、組の合計だけを言う（同じ数を 2 度言わない）', () => {
    const one: SearchableRow = { total: 115335, slips: [row.slips[1]], payments: [] };
    expect(ledgerSearchHits(one, parseLedgerSearch('115335')!)).toEqual([{ kind: 'total', amount: 115335 }]);
  });
  it('数字だけは伝票番号（5 桁以上）・車番（4 桁まで）でも当たる。No. を付ければ番号だけ', () => {
    expect(hits('100512')).toEqual([{ kind: 'slipNo', slipNo: 100512 }]);
    expect(hits('5678')).toEqual([{ kind: 'plate', plate: '5678' }]);
    expect(hits('No.5678')).toEqual([]);
    // 4 桁の数字は伝票番号としては当てない（番号 5678 の伝票があっても、車番と金額だけ）
    expect(ledgerSearchHits({ total: 1, slips: [{ slipNo: 5678, total: 1, plateNo: '9', productNames: [] }], payments: [] }, parseLedgerSearch('5678')!)).toEqual([]);
    // 車番 0・空は「無い」ので当てない
    expect(hits('0')).toEqual([]);
  });
  it('品名は含むかで探し、同じ品名は 1 度だけ', () => {
    expect(hits('アルミ')).toEqual([{ kind: 'product', name: 'アルミ缶' }, { kind: 'product', name: 'アルミサッシ' }]);
    expect(hits('h2')).toEqual([{ kind: 'product', name: 'H2' }]);
    expect(hits('銅')).toEqual([]);
  });
});

describe('ledgerSearchParams・ledgerSearchKey（後端へ渡す形と、読み直すかどうか）', () => {
  it('読めた物だけを載せる', () => {
    expect(ledgerSearchParams(parseLedgerSearch('5678')!)).toEqual({ amountLo: 5678, amountHi: 5678, plate: '5678' });
    expect(ledgerSearchParams(parseLedgerSearch('100512')!)).toEqual({ amountLo: 100512, amountHi: 100512, slipNo: 100512 });
    expect(ledgerSearchParams(parseLedgerSearch('53万')!)).toEqual({ amountLo: 530000, amountHi: 539999 });
    expect(ledgerSearchParams(parseLedgerSearch('No.100512')!)).toEqual({ slipNo: 100512 });
    expect(ledgerSearchParams(parseLedgerSearch('アルミ')!)).toEqual({ text: 'アルミ' });
  });
  it('打ち方が違っても読みが同じなら同じ鍵。読みが違えば違う鍵。空は空', () => {
    expect(ledgerSearchKey(parseLedgerSearch('¥539,759'))).toBe(ledgerSearchKey(parseLedgerSearch('539759円')));
    expect(ledgerSearchKey(parseLedgerSearch('539759'))).not.toBe(ledgerSearchKey(parseLedgerSearch('¥539,759')));
    expect(ledgerSearchKey(parseLedgerSearch(' '))).toBe('');
  });
  it('探す範囲（選んでいる買主・品目）も後端へ渡す。選んでいなければ載せない', () => {
    const q = parseLedgerSearch('53万')!;
    expect(ledgerSearchParams(q, { customerId: 11, productName: 'アルミ缶' })).toEqual({ amountLo: 530000, amountHi: 539999, customerId: 11, productName: 'アルミ缶' });
    expect(ledgerSearchParams(q, { customerId: null, productName: null })).toEqual({ amountLo: 530000, amountHi: 539999 });
    expect(ledgerSearchParams(q, { customerId: null, productName: '' })).toEqual({ amountLo: 530000, amountHi: 539999 });
  });
  it('範囲が違えば違う鍵（買主を替えたら、前の範囲の件数を今の件数として見せない）。範囲なしは今までの鍵と同じ', () => {
    const q = parseLedgerSearch('53万');
    expect(ledgerSearchKey(q, { customerId: 11, productName: null })).not.toBe(ledgerSearchKey(q, { customerId: 12, productName: null }));
    expect(ledgerSearchKey(q, { customerId: 11, productName: null })).not.toBe(ledgerSearchKey(q));
    expect(ledgerSearchKey(q, { customerId: null, productName: 'アルミ缶' })).not.toBe(ledgerSearchKey(q));
    expect(ledgerSearchKey(q, { customerId: null, productName: null })).toBe(ledgerSearchKey(q));
    expect(ledgerSearchKey(null, { customerId: 11, productName: null })).toBe('');
  });
});

describe('searchableOf（後端が返した組を、検索に当てる形へ）', () => {
  const item = (name: string, kg: number, price: number) => ({ id: 1, lineNo: 1, productId: 1, productName: name, grossWeight: kg, emptyWeight: 0, dustRate: 0,
    dustDeduction: 0, weightDeduction: 0, netWeight: kg, unitPrice: price, priceTaxMode: 'EXCL', amount: Math.floor(kg * price), unit: 'kg', splitOfLineNo: null });
  const slip = (id: number, items: ReturnType<typeof item>[], o: Partial<InspectionSlip> = {}) => ({ slipId: id, slipNo: 100500 + id, transactionDate: '2026-11-09T10:00:00', customerId: 7,
    customerName: '架空買主', plateNo: '5678', status: 'PRINTED', version: 1, taxRate: 10, taxAmount: 0, totalAmount: 0, inSales: true, legacy: false, lock: null,
    checkedAt: null, checkedBy: null, baselineJson: null, items, ...o }) as unknown as InspectionSlip;
  // 入金 1 回の額（amount）と、その伝票へ充てた額（allocated）は別の数。探すのは通帳に載る額＝amount
  const pay = (paymentId: number, amount: number, allocated: number) => ({ paymentId, paymentDate: '2026-11-30', method: 'BANK_TRANSFER', amount, allocated, operatorName: null, notes: null });

  it('合計は今の明細で計算する（外税 10%）。保存の額・入金（同じ入金は 1 回）・仕切書の合計も運ぶ', () => {
    const g: SlipGroup = { key: '2026-11-09|7', date: '2026-11-09', customerId: 7, customerName: '架空買主', slips: [
      slip(1, [item('アルミ缶', 1820, 212)], { totalAmount: 424424, receivable: { shipmentId: 1, shipmentNo: null, total: 424424, paid: 424424, dueDate: null, status: 'paid', invoiced: false, payments: [pay(9, 538879, 424424)] } }),
      slip(2, [item('アルミサッシ', 349.5, 300)], { totalAmount: 115335, receivable: { shipmentId: 2, shipmentNo: null, total: 115335, paid: 114455, dueDate: null, status: 'partial_paid', invoiced: false, payments: [pay(9, 538879, 114455)] } }),
    ] };
    const row = searchableOf(g, 539900);
    expect(row.total).toBe(424424 + 115335);
    expect(row.slips).toEqual([
      { slipNo: 100501, total: 424424, saved: 424424, plateNo: '5678', productNames: ['アルミ缶'] },
      { slipNo: 100502, total: 115335, saved: 115335, plateNo: '5678', productNames: ['アルミサッシ'] },
    ]);
    expect(row.payments).toEqual([{ paymentId: 9, amount: 538879, date: '2026-11-30' }]);
    expect(row.statement).toBe(539900);
  });
});

describe('ledgerHitView（当たった所を 1 行でどう見せるか）', () => {
  it('行に出ている値（合計・車番・品名）はその場で黄色・出ていない値は notes へ', () => {
    const view = ledgerHitView([
      { kind: 'total', amount: 539759 }, { kind: 'slipTotal', slipNo: 100513, amount: 115335 }, { kind: 'payment', paymentId: 9, amount: 538879, date: '2026-11-30' },
      { kind: 'statement', amount: 539900 }, { kind: 'slipNo', slipNo: 100512 }, { kind: 'plate', plate: '5678' }, { kind: 'product', name: 'アルミ缶' }, { kind: 'product', name: 'アルミサッシ' },
    ], 539759);
    expect(view.total).toBe(539759);
    expect(view.plate).toBe('5678');
    expect(view.product).toBe('アルミ缶');
    expect(view.notes.map(n => n.kind)).toEqual(['slipTotal', 'payment', 'statement', 'slipNo']);
  });
  it('合計が今の画面の額と違えば黄色にしない（直して額が変わった・保存の額で当たった）。理由は notes に残す', () => {
    const view = ledgerHitView([{ kind: 'total', amount: 1003 }], 1000);
    expect(view.total).toBeNull();
    expect(view.notes).toEqual([{ kind: 'total', amount: 1003 }]);
  });
  it('samePlate: 頭の 0・前後の字を除いて比べる', () => {
    expect([samePlate('5678', '5678'), samePlate('0012', '12'), samePlate('—', '12'), samePlate('5678', null), samePlate('567', '5678')]).toEqual([true, true, false, false, false]);
  });
});
