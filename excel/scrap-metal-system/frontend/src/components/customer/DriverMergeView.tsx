import { useState } from 'react';
import { toast } from 'sonner';
import type { CustomerContact } from '../../types';
import { customerApi } from '../../api/customers';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import { type MergeField, idDocumentCount, mergePicks, mergePlan, slipCount, visitLabel } from '../../utils/driverManage';

/**
 * 重複の 2 人を見比べて 1 人にまとめる（D 草稿 Hoomyg7c9FbgttLtQKvYfF の「Merge」）。
 *
 * <ul>
 *   <li>残す方の既定は伝票の多い方（`defaultKeeper`）。「こちらを残す」で入れ替えられる</li>
 *   <li>同じ値・片方だけの欄は自動で取る。両方あって違う欄だけ選ばせる（既定は残す方）。欄の分け方は `mergePlan`＝後端 choose() と同じ順</li>
 *   <li>まとめても行は消さない（後端が merged_into を立てて名簿から外す）。写し・伝票は残す方へ寄せる。選ばなかった値は監査に残る</li>
 * </ul>
 */
export default function DriverMergeView({ customerId, group, target, source, onChange, onCancel, onMerged }: {
  customerId: number;
  group: CustomerContact[];
  target: CustomerContact;
  source: CustomerContact;
  onChange: (target: CustomerContact, source: CustomerContact) => void;
  onCancel: () => void;
  onMerged: (keeper: CustomerContact) => void;
}) {
  const { t } = useI18n();
  const [choices, setChoices] = useState<Partial<Record<MergeField, 'TARGET' | 'SOURCE'>>>({});
  const [busy, setBusy] = useState(false);
  const plan = mergePlan(target, source);

  const submit = async () => {
    setBusy(true);
    try {
      const { data } = await customerApi.mergeContacts(customerId, target.id, { sourceId: source.id, picks: mergePicks(plan, choices) });
      toast.success(t('driverManage.toast.merged', { name: data?.name ?? target.name }));
      onMerged(data ?? target);
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('driverManage.toast.mergeFailed')));
    } finally {
      setBusy(false);
    }
  };
  /* 入れ替えたら選び直し（残す方の既定へ戻す） */
  const swap = () => { setChoices({}); onChange(source, target); };
  const meta = (c: CustomerContact) => t('driverManage.merge.meta', { date: visitLabel(c.manage?.lastVisitDate) || '—', n: slipCount(c) });
  const cell = 'flex h-12 items-center border-t border-line px-4';

  return <div className="flex min-h-0 flex-1 flex-col md:flex-row" data-testid="driver-merge">
    <div className="flex w-full shrink-0 flex-col gap-3 border-line bg-surface-alt p-4 md:w-[340px] md:border-r">
      <span className="px-1 text-[13px] font-semibold text-amber-700 dark:text-amber-300">{t('driverManage.merge.group')}</span>
      <div className="flex flex-col gap-1 rounded-xl bg-amber-500/10 p-1.5 ring-1 ring-amber-300">
        {group.map(c => {
          const role = c.id === target.id ? 'keep' : c.id === source.id ? 'gone' : null;
          return <button key={c.id} type="button" data-testid={`driver-merge-member-${c.id}`} disabled={busy || role === 'keep'}
            onClick={() => { if (role == null) { setChoices({}); onChange(target, c); } }}
            className={`flex h-[60px] items-center gap-2.5 rounded-lg bg-surface-card px-3 text-left ${role ? 'ring-2 ring-[#0071e3]' : 'opacity-70 hover:opacity-100'}`}>
            <span className="flex min-w-0 flex-1 flex-col">
              <b className="truncate text-base text-content">{c.name}</b>
              <span className={`text-xs ${role === 'keep' ? 'text-blue-700 dark:text-blue-300' : 'text-content-tertiary'}`}>
                {t(role === 'keep' ? 'driverManage.merge.keep' : role === 'gone' ? 'driverManage.merge.gone' : 'driverManage.merge.notThisTime')}</span>
            </span>
            <span className="flex shrink-0 flex-col items-end text-xs text-content-tertiary">
              <span>{visitLabel(c.manage?.lastVisitDate)}</span><span>{t('driverManage.row.slips', { n: slipCount(c) })}</span></span>
          </button>;
        })}
      </div>
      <span className="px-1 text-[13px] leading-relaxed text-content-tertiary">{t('driverManage.merge.keeperHint')}</span>
    </div>

    <div className="flex min-w-0 flex-1 flex-col overflow-y-auto p-6">
      <b className="text-xl text-content" data-testid="driver-merge-title">{t('driverManage.merge.title', { name: target.name })}</b>
      <span className="mt-1 text-sm text-content-tertiary">{t('driverManage.merge.lead')}</span>
      <div className="mt-4 grid grid-cols-[88px_minmax(0,1fr)_minmax(0,1fr)] gap-x-3 text-[15px]">
        <span />
        <span className="flex h-16 flex-col justify-center rounded-t-xl bg-blue-500/10 px-4">
          <b className="text-blue-800 dark:text-blue-200">{t('driverManage.merge.keep')}</b><span className="text-xs text-content-secondary">{meta(target)}</span></span>
        <span className="flex h-16 items-center justify-between gap-2 rounded-t-xl bg-surface-alt px-4">
          <span className="flex min-w-0 flex-col"><b className="text-content">{t('driverManage.merge.goneLong')}</b>
            <span className="text-xs text-content-secondary">{meta(source)}</span></span>
          <button type="button" disabled={busy} onClick={swap} data-testid="driver-merge-swap"
            className="h-8 shrink-0 rounded-lg border border-line bg-surface-card px-2.5 text-xs text-content max-md:min-h-touch">{t('driverManage.merge.swap')}</button>
        </span>
        {plan.map(p => {
          const label = <span className={`${cell} px-0 text-content-secondary`}>{t(`driverManage.field.${p.field}` as never)}</span>;
          if (p.kind === 'choose') {
            const pick = choices[p.field] ?? 'TARGET';
            return [label, ...(['TARGET', 'SOURCE'] as const).map(side =>
              <label key={`${p.field}-${side}`} className={`${cell} cursor-pointer gap-2.5 ${side === 'TARGET' ? 'bg-blue-500/10' : 'bg-surface-alt'}`}>
                <input type="radio" name={`merge-${p.field}`} checked={pick === side} data-testid={`driver-merge-pick-${p.field}-${side}`}
                  onChange={() => setChoices(c => ({ ...c, [p.field]: side }))} />
                <span className="truncate text-content">{side === 'TARGET' ? p.target : p.source}</span>
              </label>)];
          }
          const keepText = p.kind === 'fromSource' ? t('driverManage.merge.fromSource', { value: p.source ?? '' })
            : p.kind === 'empty' ? t('driverManage.merge.empty') : p.target;
          return [label,
            <span key={`${p.field}-t`} className={`${cell} truncate bg-blue-500/10 ${p.kind === 'fromSource' ? 'text-emerald-700 dark:text-emerald-300' : p.kind === 'empty' ? 'text-content-tertiary' : 'text-content'}`}>{keepText}</span>,
            <span key={`${p.field}-s`} className={`${cell} truncate bg-surface-alt ${p.kind === 'same' || p.kind === 'empty' || p.kind === 'keep' ? 'text-content-tertiary' : 'text-content'}`}>
              {p.kind === 'same' ? t('driverManage.merge.same') : p.kind === 'keep' || p.kind === 'empty' ? t('driverManage.merge.empty') : p.source}</span>];
        })}
        <span className={`${cell} px-0 text-content-secondary`}>{t('driverManage.stat.docs')}</span>
        <span className={`${cell} bg-blue-500/10 text-content`}>{t('driverManage.count', { n: idDocumentCount(target) })}</span>
        <span className={`${cell} bg-surface-alt text-content`}>{idDocumentCount(source) ? t('driverManage.merge.docsMove', { n: idDocumentCount(source) }) : t('driverManage.count', { n: 0 })}</span>
        <span className={`${cell} px-0 text-content-secondary`}>{t('driverManage.stat.slips')}</span>
        <span className={`${cell} rounded-b-xl bg-blue-500/10 text-content`}>{t('driverManage.count', { n: slipCount(target) })}</span>
        <span className={`${cell} rounded-b-xl bg-surface-alt text-content`}>{slipCount(source) ? t('driverManage.merge.slipsMove', { n: slipCount(source) }) : t('driverManage.count', { n: 0 })}</span>
      </div>

      <div className="mt-4 flex flex-col gap-1.5 rounded-xl p-4 text-sm leading-relaxed text-content-secondary ring-1 ring-line">
        <b className="text-content">{t('driverManage.merge.afterTitle')}</b>
        <span>{t('driverManage.merge.after1', { name: target.name })}</span>
        <span>{t('driverManage.merge.after2')}</span>
        <span>{t('driverManage.merge.after3')}</span>
        <span>{t('driverManage.merge.after4')}</span>
      </div>

      <div className="mt-auto flex justify-end gap-3 pt-4">
        <button type="button" disabled={busy} onClick={onCancel} data-testid="driver-merge-cancel"
          className="h-12 rounded-xl border border-line bg-surface-card px-6 text-base text-content">{t('driverManage.merge.cancel')}</button>
        <button type="button" disabled={busy} onClick={() => void submit()} data-testid="driver-merge-submit"
          className="h-12 rounded-xl bg-[#0071e3] px-7 text-base font-semibold text-white disabled:opacity-45">
          {t(busy ? 'driverManage.merge.submitting' : 'driverManage.merge.submit')}</button>
      </div>
    </div>
  </div>;
}
