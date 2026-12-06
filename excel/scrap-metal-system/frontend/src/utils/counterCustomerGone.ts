/**
 * iPad の受付が指していたお客様が消えた（削除・統合）ときの、PC の知らせと出口（大王 2026-11-18 卡答 C・裁定〔仮番〕）。
 *
 * <p>お客様を消すと採用した旧写しの預かりも外れ、その受付へ明細を送るたびに後端が 409
 * （{@code STORED_DOCUMENT_CHANGED}）を返す。削除と本人確認の口径は変えない —— PC の言い方と出口だけを直す:
 * 「この受付のお客様は削除されました。取消して受付をやり直してください」と言い、1 押しで取消して受付をやり直す。</p>
 *
 * <p>判断はここに置く（JSX に書かない・並行窓口の作法 ⑦）。知らせは受付ごとに 1 枚（同じ id で差し替わる）。</p>
 */

/** 取消の理由（`RST:` は後端の予約なので使わない） */
export const COUNTER_CUSTOMER_GONE_CANCEL_REASON = 'CUSTOMER_GONE';

/** 受付ごとに 1 枚の知らせ。別の受付の知らせとは混ざらない */
export const counterCustomerGoneToastId = (sessionId: string) => `counter-customer-gone:${sessionId}`;

/** 明細を送った応答が「旧写しの採用が崩れた」か。符号だけで見る（後端の一文は言い換えに使わない） */
export function isStoredDocumentChanged(error: unknown): boolean {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response;
  return response?.status === 409 && response.data?.code === 'STORED_DOCUMENT_CHANGED';
}

/**
 * 知らせを出し終えた印。呼び手（明細を送る釦・自動送信・門の窓・帯の釦）はこれを受けたら重ねて toast を出さない
 * —— 出すと出口の釦つきの知らせが、釦の無い赤い一文に押しのけられる。
 */
export class CounterCustomerGoneError extends Error {
  readonly counterCustomerGone = true;
}

export function isCounterCustomerGoneError(error: unknown): boolean {
  return error instanceof CounterCustomerGoneError;
}

/** 取消が断られても、もう終わっている受付（404）ならそのままやり直してよい。それ以外は止めて理由を言う */
export function counterCustomerGoneCancelSettled(error: unknown): boolean {
  return (error as { response?: { status?: number } } | null)?.response?.status === 404;
}
