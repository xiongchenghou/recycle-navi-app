import { useState, useEffect, useCallback, useRef } from 'react';
import { saleTaxHeader } from '../utils/saleWholeTax';
import type { Product, Operator, SlipTabState } from '../types';
import {
  buildTabResetPatch, hasTabContent, canSaveTab, isSubmittableItem, countUnpricedItems,
  planSaveAndClose, describeUnsavableTabs, getTabLabelT, needsSaleRecordHydration, needsTabCloseConfirmation,
  needsReturnedFieldCloseConfirmation,
} from '../utils/slipTabState';
import { saveTimeMismatch } from '../utils/slipTypeGuard';
import { forgetPlateLook } from '../utils/plateLookKept';
import { sameNameKey } from '../utils/sameNameCheck';
import { canDraftTab, saveTabAsServerDraft } from '../utils/slipDraftSave';
import { findUnreasonableItems } from '../utils/slipItemManual';
import { toSlipItemRequest } from '../utils/slipItemRequest';
import type { CreateSlipRequest } from '../types';
import { productApi } from '../api/products';
import { operatorApi } from '../api/statistics';
import { slipApi } from '../api/slips';
import { customerApi } from '../api/customers';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useSlipEditLogStore, markNextChange } from '../stores/useSlipEditLogStore';
import { useAuthStore } from '../stores/useAuthStore';
import useTourStore from '../stores/useTourStore';
import { saveDraft } from '../utils/draftStorage';
import { ensureSlipTabsReady } from '../utils/slipTabsRestore';
import { savedDeductionSnapshot } from '../utils/transitionalDeduction';
import { discardServerDraft } from '../utils/serverDraft';
import { newClientRequestKey } from '../utils/requestKey';
import { newCustomerPayload } from '../utils/newCustomerPayload';
import { registrationDuplicateCheck } from '../utils/registrationDuplicate';
import { recoverSlipCustomer, isCurrentCustomerRegistration, SlipCustomerResolutionError } from '../utils/resolveSlipCustomer';
import { normalizeInvoiceRegistration, validateInvoiceRegistration } from '../utils/invoiceRegistration';
import { getApiErrorMessage } from '../api/client';
import TabBar from '../components/TabBar';
import { useFieldOrderLinkStore } from '../stores/useFieldOrderLinkStore';
import DailyLedgerChip from '../components/DailyLedgerChip';
import CashRefillChip from '../components/CashRefillChip';
import PendingWeighChip from '../components/PendingWeighChip';
import { useSecondWeighSync } from '../hooks/useSecondWeighSync';
import SlipForm from '../components/SlipForm';
import PendingCloseDialog from '../components/PendingCloseDialog';
import { pendingTabsOf } from '../utils/pendingConfirm';
import OnboardingTour from '../components/OnboardingTour';
import ConfirmDialog from '../components/ConfirmDialog';
import TabCloseDialog from '../components/TabCloseDialog';
import type { CloseAction } from '../components/TabCloseDialog';
import DraftListDialog from '../components/DraftListDialog';
import InputHistoryDialog from '../components/InputHistoryDialog';
import CustomerHistoryPanel from '../components/customer/CustomerHistoryPanel';
import { toast } from 'sonner';
import CounterOpenBanner from '../components/counter/CounterOpenBanner';
import { useOrderStatusAlert } from '../components/counter/useOrderStatusAlert';
import YardArrivalMenu from '../components/yard/YardArrivalMenu';
import { useYardMenuDot } from '../hooks/useYardPrefill';
import FieldTerminalBanner from '../components/counter/FieldTerminalBanner';
import FieldReturnCloseDialog from '../components/counter/FieldReturnCloseDialog';
import { asksToEndFieldWorkOnClose, isReturnedFieldTab, parkFieldWork } from '../utils/fieldParked';
import { useI18n } from '../i18n/useI18n';
import { finishedTabIds, readAutoCloseEnabled, saveAutoCloseEnabled } from '../utils/finishedTabs';
import { useAutoCloseFinishedTabs } from '../hooks/useAutoCloseFinishedTabs';
import { useOrderTabContext } from '../hooks/useOrderTabContext';
import { usePcTrace } from '../hooks/usePcTrace';
import { counterTabNeedsRelease, releaseCounterTabsForClose } from '../utils/counterTabClose';
import { counterOrderContext } from '../utils/counterRestartContext';
import { currentDispatchDeviceId } from '../stores/useCounterDeviceStore';
import { openCounterRecovery } from '../utils/counterRecovery';
import { listCounterSessionsByTab } from '../api/counter';
import { counterSaveCloseNeedsNormalSave } from '../utils/counterSaveClose';
import { nowLocalIso, rememberTempOpened } from '../utils/tempSlipOpened';

export default function NewSlip() {
  const { t } = useI18n();
  const [products, setProducts] = useState<Product[]>([]);
  const [operators, setOperators] = useState<Operator[]>([]);
  // 外場の来場を開単タブへ映す輪詢は Layout の FieldOrderLink が全頁で回す。ここは品目一覧を渡すだけ（同期切れの知らせは外場の格）
  const [refreshConfirm, setRefreshConfirm] = useState<string | null>(null);
  const [closeConfirm, setCloseConfirm] = useState<{ action: CloseAction; unsaved: SlipTabState[]; doClose: () => Promise<boolean> } | null>(null);
  const [saveClosing, setSaveClosing] = useState(false);
  const [draftListOpen, setDraftListOpen] = useState(false);
  // ☰ の角の点（OCR・外場の格は ☰ の中・大王 2026-11-07 問答卡）
  const orderStatusAlert = useOrderStatusAlert();
  const yardDot = useYardMenuDot();
  const [historyOpen, setHistoryOpen] = useState(false);

  const tabs = useSlipTabStore(s => s.tabs);
  const tabOrder = useSlipTabStore(s => s.tabOrder);
  const activeTabId = useSlipTabStore(s => s.activeTabId);
  const initialized = useSlipTabStore(s => s.initialized);
  const addTab = useSlipTabStore(s => s.addTab);
  const setActiveTab = useSlipTabStore(s => s.setActiveTab);
  const reorderTabs = useSlipTabStore(s => s.reorderTabs);
  const addTabFromCopy = useSlipTabStore(s => s.addTabFromCopy);
  const addTabFromTabCopy = useSlipTabStore(s => s.addTabFromTabCopy);
  const addTabFromDraft = useSlipTabStore(s => s.addTabFromDraft);
  const addTabFromTempSlip = useSlipTabStore(s => s.addTabFromTempSlip);
  const getDraftData = useSlipTabStore(s => s.getDraftData);
  const updateTabFields = useSlipTabStore(s => s.updateTabFields);
  const setSaleRecordState = useSlipTabStore(s => s.setSaleRecordState);
  const saleStatusRequests = useRef(new Set<string>());
  const { rootRef: formAreaRef, prepareSwitch } = useOrderTabContext(activeTabId, tabOrder);
  // 開単軌跡（PC）。根で事象を代理して拾う。失敗は開単へ出さない（hook 側で全部包む）
  const traceRootRef = useRef<HTMLDivElement>(null);
  const activeRound = useSlipTabStore(s => s.tabs.find(t => t.id === s.activeTabId)?.createdAt);
  usePcTrace(traceRootRef, { pcTabKey: activeTabId, isTest: false, round: activeRound, openTabKeys: tabOrder }); // 開単タブ自体にテスト印は無い。伝票が分かった時点で handle.setContext({ isTest }) で上げる（Task 5）
  const selectOrder = useCallback((id: string) => { prepareSwitch(); setActiveTab(id); }, [prepareSwitch, setActiveTab]);
  const addOrder = useCallback(() => { prepareSwitch(); addTab(); }, [prepareSwitch, addTab]);

  const authOperatorName = useAuthStore(s => s.operatorName);
  // 「⏸ 第2回待ち」: 全員の待ちの取り直し・黙って取る控え・別の PC へ移ったタブの検知（V179）
  useSecondWeighSync();

  // ProductSelector からの価格変更をローカルstateに反映
  const handlePriceUpdate = useCallback((productId: number, newPrice: number) => {
    setProducts(prev => prev.map(p =>
      p.id === productId ? { ...p, unitPrice: newPrice } : p
    ));
  }, []);

  // ProductSelector で品目を「選択肢から外す／戻す」したあと、品目一覧を取り直す（無効な品目は getAll に出ない）
  const reloadProducts = useCallback(() => {
    // 取り直しに失敗すると、外したはずの品目が一覧に残る（または戻した品目が出ない）ので黙らない
    productApi.getAll().then(res => setProducts(res.data)).catch((error: unknown) => toast.error(getApiErrorMessage(error)));
  }, []);

  // マスタデータ読込
  useEffect(() => {
    productApi.getAll().then(res => setProducts(res.data)).catch(() => {});
    operatorApi.getAll().then(res => {
      setOperators(res.data);
      const defaultName = authOperatorName
        || (res.data.length > 0 ? res.data[0].name : null);
      if (defaultName) {
        const state = useSlipTabStore.getState();
        for (const tab of state.tabs) {
          if (!tab.operatorName) {
            updateTabFields(tab.id, { operatorName: defaultName, isDirty: false });
          }
        }
      }
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 外場連携（Layout）へ手元の品目一覧を渡す —— 単価の変更をこの頁で反映したら、外場のタブも同じ単価で開く
  useEffect(() => {
    if (products.length > 0) useFieldOrderLinkStore.getState().shareProducts(products);
  }, [products]);
  // 頁を閉じたら返す —— 閉じた後は Layout が自分で読み直す（他の頁で変えた単価を拾う）
  useEffect(() => () => useFieldOrderLinkStore.getState().shareProducts(null), []);

  // 下書き復元（初回マウント時）
  useEffect(() => {
    if (initialized) return;
    // 下書きから戻す手順は PC 右上の札・外場連携（開単頁の外）と共有する（utils/slipTabsRestore）。
    // 下書きが無くても起動済みにする（しないと外場の輪詢が始まらない）
    ensureSlipTabsReady();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 更新前に保存された販売タブは計上状態を持たない。中性の「印刷済」で開き、
  // 読取だけで詳細を補完する。失敗時は未計上と決めつけず、中性表示を維持する。
  useEffect(() => {
    for (const candidate of tabs.filter(needsSaleRecordHydration)) {
      if (!candidate.savedSlipId || saleStatusRequests.current.has(candidate.id)) continue;
      const requestedSlipId = candidate.savedSlipId;
      saleStatusRequests.current.add(candidate.id);
      slipApi.getById(requestedSlipId)
        .then(res => {
          // 応答待ちの間に「売鉄記録へ記入」が完了している可能性がある。
          // 現在も unknown かつ同じ伝票の時だけ、古い読取結果を反映する。
          const latest = useSlipTabStore.getState().tabs.find(t => t.id === candidate.id);
          if (!latest
              || latest.savedSlipId !== requestedSlipId
              || !needsSaleRecordHydration(latest)
              || res.data?.slipType !== 'SALE'
              || res.data?.status !== 'PRINTED') return;
          setSaleRecordState(latest.id, res.data.saleConfirmedAt ? 'confirmed' : 'unconfirmed');
        })
        .catch(() => {
          // 読めないことは「未計上」の証拠ではない。中性表示のままにする。
        })
        .finally(() => saleStatusRequests.current.delete(candidate.id));
    }
  }, [tabs, setSaleRecordState]);

  // ダッシュボード「開単」からの事前入力を消費（下書き復元の後に実行）
  useEffect(() => {
    const store = useSlipTabStore.getState();
    const prefill = store.consumePrefill();
    if (prefill) {
      store.addTabFromCopy({
        customerName: prefill.customerName,
        plateNo: prefill.plateNo || '',
        region: '',
      });
    }
  }, []);

  // localStorage への下書き保存（1秒デバウンス）
  useEffect(() => {
    const timer = setTimeout(() => {
      // ⚠️ 保存領域が一杯だと黙って書けない。気づかないまま打ち続けて
      //    リロードで全部消えるのが最悪なので、必ず画面に出す
      if (!saveDraft(getDraftData())) {
        toast.error(t('slip.toast.draftQuotaExceeded'), {
          id: 'draft-quota', duration: 10000,
        });
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [tabs, tabOrder, activeTabId, getDraftData, t]);

  /* 新しい版の知らせ（2026-09-19）は 2026-11-13 から Layout の `AppNewBuildNotice` が全頁で出す（ここでは出さない）。 */

  // 1秒以内の再読込でも清空前の客を復元しない。離脱直前は最新のstoreを同期保存する。
  // beforeunload 警告
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      const latest = useSlipTabStore.getState();
      const persisted = saveDraft(latest.getDraftData());
      if (!persisted) {
        toast.error(t('slip.toast.draftQuotaExceeded'), {
          id: 'draft-quota', duration: 10000,
        });
      }
      if (!persisted || latest.hasUnsavedTabs() || latest.tabs.some(tab => counterTabNeedsRelease(tab.id))) {
        e.preventDefault(); e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [t]);

  // タブ複製
  const handleCopyTab = useCallback((tabId: string) => {
    const tab = tabs.find(t => t.id === tabId);
    if (!tab) return;
    if (!tab.customerName && !tab.plateNo) {
      toast.info(t('slip.toast.copyNeedsCustomer'));
      return;
    }
    prepareSwitch();
    addTabFromCopy({
      customerName: tab.customerName,
      plateNo: tab.plateNo,
      region: tab.region,
    });
    toast.success(t('slip.toast.tabCopied', { label: tab.customerName || tab.plateNo }));
  }, [tabs, addTabFromCopy, t, prepareSwitch]);

  // 右クリック「整張を複製」: 品目ごと新しい未保存タブへ（何度でも・伝票番号は取らない）
  const handleCopyFullTab = useCallback((tabId: string) => {
    prepareSwitch();
    if (!addTabFromTabCopy(tabId)) return;
    toast.success(t('slip.toast.tabCopiedFull'));
  }, [addTabFromTabCopy, t, prepareSwitch]);

  // タブに未保存データがあるか判定
  const isTabUnsaved = useCallback((tab: SlipTabState): boolean => {
    return needsTabCloseConfirmation(tab);
  }, []);
  const closeInFlight = useRef(false);
  const autoCloseBlocked = useRef(new Set<string>());
  const ensureReleased = useCallback(async (ids: string[]): Promise<boolean> => {
    const snapshots = new Map(ids.map(id => {
      const tab = useSlipTabStore.getState().getTab(id);
      return [id, tab && counterOrderContext(tab)];
    }));
    try {
      await releaseCounterTabsForClose(ids, useSlipTabStore.getState().getTab);
      if (ids.some(id => {
        const tab = useSlipTabStore.getState().getTab(id);
        return (tab && counterOrderContext(tab)) !== snapshots.get(id);
      })) throw new Error('counterRecovery.contextChanged');
      return true;
    }
    catch (error) {
      const key = error instanceof Error && ['counterRecovery.closeBusy', 'counterRecovery.closeUnknown', 'counterRecovery.contextChanged'].includes(error.message)
        ? error.message as 'counterRecovery.closeBusy' | 'counterRecovery.closeUnknown' | 'counterRecovery.contextChanged' : 'counterRecovery.closeUnknown';
      const deviceId = currentDispatchDeviceId();
      toast.error(getApiErrorMessage(error, t(key)), { duration: 15000,
        ...(deviceId ? { action: { label: t('counterRecovery.button'), onClick: () => openCounterRecovery(deviceId) } } : {}) });
      return false;
    }
  }, [t]);
  const performClose = useCallback(async (ids: string[], after?: () => void): Promise<boolean> => {
    if (closeInFlight.current) return false;
    closeInFlight.current = true;
    try {
      const snapshots = new Map(ids.map(id => {
        const tab = useSlipTabStore.getState().getTab(id);
        return [id, tab && counterOrderContext(tab)];
      }));
      if (ids.some(counterTabNeedsRelease) && !await ensureReleased(ids)) return false;
      if (ids.some(id => {
        const tab = useSlipTabStore.getState().getTab(id);
        return (tab && counterOrderContext(tab)) !== snapshots.get(id);
      })) return false;
      // 外場へ戻したまま閉じる札は覚える（外場が送り直したらもう一度開く・外場が消したら一行で知らせる・大王 10-24）
      const returned = ids.map(id => useSlipTabStore.getState().getTab(id)).filter((tab): tab is SlipTabState => isReturnedFieldTab(tab));
      markNextChange('tab-close'); ids.forEach(id => useSlipTabStore.getState().closeTab(id));
      for (const tab of returned) {
        if (useSlipTabStore.getState().getTab(tab.id) || !tab.fieldWork) continue;
        parkFieldWork({ workId: tab.fieldWork.workId, shiftId: tab.fieldWork.shiftId, plateNo: tab.plateNo, at: Date.now() });
      }
      const closed = ids.every(id => !useSlipTabStore.getState().getTab(id));
      if (closed) after?.();
      return closed;
    } finally { closeInFlight.current = false; }
  }, [ensureReleased]);

  // 処理が終わっていない確認（印刷結果／記入／記録）が残る標签を閉じる前の注意（Q-20261008-10）
  const [pendingClose, setPendingClose] = useState<{ tabs: SlipTabState[]; proceed: () => void; backTo: string } | null>(null);
  const guardPending = useCallback((targets: SlipTabState[], proceed: () => void) => {
    const pending = pendingTabsOf(targets);
    if (pending.length === 0) { proceed(); return; }
    setPendingClose({ tabs: pending, proceed, backTo: pending[0].id });
  }, []);

  // ガード付きタブ閉じ
  const closeTabNow = useCallback((tabId: string) => {
    const tab = tabs.find(t => t.id === tabId);
    if (!tab || !isTabUnsaved(tab)) {
      void performClose([tabId]);
      return;
    }
    setCloseConfirm({
      action: { type: 'single', tabId },
      unsaved: [tab],
      doClose: () => performClose([tabId]),
    });
  }, [tabs, performClose, isTabUnsaved]);
  // 外場へ戻したままの札を閉じるときの一問（大王 10-24 問答卡「关时问一句」）
  const [returnClose, setReturnClose] = useState<string | null>(null);
  // 普通の外場の札を × で閉じるときの一問（「この来場を終わらせる」が既定・裁定 145〔仮番〕）。他を閉じる／全部閉じるでは聞かない
  const [openFieldClose, setOpenFieldClose] = useState<string | null>(null);
  const handleCloseTab = useCallback((tabId: string) => {
    const tab = tabs.find(t => t.id === tabId);
    guardPending(tab ? [tab] : [], () => {
      if (isReturnedFieldTab(tab)) setReturnClose(tabId);
      else if (asksToEndFieldWorkOnClose(tab)) setOpenFieldClose(tabId);
      else closeTabNow(tabId);
    });
  }, [tabs, guardPending, closeTabNow]);

  const closeOthersNow = useCallback((tabId: string) => {
    const others = tabs.filter(t => t.id !== tabId);
    const unsaved = others.filter(isTabUnsaved);
    if (unsaved.length === 0) {
      void performClose(others.map(tab => tab.id), () => setActiveTab(tabId));
      return;
    }
    setCloseConfirm({
      action: { type: 'others', tabId },
      unsaved,
      doClose: () => performClose(others.map(tab => tab.id), () => setActiveTab(tabId)),
    });
  }, [tabs, performClose, setActiveTab, isTabUnsaved]);
  const handleCloseOthers = useCallback((tabId: string) => {
    guardPending(tabs.filter(t => t.id !== tabId), () => closeOthersNow(tabId));
  }, [tabs, guardPending, closeOthersNow]);

  const closeAllNow = useCallback(() => {
    const unsaved = tabs.filter(isTabUnsaved);
    if (unsaved.length === 0) {
      void performClose(tabs.map(tab => tab.id));
      return;
    }
    setCloseConfirm({
      action: { type: 'all' },
      unsaved,
      doClose: () => performClose(tabs.map(tab => tab.id)),
    });
  }, [tabs, performClose, isTabUnsaved]);
  const handleCloseAll = useCallback(() => {
    guardPending(tabs, () => closeAllNow());
  }, [tabs, guardPending, closeAllNow]);

  // 済んだ伝票（印刷済・記入済・作廃）のタブだけを閉じる（Q-20260927-05）。
  // 伝票は後端に番号付きで在り、取引履歴から開き直せるので確認は挟まない（入力中・保存済は触らない）
  const handleCloseFinished = useCallback(() => {
    const ids = finishedTabIds(tabs);
    if (ids.length === 0) return;
    void performClose(ids).then(closed => { if (closed) toast.success(t('ui.tab.closeFinishedDone', { count: String(ids.length) })); });
  }, [tabs, performClose, t]);

  // 済んでから 5 分で自動で閉じる（この PC の設定・既定はオン。閉じる前に「残す」を出す）
  const [autoCloseFinished, setAutoCloseFinished] = useState(readAutoCloseEnabled);
  const toggleAutoCloseFinished = useCallback((on: boolean) => {
    saveAutoCloseEnabled(on);
    setAutoCloseFinished(on);
  }, []);
  const closeTabQuietly = useCallback((id: string) => {
    const tab = useSlipTabStore.getState().getTab(id); if (!tab) return;
    const key = counterOrderContext(tab); if (autoCloseBlocked.current.has(key)) return;
    void performClose([id]).then(closed => { if (!closed) autoCloseBlocked.current.add(key); });
  }, [performClose]);
  useAutoCloseFinishedTabs(tabs, autoCloseFinished, closeTabQuietly, t);

  // 保存して閉じる
  const markTabSaving = useSlipTabStore(s => s.markTabSaving);
  const markTabSaved = useSlipTabStore(s => s.markTabSaved);

  const handleSaveAndClose = useCallback(async () => {
    if (!closeConfirm) return;
    const { unsaved, doClose } = closeConfirm;
    const isCloseTarget = (tab: SlipTabState) =>
      closeConfirm.action.type === 'single' ? tab.id === closeConfirm.action.tabId
        : closeConfirm.action.type === 'others' ? tab.id !== closeConfirm.action.tabId : true;
    // 無効な車牌入力は伝票の保存値に反映されない。非表示・保存済みの対象タブも
    // 最新の編集状態で調べ、1枚でも無効なら顧客登録を含む全保存を始めない。
    const state = useSlipTabStore.getState();
    if (state.tabs.some(tab => isCloseTarget(tab) && state.hasInvalidPlateEditor(tab.id))) {
      toast.error(t('plateQuick.invalid'));
      return;
    }

    // 事前検査。かつてはこの下のループが保存条件を満たさないタブを黙って continue し、
    // skip した事実をどこにも残さないまま全タブを閉じ、緑の「保存して閉じました」を出していた。
    // 現場の入力順は「最後に相手先」なので、店じまいの一括クローズには
    // 「計量も単価も入っているが顧客名だけ空」の 1 枚が必ず混ざる。
    // 伝票番号は食わないので帳は狂わないが、計量済みの 1 台ぶんが消える。
    const { savable, unsavable } = planSaveAndClose(unsaved);
    if (unsavable.length > 0) {
      // 1 枚でも保存できないなら 1 枚も保存しない。途中まで保存すると
      // closeConfirm が抱えている unsaved 配列が実態からずれ、押し直しで
      // 保存済みタブをもう一度 create して同じ取引に 2 つ目の番号を振る危険が出る。
      toast.error(t('slip.saveClose.abortedUnsavable', { count: unsavable.length }), {
        description: t('slip.saveClose.abortedUnsavableDesc', {
          detail: describeUnsavableTabs(unsavable, t),
        }),
        duration: 15000,
      });
      // ダイアログは画面全体を覆っているので、閉じないと直せない。
      // 直すべきタブへ連れて行く（どれのことか探させない）。
      setCloseConfirm(null);
      setActiveTab(unsavable[0].tab.id);
      return;
    }

    // 取引区分が選ばれている顧客と食い違ったまま閉じられそうなタブが無いか終検する。
    // SlipForm.handleManualSave / handleExecuteActions と同じ判定(utils/slipTypeGuard.ts)。
    // ここは複数タブを一括で閉じる経路なので、SlipTypeConfirmDialog を挟む代わりに
    // 中止してそのタブへ連れて行く（unsavable の扱いと同じ降格 — 多タブ分の確認を
    // 連続で挟むより、現場で開いて確かめてもらう方が単純で事故りにくい）。
    const mismatchTab = savable.find(t => saveTimeMismatch(t));
    if (mismatchTab) {
      const mismatch = saveTimeMismatch(mismatchTab)!;
      const typeLabel = mismatch.actual === 'SALE'
        ? t('slip.footer.typeSale')
        : t('slip.footer.typePurchase');
      toast.error(t('slip.saveClose.abortedTypeMismatch', {
        label: getTabLabelT(mismatchTab, t), type: typeLabel,
      }), {
        description: t('slip.saveClose.abortedTypeMismatchDesc'),
        duration: 15000,
      });
      setCloseConfirm(null);
      setActiveTab(mismatchTab.id);
      return;
    }

    const sameNameHits: string[] = [];
    // This independent DTO cannot preserve scanned source/choice receipts. Inspect before any customer or slip write.
    setSaveClosing(true);
    try {
      for (const candidate of savable) {
        const before = useSlipTabStore.getState().getTab(candidate.id);
        if (!before) return;
        const beforeContext = counterOrderContext(before);
        let sessions;
        try {
          sessions = await listCounterSessionsByTab(before.id);
          if (!Array.isArray(sessions) || sessions.some(session => !session || typeof session.id !== 'string' || typeof session.status !== 'string')) throw new Error('Unknown reception metadata');
        }
        catch {
          toast.error(t('slip.saveClose.counterCheckFailed'));
          setCloseConfirm(null); setActiveTab(before.id); return;
        }
        const current = useSlipTabStore.getState().getTab(before.id);
        if (!current || counterOrderContext(current) !== beforeContext) {
          toast.error(t('slip.saveClose.counterCheckFailed'));
          setCloseConfirm(null); if (current) setActiveTab(current.id); return;
        }
        let needsNormalSave;
        try { needsNormalSave = counterSaveCloseNeedsNormalSave(current, sessions); }
        catch {
          toast.error(t('slip.saveClose.counterCheckFailed'));
          setCloseConfirm(null); setActiveTab(current.id); return;
        }
        if (needsNormalSave) {
          toast.error(t('slip.saveClose.counterUseNormalSave'));
          setCloseConfirm(null); setActiveTab(current.id); return;
        }
      }
    } finally { setSaveClosing(false); }

    setSaveClosing(true);
    let allOk = true;

    for (const staleTab of savable) {
      // F3: closeConfirm.unsaved はダイアログを開いた時点のスナップショット。
      // 前回の試行が updateTabFields / markTabSaved で store に書いた
      // 冪等キー・伝票紐付け・版数は、押し直したときこのスナップショットには居ない。
      // スナップショットのまま進むと (a) 保存済みタブをもう一度 create して
      // 同じ取引に2つ目の番号を振る (b) 冪等キーが毎回新品になり M3 が無効化される。
      // 入力も紐付けも同じ live スナップショットから送る。応答の行配対もこの時点へ結び付ける。
      const live = useSlipTabStore.getState().tabs.find(t => t.id === staleTab.id);
      if (!live) continue; // 前回の試行後に閉じられた
      if (live.saving) { allOk = false; continue; }
      const tab = live;
      if (!tab.customerId && validateInvoiceRegistration(normalizeInvoiceRegistration(tab.pendingInvoiceRegistration || ''))) {
        allOk = false;
        toast.error(t('slip.invoice.invalid'));
        setActiveTab(tab.id);
        continue;
      }
      // 送信対象行の判定は SlipForm・書き戻し(applySavedItems)と共通の関数を使う
      const validItems = tab.items.filter(isSubmittableItem);

      // ⚠️ ここは SlipForm.handleManualSave を通らない独立の保存経路。
      // 調整行の検査を置かないと「Ctrl+S なら拒否されるのに、閉じるボタン経由だと
      // 販売伝票の調整行が素通りする」— 顧客を買家にすると取引区分が自動で販売へ
      // 変わるので、現場の入力順(相手先が最後)そのままで踏める穴だった。
      const unreasonable = findUnreasonableItems(tab.items, tab.slipType);
      if (unreasonable.length > 0) {
        toast.error(unreasonable[0].reason);
        allOk = false;   // このタブは閉じずに残し、大王が直せるようにする
        continue;
      }
      // 単価未入力の行は送らない（isSubmittableItem）。ここは保存の後にタブを閉じるので、
      // そのまま進むとその行は画面からも消える —— 閉じずに残して言う（黙って落とさない）
      const unpriced = countUnpricedItems(tab.items);
      if (unpriced > 0) {
        toast.error(`${getTabLabelT(tab, t)}${t('common.colon')}${t('slip.note.unpricedRows', { count: String(unpriced) })}`);
        allOk = false;
        continue;
      }

      const request: CreateSlipRequest = {
        customerId: tab.customerId,
        customerName: tab.customerName,
        plateNo: tab.plateNo,
        region: '',
        // 🔴 空は `undefined` にしない — SlipForm.tsx と同一ルール。undefined は JSON から
        //    項目ごと消え、後端では「無指定＝知らない」になる。MyBatis Plus の既定戦略
        //    (NOT_NULL)が null を SET 句から落とすので、車牌詳細を一括クリアしても
        //    旧値が残る。ここを足し忘れると「Ctrl+S なら消えるのに、閉じるボタン経由だと
        //    再読込で戻ってくる」という経路差になる。
        plateRegion: tab.pendingPlateRegion || '',
        plateClass: tab.pendingPlateClass || '',
        plateKana: tab.pendingPlateKana || '',
        operatorName: tab.operatorName,
        remarks: tab.remarks,
        // 取引区分は必ず明示送信する（M1）— SlipForm と同一ルール。
        // 「保存して閉じる」は SlipForm を経由しない独立の保存経路なので、
        // ここを足し忘れると、閉じるときだけ販売が仕入に化ける。
        slipType: tab.slipType || 'PURCHASE',
        // 税率(V25): 販売で画面が明示値を持つときだけ送る — SlipForm.tsx と同一ルール。
        // ここを足し忘れると、画面で 8% にした販売伝票を「保存して閉じる」で確定したとき
        // だけ後端が既定 10% に解決し、伝票・請求・売掛が 1 枚まるごと無言でずれる。
        // 常に送ってはいけない理由も SlipForm 側と同じ（旧伝票が外税に化ける）。
        ...(tab.slipType === 'SALE' && typeof tab.taxRate === 'number'
          ? { taxRate: tab.taxRate }
          : {}),
        // 整単の税別（2026-10-05）— SlipForm と同一ルール（utils/saleWholeTax.saleTaxHeader）
        ...(saleTaxHeader(tab) ? { salePriceTaxMode: saleTaxHeader(tab) } : {}),
        // 情報未提供の差し引き（扣税・V103）。🔴 <b>押したか</b>だけを送る ——
        // 幾ら引くかは後端が取引日から決め直す（画面が計算した額を送ると、
        // 日付をまたいだ再保存で画面の古い割合が焼かれる）。
        ...(tab.applyTransitionalDeduction ? { applyTransitionalDeduction: true } : {}),
        ...(tab.notProvidedReason ? { notProvidedReason: tab.notProvidedReason } : {}),
        ...(tab.notProvidedNote ? { notProvidedNote: tab.notProvidedNote } : {}),
        // 支払方法: PURCHASE のみ送信（SALE は送信しない → 後端が CASH に固定する）
        ...(tab.slipType !== 'SALE'
          ? { paymentMethod: tab.paymentMethod || 'CASH' }
          : {}),
        // 明細は SlipForm と同じ 1 本（utils/slipItemRequest）。手で組むと片方だけ項目が落ちる
        items: validItems.map(it => toSlipItemRequest(it, tab, tab.savedSlipId && it.itemId ? it.itemId : undefined)),
      };

      try {
        // Capture the same submitted rows BEFORE customer creation/search can yield to another edit.
        markTabSaving(tab.id, true);
        const submittedItems = useSlipTabStore.getState().tabs.find(t => t.id === tab.id)?.items;
        // 新規顧客自動登録
        if (!tab.customerId && tab.customerName && tab.plateNo) {
          // 🔴 作る前に同じ登録番号の既存客を探す（BOARD #98 ⑤）。一括保存には選ぶ画面が無いので、あればこのタブを
          //    止めて知らせる（開いて、会社を選ぶか「それでも新しい会社として登録」を選んでもらう）。探せなければ止めない
          const duplicateOf = registrationDuplicateCheck(newCustomerPayload(tab), null);
          if (duplicateOf) {
            let found: unknown[] = [];
            try { found = (await customerApi.findByInvoiceRegistration(duplicateOf)).data ?? []; } catch { found = []; }
            if (found.length > 0) throw new SlipCustomerResolutionError(t('slip.registrationDuplicate.batchBlocked'));
          }
          try {
            // ⚠️ 手で組まない。SlipForm の 2 か所と同じ形を `newCustomerPayload` に 1 本化した。
            // 手で組んでいた頃、車牌詳細3項が**ここだけ**落ちていて、「保存して閉じる」経由の
            // 新規顧客は伝票に車牌詳細が載るのに顧客マスタは空、という不整合ができていた
            // （2026-09-01 実測 F-09）。登録番号も同じ形で抜けうるので構造ごと直す。
            // 裁定 227: 一括保存は同名でも止めない。探せた分だけ、全部終わった後に名前を言う
            //（探すのは作る前。言うのは本当に作れた行だけ —— 作れなかった行は下の catch へ行く）
            let hasSameName = false;
            if (sameNameKey(tab.customerName) !== '') {
              try {
                hasSameName = ((await customerApi.findSameName(tab.customerName ?? '')).data ?? []).length > 0;
              } catch { /* 探せなくても保存は止めない */ }
            }
            const custRes = await customerApi.create(newCustomerPayload(tab));
            if (hasSameName) sameNameHits.push(tab.customerName ?? '');
            request.customerId = custRes.data.id;
            // L6: タブ状態にも書き戻す（保存失敗→再試行での顧客重複/リンク欠落防止。SlipForm と同一ルール）
            // customerIsSalesPartner: false — 新規作成した顧客は必ず非買家(SlipForm と同一ルール)
            if (isCurrentCustomerRegistration(useSlipTabStore.getState().tabs.find(t => t.id === tab.id), tab)) {
              useSlipTabStore.getState().updateTabFields(tab.id, { customerId: custRes.data.id, customerIsSalesPartner: false, customerHasSales: false,
                customerAddress: custRes.data.address ?? null,
                customerInvoiceRegistration: normalizeInvoiceRegistration(tab.pendingInvoiceRegistration || ''),
                customerInvoiceRegistrationStatus: custRes.data.invoiceRegistrationStatus ?? 'UNVERIFIED',
                customerInvoiceRegistrationVerifiedAt: custRes.data.invoiceRegistrationVerifiedAt ?? null,
                customerInvoiceRegistrationVerificationSource: custRes.data.invoiceRegistrationVerificationSource ?? null,
                pendingInvoiceRegistration: '', pendingInvoiceRegistrationStatus: 'UNVERIFIED',
                pendingInvoiceRegistrationVerificationSource: 'MANUAL_ENTRY' });
            }
          } catch (error) {
            const match = await recoverSlipCustomer(tab, error, t('slip.customerIdentity.resolutionBlocked'));
            request.customerId = match.id;
            if (isCurrentCustomerRegistration(useSlipTabStore.getState().tabs.find(t => t.id === tab.id), tab)) {
              useSlipTabStore.getState().updateTabFields(tab.id, {
                customerId: match.id, customerIsSalesPartner: match.isSalesPartner === true, customerHasSales: match.hasSales === true,
                customerAddress: match.address ?? null,
                customerInvoiceRegistration: match.invoiceRegistration,
                customerInvoiceRegistrationStatus: match.invoiceRegistrationStatus,
                customerInvoiceRegistrationVerifiedAt: match.invoiceRegistrationVerifiedAt,
                customerInvoiceRegistrationVerificationSource: match.invoiceRegistrationVerificationSource,
                pendingInvoiceRegistration: '', pendingInvoiceRegistrationStatus: 'UNVERIFIED',
                pendingInvoiceRegistrationVerificationSource: 'MANUAL_ENTRY',
              });
            }
          }
        }

        if (tab.savedSlipId) {
          // 楽観ロック: SlipForm の保存と同じく、開いた/前回保存時点の版数を送る
          //（store の現在値 — スナップショットではない。上の live 参照）
          const res = await slipApi.update(tab.savedSlipId, {
            ...request,
            version: tab.savedSlipVersion ?? undefined,
          });
          // 版数を書き戻す。別タブの保存が失敗して allOk=false になるとタブは閉じずに残るため、
          // ここで拾わないと「保存できたタブ」が古い版数を抱えたまま次の保存で 409 になる。
          // 金額も同じ理由で書き戻す — 閉じずに残ったタブが画面に出し続ける額は、
          // 後端が確定した額でなければならない。
          markTabSaved(tab.id, tab.savedSlipId, tab.savedSlipNo!, {
            slipType: res.data?.slipType,
            paymentMethod: res.data?.paymentMethod,
            version: res.data?.version,
            items: res.data?.items,
            submittedItems,
            submittedHeader: { ...tab, customerId: request.customerId },
            totalAmount: res.data?.totalAmount,
            taxAmount: res.data?.taxAmount,
            // 差し引きの控え（扣税）。とくに deductionLockedAt —— 印刷後に小札を灰色にする
            ...savedDeductionSnapshot(res.data),
          });
        } else {
          // M3: 冪等キー（SlipForm の保存と同一ルール — この経路は SlipForm を通らない独立経路）
          const requestKey = tab.clientRequestKey ?? newClientRequestKey();
          if (!tab.clientRequestKey) {
            useSlipTabStore.getState().updateTabFields(tab.id, { clientRequestKey: requestKey });
          }
          const res = await slipApi.create({ ...request, clientRequestKey: requestKey });
          markTabSaved(tab.id, res.data.id, res.data.slipNo, {
            slipType: res.data?.slipType,
            paymentMethod: res.data?.paymentMethod,
            // 版数もここで拾う（更新分岐と対称。落とすと次の保存が楽観ロック検査を素通りする）
            version: res.data?.version,
            items: res.data?.items,
            submittedItems,
            submittedHeader: { ...tab, customerId: request.customerId },
            totalAmount: res.data?.totalAmount,
            taxAmount: res.data?.taxAmount,
            // 差し引きの控え（扣税）。とくに deductionLockedAt —— 印刷後に小札を灰色にする
            ...savedDeductionSnapshot(res.data),
          });
        }
        // 伝票になったので、対になっていた下書きを片付ける（SlipForm の保存と同じヘルパー）。
        // ここが無かったため「保存して閉じる」では下書きだけがサーバーに残り、
        // 開き直すと伝票紐付けが空の新規タブになって、同じ取引に 2 枚目の番号が振られていた。
        // 閉じ方が single / others / all のどれでも unsaved を回すこのループを通るので、
        // 片付けの注入点はここ 1 箇所で足りる。
        // doClose() より前に呼ぶこと — タブが store から消えると tabId で引けなくなる。
        if (!await ensureReleased(state.tabs.filter(isCloseTarget).map(target => target.id))) { allOk = false; continue; }
        await discardServerDraft(tab.id);
        // A successful request did not save edits made after its snapshot, including during draft cleanup.
        if (useSlipTabStore.getState().tabs.find(t => t.id === tab.id)?.isDirty) allOk = false;
      } catch (error) {
        allOk = false;
        const message = error instanceof SlipCustomerResolutionError ? error.message : getApiErrorMessage(error, t('slip.toast.saveFailed', {
          label: tab.customerName || tab.plateNo || t('slip.toast.saveFailedFallbackLabel'),
        }));
        useSlipTabStore.getState().markTabError(tab.id, message);
        setActiveTab(tab.id);
        toast.error(message);
      } finally {
        markTabSaving(tab.id, false);
      }
    }

    setSaveClosing(false);
    if (sameNameHits.length > 0) {
      toast.warning(t('slip.sameName.batch', { count: sameNameHits.length, names: sameNameHits.join('、') }), { duration: 15000 });
    }
    // Earlier tabs may change while a later tab's request is pending. Never discard those edits in doClose().
    const finalState = useSlipTabStore.getState();
    const closeTargets = finalState.tabs.filter(isCloseTarget);
    const remainingDirty = closeTargets.some(tab => tab.isDirty);
    const remainingInvalidPlate = closeTargets.some(tab => finalState.hasInvalidPlateEditor(tab.id));
    if (remainingDirty || remainingInvalidPlate) {
      allOk = false;
      if (remainingInvalidPlate) toast.error(t('plateQuick.invalid'));
      else toast.warning(t('slip.status.unsavedChanges'));
      setCloseConfirm(current => current ? { ...current,
        unsaved: closeTargets.filter(tab => needsTabCloseConfirmation(tab) || finalState.hasInvalidPlateEditor(tab.id)),
      } : current);
    }
    if (allOk) {
      if (await doClose()) { setCloseConfirm(null); toast.success(t('slip.toast.savedAndClosed')); }
    }
  }, [closeConfirm, markTabSaving, markTabSaved, setActiveTab, ensureReleased, t]);

  /**
   * 下書きにして閉じる — 伝票として確定できないタブの受け皿。
   *
   * 現場の入力順は「車が来る → 計量 → 値決め → 最後に相手先」。閉じようとするタブは
   * 相手先が空＝確定できないものが普通にあり、そこで出せる道が「保存せずに閉じる」
   * しか無いと、計量済みの入力がそのまま捨てられる。下書きは検証されず伝票番号も
   * 消費しないので、確定できないタブこそここへ逃がす。
   *
   * 「保存して閉じる」と違い部分成功を許す — 下書きは番号を発行しないので、
   * 一部だけ保存されても帳簿は狂わない。失敗したタブだけ残して理由を出す方が、
   * 全部やり直させるより現場の損失が小さい。
   */
  const handleDraftAndClose = useCallback(async () => {
    if (!closeConfirm) return;
    const { unsaved, doClose } = closeConfirm;

    const targets = unsaved.filter(canDraftTab);
    if (targets.length === 0) return;

    // 下書きにできないタブ(＝保存済み伝票を直している最中で未保存のタブ)が混ざっていたら
    // 1 枚も閉じない。doClose は closeAllTabs / closeOtherTabs で tabs 配列を丸ごと
    // 置き換えるので、対象外だけ残す道が無く、直した単価がそのまま消える。
    // 「下書きにして閉じる」というボタン名は「何も失わない」と読めるので、
    // この経路で破棄を起こしてはならない。「保存して閉じる」と同じく中止して連れて行く。
    const notDraftable = unsaved.filter(t => !canDraftTab(t));
    if (notDraftable.length > 0) {
      toast.error(t('slip.draftClose.abortedNotDraftable', { count: notDraftable.length }), {
        description: t('slip.draftClose.abortedNotDraftableDesc', {
          labels: notDraftable.map((x) => getTabLabelT(x, t)).join(' / '),
        }),
        duration: 15000,
      });
      setCloseConfirm(null);
      setActiveTab(notDraftable[0].id);
      return;
    }

    setSaveClosing(true);
    const failed: string[] = [];
    for (const tab of targets) {
      const res = await saveTabAsServerDraft(tab.id);
      if (!res.ok) failed.push(`${getTabLabelT(tab, t)}（${res.error ?? t('slip.draftClose.unknownReason')}）`);
    }
    setSaveClosing(false);

    if (failed.length > 0) {
      toast.error(t('slip.draftClose.someFailed', { count: failed.length }), {
        description: t('slip.draftClose.someFailedDesc', { details: failed.join(' / ') }),
        duration: 12000,
      });
      setCloseConfirm(null);
      return;
    }

    // ここに来るのは全タブが下書きになった場合だけ（対象外が1枚でもあれば上で中止済み）
    if (!await doClose()) return;
    setCloseConfirm(null);
    toast.success(t('slip.draftClose.done', { count: targets.length }), {
      description: t('slip.draftClose.doneDesc'),
      duration: 8000,
    });
  }, [closeConfirm, setActiveTab, t]);

  // キーボードショートカット
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || document.querySelector('[aria-modal="true"]')) return;
      // 押し続け（OS のキーリピート）でタブが次々に増えないように 1 回だけ。キーはブラウザへ渡さない
      if (e.ctrlKey && e.key === 'n') {
        e.preventDefault();
        if (!e.repeat) addOrder();
        return;
      }
      if (e.ctrlKey && e.key === 'd') {
        e.preventDefault();
        if (!e.repeat) handleCopyTab(activeTabId);
        return;
      }
      if ((e.ctrlKey && e.key === 'Tab') || (e.altKey && !e.ctrlKey && (e.key === 'PageDown' || e.key === 'PageUp'))) {
        e.preventDefault();
        const idx = tabOrder.indexOf(activeTabId);
        const nextIdx = e.shiftKey || e.key === 'PageUp'
          ? (idx - 1 + tabOrder.length) % tabOrder.length
          : (idx + 1) % tabOrder.length;
        selectOrder(tabOrder[nextIdx]);
        return;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [addOrder, selectOrder, tabOrder, activeTabId, handleCopyTab]);

  // タブリフレッシュ（ConfirmDialog 使用）
  const handleRefreshTab = (tabId: string) => {
    const tab = tabs.find(t => t.id === tabId);
    if (!tab) return;
    // かつて isDirty だけを見ていた。下書き保存が成功すると isDirty は false に戻るので、
    // 「保存したから安全」と判断して確認なしで消えていた — 画面の入力の価値は変わらない。
    if (hasTabContent(tab)) {
      setRefreshConfirm(tabId);
      return;
    }
    doRefreshTab(tabId);
  };

  const doRefreshTab = (tabId: string) => {
    const tab = tabs.find(t => t.id === tabId);
    // ⚠️ ここには元々 undo が無かった — 同じ buildTabResetPatch を通す破壊なのに、
    //    クリア側にだけ受け皿があるという非対称だった（2026-08-16 に解消）
    markNextChange('tab-reset');
    // 消す欄の一覧は SlipForm の「クリア」と共用する（片方だけ消し忘れないため）
    updateTabFields(tabId, buildTabResetPatch());
    // 前の車の「看车牌」の答えを次の客へ持ち越さない（#1933 A 審 R1）
    forgetPlateLook(tabId);
    // サーバーの下書きは消さず、紐付けだけ外す（破棄は下書き一覧からのみ）
    if (tab?.serverDraftId != null) {
      toast.info(t('slip.reset.serverDraftKept'), {
        description: t('slip.reset.serverDraftKeptDesc'),
      });
    }
    const recorded = useSlipEditLogStore.getState().edits;
    const justRecorded = recorded[recorded.length - 1];
    if (justRecorded?.kind === 'tab-reset') {
      toast(t('slip.reset.done'), {
        duration: 8000,
        description: t('slip.reset.undoHint'),
        action: {
          label: t('slip.reset.undoAction'),
          onClick: () => {
            useSlipEditLogStore.getState().undo(tabId);
            toast.success(t('slip.reset.undone'));
          },
        },
      });
    }
  };

  // Onboarding tour: 初回アクセス時に自動開始
  const hasSeenTour = useTourStore(s => s.hasSeenTour);
  const tourActive = useTourStore(s => s.tourActive);
  const startTour = useTourStore(s => s.startTour);
  useEffect(() => {
    if (!hasSeenTour && !tourActive && products.length > 0) {
      const timer = setTimeout(() => startTour(), 1500);
      return () => clearTimeout(timer);
    }
  }, [hasSeenTour, tourActive, startTour, products.length]);

  return (
    <div ref={traceRootRef} className="entry-workspace flex min-w-0 flex-col h-full">

      {/* Onboarding Tour */}
      <OnboardingTour />


      {/* タブバー */}
      <TabBar
        tabs={tabs}
        tabOrder={tabOrder}
        activeTabId={activeTabId}
        onSelectTab={selectOrder}
        onAddTab={addOrder}
        onCloseTab={handleCloseTab}
        onCloseOthers={handleCloseOthers}
        onCloseAll={handleCloseAll}
        onReorder={reorderTabs}
        onCopyTab={handleCopyTab}
        onCopyFullTab={handleCopyFullTab}
        onCopyActiveTab={() => handleCopyTab(activeTabId)}
        onRefreshTab={handleRefreshTab}
        onOpenDrafts={() => setDraftListOpen(true)}
        onOpenHistory={() => setHistoryOpen(true)}
        onCloseFinished={handleCloseFinished}
        autoCloseFinished={autoCloseFinished}
        onToggleAutoCloseFinished={toggleAutoCloseFinished}
        ledgerChip={<><PendingWeighChip /><DailyLedgerChip tabs={tabs} /><CashRefillChip /></>}
        /* OCR・外場の格。☰ の一覧のいちばん上に出す（大王 2026-11-07 問答卡「放到菜单里，没必要放在页面表面」・220 の「☰ の左」を覆す）。
           頁の上の帯だった頃は出入りで開単頁全体が上下した。標籤の行に居た頃は標籤を 450px 奪った。☰ の左では交易条の幅を食った。
           閉じた ☰ からも判るよう、黄・橙の格があれば黄、OCR 営業前なら青の点を ☰ の角に灯す（点は場所を取らない・裁定 111） */
        rowNotice={<><CounterOpenBanner /><FieldTerminalBanner /></>}
        menuSection={<YardArrivalMenu />}
        // OCR・外場の知らせ（黄・青）が先。無いときだけ来車の青い点（裁定 256〔仮番〕）
        menuAlert={orderStatusAlert ?? yardDot}
      />

      {/* サーバー保存された下書きの一覧 */}
      <DraftListDialog
        open={draftListOpen}
        onClose={() => setDraftListOpen(false)}
        onOpenDraft={(draftId, version, payloadJson, kind) => {
          prepareSwitch();
          const result = addTabFromDraft(draftId, version, payloadJson, kind);
          if (result === 'switched') toast.info(t('slip.draft.alreadyOpen'));
        }}
        onContinueTemp={(view) => {
          // 仮一時記録から続ける: 新しいタブに行を写す（単価は空のまま）。同じ記録のタブが既にあればそこへ切り替える
          prepareSwitch();
          const result = addTabFromTempSlip(view);
          if (result === 'switched') toast.info(t('slip.draft.alreadyOpen'));
          if (result === 'rejected') toast.error(t('tempSlip.list.notContinuable'));
          // この PC が前にも開いたことを覚える（次に「続ける」を押したとき二重作成を一度止めるため・設計 §6-B）
          if (result === 'new') rememberTempOpened(view.id, nowLocalIso());
        }}
      />

      <InputHistoryDialog open={historyOpen} onClose={() => setHistoryOpen(false)} />

      {pendingClose && (
        <PendingCloseDialog
          tabs={pendingClose.tabs}
          onBack={() => {
            const target = pendingClose.backTo;
            setPendingClose(null);
            selectOrder(target);
            useSlipTabStore.getState().requestConfirmReopen(target);
          }}
          onCloseAnyway={() => { const go = pendingClose.proceed; setPendingClose(null); go(); }}
        />
      )}

      {/* 顧客の取引履歴（移行前も含む）の浮動パネル。
          🔴 **ここに 1 つだけ**置く —— この画面は全タブの SlipForm を同時に mount
          しているので、SlipForm の中へ入れるとタブの数だけパネルが生える。
          開閉は useCustomerHistoryPanelStore().openFor(customerId) を呼ぶ側が持つ。 */}
      <CustomerHistoryPanel />

      {/* フォームエリア */}
      <div ref={formAreaRef} className="entry-workspace__form flex-1 min-h-0 min-w-0 relative border-t" style={{ backgroundColor: 'rgb(var(--content-bg))', borderColor: 'rgb(var(--border-color))' }}>
        {tabs.map(tab => (
          <div key={tab.id} data-order-tab-id={tab.id} className="contents">
          <SlipForm
            key={tab.id}
            tabId={tab.id}
            products={products}
            operators={operators}
            isActive={tab.id === activeTabId}
            onPriceUpdate={handlePriceUpdate}
            onProductsChanged={reloadProducts}
          />
          </div>
        ))}
      </div>

      {/* タブリフレッシュ確認ダイアログ */}
      <ConfirmDialog
        open={refreshConfirm !== null}
        title={t('slip.reset.confirmTitle')}
        // 下書き保存済み（isDirty=false）でも出すようになったので「未保存の変更」とは言えない。
        // 紐付いている時はサーバー側の下書きがどうなるかまで書く。
        message={
          tabs.find(t => t.id === refreshConfirm)?.serverDraftId != null
            ? t('slip.reset.confirmMessageWithDraft')
            : t('slip.reset.confirmMessage')
        }
        variant="warning"
        confirmText={t('slip.reset.confirmButton')}
        cancelText={t('ui.dialog.cancel')}
        onConfirm={() => {
          if (refreshConfirm) doRefreshTab(refreshConfirm);
          setRefreshConfirm(null);
        }}
        onCancel={() => setRefreshConfirm(null)}
      />

      {returnClose && tabs.some(t => t.id === returnClose) && (
        <FieldReturnCloseDialog
          tab={tabs.find(t => t.id === returnClose)!}
          onCancel={() => setReturnClose(null)}
          // ① PC で手を入れていなければ一問だけで閉じる。手を入れていれば未保存の確認を普段どおり（大王問答卡「PC 没手改就只问一次」）。覚えるのは performClose
          onKeep={() => {
            const id = returnClose; setReturnClose(null);
            const tab = tabs.find(t => t.id === id);
            if (tab && needsReturnedFieldCloseConfirmation(tab)) closeTabNow(id);
            else void performClose([id]);
          }}
          // ② 外場の作業はもう閉じた。入力は外場の記録に残るので、未保存の確認は挟まずに閉じる
          onEnded={() => { const id = returnClose; setReturnClose(null); void performClose([id]); }}
        />
      )}

      {openFieldClose && tabs.some(t => t.id === openFieldClose) && (
        <FieldReturnCloseDialog
          mode="open"
          tab={tabs.find(t => t.id === openFieldClose)!}
          onCancel={() => setOpenFieldClose(null)}
          // 残す＝今までの閉じ方そのまま（PC で手を入れていれば未保存の確認も普段どおり）
          onKeep={() => { const id = openFieldClose; setOpenFieldClose(null); closeTabNow(id); }}
          // 来場はもう終わった。入力は外場の記録に残るので、未保存の確認は挟まずに閉じる（挟むと「来場だけ終わって札が残る」になり得る）
          onEnded={() => { const id = openFieldClose; setOpenFieldClose(null); void performClose([id]); }}
          // 終わらせられなくても閉じるのは止めない（伝票付き・通信失敗）—— 理由を一回だけ出して、残す閉じ方へ
          onRefused={(outcome) => {
            const id = openFieldClose; setOpenFieldClose(null);
            toast.warning(t(`fieldTabClose.refused.${outcome}`));
            closeTabNow(id);
          }}
        />
      )}

      {/* タブ閉じ確認ダイアログ */}
      <TabCloseDialog
        open={closeConfirm !== null}
        action={closeConfirm?.action ?? null}
        unsavedTabs={closeConfirm?.unsaved ?? []}
        onConfirmClose={() => {
          void closeConfirm?.doClose().then(closed => { if (closed) setCloseConfirm(null); });
        }}
        onCancel={() => setCloseConfirm(null)}
        onSaveAndClose={
          // 判定は canSaveTab に一本化する（ここも車号を見ず入力者を見ていた）。
          // 1枚でも確定できるタブがあればボタンを出す。混在していれば
          // handleSaveAndClose が事前検査で中止し、どれが何故かを画面に出す。
          closeConfirm?.unsaved.some(t => canSaveTab(t).ok) ? handleSaveAndClose : undefined
        }
        onDraftAndClose={
          // 確定できるかは問わない — 下書きは検証されず番号も消費しないので、
          // 内容が有ってまだ伝票になっていないタブは全て逃がせる。
          closeConfirm?.unsaved.some(canDraftTab) ? handleDraftAndClose : undefined
        }
        saving={saveClosing}
      />
    </div>
  );
}
