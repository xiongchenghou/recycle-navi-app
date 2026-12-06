import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/useI18n';
import type { RegistrationFace } from '../lib/invoiceRegistration';
import { showsRegistrationNumber, verdictOf, verdictTone } from '../lib/verdict';

/**
 * 登録状況の札。
 *
 * <ul>
 *   <li>🔴 T 番号は {@code registered} のときにだけ描く（{@link showsRegistrationNumber}）。
 *       法人番号 API の registrationNumber は推定であって、登録済みの意味ではない</li>
 *   <li>「登録なし」は<b>正しい答え</b>。灰色で、完全な一文で言い切る。赤は使わない</li>
 *   <li>「不明」は「なし」と言わない（通信できなかっただけ）</li>
 * </ul>
 */
export interface VerdictBadgeProps {
  face: RegistrationFace;
  /** "T"+13桁（登録が確認できたときだけ画面に出る） */
  registrationNumber: string;
}

const TONE_CLASS: Record<ReturnType<typeof verdictTone>, string> = {
  ok: 'bg-ok-soft text-ok border-ok/30',
  none: 'bg-none-soft text-none border-transparent',
  warn: 'bg-warn-soft text-warn border-transparent',
  neutral: 'bg-surface-alt text-content-secondary border-line',
};

export default function VerdictBadge({ face, registrationNumber }: VerdictBadgeProps) {
  const { t } = useI18n();
  const verdict = verdictOf(face);
  const tone = verdictTone(verdict);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(id);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard?.writeText(registrationNumber);
      setCopied(true);
    } catch {
      // クリップボードが使えない環境（古い iPad 等）。番号は select-all で手で写せる
    }
  };

  return (
    <div className={`rounded-xl border px-4 py-3 space-y-1 ${TONE_CLASS[tone]}`} data-tone={tone} data-verdict={verdict}>
      {verdict === 'registered' && (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-bold">{t('verdict.registered')}</span>
            <span className="font-mono text-xl md:text-2xl tracking-[0.06em] select-all">
              {showsRegistrationNumber(verdict) ? registrationNumber : null}
            </span>
            <button
              type="button"
              onClick={copy}
              className="max-md:min-h-touch px-3 py-1 rounded-lg border border-current text-sm font-bold"
            >
              {copied ? t('common.copied') : t('common.copy')}
            </button>
          </div>
          <div className="text-sm">
            {/* 名前が食い違うときは下の警告が登記名を名指しするので、ここでは繰り返さない */}
            {face.ntaName && !face.nameMismatch ? <span>{face.ntaName}</span> : null}
            {face.ntaName && !face.nameMismatch && face.date ? <span> · </span> : null}
            {face.date ? <span>{t('verdict.registeredSince', { date: face.date })}</span> : null}
          </div>
        </>
      )}

      {verdict === 'notRegistered' && (
        <>
          <p className="font-bold">{t('verdict.notRegistered')}</p>
          <p className="text-sm">{t('verdict.notRegistered.desc')}</p>
        </>
      )}

      {(verdict === 'expired' || verdict === 'disposed') && (
        <>
          <p className="font-bold">
            <span>{t(verdict === 'expired' ? 'verdict.expired' : 'verdict.disposed')}</span>
            {face.date ? <span>（{face.date}）</span> : null}
          </p>
          <p className="text-sm">{t('verdict.was')}</p>
        </>
      )}

      {verdict === 'unknown' && (
        <>
          <p className="font-bold">{t('verdict.unknown')}</p>
          <p className="text-sm">{t('verdict.unknown.desc')}</p>
        </>
      )}

      {face.nameMismatch && face.ntaName ? (
        <p className="text-sm font-bold text-warn bg-warn-soft rounded-lg px-3 py-2">
          {t('verdict.nameMismatch', { ntaName: face.ntaName })}
        </p>
      ) : null}
    </div>
  );
}
