import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import Modal from './ui/Modal';
import { useI18n } from '../i18n/useI18n';
import { getApiErrorMessage } from '../api/client';
import { slipApi, type SlipCustomerReassignContext } from '../api/slips';
import { customerApi } from '../api/customers';
import type { Customer } from '../types';

interface Props {
  slipId: number;
  onClose: () => void;
  /** 付け替えた後（一覧と詳細を読み直す） */
  onDone: () => void;
}

type Choice = { id: number; name: string } | { create: string };

/**
 * 伝票の「お客様を付け替える」（大王 2026-10-15 草稿 v2）。車号の打ち間違いは当場で誰にも分からないので、
 * 後から<b>人が</b>正しいお客様を選ぶ。系统は自分で選ばない（候補を並べるだけ・既定の選択も無し）。
 *
 * <p>止める理由・動くもの・動かないものの正本は後端 {@code SlipCustomerReassignService}。
 * ここは理由をそのまま見せるだけで、条件を書き足さない。</p>
 */
export default function SlipCustomerReassignDialog({ slipId, onClose, onDone }: Props) {
  const { t } = useI18n();
  const [context, setContext] = useState<SlipCustomerReassignContext | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Customer[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    slipApi.getCustomerReassignContext(slipId)
      .then(res => { if (alive) setContext(res.data); })
      .catch(err => { toast.error(getApiErrorMessage(err, t('reassign.error.load'))); onClose(); });
    return () => { alive = false; };
  }, [slipId, t, onClose]);

  const search = async () => {
    const q = query.trim();
    if (!q) return;
    try {
      const res = await customerApi.search(q, 0, 20);
      setResults((res.data.data ?? []).filter(c => c.id !== context?.customerId));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('reassign.error.search')));
    }
  };

  const submit = async () => {
    if (!context || !choice || busy) return;
    setBusy(true);
    try {
      let targetId: number;
      if ('create' in choice) {
        const created = await customerApi.create({ name: choice.create });
        targetId = created.data.id;
        // 作った档案を選んだ状態へ置き換える —— 次の付け替えが失敗して押し直しても、同じ名前の空档案をもう 1 つ作らない
        setChoice({ id: targetId, name: choice.create });
      } else {
        targetId = choice.id;
      }
      await slipApi.reassignCustomer(slipId, targetId, context.version);
      toast.success(t('reassign.done', { slipNo: context.slipNo }));
      onDone();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('reassign.error.save')));
    } finally {
      setBusy(false);
    }
  };

  const title = context ? t('reassign.title', { slipNo: context.slipNo }) : t('reassign.titleLoading');
  const isOn = (id: number) => choice != null && 'id' in choice && choice.id === id;
  const pill = (on: boolean) => `min-h-[36px] rounded-lg border px-3 text-sm ${on
    ? 'border-blue-600 bg-blue-600 text-white' : 'border-line text-content hover:bg-surface-hover'}`;
  const candidates = context?.sameNameCandidates?.filter(c => c.id !== context.customerId) ?? [];

  return (
    <Modal title={title} ariaLabel={title} maxWidth="max-w-xl" onClose={onClose}>
      <div className="space-y-4 p-4 md:p-5" data-testid="slip-customer-reassign-dialog">
        {!context ? <p className="text-sm text-content-secondary">{t('reassign.loading')}</p> : (
          <>
            <p className="text-sm text-content">
              {t('reassign.current', { name: context.customerName || '—', plate: context.plateNo || '—' })}
            </p>

            {context.blockedReason ? (
              <p className="system-note rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm accent-amber" data-testid="reassign-blocked">
                {context.blockedReason}
              </p>
            ) : (
              <>
                {context.visitorName && (
                  <div className="space-y-2 rounded-lg border border-line p-3">
                    <p className="text-sm text-content">
                      {t(context.visitorHasDocument ? 'reassign.visitorWithDoc' : 'reassign.visitor', { name: context.visitorName })}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {candidates.map(c => (
                        <button key={c.id} type="button" className={pill(isOn(c.id))} data-testid="reassign-candidate"
                          onClick={() => setChoice({ id: c.id, name: c.name })}>
                          {t('reassign.candidate', { name: c.name, plate: c.plateNo || t('reassign.noPlate'),
                            last: c.lastTransactionAt ? c.lastTransactionAt.slice(0, 10) : '—' })}
                        </button>
                      ))}
                      <button type="button" data-testid="reassign-create"
                        className={pill(choice != null && 'create' in choice)}
                        onClick={() => setChoice({ create: context.visitorName! })}>
                        {t('reassign.createNew', { name: context.visitorName })}
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2 rounded-lg border border-line p-3">
                  <p className="text-sm text-content">{t('reassign.searchOther')}</p>
                  <div className="flex gap-2">
                    <input value={query} onChange={e => setQuery(e.target.value)} data-testid="reassign-search"
                      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void search(); } }}
                      placeholder={t('reassign.searchPlaceholder')}
                      className="min-h-[36px] flex-1 rounded-lg border border-line bg-surface px-3 text-sm text-content" />
                    <button type="button" onClick={() => void search()} className={pill(false)}>{t('reassign.search')}</button>
                  </div>
                  {results.length > 0 && (
                    <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                      {results.map(c => (
                        <button key={c.id} type="button" className={pill(isOn(c.id))}
                          onClick={() => setChoice({ id: c.id, name: c.name })}>
                          {t('reassign.candidate', { name: c.name, plate: c.plateNo || t('reassign.noPlate'),
                            last: c.lastTransactionAt ? String(c.lastTransactionAt).slice(0, 10) : '—' })}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <p className="text-xs leading-relaxed text-content-secondary">{t('reassign.explain', { name: context.customerName || '—' })}</p>
              </>
            )}

            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="min-h-[44px] rounded-lg border border-line px-4 text-sm font-semibold text-content">
                {t('reassign.cancel')}
              </button>
              {!context.blockedReason && (
                <button type="button" disabled={!choice || busy} onClick={() => void submit()} data-testid="reassign-submit"
                  className="min-h-[44px] rounded-lg bg-blue-600 px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">
                  {choice ? t('reassign.submitTo', { name: 'create' in choice ? choice.create : choice.name }) : t('reassign.submit')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
