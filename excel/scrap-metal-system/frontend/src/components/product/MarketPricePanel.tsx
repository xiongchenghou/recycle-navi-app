import { useState, useEffect, useCallback } from 'react';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { useProductStore } from '../../stores/useProductStore';
import { marketPriceApi, type PriceAlertConfig } from '../../api/marketPrices';
import { toast } from 'sonner';
import type { MarketPrice, MetalType } from '../../types';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n';
import DateField from '../ui/DateField';
import SelectField from '../ui/SelectField';

const METAL_CONFIGS: { type: MetalType; label: string; nameKey: TranslationKey; color: string }[] = [
  { type: 'COPPER', label: 'Cu', nameKey: 'marketPrice.metal.copper', color: '#c2410c' },
  { type: 'ALUMINUM', label: 'Al', nameKey: 'marketPrice.metal.aluminum', color: '#0369a1' },
  { type: 'NICKEL', label: 'Ni', nameKey: 'marketPrice.metal.nickel', color: '#4338ca' },
  { type: 'ZINC', label: 'Zn', nameKey: 'marketPrice.metal.zinc', color: '#047857' },
];

export default function MarketPricePanel() {
  const { t, locale } = useI18n();
  const { marketPrices, fetchMarketPrices } = useProductStore();
  const [dateError, setDateError] = useState('');
  const [priceDate, setPriceDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [inputs, setInputs] = useState<Record<MetalType, { domesticPrice: string; lmePriceUsd: string; exchangeRate: string }>>({
    COPPER: { domesticPrice: '', lmePriceUsd: '', exchangeRate: '' },
    ALUMINUM: { domesticPrice: '', lmePriceUsd: '', exchangeRate: '' },
    NICKEL: { domesticPrice: '', lmePriceUsd: '', exchangeRate: '' },
    ZINC: { domesticPrice: '', lmePriceUsd: '', exchangeRate: '' },
  });
  const [source, setSource] = useState('JX金属');
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<Record<MetalType, MarketPrice[]>>({
    COPPER: [], ALUMINUM: [], NICKEL: [], ZINC: [],
  });
  const [fetchingCopper, setFetchingCopper] = useState(false);
  const [alertConfigs, setAlertConfigs] = useState<PriceAlertConfig[]>([]);
  const [savingConfig, setSavingConfig] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    const results: Record<string, MarketPrice[]> = {};
    let historyError: unknown = null;
    for (const mc of METAL_CONFIGS) {
      try {
        const res = await marketPriceApi.getHistory(mc.type, 30);
        results[mc.type] = res.data;
      } catch (err) {
        results[mc.type] = [];
        historyError = err;
      }
    }
    if (historyError) {
      toast.error(getApiErrorMessage(historyError, t('marketPrice.historyLoadFailed')));
    }
    setHistory(results as Record<MetalType, MarketPrice[]>);
  }, [t]);

  const updateInput = (type: MetalType, field: string, value: string) => {
    setInputs(prev => ({
      ...prev,
      [type]: { ...prev[type], [field]: value },
    }));
  };

  const loadAlertConfigs = useCallback(async () => {
    try {
      const res = await marketPriceApi.getAlertConfigs();
      setAlertConfigs(res.data);
    } catch { /* 取得失敗は無視 */ }
  }, []);

  useEffect(() => {
    void loadHistory();
    void loadAlertConfigs();
  }, [loadAlertConfigs, loadHistory]);

  const handleFetchCopper = async () => {
    setFetchingCopper(true);
    try {
      const res = await marketPriceApi.fetchCopper();
      toast.success(t('marketPrice.fetch.success', { price: res.data.domesticPrice.toLocaleString(locale) }));
      fetchMarketPrices();
      loadHistory();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('marketPrice.fetch.failed')));
    } finally {
      setFetchingCopper(false);
    }
  };

  const handleUpdateAlertConfig = async (metalType: string, field: string, value: string | boolean) => {
    setSavingConfig(metalType);
    try {
      const update: Partial<PriceAlertConfig> = { [field]: value };
      await marketPriceApi.updateAlertConfig(metalType, update);
      await loadAlertConfigs();
      toast.success(t('marketPrice.alert.updated'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('marketPrice.alert.updateFailed')));
    } finally {
      setSavingConfig(null);
    }
  };

  const handleSave = async () => {
    const batch: Partial<MarketPrice>[] = [];
    for (const mc of METAL_CONFIGS) {
      const inp = inputs[mc.type];
      if (inp.domesticPrice) {
        batch.push({
          priceDate,
          metalType: mc.type,
          domesticPrice: parseFloat(inp.domesticPrice),
          lmePriceUsd: inp.lmePriceUsd ? parseFloat(inp.lmePriceUsd) : undefined,
          exchangeRate: inp.exchangeRate ? parseFloat(inp.exchangeRate) : undefined,
          source,
        });
      }
    }

    if (batch.length === 0) { toast.error(t('marketPrice.validation.atLeastOne')); return; }

    setSaving(true);
    try {
      await marketPriceApi.saveBatch(batch);
      toast.success(t('marketPrice.save.success', { count: batch.length }));
      fetchMarketPrices();
      loadHistory();
      // Clear inputs
      setInputs({
        COPPER: { domesticPrice: '', lmePriceUsd: '', exchangeRate: '' },
        ALUMINUM: { domesticPrice: '', lmePriceUsd: '', exchangeRate: '' },
        NICKEL: { domesticPrice: '', lmePriceUsd: '', exchangeRate: '' },
        ZINC: { domesticPrice: '', lmePriceUsd: '', exchangeRate: '' },
      });
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('marketPrice.save.failed')));
    } finally {
      setSaving(false);
    }
  };

  const getLatest = (type: MetalType) => marketPrices.find(mp => mp.metalType === type);

  return (
    <div className="space-y-4">
      {/* Latest Prices Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {METAL_CONFIGS.map(mc => {
          const latest = getLatest(mc.type);
          const prev = history[mc.type]?.[1];
          const diff = latest && prev ? latest.domesticPrice - prev.domesticPrice : 0;
          return (
            <div key={mc.type} className="system-panel bg-surface-card rounded-lg shadow p-4 border-l-4" style={{ borderLeftColor: mc.color }}>
              <div className="flex items-center justify-between mb-1">
                <span className="text-sm font-bold" style={{ color: mc.color }}>{mc.label}</span>
                <span className="system-caption text-xs text-content-secondary">{t(mc.nameKey)}</span>
              </div>
              {latest ? (
                <>
                  <div className="text-xl font-bold text-content-heading">
                    ¥{latest.domesticPrice.toLocaleString(locale)}<span className="system-caption text-xs text-content-tertiary">/kg</span>
                  </div>
                  <div className="system-caption flex items-center gap-1 text-xs mt-1">
                    <span className="text-content-tertiary">{latest.priceDate}</span>
                    {diff !== 0 && (
                      <span className={diff > 0 ? 'text-red-500' : 'text-blue-500'}>
                        {diff > 0 ? '+' : ''}{diff.toLocaleString(locale)}
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <div className="text-lg text-content-tertiary">{t('marketPrice.unregistered')}</div>
              )}
            </div>
          );
        })}
      </div>

      {/* Auto-fetch Button */}
      <div className="system-panel bg-surface-card rounded-lg shadow p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="system-section-title text-sm font-bold text-content">{t('marketPrice.auto.title')}</h3>
          <p className="system-note text-xs text-content-tertiary mt-0.5">{t('marketPrice.auto.note')}</p>
        </div>
        <button
          onClick={handleFetchCopper}
          disabled={fetchingCopper}
          className="system-action flex min-h-11 items-center justify-center gap-2 px-4 py-2 bg-orange-600 text-white rounded-lg text-sm font-medium
            hover:bg-orange-700 disabled:opacity-50 transition-colors shrink-0 w-full sm:w-auto"
        >
          {fetchingCopper ? (
            <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          ) : (
            <span>🔄</span>
          )}
          {fetchingCopper ? t('marketPrice.fetch.loading') : t('marketPrice.fetch.action')}
        </button>
      </div>

      {/* Input Form */}
      <div className="system-panel bg-surface-card rounded-lg shadow p-5">
        <h3 className="system-section-title text-sm font-bold text-content mb-3">{t('marketPrice.input.title')}</h3>

        <div className="grid grid-cols-1 sm:grid-cols-[auto_minmax(10.5rem,12rem)_auto_minmax(9rem,12rem)] items-center gap-2 sm:gap-3 mb-4">
          <label htmlFor="market-price-date" className="system-label text-sm text-content-secondary">{t('marketPrice.input.date')}</label>
          <DateField id="market-price-date" size="l" full value={priceDate} onChange={setPriceDate} onErrorChange={setDateError} />
          <label htmlFor="market-price-source" className="system-label text-sm text-content-secondary">{t('marketPrice.input.source')}</label>
          <SelectField id="market-price-source" value={source} onChange={e => setSource(e.target.value)}
            className="system-field min-h-11 border border-line-strong rounded-lg px-3 py-1.5 text-sm bg-surface-input text-content">
            <option value="JX金属">JX金属</option>
            <option value="LME">LME</option>
            <option value="手動入力">{t('marketPrice.source.manual')}</option>
          </SelectField>
        </div>

        <div className="space-y-3">
          {METAL_CONFIGS.map(mc => (
            <div key={mc.type} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 p-3 rounded-lg" style={{ backgroundColor: mc.color + '08' }}>
              <span className="sm:w-16 text-sm font-bold" style={{ color: mc.color }}>{t(mc.nameKey)}</span>
              <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
                <div>
                  <label htmlFor={`market-price-${mc.type}-domestic`} className="system-label block text-xs text-content-secondary mb-0.5">{t('marketPrice.input.domestic')}</label>
                  <input id={`market-price-${mc.type}-domestic`} type="text" inputMode="decimal" value={inputs[mc.type].domesticPrice}
                    onChange={e => updateInput(mc.type, 'domesticPrice', toHalfWidthNum(e.target.value).replace(/[^0-9.-]/g, ''))}
                    className="system-field w-full min-h-11 border border-line-strong rounded px-2 py-1.5 text-sm bg-surface-input text-content" placeholder="1460" />
                </div>
                <div>
                  <label htmlFor={`market-price-${mc.type}-lme`} className="system-label block text-xs text-content-secondary mb-0.5">{t('marketPrice.input.lme')}</label>
                  <input id={`market-price-${mc.type}-lme`} type="text" inputMode="decimal" value={inputs[mc.type].lmePriceUsd}
                    onChange={e => updateInput(mc.type, 'lmePriceUsd', toHalfWidthNum(e.target.value).replace(/[^0-9.-]/g, ''))}
                    className="system-field w-full min-h-11 border border-line-strong rounded px-2 py-1.5 text-sm bg-surface-input text-content" placeholder="8950" />
                </div>
                <div>
                  <label htmlFor={`market-price-${mc.type}-exchange`} className="system-label block text-xs text-content-secondary mb-0.5">{t('marketPrice.input.exchange')}</label>
                  <input id={`market-price-${mc.type}-exchange`} type="text" inputMode="decimal" value={inputs[mc.type].exchangeRate}
                    onChange={e => updateInput(mc.type, 'exchangeRate', toHalfWidthNum(e.target.value).replace(/[^0-9.-]/g, ''))}
                    className="system-field w-full min-h-11 border border-line-strong rounded px-2 py-1.5 text-sm bg-surface-input text-content" placeholder="148.5" />
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="flex justify-end mt-4">
          <button onClick={handleSave} disabled={saving || !!dateError}
            className="system-action min-h-11 w-full sm:w-auto px-6 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 disabled:opacity-50">
            {saving ? t('marketPrice.saving') : t('marketPrice.save.action')}
          </button>
        </div>
      </div>

      {/* 30-day Trend */}
      <div className="system-panel bg-surface-card rounded-lg shadow p-5">
        <h3 className="system-section-title text-sm font-bold text-content mb-3">{t('marketPrice.trend.title')}</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {METAL_CONFIGS.map(mc => {
            const data = history[mc.type] || [];
            if (data.length === 0) return null;
            const prices = data.map(d => d.domesticPrice).reverse();
            const maxPrice = Math.max(...prices);
            const minPrice = Math.min(...prices);
            const range = maxPrice - minPrice || 1;

            return (
              <div key={mc.type} className="border border-line rounded-lg p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-bold" style={{ color: mc.color }}>{t(mc.nameKey)}</span>
                  <span className="system-caption text-xs text-content-tertiary">{t('marketPrice.trend.days', { count: data.length })}</span>
                </div>
                {/* Simple bar chart */}
                <div className="flex items-end gap-px h-16">
                  {prices.map((price, i) => (
                    <div
                      key={i}
                      className="flex-1 rounded-t"
                      style={{
                        height: `${((price - minPrice) / range) * 100}%`,
                        minHeight: '2px',
                        backgroundColor: mc.color + '80',
                      }}
                      title={`¥${price}`}
                    />
                  ))}
                </div>
                <div className="system-caption flex justify-between text-xs text-content-tertiary mt-1">
                  <span>¥{minPrice.toLocaleString(locale)}</span>
                  <span>¥{maxPrice.toLocaleString(locale)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Alert Config */}
      <div className="system-panel bg-surface-card rounded-lg shadow p-5">
        <h3 className="system-section-title text-sm font-bold text-content mb-1">{t('marketPrice.alert.title')}</h3>
        <p className="system-note text-xs text-content-tertiary mb-4">{t('marketPrice.alert.note')}</p>
        <div className="space-y-3">
          {METAL_CONFIGS.map(mc => {
            const cfg = alertConfigs.find(c => c.metalType === mc.type);
            return (
              <div key={mc.type} className="flex flex-wrap items-center gap-3 sm:gap-4 p-3 rounded-lg border border-line">
                <span className="w-16 text-sm font-bold" style={{ color: mc.color }}>{t(mc.nameKey)}</span>
                <label className="system-choice flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg?.isEnabled ?? true}
                    onChange={e => handleUpdateAlertConfig(mc.type, 'isEnabled', e.target.checked)}
                    className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span className="system-caption text-xs text-content-secondary">{t('marketPrice.alert.enabled')}</span>
                </label>
                <SelectField
                  value={cfg?.thresholdType || 'AMOUNT'}
                  onChange={e => handleUpdateAlertConfig(mc.type, 'thresholdType', e.target.value)}
                  disabled={savingConfig === mc.type}
                  className="system-field border border-line-strong rounded px-2 py-1 text-sm bg-surface-input text-content"
                >
                  <option value="AMOUNT">{t('marketPrice.alert.amount')}</option>
                  <option value="PERCENT">{t('marketPrice.alert.percent')}</option>
                </SelectField>
                <div className="flex items-center gap-1">
                  <span className="system-caption text-xs text-content-secondary">{t('marketPrice.alert.threshold')}</span>
                  <input
                    type="text" inputMode="decimal"
                    defaultValue={cfg?.thresholdValue ?? 10}
                    key={`${mc.type}-${cfg?.thresholdType}-${cfg?.thresholdValue}`}
                    onBlur={e => {
                      const v = parseFloat(toHalfWidthNum(e.target.value));
                      if (!isNaN(v) && v > 0 && v !== cfg?.thresholdValue) {
                        handleUpdateAlertConfig(mc.type, 'thresholdValue', String(v));
                      }
                    }}
                    className="system-field w-20 border border-line-strong rounded px-2 py-1 text-sm text-right bg-surface-input text-content"
                    min="0"
                    step={cfg?.thresholdType === 'PERCENT' ? '0.5' : '1'}
                  />
                  <span className="system-caption text-xs text-content-tertiary">{cfg?.thresholdType === 'PERCENT' ? '%' : '¥/kg'}</span>
                </div>
                {savingConfig === mc.type && (
                  <span className="system-caption text-xs text-blue-500">{t('marketPrice.saving')}</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
