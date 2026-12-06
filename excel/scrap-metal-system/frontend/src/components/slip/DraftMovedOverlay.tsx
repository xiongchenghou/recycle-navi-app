import { useEffect, useRef } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { DraftMovedMark } from '../../types';
import { hhmm, monthDay } from '../../utils/secondWeigh';

/**
 * 別の PC が「続けて入れる」で取った後のタブ（V179・D 草稿「別の PC で開いている」）。
 * 伝票の上に被せて読み取り専用にする（下は見えるまま）。出口は「このタブを閉じる」。
 * 保存・印刷は SlipForm の保存入口と後端（409）でも止める（被せ物だけに頼らない）。
 * {@code finalized}＝別の PC で伝票になった（誰が・いつ・何番・総司令 10-24 ②）／{@code gone}＝行そのものが無い（削除された）
 * —— 1 回目を二度刷らせない。
 */
export default function DraftMovedOverlay({ mark, onClose }: { mark: DraftMovedMark; onClose: () => void }) {
  const { t } = useI18n();
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // 打ちかけの欄に焦点が残ると、被せた下へ打ち続けられる
    (document.activeElement as HTMLElement | null)?.blur?.();
    btn.current?.focus();
  }, []);
  const f = mark.finalized;
  const title = f ? t('secondWeigh.finalized.title', { no: f.slipNo ?? '—' })
    : t(mark.gone ? 'secondWeigh.gone.title' : 'secondWeigh.moved.title');
  const body = f ? t('secondWeigh.finalized.body', { name: f.byName || '—', time: f.at ? `${monthDay(f.at)} ${hhmm(f.at)}` : '—' })
    : mark.gone ? t('secondWeigh.gone.body') : t('secondWeigh.moved.body', { name: mark.holderName || '—' });
  return (
    <div data-testid="draft-moved-overlay" role="alertdialog" aria-labelledby="draft-moved-title"
      className="absolute inset-0 z-40 flex items-start justify-center bg-white/60 pt-24 dark:bg-black/50">
      <div className="max-w-md rounded-xl border border-amber-500 bg-surface-card px-6 py-5 text-center shadow-2xl">
        <h2 id="draft-moved-title" className="text-base font-bold text-content">{title}</h2>
        <p className="mt-2 text-sm text-content-secondary">{body}</p>
        <button ref={btn} type="button" onClick={onClose}
          className="mt-4 rounded-lg bg-[#0071e3] px-4 py-2 text-sm font-bold text-white hover:bg-[#0062c4]">
          {t('secondWeigh.moved.close')}
        </button>
      </div>
    </div>
  );
}
