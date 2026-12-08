import { describe, expect, it } from 'vitest';
import { emptyLine, newDraft } from './model';
import { canPay, copyToNextEmpty, gridNext, pickProduct, productEnter, PICK_FROM_LIST, salePriceSource, setCustomer, setPrice, switchType } from './slipEdit';

const tetsu = { id: 1, name: '架空鉄', unitPrice: 43, salePrice: 50, dustRate: 0 };
const dou = { id: 2, name: '架空銅', unitPrice: 900, salePrice: null, dustRate: 3 };
const P = [tetsu, dou];

function three() {
  const d = newDraft('c');
  d.lines = [pickProduct(emptyLine(), tetsu, 'PURCHASE'), pickProduct(emptyLine(), dou, 'PURCHASE'), setPrice(pickProduct(emptyLine(), tetsu, 'PURCHASE'), 60)];
  return d;
}

describe('単価（Web の開単と同じ）', () => {
  it('品名を選ぶと 買取は買値・ダスト率も品目から／販売は売値', () => {
    expect(pickProduct(emptyLine(), dou, 'PURCHASE')).toMatchObject({ productId: 2, unitPrice: 900, dustRate: 3, priceByHand: false });
    expect(pickProduct(emptyLine(), tetsu, 'SALE').unitPrice).toBe(50);
    expect(pickProduct(emptyLine(), dou, 'SALE').unitPrice).toBe(0);
  });
  it('販売へ: 買値の行は売値へ、売値の無い行は空へ、手で打った行はそのまま', () => {
    const r = switchType(three(), 'SALE', P);
    expect(r.draft.lines.map((l) => l.unitPrice)).toEqual([50, 0, 60]);
    expect(r).toMatchObject({ repriced: 1, blanked: 1 });
  });
  it('買取へ戻すと元の買値・手で打った行は変わらない', () => {
    const r = switchType(switchType(three(), 'SALE', P).draft, 'PURCHASE', P);
    expect(r.draft.lines.map((l) => l.unitPrice)).toEqual([43, 900, 60]);
  });
  it('販売にすると支払は現金に戻す（販売の支払方法は選べない）', () => {
    const d = setCustomer(three(), { id: 5, name: '甲' });
    d.paymentMethod = 'MONTHLY';
    expect(switchType(d, 'SALE', P).draft.paymentMethod).toBe('CASH');
  });
});

describe('支払方法', () => {
  it('月結・振込は登録済みのお客様の買取だけ', () => {
    const d = newDraft('c');
    expect(canPay(d, 'CASH')).toBe(true);
    expect(canPay(d, 'MONTHLY')).toBe(false);
    const k = setCustomer(d, { id: 5, name: '甲' });
    expect(canPay(k, 'TRANSFER')).toBe(true);
    expect(canPay({ ...k, slipType: 'SALE' }, 'TRANSFER')).toBe(false);
  });
  it('登録客を外したら月結は現金に戻る', () => {
    const k = { ...setCustomer(newDraft('c'), { id: 5, name: '甲' }), paymentMethod: 'MONTHLY' as const };
    const d = setCustomer(k, undefined, '乙');
    expect(d.customerId).toBeUndefined();
    expect(d.customerName).toBe('乙');
    expect(d.paymentMethod).toBe('CASH');
  });
});

describe('Enter の道筋（Web entryEnterRoute と同じ・大王 09-27: 総重量 → 次の行の総重量）', () => {
  it('主経路: 品名 → 総重量 → 次の行の総重量', () => {
    expect(gridNext('product', false)).toEqual({ col: 'gross', dRow: 0 });
    expect(gridNext('gross', false)).toEqual({ col: 'gross', dRow: 1 });
    expect(gridNext('price', false)).toEqual({ col: 'product', dRow: 1 });
  });
  it('細目の欄は右へ・重量引の次は単価', () => {
    expect(gridNext('tare', false)).toEqual({ col: 'dust', dRow: 0 });
    expect(gridNext('dust', false)).toEqual({ col: 'deduction', dRow: 0 });
    expect(gridNext('deduction', false)).toEqual({ col: 'price', dRow: 0 });
  });
  it('Shift+Enter は逆向き', () => {
    expect(gridNext('price', true)).toEqual({ col: 'gross', dRow: 0 });
    expect(gridNext('gross', true)).toEqual({ col: 'product', dRow: 0 });
    expect(gridNext('product', true)).toEqual({ col: 'price', dRow: -1 });
    expect(gridNext('dust', true)).toEqual({ col: 'tare', dRow: 0 });
  });
});

describe('販売の単価（Web と同じ: 売値 → その品目の前回売値 → 空）', () => {
  const refs = new Map([['架空銅', 1200]]);
  it('売値があれば売値・無ければ前回売値・どちらも無ければ空', () => {
    expect(pickProduct(emptyLine(), tetsu, 'SALE', refs).unitPrice).toBe(50);
    expect(pickProduct(emptyLine(), dou, 'SALE', refs).unitPrice).toBe(1200);
    expect(pickProduct(emptyLine(), dou, 'SALE').unitPrice).toBe(0);
    expect(salePriceSource(dou, refs)).toEqual({ price: 1200, source: 'LAST' });
    expect(salePriceSource(tetsu, refs)).toEqual({ price: 50, source: 'MASTER' });
    expect(salePriceSource(dou, null)).toBeNull();
  });
  it('販売の行にはダスト率を当てない（大王 10-24）・買取へ戻せば品目のダスト率', () => {
    expect(pickProduct(emptyLine(), dou, 'SALE', refs).dustRate).toBe(0);
    const d = newDraft('c');
    d.lines = [pickProduct(emptyLine(), dou, 'PURCHASE')];
    const sale = switchType(d, 'SALE', P, refs).draft;
    expect(sale.lines[0]).toMatchObject({ unitPrice: 1200, dustRate: 0 });
    expect(switchType(sale, 'PURCHASE', P, refs).draft.lines[0]).toMatchObject({ unitPrice: 900, dustRate: 3 });
  });
  it('手で打ったダスト率は区分を切り替えても残す', () => {
    const d = newDraft('c');
    d.lines = [{ ...pickProduct(emptyLine(), dou, 'PURCHASE'), dustRate: 7 }];
    expect(switchType(d, 'SALE', P, refs).draft.lines[0].dustRate).toBe(7);
  });
});

describe('次の空行にコピー（Web の ⧉）', () => {
  it('品名・単価・ダスト率だけを下の最初の空行へ。重量は写さない', () => {
    const d = newDraft('c');
    d.lines = [{ ...pickProduct(emptyLine(), dou, 'PURCHASE'), gross: 500, tare: 20 }, emptyLine(), emptyLine()];
    const r = copyToNextEmpty(d.lines, 0);
    expect(r?.row).toBe(1);
    expect(r?.lines[1]).toMatchObject({ productId: 2, productName: '架空銅', unitPrice: 900, dustRate: 3, gross: 0, tare: 0 });
    expect(r?.lines[0].gross).toBe(500);
  });
  it('空行が無ければ末尾に足す・品名の無い行は写さない', () => {
    const one = [pickProduct(emptyLine(), tetsu, 'PURCHASE')];
    expect(copyToNextEmpty(one, 0)?.row).toBe(1);
    expect(copyToNextEmpty([emptyLine()], 0)).toBeNull();
  });
});

describe('お客様の販売税率', () => {
  it('客を決めると客の率、外すと空（会社既定）', () => {
    const d = setCustomer(newDraft('c'), { id: 1, name: '甲', salesTaxRate: 8 });
    expect(d.taxRate).toBe(8);
    expect(setCustomer(d, undefined, '新客').taxRate).toBeUndefined();
    expect(setCustomer(d, { id: 2, name: '乙', salesTaxRate: null }).taxRate).toBeUndefined();
  });
});

describe('品名は品目から選ぶ（打った字は検索語・Enter は先頭候補・0 件は先へ進ませない）', () => {
  it('品目に決まっている行は先へ', () => expect(productEnter({ productId: 1, text: '架空鉄', hits: 1 })).toBe('next'));
  it('打った字に候補があれば候補を選ぶ', () => expect(productEnter({ productId: undefined, text: '架', hits: 2 })).toBe('pick'));
  it('0 件は止める', () => expect(productEnter({ productId: undefined, text: 'ないもの', hits: 0 })).toBe('reject'));
  it('空の品名は今まで通り（行の移動・保存は別で止める）', () => expect(productEnter({ productId: undefined, text: '  ', hits: 0 })).toBe('next'));
  it('止める文言', () => expect(PICK_FROM_LIST).toBe('品目一覧から選んでください'));
});
