import type { SlipFormItem, TaxMaterialClassification } from '../types';
import type { TranslationKey } from '../i18n';

/** 品目マスタで一度設定し、伝票には取引時点の既定値を保存する。 */
export const TAX_MATERIAL_VALUES: readonly TaxMaterialClassification[] = [
  'UNCLASSIFIED', 'COPPER_BASED', 'OTHER_METAL', 'NOT_APPLICABLE',
];

export const TAX_MATERIAL_LABEL_KEYS: Record<TaxMaterialClassification, TranslationKey> = {
  UNCLASSIFIED: 'taxMaterial.UNCLASSIFIED',
  COPPER_BASED: 'taxMaterial.COPPER_BASED',
  OTHER_METAL: 'taxMaterial.OTHER_METAL',
  NOT_APPLICABLE: 'taxMaterial.NOT_APPLICABLE',
};

/**
 * 通常の明細は保存時にサーバーが品目既定を取得する。
 * 開いたままの草稿の旧既定値を「手動変更」として送り直さない。
 * 旧画面で明示的に変更した草稿の理由は引き継ぐ。保存済み明細は itemId で
 * 後端が取引時点のスナップショットを保持する。
 */
export function taxMaterialRequest(item: SlipFormItem): {
  taxMaterialClassification?: TaxMaterialClassification;
  taxMaterialOverrideReason?: string;
} {
  const reason = item.taxMaterialOverrideReason?.trim();
  if (item.taxMaterialClassificationSource !== 'MANUAL_OVERRIDE'
    || !item.taxMaterialClassification || !reason) return {};
  return {
    taxMaterialClassification: item.taxMaterialClassification,
    taxMaterialOverrideReason: reason,
  };
}
