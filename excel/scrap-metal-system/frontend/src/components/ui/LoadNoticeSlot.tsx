import { Children, type ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';
import ReservedSlot from './ReservedSlot';

/**
 * 🔴 最高指示 111 —— 頁を開いた後、データが返ってから出る警告の「留位置」（大王 2026-10-23 問答卡「留位置（推荐）」
 * ・D 草稿 https://claude.ai/artifact/RDAVrCqomfHB2fhhyfQcRZ）。
 *
 * 頁の上に最初から 1 行ぶんの枠を取り、読み込み中は「確認中…」、返ってきたら同じ場所で
 * 警告（`children`）か緑の「問題なし」へ置き換える。警告が出ても消えても下の表・釦は動かない。
 * - `loading` が真の間は警告を出さない（返る前の値で警告を出して、すぐ消える瞬きを防ぐ）
 * - 警告が複数でも枠の中に縦に並べる（枠は最小の高さで、長ければ伸びる＝隠さない）
 * - 頁の中で操作した後に出る提示（保存の失敗など）はここへ入れない —— 対象は「開いた直後の確認」だけ
 */
export default function LoadNoticeSlot({ loading, children, heightClass = 'h-10', className, testId }: {
  loading: boolean;
  children?: ReactNode;
  heightClass?: string;
  className?: string;
  testId?: string;
}) {
  const { t } = useI18n();
  const hasNotice = Children.toArray(children).length > 0;
  return (
    <ReservedSlot heightClass={heightClass} className={className} innerClassName="flex flex-col gap-2" testId={testId}>
      {loading ? (
        <p data-no-jump="replace" data-load-notice="checking" role="status"
          className="flex h-10 items-center rounded-lg bg-surface-alt px-3 text-sm text-content-secondary">
          {t('ui.loadNotice.checking')}
        </p>
      ) : hasNotice ? children : (
        <p data-no-jump="replace" data-load-notice="ok" role="status"
          className="flex h-10 items-center rounded-lg bg-emerald-50 px-3 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
          {t('ui.loadNotice.ok')}
        </p>
      )}
    </ReservedSlot>
  );
}
