import { describe, expect, it } from 'vitest';
import { counterAutoCollect, counterPrintWouldStrandSignature, counterSaveCollectsFirst } from './counterAutoCollect';
import type { CounterSession } from '../api/counter';
import type { SlipTabState } from '../types';

const session = (over: Partial<CounterSession> = {}): CounterSession => ({
  id: 's1', pcTabKey: 'tab-1', status: 'COMPLETED', signedAt: '2026-09-27T10:00:00', ...over,
});
const tab = (over: Partial<SlipTabState> = {}) => ({ id: 'tab-1', customerId: null, ...over }) as SlipTabState;
const one = (customerId: number) => JSON.stringify({ outcome: 'ONE', customerId, candidates: [], hints: [], reason: '' });

describe('counterAutoCollect（客が確認し終えたら自動で受け取る・大王 2026-09-27 11:2x）', () => {
  it('送信済み・未受取・このタブの受付なら受け取る', () => {
    expect(counterAutoCollect(session(), tab())).toBe('COLLECT');
    expect(counterAutoCollect(session({ identityResolution: one(7) }), tab({ customerId: 7 }))).toBe('COLLECT');
  });

  it('まだ確認していない・受け取り済み・別のタブの受付・受付が無い は何もしない', () => {
    expect(counterAutoCollect(session({ status: 'IN_PROGRESS', signedAt: undefined }), tab())).toBe('NONE');
    expect(counterAutoCollect(session({ collectedAt: '2026-09-27T10:01:00' }), tab())).toBe('NONE');
    expect(counterAutoCollect(session({ pcTabKey: 'tab-2' }), tab())).toBe('NONE');
    expect(counterAutoCollect(null, tab())).toBe('NONE');
    expect(counterAutoCollect(session(), undefined)).toBe('NONE');
  });

  it('🔴 証明書が別の人を指す・複数に当たる ときは自動で受け取らず、人に見せる', () => {
    expect(counterAutoCollect(session({ identityResolution: one(8), customerId: 8 }), tab({ customerId: 7 }))).toBe('HOLD');
    expect(counterAutoCollect(session({
      identityResolution: JSON.stringify({ outcome: 'AMBIGUOUS', candidates: [1, 2], hints: [], reason: '' }),
    }), tab())).toBe('HOLD');
  });
});

describe('counterPrintWouldStrandSignature（署名が結ばれないまま刷らない・Q-20260927-03）', () => {
  it('🔴 署名済みで未受取・受け取れる受付なら刷らせない（保存前でも —— 印刷は保存してから刷る）', () => {
    expect(counterPrintWouldStrandSignature(session({ status: 'COMPLETED' }), 'tab-1')).toBe(true);
    expect(counterPrintWouldStrandSignature(session({ status: 'IN_PROGRESS' }), 'tab-1')).toBe(true);
  });
  it('受け取り済み・署名なし・別のタブ・期限切れや取消（受け取れない＝止めると出口が無い）は止めない', () => {
    expect(counterPrintWouldStrandSignature(session({ collectedAt: '2026-09-27T10:01:00' }), 'tab-1')).toBe(false);
    expect(counterPrintWouldStrandSignature(session({ signedAt: undefined }), 'tab-1')).toBe(false);
    expect(counterPrintWouldStrandSignature(session(), 'tab-2')).toBe(false);
    expect(counterPrintWouldStrandSignature(session({ status: 'EXPIRED' }), 'tab-1')).toBe(false);
    expect(counterPrintWouldStrandSignature(session({ status: 'CANCELLED' }), 'tab-1')).toBe(false);
    expect(counterPrintWouldStrandSignature(null, 'tab-1')).toBe(false);
  });
});


it('confirmed company profile with a signature still waits for customer details completion', () => {
  expect(counterAutoCollect(session({status:'IN_PROGRESS',partyProfileConfirmed:true}),tab())).toBe('NONE');
  expect(counterAutoCollect(session({status:'COMPLETED',partyProfileConfirmed:true,identityResolution:one(8)}),tab())).toBe('COLLECT');
});


/** 大王 2026-10-07 Q-20261007-15「客人签字以后…自动收下就行了」＝<b>署名したら</b>受け取る。明細の確認は別の話で、受け取りの条件に並べない */
describe('署名が済んだら自動で受け取る（明細の確認を待たない）', () => {
  it('署名済み（signedAt）で、まだ送信済み（COMPLETED）になっていなくても受け取る', () => {
    expect(counterAutoCollect(session({ status: 'IN_PROGRESS', step: 'DETAILS' }), tab())).toBe('COLLECT');
    expect(counterAutoCollect(session({ status: 'IN_PROGRESS', identityResolution: one(7) }), tab({ customerId: 7 }))).toBe('COLLECT');
  });

  it('署名がまだ（signedAt なし）なら、COMPLETED でない限り受け取らない', () => {
    expect(counterAutoCollect(session({ status: 'IN_PROGRESS', signedAt: undefined }), tab())).toBe('NONE');
    expect(counterAutoCollect(session({ status: 'PENDING', signedAt: undefined }), tab())).toBe('NONE');
  });

  it('期限切れ・取消・中断の受付は受け取らない（出口は別）', () => {
    for (const status of ['EXPIRED', 'CANCELLED', 'SUSPENDED'] as const)
      expect(counterAutoCollect(session({ status }), tab())).toBe('NONE');
  });

  it('🔴 例外は署名の後でも黙って受け取らない: 証明書が別人／複数一致は HOLD（人に見せる）', () => {
    expect(counterAutoCollect(session({ status: 'IN_PROGRESS', identityResolution: one(8), customerId: 8 }), tab({ customerId: 7 }))).toBe('HOLD');
    expect(counterAutoCollect(session({
      status: 'IN_PROGRESS', identityResolution: JSON.stringify({ outcome: 'AMBIGUOUS', candidates: [1, 2], hints: [], reason: '' }),
    }), tab())).toBe('HOLD');
  });

  it('既存の裁定は保つ: 法人の確認済み申告は、署名があっても客の明細確認の完了（COMPLETED）まで待つ', () => {
    expect(counterAutoCollect(session({ status: 'IN_PROGRESS', partyProfileConfirmed: true }), tab())).toBe('NONE');
    expect(counterAutoCollect(session({ status: 'COMPLETED', partyProfileConfirmed: true }), tab())).toBe('COLLECT');
  });

  it('二度は受け取らない（幂等）: 受け取り済み・別タブ・別の受付は NONE', () => {
    expect(counterAutoCollect(session({ status: 'IN_PROGRESS', collectedAt: '2026-10-07T10:01:00' }), tab())).toBe('NONE');
    expect(counterAutoCollect(session({ status: 'IN_PROGRESS', pcTabKey: 'tab-2' }), tab())).toBe('NONE');
    expect(counterAutoCollect(session({ status: 'IN_PROGRESS', mode: 'SALE' }), tab())).toBe('NONE');
  });

  /** 司機直接署名（Q-21）の法人受付: 申告の頁を通らないので partyProfileConfirmed は立たない。署名後に自動で受け取れる（A 審 c2 ③） */
  it('🔴 直接署名の法人受付（partyProfileConfirmed なし・署名済み）は署名の時点・完了後のどちらでも自動で受け取る', () => {
    const direct = { partyKind: 'CORPORATE' as const, partyProfileConfirmed: false, customerId: 9 };
    expect(counterAutoCollect(session({ ...direct, status: 'IN_PROGRESS' }), tab({ customerId: 9 }))).toBe('COLLECT');
    expect(counterAutoCollect(session({ ...direct, status: 'COMPLETED' }), tab({ customerId: 9 }))).toBe('COLLECT');
  });

  it('対照: 法人の確認済み申告（partyProfileConfirmed）は従来どおり明細確認の完了まで待つ', () => {
    const confirmed = { partyKind: 'CORPORATE' as const, partyProfileConfirmed: true, customerId: 9 };
    expect(counterAutoCollect(session({ ...confirmed, status: 'IN_PROGRESS' }), tab({ customerId: 9 }))).toBe('NONE');
    expect(counterAutoCollect(session({ ...confirmed, status: 'COMPLETED' }), tab({ customerId: 9 }))).toBe('COLLECT');
  });
});

describe('AMBIGUOUS でも、人が選ぶ物が無いなら止めない（大王 2026-10-08）', () => {
  const amb = (candidates: number[], extra: Record<string, unknown> = {}) =>
    JSON.stringify({ outcome: 'AMBIGUOUS', candidates, hints: [], reason: '証明書の生年月日を読み取れていません', ...extra });
  it('🔴 候補 0 件（証明書を読めていない）→ COLLECT（「収下」を押させない）', () => {
    expect(counterAutoCollect(session({ identityResolution: amb([]) }), tab({ customerId: 5 }))).toBe('COLLECT');
  });
  it('🔴 操作員が既に選んだ客（pickedCustomerId＝このタブの客）→ 候補が複数でも COLLECT', () => {
    expect(counterAutoCollect(session({ identityResolution: amb([1, 2], { pickedCustomerId: 5 }) }), tab({ customerId: 5 }))).toBe('COLLECT');
  });
  it('複数候補で誰も選んでいない／別の客を選んでいる → HOLD のまま', () => {
    expect(counterAutoCollect(session({ identityResolution: amb([1, 2]) }), tab({ customerId: 5 }))).toBe('HOLD');
    expect(counterAutoCollect(session({ identityResolution: amb([1, 2], { pickedCustomerId: 9 }) }), tab({ customerId: 5 }))).toBe('HOLD');
  });
});

describe('保存の前に収下を済ませるか（本番 65444・2026-11-25: 署名と同時の自動保存が、自動収下を追い越して止まった）', () => {
  const context = { sessionId: 's1', pcTabKey: 'tab-1', accountId: 42, accountSelectionVersion: 'account', identityVersion: 'identity', vehicleVersion: 'vehicle', choiceRev: null,
    ready: false, signed: true, collected: false, canReselect: false, reason: 'WAITING_COLLECTION',
    registered: { name: '合成', address: '' }, confirmed: { name: 'GOUSEI', address: '' },
    vehicle: { plateNo: '1234', plateRegion: '', plateClass: '', plateKana: '' } };
  const waiting = (over: Partial<CounterSession> = {}, patch: Record<string, unknown> = {}) => session({ customerId: 42, plateNo: '1234',
    displayJson: JSON.stringify({ transactionProfileContext: { ...context, ...patch } }), ...over });
  const mine = tab({ customerId: 42, customerName: '合成', plateNo: '1234' } as Partial<SlipTabState>);
  it('🔴 残りが自動の収下だけなら先に済ませる', () => {
    expect(counterSaveCollectsFirst(waiting(), mine)).toBe(true);
    expect(counterSaveCollectsFirst(waiting({ status: 'IN_PROGRESS' }), mine)).toBe(true);
    expect(counterSaveCollectsFirst(waiting({ slipId: 77 }), { ...mine, savedSlipId: 77 })).toBe(true);
  });
  it('未署名・収下済み・別のタブ・別の伝票・資料の無い受付・もう待っていない受付は対象外', () => {
    for (const s of [waiting({ signedAt: undefined }), waiting({ collectedAt: 'now' }), waiting({ pcTabKey: 'tab-2' }),
      waiting({ slipId: 88 }), session({ customerId: 42, plateNo: '1234' }), waiting({}, { ready: true, collected: true, reason: null }),
      waiting({}, { reason: 'IDENTITY_SOURCE_CHANGED' })]) expect(counterSaveCollectsFirst(s, mine), JSON.stringify(s)).toBe(false);
    expect(counterSaveCollectsFirst(waiting(), undefined)).toBe(false);
  });
  it('🔴 証明書が別の人を指す（HOLD）ときは黙って受け取らない', () => {
    expect(counterSaveCollectsFirst(waiting({ identityResolution: one(8), customerId: 8 }), mine)).toBe(false);
  });
});
