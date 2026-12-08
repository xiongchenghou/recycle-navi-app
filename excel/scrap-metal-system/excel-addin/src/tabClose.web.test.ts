// Web の utils を丸ごと読む照合テスト（tsc からは外してある: tsconfig の exclude）
import { describe, expect, it } from 'vitest';
import { canSaveTab } from '@/utils/slipTabState';
import { canDraftTab } from '@/utils/slipDraftSave';
import type { SlipTabState } from '@/types';
import { tabCloseView } from './tabCloseView';
import { emptyLine, newDraft } from './model';

const tab = (d: ReturnType<typeof newDraft>) => tabCloseView(d) as unknown as SlipTabState;
const line = { ...emptyLine(), productName: '銅A', productId: 1, gross: 30, unitPrice: 2070 };

describe('加载项の標签を Web の判定に掛けると、Web の箱と同じ札になる', () => {
  it('車号・名前・品目が揃えば保存できる側（伝票にできます）', () => {
    expect(canSaveTab(tab({ ...newDraft('a'), plateNo: '7701', customerName: '甲', lines: [line] }))).toEqual({ ok: true, missing: [] });
  });
  it('足りない項目は Web と同じ並びで出る', () => {
    expect(canSaveTab(tab({ ...newDraft('b'), plateNo: '', customerName: '', lines: [emptyLine()] })).missing).toEqual(['車号', '顧客名', '品目']);
    expect(canSaveTab(tab({ ...newDraft('c'), plateNo: '', customerName: '甲', lines: [line] })).missing).toEqual(['車号']);
  });
  it('単価の無い行は品目に数えない（Web の isUnpricedItem と同じ）', () => {
    expect(canSaveTab(tab({ ...newDraft('d'), plateNo: '1', customerName: '甲', lines: [{ ...line, unitPrice: 0 }] })).missing).toEqual(['品目']);
  });
  it('下書きにはできない扱い（加载项にサーバー下書きの道が無い）', () => {
    expect(canDraftTab(tab({ ...newDraft('e'), plateNo: '7701', customerName: '甲', lines: [line] }))).toBe(false);
  });
});
