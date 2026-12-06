import type { SlipTabState } from '../types';

/**
 * 画面が持つ「顧客主档の住所」（customerAddress）を主档から読み直すべき顧客 ID。
 *
 * <p>本番 2026-12-05 No.104681: 証件で住所を確かめた老客（主档にも台帳にも住所あり）なのに、
 * 記入済みの客札が「この伝票に住所の記録なし」と出た。伝票の取引住所は「選び直したときだけ」入る列で普段は空、
 * 札はそのとき主档の控え（customerAddress）へ落ちる —— その控えを埋めるのは、客の付け方ごとに別々の一回きりの取得で、
 * 取得が捨てられたり（応答待ちの間に登録番号の控えが変わる等）付け方が控えを書かなかったりすると空のまま残る。
 * 付け方を 1 本ずつ塞ぐのではなく、「客は付いている・控えも本次の住所も空」なら主档を 1 回だけ読み直す。</p>
 *
 * <p>本当に住所の無い客でも 1 タブ・1 客につき 1 回しか読まない（呼ぶ側が既読を覚える）。</p>
 */
export function masterAddressRefetchId(
  tab: Pick<SlipTabState, 'customerId' | 'customerAddress' | 'transactionAddress'> | undefined,
): number | null {
  if (!tab?.customerId) return null;
  if ((tab.customerAddress ?? '').trim()) return null;
  if ((tab.transactionAddress ?? '').trim()) return null;
  return tab.customerId;
}
