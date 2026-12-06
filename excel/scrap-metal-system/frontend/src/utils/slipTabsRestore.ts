import { useSlipTabStore } from '../stores/useSlipTabStore';
import { markNextChange } from '../stores/useSlipEditLogStore';
import { loadDraft } from './draftStorage';

/**
 * タブ帳簿を localStorage の下書きから戻す。<b>まだ戻していないときだけ</b>（{@code initialized} が偽）。
 *
 * <p>開単頁の初回復元と、開単頁の外で帳簿が要る所（PC 右上の「証明書がない」・署名到着の札 ——
 * どちらも「この PC に開いているタブの受付」だけを札にする）が<b>同じ手順</b>で戻すための置き場。
 * 開単頁を開く前は帳簿が空なので、/cash で F5 した PC では札が 1 枚も出なかった（1.1 が 2026-10-17 に手元で再現）。</p>
 *
 * <p>下書きは丸ごと差し替えず、いま開いているタブと併合される（{@code restoreFromDraft}）。
 * 戻したことは編集記録に「タブを閉じた」として残さない（{@code markNextChange}）。</p>
 *
 * @returns 下書きから戻したら true。戻す下書きが無い・既に戻してあれば false（帳簿には触れない）
 */
export function restoreSlipTabsFromDraftOnce(): boolean {
  const store = useSlipTabStore.getState();
  if (store.initialized) return false;
  const draft = loadDraft();
  if (!draft || draft.tabs.length === 0) return false;
  markNextChange('draft-restore');
  store.restoreFromDraft(draft);
  return true;
}

/**
 * タブ帳簿を「起動済み」にする: 下書きがあれば戻し、無ければ空のまま起動済みにする。
 *
 * <p>🔴 下書きが無い（新しい PC・保存領域を消した・期限切れ）ときに {@code initialized} を立てないと、
 * それを待つ外場の輪詢（{@code useFieldOrderTabs}）が永久に始まらない（2.2 DT3 #5）。
 * 開単頁と PC 全頁の外場連携（{@code FieldOrderLink}）が同じ手順で呼ぶ。既に起動済みなら何もしない。</p>
 */
export function ensureSlipTabsReady(): void {
  if (!restoreSlipTabsFromDraftOnce()) useSlipTabStore.getState().markInitialized();
}
