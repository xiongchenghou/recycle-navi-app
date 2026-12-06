import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { productApi, type TaxMaterialUnconfirmedProduct } from '../../api/products';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import { useProductStore } from '../../stores/useProductStore';
import type { TaxMaterialClassification } from '../../types';
import { TAX_MATERIAL_LABEL_KEYS } from '../../utils/taxMaterial';
import { Badge, Button, Input } from '../ui';
import Modal from '../ui/Modal';
import SelectMenu from '../ui/SelectMenu';

type Choice = TaxMaterialClassification | '';

const CHOICES: readonly TaxMaterialClassification[] = ['COPPER_BASED', 'OTHER_METAL', 'NOT_APPLICABLE'];

/**
 * 材質区分が未確認の品名を確定する窓（裁定 207）。
 *
 * 確定は既存の PUT /products/{id}（理由必須・product_tax_material_audit に残る）をそのまま使う。
 * 確定した行は窓を閉じるまで同じ場所に残す（裁定 111: 押した行だけが変わる）。
 */
export default function TaxMaterialUnconfirmedDialog({ onClose }: { onClose: (changed: boolean) => void }) {
  const { t } = useI18n();
  const [items, setItems] = useState<TaxMaterialUnconfirmedProduct[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reason, setReason] = useState('');
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [confirmed, setConfirmed] = useState<Record<number, TaxMaterialClassification>>({});
  const request = useRef(0);
  const reasonRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const current = ++request.current;
    setLoadFailed(false);
    try {
      const res = await productApi.getTaxMaterialUnconfirmed();
      if (current === request.current) setItems(res.data);
    } catch {
      if (current === request.current) setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => { request.current += 1; };
  }, [load]);

  const confirmedCount = Object.keys(confirmed).length;

  const close = useCallback(() => {
    if (confirmedCount > 0) void useProductStore.getState().fetchProducts();
    onClose(confirmedCount > 0);
  }, [confirmedCount, onClose]);

  const confirm = async (product: TaxMaterialUnconfirmedProduct) => {
    const choice = choices[product.id];
    if (!choice) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      toast.error(t('taxMaterial.reasonRequired'));
      reasonRef.current?.focus();
      return;
    }
    setSavingId(product.id);
    try {
      await productApi.update(product.id, { taxMaterialClassification: choice, taxMaterialChangeReason: trimmed });
      setConfirmed(prev => ({ ...prev, [product.id]: choice }));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('taxMaterial.reminder.saveFailed', { name: product.name })));
    } finally {
      setSavingId(null);
    }
  };

  const options = CHOICES.map(value => ({ value: value as Choice, label: t(TAX_MATERIAL_LABEL_KEYS[value]) }));
  const remaining = items == null ? 0 : items.length - confirmedCount;

  return (
    <Modal
      title={t('taxMaterial.reminder.dialogTitle', { count: remaining })}
      ariaLabel={t('taxMaterial.reminder.dialogTitle', { count: remaining })}
      onClose={close}
      maxWidth="max-w-2xl"
      mobileFull
    >
      <div className="p-4">
      <p className="text-xs text-content-secondary">{t('taxMaterial.reminder.hint')}</p>
      <p className="mt-1 text-xs text-content-tertiary">{t('taxMaterial.noAutomaticEffect')}</p>
      <div className="mt-3">
        <Input
          ref={reasonRef}
          label={t('taxMaterial.reason')}
          value={reason}
          maxLength={200}
          onChange={e => setReason(e.target.value)}
          placeholder={t('taxMaterial.reminder.reasonPlaceholder')}
        />
      </div>
      {/* 高さ固定: 読み込み・確定で窓の大きさを変えない */}
      <div className="mt-3 h-[50vh] overflow-y-auto rounded-lg border border-line" data-testid="tax-material-list">
        {loadFailed && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-sm text-content-secondary">
            <p>{t('taxMaterial.reminder.failed')}</p>
            <Button variant="secondary" onClick={() => void load()}>{t('common.retry')}</Button>
          </div>
        )}
        {!loadFailed && items?.length === 0 && (
          <p className="flex h-full items-center justify-center p-4 text-sm text-content-secondary">{t('taxMaterial.reminder.allDone')}</p>
        )}
        {!loadFailed && items != null && items.length > 0 && (
          <ul className="divide-y divide-line">
            {items.map(product => {
              const done = confirmed[product.id];
              return (
                <li key={product.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2" data-testid={`tax-material-row-${product.id}`}>
                  <span className="min-w-[140px] flex-1 text-sm text-content">
                    {product.name}
                    {product.autoCreated && <Badge className="ml-2">{t('taxMaterial.reminder.autoCreated')}</Badge>}
                  </span>
                  <SelectMenu<Choice>
                    className="w-48"
                    value={done ?? choices[product.id] ?? ''}
                    options={options}
                    placeholder={t('taxMaterial.reminder.choose')}
                    ariaLabel={`${product.name} ${t('taxMaterial.reminder.choose')}`}
                    disabled={done != null || savingId === product.id}
                    onChange={value => setChoices(prev => ({ ...prev, [product.id]: value }))}
                  />
                  {/* 確定の前後で幅を変えない */}
                  <span className="flex w-24 justify-end">
                    {done != null ? (
                      <span className="text-xs font-medium text-content-secondary">✓ {t('taxMaterial.reminder.confirmed')}</span>
                    ) : (
                      <Button
                        size="sm"
                        disabled={!choices[product.id] || savingId === product.id}
                        onClick={() => void confirm(product)}
                      >
                        {t('taxMaterial.reminder.confirm')}
                      </Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      </div>
    </Modal>
  );
}
