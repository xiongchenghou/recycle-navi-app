import { useI18n } from '../../i18n/useI18n';
import type { CounterDoneView } from '../../utils/counterDone';

/**
 * 完了の面（/evolve OCR 受付 v2 G4）。8 秒で待機へ戻る（裁定 25-3・時間は呼ぶ側）。
 *
 * <p>緑の円を描いてから ✓ を引く（計 約 0.9 秒・`.counter-done-ring` / `.counter-done-tick`）。
 * 「動きを減らす」設定では描き終わった姿だけを出す。名前・金額は出さない。声の台本は増やさない。</p>
 */
export function CounterDoneFace({ view }: { view: CounterDoneView }) {
  const { t } = useI18n();
  return (
    <section data-testid="counter-done"
      className="counter-face-in mx-auto flex w-full max-w-3xl flex-col items-center rounded-[20px] border border-slate-200 bg-white p-6 text-center shadow-sm md:p-10">
      <svg viewBox="0 0 96 96" className="h-24 w-24" aria-hidden>
        <circle className="counter-done-ring" cx="48" cy="48" r="44" fill="none" stroke="#16a34a" strokeWidth="6"
          pathLength={1} strokeDasharray="1" strokeLinecap="round" />
        <path className="counter-done-tick" d="M28 50 L42 64 L68 34" fill="none" stroke="#16a34a" strokeWidth="7"
          pathLength={1} strokeDasharray="1" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <p className="mt-5 text-4xl font-bold leading-tight text-slate-900">{t('counterTablet.done.title')}</p>
      <div className="mt-6 flex w-full justify-center gap-4">
        {view.cards.map(card => (
          <p key={card} data-testid={`counter-done-card-${card}`}
            className="flex-1 basis-0 rounded-[20px] bg-slate-100 px-4 py-4 text-2xl font-semibold text-slate-700">
            {t(`counterTablet.done.card.${card}`)}
          </p>
        ))}
      </div>
      {view.nextTimeHint && (
        <p data-testid="counter-done-next-time" className="mt-5 text-xl font-semibold text-[#0071e3]">
          {t('counterTablet.done.nextTime')}
        </p>
      )}
    </section>
  );
}
