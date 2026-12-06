import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { storeAgentApi, type StoreAgentOverview, type StoreAgentRow, type StoreModuleConfig } from '../api/storeAgents';
import type { IssuedTerminalCode } from '../api/counterTerminals';
import { getApiErrorMessage } from '../api/client';
import {
  STORE_MODULES,
  copySources,
  draftFromRow,
  isDraftDirty,
  moduleBadge,
  secretIsSet,
  secretState,
  terminalState,
  toModulesPayload,
  type StoreModuleBadge,
  type StoreTerminalState,
} from '../utils/storeAgents';
import { Alert, Button, Card, Input, Modal, Skeleton } from '../components/ui';
import ConfirmDialog from '../components/ConfirmDialog';
import PageShortcutDialog from '../components/PageShortcutDialog';
import { usePageShortcuts } from '../hooks/usePageShortcuts';
import { STORE_AGENT_SHORTCUTS, shortcutTargetRow } from '../utils/storeAgentShortcuts';
import PageHeader from '../components/PageHeader';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n';

/**
 * 設定 → 店舗アプリ（ADMIN 限定・V212〔仮番〕・大王 2026-11-11 設計草稿 v1「按推荐走」）。
 *
 * <ul>
 *   <li>重装・換機は「ダウンロード → 6 桁 → 元の設定に戻る」。6 桁はこの頁で出す（10 分・1 回きり）</li>
 *   <li>「別の PC へ移す」＝鍵の作り直しのコード。新しい PC で打つと、この行の設定のまま古い PC が止まる</li>
 *   <li>🔴 暗証番号の値は表示しない（「設定済み」だけ）。入れた値はこの頁の state にも残さない</li>
 *   <li>出したコードは浮き層（Modal）に出す —— 一覧を押し下げない（裁定 111）。札は定幅で文言だけ替える</li>
 * </ul>
 * 判断は {@code utils/storeAgents.ts}。
 */
const STATE_TONE: Record<StoreTerminalState, string> = {
  online: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
  offline: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200',
  revoked: 'bg-surface-alt text-content-secondary',
};
const MODULE_TONE: Record<StoreModuleBadge, string> = {
  running: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200',
  standby: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200',
  off: 'bg-surface-alt text-content-secondary',
};

const fmt = (v: string | null | undefined) => (v ? v.replace('T', ' ').slice(0, 16) : '—');
const k = (key: string) => key as TranslationKey;

export default function StoreAgentSettingsPage() {
  const { t } = useI18n();
  const [data, setData] = useState<StoreAgentOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, Record<string, StoreModuleConfig>>>({});
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ code: IssuedTerminalCode; forName: string | null } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<StoreAgentRow | null>(null);
  const [copyTarget, setCopyTarget] = useState<StoreAgentRow | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const load = useCallback(() => {
    storeAgentApi.overview()
      .then(res => {
        setData(res);
        setDrafts(Object.fromEntries(res.terminals.map(r => [r.id, draftFromRow(r)])));
      })
      .catch(err => toast.error(getApiErrorMessage(err, t('storeAgents.error.load'))))
      .finally(() => setLoading(false));
  }, [t]);

  useEffect(() => { load(); }, [load]);

  /** 成功したら true（入力欄を空ける・窓を閉じるのは成功のときだけ） */
  const run = async (key: string, action: () => Promise<unknown>, success: string, fail: string): Promise<boolean> => {
    setBusy(key);
    try {
      await action();
      toast.success(success);
      load();
      return true;
    } catch (err) {
      toast.error(getApiErrorMessage(err, fail));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const issueRegister = async () => {
    setBusy('register');
    try {
      setIssued({ code: await storeAgentApi.registerCode(), forName: null });
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('storeAgents.error.code')));
    } finally {
      setBusy(null);
    }
  };

  const issueMove = async (row: StoreAgentRow) => {
    setBusy(`move:${row.id}`);
    try {
      setIssued({ code: await storeAgentApi.moveCode(row.id), forName: row.name });
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('storeAgents.error.code')));
    } finally {
      setBusy(null);
    }
  };

  const setDraft = (id: string, module: string, patch: StoreModuleConfig) => {
    setDrafts(prev => {
      const cur = prev[id]?.[module] ?? { enabled: false, settings: {} };
      return { ...prev, [id]: { ...prev[id], [module]: { ...cur, ...patch, settings: { ...cur.settings, ...patch.settings } } } };
    });
  };

  const saveSecret = (row: StoreAgentRow, module: string, name: string, value: string) => {
    const inputKey = `${row.id}:${module}:${name}`;
    void run(`secret:${inputKey}`, () => storeAgentApi.setSecret(row.id, module, name, value),
      value ? t('storeAgents.secret.saved') : t('storeAgents.secret.cleared'), t('storeAgents.error.secret'))
      // 送れた値は捨てる（state にも残さない）。失敗なら打ち直さずに済むよう残す
      .then(ok => { if (ok) setSecretInputs(prev => ({ ...prev, [inputKey]: '' })); });
  };

  const saveModules = (row: StoreAgentRow, draft: Record<string, StoreModuleConfig>) =>
    run(`save:${row.id}`, () => storeAgentApi.saveModules(row.id, toModulesPayload(draft)),
      t('storeAgents.saved'), t('storeAgents.error.save'));

  // 快捷键（裁定 234）。1 台ごとの操作は焦点のある札へ（判断は utils/storeAgentShortcuts.ts）
  const rowsNow = data?.terminals ?? [];
  const onRow = (fn: (row: StoreAgentRow) => void) => () => {
    if (busy !== null) return;
    const focused = (document.activeElement as HTMLElement | null)
      ?.closest('[data-store-agent-id]')?.getAttribute('data-store-agent-id') ?? null;
    const row = shortcutTargetRow(rowsNow, focused);
    if (!row) { toast.error(t('storeAgents.shortcuts.pickRow'), { id: 'store-agent-shortcut-row' }); return; }
    fn(row);
  };
  const shortcuts = usePageShortcuts(STORE_AGENT_SHORTCUTS, {
    add: () => { if (busy === null) void issueRegister(); },
    save: onRow(row => {
      const draft = drafts[row.id] ?? draftFromRow(row);
      if (isDraftDirty(row, draft)) void saveModules(row, draft);
    }),
    move: onRow(row => { void issueMove(row); }),
    copy: onRow(row => { if (copySources(rowsNow, row.id).length > 0) setCopyTarget(row); }),
    revoke: onRow(row => setRevokeTarget(row)),
  });

  if (loading) {
    return (
      <div className="system-page" data-system-page="StoreAgentSettingsPage" aria-busy="true">
        <PageHeader title={t('storeAgents.title')} subtitle={t('storeAgents.subtitle')}
          actions={<Skeleton className="h-10 w-40 rounded-lg" />} />
        <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-[1200px] space-y-3">
          {[1, 2].map(i => <Skeleton key={i} className="h-64 rounded-xl" />)}
        </div>
      </div>
    );
  }

  const rows = data?.terminals ?? [];
  const openCodes = data?.openCodes ?? [];

  return (
    <div className="system-page" data-system-page="StoreAgentSettingsPage">
      <PageHeader
        title={t('storeAgents.title')}
        subtitle={t('storeAgents.subtitle')}
        actions={(
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setShortcutsOpen(true)}>{t('storeAgents.shortcuts.open')}</Button>
            <Button onClick={issueRegister} disabled={busy === 'register'}>{t('storeAgents.add')}</Button>
          </div>
        )}
      />
      <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-[1200px] space-y-5">
        {data && !data.secretKeyConfigured && (
          <Alert variant="warning" data-no-jump="initial">{t('storeAgents.secretKeyMissing')}</Alert>
        )}

        {rows.length === 0 ? (
          <Card className="p-5"><p className="text-sm text-content-secondary">{t('storeAgents.empty')}</p></Card>
        ) : (
          <ul className="space-y-3" data-testid="store-agent-list">
            {rows.map(row => {
              const state = terminalState(row);
              const active = state !== 'revoked';
              const draft = drafts[row.id] ?? draftFromRow(row);
              const dirty = isDraftDirty(row, draft);
              return (
                <li key={row.id} data-store-agent-id={row.id}>
                  <Card className="p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-content break-words">{row.name}</div>
                        <div className="text-xs text-content-secondary tabular-nums">
                          {t('storeAgents.info.version')}{t('common.colon')}{row.agentVersion ?? '—'}
                          {' ・ '}{t('storeAgents.info.lastSeen')}{t('common.colon')}{fmt(row.lastSeenAt)}
                        </div>
                      </div>
                      <span className={`shrink-0 w-24 text-center rounded-full px-2.5 py-1 text-xs font-semibold ${STATE_TONE[state]}`}>
                        {t(k(`storeAgents.state.${state}`))}
                      </span>
                    </div>

                    <div className="grid gap-3 md:grid-cols-2">
                      {STORE_MODULES.map(m => {
                        const badge = moduleBadge(row, m.id);
                        const cfg = draft[m.id] ?? { enabled: false, settings: {} };
                        const msg = row.moduleStatus?.[m.id]?.message;
                        return (
                          <div key={m.id} className="rounded-lg border border-line p-3 space-y-2" data-testid={`store-module-${m.id}`}>
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex items-center gap-2 text-sm font-semibold text-content max-md:min-h-touch">
                                <input type="checkbox" checked={!!cfg.enabled} disabled={!active}
                                  onChange={e => setDraft(row.id, m.id, { enabled: e.target.checked })} />
                                {t(k(`storeAgents.module.${m.id}`))}
                              </label>
                              <span className={`shrink-0 w-28 text-center rounded-full px-2 py-0.5 text-xs font-semibold ${MODULE_TONE[badge]}`}
                                title={msg ?? undefined}>
                                {t(k(`storeAgents.moduleState.${badge}`))}
                              </span>
                            </div>
                            {m.settings.map(key => (
                              <Input key={key} id={`${row.id}-${m.id}-${key}`} label={t(k(`storeAgents.setting.${key}`))}
                                value={cfg.settings?.[key] ?? ''} maxLength={200} disabled={!active}
                                onChange={e => setDraft(row.id, m.id, { settings: { [key]: e.target.value } })} />
                            ))}
                            {m.secrets.map(name => {
                              const inputKey = `${row.id}:${m.id}:${name}`;
                              const set = secretIsSet(row, m.id, name);
                              const secretLabel = t(k(`storeAgents.secret.${secretState(row, m.id, name)}`));
                              return (
                                <div key={name} className="flex items-end gap-2">
                                  <div className="flex-1 min-w-0">
                                    <Input id={inputKey} type="password" autoComplete="new-password" showPasswordToggle
                                      label={`${t(k(`storeAgents.secret.${name}`))}（${secretLabel}）`}
                                      value={secretInputs[inputKey] ?? ''} maxLength={200}
                                      disabled={!active || !data?.secretKeyConfigured}
                                      onChange={e => setSecretInputs(prev => ({ ...prev, [inputKey]: e.target.value }))} />
                                  </div>
                                  <Button size="sm" variant="secondary"
                                    disabled={!active || !data?.secretKeyConfigured || !(secretInputs[inputKey] ?? '') || busy !== null}
                                    onClick={() => saveSecret(row, m.id, name, secretInputs[inputKey] ?? '')}>
                                    {t('storeAgents.secret.save')}
                                  </Button>
                                  <Button size="sm" variant="ghost" disabled={!active || !set || busy !== null}
                                    onClick={() => saveSecret(row, m.id, name, '')}>
                                    {t('storeAgents.secret.clear')}
                                  </Button>
                                </div>
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button disabled={!active || !dirty || busy !== null}
                        onClick={() => saveModules(row, draft)}>
                        {t('storeAgents.save')}
                      </Button>
                      <Button variant="secondary" disabled={!active || busy !== null} onClick={() => issueMove(row)}>
                        {t('storeAgents.move')}
                      </Button>
                      <Button variant="secondary" disabled={!active || busy !== null || copySources(rows, row.id).length === 0}
                        onClick={() => setCopyTarget(row)}>
                        {t('storeAgents.copy')}
                      </Button>
                      <Button variant="ghost" className="ml-auto text-red-700 dark:text-red-300" disabled={!active || busy !== null}
                        onClick={() => setRevokeTarget(row)}>
                        {t('storeAgents.revoke')}
                      </Button>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}

        <Card className="p-4 md:p-5">
          <h2 className="text-sm font-semibold text-content-secondary mb-2">{t('storeAgents.pending.title')}</h2>
          {openCodes.length === 0 ? (
            <p className="text-sm text-content-secondary">{t('storeAgents.pending.empty')}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {openCodes.map(c => (
                <li key={c.id} className="flex flex-wrap items-center gap-x-3">
                  <span className="font-medium text-content">{t(k(`storeAgents.pending.kind.${c.kind}`))}</span>
                  <span className="text-content-secondary tabular-nums">
                    {t('storeAgents.pending.expires', { time: fmt(c.expiresAt), by: c.issuedBy ?? '—' })}
                  </span>
                  <Button size="sm" variant="ghost" disabled={busy !== null}
                    onClick={() => run(`cancel:${c.id}`, () => storeAgentApi.cancelCode(c.id),
                      t('storeAgents.pending.cancelled'), t('storeAgents.error.code'))}>
                    {t('storeAgents.pending.cancel')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {issued && (
        <Modal title={t('storeAgents.issued.title')} ariaLabel={t('storeAgents.issued.title')} onClose={() => setIssued(null)}>
          <div className="space-y-3 p-4" data-testid="store-agent-issued-code">
            <p className="text-sm text-content-secondary">
              {issued.forName ? t('storeAgents.issued.forMove', { name: issued.forName }) : t('storeAgents.issued.forNew')}
            </p>
            <div className="font-mono text-3xl tracking-[0.2em] text-center py-3 rounded-lg bg-surface-alt select-all">
              {issued.code.code}
            </div>
            <p className="text-sm text-content-secondary">{t('storeAgents.issued.hint', { time: fmt(issued.code.expiresAt) })}</p>
            <div className="flex justify-end">
              <Button onClick={() => setIssued(null)}>{t('storeAgents.issued.close')}</Button>
            </div>
          </div>
        </Modal>
      )}

      {copyTarget && (
        <Modal title={t('storeAgents.copy.title', { name: copyTarget.name })} ariaLabel={t('storeAgents.copy')}
          onClose={() => setCopyTarget(null)}>
          <div className="space-y-2 p-4">
            <p className="text-sm text-content-secondary">{t('storeAgents.copy.hint')}</p>
            {copySources(rows, copyTarget.id).map(src => (
              <Button key={src.id} variant="secondary" className="w-full justify-between" disabled={busy !== null}
                onClick={() => run(`copy:${copyTarget.id}`, () => storeAgentApi.copyFrom(copyTarget.id, src.id),
                  t('storeAgents.copy.done'), t('storeAgents.error.copy')).then(ok => { if (ok) setCopyTarget(null); })}>
                <span className="truncate">{src.name}</span>
                <span className="text-xs text-content-secondary">{t(k(`storeAgents.state.${terminalState(src)}`))}</span>
              </Button>
            ))}
          </div>
        </Modal>
      )}

      {shortcutsOpen && (
        <PageShortcutDialog spec={STORE_AGENT_SHORTCUTS} bindings={shortcuts.bindings} onChange={shortcuts.save}
          onClose={() => setShortcutsOpen(false)} />
      )}

      <ConfirmDialog
        open={revokeTarget !== null}
        title={t('storeAgents.revoke.title')}
        message={t('storeAgents.revoke.message', { name: revokeTarget?.name ?? '' })}
        confirmText={t('storeAgents.revoke.confirm')}
        variant="error"
        busy={busy !== null}
        onConfirm={() => {
          const target = revokeTarget;
          if (!target) return;
          void run(`revoke:${target.id}`, () => storeAgentApi.revoke(target.id), t('storeAgents.revoked'), t('storeAgents.error.revoke'))
            .then(ok => { if (ok) setRevokeTarget(null); });
        }}
        onCancel={() => setRevokeTarget(null)}
      />
    </div>
  );
}
