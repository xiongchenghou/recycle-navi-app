import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  lookupDeviceAdminApi,
  type IssuedLookupCode,
  type LookupDeviceEvent,
  type LookupDeviceView,
  type LookupDevicesOverview,
} from '../api/lookupDevices';
import { describeDevice, deviceStatus } from '../utils/lookupDeviceInfo';
import { getApiErrorMessage } from '../api/client';
import { Alert, Button, Card, Input, Skeleton } from '../components/ui';
import ConfirmDialog from '../components/ConfirmDialog';
import PageHeader from '../components/PageHeader';
import { useI18n } from '../i18n/useI18n';

/**
 * 設定 → 会社しらべ端末（ADMIN 限定、V98）。
 *
 * <p>kaisha.recycle-navi.co.jp（老板娘の独立アプリ）を開ける端末の管理。
 * MAC アドレスはブラウザから読めないので、「この端末だけ」は
 * <b>登録コード（15 分・1 回限り）→ 端末令牌（180 日）</b>の交換で表す。</p>
 *
 * <ul>
 *   <li>発行したコードの原文は<b>この画面で 1 回だけ</b>見える。閉じたら DOM から消える —— DB にはハッシュしか無い</li>
 *   <li>停止は 2 段確認。押した瞬間からその端末では開けなくなる</li>
 *   <li>通路が閉じている（{@code COMPANY_LOOKUP_ENABLED=false}）ときは黙らず警告する</li>
 * </ul>
 */
export default function LookupDeviceSettingsPage() {
  const { t } = useI18n();
  const [data, setData] = useState<LookupDevicesOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [showIssue, setShowIssue] = useState(false);
  const [label, setLabel] = useState('');
  const [issuing, setIssuing] = useState(false);
  const [issued, setIssued] = useState<IssuedLookupCode | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<LookupDeviceView | null>(null);
  const [resumeTarget, setResumeTarget] = useState<LookupDeviceView | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LookupDeviceView | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [historyOf, setHistoryOf] = useState<number | null>(null);
  const [history, setHistory] = useState<LookupDeviceEvent[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const load = useCallback(() => {
    lookupDeviceAdminApi.overview()
      .then(res => setData(res.data))
      .catch(err => toast.error(getApiErrorMessage(err, t('lookupDevices.error.load'))))
      .finally(() => setLoading(false));
  }, [t]);

  useEffect(() => { load(); }, [load]);

  const handleIssue = async () => {
    const clean = label.trim();
    if (!clean) {
      toast.error(t('lookupDevices.error.labelRequired'));
      return;
    }
    setIssuing(true);
    try {
      const res = await lookupDeviceAdminApi.issueCode(clean);
      // 原文はこの state にだけ居る。閉じたら null に戻し、二度と出さない
      setIssued(res.data);
      setShowIssue(false);
      setLabel('');
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('lookupDevices.error.issue')));
    } finally {
      setIssuing(false);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await lookupDeviceAdminApi.revoke(revokeTarget.id);
      toast.success(t('lookupDevices.success.revoked', { label: revokeTarget.label }));
      setRevokeTarget(null);
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('lookupDevices.error.revoke')));
    } finally {
      setRevoking(false);
    }
  };

  const handleResume = async () => {
    if (!resumeTarget) return;
    setRevoking(true);
    try {
      await lookupDeviceAdminApi.resume(resumeTarget.id);
      toast.success(t('lookupDevices.success.resumed', { label: resumeTarget.label }));
      setResumeTarget(null);
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('lookupDevices.error.resume')));
    } finally {
      setRevoking(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setRevoking(true);
    try {
      await lookupDeviceAdminApi.remove(deleteTarget.id);
      toast.success(t('lookupDevices.success.deleted', { label: deleteTarget.label }));
      setDeleteTarget(null);
      if (historyOf === deleteTarget.id) setHistoryOf(null);
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('lookupDevices.error.delete')));
    } finally {
      setRevoking(false);
    }
  };

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(t('lookupDevices.issued.copyFailed'));
    }
  };

  const toggleHistory = (device: LookupDeviceView) => {
    if (historyOf === device.id) {
      setHistoryOf(null);
      return;
    }
    setHistoryOf(device.id);
    setHistory([]);
    setHistoryLoading(true);
    lookupDeviceAdminApi.events(device.id, 50)
      .then(res => setHistory(res.data))
      .catch(err => toast.error(getApiErrorMessage(err, t('lookupDevices.history.error'))))
      .finally(() => setHistoryLoading(false));
  };

  const fmt = (v: string | null | undefined) => (v ? v.replace('T', ' ').slice(0, 16) : '—');

  // 最高指示 111 ④: 一覧（と「無効」の警告を決める enabled）が返るまで、真の頁と同じ形の骨架だけを出す。
  // 返ったら一度で全部画く（警告だけ後から差し込まない）。
  if (loading) {
    return (
      <div className="system-page" data-system-page="LookupDeviceSettingsPage" aria-busy="true">
        <PageHeader
          title={t('lookupDevices.title')}
          subtitle={t('lookupDevices.subtitle')}
          actions={<Skeleton className="h-10 w-32 rounded-lg" />}
        />
        <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-[1200px] space-y-3" data-load-gate="skeleton">
          {[1, 2].map(i => <Skeleton key={i} className="h-44 rounded-xl" />)}
        </div>
      </div>
    );
  }

  const devices = data?.devices ?? [];
  const pending = data?.pendingCodes ?? [];

  return (
    <div className="system-page" data-system-page="LookupDeviceSettingsPage">
      <PageHeader
        title={t('lookupDevices.title')}
        subtitle={t('lookupDevices.subtitle')}
        actions={<Button onClick={() => { setIssued(null); setShowIssue(true); }}>{t('lookupDevices.issue')}</Button>}
      />
      <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-[1200px] space-y-5">
        {/* enabled はサーバの設定値で、この頁の操作（発行・停止・削除の再読込）では変わらない。骨架の後に一度で出る */}
        {data && !data.enabled && (
          <Alert variant="error" data-no-jump="initial">{t('lookupDevices.disabled')}</Alert>
        )}

        {showIssue && (
          <Card className="p-4 md:p-5 space-y-3" data-testid="lookup-issue-form">
            <h2 className="text-base font-semibold text-content">{t('lookupDevices.issue.title')}</h2>
            <Input
              id="lookup-device-label"
              label={t('lookupDevices.issue.label')}
              value={label}
              maxLength={40}
              placeholder={t('lookupDevices.issue.placeholder')}
              onChange={e => setLabel(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleIssue(); }}
              autoFocus
            />
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="max-md:min-h-touch px-4 py-2 rounded-lg border border-line text-content-secondary hover:bg-surface-hover"
                onClick={() => { setShowIssue(false); setLabel(''); }}
              >
                {t('lookupDevices.issue.cancel')}
              </button>
              <Button onClick={handleIssue} disabled={issuing}>{t('lookupDevices.issue.submit')}</Button>
            </div>
          </Card>
        )}

        {issued && (
          <Card className="p-4 md:p-5 space-y-3 border-2 border-blue-300 dark:border-blue-700" data-testid="lookup-issued-code">
            <h2 className="text-base font-semibold text-content">{t('lookupDevices.issued.title')}</h2>
            <p className="text-sm text-content-secondary">{t('lookupDevices.issued.forDevice', { label: issued.deviceLabel })}</p>
            <div className="font-mono text-2xl md:text-3xl tracking-[0.15em] text-center py-3 rounded-lg bg-surface-alt select-all">
              {issued.code}
            </div>
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => copyCode(issued.code)}
                className="max-md:min-h-touch px-4 py-2 rounded-lg border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950 text-sm font-semibold text-blue-700 dark:text-blue-300"
                data-testid="lookup-copy-code"
              >
                {copied ? t('lookupDevices.issued.copied') : t('lookupDevices.issued.copy')}
              </button>
            </div>
            <p className="text-sm text-content-secondary">{t('lookupDevices.issued.hint')}</p>
            <div className="flex justify-end">
              <Button onClick={() => setIssued(null)}>{t('lookupDevices.issued.close')}</Button>
            </div>
          </Card>
        )}

        {devices.length === 0 ? (
          <Card className="p-5"><p className="text-sm text-content-secondary">{t('lookupDevices.empty')}</p></Card>
        ) : (
          <ul className="space-y-3" data-testid="lookup-device-list">
            {devices.map(d => {
              const status = deviceStatus(d.lastSeenAt, d.revokedAt);
              const tone =
                status.kind === 'live' ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
                : status.kind === 'stopped' ? 'bg-surface-alt text-content-secondary'
                : status.kind === 'today' ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200'
                : 'bg-surface-alt text-content-secondary';
              const model = describeDevice(d.userAgent);
              const open = historyOf === d.id;
              return (
                <li key={d.id}>
                  <Card className="p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-content break-words">{d.label}</div>
                        <div className="text-xs text-content-secondary">
                          {t('lookupDevices.info.device')}{t('common.colon')}{model ?? t('lookupDevices.info.deviceUnknown')}
                        </div>
                      </div>
                      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}>
                        {t(`lookupDevices.status.${status.kind}` as Parameters<typeof t>[0])}
                      </span>
                    </div>

                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                      <dt className="text-content-muted">{t('lookupDevices.info.activated')}</dt>
                      <dd className="text-content-secondary tabular-nums break-all">
                        {fmt(d.activatedAt)}{d.activatedIp ? ` ・ ${t('lookupDevices.info.ip')} ${d.activatedIp}` : ''}
                      </dd>
                      <dt className="text-content-muted">{t('lookupDevices.info.lastSeen')}</dt>
                      <dd className="text-content-secondary tabular-nums break-all">
                        {d.lastSeenAt ? fmt(d.lastSeenAt) : t('lookupDevices.never')}
                        {d.lastSeenIp ? ` ・ ${t('lookupDevices.info.ip')} ${d.lastSeenIp}` : ''}
                        {` ・ ${t('lookupDevices.info.count')} ${d.requestCount}`}
                      </dd>
                      <dt className="text-content-muted">{t('lookupDevices.info.issuedBy')}</dt>
                      <dd className="text-content-secondary break-all">{d.issuedBy ?? '—'}</dd>
                      {d.revokedAt ? (
                        <>
                          <dt className="text-content-muted">{t('lookupDevices.status.stopped')}</dt>
                          <dd className="text-content-secondary">{t('lookupDevices.revoked', { by: d.revokedBy ?? '—' })}</dd>
                        </>
                      ) : null}
                    </dl>

                    <div className="flex flex-wrap gap-2">
                      {d.revokedAt ? (
                        <button
                          type="button"
                          className="max-md:min-h-touch px-3 py-1.5 rounded-lg border border-line text-content hover:bg-surface-hover text-sm"
                          onClick={() => setResumeTarget(d)}
                        >
                          {t('lookupDevices.resume')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="max-md:min-h-touch px-3 py-1.5 rounded-lg border border-line text-red-700 dark:text-red-300 hover:bg-surface-hover text-sm"
                          onClick={() => setRevokeTarget(d)}
                        >
                          {t('lookupDevices.revoke')}
                        </button>
                      )}
                      <button
                        type="button"
                        className="max-md:min-h-touch px-3 py-1.5 rounded-lg border border-line text-content hover:bg-surface-hover text-sm"
                        onClick={() => toggleHistory(d)}
                        aria-expanded={open}
                      >
                        {open ? t('lookupDevices.history.close') : t('lookupDevices.history')}
                      </button>
                      <button
                        type="button"
                        className="max-md:min-h-touch px-3 py-1.5 rounded-lg border border-line text-red-700 dark:text-red-300 hover:bg-surface-hover text-sm ml-auto"
                        onClick={() => setDeleteTarget(d)}
                      >
                        {t('lookupDevices.delete')}
                      </button>
                    </div>

                    {open ? (
                      <div className="rounded-lg bg-surface-alt p-3" data-testid="lookup-device-history">
                        {historyLoading ? (
                          <Skeleton className="h-10 rounded" />
                        ) : history.length === 0 ? (
                          <p className="text-xs text-content-secondary">{t('lookupDevices.history.empty')}</p>
                        ) : (
                          <ul className="space-y-1.5 text-xs">
                            {history.map(e => (
                              <li key={e.id} className="flex flex-wrap gap-x-2 gap-y-0.5">
                                <span className="tabular-nums text-content-muted">{fmt(e.at)}</span>
                                <span className="font-semibold text-content">
                                  {t(`lookupDevices.event.${e.kind}` as Parameters<typeof t>[0])}
                                </span>
                                {e.detail ? <span className="text-content-secondary break-all">{e.detail}</span> : null}
                                {e.ip ? <span className="text-content-muted break-all">{e.ip}</span> : null}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : null}
                  </Card>
                </li>
              );
            })}
          </ul>
        )}

        <Card className="p-4 md:p-5">
          <h2 className="text-sm font-semibold text-content-secondary mb-2">{t('lookupDevices.pending.title')}</h2>
          {pending.length === 0 ? (
            <p className="text-sm text-content-secondary">{t('lookupDevices.pending.empty')}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {pending.map(c => (
                <li key={c.id} className="flex flex-wrap gap-x-3">
                  <span className="font-medium text-content">{c.deviceLabel}</span>
                  <span className="text-content-secondary tabular-nums">
                    {t('lookupDevices.pending.expires', { time: fmt(c.expiresAt), by: c.issuedBy ?? '—' })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={revokeTarget !== null}
        title={t('lookupDevices.revoke.title')}
        message={t('lookupDevices.revoke.message', { label: revokeTarget?.label ?? '' })}
        confirmText={t('lookupDevices.revoke.confirm')}
        variant="error"
        busy={revoking}
        onConfirm={handleRevoke}
        onCancel={() => setRevokeTarget(null)}
      />

      <ConfirmDialog
        open={resumeTarget !== null}
        title={t('lookupDevices.resume.title')}
        message={t('lookupDevices.resume.message', { label: resumeTarget?.label ?? '' })}
        confirmText={t('lookupDevices.resume.confirm')}
        variant="confirm"
        busy={revoking}
        onConfirm={handleResume}
        onCancel={() => setResumeTarget(null)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('lookupDevices.delete.title')}
        message={t('lookupDevices.delete.message', { label: deleteTarget?.label ?? '' })}
        confirmText={t('lookupDevices.delete.confirm')}
        variant="error"
        busy={revoking}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
