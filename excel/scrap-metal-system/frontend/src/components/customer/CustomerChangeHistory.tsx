import { useCallback, useEffect, useRef, useState } from 'react';
import { customerChangeHistoryApi, type ChangeHistoryEntry } from '../../api/idDocumentFill';
import { Button, Skeleton } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';

const KNOWN_SOURCES = new Set(['DUP_WORKBENCH', 'ID_FILL', 'COUNTER_CONTACT', 'SLIP_ENTRY', 'OCR_COMPANY', 'OCR_COMPANY_STAFF', 'SLIP_CORRECTION',
  'ID_FILL_AUTO', 'ID_FILL_SKIPPED', 'ID_FILL_KEPT']);

const KNOWN_FIELDS = new Set([
  'name', 'nameKana', 'phone', 'address', 'postalCode', 'occupation', 'birthDate', 'invoiceRegistration',
  'invoiceRegistrationStatus', 'invoiceRegistrationVerifiedAt', 'idDocumentType', 'idDocumentNo', 'plateRegion', 'plateClass', 'plateKana',
  'customerKind', 'autofillHeld',
]);

/** 種別は値が記号（CORPORATE 等）なので、主档と同じ言葉で出す */
const KIND_VALUES = new Set(['CORPORATE', 'SOLE_PROPRIETOR', 'INDIVIDUAL']);

function fmtTime(s: string | null, locale: string): string {
  if (!s) return '—';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString(locale, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/**
 * 顧客情報の変更履歴（読み取り専用）。旧値を「いつ・誰が・どの項目を・旧→新」で見る。
 * 氏名・住所・電話などの個人情報を含むので、親（顧客詳細）が ADMIN・OPERATOR にだけ出す。
 */
export default function CustomerChangeHistory({ customerId }: { customerId: number }) {
  const { t, locale } = useI18n();
  const [rows, setRows] = useState<ChangeHistoryEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setFailed(false);
    setRows(null);
    try {
      const res = await customerChangeHistoryApi.list(customerId);
      if (my === seq.current) setRows(res.data);
    } catch {
      if (my === seq.current) setFailed(true);
    }
  }, [customerId]);
  useEffect(() => { void load(); }, [load]);

  const shownValue = (field: string, v: string | null) =>
    field === 'customerKind' && v && KIND_VALUES.has(v) ? t(`customerKind.${v}` as TranslationKey) : v;

  if (failed) {
    return (
      <div role="alert" className="text-sm" data-testid="chg-error">
        {t('chg.loadFailed')} <Button variant="secondary" size="sm" className="ml-2" onClick={() => void load()}>{t('chg.reload')}</Button>
      </div>
    );
  }
  if (rows === null) return <Skeleton className="h-16" />;
  if (rows.length === 0) return <p className="system-note text-content-secondary" data-testid="chg-empty">{t('chg.empty')}</p>;
  return (
    <div className="overflow-x-auto" data-testid="chg-list">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-content-tertiary border-b border-line">
            <th className="py-1.5 pr-3">{t('chg.col.time')}</th>
            <th className="py-1.5 pr-3">{t('chg.col.operator')}</th>
            <th className="py-1.5 pr-3">{t('chg.col.field')}</th>
            <th className="py-1.5 pr-3">{t('chg.col.from')}</th>
            <th className="py-1.5 pr-3">{t('chg.col.to')}</th>
            <th className="py-1.5">{t('chg.col.source')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-line align-top" data-testid="chg-row">
              <td className="py-1.5 pr-3 whitespace-nowrap">{fmtTime(r.createdAt, locale)}</td>
              <td className="py-1.5 pr-3">{r.operatorName || '—'}</td>
              <td className="py-1.5 pr-3 font-bold">{KNOWN_FIELDS.has(r.field) ? t(`chg.field.${r.field}` as TranslationKey) : r.field}</td>
              <td className="py-1.5 pr-3 text-content-secondary break-all">{shownValue(r.field, r.from) || t('chg.blank')}</td>
              <td className="py-1.5 pr-3 break-all">{shownValue(r.field, r.to) || t('chg.blank')}</td>
              <td className="py-1.5 text-content-tertiary">{r.source ? (KNOWN_SOURCES.has(r.source) ? t(`chg.source.${r.source}` as TranslationKey) : r.source) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
