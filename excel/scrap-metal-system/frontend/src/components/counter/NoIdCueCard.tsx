import { useI18n } from '../../i18n/useI18n';
import { noIdCueChoices, type NoIdCueAction, type NoIdCueCard as Card } from '../../utils/counterNoIdCue';
import { useIpadKeyLabel } from '../../hooks/useIpadKeyLabel';

/**
 * 「証明書がないお客様です」の札 1 枚（大王 2026-10-17 草稿 v2）。署名到着の札と同じ列に積む。
 *
 * <p>🔴 勝手に消えない・焦点を奪わない・勝手に跳ばない。道を選ぶか「あとで」を押したときだけ下ろす。
 * 並び・おすすめ・写しの有無は `noIdCueChoices` が決める。ここは並べて押させるだけ。</p>
 */
export default function NoIdCueCard({ card, soundLocked, onChoose, onJump, onLater }: {
  card: Card;
  soundLocked: boolean;
  onChoose: (action: NoIdCueAction) => void;
  onJump: () => void;
  onLater: () => void;
}) {
  const { t } = useI18n();
  const ipadKey = useIpadKeyLabel();
  const who = !card.plateNo ? t('noIdCue.whoNoPlate')
    : card.customerName ? t('noIdCue.who', { plate: card.plateNo, name: card.customerName })
      : t('noIdCue.whoNoName', { plate: card.plateNo });
  const time = card.requestedAt?.slice(11, 16) ?? '';
  return (
    <div
      className="rounded-xl border-2 border-blue-600 bg-surface-card dark:border-blue-400 p-3 shadow-lg"
      data-testid="no-id-cue-card"
      data-session-id={card.sessionId}
    >
      <p className="flex items-center gap-2 font-bold text-content">
        <span aria-hidden="true" className="grid h-6 w-6 flex-none place-items-center rounded-full bg-blue-600 text-sm text-white">!</span>
        <span className="min-w-0 break-words">{t('noIdCue.title')}</span>
        {time && <span className="ml-auto text-xs font-normal text-content-tertiary">{time}</span>}
      </p>
      <p className="mt-1 text-sm text-content-secondary" data-testid="no-id-cue-who">{who}</p>
      {soundLocked && <p className="mt-1 text-xs text-content-tertiary">{t('ipadJump.card.soundLocked')}</p>}
      <div className="mt-2 flex flex-col gap-1.5">
        {noIdCueChoices(card).map((c) => (
          <button
            key={c.action}
            type="button"
            data-testid={c.testId}
            data-recommended={c.recommended ? 'true' : undefined}
            onClick={() => onChoose(c.action)}
            className={`flex items-start gap-2 rounded-lg px-2.5 py-2 text-left max-md:min-h-touch ${c.recommended
              ? 'border-2 border-blue-600 bg-blue-50 dark:border-blue-400 dark:bg-blue-950/40'
              : 'border border-line hover:bg-surface-hover'}`}
          >
            <span className="min-w-0">
              <span className="block text-sm font-bold text-content">{t(c.labelKey)}</span>
              <span className="block text-xs text-content-secondary">{t(c.descKey)}</span>
            </span>
            {c.recommended && (
              <span className="ml-auto self-center whitespace-nowrap rounded-full bg-blue-600 px-2 py-0.5 text-[11px] font-bold text-white">
                {t('noIdCue.recommended')}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-content-secondary">
        <button type="button" onClick={onJump} data-testid="no-id-cue-jump"
          className="flex items-center gap-1 rounded-lg px-1.5 py-1 hover:bg-surface-hover max-md:min-h-touch">
          {ipadKey && <kbd className="rounded border border-line px-1 text-[11px] text-content">{ipadKey}</kbd>}
          {t('noIdCue.jump')}
        </button>
        <button type="button" onClick={onLater} data-testid="no-id-cue-later"
          className="ml-auto rounded-lg border border-line px-2.5 py-1 text-content hover:bg-surface-hover max-md:min-h-touch">
          {t('ipadJump.card.later')}
        </button>
      </div>
      <p className="mt-2 border-t border-line pt-2 text-xs text-content-secondary" data-testid="no-id-cue-ledger">
        {t(card.storedCopy ? 'noIdCue.ledgerCopy' : 'noIdCue.ledgerNone')}
      </p>
    </div>
  );
}
