import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import Modal from './ui/Modal';
import Segmented from './ui/Segmented';
import { useI18n } from '../i18n/useI18n';
import { getApiErrorMessage } from '../api/client';
import { slipApi, type AfterChangeMethod, type SlipAfterChangePreview } from '../api/slips';
import { useAuthStore } from '../stores/useAuthStore';
import {
  AFTER_CHANGE_METHODS, EFFECT_AREA_KEY, METHOD_LABEL_KEY, methodChoosable, paymentBlock, paymentEffects,
  typeBlock, typeEffects, type AfterChangeBlock, type AfterChangeMode,
} from '../utils/slipAfterChange';

interface Props {
  slipId: number;
  mode: AfterChangeMode;
  onClose: () => void;
  /** 直した後（一覧・出納帳を読み直す） */
  onDone: () => void;
}

const yen = (n: number) => `${n < 0 ? '−' : ''}¥${Math.abs(Math.round(n)).toLocaleString('ja-JP')}`;

/**
 * 事後の訂正（裁定 266・大王 2026-11-11 草稿 4DVrZbWucmpP1a7cGBmm63）: 支払方法／仕入・販売を伝票の日のまま直す。
 * 「直すと」の枠は 4 行の固定の高さ —— 選び直しても窓の大きさも釦の位置も動かない（裁定 111）。
 * 止める理由・動くものの判断は utils/slipAfterChange と後端。ここは並べるだけ。
 */
export default function SlipAfterChangeDialog({ slipId, mode, onClose, onDone }: Props) {
  const { t } = useI18n();
  const role = useAuthStore((s) => s.role);
  const [preview, setPreview] = useState<SlipAfterChangePreview | null>(null);
  const [target, setTarget] = useState<AfterChangeMethod | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    slipApi.getAfterChangePreview(slipId)
      .then(res => {
        if (!alive) return;
        setPreview(res.data);
        const now = res.data.paymentMethod as AfterChangeMethod;
        setTarget(AFTER_CHANGE_METHODS.includes(now) ? now : 'CASH');
      })
      .catch(err => { toast.error(getApiErrorMessage(err, t('afterChange.loadFailed'))); onClose(); });
    return () => { alive = false; };
  }, [slipId, t, onClose]);

  const methodLabel = (m: string) => (METHOD_LABEL_KEY[m] ? t(METHOD_LABEL_KEY[m]) : m);
  const typeLabel = (s: string) => t(s === 'SALE' ? 'afterChange.type.SALE' : 'afterChange.type.PURCHASE');

  const title = !preview ? t('afterChange.titleLoading')
    : t(mode === 'payment' ? 'afterChange.title.payment' : 'afterChange.title.type', { slipNo: preview.slipNo });

  const block: AfterChangeBlock | null = preview ? (mode === 'payment' ? paymentBlock(preview) : typeBlock(preview)) : null;
  const same = mode === 'payment' && preview != null && target === preview.paymentMethod;
  const effects = !preview || !target ? []
    : mode === 'payment' ? paymentEffects(preview, target, yen) : typeEffects(preview, yen);
  const otherType = preview?.slipType === 'SALE' ? 'PURCHASE' : 'SALE';

  const submit = async () => {
    if (!preview || busy || block || same || (mode === 'payment' && !target)) return;
    setBusy(true);
    try {
      const res = mode === 'payment'
        ? await slipApi.changePaymentMethod(slipId, target!, preview.version)
        : await slipApi.changeSlipTypeAfter(slipId, otherType, preview.version);
      const value = mode === 'payment' ? methodLabel(target!) : typeLabel(otherType);
      toast.success(t(mode === 'payment' ? 'afterChange.done.payment' : 'afterChange.done.type', { slipNo: preview.slipNo, value }));
      if (res.data?.payableWarning) toast.warning(res.data.payableWarning, { duration: 15000 });
      if (res.data?.saleRecordMessage) toast.warning(res.data.saleRecordMessage, { duration: 15000 });
      onDone();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('afterChange.saveFailed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={title} ariaLabel={title} maxWidth="max-w-lg" onClose={onClose}>
      <div className="space-y-3 p-4 md:p-5" data-testid="slip-after-change-dialog" data-mode={mode}>
        {!preview ? <p className="h-[300px] text-sm text-content-secondary">{t('afterChange.loading')}</p> : (
          <>
            {mode === 'payment' ? (
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm text-content-secondary">{t('afterChange.current', { value: methodLabel(preview.paymentMethod) })}</span>
                <Segmented<AfterChangeMethod>
                  value={target ?? 'CASH'}
                  ariaLabel={t('afterChange.methodAria')}
                  testId="after-change-method"
                  disabled={busy || !!block}
                  onChange={(m) => { if (methodChoosable(preview, m)) setTarget(m); }}
                  options={AFTER_CHANGE_METHODS.filter(m => methodChoosable(preview, m)).map(m => ({
                    value: m,
                    label: m === preview.paymentMethod ? t('afterChange.nowTag', { label: methodLabel(m) }) : methodLabel(m),
                  }))}
                />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 text-sm" data-testid="after-change-type-boxes">
                <div className="rounded-lg border border-line p-2.5">
                  <p className="font-semibold text-content">{t('afterChange.typeBefore', { type: typeLabel(preview.slipType) })}</p>
                  <p className="tabular-nums text-content-secondary">{t('afterChange.typeAmount', { amount: yen(preview.totalAmount ?? 0), tax: yen(preview.taxAmount ?? 0) })}</p>
                </div>
                <div className="rounded-lg border border-blue-500/60 p-2.5">
                  <p className="font-semibold text-blue-700 dark:text-blue-300">{t('afterChange.typeAfter', { type: typeLabel(otherType) })}</p>
                  <p className="tabular-nums text-content-secondary">{t('afterChange.typeAmount', {
                    amount: yen(preview.otherTypeTotal ?? preview.totalAmount ?? 0), tax: yen(preview.otherTypeTax ?? preview.taxAmount ?? 0),
                  })}</p>
                </div>
              </div>
            )}

            {/* 「直すと」の枠: 高さ固定。止める理由も同じ枠の中に差し替えで出す（裁定 111） */}
            <div className="h-[168px] overflow-y-auto rounded-lg border border-line p-3" data-testid="after-change-effects">
              {block ? (
                <div className="space-y-2 text-sm accent-amber" data-testid="after-change-blocked">
                  <p>{block.kind === 'text' ? block.text : t(block.key)}</p>
                  {block.kind === 'key' && block.toReceivables && role === 'ADMIN' && (
                    <Link to="/receivables" onClick={onClose} className="inline-flex h-9 items-center rounded-lg border border-amber-500 px-3 font-semibold">
                      {t('afterChange.toReceivables')}
                    </Link>
                  )}
                </div>
              ) : same ? (
                <p className="text-sm text-content-secondary" data-testid="after-change-same">{t('afterChange.sameAsNow')}</p>
              ) : (
                <>
                  <p className="mb-1.5 text-xs font-semibold text-content-secondary">{t('afterChange.effectsTitle')}</p>
                  <dl className="grid grid-cols-[6.5rem_1fr] gap-x-2 gap-y-1.5 text-sm">
                    {effects.map(e => (
                      <div key={e.area} className="contents" data-testid={`after-change-effect-${e.area}`}>
                        <dt className="text-content-secondary">{t(EFFECT_AREA_KEY[e.area])}</dt>
                        <dd className="text-content">{t(e.key, e.params)}</dd>
                      </div>
                    ))}
                  </dl>
                </>
              )}
            </div>

            <p className="rounded-lg bg-green-500/10 px-3 py-2 text-sm text-green-800 dark:text-green-200" data-testid="after-change-keep-date">
              {t('afterChange.keepDate', { date: preview.transactionDate ?? '—' })}
            </p>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="min-h-[44px] rounded-lg border border-line px-4 text-sm font-semibold text-content">
                {t('afterChange.cancel')}
              </button>
              <button type="button" disabled={busy || !!block || same} onClick={() => void submit()} data-testid="after-change-submit"
                className="grid min-h-[44px] min-w-[7rem] rounded-lg bg-blue-600 px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">
                <span className={`col-start-1 row-start-1 ${busy ? 'invisible' : ''}`}>{t('afterChange.submit')}</span>
                <span className={`col-start-1 row-start-1 ${busy ? '' : 'invisible'}`} aria-hidden={!busy || undefined}>{t('afterChange.saving')}</span>
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
