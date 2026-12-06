import { useEffect } from 'react';
import { toast } from 'sonner';
import { useI18n } from '../../i18n/useI18n';
import { startIdScanDriver, type IdScanEntry } from '../../stores/useIdScanStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { navigateApp } from '../../utils/appNavigator';

/**
 * 走っているスキャンを進める常駐部品（第 2 便 2-B）。画面には何も描かない。
 *
 * <h2>🔴 置き場所が仕様の一部</h2>
 *
 * <p><b>{@code LanguageProvider} の中・{@code BrowserRouter} の外</b>（{@code GlobalToaster} の隣）。
 * 動かすと大王の裁定が静かに破れる:</p>
 *
 * <ul>
 *   <li><b>{@code Layout} の中へ移すと</b> —— {@code PinGate} は施錠中に children を
 *       <b>描画しない</b>（覆うのではなく差し替える）うえ、{@code document.hidden} の瞬間に施錠する。
 *       つまり<b>別のアプリへ切り替えて戻っただけで</b>、あるいは保護対象の画面
 *       （{@code /customers} 等）へ移っただけで、走っている読み取りが丸ごと消える。</li>
 *   <li><b>{@code BrowserRouter} の中へ移すと</b> —— {@code PageTransition} が
 *       {@code key={pathname}} で子を再マウントするので、ページを移るたびに輪詢が張り直される。</li>
 *   <li><b>{@code LanguageProvider} の外へ移すと</b> —— 文言が引けない。</li>
 * </ul>
 *
 * <h2>知らせ方（大王の裁定 2026-09-04）</h2>
 *
 * <p>「该介入时又需要有介入感，提示感」。ただし<b>焦点は絶対に奪わない</b> ——
 * 伝票を打っている最中に焦点が飛ぶのは、この機能が防ごうとしている事故より
 * 高い頻度で実害を出す。だから知らせは toast 1 行だけで、
 * <b>本当の「介入感」は小札が色のまま消えないこと</b>で作る（{@code IdScanEntry.acknowledged}）。</p>
 */
export default function IdScanDriver() {
  const { t } = useI18n();

  useEffect(() => {
    /**
     * 🔴 <b>失敗したときだけ「その伝票へ」を添える</b>（大王の裁定 2026-09-05）。
     *
     * <p>別のタブを開いている最中に前の客の読み取りが失敗すると、
     * 帯はそのタブに居るので<b>いま見ている画面には何も出ない</b>。
     * 押したときだけ移るので焦点は奪わない —— 勝手にタブが切り替わるほうが、
     * この機能が防ごうとしている事故より頻繁に実害を出す。</p>
     */
    const goToTab = (entry: IdScanEntry) => {
      if (!entry.tabId) return undefined;
      return {
        label: t('idDoc.scan.toast.goToTab'),
        onClick: () => {
          useSlipTabStore.getState().setActiveTab(entry.tabId!);
          navigateApp('/new-slip');
        },
      };
    };

    const notify = (entry: IdScanEntry) => {
      // 同じ依頼の知らせを積み上げない（id を渡すと sonner が差し替える）
      const id = `id-scan-${entry.jobId}`;
      const who = entry.customerName || entry.plateNo || '';
      switch (entry.phase) {
        case 'done':
          toast.success(t('idDoc.scan.toast.done', { who }), { id });
          break;
        case 'failed':
          toast.error(t('idDoc.scan.toast.failed', { who }), {
            id,
            description: entry.error || undefined,
            action: goToTab(entry),
          });
          break;
        case 'timeout':
          toast.warning(t('idDoc.scan.toast.timeout', { who }), {
            id,
            action: goToTab(entry),
          });
          break;
        default:
          break;
      }
    };
    return startIdScanDriver(notify);
    // t は言語を切り替えたときだけ変わる。輪詢を張り直さないため依存に入れない
    //（張り直すと、切り替えた瞬間に走っている読み取りの購読が一度切れる）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
