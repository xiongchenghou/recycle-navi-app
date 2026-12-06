import { useEffect, useState, useCallback } from 'react';
import { toast } from 'sonner';
import { slipDraftApi } from '../api/slipDrafts';
import { getApiErrorMessage } from '../api/client';
import type { SlipDraft } from '../types';
import { useI18n } from '../i18n/useI18n';
import ConfirmDialog from './ConfirmDialog';
import TempSlipRecords from './slip/TempSlipRecords';
import { useTempSlipRecords } from './slip/useTempSlipRecords';
import type { TempSlipView } from '../api/tempSlips';
import { useLayer } from '../hooks/useLayer';
import { isTopLayer } from '../utils/layerStack';
import { takePendingDraft } from '../utils/slipDraftSave';

const DRAFT_LIST_LAYER = 'draft-list-dialog';

type Translate = ReturnType<typeof useI18n>['t'];

interface Props {
  open: boolean;
  onClose: () => void;
  /** 下書きを開く。payloadJson は一覧に含まれないので、この中で取得してから渡す */
  onOpenDraft: (draftId: number, version: number, payloadJson: string, kind?: 'MANUAL' | 'AUTO') => void;
  /**
   * 仮一時記録（一時計量票）から正式開単へ続ける。渡されたときだけ「仮一時記録」の頁を出す
   * （渡さない呼び出しでは頁ごと出さない＝押しても何も起きない釦を作らない）。
   */
  onContinueTemp?: (view: TempSlipView) => void;
}

/**
 * 「3分前」「2時間前」— 下書きは鮮度が判断材料なので絶対時刻より相対表示が読みやすい。
 *
 * <p>React の外なので {@link useI18n} を呼べない。訳す文言は<b>描画側から t を渡す</b>
 * （この repo の既定作法: 純関数は字面を組み立てない）。</p>
 */
function timeAgo(iso: string | undefined, t: Translate): string {
  if (!iso) return '';
  const ms = new Date(iso.replace(' ', 'T')).getTime();
  if (Number.isNaN(ms)) return '';
  const min = Math.floor((Date.now() - ms) / 60000);
  if (min < 1) return t('ui.draft.justNow');
  if (min < 60) return t('ui.draft.minutesAgo', { count: min });
  const h = Math.floor(min / 60);
  if (h < 24) return t('ui.draft.hoursAgo', { count: h });
  return t('ui.draft.daysAgo', { count: Math.floor(h / 24) });
}

/**
 * 保存した下書きの一覧（V18）。
 *
 * 下書きはサーバーに置かれるので、別の端末で続きを入力できる。
 * 伝票番号はまだ発行されていないため、番号ではなく「車号・顧客名・更新時刻」で見分ける。
 */
export default function DraftListDialog({ open, onClose, onOpenDraft, onContinueTemp }: Props) {
  const { t } = useI18n();
  const [tab, setTab] = useState<'draft' | 'temp'>('draft');
  const temp = useTempSlipRecords(open && !!onContinueTemp);
  const [drafts, setDrafts] = useState<SlipDraft[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [pendingDelete, setPendingDelete] = useState<SlipDraft | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await slipDraftApi.list();
      setDrafts(res.data);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('ui.draft.loadFailed')));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  // 開くたびに草稿の頁から（前回の頁を引きずらない）
  useEffect(() => {
    if (open) setTab('draft');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // 🔴 自分が最前面のときだけ閉じる。記録一覧の上に「伝票 № で転記済みにする」等の層が開いていたら、
    // Escape はその層だけを閉じる（1 回で 2 段閉じない・utils/layerStack.ts）
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && isTopLayer(DRAFT_LIST_LAYER)) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  useLayer(DRAFT_LIST_LAYER, open);

  const handleOpen = async (d: SlipDraft) => {
    setBusyId(d.id);
    if (d.pendingRound != null) {
      // 待ち（V179）は「続けて入れる」と同じ口で開く —— 持ち主の印を替えないと、元のタブと 2 枚で同じ伝票を書ける
      const res = await takePendingDraft(d);
      setBusyId(null);
      if (res.ok) onClose();
      else toast.error(res.error);
      return;
    }
    try {
      // 一覧は payloadJson を返さない（数十件×明細のJSONを毎回運ばないため）
      const full = await slipDraftApi.get(d.id);
      onOpenDraft(d.id, full.data.version, full.data.payloadJson, full.data.kind === 'AUTO' ? 'AUTO' : 'MANUAL');
      onClose();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('ui.draft.openFailed')));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (d: SlipDraft) => {
    setBusyId(d.id);
    try {
      await slipDraftApi.remove(d.id);
      setDrafts(prev => prev.filter(x => x.id !== d.id));
      setPendingDelete(null);
      toast.success(t('ui.draft.discarded'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('ui.draft.discardFailed')));
    } finally {
      setBusyId(null);
    }
  };

  if (!open) return null;

  const pendingDeleteLabel = pendingDelete
    ? [pendingDelete.plateNo || t('ui.common.noPlateNo'), pendingDelete.customerName].filter(Boolean).join(' / ')
    : '';

  return (<>
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-20">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/40"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="draft-list-title"
        className={`relative w-full ${tab === 'temp' ? 'max-w-4xl' : 'max-w-lg'} rounded-xl bg-surface-card shadow-2xl border border-line overflow-hidden`}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-line">
          <div>
            <h2 id="draft-list-title" className="text-base font-bold text-content">{t('ui.common.draft')}</h2>
            <p className="text-[11px] text-content-tertiary mt-0.5">
              {t('ui.draft.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('ui.dialog.closeEsc')}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-content-tertiary hover:bg-surface-hover"
            title={t('ui.dialog.closeEsc')}
          >
            <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>
        </div>

        {onContinueTemp && (
          <div role="tablist" className="flex gap-6 px-5 border-b border-line">
            {([['draft', t('tempSlip.tab.draft')], ['temp', `${t('tempSlip.tab.records')} (${temp.rows.length})`]] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                data-testid={`draft-dialog-tab-${key}`}
                onClick={() => setTab(key)}
                className={`py-2.5 px-1 text-sm font-semibold border-b-2 -mb-px max-md:min-h-touch ${
                  tab === key ? 'text-content border-blue-600' : 'text-content-tertiary border-transparent hover:text-content-secondary'}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {tab === 'temp' && onContinueTemp ? (
          <div className="max-h-[60vh] overflow-auto">
            <TempSlipRecords rows={temp.rows} loading={temp.loading} failed={temp.failed}
              onContinue={onContinueTemp} onClose={onClose} onChanged={() => { void temp.reload(); }} />
          </div>
        ) : (
        <div className="max-h-[60vh] overflow-auto">
          {loading ? (
            <div className="px-5 py-10 text-center text-sm text-content-tertiary">{t('ledger.list.loading')}</div>
          ) : drafts.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <p className="text-sm text-content-secondary">{t('ui.draft.empty')}</p>
              <p className="text-[11px] text-content-tertiary mt-1.5">
                {t('ui.draft.emptyHint')}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {drafts.map(d => (
                <li key={d.id} className="flex items-center gap-3 px-5 py-3 hover:bg-surface-hover">
                  <button
                    type="button"
                    onClick={() => handleOpen(d)}
                    disabled={busyId === d.id}
                    className="flex-1 min-w-0 text-left disabled:opacity-50"
                  >
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono font-bold text-content tabular-nums">
                        {d.plateNo || t('ui.common.noPlateNo')}
                      </span>
                      <span className="truncate text-sm text-content-secondary">
                        {d.customerName || t('ledger.list.noCustomerName')}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-content-tertiary">
                      {/* V179: 待ちは全員の「⏸ 待合算」にも出る・自動控えは人が保存していない */}
                      {d.pendingRound != null ? (
                        <span className="font-semibold text-amber-800 dark:text-amber-200">{t('secondWeigh.draftList.pending', { n: d.pendingRound })}</span>
                      ) : d.kind === 'AUTO' ? <span>{t('secondWeigh.draftList.auto')}</span> : null}
                      <span>{d.itemCount > 0 ? t('ui.draft.itemCount', { count: d.itemCount }) : t('ui.draft.noItems')}</span>
                      {d.totalAmount != null && d.totalAmount !== 0 && (
                        <span className="tabular-nums">¥{d.totalAmount.toLocaleString()}</span>
                      )}
                      <span>{timeAgo(d.updatedAt, t)}</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDelete(d)}
                    disabled={busyId === d.id}
                    aria-label={t('ui.draft.discardTooltip')}
                    className="shrink-0 w-8 h-8 flex items-center justify-center rounded-lg text-content-tertiary hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50"
                    title={t('ui.draft.discardTooltip')}
                  >
                    <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" />
                    </svg>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        )}
      </div>
    </div>
    <ConfirmDialog
      open={pendingDelete != null}
      title={t('ui.draft.discardConfirmTitle')}
      message={t('ui.draft.discardConfirmMessage', { label: pendingDeleteLabel })}
      variant="error"
      confirmText={t('ui.draft.discardConfirmAction')}
      busy={pendingDelete != null && busyId === pendingDelete.id}
      onCancel={() => setPendingDelete(null)}
      onConfirm={() => { if (pendingDelete) void handleDelete(pendingDelete); }}
    />
  </>);
}
