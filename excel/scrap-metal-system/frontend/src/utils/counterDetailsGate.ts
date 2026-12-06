/**
 * 🔴 「お客様が確認した明細と伝票の金額が合わない」門（大王 2026-09-27「客人确认的金额必须和最终金额一致」）の画面側。
 *
 * <p>門そのものは後端（出納帳へ記入・初回の印刷・印刷済みへの遷移）。止められると 409 に
 * {@code code: COUNTER_DETAILS_UNCONFIRMED} が乗る。HTTP の窓口がそれを見つけて {@link COUNTER_GATE_EVENT} を投げ、
 * 画面に 1 つだけ置いた窓（{@code CounterDetailsGateDialog}）が出口を 2 つ出す:
 * 「明細を送る」（正路）と「口頭で確認しました」（0 の決定・護栏には出口・草稿 J）。</p>
 */

export const COUNTER_DETAILS_UNCONFIRMED = 'COUNTER_DETAILS_UNCONFIRMED';

/** 門に止められたことを画面へ知らせる出来事（detail は {@link CounterGate}） */
export const COUNTER_GATE_EVENT = 'counter-details-gate';

/**
 * 窓の「明細を送る」。その伝票を開いている伝票入力の画面が受け取って送る（detail.handled を true にする）。
 * 誰も受け取らなければ（出納帳の画面など）窓が「伝票入力の画面で送ってください」と言う。
 */
export const COUNTER_PUSH_DETAILS_EVENT = 'counter-push-details';

export interface CounterGate {
  slipId: number;
  message: string;
  /** お客様が確認した金額（分からなければ null） */
  confirmedTotal: number | null;
  /** 伝票の金額（続き伝票など、比べていなければ null） */
  slipTotal: number | null;
}

export interface CounterPushDetailsRequest {
  slipId: number;
  handled: boolean;
}

/** 門に止められた応答か。そうなら窓に要るものだけを読む */
export function readCounterGate(data: unknown): CounterGate | null {
  if (data == null || typeof data !== 'object' || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (d['code'] !== COUNTER_DETAILS_UNCONFIRMED || typeof d['slipId'] !== 'number') return null;
  const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
  return {
    slipId: d['slipId'],
    message: typeof d['message'] === 'string' ? d['message'] : '',
    confirmedTotal: num(d['confirmedTotal']),
    slipTotal: num(d['slipTotal']),
  };
}

/** 口頭で確認した理由（後端 {@code CounterSessionService.VERBAL_REASONS} と同じ集合） */
export const VERBAL_REASONS = ['CUSTOMER_LEFT', 'IPAD_UNAVAILABLE', 'OTHER'] as const;
export type VerbalReason = (typeof VERBAL_REASONS)[number];

export const VERBAL_NOTE_MAX = 200;

/** 記録できない理由（null ＝ 記録できる）。後端も同じ検査をする */
export function verbalConfirmationProblem(reason: VerbalReason | null, note: string):
  'reasonRequired' | 'noteRequired' | 'noteTooLong' | null {
  if (!reason) return 'reasonRequired';
  const trimmed = note.trim();
  if (reason === 'OTHER' && trimmed === '') return 'noteRequired';
  if (trimmed.length > VERBAL_NOTE_MAX) return 'noteTooLong';
  return null;
}
