import { useState, useCallback, useEffect, useMemo } from 'react';
import type {
  ExpenseAccount,
  ExpenseAccountAlias,
  ExpenseAccountUpsertRequest,
  UnclassifiedExpense,
} from '../types';
import { expenseAccountApi } from '../api/expenseAccounts';
import { useAuthStore } from '../stores/useAuthStore';
import { AccessDenied } from '../components/RequireRole';
import AccountSelect from '../components/expense/AccountSelect';
import { toHalfWidthNum } from '../utils/toHalfWidth';
import {
  groupAccountsByMajorCategory,
  majorCategoryOptions,
  currentYearMonth,
  EXPENSE_MAJOR_CATEGORIES,
} from '../utils/expenseAccounts';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../api/client';
import { Badge, Skeleton } from '../components/ui';
import ConfirmDialog from '../components/ConfirmDialog';
import PageHeader from '../components/PageHeader';
import { useI18n } from '../i18n/useI18n';
import { DateField } from '../components/ui';
import LoadFailedPanel from '../components/ui/LoadFailedPanel';
import SelectField from '../components/ui/SelectField';

// ========== Helpers ==========

function yen(n: number | undefined | null): string {
  return `¥${(n ?? 0).toLocaleString()}`;
}

const inputClass =
  'w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content ' +
  '   min-h-[44px]';

// 科目セレクトは components/expense/AccountSelect.tsx へ出した。
// 小口現金ページの行内セレクトが「名前だけを平積み」で別物だったので、
// 両方を同じ部品に揃えるため（似た名前の科目が並ぶ一覧を名前だけで平積みすると
// 一段ずれて選んでも気づけない）。

// ========== Main Component ==========

export default function ExpenseAccountsPage() {
  const { t } = useI18n();
  const role = useAuthStore((s) => s.role);
  const isAdmin = role === 'ADMIN';

  // ---- 科目一覧 ----
  const [accounts, setAccounts] = useState<ExpenseAccount[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExpenseAccount | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [accountsFailed, setAccountsFailed] = useState(false);
  const [aliasesFailed, setAliasesFailed] = useState(false);
  const [unclassifiedFailed, setUnclassifiedFailed] = useState(false);
  const loadAccounts = useCallback(async () => {
    setAccountsLoading(true);
    try {
      const res = await expenseAccountApi.getAccounts();
      setAccounts(res.data);
      setAccountsFailed(false);
    } catch {
      // 読めないのを「科目なし」と見せない（今の行は残す）
      setAccountsFailed(true);
    } finally {
      setAccountsLoading(false);
    }
  }, []);

  // ---- 別名マッピング ----
  const [aliases, setAliases] = useState<ExpenseAccountAlias[]>([]);
  const [aliasText, setAliasText] = useState('');
  const [aliasAccountId, setAliasAccountId] = useState<number | ''>('');
  const [aliasSaving, setAliasSaving] = useState(false);
  const [aliasDeleteTarget, setAliasDeleteTarget] = useState<ExpenseAccountAlias | null>(null);

  const loadAliases = useCallback(async () => {
    try {
      const res = await expenseAccountApi.getAliases();
      setAliases(res.data);
      setAliasesFailed(false);
    } catch {
      setAliasesFailed(true);
    }
  }, []);

  // ---- 未分類の経費 ----
  const [yearMonth, setYearMonth] = useState(currentYearMonth());
  const [unclassified, setUnclassified] = useState<UnclassifiedExpense[]>([]);
  const [unclassifiedLoading, setUnclassifiedLoading] = useState(false);
  const [rowAccount, setRowAccount] = useState<Record<number, number | ''>>({});
  const [applyingId, setApplyingId] = useState<number | null>(null);
  const [classifying, setClassifying] = useState(false);
  const [unmatchedSamples, setUnmatchedSamples] = useState<string[]>([]);

  const loadUnclassified = useCallback(async () => {
    setUnclassifiedLoading(true);
    try {
      const res = await expenseAccountApi.getUnclassified(yearMonth);
      setUnclassified(res.data);
      // 推奨科目をセレクトの初期値に反映
      const prefill: Record<number, number | ''> = {};
      for (const row of res.data) {
        prefill[row.expenseId] = row.suggestedAccountId ?? '';
      }
      setRowAccount(prefill);
      setUnclassifiedFailed(false);
    } catch {
      setUnclassified([]);
      setRowAccount({});
      setUnclassifiedFailed(true);
    } finally {
      setUnclassifiedLoading(false);
    }
  }, [yearMonth]);

  useEffect(() => {
    if (!isAdmin) return;
    loadAccounts();
    loadAliases();
  }, [isAdmin, loadAccounts, loadAliases]);

  useEffect(() => {
    if (!isAdmin) return;
    loadUnclassified();
  }, [isAdmin, loadUnclassified]);

  // ---- 科目 追加/編集モーダル ----
  const [modalOpen, setModalOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ExpenseAccount | null>(null);
  const [form, setForm] = useState({ majorCategory: '', code: '', name: '', sortOrder: '' });
  const [saving, setSaving] = useState(false);

  const majorOptions = useMemo(() => majorCategoryOptions(accounts), [accounts]);
  const accountGroups = useMemo(() => groupAccountsByMajorCategory(accounts), [accounts]);
  const accountById = useMemo(() => {
    const map = new Map<number, ExpenseAccount>();
    for (const a of accounts) map.set(a.id, a);
    return map;
  }, [accounts]);

  const openCreate = useCallback(() => {
    setEditTarget(null);
    setForm({
      majorCategory: EXPENSE_MAJOR_CATEGORIES[0],
      code: '',
      name: '',
      sortOrder: '',
    });
    setModalOpen(true);
  }, []);

  const openEdit = useCallback((a: ExpenseAccount) => {
    setEditTarget(a);
    setForm({
      majorCategory: a.majorCategory || EXPENSE_MAJOR_CATEGORIES[0],
      code: a.code ?? '',
      name: a.name ?? '',
      sortOrder: String(a.sortOrder ?? 0),
    });
    setModalOpen(true);
  }, []);

  const canSaveAccount =
    !saving && form.majorCategory.trim() !== '' && form.code.trim() !== '' && form.name.trim() !== '';

  const handleSaveAccount = useCallback(async () => {
    if (!canSaveAccount) {
      toast.error(t('expenseAccounts.error.required'));
      return;
    }
    const payload: ExpenseAccountUpsertRequest = {
      code: form.code.trim(),
      majorCategory: form.majorCategory.trim(),
      name: form.name.trim(),
      sortOrder: parseInt(form.sortOrder, 10) || 0,
    };
    setSaving(true);
    try {
      if (editTarget) {
        await expenseAccountApi.updateAccount(editTarget.id, {
          ...payload,
          isActive: editTarget.isActive,
        });
        toast.success(t('expenseAccounts.success.updated'));
      } else {
        await expenseAccountApi.createAccount(payload);
        toast.success(t('expenseAccounts.success.created'));
      }
      setModalOpen(false);
      loadAccounts();
    } catch (err) {
      // コードは一意 — 衝突は 409 で返る。何を直せばよいか分かる文言にする
      toast.error(
        getApiErrorMessage(err, t('expenseAccounts.error.save'), {
          409: t('expenseAccounts.error.duplicateCode'),
        })
      );
    } finally {
      setSaving(false);
    }
  }, [canSaveAccount, form, editTarget, loadAccounts, t]);

  const handleToggleActive = useCallback(
    async (a: ExpenseAccount) => {
      setTogglingId(a.id);
      try {
        await expenseAccountApi.updateAccount(a.id, {
          code: a.code,
          majorCategory: a.majorCategory,
          name: a.name,
          sortOrder: a.sortOrder,
          isActive: !a.isActive,
        });
        toast.success(t(a.isActive ? 'expenseAccounts.success.deactivated' : 'expenseAccounts.success.activated', { name: a.name }));
        loadAccounts();
      } catch (err) {
        toast.error(getApiErrorMessage(err, t('expenseAccounts.error.status')));
      } finally {
        setTogglingId(null);
      }
    },
    [loadAccounts, t]
  );

  const handleDeleteAccount = useCallback(async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await expenseAccountApi.deleteAccount(deleteTarget.id);
      toast.success(t('expenseAccounts.success.deleted', { name: deleteTarget.name }));
      setDeleteTarget(null);
      loadAccounts();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('expenseAccounts.error.delete')));
    } finally {
      setDeleting(false);
    }
  }, [deleteTarget, deleting, loadAccounts, t]);

  // ---- 別名 ----
  const handleCreateAlias = useCallback(async () => {
    const alias = aliasText.trim();
    if (!alias) {
      toast.error(t('expenseAccounts.error.aliasRequired'));
      return;
    }
    if (aliasAccountId === '') {
      toast.error(t('expenseAccounts.error.aliasAccountRequired'));
      return;
    }
    setAliasSaving(true);
    try {
      await expenseAccountApi.createAlias({ alias, accountId: aliasAccountId });
      toast.success(t('expenseAccounts.success.aliasCreated', { alias }));
      setAliasText('');
      setAliasAccountId('');
      loadAliases();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('expenseAccounts.error.aliasCreate')));
    } finally {
      setAliasSaving(false);
    }
  }, [aliasText, aliasAccountId, loadAliases, t]);

  const handleDeleteAlias = useCallback(async () => {
    if (!aliasDeleteTarget) return;
    try {
      await expenseAccountApi.deleteAlias(aliasDeleteTarget.id);
      toast.success(t('expenseAccounts.success.aliasDeleted', { alias: aliasDeleteTarget.alias }));
      setAliasDeleteTarget(null);
      loadAliases();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('expenseAccounts.error.aliasDelete')));
    }
  }, [aliasDeleteTarget, loadAliases, t]);

  // ---- 分類 ----
  const handleClassify = useCallback(async () => {
    if (classifying) return;
    setClassifying(true);
    try {
      const res = await expenseAccountApi.classify(yearMonth);
      toast.success(t('expenseAccounts.success.classified', {
        classified: res.data.classified,
        unmatched: res.data.unmatched,
      }));
      setUnmatchedSamples(res.data.unmatchedSamples ?? []);
      loadUnclassified();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('expenseAccounts.error.classify')));
    } finally {
      setClassifying(false);
    }
  }, [classifying, yearMonth, loadUnclassified, t]);

  const handleApplyRow = useCallback(
    async (row: UnclassifiedExpense) => {
      const accountId = rowAccount[row.expenseId];
      if (accountId === '' || accountId == null) {
        toast.error(t('expenseAccounts.error.accountRequired'));
        return;
      }
      setApplyingId(row.expenseId);
      try {
        await expenseAccountApi.assignAccount(row.expenseId, accountId);
        const name = accountById.get(accountId)?.name ?? t('expenseAccounts.accountFallback');
        toast.success(t('expenseAccounts.success.rowClassified', { text: row.originalText, name }));
        setUnclassified((prev) => prev.filter((r) => r.expenseId !== row.expenseId));
      } catch (err) {
        toast.error(getApiErrorMessage(err, t('expenseAccounts.error.apply')));
      } finally {
        setApplyingId(null);
      }
    },
    [rowAccount, accountById, t]
  );

  // ========== 非 ADMIN ガード ==========
  if (!isAdmin) {
    return <AccessDenied />;
  }

  // ========== Render ==========

  const headerActions = (
    <button
      onClick={openCreate}
      className="system-action px-4 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors min-h-[44px]"
    >
      {t('expenseAccounts.add')}
    </button>
  );

  return (
    <div className="system-page" data-system-page="ExpenseAccountsPage">
      <PageHeader title={t('expenseAccounts.title')} subtitle={t('expenseAccounts.subtitle')} actions={headerActions} />
      <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-[1200px] space-y-5">
      {/* ===== 科目一覧（大分類ごと） ===== */}
      {accountsLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : accounts.length === 0 && accountsFailed ? (
        <LoadFailedPanel className="system-panel bg-surface-card rounded-xl shadow-sm border border-line" testId="expense-accounts-load-failed" onRetry={() => { void loadAccounts(); }} />
      ) : accounts.length === 0 ? (
        <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line py-12 text-center">
          <h3 className="text-base font-medium text-content-secondary mb-2">{t('expenseAccounts.empty.title')}</h3>
          <p className="text-sm text-content-tertiary">
            {t('expenseAccounts.empty.description')}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {accountGroups.map((group) => (
            <div
              key={group.majorCategory}
              className="system-panel bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden"
            >
              <div className="px-4 py-2.5 bg-surface-alt border-b border-line flex items-center gap-2">
                <h3 className="system-section-title text-sm font-bold text-content">{group.majorCategory}</h3>
                <span className="system-caption system-number text-xs text-content-tertiary tabular-nums">
                  {t(group.accounts.length === 1 ? 'expenseAccounts.accountCountOne' : 'expenseAccounts.accountCount', { count: group.accounts.length })}
                </span>
              </div>
              <ul className="divide-y t-divide">
                {group.accounts.map((a) => (
                  <li
                    key={a.id}
                    className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 hover:bg-surface-hover transition-colors ${
                      a.isActive ? '' : 'opacity-60'
                    }`}
                  >
                    <span className="font-mono text-sm text-content-secondary w-16 shrink-0">
                      {a.code}
                    </span>
                    <span className="font-medium text-content flex-1 min-w-[120px]">
                      {a.name}
                      {a.isFallback && (
                        <Badge variant="gray" size="sm" className="ml-2 align-middle">
                          {t('expenseAccounts.fallbackBadge')}
                        </Badge>
                      )}
                      {(a.aliasCount ?? 0) > 0 && (
                        <span className="system-caption system-number ml-2 text-xs text-content-tertiary tabular-nums align-middle">
                          {t(a.aliasCount === 1 ? 'expenseAccounts.aliasCountOne' : 'expenseAccounts.aliasCount', { count: a.aliasCount ?? 0 })}
                        </span>
                      )}
                    </span>
                    <span className="system-caption system-number text-xs text-content-tertiary tabular-nums w-20 text-right">
                      {t('expenseAccounts.sortOrderValue', { value: a.sortOrder })}
                    </span>
                    <label className="system-label system-choice flex items-center gap-2 text-xs text-content-secondary shrink-0">
                      <span>{t('expenseAccounts.active')}</span>
                      <span className="toggle-switch">
                        <input
                          type="checkbox"
                          role="switch"
                          aria-checked={a.isActive}
                          aria-label={t('expenseAccounts.activeAria', { name: a.name })}
                          checked={a.isActive}
                          disabled={togglingId === a.id}
                          onChange={() => handleToggleActive(a)}
                        />
                        <span className="toggle-track" />
                      </span>
                    </label>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => openEdit(a)}
                        className="system-action px-2.5 py-1 text-xs font-medium rounded-md border accent-blue accent-blue-bg accent-blue-border hover:opacity-80 transition-opacity min-h-[36px]"
                      >
                        {t('expenseAccounts.edit')}
                      </button>
                      <button
                        onClick={() => setDeleteTarget(a)}
                        disabled={a.isFallback}
                        title={
                          a.isFallback
                            ? t('expenseAccounts.fallbackDeleteLocked')
                            : t('expenseAccounts.deleteAria', { name: a.name })
                        }
                        className="system-action px-2.5 py-1 text-xs font-medium rounded-md border accent-red accent-red-bg accent-red-border hover:opacity-80 transition-opacity disabled:opacity-30 disabled:cursor-not-allowed min-h-[36px]"
                      >
                        {t('expenseAccounts.delete')}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {/* ===== 別名マッピング ===== */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
        <div className="px-4 py-3 border-b border-line">
          <h3 className="system-section-title text-sm font-bold text-content">{t('expenseAccounts.alias.title')}</h3>
          <p className="system-note text-xs text-content-tertiary mt-1">
            {t('expenseAccounts.alias.description')}
          </p>
        </div>

        {/* 追加フォーム */}
        <div className="px-4 py-3 bg-surface-alt border-b border-line flex flex-col md:flex-row gap-2">
          <input
            type="text"
            value={aliasText}
            onChange={(e) => setAliasText(e.target.value)}
            placeholder={t('expenseAccounts.alias.placeholder')}
            aria-label={t('expenseAccounts.alias.inputAria')}
            className={`system-field ${inputClass} md:flex-1`}
          />
          <AccountSelect
            accounts={accounts}
            value={aliasAccountId}
            onChange={setAliasAccountId}
            ariaLabel={t('expenseAccounts.alias.accountAria')}
            placeholder={t('expenseAccounts.selectAccount')}
            className="md:w-64"
          />
          <button
            onClick={handleCreateAlias}
            disabled={aliasSaving}
            className="system-action px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-50 min-h-[44px] shrink-0"
          >
            {aliasSaving ? t('expenseAccounts.alias.saving') : t('expenseAccounts.alias.add')}
          </button>
        </div>

        {aliases.length === 0 && aliasesFailed ? (
          <LoadFailedPanel message={t('expenseAccounts.alias.loadFailed')} testId="expense-aliases-load-failed" onRetry={() => { void loadAliases(); }} />
        ) : aliases.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-sm text-content-secondary">{t('expenseAccounts.alias.empty')}</p>
          </div>
        ) : (
          <div className="system-data-region overflow-x-auto">
            <table className="system-table w-full text-sm min-w-[560px]">
              <thead>
                <tr className="bg-surface-alt border-b border-line">
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">
                    {t('expenseAccounts.alias.table.alias')}
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">
                    {t('expenseAccounts.alias.table.account')}
                  </th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">
                    {t('expenseAccounts.alias.table.source')}
                  </th>
                  <th className="px-3 py-2 text-center text-xs font-semibold text-content-secondary w-20">
                    {t('expenseAccounts.alias.table.actions')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {aliases.map((al) => {
                  const account = accountById.get(al.accountId);
                  return (
                    <tr key={al.id} className="border-b border-line last:border-b-0">
                      <td className="px-3 py-2">
                        <span className="text-content font-medium">{al.alias}</span>
                        <span className="system-caption ml-2 text-xs text-content-tertiary">
                          {t('expenseAccounts.alias.normalized', { value: al.normalizedAlias })}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-content-secondary">
                        {account ? (
                          <>
                            <span className="system-caption font-mono text-xs mr-1.5">{account.code}</span>
                            {account.name}
                          </>
                        ) : (
                          <span className="text-content-tertiary">{t('expenseAccounts.alias.deletedAccount')}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs text-content-tertiary">{al.source}</td>
                      <td className="px-3 py-2 text-center">
                        <button
                          onClick={() => setAliasDeleteTarget(al)}
                          className="system-action text-xs text-red-500 hover:text-red-600 hover:underline"
                        >
                          {t('expenseAccounts.delete')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ===== 未分類の経費 ===== */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm border border-line overflow-hidden">
        <div className="px-4 py-3 border-b border-line flex flex-wrap items-center gap-2">
          <h3 className="system-section-title text-sm font-bold text-content">{t('expenseAccounts.unclassified.title')}</h3>
          <span className="system-caption system-number text-xs text-content-tertiary tabular-nums">
            {t('expenseAccounts.itemCount', { count: unclassified.length })}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <DateField kind="month" size="l" required value={yearMonth}
              ariaLabel={t('expenseAccounts.unclassified.monthAria')}
              onChange={setYearMonth} />
            <button
              onClick={handleClassify}
              disabled={classifying}
              className="system-action px-4 py-2.5 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors disabled:opacity-50 min-h-[44px]"
            >
              {classifying ? t('expenseAccounts.unclassified.classifying') : t('expenseAccounts.unclassified.classifyAll')}
            </button>
          </div>
        </div>

        <div className="px-4 py-2.5 bg-surface-alt border-b border-line">
          <p className="system-note text-xs text-content-tertiary">
            {t('expenseAccounts.unclassified.outputNote')}
          </p>
          {unmatchedSamples.length > 0 && (
            <p className="system-note text-xs text-content-secondary mt-1.5">
              {t('expenseAccounts.unclassified.unmatchedSamples', { samples: unmatchedSamples.slice(0, 5).join(' / ') })}
            </p>
          )}
        </div>

        {unclassifiedLoading ? (
          <div className="p-4 space-y-2">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-10 rounded-lg" />
            ))}
          </div>
        ) : unclassified.length === 0 && unclassifiedFailed ? (
          <LoadFailedPanel testId="expense-unclassified-load-failed" onRetry={() => { void loadUnclassified(); }} />
        ) : unclassified.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm text-content-secondary">{t('expenseAccounts.unclassified.empty')}</p>
          </div>
        ) : (
          <>
            {/* Desktop table */}
            <div className="system-data-region hidden md:block overflow-x-auto">
              <table className="system-table w-full text-sm min-w-[720px]">
                <thead>
                  <tr className="bg-surface-alt border-b border-line">
                    <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary w-28">
                      {t('expenseAccounts.unclassified.table.date')}
                    </th>
                    <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">
                      {t('expenseAccounts.unclassified.table.originalText')}
                    </th>
                    <th className="px-3 py-2 text-right text-xs font-semibold text-content-secondary w-28">
                      {t('expenseAccounts.unclassified.table.amount')}
                    </th>
                    <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary w-64">
                      {t('expenseAccounts.unclassified.table.suggestedAccount')}
                    </th>
                    <th className="px-3 py-2 text-center text-xs font-semibold text-content-secondary w-20">
                      {t('expenseAccounts.unclassified.table.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {unclassified.map((row) => (
                    <tr key={row.expenseId} className="border-b border-line last:border-b-0">
                      <td className="px-3 py-2 text-content-secondary">{row.date}</td>
                      <td className="px-3 py-2 text-content">{row.originalText}</td>
                      <td className="system-number px-3 py-2 text-right tabular-nums text-content">
                        {yen(row.amount)}
                      </td>
                      <td className="px-3 py-2">
                        <AccountSelect
                          accounts={accounts}
                          value={rowAccount[row.expenseId] ?? ''}
                          onChange={(v) =>
                            setRowAccount((prev) => ({ ...prev, [row.expenseId]: v }))
                          }
                          ariaLabel={t('expenseAccounts.unclassified.rowAccountAria', { text: row.originalText })}
                          placeholder={t('expenseAccounts.selectAccount')}
                          className="min-h-[36px] py-1.5"
                        />
                      </td>
                      <td className="px-3 py-2 text-center">
                        <button
                          onClick={() => handleApplyRow(row)}
                          disabled={applyingId === row.expenseId}
                          className="system-action px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-50 min-h-[36px]"
                        >
                          {t('expenseAccounts.unclassified.apply')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="md:hidden divide-y t-divide">
              {unclassified.map((row) => (
                <div key={row.expenseId} className="p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-content">{row.originalText}</span>
                    <span className="system-number text-sm font-bold tabular-nums text-content shrink-0">
                      {yen(row.amount)}
                    </span>
                  </div>
                  <div className="system-caption text-xs text-content-tertiary">{row.date}</div>
                  <AccountSelect
                    accounts={accounts}
                    value={rowAccount[row.expenseId] ?? ''}
                    onChange={(v) => setRowAccount((prev) => ({ ...prev, [row.expenseId]: v }))}
                    ariaLabel={t('expenseAccounts.unclassified.rowAccountAria', { text: row.originalText })}
                    placeholder={t('expenseAccounts.selectAccount')}
                  />
                  <button
                    onClick={() => handleApplyRow(row)}
                    disabled={applyingId === row.expenseId}
                    className="system-action w-full px-3 py-2 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-50 min-h-[44px]"
                  >
                    {t('expenseAccounts.unclassified.apply')}
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* ===== 科目 追加/編集モーダル ===== */}
      {modalOpen && (
        <div
          role="presentation"
          className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t(editTarget ? 'expenseAccounts.modal.editAria' : 'expenseAccounts.modal.addAria')}
            className="system-panel bg-surface-card rounded-none md:rounded-2xl shadow-2xl w-full md:w-[520px] h-full md:h-auto md:max-h-[90vh] overflow-hidden flex flex-col"
          >
            <div className="px-6 py-4 bg-slate-700 flex items-center justify-between shrink-0">
              <h3 className="text-lg font-bold text-white">
                {t(editTarget ? 'expenseAccounts.modal.editTitle' : 'expenseAccounts.modal.addTitle')}
              </h3>
              <button
                onClick={() => setModalOpen(false)}
                className="system-action text-white/70 hover:text-white transition-colors"
                aria-label={t('expenseAccounts.modal.close')}
              >
                <svg
                  className="w-5 h-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={2}
                  stroke="currentColor"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto">
              <div>
                <label htmlFor="ea-major" className="system-label text-xs text-content-secondary mb-1 block">
                  {t('expenseAccounts.modal.majorCategory')} *
                </label>
                <SelectField
                  id="ea-major"
                  value={form.majorCategory}
                  onChange={(e) => setForm((f) => ({ ...f, majorCategory: e.target.value }))}
                  className={`system-field ${inputClass}`}
                >
                  {majorOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </SelectField>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ea-code" className="system-label text-xs text-content-secondary mb-1 block">
                    {t('expenseAccounts.modal.code')} *
                  </label>
                  <input
                    id="ea-code"
                    type="text"
                    value={form.code}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, code: toHalfWidthNum(e.target.value).trim() }))
                    }
                    placeholder={t('expenseAccounts.modal.codePlaceholder')}
                    className={`system-field ${inputClass} font-mono`}
                  />
                </div>
                <div>
                  <label htmlFor="ea-sort" className="system-label text-xs text-content-secondary mb-1 block">
                    {t('expenseAccounts.modal.sortOrder')}
                  </label>
                  <input
                    id="ea-sort"
                    type="text"
                    inputMode="numeric"
                    value={form.sortOrder}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        sortOrder: toHalfWidthNum(e.target.value).replace(/[^0-9]/g, ''),
                      }))
                    }
                    placeholder="0"
                    className={`system-field system-number ${inputClass} text-right tabular-nums`}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="ea-name" className="system-label text-xs text-content-secondary mb-1 block">
                  {t('expenseAccounts.modal.name')} *
                </label>
                <input
                  id="ea-name"
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder={t('expenseAccounts.modal.namePlaceholder')}
                  className={`system-field ${inputClass}`}
                />
              </div>
              {editTarget?.isFallback && (
                <p className="system-note text-xs accent-amber">
                  {t('expenseAccounts.modal.fallbackNote')}
                </p>
              )}
            </div>

            <div className="px-6 py-4 border-t border-line flex justify-end gap-3 shrink-0">
              <button
                onClick={() => setModalOpen(false)}
                className="system-action px-5 py-2.5 rounded-xl text-sm font-medium text-content bg-surface-alt border border-line hover:bg-surface-hover transition-colors min-h-[44px]"
              >
                {t('expenseAccounts.modal.cancel')}
              </button>
              <button
                onClick={handleSaveAccount}
                disabled={!canSaveAccount}
                className="system-action px-5 py-2.5 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-50 min-h-[44px]"
              >
                {saving ? t('expenseAccounts.modal.saving') : t('expenseAccounts.modal.save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== 科目削除確認 ===== */}
      <ConfirmDialog
        open={deleteTarget !== null}
        onConfirm={handleDeleteAccount}
        onCancel={() => setDeleteTarget(null)}
        title={t('expenseAccounts.deleteDialog.title')}
        message={
          deleteTarget
            ? t('expenseAccounts.deleteDialog.message', { code: deleteTarget.code, name: deleteTarget.name })
            : ''
        }
        variant="error"
        confirmText={deleting ? t('expenseAccounts.deleting') : t('expenseAccounts.deleteAction')}
      />

      {/* ===== 別名削除確認 ===== */}
      <ConfirmDialog
        open={aliasDeleteTarget !== null}
        onConfirm={handleDeleteAlias}
        onCancel={() => setAliasDeleteTarget(null)}
        title={t('expenseAccounts.aliasDeleteDialog.title')}
        message={
          aliasDeleteTarget
            ? t('expenseAccounts.aliasDeleteDialog.message', { alias: aliasDeleteTarget.alias })
            : ''
        }
        variant="warning"
        confirmText={t('expenseAccounts.deleteAction')}
      />
      </div>
    </div>
  );
}
