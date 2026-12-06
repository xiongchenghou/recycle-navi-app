import { describe, expect, it } from 'vitest';
import type { CounterSession } from '../api/counter';
import { counterAutoPrintPreparationIdentity, type CounterAutoPrintPreparationInput } from './counterAutoPrintPreparation';
const candidate = (): CounterAutoPrintPreparationInput => ({
  slipType: 'PURCHASE', tabId: 'tab-A', activeTabId: 'tab-A', isActive: true, enabled: true, activeSessionId: 'receipt-A',
  customerId: 9, plateNo: '1234', savedSlipId: null, isDirty: true, revision: 'current', busy: false, alreadyPrinted: false,
  session: { id: 'receipt-A', pcTabKey: 'tab-A', customerId: 9, plateNo: '1234', status: 'COMPLETED', signedAt: 'now', detailsConfirmedAt: 'now',
    details: { rev: 'current', confirmedRev: 'current', total: 100, confirmedTotal: 100 } },
});
describe('確認済み受付の自動印刷準備', () => {
  // 大王 11-08 卡答「走代理的电脑后台也打」: 自動印刷（代理）の PC は、別の標签を操作中でも準備を始める
  it.each([{ isActive: false }, { activeTabId: 'tab-B' }, { isActive: false, activeTabId: 'tab-B' }])('裏の標签でも準備する %o', patch => {
    expect(counterAutoPrintPreparationIdentity({ ...candidate(), ...patch })).toBe(JSON.stringify(['receipt-A', 'current']));
  });
  it('裏の標签では本人確認の窓が要る受付を始めない（表へ戻ったら同じ版で始める）', () => {
    const pending = { ...candidate().session!, identityResolution: JSON.stringify({ outcome: 'PENDING_PC_IDENTITY' }) };
    expect(counterAutoPrintPreparationIdentity({ ...candidate(), isActive: false, activeTabId: 'tab-B', session: pending })).toBeNull();
    expect(counterAutoPrintPreparationIdentity({ ...candidate(), session: pending })).toBe(JSON.stringify(['receipt-A', 'current']));
  });
  it('新規は正式伝票IDや收下を要求せず保存の門へ渡す', () => {
    expect(counterAutoPrintPreparationIdentity(candidate())).toBe(JSON.stringify(['receipt-A', 'current']));
    expect(counterAutoPrintPreparationIdentity({ ...candidate(), customerId: undefined })).not.toBeNull();
  });
  it('同じ保存済み伝票を編集した便も未收下のまま準備へ渡す', () => {
    const c = candidate(); c.savedSlipId = 77; c.session!.slipId = 77;
    expect(counterAutoPrintPreparationIdentity(c)).not.toBeNull();
    expect(counterAutoPrintPreparationIdentity({ ...c, isDirty: false })).toBeNull();
  });
  it.each([{ enabled: false }, { busy: true },
    { alreadyPrinted: true }, { managementOnly: true }, { activeSessionId: 'receipt-B' }, { customerId: 8 },
    { plateNo: '4321' }, { revision: 'edited' }, { session: null }])('操作対象外は保存も始めない %o', patch => {
      expect(counterAutoPrintPreparationIdentity({ ...candidate(), ...patch })).toBeNull();
    });
  it('受付・署名・本当の明細確認・金額のいずれかが欠けても始めない', () => {
    const c = candidate();
    for (const session of [{ ...c.session!, pcTabKey: 'tab-B' }, { ...c.session!, status: 'IN_PROGRESS' as const },
      { ...c.session!, signedAt: undefined }, { ...c.session!, detailsConfirmedAt: undefined },
      { ...c.session!, details: { ...c.session!.details, confirmedTotal: 101 } },
      { ...c.session!, details: { ...c.session!.details, confirmedRev: 'old' } }]) {
      expect(counterAutoPrintPreparationIdentity({ ...c, session })).toBeNull();
    }
  });
  it('正式伝票に付いている過去の控えを新規や別伝票に使わない', () => {
    const c = candidate(); c.session!.slipId = 77;
    expect(counterAutoPrintPreparationIdentity(c)).toBeNull();
    expect(counterAutoPrintPreparationIdentity({ ...c, savedSlipId: 88 })).toBeNull();
  });
  it('quickは会社が明示一致した便だけを通し、法人取引先と証明書の人は混同しない', () => {
    const c = candidate(); c.session!.receptionMode = 'CORPORATE_QUICK';
    expect(counterAutoPrintPreparationIdentity(c)).not.toBeNull();
    expect(counterAutoPrintPreparationIdentity({ ...c, customerId: undefined })).toBeNull();
    c.session!.partyConfirmedCustomerId = 38;
    expect(counterAutoPrintPreparationIdentity({ ...c, customerId: 38 })).not.toBeNull();
    expect(counterAutoPrintPreparationIdentity({ ...c, customerId: 9 })).toBeNull();
  });
  it('同じ受付・版は同じ印、新しい版または受付は異なる印になる', () => {
    const c = candidate(); const first = counterAutoPrintPreparationIdentity(c);
    expect(counterAutoPrintPreparationIdentity(candidate())).toBe(first);
    c.session!.id = 'receipt-B'; c.activeSessionId = 'receipt-B';
    expect(counterAutoPrintPreparationIdentity(c)).not.toBe(first);
    c.revision = 'new'; c.session!.details = { rev: 'new', confirmedRev: 'new', total: 200, confirmedTotal: 200 };
    expect(counterAutoPrintPreparationIdentity(c)).not.toBe(first);
  });
});

describe('🔴 販売: 確認・署名した便も保存 → 自動印刷の準備をする（大王 2026-11-25）', () => {
  const details = { rev: 'current', confirmedRev: 'current', total: 100, confirmedTotal: 100 };
  // 販売は確認と署名が 1 手。signedAt・確認時刻は空のまま、受付は刷り終わるまで IN_PROGRESS
  const sale = (patch: Partial<CounterSession> = {}): CounterAutoPrintPreparationInput => ({ ...candidate(), slipType: 'SALE',
    session: { id: 'receipt-A', pcTabKey: 'tab-A', plateNo: '1234', mode: 'SALE', status: 'IN_PROGRESS', details, ...patch } });
  const id = JSON.stringify(['receipt-A', 'current']);
  it('未保存の便は保存の門へ渡す（署名の時刻は求めない）', () => {
    expect(counterAutoPrintPreparationIdentity(sale())).toBe(id);
  });
  it('保存済みでも受付がまだ伝票に付いていなければ付けに行く。付いていれば準備は要らない', () => {
    expect(counterAutoPrintPreparationIdentity({ ...sale(), savedSlipId: 77, isDirty: false })).toBe(id);
    expect(counterAutoPrintPreparationIdentity({ ...sale({ slipId: 77 }), savedSlipId: 77, isDirty: false })).toBeNull();
  });
  it.each<[string, Partial<CounterSession>]>([
    ['まだ確認していない', { details: { rev: 'current', total: 100 } }],
    ['確認した後に送り直した', { details: { ...details, confirmedRev: 'old' } }],
    ['確認した合計と違う', { details: { ...details, confirmedTotal: 101 } }],
    ['取り消した受付', { status: 'CANCELLED' }],
    ['別の車', { plateNo: '4321' }],
    ['別の伝票に付いている', { slipId: 78 }],
  ])('%s → 始めない', (_name, patch) => {
    expect(counterAutoPrintPreparationIdentity(sale(patch))).toBeNull();
  });
  it('印刷済み・明細を直した・自動印刷 OFF → 始めない', () => {
    for (const patch of [{ alreadyPrinted: true }, { revision: 'edited' }, { enabled: false }]) {
      expect(counterAutoPrintPreparationIdentity({ ...sale(), ...patch })).toBeNull();
    }
  });
  it('伝票の種別と受付の種別が違う便は始めない（販売⇔仕入を切り替えた直後）', () => {
    expect(counterAutoPrintPreparationIdentity({ ...sale(), slipType: 'PURCHASE' })).toBeNull();
    expect(counterAutoPrintPreparationIdentity({ ...candidate(), slipType: 'SALE' })).toBeNull();
  });
  it('買取は従来どおり署名の時刻が要る・保存済みで付いていない便は準備しない', () => {
    expect(counterAutoPrintPreparationIdentity({ ...candidate(), session: { ...candidate().session!, signedAt: undefined } })).toBeNull();
    expect(counterAutoPrintPreparationIdentity({ ...candidate(), savedSlipId: 77, isDirty: false })).toBeNull();
  });
});
