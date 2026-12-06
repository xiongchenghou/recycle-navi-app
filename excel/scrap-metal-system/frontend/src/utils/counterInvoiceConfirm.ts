/**
 * iPad「資料の確認」の登録番号の確認（屋号 PR-B2・D 草稿 v2 K6t6ZYrWzBgCeAp5Jvw8Ma ③・大王 10-31 点頭）。
 *
 * <p>個人事業主の登録番号を、初めて登録したとき・番号が変わったときだけ客に見せる。出すかどうかは
 * PC が iPad へ渡した時点でサーバが決めて display に書く（`invoiceConfirm`）—— 頁を開いた後で
 * 号码块が突然出たり消えたりしない（裁定 111）。</p>
 *
 * <p>客は「この番号で合っています」か「番号が違います」のどちらかを選ぶまで「この内容で進む」を押せない。
 * 「違います」は出口で、選べば主釦はすぐ押せる（この伝票は番号なしで印刷・営業は止めない）。</p>
 */

/** サーバが display に書く確認の対象。無ければ号码块を出さない */
export type CounterInvoiceConfirm = { number: string };

/** 客の答え。NONE＝まだ選んでいない */
export type CounterInvoiceAnswer = 'NONE' | 'CONFIRMED' | 'DENIED';

/** display の生値から確認の対象を読む。形が合わなければ出さない（壊れた値で客を止めない） */
export function parseCounterInvoiceConfirm(raw: unknown): CounterInvoiceConfirm | null {
  if (!raw || typeof raw !== 'object') return null;
  const number = (raw as { number?: unknown }).number;
  return typeof number === 'string' && /^T\d{13}$/.test(number) ? { number } : null;
}

/** 客の答えを待っているか（主釦を灰色にする理由） */
export function counterInvoiceAnswerPending(confirm: CounterInvoiceConfirm | null, answer: CounterInvoiceAnswer): boolean {
  return confirm != null && answer === 'NONE';
}

/** 「T9 2345 6789 0123」の 4 区切り（草稿と同じ見せ方）。形が違えばそのまま */
export function formatInvoiceNumberForCounter(number: string): string {
  const m = /^T(\d)(\d{4})(\d{4})(\d{4})$/.exec(number);
  return m ? `T${m[1]} ${m[2]} ${m[3]} ${m[4]}` : number;
}
