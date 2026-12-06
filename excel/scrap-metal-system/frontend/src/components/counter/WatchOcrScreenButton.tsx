import { useI18n } from '../../i18n/useI18n';

/** 観る窓は 1 枚だけ。2 回押しても同じ窓が前に出る（名前付きの window.open） */
export function openOcrScreenWindow(): void {
  const w = window.open('/counter-screen', 'ocr-screen', 'popup,width=900,height=720');
  w?.focus();
}

/**
 * 「OCR の画面を見る」小さな釦（大王 2026-10-16）。
 * 客が OCR の前で止まっているとき、PC から何が出ているかをすぐ確かめるための入口。
 */
export default function WatchOcrScreenButton({ className = '' }: { className?: string }) {
  const { t } = useI18n();
  return (
    <button type="button" data-testid="watch-ocr-screen" title={t('counterScreen.watchHint')}
      onClick={openOcrScreenWindow}
      className={`whitespace-nowrap rounded border border-[#0071e3] px-2 text-xs text-[#0071e3] hover:bg-[#0071e3]/10 dark:text-blue-300 ${className}`}>
      {t('counterScreen.watch')}
    </button>
  );
}
