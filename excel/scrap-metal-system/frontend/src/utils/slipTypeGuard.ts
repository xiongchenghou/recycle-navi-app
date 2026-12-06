import type { SlipTabState } from '../types';
import type { TranslationKey } from '../i18n';
import { resolveSlipTypeForCustomer } from './payables';

/**
 * 取引区分（仕入/販売）の誤選択を防ぐための判定を1箇所へ閉じ込める。
 *
 * 操作員は会計用語を理解していない前提（大王の依頼）。`selectCustomer` が
 * `customers.is_sales_partner` から自動で区分を決める(payables.ts)のは
 * 既存の仕組みだが、それは<b>既定値</b>でしかなく、手動切替やタブの状態遷移
 * （顧客解除・下書き復元・undo 等）を経て、選ばれている客と区分が食い違ったまま
 * 保存されうる。ここは「食い違っているか」を判定するだけで、1行も直さない
 * （V19 の設計哲学「フラグは既定であって最終決定ではない」と同じ）。
 *
 * ⚠️ 判断は JSX に書かない（並行窓口の作法⑦）。SlipForm.tsx / NewSlip.tsx は
 * ここの関数を呼ぶだけにする。
 */

export type SlipType = 'PURCHASE' | 'SALE';
export type SlipTypeConfirmMode = 'switch' | 'save';

/**
 * 文言を引く関数の形。ここは React の外の純関数群なので useI18n は呼べない —
 * 呼び出し側（SlipForm.tsx 等）が useI18n() の t をそのまま渡す
 * （repo の前例: resolveSlipExit 系「翻訳済みを渡す」方式の t 版）。
 * ⚠️ この t が作るのは<b>画面と toast の文言だけ</b>。API/監査ログへ送る値
 * （fields の slipType / paymentMethod 等の enum）はこのファイルでは訳さない。
 */
export type SlipTypeGuardT = (key: TranslationKey, params?: Record<string, string | number>) => string;

type CustomerSnapshot = Pick<SlipTabState, 'customerId' | 'customerIsSalesPartner' | 'customerHasSales'>;

/**
 * いま選ばれている客から見た「既定の取引区分」。
 *
 * 顧客未選択、または選択済みだが快照が無い（既存伝票の編集・コピー・旧下書き）
 * ときは仕入を既定にする — 判定材料が無いのに販売扱いにすると、締めの誤差が
 * 金額の2倍になる方向へ倒れるため、迷ったら仕入に落とす（payables.ts と同じ方針）。
 */
export function defaultSlipTypeForTab(tab: CustomerSnapshot): SlipType {
  if (tab.customerId == null) return 'PURCHASE';
  // 売り先の実態＝档案のフラグ または 販売伝票の実績（大王 2026-10-08）
  return resolveSlipTypeForCustomer({ isSalesPartner: tab.customerIsSalesPartner === true || tab.customerHasSales === true });
}

/** 手動切替に大確認が要るか。既定へ戻す方向（同じ値への切替）なら要らない */
export function shouldConfirmManualSwitch(tab: CustomerSnapshot, target: SlipType): boolean {
  return defaultSlipTypeForTab(tab) !== target;
}

/** 明示的な端末設定だけ手動切替の確認を省略する。保存時の終検には適用しない。 */
export function shouldShowManualSwitchConfirm(tab: CustomerSnapshot, target: SlipType, skipRaw: unknown): boolean {
  return skipRaw !== true && shouldConfirmManualSwitch(tab, target);
}

/**
 * 保存前の終検。快照が無い（既存伝票の編集・コピー・旧下書き）ときは検査しない。
 * 判定材料の無いまま誤検知するより、下流の事後侦测（misclassified/misfiled）に譲る。
 */
export function saveTimeMismatch(
  tab: Pick<SlipTabState, 'slipType' | 'customerId' | 'customerIsSalesPartner' | 'customerHasSales'>
): { expected: SlipType; actual: SlipType } | null {
  const actual: SlipType = tab.slipType === 'SALE' ? 'SALE' : 'PURCHASE';
  if (tab.customerId == null) {
    return actual === 'SALE' ? { expected: 'PURCHASE', actual } : null;
  }
  if (tab.customerIsSalesPartner == null) return null;
  const expected = defaultSlipTypeForTab(tab);
  return expected !== actual ? { expected, actual } : null;
}

export interface SlipTypeConfirmCopy {
  tone: 'sale' | 'purchase';
  title: string;
  lines: string[];
  confirmLabel: string;
  cancelLabel: string;
}

/** 確認ダイアログの文案。大白話で、必ず金銭の方向（もらう/払う）を書く。文言は locale が持つ */
export function buildSlipTypeConfirmCopy(input: {
  mode: SlipTypeConfirmMode;
  target: SlipType;
  customerName: string;
}, t: SlipTypeGuardT): SlipTypeConfirmCopy {
  const { mode, target, customerName } = input;
  const name = customerName || '';
  const hasCustomer = !!name;
  const cancelLabel = t('slip.typeGuard.confirm.cancel');

  if (target === 'SALE') {
    const title = t(mode === 'switch'
      ? 'slip.typeGuard.confirm.sale.titleSwitch' : 'slip.typeGuard.confirm.sale.titleSave');
    const lines: string[] = [
      hasCustomer
        ? t('slip.typeGuard.confirm.sale.lineCustomer', { name })
        : t('slip.typeGuard.confirm.sale.lineNoCustomer'),
      t(mode === 'switch'
        ? 'slip.typeGuard.confirm.sale.lineEffectSwitch' : 'slip.typeGuard.confirm.sale.lineEffectSave'),
      t(mode === 'switch'
        ? 'slip.typeGuard.confirm.sale.lineCautionSwitch' : 'slip.typeGuard.confirm.sale.lineCautionSave'),
    ];
    return {
      tone: 'sale', title, lines, cancelLabel,
      confirmLabel: t(mode === 'switch'
        ? 'slip.typeGuard.confirm.sale.confirmSwitch' : 'slip.typeGuard.confirm.sale.confirmSave'),
    };
  }

  const title = t(mode === 'switch'
    ? 'slip.typeGuard.confirm.purchase.titleSwitch' : 'slip.typeGuard.confirm.purchase.titleSave');
  const lines: string[] = [
    hasCustomer
      ? t('slip.typeGuard.confirm.purchase.lineCustomer', { name })
      : t('slip.typeGuard.confirm.purchase.lineNoCustomer'),
    t(mode === 'switch'
      ? 'slip.typeGuard.confirm.purchase.lineEffectSwitch' : 'slip.typeGuard.confirm.purchase.lineEffectSave'),
    t('slip.typeGuard.confirm.purchase.lineCaution'),
  ];
  return {
    tone: 'purchase', title, lines, cancelLabel,
    confirmLabel: t(mode === 'switch'
      ? 'slip.typeGuard.confirm.purchase.confirmSwitch' : 'slip.typeGuard.confirm.purchase.confirmSave'),
  };
}

/** 顧客選択で取引区分が自動的に変わったときの toast 文案。変化が無ければ null */
export function describeAutoSlipTypeSwitch(
  customerName: string, before: SlipType, after: SlipType, t: SlipTypeGuardT
): { kind: 'warning' | 'info'; message: string } | null {
  if (before === after) return null;
  const name = customerName || '';
  if (after === 'SALE') {
    return { kind: 'warning', message: t('slip.typeGuard.autoSwitch.toSale', { name }) };
  }
  return { kind: 'info', message: t('slip.typeGuard.autoSwitch.toPurchase', { name }) };
}

/**
 * 顧客を選んだときの取引区分。<b>操作員が選んだ区分は絶対に変えない</b>
 * （Q-20261008-04: 販売で車号を入れ、仕入客を選ぶと黙って「収購」へ戻り、支払方法まで変わった）。
 * 区分は選択した客のフラグで決まる既定ではなく、その場の取引の事実。食い違いは警告するだけ。
 */
export function resolveSlipTypeOnCustomerPick(current: SlipType | undefined | null): SlipType {
  return current === 'SALE' ? 'SALE' : 'PURCHASE';
}

export interface SlipTypePickMismatch {
  message: string;
  target: SlipType;
  switchLabel: string;
  keepLabel: string;
}

/** 選んだ客のフラグと、いまの区分が食い違うときの（阻止しない）注意。食い違わなければ null */
export function describeSlipTypeMismatchOnPick(
  customerName: string, current: SlipType, isSalesPartner: boolean | null | undefined, t: SlipTypeGuardT
): SlipTypePickMismatch | null {
  const expected = resolveSlipTypeForCustomer({ isSalesPartner });
  if (expected === current) return null;
  const name = customerName || '';
  return {
    message: t(current === 'SALE' ? 'slip.typeGuard.pickMismatch.saleNotBuyer' : 'slip.typeGuard.pickMismatch.purchaseButBuyer', { name }),
    target: expected,
    switchLabel: t(expected === 'SALE' ? 'slip.typeGuard.pickMismatch.toSale' : 'slip.typeGuard.pickMismatch.toPurchase'),
    keepLabel: t(current === 'SALE' ? 'slip.typeGuard.pickMismatch.keepSale' : 'slip.typeGuard.pickMismatch.keepPurchase'),
  };
}

export interface SlipTypeFallbackResolution {
  fields: Partial<SlipTabState>;
  toastMessage: string | null;
}

/**
 * 顧客解除（車号/顧客名の書き換え・新規顧客モードへの切替）時の回落。
 * 旧 `paymentFallbackFields` を吸収合併 — 1 patch・1 toast で完了させ、
 * 「支払方法だけ戻る／区分は残る」という多重レンダーの隙間を作らない。
 */
export function resolveCustomerDetach(
  tab: Pick<SlipTabState, 'slipType' | 'paymentMethod'>, t: SlipTypeGuardT
): SlipTypeFallbackResolution {
  // 🔴 取引区分は操作員の選択なので、客を外しても変えない（Q-20261008-04・「全自動で収購に化ける」と同じ形）。
  //    販売のときは知らせるだけ。保存時は saveTimeMismatch が「客なしの販売」を確認に回す
  const snapshot = { customerIsSalesPartner: undefined, customerHasSales: undefined, customerAddress: undefined };
  if (tab.slipType === 'SALE') {
    return { fields: snapshot, toastMessage: t('slip.typeGuard.detach.slipTypeKept') };
  }
  // 月結・振込は客 ID 必須（客なしでは買掛を作れない）ので、仕入の支払方法だけは現金へ戻す
  if (tab.paymentMethod !== 'CASH') {
    return { fields: { paymentMethod: 'CASH', ...snapshot }, toastMessage: t('slip.typeGuard.detach.paymentReset') };
  }
  return { fields: snapshot, toastMessage: null };
}

/** 内聯新規顧客登録が成功した直後の再判定。新規顧客は必ず非買家（isSalesPartner=false）。区分は変えない */
export function resolveRegisteredNewCustomer(
  tab: Pick<SlipTabState, 'slipType'>, t: SlipTypeGuardT
): SlipTypeFallbackResolution {
  const snapshot = { customerIsSalesPartner: false, customerHasSales: false };
  if (tab.slipType === 'SALE') {
    return { fields: snapshot, toastMessage: t('slip.typeGuard.newCustomer.slipTypeKept') };
  }
  return { fields: snapshot, toastMessage: null };
}

/** 売り先の実態＝档案のフラグ または 販売実績（hasSales）。警告と保存時確認の判定の唯一の定義 */
export function customerIsSellTarget(c: { isSalesPartner?: boolean | null; hasSales?: boolean | null }): boolean {
  return c.isSalesPartner === true || c.hasSales === true;
}

export interface SlipModeFace { label: string; tone: 'sale' | 'purchase' }

/** 画面上部の常駐モード徽章の顔 */
export function slipModeFace(slipType: SlipTabState['slipType'] | undefined, t: SlipTypeGuardT): SlipModeFace {
  if (slipType === 'SALE') return { label: t('slip.typeGuard.face.sale'), tone: 'sale' };
  return { label: t('slip.typeGuard.face.purchase'), tone: 'purchase' };
}
