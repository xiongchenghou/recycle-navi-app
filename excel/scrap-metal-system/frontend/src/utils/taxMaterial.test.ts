import { describe, expect, it } from 'vitest';
import { emptySlipFormItem } from '../types';
import { taxMaterialRequest } from './taxMaterial';

describe('product material defaults at save time', () => {
  it.each(['UNCLASSIFIED', 'COPPER_BASED', 'OTHER_METAL'] as const)(
    'lets the server use the current product default instead of the draft value %s', classification => {
      expect(taxMaterialRequest({
        ...emptySlipFormItem(), taxMaterialClassification: classification,
        taxMaterialClassificationSource: 'PRODUCT_DEFAULT',
      })).toEqual({});
    },
  );

  it('leaves saved material snapshots to the server instead of resubmitting a mutable product default', () => {
    expect(taxMaterialRequest({
      ...emptySlipFormItem(), itemId: 91, taxMaterialClassification: 'UNCLASSIFIED',
      taxMaterialClassificationSource: 'LEGACY_UNCLASSIFIED',
    })).toEqual({});
  });

  it('preserves a completed manual choice made in the previous editor', () => {
    expect(taxMaterialRequest({
      ...emptySlipFormItem(), taxMaterialClassification: 'OTHER_METAL',
      taxMaterialClassificationSource: 'MANUAL_OVERRIDE',
      taxMaterialOverrideReason: '  成分確認済み  ',
    })).toEqual({
      taxMaterialClassification: 'OTHER_METAL', taxMaterialOverrideReason: '成分確認済み',
    });
  });

  it('does not make an unfinished old choice block a draft now that the row editor is gone', () => {
    expect(taxMaterialRequest({
      ...emptySlipFormItem(), taxMaterialClassification: 'OTHER_METAL',
      taxMaterialClassificationSource: 'MANUAL_OVERRIDE', taxMaterialOverrideReason: '  ',
    })).toEqual({});
  });
});
