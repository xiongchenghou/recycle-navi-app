import { useEffect, useRef, useState } from 'react';
import { fieldSharedWorkApi, type FieldOrderTabsApi } from '../api/fieldSharedWork';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useFieldArrivalStore } from '../stores/useFieldArrivalStore';
import { fieldPlateNoticeKind } from '../utils/fieldPlateNotice';
import { buildProductNameIndex } from '../utils/fieldProductNames';
import { hasFieldWorkContext, noteFieldWork, pcHeldReadings } from './useFieldWriteBack';
import { fieldBusyLinesOf } from '../utils/fieldLiveRows';
import {
  loadSeen,
  fieldPlateOf,
  readingValuesOf,
  sameValue,
  samePlate,
  saveSeen,
  shouldOpenTabFor,
  type FieldReadingPatch,
  type SeenStore,
  fieldRowAsPlaced,
  FIELD_ROW_KEY_PREFIX,
} from '../utils/fieldOrderTabs';
import type { FieldShift, FieldSnapshot } from '../utils/fieldSharedWorkSnapshot';
import { fieldDeletionOf, fieldWorkSyncPatchOf, markFieldWorkPrinted, mergeReturnMarks, needsFieldPrintMark, pcTouchedFieldTab, tracksReturnChanges } from '../utils/fieldLaunch';
import { playArrivalChime } from '../utils/arrivalChime';
import type { OffSlipChargeType, Product, SlipFormItem } from '../types';
import { dropFieldPrintMark, pendingFieldPrintMarks } from '../utils/fieldPrintMarkPending';
import { noteFieldReachFailed, noteFieldReachOk, restartFieldReachCount, startFieldReachCount, stopFieldReachCount } from '../utils/fieldReach';
import { checkFieldNewPlate } from '../utils/fieldNewPlate';
import { checkSamePlateToday } from '../utils/fieldSamePlate';
import { seenReadingsAfterHandover, type FieldHandoverTarget } from '../utils/fieldHandover';
import { fieldPrevOf, forgetPcAccepted, forgetPcPlaced, pcAcceptedReading, pcPlacedReading } from '../utils/fieldPcEdit';
import { fieldWriteIndexOf } from '../utils/fieldWriteBack';
import { useFieldHandoverStore } from '../stores/useFieldHandoverStore';
import { offSlipChargeApi } from '../api/offSlipCharges';
import { isFieldGarbage } from '../utils/fieldGarbage';
import { loadParked, parkedOutcomeOf, unparkFieldWork } from '../utils/fieldParked';
import { fieldCustomerLabelChanged, fieldCustomerLabelOf } from '../utils/fieldCustomerLabel';

/**
 * 外場の来場を PC の開単タブへ自動で映す（タブ作成前に後端へ登録）。
 *
 * - OPEN かつ LIVE（テスト班次を除く）シフトの読取資格を登録し、作業一覧を読む。読むきっかけは
 *   後端の変化待ち（`/shared-work/wait`・長ポーリング）＝外場が書いた直後。待ちが使えない（未配布の後端・通信失敗）
 *   ときは従来どおり 3 秒ごと（大王 10-17「こちらで直せば向こうがすぐ変わる」）
 * - 新しい workId → 信頼済みの登録応答を受けてから収購タブを 1 枚だけ開く（アクティブは切り替えない）
 * - 既存タブの workId に新しい読取が出たら、同じタブの行へ合流する（手直しした欄は上書きしない）
 * - workId の既読はこの PC の localStorage に持つ（刷新しても開き直さない・閉じたタブを蘇らせない）
 * - 開いている外場タブの付帯事実（外場メモ・戻し・印刷済み・field-launch/1）を読んで札へ。初回印刷を外場へ伝える（失敗は取り直す）
 */
export type FieldOrderLinkStatus = 'off' | 'unregistered' | 'ok' | 'error';

const POLL_MS = 3000;
/** 客の名が送れなかった作業をもう一度送るまで（旧い後端は口が無く 404） */
const LABEL_RETRY_MS = 30_000;
/** 本機で客の名を直してから送るまで（打っている間は待つ） */
const LABEL_KICK_MS = 600;
const SHIFT_REFRESH_MS = 15000;
const MAX_NEW_TABS_PER_TICK = 5;
const MAX_LIST_PAGES = 3;
const REGISTER_RETRY_MS = 15000;
const REGISTER_RETRY_MISSING_MS = 60000;
/** 変化待ちの口が無い後端（404）なら、この間は巡回だけにする（配布されたら待ちへ戻る） */
const WAIT_RETRY_MISSING_MS = 60000;
const PRINT_MARK_RETRY_MS = 15000;
const EXTRAS_MAX = 100;
/** 戻したまま閉じた札を外場が消したときの浮いた一行は、この間で自然に消える（大王 10-24「开单页弹提示」） */
const PARKED_NOTICE_MS = 12000;

function statusCode(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}
function bindingFor(actor: number, shift: FieldShift): string | null {
  try {
    const raw = sessionStorage.getItem(`field-viewer/1:${actor}:${shift.mode}:${shift.shiftId}`);
    const value = raw ? JSON.parse(raw) : null;
    return value && typeof value.deviceKey === 'string' && value.deviceKey ? value.deviceKey : null;
  } catch {
    return null;
  }
}
export function todayJst(now = new Date()): string {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
}

export function useFieldOrderTabs(
  products: Product[],
  api: FieldOrderTabsApi = fieldSharedWorkApi,
  intervalMs: number = POLL_MS,
) {
  const token = useAuthStore((s) => s.token);
  const actor = useAuthStore((s) => s.operatorId);
  const role = useAuthStore((s) => s.role);
  const initialized = useSlipTabStore((s) => s.initialized);
  const retryRef = useRef<() => void>(() => {});
  const [status, setStatus] = useState<FieldOrderLinkStatus>('off');
  const productsRef = useRef(products);
  productsRef.current = products;

  useEffect(() => {
    if (actor === null || !token || !['ADMIN', 'OPERATOR'].includes(role ?? '') || !initialized) {
      setStatus('off');
      useFieldHandoverStore.getState().setTarget(null);
      return undefined;
    }
    const abort = new AbortController();
    const session = `viewer_${crypto.randomUUID()}`;
    // 「15 秒続けてつながらない」の数え（D 草稿 v2 b）。裏にいる間は読まないので、画面へ戻ったら数え直す
    startFieldReachCount();
    const onVisibleReach = () => { if (!document.hidden) restartFieldReachCount(); };
    document.addEventListener('visibilitychange', onVisibleReach);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let shifts: FieldShift[] = [];
    let shiftsAt = 0;
    let busy = false;
    // 読んでいる最中に届いた合図。捨てると、読み終えた一覧より後の変化が次の合図まで映らない
    let rerun = false;
    let waiting = false;
    let waitToken: string | null = null;
    let waitOffUntil = 0;
    const seen: SeenStore = loadSeen();
    // 登録に失敗した OPEN シフト（静かに諦め、画面の「未接続」から人が再試行する）
    const failedRegister = new Set<string>();
    // PC が標签を開いた事実の登録。🔴 登録できなくても標签は開く（営業を止めない・大王 10-10 最高指示）。
    //   'ok' 登録済み / 'gone' 外場が既に削除した（409）＝新しく開かない・開いている標签は残して札だけ変える /
    //   'unregistered' 登録できなかった（未配布の後端・通信失敗など）＝そのまま開き、あとで取り直す
    type PcRegistration = 'ok' | 'gone' | 'unregistered';
    // 新しい作業が「送信」済みかの確認結果（位置が同じなら読み直さない）
    const submittedGate = new Map<string, { epoch: number; seq: number; submitted: boolean; snap: FieldSnapshot }>();
    const registeredPcWorks = new Set<string>();
    const gonePcWorks = new Set<string>();
    const retryRegisterAt = new Map<string, number>();
    const retryPrintMarkAt = new Map<string, number>();
    // 外場に見せる客の名（任務 3）: 本機のタブで前に見た名／まだ届いていない名／送っている最中／落ちて待っている作業
    const lastLocalLabel = new Map<string, string | null>();
    const pendingLabel = new Map<string, string | null>();
    const labelInFlight = new Set<string>();
    const retryLabelAt = new Map<string, number>();
    // 付帯事実の口が無い後端（未配布）は 404。しばらく問わない（一覧と開単は止めない）
    let extrasMissingUntil = 0;
    const registerPcWork = async (device: string, workId: string): Promise<PcRegistration> => {
      const key = `${device}:${workId}`;
      if (registeredPcWorks.has(key)) return 'ok';
      if (gonePcWorks.has(key)) return 'gone';
      if ((retryRegisterAt.get(key) ?? 0) > Date.now()) return 'unregistered';
      try {
        await api.registerPcTab(device, session, workId, abort.signal);
        if (abort.signal.aborted) return 'unregistered';
        registeredPcWorks.add(key);
        return 'ok';
      } catch (error) {
        if (abort.signal.aborted) return 'unregistered';
        const code = statusCode(error);
        if (code === 409) {
          gonePcWorks.add(key);
          return 'gone';
        }
        // 後端が未配布（404）なら長めに、一時的な失敗なら短めに待って取り直す。標签は開く
        retryRegisterAt.set(key, Date.now() + (code === 404 ? REGISTER_RETRY_MISSING_MS : REGISTER_RETRY_MS));
        if (code === 401 || code === 403) shiftsAt = 0;
        return 'unregistered';
      }
    };
    // 本機のタブの客の名が変わったら、変化待ち（長ポーリング・最長 25 秒）を待たずに 1 周読んで送る（打ち終わりから 600ms・Codex #1567 P2）
    // 開いた・閉じたタブは数えない（開いたタブの名は開いた周で届く）—— 数えると来場を開くたびに 1 周余計に読む
    const labelsOf = (tabs: ReturnType<typeof useSlipTabStore.getState>['tabs']) =>
      new Map(tabs.filter((t) => t.fieldWork).map((t) => [t.fieldWork!.workId, fieldCustomerLabelOf(t.customerName)] as const));
    let lastLabels = labelsOf(useSlipTabStore.getState().tabs);
    let labelKick: ReturnType<typeof setTimeout> | undefined;
    const unsubscribeLabels = useSlipTabStore.subscribe((state) => {
      const next = labelsOf(state.tabs);
      const edited = [...next].some(([work, label]) => lastLabels.has(work) && lastLabels.get(work) !== label);
      lastLabels = next;
      if (!edited) return;
      if (labelKick) clearTimeout(labelKick);
      labelKick = setTimeout(() => { labelKick = undefined; if (!abort.signal.aborted) void tick(); }, LABEL_KICK_MS);
    });
    retryRef.current = () => {
      failedRegister.clear();
      retryRegisterAt.clear();
      shiftsAt = 0;
      waitOffUntil = 0;
      if (timer) clearTimeout(timer);
      void tick();
    };

    // 次に読むきっかけを 1 つだけ用意する: 変化待ち（使えるとき）か、従来の巡回の時計か
    const schedule = () => {
      if (abort.signal.aborted) return;
      if (timer) { clearTimeout(timer); timer = undefined; }
      if (api.wait && Date.now() >= waitOffUntil) {
        if (!waiting) void waitForChange();
        return;
      }
      timer = setTimeout(() => void tick(), intervalMs);
    };
    const waitForChange = async () => {
      waiting = true;
      try {
        const res = await api.wait!(waitToken, abort.signal);
        if (abort.signal.aborted) return;
        // 番号が進んだ（外場が書いた）か、25 秒何も無かったか。どちらでも 1 回読む（読み直しの保険を兼ねる）
        waitToken = res.token;
        noteFieldReachOk('wait');   // 25 秒の空振りも「つながっている」
      } catch (error) {
        if (abort.signal.aborted) return;
        // 未配布（404）はつながらないのではない（巡回で読む）。その前に落ちていた分も消す —— 残すと巻き戻し・旧い後端で
        // 一度落ちた起点が永久に残り、15 秒後に戻し中のタブが全部「つながらない」になる（#960 Codex P2）
        if (statusCode(error) === 404) noteFieldReachOk('wait');
        else noteFieldReachFailed('wait');
        // 未配布の後端は長めに、一時的な失敗は 1 巡回ぶん従来の時計で読んでから待ちへ戻る（熱いループにしない）
        waitOffUntil = Date.now() + (statusCode(error) === 404 ? WAIT_RETRY_MISSING_MS : intervalMs);
      } finally {
        waiting = false;
      }
      if (!abort.signal.aborted) void tick();
    };

    const productOf = (id: string) => productsRef.current.find((x) => String(x.id) === id);
    const dustRateOf = (id: string) => {
      const p = productsRef.current.find((x) => String(x.id) === id);
      return p && p.dustRate > 0 ? String(p.dustRate) : '';
    };

    /**
     * 外場メモ・戻し・印刷済み（field-launch/1）。🔴 読めなくても一覧・開単は止めない（前に読めた値のまま・大王 10-10 最高指示）。
     * 初回印刷の後で外場へまだ伝わっていないタブは、ここで伝え直す（SlipForm が印刷直後に 1 回試し、落ちたらここが拾う）
     */
    const extrasUsable = () => typeof api.extras === 'function' && Date.now() >= extrasMissingUntil;
    /**
     * 客の名を外場へ（2.0 裁定・任務 3）。<b>本機のタブの名が変わった時だけ</b>送る（後端の名とは比べない・A #1567:
     * 外場の来場は全 PC にタブが開くので、比べると客の空いた PC が他の PC の名を消し、2 台が書き合う）。
     * 初めて見たタブは名がある時だけ（外場へ回した直後・開き直し）。打っている間は 3 秒に 1 回まで。
     * 落ちても業務は止めない（その名を持ったまま 30 秒後にもう一度・旧い後端の 404 もここ）。後端が既に同じ名なら送らずに済ませる
     */
    const syncCustomerLabel = (deviceKey: string, workId: string, customerName: string | undefined, serverLabel: string | null | undefined) => {
      const local = fieldCustomerLabelOf(customerName);
      const seen = lastLocalLabel.has(workId);
      if (fieldCustomerLabelChanged(seen, lastLocalLabel.get(workId), local)) pendingLabel.set(workId, local);
      lastLocalLabel.set(workId, local);
      if (!pendingLabel.has(workId)) return;
      const label = pendingLabel.get(workId) ?? null;
      if (label === (serverLabel ?? null)) { pendingLabel.delete(workId); return; }
      const send = api.customerLabel;
      if (typeof send !== 'function' || labelInFlight.has(workId) || (retryLabelAt.get(workId) ?? 0) > Date.now()) return;
      labelInFlight.add(workId);
      void send(deviceKey, workId, label).then(
        () => {
          retryLabelAt.delete(workId);
          // 送っている間にまた打ち直した: 新しい名は残して次の周で送る
          if (pendingLabel.has(workId) && (pendingLabel.get(workId) ?? null) === label) pendingLabel.delete(workId);
        },
        (error: unknown) => {
          retryLabelAt.set(workId, Date.now() + LABEL_RETRY_MS);
          if (!abort.signal.aborted) console.warn('[field] customer label not sent', statusCode(error));
        },
      ).finally(() => { labelInFlight.delete(workId); });
    };
    /**
     * 外場（または別の PC の管理者）がこの来場を消した（D 草稿 v5 ③・大王 10-23 選 B）。
     * この PC が手を入れていないタブは黙って閉じ、青い一行（誰が・いつ）を残す。入れていれば閉じずに赤い帯・チン 1 回
     * （入力は残す・印刷はできない・出口は「この札を閉じる」）。既に札が変わっていれば名だけ足す
     */
    const applyFieldDeletion = (tabId: string, at: number, by: string | null | undefined) => {
      const store = useSlipTabStore.getState();
      const tab = store.tabs.find((t) => t.id === tabId);
      if (!tab?.fieldWork) return;
      if (tab.fieldWork.discardedAt !== undefined) {
        if (by !== undefined && tab.fieldWork.discardedBy === undefined) store.patchFieldWork(tabId, { discardedBy: by });
        return;
      }
      // PC から回した来場: 伝票は PC のもの。閉じず赤くせず、橙の札「この伝票は PC に残ります」（× まで残る）・チン 1 回
      if (tab.fieldWork.origin === 'PC') {
        store.markFieldWorkDiscarded(tabId, at, by);
        useFieldArrivalStore.getState().addDeleted({ workId: tab.fieldWork.workId, plateNo: tab.plateNo, at, by: by ?? null, kept: true });
        playArrivalChime();
        return;
      }
      const pricing = { productOf, slipType: tab.slipType };
      const placed = loadSeen()[tab.fieldWork.workId]?.readings ?? {};
      const asPlaced = (item: SlipFormItem) => fieldRowAsPlaced(item, placed[(item.clientItemKey ?? '').slice(FIELD_ROW_KEY_PREFIX.length)], pricing);
      if (!pcTouchedFieldTab(tab, asPlaced)) {
        store.closeTab(tabId);
        // 閉じられた（受付が掴んでいる等で閉じられないタブは赤い帯で残す）
        if (!useSlipTabStore.getState().tabs.some((t) => t.id === tabId)) {
          useFieldArrivalStore.getState().addDeleted({ workId: tab.fieldWork.workId, plateNo: tab.plateNo, at, by: by ?? null });
          return;
        }
      }
      useSlipTabStore.getState().markFieldWorkDiscarded(tabId, at, by);
      playArrivalChime();
    };
    /**
     * 外場へ戻したまま閉じた札（utils/fieldParked・大王 10-24）。外場が送り直したら既読を忘れてもう一度開く（下の一覧の周が開く）。
     * 外場が消したら開単頁に浮いた一行＋チン 1 回（数秒で消える）。それ以外で終わったら黙って忘れる。読めなければ次の周
     */
    const syncParked = async (deviceKey: string, shiftId: string) => {
      const open = new Set(useSlipTabStore.getState().tabs.map((t) => t.fieldWork?.workId).filter(Boolean));
      const parked = Object.values(loadParked()).filter((p) => p.shiftId === shiftId && !open.has(p.workId));
      for (let i = 0; i < parked.length; i += EXTRAS_MAX) {
        const chunk = parked.slice(i, i + EXTRAS_MAX);
        let items;
        try { items = await api.extras(deviceKey, chunk.map((p) => p.workId), abort.signal); }
        catch { return; }
        if (abort.signal.aborted) return;
        for (const extra of items) {
          const p = chunk.find((x) => x.workId === extra.workId);
          if (!p) continue;
          const outcome = parkedOutcomeOf(extra);
          if (outcome === 'wait') continue;
          unparkFieldWork(p.workId);
          if (outcome === 'resent') {
            delete seen[p.workId];
            saveSeen(seen);
            submittedGate.delete(p.workId);
          } else if (outcome === 'deleted') {
            const deletion = fieldDeletionOf(extra);
            useFieldArrivalStore.getState().addDeleted({ workId: p.workId, plateNo: p.plateNo, at: deletion?.at ?? Date.now(), by: deletion?.by ?? null, autoDismissMs: PARKED_NOTICE_MS });
            playArrivalChime();
          }
        }
      }
    };
    const syncLaunch = async (deviceKey: string, shiftId: string) => {
      if (!extrasUsable()) return;
      // 消された札で名がまだ無いものも読む（「外場で削除 07:12（DT3-1）」の名を足す）
      const mine = useSlipTabStore.getState().tabs.filter((t) => t.fieldWork?.shiftId === shiftId
        && (t.fieldWork.discardedAt === undefined || t.fieldWork.discardedBy === undefined));
      for (let i = 0; i < mine.length; i += EXTRAS_MAX) {
        try {
          const items = await api.extras(deviceKey, mine.slice(i, i + EXTRAS_MAX).map((t) => t.fieldWork!.workId), abort.signal);
          if (abort.signal.aborted) return;
          noteFieldReachOk('extras');
          for (const extra of items) {
            const tab = useSlipTabStore.getState().tabs.find((t) => t.fieldWork?.workId === extra.workId);
            if (!tab?.fieldWork) continue;
            const deletion = fieldDeletionOf(extra);
            // 旧い後端（deleted の欄が無い）: 印刷でなく閉じた final は消されたものとして扱う（名は分からない）
            const legacyGone = extra.deleted === undefined && extra.lifecycle === 'final' && !extra.printed;
            if (deletion || legacyGone) { applyFieldDeletion(tab.id, deletion?.at ?? Date.now(), deletion ? deletion.by : undefined); continue; }
            if (tab.fieldWork.discardedAt === undefined) {
              useSlipTabStore.getState().patchFieldWork(tab.id, fieldWorkSyncPatchOf(tab.fieldWork, extra));
              if (extra.lifecycle !== 'final') syncCustomerLabel(deviceKey, extra.workId, tab.customerName, extra.customerLabel);
            }
          }
        } catch (error) {
          if (abort.signal.aborted) return;
          if (statusCode(error) === 404) { extrasMissingUntil = Date.now() + REGISTER_RETRY_MISSING_MS; noteFieldReachOk('extras'); return; }
          noteFieldReachFailed('extras');
        }
      }
      await syncParked(deviceKey, shiftId);
      if (abort.signal.aborted) return;
      if (typeof api.markPrinted !== 'function') return;
      for (const tab of useSlipTabStore.getState().tabs) {
        if (tab.fieldWork?.shiftId !== shiftId || !needsFieldPrintMark(tab)) continue;
        const workId = tab.fieldWork.workId;
        if ((retryPrintMarkAt.get(workId) ?? 0) > Date.now()) continue;
        const outcome = await markFieldWorkPrinted(api, deviceKey, workId, tab.savedSlipId!);
        if (abort.signal.aborted) return;
        if (outcome.kind === 'marked') useSlipTabStore.getState().patchFieldWork(tab.id, { printedAt: outcome.printedAt, returnedAt: null });
        else if (outcome.kind === 'final') useSlipTabStore.getState().patchFieldWork(tab.id, { printMarkGiveUp: true });
        else retryPrintMarkAt.set(workId, Date.now() + PRINT_MARK_RETRY_MS);
      }
      // 伝える前に閉じたタブの分（utils/fieldPrintMarkPending）。開いているタブがあればそちらが伝える
      for (const p of pendingFieldPrintMarks(shiftId, actor)) {
        if (useSlipTabStore.getState().tabs.some((t) => t.fieldWork?.workId === p.workId)) continue;
        if ((retryPrintMarkAt.get(p.workId) ?? 0) > Date.now()) continue;
        const outcome = await markFieldWorkPrinted(api, deviceKey, p.workId, p.slipId);
        if (abort.signal.aborted) return;
        if (outcome.kind === 'retry') retryPrintMarkAt.set(p.workId, Date.now() + PRINT_MARK_RETRY_MS);
        else dropFieldPrintMark(p.workId);
      }
    };

    const tick = async () => {
      if (abort.signal.aborted) return;
      if (busy) { rerun = true; return; }
      busy = true;
      let registered = false;
      let handoverTarget: FieldHandoverTarget | null = null;
      let failed = false;
      let unregisteredShift = false;
      try {
        if (document.hidden) return;
        if (Date.now() - shiftsAt >= SHIFT_REFRESH_MS) {
          // 🔴 本番の班次（LIVE）だけ映す（大王 Q-20261008-03: 外場のテストは「テスト班次」で行い、テストの来場を開単頁へ出さない。
          //    外場の開関は切らない・「無視する」開関も足さない）。TEST 班次は登録（context）も一覧読みもしない
          shifts = (await api.shifts(null, abort.signal)).items.filter((s) => s.shiftState === 'OPEN' && s.mode === 'LIVE');
          shiftsAt = Date.now();
        }
        const names = buildProductNameIndex(productsRef.current);
        const nameOf = (id: string) => names.get(id) ?? null;
        const today = todayJst();
        let opened = 0;
        for (const shift of shifts) {
          let deviceKey = bindingFor(actor, shift);
          if (!deviceKey && !failedRegister.has(shift.shiftId)) {
            // このタブ会話で 1 回だけ、読取専用の登録を自動で行う（日常動作を設定作業にしない）
            try {
              const ctx = await api.context(String(actor), shift, null, abort.signal);
              deviceKey = ctx.deviceKey;
              sessionStorage.setItem(
                `field-viewer/1:${actor}:${shift.mode}:${shift.shiftId}`,
                JSON.stringify({ deviceKey }),
              );
            } catch {
              if (abort.signal.aborted) return;
              failedRegister.add(shift.shiftId);
            }
          }
          if (!deviceKey) { unregisteredShift = true; continue; }
          if (abort.signal.aborted) return;
          registered = true;
          handoverTarget ??= { shiftId: shift.shiftId, deviceKey };
          // Restored tabs need the server fact even at an unchanged cursor or outside these list pages.
          for (const tab of useSlipTabStore.getState().tabs) {
            if (tab.fieldWork?.shiftId !== shift.shiftId) continue;
            // A restored tab is already seen, even if its old local cursor cache is missing.
            // Persist this before awaiting so closing it during registration cannot reopen it.
            if (!seen[tab.fieldWork.workId]) {
              // PC から回したタブは、送った値を外場が置いた値として持つ（最初の読取で同じ値を黄色にしない）
              const readings = tab.fieldWork.origin === 'PC' ? seenReadingsAfterHandover(tab.items) : {};
              seen[tab.fieldWork.workId] = { epoch: -1, seq: -1, readings, at: Date.now() };
              saveSeen(seen);
            }
            const reg = await registerPcWork(deviceKey, tab.fieldWork.workId);
            if (abort.signal.aborted) return;
            // 付帯事実が読める後端なら、誰が・いつ消したかは直後の syncLaunch が拾う（ここで先に閉じると名の無い一行になる）
            if (reg === 'gone' && !extrasUsable()) applyFieldDeletion(tab.id, Date.now(), undefined);
          }
          // 戻し・再送信の事実は読取を合流する前に読む: 内場が戻し、外場が直して送り直すまでが周の間に収まると、
          // 後で読むと「もう閉じた戻し」しか見えず、その間の変更を「変更 N か所」・黄色に数え落とす（#949 査読）
          await syncLaunch(deviceKey, shift.shiftId);
          if (abort.signal.aborted) return;
          let after: string | null = null;
          const works = [];
          for (let page = 0; page < MAX_LIST_PAGES; page++) {
            const res = await api.list(deviceKey, session, after, abort.signal);
            works.push(...res.items);
            after = res.nextToken;
            if (after === null) break;
          }
          for (const work of works) {
            const store = useSlipTabStore.getState();
            let tab = store.tabs.find((t) => t.fieldWork?.workId === work.workId);
            const known = seen[work.workId];
            if (!tab && (known || !shouldOpenTabFor(work, today) || opened >= MAX_NEW_TABS_PER_TICK)) continue;
            let preloaded: FieldSnapshot | undefined;
            if (!tab) {
              // 🔴 外場が「送信」するまで PC には標签を出さない（大王 10-12 DT3: 送信しなければまだ外場・内場には出ない・
              // 登記もしない＝外場から削除できる）。一覧には送信状態が無いので、新しい作業だけ snapshot の fieldPart で確かめる。
              // 一度でも送った作業（complete、または reopen 中で version>1）は出す。位置（epoch/seq）が前回確かめたときと同じなら読み直さない。
              const gate = submittedGate.get(work.workId);
              if (!gate || gate.epoch !== work.epoch || gate.seq !== work.seq) {
                const s = await api.snapshot(deviceKey, session, work.workId, { epoch: work.epoch, seq: work.seq }, abort.signal);
                if (abort.signal.aborted) return;
                if (s.workId !== work.workId) continue;
                const part = s.fieldState.fieldPart;
                submittedGate.set(work.workId, { epoch: work.epoch, seq: work.seq, submitted: part.status === 'complete' || part.version > 1, snap: s });
              }
              const checked = submittedGate.get(work.workId)!;
              if (!checked.submitted) continue;
              preloaded = checked.snap;
            }
            const existingTabId = tab?.id;
            const reg = await registerPcWork(deviceKey, work.workId);
            if (abort.signal.aborted) return;
            if (reg === 'gone') {
              // 外場が削除した来場: 新しい標签は開かない。既にある標签は入力を残したまま札だけ「外場で削除」に変える
              if (tab && !extrasUsable()) applyFieldDeletion(tab.id, Date.now(), undefined);
              continue;
            }
            // A tab can be closed or created while registration is pending; never resurrect a closed tab.
            const currentStore = useSlipTabStore.getState();
            tab = currentStore.tabs.find((t) => t.fieldWork?.workId === work.workId);
            if (existingTabId && !tab) continue;
            if (!tab) {
              const res = currentStore.openFieldWorkTab({
                workId: work.workId,
                shiftId: shift.shiftId,
                callNumber: work.callNumber,
                plate: work.plate,
              });
              opened++;
              if (res.created) {
                useFieldArrivalStore.getState().add({ workId: work.workId, tabId: res.tabId, plateNo: work.plate.number });
                // 同じ車番で今日もう印刷した伝票（黄帯・届いたときに 1 回だけ・待たない・大王 10-20）
                void checkSamePlateToday(res.tabId);
                // 外場が新しく入れた車牌か（「外場新建」橙標・知らせるだけ・待たない・大王 11-08）
                void checkFieldNewPlate(res.tabId);
              }
              seen[work.workId] = { epoch: -1, seq: -1, readings: {}, at: Date.now(), plate: fieldPlateOf(work.plate) };
              tab = useSlipTabStore.getState().tabs.find((t) => t.id === res.tabId);
              saveSeen(seen);
            }
            if (!tab) continue;
            const mark = seen[work.workId] ?? { epoch: -1, seq: -1, readings: {}, at: Date.now() };
            // 補改車牌: 外場が車牌を直したら、操作員が車牌に触っていないタブだけ新しい車牌へ（触っていたら上書きせず食い違い）。
            // 前に同期した車牌が無い（旧い seen）ときは今の値を基準にするだけで、さかのぼって上書きしない
            const planned = fieldPlateOf(work.plate);
            if (mark.plate === undefined) {
              seen[work.workId] = { ...mark, plate: planned };
              saveSeen(seen);
            } else if (!samePlate(mark.plate, planned)) {
              const outcome = useSlipTabStore.getState().applyFieldPlate(tab.id, mark.plate, planned, Date.now());
              // 外場の車牌が入ったときだけ読み直す（操作員が打った車牌は読まない＝「外場新建」と取り違えない）
              if (outcome === 'applied') void checkFieldNewPlate(tab.id);
              // 車番が変わったら、客を選んであるタブ・操作員が車牌に手を入れたタブにだけ橙の一行（客も PC の車番も黙って替えない・大王 11-01 ①）
              const noticeKind = fieldPlateNoticeKind(outcome, mark.plate, planned, !!tab.customerId);
              if (noticeKind) useFieldArrivalStore.getState().addPlateNotice({ workId: work.workId, from: mark.plate.number, to: planned.number, kind: noticeKind });
              // 保存中で見送ったなら seen を進めない（進めると次の周も差が無いと見て、旧車牌のまま残る）
              if (outcome !== 'skipped') {
                seen[work.workId] = { ...(seen[work.workId] ?? mark), plate: planned };
                saveSeen(seen);
              }
            }
            // 作業の位置が前回と同じなら読み直さない —— ただし、前回は商品目録がまだ無くて品名を引けなかった読取が、
            // いま引けるようになっていれば読み直す（DT3 の所見: 目録が後から届くと、位置が変わらない限り品名が空のままで、
            // 刷新しても seen に残った位置のせいで埋まらなかった）
            const nameRepairable = Object.values(mark.readings).some((r) => r.productName === '' && nameOf(r.productId) !== null);
            // 🔴 書き戻しの帳簿（版・柵・端末鍵）がまだ無いなら、位置が同じでも 1 回読む —— 再読込の直後はタブと既読の位置だけ
            //    localStorage から戻り、帳簿は空。読まずに飛ばすと、外場が次に書くまでこのタブの直しを外場へ送れない（#917 査読）
            const writeReady = hasFieldWorkContext(work.workId, deviceKey, session);
            if (work.epoch === mark.epoch && work.seq === mark.seq && !nameRepairable && writeReady) continue;
            const snap = preloaded ?? await api.snapshot(deviceKey, session, work.workId, { epoch: work.epoch, seq: work.seq }, abort.signal);
            if (abort.signal.aborted) return;
            if (snap.workId !== work.workId) continue;
            // 書き戻し（useFieldWriteBack）へ版・柵・記録済みの値を渡す —— 行へ取り込む前に（取り込んだ値を送り返さない）
            noteFieldWork(work.workId, deviceKey, session, snap);
            const pcHolds = pcHeldReadings(work.workId);
            const current = readingValuesOf(snap, nameOf);
            const patches: FieldReadingPatch[] = [];
            // 行の版（PC の直しを外場が受け付けた版と比べる）。merge しない生の snapshot の版
            let rawIndex: ReturnType<typeof fieldWriteIndexOf> | null = null;
            try { rawIndex = fieldWriteIndexOf(snap); } catch { rawIndex = null; }
            const acceptedUsed: string[] = [];
            for (const [readingId, value] of current) {
              // PC で足して外場へ送った行は、送った値を前回値にする（最初の読取で「PC が手を入れた」と数えない）。
              // PC の直しを外場が受け付けていれば、その値を前回値にする（後に直した方が勝つ・大王 11-08 卡答）
              const lineId = rawIndex?.readingLine.get(readingId);
              const base = fieldPrevOf(
                mark.readings[readingId] ?? pcPlacedReading(work.workId, readingId),
                pcAcceptedReading(work.workId, readingId),
                { epoch: rawIndex?.epoch ?? -1, lineVersion: lineId ? rawIndex?.lines.get(lineId)?.version : undefined },
                nameOf,
              );
              if (base.acc === 'wait') continue;
              if (base.acc === 'used' || base.acc === 'drop') acceptedUsed.push(readingId);
              const prev = base.prev;
              if (sameValue(prev, value)) continue;
              // この PC が入力中の行（札を立てている）も映す —— 借りが無いので外場は同じ行の別の格を直せる。手を入れていない格は外場の最新へ揃え
              // （揃えないと PC の行に古い格が残り、送るたびに外場の直しを古い値で戻す・Codex #1479 P1）、打っている格は守る（打ち続けている値を戻さない）
              patches.push({ readingId, ...value, prev, ...(pcHolds.has(readingId) ? { held: true as const } : {}) });
            }
            if (patches.length > 0) {
              // 初めて取り込む読取（タブを開いた直後）は欄を光らせない —— 光るのは「さっきから変わった」欄だけ
              // 外場のゴミは PC のゴミの単価で行にする —— 取るのはゴミの読取が変わった周だけ（後台で単価を直したら次のゴミから効く）。
              // 取れなければこの周は見送る（seen を進めず次の周で取り直す。/gomi は無ければ作るので取れないままにはならない）
              let gomiType: OffSlipChargeType | null = null;
              if (patches.some(isFieldGarbage)) {
                try {
                  gomiType = (await offSlipChargeApi.gomi()).data;
                } catch {
                  continue;
                }
                if (abort.signal.aborted) return;
              }
              const applied = useSlipTabStore.getState().applyFieldReadings(tab.id, patches, dustRateOf, Date.now(), productOf, mark.epoch !== -1, gomiType);
              // 保存中で見送ったなら seen を進めない（次の周で同じ読取を取り直す）。進めると、戻したまま強制印刷したとき
              // 取り込んでいない外場の直しまで「伝票に入った」位置として外場へ渡り、外場が数えなくなる（A #980）
              if (applied.skipped) continue;
            }
            // 外場が入力中の行（租約）。租約の取得・解放も作業の位置を進めるので、変化待ちで起きてここへ来る
            useSlipTabStore.getState().applyFieldBusy(tab.id, fieldBusyLinesOf(snap, Date.now()));
            // 外場へ戻してから外場が直した数（再送信の「変更 N か所」）と、直した欄（明細の黄色「外場が変更」）。
            // 外場が消した読取も数える（PC の行は消さない —— 消すかは操作員が決める）
            const removed = Object.keys(mark.readings).filter((id) => !current.has(id));
            const now = useSlipTabStore.getState().tabs.find((t) => t.id === tab!.id);
            if ((patches.length > 0 || removed.length > 0) && tracksReturnChanges(now)) {
              const fw = now!.fieldWork!;
              useSlipTabStore.getState().patchFieldWork(tab.id, {
                changesSinceReturn: (fw.changesSinceReturn ?? 0) + patches.length + removed.length,
                returnMarks: mergeReturnMarks(fw.returnMarks, patches, removed),
              });
            }
            for (const readingId of current.keys()) forgetPcPlaced(work.workId, readingId);
            for (const readingId of acceptedUsed) forgetPcAccepted(work.workId, readingId);
            seen[work.workId] = {
              epoch: snap.atCursor.epoch,
              seq: snap.atCursor.seq,
              readings: Object.fromEntries(current),
              at: Date.now(),
              plate: seen[work.workId]?.plate ?? planned,
            };
            saveSeen(seen);
          }
        }
      } catch (error) {
        if (abort.signal.aborted) return;
        failed = true;
        noteFieldReachFailed('poll');
        const code = statusCode(error);
        if (code === 401 || code === 403 || code === 404) shiftsAt = 0;
      } finally {
        busy = false;
        if (!abort.signal.aborted && !failed && !document.hidden) noteFieldReachOk('poll');
        if (!abort.signal.aborted) {
          // 「外場へ回す」の回す先。読めなかった周は前の値のまま（一瞬の通信失敗で釦を灰にしない）
          if (!failed && !document.hidden) useFieldHandoverStore.getState().setTarget(handoverTarget);
          setStatus(failed || unregisteredShift ? 'error' : registered ? 'ok' : shifts.length > 0 ? 'unregistered' : 'off');
          if (rerun) {
            rerun = false;
            void tick();
          } else {
            schedule();
          }
        }
      }
    };
    // 裏に回っている間は読まない（tick が早退する）ので、表に戻った瞬間に 1 回読む（次の合図まで待たせない）
    const onVisible = () => { if (!document.hidden) void tick(); };
    document.addEventListener('visibilitychange', onVisible);
    void tick();
    return () => {
      abort.abort();
      document.removeEventListener('visibilitychange', onVisible);
      document.removeEventListener('visibilitychange', onVisibleReach);
      if (timer) clearTimeout(timer);
      if (labelKick) clearTimeout(labelKick);
      unsubscribeLabels();
      stopFieldReachCount();
      useFieldHandoverStore.getState().setTarget(null);
    };
  }, [api, actor, token, role, initialized, intervalMs]);

  return { status, retry: () => retryRef.current() };
}
