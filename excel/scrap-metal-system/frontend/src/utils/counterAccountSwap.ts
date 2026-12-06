import type { CounterSession } from '../api/counter';
import { separateVisitor } from './counterSeparateVisitor';

/**
 * 裁定 96: PC で選んだ個人 A と証件の人 B が別人のときの「名義替え」を、受付の identity_resolution から読む。
 * 判断は後端（`DocumentResolutionPolicy.pickedIsSomeoneElse`・`CounterSeparateVisitorService`）。ここは読むだけ。
 * 判断を JSX に書かない（並行窓口の作法 ⑦）。
 */
export interface AccountSwap {
  /** TO_DOCUMENT = いま B の伝票／RETURNED = 操作員が A へ戻した */
  direction: 'TO_DOCUMENT' | 'RETURNED';
  originalId: number;
  documentId: number;
  /** B をこの受付で新規登録した */
  created: boolean;
  /** 後端の expectedVersion に渡す値 */
  version: string;
  /** PC が持っていた A の表示名（手打ちの名前を含む） */
  orderName: string | null;
  /** RETURNED のときの来店者（B）の名前 */
  visitorName: string | null;
}

const positiveId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const textOrNull = (v: unknown): string | null => typeof v === 'string' && v.trim() ? v : null;

export function accountSwapOf(session: CounterSession | null | undefined): AccountSwap | null {
  if (!session?.identityResolution) return null;
  try {
    const r = JSON.parse(session.identityResolution);
    if (r.outcome === 'ONE') {
      const from = r.swappedFrom;
      if (!from || !positiveId(from.customerId) || typeof from.version !== 'string' || !from.version) return null;
      // 顧客統合は受付の customer_id を統合先へ移すが JSON の id は旧いまま。受付の値を先に見る
      const documentId = session.customerId ?? r.customerId;
      if (!positiveId(documentId)) return null;
      return { direction: 'TO_DOCUMENT', originalId: from.customerId, documentId, created: from.created === true,
        version: from.version, orderName: textOrNull(from.orderName), visitorName: null };
    }
    if (r.outcome === 'SEPARATE_VISITOR') {
      const visitor = separateVisitor(session) as (ReturnType<typeof separateVisitor> & { returnedFromDocumentCustomer?: unknown }) | null;
      const prior = r.documentCustomerResolution;
      if (!visitor || visitor.returnedFromDocumentCustomer !== true || !positiveId(prior?.customerId)) return null;
      return { direction: 'RETURNED', originalId: visitor.accountId, documentId: prior.customerId,
        created: prior.swappedFrom?.created === true, version: visitor.version,
        orderName: visitor.orderName, visitorName: visitor.person.name };
    }
    return null;
  } catch { return null; }
}

/** 名義替えの後でタブが居るべき顧客 */
export function accountSwapTargetId(swap: AccountSwap): number {
  return swap.direction === 'TO_DOCUMENT' ? swap.documentId : swap.originalId;
}

/** G6 などで「証件の方へ替える」と言われた相手が、この受付の名義替えの行き先か（それなら付款の規則も一緒に通す） */
export function accountSwapLeadsTo(session: CounterSession | null | undefined, customerId: number): boolean {
  const swap = accountSwapOf(session);
  return !!swap && accountSwapTargetId(swap) === customerId;
}

/** タブの中に残す控え（再読込でも付款の戻し先と画面の文を失わない）。`SlipTabState.accountSwapMemo` */
export interface AccountSwapMemo {
  sessionId: string;
  version: string;
  direction: AccountSwap['direction'];
  created: boolean;
  originalId: number;
  documentId: number;
  originalName: string;
  documentName: string;
  /** TO_CASH = 月結を現金へ戻した／BACK_TO_MONTHLY = 月結へ戻した */
  paymentNote: 'TO_CASH' | 'BACK_TO_MONTHLY' | null;
  /** TO_CASH のとき、戻す前に月結が「手で押した」ものだったか */
  monthlyPicked?: boolean;
}

/** タブの客をまだ替えていない（この版の名義替えをタブへ移す必要がある）か */
export function accountSwapPending(
  swap: AccountSwap | null,
  tab: { customerId?: number | null; savedSlipId?: number | null; accountSwapMemo?: AccountSwapMemo } | undefined,
): swap is AccountSwap {
  if (!swap || !tab || tab.savedSlipId != null) return false;
  if (tab.accountSwapMemo?.version === swap.version) return false;
  const from = swap.direction === 'TO_DOCUMENT' ? swap.originalId : swap.documentId;
  return tab.customerId === from;
}

export interface PaymentState { paymentMethod?: string | null; paymentMethodPicked?: boolean }
export interface PaymentPlan { paymentMethod: string; paymentMethodPicked: boolean | undefined;
  note: AccountSwapMemo['paymentNote']; monthlyPicked?: boolean }

/**
 * 大王 11-06 Q2: B へ替えたら<b>月結だけ</b>現金へ戻す。現金・振込・日後払いは触らない。
 * A の月結を B へ持ち越さず、B に月結があっても自動で月結にしない（裁定 17）——
 * だから通常の選択の既定（`resolveCustomerSelectionPaymentMethod`）に任せず、替える前の値から決める。
 */
export function paymentOnSwapToDocument(before: PaymentState): PaymentPlan {
  if (before.paymentMethod === 'MONTHLY')
    return { paymentMethod: 'CASH', paymentMethodPicked: undefined, note: 'TO_CASH', monthlyPicked: before.paymentMethodPicked === true };
  return { paymentMethod: before.paymentMethod ?? 'CASH', paymentMethodPicked: before.paymentMethodPicked, note: null };
}

/**
 * 大王 11-06 Q5: システムが月結を現金へ戻した後で A へ戻したら月結へ戻して一言。
 * 操作員が付款を手で押していたら（picked）触らない。
 */
export function paymentOnReturnToOriginal(before: PaymentState, memo: AccountSwapMemo | undefined): PaymentPlan {
  if (memo?.paymentNote === 'TO_CASH' && !before.paymentMethodPicked && before.paymentMethod === 'CASH')
    return { paymentMethod: 'MONTHLY', paymentMethodPicked: memo.monthlyPicked ? true : undefined, note: 'BACK_TO_MONTHLY' };
  return { paymentMethod: before.paymentMethod ?? 'CASH', paymentMethodPicked: before.paymentMethodPicked, note: null };
}

/**
 * 名義替えの付款。客を引いている間に操作員が押した付款はそのまま（規則で上書きしない・一言も言わない）。
 * 押していなければ替える前の値から規則どおりに決める（通常の選択の既定が変えた値は見ない）。
 * @param requested 名義替えを始めたときのタブ  @param latest 客を選び終えた後のタブ
 */
export function paymentOnAccountSwap(direction: AccountSwap['direction'], requested: PaymentState, latest: PaymentState,
  memo?: AccountSwapMemo): PaymentPlan {
  const pressed = latest.paymentMethodPicked === true
    && (requested.paymentMethodPicked !== true || requested.paymentMethod !== latest.paymentMethod);
  if (pressed) return { paymentMethod: latest.paymentMethod ?? 'CASH', paymentMethodPicked: true, note: null };
  return direction === 'TO_DOCUMENT' ? paymentOnSwapToDocument(requested) : paymentOnReturnToOriginal(requested, memo);
}

export interface AccountSwapMarks { dismissed: string | null; reopened: string | null }

/**
 * 浮き条／小札／何も出さない。替えた相手がタブの客のあいだだけ出す（操作員がさらに選び直したら消える）。
 * 釦は未保存の間だけ: 後端が保存後の名義替えを拒むので（`swapAccount`）、押せない釦を見せない。
 * 釦が無いなら条は出さず、説明の小札だけ残す（D 稿: 已打印は小札が残り釦は消える）。
 */
export function accountSwapFace(input: {
  memo: AccountSwapMemo | undefined;
  tabCustomerId: number | null | undefined;
  liveVersion: string | null;
  locked: boolean;
  saved: boolean;
  marks: AccountSwapMarks;
}): { show: 'bar' | 'chip' | 'none'; canSwap: boolean } {
  const { memo, marks } = input;
  if (!memo) return { show: 'none', canSwap: false };
  const target = memo.direction === 'TO_DOCUMENT' ? memo.documentId : memo.originalId;
  if (input.tabCustomerId !== target) return { show: 'none', canSwap: false };
  const canSwap = !input.locked && !input.saved && input.liveVersion === memo.version;
  if (!canSwap) return { show: 'chip', canSwap: false };
  if (marks.reopened === memo.version) return { show: 'bar', canSwap };
  return { show: marks.dismissed === memo.version ? 'chip' : 'bar', canSwap };
}
