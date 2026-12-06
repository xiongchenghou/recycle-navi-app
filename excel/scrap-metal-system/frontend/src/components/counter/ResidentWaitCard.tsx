import { useI18n } from '../../i18n/useI18n';
import type { ResidentWaitCard as Card } from '../../utils/counterResidentWait';

/**
 * PC 右上の「iPad がまだ前のお客様のままです（記入待ち）」札（裁定 181 ②）。
 * 勝手に跳ばない・焦点を奪わない。PC が印刷する／iPad を閉じると後端が載せなくなって消える（× は置かない —— 閉じ忘れの知らせを閉じ忘れさせない）。
 * 「待機へ戻す」は札を隠すのではなく本当に iPad を閉じる。タブが無い PC でも必ず出す（2026-11-07 出口の無い札で次の客を渡せなかった）。
 * 判断は `utils/counterResidentWait.ts`。
 */
export default function ResidentWaitCard({ card, onOpen, onClose, closing }: { card: Card; onOpen: () => void; onClose: () => void; closing: boolean }) {
  const { t } = useI18n();
  return (
    <div className="rounded-xl border-2 border-amber-500 bg-surface-card p-3 shadow-lg dark:border-amber-400"
      data-testid="pc-resident-wait-card" data-session-id={card.sessionId}>
      <p className="flex items-start gap-2 font-bold text-content">
        <span aria-hidden="true" className="grid h-6 w-6 flex-none place-items-center rounded-full bg-amber-500 text-sm text-white">!</span>
        <span className="min-w-0 break-words">{t('counterResidentWait.title')}</span>
      </p>
      <p className="mt-1 text-sm text-content-secondary">
        {t('counterResidentWait.body', { no: card.plateNo ?? '—', min: card.minutes })}
      </p>
      {!card.tabKey && <p className="mt-1 text-xs text-content-tertiary">{t('counterResidentWait.elsewhere')}</p>}
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={closing} data-testid="pc-resident-wait-close"
          className={`rounded-lg px-3 py-1.5 text-sm font-bold disabled:opacity-60 max-md:min-h-touch ${card.tabKey
            ? 'border border-line bg-surface-card text-content hover:bg-surface-hover'
            : 'bg-blue-600 text-white hover:bg-blue-700'}`}>
          {t('counterResidentWait.close')}
        </button>
        {card.tabKey && (
          <button type="button" onClick={onOpen} data-testid="pc-resident-wait-open"
            className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-blue-700 max-md:min-h-touch">
            {t('counterResidentWait.open')}
          </button>
        )}
      </div>
    </div>
  );
}
