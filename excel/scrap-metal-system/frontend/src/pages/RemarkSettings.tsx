import { useState, useEffect, useCallback } from 'react';
import type { CommonRemark } from '../types';
import { remarkApi } from '../api/remarks';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../api/client';
import { Skeleton } from '../components/ui';
import PageHeader from '../components/PageHeader';
import { useConfirm } from '../hooks/useConfirm';
import { useI18n } from '../i18n/useI18n';
import { useIsMobile } from '../hooks/useIsMobile';

export default function RemarkSettings() {
  const { locale, t } = useI18n();
  const isMobile = useIsMobile();
  const [remarks, setRemarks] = useState<CommonRemark[]>([]);
  const [loading, setLoading] = useState(true);
  const [newText, setNewText] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editText, setEditText] = useState('');

  const loadRemarks = useCallback(async () => {
    try {
      const res = await remarkApi.getAll();
      setRemarks(res.data);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('remarks.error.load')));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadRemarks();
  }, [loadRemarks]);

  const handleAdd = async () => {
    const text = newText.trim();
    if (!text) return;
    try {
      await remarkApi.create(text);
      setNewText('');
      toast.success(t('remarks.success.add'));
      loadRemarks();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('remarks.error.add')));
    }
  };

  const handleUpdate = async (id: number) => {
    const text = editText.trim();
    if (!text) return;
    try {
      await remarkApi.update(id, text);
      setEditingId(null);
      setEditText('');
      toast.success(t('remarks.success.update'));
      loadRemarks();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('remarks.error.update')));
    }
  };

  const { ask, dialog } = useConfirm();
  const handleDelete = async (id: number) => {
    if (!(await ask({
      variant: 'error',
      title: t('remarks.confirm.deleteTitle'),
      message: t('remarks.confirm.deleteBody'),
      cancelText: t('ui.confirm.stop'),
      confirmText: t('remarks.confirm.deleteOk'),
    }))) return;
    try {
      await remarkApi.delete(id);
      toast.success(t('remarks.success.delete'));
      loadRemarks();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('remarks.error.delete')));
    }
  };

  const startEdit = (r: CommonRemark) => {
    setEditingId(r.id);
    setEditText(r.text);
  };

  const countLabel = t('remarks.count', { count: remarks.length.toLocaleString(locale) });
  const lastUsed = (value?: string | null) => value
    ? new Date(value).toLocaleString(locale, {
        timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false,
      })
    : '—';

  return (
    <div className="system-page" data-system-page="RemarkSettings">
      {dialog}
      <PageHeader title={t('remarks.title')} subtitle={t('remarks.registered', { count: remarks.length.toLocaleString(locale) })} />
      <div className="px-4 pb-8 md:px-6 [@media(min-width:768px)_and_(pointer:fine)]:pb-6 max-w-[1600px] space-y-5">
      {/* ── Add new ── */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm p-5">
        <h2 className="system-section-title text-sm font-semibold text-content-secondary mb-3">{t('remarks.addTitle')}</h2>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
            className="system-field flex-1 border border-line bg-surface-alt text-content rounded-lg px-3 py-2 text-sm min-h-[44px]    transition-colors"
            aria-label={t('remarks.newText')}
            placeholder={t('remarks.newText')}
          />
          <button
            onClick={handleAdd}
            disabled={!newText.trim()}
            className="system-action bg-blue-600 text-white px-5 py-2 rounded-lg text-sm font-medium shadow-sm hover:bg-blue-700 disabled:opacity-50 transition-colors min-h-[44px]"
          >
            {t('remarks.add')}
          </button>
        </div>
      </div>

      {/* ── List ── */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm overflow-hidden">
        <div className="px-5 py-3 bg-surface-alt border-b border-line">
          <h2 className="system-section-title text-sm font-semibold text-content">{t('remarks.listTitle', { count: countLabel })}</h2>
        </div>

        {loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-10 rounded-lg" />
            ))}
          </div>
        ) : remarks.length === 0 ? (
          <div className="p-12 text-center">
            <svg
              className="mx-auto h-12 w-12 text-content-tertiary"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z"
              />
            </svg>
            <p className="mt-2 text-sm text-content-tertiary">{t('remarks.empty')}</p>
          </div>
        ) : isMobile ? (
          <div className="divide-y t-divide">
            {remarks.map((r) => (
              <article key={r.id} className="p-4 space-y-3">
                {editingId === r.id ? (
                  <input
                    type="text"
                    value={editText}
                    onChange={(e) => setEditText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleUpdate(r.id);
                      if (e.key === 'Escape') setEditingId(null);
                    }}
                    aria-label={t('remarks.editText')}
                    className="system-field w-full border border-line bg-surface-alt text-content rounded-lg px-3 py-2 text-base min-h-12 transition-colors"
                    autoFocus
                  />
                ) : (
                  <p className="text-base font-medium leading-relaxed text-content break-words">{r.text}</p>
                )}
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                  <dt className="text-content-tertiary">{t('remarks.useCount')}</dt>
                  <dd className="text-content-secondary tabular-nums">{t('remarks.useCountValue', { count: r.useCount.toLocaleString(locale) })}</dd>
                  <dt className="text-content-tertiary">{t('remarks.lastUsed')}</dt>
                  <dd className="text-content-secondary tabular-nums">{lastUsed(r.lastUsed)}</dd>
                </dl>
                <div className="grid grid-cols-2 gap-2">
                  {editingId === r.id ? (
                    <>
                      <button onClick={() => handleUpdate(r.id)} disabled={!editText.trim()} className="system-action min-h-12 rounded-lg bg-emerald-600 px-3 text-sm font-semibold text-white disabled:opacity-50">{t('remarks.save')}</button>
                      <button onClick={() => setEditingId(null)} className="system-action min-h-12 rounded-lg border border-line bg-surface-alt px-3 text-sm text-content">{t('remarks.cancel')}</button>
                    </>
                  ) : (
                    <>
                      <button onClick={() => startEdit(r)} className="system-action min-h-12 rounded-lg border border-line bg-surface-alt px-3 text-sm font-medium text-blue-600 dark:text-blue-300">{t('remarks.edit')}</button>
                      <button onClick={() => handleDelete(r.id)} className="system-action min-h-12 rounded-lg border border-red-500/30 bg-red-500/5 px-3 text-sm font-medium text-red-600 dark:text-red-300">{t('remarks.delete')}</button>
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="system-data-region overflow-x-auto">
            <table className="system-table w-full text-sm min-w-[500px]">
              <thead>
                <tr className="bg-surface-alt text-xs font-semibold text-content-secondary uppercase tracking-wider">
                  <th className="px-3 md:px-5 py-3 text-left">{t('remarks.text')}</th>
                  <th className="px-3 md:px-4 py-3 text-right w-20 md:w-24">{t('remarks.useCount')}</th>
                  <th className="px-3 md:px-4 py-3 text-right w-32 md:w-40 hidden md:table-cell">{t('remarks.lastUsed')}</th>
                  <th className="px-3 md:px-4 py-3 w-28 md:w-36"></th>
                </tr>
              </thead>
              <tbody className="divide-y t-divide">
                {remarks.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-hover transition-colors">
                    <td className="px-3 md:px-5 py-3">
                      {editingId === r.id ? (
                        <input
                          type="text"
                          value={editText}
                          onChange={(e) => setEditText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleUpdate(r.id);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          className="system-field w-full border border-line bg-surface-alt text-content rounded-lg px-2 py-1 text-sm min-h-[44px]    transition-colors"
                          aria-label={t('remarks.editText')}
                          autoFocus
                        />
                      ) : (
                        <span className="text-content">{r.text}</span>
                      )}
                    </td>
                    <td className="px-3 md:px-4 py-3 text-right text-content-secondary">{t('remarks.useCountValue', { count: r.useCount.toLocaleString(locale) })}</td>
                    <td className="px-3 md:px-4 py-3 text-right text-content-tertiary text-xs hidden md:table-cell">
                      {lastUsed(r.lastUsed)}
                    </td>
                    <td className="px-3 md:px-4 py-3 text-right">
                      {editingId === r.id ? (
                        <div className="flex gap-1.5 justify-end">
                          <button
                            onClick={() => handleUpdate(r.id)}
                            className="system-action text-xs bg-emerald-500 text-white px-3 py-1.5 rounded-lg hover:bg-emerald-600 transition-colors shadow-sm"
                          >
                            {t('remarks.save')}
                          </button>
                          <button
                            onClick={() => setEditingId(null)}
                            className="system-action text-xs bg-surface-alt text-content px-3 py-1.5 rounded-lg hover:bg-surface-hover transition-colors"
                          >
                            {t('remarks.cancel')}
                          </button>
                        </div>
                      ) : (
                        <div className="flex gap-1.5 justify-end">
                          <button
                            onClick={() => startEdit(r)}
                            className="system-action text-xs text-blue-600 hover:text-blue-800 px-2 py-1.5 rounded-lg hover:bg-surface-hover transition-colors"
                          >
                            {t('remarks.edit')}
                          </button>
                          <button
                            onClick={() => handleDelete(r.id)}
                            className="system-action text-xs text-red-500 hover:text-red-700 px-2 py-1.5 rounded-lg hover:bg-red-500/10 transition-colors"
                          >
                            {t('remarks.delete')}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
