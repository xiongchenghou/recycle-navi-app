import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import type { Customer, CustomerMergePreview, CustomerMergeResult, CustomerMergeSide } from '../../types';
import { customerApi } from '../../api/customers';
import { useCustomerSearch } from '../../hooks/useCustomerSearch';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import {
  canMerge,
  mergeWarnings,
  formatMovedCounts,
  mergeLeftBehindWarning,
  mergePrimaryContactWarning,
  MERGE_EFFECTS,
} from '../../utils/customerMerge';
import { createEpochGuard } from '../../utils/epochGuard';
import { PAYMENT_METHOD_LABELS } from '../../utils/payables';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { Alert, Badge, Skeleton } from '../ui';
import ConfirmDialog from '../ConfirmDialog';
import PlateCard from '../PlateCard';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';

interface Props {
  /** クリックされた顧客（既定の統合先） */
  initialTarget: Customer;
  /** 統合元を最初から選んでおく（開単の候補「まとめる」から・大王 2026-10-12）。無ければ従来どおり検索して選ぶ */
  initialSource?: Customer | null;
  onClose: () => void;
  onMerged: (result: CustomerMergeResult) => void;
}

type Step = 1 | 2 | 3;

const STEP_LABELS: { step: Step; labelKey: TranslationKey }[] = [
  { step: 1, labelKey: 'customerMerge.step.select' },
  { step: 2, labelKey: 'customerMerge.step.preview' },
  { step: 3, labelKey: 'customerMerge.step.confirm' },
];

function yen(n: number | null | undefined): string {
  return `¥${(n ?? 0).toLocaleString()}`;
}

function fmtDate(s: string | null | undefined): string {
  if (!s) return '—';
  return s.slice(0, 10).replace(/-/g, '/');
}

/** 支払条件のテキスト（未設定は「未設定」） */
function paymentTermsText(side: CustomerMergeSide, t: ReturnType<typeof useI18n>['t']): string {
  if (side.defaultPaymentMethod == null && side.closingDay == null && side.paymentDay == null) {
    return t('customerMerge.value.unset');
  }
  const parts: string[] = [];
  if (side.defaultPaymentMethod) {
    const methodKey = `customerMerge.payment.${side.defaultPaymentMethod}` as TranslationKey;
    parts.push(PAYMENT_METHOD_LABELS[side.defaultPaymentMethod] ? t(methodKey) : side.defaultPaymentMethod);
  }
  if (side.closingDay != null) parts.push(t('customerMerge.value.closingDay', { day: side.closingDay }));
  if (side.paymentDay != null) {
    parts.push(side.paymentDay === 31
      ? t('customerMerge.value.paymentMonthEnd')
      : t('customerMerge.value.paymentDay', { day: side.paymentDay }));
  }
  return parts.join(' / ');
}

/** プレビューの片側カード（kind: ARIA role と衝突しないよう意図的に別名） */
function SideCard({ side, kind }: { side: CustomerMergeSide; kind: 'source' | 'target' }) {
  const { locale, t } = useI18n();
  const isSource = kind === 'source';
  const rows: { label: string; value: string }[] = [
    { label: t('customerMerge.field.plate'), value: side.plateNo || '—' },
    { label: t('customerMerge.field.region'), value: side.region || '—' },
    { label: t('customerMerge.field.features'), value: side.features || '—' },
    { label: t('customerMerge.field.transactions'), value: t('customerMerge.value.count', { count: (side.slipCount ?? 0).toLocaleString(locale) }) },
    { label: t('customerMerge.field.lastTransaction'), value: fmtDate(side.lastTransactionAt) },
    { label: t('customerMerge.field.totalAmount'), value: yen(side.totalAmount) },
    { label: t('customerMerge.field.openPayables'), value: t('customerMerge.value.count', { count: (side.openPayables ?? 0).toLocaleString(locale) }) },
    { label: t('customerMerge.field.prepaid'), value: yen(side.prepaidBalance) },
    { label: t('customerMerge.field.paymentTerms'), value: paymentTermsText(side, t) },
  ];
  return (
    <div
      className={`flex-1 min-w-0 rounded-xl border p-3 ${
        isSource ? 'border-red-500/40 bg-red-500/5' : 'border-emerald-500/40 bg-emerald-500/5'
      }`}
    >
      <div className="flex items-center gap-2 mb-2">
        <Badge variant={isSource ? 'red' : 'emerald'} size="sm">
          {t(isSource ? 'customerMerge.source' : 'customerMerge.target')}
        </Badge>
      </div>
      <div className="text-sm font-bold text-content mb-2 truncate" title={side.name}>
        {side.name}
      </div>
      <dl className="space-y-1">
        {rows.map((r) => (
          <div key={r.label} className="flex items-start gap-2 text-xs">
            <dt className="text-content-tertiary w-20 shrink-0">{r.label}</dt>
            <dd className="text-content-secondary tabular-nums break-words min-w-0">{r.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default function CustomerMergeWizard({ initialTarget, initialSource = null, onClose, onMerged }: Props) {
  const { locale, t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const [step, setStep] = useState<Step>(1);
  const [target, setTarget] = useState<Customer>(initialTarget);
  const [source, setSource] = useState<Customer | null>(initialSource && initialSource.id !== initialTarget.id ? initialSource : null);

  // ---- 統合元の検索 ----
  const [query, setQuery] = useState('');
  const { results, loading: searching, noMatch, error: searchError, search, searchByName, clear } = useCustomerSearch();

  const handleQueryChange = useCallback(
    (raw: string) => {
      // 数字のみ = 車号検索 / それ以外 = 名前(拼音)検索
      const value = toHalfWidthNum(raw);
      setQuery(value);
      const trimmed = value.trim();
      if (!trimmed) {
        clear();
        return;
      }
      if (/^[0-9]+$/.test(trimmed)) search(trimmed);
      else searchByName(trimmed);
    },
    [search, searchByName, clear]
  );

  // 自分自身は統合できない — 統合先を候補から除外
  const candidates = useMemo(
    () => results.filter((c) => c.id !== target.id),
    [results, target.id]
  );
  const selfFiltered = results.length !== candidates.length;

  const handleSwap = useCallback(() => {
    if (!source) return;
    const prevTarget = target;
    setTarget(source);
    setSource(prevTarget);
  }, [source, target]);

  // ---- プレビュー ----
  const [preview, setPreview] = useState<CustomerMergePreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  /**
   * プレビュー取得の陳腐化ガード。統合は取り消せないため、
   * 統合元の差し替え・入れ替え中に古い比較結果が描かれ、それを見たまま
   * 実行してしまう経路を塞ぐ（後着の古いレスポンスは捨てる）。
   */
  const previewEpochRef = useRef(createEpochGuard());

  const loadPreview = useCallback(async () => {
    if (!source) return;
    const epoch = previewEpochRef.current.current();
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res = await customerApi.mergePreview(target.id, source.id);
      if (!previewEpochRef.current.isCurrent(epoch)) return; // 陳腐化 — 破棄
      setPreview(res.data);
    } catch (err) {
      if (!previewEpochRef.current.isCurrent(epoch)) return;
      setPreview(null);
      setPreviewError(getApiErrorMessage(err, tRef.current('customerMerge.error.preview')));
    } finally {
      // 新しいリクエストが進行中なら loading を落とさない
      if (previewEpochRef.current.isCurrent(epoch)) setPreviewLoading(false);
    }
  }, [target.id, source]);

  // 選択が変わったらエポックを進め、進行中のプレビューを無効化する。
  // この effect は取得 effect より前に置くこと（実行順が「無効化 → 再取得」になる）
  useEffect(() => {
    previewEpochRef.current.next();
    setPreview(null);
    setPreviewError(null);
  }, [source, target]);

  useEffect(() => {
    if (step === 2) loadPreview();
  }, [step, loadPreview]);

  const warnings = useMemo(
    () => mergeWarnings(preview?.source, preview?.target, preview?.conflicts),
    [preview]
  );

  const guard = useMemo(
    () => canMerge(preview?.source, preview?.target, reason),
    [preview, reason]
  );
  // ⚠️ 判断は `canMerge` ただ一つ。以前はここで同じ 4 分岐をもう一度書いて訳しており、
  // 片方だけ直る形だった（2026-09-17 に畳んだ）。
  const guardDisplayReason = useMemo(
    () => (guard.ok || !guard.reason ? null : t(guard.reason)),
    [guard.ok, guard.reason, t]
  );

  // ---- 実行 ----
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = useCallback(async () => {
    if (!source || submitting) return;
    if (!guard.ok) {
      toast.error(guardDisplayReason ?? t('customerMerge.error.blocked'));
      return;
    }
    setSubmitting(true);
    try {
      const res = await customerApi.merge(target.id, {
        sourceCustomerId: source.id,
        reason: reason.trim(),
      });
      const moved = formatMovedCounts(res.data?.movedCounts, t);
      toast.success(moved ? t('customerMerge.toast.mergedWithDetails', { details: moved }) : t('customerMerge.toast.merged'));
      // 移せずに統合元へ残ったものは**別のトーストで警告**する。
      // 成功件数に混ぜると「移せた 1 件」と見分けが付かないのに、
      // 意味は正反対（統合元はもう開けない＝控えが辿れなくなった）
      const leftBehind = mergeLeftBehindWarning(res.data?.movedCounts, t);
      if (leftBehind) toast.warning(leftBehind, { duration: 15000 });
      // 主担当の入れ替わりも同じ扱い。統合先の一覧を開けば「今の主担当」は見えるが、
      // **入れ替わったこと**はどこにも出ない（法人の窓口は主担当の電話に掛ける）
      const primaryChanged = mergePrimaryContactWarning(res.data?.movedCounts);
      if (primaryChanged) toast.warning(primaryChanged, { duration: 15000 });
      setConfirmOpen(false);
      onMerged(res.data);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('customerMerge.error.submit')));
      setConfirmOpen(false);
    } finally {
      setSubmitting(false);
    }
  }, [source, submitting, guard, guardDisplayReason, target.id, reason, onMerged, t]);

  const canGoStep2 = source != null && source.id !== target.id;

  return (
    <div
      role="presentation"
      className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[70]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('customerMerge.title')}
        className="bg-surface-card rounded-none md:rounded-2xl shadow-2xl w-full md:w-[760px] h-full md:h-auto md:max-h-[90vh] overflow-hidden flex flex-col"
      >
        {/* ヘッダー */}
        <div className="px-6 py-4 bg-gradient-to-r from-violet-600 to-indigo-600 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-lg font-bold text-white">{t('customerMerge.title')}</h3>
            <div className="flex items-center gap-1.5 mt-1">
              {STEP_LABELS.map((s, i) => (
                <span key={s.step} className="flex items-center gap-1.5">
                  <span
                    className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                      step === s.step ? 'bg-white text-indigo-700' : 'text-white/70'
                    }`}
                  >
                    {s.step}. {t(s.labelKey)}
                  </span>
                  {i < STEP_LABELS.length - 1 && <span className="text-white/40 text-xs">›</span>}
                </span>
              ))}
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-white/70 hover:text-white transition-colors"
            aria-label={t('customerMerge.action.close')}
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* 本体 */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* ══════ Step 1: 選択 ══════ */}
          {step === 1 && (
            <>
              <div className="flex flex-col md:flex-row items-stretch gap-2">
                {/* 統合元 */}
                <div className="flex-1 min-w-0 rounded-xl border border-red-500/40 bg-red-500/5 p-3">
                  <Badge variant="red" size="sm">{t('customerMerge.source')}</Badge>
                  {source ? (
                    <div className="mt-2 flex items-center gap-2">
                      <PlateCard
                        region={source.plateRegion || source.region || ''}
                        plateClass={source.plateClass}
                        plateKana={source.plateKana}
                        plateNo={source.plateNo}
                        compact
                      />
                      <span className="text-sm font-bold text-content truncate">{source.name}</span>
                      <button
                        onClick={() => setSource(null)}
                        className="ml-auto text-xs text-content-tertiary hover:text-content underline shrink-0"
                      >
                        {t('customerMerge.action.clearSource')}
                      </button>
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-content-tertiary">
                      {t('customerMerge.selectSourceHint')}
                    </p>
                  )}
                </div>

                <button
                  onClick={handleSwap}
                  disabled={!source}
                  title={t('customerMerge.action.swapTitle')}
                  className="self-center px-3 py-2 rounded-xl text-xs font-semibold text-content bg-surface-alt border border-line hover:bg-surface-hover transition-colors disabled:opacity-40 disabled:cursor-not-allowed min-h-[44px] shrink-0"
                >
                  ⇄ {t('customerMerge.action.swap')}
                </button>

                {/* 統合先 */}
                <div className="flex-1 min-w-0 rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-3">
                  <Badge variant="emerald" size="sm">{t('customerMerge.target')}</Badge>
                  <div className="mt-2 flex items-center gap-2">
                    <PlateCard
                      region={target.plateRegion || target.region || ''}
                      plateClass={target.plateClass}
                      plateKana={target.plateKana}
                      plateNo={target.plateNo}
                      compact
                    />
                    <span className="text-sm font-bold text-content truncate">{target.name}</span>
                  </div>
                </div>
              </div>

              {/* 統合元の検索 */}
              <div>
                <label htmlFor="merge-search" className="text-xs text-content-secondary mb-1 block">
                  {t('customerMerge.search.label')}
                </label>
                <input
                  id="merge-search"
                  type="text"
                  value={query}
                  onChange={(e) => handleQueryChange(e.target.value)}
                  placeholder={t('customerMerge.search.placeholder')}
                  className="w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content focus:ring-2 focus:ring-blue-500 outline-none min-h-[44px]"
                />
              </div>

              <div className="rounded-lg border border-line overflow-hidden max-h-64 overflow-y-auto">
                {searching ? (
                  <div className="p-3 space-y-2">
                    {[1, 2, 3].map((i) => (
                      <Skeleton key={i} className="h-9 rounded-lg" />
                    ))}
                  </div>
                ) : candidates.length === 0 ? (
                  <p className="p-4 text-center text-xs text-content-tertiary">
                    {searchError ? t('ui.customerSearch.failedHint') : query.trim() === ''
                      ? t('customerMerge.search.start')
                      : selfFiltered
                        ? t('customerMerge.search.selfOnly')
                        : noMatch
                          ? t('customerMerge.search.noMatch')
                          : t('customerMerge.search.empty')}
                  </p>
                ) : (
                  <ul className="divide-y t-divide">
                    {candidates.map((c) => (
                      <li key={c.id}>
                        <button
                          onClick={() => setSource(c)}
                          className={`w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-surface-hover transition-colors min-h-[44px] ${
                            source?.id === c.id ? 'bg-blue-500/10' : ''
                          }`}
                        >
                          <PlateCard
                            region={c.plateRegion || c.region || ''}
                            plateClass={c.plateClass}
                            plateKana={c.plateKana}
                            plateNo={c.plateNo}
                            compact
                          />
                          <span className="text-sm font-medium text-content truncate">{c.name}</span>
                          <span className="ml-auto text-xs text-content-tertiary tabular-nums shrink-0">
                            {t('customerMerge.value.transactionsAndAmount', { count: (c.totalTransactions ?? 0).toLocaleString(locale), amount: yen(Number(c.totalAmount) || 0) })}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}

          {/* ══════ Step 2: プレビュー ══════ */}
          {step === 2 && (
            <>
              {previewLoading ? (
                <div className="flex flex-col md:flex-row gap-3">
                  <Skeleton className="h-64 flex-1 rounded-xl" />
                  <Skeleton className="h-64 flex-1 rounded-xl" />
                </div>
              ) : previewError ? (
                <Alert variant="error">
                  <p>{previewError}</p>
                  <button onClick={loadPreview} className="mt-2 text-xs underline">
                    {t('customerMerge.action.retry')}
                  </button>
                </Alert>
              ) : preview ? (
                <>
                  <div className="flex flex-col md:flex-row gap-3">
                    <SideCard side={preview.source} kind="source" />
                    <div className="self-center text-content-tertiary text-lg md:rotate-0 rotate-90">
                      →
                    </div>
                    <SideCard side={preview.target} kind="target" />
                  </div>

                  {warnings.length > 0 && (
                    <Alert data-no-jump="initial" variant="warning">
                      <p className="font-semibold mb-1">{t('customerMerge.impactTitle')}</p>
                      <ul className="list-disc list-inside space-y-0.5">
                        {warnings.map((w, i) => (
                          <li key={i}>{'key' in w ? t(w.key, w.params) : w.text}</li>
                        ))}
                      </ul>
                    </Alert>
                  )}

                  <div>
                    <label htmlFor="merge-reason" className="text-xs text-content-secondary mb-1 block">
                      {t('customerMerge.reason.label')}
                    </label>
                    <textarea
                      id="merge-reason"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      rows={3}
                      placeholder={t('customerMerge.reason.placeholder')}
                      className="w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content focus:ring-2 focus:ring-blue-500 outline-none resize-y"
                    />
                    {!guard.ok && guard.reason && (
                      <p className="text-xs accent-red mt-1">{guardDisplayReason}</p>
                    )}
                  </div>
                </>
              ) : null}
            </>
          )}

          {/* ══════ Step 3: 確認 ══════ */}
          {step === 3 && preview && (
            <>
              <Alert variant="error">
                <p className="font-bold">{t('customerMerge.confirm.irreversible')}</p>
                <p className="mt-1">
                  {t('customerMerge.confirm.summary', { source: preview.source.name, target: preview.target.name })}
                </p>
              </Alert>

              <div className="rounded-xl border border-line bg-surface-alt p-3">
                <p className="text-xs font-semibold text-content-secondary mb-2">{t('customerMerge.effects.title')}</p>
                <ul className="space-y-1.5">
                  {MERGE_EFFECTS.map((e, index) => (
                    <li key={e} className="flex items-start gap-2 text-sm text-content-secondary">
                      <span className="accent-blue mt-0.5 shrink-0">•</span>
                      <span>{t(`customerMerge.effects.${index + 1}` as TranslationKey)}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {warnings.length > 0 && (
                <Alert data-no-jump="initial" variant="warning">
                  <ul className="list-disc list-inside space-y-0.5">
                    {warnings.map((w, i) => (
                      <li key={i}>{'key' in w ? t(w.key, w.params) : w.text}</li>
                    ))}
                  </ul>
                </Alert>
              )}

              <div className="rounded-xl border border-line p-3">
                <p className="text-xs text-content-tertiary mb-1">{t('customerMerge.reason.short')}</p>
                <p className="text-sm text-content whitespace-pre-wrap break-words">{reason}</p>
              </div>
            </>
          )}
        </div>

        {/* フッター */}
        <div className="px-5 py-4 border-t border-line flex justify-between gap-3 shrink-0">
          <button
            onClick={step === 1 ? onClose : () => setStep((s) => (s === 3 ? 2 : 1))}
            className="px-5 py-2.5 rounded-xl text-sm font-medium text-content bg-surface-alt border border-line hover:bg-surface-hover transition-colors min-h-[44px]"
          >
            {t(step === 1 ? 'customerMerge.action.cancel' : 'customerMerge.action.back')}
          </button>

          {step === 1 && (
            <button
              onClick={() => setStep(2)}
              disabled={!canGoStep2}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-50 min-h-[44px]"
            >
              {t('customerMerge.action.toPreview')}
            </button>
          )}
          {step === 2 && (
            <button
              onClick={() => setStep(3)}
              disabled={!guard.ok}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-50 min-h-[44px]"
            >
              {t('customerMerge.action.toConfirm')}
            </button>
          )}
          {step === 3 && (
            <button
              onClick={() => setConfirmOpen(true)}
              disabled={!guard.ok || submitting}
              className="px-5 py-2.5 rounded-xl text-sm font-semibold bg-red-600 hover:bg-red-700 text-white transition-colors disabled:opacity-50 min-h-[44px]"
            >
              {submitting ? t('customerMerge.action.merging') : t('customerMerge.action.execute')}
            </button>
          )}
        </div>
      </div>

      {/* 最終確認（二重確認） */}
      <ConfirmDialog
        open={confirmOpen}
        onConfirm={handleSubmit}
        onCancel={() => setConfirmOpen(false)}
        title={t('customerMerge.final.title')}
        message={
          preview
            ? t('customerMerge.final.message', { source: preview.source.name, target: preview.target.name })
            : ''
        }
        variant="error"
        confirmText={submitting ? t('customerMerge.action.merging') : t('customerMerge.action.merge')}
      />
    </div>
  );
}
