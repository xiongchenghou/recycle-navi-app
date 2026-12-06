import { useState } from 'react';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n/types';
import { monthDayOf, noteText, type ReleaseNote, type ReleaseNoteArea } from '../utils/releaseNotes';

/** 札の文言。`RELEASE_NOTE_AREAS` へ足したら、ここと 3 語の訳も足す（足し忘れは tsc が止める）。 */
const AREA_LABEL_KEY: Record<ReleaseNoteArea, TranslationKey> = {
  slip: 'releaseNotes.area.slip',
  history: 'releaseNotes.area.history',
  customer: 'releaseNotes.area.customer',
  cash: 'releaseNotes.area.cash',
  product: 'releaseNotes.area.product',
  counter: 'releaseNotes.area.counter',
  field: 'releaseNotes.area.field',
  scale: 'releaseNotes.area.scale',
  sales: 'releaseNotes.area.sales',
  report: 'releaseNotes.area.report',
  settings: 'releaseNotes.area.settings',
  other: 'releaseNotes.area.other',
};

/**
 * 更新内容の一覧（1 行＝どの画面か＋1 句）。「新しい版」の小窓・「更新済み」・回看の 3 か所が同じ物を使う
 * （大王 2026-11-19 問答卡「三个画面全做」・草稿 DcdTnSbRq9i7uyjgRVGbJQ）。
 *
 * <p>`first` を渡すと最初の N 件だけ出し、残りは「あと N 件」を押して開く
 * （何日も置きっぱなしの画面は間の便が全部出るので長くなる。開くのは利用者が押したときだけ＝裁定 111 の例外）。</p>
 */
export function ReleaseNotesList({ notes, first, tone = 'plain' }: { notes: readonly ReleaseNote[]; first?: number; tone?: 'amber' | 'plain' }) {
  const { t, locale } = useI18n();
  const [all, setAll] = useState(false);
  const cut = first != null && !all && notes.length > first ? first : notes.length;
  const rest = notes.length - cut;
  const chip = tone === 'amber'
    ? 'bg-amber-200 text-amber-900 dark:bg-amber-800 dark:text-amber-100'
    : 'bg-surface-alt text-content-secondary';
  const text = tone === 'amber' ? 'text-amber-950 dark:text-amber-100' : 'text-content';
  const more = tone === 'amber' ? 'text-amber-800 dark:text-amber-200' : 'text-blue-600 dark:text-blue-400';

  return (
    <>
      <ul className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2 gap-y-1.5" data-testid="release-notes-list">
        {notes.slice(0, cut).map(n => (
          <li key={n.id} className="contents" data-note-id={n.id}>
            <span className={`justify-self-start whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-bold leading-tight ${chip}`}>
              {t(AREA_LABEL_KEY[n.area])}
            </span>
            <span className={`text-sm leading-snug ${text}`}>{noteText(n, locale)}</span>
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <button
          type="button"
          onClick={() => setAll(true)}
          data-testid="release-notes-more"
          className={`mt-1.5 rounded text-xs font-bold underline underline-offset-2 max-md:min-h-touch ${more}`}
        >
          {t('build.newer.more', { count: rest })} ▾
        </button>
      )}
    </>
  );
}

/** 回看の日付の見出し（「11月19日」）。 */
export function ReleaseNoteDate({ date }: { date: string }) {
  const { t } = useI18n();
  const md = monthDayOf(date);
  return <>{md ? t('releaseNotes.date', { m: md.m, d: md.d }) : date}</>;
}
