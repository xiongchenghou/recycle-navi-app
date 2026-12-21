/**
 * 「署名の前なら、取り消さずにお客様を切り替える」の判断（大王 2026-12-21「全按推荐做」第 2 批）。
 *
 * <p>iPad へ渡した後に PC で客・区分・司機を直しても、iPad は前の人の受付のまま。これまでは
 * 取消 → 確認 → 渡し直し（実測の中央値 8 手）で、客は「取り消されました」の画面を見ていた。
 * ここは<b>切り替えを勧めるかだけ</b>を決める。勧めるだけで、明細の送信も保存も印刷も止めない。</p>
 *
 * <h2>勧めないとき（どれも「同じ人の身元を合わせているだけ」か「もう遅い」）</h2>
 * <ul>
 *   <li>販売・終わった伝票・中断中・署名済み・受け取り済み・伝票に結んだ受付（後端も断る）</li>
 *   <li>証件から引き当てた候補の中から選んだ（iPad の前の人は変わっていない）</li>
 *   <li>誰か決めずに渡した受付で、客がもう入力を始めている（いま居る人に名前を付けただけ）</li>
 *   <li>会社を客が自分で確かめた受付の「法人／個人」</li>
 * </ul>
 */
import type { CounterSession } from '../api/counter';
import type { CustomerKind } from './customerKind';
import { parseIdentityResolution } from './counterIdentityResolution';
import type { TranslateParams, TranslationKey } from '../i18n';

export type CounterSwapReason = 'CUSTOMER' | 'KIND' | 'DRIVER';

/** iPad へ渡した瞬間の中身。画面の「いまの客」と比べる元（再読込で消えたら受付行から控えめに組み直す） */
export interface CounterSentParty {
  customerId: number | null;
  name: string;
  corporate: boolean;
  contactId: number | null;
  contactName?: string | null;
}

export interface CounterCustomerSwap {
  reason: CounterSwapReason;
  /** iPad にいま居る受付の名前（空なら名前なしで渡した受付） */
  from: string;
  /** 切り替えた後の名前。KIND のときは区分（'CORPORATE' | 'INDIVIDUAL'） */
  to: string;
}

type LiveSession = Pick<CounterSession,
  'id' | 'mode' | 'status' | 'signedAt' | 'collectedAt' | 'slipId' | 'customerId' | 'partyConfirmedCustomerId'
  | 'partyProfileConfirmed' | 'awaitingPcCompany' | 'intakeId' | 'profileConfirmedAt' | 'identityResolution'>;

export interface CounterSwapInput {
  slipType: string | null | undefined;
  /** 印刷済・記入済・作廃などの終わった伝票 */
  slipFinished: boolean;
  /** 別の客の伝票から残った受付（管理だけ）・捨てた受付 */
  managementOnly: boolean;
  live: LiveSession | null | undefined;
  sessionId: string | null | undefined;
  sent: CounterSentParty | null | undefined;
  customerId: number | null | undefined;
  customerName: string | null | undefined;
  /** 操作員が自分で選んだ顧客。機械が入れた顧客では勧めない */
  operatorPickedCustomerId: number | null | undefined;
  /** 渡した後に押した区分（まだ伝票には書いていない） */
  pendingKind: CustomerKind | null | undefined;
  /** PC の候補行で選んだ法人の司機 */
  driver: { customerId: number; id: number; name: string } | null | undefined;
}

/** 署名の前で、取り消さずに切り替えられる受付か（後端の条件の写し・最終判断は後端） */
export function counterSwapOpen(input: Pick<CounterSwapInput, 'slipType' | 'slipFinished' | 'managementOnly' | 'live' | 'sessionId'>): boolean {
  const { live } = input;
  if (!live || !input.sessionId || live.id !== input.sessionId) return false;
  if (input.slipType === 'SALE' || live.mode === 'SALE' || input.slipFinished || input.managementOnly) return false;
  if (live.status !== 'PENDING' && live.status !== 'IN_PROGRESS') return false;
  return !live.signedAt && !live.collectedAt && live.slipId == null;
}

/** 客がもう何か入れたか。入れていれば、名前なしで渡した受付の「顧客を選ぶ」は同じ人への名付けとみなす */
function customerStarted(live: LiveSession): boolean {
  return live.intakeId != null || !!live.profileConfirmedAt;
}

/** 渡した中身。再読込で消えたときは受付行から組む（客が証件を読ませた後は、引き当てで変わった id と区別できないので組まない） */
export function counterSentParty(sent: CounterSentParty | null | undefined, live: LiveSession, who: string): CounterSentParty | null {
  if (sent) return sent;
  if (live.intakeId != null || live.identityResolution || live.customerId == null) return null;
  return { customerId: live.customerId, name: who, corporate: false, contactId: null };
}

/**
 * 「個人／法人」の区分を渡した後も押せるか。押した後に切替の釦が必ず出る受付だけ開ける
 * （押せたのに何も起きない釦を作らない）。それ以外は従来どおり灰色。
 */
export function counterKindSwitchable(input: Pick<CounterSwapInput,
  'slipType' | 'slipFinished' | 'managementOnly' | 'live' | 'sessionId' | 'sent' | 'customerId'>): boolean {
  return counterSwapOpen(input) && !!input.sent && !input.live!.awaitingPcCompany && !input.live!.partyProfileConfirmed
    && (input.customerId ?? null) === input.sent.customerId;
}

/** 切り替えを勧めるなら相手、勧めないなら null */
export function counterCustomerSwap(input: CounterSwapInput & { who: string }): CounterCustomerSwap | null {
  if (!counterSwapOpen(input)) return null;
  const live = input.live!;
  const sent = counterSentParty(input.sent, live, input.who);
  if (!sent) return null;
  const from = input.who.trim() || sent.name.trim();
  const name = input.customerName?.trim() ?? '';
  const customerId = input.customerId ?? null;

  if (customerId !== sent.customerId) {
    if (customerId == null) {
      // 主档の客を外して新しい名前を打った。空にしただけ・客が会社を自分で確かめた受付では勧めない
      return name && !live.partyProfileConfirmed ? { reason: 'CUSTOMER', from, to: name } : null;
    }
    if (input.operatorPickedCustomerId !== customerId) return null;
    if (customerId === live.customerId || customerId === live.partyConfirmedCustomerId) return null;
    const identity = parseIdentityResolution(live.identityResolution);
    if (identity && [identity.customerId, ...identity.candidates, ...identity.hints,
      ...(identity.operatorChoiceCandidateIds ?? [])].includes(customerId)) return null;
    if (sent.customerId == null && customerStarted(live)) return null;
    return { reason: 'CUSTOMER', from, to: name };
  }

  // ここから下は同じ客。会社を待っている・客が会社を確かめた受付は区分も司機も客の側が持っている
  if (!counterKindSwitchable(input)) return null;
  if (input.pendingKind && (input.pendingKind === 'CORPORATE') !== sent.corporate) {
    // 法人は客户名が要る（`counterKindGate` と同じ門）
    if (input.pendingKind === 'CORPORATE' && !name) return null;
    return { reason: 'KIND', from, to: input.pendingKind };
  }
  const { driver } = input;
  if (sent.corporate && customerId != null && driver && driver.customerId === customerId && driver.id !== sent.contactId) {
    if (sent.contactId == null && customerStarted(live)) return null;
    return { reason: 'DRIVER', from: sent.contactName?.trim() || from, to: driver.name };
  }
  return null;
}

/**
 * 釦と知らせの字。名前は長くなるので<b>名前だけ</b>を省略できるよう、前後の字（「換成」「様に切替」）と分けて返す
 * —— 一続きで切ると、日本語では肝心の「切替」が消えて何の釦か判らなくなる。
 * `status` は名前の打ちかけで変わらない（変わるたびに toast が出る所で使う）。
 */
export function counterSwapFace(swap: CounterCustomerSwap, t: (key: TranslationKey, params?: TranslateParams) => string): { head: string; name: string; tail: string; status: string; title: string } {
  const mark = '\u0000';
  const name = swap.reason === 'KIND' ? t(swap.to === 'CORPORATE' ? 'counterKind.CORPORATE' : 'counterKind.INDIVIDUAL') : swap.to;
  const [head = '', tail = ''] = t(swap.reason === 'KIND' ? 'counterSwap.toKind' : 'counterSwap.toCustomer', { name: mark }).split(mark);
  const status = swap.from ? t('counterSwap.status', { from: swap.from }) : t('counterSwap.statusNoName');
  return { head, name, tail, status, title: `${status}\n${t('counterSwap.hint', { to: name })}` };
}
