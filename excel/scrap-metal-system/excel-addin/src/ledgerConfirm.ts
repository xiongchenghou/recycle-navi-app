/**
 * 「出納帳へ記入しますか？」（Web の components/LedgerConfirmDialog.tsx と同じ関門・統括窗 11-18）。
 * 印刷成功の後に出す。出さない: 販売（Web は売鉄記録の確認）・後日払い・記帳を切った（Web の openPrintFollowUp と同じ）。
 * 文言は Web の i18n/locales/ja-JP.ts の ledgerConfirm.* をそのまま。逃げ道だけ統括窗の指定で「あとで」。
 * 断網中は台帳の「印刷時刻」「記入時刻」に本地の時刻を書き、来網後の補発で後端へ（① d5cfe736b）。
 */
import { ApiError } from './api';
import { handOver } from './printConfirm';
import type { PaymentMethod, SlipType } from './model';

export const LEDGER_ASK = {
  action: '出納帳へ記入',
  confirming: '記入中…',
  skip: 'あとで',
  question: (no: string) => `伝票 No.${no} を出納帳へ記入しますか？`,
  questionGroup: (nos: string, count: number) => `伝票 No.${nos} の ${count} 枚を出納帳へ記入しますか？`,
  groupRows: (count: number) => `出納帳には ${count} 行で入ります`,
  explanation: 'これは伝票を帳簿へ載せる操作です。時間経過では確定しません。',
  cashEffect: '現金の買取は、記入額が現金日結の支払額に反映されます。',
  nonCashEffect: '月結・振込は手元現金の残高に影響しません。',
  total: '合計金額（税込）',
  stamp: '印紙代',
  payCash: '実際のお支払額（現金）',
  booked: '計上額',
  success: (no: string) => `伝票 No.${no} を出納帳へ記入しました`,
  failed: '出納帳への記入に失敗しました',
  /** 断網中（Excel 版だけの言い方）。押す前と押した後 */
  keptAsk: '断網中: 押すと台帳に記入時刻を残し、ネットが戻ると出納帳へ入ります',
  keptLocal: '台帳に記入時刻を残しました。ネットが戻ると出納帳へ入ります。',
} as const;

/** 印刷成功の後に聞くか（Web の openPrintFollowUp と同じ分け方） */
export function ledgerAsk(s: { slipType: SlipType; paymentMethod: PaymentMethod | 'PAY_LATER'; wantLedger?: boolean }): boolean {
  if (s.slipType === 'SALE') return false;
  if (s.paymentMethod === 'PAY_LATER') return false;
  return s.wantLedger !== false;
}

/** 金額の札（Web: 合計 → 印紙代 → 現金なら実際のお支払額・それ以外は計上額）。印紙の境目は printConfirm.handOver と同じ */
export function ledgerFace(s: { slipType: SlipType; paymentMethod: PaymentMethod; totalAmount: number }) {
  const cash = s.paymentMethod === 'CASH';
  const h = handOver(s);
  return { total: s.totalAmount, stamp: cash && h.stamp, big: cash ? h.amount : s.totalAmount, bigLabel: cash ? LEDGER_ASK.payCash : LEDGER_ASK.booked, cash };
}

const p2 = (n: number) => String(n).padStart(2, '0');

/** 後端 localPrintedAt / confirmedAt の形（JST・時差なし）。店の端末は日本時間の前提 */
export function localStamp(d: Date = new Date()): string {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

/** 台帳に書く形（Excel で読みやすいよう T を空白に） */
export const ledgerStamp = (d: Date = new Date()) => localStamp(d).replace('T', ' ');

/** 台帳の「印刷時刻」「記入時刻」を読む。Excel が日時の数（1899-12-30 起点の日数）に変えていても同じ形に */
export function parseStamp(v: unknown): string | undefined {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const ms = Math.round((v - 25569) * 86400) * 1000; // 秒に丸める（浮動小数の誤差）
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
  }
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(v ?? '').trim());
  if (!m) return undefined;
  return `${m[1]}-${p2(+m[2])}-${p2(+m[3])}T${p2(+m[4])}:${m[5]}:${m[6] ?? '00'}`;
}

/** 後端 CashManagementService の「この伝票は既に出納帳へ記入済みです」（再送・Web で先に記入した） */
export function alreadyConfirmed(e: unknown): boolean {
  return e instanceof ApiError && e.status < 500 && e.message.includes('既に出納帳へ記入済み');
}
