import { useEffect, useState } from 'react';
import AnchoredOverlay from '../common/AnchoredOverlay';
import { useI18n } from '../../i18n/useI18n';
import { slipCustomerApi, type SlipCustomerCorrectionPreview, type SlipCustomerCorrectionResult } from '../../api/slipCustomer';
import { getApiErrorMessage } from '../../api/client';
import { changedCorrectionFields, initialCorrectionRows, isBrokenOcrName, type CorrectionRow } from '../../utils/slipCustomerInline';

/**
 * 開単の「✎ 修正」の面板（大王 2026-10-27・D 草稿 FQuHo5zih33sREg6eHfPhN）。顧客名の入力の下に浮き、明細の上に重なる（何も押し下げない・111）。
 *
 * <p>左に証件の読み取り原文（只読・変えない＝裁定 10）、右に今の値を打ち直す欄。<b>勾選した欄だけ</b>主档へ書く（裁定 4）。
 * 旧値は変更履歴へ（後端 SLIP_CORRECTION）。本単・印刷・iPad・台帳は直した値を読む（裁定 13）。</p>
 */
export default function SlipCustomerCorrectionPanel({
  customerId, slipId, counterSessionId, signed, getAnchor, onClose, onSaved,
}: {
  customerId: number;
  slipId: number | null | undefined;
  counterSessionId: string | null | undefined;
  /** 客が署名済み（直すと iPad で署名し直し）。止めはしない */
  signed: boolean;
  getAnchor: () => HTMLElement | null;
  onClose: () => void;
  onSaved: (r: SlipCustomerCorrectionResult) => void;
}) {
  const { t } = useI18n();
  const [preview, setPreview] = useState<SlipCustomerCorrectionPreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rows, setRows] = useState<CorrectionRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    slipCustomerApi.getCorrection(customerId)
      .then(res => { if (!alive) return; setPreview(res.data); setRows(initialCorrectionRows(res.data)); })
      .catch(e => { if (alive) setLoadError(getApiErrorMessage(e, t('slipFix.loadFailed'))); });
    return () => { alive = false; };
  }, [customerId, t]);

  const changed = changedCorrectionFields(rows);
  const corporate = !!preview?.corporate;
  const setRow = (i: number, patch: Partial<CorrectionRow>) =>
    setRows(prev => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const save = async () => {
    if (!preview || changed.length === 0 || saving) return;
    setSaving(true);
    setSaveError(null);
    const value = (f: CorrectionRow['field']) => {
      const r = rows.find(x => x.field === f);
      return r && changed.includes(f) ? r.value.trim() : null;
    };
    try {
      const res = await slipCustomerApi.postCorrection(customerId, {
        slipId: slipId ?? null,
        counterSessionId: counterSessionId ?? null,
        expectedName: preview.name ?? null,
        expectedAddress: preview.address ?? null,
        expectedPhone: preview.phone ?? null,
        name: value('name'), address: value('address'), phone: value('phone'),
      });
      onSaved(res.data);
    } catch (e) {
      setSaveError(getApiErrorMessage(e, t('slipFix.saveFailed')));
      setSaving(false);
    }
  };

  const sourceOf = (field: CorrectionRow['field']): { text: string; broken: boolean; none: boolean } => {
    if (field === 'phone') return { text: t('slipFix.noPhoneOnDoc'), broken: false, none: true };
    if (!preview?.hasDocument) return { text: t('slipFix.noDocument'), broken: false, none: true };
    const v = field === 'name' ? preview.docName : preview.docAddress;
    if (!v) return { text: '—', broken: false, none: true };
    return { text: v, broken: field === 'name' && isBrokenOcrName(v), none: false };
  };
  const labelOf = (field: CorrectionRow['field']) =>
    t(field === 'name' ? (corporate ? 'slipFix.field.company' : 'slipFix.field.name')
      : field === 'address' ? (corporate ? 'slipFix.field.headOffice' : 'slipFix.field.address') : 'slipFix.field.phone');

  return (
    <AnchoredOverlay getAnchor={getAnchor} width={640} maxHeight={560} align="start" backdrop onDismiss={onClose}
      label={t('slipFix.title')}
      className="rounded-[14px] border border-line bg-surface-card px-4 py-3.5 shadow-[0_12px_32px_rgba(0,0,0,0.18)]">
      <div data-testid="slip-fix-panel">
        {signed && (
          <div className="mb-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-[13px] font-bold text-amber-800 dark:border-amber-500/60 dark:bg-amber-900/30 dark:text-amber-200"
            data-testid="slip-fix-signed">{t('slipFix.signedWarning')}</div>
        )}
        <div className="mb-2.5 flex items-baseline gap-3">
          <h3 className="text-base font-bold text-content">{t('slipFix.title')}</h3>
          <span className="text-xs text-content-secondary">{t('slipFix.subtitle')}</span>
        </div>
        {loadError ? (
          <p className="py-6 text-center text-sm font-bold text-red-700 dark:text-red-400" data-testid="slip-fix-load-error">{loadError}</p>
        ) : !preview ? (
          <p className="py-6 text-center text-sm text-content-tertiary">{t('slipFix.loading')}</p>
        ) : (
          <div className="grid grid-cols-[22px_72px_1fr_1.25fr] items-start gap-x-2.5 gap-y-2">
            <span />
            <span />
            <span className="text-[11px] font-bold text-content-tertiary">{t('slipFix.col.source')}</span>
            <span className="text-[11px] font-bold text-content-tertiary">{t('slipFix.col.edit')}</span>
            {rows.map((r, i) => {
              const src = sourceOf(r.field);
              const same = !src.none && r.value.trim() === src.text.trim();
              return (
                <div key={r.field} className="contents" data-testid={`slip-fix-row-${r.field}`}>
                  <input type="checkbox" checked={r.checked} aria-label={labelOf(r.field)}
                    data-testid={`slip-fix-check-${r.field}`}
                    onChange={e => setRow(i, { checked: e.target.checked })}
                    className="mt-3 h-4 w-4 accent-[#0071e3]" />
                  <span className="pt-2.5 text-sm font-bold text-content">{labelOf(r.field)}</span>
                  <div className={`min-h-[40px] break-all rounded-lg px-2.5 py-2 text-sm ${src.broken
                    ? 'bg-[#fff1f0] font-bold text-[#a1281e] dark:bg-red-900/30 dark:text-red-300'
                    : src.none ? 'bg-surface-alt text-content-tertiary' : 'bg-surface-alt text-content'}`}
                    data-testid={`slip-fix-source-${r.field}`} data-broken={src.broken || undefined}>{src.text}</div>
                  <div>
                    {/* eslint-disable-next-line no-restricted-syntax -- tel か text の 2 択で日付は来ない */}
                    <input type={r.field === 'phone' ? 'tel' : 'text'} value={r.value}
                      data-testid={`slip-fix-input-${r.field}`}
                      onChange={e => setRow(i, { value: e.target.value, checked: true })}
                      className={`h-10 w-full rounded-lg border px-2.5 text-sm text-content outline-none ${r.checked
                        ? 'border-[#0071e3] bg-surface-card ring-2 ring-[#0071e3]/25'
                        : 'border-line bg-surface-alt'}`} />
                    {/* 下の一行は常に枠を取っておく（裁定 111: 打ったら下の行が押し下がる、を起こさない） */}
                    {r.checked && r.value.trim() !== r.current ? (
                      <span className="mt-0.5 block h-4 truncate text-[11px] leading-4 text-content-secondary" data-testid={`slip-fix-old-${r.field}`}>
                        {t('slipFix.oldToHistory', { old: r.current || '—' })}
                      </span>
                    ) : (
                      <span className="mt-0.5 block h-4 truncate text-[11px] leading-4 text-content-tertiary">
                        {same && !r.checked ? t('slipFix.same') : ''}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className="mt-3 flex items-center gap-3 border-t border-line pt-3">
          <span className="min-w-0 flex-1 text-xs text-content-secondary">{saveError
            ? <b className="text-red-700 dark:text-red-400" data-testid="slip-fix-save-error">{saveError}</b>
            : t('slipFix.footer')}</span>
          <button type="button" onClick={onClose} data-testid="slip-fix-cancel"
            className="h-10 rounded-lg border border-line bg-surface-card px-4 text-sm font-bold text-content hover:bg-surface-hover">
            {t('slipFix.cancel')}
          </button>
          <button type="button" onClick={() => void save()} disabled={changed.length === 0 || saving} data-testid="slip-fix-save"
            className="h-10 rounded-lg bg-[#0071e3] px-4 text-sm font-bold text-white hover:bg-[#0062c4] disabled:cursor-not-allowed disabled:opacity-40">
            {t('slipFix.save', { n: changed.length })}
          </button>
        </div>
      </div>
    </AnchoredOverlay>
  );
}
