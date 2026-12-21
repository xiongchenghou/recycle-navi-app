import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { operatorAdminApi, type ManagedOperator } from '../api/operators';
import { activeLoginLocks } from '../utils/loginLocks';
import { getApiErrorMessage } from '../api/client';
import { useAuthStore } from '../stores/useAuthStore';
import { Button, Input, Modal, Skeleton } from '../components/ui';
import Segmented from '../components/ui/Segmented';
import LoadFailedPanel from '../components/ui/LoadFailedPanel';
import PageHeader from '../components/PageHeader';
import PageShortcutDialog from '../components/PageShortcutDialog';
import OperatorDetailPanel, { type DetailAction, type RecordsTab } from '../components/OperatorDetailPanel';
import OperatorActionMenu from '../components/operators/OperatorActionMenu';
import OperatorConfirmDialog from '../components/operators/OperatorConfirmDialog';
import OperatorDrawer, { OPERATOR_DETAIL_LAYER } from '../components/operators/OperatorDrawer';
import { ChangeRecordsTab, LoginRecordsTab } from '../components/operators/OperatorRecordTabs';
import { RoleTag, RowTags, StatusPill, UnlockButton } from '../components/operators/OperatorBits';
import { useI18n } from '../i18n/useI18n';
import { useIsMobile } from '../hooks/useIsMobile';
import { useBackClosesLayer } from '../hooks/useBackClosesLayer';
import { useLayer } from '../hooks/useLayer';
import { usePageShortcuts } from '../hooks/usePageShortcuts';
import { OPERATOR_ADMIN_SHORTCUTS } from '../utils/operatorAdminShortcuts';
import {
  actionPlan,
  filterOperators,
  formatRelative,
  LOGIN_CODE_PATTERN,
  rowTags,
  sortOperators,
  statusCounts,
  type ConfirmKind,
  type OperatorAction,
  type StatusFilter,
} from '../utils/operatorAdmin';

type Tab = 'list' | 'logins' | 'changes';
type TargetRole = 'ADMIN' | 'OPERATOR';
interface ConfirmState { kind: ConfirmKind; op: ManagedOperator; initialRole?: TargetRole }

/**
 * 操作員管理（ADMIN 限定, F6・裁定 305〔仮番〕で改版・D 稿 TggEWV）
 *
 * 一覧（1 人 1 行・⋯ 菜单）＋右の詳細（抽屉）＋ログイン記録・変更の記録の 3 つの面。
 * 役割・停止・パスワード・ログアウトは同じ確認框（OperatorConfirmDialog）を通る —— 一覧と詳細で文が食い違わない。
 * 押せるかどうかは utils/operatorAdmin.ts の actionPlan だけが決める（JSX に条件を書かない）。後端も同じ門を持つ。
 */
export default function OperatorManagementPage() {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const myId = useAuthStore(s => s.operatorId);
  const [operators, setOperators] = useState<ManagedOperator[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [tab, setTab] = useState<Tab>('list');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [openId, setOpenId] = useState<number | null>(null);
  /** 詳細の「この人の記録」から来たとき＝その人だけを見せる（上の札を直接押したら全員に戻る） */
  const [recordsFor, setRecordsFor] = useState<{ id: number; name: string } | null>(null);
  const [detailReload, setDetailReload] = useState(0);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  /** ログインの締め出し中の人 → 解ける時刻（大王 2026-11-16 ②）。一覧と同じ便で取る（後から札が出て行が動かない・111） */
  const [locks, setLocks] = useState<Map<number, string>>(new Map());
  const [unlockingId, setUnlockingId] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(() => {
    // 締め出しの一覧は読めなくても一覧は出す（旧い後端・権限の揺れ）
    const lockRows = Promise.resolve().then(() => operatorAdminApi.listLoginLocks()).then(res => res.data).catch(() => []);
    Promise.all([operatorAdminApi.list(), lockRows])
      .then(([res, rows]) => {
        setOperators(res.data);
        setLocks(new Map(rows.map(r => [r.operatorId, r.lockedUntil])));
        setNow(Date.now());
        setLoadFailed(false);
      })
      // 読めなかったら「0 人」と言わない（表の場所に再読込の出口を出す）
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  // 時間が来て自然に解けた札は消す（押しても「もう解けていました」にしかならない釦を残さない）
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const lockedNow = activeLoginLocks(locks, now);

  const unlock = async (op: ManagedOperator) => {
    if (unlockingId != null) return;
    setUnlockingId(op.id);
    try {
      const { data } = await operatorAdminApi.unlockLogin(op.id);
      toast.success(t(data.unlocked ? 'operators.loginLock.unlocked' : 'operators.loginLock.alreadyFree', { name: op.name }));
      setLocks(prev => { const next = new Map(prev); next.delete(op.id); return next; });
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('operators.loginLock.failed')));
    } finally {
      setUnlockingId(null);
    }
  };

  const sorted = useMemo(() => sortOperators(operators), [operators]);
  const counts = useMemo(() => statusCounts(operators), [operators]);
  const visible = useMemo(() => filterOperators(sorted, query, status), [sorted, query, status]);
  const openOp = openId == null ? null : operators.find(o => o.id === openId) ?? null;
  const closeDrawer = useCallback(() => setOpenId(null), []);
  useBackClosesLayer({ isOpen: openOp !== null, onClose: closeDrawer, token: OPERATOR_DETAIL_LAYER });

  /** ⋯ 菜单・詳細・快捷键の行き先は全部ここ */
  const runAction = (op: ManagedOperator, action: OperatorAction | DetailAction['kind'], initialRole?: TargetRole) => {
    switch (action) {
      case 'open': setOpenId(op.id); return;
      case 'ownPassword': navigate('/change-password'); return;
      default: setConfirm({ kind: action, op, initialRole });
    }
  };
  const onDetailAction = (op: ManagedOperator) => (a: DetailAction) =>
    runAction(op, a.kind, a.kind === 'role' ? a.toRole : undefined);

  const afterChange = () => { load(); setDetailReload(n => n + 1); };

  /** 1 人ごとの快捷键: 開いている人に効く。押せない操作なら黙って別の人に効かせず一言 */
  const forOpen = (action: OperatorAction) => () => {
    if (!openOp) { toast.info(t('operators.shortcuts.pickPerson')); return; }
    const own = openOp.id === myId;
    const mapped: OperatorAction = own && action === 'password' ? 'ownPassword' : own && action === 'logout' ? 'logoutOthers' : action;
    if (!actionPlan(openOp, myId).actions.includes(mapped)) { toast.info(t('operators.special.menuNote')); return; }
    runAction(openOp, mapped);
  };
  const shortcuts = usePageShortcuts(OPERATOR_ADMIN_SHORTCUTS, {
    add: () => setShowCreate(true),
    search: () => { setTab('list'); window.setTimeout(() => searchRef.current?.focus(), 0); },
    tabList: () => setTab('list'),
    tabLogins: () => setTab('logins'),
    tabChanges: () => setTab('changes'),
    password: forOpen('password'),
    logout: forOpen('logout'),
    deactivate: forOpen('deactivate'),
  });

  const viewRecords = (r: RecordsTab) => {
    const op = operators.find(o => o.id === openId);
    setRecordsFor(op ? { id: op.id, name: op.name } : null);
    setOpenId(null);
    setTab(r);
  };
  const pickTab = (next: Tab) => { setRecordsFor(null); setTab(next); };

  const headerActions = (
    <div className="flex items-center gap-2">
      <Button variant="ghost" size="sm" onClick={() => setShowShortcuts(true)} className="max-md:hidden" data-testid="operator-shortcuts-open">
        {t('operators.shortcuts.open')}
      </Button>
      <Button onClick={() => setShowCreate(true)} data-testid="operator-add">{t('operators.add')}</Button>
    </div>
  );

  return (
    <div className="system-page" data-system-page="OperatorManagementPage">
      <PageHeader title={t('operators.title')} subtitle={t('operators.subtitle')} actions={headerActions} />
      <div className="max-w-[1600px] space-y-4 px-4 pb-4 md:px-6 md:pb-6">
        <Segmented<Tab>
          value={tab}
          ariaLabel={t('operators.tab.aria')}
          testId="operator-tab"
          touch
          options={[
            { value: 'list', label: t('operators.tab.list') },
            { value: 'logins', label: t('operators.tab.logins') },
            { value: 'changes', label: t('operators.tab.changes') },
          ]}
          onChange={pickTab}
        />

        {tab === 'logins' && (
          <LoginRecordsTab key={recordsFor?.id ?? 'all'} lockedPeople={recordsFor ? (lockedNow.has(recordsFor.id) ? 1 : 0) : lockedNow.size}
            operator={recordsFor} onClearOperator={() => setRecordsFor(null)} />
        )}
        {tab === 'changes' && (
          <ChangeRecordsTab key={recordsFor?.id ?? 'all'} operator={recordsFor} onClearOperator={() => setRecordsFor(null)} />
        )}

        {tab === 'list' && <>
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder={t('operators.search.placeholder')}
              aria-label={t('operators.search.placeholder')}
              data-testid="operator-search"
              className="system-field w-full max-w-xs rounded-lg border border-line bg-surface-card px-3 py-2 text-sm text-content max-md:min-h-touch"
            />
            <Segmented<StatusFilter>
              value={status}
              ariaLabel={t('operators.filter.aria')}
              testId="operator-status-filter"
              touch
              options={[
                { value: 'all', label: t('operators.filter.all', { n: counts.all }) },
                { value: 'active', label: t('operators.filter.active', { n: counts.active }) },
                { value: 'inactive', label: t('operators.filter.inactive', { n: counts.inactive }) },
              ]}
              onChange={setStatus}
            />
          </div>

          {loading ? (
            <div className="space-y-3" aria-busy="true">{[1, 2, 3].map(i => <Skeleton key={i} className="h-14 rounded-xl" />)}</div>
          ) : loadFailed ? (
            <div className="rounded-xl border border-line bg-surface-card">
              <LoadFailedPanel onRetry={load} message={t('operators.loadFailed.body')} testId="operator-load-failed" />
            </div>
          ) : visible.length === 0 ? (
            <p className="rounded-xl border border-line bg-surface-card py-10 text-center text-sm text-content-tertiary" data-testid="operator-empty">
              {query.trim() ? t('operators.search.empty', { q: query.trim() }) : t('operators.filter.emptyStatus')}
            </p>
          ) : isMobile ? (
            <div className="space-y-2" data-testid="operator-mobile-list">
              {visible.map(op => (
                <article key={op.id} data-testid={`operator-card-${op.id}`}
                  className={`flex items-center gap-2 rounded-xl border border-line bg-surface-card p-3 ${op.active ? '' : 'opacity-60'}`}>
                  <button type="button" onClick={() => setOpenId(op.id)} className="min-h-touch min-w-0 flex-1 space-y-1 text-left">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="break-words text-base font-semibold text-content">{op.name}</span>
                      <RowTags tags={rowTags(op, myId)} />
                    </span>
                    <span className="flex flex-wrap items-center gap-2 text-xs text-content-secondary">
                      <span className="font-mono">{op.loginCode || '—'}</span>
                      <RoleTag op={op} />
                      <StatusPill active={op.active} />
                    </span>
                    <span className="block text-xs text-content-tertiary">{formatRelative(op.lastLoginAt, now, t)}</span>
                  </button>
                  {lockedNow.get(op.id) && (
                    <UnlockButton opId={op.id} until={lockedNow.get(op.id)!} busy={unlockingId === op.id} onUnlock={() => void unlock(op)} />
                  )}
                  <OperatorActionMenu op={op} myId={myId} touch onAction={a => runAction(op, a)} />
                </article>
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line bg-surface-card" data-testid="operator-table">
              <table className="w-full min-w-[960px] text-sm">
                <thead className="bg-surface-alt text-xs text-content-tertiary">
                  <tr>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-medium">{t('operators.col.name')}</th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-medium">{t('operators.col.loginId')}</th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-medium">{t('operators.col.role')}</th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-medium">{t('operators.col.status')}</th>
                    <th className="whitespace-nowrap px-3 py-2 text-left font-medium">{t('operators.col.lastLogin')}</th>
                    <th className="whitespace-nowrap px-3 py-2 text-right font-medium">{t('operators.col.todayDevices')}</th>
                    <th className="whitespace-nowrap px-3 py-2 text-right font-medium">{t('operators.col.slips30d')}</th>
                    <th className="w-12 px-2 py-2"><span className="sr-only">{t('operators.col.actions')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(op => {
                    const until = lockedNow.get(op.id);
                    return (
                      <tr key={op.id} data-testid={`operator-row-${op.id}`} onClick={e => {
                          // 行の中の釦（⋯・解除・名前）と浮き層（portal でも React では泡が上がる）は自分で処理する
                          if ((e.target as HTMLElement).closest('button, a, input, [role="menu"], [role="dialog"]')) return;
                          setOpenId(op.id);
                        }}
                        className={`cursor-pointer border-t border-line hover:bg-surface-hover ${openId === op.id ? 'bg-blue-500/5' : ''} ${op.active ? '' : 'opacity-60'}`}>
                        <td className="px-3 py-2">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <button type="button" onClick={() => setOpenId(op.id)} data-testid={`operator-open-${op.id}`}
                              className="rounded text-left font-semibold text-content hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500">
                              {op.name}
                            </button>
                            <RowTags tags={rowTags(op, myId)} />
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <span className="flex items-center gap-2">
                            <span className="block max-w-[11rem] truncate font-mono text-xs text-content-secondary" title={op.loginCode || undefined}>{op.loginCode || '—'}</span>
                            {/* 解除の釦の席は常に取る（出ても消えても列が動かない・111） */}
                            <span className="inline-flex w-24 shrink-0">
                              {until && <UnlockButton opId={op.id} until={until} busy={unlockingId === op.id} onUnlock={() => void unlock(op)} />}
                            </span>
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2"><RoleTag op={op} /></td>
                        <td className="whitespace-nowrap px-3 py-2"><StatusPill active={op.active} /></td>
                        <td className="px-3 py-2 text-xs text-content-secondary">
                          {formatRelative(op.lastLoginAt, now, t)}
                          {op.lastLoginDevice && <span className="text-content-tertiary">・{op.lastLoginDevice}</span>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-content-secondary">
                          {op.todayDevices ? t('operators.devices.count', { n: op.todayDevices }) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-content-secondary">
                          {op.slips30d != null ? t('operators.slips.count', { n: op.slips30d.toLocaleString() }) : '—'}
                        </td>
                        <td className="px-2 py-1 text-right">
                          <OperatorActionMenu op={op} myId={myId} onAction={a => runAction(op, a)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="system-note text-xs text-content-tertiary">{t('operators.propagationNote')}</p>
        </>}
      </div>

      {openOp && (
        <OperatorDrawer title={openOp.name} mobile={isMobile} onClose={closeDrawer}>
          {/* 人ごとに作り直す（抽屉を開いたまま別の人へ移っても、前の人の入力・状態を次の人へ持ち越さない・PR #1800 Codex P1） */}
          <OperatorDetailPanel
            key={openOp.id}
            operatorId={openOp.id}
            myId={myId}
            reloadKey={detailReload}
            lockedUntil={lockedNow.get(openOp.id) ?? null}
            unlocking={unlockingId === openOp.id}
            onUnlock={() => void unlock(openOp)}
            onAction={onDetailAction(openOp)}
            onChanged={load}
            onDeleted={() => { setOpenId(null); load(); }}
            onViewRecords={viewRecords}
            mobile={isMobile}
          />
        </OperatorDrawer>
      )}

      {confirm && (
        <OperatorConfirmDialog
          kind={confirm.kind}
          op={confirm.op}
          initialRole={confirm.initialRole}
          onClose={() => setConfirm(null)}
          onDone={afterChange}
        />
      )}

      {showCreate && <CreateOperatorModal onClose={() => setShowCreate(false)} onCreated={load} />}

      {showShortcuts && (
        <PageShortcutDialog spec={OPERATOR_ADMIN_SHORTCUTS} bindings={shortcuts.bindings}
          onChange={shortcuts.save} onClose={() => setShowShortcuts(false)} />
      )}
    </div>
  );
}

const CREATE_LAYER = 'operator-create';

function CreateOperatorModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { t } = useI18n();
  useLayer(CREATE_LAYER, true);
  const [form, setForm] = useState({ name: '', loginCode: '', password: '', role: 'OPERATOR' as TargetRole });
  const [creating, setCreating] = useState(false);
  const [touched, setTouched] = useState(false);
  const loginCodeInvalid = form.loginCode.trim() !== '' && !LOGIN_CODE_PATTERN.test(form.loginCode.trim());
  const passwordShort = form.password !== '' && form.password.length < 6;

  const submit = async () => {
    setTouched(true);
    if (!form.name.trim() || !form.loginCode.trim() || !form.password) {
      toast.error(t('operators.error.required'));
      return;
    }
    if (loginCodeInvalid || passwordShort) return;
    setCreating(true);
    try {
      await operatorAdminApi.create({ name: form.name.trim(), loginCode: form.loginCode.trim(), password: form.password, role: form.role });
      toast.success(t('operators.success.created', { name: form.name.trim() }));
      onCreated();
      onClose();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('operators.error.create')));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal title={t('operators.create.title')} onClose={() => { if (!creating) onClose(); }} maxWidth="max-w-md" ariaLabel={t('operators.create.title')}>
      <form className="space-y-3 p-4 md:p-5" noValidate onSubmit={e => { e.preventDefault(); void submit(); }} data-testid="operator-create">
        <Input label={t('operators.create.name')} value={form.name} placeholder={t('operators.create.namePlaceholder')}
          onChange={e => setForm(f => ({ ...f, name: e.target.value }))} data-testid="operator-create-name" />
        <Input label={t('operators.create.loginId')} value={form.loginCode} placeholder={t('operators.create.loginIdPlaceholder')}
          autoCapitalize="none" className="font-mono"
          error={touched || loginCodeInvalid ? (loginCodeInvalid ? t('operators.create.loginIdInvalid') : undefined) : undefined}
          onChange={e => setForm(f => ({ ...f, loginCode: e.target.value }))} data-testid="operator-create-login-code" />
        <Input label={t('operators.create.initialPassword')} type="password" showPasswordToggle autoComplete="new-password"
          value={form.password} error={passwordShort ? t('operators.error.passwordLength') : undefined}
          onChange={e => setForm(f => ({ ...f, password: e.target.value }))} data-testid="operator-create-password" />
        <div>
          <span className="mb-1 block text-xs font-medium text-content-secondary">{t('operators.create.role')}</span>
          <Segmented<TargetRole>
            value={form.role}
            ariaLabel={t('operators.create.roleAria')}
            testId="operator-create-role"
            touch
            options={[
              { value: 'OPERATOR', label: t('operators.roleTag.operator') },
              { value: 'ADMIN', label: t('operators.roleTag.admin') },
            ]}
            onChange={v => setForm(f => ({ ...f, role: v }))}
          />
          <p className="mt-1 min-h-[2rem] text-[11px] leading-snug text-content-tertiary">
            {t(form.role === 'ADMIN' ? 'operators.create.roleAdmin' : 'operators.create.roleOperator')}
          </p>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose} disabled={creating}>{t('operators.cancel')}</Button>
          <Button type="submit" aria-disabled={creating || undefined} data-testid="operator-create-submit">
            {creating ? t('operators.creating') : t('operators.create.action')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
