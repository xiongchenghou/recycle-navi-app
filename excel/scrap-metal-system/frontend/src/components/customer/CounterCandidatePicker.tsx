import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { customerApi } from '../../api/customers';
import type { Customer } from '../../types';

/**
 * 証件で複数の顧客に当たったとき（AMBIGUOUS）、その顧客を受付条に並べて<b>押せば選べる</b>ようにする
 * （大王 2026-09-29）。候補の判断は `ambiguousCandidateIds`、選んだ後は開単頁の通常の顧客選択と同じ道。
 *
 * <p>🔴 焦点を奪わない・自動で選ばない（受付条の規矩・09-25 裁定「多人一致なら出さない」）。</p>
 * <p>顧客番号を添える —— 同じ氏名・同じ住所の 2 件（控えの重複）を見分ける手掛かりはそれしか無く、
 * 後で「顧客統合」するときにも要る。</p>
 */
export default function CounterCandidatePicker({ candidateIds, selectedCustomerId, onPick, onDecline, disabled = false,
  mode = 'ambiguous' }: {
  /**
   * ambiguous = 証件で複数に当たった（控えの重複）／legacy = 誰にも当たらず、同じ車号に姓だけの以前のお客様が居る
   * （押すと保存で主档を証件の全名へ補う・大王 2026-09-29）
   */
  mode?: 'ambiguous' | 'legacy' | 'document';
  /** legacy だけ: 「別の方（新規登録）」 */
  onDecline?: () => void;
  candidateIds: number[];
  selectedCustomerId?: number | null;
  onPick: (customer: Customer) => Promise<void> | void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const key = candidateIds.join(',');
  const [loaded, setLoaded] = useState<{ key: string; customers: Customer[]; failed: number[] } | null>(null);
  /** 「改選」を押すまで、選び終えた候補は 1 行に畳む（Q-20261008-11「候補を全部出し続けるのは無理」） */
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!key) return;
    let alive = true;
    const ids = key.split(',').map(Number);
    void Promise.all(ids.map((id) => customerApi.getById(id).then((r) => r.data).catch(() => null)))
      .then((rows) => {
        if (!alive) return;
        setLoaded({
          key,
          customers: rows.filter((c): c is Customer => c != null),
          failed: ids.filter((_, i) => rows[i] == null),
        });
      });
    return () => { alive = false; };
  }, [key]);

  if (!key || loaded?.key !== key) return null;
  const chosen = loaded.customers.find((c) => c.id === selectedCustomerId);
  // 🔴 document（NEEDS_CHOICE の確認待ち）は畳まない: 選択中の客を「確認する」操作そのものが要るので、隠すと署名へ進めなくなる
  if (chosen && !expanded && mode !== 'document') {
    return (
      <p className="mt-1 flex flex-wrap items-center gap-2 text-sm" data-testid="counter-strip-candidates-collapsed">
        <span className="font-bold text-emerald-800 dark:text-emerald-300">
          {t('counterStrip.candidates.resolved', { name: chosen.name || '—', id: chosen.id })}
        </span>
        <button type="button" disabled={disabled} onClick={() => setExpanded(true)}
          className="rounded border border-line px-2 py-0.5 text-sm font-bold max-md:min-h-touch" data-testid="counter-strip-candidates-change">
          {t('counterStrip.candidates.change')}
        </button>
      </p>
    );
  }
  return (
    <div className="mt-1 flex flex-col gap-1" data-testid={mode === 'document' ? 'counter-strip-document-candidates' : mode === 'legacy' ? 'counter-strip-legacy' : 'counter-strip-candidates'}>
      <div className="flex flex-wrap gap-2">
        {loaded.customers.map((c) => {
          const selected = selectedCustomerId === c.id;
          return (
            <button
              key={c.id}
              type="button"
              disabled={disabled || (selected && mode !== 'document')}
              onClick={() => void onPick(c)}
              className={`rounded border px-3 py-1 text-left text-sm max-md:min-h-touch disabled:cursor-default ${
                selected
                  ? 'border-emerald-500 bg-emerald-50 font-bold text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300'
                  : 'border-amber-400 bg-white text-content hover:bg-amber-50 dark:bg-gray-800 dark:hover:bg-amber-950/30'}`}
              data-testid={mode === 'document' ? 'counter-strip-document-candidate' : 'counter-strip-candidate'}
              data-customer-id={c.id}
              aria-pressed={selected}
            >
              <span className="font-bold">{c.name || '—'}</span>
              <span className="ml-2 text-content-secondary">No.{c.id}</span>
              {c.plateNo && <span className="ml-2 text-content-secondary">🚗 {c.plateNo}</span>}
              <span className="block text-xs text-content-secondary">
                {c.address?.trim() || t('counterStrip.candidates.noAddress')}
              </span>
              {selected && <span className="block text-xs">{t('counterStrip.candidates.selected')}</span>}
              {mode === 'document' && <span className="block font-bold text-blue-700 dark:text-blue-300">{t('counterStrip.documentChoice.review')}</span>}
            </button>
          );
        })}
        {mode === 'legacy' && onDecline && (
          <button
            type="button"
            disabled={disabled}
            onClick={onDecline}
            className="rounded border border-line bg-white px-3 py-1 text-sm text-content max-md:min-h-touch dark:bg-gray-800"
            data-testid="counter-strip-legacy-decline"
          >
            {t('counterStrip.legacy.decline')}
          </button>
        )}
      </div>
      {loaded.failed.length > 0 && (
        <p data-no-jump="initial" className="text-xs text-amber-700 dark:text-amber-400" data-testid="counter-strip-candidates-failed">
          {t('counterStrip.candidates.loadFailed', { ids: loaded.failed.join('・') })}
        </p>
      )}
      <p className="text-xs text-content-secondary">
        {t(mode === 'document' ? 'counterStrip.documentChoice.hint' : mode === 'legacy' ? 'counterStrip.legacy.hint' : 'counterStrip.candidates.hint')}
      </p>
    </div>
  );
}
