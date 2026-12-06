import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import type { CustomerContact } from '../../types';
import { customerApi } from '../../api/customers';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ConfirmDialog';
import DriverFaceCrop from './DriverFaceCrop';
import DriverFaceThumb from './DriverFaceThumb';
import DriverFaceZoom from './DriverFaceZoom';
import DriverMergeView from './DriverMergeView';
import {
  type DriverDraft, type DriverFilter, clearedFields, defaultKeeper, deleteState, dirtyFields, draftOf, driverSections, duplicateGroups,
  filterCounts, idDocumentCount, isDuplicate, isHidden, missingFields, slipCount, visitLabel,
} from '../../utils/driverManage';
import { DateField } from '../ui';

type Selected = number | 'new' | null;
type Confirm = { kind: 'delete'; contact: CustomerContact } | { kind: 'discard'; next: () => void } | null;

const FILTERS: DriverFilter[] = ['all', 'duplicate', 'missing', 'hidden'];

/**
 * 法人のドライバーの窓（大王 2026-10-31 定稿 A＝V12・D 草稿 Hoomyg7c9FbgttLtQKvYfF）。
 * 開単の「本次司机」（札の ⋯・「全部 N 人」）と顧客詳細の「連絡先」が<b>同じ 1 つ</b>を開く。
 *
 * <ul>
 *   <li>左: 探す＋絞り込み（全部／重複／資料不足／収起）。重複の組は上に固める</li>
 *   <li>右: 証件の写しを見ながら直す・今回のドライバーにする・重複をまとめる・もう来ない（しまう）・削除</li>
 *   <li>削除は伝票も写しも無い人だけ（後端 409）。押せないときは理由を横に書く。操作は全員でき、誰がいつは後端が監査に残す</li>
 *   <li>🔴 裁定 111: 選んだ人が変わっても、横幅・釦・下の欄は動かない（重複の案内は予約した 1 段・釦は常に在って灰になるだけ）</li>
 * </ul>
 * 判断は `utils/driverManage.ts`。ここは並べて API を呼ぶだけ。
 */
export default function DriverManager({ customerId, companyName, focusId, onPick, onChanged, onBack, inline = false }: {
  customerId: number;
  companyName: string;
  /** 開いたときに選んでおく人（札の ⋯ から来たとき） */
  focusId?: number | null;
  /** 開単から開いたときだけ渡す。押すとその人が今回のドライバーになる */
  onPick?: (contact: CustomerContact) => void;
  /** 保存・しまう・まとめる・削除の後（呼んだ側が名簿を読み直す） */
  onChanged?: () => void;
  /** 顧客詳細の頁の中に置く（見出しを出さない・高さを詰める） */
  inline?: boolean;
  /** 「顔で選ぶ」窓の中で開いたとき: 左上に「← 顔で選ぶに戻る」（大王 2026-11-24「管理另分」） */
  onBack?: () => void;
}) {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState<{ rows?: CustomerContact[]; failed?: boolean }>({});
  const [filter, setFilter] = useState<DriverFilter>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Selected>(focusId ?? null);
  /** 直している途中の値。誰の分かを持つので、選んだ人が替われば自然に元の値へ戻る（effect で写すと 1 コマ空欄と「未保存」が出る） */
  const [edit, setEdit] = useState<{ key: number | 'new'; draft: DriverDraft } | null>(null);
  const [busy, setBusy] = useState(false);
  const [birthDateError, setBirthDateError] = useState('');
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [merging, setMerging] = useState<{ group: CustomerContact[]; target: CustomerContact; source: CustomerContact } | null>(null);
  const [zoom, setZoom] = useState(false);
  const [reload, setReload] = useState(0);
  /** 新しく作った人は、読み直した名簿に載ってから選ぶ（載る前に選ぶと「名簿に居ない」で先頭へ飛ぶ） */
  const focusAfterLoad = useRef<number | null>(null);

  useEffect(() => {
    const controller = new AbortController(); let live = true;
    void customerApi.listContacts(customerId, controller.signal)
      .then(({ data }) => {
        if (!live) return;
        setLoaded({ rows: Array.isArray(data) ? data.filter(r => r.customerId === customerId) : [] });
        if (focusAfterLoad.current != null) { setSelected(focusAfterLoad.current); focusAfterLoad.current = null; }
      })
      .catch(() => { if (live) setLoaded({ failed: true }); });
    return () => { live = false; controller.abort(); };
  }, [customerId, reload]);

  const rows = useMemo(() => loaded.rows ?? [], [loaded.rows]);
  const counts = filterCounts(rows);
  const sections = driverSections(rows, filter, query);
  const current = typeof selected === 'number' ? rows.find(r => r.id === selected) ?? null : null;
  const original = useMemo(() => draftOf(current), [current]);
  const editKey = selected === 'new' ? 'new' : current?.id ?? null;
  const draft = edit && edit.key === editKey ? edit.draft : original;
  const setDraft = (change: (d: DriverDraft) => DriverDraft) => {
    if (editKey != null) setEdit({ key: editKey, draft: change(draft) });
  };
  const dirty = dirtyFields(original, draft);

  /* 読み込んだ後・選んだ人が名簿から消えた後は、並びの先頭を選ぶ（何も出ていない右側を作らない） */
  useEffect(() => {
    if (!loaded.rows || selected === 'new') return;
    if (typeof selected === 'number' && loaded.rows.some(r => r.id === selected)) return;
    const first = driverSections(loaded.rows, 'all', '').flatMap(s => s.items)[0] ?? null;
    setSelected(first?.id ?? null);
  }, [loaded.rows, selected]);

  const changed = useCallback(() => { setReload(n => n + 1); onChanged?.(); }, [onChanged]);
  const guard = (next: () => void) => { if (dirty.length) setConfirm({ kind: 'discard', next }); else next(); };
  const select = (id: Selected) => guard(() => { setEdit(null); setSelected(id); });

  const run = async (work: () => Promise<unknown>, failKey: Parameters<typeof t>[0]) => {
    setBusy(true);
    try { await work(); return true; } catch (error) { toast.error(getApiErrorMessage(error, t(failKey))); return false; } finally { setBusy(false); }
  };

  const save = async () => {
    const name = draft.name.trim();
    if (!name) { toast.error(t('driverManage.nameRequired')); return; }
    const body = { name, primary: draft.primary, phone: draft.phone.trim() || undefined,
      furigana: draft.furigana.trim() || undefined, birthDate: draft.birthDate.trim() || undefined };
    await run(async () => {
      if (selected === 'new') {
        const { data } = await customerApi.createContact(customerId, body);
        focusAfterLoad.current = data.id;
        toast.success(t('driverManage.toast.created', { name }));
      } else if (current) {
        await customerApi.updateContact(customerId, current.id, body, clearedFields(original, draft));
        toast.success(t('driverManage.toast.saved', { name }));
      }
      setEdit(null);
      changed();
    }, 'driverManage.toast.saveFailed');
  };

  const setHidden = (contact: CustomerContact, hidden: boolean) => guard(() => void run(async () => {
    await customerApi.setContactHidden(customerId, contact.id, hidden);
    toast.success(t(hidden ? 'driverManage.toast.hidden' : 'driverManage.toast.restored', { name: contact.name }));
    changed();
  }, 'driverManage.toast.hideFailed'));

  const remove = async (contact: CustomerContact) => {
    await run(async () => {
      await customerApi.deleteContact(customerId, contact.id);
      toast.success(t('driverManage.toast.deleted', { name: contact.name }));
      setLoaded(l => ({ ...l, rows: l.rows?.filter(r => r.id !== contact.id) }));
      setSelected(null);
      changed();
    }, 'driverManage.toast.deleteFailed');
    setConfirm(null);
  };

  const pick = (contact: CustomerContact) => guard(() => void run(async () => {
    if (isHidden(contact)) { await customerApi.setContactHidden(customerId, contact.id, false); onChanged?.(); }
    onPick?.(contact);
  }, 'driverManage.toast.hideFailed'));

  const startMerge = (contact: CustomerContact) => guard(() => {
    const group = duplicateGroups(rows).find(g => g.some(r => r.id === contact.id));
    const other = group?.find(r => r.id !== contact.id);
    if (!group || !other) return;
    const target = defaultKeeper(contact, other);
    setMerging({ group, target, source: target.id === contact.id ? other : contact });
  });

  const fieldNote = (key: keyof DriverDraft) => {
    if (dirty.includes(key)) return <span className="text-xs font-semibold text-blue-700 dark:text-blue-300">{t('driverManage.field.edited')}</span>;
    if (key === 'name' && current?.idNameRelation) {
      const rel = current.idNameRelation;
      const ok = rel === 'SAME';
      return <span className={`text-xs ${ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
        {t(ok ? 'driverManage.field.idSame' : rel === 'NOTATION' || rel === 'EXPANDS' ? 'driverManage.field.idNotation' : 'driverManage.field.idDifferent')}</span>;
    }
    return null;
  };

  const body = merging
    ? <DriverMergeView customerId={customerId} group={merging.group} target={merging.target} source={merging.source}
        onChange={(target, source) => setMerging({ ...merging, target, source })}
        onCancel={() => setMerging(null)}
        onMerged={keeper => { setMerging(null); setSelected(keeper.id); changed(); }} />
    : <div className={`flex min-h-0 flex-1 flex-col md:flex-row ${inline ? 'h-[620px]' : ''}`} data-testid="driver-manager">
      {/* 左: 探す・絞り込み・並び */}
      <div className="flex w-full shrink-0 flex-col gap-2 border-line bg-surface-alt p-3 md:w-80 md:border-r max-md:max-h-72">
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} data-testid="driver-manage-search"
          aria-label={t('driverManage.searchPlaceholder')} placeholder={t('driverManage.searchPlaceholder')}
          className="h-10 w-full shrink-0 rounded-lg border border-line bg-surface-card px-3 text-[15px] text-content max-md:min-h-touch" />
        <div role="tablist" className="grid h-9 shrink-0 grid-cols-4 gap-0.5 rounded-lg bg-surface-hover p-0.5 text-xs">
          {FILTERS.map(f => <button key={f} type="button" role="tab" aria-selected={filter === f} data-testid={`driver-manage-filter-${f}`}
            onClick={() => setFilter(f)}
            className={`truncate rounded-md px-1 max-md:min-h-touch ${filter === f ? 'bg-surface-card font-semibold text-content shadow-sm'
              : f === 'duplicate' && counts.duplicateGroups ? 'text-amber-700 dark:text-amber-300' : 'text-content-secondary'}`}>
            {t(`driverManage.filter.${f}` as never, { n: f === 'all' ? counts.all : f === 'duplicate' ? counts.duplicateGroups : f === 'missing' ? counts.missing : counts.hidden })}
          </button>)}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto" data-testid="driver-manage-list">
          {loaded.failed && <p role="alert" data-no-jump="replace" className="p-2 text-sm font-semibold text-red-700 dark:text-red-300">{t('driverManage.toast.loadFailed')}</p>}
          {!loaded.rows && !loaded.failed && <p className="p-2 text-sm text-content-tertiary">{t('driverManage.loading')}</p>}
          {loaded.rows && sections.every(s => !s.items.length) && <p className="p-2 text-sm text-content-tertiary">{t('driverManage.empty')}</p>}
          {sections.map(s => s.items.length > 0 && <div key={s.kind} className="flex flex-col gap-0.5">
            {s.kind !== 'plain' && <span className="px-2 pb-1 pt-2 text-xs font-semibold text-content-tertiary">{t(`driverManage.section.${s.kind}` as never)}</span>}
            {s.items.map(r => {
              const miss = missingFields(r);
              const dup = isDuplicate(r);
              const sub = [dup ? t('driverManage.row.duplicate') : null,
                miss.length ? t('driverManage.row.missing', { fields: miss.map(m => t(`driverManage.missing.${m}` as never)).join('・') }) : null]
                .filter(Boolean).join('・') || t('driverManage.row.slips', { n: slipCount(r) });
              const on = selected === r.id;
              return <button key={r.id} type="button" data-testid={`driver-manage-row-${r.id}`} aria-current={on || undefined} onClick={() => select(r.id)}
                className={`flex h-14 w-full shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-left ${on ? 'bg-surface-card ring-2 ring-[#0071e3]' : 'hover:bg-surface-hover'}`}>
                {/* 顔（証件の小図から切る・大王 2026-11-24「看脸选人」）。写しが無い人は姓の 1 字 */}
                <DriverFaceCrop customerId={customerId} contact={r} className="h-10 w-10 rounded-lg text-base" showWholeMark={false}
                  testId={`driver-manage-face-${r.id}`} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <b className="truncate text-[15px] text-content">{r.name}</b>
                  {/* 足りない資料は灰色の小さい字（ふりがな・電話は任意。赤で責めない＝大王 11-24「一堆红字」）。重複だけ琥珀 */}
                  <span className={`truncate text-xs ${dup ? 'text-amber-700 dark:text-amber-300' : 'text-content-tertiary'}`}
                    data-testid={`driver-manage-sub-${r.id}`}>{sub}</span>
                </span>
                <span className="shrink-0 text-xs text-content-tertiary">{visitLabel(r.manage?.lastVisitDate)}</span>
              </button>;
            })}
          </div>)}
        </div>
      </div>

      {/* 右: 1 人の詳細 */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-6 pt-4">
          {selected == null ? <p className="py-8 text-sm text-content-tertiary">{t('driverManage.noneSelected')}</p> : <>
            <div className="flex items-end gap-6">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <b className="truncate text-2xl text-content" data-testid="driver-manage-name">{current?.name ?? t('driverManage.newTitle')}</b>
                <span className="text-[13px] text-content-tertiary">{t('driverManage.of', { company: companyName })}</span>
              </span>
              {[['lastVisit', current ? visitLabel(current.manage?.lastVisitDate) || '—' : '—'],
                ['slips', current ? t('driverManage.count', { n: slipCount(current) }) : '—'],
                ['docs', current ? t('driverManage.count', { n: idDocumentCount(current) }) : '—']].map(([k, v]) =>
                <span key={k} className="flex shrink-0 flex-col gap-0.5">
                  <span className="text-xs text-content-tertiary">{t(`driverManage.stat.${k}` as never)}</span>
                  <b className="text-[17px] text-content" data-testid={`driver-manage-stat-${k}`}>{v}</b>
                </span>)}
            </div>

            {/* 釦は常に同じ並び（押せない物は灰になって理由を横に出す・111） */}
            <ActionRow current={current} busy={busy} onPick={onPick ? pick : undefined} onMerge={startMerge} onHide={setHidden}
              onDelete={c => setConfirm({ kind: 'delete', contact: c })} />

            {/* 重複・収起の案内は予約した 1 段（無いときも高さを取る） */}
            <div data-no-jump="reserved" data-testid="driver-manage-notice"
              className={`flex h-12 shrink-0 items-center rounded-xl px-4 text-sm ${notice(current) ? 'bg-amber-500/10 text-amber-800 dark:text-amber-200' : ''}`}>
              {current && noticeText(current, rows, t)}
            </div>

            <div className="flex flex-col gap-6 lg:flex-row">
              <div className="flex shrink-0 flex-col gap-1">
                {current
                  ? <DriverFaceThumb customerId={customerId} contact={current} className="h-[200px] w-[318px] max-md:w-full" onOpen={() => setZoom(true)} />
                  : <span className="flex h-[200px] w-[318px] items-center justify-center rounded border border-dashed border-line text-sm text-content-tertiary max-md:w-full">{t('driverManage.image.none')}</span>}
                <span className="text-xs text-content-tertiary">{t(current?.counterEvidence?.hasFrontImage ? 'driverManage.image.hint' : 'driverManage.image.none')}</span>
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-3">
                {(['name', 'furigana', 'birthDate', 'phone'] as const).map(key => <label key={key} className="flex flex-col gap-1">
                  <span className="flex justify-between text-[13px] text-content-secondary"><span>{t(`driverManage.field.${key}` as never)}</span>{fieldNote(key)}</span>
                  {key === 'birthDate'
                    ? <DateField birth full size="l" value={draft.birthDate} testId="driver-manage-input-birthDate" ariaLabel={t('driverManage.field.birthDate')}
                        className={dirty.includes(key) ? 'border-2 border-[#0071e3]' : undefined}
                        onChange={v => setDraft(d => ({ ...d, birthDate: v }))} onErrorChange={setBirthDateError} />
                    : <input value={draft[key]} inputMode={key === 'phone' ? 'tel' : undefined}
                        maxLength={key === 'phone' ? 50 : 120} data-testid={`driver-manage-input-${key}`}
                        onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))}
                        className={`h-11 rounded-lg bg-surface-card px-3 text-base text-content ${dirty.includes(key) ? 'border-2 border-[#0071e3]' : 'border border-line'}`} />}
                </label>)}
                <label className="flex min-h-touch cursor-pointer items-center gap-3 text-sm text-content">
                  <input type="checkbox" className="h-5 w-5" checked={draft.primary} data-testid="driver-manage-input-primary"
                    onChange={e => setDraft(d => ({ ...d, primary: e.target.checked }))} />
                  {t('driverManage.field.primary')}
                </label>
              </div>
            </div>
          </>}
        </div>
        <div className="flex h-[68px] shrink-0 items-center justify-end gap-3 border-t border-line px-6">
          <span className="text-sm text-blue-700 dark:text-blue-300" data-testid="driver-manage-unsaved">
            {selected != null && dirty.length > 0 ? t('driverManage.unsaved', { n: dirty.length }) : ''}</span>
          <button type="button" disabled={busy || !dirty.length} onClick={() => setEdit(null)}
            className="h-11 rounded-lg border border-line bg-surface-card px-5 text-[15px] text-content disabled:opacity-45">{t('driverManage.discard')}</button>
          <button type="button" disabled={busy || !!birthDateError || selected == null || (!dirty.length && selected !== 'new')} onClick={() => void save()} data-testid="driver-manage-save"
            className="h-11 rounded-lg bg-[#0071e3] px-7 text-[15px] font-semibold text-white disabled:opacity-45">{t(busy ? 'driverManage.saving' : 'driverManage.save')}</button>
        </div>
      </div>
    </div>;

  return <>
    {inline ? <div className="flex flex-col overflow-hidden rounded-xl border border-line">
      <div className="flex h-12 items-center justify-end border-b border-line px-3">
        <NewButton disabled={busy || !!merging} onClick={() => select('new')} />
      </div>
      {body}
    </div> : <div className="flex h-[min(760px,82vh)] flex-col max-md:h-full" data-testid="driver-manager-shell">
      <div className="flex h-12 shrink-0 items-center justify-end border-b border-line px-4">
        {onBack && <button type="button" data-testid="driver-wall-back" onClick={() => guard(onBack)}
          className="mr-auto h-9 rounded-lg px-2 text-sm font-semibold text-blue-700 hover:bg-surface-hover dark:text-blue-300">{t('driverWall.back')}</button>}
        <NewButton disabled={busy || !!merging} onClick={() => select('new')} />
      </div>
      {body}
    </div>}
    {zoom && current && <DriverFaceZoom customerId={customerId} companyName={companyName} drivers={[current]} index={0}
      onIndex={() => {}} onClose={() => setZoom(false)} pickLabelKey="driverFace.view" />}
    <ConfirmDialog open={confirm != null}
      title={t(confirm?.kind === 'delete' ? 'driverManage.confirm.deleteTitle' : 'driverManage.confirm.discardTitle')}
      message={confirm?.kind === 'delete' ? t('driverManage.confirm.deleteMessage', { name: confirm.contact.name })
        : t('driverManage.confirm.discardMessage', { name: current?.name ?? draft.name })}
      variant="warning"
      confirmText={t(confirm?.kind === 'delete' ? 'driverManage.action.delete' : 'driverManage.confirm.discard')}
      cancelText={t('driverManage.confirm.back')}
      busy={busy}
      onCancel={() => setConfirm(null)}
      onConfirm={() => {
        if (confirm?.kind === 'delete') void remove(confirm.contact);
        else if (confirm?.kind === 'discard') { setConfirm(null); setEdit(null); confirm.next(); }
      }} />
  </>;
}

function NewButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  const { t } = useI18n();
  return <button type="button" disabled={disabled} onClick={onClick} data-testid="driver-manage-new"
    className="h-9 rounded-lg border border-line bg-surface-card px-4 text-sm text-content disabled:opacity-45 max-md:min-h-touch">{t('driverManage.new')}</button>;
}

function notice(c: CustomerContact | null) {
  return !!c && (isDuplicate(c) || isHidden(c));
}

function noticeText(c: CustomerContact, rows: CustomerContact[], t: ReturnType<typeof useI18n>['t']): string {
  if (isHidden(c)) {
    const at = (c.manage?.hiddenAt ?? '').slice(0, 10).replace(/-/g, '/');
    return c.manage?.hiddenByName ? t('driverManage.notice.hiddenBy', { date: at, who: c.manage.hiddenByName }) : t('driverManage.notice.hidden', { date: at });
  }
  if (!isDuplicate(c)) return '';
  const others = (c.manage?.duplicateOf ?? []).filter(id => rows.some(r => r.id === id)).length;
  return t(c.manage?.duplicateReason === 'DOC_NO' ? 'driverManage.notice.docNo' : 'driverManage.notice.name', { n: others, name: c.name });
}

function ActionRow({ current, busy, onPick, onMerge, onHide, onDelete }: {
  current: CustomerContact | null; busy: boolean;
  onPick?: (c: CustomerContact) => void;
  onMerge: (c: CustomerContact) => void;
  onHide: (c: CustomerContact, hidden: boolean) => void;
  onDelete: (c: CustomerContact) => void;
}) {
  const { t } = useI18n();
  const del = current ? deleteState(current) : { enabled: false, reason: null };
  const hidden = current ? isHidden(current) : false;
  const off = busy || !current;
  return <div className="flex flex-wrap items-center gap-2" data-testid="driver-manage-actions">
    {onPick && <button type="button" disabled={off} onClick={() => current && onPick(current)} data-testid="driver-manage-pick"
      className="h-10 shrink-0 rounded-lg bg-[#0071e3] px-4 text-[15px] font-semibold text-white disabled:opacity-45 max-md:min-h-touch">
      {t(hidden ? 'driverManage.action.pickRestore' : 'driverManage.action.pick')}</button>}
    <button type="button" disabled={off || !current || !isDuplicate(current)} onClick={() => current && onMerge(current)} data-testid="driver-manage-merge"
      className="h-10 shrink-0 rounded-lg border border-amber-300 bg-surface-card px-3.5 text-sm text-amber-800 disabled:border-line disabled:text-content-tertiary dark:text-amber-200 max-md:min-h-touch">
      {t('driverManage.action.merge')}</button>
    <button type="button" disabled={off} onClick={() => current && onHide(current, !hidden)} data-testid="driver-manage-hide"
      className="h-10 shrink-0 rounded-lg border border-line bg-surface-card px-3.5 text-sm text-content disabled:opacity-45 max-md:min-h-touch">
      {t(hidden ? 'driverManage.action.restore' : 'driverManage.action.hide')}</button>
    <span className="ml-auto flex items-center gap-2">
      <button type="button" disabled={off || !del.enabled} onClick={() => current && onDelete(current)} data-testid="driver-manage-delete"
        className="h-10 shrink-0 rounded-lg bg-surface-alt px-3.5 text-sm text-red-700 disabled:text-content-tertiary dark:text-red-300 max-md:min-h-touch">
        {t('driverManage.action.delete')}</button>
      <span className="w-48 text-xs leading-snug text-content-tertiary" data-testid="driver-manage-delete-reason">
        {current ? (del.reason ? <>{t(`driverManage.delete.${del.reason}` as never)}<br />{t('driverManage.delete.hint')}</> : t('driverManage.delete.ok')) : ''}
      </span>
    </span>
  </div>;
}

/** 開単から開く窓（Modal 包み）。顧客詳細の頁の中では {@link DriverManager} を inline で置く */
export function DriverManagerModal({ companyName, onClose, ...rest }: Parameters<typeof DriverManager>[0] & { onClose: () => void }) {
  const { t } = useI18n();
  return createPortal(<Modal title={t('driverManage.title', { company: companyName })} onClose={onClose} maxWidth="max-w-[1200px]" mobileFull>
    <DriverManager companyName={companyName} {...rest} />
  </Modal>, document.body);
}
