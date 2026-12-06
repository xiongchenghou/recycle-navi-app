import { useState } from 'react';
import { useI18n } from '../i18n/useI18n';
import { ReleaseNotesList } from './ReleaseNotesList';
import { RELEASE_NOTES_FIRST, RELEASE_NOTES_FIRST_COMPACT, splitNotes, type ReleaseNote } from '../utils/releaseNotes';

/**
 * 「新しい版が配られています」を<b>操作員に見せる</b>（2026-09-19 開単頁・2026-11-13 から全頁＝`AppNewBuildNotice` が浮かべて出す）。
 *
 * <h2>🔴 なぜ要るか —— iPad で実証された穴の、残り半分</h2>
 *
 * <p>受付 iPad は開いた瞬間の JS を回し続けていて、<b>前端をいくら直しても
 * 客の前の画面には永久に届かなかった</b>（`counterAssetBuild.ts` に実測）。
 * iPad 側は「受付が 1 件も無いときだけ自動で入れ替える」で解いた。</p>
 *
 * <p>PC の開単頁も<b>同じ穴</b>を持つ ——「置きっぱなしの画面」なのは同じで、
 * 本番の PC タブが 6 時間前の版を回していた実測が在る。
 * 違うのは<b>自動で入れ替えられない</b>こと:</p>
 * <ul>
 *   <li>{@code NewSlip.tsx} に {@code beforeunload} が在るので、プログラムから
 *       {@code location.reload()} を呼んでも<b>浏览器の確認框</b>が出る ——
 *       操作員は自分が押した覚えのない框を見ることになる</li>
 *   <li>伝票のタブは一日中開いたままで、iPad のような<b>「客が居ない瞬間」が
 *       構造的に存在しない</b></li>
 * </ul>
 *
 * <p>だから<b>報せるだけ</b>にして、押す時機は操作員が決める。</p>
 *
 * <h2>🔴 打ち切らない</h2>
 *
 * <p>弾窓にしない・入力を塞がない・自動で消えない。開単は一日の本業なので、
 * ここを塞ぐと「新しい版が在る」という<b>それ自体は急がない</b>知らせのために
 * 商売が止まる。横幅は上に出したまま、押されるまで静かに待つ。</p>
 *
 * <p>⚠️ <b>「あとで」で消せるようにはしない。</b>消せると、消したことを忘れた端末が
 * また何時間も古い版を回す —— それがこの穴の正体だった。</p>
 *
 * <h2>🔴 何が変わったかを言う（大王 2026-11-19 問答卡「三个画面全做」「后台修正合成一句」）</h2>
 *
 * <p>以前は「新しい版が在る」としか言わなかった（大王「你让我点更新就点更新了，但是更新哪里呀、也没地方说」）。
 * いまは今回の更新を 1 件 1 句で並べる。操作員の目に見えない修正は並べず「ほかに N 件」とだけ言う。
 * 判断は `utils/releaseNotes.ts`、中身を取ってくるのは `AppNewBuildNotice` の Provider。</p>
 *
 * <p>🔴 中身が決まってからしか出さない（Provider が待つ）。出た後に中身が届いて釦を押し下げることは無い（裁定 111）。
 * 伸び縮みするのは利用者が押す「あと N 件」「更新内容を見る」だけ（111 の例外）。</p>
 */
export function NewBuildBanner({
  show,
  hasUnsaved,
  onReload,
  notes,
  compact = false,
}: {
  /** 新しい版が配られているか（判断は `utils/counterAssetBuild.ts` の純関数） */
  show: boolean;
  /**
   * 保存していないタブが在るか。
   *
   * <p>🔴 <b>押させない理由にはしない。</b>押せば {@code beforeunload} が
   * 浏览器の框を出すので、操作員はそこで「やめる」を選べる ——
   * 二重に止めると、直った版へ移る道が細くなるだけ。
   * ここでやるのは<b>先に言っておく</b>こと。</p>
   */
  hasUnsaved: boolean;
  onReload: () => void;
  /** 今回の更新（この画面がまだ持っていない分）。null＝読めなかった —— それでも読み込み直す釦は出す */
  notes: readonly ReleaseNote[] | null;
  /**
   * 触る端末の下の札。消せない札が手機の画面を広く塞がないよう、一覧は「更新内容を見る（N 件）」を押して開く
   * （開いても先に {@link RELEASE_NOTES_FIRST_COMPACT} 件・高さは画面の半分まで）。
   */
  compact?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!show) return null;

  const { shown, hiddenCount } = splitNotes(notes ?? []);
  const hasList = shown.length > 0;
  const listVisible = hasList && (!compact || open);
  const sub = 'text-amber-800 dark:text-amber-300';

  return (
    <div
      className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm shadow-lg dark:border-amber-700/60 dark:bg-amber-950"
      data-testid="new-build-banner"
      role="status"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span className="font-bold text-amber-900 dark:text-amber-200">{t('build.newer.title')}</span>
        {hasList && !compact && (
          <span className={`ml-auto text-xs ${sub}`} data-testid="new-build-count">{t('build.newer.count', { count: shown.length })}</span>
        )}
        {hasList && compact && (
          <button
            type="button"
            onClick={() => setOpen(v => !v)}
            aria-expanded={open}
            data-testid="new-build-notes-toggle"
            className="ml-auto rounded text-xs font-bold text-amber-800 underline underline-offset-2 max-md:min-h-touch dark:text-amber-200"
          >
            {open ? t('build.newer.hideNotes') : t('build.newer.showNotes', { count: shown.length })} {open ? '▴' : '▾'}
          </button>
        )}
      </div>

      {notes == null && <p className={`mt-1.5 ${sub}`} data-testid="new-build-unreadable">{t('build.newer.unreadable')}</p>}
      {notes != null && !hasList && <p className={`mt-1.5 ${sub}`} data-testid="new-build-only-internal">{t('build.newer.onlyInternal')}</p>}
      {listVisible && (
        <div className={`mt-2 ${compact ? 'max-h-[50vh] overflow-y-auto' : ''}`}>
          <ReleaseNotesList notes={shown} first={compact ? RELEASE_NOTES_FIRST_COMPACT : RELEASE_NOTES_FIRST} tone="amber" />
          {hiddenCount > 0 && <p className={`mt-1.5 text-xs ${sub}`} data-testid="new-build-hidden">{t('build.newer.hidden', { count: hiddenCount })}</p>}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-dashed border-amber-300 pt-2 dark:border-amber-700/60">
        <span className={sub}>{hasUnsaved ? t('build.newer.unsavedHint') : t('build.newer.safeHint')}</span>
        <button
          type="button"
          onClick={onReload}
          data-testid="new-build-reload"
          className="ml-auto rounded-lg bg-amber-700 px-3 py-1 font-bold text-white hover:bg-amber-800 max-md:min-h-touch"
        >
          {t('build.newer.reload')}
        </button>
      </div>
    </div>
  );
}
