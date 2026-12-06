import { useState } from 'react';
import { Button, Modal } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import type { Customer } from '../../types';
import { candidateSummary, candidateTrade } from '../../utils/registrationDuplicate';

/** 候補の上限（後端 `REGISTRATION_LOOKUP_MAX`）。これに達したら「20 社以上」と言う */
const LOOKUP_CAP = 20;

/**
 * 🔴 新しい会社を作る前の「同じ登録番号の会社があります」（BOARD #98 ⑤・大王 2026-09-26「同じ登録番号の Cools が 11 条」）。
 * 画面は D の草稿（大王 2026-10-06「两条都要，按推荐做」）に従う。
 *
 * <p>探すだけで、決めるのは操作員 —— 候補は<b>全部</b>並べ（先頭を自動で選ばない・1 件でも出す）。出口は 3 つ:
 * 「この会社を使う」／「戻る」／「それでも新しい会社として登録…」。<b>最後は弱い文字リンク＋二次確認</b>
 * （一点で重複会社を作らせない・琥珀＝警告であって赤＝削除ではない）。自動合併・削除・差し替えはしない。</p>
 *
 * <p>主ボタンは一画面に多くても 1 つ: 候補が 1 社ならその「使う」が実心、2 社以上は全部描線＋件数の知らせ。</p>
 *
 * <p>同じ登録番号＝同じ会社であって<b>同じ車号ではない</b>。候補の車牌は客ごとにそのまま見せ、
 * 使うときは通常の選択と同じ口径（`selectCustomer(c)`）: 今回の車号が空か候補の車号と同じなら車牌詳細を入れ、違えば入れない
 * （currentVisitVehicle・大王 2026-10-08）。</p>
 */
export default function RegistrationDuplicateDialog({ registration, enteredName, candidates, onUse, onCreateNew, onBack }: {
  registration: string;
  /** 今回開単で入力した会社名（候補と見比べるための対照） */
  enteredName?: string;
  candidates: Customer[];
  onUse: (customer: Customer) => void;
  onCreateNew: () => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const many = candidates.length >= 2;
  const count = candidates.length;
  const capped = count >= LOOKUP_CAP;

  if (confirming) {
    return (
      <Modal title={t('slip.registrationDuplicate.confirmTitle')} onClose={() => setConfirming(false)} maxWidth="max-w-md"
             ariaLabel={t('slip.registrationDuplicate.confirmTitle')}>
        <div className="space-y-3 px-4 py-4 sm:px-6" data-testid="registration-duplicate-confirm">
          <p className="text-sm leading-6 text-content-secondary">
            {t(capped ? 'slip.registrationDuplicate.confirmBodyCapped' : 'slip.registrationDuplicate.confirmBody',
              { registration, count, next: count + 1 })}
          </p>
          <p className="accent-amber-bg accent-amber accent-amber-border rounded-lg border px-3 py-2 text-[13px]">
            {t('slip.registrationDuplicate.confirmHint')}
          </p>
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button variant="secondary" size="md" onClick={onCreateNew} data-testid="registration-duplicate-confirm-create"
                    className="min-h-[44px] w-full border-amber-600 text-amber-700 dark:border-amber-400 dark:text-amber-300 sm:w-auto">
              {t('slip.registrationDuplicate.confirmCreate')}
            </Button>
            <Button variant="primary" size="md" onClick={() => setConfirming(false)} data-testid="registration-duplicate-confirm-back"
                    className="min-h-[44px] w-full sm:w-auto">
              {t('slip.registrationDuplicate.confirmBack')}
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={t('slip.registrationDuplicate.title')} onClose={onBack} maxWidth="max-w-lg" ariaLabel={t('slip.registrationDuplicate.title')}>
      <div className="space-y-3 px-4 py-4 sm:px-6" data-testid="registration-duplicate">
        <p className="text-sm leading-6 text-content-secondary">
          {t('slip.registrationDuplicate.lead', { registration })}
        </p>
        {enteredName?.trim() && (
          <p className="rounded-lg bg-surface-alt px-3 py-2 text-[13px] text-content-secondary" data-testid="registration-duplicate-entered">
            {t('slip.registrationDuplicate.entered', { name: enteredName.trim() })}
          </p>
        )}
        {many && (
          <p className="accent-amber text-[13px] font-bold" data-testid="registration-duplicate-many">
            {t(capped ? 'slip.registrationDuplicate.manyCapped' : 'slip.registrationDuplicate.many', { count })}
          </p>
        )}
        <ul className="space-y-2" data-testid="registration-duplicate-list">
          {candidates.map((c) => {
            const s = candidateSummary(c);
            const trade = candidateTrade(c);
            return (
              <li key={c.id} className="flex flex-col gap-2 rounded-lg border border-line px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3"
                  data-testid="registration-duplicate-candidate">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-content">{s.name}</span>
                  <span className="block truncate text-xs text-content-secondary">{s.address || t('slip.registrationDuplicate.noAddress')}</span>
                  <span className="block truncate text-xs text-content-tertiary">{s.plate || t('slip.registrationDuplicate.noPlate')}</span>
                  <span className="block text-xs text-content-tertiary">
                    {trade.date
                      ? t('slip.registrationDuplicate.lastVisit', { date: trade.date, count: trade.count })
                      : trade.count > 0
                        ? t('slip.registrationDuplicate.countOnly', { count: trade.count })
                        : t('slip.registrationDuplicate.noTrade')}
                  </span>
                </span>
                <Button
                  variant={many ? 'secondary' : 'primary'}
                  onClick={() => onUse(c)}
                  data-testid="registration-duplicate-use"
                  className={`min-h-[44px] w-full sm:w-auto ${many ? 'border-[1.5px] border-blue-600 text-blue-700 dark:border-blue-300 dark:text-blue-300' : ''}`}
                >
                  {t('slip.registrationDuplicate.use')}
                </Button>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-content-tertiary">{t('slip.registrationDuplicate.plateNote')}</p>
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:items-center sm:justify-between">
          <button type="button" onClick={() => setConfirming(true)} data-testid="registration-duplicate-create-new"
                  className="min-h-[44px] px-1 text-left text-sm font-medium text-content-secondary underline underline-offset-4 hover:text-content sm:min-h-0">
            {t('slip.registrationDuplicate.createNew')}
          </button>
          <Button variant="secondary" onClick={onBack} data-testid="registration-duplicate-back" className="min-h-[44px] w-full sm:w-auto">
            {t('slip.registrationDuplicate.back')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
