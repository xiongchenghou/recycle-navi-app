import { Button, Modal } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import type { Customer } from '../../types';
import { candidateSummary, candidateTrade } from '../../utils/registrationDuplicate';
import { sameNameTags } from '../../utils/sameNameCheck';

/**
 * 🔴 開単の保存時の「同じお名前のお客様がいます」（裁定 227〔仮番〕・D 草稿 MQAsajdHNMLUEojvup61BF）。
 *
 * <p>出口は 3 つで全部 1 押し: 行＝この客（整行が押せる）／「新しいお客様として登録」／戻る（Esc・×・遮罩も同じ）。
 * 自動で選ばない。焦点は Modal が窓そのものに置くので、保存の連打の Enter で誤って選ばない。
 * 中身は開いたら変わらない（裁定 111）。悬停は底色だけ。</p>
 */
export default function SameNameConfirmDialog({ enteredName, plateNo, candidates, onUse, onCreateNew, onBack }: {
  enteredName: string;
  plateNo: string;
  candidates: Customer[];
  onUse: (customer: Customer) => void;
  onCreateNew: () => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const many = candidates.length >= 2;
  const name = enteredName.trim();

  return (
    <Modal title={t('slip.sameName.title')} onClose={onBack} maxWidth="max-w-lg" ariaLabel={t('slip.sameName.title')}>
      <div className="space-y-2.5 px-4 py-4 sm:px-6" data-testid="same-name">
        <p className="text-sm leading-6 text-content-secondary">
          {many ? t('slip.sameName.leadMany', { name, count: candidates.length }) : t('slip.sameName.leadOne', { name })}
        </p>
        <p className="rounded-lg bg-surface-alt px-3 py-2 text-[13px] text-content-secondary" data-testid="same-name-entered">
          {t('slip.sameName.entered', { name, plate: plateNo })}
        </p>
        <ul className="max-h-[324px] space-y-2 overflow-y-auto" data-testid="same-name-list">
          {candidates.map((c) => {
            const s = candidateSummary(c);
            const trade = candidateTrade(c);
            return (
              <li key={c.id}>
                <button type="button" onClick={() => onUse(c)} data-testid="same-name-candidate"
                        className="flex min-h-[88px] w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line bg-surface px-3 py-2.5 text-left transition-colors hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
                  <span className="min-w-[220px] flex-1">
                    <span className="block break-words text-[15px] font-bold text-content">
                      {s.name}
                      {sameNameTags(c).map((tag) => (
                        <span key={tag} data-testid={`same-name-tag-${tag}`}
                              className="ml-1.5 inline-block whitespace-nowrap rounded bg-surface-alt px-1.5 align-middle text-[11.5px] font-bold text-content">
                          {t(`slip.sameName.tag.${tag}`)}
                        </span>
                      ))}
                    </span>
                    <span className="block text-[13px] tabular-nums text-content">
                      {(s.plate || t('slip.registrationDuplicate.noPlate'))} · {trade.date
                        ? t('slip.registrationDuplicate.lastVisit', { date: trade.date, count: trade.count })
                        : trade.count > 0
                          ? t('slip.registrationDuplicate.countOnly', { count: trade.count })
                          : t('slip.registrationDuplicate.noTrade')}
                    </span>
                    <span className="block break-words text-xs text-content-tertiary">{s.address || t('slip.registrationDuplicate.noAddress')}</span>
                  </span>
                  <span className={`inline-flex min-h-[44px] flex-none items-center rounded-lg px-3.5 text-sm font-semibold ${many
                    ? 'border-[1.5px] border-blue-600 text-blue-700 dark:border-blue-300 dark:text-blue-300'
                    : 'bg-blue-600 text-white'}`}>
                    {t('slip.sameName.use')}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-content-tertiary">{t('slip.sameName.plateNote')}</p>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button type="button" onClick={onBack} data-testid="same-name-back"
                  className="min-h-[44px] px-1 text-sm text-content-secondary underline underline-offset-4 hover:text-content">
            {t('slip.sameName.back')}
          </button>
          <Button variant="secondary" onClick={onCreateNew} data-testid="same-name-create-new" className="min-h-[44px]">
            {t('slip.sameName.createNew')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
