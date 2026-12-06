import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import PageHeader from '../components/PageHeader';
import { Skeleton } from '../components/ui';
import { offSlipChargeApi } from '../api/offSlipCharges';
import { getApiErrorMessage } from '../api/client';
import { useI18n } from '../i18n/useI18n';
import type { OffSlipChargeType } from '../types';

/**
 * ゴミの単価（裁定 151〔仮番〕・D 草稿 v3 TYNZNahEs75mYSDJVAneib・管理者だけ）。
 * ゴミは 1 種類・1 単価なので、ここは単価の欄 1 つだけ。開単ではこの値が「＋ ゴミ」の行の単価になり、行ごとに変えられる。
 * 以前に作った他の種類は消さない（使った伝票の名前は伝票側の写し）——ここに出さず、開単にも出ない。
 * 変えたらその場で保存（Enter／欄を離れたとき）。
 */
export default function OffSlipChargeTypesPage() {
  const { t } = useI18n();
  const [gomi, setGomi] = useState<OffSlipChargeType | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await offSlipChargeApi.gomi();
      setGomi(res.data);
      setText(String(res.data.defaultPrice));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const commit = async () => {
    if (!gomi || text === String(gomi.defaultPrice)) return;
    const price = Number(text);
    if (text === '' || !Number.isInteger(price) || price < 0 || price > 999999) {
      toast.error(t('offSlip.gomiPrice.invalid'));
      setText(String(gomi.defaultPrice));
      return;
    }
    try {
      const res = await offSlipChargeApi.updateGomiPrice(price);
      setGomi(res.data);
      setText(String(res.data.defaultPrice));
      toast(t('offSlip.gomiPrice.saved', { price: res.data.defaultPrice.toLocaleString('ja-JP') }));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('offSlip.types.saveFailed')));
      void load();
    }
  };

  return (
    <div>
      <PageHeader title={t('offSlip.gomiPrice.title')} subtitle={t('offSlip.gomiPrice.subtitle')} />
      <div className="max-w-xl px-4 pb-4 md:px-6 md:pb-6">
        {failed && <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{t('offSlip.entry.loadFailed')}</p>}
        {!gomi && !failed && <Skeleton className="h-24 w-full" />}
        {gomi && (
          <label className="flex items-center gap-3 rounded-xl border border-line bg-surface-card px-4 py-4 text-base" data-testid="gomi-price-row">
            <span className="font-semibold text-content">{t('offSlip.gomiPrice.label')}</span>
            <span className="inline-flex items-center gap-1 text-content">−¥
              <input type="text" inputMode="numeric" aria-label={t('offSlip.gomiPrice.label')}
                className="h-11 w-28 rounded-lg border border-line bg-surface-input px-2 text-right text-lg tabular-nums text-content outline-none focus:border-blue-500"
                value={text}
                onChange={(e) => setText(e.target.value.replace(/[^\d]/g, ''))}
                onBlur={() => void commit()}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void commit(); } }} />
              <span className="text-sm text-content-secondary">/ kg</span>
            </span>
          </label>
        )}
      </div>
    </div>
  );
}
