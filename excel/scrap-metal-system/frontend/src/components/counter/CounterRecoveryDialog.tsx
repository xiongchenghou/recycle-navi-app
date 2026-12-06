import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import Modal from '../ui/Modal';
import { Button } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { getApiErrorMessage } from '../../api/client';
import { getCounterRecoverySessions, recoverCounterSession, restartCounterSession, resolveCounterRestart, type CounterRecoverySession } from '../../api/counter';
import { customerApi } from '../../api/customers';
import { useAuthStore } from '../../stores/useAuthStore';
import { resolveCustomerKind } from '../../utils/customerKind';
import { slipApi } from '../../api/slips';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { refreshCounterDispatch, useCounterDeviceStore } from '../../stores/useCounterDeviceStore';
import { navigateApp } from '../../utils/appNavigator';
import { COUNTER_RECOVERY_EVENT, counterBusyToastId, recoveryAction, recoveryTab } from '../../utils/counterRecovery';
import { canRestartForOrder, counterOrderContext, counterRestartBody, announceCounterRestart } from '../../utils/counterRestartContext';
import { quarantineCounterDispatch } from '../../utils/counterDiscardedSessions';
import { beginCounterTabOperation, rememberCounterTabSession } from '../../utils/counterTabClose';
import { forceRestartReason } from '../../utils/counterDisabledReason';
import ReservedSlot from '../ui/ReservedSlot';
import SelectMenu from '../ui/SelectMenu';

/** 画面に一個だけ。元タブが無くても特定の受付を確認し、内容を捨てずに中断する。 */
export default function CounterRecoveryDialog() {
  const { t } = useI18n();
  const [context, setContext] = useState<{ deviceId: string; epoch: number } | null>(null);
  const [rows, setRows] = useState<CounterRecoverySession[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<CounterRecoverySession | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [targetTab, setTargetTab] = useState('');
  const [restartConfirm, setRestartConfirm] = useState<{ row: CounterRecoverySession; tabId: string; snapshot: string } | null>(null);
  const [uncertain, setUncertain] = useState<{ row: CounterRecoverySession; tabId: string; snapshot: string; deviceId: string } | null>(null);
  const epoch = useRef(0);
  const working = useRef(false);
  const tabs = useSlipTabStore(s => s.tabs);
  const state = useCounterDeviceStore(s => s.state);
  const dispatchId = useCounterDeviceStore(s => s.dispatch?.deviceId);
  const activeTabId = useSlipTabStore(s => s.activeTabId);
  const role = useAuthStore(s => s.role);
  const mayRestart = role === 'ADMIN' || role === 'OPERATOR';

  useEffect(() => {
    if (dispatchId && state?.readiness === 'READY' && !state.live) toast.dismiss(counterBusyToastId(dispatchId));
  }, [dispatchId, state]);
  useEffect(() => {
    const lifecycle = epoch;
    const open = (e: Event) => {
      const detail = (e as CustomEvent<{ deviceId?: string; tabId?: string }>).detail;
      const deviceId = detail?.deviceId;
      if (!deviceId || working.current) return;
      setContext({ deviceId, epoch: ++epoch.current });
      setRows([]); setError(null); setConfirm(null); setNotice(null); setBusy(false);
      setTargetTab(detail?.tabId ?? ''); setRestartConfirm(null);
    };
    window.addEventListener(COUNTER_RECOVERY_EVENT, open);
    return () => { window.removeEventListener(COUNTER_RECOVERY_EVENT, open); lifecycle.current++; };
  }, []);
  const load = useCallback(async () => {
    if (!context) return;
    const expected = context.epoch;
    setLoading(true); setConfirm(null);
    try {
      const result = await getCounterRecoverySessions(context.deviceId);
      if (epoch.current !== expected) return;
      if (!Array.isArray(result)) throw new Error(t('counterRecovery.loadFailed'));
      setRows(result); setError(null);
      if (!result.some(row => ['PENDING','IN_PROGRESS'].includes(row.status))) toast.dismiss(counterBusyToastId(context.deviceId));
    } catch (e) {
      if (epoch.current === expected) { setRows([]); setConfirm(null); setError(getApiErrorMessage(e, t('counterRecovery.loadFailed'))); }
    } finally {
      if (epoch.current === expected) setLoading(false);
    }
  }, [context, t]);
  useEffect(() => { void load(); }, [load]);
  if (!context) return null;
  const close = () => {
    if (working.current) return;
    epoch.current++; setContext(null); setConfirm(null); setRestartConfirm(null);
  };
  const restart = async (retryRead = false) => {
    const request = retryRead ? uncertain : restartConfirm && { ...restartConfirm, deviceId: context.deviceId };
    if (!request || working.current || !mayRestart) return;
    const expected = context.epoch;
    const original = useSlipTabStore.getState().getTab(request.tabId);
    const stillCurrent = () => {
      const store = useSlipTabStore.getState(); const tab = store.getTab(request.tabId);
      return epoch.current === expected && !!tab && canRestartForOrder(tab) && counterOrderContext(tab) === request.snapshot
        && store.activeTabId === request.tabId && useCounterDeviceStore.getState().dispatch?.deviceId === request.deviceId;
    };
    if (!retryRead && (!original || !stillCurrent())) { setRestartConfirm(null); setError(t('counterRecovery.contextChanged')); return; }
    working.current = true; setBusy(true);
    const finishOperation = beginCounterTabOperation(request.tabId);
    try {
      let sessionId: string;
      if (retryRead) {
        const result = await resolveCounterRestart(request.deviceId, request.row, request.tabId);
        if (!result.restartedSessionId || !['PENDING', 'IN_PROGRESS'].includes(result.restartedStatus ?? '')) throw new Error(t('counterRecovery.unknownRestart'));
        sessionId = result.restartedSessionId;
      } else {
        let companyName: string | undefined;
        if (original!.customerId != null) {
          const customer = (await customerApi.getById(original!.customerId)).data;
          const kind = resolveCustomerKind({ stored: customer?.customerKind,
            inferred: customer?.corporate === true ? 'CORPORATE' : customer?.corporate === false ? 'INDIVIDUAL' : undefined }).value;
          if (customer?.id !== original!.customerId || !kind) throw new Error(t('counterHandoff.customerLoadFailed'));
          if (kind === 'CORPORATE') companyName = customer.name;
        }
        if (!stillCurrent()) throw new Error(t('counterRecovery.contextChanged'));
        try {
          sessionId = await restartCounterSession(counterRestartBody(original!, request.deviceId, companyName), request.row);
          if (typeof sessionId !== 'string' || !sessionId.trim()) throw new Error(t('counterRecovery.unknownRestart'));
        }
        catch (error) {
          const status = (error as { response?: { status?: number } }).response?.status;
          if (status && status < 500) throw error;
          setUncertain(request);
          const result = await resolveCounterRestart(request.deviceId, request.row, request.tabId);
          if (!result.restartedSessionId || !['PENDING', 'IN_PROGRESS'].includes(result.restartedStatus ?? '')) throw new Error(t('counterRecovery.unknownRestart'));
          sessionId = result.restartedSessionId;
        }
      }
      if (!sessionId) throw new Error(t('counterRecovery.unknownRestart'));
      const managementOnly = !stillCurrent();
      if (managementOnly) quarantineCounterDispatch(request.tabId, sessionId);
      rememberCounterTabSession(request.tabId, { id: request.row.sessionId, status: 'CANCELLED' });
      rememberCounterTabSession(request.tabId, { id: sessionId, deviceId: request.deviceId, status: 'PENDING' });
      announceCounterRestart({ tabId: request.tabId, sessionId, deviceId: request.deviceId,
        oldSessionId: request.row.sessionId, who: original?.customerName || original?.plateNo || '', managementOnly });
      setUncertain(null); setRestartConfirm(null);
      if (epoch.current !== expected) return;
      await load();
      setNotice(t(managementOnly ? 'counterRecovery.quarantined' : 'counterRecovery.restarted'));
      await refreshCounterDispatch();
    } catch (error) {
      if (epoch.current === expected) {
        setRestartConfirm(null);
        const message = getApiErrorMessage(error, t('counterRecovery.unknownRestart'));
        await load(); setError(message);
      }
    } finally { finishOperation(); working.current = false; if (epoch.current === expected) setBusy(false); }
  };
  const recover = async () => {
    const action = confirm && recoveryAction(confirm);
    if (!confirm || !action || working.current) return;
    const expected = context.epoch;
    working.current = true; setBusy(true);
    try {
      await recoverCounterSession(context.deviceId, confirm, action);
      if (epoch.current !== expected) return;
      setNotice(t(action === 'SUSPEND' ? 'counterRecovery.suspended' : 'counterRecovery.resumed'));
      setConfirm(null);
      await load();
      await refreshCounterDispatch();
    } catch (e) {
      if (epoch.current !== expected) return;
      const message = getApiErrorMessage(e, t('counterRecovery.failed'));
      await load(); setConfirm(null); setError(message);
    } finally {
      working.current = false; if (epoch.current === expected) setBusy(false);
    }
  };
  const openOrder = async (row: CounterRecoverySession) => {
    if (working.current) return;
    const tabId = recoveryTab(row, useSlipTabStore.getState().tabs);
    if (tabId) {
      useSlipTabStore.getState().setActiveTab(tabId); navigateApp('/new-slip'); close(); return;
    }
    if (row.slipId == null) { setError(t('counterRecovery.originalChanged')); return; }
    const expected = context.epoch;
    working.current = true; setBusy(true);
    try {
      const slip = (await slipApi.getById(row.slipId)).data;
      if (epoch.current !== expected) return;
      useSlipTabStore.getState().addTabFromSlip(slip);
      navigateApp('/new-slip'); epoch.current++; setContext(null);
    } catch (e) { if (epoch.current === expected) setError(getApiErrorMessage(e, t('counterRecovery.openFailed'))); }
    finally { working.current = false; if (epoch.current === expected) setBusy(false); }
  };
  const restartReason = (row: { canManage: boolean }) => forceRestartReason({
    transient: busy || loading,
    uncertain: !!uncertain,
    mayManage: row.canManage || role === 'ADMIN',
    orderChosen: targetTab !== '',
    orderRestartable: canRestartForOrder(tabs.find(tab => tab.id === targetTab)),
    orderActive: activeTabId === targetTab,
  });
  return <Modal title={t('counterRecovery.title')} onClose={close} maxWidth="max-w-xl">
    <div className="space-y-4 p-5 text-content">
      <p>{t('counterRecovery.explanation')}</p>
      <p className="break-all font-bold">{t('counterRecovery.device', { device: context.deviceId })}</p>
      {mayRestart && <div className="space-y-1">
        <span className="block">{t('counterRecovery.chooseOrder')}</span>
        <SelectMenu ariaLabel={t('counterRecovery.chooseOrder')} value={targetTab} disabled={busy}
          className="w-full max-md:min-h-touch"
          onChange={v => { setTargetTab(v); setRestartConfirm(null); if (v) useSlipTabStore.getState().setActiveTab(v); }}
          options={[{ value: '', label: t('counterRecovery.selectOrder') },
            ...tabs.filter(canRestartForOrder).map(tab => ({ value: tab.id, label: `${tab.customerName || '—'} ／ ${tab.plateNo || '—'} ／ ${tab.savedSlipNo ?? tab.id}` }))]} />
      </div>}
      {/* 最高指示 111: 読み込み中・失敗・結果の 1 行は同じ席（出入りで下の受付の一覧が動かない） */}
      <ReservedSlot heightClass="h-12">
        {loading && <p role="status" data-no-jump="reserved">{t('counterRecovery.loading')}</p>}
        {error && <p role="alert" data-no-jump="reserved" className="text-red-700 dark:text-red-300">{error}</p>}
        {notice && <p role="status" data-no-jump="reserved" className="text-green-700 dark:text-green-300">{notice}</p>}
      </ReservedSlot>
      {uncertain && <Button variant="secondary" disabled={busy || loading} onClick={() => void restart(true)}>{t('counterRecovery.checkResult')}</Button>}
      {!loading && !error && rows.length === 0 && <p>{t('counterRecovery.empty')}</p>}
      {rows.map(row => {
        const action = recoveryAction(row);
        return <section key={row.sessionId} className="space-y-2 rounded-lg border border-line p-3" data-testid={`counter-recovery-${row.sessionId}`}>
          <p className="font-bold">{t('counterRecovery.owner', { plate: row.plateNo || '—', who: row.operatorName || '—' })}</p>
          <p className="break-all text-sm text-content-secondary">{t('counterRecovery.session', { id: row.sessionId })}</p>
          <p>{t(row.status === 'SUSPENDED' ? 'counterStrip.suspended' : 'counterRecovery.active')}</p>
          {row.slipId != null || recoveryTab(row, tabs)
            ? <Button variant="secondary" data-leave-guard="" disabled={busy || loading} onClick={() => void openOrder(row)}>{t('counterRecovery.openOrder')}</Button>
            : <p className="text-sm text-content-secondary">{t('counterRecovery.noOrder')}</p>}
          {!row.canManage && <p>{t('counterRecovery.otherOwner')}</p>}
          {action && <Button variant="secondary" disabled={busy || loading} onClick={() => { setConfirm(row); setError(null); }}>{t(action === 'SUSPEND' ? 'counterRecovery.suspend' : 'counterRecovery.resume')}</Button>}
          {mayRestart && <Button variant="danger" disabled={busy || loading || !!uncertain || (!row.canManage && role !== 'ADMIN') || !canRestartForOrder(tabs.find(tab => tab.id === targetTab)) || activeTabId !== targetTab}
            onClick={() => {
              const tab = useSlipTabStore.getState().getTab(targetTab);
              if (!canRestartForOrder(tab) || (!row.canManage && role !== 'ADMIN')) return;
              setConfirm(null); setError(null); setRestartConfirm({ row, tabId: targetTab, snapshot: counterOrderContext(tab) });
            }}>{t('counterRecovery.forceRestart')}</Button>}
          {/* 灰色の理由は釦の下の予約の 1 行（/evolve OCR 受付 v1 C1・裁定 111）。判断は utils/counterDisabledReason.ts */}
          {mayRestart && <ReservedSlot heightClass="h-5">
            {restartReason(row) && <p data-no-jump="reserved" className="text-sm text-content-secondary" data-testid="pc-recovery-restart-reason">{t(restartReason(row)!)}</p>}
          </ReservedSlot>}
        </section>;
      })}
      {restartConfirm && <div role="alertdialog" aria-label={t('counterRecovery.confirmTitle')} className="space-y-3 rounded-lg border border-amber-400 p-3">
        <p>{t('counterRecovery.device', { device: context.deviceId })}</p>
        <p className="font-bold">{t('counterRecovery.owner', { plate: restartConfirm.row.plateNo || '—', who: restartConfirm.row.operatorName || '—' })}</p>
        <p>{t('counterRecovery.chooseOrder')}：{tabs.find(tab => tab.id === restartConfirm.tabId)?.customerName || '—'} ／ {tabs.find(tab => tab.id === restartConfirm.tabId)?.plateNo || '—'} ／ {tabs.find(tab => tab.id === restartConfirm.tabId)?.savedSlipNo ?? restartConfirm.tabId}</p>
        <p>{t('counterRecovery.confirmRestart')}</p>
        <div className="flex gap-3">
          <Button variant="danger" disabled={busy || loading} onClick={() => void restart()}>{t('counterRecovery.confirm')}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => setRestartConfirm(null)}>{t('counterRecovery.cancel')}</Button>
        </div>
      </div>}
      {confirm && <div className="space-y-3 rounded-lg border border-amber-400 p-3" role="alertdialog" aria-label={t('counterRecovery.confirmTitle')}>
        <p className="font-bold">{t('counterRecovery.owner', { plate: confirm.plateNo || '—', who: confirm.operatorName || '—' })}</p>
        <p>{t(confirm.status === 'SUSPENDED' ? 'counterRecovery.confirmResume' : 'counterRecovery.confirmSuspend')}</p>
        <div className="flex gap-3">
          <Button disabled={busy || loading} onClick={() => void recover()}>{t('counterRecovery.confirm')}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => setConfirm(null)}>{t('counterRecovery.cancel')}</Button>
        </div>
      </div>}
      <div className="flex justify-end gap-3">
        <Button variant="secondary" disabled={busy || loading} onClick={() => void load()}>{t('counterRecovery.reload')}</Button>
        <Button variant="secondary" disabled={busy} onClick={close}>{t('counterRecovery.close')}</Button>
      </div>
    </div>
  </Modal>;
}
