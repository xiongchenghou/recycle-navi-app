import type { AxiosError } from 'axios';

/**
 * 🔴 客が OCR で「法人」を選んだのに、受付にまだ会社が無い（2026-10-10 P0・死路の出口）。
 *
 * <p>OCR は「係員が会社を指定するまで」進めない。以前は PC に何も出ず、PC の顧客欄で会社を選んでも
 * 受付へ届かなかった（出口は取消→再派単→証件の読み直しだけ）。いまは PC が会社を指定できる
 * （後端 {@code assignPcCompany}・会社がまだ無い受付だけ）。ここは PC がそれを知る判定と、
 * OCR が同じ申告の再送をやめる判定。</p>
 */

/** 後端の業務 code（400）。OCR はこれの時だけ同じ申告の再送をやめる。網の失敗・5xx は従来どおり再送 */
export const COMPANY_SELECTION_REQUIRED = 'COMPANY_SELECTION_REQUIRED';
/** PC からの会社指定を受け付けられない形（409）。出口は取消→会社を挂けて再派単 */
export const PC_COMPANY_NOT_ASSIGNABLE = 'COUNTER_PC_COMPANY_NOT_ASSIGNABLE';

interface AwaitableSession {
  status?: string | null;
  /** 後端の明示（PC は display を受け取らない）。客が「法人」を選び、会社も PC の指定も無い */
  awaitingPcCompany?: boolean | null;
  signedAt?: string | null;
  collectedAt?: string | null;
  slipId?: number | null;
}

/**
 * PC が会社を指定すべき受付か: 進行中・署名前・収下前・伝票前で、後端が「会社待ち」と言っている。
 * 後端の判定（{@code pcCompanyAssignBlocker}）の表示用の写し。最後に決めるのは後端。
 */
export function counterAwaitsPcCompany(session: AwaitableSession | null | undefined): boolean {
  if (!session || session.status !== 'IN_PROGRESS' || session.signedAt || session.collectedAt || session.slipId) return false;
  return session.awaitingPcCompany === true;
}

/** 申告の保存が「会社待ち」で拒まれたか（400 かつ業務 code）。それ以外の失敗は false（再送してよい） */
export function isCompanySelectionRequiredError(error: unknown): boolean {
  const response = (error as AxiosError<{ code?: unknown }> | undefined)?.response;
  return response?.status === 400 && response.data?.code === COMPANY_SELECTION_REQUIRED;
}

/**
 * 「会社待ちで拒まれた申告」の控え。会社待ちで拒まれたらその申告を控え、成功すれば消す、
 * 他の失敗（網・5xx）なら前の控えのまま（＝同じ申告を再送してよい）。
 */
export function nextCompanyBlockedDeclared(previous: string | null, payload: string, error: unknown | null): string | null {
  if (error == null) return null;
  return isCompanySelectionRequiredError(error) ? payload : previous;
}
