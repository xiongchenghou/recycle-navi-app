import { describe, it, expect } from 'vitest';
import {
  defaultSlipTypeForTab, shouldConfirmManualSwitch, shouldShowManualSwitchConfirm, saveTimeMismatch,
  buildSlipTypeConfirmCopy, describeAutoSlipTypeSwitch, resolveSlipTypeOnCustomerPick, describeSlipTypeMismatchOnPick, resolveCustomerDetach,
  resolveRegisteredNewCustomer, customerIsSellTarget, slipModeFace, type SlipTypeGuardT,
} from './slipTypeGuard';
import { translate, type TranslationKey } from '../i18n';
import slipFormSource from '../components/SlipForm.tsx?raw';

// 文言は locale へ移した（三言語化・第二段階）が、このテストの断言は
// 従来どおり日本語の字面のまま保つ — 「帳簿と税金が狂う門」の文言が
// 黙って変わらないことを ja-JP テーブル経由で見張り続ける意図。
const t: SlipTypeGuardT = (key: TranslationKey, params?: Record<string, string | number>) =>
  translate('ja-JP', key, params);

describe('defaultSlipTypeForTab', () => {
  it('顧客未選択なら仕入', () => {
    expect(defaultSlipTypeForTab({ customerId: undefined, customerIsSalesPartner: undefined })).toBe('PURCHASE');
  });
  it('顧客が売り先(true)なら販売', () => {
    expect(defaultSlipTypeForTab({ customerId: 1, customerIsSalesPartner: true })).toBe('SALE');
  });
  it('顧客が売り先でない(false)なら仕入', () => {
    expect(defaultSlipTypeForTab({ customerId: 1, customerIsSalesPartner: false })).toBe('PURCHASE');
  });
  it('顧客はいるが快照が無い(undefined)なら仕入に倒す', () => {
    expect(defaultSlipTypeForTab({ customerId: 1, customerIsSalesPartner: undefined })).toBe('PURCHASE');
  });
});

describe('shouldConfirmManualSwitch', () => {
  it('顧客未選択で販売へ切替 → 確認要る', () => {
    expect(shouldConfirmManualSwitch({ customerId: undefined, customerIsSalesPartner: undefined }, 'SALE')).toBe(true);
  });
  it('顧客未選択で仕入へ切替（既定と同じ） → 確認いらない', () => {
    expect(shouldConfirmManualSwitch({ customerId: undefined, customerIsSalesPartner: undefined }, 'PURCHASE')).toBe(false);
  });
  it('買家を選んでいて仕入へ切替 → 確認要る', () => {
    expect(shouldConfirmManualSwitch({ customerId: 1, customerIsSalesPartner: true }, 'PURCHASE')).toBe(true);
  });
  it('買家を選んでいて販売へ切替（既定と同じ） → 確認いらない', () => {
    expect(shouldConfirmManualSwitch({ customerId: 1, customerIsSalesPartner: true }, 'SALE')).toBe(false);
  });
  it('仕入先を選んでいて販売へ切替 → 確認要る', () => {
    expect(shouldConfirmManualSwitch({ customerId: 1, customerIsSalesPartner: false }, 'SALE')).toBe(true);
  });
  it('顧客はいるが快照が無く販売へ切替 → 既定(仕入)と違うので確認要る', () => {
    expect(shouldConfirmManualSwitch({ customerId: 1, customerIsSalesPartner: undefined }, 'SALE')).toBe(true);
  });
  it('顧客はいるが快照が無く仕入へ切替 → 既定と同じなので確認いらない', () => {
    expect(shouldConfirmManualSwitch({ customerId: 1, customerIsSalesPartner: undefined }, 'PURCHASE')).toBe(false);
  });
});

describe('手動切替の端末設定', () => {
  const customer = { customerId: 1, customerIsSalesPartner: false };
  it('初回・壊れた設定では確認を出し、明示的な true のみ省略する', () => {
    for (const raw of [undefined, false, 'true', 1, null]) {
      expect(shouldShowManualSwitchConfirm(customer, 'SALE', raw)).toBe(true);
    }
    expect(shouldShowManualSwitchConfirm(customer, 'SALE', true)).toBe(false);
  });
  it('既定方向への切替は、設定に関わらず確認不要', () => {
    expect(shouldShowManualSwitchConfirm(customer, 'PURCHASE', false)).toBe(false);
  });
  it('保存時の終検は手動切替の設定と独立して残る', () => {
    expect(shouldShowManualSwitchConfirm(customer, 'SALE', true)).toBe(false);
    expect(saveTimeMismatch({ ...customer, slipType: 'SALE' }))
      .toEqual({ expected: 'PURCHASE', actual: 'SALE' });
  });
});

describe('saveTimeMismatch', () => {
  it('顧客未選択・仕入で保存 → null（矛盾なし）', () => {
    expect(saveTimeMismatch({ slipType: 'PURCHASE', customerId: undefined, customerIsSalesPartner: undefined })).toBeNull();
  });
  it('顧客未選択・販売で保存 → 矛盾（仕入が期待値）', () => {
    expect(saveTimeMismatch({ slipType: 'SALE', customerId: undefined, customerIsSalesPartner: undefined }))
      .toEqual({ expected: 'PURCHASE', actual: 'SALE' });
  });
  it('顧客あり・快照なし（既存伝票の編集等） → 双方向とも null（検査しない）', () => {
    expect(saveTimeMismatch({ slipType: 'SALE', customerId: 1, customerIsSalesPartner: undefined })).toBeNull();
    expect(saveTimeMismatch({ slipType: 'PURCHASE', customerId: 1, customerIsSalesPartner: undefined })).toBeNull();
  });
  it('買家なのに仕入で保存 → 矛盾', () => {
    expect(saveTimeMismatch({ slipType: 'PURCHASE', customerId: 1, customerIsSalesPartner: true }))
      .toEqual({ expected: 'SALE', actual: 'PURCHASE' });
  });
  it('買家で販売のまま保存 → 矛盾なし', () => {
    expect(saveTimeMismatch({ slipType: 'SALE', customerId: 1, customerIsSalesPartner: true })).toBeNull();
  });
  it('仕入先なのに販売で保存 → 矛盾', () => {
    expect(saveTimeMismatch({ slipType: 'SALE', customerId: 1, customerIsSalesPartner: false }))
      .toEqual({ expected: 'PURCHASE', actual: 'SALE' });
  });
  it('slipType が未指定(undefined)なら仕入として扱う', () => {
    expect(saveTimeMismatch({ slipType: undefined, customerId: undefined, customerIsSalesPartner: undefined })).toBeNull();
  });
});

describe('buildSlipTypeConfirmCopy', () => {
  it('switch→SALE・顧客あり: tone/文言/金銭方向が揃う', () => {
    const c = buildSlipTypeConfirmCopy({ mode: 'switch', target: 'SALE', customerName: '西田工業' }, t);
    expect(c.tone).toBe('sale');
    expect(c.title).toContain('販売');
    expect(c.lines.join('')).toContain('西田工業');
    expect(c.lines.join('')).toContain('お金をもらう');
    expect(c.confirmLabel).toContain('販売');
    expect(c.cancelLabel).toBe('やめる');
  });
  it('switch→SALE・顧客なし: 顧客名の代わりに一般的な文言', () => {
    const c = buildSlipTypeConfirmCopy({ mode: 'switch', target: 'SALE', customerName: '' }, t);
    expect(c.lines.join('')).toContain('お客さまがまだ選ばれていません');
  });
  it('switch→PURCHASE: tone/金銭方向', () => {
    const c = buildSlipTypeConfirmCopy({ mode: 'switch', target: 'PURCHASE', customerName: '柳沢商店' }, t);
    expect(c.tone).toBe('purchase');
    expect(c.lines.join('')).toContain('お金を払う');
    expect(c.confirmLabel).toContain('仕入');
  });
  it('save モードは title/confirmLabel が「のまま」を含む', () => {
    const cSale = buildSlipTypeConfirmCopy({ mode: 'save', target: 'SALE', customerName: '西田工業' }, t);
    expect(cSale.title).toContain('のまま保存しますか');
    expect(cSale.confirmLabel).toContain('のまま保存する');
    const cPurchase = buildSlipTypeConfirmCopy({ mode: 'save', target: 'PURCHASE', customerName: '' }, t);
    expect(cPurchase.title).toContain('のまま保存しますか');
  });
  it('4場面すべて非空文字列を返す', () => {
    for (const mode of ['switch', 'save'] as const) {
      for (const target of ['SALE', 'PURCHASE'] as const) {
        const c = buildSlipTypeConfirmCopy({ mode, target, customerName: 'テスト商店' }, t);
        expect(c.title.length).toBeGreaterThan(0);
        expect(c.lines.length).toBeGreaterThan(0);
        expect(c.confirmLabel.length).toBeGreaterThan(0);
        expect(c.cancelLabel.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('describeAutoSlipTypeSwitch', () => {
  it('仕入→販売: warning + 金銭方向', () => {
    const d = describeAutoSlipTypeSwitch('西田工業', 'PURCHASE', 'SALE', t);
    expect(d?.kind).toBe('warning');
    expect(d?.message).toContain('西田工業');
    expect(d?.message).toContain('販売（お金をもらう）');
  });
  it('販売→仕入: info', () => {
    const d = describeAutoSlipTypeSwitch('柳沢商店', 'SALE', 'PURCHASE', t);
    expect(d?.kind).toBe('info');
    expect(d?.message).toContain('柳沢商店');
  });
  it('同じ方向なら null', () => {
    expect(describeAutoSlipTypeSwitch('柳沢商店', 'PURCHASE', 'PURCHASE', t)).toBeNull();
    expect(describeAutoSlipTypeSwitch('柳沢商店', 'SALE', 'SALE', t)).toBeNull();
  });
});

describe('resolveCustomerDetach', () => {
  it('🔴 販売中に解除しても区分は「販売」のまま（変えず知らせるだけ）。快照だけ消す', () => {
    const r = resolveCustomerDetach({ slipType: 'SALE', paymentMethod: 'CASH' }, t);
    expect(r.fields).toEqual({ customerIsSalesPartner: undefined, customerHasSales: undefined, customerAddress: undefined });
    expect(r.fields).not.toHaveProperty('slipType');
    expect(r.fields).not.toHaveProperty('paymentMethod');
    expect(r.toastMessage).toContain('「販売」のまま');
  });
  it('仕入・月結中に解除 → 現金へ回落（既存の paymentFallbackFields と同じ文言）', () => {
    const r = resolveCustomerDetach({ slipType: 'PURCHASE', paymentMethod: 'MONTHLY' }, t);
    expect(r.fields).toEqual({ paymentMethod: 'CASH', customerIsSalesPartner: undefined, customerHasSales: undefined, customerAddress: undefined });
    expect(r.toastMessage).toBe('顧客の選択が解除されたため、支払方法を現金に戻しました');
  });
  it('仕入・現金中に解除 → 快照だけ消し、トーストは無し', () => {
    const r = resolveCustomerDetach({ slipType: 'PURCHASE', paymentMethod: 'CASH' }, t);
    expect(r.fields).toEqual({ customerIsSalesPartner: undefined, customerHasSales: undefined, customerAddress: undefined });
    expect(r.toastMessage).toBeNull();
  });
  it('fields は必ず customerIsSalesPartner キーを持つ', () => {
    for (const input of [
      { slipType: 'SALE' as const, paymentMethod: 'CASH' as const },
      { slipType: 'PURCHASE' as const, paymentMethod: 'TRANSFER' as const },
      { slipType: 'PURCHASE' as const, paymentMethod: 'CASH' as const },
    ]) {
      expect('customerIsSalesPartner' in resolveCustomerDetach(input, t).fields).toBe(true);
    }
  });
});

describe('resolveRegisteredNewCustomer', () => {
  it('🔴 販売中に新規登録しても区分は「販売」のまま（快照だけ false・知らせる）', () => {
    const r = resolveRegisteredNewCustomer({ slipType: 'SALE' }, t);
    expect(r.fields).toEqual({ customerIsSalesPartner: false, customerHasSales: false });
    expect(r.fields).not.toHaveProperty('slipType');
    expect(r.toastMessage).toContain('「販売」のまま');
  });
  it('仕入中に新規登録 → 快照だけ false、トーストは無し', () => {
    const r = resolveRegisteredNewCustomer({ slipType: 'PURCHASE' }, t);
    expect(r.fields).toEqual({ customerIsSalesPartner: false, customerHasSales: false });
    expect(r.toastMessage).toBeNull();
  });
});

describe('slipModeFace', () => {
  it('PURCHASE / undefined → 仕入', () => {
    expect(slipModeFace('PURCHASE', t)).toEqual({ label: '仕入・お金を払う', tone: 'purchase' });
    expect(slipModeFace(undefined, t)).toEqual({ label: '仕入・お金を払う', tone: 'purchase' });
  });
  it('SALE → 販売', () => {
    expect(slipModeFace('SALE', t)).toEqual({ label: '販売・お金をもらう', tone: 'sale' });
  });
});

describe('resolveSlipTypeOnCustomerPick — 客を選んでも操作員の区分は変わらない', () => {
  it('販売はそのまま（客が売り先でなくても）', () => {
    expect(resolveSlipTypeOnCustomerPick('SALE')).toBe('SALE');
  });
  it('仕入はそのまま', () => {
    expect(resolveSlipTypeOnCustomerPick('PURCHASE')).toBe('PURCHASE');
    expect(resolveSlipTypeOnCustomerPick(undefined)).toBe('PURCHASE');
  });
});

describe('describeSlipTypeMismatchOnPick', () => {
  it('販売で売り先でない客 → 警告（戻し先は仕入）', () => {
    const d = describeSlipTypeMismatchOnPick('リバー', 'SALE', false, t);
    expect(d?.target).toBe('PURCHASE');
  });
  it('仕入で売り先の客 → 警告（切替先は販売）', () => {
    expect(describeSlipTypeMismatchOnPick('西田', 'PURCHASE', true, t)?.target).toBe('SALE');
  });
  it('一致なら null', () => {
    expect(describeSlipTypeMismatchOnPick('西田', 'SALE', true, t)).toBeNull();
    expect(describeSlipTypeMismatchOnPick('柳沢', 'PURCHASE', false, t)).toBeNull();
  });
});

describe('SlipForm は客の選択で取引区分を引き直さない（Q-20261008-04 の再発防止）', () => {
  it('applyCustomerSelection が resolveSlipTypeForCustomer を呼ばず、区分を操作員の値のまま使う', () => {
    expect(slipFormSource).not.toMatch(/resolveSlipTypeForCustomer\(/);
    expect(slipFormSource).toMatch(/resolveSlipTypeOnCustomerPick\(live\.slipType\)/);
  });
});

describe('customerIsSellTarget — フラグ または 販売実績', () => {
  it('フラグが無くても hasSales なら売り先（選客時の「売り先でない」警告を出さない）', () => {
    expect(customerIsSellTarget({ isSalesPartner: false, hasSales: true })).toBe(true);
    expect(describeSlipTypeMismatchOnPick('リバー', 'SALE', customerIsSellTarget({ isSalesPartner: false, hasSales: true }), t)).toBeNull();
  });
  it('どちらも無ければ売り先でない（販売なら警告）', () => {
    expect(customerIsSellTarget({ isSalesPartner: false, hasSales: false })).toBe(false);
    expect(customerIsSellTarget({})).toBe(false);
    expect(describeSlipTypeMismatchOnPick('x', 'SALE', customerIsSellTarget({}), t)).not.toBeNull();
  });
});
