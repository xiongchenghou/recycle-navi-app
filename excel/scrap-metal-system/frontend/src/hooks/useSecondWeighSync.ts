import { useEffect, useRef } from 'react';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { usePendingWeighStore } from '../stores/usePendingWeighStore';
import { isMovedAway, isWaitMissing } from '../utils/secondWeigh';
import { backupTabToServer, checkWaitTab, needsAutoBackup, resumeOwnWait } from '../utils/slipDraftSave';
import type { SlipTabState } from '../types';

/** 全員の待ちを取り直す間隔 */
const POLL_MS = 30_000;
/** 最後の入力からこれだけ静かになったら控えを取る（打っている最中に毎打鍵で送らない） */
const BACKUP_DEBOUNCE_MS = 3_000;

/** 控えを取り直すべき変化か（サーバーの id・版・保存時刻だけが変わったときは取らない） */
export function backupSignature(t: SlipTabState): string {
  return JSON.stringify([
    t.items, t.plateNo, t.customerId, t.customerName, t.remarks, t.slipType, t.paymentMethod,
    t.pendingPlateRegion, t.pendingPlateClass, t.pendingPlateKana, t.weighRound,
  ]);
}

/**
 * 開単頁の「⏸ 第2回待ち」の裏方（V179・大王 2026-10-24）。
 * ① 全員の待ちを 30 秒ごと＋画面に戻ったときに取り直す
 * ② 入力のある行が 1 行あるタブは、静かになって 3 秒で黙って控えを取る（誤って閉じても一覧から戻る）
 * ③ 別の PC が続けて入れたタブは読み取り専用の印を付ける。一覧から行が消えた待ちのタブはサーバーへ問い合わせ、
 *    伝票になった（行が無い）なら読み取り専用・取りやめなら紐付けを外す（A 審査 #1088 ②）
 * ④ 待ちのタブを同じタブで打ち始めたら「続けて入れる」にする（数から外す）
 */
export function useSecondWeighSync(): void {
  const tabs = useSlipTabStore(s => s.tabs);
  const rows = usePendingWeighStore(s => s.rows);
  const loaded = usePendingWeighStore(s => s.loaded);
  const refresh = usePendingWeighStore(s => s.refresh);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const sent = useRef(new Map<string, string>());
  const resuming = useRef(new Set<string>());
  /** 一覧から消えた待ちを問い合わせた先 —— 同じ一覧に対しては 1 タブ 1 回だけ（打鍵ごとに問い合わせない） */
  const checked = useRef(new Map<string, readonly unknown[]>());

  // ①
  useEffect(() => {
    void refresh();
    // 取り直した一覧が前と同じなら store は参照を保つ（開単頁を静置で描き直さない）ので ③ の effect は走らない。
    // 以前は毎回新しい一覧＝30 秒ごとに問い合わせ直していた —— 落ちた問い合わせの再試行をここで保つ
    // （一覧が変わったときは ③ が問い合わせるので、ここは「同じ一覧のまま」のタブだけ）
    const recheckSameList = () => {
      const { rows: now, loaded: ready } = usePendingWeighStore.getState();
      if (!ready) return;
      for (const t of useSlipTabStore.getState().tabs) {
        if (checked.current.get(t.id) !== now || !isWaitMissing(t, now)) continue;
        void checkWaitTab(t.id);
      }
    };
    // 前の取り直しが答え待ち（夜中に鍵が切れて入り直し待ち等）なら積まない —— 朝に後ろの問い合わせが一斉に走る（UX-029）
    let polling = false;
    const id = setInterval(() => {
      if (polling) return;
      polling = true;
      void refresh().then(recheckSameList).finally(() => { polling = false; });
    }, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  // ②
  useEffect(() => {
    const live = new Set(tabs.map(t => t.id));
    for (const [id, timer] of timers.current) {
      if (!live.has(id)) { clearTimeout(timer); timers.current.delete(id); sent.current.delete(id); }
    }
    for (const t of tabs) {
      if (!needsAutoBackup(t)) continue;
      const sig = backupSignature(t);
      if (sent.current.get(t.id) === sig) continue;
      const prev = timers.current.get(t.id);
      if (prev) clearTimeout(prev);
      timers.current.set(t.id, setTimeout(() => {
        timers.current.delete(t.id);
        sent.current.set(t.id, sig);
        void backupTabToServer(t.id);
      }, BACKUP_DEBOUNCE_MS));
    }
  }, [tabs]);
  useEffect(() => () => { for (const timer of timers.current.values()) clearTimeout(timer); }, []);

  // ③
  useEffect(() => {
    for (const t of tabs) {
      const row = isMovedAway(t, rows);
      if (!row) continue;
      useSlipTabStore.getState().updateTabFields(t.id, {
        draftMoved: { holderName: row.holderName ?? row.resumedByName ?? null }, pendingWait: undefined, isDirty: t.isDirty,
      });
    }
    if (!loaded) return;
    for (const t of tabs) {
      if (!isWaitMissing(t, rows) || checked.current.get(t.id) === rows) continue;
      checked.current.set(t.id, rows);
      void checkWaitTab(t.id);
    }
  }, [tabs, rows, loaded]);

  // ④
  useEffect(() => {
    for (const t of tabs) {
      if (!t.pendingWait || !t.isDirty || resuming.current.has(t.id)) continue;
      resuming.current.add(t.id);
      void resumeOwnWait(t.id).finally(() => resuming.current.delete(t.id));
    }
  }, [tabs]);
}
