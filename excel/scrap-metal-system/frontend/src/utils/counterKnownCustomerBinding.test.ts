import { describe, expect, it } from 'vitest';
import manualServerDto from './fixtures/manual-first-collected-session.json';
import type { CounterSession } from '../api/counter';
import type { Customer, SlipTabState } from '../types';
import slipFormSource from '../components/SlipForm.tsx?raw';
import { codeOnly } from './testing/sourceGuards';
import {
  confirmedCounterVisitName, resignedCounterVisitName, counterSignatureRevisionKey, counterCompanySwitchNotice, counterCollectedWriteConflict,
  counterDocumentChoiceBlocksSave, counterProfileChoiceSavesWithFallback, counterProfileChoiceWaitsForCustomer, counterCollectedProfileBelongsToTab, counterIdentityDraftMessageKey, counterIdentityNeedsDraft, counterSessionAppliesToSlip, counterSessionIdForSave,
  counterVerifiedCustomerConflict, isCounterSessionGone,
  recognizedCounterCustomerId, recognizedCounterCustomerPatch, counterCollectedPointerRecoverable, operatorPickOverridesParty,
  counterCancelledRecognitionToRelease, counterSessionAbandoned, createCounterCustomerGoneLedger } from './counterKnownCustomerBinding';

const session: CounterSession = {
  id: 'visit-1', pcTabKey: 'tab-1', plateNo: '1234', customerId: 42,
  identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 42 }),
};
const tab = { id: 'tab-1', plateNo: '1234', customerName: '架空 太郎',
  customerId: undefined, pendingInvoiceRegistration: '' } as SlipTabState;
const customer = { id: 42, name: '架空太郎', plateNo: '9999',
  address: '現在の連絡先住所', invoiceRegistration: '' } as Customer;

describe('正本の収下済みprofileは同じタブと完整車牌にだけ控えを復元する', () => {
  const profile={sessionId:session.id,pcTabKey:tab.id,accountId:42,accountSelectionVersion:'account',identityVersion:'identity',vehicleVersion:'vehicle',choiceRev:null,
    ready:true,signed:true,collected:true,canReselect:true,reason:null,registered:{name:'合成',address:'住所'},confirmed:{name:'合成',address:'住所'},
    vehicle:{plateNo:'1234',plateRegion:'相模',plateClass:'100',plateKana:'さ'}};
  const received: CounterSession={...session,status:'COMPLETED',signedAt:'2026-10-04T00:01:00',collectedAt:'2026-10-04T00:02:00',displayJson:JSON.stringify({transactionProfileContext:profile})};
  const own={...tab,customerId:42,pendingPlateRegion:'相模',pendingPlateClass:'100',pendingPlateKana:'さ'};
  it('正本だけで回復を許すが、控えを記憶する前の保存は従来どおり名乗らない',()=>{
    expect(counterCollectedProfileBelongsToTab(received,own)).toBe(true);
    expect(counterSessionIdForSave(received,own,null)).toBeUndefined();
    expect(counterSessionIdForSave(received,own,received.id)).toBe(received.id);
  });
  it.each([{id:'other-tab'},{customerId:99},{plateNo:'9999'},{pendingPlateRegion:'横浜'},{pendingPlateClass:'300'},{pendingPlateKana:'あ'},{savedSlipId:88,savedSlipVersion:3}])('別のタブ・口座・完整車牌・保存対象は拒む %j',patch=>{
    expect(counterCollectedProfileBelongsToTab(received,{...own,...patch})).toBe(false);
  });
  it.each([{ready:false},{signed:false},{collected:false},{canReselect:false},{reason:'SOURCE_CHANGED'}])('未完了・source不一致は拒む %j',patch=>{
    expect(counterCollectedProfileBelongsToTab({...received,displayJson:JSON.stringify({transactionProfileContext:{...profile,...patch}})},own)).toBe(false);
  });
  it('generic row・期限切れ・取消は回復資格にならない',()=>{
    expect(counterCollectedProfileBelongsToTab({...received,displayJson:undefined},own)).toBe(false);
    for(const status of ['EXPIRED','CANCELLED'] as const)expect(counterCollectedProfileBelongsToTab({...received,status},own)).toBe(false);
  });
  it('最新sessionの紐付けがBでも、専用GETが明示的にA/版を返した時だけAを保存する',()=>{
    const a={...own,savedSlipId:88,savedSlipVersion:3};
    const bound={...received,slipId:99,displayJson:JSON.stringify({transactionProfileContext:{...profile,slipId:88,expectedSlipVersion:3}})};
    expect(counterSessionIdForSave(bound,a,bound.id)).toBe(bound.id);
    expect(counterCollectedProfileBelongsToTab(bound,{...a,savedSlipVersion:4})).toBe(false);
  });
});

describe('今回の証明書の確認待ちは入力済みのお客様でも正式保存させない', () => {
  const complete = { ...tab, customerId: 42 };
  const blocked: CounterSession = { ...session, status: 'IN_PROGRESS', mode: 'PURCHASE', intakeId: 55,
    partyConfirmedCustomerId: 42, partyProfileConfirmed: true,
    identityResolution: JSON.stringify({ outcome: 'AMBIGUOUS', pickedCustomerId: 42, candidates: [42],
      documentResolution: { state: 'NEEDS_CHOICE', intakeId: 55, intakeSha256: 'a'.repeat(64), reason: '合成確認待ち' },
      operatorChoiceCandidateIds: [42], operatorChoiceRecheckRequired: true }) };
  it('選択済み・partyConfirmedCustomerId一致でも、同源NEEDS_CHOICEは下書きに残す', () => {
    expect(counterIdentityNeedsDraft(blocked, complete)).toBe(true);
  });
  it('操作員選択後のiPad再確認が未完了ならONE表示でも下書きに残す', () => {
    expect(counterIdentityNeedsDraft({ ...blocked, identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 42,
      operatorChoiceRecheckRequired: true }) }, complete)).toBe(true);
  });
  it('別intakeの旧NEEDS・通常ONE・SALE・クイックを新しい門へ広げない', () => {
    const old = { ...blocked, intakeId: 56, identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 42,
      documentResolution: { state: 'NEEDS_CHOICE', intakeId: 55, intakeSha256: 'a'.repeat(64) } }) };
    expect(counterIdentityNeedsDraft(old, complete)).toBe(false);
    expect(counterIdentityNeedsDraft({ ...blocked, identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 42 }) }, complete)).toBe(false);
    expect(counterIdentityNeedsDraft({ ...blocked, mode: 'SALE' }, complete)).toBe(false);
    expect(counterIdentityNeedsDraft({ ...blocked, receptionMode: 'CORPORATE_QUICK' }, complete)).toBe(false);
  });
  it('同tabの車号手直しだけでは未解決の本次証明書を捨てず、別tab・別伝票は巻き込まない', () => {
    expect(counterDocumentChoiceBlocksSave(blocked, { ...complete, plateNo: '5678' })).toBe(true);
    expect(counterDocumentChoiceBlocksSave(blocked, { ...complete, id: 'other-tab' })).toBe(false);
    expect(counterDocumentChoiceBlocksSave({ ...blocked, slipId: 88 }, complete)).toBe(false);
  });
});

describe('plate-only counter visit binds an existing customer', () => {
  it('accepts only the same tab, session, vehicle and server ONE result', () => {
    expect(recognizedCounterCustomerId(session, tab, session.id)).toBe(42);
    expect(recognizedCounterCustomerId(session, tab, 'old-visit')).toBeNull();
    expect(recognizedCounterCustomerId(session, { ...tab, id: 'other-tab' }, session.id)).toBeNull();
    expect(recognizedCounterCustomerId(session, { ...tab, plateNo: '5678' }, session.id)).toBeNull();
    expect(recognizedCounterCustomerId({ ...session, identityResolution: JSON.stringify({ outcome: 'AMBIGUOUS', customerId: 42 }) }, tab, session.id)).toBeNull();
    expect(recognizedCounterCustomerId({ ...session, identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 99 }) }, tab, session.id)).toBeNull();
    expect(recognizedCounterCustomerId(session, { ...tab, customerId: 99 }, session.id)).toBeNull();
  });

  it('keeps the current visit plate and typed fields while taking the old customer ID', () => {
    const patch = recognizedCounterCustomerPatch(session, tab, session.id, customer);
    expect(patch).toMatchObject({ customerId: 42, customerAddress: '現在の連絡先住所' });
    expect(patch).not.toHaveProperty('plateNo');
    expect(patch).not.toHaveProperty('slipType');
    expect(recognizedCounterCustomerPatch(session, tab, session.id, { ...customer, id: 99 })).toBeNull();
  });

  it('does not silently attach an operator-entered different person or invoice', () => {
    expect(recognizedCounterCustomerPatch(session, { ...tab, customerName: '別人' }, session.id, customer)).toBeNull();
    expect(recognizedCounterCustomerPatch(session, { ...tab, pendingInvoiceRegistration: 'T1234567890123' }, session.id, customer)).toBeNull();
  });

  it('客が確認した修正氏名は一意な証明書引当の後も残す。未確認の別名は採用しない', () => {
    const modified = { ...tab, customerName: '修正済 氏名' };
    const confirmed = { ...session, profileConfirmedAt: 't', submittedJson: JSON.stringify({ declared: { name: modified.customerName } }) };
    expect(recognizedCounterCustomerPatch(confirmed, modified, session.id, customer)).toMatchObject({ customerId: 42, customerName: modified.customerName });
    expect(recognizedCounterCustomerPatch({ ...confirmed, profileConfirmedAt: undefined }, modified, session.id, customer)).toBeNull();
  });

  it('holds unfinished, ambiguous or contradictory identity as a draft; completed unmatched may register', () => {
    expect(counterIdentityNeedsDraft({ ...session, status: 'IN_PROGRESS', identityResolution: undefined, customerId: undefined }, tab)).toBe(true);
    expect(counterIdentityNeedsDraft({ ...session, identityResolution: JSON.stringify({ outcome: 'AMBIGUOUS' }), customerId: undefined }, tab)).toBe(true);
    expect(counterIdentityNeedsDraft({ ...session, identityResolution: JSON.stringify({ outcome: 'ONE', customerId: 42 }), customerId: undefined }, tab)).toBe(true);
    expect(counterIdentityNeedsDraft({ ...session, pcTabKey: 'other-tab' }, tab)).toBe(true);
    expect(counterIdentityNeedsDraft({ ...session, status: 'COMPLETED', identityResolution: JSON.stringify({ outcome: 'NOT_FOUND' }), customerId: undefined }, tab)).toBe(false);
  });

  /* 🔴 1.3 独審 HOLD（0feb）: 「証件の氏名＋証件住所」で一意に当たった客を
     操作員が手で別の客へ替えても、名前が同じなら誰も気づかない。
     ここでは受付の段で生きている NOT_FOUND を「まだ終わっていない」として扱う ——
     客が iPad で氏名を直すと ONE に変わるので、今ここで新客を作ると重複になる。 */
  it.each([
    ['PENDING', true],
    ['IN_PROGRESS', true],
    ['SUSPENDED', true],
    [undefined, true],
    ['COMPLETED', false],
    ['CANCELLED', false],
    ['EXPIRED', false],
  ] as const)('NOT_FOUND while the visit is %s → hold as draft: %s', (status, expected) => {
    expect(counterIdentityNeedsDraft({ ...session, status,
      identityResolution: JSON.stringify({ outcome: 'NOT_FOUND' }), customerId: undefined }, tab)).toBe(expected);
  });

  it('wires the same binding before a new customer can be created by Save', () => {
    const read = slipFormSource.slice(slipFormSource.indexOf('const handleCounterSessionRead'), slipFormSource.indexOf('const applyCounterPlate'));
    const collected = slipFormSource.slice(slipFormSource.indexOf('const handleCounterCollected'), slipFormSource.indexOf('const runIdDocAction'));
    const save = slipFormSource.slice(slipFormSource.indexOf('const performSave'), slipFormSource.indexOf('const handleManualSave'));
    expect(read).toContain('bindCounterKnownCustomer(s)');
    expect(collected).toContain('await bindCounterKnownCustomer(s)');
    expect(save.indexOf('await bindCounterKnownCustomer(fresh)')).toBeGreaterThan(-1);
    expect(save.indexOf('await bindCounterKnownCustomer(fresh)')).toBeLessThan(save.indexOf('customerApi.create(newCustomerPayload(currentTab))'));
    expect(save.indexOf('counterIdentityNeedsDraft(fresh, currentTab, counterLegacyDeclinedRef.current === fresh.id)')).toBeLessThan(save.indexOf('customerApi.create(newCustomerPayload(currentTab))'));
  });
});

/* 🔴 1.3 独審 HOLD（0feb）の本体: 証件で A と確かめた受付のタブで、操作員が B を選んで保存すると
   保存の検査が丸ごと飛び、後端の attachSlip が受付の客を B へ書き換え、
   署名も証件の写しも B に付く（写しは B の既存の写しを上書きする）。同名なら氏名の食い違い表示も鳴らない。 */
describe('an ID-verified visit is not silently re-assigned to another customer', () => {
  const verified = { ...session, status: 'COMPLETED' } as CounterSession;   // 証件で 42 と確定済み

  it.each([
    ['the operator picked someone else', 77, 42],
    ['the operator kept the verified customer', 42, null],
    ['no customer yet (counterIdentityNeedsDraft decides)', undefined, null],
  ] as const)('%s', (_, chosen, expected) => {
    expect(counterVerifiedCustomerConflict(verified, { ...tab, customerId: chosen })).toBe(expected);
  });

  it('follows a merge that moved the visit to the surviving customer', () => {
    // 顧客統合は counter_sessions.customer_id を統合先へ移すが、identity_resolution の JSON は旧い id のまま
    expect(counterVerifiedCustomerConflict({ ...verified, customerId: 43 }, { ...tab, customerId: 43 })).toBeNull();
  });

  it('does not treat a visit without a unique document match as another person', () => {
    const chosen77 = { ...tab, customerId: 77 };
    // 操作員が先に選んで送った受付は引き当てを走らせない（後端の早期 return）＝証件の裏付けが無い
    expect(counterVerifiedCustomerConflict({ ...session, identityResolution: undefined, customerId: 5 }, chosen77)).toBeNull();
    expect(counterVerifiedCustomerConflict({ ...session, customerId: undefined,
      identityResolution: JSON.stringify({ outcome: 'NOT_FOUND' }) }, chosen77)).toBeNull();
    expect(counterVerifiedCustomerConflict({ ...session, customerId: undefined,
      identityResolution: JSON.stringify({ outcome: 'AMBIGUOUS', candidates: [42, 43] }) }, chosen77)).toBeNull();
  });

  it('checks the verified customer before any formal save, even when a customer is already chosen', () => {
    const save = slipFormSource.slice(slipFormSource.indexOf('const performSave'), slipFormSource.indexOf('const handleManualSave'));
    const conflict = save.indexOf('counterVerifiedCustomerConflict(fresh, currentTab)');
    expect(conflict).toBeGreaterThan(-1);
    expect(conflict).toBeLessThan(save.indexOf('slipApi.update('));
    expect(conflict).toBeLessThan(save.indexOf('slipApi.create('));
    // HOLD の形そのもの: 受付の読み直しを「顧客が空のときだけ」に閉じ込めない
    expect(save).not.toContain('!currentTab.customerId && identitySessionId');
  });

  it('tells the operator to fix the slip customer instead of filing the copy by hand when linking is refused', () => {
    const link = slipFormSource.slice(slipFormSource.indexOf('const linkCounterSignature'), slipFormSource.indexOf('const handleCounterCollected'));
    const refused = link.indexOf('isCounterIdentityMismatch(');
    expect(refused).toBeGreaterThan(-1);
    // 既定の「預かりから手で登録できます」より先に分ける —— 手で登録すると A の写しを B に付けることになる
    expect(refused).toBeLessThan(link.lastIndexOf("t('counterHandoff.idDocHandoverFailedHint')"));
  });
});

/* 🔴 2026-09-25 本地 E2E ①: 保存は上の HOLD で止まるのに、「受け取る」の書き戻しは伝票の顧客（B）へ
   先に走っていた —— A が iPad で申告した電話が B の主档の空欄へ入り、保存を止めても戻らない。
   #268 以後は、B が次に来て証件が B に当たると iPad が A の電話を B に見せる（漏れの鎖）。 */
describe('collecting an ID-verified visit does not write its declarations into another customer', () => {
  const signed = { ...session, status: 'IN_PROGRESS', signedAt: 't' } as CounterSession;   // 証件で 42 と確定・署名済み

  it.each([
    ['the operator picked someone else → hold every write, name the verified customer', 77, 42],
    ['the operator kept the verified customer → write as before', 42, null],
    ['no customer on the slip → nothing of anyone else to overwrite', undefined, null],
  ] as const)('%s', (_, chosen, expected) => {
    expect(counterCollectedWriteConflict(signed, { ...tab, customerId: chosen })).toBe(expected);
  });

  it('follows a merge that moved the visit to the surviving customer', () => {
    // 統合は counter_sessions.customer_id を統合先へ移すが、identity_resolution の JSON は旧い id のまま
    expect(counterCollectedWriteConflict({ ...signed, customerId: 43 }, { ...tab, customerId: 43 })).toBeNull();
    expect(counterCollectedWriteConflict({ ...signed, customerId: 43 }, { ...tab, customerId: 42 })).toBeNull();
    expect(counterCollectedWriteConflict({ ...signed, customerId: 43 }, { ...tab, customerId: 77 })).toBe(43);
  });

  it('writes to the operator\'s choice when the document proves nobody (pre-selected / NOT_FOUND / AMBIGUOUS / broken)', () => {
    const chosen77 = { ...tab, customerId: 77 };
    // 陽性対照: 同じ 77 でも ONE なら止まる —— 下の null が「何でも通す」ではない証拠
    expect(counterCollectedWriteConflict(signed, chosen77)).toBe(42);
    expect(counterCollectedWriteConflict({ ...signed, identityResolution: undefined, customerId: 5 }, chosen77)).toBeNull();
    expect(counterCollectedWriteConflict({ ...signed, customerId: undefined,
      identityResolution: JSON.stringify({ outcome: 'NOT_FOUND' }) }, chosen77)).toBeNull();
    expect(counterCollectedWriteConflict({ ...signed, customerId: undefined,
      identityResolution: JSON.stringify({ outcome: 'AMBIGUOUS', candidates: [42, 43] }) }, chosen77)).toBeNull();
    expect(counterCollectedWriteConflict({ ...signed, identityResolution: '{壊れた' }, chosen77)).toBeNull();
  });

  /* 保存の HOLD は「この伝票へ結び付き得るか」（counterSessionAppliesToSlip）を先に見るが、書き戻しは
     結び付きと関係なく主档へ行く。後端の門（/declared-fields・/plate-details）も受付の状態を見ない。 */
  it.each([
    ['COMPLETED', { status: 'COMPLETED' }],
    ['SUSPENDED', { status: 'SUSPENDED' }],
    ['CANCELLED (signed, so the declaration is kept)', { status: 'CANCELLED' }],
    ['EXPIRED (signed, so the declaration is kept)', { status: 'EXPIRED' }],
    ['already linked to another slip', { slipId: 900 }],
  ] as const)('still holds when the visit is %s', (_, extra) => {
    const visit = { ...signed, ...extra } as CounterSession;
    const chosen77 = { ...tab, customerId: 77, savedSlipId: 901 } as SlipTabState;
    // 保存の門なら結び付かない受付は黙る —— 書き戻しはそれでも止める（下の toBe(42)）
    if ('slipId' in extra || extra.status === 'CANCELLED' || extra.status === 'EXPIRED') {
      expect(counterSessionAppliesToSlip(visit, chosen77, visit.id)).toBe(false);
    }
    expect(counterCollectedWriteConflict(visit, chosen77)).toBe(42);
  });

  it('says nothing without a tab', () => {
    expect(counterCollectedWriteConflict(signed, undefined)).toBeNull();
  });

  it('gates every write-back of a collected visit behind the check, and names the verified customer the way Save does', () => {
    const collected = slipFormSource.slice(slipFormSource.indexOf('const handleCounterCollected'), slipFormSource.indexOf('const runIdDocAction'));
    const writes = slipFormSource.slice(slipFormSource.indexOf('const applyCounterCollectedWrites'), slipFormSource.indexOf('const linkCounterSignature'));
    const save = slipFormSource.slice(slipFormSource.indexOf('const performSave'), slipFormSource.indexOf('const handleManualSave'));
    // 収下は書き戻しを 1 か所（applyCounterCollectedWrites）からしか呼ばない
    expect(collected).toContain('applyCounterCollectedWrites(s)');
    for (const call of ['applyCounterPlate(', 'applyCounterCorporate(', 'applyCounterDeclaredFill(']) {
      expect(collected, `${call} を門の外から呼んでいる`).not.toContain(call);
    }
    // 書き戻しの前に門を見て、食い違えば止まる
    const gate = writes.indexOf('counterCollectedWriteConflict(');
    const stop = writes.indexOf('return;', gate);
    expect(gate).toBeGreaterThan(-1);
    expect(stop).toBeGreaterThan(gate);
    expect(writes.slice(gate, stop)).toContain('markCounterVerifiedOther(');
    for (const call of ['applyCounterPlate(', 'applyCounterCorporate(', 'applyCounterDeclaredFill(']) {
      expect(writes.indexOf(call), `${call} が門より前か、呼ばれていない`).toBeGreaterThan(stop);
    }
    // 保存の HOLD と同じ名乗り（同じ関数・同じ文面キー）
    expect(save).toContain('markCounterVerifiedOther(verifiedOther, fresh.id)');
    const announce = slipFormSource.slice(slipFormSource.indexOf('const markCounterVerifiedOther'), slipFormSource.indexOf('const applyCounterPlate'));
    expect(announce).toContain("t('slip.customerIdentity.counterVerifiedOther', who)");
  });
});

/* 🔴 タブを「クリア」して次の客を打っても、受付条は閉じるまで前の客の受付を指したまま
   （doReset は収下の控え collectedCounterSessionIdRef だけを空にする）。前の客の受付で
   次の客の保存を止めない —— 別人扱いも、下書きへの足止めも、自動の紐付けもしない。
   結び付きが起きるのは「この伝票の番の受付」だけ（attachSlip は収下済み・IN_PROGRESS/COMPLETED）。 */
describe('only the visit that can still be linked to this slip speaks for its identity', () => {
  const visit = { ...session, status: 'IN_PROGRESS' } as CounterSession;
  const saved = (savedSlipId: number | null) => ({ ...tab, savedSlipId }) as SlipTabState;

  it.each([
    ['a live visit not yet collected', visit, saved(null), null, true],
    ['a finished visit not yet collected', { ...visit, status: 'COMPLETED' }, saved(null), null, true],
    ['a paused visit (content kept)', { ...visit, status: 'SUSPENDED' }, saved(null), null, true],
    ['collected for this slip, before it is saved', { ...visit, status: 'COMPLETED', collectedAt: 't' }, saved(null), 'visit-1', true],
    ['collected and linked to this very slip (re-save)', { ...visit, status: 'COMPLETED', collectedAt: 't', slipId: 900 }, saved(900), 'visit-1', true],
    ['linked to the previous slip, tab cleared for the next customer', { ...visit, status: 'COMPLETED', collectedAt: 't', slipId: 900 }, saved(null), null, false],
    ['linked to another slip', { ...visit, status: 'COMPLETED', collectedAt: 't', slipId: 900 }, saved(901), 'visit-1', false],
    ['collected earlier, but the tab was cleared since', { ...visit, status: 'COMPLETED', collectedAt: 't' }, saved(null), null, false],
    ['collected by another visit', { ...visit, status: 'COMPLETED', collectedAt: 't' }, saved(null), 'visit-2', false],
    ['cancelled (content discarded)', { ...visit, status: 'CANCELLED' }, saved(null), null, false],
    ['expired before collection', { ...visit, status: 'EXPIRED' }, saved(null), null, false],
    ['expired after collection (never linked automatically)', { ...visit, status: 'EXPIRED', collectedAt: 't' }, saved(null), 'visit-1', false],
  ] as const)('%s → %s', (_, s, t, collected, expected) => {
    expect(counterSessionAppliesToSlip(s as CounterSession, t, collected)).toBe(expected);
  });

  it('is consulted before any identity decision in Save', () => {
    const save = slipFormSource.slice(slipFormSource.indexOf('const performSave'), slipFormSource.indexOf('const handleManualSave'));
    const applies = save.indexOf('counterSessionAppliesToSlip(fresh, currentTab, collectedCounterSessionIdRef.current)');
    expect(applies).toBeGreaterThan(-1);
    expect(applies).toBeLessThan(save.indexOf('counterVerifiedCustomerConflict(fresh, currentTab)'));
    expect(applies).toBeLessThan(save.indexOf('await bindCounterKnownCustomer(fresh)'));
    expect(applies).toBeLessThan(save.indexOf('counterIdentityNeedsDraft(fresh, currentTab, counterLegacyDeclinedRef.current === fresh.id)'));
  });
});

/* A 独審 RETURN（#265・02:40）: NOT_FOUND＋受付未完成で下書きへ回すとき、
   「車号の候補から選んで」と言うと、初めての客には選べる人が居ないうえ、同じ車号の別人を
   選ばせる（NOT_FOUND で選んだ人は前後端とも止めない）。本番の証件控えは 5 件しかなく、開業日の主経路。 */
describe('the draft reason tells a first visit to wait, not to pick someone', () => {
  const live = (resolution: object | undefined, status = 'IN_PROGRESS') => ({ ...session, status,
    customerId: undefined, identityResolution: resolution ? JSON.stringify(resolution) : undefined }) as CounterSession;

  it.each([
    ['NOT_FOUND while the iPad is still going', live({ outcome: 'NOT_FOUND' }), 'slip.customerIdentity.counterFirstVisitPending'],
    ['NOT_FOUND while paused', live({ outcome: 'NOT_FOUND' }, 'SUSPENDED'), 'slip.customerIdentity.counterFirstVisitPending'],
    ['AMBIGUOUS (there are people to pick from)', live({ outcome: 'AMBIGUOUS', candidates: [1, 2] }), 'slip.customerIdentity.counterCheck'],
    ['not read yet', live(undefined), 'slip.customerIdentity.counterCheck'],
  ] as const)('%s', (_, s, key) => {
    expect(counterIdentityDraftMessageKey(s)).toBe(key);
  });

  it('is what Save shows when it holds the visit as a draft', () => {
    const save = slipFormSource.slice(slipFormSource.indexOf('const performSave'), slipFormSource.indexOf('const handleManualSave'));
    const needs = save.indexOf('counterIdentityNeedsDraft(fresh, currentTab, counterLegacyDeclinedRef.current === fresh.id)');
    expect(save.indexOf('t(counterIdentityDraftMessageKey(fresh, counterLegacyDeclinedRef.current === fresh.id))', needs)).toBeGreaterThan(needs);
  });
});

/* A 独審（#265）: 受付が消えて 404 になると、顧客を選んだタブは「もう一度保存」を永久に繰り返す。
   消えた受付は二度と結び付かないので、受付が無いのと同じに扱う。 */
describe('a visit that no longer exists does not lock the tab', () => {
  it.each([
    ['404', { response: { status: 404 } }, true],
    ['network failure', new Error('Network Error'), false],
    ['500', { response: { status: 500 } }, false],
    ['nothing', null, false],
  ] as const)('%s → gone: %s', (_, err, expected) => {
    expect(isCounterSessionGone(err)).toBe(expected);
  });

  it('Save proceeds without the visit when it is gone', () => {
    const save = slipFormSource.slice(slipFormSource.indexOf('const performSave'), slipFormSource.indexOf('const handleManualSave'));
    const gone = save.indexOf('isCounterSessionGone(');
    expect(gone).toBeGreaterThan(-1);
    expect(gone).toBeLessThan(save.indexOf("t('slip.customerIdentity.counterUnverified')"));
  });
});

describe('G6（BOARD #35）: 保存は受付を名乗る —— 後端が「証明書の人 ≠ 選んだ顧客」を断れるように', () => {
  it('この伝票へ結び付き得る受付なら、その id を送る', () => {
    expect(counterSessionIdForSave(session, tab, null)).toBe('visit-1');
  });

  it('受付を読まなかった・読めなかった保存は名乗らない', () => {
    expect(counterSessionIdForSave(null, tab, null)).toBeUndefined();
  });

  it('この伝票に結び付き得ない受付（取消・別の伝票・他の番の収下）は名乗らない（無関係な受付で保存を止めない）', () => {
    expect(counterSessionIdForSave({ ...session, status: 'CANCELLED' }, tab, null)).toBeUndefined();
    expect(counterSessionIdForSave({ ...session, slipId: 77 }, { ...tab, savedSlipId: 5 }, null)).toBeUndefined();
    expect(counterSessionIdForSave({ ...session, collectedAt: '2026-09-26T10:00:00' }, tab, 'another')).toBeUndefined();
  });

  it('接線: 保存は counterSessionIdForSave を送り、後端の 409 を「証明書の人」の案内へ回す', () => {
    const code = codeOnly(slipFormSource);
    // 保存済みの正本が現在のtabへ属するときだけ優先し、それ以外は既存の受付判定へ戻す。
    expect(code).toMatch(/counterSessionId:\s*savedProfileId\s*\?\?\s*counterSessionIdForSave\(fresh,\s*currentTab,\s*collectedCounterSessionIdRef\.current\)/);
    // 強制印刷（FORCED_PRINT）は受付を名乗らない（後端も受付の列を落とす）—— それ以外は保存済みの正本を優先する形のまま
    expect(code).toContain('const savedProfileId = !forced && savedProfileCurrent(savedProfileSessionRef.current,currentTab) ? savedProfileSessionRef.current!.id : null;');
    expect(code).toContain('if (savedProfileId && (!fresh || !savedProfileCurrent(fresh,currentTab) || savedProfileSessionRef.current?.id !== savedProfileId))');
    expect(slipFormSource).toMatch(/const saveVerifiedOther = counterIdentityMismatchVerifiedId\(err\);/);
  });
  it('接線の変異対照: 受付の欠落・無条件な保存済み源・fresh再確認の撤去は通さない', () => {
    const code = codeOnly(slipFormSource);
    const request = /counterSessionId:\s*savedProfileId\s*\?\?\s*counterSessionIdForSave\(fresh,\s*currentTab,\s*collectedCounterSessionIdRef\.current\)/;
    expect(code.replace(request, 'counterSessionId: undefined')).not.toMatch(request);
    const owner = 'const savedProfileId = !forced && savedProfileCurrent(savedProfileSessionRef.current,currentTab) ? savedProfileSessionRef.current!.id : null;';
    expect(code.replace(owner, 'const savedProfileId = savedProfileSessionRef.current?.id;')).not.toContain(owner);
    const freshGuard = 'if (savedProfileId && (!fresh || !savedProfileCurrent(fresh,currentTab) || savedProfileSessionRef.current?.id !== savedProfileId))';
    expect(code.replace(freshGuard, 'if (false)')).not.toContain(freshGuard);
  });
});


describe('customer-selected transaction company stays separate from scanned-person identity', () => {
  it('uses the explicit server company without forging ONE and still checks session/tab/plate', () => {
    const corporate = { ...session, customerId: 22, partyConfirmedCustomerId: 22, partyProfileConfirmed: true };
    const oldPerson = { ...tab, customerId: 42 };
    expect(recognizedCounterCustomerId(corporate, oldPerson, session.id)).toBe(22);
    expect(recognizedCounterCustomerId(corporate, oldPerson, 'other-session')).toBeNull();
    expect(counterIdentityNeedsDraft(corporate, { ...oldPerson, plateNo: 'other-plate' })).toBe(true);
    expect(counterVerifiedCustomerConflict(corporate, oldPerson)).toBe(22);
    expect(recognizedCounterCustomerPatch(corporate, oldPerson, session.id, { ...customer, id: 22, name: '合成会社' })).toMatchObject({ customerId: 22, customerName: '合成会社' });
  });
  it('new company waits for collection rather than creating a personal customer from its name', () => {
    const pending = { ...session, customerId: undefined, partyProfileConfirmed: true, status: 'COMPLETED' as const };
    expect(counterIdentityNeedsDraft(pending, tab)).toBe(true);
    expect(counterVerifiedCustomerConflict(pending, { ...tab, customerId: 42 })).toBeNull();
  });
});

 it('会社の明示選択でPCの会社を変える時は操作員へ会社名の知らせを出す',()=>{
  const companySession={...session,partyProfileConfirmed:true,submittedJson:JSON.stringify({declared:{party:'CORPORATE',company:{name:'会社Y'}}})};
  const companyTab={...tab,customerId:10,customerName:'会社X'};
  expect(counterCompanySwitchNotice(companySession,companyTab,{id:20,name:'会社Y'})).toEqual({from:'会社X',to:'会社Y'});
  expect(counterCompanySwitchNotice(companySession,companyTab,{name:'新会社'})).toEqual({from:'会社X',to:'新会社'});
  expect(counterCompanySwitchNotice(companySession,companyTab,{id:10,name:'会社X'})).toBeNull();
  expect(counterCompanySwitchNotice({...companySession,partyProfileConfirmed:false},companyTab,{id:20,name:'会社Y'})).toBeNull();
  expect(counterCompanySwitchNotice(companySession,{...companyTab,id:'other-tab'},{id:20,name:'会社Y'})).toBeNull();
  expect(counterCompanySwitchNotice({...companySession,submittedJson:'invalid'},companyTab,{id:20,name:'会社Y'})).toBeNull();
  expect(slipFormSource).toContain("toast.warning(t('slip.customerIdentity.companyChosenByCustomer', notice))");
 });

/* 大王 2026-09-29: 同じ車号の以前のお客様が並んでいる間は、新しい顧客を作らない（「同じ方」か「別の方（新規登録）」を押す） */
describe('legacy customers listed on the strip hold the new-customer save', () => {
  const tab = { id: 'tab-legacy', plateNo: '3456', customerId: null } as unknown as Parameters<typeof counterIdentityNeedsDraft>[1];
  const done = (hints: number[]) => ({ id: 's-legacy', pcTabKey: 'tab-legacy', plateNo: '3456', status: 'COMPLETED',
    identityResolution: JSON.stringify({ outcome: 'NOT_FOUND', candidates: [], hints, reason: 'x' }) }) as unknown as CounterSession;

  it('holds a finished NOT_FOUND visit while earlier customers are listed, and says why', () => {
    expect(counterIdentityNeedsDraft(done([7]), tab)).toBe(true);
    expect(counterIdentityDraftMessageKey(done([7]))).toBe('slip.customerIdentity.counterLegacyPick');
  });

  it('lets the new customer through once the operator chose "someone else", and without hints as before', () => {
    expect(counterIdentityNeedsDraft(done([7]), tab, true)).toBe(false);
    expect(counterIdentityNeedsDraft(done([]), tab)).toBe(false);
  });
});

 it('本人が今回確認した個人氏名を残し、未確認・別受付・法人名へは適用しない', () => {
  const live = { ...tab, customerId:42, customerName:'旧氏名' };
  const confirmed = { ...session, profileConfirmedAt:'t', submittedJson:JSON.stringify({declared:{party:'INDIVIDUAL',name:'修正 全名'}}) };
  expect(confirmedCounterVisitName(confirmed,live)).toBe('修正 全名');
  // 統合済みのJSONは旧IDのまま。信頼する受付のcustomer_idは統合先へ移っている。
  expect(confirmedCounterVisitName({...confirmed,identityResolution:JSON.stringify({outcome:'ONE',customerId:7})},live)).toBe('修正 全名');
  expect(confirmedCounterVisitName({...confirmed,profileConfirmedAt:undefined},live)).toBeNull();
  expect(confirmedCounterVisitName({...confirmed,customerId:43},live)).toBeNull();
  expect(confirmedCounterVisitName({...confirmed,pcTabKey:'else'},live)).toBeNull();
  expect(confirmedCounterVisitName({...confirmed,submittedJson:JSON.stringify({declared:{party:'CORPORATE',name:'担当者'}})},live)).toBeNull();
});


describe('collected first manual visit is not unfinished OCR identity',()=>{
  const manual:CounterSession={id:'manual',mode:'PURCHASE',pcTabKey:tab.id,plateNo:tab.plateNo,status:'IN_PROGRESS',step:'DETAILS',
    profileConfirmedAt:'now',signedAt:'now',collectedAt:'now',submittedJson:JSON.stringify({declarationSource:{kind:'MANUAL'},
      declared:{name:tab.customerName,address:'合成住所',phone:'0000000088',age:40,registrationKind:'PERSONAL'}})};
  it('permits normal new-customer saving after server-stamped manual confirmation, real signature and collection',()=>{
    expect(counterIdentityNeedsDraft(manual,tab)).toBe(false);
  });
  it.each(['profileConfirmedAt','signedAt','collectedAt'] as const)('holds manual input without %s',field=>{
    expect(counterIdentityNeedsDraft({...manual,[field]:undefined},tab)).toBe(true);
  });
  it.each(['AMBIGUOUS','ONE','NOT_FOUND'])('does not relabel %s document resolution as manual',outcome=>{
    expect(counterIdentityNeedsDraft({...manual,identityResolution:JSON.stringify({outcome,candidates:[42],hints:[42]})},tab)).toBe(true);
  });
  it('holds wrong tab, vehicle, customer name, attached intake and suspended receipt',()=>{
    expect(counterIdentityNeedsDraft(manual,{...tab,id:'next-tab'})).toBe(true);
    expect(counterIdentityNeedsDraft(manual,{...tab,plateNo:'9999'})).toBe(true);
    expect(counterIdentityNeedsDraft(manual,{...tab,customerName:'別人'})).toBe(true);
    expect(counterIdentityNeedsDraft({...manual,intakeId:55},tab)).toBe(true);
    expect(counterIdentityNeedsDraft({...manual,status:'SUSPENDED'},tab)).toBe(true);
  });
  it('accepts an operator-transcribed declaration (server-stamped OPERATOR_TRANSCRIBED) the same way once the customer signed and it was collected',()=>{
    const transcribed={...manual,submittedJson:JSON.stringify({declarationSource:{kind:'OPERATOR_TRANSCRIBED',operatorId:1,version:'v1'},
      declared:{name:tab.customerName,address:'合成住所',phone:'0000000088',age:'40',registrationKind:'INDIVIDUAL'}})};
    expect(counterIdentityNeedsDraft(transcribed,tab)).toBe(false);
    expect(counterIdentityNeedsDraft({...transcribed,signedAt:undefined},tab)).toBe(true);
    expect(counterIdentityNeedsDraft({...transcribed,submittedJson:JSON.stringify({declarationSource:{kind:'SOMETHING_ELSE'},declared:{name:tab.customerName,address:'合成住所',phone:'0000000088'}})},tab)).toBe(true);
  });
  it('does not accept a client-only declaration without the server source stamp',()=>{
    expect(counterIdentityNeedsDraft({...manual,submittedJson:JSON.stringify({declared:{name:tab.customerName,address:'合成住所',phone:'0000000088'}})},tab)).toBe(true);
  });
});

// CounterManualFirstVisitSaveIntegrationTest の正常PROFILE→SIGNATURE→DETAILS→confirm→collectが返した合成DTO。
it('実サーバの完了・収下済み手入力DTOを新客保存へ渡し、旧GUIの偽の核验状態は引き続き止める',()=>{
  const actual=manualServerDto as CounterSession;
  const declared=JSON.parse(actual.submittedJson!).declared;
  const current={...tab,id:actual.pcTabKey!,plateNo:actual.plateNo!,customerName:declared.name};
  expect(counterIdentityNeedsDraft(actual,current)).toBe(false);
  expect(counterIdentityNeedsDraft({...actual,identityConfirmedAt:'old-false-identity',identityResolution:JSON.stringify({outcome:'AMBIGUOUS',candidates:[],hints:[],reason:'証明書の生年月日を読み取れていません'})},current)).toBe(true);
});


/** P0（2026-10-07）: 収下は済んだが「どの受付を収下したか」の覚えが無い（再読込・別受付が先に占有）とき、署名が伝票へ結ばれず無署名で印刷される */
describe('収下済みの受付の覚えを、サーバーの事実から取り戻す（P0 署名が伝票に載らない）', () => {
  const t0 = new Date(2026, 9, 7, 16, 49, 0).getTime();
  const own = { id: 'tab-1', plateNo: '1234', customerId: 42, customerName: '架空 太郎', counterResetAt: t0 - 60_000 } as SlipTabState;
  const collected: CounterSession = {
    id: 'visit-9', pcTabKey: 'tab-1', plateNo: '1234', customerId: 42, status: 'COMPLETED', mode: 'PURCHASE',
    signedAt: '2026-10-07T16:49:32', collectedAt: '2026-10-07T16:49:36', slipId: undefined,
  };

  it('このタブの受付・同じ顧客・同じ車号・署名済み・収下済み・未結び付きなら取り戻せる', () => {
    expect(counterCollectedPointerRecoverable(collected, own, false)).toBe(true);
    // 既に結ばれている（自分の伝票でも）なら取り戻さない＝結び付けは済んでいる（後処理を二重に流さない）
    expect(counterCollectedPointerRecoverable({ ...collected, slipId: 62067 }, { ...own, savedSlipId: 62067 } as SlipTabState, false)).toBe(false);
  });

  it.each([
    ['別タブの受付', { pcTabKey: 'tab-2' }],
    ['別の顧客', { customerId: 43 }],
    ['別の車号', { plateNo: '9999' }],
    ['署名が無い', { signedAt: undefined }],
    ['収下していない', { collectedAt: undefined }],
    ['別の伝票へ結び済み', { slipId: 12345 }],
    ['取消', { status: 'CANCELLED' }],
    ['販売の受付', { mode: 'SALE' }],
  ] as const)('取り戻さない: %s', (_name, patch) => {
    expect(counterCollectedPointerRecoverable({ ...collected, ...patch } as CounterSession, own, false)).toBe(false);
  });

  it('捨てた受付・別の顧客のタブ・クリア後に収下された古い受付は取り戻さない（顧客未確定のタブは取り戻す）', () => {
    expect(counterCollectedPointerRecoverable(collected, own, true)).toBe(false);
    // 顧客がまだ確定していないタブ（新しいお客様）は取り戻す。別の顧客が選ばれているタブは取り戻さない
    expect(counterCollectedPointerRecoverable(collected, { ...own, customerId: undefined } as SlipTabState, false)).toBe(true);
    expect(counterCollectedPointerRecoverable(collected, { ...own, customerId: 43 } as SlipTabState, false)).toBe(false);
    // タブをクリアした後（counterResetAt が収下より新しい）＝前の客の受付
    expect(counterCollectedPointerRecoverable(collected, { ...own, counterResetAt: t0 + 3_600_000 } as SlipTabState, false)).toBe(false);
  });

  it('P3: 収下時刻が解析できなければ取り戻さない（fail-closed）。覚えが別の有効な受付を指していれば顶き替えない', () => {
    expect(counterCollectedPointerRecoverable({ ...collected, collectedAt: 'not-a-date' }, own, false)).toBe(false);
    // クリアの基準（counterResetAt）が無いタブでは時刻を比べないので影響しない
    expect(counterCollectedPointerRecoverable({ ...collected, collectedAt: 'not-a-date' }, { ...own, counterResetAt: undefined } as SlipTabState, false)).toBe(true);
    expect(counterCollectedPointerRecoverable(collected, own, false, 'another-visit')).toBe(false);
    expect(counterCollectedPointerRecoverable(collected, own, false, collected.id)).toBe(true);
    expect(counterCollectedPointerRecoverable(collected, own, false, null)).toBe(true);
  });

  it('counterSessionAppliesToSlip 自体は変えない（覚えが無い収下済みは数えない）。取り戻した覚えを SlipForm が置いてから数える', () => {
    expect(counterSessionAppliesToSlip(collected, own, null)).toBe(false);
    expect(counterSessionAppliesToSlip(collected, own, collected.id)).toBe(true);
  });
});

/** 大王 Q-20261007-06: 同じ車号に「公司客户＋个人」が居るとき、PC 操作員の明示選択が iPad の法人選択に勝つ */
describe('PC の明示選択は iPad の法人選択より優先する', () => {
  const company = { id: 77, name: '架空商事株式会社', nameKana: '', address: '社住所', invoiceRegistration: '' } as Customer;
  const iPadChoseCompany: CounterSession = { ...session, customerId: 77, partyConfirmedCustomerId: 77, partyProfileConfirmed: true,
    submittedJson: JSON.stringify({ declared: { party: 'CORPORATE', company: { name: '架空商事株式会社' }, name: '運転手' } }) };
  const operatorPickedPerson = { ...tab, customerId: 42, customerName: '架空 太郎', operatorPickedCustomerId: 42 } as SlipTabState;

  it('操作員が個人（42）を選んだ後は、iPad が法人（77）を選んでも認定しない（名前・IDを上書きしない）', () => {
    expect(recognizedCounterCustomerId(iPadChoseCompany, operatorPickedPerson, iPadChoseCompany.id)).toBeNull();
    expect(recognizedCounterCustomerPatch(iPadChoseCompany, operatorPickedPerson, iPadChoseCompany.id, company)).toBeNull();
  });

  it('陽性対照: 操作員が選んでいなければ従来どおり法人を認定して名前を法人名にする', () => {
    const noPick = { ...tab, customerId: undefined } as SlipTabState;
    expect(recognizedCounterCustomerId(iPadChoseCompany, noPick, iPadChoseCompany.id)).toBe(77);
    expect(recognizedCounterCustomerPatch(iPadChoseCompany, noPick, iPadChoseCompany.id, company)?.customerName).toBe('架空商事株式会社');
  });

  it('操作員が選んだのが法人本人（77）なら同じ顧客なので従来どおり', () => {
    const pickedCompany = { ...tab, customerId: 77, customerName: '架空商事株式会社', operatorPickedCustomerId: 77 } as SlipTabState;
    expect(recognizedCounterCustomerId(iPadChoseCompany, pickedCompany, iPadChoseCompany.id)).toBe(77);
  });

  it('選択の印が古い（今のタブの顧客と食い違う）なら無視する', () => {
    const stale = { ...tab, customerId: undefined, operatorPickedCustomerId: 42 } as SlipTabState;
    expect(operatorPickOverridesParty(stale)).toBe(false);
    expect(recognizedCounterCustomerId(iPadChoseCompany, stale, iPadChoseCompany.id)).toBe(77);
  });

  it('operatorPickOverridesParty: 印とタブの顧客が一致するときだけ true', () => {
    expect(operatorPickOverridesParty(operatorPickedPerson)).toBe(true);
    expect(operatorPickOverridesParty({ ...operatorPickedPerson, customerId: 43 } as SlipTabState)).toBe(false);
    expect(operatorPickOverridesParty(undefined)).toBe(false);
    expect(operatorPickOverridesParty({ ...tab } as SlipTabState)).toBe(false);
  });
});

describe('認定で付いた顧客は PC の明示選択の印を残さない（A の P2）', () => {
  it('recognizedCounterCustomerPatch は operatorPickedCustomerId を undefined にする（古い印で次の自動認定を誤読しない）', () => {
    const stale = { ...tab, customerId: undefined, operatorPickedCustomerId: 42 } as SlipTabState;
    const patch = recognizedCounterCustomerPatch(session, stale, session.id, customer);
    expect(patch).not.toBeNull();
    expect('operatorPickedCustomerId' in patch!).toBe(true);
    expect(patch!.operatorPickedCustomerId).toBeUndefined();
    // 同じ上位客 A を自動で付けた直後は、印が無いので「PC の明示選択」とは扱わない
    expect(operatorPickOverridesParty({ ...stale, ...patch! } as SlipTabState)).toBe(false);
  });
});

describe('B2: 氏名と署名だけの便（銅なし 1 万円未満）は氏名だけで新客にしてよい', () => {
  const nameSign: CounterSession = { id: 'name-sign', mode: 'PURCHASE', pcTabKey: tab.id, plateNo: tab.plateNo, status: 'IN_PROGRESS', step: 'DETAILS',
    profileConfirmedAt: 'now', signedAt: 'now', collectedAt: 'now',
    submittedJson: JSON.stringify({ declarationSource: { kind: 'NAME_SIGN' }, declared: { name: tab.customerName, address: '', phone: '' } }) };
  it('電話・住所が空でも下書きに留めない', () => {
    expect(counterIdentityNeedsDraft(nameSign, tab)).toBe(false);
  });
  it('対照: 第④種の申告（MANUAL）は今までどおり電話・住所が要る', () => {
    const manualBlank = { ...nameSign, submittedJson: nameSign.submittedJson!.replace('"NAME_SIGN"', '"MANUAL"') };
    expect(counterIdentityNeedsDraft(manualBlank, tab)).toBe(true);
  });
  it('氏名が無い・タブの名前と違うなら留める', () => {
    expect(counterIdentityNeedsDraft({ ...nameSign, submittedJson: nameSign.submittedJson!.replace(tab.customerName, '') }, tab)).toBe(true);
    expect(counterIdentityNeedsDraft(nameSign, { ...tab, customerName: '別人' })).toBe(true);
  });
});

describe('🔴 客の確認後は「订单姓名与地址」で保存・印刷を止めない（大王 2026-10-14「阻挡营业…打印总是被挡」）', () => {
  const profile={sessionId:session.id,pcTabKey:tab.id,accountId:42,accountSelectionVersion:'account',identityVersion:'identity',vehicleVersion:'vehicle',choiceRev:null,
    ready:true,signed:true,collected:true,canReselect:true,reason:null,registered:{name:'合成',address:''},confirmed:{name:'GOUSEI',address:''},
    vehicle:{plateNo:'1234',plateRegion:'',plateClass:'',plateKana:''}};
  const at=(patch: Record<string, unknown>): CounterSession=>({...session,status:'COMPLETED',displayJson:JSON.stringify({transactionProfileContext:{...profile,...patch}})});
  it('確認済み（住所が空・選び直せない・元が変わった）は止めない', () => {
    for (const patch of [{}, {canReselect:false}, {ready:false,canReselect:false,reason:'IDENTITY_SOURCE_CHANGED'}]) {
      expect(counterProfileChoiceWaitsForCustomer(at(patch)), JSON.stringify(patch)).toBe(false);
      expect(counterProfileChoiceSavesWithFallback(at(patch)), JSON.stringify(patch)).toBe(true);
    }
  });
  it('客がまだ署名・収下していないときだけ待つ', () => {
    for (const reason of ['WAITING_SIGNATURE','WAITING_COLLECTION',null]) {
      const waiting=at({ready:false,signed:false,collected:false,canReselect:false,reason});
      expect(counterProfileChoiceWaitsForCustomer(waiting), String(reason)).toBe(true);
      expect(counterProfileChoiceSavesWithFallback(waiting), String(reason)).toBe(false);
    }
  });
  it('受付の資料が無い（旧来の経路）は対象外 —— 従来の判断のまま', () => {
    expect(counterProfileChoiceSavesWithFallback(session)).toBe(false);
    expect(counterProfileChoiceWaitsForCustomer(session)).toBe(false);
  });
  it('印刷の経路も同じ判断で通す（保存の門だけ外して印刷で止まる、を作らない）', () => {
    const src=codeOnly(slipFormSource);
    expect(src).toContain('counterDocumentChoiceBlocksSave(fresh, currentTab) && !counterProfileChoiceSavesWithFallback(fresh)');
    expect(src).not.toContain("'transactionProfileChoice.readOnly' : 'transactionProfileChoice.required'");
  });
});

 it('署名し直しで氏名が変わった便: 伝票名が前の署名の氏名のままなら新しい氏名へ。操作員の名前・同じ氏名・法人は動かさない（A 条件⑤）', () => {
  const live = { ...tab, customerId:42, customerName:'合成 太郎' };
  // PC の受付行（SessionRow）の形: display は来ない、派生欄だけが来る
  const mark = { previousName:'合成 太郎', voidedAt:'2026-10-14T23:30:00' };
  const resigned = { ...session, signedAt:'s2', signatureRevision:mark, submittedJson:JSON.stringify({declared:{party:'INDIVIDUAL',name:'合成 次郎'}}) };
  expect(resignedCounterVisitName(resigned, live)).toBe('合成 次郎');
  expect(resignedCounterVisitName(resigned, { ...live, customerName:'合成　太郎' })).toBe('合成 次郎'); // 空白の違いは同じ
  expect(resignedCounterVisitName(resigned, { ...live, customerName:'代理 花子' })).toBeNull();         // 操作員が決めた名前
  expect(resignedCounterVisitName({ ...resigned, submittedJson:JSON.stringify({declared:{name:'合成太郎'}}) }, live)).toBeNull();
  expect(resignedCounterVisitName({ ...resigned, signedAt:undefined }, live)).toBeNull();               // まだ署名し直していない
  expect(resignedCounterVisitName({ ...resigned, signatureRevision:null }, live)).toBeNull();           // 無効化の印が無い
  expect(resignedCounterVisitName({ ...resigned, signatureRevision:undefined, displayJson:JSON.stringify({signatureRevision:mark}) }, live)).toBeNull(); // display からは読まない（PC には来ない）
  expect(resignedCounterVisitName({ ...resigned, pcTabKey:'else' }, live)).toBeNull();
  expect(resignedCounterVisitName({ ...resigned, submittedJson:JSON.stringify({declared:{party:'CORPORATE',name:'合成 次郎'}}) }, live)).toBeNull();
  expect(counterSignatureRevisionKey(resigned)).toBe(`${session.id}@2026-10-14T23:30:00`);
  expect(counterSignatureRevisionKey({ ...resigned, signatureRevision:null })).toBeNull();
 });

describe('🔴 車号の打ち間違い 2026-10-15：取り消した受付の認人を次の客へ持ち越さない（草稿 v2 承認）', () => {
  const recognized = { ...tab, customerId: 42 } as SlipTabState;
  const cancelled: CounterSession = { ...session, status: 'CANCELLED' };

  it('取り消し・期限切れの受付は、名前を消したタブへ客を付け直さない', () => {
    expect(recognizedCounterCustomerId({ ...session, status: 'IN_PROGRESS' }, tab, session.id)).toBe(42);
    expect(recognizedCounterCustomerId(cancelled, tab, session.id)).toBeNull();
    expect(recognizedCounterCustomerId({ ...session, status: 'EXPIRED' }, tab, session.id)).toBeNull();
    expect(recognizedCounterCustomerPatch(cancelled, tab, session.id, customer)).toBeNull();
    // 客が自分で選んだ法人も、取り消した受付からは付け直さない
    expect(recognizedCounterCustomerId({ ...cancelled, partyConfirmedCustomerId: 42 }, tab, session.id)).toBeNull();
  });

  it('取り消した受付の証明書で付いた客は外す（本番 mv975: 16:08 取消 → 16:23 同じタブで次の客）', () => {
    expect(counterSessionAbandoned(cancelled)).toBe(true);
    expect(counterCancelledRecognitionToRelease(cancelled, recognized)).toBe(true);
    expect(counterCancelledRecognitionToRelease({ ...session, status: 'EXPIRED' }, recognized)).toBe(true);
  });

  it.each([
    ['進行中の受付', { ...session, status: 'IN_PROGRESS' as const }, recognized],
    ['終わった受付（受け取り・保存済みの流れ）', { ...session, status: 'COMPLETED' as const }, recognized],
    ['受け取り済み', { ...cancelled, collectedAt: '2026-10-15T16:08:30' }, recognized],
    ['伝票に結んだ受付', { ...cancelled, slipId: 7 }, recognized],
    ['別のタブの受付', { ...cancelled, pcTabKey: 'tab-2' }, recognized],
    ['保存済みの伝票', cancelled, { ...recognized, savedSlipId: 7 } as SlipTabState],
    ['操作員が自分で選んだ客', cancelled, { ...recognized, operatorPickedCustomerId: 42 } as SlipTabState],
    ['タブの客が別人', cancelled, { ...recognized, customerId: 99 } as SlipTabState],
    ['タブに客がいない', cancelled, tab],
  ])('%s は外さない', (_label, s, t) => {
    expect(counterCancelledRecognitionToRelease(s, t)).toBe(false);
  });

  it('SlipForm は受付の読み取りで外し、受付 1 件につき 1 回だけ知らせる', () => {
    const code = codeOnly(slipFormSource);
    expect(code).toMatch(/if \(counterCancelledRecognitionToRelease\(s, current\)\) \{\s*if \(cancelReleasedSessionRef\.current !== s\.id\) \{\s*cancelReleasedSessionRef\.current = s\.id;\s*clearCustomerNameRef\.current\?\.\(\);/);
    expect(code).toContain('clearCustomerNameRef.current = handleClearCustomerName;');
  });

  it('旧写しを採用した後も OCR で読み直す出口を残す（顧客名の上の小札をその場で替える・行は足さない）', () => {
    const code = codeOnly(slipFormSource);
    expect(code).toContain('onAdopted={()=>{setStoredFrontAdopted({sessionId:storedFront.context.sessionId,deviceId:storedFront.context.deviceId});');
    expect(code).toMatch(/adoptedRescan=\{storedFrontAdoptedHere \? \(\) => openCounterRecovery\(storedFrontAdoptedHere\.deviceId, tabId\) : undefined\}/);
    // 🔴 最高指示 111（2026-10-23）: 顧客名の下へ一行を足して明細表を押し下げる形へ戻さない
    expect(code).not.toContain('stored-front-adopted-line');
  });
});

describe('🔴 UX-023 createCounterCustomerGoneLedger（消えたお客様を読み直さない）', () => {
  it('初めて覚えたときだけ true（知らせは 1 回）・同じ受付 × 同じお客様は覚えている', () => {
    const g = createCounterCustomerGoneLedger();
    expect(g.has('s1', 31)).toBe(false);
    expect(g.mark('s1', 31)).toBe(true);
    expect(g.mark('s1', 31)).toBe(false);
    expect(g.has('s1', 31)).toBe(true);
  });
  it('別のお客様・別の受付は別の鍵（指し直した人はふつうに読む）', () => {
    const g = createCounterCustomerGoneLedger();
    g.mark('s1', 31);
    expect(g.has('s1', 32)).toBe(false);
    expect(g.has('s2', 31)).toBe(false);
    expect(g.mark('s2', 31)).toBe(true);
  });
});
