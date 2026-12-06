import { useState } from 'react';
import type { CorporationHit, RegistrationStatus } from '../api/lookup';
import { useI18n } from '../i18n/useI18n';
import { copyText } from '../lib/clipboard';
import { registrationStatusFace } from '../lib/invoiceRegistration';
import { showsRegistrationNumber, verdictOf, verdictTone } from '../lib/verdict';

/**
 * 法人名検索の候補。<b>所在地が主役</b>（大王 2026-09-03:「同じ名前の会社も多いので、最後は客に住所を聞いて確定する」）。
 *
 * <p>🔴 大王の裁定 2026-09-16 —— <b>押す前から全部に登録状況の札を付ける</b>。
 * 登録状況は 10 件まとめて 1 回で聞けるので、4 社なら 4 回押させる必要はない。
 * 番号はカードの上でそのままコピーできる（Excel への往復を消す）。</p>
 *
 * <p>🔴 <b>T 番号は「登録あり」のときだけ</b>描く。{@code registrationNumber} は「T＋法人番号」の推定でしかなく、
 * 確かめる前に見せると、そのまま請求書へ写される。</p>
 */
export interface CandidateListProps {
  hits: CorporationHit[];
  /** 問い合わせ済みの番号 → 結果。まだ聞いていない番号はここに無い */
  statuses: ReadonlyMap<string, RegistrationStatus>;
  /** 問い合わせ済み（結果が「未登録」でもここには入る） */
  checked: ReadonlySet<string>;
  /** いま問い合わせ中 */
  checking: boolean;
  onCheck: (numbers: string[]) => void;
}

export function formatAddress(hit: CorporationHit): string {
  return [hit.prefectureName, hit.cityName, hit.streetNumber].filter((s): s is string => !!s).join('');
}

const TONE: Record<string, string> = {
  ok: 'bg-ok-soft text-ok border-ok-line',
  none: 'bg-surface-alt text-content-secondary border-line-strong',
  warn: 'bg-warn-soft text-warn border-warn-line',
  neutral: 'bg-surface-alt text-content-secondary border-line',
};

export default function CandidateList({ hits, statuses, checked, checking, onCheck }: CandidateListProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState('');

  const copy = (value: string) => {
    void copyText(value).then((ok) => {
      if (!ok) return;
      setCopied(value);
      window.setTimeout(() => setCopied((c) => (c === value ? '' : c)), 1600);
    });
  };

  const copyButton = (value: string) => (
    <button
      type="button"
      onClick={() => copy(value)}
      className="max-md:min-h-touch shrink-0 rounded-lg border border-accent-line bg-accent-soft px-2.5 py-1 text-xs font-bold text-accent"
    >
      {copied === value ? t('result.copied') : t('result.copy')}
    </button>
  );

  return (
    <ul className="space-y-2" data-testid="candidate-list">
      {hits.map((hit) => {
        const known = checked.has(hit.registrationNumber);
        const verdict = known ? verdictOf(registrationStatusFace(statuses.get(hit.registrationNumber), hit.name)) : null;
        const face = known ? registrationStatusFace(statuses.get(hit.registrationNumber), hit.name) : null;
        return (
          <li key={hit.corporateNumber} className="rounded-xl border border-line bg-surface-card px-4 py-3 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-content">{hit.name}</span>
                  {hit.closed ? (
                    <span className="text-xs px-1.5 py-0.5 rounded bg-warn-soft text-warn">{t('result.closed')}</span>
                  ) : null}
                </div>
                <div className="text-sm text-content-secondary">{formatAddress(hit)}</div>
              </div>
              {verdict ? (
                <span className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-bold ${TONE[verdictTone(verdict)]}`}>
                  {t(`verdict.short.${verdict}`)}
                  {face && (face.registered === 'expired' || face.registered === 'disposed') && face.date
                    ? `（${face.date}）`
                    : ''}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onCheck([hit.registrationNumber])}
                  disabled={checking}
                  className="max-md:min-h-touch shrink-0 rounded-lg border border-line-strong px-2.5 py-1 text-xs font-bold text-content disabled:opacity-60"
                >
                  {checking ? t('result.checkingOne') : t('result.check')}
                </button>
              )}
            </div>

            <div className="space-y-1.5 border-t border-dashed border-line pt-2">
              {verdict && showsRegistrationNumber(verdict) ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-xs text-content-muted">{t('result.registrationNumber')}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-base font-bold text-ok">{hit.registrationNumber}</span>
                  {copyButton(hit.registrationNumber)}
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <span className="shrink-0 text-xs text-content-muted">{t('result.corporateNumber')}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-base text-content">{hit.corporateNumber}</span>
                {copyButton(hit.corporateNumber)}
              </div>
              {verdict === 'notRegistered' ? (
                <p className="text-xs text-content-secondary">{t('result.noInvoice')}</p>
              ) : null}
              {face?.nameMismatch && face.ntaName ? (
                <p className="text-xs text-warn">{t('verdict.nameMismatch', { ntaName: face.ntaName })}</p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
