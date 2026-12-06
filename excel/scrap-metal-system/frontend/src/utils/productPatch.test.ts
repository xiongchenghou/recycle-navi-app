import { describe, it, expect } from 'vitest';
import { buildProductPatchPure, isSaleDoubleDeduction, pickerDeductionBadge, saleDeductionKg, slipTypeSwitchItemPatch, slipTypeSwitchKeepsSalePrice, slipTypeSwitchLatePrice, slipTypeSwitchPriceKind, slipTypeSwitchPriceNotice } from './productPatch';
import type { Product, SlipFormItem } from '../types';

const product = (p: Partial<Product> = {}): Product => ({
  id: 7, name: '鉄くず', unitPrice: 43, category: '鉄類', dustRate: 5,
  priceDirection: 'flat',
  ...p,
} as Product);

const emptyItem = (p: Partial<SlipFormItem> = {}): SlipFormItem => ({
  productName: '', grossWeight: '', emptyWeight: '', dustRate: '',
  weightDeduction: '', netWeight: '', unitPrice: '', amount: '', dustDeduction: '',
  ...p,
} as SlipFormItem);

describe('buildProductPatchPure（選品 patch の唯一の出どころ）', () => {
  it('仕入: 買入単価と既定ダスト率を当てる（従来どおり）', () => {
    const patch = buildProductPatchPure(product(), emptyItem(), 'PURCHASE', null);
    expect(patch).toEqual(expect.objectContaining({
      productId: 7, productName: '鉄くず', unitPrice: '43', dustRate: '5',
      taxMaterialClassification: 'UNCLASSIFIED',
      taxMaterialClassificationSource: 'PRODUCT_DEFAULT',
    }));
  });

  it('調整行（金額のみ）には品名だけ当てて金額を守る', () => {
    const manual = emptyItem({ amount: '-3000' });
    const patch = buildProductPatchPure(product(), manual, 'PURCHASE', null);
    expect(patch).toEqual(expect.objectContaining({
      productId: 7, productName: '鉄くず',
      taxMaterialClassification: 'UNCLASSIFIED',
      taxMaterialClassificationSource: 'PRODUCT_DEFAULT',
    }));
    expect(patch).not.toHaveProperty('unitPrice');
    expect(patch).not.toHaveProperty('dustRate');
  });

  it('販売: 買入単価は当てない。前回売値があればそれを当てる（L-02 / 大王裁定 2026-09-01）', () => {
    const refs = new Map([['鉄くず', 60]]);
    const patch = buildProductPatchPure(product(), emptyItem(), 'SALE', refs);
    expect(patch.unitPrice).toBe('60');
    expect(patch.unitPrice).not.toBe('43');
    expect(patch.dustRate).toBe(''); // 売りに買取のダスト率 5% は当てない（大王 2026-10-24）
  });

  it('販売: 前回売値が無ければ空欄（手動入力を強制。買価には決して落ちない）', () => {
    const patch = buildProductPatchPure(product(), emptyItem(), 'SALE', new Map());
    expect(patch.unitPrice).toBe('');
  });

  it('販売: 参照そのものが取れていなくても（null）空欄', () => {
    const patch = buildProductPatchPure(product(), emptyItem(), 'SALE', null);
    expect(patch.unitPrice).toBe('');
  });
  it('販売: 商品の売値（税抜・V171）があれば前回売値より先に当てる（大王 2026-10-22）', () => {
    const patch = buildProductPatchPure(product({ salePrice: 70 }), emptyItem(), 'SALE', new Map([['鉄くず', 60]]));
    expect(patch.unitPrice).toBe('70');
    expect(buildProductPatchPure(product({ salePrice: 70 }), emptyItem(), 'SALE', null).unitPrice).toBe('70');
  });

  it('販売・税込の行には売値も換算して当てない（含税は案内だけ・大王 2026-10-22）', () => {
    const patch = buildProductPatchPure(product({ salePrice: 70 }), emptyItem({ priceTaxMode: 'INCL' }), 'SALE', null);
    expect(patch.unitPrice).toBe('');
  });

  it('仕入には売値を当てない（買値のまま）', () => {
    expect(buildProductPatchPure(product({ salePrice: 70 }), emptyItem(), 'PURCHASE', null).unitPrice).toBe('43');
  });
});

describe('固定控除 kg（V129・大王 2026-09-29）', () => {
  it('商品に固定控除があれば空欄の行の重量控除へ当てる', () => {
    const patch = buildProductPatchPure(product({ defaultWeightDeduction: 10 }), emptyItem(), 'PURCHASE', null);
    expect(patch.weightDeduction).toBe('10');
    expect(patch.autoWeightDeduction).toBe('10');
  });

  it('自動で入った値のまま商品を選び直すと差し替える（10kg → 固定控除なしで空欄）', () => {
    const row = emptyItem({ weightDeduction: '10', autoWeightDeduction: '10' });
    const patch = buildProductPatchPure(product({ defaultWeightDeduction: 0 }), row, 'PURCHASE', null);
    expect(patch.weightDeduction).toBe('');
  });

  it('人が打った重量控除は上書きしない', () => {
    const row = emptyItem({ weightDeduction: '12', autoWeightDeduction: '10' });
    const patch = buildProductPatchPure(product({ defaultWeightDeduction: 10 }), row, 'PURCHASE', null);
    expect(patch).not.toHaveProperty('weightDeduction');
    expect(patch.autoWeightDeduction).toBe('');
  });

  it.each(['0', ''])('手で %j にした重量控除は商品を何度選び直しても保持する', (value) => {
    let row = emptyItem({ weightDeduction: value, autoWeightDeduction: '10', weightDeductionEdited: true });
    for (const deduction of [10, 5, 0, 10]) {
      const patch = buildProductPatchPure(product({ defaultWeightDeduction: deduction }), row, 'PURCHASE', null);
      expect(patch).not.toHaveProperty('weightDeduction');
      row = { ...row, ...patch };
      expect(row.weightDeduction).toBe(value);
    }
  });

  it('販売伝票には当てない（買取用の固定控除・大王 2026-10-24）', () => {
    const patch = buildProductPatchPure(product({ defaultWeightDeduction: 5 }), emptyItem(), 'SALE', new Map());
    expect(patch.weightDeduction).toBe('');
  });

  it('調整行（金額のみ）には当てない', () => {
    const patch = buildProductPatchPure(product({ defaultWeightDeduction: 10 }), emptyItem({ amount: '-3000' }), 'PURCHASE', null);
    expect(patch).not.toHaveProperty('weightDeduction');
  });
});


describe('販売税区分と商品固定控除の合体', () => {
  it.each(['EXCL', 'INCL'] as const)('%s: 買取の固定控除は当てず、税抜前回売値を内税行へ流用しない', (priceTaxMode) => {
    const patch = buildProductPatchPure(product({ defaultWeightDeduction: 10 }), emptyItem({ priceTaxMode }), 'SALE', new Map([['鉄くず', 60]]));
    expect(patch).toEqual(expect.objectContaining({ weightDeduction: '', autoWeightDeduction: '', dustRate: '', unitPrice: priceTaxMode === 'EXCL' ? '60' : '' }));
    expect(patch).not.toHaveProperty('priceTaxMode');
  });
  it('内税行でも手で設定した控除0を保持する', () => {
    const patch = buildProductPatchPure(product({ defaultWeightDeduction: 10 }), emptyItem({ priceTaxMode: 'INCL', weightDeduction: '0', weightDeductionEdited: true }), 'SALE', new Map([['鉄くず', 60]]));
    expect(patch).not.toHaveProperty('weightDeduction');
    expect(patch.autoWeightDeduction).toBe('');
    expect(patch.unitPrice).toBe('');
  });
});

describe('売りの控除 %（V177・大王 2026-10-24 問答卡）', () => {
  it.each([[7590, 80], [6800, 70], [6310, 60], [6500, 70], [6490, 60], [40, 0], [0, 0]])(
    '(総重量−空車)=%i kg × 1%% は 10kg 単位に四捨五入して %i kg', (base, kg) => {
      expect(saleDeductionKg(base + 1210, 1210, 1)).toBe(kg);
    });
  it('率が 0・空車の方が重いときは控除なし', () => {
    expect(saleDeductionKg(7590, 0, 0)).toBe(0);
    expect(saleDeductionKg(1000, 1200, 1)).toBe(0);
  });
  it('販売で率のある商品を選ぶと、重量があればその場で重量引を入れ、率を行に残す', () => {
    const patch = buildProductPatchPure(product({ saleDeductionRate: 1 }), emptyItem({ grossWeight: '8800', emptyWeight: '1210' }), 'SALE', null);
    expect(patch).toEqual(expect.objectContaining({ weightDeduction: '80', autoWeightDeduction: '80', saleDeductionRate: '1', dustRate: '' }));
  });
  it('重量がまだ無ければ重量引は空・率だけ行に残す（重量を打つと store が計算する）', () => {
    const patch = buildProductPatchPure(product({ saleDeductionRate: 1 }), emptyItem(), 'SALE', null);
    expect(patch).toEqual(expect.objectContaining({ weightDeduction: '', saleDeductionRate: '1' }));
  });
  it('率の無い商品は控除なし（実重量のまま）', () => {
    const patch = buildProductPatchPure(product(), emptyItem({ grossWeight: '8800' }), 'SALE', null);
    expect(patch).toEqual(expect.objectContaining({ weightDeduction: '', saleDeductionRate: '', dustRate: '' }));
  });
  it('手で直した重量引は商品を選び直しても残す', () => {
    const row = emptyItem({ grossWeight: '8800', weightDeduction: '50', weightDeductionEdited: true });
    expect(buildProductPatchPure(product({ saleDeductionRate: 1 }), row, 'SALE', null)).not.toHaveProperty('weightDeduction');
  });
  it('仕入は売りの控除 % を使わない（ダスト率 5% のまま・率の印も消す）', () => {
    const patch = buildProductPatchPure(product({ saleDeductionRate: 1 }), emptyItem({ grossWeight: '8800' }), 'PURCHASE', null);
    expect(patch).toEqual(expect.objectContaining({ dustRate: '5', weightDeduction: '', saleDeductionRate: '' }));
  });
});

describe('商品選択の控除の小札（pickerDeductionBadge）', () => {
  it('買取はダスト率、販売は売りの控除 % を出す', () => {
    const iron = { dustRate: 5, saleDeductionRate: 1 };
    expect(pickerDeductionBadge(iron, false)).toBe('D5%');
    expect(pickerDeductionBadge(iron, true)).toBe('引1%');
  });
  it('販売で売りの控除が無ければダスト率があっても出さない', () => {
    expect(pickerDeductionBadge({ dustRate: 5, saleDeductionRate: 0 }, true)).toBeNull();
    expect(pickerDeductionBadge({ dustRate: 5 }, true)).toBeNull();
    expect(pickerDeductionBadge({ dustRate: 0, saleDeductionRate: 1 }, false)).toBeNull();
  });
});

describe('売りの控除とダストの二重引き（isSaleDoubleDeduction・大王 2026-10-24）', () => {
  const auto = { dustRate: '1.0526', weightDeduction: '80', autoWeightDeduction: '80', weightDeductionEdited: false };
  it('🔴 販売で自動の重量引が入ったままダストも打てば知らせる', () => {
    expect(isSaleDoubleDeduction(auto, 'SALE')).toBe(true);
  });
  it('買取・ダスト無し・重量引無し・手で直した重量引・自動値から変わった重量引では知らせない', () => {
    expect(isSaleDoubleDeduction(auto, 'PURCHASE')).toBe(false);
    expect(isSaleDoubleDeduction({ ...auto, dustRate: '' }, 'SALE')).toBe(false);
    expect(isSaleDoubleDeduction({ ...auto, weightDeduction: '', autoWeightDeduction: '' }, 'SALE')).toBe(false);
    expect(isSaleDoubleDeduction({ ...auto, weightDeductionEdited: true }, 'SALE')).toBe(false);
    expect(isSaleDoubleDeduction({ ...auto, weightDeduction: '50' }, 'SALE')).toBe(false);
  });
});

describe('slipTypeSwitchItemPatch（明細の後で区分を切り替える・裁定 124）', () => {
  const iron = product({ saleDeductionRate: 1, defaultWeightDeduction: 10 });
  const bought = (p: Partial<SlipFormItem> = {}) => emptyItem({
    productId: 7, productName: '鉄くず', grossWeight: '8800', emptyWeight: '1210',
    dustRate: '5', weightDeduction: '10', autoWeightDeduction: '10', saleDeductionRate: '', ...p,
  });

  it('買取→販売: 5% と固定控除を外し、売りの控除を 10kg 単位で入れる（7590→80）', () => {
    expect(slipTypeSwitchItemPatch(bought(), iron, 'SALE')).toEqual({
      dustRate: '', saleDeductionRate: '1', weightDeduction: '80', autoWeightDeduction: '80',
    });
  });

  it('売りの控除 % が無い商品は実重量のまま（固定控除も消える）', () => {
    const patch = slipTypeSwitchItemPatch(bought(), product({ defaultWeightDeduction: 10 }), 'SALE');
    expect(patch).toEqual({ dustRate: '', saleDeductionRate: '', weightDeduction: '', autoWeightDeduction: '' });
  });

  it('🔴 手で直した重量引は上書きしない（裁定 124 の禁止）。ダスト 5% は外す', () => {
    const patch = slipTypeSwitchItemPatch(bought({ weightDeduction: '12', weightDeductionEdited: true }), iron, 'SALE');
    expect(patch).toEqual({ dustRate: '', saleDeductionRate: '1', autoWeightDeduction: '' });
  });

  it('マスタと違うダスト率は人が打った値として残す', () => {
    expect(slipTypeSwitchItemPatch(bought({ dustRate: '3' }), iron, 'SALE')?.dustRate).toBe('3');
  });

  it('販売→買取: 買取の 5% と固定控除へ戻す（買取は不変）', () => {
    const sold = bought({ dustRate: '', saleDeductionRate: '1', weightDeduction: '80', autoWeightDeduction: '80', unitPrice: '60' });
    expect(slipTypeSwitchItemPatch(sold, iron, 'PURCHASE')).toEqual({
      dustRate: '5', saleDeductionRate: '', weightDeduction: '10', autoWeightDeduction: '10',
    });
  });

  it('販売→買取でも手で打ったダスト率と重量引は残す', () => {
    const sold = bought({ dustRate: '3', saleDeductionRate: '1', weightDeduction: '12', weightDeductionEdited: true, unitPrice: '60' });
    expect(slipTypeSwitchItemPatch(sold, iron, 'PURCHASE')).toEqual({
      dustRate: '3', saleDeductionRate: '', autoWeightDeduction: '',
    });
  });

  // 🔴 大王 2026-11-06 問答卡「是买价就换售价」: 主档の買値と同じ単価は買値のまま売らせない。手で打った値は動かさない
  describe('単価（買値のまま売らない）', () => {
    const priced = product({ salePrice: 50 });

    it('🔴 買取→販売: 単価が主档の買値と同じなら主档の売値へ換える', () => {
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '43' }), priced, 'SALE')?.unitPrice).toBe('50');
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '43.0' }), priced, 'SALE')?.unitPrice).toBe('50');
    });

    it('🔴 買取→販売: 売値も前回売値も無ければ空欄にして人に入れてもらう（買値では埋めない）', () => {
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '43' }), iron, 'SALE')?.unitPrice).toBe('');
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '43' }), iron, 'SALE', new Map([['別の品', 48]]))?.unitPrice).toBe('');
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '43' }), product({ salePrice: 0 }), 'SALE')?.unitPrice).toBe('');
    });

    it('🔴 買取→販売: 売値が無く前回売値があれば前回売値を入れる（大王 11-06 問答卡・選品と同じ）', () => {
      const refs = new Map([['鉄くず', 48]]);
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '43' }), iron, 'SALE', refs)?.unitPrice).toBe('48');
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '43' }), priced, 'SALE', refs)?.unitPrice).toBe('50');
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '60' }), iron, 'SALE', refs)).not.toHaveProperty('unitPrice');
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '43', priceTaxMode: 'INCL' }), iron, 'SALE', refs)?.unitPrice).toBe('');
    });

    it('🔴 販売→買取: 前回売値を入れた行も買値へ戻す。手で打った行は戻さない', () => {
      const refs = new Map([['鉄くず', 48]]);
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '48' }), iron, 'PURCHASE', refs)?.unitPrice).toBe('43');
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '60' }), iron, 'PURCHASE', refs)).not.toHaveProperty('unitPrice');
    });

    it('🔴 手で打った単価は動かさない（買値と違う値）', () => {
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '60' }), priced, 'SALE')).not.toHaveProperty('unitPrice');
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '60' }), priced, 'PURCHASE')).not.toHaveProperty('unitPrice');
    });

    it('単価が空の行は販売へ切り替えても空のまま', () => {
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '' }), priced, 'SALE')).not.toHaveProperty('unitPrice');
    });

    it('税込で打つ行へ税抜の売値を入れない（選品と同じ・裁定 45 の二重課税を作らない）→ 空欄', () => {
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '43', priceTaxMode: 'INCL' }), priced, 'SALE')?.unitPrice).toBe('');
    });

    it('🔴 販売→買取: 売値または空欄の行は買値へ戻す（押し間違えの往復で売値を払う伝票にしない）', () => {
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '50' }), priced, 'PURCHASE')?.unitPrice).toBe('43');
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '' }), iron, 'PURCHASE')?.unitPrice).toBe('43');
    });

    it('🔴 往復すると元の買値に戻る（売値あり・なし）', () => {
      for (const master of [priced, iron]) {
        const toSale = slipTypeSwitchItemPatch(bought({ unitPrice: '43' }), master, 'SALE')!;
        expect(slipTypeSwitchItemPatch(bought(toSale), master, 'PURCHASE')?.unitPrice).toBe('43');
      }
    });

    it('買値が 0 の主档では単価を動かさない', () => {
      const free = product({ unitPrice: 0, salePrice: 50 });
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '0' }), free, 'SALE')).not.toHaveProperty('unitPrice');
      expect(slipTypeSwitchItemPatch(bought({ unitPrice: '' }), free, 'PURCHASE')).not.toHaveProperty('unitPrice');
    });

    it('どの行が何に変わったかを分ける（変わらない行は null）', () => {
      expect(slipTypeSwitchPriceKind('43', { unitPrice: '50' }, 'SALE')).toBe('TO_SALE');
      expect(slipTypeSwitchPriceKind('43', { unitPrice: '' }, 'SALE')).toBe('CLEARED');
      expect(slipTypeSwitchPriceKind('50', { unitPrice: '43' }, 'PURCHASE')).toBe('TO_PURCHASE');
      expect(slipTypeSwitchPriceKind('60', {}, 'SALE')).toBeNull();
      expect(slipTypeSwitchPriceKind('43', { unitPrice: '43' }, 'SALE')).toBeNull();
    });

    it('🔴 空にした行があれば必ず一言出す。変わった行が無ければ出さない', () => {
      const t = (key: string, params?: Record<string, unknown>) => `${key}:${params?.count}`;
      const say = (kinds: Parameters<typeof slipTypeSwitchPriceNotice>[1]) => slipTypeSwitchPriceNotice(t as never, kinds);
      expect(say([])).toBeNull();
      expect(say(['CLEARED'])).toEqual({ message: 'slip.typeSwitch.priceCleared:1', mustFill: true });
      expect(say(['TO_SALE', 'TO_SALE'])).toEqual({ message: 'slip.typeSwitch.priceToSale:2', mustFill: false });
      expect(say(['TO_SALE', 'CLEARED'])).toEqual({ message: 'slip.typeSwitch.priceToSale:1 slip.typeSwitch.priceCleared:1', mustFill: true });
      expect(say(['TO_PURCHASE'])).toEqual({ message: 'slip.typeSwitch.priceToPurchase:1', mustFill: false });
      expect(say(['TO_PURCHASE', 'KEPT_SALE'])).toEqual({ message: 'slip.typeSwitch.priceToPurchase:1 slip.typeSwitch.priceKeptSale:1', mustFill: true });
    });

    describe('買取へ戻しても販売の単価が残る行', () => {
      const refs = new Map([[iron.name, 99]]);
      const saved = (over: Partial<SlipFormItem>) => bought({ itemId: 11, unitPrice: '99', ...over });
      const keeps = (item: SlipFormItem, target = 'PURCHASE', p: Product | undefined = iron, r: Map<string, number> | null = refs) => slipTypeSwitchKeepsSalePrice(item, p, target, r);

      it('🔴 保存済みの前回売値の行だけ true', () => {
        expect(keeps(saved({}))).toBe(true);
      });
      it('販売へ切り替えるとき・前回売値が手元に無いときは false', () => {
        expect(keeps(saved({}), 'SALE')).toBe(false);
        expect(keeps(saved({}), 'PURCHASE', iron, null)).toBe(false);
      });
      it('買値へ戻る行（切替で入れた印あり・未保存の行）は残らないので false', () => {
        expect(keeps(saved({ saleSwitchPrice: '99' }))).toBe(false);
        expect(keeps(saved({ itemId: undefined }))).toBe(false);
      });
      it('前回売値と違う手の値・買値と同じ値・主档に無い行・調整行は false', () => {
        expect(keeps(saved({ unitPrice: '98' }))).toBe(false);
        expect(keeps(saved({ unitPrice: String(iron.unitPrice) }), 'PURCHASE', iron, new Map([[iron.name, iron.unitPrice]]))).toBe(false);
        expect(slipTypeSwitchKeepsSalePrice(saved({}), undefined, 'PURCHASE', refs)).toBe(false);
        expect(keeps(emptyItem({ itemId: 11, productId: 7, amount: '-3000' }))).toBe(false);
      });
    });
  });

  it('触らない行: マスタに無い品名・調整行', () => {
    expect(slipTypeSwitchItemPatch(bought(), undefined, 'SALE')).toBeNull();
    expect(slipTypeSwitchItemPatch(emptyItem({ productId: 7, amount: '-3000' }), iron, 'SALE')).toBeNull();
  });

  // 🔴 大王 11-06 問答卡: 保存済み未印刷の伝票を切り替えても単価は同じ規則。控除は当時のまま
  describe('保存済みの行は単価だけ', () => {
    const saved = (p: Partial<SlipFormItem> = {}) => bought({ itemId: 99, ...p });
    const priced = product({ salePrice: 50, saleDeductionRate: 1 });
    const refs = new Map([['鉄くず', 48]]);

    it('🔴 販売へ: 買値は売値へ、売値が無ければ前回売値へ、どちらも無ければ空欄。単価以外は返さない', () => {
      expect(slipTypeSwitchItemPatch(saved({ unitPrice: '43' }), priced, 'SALE')).toEqual({ unitPrice: '50', saleSwitchPrice: '50' });
      expect(slipTypeSwitchItemPatch(saved({ unitPrice: '43' }), iron, 'SALE', refs)).toEqual({ unitPrice: '48', saleSwitchPrice: '48' });
      expect(slipTypeSwitchItemPatch(saved({ unitPrice: '43' }), iron, 'SALE')).toEqual({ unitPrice: '' });
    });

    it('🔴 買取へ: 売値・切替で入れた前回売値・空欄は買値へ。単価以外は返さない', () => {
      expect(slipTypeSwitchItemPatch(saved({ unitPrice: '50' }), priced, 'PURCHASE')).toEqual({ unitPrice: '43' });
      expect(slipTypeSwitchItemPatch(saved({ unitPrice: '48', saleSwitchPrice: '48' }), iron, 'PURCHASE', refs)).toEqual({ unitPrice: '43' });
      expect(slipTypeSwitchItemPatch(saved({ unitPrice: '' }), iron, 'PURCHASE')).toEqual({ unitPrice: '43' });
    });

    it('🔴 販売で保存すると手で打った値が自分の前回売値になる。それを理由に手の値を買値へ戻さない', () => {
      const own = new Map([['鉄くず', 99]]);
      expect(slipTypeSwitchItemPatch(saved({ unitPrice: '99' }), iron, 'PURCHASE', own)).toBeNull();
    });

    it('🔴 切替で入れた値を人が打ち直したら印が残っていても戻さない', () => {
      expect(slipTypeSwitchItemPatch(saved({ unitPrice: '60', saleSwitchPrice: '48' }), iron, 'PURCHASE', refs)).toBeNull();
    });

    it('🔴 販売へ切り替えて保存し、買取へ戻す: 前回売値がその後どう変わっても買値へ戻る', () => {
      const toSale = slipTypeSwitchItemPatch(saved({ unitPrice: '43' }), iron, 'SALE', refs)!;
      const back = slipTypeSwitchItemPatch(saved(toSale), iron, 'PURCHASE', null)!;
      expect(back).toEqual({ unitPrice: '43' });
      // 印を消す: 残すと、この後で手で 48 と打った行まで次の往復で買値へ戻される
      expect({ ...saved(toSale), ...back }.saleSwitchPrice).toBeUndefined();
    });

    it('買取で保存した値が偶然 前回売値と同じでも、切替で入れた値でなければ戻さない', () => {
      expect(slipTypeSwitchItemPatch(saved({ unitPrice: '48' }), iron, 'PURCHASE', refs)).toBeNull();
    });

    it('手で打った単価なら何もしない（変更ありにもしない）', () => {
      expect(slipTypeSwitchItemPatch(saved({ unitPrice: '60' }), priced, 'SALE')).toBeNull();
      expect(slipTypeSwitchItemPatch(saved({ unitPrice: '60' }), priced, 'PURCHASE')).toBeNull();
    });
  });

  // 前回売値は販売になって初めて取りに行くので、切替の瞬間は手元に無いことがある
  describe('slipTypeSwitchLatePrice（前回売値が後から届いたとき）', () => {
    const before = bought({ unitPrice: '43' });
    const refs = new Map([['鉄くず', 48]]);

    it('🔴 切替で空にした行へ前回売値を入れる', () => {
      expect(slipTypeSwitchLatePrice(before, bought({ unitPrice: '' }), iron, refs)).toBe('48');
    });

    it('🔴 待つ間に人が打った・品目を替えた行は触らない', () => {
      expect(slipTypeSwitchLatePrice(before, bought({ unitPrice: '60' }), iron, refs)).toBeNull();
      expect(slipTypeSwitchLatePrice(before, bought({ unitPrice: '', productId: 8 }), iron, refs)).toBeNull();
      expect(slipTypeSwitchLatePrice(before, undefined, iron, refs)).toBeNull();
    });

    it('前回売値が無い・税込の行・手で打った行は空のまま', () => {
      expect(slipTypeSwitchLatePrice(before, bought({ unitPrice: '' }), iron, new Map())).toBeNull();
      expect(slipTypeSwitchLatePrice(bought({ unitPrice: '43', priceTaxMode: 'INCL' }), bought({ unitPrice: '' }), iron, refs)).toBeNull();
      expect(slipTypeSwitchLatePrice(bought({ unitPrice: '' }), bought({ unitPrice: '' }), iron, refs)).toBeNull();
    });
  });
});
