import { useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { idDocumentIntakeApi, type IdDocumentOcrFields, type IntakeOcrResult } from '../../api/idDocuments';
import { useI18n } from '../../i18n/useI18n';

/** Hash the displayed original bytes, never a customer master or the OCR response. */
export async function intakeImageSha256(imageUrl: string): Promise<string> {
  if (!globalThis.crypto?.subtle || !/^data:image\/[\w.+-]+;base64,/.test(imageUrl)) throw new Error('image digest unavailable');
  const binary = atob(imageUrl.slice(imageUrl.indexOf(',') + 1));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
const fieldNames = ['name', 'address', 'birthDate', 'docType', 'docNo', 'expiresOn', 'phone', 'companyName', 'contactName'] as const satisfies readonly (keyof IdDocumentOcrFields)[];

/** Read and copy only. This component has no customer/slip mutation API. */
export default function IntakeOcrReadPanel({ intakeId, sessionId, imageUrl, onSourceChanged, onUseName }: {
  intakeId: number; sessionId?: string | null; imageUrl: string; onSourceChanged?: () => void;
  /** 渡されたときだけ氏名の行に「姓名欄へ入れる」を出す。画面の入力欄へ文字を渡すだけで、顧客・伝票の保存 API は呼ばない */
  onUseName?: (name: string) => void;
}) {
  const { t } = useI18n();
  const [result, setResult] = useState<IntakeOcrResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [queueRetry, setQueueRetry] = useState(false);
  const [copyState, setCopyState] = useState<'DONE' | 'FAILED' | null>(null);
  useEffect(() => {
    if (!sessionId) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    setResult(null); setFailed(false);
    const read = async () => {
      try {
        const sha = await intakeImageSha256(imageUrl);
        if (!current) return;
        const context = { sessionId, expectedSha256: sha };
        let response = (await idDocumentIntakeApi.getOcr(intakeId, context)).data;
        if (!current) return;
        const checkSource = (data: IntakeOcrResult) => {
          if (data.intakeId !== intakeId || data.sha256 !== sha) throw new Error('image source changed');
        };
        checkSource(response);
        if ((polls === 0 && (response.ocrStatus === 'NONE' || response.ocrStatus === 'SKIPPED' || !response.ocrStatus))
          || (polls === 0 && queueRetry && response.ocrStatus === 'FAILED')) {
          response = (await idDocumentIntakeApi.retryOcr(intakeId, context)).data;
          if (!current) return;
          checkSource(response);
        }
        setResult(response);
        if (response.ocrStatus === 'PENDING' && ++polls < 60) timer = setTimeout(() => void read(), 2000);
      } catch (error) {
        if (!current) return;
        setResult(null);
        if (isAxiosError(error) && error.response?.status === 409 && error.response.data?.code === 'IMAGE_CHANGED' && onSourceChanged) {
          onSourceChanged();
          return;
        }
        setFailed(true);
      }
    };
    void read();
    return () => { current = false; if (timer) clearTimeout(timer); };
  }, [intakeId, sessionId, imageUrl, attempt, queueRetry, onSourceChanged]);
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopyState('DONE'); }
    catch { setCopyState('FAILED'); }
  };
  const retry = () => { setQueueRetry(result?.ocrStatus === 'FAILED'); setAttempt(value => value + 1); };
  const fields = result?.ocrStatus === 'DONE' ? result.fields : undefined;
  return <section className="mt-4 border-t border-line pt-3" aria-label={t('intakeOcr.title')}>
    <h3 className="font-semibold">{t('intakeOcr.title')}</h3>
    {!sessionId ? <p>{t('intakeOcr.noSession')}</p> : <>
      {failed || result?.ocrStatus === 'FAILED' ? <div role="alert" data-testid="intake-ocr-error">
        <p>{failed ? t('intakeOcr.loadFailed') : result?.error || t('intakeOcr.failed')}</p>
        <button type="button" data-testid="intake-ocr-retry" onClick={retry} className="mt-2 rounded border border-line px-3 py-2">{t('intakeOcr.retry')}</button>
      </div> : !result ? <p role="status">{t('intakeOcr.loading')}</p> : null}
      {result?.ocrStatus === 'PENDING' && !failed && <div>
        <p role="status">{t('intakeOcr.pending')}</p>
        <button type="button" data-testid="intake-ocr-refresh" onClick={retry} className="mt-2 rounded border border-line px-3 py-2">{t('intakeOcr.refresh')}</button>
      </div>}
      {result?.ocrStatus === 'DONE' && <div className="mt-3 space-y-3">
        {fieldNames.map(key => fields?.[key] ? <div key={key}>
          <label className="block text-sm" htmlFor={`intake-ocr-${intakeId}-${key}`}>{t(`intakeOcr.field.${key}`)}</label>
          <div className="flex gap-2">
            <textarea id={`intake-ocr-${intakeId}-${key}`} readOnly value={fields[key]} rows={key === 'address' ? 2 : 1}
              className="min-w-0 flex-1 rounded border border-line bg-white p-2 text-content" />
            <button type="button" data-testid={`intake-ocr-copy-${key}`} onClick={() => void copy(fields[key]!)}
              className="shrink-0 rounded border border-line px-3">{t('intakeOcr.copy')}</button>
            {key === 'name' && onUseName && <button type="button" data-testid="intake-ocr-use-name" onClick={() => onUseName(fields[key]!)}
              className="shrink-0 rounded border border-line px-3 max-md:min-h-touch">{t('intakeOcr.useName')}</button>}
          </div>
        </div> : null)}
        {!fields || !fieldNames.some(key => fields[key]) ? <p>{t('intakeOcr.empty')}</p> : null}
        {result.rawText ? <div>
          <label className="block text-sm" htmlFor={`intake-ocr-${intakeId}-raw`}>{t('intakeOcr.rawText')}</label>
          <textarea id={`intake-ocr-${intakeId}-raw`} readOnly value={result.rawText} rows={5} className="w-full rounded border border-line p-2" />
          <button type="button" onClick={() => void copy(result.rawText!)}>{t('intakeOcr.copy')}</button>
        </div> : <p data-testid="intake-ocr-no-raw-text" className="text-sm text-content-secondary">{t('intakeOcr.noRawText')}</p>}
        {copyState && <p data-no-jump="tail" role="status">{t(copyState === 'DONE' ? 'intakeOcr.copied' : 'intakeOcr.copyFailed')}</p>}
      </div>}
    </>}
  </section>;
}
