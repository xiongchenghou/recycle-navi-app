import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { idDocumentFillApi, type FillField, type FillFieldView, type FilledCustomer } from '../../api/idDocumentFill';
import { getApiErrorMessage } from '../../api/client';
import {
  buildFillRequest,
  canSaveFill,
  editError,
  hasNothingToFill,
  initialFillState,
  isFillDirty,
  partitionFill,
  setEdit,
  takenFields,
  toggleBlankAll,
  toggleConsent,
  toggleTick,
  type FillUiState,
} from '../../utils/idDocumentFill';
import { Alert, Button, Skeleton } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import ReservedSlot from '../ui/ReservedSlot';

const FIELD_LABEL: Record<FillField, TranslationKey> = {
  name: 'idFill.field.name',
  address: 'idFill.field.address',
  birthDate: 'idFill.field.birthDate',
  idDocumentNo: 'idFill.field.idDocumentNo',
};

type Phase = 'loading' | 'ready' | 'hidden' | 'error';

interface Props {
  customerId: number;
  /** 保存に成功したとき（書いた後の顧客の値）。親が表示を更新する */
  onSaved: (customer: FilledCustomer) => void;
  /** 未保存の選択があるか。親が「未保存の入力があります」の確認に使う */
  onDirtyChange?: (dirty: boolean) => void;
  /** 開いたとき自分の先頭へスクロールする（顧客詳細のように下に長い画面で、パネルが見えない位置に出るため） */
  scrollOnReady?: boolean;
}

function showValue(field: FillField, v: string | null): string {
  if (v === null || v === '') return '';
  return field === 'birthDate' ? v.replace(/-/g, '/') : v;
}

/**
 * 証件の内容で補う（E・大王 2026-10-10）。空欄は一括で補い、食い違う項目は左右に並べて「証件の内容にする」を勾選
 * （直してから保存もできる）。客の同意をいただいて「保存」を押したときだけ書く。個人客だけ・証件の原値は動かない。
 */
export default function IdDocumentFillPanel({ customerId, onSaved, onDirtyChange, scrollOnReady = false }: Props) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>('loading');
  const [views, setViews] = useState<FillFieldView[]>([]);
  const [state, setState] = useState<FillUiState>(initialFillState);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'conflict' | 'error'; text: string } | null>(null);
  const seq = useRef(0);
  const rootRef = useRef<HTMLElement>(null);
  const scrolled = useRef(false);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setPhase('loading');
    try {
      const res = await idDocumentFillApi.preview(customerId);
      if (my !== seq.current) return;
      setViews(res.data);
      setState(initialFillState());
      setPhase(hasNothingToFill(res.data) && partitionFill(res.data).blocked.length === 0 ? 'hidden' : 'ready');
    } catch (e) {
      if (my !== seq.current) return;
      // 法人（409）・権限無し・証件無しは「出さない」。通信エラーだけ画面で知らせる
      const status = axios.isAxiosError(e) ? e.response?.status : undefined;
      setPhase(status === undefined || status >= 500 ? 'error' : 'hidden');
    }
  }, [customerId]);

  useEffect(() => { setMessage(null); void load(); }, [load]);

  useEffect(() => {
    if (scrollOnReady && phase === 'ready' && !scrolled.current) {
      scrolled.current = true;
      rootRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    }
  }, [scrollOnReady, phase]);

  const parts = useMemo(() => partitionFill(views), [views]);
  const taken = useMemo(() => takenFields(views, state), [views, state]);
  const dirty = isFillDirty(state);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await idDocumentFillApi.fill(customerId, buildFillRequest(views, state));
      onSaved({ ...res.data, id: customerId });
      setMessage({ kind: 'ok', text: t('idFill.saved', { count: taken.length }) });
      await load();
    } catch (e) {
      const status = axios.isAxiosError(e) ? e.response?.status : undefined;
      if (status === 409) setMessage({ kind: 'conflict', text: t('idFill.conflict') });
      else setMessage({ kind: 'error', text: getApiErrorMessage(e) });
    } finally {
      setSaving(false);
    }
  };

  if (phase === 'hidden') {
    return message?.kind === 'ok' ? <Alert variant="info">{message.text} {t('idFill.saved.hint')}</Alert> : null;
  }
  if (phase === 'loading') return <Skeleton className="h-24" />;
  if (phase === 'error') {
    return (
      <div className="system-panel bg-surface-card p-4 text-sm" role="alert" data-testid="idfill-error">
        {t('idFill.loadFailed')} <Button variant="secondary" size="sm" className="ml-2" onClick={() => void load()}>{t('idFill.reload')}</Button>
      </div>
    );
  }

  return (
    <section ref={rootRef} className="rounded-xl border-2 border-blue-600 overflow-hidden mb-4" data-testid="idfill-panel" aria-label={t('idFill.title')}>
      <header className="px-4 py-2.5 border-b border-line">
        <h3 className="font-bold text-base">{t('idFill.title')}</h3>
        <p className="system-caption text-content-tertiary mt-0.5">{t('idFill.rule')}</p>
      </header>

      {parts.blanks.length > 0 && (
        <div className="px-4 py-3 border-b border-line flex flex-col gap-2" data-testid="idfill-blanks">
          <div className="flex items-center gap-2">
            <h4 className="font-bold text-sm">{t('idFill.blank.title', { count: parts.blanks.length })}</h4>
            <span className="flex-1" />
            <Button variant="secondary" size="sm" onClick={() => setState(toggleBlankAll(state))} data-testid="idfill-blank-all">
              {state.blankAll ? t('idFill.blank.cancel') : t('idFill.blank.all')}
            </Button>
          </div>
          {parts.blanks.map((v) => (
            <div key={v.field} className="grid grid-cols-[100px_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 text-sm" data-testid={`idfill-blank-${v.field}`}>
              <span>{t(FIELD_LABEL[v.field])}</span>
              <span className="text-content-tertiary">{t('idFill.empty')}</span>
              <span className="font-bold">{showValue(v.field, v.fromDocument)}</span>
              {state.blankAll && <span className="rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-1.5 py-px text-xs font-bold">{t('idFill.willWrite')}</span>}
            </div>
          ))}
        </div>
      )}

      {parts.diffs.length > 0 && (
        <div className="px-4 py-3 border-b border-line flex flex-col gap-2" data-testid="idfill-diffs">
          <h4 className="font-bold text-sm">
            {t('idFill.diff.title', { count: parts.diffs.length })}
            <span className="system-caption text-content-tertiary font-normal ml-2">{t('idFill.diff.hint')}</span>
          </h4>
          <div className="grid grid-cols-[100px_minmax(0,1fr)_minmax(0,1fr)_190px] gap-2 text-xs font-bold text-content-tertiary">
            <span>{t('idFill.col.item')}</span><span>{t('idFill.col.current')}</span><span>{t('idFill.col.document')}</span><span />
          </div>
          {parts.diffs.map((v) => {
            const on = !!state.ticks[v.field];
            const edit = state.edits[v.field];
            const err = on && edit !== undefined ? editError(v.field, edit) : null;
            return (
              <div key={v.field} className="flex flex-col gap-1" data-testid={`idfill-diff-${v.field}`}>
                <div className="grid grid-cols-[100px_minmax(0,1fr)_minmax(0,1fr)_190px] items-center gap-2 text-sm">
                  <span>{t(FIELD_LABEL[v.field])}</span>
                  <span>{showValue(v.field, v.current)}</span>
                  <span className="font-bold">{showValue(v.field, v.fromDocument)}</span>
                  <label className="inline-flex items-center gap-1.5 text-sm font-bold">
                    <input type="checkbox" checked={on} onChange={() => setState(toggleTick(state, v.field))} data-testid={`idfill-tick-${v.field}`} />
                    {t('idFill.useDocument')}
                  </label>
                </div>
                {on && (
                  <div className="flex items-center gap-2 pl-[108px]">
                    <span className="system-caption text-content-tertiary">{t('idFill.editLabel')}</span>
                    <input
                      className="flex-1 min-w-0 h-9 rounded-lg border-2 border-blue-600 bg-surface-card px-2.5 font-bold"
                      value={edit ?? (v.fromDocument ?? '')}
                      aria-invalid={!!err}
                      onChange={(e) => setState(setEdit(state, v.field, e.target.value))}
                      data-testid={`idfill-edit-${v.field}`}
                    />
                    <span className="system-caption text-content-tertiary">{err ? <b className="text-red-600">{t(`idFill.err.${err}` as TranslationKey)}</b> : t('idFill.editable')}</span>
                  </div>
                )}
              </div>
            );
          })}
          <p className="system-caption text-content-tertiary">{t('idFill.postalNote')}</p>
        </div>
      )}

      {parts.blocked.length > 0 && <p className="px-4 py-2 border-b border-line system-note text-content-secondary" data-testid="idfill-blocked">{t('idFill.myNumber')}</p>}

      <footer className="px-4 py-3 bg-surface-hover/40 flex flex-col gap-2">
        <ReservedSlot heightClass="h-16">{message && (
          <Alert data-no-jump="reserved" variant={message.kind === 'ok' ? 'info' : message.kind === 'conflict' ? 'warning' : 'error'} data-testid="idfill-message">
            {message.text}
            {message.kind === 'conflict' && <Button variant="secondary" size="sm" className="ml-2" onClick={() => { setMessage(null); void load(); }}>{t('idFill.reopen')}</Button>}
          </Alert>
        )}</ReservedSlot>
        <div className="flex flex-wrap items-start gap-3">
          <label className="inline-flex items-start gap-2 flex-1 min-w-[260px] text-sm">
            <input type="checkbox" className="mt-1" checked={state.consent} onChange={() => setState(toggleConsent(state))} data-testid="idfill-consent" />
            <span><b>{t('idFill.consent')}</b> {t('idDoc.ocr.transcribeConfirm')}</span>
          </label>
          <Button variant="secondary" disabled={!dirty || saving} onClick={() => setState(initialFillState())} data-testid="idfill-reset">{t('idFill.reset')}</Button>
          <Button disabled={!canSaveFill(views, state) || saving} onClick={() => void save()} data-testid="idfill-save">
            {t('idFill.save', { count: taken.length })}
          </Button>
        </div>
        {!state.consent && taken.length > 0 && <p className="system-caption text-content-tertiary">{t('idFill.consent.hint')}</p>}
        <p className="system-caption text-content-tertiary">{t('idFill.footnote')}</p>
      </footer>
    </section>
  );
}
