import { describe, it, expect } from 'vitest';
import { isManualAmountItem, isCopyTargetRow, findUnreasonableItems, productNameHintRow } from './slipItemManual';
import { emptySlipFormItem } from '../types';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import { codeOnly } from './testing/sourceGuards';
import type { SlipFormItem } from '../types';

/** 空行を土台に、指定した欄だけを埋めた明細行を作る */
function item(patch: Partial<SlipFormItem>): SlipFormItem {
  return { ...emptySlipFormItem(), ...patch };
}

describe('isManualAmountItem — 「金額のみの調整行」の署名', () => {
  it('重量群・ダスト率・単価がすべて空で金額だけ入っている行を調整行とみなす', () => {
    expect(isManualAmountItem(item({ productName: '運賃', amount: '-3000' }))).toBe(true);
  });

  it('正の金額でも調整行（控除が主用途なだけで、符号は問わない）', () => {
    expect(isManualAmountItem(item({ productName: '調整', amount: '500' }))).toBe(true);
  });

  it('品名が無くても署名としては調整行（品名の欠落は検査側の担当）', () => {
    expect(isManualAmountItem(item({ amount: '-200' }))).toBe(true);
  });

  it('金額が空の行は調整行ではない', () => {
    expect(isManualAmountItem(item({ productName: '運賃' }))).toBe(false);
  });

  it('金額 0 の行は調整行ではない（通常の未入力行と区別が付かないため）', () => {
    expect(isManualAmountItem(item({ productName: '運賃', amount: '0' }))).toBe(false);
  });

  it('完全な空行は調整行ではない', () => {
    expect(isManualAmountItem(emptySlipFormItem())).toBe(false);
  });

  // ── 通常行は 1 欄でも埋まっていれば調整行にしない（署名の排他性）──
  it.each([
    ['総重量', { grossWeight: '100' }],
    ['皮重', { emptyWeight: '10' }],
    ['重量引', { weightDeduction: '5' }],
    ['ダスト率', { dustRate: '5' }],
    ['単価', { unitPrice: '200' }],
  ])('%s が入っている行は調整行ではない', (_label, patch) => {
    expect(isManualAmountItem(item({ productName: '鉄くず', amount: '20000', ...patch }))).toBe(false);
  });

  it('通常の計算済み行（重量×単価で金額が出ている）は調整行ではない', () => {
    expect(
      isManualAmountItem(
        item({ productName: '鉄くず', grossWeight: '1000', unitPrice: '200', netWeight: '1000', amount: '200000' })
      )
    ).toBe(false);
  });

  it('計算では作れない形であること — 正味0や単価0の通常行の金額は必ず0になる', () => {
    // floor(0 × 200) = 0 / floor(1000 × 0) = 0。どちらも amount='0' なので署名を満たさない
    expect(isManualAmountItem(item({ productName: '鉄', grossWeight: '0', unitPrice: '200', amount: '0' }))).toBe(false);
    expect(isManualAmountItem(item({ productName: '鉄', grossWeight: '1000', unitPrice: '0', amount: '0' }))).toBe(false);
  });
});

describe('findUnreasonableItems — 保存・印刷の前に止める行', () => {
  it('通常行だけなら何も挙げない', () => {
    const items = [item({ productName: '鉄くず', grossWeight: '1000', unitPrice: '200', amount: '200000' })];
    expect(findUnreasonableItems(items, 'PURCHASE')).toEqual([]);
  });

  it('品名のある調整行は通す', () => {
    const items = [item({ productName: '運賃', amount: '-3000' })];
    expect(findUnreasonableItems(items, 'PURCHASE')).toEqual([]);
  });

  it('品名の無い調整行を止める（何の控除か後から分からないため）', () => {
    const found = findUnreasonableItems([item({ amount: '-3000' })], 'PURCHASE');
    expect(found).toHaveLength(1);
    expect(found[0].index).toBe(0);
    expect(found[0].reason).toContain('品名');
  });

  it('販売伝票では調整行を止める（外税で額が +10% される用途違い）', () => {
    const found = findUnreasonableItems([item({ productName: '運賃', amount: '-3000' })], 'SALE');
    expect(found).toHaveLength(1);
    expect(found[0].reason).toContain('販売');
  });

  it('行番号は 1 始まりで伝える（画面の # 列と揃える）', () => {
    const items = [
      item({ productName: '鉄くず', grossWeight: '1000', unitPrice: '200', amount: '200000' }),
      item({ productName: '銅', grossWeight: '50', unitPrice: '1200', amount: '60000' }),
      item({ amount: '-500' }),
    ];
    const found = findUnreasonableItems(items, 'PURCHASE');
    expect(found).toHaveLength(1);
    expect(found[0].index).toBe(2);
    expect(found[0].reason).toContain('3行目');
  });

  it('空行は何も言わない（未入力は canSaveTab の担当）', () => {
    expect(findUnreasonableItems([emptySlipFormItem(), emptySlipFormItem()], 'PURCHASE')).toEqual([]);
  });

  // ⚠️ この関数には**濾していない全行**を渡すこと。
  // isSubmittableItem(品名必須)で濾した配列を渡すと、品名なしの調整行は検査へ来る前に
  // 消え、「品名が要ります」が永久に出ない。査読で見つかった実害:
  // 画面の合計は -3,000 されているのに保存額はされず、その差額のまま現金が動く。
  it('品名なしの調整行は、空行に挟まれていても行番号ごと正しく挙げる（濾さずに渡す契約）', () => {
    const items = [
      item({ productName: '鉄くず', grossWeight: '1000', unitPrice: '40', amount: '40000' }),
      emptySlipFormItem(),                 // 空行を挟む（現場では珍しくない）
      item({ amount: '-3000' }),           // 品名なしの調整行
    ];
    const found = findUnreasonableItems(items, 'PURCHASE');
    expect(found).toHaveLength(1);
    expect(found[0].index).toBe(2);
    expect(found[0].reason).toContain('3行目');   // 画面の # 列と一致すること
  });
});

describe('isCopyTargetRow — 品名コピーの貼り先にしてよい行か', () => {
  const row = (p: Partial<SlipFormItem> = {}): SlipFormItem => ({
    productId: null, productName: '', grossWeight: '', emptyWeight: '',
    dustRate: '', dustDeduction: '', weightDeduction: '', netWeight: '',
    unitPrice: '', amount: '', ...p,
  } as SlipFormItem);

  it('本当の空行は貼り先になる', () => {
    expect(isCopyTargetRow(row())).toBe(true);
  });

  it('品名が入っている行は貼り先にしない（上書きしない）', () => {
    expect(isCopyTargetRow(row({ productName: '鉄くず' }))).toBe(false);
  });

  // ⚠️ 本命。これが true に戻ると、運賃・ダスト費の控除額が無警告で消える経路が復活する
  it('金額だけ入れた調整行は「空行」ではない（品名が空でも貼り先にしない）', () => {
    expect(isCopyTargetRow(row({ amount: '-3000' }))).toBe(false);
  });

  it('負でない調整行でも同じ', () => {
    expect(isCopyTargetRow(row({ amount: '5000' }))).toBe(false);
  });

  // 重量を打ち始めた行は調整行ではないので、貼り先として扱ってよい
  // （品名が空なら上書きしても失うものが無い）
  it('重量だけ入れた品名なしの行は貼り先になる（調整行ではない）', () => {
    expect(isCopyTargetRow(row({ grossWeight: '100' }))).toBe(true);
  });

  it('金額 0 は調整行ではないので貼り先になる', () => {
    expect(isCopyTargetRow(row({ amount: '0' }))).toBe(true);
  });
});

describe('productNameHintRow — 品名の案内文を出す行', () => {
  const row = (p: Partial<SlipFormItem> = {}): SlipFormItem => ({
    productId: null, productName: '', grossWeight: '', emptyWeight: '',
    dustRate: '', dustDeduction: '', weightDeduction: '', netWeight: '',
    unitPrice: '', amount: '', ...p,
  } as SlipFormItem);
  const sheet = (...names: string[]): SlipFormItem[] =>
    Array.from({ length: 7 }, (_, i) => row({ productName: names[i] ?? '' }));

  it('まっさらな伝票では 1 行目', () => {
    expect(productNameHintRow(sheet())).toBe(0);
  });

  // 大王の裁定 2026-09-16:「案内は次に打つ行へ付いて回る」。
  // ここが 0 に固定されると、1 行目を打った瞬間に画面から案内が消える
  it('1 行目を打ったら案内は 2 行目へ下りる', () => {
    expect(productNameHintRow(sheet('鉄くず'))).toBe(1);
  });

  it('🔴 打てない伝票（印刷済・記入済・作廃）ではどの行にも出さない（Q-20260927-11）', () => {
    expect(productNameHintRow(sheet('鉄くず'), true)).toBe(-1);
    expect(productNameHintRow(sheet(), true)).toBe(-1);
  });

  it('開単頁は打てない状態（isLocked）を渡している', () => {
    expect(codeOnly(slipFormSrc)).toContain('productNameHintRow(tab.items, isLocked)');
  });

  it('打ち進めるほど下りていく', () => {
    expect(productNameHintRow(sheet('鉄くず', '銅線', 'アルミサッシ'))).toBe(3);
  });

  it('7 行すべて埋まったらどこにも出さない', () => {
    expect(productNameHintRow(sheet('a', 'b', 'c', 'd', 'e', 'f', 'g'))).toBe(-1);
  });

  // 空白だけの品名は「打ってある」ことにしない — 見た目が空の行に案内が出ないと
  // その行だけ F2 の存在を知る手がかりが消える
  it('空白だけの品名は空とみなす', () => {
    expect(productNameHintRow(sheet('鉄くず', '   '))).toBe(1);
  });

  // 金額だけの調整行（運賃・ダスト費）も品名は要る。findUnreasonableItems が
  // 品名なしを止めるので、案内はその行に出ていないと直しようがない
  it('金額だけの調整行にも案内を出す', () => {
    const items = [row({ amount: '-3000' }), ...sheet().slice(1)];
    expect(productNameHintRow(items)).toBe(0);
  });

  it('行が 1 本も無いときは -1', () => {
    expect(productNameHintRow([])).toBe(-1);
  });
});
