import type { CounterSession } from '../api/counter';
import type { SlipTabState } from '../types';
import type { TransactionDisplaySources } from './transactionDisplayChoice';
import { separateVisitor } from './counterSeparateVisitor';
import { correctionMarkHolds } from './slipCustomerInline';
export type TransactionProfileSource = 'REGISTERED' | 'CONFIRMED_IDENTITY' | 'CUSTOM';
export interface TransactionProfileChoice {
  choiceRev: string; accountSelectionVersion: string; identityVersion: string; vehicleVersion: string;
  name: { source: TransactionProfileSource; value: string };
  address: { source: TransactionProfileSource; value: string };
  chosenByOperatorId: number; chosenAt: string;
  /** 誰が作った控えか（UNCHANGED_DEFAULT／RETURNED_TO_ORDER_ACCOUNT／OPERATOR_CHOICE／SOURCE_CHANGED_REGISTERED／SAVE_FALLBACK／FORCED_PRINT） */
  generatedBy?: string;
  /** 強制印刷（FORCED_PRINT）のときだけ: 押した時刻（JST）と担当 */
  forcedAt?: string; forcedBy?: string;
}
export interface TransactionProfileContext {
  accountSelectionVersion: string; identityVersion: string; vehicleVersion: string;
  /** Current session CAS, independent from a saved order's own choice snapshot. */
  expectedChoiceRev?: string | null;
  sources: TransactionDisplaySources;
  ready: boolean; signed: boolean; collected: boolean; canReselect: boolean; reason: string | null;
  vehicle?: {plateNo:string;plateRegion:string;plateClass:string;plateKana:string};
  slipId?: number; expectedSlipVersion?: number;
}
function display(session: CounterSession | null | undefined): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(session?.displayJson || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : {};
  } catch { return {}; }
}
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
export function hasTransactionProfileContext(session: CounterSession | null | undefined): boolean {
  return 'transactionProfileContext' in display(session);
}
/** Read a server receipt, not customer-master values or locally edited OCR. */
export function transactionProfileContext(session: CounterSession | null | undefined): TransactionProfileContext | null {
  if (!session) return null;
  const data = display(session);
  if ('transactionProfileContext' in data) {
    const raw = data.transactionProfileContext;
    if (!raw || typeof raw !== 'object') return null;
    const c = raw as Record<string, unknown>;
    const registered = c.registered as {name?:unknown;address?:unknown}|undefined;
    const confirmed = c.confirmed as {name?:unknown;address?:unknown}|undefined;
    const vehicle = c.vehicle as TransactionProfileContext['vehicle'];
    if (c.sessionId !== session.id || c.pcTabKey !== session.pcTabKey || c.accountId !== session.customerId
      || !nonempty(c.accountSelectionVersion) || !nonempty(c.vehicleVersion) || typeof c.identityVersion !== 'string'
      || (c.choiceRev !== null && !nonempty(c.choiceRev))
      || !['ready','signed','collected','canReselect'].every(key => typeof c[key] === 'boolean')
      || (c.ready && (!c.signed || !c.collected || !nonempty(c.identityVersion)))
      || !nonempty(registered?.name) || !nonempty(confirmed?.name)
      || ![registered?.address,confirmed?.address].every(value => value === null || typeof value === 'string')
      || !vehicle || !['plateNo','plateRegion','plateClass','plateKana'].every(key => typeof (vehicle as Record<string,unknown>)[key] === 'string')
      || (c.reason !== null && typeof c.reason !== 'string')) return null;
    return {accountSelectionVersion:c.accountSelectionVersion,identityVersion:c.identityVersion,vehicleVersion:c.vehicleVersion,expectedChoiceRev:c.choiceRev as string|null,
      sources:{registered:{name:registered.name,address:registered.address as string|null},confirmed:{name:confirmed.name,address:confirmed.address as string|null}},
      ready:c.ready as boolean,signed:c.signed as boolean,collected:c.collected as boolean,canReselect:c.canReselect as boolean,reason:c.reason as string|null,
      vehicle, ...(Number.isSafeInteger(c.slipId) && Number.isSafeInteger(c.expectedSlipVersion) ? {slipId:c.slipId as number,expectedSlipVersion:c.expectedSlipVersion as number} : {})};
  }
  const visitor = separateVisitor(session);
  const raw = display(session).currentTransactionVisitor;
  if (!visitor || !raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  if (v.version !== visitor.version || v.sessionId !== session?.id || v.accountId !== session.customerId
    || v.intakeId !== session.intakeId || v.pcTabKey !== session.pcTabKey
    || !nonempty(v.accountSelectionVersion) || !nonempty(v.vehicleVersion) || !nonempty(v.registeredName)
    || (v.registeredAddress !== null && typeof v.registeredAddress !== 'string')) return null;
  return {accountSelectionVersion:v.accountSelectionVersion, identityVersion:visitor.version, vehicleVersion:v.vehicleVersion,
    ready:!!session.signedAt && !!session.collectedAt,signed:!!session.signedAt,collected:!!session.collectedAt,canReselect:session.slipId == null,reason:null,
    sources:{registered:{name:v.registeredName,address:v.registeredAddress as string|null},
      confirmed:{name:visitor.person.name,address:visitor.person.address}}};
}
function readChoice(raw: unknown, context: TransactionProfileContext, savedSnapshot: boolean): TransactionProfileChoice | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as TransactionProfileChoice;
  if (!nonempty(c.choiceRev) || !nonempty(c.accountSelectionVersion) || !nonempty(c.identityVersion) || !nonempty(c.vehicleVersion)
    || (!savedSnapshot && (c.accountSelectionVersion !== context.accountSelectionVersion
      || c.identityVersion !== context.identityVersion || c.vehicleVersion !== context.vehicleVersion))
    || !Number.isSafeInteger(c.chosenByOperatorId) || c.chosenByOperatorId <= 0
    || !nonempty(c.chosenAt) || !Number.isFinite(Date.parse(c.chosenAt))) return null;
  for (const field of ['name','address'] as const) {
    const selected = c[field];
    if (!selected || !['REGISTERED','CONFIRMED_IDENTITY','CUSTOM'].includes(selected.source) || !nonempty(selected.value)) return null;
    if (!savedSnapshot && selected.source !== 'CUSTOM' && selected.value !== context.sources[selected.source === 'REGISTERED' ? 'registered' : 'confirmed'][field]) return null;
  }
  return c;
}
/** Persisted own-order snapshot; never substitute the session's pending choice here. */
export function transactionProfileChoice(session: CounterSession | null | undefined): TransactionProfileChoice | null {
  const context = transactionProfileContext(session);
  const data = display(session);
  const raw = data.transactionProfileContext && typeof data.transactionProfileContext === 'object'
    ? (data.transactionProfileContext as Record<string,unknown>).transactionProfileChoice : data.transactionProfileChoice;
  if (!context) return null;
  const savedSnapshot = context.slipId != null && context.slipId > 0 && context.expectedSlipVersion != null && context.expectedSlipVersion >= 0;
  const choice = readChoice(raw,context,savedSnapshot);
  return choice && !savedSnapshot && hasTransactionProfileContext(session) && context.expectedChoiceRev !== choice.choiceRev ? null : choice;
}
export interface PendingTransactionProfileChoice extends TransactionProfileChoice {
  slipId: number; expectedSlipVersion: number;
}
/** Explicit POST recovery only: exact order, order version, current CAS and current sources. */
export function transactionProfilePendingChoice(session: CounterSession | null | undefined): PendingTransactionProfileChoice | null {
  const context = transactionProfileContext(session);
  const rawContext = display(session).transactionProfileContext as Record<string,unknown> | undefined;
  if (!context || !rawContext || !context.ready || !context.signed || !context.collected || !context.canReselect || context.reason !== null
    || context.slipId == null || context.slipId <= 0 || context.expectedSlipVersion == null || context.expectedSlipVersion < 0) return null;
  const pending = readChoice(rawContext.pendingTransactionProfileChoice,context,false) as PendingTransactionProfileChoice | null;
  if (!pending || pending.slipId !== context.slipId || pending.expectedSlipVersion !== context.expectedSlipVersion
    || pending.choiceRev !== context.expectedChoiceRev || pending.choiceRev === transactionProfileChoice(session)?.choiceRev) return null;
  return pending;
}
/** Only a choice explicitly adopted by this tab may replace its persisted snapshot on PUT. */
/**
 * 大王 2026-10-12 A（生産 101147）: 署名済みで選び直せない受付に作った「登録の氏名と住所で保存」の控え。
 * 選び直せない状態（ready=false・canReselect=false）でも読む —— この控えはそのためのもの。無ければ null。
 */
export function registeredFallbackChoice(session: CounterSession | null | undefined): TransactionProfileChoice | null {
  const data = display(session);
  const raw = data.transactionProfileContext && typeof data.transactionProfileContext === 'object'
    ? (data.transactionProfileContext as Record<string,unknown>).transactionProfileChoice : data.transactionProfileChoice;
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as TransactionProfileChoice;
  return c.generatedBy === 'SOURCE_CHANGED_REGISTERED' && typeof c.choiceRev === 'string' && c.choiceRev
    && typeof c.name?.value === 'string' && typeof c.address?.value === 'string' ? c : null;
}
/** タブが受付の「登録で保存」の控えをそのまま持っているか（保存門・保存の要求が使う） */
export function registeredFallbackForTab(session: CounterSession | null | undefined, tab: SlipTabState): TransactionProfileChoice | null {
  const fallback = registeredFallbackChoice(session);
  return fallback && tab.transactionProfileChoice?.choiceRev === fallback.choiceRev ? fallback : null;
}
export function transactionProfileChoiceForTab(session: CounterSession | null | undefined, tab: SlipTabState): TransactionProfileChoice | null {
  const context = transactionProfileContext(session);
  if (tab.savedSlipId != null && hasTransactionProfileContext(session)) {
    if (context?.slipId !== tab.savedSlipId || context.expectedSlipVersion !== tab.savedSlipVersion) return null;
    const pending = transactionProfilePendingChoice(session);
    if (pending && pending.choiceRev === tab.transactionProfileChoice?.choiceRev) return pending;
  }
  return transactionProfileChoice(session);
}
/** Join the dedicated PC GET with its receipt; never change a signed visitor object. */
export function withTransactionProfileContext(session: CounterSession, context: unknown): CounterSession {
  if (!context) return session;
  return {...session,displayJson:JSON.stringify({...display(session),transactionProfileContext:context})};
}
/**
 * 受付から新しい「取引の氏名・住所」の控え（choiceRev）が届いたときにタブへ写す欄。写すものが無ければ null。
 * 🔴 裁定 13（2026-10-02）: 同じ受付・顧客・今回車両で PC が客户名の欄を手で直していたら、氏名は写さない（PC の最後の手入力が優先）。
 * 住所と控えは写す（「✎ 修正」で直した住所だけは残す）—— 欄と控えの氏名が食い違うので、保存の前に画面の氏名で控えを選び直す（SlipForm performSave）。
 */
export function profileChoiceTabPatch(session: CounterSession, tab: SlipTabState, choice: TransactionProfileChoice): Partial<SlipTabState> | null {
  if (tab.savedSlipId != null || tab.transactionProfileChoice?.choiceRev === choice.choiceRev) return null;
  const c = tab.counterNameCorrection;
  const typed = !!c && c.sessionId === session.id && c.customerId === session.customerId && c.customerId === tab.customerId
    && c.plateNo === tab.plateNo && c.resetAt === (tab.counterResetAt ?? 0);
  // 「✎ 修正」で直した住所も、後から届いた既定の一組で戻さない（PR #1177 査読 P1）。保存の自動決定がこの住所で選び直す
  const transactionAddress = correctionMarkHolds(tab.counterAddressCorrection, session.id, tab) ? tab.transactionAddress : choice.address.value;
  return typed ? {transactionAddress,transactionProfileChoice:choice}
    : {customerName:choice.name.value,transactionAddress,transactionProfileChoice:choice};
}
