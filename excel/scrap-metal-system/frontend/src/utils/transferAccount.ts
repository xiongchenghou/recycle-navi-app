/**
 * 振込先（銀行・支店・種別・口座番号・名義）の入力の規則（BOARD #42・後端 V127・大王 2026-09-27 問答卡）。
 *
 * <p>🔴 判断の正本は後端 `service/TransferAccount.problems` —— ここは押せる／押せないを画面で先に示すための写し。
 * 形を変えるなら両方同時に（後端が 400 で止めるので、ずれても台帳は壊れない）。</p>
 */
export const ACCOUNT_TYPES = ['普通', '当座', '貯蓄'] as const;
export type AccountType = typeof ACCOUNT_TYPES[number];

export interface TransferAccountForm {
  bankName: string;
  bankBranch: string;
  accountType: AccountType | '';
  accountNumber: string;
  accountHolder: string;
}

export const EMPTY_TRANSFER_ACCOUNT: TransferAccountForm = {
  bankName: '', bankBranch: '', accountType: '普通', accountNumber: '', accountHolder: '',
};

export type TransferAccountField = keyof TransferAccountForm;

/** 足りない・形が違う欄（無ければ空）。口座番号は全角数字も受ける（数字 8 桁まで） */
export function transferAccountProblems(f: TransferAccountForm): TransferAccountField[] {
  const p: TransferAccountField[] = [];
  if (!f.bankName.trim()) p.push('bankName');
  if (!f.bankBranch.trim()) p.push('bankBranch');
  if (!ACCOUNT_TYPES.includes(f.accountType as AccountType)) p.push('accountType');
  if (!/^[0-9]{1,8}$/.test(normalizeAccountNumber(f.accountNumber))) p.push('accountNumber');
  if (!f.accountHolder.trim()) p.push('accountHolder');
  return p;
}

/** 全角数字を半角へ、空白を取る（口座番号は全桁そのまま・先頭の 0 も残す） */
export function normalizeAccountNumber(s: string): string {
  return s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\s+/g, '');
}

/** 送る形（後端の PayablePaymentRequest の 5 欄） */
export function transferAccountRequest(f: TransferAccountForm) {
  return {
    bankName: f.bankName.trim(),
    bankBranch: f.bankBranch.trim(),
    accountType: f.accountType || undefined,
    accountNumber: normalizeAccountNumber(f.accountNumber),
    accountHolder: f.accountHolder.trim(),
  };
}

/** 前回の振込先（後端 `GET /payables/customers/{id}/last-transfer-account`）を入力の初期値へ */
export function transferAccountFromLast(last: {
  bankName?: string | null; bankBranch?: string | null; accountType?: string | null;
  accountNumber?: string | null; accountHolder?: string | null;
}): TransferAccountForm {
  const type = ACCOUNT_TYPES.includes(last.accountType as AccountType) ? (last.accountType as AccountType) : '普通';
  return {
    bankName: last.bankName ?? '', bankBranch: last.bankBranch ?? '', accountType: type,
    accountNumber: last.accountNumber ?? '', accountHolder: last.accountHolder ?? '',
  };
}

/** 支払履歴に出す振込先の 1 文（後端 TransferAccount.format と同じ並び・空の欄は飛ばす）。V127 以前は銀行名だけ */
export function transferAccountText(p: {
  bankName?: string | null; bankBranch?: string | null; accountType?: string | null;
  accountNumber?: string | null; accountHolder?: string | null;
}): string {
  return [p.bankName, p.bankBranch, p.accountType, p.accountNumber, p.accountHolder]
    .map(s => (s ?? '').trim()).filter(Boolean).join(' ');
}
