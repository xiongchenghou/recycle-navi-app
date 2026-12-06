import { beforeEach, describe, expect, it } from 'vitest';
import fixturesJson from './fixtures/counterDetailsPdfParity.v1.json?raw';
import { counterDetailsSnapshot, counterPrintPageOf, counterRecordedPages } from './counterDetailsSnapshot';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { emptySlipFormItem, type Slip, type SlipTabState } from '../types';
import { parseCounterDisplay } from './counterTablet';

interface Fixture {
  id: string;
  data: Record<string, unknown> & { items: Record<string, unknown>[] };
  expected: { rows: Record<string, string>[]; footer?: string[]; displayOnlyStamp?: { stampDuty: string; actualPayment: string } };
}
const fixtures = (JSON.parse(fixturesJson) as { cases: Fixture[] }).cases;
const layout = { segments: [], segmentAmounts: [] };
const cur = () => useSlipTabStore.getState().tabs.find(t => t.id === useSlipTabStore.getState().activeTabId)!;
beforeEach(() => useSlipTabStore.getState().closeAllTabs());

// 同じ入力で main 90e32374 の PdfService が実際に描いた6 PDFの期待値（1.2作成）。
function slipOf(f: Fixture, id = 1): Slip {
  return { ...f.data, id, version: 7, status: 'SAVED', paymentMethod: 'CASH',
    items: f.data.items.map((row, i) => ({ grossWeight: 0, emptyWeight: 0, dustRate: 0, dustDeduction: 0,
      weightDeduction: 0, netWeight: 0, unitPrice: 0, amount: 0, ...row, id: id * 100 + i, slipId: id })) } as unknown as Slip;
}
function tabOf(f: Fixture): SlipTabState {
  const slip = slipOf(f);
  return { ...cur(), slipType: slip.slipType, savedSlipId: slip.id, savedSlipVersion: slip.version ?? null,
    isDirty: false, slipStatus: 'SAVED', remarks: slip.remarks,
    // 違うプレビュー額を入れる陽性対照。表示は保存ヘッダの値を使わなければ落ちる。
    totalAmount: 999999, taxAmount: 8888,
    items: slip.items.map(row => {
      const form = { ...emptySlipFormItem(), productName: row.productName, unit: row.unit };
      for (const key of ['grossWeight', 'emptyWeight', 'dustDeduction', 'weightDeduction', 'netWeight', 'unitPrice', 'amount'] as const) {
        form[key] = row[key] == null ? '' : String(row[key]);
      }
      return form;
    }), counterPrintPages: [counterPrintPageOf(slip)!] };
}

describe('同じ入力の実 PDF / iPad 保存値照合', () => {
  it.each(fixtures)('$id: PDF の行・保存済み金額・税を同じ版から表示する', f => {
    const snapshot = counterDetailsSnapshot(tabOf(f), layout);
    const display = parseCounterDisplay(JSON.stringify(snapshot));
    for (const [i, expected] of f.expected.rows.entries()) {
      for (const [key, value] of Object.entries(expected)) {
        expect(display.items?.[i]?.[key as keyof NonNullable<typeof display.items>[number]] ?? '', `${f.id}:${i}:${key}`).toBe(value);
      }
    }
    expect(snapshot.detailsTotalYen).toBe(f.data.totalAmount);
    expect(display.total).toBe(`¥${Number(f.data.totalAmount).toLocaleString('en-US')}`);
    expect(display.summary?.taxAmount).toBe(`¥${Number(f.data.taxAmount).toLocaleString('en-US')}`);
    expect(display.remarks).toBe(f.data.remarks);
    if (f.expected.displayOnlyStamp) expect({ stampDuty: snapshot.stampDuty, actualPayment: snapshot.actualPayment }).toEqual(f.expected.displayOnlyStamp);
    if (f.data.slipType === 'SALE') {
      expect(display.summary?.subtotal).toBe(`¥${Number(f.data.totalAmountBeforeTax).toLocaleString('en-US')}`);
      expect(snapshot.stampDuty).toBeUndefined();
    }
    if (f.id === 'purchase-mixed-units-decimal') expect(display.summary?.weightTotal).toBe('100.0kg · 3.0本');
    if (f.id === 'purchase-tire-without-unit') expect(display.summary?.weightTotal).toBe(f.expected.footer![1]);
    if (f.id === 'purchase-deduction') expect(display.summary?.adjustment).toBe('うち調整 −¥2,635（消費税 13,171 の 20%）');
  });
  it('同じ総額の2枚でも税は各枚227+227=454、1枚として計算し直さない', () => {
    const first = fixtures.find(f => f.id === 'continuation-first')!;
    const last = fixtures.find(f => f.id === 'continuation-last')!;
    const tab = tabOf(first);
    const second = slipOf(last, 2);
    tab.items.push(...tabOf(last).items);
    tab.counterPrintPages!.push(counterPrintPageOf(second)!);
    tab.continuationSlips = [{ seq: 2, slipId: 2, slipNo: 990005, version: 7, status: 'SAVED', itemIds: [200],
      totalAmount: 2495, taxAmount: 227, deductionAmount: 0 }];
    const snapshot = counterDetailsSnapshot(tab, layout); // layout が未取得でも保存枚順で送れる。
    expect(snapshot.total).toBe('¥4,990');
    expect(snapshot.summary.taxAmount).toBe('¥454');
    expect(snapshot.summary.weightTotal).toBe('20.0kg');
    expect(snapshot.slips).toEqual([{ seq: 1, itemCount: 1, total: '¥2,495' }, { seq: 2, itemCount: 1, total: '¥2,495' }]);
  });
  /** 大王 10-09／10-10 問答卡 A: 単位の記録が無いタイヤは本（紙の伝票 PdfService も同じ）。kg と見なす行だけの旧票は保存重量計を守る */
  it('単位の記録が無い行は、タイヤなら本・それ以外の kg だけの旧票は保存重量計を守る', () => {
    const tire = tabOf(fixtures[0]);
    tire.items = [{ ...emptySlipFormItem(), productName: 'タイヤ検証', netWeight: '3', unitPrice: '100', amount: '300' }];
    tire.counterPrintPages![0].totalNetWeight = 2.7;
    tire.counterPrintPages![0].itemCount = 1;
    const tireSnapshot = counterDetailsSnapshot(tire, layout);
    expect(tireSnapshot.items[0].netWeight).toBe('3.0本');
    expect(tireSnapshot.summary.weightTotal).toBe('3.0本');
    const iron = tabOf(fixtures[0]);
    iron.items = [{ ...emptySlipFormItem(), productName: '鉄検証', netWeight: '3', unitPrice: '100', amount: '300' }];
    iron.counterPrintPages![0].totalNetWeight = 2.7;
    iron.counterPrintPages![0].itemCount = 1;
    const ironSnapshot = counterDetailsSnapshot(iron, layout);
    expect(ironSnapshot.items[0].netWeight).toBe('3.0kg');
    expect(ironSnapshot.summary.weightTotal).toBe('2.7kg');
  });
  it.each(['dirty', 'version', 'slipId', 'pageVersion', 'pageCount'])(
    '%s が変わった便は旧保存控えを使わず、現在のプレビューと印を送る', kind => {
      const tab = tabOf(fixtures[0]);
      const before = counterDetailsSnapshot(tab, layout);
      if (kind === 'dirty') tab.isDirty = true;
      if (kind === 'version') tab.savedSlipVersion = 8;
      if (kind === 'slipId') tab.savedSlipId = 9;
      if (kind === 'pageVersion') {
        tab.counterPrintPages!.push({ ...tab.counterPrintPages![0], slipId: 2 });
        tab.continuationSlips = [{ seq: 2, slipId: 2, version: 8, slipNo: 2, status: 'SAVED', itemIds: [], totalAmount: 1, taxAmount: 0, deductionAmount: 0 }];
      }
      if (kind === 'pageCount') tab.counterPrintPages!.push({ ...tab.counterPrintPages![0], slipId: 2 });
      expect(counterRecordedPages(tab)).toBeUndefined();
      const after = counterDetailsSnapshot(tab, layout);
      expect(after.detailsTotalYen).toBe(999999);
      expect(after.summary.taxAmount).toBe('¥8,888');
      expect(after.detailsRev).not.toBe(before.detailsRev);
    });
  it('旧保存タブに控えが無くても落とさず、歴史の重量ヘッダをゼロで捏造しない', () => {
    const tab = tabOf(fixtures[0]);
    tab.counterPrintPages = undefined;
    tab.items = [{ ...emptySlipFormItem(), productName: '旧票', netWeight: '3' }];
    expect(counterDetailsSnapshot(tab, layout).summary.weightTotal).toBeUndefined();
  });
});

describe('store の同版控え経路', () => {
  it('addTabFromSlip は再計算した画面額と別に元の保存ヘッダを保持する', () => {
    const slip = slipOf(fixtures[0]);
    useSlipTabStore.getState().addTabFromSlip(slip);
    expect(cur().counterPrintPages).toEqual([counterPrintPageOf(slip)]);
    expect(counterDetailsSnapshot(cur(), layout).total).toBe('¥63,950');
  });
  it('markTabSaved は応答控えを保存し、保存中に編集したタブへ控えを流用しない', () => {
    const slip = slipOf(fixtures[0]);
    const id = cur().id;
    useSlipTabStore.setState({ tabs: [tabOf(fixtures[0])] });
    useSlipTabStore.getState().markTabSaved(id, slip.id, slip.slipNo, { version: 7, counterPrintPage: counterPrintPageOf(slip) });
    expect(cur().counterPrintPages).toEqual([counterPrintPageOf(slip)]);
    useSlipTabStore.getState().updateTabItem(id, 0, { unitPrice: '250' });
    expect(counterRecordedPages(cur())).toBeUndefined();
  });
  it('load 続き/finish 保存は各枚の控えを順に持つ', () => {
    const first = slipOf(fixtures.find(f => f.id === 'continuation-first')!);
    const last = slipOf(fixtures.find(f => f.id === 'continuation-last')!, 2);
    useSlipTabStore.getState().addTabFromSlip(first, { continuation: [last] });
    expect(cur().counterPrintPages).toEqual([counterPrintPageOf(first), counterPrintPageOf(last)]);
    useSlipTabStore.getState().finishContinuationSave(cur().id, 2, { totalAmount: first.totalAmount,
      taxAmount: first.taxAmount, deductionAmount: 0, counterPrintPage: counterPrintPageOf(first) });
    expect(counterDetailsSnapshot(cur(), layout).summary.taxAmount).toBe('¥454');
  });
  it('明細の欠落した部分応答や行数不一致は保存ヘッダの権威にしない', () => {
    const slip = slipOf(fixtures[0]);
    expect(counterPrintPageOf({ ...slip, items: undefined } as unknown as Slip)).toBeUndefined();
    const tab = tabOf(fixtures[0]);
    tab.counterPrintPages![0].itemCount = 0;
    expect(counterRecordedPages(tab)).toBeUndefined();
  });
  it.each(['success', 'edit-first', 'edit-second', 'edit-header', 'failure'])(
    '既存2頁の2頁目編集→1頁だけ応答→全体終了: %s', outcome => {
      const first = slipOf(fixtures.find(f => f.id === 'continuation-first')!);
      const last = slipOf(fixtures.find(f => f.id === 'continuation-last')!, 2);
      const store = useSlipTabStore.getState();
      store.addTabFromSlip(first, { continuation: [last] });
      const id = cur().id;
      useSlipTabStore.setState({ tabs: [{ ...cur(), items: cur().items.map((row, i) => ({ ...row, clientItemKey: `row-${i}` })) }] });
      store.markTabSaving(id, true);
      store.updateTabItem(id, 1, { unitPrice: '300' });
      const submitted = [...cur().items];
      const header = { ...cur() };
      const savedFirst = { ...first, version: 8 };
      store.markTabSaved(id, first.id, first.slipNo, { version: 8, items: savedFirst.items, rowIndexes: [0],
        submittedItems: [submitted[0]], submittedHeader: header, counterPrintPage: counterPrintPageOf(savedFirst) });
      expect(cur().isDirty).toBe(true);
      expect(cur().counterPrintPages).toBeUndefined();
      expect(counterRecordedPages(cur())).toBeUndefined(); // 古い第二頁を新しい第一頁と束ねない。
      if (outcome === 'failure') {
        store.markTabError(id, '検証用2頁目失敗');
        expect(cur().isDirty).toBe(true);
        expect(counterRecordedPages(cur())).toBeUndefined();
        return;
      }
      if (outcome === 'edit-first') store.updateTabItem(id, 0, { unitPrice: '400' });
      if (outcome === 'edit-second') store.updateTabItem(id, 1, { unitPrice: '500' });
      if (outcome === 'edit-header') store.updateTabField(id, 'remarks', '保存中の新しい備考');
      const second = { ...last, version: 8, totalAmount: 3000, taxAmount: 272,
        items: last.items.map(row => ({ ...row, unitPrice: 300, amount: 3000 })) };
      store.markContinuationSlipSaved(id, { seq: 2, slipId: 2, slipNo: last.slipNo, version: 8, status: 'SAVED',
        itemIds: second.items.map(r => r.id), totalAmount: 3000, taxAmount: 272, deductionAmount: 0,
        counterPrintPage: counterPrintPageOf(second) }, { items: second.items, submittedItems: [submitted[1]], rowIndexes: [1] });
      store.finishContinuationSave(id, 2, { totalAmount: first.totalAmount, taxAmount: first.taxAmount,
        deductionAmount: 0, counterPrintPage: counterPrintPageOf(savedFirst) });
      if (outcome === 'success') {
        expect(cur().isDirty).toBe(false);
        expect(counterDetailsSnapshot(cur(), layout).total).toBe('¥5,495');
        expect(counterDetailsSnapshot(cur(), layout).summary.taxAmount).toBe('¥499');
      } else {
        expect(cur().isDirty).toBe(true);
        expect(counterRecordedPages(cur())).toBeUndefined();
        if (outcome === 'edit-first') expect(cur().items[0].unitPrice).toBe('400');
        if (outcome === 'edit-second') {
          expect(cur().items[1].unitPrice).toBe('500');
          expect(counterDetailsSnapshot(cur(), layout).detailsTotalYen).toBe(7495);
          expect(cur().totalAmount).not.toBe(5495); // 旧い応答額へ戻さない。
        }
        if (outcome === 'edit-header') expect(cur().remarks).toBe('保存中の新しい備考');
      }
    });
});


describe('販売混税とmain保存快照の組合せ', () => {
  const products = [{ name: '合成品', unit: '本' }];
  function saleTab(saved = false): SlipTabState {
    return { ...cur(), slipType: 'SALE', taxRate: 10, totalAmount: 999999, taxAmount: 8888,
      savedSlipId: saved ? 91 : null, savedSlipVersion: saved ? 4 : null, isDirty: !saved,
      items: [{ ...emptySlipFormItem(), productName: '合成品', unit: '箱', netWeight: '44',
        unitPrice: '1000', amount: '44000', priceTaxMode: 'EXCL' },
        { ...emptySlipFormItem(), productName: '合成品', unit: '箱', netWeight: '1',
          unitPrice: '550', amount: '550', priceTaxMode: 'INCL' }],
      counterPrintPages: saved ? [{ slipId: 91, version: 4, itemCount: 2,
        totalAmount: 48950, taxAmount: 4450, taxRate: 10 }] : undefined };
  }
  it('保存済み販売は最新の商品単位と違っても保存行の箱を守る', () => {
    const tab = saleTab(true);
    const before = JSON.stringify(tab);
    const snap = counterDetailsSnapshot(tab, layout, products);
    expect(snap.items.map(row => row.netWeight)).toEqual(['44.0箱', '1.0箱']);
    expect(snap.summary.weightTotal).toBe('45.0箱');
    expect(JSON.stringify(tab)).toBe(before);
  });
  it('新規販売だけ現在の商品単位を使い入力行を書き換えない', () => {
    const tab = saleTab();
    const before = JSON.stringify(tab);
    expect(counterDetailsSnapshot(tab, layout, products).items.map(row => row.netWeight))
      .toEqual(['44.0本', '1.0本']);
    expect(JSON.stringify(tab)).toBe(before);
  });
  it('混税販売の保存税4450と合計48950を旧プレビューから再計算しない', () => {
    const snap = counterDetailsSnapshot(saleTab(true), layout);
    expect(snap).toMatchObject({ mode: 'SALE', total: '¥48,950', subtotal: '¥44,500', tax: '¥4,450', taxRate: 10 });
    expect(snap.items).toMatchObject([{ unitPrice: '¥1,000', priceTaxMode: 'EXCL' },
      { unitPrice: '¥550', priceTaxMode: 'INCL' }]);
    expect(snap.stampDuty).toBeUndefined();
  });
  it('同額でも一行の税内外区分を変えると旧確認版を再利用しない', () => {
    const tab = saleTab(true);
    const rev = counterDetailsSnapshot(tab, layout).detailsRev;
    tab.items[1].priceTaxMode = 'EXCL';
    expect(counterDetailsSnapshot(tab, layout).detailsRev).not.toBe(rev);
  });
  it('保存税だけが変わっても送信版は変わる', () => {
    const tab = saleTab(true);
    const rev = counterDetailsSnapshot(tab, layout).detailsRev;
    tab.counterPrintPages![0].taxAmount = 4449;
    expect(counterDetailsSnapshot(tab, layout).detailsRev).not.toBe(rev);
  });
  it('販売から仕入に切り替われば販売税区分は客端へ残さない', () => {
    const tab = saleTab(true);
    tab.slipType = 'PURCHASE';
    const snap = counterDetailsSnapshot(tab, layout, products);
    expect(snap).not.toHaveProperty('mode');
    expect(snap).not.toHaveProperty('tax');
    snap.items.forEach(row => expect(row).not.toHaveProperty('priceTaxMode'));
    expect(snap.items[0].netWeight).toBe('44.0箱');
  });
});

describe('訳名も明細の版に入る（#946 Codex 審査）', () => {
  it('商品マスタの訳名が後から届くと detailsRev が変わる（再送・再確認を促す）', () => {
    const f = fixtures[0];
    const tab = tabOf(f);
    const name = String(f.data.items[0].productName);
    const before = counterDetailsSnapshot(tab, layout, []);
    const after = counterDetailsSnapshot(tab, layout, [{ name, unit: 'kg', nameEn: 'Translated' }]);
    expect(after.items[0].nameEn).toBe('Translated');
    expect(after.detailsRev).not.toBe(before.detailsRev);
  });
});

describe('支払方法を iPad へ送る（飲み物の文だけが読む・大王 2026-10-25 方案 A）', () => {
  it.each(['CASH', 'TRANSFER'] as const)('%s は displayJson に paymentMethod として載る', m => {
    const snap = counterDetailsSnapshot({ ...tabOf(fixtures[0]), paymentMethod: m }, layout);
    const json = JSON.stringify(snap);
    expect((JSON.parse(json) as { paymentMethod?: string }).paymentMethod).toBe(m);
    expect(parseCounterDisplay(json).paymentMethod).toBe(m);
  });

  it('支払方法だけでは版が変わらない —— 変わるのは客に見せる印紙の行（現金の買取 5 万以上・裁定 72）が出入りするときだけ', () => {
    let same = 0; let stamped = 0;
    for (const f of fixtures) {
      const tab = tabOf(f);
      const cash = counterDetailsSnapshot({ ...tab, paymentMethod: 'CASH' }, layout);
      const transfer = counterDetailsSnapshot({ ...tab, paymentMethod: 'TRANSFER' }, layout);
      if (cash.stampDuty || transfer.stampDuty) { stamped++; expect(cash.detailsRev).not.toBe(transfer.detailsRev); }
      else { same++; expect(cash.detailsRev).toBe(transfer.detailsRev); }
    }
    expect(same).toBeGreaterThan(0);
    expect(stamped).toBeGreaterThan(0);
  });
});
