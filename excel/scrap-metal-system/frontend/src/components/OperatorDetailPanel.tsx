import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  operatorAdminApi,
  type OperatorDetail,
  type OperatorProfile,
} from '../api/operators';
import { getApiErrorMessage } from '../api/client';
import { compressImage, parsePhotos, serializePhotos } from '../utils/imageCompress';
import {
  maskIdDocument,
  summarizeWorkStats,
  shouldOfferDeactivate,
} from '../utils/operatorProfile';
import {
  actionPlan,
  basicsDirty,
  changeActionLabel,
  changeDetail,
  formatCreatedAt,
  formatRelative,
  formatStamp,
  LOGIN_CODE_PATTERN,
  recordsSinceLabel,
  type ConfirmKind,
} from '../utils/operatorAdmin';
import { Badge, Button, Skeleton } from './ui';
import Segmented from './ui/Segmented';
import Switch from './ui/Switch';
import ConfirmDialog from './ConfirmDialog';
import { RoleTag, UnlockButton } from './operators/OperatorBits';
import { useI18n } from '../i18n/useI18n';
import { DateField } from './ui';

/** 詳細から頼む操作。確認框は頁が持つ（一覧の ⋯ と同じ確認框・同じ文） */
export type DetailAction =
  | { kind: Exclude<ConfirmKind, 'role'> }
  | { kind: 'role'; toRole: 'ADMIN' | 'OPERATOR' }
  | { kind: 'ownPassword' };

export type RecordsTab = 'logins' | 'changes';

/**
 * 操作員の詳細（裁定 305〔仮番〕・D 稿 ②）。右の抽屉（手機は 1 頁）の中身。
 *
 * 段の順: 基本 → ログイン・端末 → できること → 実績 → 人事（畳む）→ この人の記録 → 停止・削除。
 * 押せる物は actionPlan だけが決める。特別アカウントを別の人が開いたときは、危ない操作を全部「理由の一行」に替える。
 *
 * <p>削除可否は<b>後端の判定をそのまま使う</b>（`detail.deletable`）。前端で
 * 組み立て直すと口径が二重になり、片方だけ直したときに「押せるのに 409」になる。</p>
 */
export default function OperatorDetailPanel({
  operatorId,
  myId = null,
  reloadKey = 0,
  lockedUntil = null,
  unlocking = false,
  onUnlock,
  onAction,
  onChanged,
  onDeleted,
  onViewRecords,
  mobile = false,
}: {
  operatorId: number;
  myId?: number | null;
  /** 頁の確認框が通ったら増やす（読み直し） */
  reloadKey?: number;
  /** 締め出し中なら解ける時刻（一覧と同じ便で取った物） */
  lockedUntil?: string | null;
  unlocking?: boolean;
  onUnlock?: () => void;
  onAction: (action: DetailAction) => void;
  /** 名前・ID・札・档案を変えたとき（一覧を読み直す） */
  onChanged?: () => void;
  onDeleted: () => void;
  onViewRecords?: (tab: RecordsTab) => void;
  /** 手機の 1 頁表示（停止・再開を下に固定） */
  mobile?: boolean;
}) {
  const { t } = useI18n();
  const [detail, setDetail] = useState<OperatorDetail | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [form, setForm] = useState<OperatorProfile>({});
  const [basics, setBasics] = useState({ name: '', loginCode: '' });
  const [savingBasics, setSavingBasics] = useState(false);
  const [savingTest, setSavingTest] = useState(false);
  const [saving, setSaving] = useState(false);
  const [hrOpen, setHrOpen] = useState(false);
  const [dateErrors, setDateErrors] = useState<Record<string, string>>({});
  const dateErrorOf = (key: string) => (m: string) => setDateErrors(prev => ({ ...prev, [key]: m }));
  const [revealId, setRevealId] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [deleting, setDeleting] = useState(false);
  /** 現金管理権限の付与/撤回の確認（native confirm は使わない — テーマ非追従・Escape 層管理外） */
  const [capConfirm, setCapConfirm] = useState<'grant' | 'revoke' | null>(null);
  // 締め出しの枠は「開いた時に締め出し中だったか」で 1 回だけ決める（後から出たり消えたりして下を動かさない・111）。
  // 開いている間に解けたら、枠はそのままで「解けました」へ置き換える
  const lockedRef = useRef(lockedUntil);
  useEffect(() => { lockedRef.current = lockedUntil; }, [lockedUntil]);
  const [lockBox, setLockBox] = useState<{ id: number; show: boolean } | null>(null);

  const load = useCallback(() => {
    operatorAdminApi.detail(operatorId)
      .then(res => {
        setLockBox(prev => (prev?.id === operatorId ? prev : { id: operatorId, show: !!lockedRef.current }));
        setDetail(res.data);
        setForm(res.data.profile ?? {});
        setBasics({ name: res.data.name, loginCode: res.data.loginCode ?? '' });
        setLoadFailed(false);
      })
      .catch(() => setLoadFailed(true));
  }, [operatorId]);

  useEffect(() => { load(); }, [load, reloadKey]);

  const set = (patch: Partial<OperatorProfile>) => setForm(f => ({ ...f, ...patch }));

  const handleSave = async () => {
    setSaving(true);
    try {
      await operatorAdminApi.saveProfile(operatorId, form);
      toast.success(t('operatorDetail.success.profileSaved'));
      onChanged?.();
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('operatorDetail.error.save')));
    } finally {
      setSaving(false);
    }
  };

  const handlePhoto = async (file: File | undefined, target: 'photo' | 'document') => {
    if (!file) return;
    try {
      const base64 = await compressImage(file, 800, 0.85);
      if (target === 'photo') {
        set({ photoImage: base64 });
      } else {
        const current = parsePhotos(form.documentImages);
        set({ documentImages: serializePhotos([...current, base64]) });
      }
    } catch {
      toast.error(t('operatorDetail.error.image'));
    }
  };

  const removeDocumentImage = (idx: number) => {
    const next = parsePhotos(form.documentImages).filter((_, i) => i !== idx);
    // serializePhotos は空配列で null を返す — 最後の1枚も消せる
    set({ documentImages: serializePhotos(next) });
  };

  const handleDelete = async () => {
    if (!detail) return;
    if (deleteConfirmName.trim() !== detail.name) {
      toast.error(t('operatorDetail.error.confirmName'));
      return;
    }
    setDeleting(true);
    try {
      await operatorAdminApi.remove(operatorId);
      toast.success(t('operatorDetail.success.deleted', { name: detail.name }));
      onDeleted();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('operatorDetail.error.delete')));
      load();   // 後端が 409 で止めた理由を取り直す
    } finally {
      setDeleting(false);
    }
  };

  if (loadFailed && !detail) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 px-4 py-10 text-center" data-testid="operator-detail-load-failed">
        <p className="text-sm font-medium text-content-secondary">{t('operators.loadFailed.title')}</p>
        <Button variant="secondary" size="sm" onClick={load}>{t('operators.loadFailed.retry')}</Button>
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="p-4 space-y-3" aria-busy="true">
        {[1, 2, 3].map(i => <Skeleton key={i} className="h-20 rounded-xl" />)}
      </div>
    );
  }

  const self = detail.isSelf;
  const plan = actionPlan(detail, self ? detail.id : myId);
  const lockedOut = plan.reasonKey != null;
  const dirty = basicsDirty(detail, basics);
  const loginCodeInvalid = basics.loginCode.trim() !== '' && !LOGIN_CODE_PATTERN.test(basics.loginCode.trim());
  const nameEmpty = basics.name.trim() === '';
  const canSaveBasics = (dirty.name || dirty.loginCode) && !loginCodeInvalid && !nameEmpty && !savingBasics;

  const saveBasics = async () => {
    if (!canSaveBasics) return;
    setSavingBasics(true);
    try {
      if (dirty.name) await operatorAdminApi.rename(operatorId, basics.name.trim());
      if (dirty.loginCode) await operatorAdminApi.changeLoginCode(operatorId, basics.loginCode.trim());
      toast.success(t('operators.detail.saved'));
      onChanged?.();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('operators.detail.saveFailed')));
    } finally {
      setSavingBasics(false);
      load();
    }
  };

  const toggleTest = async (next: boolean) => {
    if (savingTest) return;
    setSavingTest(true);
    try {
      await operatorAdminApi.setTestAccount(operatorId, next);
      toast.success(t('operators.detail.testSaved'));
      onChanged?.();
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('operators.error.action')));
    } finally {
      setSavingTest(false);
    }
  };

  const stats = summarizeWorkStats(detail.stats?.byType ?? []);
  const formerSlips = (detail.stats?.formerNames ?? []).filter(f => Number(f.slip_count) > 0);
  const blockerText = (detail.deleteBlockers ?? [])
    .map(blocker => t('operatorDetail.delete.blockerCount', {
      label: blocker.label,
      count: Number(blocker.count || 0).toLocaleString(),
    }))
    .join(t('operatorDetail.delete.blockerSeparator'));
  const documentImages = parsePhotos(form.documentImages);
  const hasCashCap = (detail.capabilities ?? []).includes('CASH_FUND_MANAGE');
  const isAdminRole = detail.role === 'ADMIN';
  const now = Date.now();
  const devices = detail.devicesToday ?? [];
  const recent = (detail.recentChanges ?? []).slice(0, 5);
  const reason = plan.reasonKey ? t(plan.reasonKey) : null;

  /** 停止・再開（手機は下に固定） */
  const stopButton = self || lockedOut ? null : detail.active ? (
    <Button variant="secondary" onClick={() => onAction({ kind: 'deactivate' })} className="accent-red" data-testid="operator-detail-stop">
      {t(shouldOfferDeactivate(detail) ? 'operatorDetail.delete.deactivateAction' : 'operators.detail.stop')}
    </Button>
  ) : (
    <Button variant="secondary" onClick={() => onAction({ kind: 'reactivate' })} data-testid="operator-detail-reactivate">
      {t('operators.detail.reactivate')}
    </Button>
  );

  return (
    <div className="divide-y divide-line" data-testid="operator-detail">
      {/* ============ 基本 ============ */}
      <Section title={t('operators.detail.section.basic')}>
        {reason && (
          <p className="rounded-lg bg-surface-alt px-3 py-2 text-xs leading-relaxed text-content-secondary" data-testid="operator-detail-special-locked">
            {reason}
          </p>
        )}
        {plan.canEditBasics ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField label={t('operators.detail.name')} value={basics.name}
              onChange={v => setBasics(b => ({ ...b, name: v }))}
              error={nameEmpty ? t('operators.detail.nameRequired') : undefined} testId="operator-detail-name" />
            <TextField label={t('operators.detail.loginId')} value={basics.loginCode} mono
              onChange={v => setBasics(b => ({ ...b, loginCode: v }))}
              error={loginCodeInvalid ? t('operators.detail.loginIdInvalid') : undefined} testId="operator-detail-login-code" />
          </div>
        ) : (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-content-tertiary">{t('operators.detail.name')}</dt>
            <dd className="break-words text-content">{detail.name}</dd>
            <dt className="text-content-tertiary">{t('operators.detail.loginId')}</dt>
            <dd className="break-all font-mono text-content">{detail.loginCode ?? '—'}</dd>
          </dl>
        )}
        {(detail.formerNames?.length ?? 0) > 0 && (
          <p className="text-xs text-content-tertiary" data-testid="operator-detail-former-names">
            {t('operators.detail.formerNames', { names: detail.formerNames!.map(f => f.name).join('、') })}
          </p>
        )}
        {plan.canEditBasics && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-content-tertiary">{t('operators.detail.saveBasicsNote')}</span>
            <Button size="sm" onClick={() => void saveBasics()} disabled={!canSaveBasics} data-testid="operator-detail-save-basics">
              {savingBasics ? t('operatorDetail.saving') : t('operators.detail.saveBasics')}
            </Button>
          </div>
        )}

        <Row label={t('operators.detail.role')}>
          {plan.canChangeRole ? (
            <Segmented<'ADMIN' | 'OPERATOR'>
              value={detail.role as 'ADMIN' | 'OPERATOR'}
              ariaLabel={t('operators.detail.role')}
              testId="operator-detail-role"
              touch
              options={[
                { value: 'ADMIN', label: t('operators.roleTag.admin') },
                { value: 'OPERATOR', label: t('operators.roleTag.operator') },
              ]}
              onChange={v => onAction({ kind: 'role', toRole: v })}
            />
          ) : (
            <span className="inline-flex flex-col items-end gap-1">
              <RoleTag op={detail} />
              {self && <span className="text-[11px] text-content-tertiary">{t('operators.detail.selfRoleNote')}</span>}
            </span>
          )}
        </Row>
        <Row label={t('operators.detail.test')} hint={t('operators.detail.testHint')}>
          <Switch checked={detail.testAccount === true} onChange={v => void toggleTest(v)}
            disabled={!plan.canEditBasics || savingTest} ariaLabel={t('operators.detail.test')} testId="operator-detail-test" />
        </Row>
        <Row label={t('operators.detail.created')}>
          <span className="text-sm tabular-nums text-content-secondary">{formatCreatedAt(detail.createdAt, t)}</span>
        </Row>
      </Section>

      {/* ============ ログイン・端末 ============ */}
      <Section title={t('operators.detail.section.login')}>
        {lockBox?.id === operatorId && lockBox.show && (
          <div data-no-jump="initial" data-testid="operator-detail-lock"
            className="flex min-h-[2.75rem] flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2">
            {lockedUntil ? <>
              <span className="text-xs font-medium accent-amber">{t('operators.detail.lockWarn', { time: lockedUntil })}</span>
              {onUnlock && <UnlockButton opId={detail.id} until={lockedUntil} busy={unlocking} onUnlock={onUnlock} />}
            </> : (
              <span className="text-xs font-medium text-content-secondary">{t('operators.detail.lockCleared')}</span>
            )}
          </div>
        )}
        <p className="text-sm text-content-secondary">
          {t('operators.detail.lastLogin', {
            when: `${formatRelative(detail.lastLoginAt, now, t)}${detail.lastLoginDevice ? `・${detail.lastLoginDevice}` : ''}`,
          })}
        </p>
        <div>
          <p className="mb-1 text-xs font-medium text-content-tertiary">{t('operators.detail.devicesToday')}</p>
          {devices.length === 0 ? (
            <p className="text-xs text-content-tertiary">{t('operators.detail.noDevices')}</p>
          ) : (
            <ul className="space-y-1" data-testid="operator-detail-devices">
              {devices.map((d, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-content-secondary">
                  <span className="font-medium text-content">{d.label ?? '—'}</span>
                  <span className="tabular-nums">{t('operators.detail.deviceSince', { time: formatStamp(d.since) })}</span>
                  {d.ip && <span className="font-mono text-content-tertiary">{d.ip}</span>}
                  {d.newDevice && <Badge variant="amber" size="sm">{t('operators.detail.newDevice')}</Badge>}
                </li>
              ))}
            </ul>
          )}
        </div>
        {!lockedOut && (
          <div className="flex flex-wrap gap-2">
            {self ? (
              <>
                <Button variant="secondary" size="sm" onClick={() => onAction({ kind: 'ownPassword' })} data-testid="operator-detail-own-password">
                  {t('operators.detail.ownPassword')}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => onAction({ kind: 'logoutOthers' })} data-testid="operator-detail-logout-others">
                  {t('operators.detail.logoutOthers')}
                </Button>
              </>
            ) : (
              <>
                <Button variant="secondary" size="sm" onClick={() => onAction({ kind: 'password' })} data-testid="operator-detail-password">
                  {t('operators.detail.resetPassword')}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => onAction({ kind: 'logout' })} data-testid="operator-detail-logout">
                  {t('operators.detail.logoutAll')}
                </Button>
              </>
            )}
          </div>
        )}
        {self && <p className="text-[11px] text-content-tertiary">{t('operators.detail.selfLogoutNote')}</p>}
      </Section>

      {/* ============ できること ============ */}
      <Section title={t('operators.detail.section.can')}>
        <table className="w-full text-sm">
          <caption className="sr-only">{t('operators.can.head')}</caption>
          <tbody>
            {([
              ['operators.can.slips', true],
              ['operators.can.management', isAdminRole],
              ['operators.can.thisScreen', isAdminRole],
            ] as const).map(([key, yes]) => (
              <tr key={key} className="border-b border-line last:border-0">
                <td className="py-1.5 text-content-secondary">{t(key)}</td>
                <td className={`py-1.5 text-right text-xs font-semibold ${yes ? 'accent-emerald' : 'text-content-tertiary'}`}>
                  {yes ? t('operators.can.yes') : t('operators.can.no')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Row label={t('operators.can.cash')} hint={t('operators.can.cashHint')}>
          <Switch checked={hasCashCap} onChange={() => setCapConfirm(hasCashCap ? 'revoke' : 'grant')}
            ariaLabel={t('operators.can.cash')} testId="operator-detail-cash" />
        </Row>
        {capConfirm && (
          <ConfirmDialog
            open
            variant={capConfirm === 'revoke' ? 'warning' : 'confirm'}
            title={t(capConfirm === 'revoke' ? 'operatorDetail.capability.revokeTitle' : 'operatorDetail.capability.grantTitle')}
            message={capConfirm === 'revoke'
              ? t('operatorDetail.capability.revokeMessage', { name: detail.name })
              : t('operatorDetail.capability.grantMessage', { name: detail.name })}
            confirmText={t(capConfirm === 'revoke' ? 'operatorDetail.capability.revoke' : 'operatorDetail.capability.grant')}
            cancelText={t('operators.cancel')}
            onCancel={() => setCapConfirm(null)}
            onConfirm={async () => {
              const mode = capConfirm;
              setCapConfirm(null);
              try {
                if (mode === 'revoke') {
                  await operatorAdminApi.revokeCapability(operatorId, 'CASH_FUND_MANAGE');
                  toast.success(t('operatorDetail.capability.revokeSuccess', { name: detail.name }));
                } else {
                  await operatorAdminApi.grantCapability(operatorId, 'CASH_FUND_MANAGE');
                  toast.success(t('operatorDetail.capability.grantSuccess', { name: detail.name }));
                }
                load();
              } catch (err) {
                toast.error(getApiErrorMessage(err, t('operatorDetail.capability.error')));
              }
            }}
          />
        )}
      </Section>

      {/* ============ 実績 ============ */}
      <Section title={t('operators.detail.section.stats')}>
        <div className="grid grid-cols-2 gap-2">
          <Stat label={t('operatorDetail.stats.purchaseCount')} value={t('operatorDetail.stats.slipCount', { count: stats.purchase.count.toLocaleString() })} />
          <Stat label={t('operatorDetail.stats.purchaseAmount')} value={`¥${stats.purchase.amount.toLocaleString()}`} />
          <Stat label={t('operatorDetail.stats.saleCount')} value={t('operatorDetail.stats.slipCount', { count: stats.sale.count.toLocaleString() })} />
          <Stat label={t('operatorDetail.stats.lastDate')} value={stats.lastDate ?? '—'} />
        </div>
        {formerSlips.map(f => (
          <p key={f.name} className="text-[11px] text-content-tertiary">
            {t('operators.stats.formerIncluded', { name: f.name, n: Number(f.slip_count).toLocaleString() })}
          </p>
        ))}
        <p className="system-note text-[11px] leading-relaxed text-content-tertiary">{t('operatorDetail.stats.caveat')}</p>
      </Section>

      {/* ============ 人事（畳む・自前の一行。原生の折り畳みは使わない） ============ */}
      <section className="px-4 py-3 md:px-5">
        <button type="button" onClick={() => setHrOpen(o => !o)} aria-expanded={hrOpen}
          data-testid="operator-detail-hr-toggle"
          className="flex w-full items-center justify-between gap-2 rounded-lg py-1 text-left text-sm font-bold text-content hover:text-content-heading max-md:min-h-touch">
          <span>{t('operators.detail.section.hr')}</span>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            className={`shrink-0 transition-transform ${hrOpen ? 'rotate-90' : ''}`}><path d="m9 6 6 6-6 6" /></svg>
        </button>
        {hrOpen && (
          <div className="mt-3 space-y-3" data-testid="operator-detail-hr">
            <div className="flex flex-col gap-4">
              {/* 本人写真 */}
              <div className="flex items-end gap-3">
                <div className="system-panel w-24 h-24 rounded-xl border border-line bg-surface-card overflow-hidden flex items-center justify-center">
                  {form.photoImage
                    ? <img src={form.photoImage} alt={t('operatorDetail.photo.alt')} className="w-full h-full object-cover" />
                    : <span className="system-caption text-xs text-content-tertiary">{t('operatorDetail.photo.none')}</span>}
                </div>
                <div className="flex gap-1">
                  <label className="system-label text-xs px-2 py-1.5 rounded-lg border border-line text-content-secondary hover:bg-surface-hover cursor-pointer max-md:min-h-touch flex items-center">
                    {t('operatorDetail.photo.select')}
                    <input type="file" accept="image/*" className="hidden"
                      onChange={e => handlePhoto(e.target.files?.[0], 'photo')} />
                  </label>
                  {form.photoImage && (
                    <button type="button" onClick={() => set({ photoImage: null })}
                      className="system-action text-xs px-2 py-1.5 rounded-lg border border-line text-content-secondary hover:bg-surface-hover max-md:min-h-touch">
                      {t('operatorDetail.photo.delete')}
                    </button>
                  )}
                </div>
              </div>

              {/* 文字項目 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label={t('operatorDetail.field.phone')} value={form.phone} onChange={v => set({ phone: v })} />
                <Field label={t('operatorDetail.field.email')} value={form.email} onChange={v => set({ email: v })} />
                <Field label={t('operatorDetail.field.postalCode')} value={form.postalCode} onChange={v => set({ postalCode: v })} />
                <Field label={t('operatorDetail.field.address')} value={form.address} onChange={v => set({ address: v })} />
                <Field label={t('operatorDetail.field.department')} value={form.department} onChange={v => set({ department: v })} />
                <Field label={t('operatorDetail.field.jobTitle')} value={form.jobTitle} onChange={v => set({ jobTitle: v })} />
                <Field label={t('operatorDetail.field.birthDate')} date="birth" value={form.birthDate} onChange={v => set({ birthDate: v })} onDateError={dateErrorOf('birthDate')} />
                <Field label={t('operatorDetail.field.hiredOn')} date="day" value={form.hiredOn} onChange={v => set({ hiredOn: v })} onDateError={dateErrorOf('hiredOn')} />
                <Field label={t('operatorDetail.field.retiredOn')} date="day" value={form.retiredOn} onChange={v => set({ retiredOn: v })} onDateError={dateErrorOf('retiredOn')} />
                <Field label={t('operatorDetail.field.emergencyName')} value={form.emergencyContactName}
                  onChange={v => set({ emergencyContactName: v })} />
                <Field label={t('operatorDetail.field.emergencyPhone')} value={form.emergencyContactPhone}
                  onChange={v => set({ emergencyContactPhone: v })} />
                <Field label={t('operatorDetail.field.documentType')} value={form.idDocumentType}
                  onChange={v => set({ idDocumentType: v })} />

                {/* 証件番号は既定で伏せる */}
                <label className="block">
                  <span className="system-caption text-xs font-medium text-content-secondary">{t('operatorDetail.field.documentNumber')}</span>
                  <div className="mt-1 flex gap-1.5">
                    {revealId ? (
                      <input
                        value={form.idDocumentNo ?? ''}
                        onChange={e => set({ idDocumentNo: e.target.value || null })}
                        className="system-field flex-1 min-w-0 rounded-lg border border-line bg-surface-card px-3 py-2 text-sm font-mono text-content max-md:min-h-touch"
                      />
                    ) : (
                      <div className="system-panel flex-1 min-w-0 rounded-lg border border-line bg-surface-card px-3 py-2 text-sm font-mono text-content-secondary max-md:min-h-touch flex items-center">
                        {maskIdDocument(form.idDocumentNo)}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setRevealId(r => !r)}
                      className="system-action shrink-0 text-xs px-2.5 rounded-lg border border-line text-content-secondary hover:bg-surface-hover max-md:min-h-touch"
                    >
                      {revealId ? t('operatorDetail.action.hide') : t('operatorDetail.action.show')}
                    </button>
                  </div>
                </label>
              </div>
            </div>

            {/* 証件写し */}
            <div>
              <span className="system-caption text-xs font-medium text-content-secondary">{t('operatorDetail.documents.title')}</span>
              <div className="mt-1 flex flex-wrap gap-2 items-start">
                {documentImages.map((img, i) => (
                  <div key={i} className="relative">
                    <img src={img} alt={t('operatorDetail.documents.imageAlt', { number: i + 1 })}
                      className="w-24 h-16 object-cover rounded-lg border border-line" />
                    <button
                      type="button"
                      onClick={() => removeDocumentImage(i)}
                      aria-label={t('operatorDetail.documents.deleteAria', { number: i + 1 })}
                      className="system-action system-action--inline absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-red-500 text-white text-xs leading-none"
                    >
                      ×
                    </button>
                  </div>
                ))}
                <label className="system-label w-24 h-16 rounded-lg border border-dashed border-line flex items-center justify-center text-xs text-content-tertiary cursor-pointer hover:bg-surface-hover">
                  {t('operatorDetail.documents.add')}
                  <input type="file" accept="image/*" className="hidden"
                    onChange={e => handlePhoto(e.target.files?.[0], 'document')} />
                </label>
              </div>
            </div>

            <label className="block">
              <span className="system-caption text-xs font-medium text-content-secondary">{t('operatorDetail.field.note')}</span>
              <textarea
                value={form.note ?? ''}
                onChange={e => set({ note: e.target.value || null })}
                rows={2}
                className="system-field mt-1 w-full rounded-lg border border-line bg-surface-card px-3 py-2 text-sm text-content"
              />
            </label>

            <div className="flex justify-end">
              <Button onClick={handleSave} disabled={saving || Object.values(dateErrors).some(Boolean)}>
                {saving ? t('operatorDetail.saving') : t('operatorDetail.saveProfile')}
              </Button>
            </div>
          </div>
        )}
      </section>

      {/* ============ この人の記録 ============ */}
      <Section title={t('operators.detail.section.records')}>
        {recent.length === 0 ? (
          <p className="text-xs text-content-tertiary">{t('operators.records.recentEmpty')}</p>
        ) : (
          <ul className="space-y-1.5" data-testid="operator-detail-recent">
            {recent.map(e => (
              <li key={e.id} className="text-xs leading-relaxed text-content-secondary">
                <span className="tabular-nums text-content-tertiary">{formatStamp(e.occurredAt)}</span>{' '}
                <span className="font-medium text-content">{e.actorName ?? '—'}</span>{' '}
                {changeActionLabel(e.action, t)}
                {changeDetail(e, t) && <span className="text-content-tertiary">（{changeDetail(e, t)}）</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] text-content-tertiary">{recordsSinceLabel(detail.recordsSince, t)}</p>
        {onViewRecords && (
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <button type="button" onClick={() => onViewRecords('logins')} className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-300 max-md:min-h-touch">
              {t('operators.records.viewLogins')}
            </button>
            <button type="button" onClick={() => onViewRecords('changes')} className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-300 max-md:min-h-touch">
              {t('operators.records.viewChanges')}
            </button>
          </div>
        )}
      </Section>

      {/* ============ 停止・削除 ============ */}
      <Section title={t('operators.detail.section.danger')} danger>
        {self ? (
          <p className="system-note text-xs text-content-secondary">{t('operatorDetail.delete.self')}</p>
        ) : lockedOut ? (
          <p className="system-note text-xs text-content-secondary">{reason}</p>
        ) : (
          <>
            {!detail.active && <p className="text-xs text-content-secondary">{t('operators.detail.stoppedNote')}</p>}
            {!mobile && stopButton && <div>{stopButton}</div>}
            {detail.deletable ? (
              <>
                <p className="system-note text-xs text-content-secondary">
                  {t('operatorDetail.delete.allowedLead')}<b>{t('operatorDetail.delete.irreversible')}</b>{t('operatorDetail.delete.allowedTail')}
                </p>
                <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
                  <input
                    value={deleteConfirmName}
                    onChange={e => setDeleteConfirmName(e.target.value)}
                    placeholder={t('operatorDetail.delete.confirmPlaceholder', { name: detail.name })}
                    className="system-field flex-1 rounded-lg border border-line bg-surface-card px-3 py-2 text-sm text-content max-md:min-h-touch"
                  />
                  <button
                    type="button"
                    onClick={handleDelete}
                    disabled={deleting || deleteConfirmName.trim() !== detail.name}
                    className="system-action shrink-0 text-sm px-4 py-2 rounded-lg border border-red-500/40 accent-red hover:bg-red-500/10 disabled:opacity-40 disabled:cursor-not-allowed max-md:min-h-touch"
                  >
                    {deleting ? t('operatorDetail.delete.deleting') : t('operatorDetail.delete.action')}
                  </button>
                </div>
              </>
            ) : (
              <div className="flex items-start gap-2">
                <Badge variant="gray">{t('operatorDetail.delete.blocked')}</Badge>
                <p className="system-note text-xs text-content-secondary flex-1" data-testid="operator-detail-delete-blocked">
                  {/* もう停止しているのに「停止してください」と言わない */}
                  {detail.active ? <>
                    {t('operatorDetail.delete.blockedLead', { blockers: blockerText })}<b>{t('operatorDetail.delete.deactivateEmphasis')}</b>{t('operatorDetail.delete.blockedTail')}
                  </> : t('operatorDetail.delete.blockedStopped', { blockers: blockerText })}
                </p>
              </div>
            )}
          </>
        )}
      </Section>

      {/* 手機: 停止・再開は下に固定（D 稿 ⑥） */}
      {mobile && stopButton && (
        <div className="sticky bottom-0 z-10 border-t border-line bg-surface-card px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          data-testid="operator-detail-mobile-danger">
          <div className="[&>button]:w-full">{stopButton}</div>
        </div>
      )}
    </div>
  );
}

function Section({ title, children, danger = false }: { title: string; children: ReactNode; danger?: boolean }) {
  return (
    <section className="space-y-3 px-4 py-4 md:px-5">
      <h4 className={`text-sm font-bold ${danger ? 'accent-red' : 'text-content'}`}>{title}</h4>
      {children}
    </section>
  );
}

/** 左に名前（と小さい説明）、右に値・開関 */
function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-sm text-content">{label}</div>
        {hint && <div className="text-[11px] leading-snug text-content-tertiary">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function TextField({ label, value, onChange, error, mono = false, testId }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  mono?: boolean;
  testId: string;
}) {
  return (
    <label className="block min-w-0">
      <span className="system-caption text-xs font-medium text-content-secondary">{label}</span>
      <input
        value={value}
        onChange={e => onChange(e.target.value)}
        autoCapitalize="none"
        aria-label={label}
        data-testid={testId}
        aria-invalid={error ? true : undefined}
        className={`system-field mt-1 w-full rounded-lg border bg-surface-card px-3 py-2 text-sm text-content max-md:min-h-touch ${mono ? 'font-mono' : ''} ${error ? 'border-red-500' : 'border-line'}`}
      />
      {/* 誤りの字は高さを取ってから出す（下を押し下げない・111） */}
      <span className="mt-0.5 block min-h-[1rem] text-[11px] accent-red">{error ?? ''}</span>
    </label>
  );
}

function Field({
  label, value, onChange, date, onDateError,
}: {
  label: string;
  value: string | null | undefined;
  onChange: (v: string | null) => void;
  date?: 'day' | 'birth';
  /** 日付の字が読めないとき（直ったら空文字）。親の保存を止める */
  onDateError?: (message: string) => void;
}) {
  return (
    <label className="block">
      <span className="system-caption text-xs font-medium text-content-secondary">{label}</span>
      {date ? (
        <DateField full birth={date === 'birth'} className="mt-1 flex h-10 max-md:h-auto" ariaLabel={label} value={value}
          // 空文字は null として送る — 後端は消して入れ直すので本当に消える
          onChange={v => onChange(v || null)} onErrorChange={onDateError} />
      ) : (
        <input
          value={value ?? ''}
          // 空文字は null として送る — 後端は消して入れ直すので本当に消える
          onChange={e => onChange(e.target.value || null)}
          className="system-field mt-1 w-full rounded-lg border border-line bg-surface-card px-3 py-2 text-sm text-content max-md:min-h-touch"
        />
      )}
    </label>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="system-panel rounded-lg border border-line bg-surface-card px-3 py-2">
      <div className="system-caption text-[11px] text-content-tertiary">{label}</div>
      <div className="system-number text-sm font-semibold text-content mt-0.5 tabular-nums">{value}</div>
    </div>
  );
}
