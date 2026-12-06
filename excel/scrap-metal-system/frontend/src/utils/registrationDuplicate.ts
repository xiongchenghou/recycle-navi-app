import type { Customer } from '../types';

/**
 * 🔴 新しい会社を作る前に、同じ登録番号の既存客を探すか（BOARD #98 ⑤・大王 2026-09-26「同じ登録番号の Cools が 11 条」）。
 *
 * <p>探すのは<b>登録番号つきの新規作成</b>だけ（個人・番号不明は今までどおり・保存を遅らせない）。操作員が
 * 「それでも新しく登録」と決めた番号は、同じ番号で何度も止めない。判断はここ 1 か所 —— 作成の入口は 3 つ
 * （保存時の自動登録・顧客登録ボタン・一括保存）あり、別々に書くと片方だけ抜ける。</p>
 *
 * @param payload  作ろうとしている客（{@code newCustomerPayload} の結果）
 * @param decided  操作員が「それでも新しく登録」と決めた番号（無ければ null）
 * @return 探す登録番号。探さないなら null
 */
export function registrationDuplicateCheck(payload: { invoiceRegistration?: string }, decided: string | null): string | null {
  const registration = payload.invoiceRegistration?.trim() ?? '';
  if (registration === '' || registration === decided) return null;
  return registration;
}

/** 候補 1 行の見せ方。同じ登録番号＝同じ会社であって同じ車号ではないので、車牌は客ごとにそのまま見せる */
export function candidateSummary(c: Customer): { name: string; address: string; plate: string } {
  const plate = [c.plateRegion, c.plateClass, c.plateKana, c.plateNo]
    .map((part) => (part ?? '').trim()).filter(Boolean).join(' ');
  return { name: c.name, address: (c.address ?? '').trim(), plate };
}

/** 候補の取引の見せ方（件数は totalTransactions＝V79 から public＋退避基線で全期間、日付は全期間の lastVisitAt を先に・無ければ 9/1 以降の lastTransactionAt） */
export function candidateTrade(c: Customer): { date: string | null; count: number } {
  const raw = c.lastVisitAt ?? c.lastTransactionAt ?? null;
  const m = raw ? /^\d{4}-(\d{2})-(\d{2})/.exec(raw) : null;
  return { date: m ? `${m[1]}/${m[2]}` : null, count: Math.max(0, c.totalTransactions ?? 0) };
}
