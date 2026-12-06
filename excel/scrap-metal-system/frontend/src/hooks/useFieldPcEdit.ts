import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { fieldSharedWorkApi, type FieldPcEditApi } from '../api/fieldSharedWork';
import { useI18n } from '../i18n/useI18n';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { SlipTabState } from '../types';
import { samePlate } from '../utils/fieldOrderTabs';
import { fieldLaunchErrorCode, isFieldReturned } from '../utils/fieldLaunch';
import {
  FIELD_PC_EDIT_MAX, forgetPcPlaced, newPcReadingId, notePcPlaced, pcAddRowsOf, pcEditFailureOf, placedRowOf,
  plateFieldsOf, removedFieldReadingsOf, sendablePlate, type FieldPcEditAdd,
} from '../utils/fieldPcEdit';
import { fieldReadingIdOf, writeInputsOf } from '../utils/fieldWriteBack';
import { fieldWorkContextOf } from './useFieldWriteBack';

/**
 * PC で足した行・消した行・直した車番を外場へ送る（後端 /shared-work/pc-edit・大王 10-30）。Layout の FieldOrderLink に 1 つだけ。
 *
 * - 外場の行の値の直しは useFieldWriteBack（correctReading）。ここは行の増減と車番だけ。
 * - 手が止まって 1.5 秒で送る。足す行には送る前に外場の鍵（field:pc-…）を付け、外場の snapshot に現れたら普通の外場の行になる。
 * - 🔴 断られても PC の入力は消さない・止めない（宁可错也不能挡营业）。通信・外場が入力中の行は少し待って送り直す。
 *   伝票になった（印刷済み）作業は送らない —— 足した行の鍵を元へ戻すだけ（PC の伝票はそのまま）。
 * - 外場へ戻してある間は送らない（外場が量り直す）。戻しが終われば溜めた分を送る。
 * - 外場が直した車番を PC へ映したもの（applyFieldPlate）は送り返さない。
 */

const DEBOUNCE_MS = 1500;
const RETRY_MS = 4000;
const FAIL_TOAST_AFTER = 3;

type Unsent = { tabId: string; workId: string; readingId: string; from: string | undefined };

/** 送ってよい伝票か（外場の作業・削除されていない・保存中でない・戻していない・まだ印刷していない） */
function sendable(tab: SlipTabState | undefined): tab is SlipTabState & { fieldWork: NonNullable<SlipTabState['fieldWork']> } {
  return !!tab?.fieldWork && tab.fieldWork.discardedAt === undefined && !tab.saving && !isFieldReturned(tab)
    && (tab.slipStatus === 'INPUTTING' || tab.slipStatus === 'SAVED');
}

export function useFieldPcEdit(api: FieldPcEditApi | null = fieldSharedWorkApi): void {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  useEffect(() => {
    if (!api) return undefined;
    let stopped = false;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();   // tabId
    const removes = new Map<string, Set<string>>();   // tabId → 消した外場の読取
    const plateDirty = new Set<string>();   // tabId
    // 鍵を付けたが、まだ後端が受け取っていない行（`${workId}:${readingId}`）。送り直すときも同じ ID で送る
    const unsent = new Map<string, Unsent>();
    const failures = new Map<string, number>();   // tabId → 続けて断られた回数
    // 伝票になった作業（もう送らない）。鍵を戻した行がまた「足した行」に見えて送り続けるのを防ぐ
    const finalWorks = new Set<string>();
    let chain: Promise<unknown> = Promise.resolve();
    const serial = (job: () => Promise<void>) => { const run = chain.then(job, job); chain = run.catch(() => undefined); return run; };

    const schedule = (tabId: string, ms = DEBOUNCE_MS) => {
      const prev = timers.get(tabId);
      if (prev) clearTimeout(prev);
      timers.set(tabId, setTimeout(() => { timers.delete(tabId); void serial(() => run(tabId)); }, ms));
    };

    /** 足した行の鍵を元へ戻す（もう外場へは届かない作業）。PC の行の中身はそのまま */
    const giveUp = (tabId: string, workId: string) => {
      finalWorks.add(workId);
      const tab = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
      const rows: { index: number; from: string | undefined; item: SlipTabState['items'][number] }[] = [];
      for (const [key, u] of [...unsent]) {
        if (u.workId !== workId) continue;
        unsent.delete(key);
        forgetPcPlaced(workId, u.readingId);
        const index = tab?.items.findIndex((it) => fieldReadingIdOf(it) === u.readingId) ?? -1;
        if (tab && index >= 0) rows.push({ index, from: tab.items[index].clientItemKey, item: { ...tab.items[index], clientItemKey: u.from } });
      }
      if (rows.length > 0) useSlipTabStore.getState().rekeyFieldRows(tabId, rows);
      removes.delete(tabId);
      plateDirty.delete(tabId);
    };

    const run = async (tabId: string): Promise<void> => {
      if (stopped) return;
      const tab = useSlipTabStore.getState().tabs.find((x) => x.id === tabId);
      if (!sendable(tab)) return;   // 戻し・保存が終われば、タブが変わって次の周が来る
      const workId = tab.fieldWork.workId;
      if (finalWorks.has(workId)) return;
      const ctx = fieldWorkContextOf(workId);
      if (!ctx) { schedule(tabId, RETRY_MS); return; }   // まだ外場の snapshot を読んでいない（端末鍵が無い）

      const add: FieldPcEditAdd[] = [];
      // 送り直す行（前に断られた・届いたか分からない）。外場の snapshot に現れたものは届いている
      tab.items.forEach((it) => {
        const readingId = fieldReadingIdOf(it);
        if (!readingId || !unsent.has(`${workId}:${readingId}`) || add.length >= FIELD_PC_EDIT_MAX) return;
        if (ctx.index.readingLine.has(readingId)) { unsent.delete(`${workId}:${readingId}`); return; }
        const inputs = writeInputsOf(it);
        if (inputs) add.push({ readingId, ...inputs });
      });
      // 新しく足した行: 送る前に鍵を付ける（送っている間に値を直しても、同じ行として書き戻しが後で送る）
      const fresh = pcAddRowsOf(tab.items).slice(0, Math.max(0, FIELD_PC_EDIT_MAX - add.length));
      if (fresh.length > 0) {
        const rows = fresh.map((r) => {
          const readingId = newPcReadingId();
          const placed = placedRowOf(tab.items[r.index], readingId);
          return { index: r.index, from: tab.items[r.index].clientItemKey, readingId, placed, inputs: writeInputsOf(placed.item) ?? r.inputs };
        });
        const done = new Set(useSlipTabStore.getState().rekeyFieldRows(tabId, rows.map((r) => ({ index: r.index, from: r.from, item: r.placed.item }))));
        for (const r of rows) {
          if (!done.has(r.index)) continue;
          notePcPlaced(workId, r.readingId, r.placed.value);
          unsent.set(`${workId}:${r.readingId}`, { tabId, workId, readingId: r.readingId, from: r.from });
          add.push({ readingId: r.readingId, ...r.inputs });
        }
      }
      // 消した行。元に戻した（Ctrl+Z）行はいまの行に居るので消さない。
      // 届いたか分からない足した行も送る（応答だけ失われたかもしれない・後端は無い読取の削除を何もせず通す）
      const present = new Set(tab.items.map(fieldReadingIdOf).filter((x): x is string => !!x));
      const remove: string[] = [];
      for (const readingId of removes.get(tabId) ?? []) {
        if (present.has(readingId)) continue;
        const key = `${workId}:${readingId}`;
        if (unsent.has(key)) { unsent.delete(key); forgetPcPlaced(workId, readingId); }
        remove.push(readingId);
      }
      removes.delete(tabId);
      const platePlan = plateFieldsOf(tab);
      const plate = plateDirty.has(tabId) && sendablePlate(platePlan) ? platePlan : null;
      plateDirty.delete(tabId);
      if (add.length === 0 && remove.length === 0 && !plate) return;

      try {
        await api.pcEdit(ctx.deviceKey, crypto.randomUUID(), { workId, add, remove, plate });
        for (const a of add) unsent.delete(`${workId}:${a.readingId}`);
        failures.delete(tabId);
      } catch (e) {
        if (stopped) return;
        const how = pcEditFailureOf(fieldLaunchErrorCode(e));
        if (how === 'final') { giveUp(tabId, workId); return; }
        // 送れなかった分を戻す（足した行は unsent に残っている）
        const back = removes.get(tabId) ?? new Set<string>();
        for (const r of remove) back.add(r);
        if (back.size > 0) removes.set(tabId, back);
        if (plate && how !== 'plate') plateDirty.add(tabId);
        if (how === 'wait') return;   // 戻しが終わればタブが変わって送り直す
        const n = (failures.get(tabId) ?? 0) + 1;
        failures.set(tabId, n);
        if (n === FAIL_TOAST_AFTER) toast.error(tRef.current('ui.tab.fieldWriteFailed'), { id: 'field-write-failed' });
        schedule(tabId, how === 'plate' ? 0 : RETRY_MS);
      }
    };

    const unsubscribe = useSlipTabStore.subscribe((state, prev) => {
      if (state.tabs === prev.tabs) return;
      for (const tab of state.tabs) {
        if (!tab.fieldWork) continue;
        const before = prev.tabs.find((x) => x.id === tab.id);
        if (before === tab) continue;
        if (before?.fieldWork?.workId === tab.fieldWork.workId) {
          if (before.items !== tab.items) {
            const gone = removedFieldReadingsOf(before.items, tab.items);
            if (gone.length > 0) {
              const set = removes.get(tab.id) ?? new Set<string>();
              for (const id of gone) set.add(id);
              removes.set(tab.id, set);
            }
          }
          // 外場の車番を映した変化（applyFieldPlate は flashAt を進める）は送り返さない
          const fromField = tab.fieldWork.flashAt !== before.fieldWork.flashAt;
          if (!fromField && !samePlate(plateFieldsOf(before), plateFieldsOf(tab))) plateDirty.add(tab.id);
        }
        schedule(tab.id);
      }
      // 閉じたタブの待ちを捨てる
      for (const [tabId, timer] of [...timers]) {
        if (state.tabs.some((x) => x.id === tabId)) continue;
        clearTimeout(timer);
        timers.delete(tabId);
        removes.delete(tabId);
        plateDirty.delete(tabId);
        for (const [key, u] of [...unsent]) if (u.tabId === tabId) { unsent.delete(key); forgetPcPlaced(u.workId, u.readingId); }
      }
    });

    return () => {
      stopped = true;
      unsubscribe();
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, [api]);
}
