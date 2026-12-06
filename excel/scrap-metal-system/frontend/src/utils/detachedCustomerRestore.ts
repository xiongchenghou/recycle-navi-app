import { COUNTER_NAME_OLD_TO_NEW } from './counterFlow';

/**
 * 氏名欄を触って外れた客を、名前が元に戻ったら付け直す（大王 2026-12-05）。
 *
 * <p>選んだ老客の氏名欄に空白を打って消しただけで、客が外れて振り仮名も消え、交給 OCR で新客として
 * 証件を読み直させていた。大王「如果系统之前在条件下认定他是老客户的话，就应该还认为他是老客户，
 * 并且以系统判定的正确的姓名操作和显示」。</p>
 *
 * <p>付け直すのは<b>このタブで直前まで付いていた客だけ</b>で、車号が同じ・同じ受付のまま、
 * 打った名前の鍵がその客の氏名の鍵と一致したとき。新しい客を名前で推測して付ける道ではない。</p>
 */
export interface DetachedCustomer {
  customerId: number;
  /** 外れる直前に付いていた客の氏名（系統が認めた名前） */
  customerName: string;
  plateNo: string;
  /** 外れた時のタブのリセット印。クリア後の別の客へは持ち越さない */
  resetAt: number | undefined;
}

/**
 * 見た目が同じ字（漢字の「一」と長音「ー」・ダッシュ類、口/ロ など）を 1 つに寄せる。
 * 同じ人へ戻すかどうかの比較だけに使い、表示・保存する名前は変えない。
 */
const LOOKALIKE: Readonly<Record<string, string>> = {
  'ー': '一', 'ｰ': '一', '―': '一', '—': '一', '–': '一', '‒': '一', '‑': '一', '‐': '一',
  '-': '一', '−': '一', '－': '一', '─': '一', '━': '一',
  'ロ': '口', 'ニ': '二', 'エ': '工', 'カ': '力', 'タ': '夕', 'ト': '卜', 'ハ': '八',
};

/** 戻す判定の鍵: NFKC・空白を落とす・旧字体→新字体・見た目が同じ字を寄せる・大文字 */
export function restoreNameKey(name: string | null | undefined): string {
  return Array.from((name ?? '').normalize('NFKC').replace(/[\s\u3000]+/g, '').toUpperCase())
    .map((ch) => COUNTER_NAME_OLD_TO_NEW[ch] ?? ch)
    .map((ch) => LOOKALIKE[ch] ?? ch)
    .join('');
}

export function shouldRestoreDetachedCustomer(
  detached: DetachedCustomer | null | undefined,
  live: { customerId?: number; plateNo: string; counterResetAt?: number },
  typed: string,
): boolean {
  if (!detached || live.customerId) return false;
  if (detached.resetAt !== live.counterResetAt) return false;
  if ((detached.plateNo ?? '').trim() !== (live.plateNo ?? '').trim()) return false;
  const key = restoreNameKey(typed);
  return key.length > 0 && key === restoreNameKey(detached.customerName);
}
