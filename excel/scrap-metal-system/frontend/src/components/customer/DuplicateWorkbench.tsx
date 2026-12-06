import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  duplicateCustomerApi,
  type DuplicateExecuteResult,
  type DuplicateGroup,
  type DuplicateKind,
  type DuplicateMember,
  type DuplicatePlan,
} from '../../api/duplicateCustomers';
import { getApiErrorMessage } from '../../api/client';
import {
  MAX_GROUPS_PER_BATCH,
  TRIAL_GROUPS,
  buildApprovals,
  canRecheck,
  canSelectFromList,
  changeTarget,
  compareRows,
  countOutcomes,
  expectedName,
  groupReasonParts,
  plateDetailOf,
  readOnlyReasonKey,
  pruneSelection,
  selectHighConfidence,
  sortResults,
  summarizeSelection,
  toggleGroup,
  togglePick,
  type CompareRow,
  type PickField,
  type SelectionMap,
} from '../../utils/duplicateWorkbench';
import { Alert, Button, Modal, Skeleton, Spinner } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import ReservedSlot from '../ui/ReservedSlot';
import FloatingNotice from '../ui/FloatingNotice';

type KindFilter = 'ALL' | DuplicateKind;
type Phase = 'loading' | 'ready' | 'error';

const KIND_LABEL: Record<DuplicateKind, TranslationKey> = {
  PLATE_SURNAME: 'dupWb.kind.g1',
  SAME_DOCUMENT: 'dupWb.kind.g2',
  SAME_INVOICE: 'dupWb.kind.g3',
  SAME_NAME_PLATE: 'dupWb.kind.g4',
};
const KIND_SHORT: Record<DuplicateKind, TranslationKey> = {
  PLATE_SURNAME: 'dupWb.kind.g1.short',
  SAME_DOCUMENT: 'dupWb.kind.g2.short',
  SAME_INVOICE: 'dupWb.kind.g3.short',
  SAME_NAME_PLATE: 'dupWb.kind.g4.short',
};
const KIND_CLASS: Record<DuplicateKind, string> = {
  PLATE_SURNAME: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
  SAME_DOCUMENT: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  SAME_INVOICE: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  SAME_NAME_PLATE: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
};
const FIELD_LABEL: Record<PickField, TranslationKey> = {
  name: 'dupWb.field.name',
  nameKana: 'dupWb.field.nameKana',
  plateDetail: 'dupWb.field.plateDetail',
  phone: 'dupWb.field.phone',
  address: 'dupWb.field.address',
  birthDate: 'dupWb.field.birthDate',
  invoiceRegistration: 'dupWb.field.invoiceRegistration',
};

function fmtDate(s: string | null | undefined): string {
  return s ? s.slice(0, 10).replace(/-/g, '/') : '—';
}

type Tr = (key: TranslationKey, params?: Record<string, string | number>) => string;

function groupTitle(g: DuplicateGroup, t: Tr): string {
  const names = g.members.map((m) => m.name);
  return names.length <= 3 ? names.join(' / ') : `${names.slice(0, 2).join(' / ')} ${t('dupWb.title.more', { n: names.length - 2 })}`;
}

function groupReason(g: DuplicateGroup, t: Tr): string {
  return groupReasonParts(g).map((p) => t(p.key, p.params)).join(' · ');
}

function memberLabel(m: DuplicateMember): string {
  return `#${m.id} ${m.name}`;
}

/**
 * 重複客户工作台（管理員専用・大王 2026-10-10「合，往死合」）。
 * 一覧は「確度：高」だけを一括で選べる。「要確認」は組を開いて「この組を選ぶ」から。
 * 統合は取り消せない。実行はサーバーが数え直し、見ていた組から変わっていれば跳ばして報告する。
 */
export default function DuplicateWorkbench({ onOpenCustomer }: { onOpenCustomer?: (customerId: number) => void }) {
  const { t, locale } = useI18n();
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const [plan, setPlan] = useState<DuplicatePlan | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [selection, setSelection] = useState<SelectionMap>({});
  const [filter, setFilter] = useState<KindFilter>('ALL');
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  const [cappedNotice, setCappedNotice] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState('');
  const [result, setResult] = useState<DuplicateExecuteResult | null>(null);
  const [resultGroups, setResultGroups] = useState<Record<string, DuplicateGroup>>({});
  const [resultSelection, setResultSelection] = useState<SelectionMap>({});
  const [showAllOk, setShowAllOk] = useState(false);
  const [readOnlyOpen, setReadOnlyOpen] = useState(false);
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setPhase('loading');
    setError('');
    try {
      const res = await duplicateCustomerApi.plan();
      if (seq !== loadSeq.current) return;
      setPlan(res.data);
      setCheckedAt(new Date());
      setSelection((cur) => pruneSelection(cur, res.data.groups));
      setCurrentKey((cur) => (cur && res.data.groups.some((g) => g.groupKey === cur) ? cur : res.data.groups[0]?.groupKey ?? null));
      setPhase('ready');
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setError(getApiErrorMessage(e));
      setPhase('error');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(() => plan?.groups ?? [], [plan]);
  const visible = useMemo(() => groups.filter((g) => filter === 'ALL' || g.kind === filter), [groups, filter]);
  const counts = useMemo(() => ({
    ALL: groups.length,
    PLATE_SURNAME: groups.filter((g) => g.kind === 'PLATE_SURNAME').length,
    SAME_DOCUMENT: groups.filter((g) => g.kind === 'SAME_DOCUMENT').length,
    SAME_INVOICE: groups.filter((g) => g.kind === 'SAME_INVOICE').length,
    SAME_NAME_PLATE: groups.filter((g) => g.kind === 'SAME_NAME_PLATE').length,
  }), [groups]);
  const current = groups.find((g) => g.groupKey === currentKey) ?? null;
  const selectedCount = Object.keys(selection).length;
  const summary = useMemo(() => summarizeSelection(groups, selection), [groups, selection]);

  const onToggle = (g: DuplicateGroup) => {
    const r = toggleGroup(selection, g);
    setSelection(r.selection);
    setCappedNotice(!r.ok);
  };
  const onSelectHigh = (limit?: number) => {
    const r = selectHighConfidence(visible, selection, limit);
    setSelection(r.selection);
    setCappedNotice(r.capped);
  };
  const moveCurrent = (delta: number) => {
    const idx = visible.findIndex((g) => g.groupKey === currentKey);
    const next = visible[Math.min(visible.length - 1, Math.max(0, (idx < 0 ? 0 : idx) + delta))];
    if (next) setCurrentKey(next.groupKey);
  };
  const onListKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveCurrent(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveCurrent(-1); }
    else if (e.key === ' ' && current && canSelectFromList(current)) { e.preventDefault(); onToggle(current); }
  };

  const execute = async () => {
    setRunning(true);
    setRunError('');
    const approvals = buildApprovals(groups, selection);
    const byKey = Object.fromEntries(groups.map((g) => [g.groupKey, g]));
    try {
      const res = await duplicateCustomerApi.execute(approvals);
      setResult(res.data);
      setResultGroups(byKey);
      setResultSelection(selection);
      setShowAllOk(false);
      setConfirmOpen(false);
      setSelection({});
    } catch (e) {
      // 結果不明: 途中まで統合された可能性がある。もう一度押す前に最新の一覧を読み直すよう促す
      setRunError(getApiErrorMessage(e));
    } finally {
      setRunning(false);
    }
  };

  const backToList = () => {
    setResult(null);
    setRunError('');
    void load();
  };

  // ───── 結果画面 ─────
  if (result) {
    return (
      <ResultView
        result={result}
        groupsByKey={resultGroups}
        selection={resultSelection}
        onOpenCustomer={onOpenCustomer}
        showAllOk={showAllOk}
        onShowAllOk={() => setShowAllOk(true)}
        onBack={backToList}
        locale={locale}
      />
    );
  }

  if (phase === 'loading') {
    return (
      <div className="system-panel bg-surface-card p-6" data-testid="dup-loading" aria-busy="true">
        <div className="flex items-center gap-3"><Spinner /><b>{t('dupWb.loading')}</b></div>
        <p className="system-note text-content-secondary mt-2">{t('dupWb.loading.hint')}</p>
        <Skeleton className="h-10 mt-4" />
      </div>
    );
  }
  if (phase === 'error') {
    return (
      <div className="system-panel bg-surface-card p-6" role="alert" data-testid="dup-error">
        <b className="accent-red">{t('dupWb.error.title')}</b>
        <p className="system-note mt-1">{t('dupWb.error.body')}</p>
        {error && <p className="system-caption text-content-tertiary mt-1">{error}</p>}
        <Button className="mt-3" onClick={() => void load()}>{t('dupWb.error.retry')}</Button>
      </div>
    );
  }
  if (groups.length === 0 && (plan?.readOnly.length ?? 0) === 0) {
    return (
      <div className="system-panel bg-surface-card p-6" data-testid="dup-empty">
        <b>{t('dupWb.empty.title')}</b>
        <p className="system-note text-content-secondary mt-1">{t('dupWb.empty.body', { count: (plan?.scannedCustomers ?? 0).toLocaleString(locale) })}</p>
        <Button variant="secondary" className="mt-3" onClick={() => void load()}>{t('dupWb.recheck')}</Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="dup-workbench">
      <div className="system-panel bg-surface-card p-3 flex flex-wrap items-center gap-2">
        <span className="font-bold">{t('dupWb.title', { count: groups.length })}</span>
        <span className="flex-1" />
        <span className="system-caption text-content-tertiary">
          {t('dupWb.checkedAt', { time: checkedAt ? checkedAt.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : '', count: (plan?.scannedCustomers ?? 0).toLocaleString(locale) })}
        </span>
        <Button variant="secondary" size="sm" onClick={() => void load()}>{t('dupWb.recheck')}</Button>
      </div>

      <div className="system-panel bg-surface-card p-3 flex flex-wrap items-center gap-2">
        {([
          ['ALL', t('dupWb.filter.all', { count: counts.ALL })],
          ['PLATE_SURNAME', `${t(KIND_SHORT.PLATE_SURNAME)} ${counts.PLATE_SURNAME}`],
          ['SAME_DOCUMENT', `${t(KIND_SHORT.SAME_DOCUMENT)} ${counts.SAME_DOCUMENT}`],
          ['SAME_INVOICE', `${t(KIND_SHORT.SAME_INVOICE)} ${counts.SAME_INVOICE}`],
          ['SAME_NAME_PLATE', `${t(KIND_SHORT.SAME_NAME_PLATE)} ${counts.SAME_NAME_PLATE}`],
        ] as [KindFilter, string][]).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={filter === k}
            onClick={() => setFilter(k)}
            className={`system-action rounded-full border px-3 py-1 text-sm font-bold ${filter === k ? 'border-blue-600 bg-blue-500/15 text-blue-700 dark:text-blue-300' : 'border-line bg-surface-card text-content-secondary'}`}
          >{label}</button>
        ))}
        <span className="flex-1" />
        <Button variant="secondary" size="sm" onClick={() => onSelectHigh()}>{t('dupWb.selectHigh')}</Button>
        <Button variant="secondary" size="sm" onClick={() => onSelectHigh(TRIAL_GROUPS)}>{t('dupWb.selectTrial', { count: TRIAL_GROUPS })}</Button>
        <Button variant="secondary" size="sm" onClick={() => { setSelection({}); setCappedNotice(false); }} disabled={selectedCount === 0}>{t('dupWb.clearSelection')}</Button>
        <span className="font-bold text-blue-700 dark:text-blue-300" data-testid="dup-selected-count">
          {t('dupWb.selected', { count: selectedCount })}
          {selectedCount >= MAX_GROUPS_PER_BATCH && <span className="system-caption ml-1">{t('dupWb.selected.cap', { max: MAX_GROUPS_PER_BATCH })}</span>}
        </span>
        <Button disabled={selectedCount === 0} onClick={() => { setRunError(''); setConfirmOpen(true); }} data-testid="dup-open-confirm">
          {t('dupWb.execute', { count: selectedCount })}
        </Button>
      </div>
      <FloatingNotice>{cappedNotice && <Alert data-no-jump="float" variant="warning">{t('dupWb.capNotice', { max: MAX_GROUPS_PER_BATCH })}</Alert>}</FloatingNotice>

      <div className="grid gap-3 lg:grid-cols-[minmax(420px,540px)_minmax(0,1fr)]" style={{ minHeight: 0 }}>
        {/* 左: 一覧 */}
        <div className="system-panel bg-surface-card flex flex-col min-h-0 max-h-[calc(100vh-18rem)]">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-line system-caption text-content-tertiary">
            <span>{t('dupWb.list.order')}</span><span className="flex-1" /><span>{t('dupWb.list.slips')}</span>
          </div>
          <ul
            className="flex-1 min-h-0 overflow-auto"
            role="listbox"
            aria-label={t('dupWb.list.aria')}
            tabIndex={0}
            onKeyDown={onListKeyDown}
          >
            {visible.map((g) => {
              const sel = selection[g.groupKey];
              const target = g.members.find((m) => m.id === (sel?.targetId ?? g.defaultTargetId));
              const sourceSlips = g.members.filter((m) => m.id !== target?.id).map((m) => m.liveSlips).join(' + ');
              return (
                // キーボードの移動・選択は親の listbox（onKeyDown）が受ける。行の click はマウス用
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                <li
                  key={g.groupKey}
                  role="option"
                  aria-selected={g.groupKey === currentKey}
                  data-testid="dup-row"
                  data-group-key={g.groupKey}
                  onClick={() => setCurrentKey(g.groupKey)}
                  className={`grid grid-cols-[26px_88px_minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 border-b border-line cursor-pointer ${g.groupKey === currentKey ? 'bg-blue-500/10 shadow-[inset_3px_0_0_#0071e3]' : ''}`}
                >
                  <input
                    type="checkbox"
                    className="h-[18px] w-[18px]"
                    checked={!!sel}
                    disabled={!canSelectFromList(g)}
                    title={canSelectFromList(g) ? undefined : t('dupWb.list.manualDisabled')}
                    aria-label={t('dupWb.list.pick')}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => onToggle(g)}
                  />
                  <span className={`rounded px-1.5 py-0.5 text-xs font-extrabold text-center ${KIND_CLASS[g.kind]}`}>{t(KIND_SHORT[g.kind])}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-bold">
                      {groupTitle(g, t)}
                      <span className={`ml-1.5 rounded px-1.5 py-px text-xs font-extrabold ${g.confidence === 'HIGH' ? 'bg-blue-600 text-white' : 'border border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'}`}>
                        {g.confidence === 'HIGH' ? t('dupWb.confidence.high') : t('dupWb.confidence.manual')}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 min-w-0 system-caption text-content-tertiary">
                      {g.documentsStayingBehind > 0 && (
                        <span className="shrink-0 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 px-1.5 py-px text-xs font-bold" data-testid="dup-docs-tag">
                          {t('dupWb.list.docsStay', { count: g.documentsStayingBehind })}
                        </span>
                      )}
                      <span className="truncate">{groupReason(g, t)}</span>
                    </span>
                  </span>
                  <span className="system-caption text-content-tertiary whitespace-nowrap">{target?.liveSlips ?? 0} / {sourceSlips}</span>
                </li>
              );
            })}
            {visible.length === 0 && <li className="px-3 py-6 text-center system-note text-content-tertiary">{t('dupWb.list.none')}</li>}
          </ul>
          {(plan?.readOnly.length ?? 0) > 0 && (
            <div className="border-t border-line bg-surface-hover/40">
              <button type="button" className="w-full text-left px-3 py-2 text-sm font-bold text-blue-700 dark:text-blue-300" aria-expanded={readOnlyOpen} onClick={() => setReadOnlyOpen((v) => !v)}>
                {readOnlyOpen ? '▾' : '▸'} {t('dupWb.readOnly.title', { count: plan?.readOnly.length ?? 0 })}
              </button>
              {readOnlyOpen && (
                <ul className="max-h-48 overflow-auto" data-testid="dup-readonly">
                  {plan!.readOnly.map((r, i) => (
                    <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 px-3 py-1.5 pl-8 text-xs border-t border-line">
                      <span className="truncate">{r.members.map((m) => m.name).join(' ／ ')}</span>
                      <span className="text-content-tertiary">{t(readOnlyReasonKey(r.reason))}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="px-3 py-1.5 border-t border-line system-caption text-content-tertiary">{t('dupWb.list.keys')}</div>
        </div>

        {/* 右: 並べて比べる */}
        {current ? (
          <GroupDetail
            key={current.groupKey}
            group={current}
            selection={selection}
            onToggle={() => onToggle(current)}
            onTarget={(id) => setSelection((s) => changeTarget(s, current, id))}
            onPick={(field, sourceId) => setSelection((s) => togglePick(s, current, field, sourceId))}
            onPrev={() => moveCurrent(-1)}
            onNext={() => moveCurrent(1)}
            locale={locale}
          />
        ) : (
          <div className="system-panel bg-surface-card p-6 text-content-tertiary">{t('dupWb.detail.none')}</div>
        )}
      </div>

      {confirmOpen && (
        <Modal title={t('dupWb.confirm.title', { count: selectedCount })} onClose={() => { if (!running) setConfirmOpen(false); }} maxWidth="max-w-2xl" ariaLabel={t('dupWb.confirm.title', { count: selectedCount })}>
          <div className="flex flex-col gap-3 px-5 py-4" data-testid="dup-confirm">
            <ul className="list-disc pl-5 text-sm flex flex-col gap-1.5">
              <li><b>{t('dupWb.confirm.irreversible')}</b></li>
              <li>{t('dupWb.confirm.backup')}</li>
              <li>{t('dupWb.confirm.drift')}</li>
              <li>{t('dupWb.confirm.oneByOne', { max: MAX_GROUPS_PER_BATCH })}</li>
            </ul>
            <div className="rounded-lg border border-line bg-surface-hover/40 p-3 text-sm" data-testid="dup-confirm-summary">
              {t('dupWb.confirm.breakdown', { g1: summary.byKind.PLATE_SURNAME, g2: summary.byKind.SAME_DOCUMENT, g3: summary.byKind.SAME_INVOICE, g4: summary.byKind.SAME_NAME_PLATE, manual: summary.manualGroups })}
              <br />
              {t('dupWb.confirm.breakdown2', { slips: summary.slipsToMove, docGroups: summary.documentGroupsStaying, docs: summary.documentsStaying, fill: summary.fillCount, picks: summary.pickCount })}
            </div>
            <ReservedSlot heightClass="h-16">{runError && <Alert data-no-jump="reserved" variant="error">{t('dupWb.confirm.unknown')} {runError}</Alert>}</ReservedSlot>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" autoFocus disabled={running} onClick={() => setConfirmOpen(false)}>{t('dupWb.confirm.cancel')}</Button>
              {runError ? (
                // 結果不明のあとは実行ボタンを塞ぐ。先に一覧を読み直して実際の状態を確かめる（盲目に再実行させない）
                <Button onClick={() => { setConfirmOpen(false); setRunError(''); void load(); }} data-testid="dup-confirm-reload">
                  {t('dupWb.confirm.reload')}
                </Button>
              ) : (
                <Button variant="danger" disabled={running} onClick={() => void execute()} data-testid="dup-confirm-run">
                  {running ? t('dupWb.confirm.running') : t('dupWb.confirm.run', { count: selectedCount })}
                </Button>
              )}
            </div>
            {running && <p className="system-note text-content-secondary flex items-center gap-2"><Spinner />{t('dupWb.confirm.runningHint')}</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}

// ───────────────────────── 右: 組の詳細 ─────────────────────────

function GroupDetail({ group, selection, onToggle, onTarget, onPick, onPrev, onNext, locale }: {
  group: DuplicateGroup;
  selection: SelectionMap;
  onToggle: () => void;
  onTarget: (id: number) => void;
  onPick: (field: PickField, sourceId: number) => void;
  onPrev: () => void;
  onNext: () => void;
  locale: string;
}) {
  const { t } = useI18n();
  const sel = selection[group.groupKey];
  const targetId = sel?.targetId ?? group.defaultTargetId;
  const target = group.members.find((m) => m.id === targetId)!;
  const sources = group.members.filter((m) => m.id !== targetId).sort((a, b) => a.id - b.id);
  const rows = compareRows(group, targetId);
  const diffRows = rows.filter((r) => r.kind !== 'same');
  const sameLabels = rows.filter((r) => r.kind === 'same' && Object.values(r.values).some((v) => v !== null)).map((r) => t(FIELD_LABEL[r.field]));
  const info = infoRows(group, t, locale);
  const sameInfo = info.filter((r) => r.same).map((r) => r.label);
  const diffInfo = info.filter((r) => !r.same);
  const slipsMoved = sources.reduce((a, m) => a + m.liveSlips, 0);
  const cell = (row: CompareRow, m: DuplicateMember): string => {
    if (row.field === 'plateDetail') return plateDetailOf(m) ?? '—';
    return row.values[m.id] ?? '—';
  };
  return (
    <div className="system-panel bg-surface-card flex flex-col min-h-0 overflow-hidden" data-testid="dup-detail">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-line">
        <span className={`rounded px-1.5 py-0.5 text-xs font-extrabold ${KIND_CLASS[group.kind]}`}>{t(KIND_LABEL[group.kind])}</span>
        <span className={`rounded px-1.5 py-px text-xs font-extrabold ${group.confidence === 'HIGH' ? 'bg-blue-600 text-white' : 'border border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'}`}>
          {group.confidence === 'HIGH' ? t('dupWb.confidence.high.long') : t('dupWb.confidence.manual.long')}
        </span>
        <h3 className="font-bold text-base">{groupTitle(group, t)}</h3>
        <span className="system-caption text-content-tertiary">{groupReason(group, t)}</span>
        <span className="flex-1" />
        <label className="inline-flex items-center gap-1.5 text-sm font-bold">
          <input type="checkbox" className="h-[18px] w-[18px]" checked={!!sel} onChange={onToggle} data-testid="dup-pick-group" />
          {t('dupWb.detail.pickGroup')}
        </label>
      </div>
      <div className="flex-1 min-h-0 overflow-auto px-4 py-3 flex flex-col gap-3">
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-separate border-spacing-0" data-testid="dup-compare">
            <thead>
              <tr className="text-left text-xs text-content-tertiary">
                <th className="py-1.5 px-2 w-32">{t('dupWb.col.item')}</th>
                <th className="py-1.5 px-2 border-l-[3px] border-blue-600 bg-blue-500/5">
                  <span className="rounded bg-blue-600 text-white px-1.5 py-px font-extrabold mr-1">{t('dupWb.col.keep')}</span>{memberLabel(target)}
                </th>
                {sources.map((m, i) => (
                  <th key={m.id} className="py-1.5 px-2">
                    <span className="flex items-center gap-1.5">
                      <span className="rounded bg-surface-hover px-1.5 py-px font-extrabold">{sources.length > 1 ? t('dupWb.col.sourceN', { n: i + 1 }) : t('dupWb.col.source')}</span>
                      <span className="truncate">{memberLabel(m)}</span>
                      <Button variant="secondary" size="sm" className="ml-auto !py-0.5 !px-2 text-xs" onClick={() => onTarget(m.id)}>{t('dupWb.col.makeKeep')}</Button>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-line">
                <td className="py-1.5 px-2 text-content-tertiary font-bold">{t('dupWb.row.slips')}</td>
                <td className="py-1.5 px-2 border-l-[3px] border-blue-600 bg-blue-500/5"><b>{t('dupWb.row.slipsN', { count: target.liveSlips })}</b></td>
                {sources.map((m) => <td key={m.id} className="py-1.5 px-2">{t('dupWb.row.slipsN', { count: m.liveSlips })}</td>)}
              </tr>
              <tr className="border-b border-line">
                <td className="py-1.5 px-2 text-content-tertiary font-bold">{t('dupWb.row.lastTxn')}</td>
                <td className="py-1.5 px-2 border-l-[3px] border-blue-600 bg-blue-500/5">{fmtDate(target.lastTransactionDate)}</td>
                {sources.map((m) => <td key={m.id} className="py-1.5 px-2">{fmtDate(m.lastTransactionDate)}</td>)}
              </tr>
              {diffRows.map((row) => {
                const pickedSource = sel?.picks[row.field];
                return (
                  <tr key={row.field} data-testid={`dup-row-${row.field}`} data-kind={row.kind} className={row.kind === 'conflict' ? 'bg-amber-500/10' : row.kind === 'fill' ? 'bg-emerald-500/5' : ''}>
                    <td className="py-1.5 px-2 text-content-tertiary font-bold">{t(FIELD_LABEL[row.field])}</td>
                    <td className="py-1.5 px-2 border-l-[3px] border-blue-600 bg-blue-500/5">
                      {row.kind === 'fixed' && row.values[target.id] !== null ? <>{cell(row, target)}</> : cell(row, target)}
                      {row.kind === 'fixed' && <span className="ml-1.5 rounded bg-surface-hover px-1.5 py-px text-xs font-bold">{t(row.field === 'plateDetail' ? 'dupWb.tag.plateAuto' : 'dupWb.tag.fullName')}</span>}
                      {row.kind === 'fill' && <span className="ml-1.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-1.5 py-px text-xs font-bold">{t('dupWb.tag.fill')}</span>}
                      {row.kind === 'conflict' && row.values[target.id] !== null && <span className="ml-1.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 px-1.5 py-px text-xs font-bold">{t('dupWb.tag.differs')}</span>}
                    </td>
                    {sources.map((m) => {
                      const can = row.pickable.includes(m.id);
                      const isDefault = row.kind === 'conflict' && row.values[target.id] === null && row.defaultSourceId === m.id && pickedSource === undefined;
                      return (
                        <td key={m.id} className={`py-1.5 px-2 ${row.kind === 'fill' && row.values[m.id] ? 'text-emerald-700 dark:text-emerald-300 font-bold' : ''}`}>
                          {cell(row, m)}
                          {can && (
                            <label className="ml-2 inline-flex items-center gap-1 text-xs font-bold whitespace-nowrap">
                              <input type="checkbox" checked={pickedSource === m.id || isDefault} disabled={!sel} onChange={() => onPick(row.field, m.id)} data-testid={`dup-use-${row.field}-${m.id}`} />
                              {t('dupWb.use')}
                            </label>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              {diffInfo.map((r) => (
                <tr key={r.label}>
                  <td className="py-1.5 px-2 text-content-tertiary font-bold">{r.label}</td>
                  <td className="py-1.5 px-2 border-l-[3px] border-blue-600 bg-blue-500/5">{r.values[target.id]}</td>
                  {sources.map((m) => <td key={m.id} className="py-1.5 px-2">{r.values[m.id]}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!sel && <p className="system-note text-content-tertiary">{t('dupWb.detail.notPicked')}</p>}
        {(sameLabels.length + sameInfo.length) > 0 && (
          <p className="system-caption text-content-tertiary" data-testid="dup-same-line">{t('dupWb.row.same', { count: sameLabels.length + sameInfo.length, items: [...sameLabels, ...sameInfo].join(', ') })}</p>
        )}
        <div className="rounded-lg border border-line bg-surface-hover/40 p-3 text-sm" data-testid="dup-effect">
          <b>{t('dupWb.effect.title')}</b>{' '}
          {t('dupWb.effect.body', { slips: slipsMoved, target: `#${target.id}`, stay: group.documentsStayingBehind })}
          <br />
          {t('dupWb.effect.kept', { id: sources.map((m) => `#${m.id}`).join(', ') })}
        </div>
        <p className="system-caption text-content-tertiary">{t('dupWb.effect.rule')}</p>
      </div>
      <div className="flex items-center gap-2 px-4 py-2 border-t border-line">
        <span className="flex-1" />
        <Button variant="secondary" size="sm" onClick={onPrev}>{t('dupWb.detail.prev')}</Button>
        <Button variant="secondary" size="sm" onClick={onNext}>{t('dupWb.detail.next')}</Button>
      </div>
    </div>
  );
}

interface InfoRow { label: string; same: boolean; values: Record<number, string> }

/** 値を選べない項目（区分・支払条件・前払・買掛・連絡先・証件の枚数）。全員同じなら 1 行にまとめる */
function infoRows(group: DuplicateGroup, t: Tr, locale: string): InfoRow[] {
  const defs: [TranslationKey, (m: DuplicateMember) => string][] = [
    ['dupWb.info.kind', (m) => (m.customerKind === 'CORPORATE' ? t('dupWb.info.corporate') : m.customerKind === 'SOLE_PROPRIETOR' ? t('dupWb.info.sole') : t('dupWb.info.individual'))],
    ['dupWb.info.payment', (m) => m.defaultPaymentMethod ?? '—'],
    ['dupWb.info.days', (m) => (m.closingDay == null && m.paymentDay == null ? '—' : `${m.closingDay ?? '—'} / ${m.paymentDay ?? '—'}`)],
    ['dupWb.info.prepaid', (m) => `¥${(m.prepaidBalance ?? 0).toLocaleString(locale)}`],
    ['dupWb.info.payables', (m) => String(m.openPayables)],
    ['dupWb.info.contacts', (m) => String(m.contacts)],
    ['dupWb.info.docs', (m) => String(m.idDocuments)],
  ];
  return defs.map(([key, f]) => {
    const values: Record<number, string> = {};
    for (const m of group.members) values[m.id] = f(m);
    const uniq = new Set(Object.values(values));
    return { label: t(key), same: uniq.size === 1, values };
  });
}

// ───────────────────────── 結果 ─────────────────────────

function ResultView({ result, groupsByKey, selection, onOpenCustomer, showAllOk, onShowAllOk, onBack, locale }: {
  result: DuplicateExecuteResult;
  groupsByKey: Record<string, DuplicateGroup>;
  selection: SelectionMap;
  onOpenCustomer?: (customerId: number) => void;
  showAllOk: boolean;
  onShowAllOk: () => void;
  onBack: () => void;
  locale: string;
}) {
  const { t } = useI18n();
  const counts = countOutcomes(result.results);
  const sorted = sortResults(result.results);
  const problems = sorted.filter((r) => r.outcome !== 'MERGED');
  const oks = sorted.filter((r) => r.outcome === 'MERGED');
  const shownOks = showAllOk ? oks : oks.slice(0, 8);
  const rows = [...problems, ...shownOks];
  const pill = 'rounded-full px-2.5 py-0.5 text-xs font-extrabold';
  return (
    <div className="flex flex-col gap-3" data-testid="dup-result">
      <div className="system-panel bg-surface-card p-3 flex flex-wrap items-center gap-2">
        <h2 className="font-bold text-base">{t('dupWb.result.title')}</h2>
        <span className="flex-1" />
        <span className={`${pill} bg-emerald-500/15 text-emerald-700 dark:text-emerald-300`}>{t('dupWb.result.merged', { count: counts.MERGED })}</span>
        <span className={`${pill} border border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300`}>{t('dupWb.result.review', { count: counts.NEEDS_REVIEW })}</span>
        <span className={`${pill} bg-amber-500/15 text-amber-700 dark:text-amber-300`}>{t('dupWb.result.skipped', { count: counts.SKIPPED })}</span>
        <span className={`${pill} bg-red-500/15 text-red-700 dark:text-red-300`}>{t('dupWb.result.failed', { count: counts.FAILED })}</span>
      </div>
      <div className="system-panel bg-surface-card overflow-auto">
        <table className="w-full text-sm" data-testid="dup-result-table">
          <thead>
            <tr className="text-left text-xs text-content-tertiary border-b border-line">
              <th className="p-2 w-20">{t('dupWb.result.col.result')}</th>
              <th className="p-2">{t('dupWb.result.col.group')}</th>
              <th className="p-2">{t('dupWb.result.col.kept')}</th>
              <th className="p-2">{t('dupWb.result.col.name')}</th>
              <th className="p-2">{t('dupWb.result.col.slips')}</th>
              <th className="p-2">{t('dupWb.result.col.docs')}</th>
              <th className="p-2">{t('dupWb.result.col.note')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const g = resultGroupLabel(r.groupKey, groupsByKey, t);
              const rb = r.readback;
              return (
                <tr key={r.groupKey + r.outcome} data-outcome={r.outcome} className={`border-b border-line ${r.outcome === 'NEEDS_REVIEW' ? 'bg-amber-500/10' : ''}`}>
                  <td className="p-2 font-bold">{t(`dupWb.outcome.${r.outcome}` as TranslationKey)}</td>
                  <td className="p-2">{g}</td>
                  <td className="p-2">{rb ? `#${r.targetId}` : '—'}</td>
                  <td className="p-2" data-testid="dup-result-name">
                    {rb ? (() => {
                      const want = expectedName(groupsByKey[r.groupKey] ?? ({ members: [], defaultTargetId: r.targetId, kind: 'SAME_INVOICE' } as unknown as DuplicateGroup), selection[r.groupKey]);
                      return want === rb.name ? rb.name : <>{want} → <span className="text-red-600 font-bold">{rb.name}</span></>;
                    })() : '—'}
                  </td>
                  <td className="p-2">{rb ? <>{rb.slipsExpected} → <span className={rb.slipsAfter !== rb.slipsExpected ? 'text-red-600 font-bold' : ''}>{rb.slipsAfter}</span></> : '—'}</td>
                  <td className="p-2">{rb ? t('dupWb.result.docs', { moved: rb.documentsOnTarget, stay: rb.documentsLeftOnSources }) : '—'}</td>
                  <td className="p-2">
                    {r.outcome === 'NEEDS_REVIEW' && <b>{t('dupWb.result.note.review')} </b>}
                    {r.outcome === 'NEEDS_REVIEW' && onOpenCustomer && (
                      <Button variant="secondary" size="sm" className="mr-2 !py-0.5 !px-2 text-xs" onClick={() => onOpenCustomer(r.targetId)} data-testid="dup-open-customer">{t('dupWb.result.openCustomer')}</Button>
                    )}
                    {r.outcome === 'SKIPPED' && <>{t('dupWb.result.note.skipped')} </>}
                    {r.outcome === 'FAILED' && <><b>{t('dupWb.result.note.failed')}</b> <span className="text-content-tertiary" title={r.note}>{t('dupWb.result.note.failedWhy')}</span></>}
                    {canRecheck(r.outcome) && <Button variant="secondary" size="sm" className="ml-2 !py-0.5 !px-2 text-xs" onClick={onBack}>{t('dupWb.result.recheck')}</Button>}
                  </td>
                </tr>
              );
            })}
            {!showAllOk && oks.length > shownOks.length && (
              <tr><td colSpan={7} className="p-2 text-content-tertiary">
                {t('dupWb.result.more', { count: oks.length - shownOks.length })}
                <Button variant="secondary" size="sm" className="ml-2 !py-0.5 !px-2 text-xs" onClick={onShowAllOk}>{t('dupWb.result.showAll')}</Button>
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-2">
        <span className="system-caption text-content-tertiary">{t('dupWb.result.backup', { suffix: result.backupSuffix })}</span>
        <span className="flex-1" />
        <span className="system-caption text-content-tertiary">{new Date().toLocaleDateString(locale)}</span>
        <Button onClick={onBack} data-testid="dup-result-back">{t('dupWb.result.back')}</Button>
      </div>
    </div>
  );
}

function resultGroupLabel(groupKey: string, groupsByKey: Record<string, DuplicateGroup>, t: Tr): string {
  const g = groupsByKey[groupKey];
  return g ? groupTitle(g, t) : groupKey;
}
