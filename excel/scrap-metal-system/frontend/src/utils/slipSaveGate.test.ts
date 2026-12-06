import { describe, it, expect } from 'vitest';
import { canSkipSave, saveReachedSlip } from './slipSaveGate';

describe('canSkipSave — 下書きのまま押し直したら検査をやり直す（BOARD #13）', () => {
  it('編集中は飛ばさない', () => {
    expect(canSkipSave({ isDirty: true, savedSlipId: null, serverDraftId: null })).toBe(false);
    expect(canSkipSave({ isDirty: true, savedSlipId: 5, serverDraftId: null })).toBe(false);
  });
  it('🔴 下書きに回ったタブ（伝票 id 無し・下書き id 有り・未編集）は飛ばさない', () => {
    expect(canSkipSave({ isDirty: false, savedSlipId: null, serverDraftId: 12 })).toBe(false);
  });
  it('保存済みの伝票で未編集なら飛ばす', () => {
    expect(canSkipSave({ isDirty: false, savedSlipId: 5, serverDraftId: null })).toBe(true);
  });
  it('空の新規タブ（何も無い・未編集）は飛ばす —— 空の下書きを作らない', () => {
    expect(canSkipSave({ isDirty: false, savedSlipId: null, serverDraftId: null })).toBe(true);
  });
});

describe('saveReachedSlip — 下書き止まりを「保存成功」と扱わない', () => {
  const saved = { savedSlipId: 1, isDirty: false, saving: false, hasError: false };
  it('伝票 id があり、現在の入力が保存済みなら true', () => {
    expect(saveReachedSlip(saved)).toBe(true);
  });
  it('下書き止まり・タブ無しは false', () => {
    expect(saveReachedSlip({ ...saved, savedSlipId: null })).toBe(false);
    expect(saveReachedSlip(undefined)).toBe(false);
  });
  it.each(['isDirty', 'saving', 'hasError'] as const)('旧 id があっても %s なら保存完了ではない', field => {
    expect(saveReachedSlip({ ...saved, [field]: true })).toBe(false);
  });
});
