import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n';
import { productApi } from '../api/products';
import { productSelectorTemplatesApi } from '../api/productSelectorTemplates';
import {
  filterChangeLog, mergeChangeLog, parseCategoryReason, undoOfRow,
  type ChangeLogFilter, type ChangeLogRow, type ChangeLogUndo, type ChangeLogUndoContext,
} from '../utils/productSelectorChangeLog';
import { formatSavedAt, revertedFromOf } from '../utils/productSelectorTemplateDiff';
import { formatYen } from '../utils/money';

/** 商品選択から渡す「記録から元に戻す」の口（無ければ戻す釦は出さない） */
export interface ChangeLogHost extends ChangeLogUndoContext {
  undoRecat: (productId: number, toCategory: string) => Promise<void>;
  undoRemove: (productId: number) => Promise<void>;
}

/** 品目マスタは直近 90 日（後端の上限）・模板は新しい 200 件（後端の上限） */
const PRODUCT_DAYS = 90;
const TEMPLATE_EVENTS = 200;

type Load = { state: 'loading' } | { state: 'ready'; rows: ChangeLogRow[]; partial: boolean } | { state: 'failed' };

/**
 * 外観の面板に重ねる「変更履歴」（裁定 201〔仮番〕第 2 期 ⑥・D 草稿 tabLog）。
 * 戻した行はその場で「戻しました」に差し替える（読み直して行を上に足すと一覧が動く＝裁定 111）。
 */
export default function ProductSelectorChangeLog({ host }: { host?: ChangeLogHost }) {
  const { t } = useI18n();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [filter, setFilter] = useState<ChangeLogFilter>('all');
  const [done, setDone] = useState<Record<string, 'ok' | 'err' | 'busy'>>({});

  useEffect(() => {
    let alive = true;
    void Promise.allSettled([
      // 同期で投げても（読めない扱いにして）面板を落とさない
      Promise.resolve().then(() => productSelectorTemplatesApi.events(TEMPLATE_EVENTS)),
      Promise.resolve().then(() => productApi.getRecentProductChanges(PRODUCT_DAYS)).then((r) => (Array.isArray(r?.data) ? r.data : [])),
    ]).then(([ev, ch]) => {
      if (!alive) return;
      if (ev.status === 'rejected' && ch.status === 'rejected') { setLoad({ state: 'failed' }); return; }
      setLoad({
        state: 'ready',
        rows: mergeChangeLog(ev.status === 'fulfilled' ? ev.value : [], ch.status === 'fulfilled' ? ch.value : []),
        partial: ev.status === 'rejected' || ch.status === 'rejected',
      });
    });
    return () => { alive = false; };
  }, []);

  const rows = useMemo(() => (load.state === 'ready' ? load.rows : []), [load]);
  const shown = useMemo(() => filterChangeLog(rows, filter), [rows, filter]);

  const run = async (row: ChangeLogRow, u: ChangeLogUndo) => {
    if (!host || done[row.key]) return;
    setDone((d) => ({ ...d, [row.key]: 'busy' }));
    try {
      if (u.kind === 'recat') await host.undoRecat(u.productId, u.to);
      else await host.undoRemove(u.productId);
      setDone((d) => ({ ...d, [row.key]: 'ok' }));
    } catch {
      setDone((d) => ({ ...d, [row.key]: 'err' }));
    }
  };

  const catLabel = (c: string) => c || t('ui.productSelector.log.uncategorized');
  const textOf = (r: ChangeLogRow): string => {
    if (r.source === 'tpl') {
      const known = ['CREATE', 'IMPORT', 'SAVE', 'RENAME', 'LOCK', 'UNLOCK', 'DELETE', 'RESTORE'];
      const name = r.templateName || t('ui.productSelector.tpl.unnamed');
      if (r.kind === 'REVERT') {
        const from = r.detail ? revertedFromOf(r.detail) : null;
        return from != null
          ? t('ui.productSelector.log.tpl.REVERT', { name, from, v: r.versionNo ?? '' })
          : t('ui.productSelector.log.tpl.SAVE', { name, v: r.versionNo ?? '' });
      }
      if (known.includes(r.kind)) {
        return t(`ui.productSelector.log.tpl.${r.kind}` as TranslationKey, { name, v: r.versionNo ?? '', detail: r.detail ?? name });
      }
      return t('ui.productSelector.log.tpl.other', { name, kind: r.kind });
    }
    if (r.changeType === 'CATEGORY') {
      const c = parseCategoryReason(r.reason);
      return c
        ? t('ui.productSelector.log.prod.CATEGORY', { name: r.productName, from: catLabel(c.from), to: catLabel(c.to) })
        : `${r.productName}：${r.reason ?? ''}`;
    }
    if (r.changeType === 'DEACTIVATE' || r.changeType === 'ACTIVATE') {
      return t(`ui.productSelector.log.prod.${r.changeType}` as TranslationKey, { name: r.productName });
    }
    if (r.changeType === 'SALE_PRICE') {
      const base = t('ui.productSelector.log.prod.SALE_PRICE', { name: r.productName });
      return r.reason ? `${base}（${r.reason}）` : base;
    }
    return t('ui.productSelector.log.prod.PRICE', { name: r.productName, old: formatYen(r.oldPrice), new: formatYen(r.newPrice) });
  };
  const subOf = (r: ChangeLogRow) =>
    [r.who || t('ui.productSelector.tpl.unsigned'), r.source === 'tpl' ? r.browser : undefined].filter(Boolean).join(' · ');

  const seg: Array<[ChangeLogFilter, TranslationKey]> = [
    ['all', 'ui.productSelector.log.filter.all'],
    ['tpl', 'ui.productSelector.log.filter.tpl'],
    ['prod', 'ui.productSelector.log.filter.prod'],
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="ps-log">
      <div role="group" aria-label={t('ui.productSelector.log.filterAria')} className="flex shrink-0 gap-1 rounded-lg bg-surface-alt p-0.5">
        {seg.map(([f, key]) => (
          <button
            key={f}
            type="button"
            data-testid={`ps-log-f-${f}`}
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`h-8 flex-1 truncate rounded-md px-2 text-xs font-semibold ${filter === f ? 'bg-surface-card text-content shadow-sm' : 'text-content-secondary hover:bg-surface-hover'}`}
          >
            {t(key)}
          </button>
        ))}
      </div>
      {/* 読み込みの状態は一覧の頭の 1 行の枠に（出入りで下を動かさない） */}
      <p className="mt-1 h-4 shrink-0 truncate text-[11px] text-content-secondary" data-testid="ps-log-state">
        {load.state === 'loading' ? t('ui.productSelector.log.loading')
          : load.state === 'failed' ? t('ui.productSelector.log.failed')
            : load.partial ? t('ui.productSelector.log.partial')
              : shown.length === 0 ? t('ui.productSelector.log.empty') : ''}
      </p>
      <div className="mt-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-1">
        {shown.map((r) => {
          const u = host ? undoOfRow(r, rows, host) : null;
          const st = done[r.key];
          return (
            <div key={r.key} className="flex items-center gap-2 rounded-lg px-1 py-1" data-testid={`ps-log-row-${r.key}`} data-source={r.source}>
              <time className="w-[4.75rem] shrink-0 text-[11px] tabular-nums text-content-secondary">{formatSavedAt(r.at)}</time>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-content" title={textOf(r)}>{textOf(r)}</span>
                <span className="block truncate text-[11px] text-content-secondary">{subOf(r)}</span>
              </span>
              {/* 釦の席は全行に取る（戻した後・戻せない行でも幅を変えない） */}
              <span className="flex w-[6.5rem] shrink-0 justify-end">
                {st === 'ok' ? (
                  <span className="text-[11px] text-content-secondary" data-testid={`ps-log-done-${r.key}`}>{t('ui.productSelector.log.undone')}</span>
                ) : st === 'err' ? (
                  <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400" data-testid={`ps-log-err-${r.key}`}>{t('ui.productSelector.log.undoFailed')}</span>
                ) : u ? (
                  <button
                    type="button"
                    data-testid={`ps-log-undo-${r.key}`}
                    disabled={st === 'busy'}
                    onClick={() => void run(r, u)}
                    className="h-8 w-full truncate rounded-lg border border-line px-2 text-xs font-semibold text-content hover:bg-surface-hover disabled:opacity-50"
                  >
                    {u.kind === 'recat' ? t('ui.productSelector.log.undoRecat') : t('ui.productSelector.log.undoRemove')}
                  </button>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
