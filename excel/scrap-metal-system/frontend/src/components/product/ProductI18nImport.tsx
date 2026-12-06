import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useI18n } from '../../i18n/useI18n';
import { productApi } from '../../api/products';
import { useProductStore } from '../../stores/useProductStore';
import { getApiErrorMessage } from '../../api/client';
import FloatingNotice from '../ui/FloatingNotice';

/**
 * 翻訳 CSV（name_ja,name_en,name_vi,name_zh）の一括取込（ADMIN 限定・大王 2026-10-12）。
 * 日本語名が完全一致する品目の<b>空の欄だけ</b>を埋め、既にある値は上書きしない。結果は「埋めた／飛ばした／見つからない」の件数。
 */
export default function ProductI18nImport() {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ filled: number; skipped: number; notFound: number } | null>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const csv = await file.text();
      const res = await productApi.importI18n(csv);
      setResult(res.data);
      await useProductStore.getState().fetchProducts?.();
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('productList.i18nImport.failed')));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <>
      <button type="button" disabled={busy} onClick={() => input.current?.click()}
        className="system-action min-h-11 px-4 py-2 bg-surface-card border border-line-strong text-content rounded-lg text-sm font-medium hover:bg-surface-hover transition-colors disabled:opacity-60">
        {t('productList.i18nImport.button')}
      </button>
      <input ref={input} type="file" accept=".csv,text/csv,text/plain" className="hidden" data-testid="i18n-import-input"
        onChange={event => { void onFile(event.target.files?.[0]); }} />
      <FloatingNotice>{result && (
        <p data-no-jump="float" role="status" data-testid="i18n-import-result" className="text-sm text-content-secondary">
          {t('productList.i18nImport.result', { filled: result.filled, skipped: result.skipped, notFound: result.notFound })}
          <button type="button" className="ml-2 underline" onClick={() => setResult(null)}>{t('productList.i18nImport.close')}</button>
        </p>
      )}</FloatingNotice>
    </>
  );
}
