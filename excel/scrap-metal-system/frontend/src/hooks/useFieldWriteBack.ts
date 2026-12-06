import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { fieldSharedWorkApi, type FieldPresenceRequest, type FieldWriteBackApi } from '../api/fieldSharedWork';
import { useI18n } from '../i18n/useI18n';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { isFieldReturned } from '../utils/fieldLaunch';
import { notePcAccepted, pcPlacedReading } from '../utils/fieldPcEdit';
import type { FieldSnapshot } from '../utils/fieldSharedWorkSnapshot';
import {
  advancedLinesOf, fieldReadingIdOf, fieldWriteIndexOf, mergeLineState, nextClientSeq, overlayOwnCells, sameAsRecorded, staleLineRejection, writeInputsOf,
  type FieldWriteIndex, type FieldWriteInputs,
} from '../utils/fieldWriteBack';

/**
 * PC で直した外場の明細を外場へ書き戻す（双向実時間 ①-b-2・D 草稿 v5 ⑧）。Layout の FieldOrderLink に 1 つだけ。
 *
 * - PC が外場の行の欄へ入ると、その行（line）に「いま触っている」札を立てる（presence enter・25 秒ごとに renew・出たら leave）——
 *   外場の端末ではその行に「内場が入力中」と小さく出るだけで、外場の入力は止まらない（11-09 ② 同時編集・設計稿 v3 §2）。
 *   🔴 札は借り（lease）ではない: 書き込みを止めず、版・柵も動かさない。札が立たなくても（網・旧い後端）書き込みは送る。
 * - 行の値が外場の記録と違えば、手が止まって 1.2 秒で correctReading を送る（品目を選び直した等、欄の外で変わっても送る）。
 *   格の書き込みは版だけで判定される（借りも柵も要らない・後端 FieldBusinessService.cellWrite）。
 * - 🔴 版がずれて断られたら最新の snapshot を読み直し、外場の最新の値に<b>PC が直した格だけ</b>重ねて送り直す（{@link overlayOwnCells}）。
 *   3 回続けて版ずれなら止めて 1 行の toast（PC の入力は消さない・宁可错也不能挡营业）。外場がその行を進めた snapshot が届けば送り直す。
 *
 * - 🔴 外場へ戻してある間は送らない・租約を取らない（#917 査読）。戻すと外場が量り直す —— 戻す前の PC の値を後から送ると、
 *   外場の後端は受け付けてしまい（lifecycle は open のまま）、量り直した値を上書きする。判断は送るその瞬間に行う。
 *   戻す直前（手が止まる 1.2 秒の内）の入力は、戻す前に送り切る（{@link beforeFieldReturn}）—— 捨てると PC の伝票と外場の記録が
 *   食い違ったまま外場が量り直すことになる。戻した後に残っていた送り残し・断られた値は捨てる（外場の量り直しが正）。
 *
 * 外場の値を PC へ映す側（useFieldOrderTabs）とは、ここの帳簿（作業ごとの端末鍵・版・柵・記録済みの値）を共有する。
 */

type WorkCtx = { deviceKey: string; session: string; index: FieldWriteIndex };
const works = new Map<string, WorkCtx>();
/** PC が租約を持っている行の読取（作業ごと）。その読取の外場の答え（自分の書き込みの戻り）で PC の行を書き換えない */
const pcHeld = new Map<string, Set<string>>();
/** snapshot を取り込んだ合図（版が外から進んだ行つき）。断られた値を送り直すきっかけ */
type WorkListener = (workId: string, advanced: ReadonlySet<string>) => void;
const listeners = new Set<WorkListener>();

/** useFieldOrderTabs が snapshot を読むたびに呼ぶ（PC の行へ取り込む<b>前に</b> —— 取り込んだ値を送り返さないため） */
export function noteFieldWork(workId: string, deviceKey: string, session: string, snap: FieldSnapshot): void {
  let index: FieldWriteIndex;
  try { index = fieldWriteIndexOf(snap); } catch { return; }
  const prev = works.get(workId);
  const advanced = advancedLinesOf(prev?.index, index);
  if (prev && prev.index.epoch === index.epoch) {
    for (const [id, l] of index.lines) index.lines.set(id, mergeLineState(prev.index.lines.get(id), l));
  }
  works.set(workId, { deviceKey, session, index });
  if (advanced.size > 0) for (const l of listeners) l(workId, advanced);
}

/**
 * この作業の書き戻しの帳簿が（同じ端末鍵・会話で）もうあるか。再読込の直後はタブと既読の位置は localStorage から戻るが、
 * 帳簿はモジュールの中なので空 —— 位置が同じでも snapshot を 1 回読んで作らないと、外場の行を直しても租約が取れない
 */
export function hasFieldWorkContext(workId: string, deviceKey: string, session: string): boolean {
  const ctx = works.get(workId);
  return !!ctx && ctx.deviceKey === deviceKey && ctx.session === session;
}

/** この作業の帳簿（端末鍵・読取と行）。PC で足した行を送る側（useFieldPcEdit）が使う。まだ snapshot を読んでいなければ undefined */
export function fieldWorkContextOf(workId: string): { deviceKey: string; index: FieldWriteIndex } | undefined {
  return works.get(workId);
}

export function pcHeldReadings(workId: string): ReadonlySet<string> {
  return pcHeld.get(workId) ?? EMPTY;
}
const EMPTY: ReadonlySet<string> = new Set();

/** 「↩ 外場へ戻す」の答えを待っている伝票。その間に手が止まった値は送らずに待つ（戻せなかったら送る） */
const returning = new Set<string>();
/** 開いている書き戻しの、その伝票の送り残しを今すぐ送って待つ口（Layout に 1 つだけ） */
let flushTab: ((tabId: string) => Promise<void>) | null = null;
const FLUSH_BEFORE_RETURN_MS = 3000;

/**
 * 「↩ 外場へ戻す」を送る直前に呼ぶ: 送り残しを送り切ってから（最長 3 秒・届かなくても戻すは止めない）、戻すの答えまで送るのを止める。
 * 返した関数を戻すの答え（成否どちらでも）の後に呼ぶ
 */
export async function beforeFieldReturn(tabId: string): Promise<() => void> {
  if (flushTab) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([flushTab(tabId), new Promise<void>((r) => { timer = setTimeout(r, FLUSH_BEFORE_RETURN_MS); })]);
    if (timer) clearTimeout(timer);
  }
  returning.add(tabId);
  return () => { returning.delete(tabId); };
}

/** 送ってよいか: 戻してある（捨てる）／戻すの答え待ち（待つ）／null＝送る */
function blockOf(tabId: string): 'returned' | 'returning' | null {
  if (isFieldReturned(useSlipTabStore.getState().tabs.find((x) => x.id === tabId))) return 'returned';
  return returning.has(tabId) ? 'returning' : null;
}

/** 試験用 */
export function resetFieldWriteBack(): void { works.clear(); pcHeld.clear(); returning.clear(); }

const DEBOUNCE_MS = 1200;
/** 札の延長の間合い（後端の札の寿命は 60 秒・外場端末と同じ 25 秒） */
const RENEW_MS = 25_000;
/** 版ずれで送り直す上限（外場端末と同じ 3 回・設計稿 v3 §1） */
const MAX_CONFLICT_SENDS = 3;

type Held = { tabId: string; workId: string; lineId: string; renew: ReturnType<typeof setInterval> | null };

export function useFieldWriteBack(api: FieldWriteBackApi | null = fieldSharedWorkApi): void {
  const { t } = useI18n();
  // 言語が変わっても租約を放し直さない（効果は api だけで作り直す）
  const tRef = useRef(t);
  tRef.current = t;
  useEffect(() => {
    if (!api) return undefined;
    let stopped = false;
    const held = new Map<string, Held>();   // `${workId}:${lineId}`
    const timers = new Map<string, ReturnType<typeof setTimeout>>();   // `${tabId}:${readingId}`
    const sent = new Map<string, string>();   // 最後に送った（または断られた）値。同じ値を何度も送らない
    // 断られた値（sent と同じ鍵）。外場がその行を進めた snapshot が届いたら覚えを消して送り直す（同じ版のままなら繰り返さない）
    const failed = new Map<string, { tabId: string; workId: string; readingId: string }>();
    const abort = new AbortController();
    const catalog = new Map<string, { unitCode: string; masterRevision: string }>();
    let chain: Promise<unknown> = Promise.resolve();
    const serial = <T,>(job: () => Promise<T>) => { const run = chain.then(job, job); chain = run.catch(() => undefined); return run; };
    const fail = () => toast.error(tRef.current('ui.tab.fieldWriteFailed'), { id: 'field-write-failed' });

    const lineKey = (workId: string, lineId: string) => `${workId}:${lineId}`;
    const readingsOn = (ctx: WorkCtx, lineId: string) =>
      [...ctx.index.readingLine].filter(([, l]) => l === lineId).map(([r]) => r);

    /** 札を立てる・延ばす・下ろす。答えは使わず、失敗しても止めない（札は寿命 60 秒で消える） */
    const presenceCall = async (workId: string, lineId: string, action: FieldPresenceRequest['action']): Promise<void> => {
      const ctx = works.get(workId);
      if (!ctx) return;
      try { await api.presence({ deviceKey: ctx.deviceKey, workId, lineId, action }); } catch { /* 寿命で消える・次の renew で立つ */ }
    };

    /**
     * 版・柵がずれて断られたとき、最新の snapshot を読み直して版・柵・外場の値を帳簿へ取り込む。
     * 読めなくても止めない（次の周の snapshot を待つだけ）
     */
    const refresh = async (workId: string) => {
      const ctx = works.get(workId);
      if (!ctx) return;
      try {
        const snap = await api.snapshot(ctx.deviceKey, ctx.session, workId, null, abort.signal);
        if (!stopped && snap.workId === workId) noteFieldWork(workId, ctx.deviceKey, ctx.session, snap);
      } catch { /* 次の周の snapshot で追いつく */ }
    };

    const markHeld = (workId: string, lineId: string, on: boolean) => {
      const ctx = works.get(workId);
      if (!ctx) return;
      const set = pcHeld.get(workId) ?? new Set<string>();
      for (const r of readingsOn(ctx, lineId)) { if (on) set.add(r); else set.delete(r); }
      if (set.size > 0) pcHeld.set(workId, set); else pcHeld.delete(workId);
    };

    /** 行に札を立てる（立っていれば何もしない）。戻してある伝票では立てない（外場が量り直すのに「内場が入力中」を出さない） */
    const enterLine = (tabId: string, workId: string, lineId: string) => {
      const key = lineKey(workId, lineId);
      if (held.has(key) || blockOf(tabId) || stopped) return;
      const h: Held = { tabId, workId, lineId, renew: null };
      h.renew = setInterval(() => { void presenceCall(workId, lineId, 'renew'); }, RENEW_MS);
      held.set(key, h);
      markHeld(workId, lineId, true);
      void presenceCall(workId, lineId, 'enter');
    };

    const leaveLine = (workId: string, lineId: string) => {
      const key = lineKey(workId, lineId);
      const h = held.get(key);
      if (!h) return;
      held.delete(key);
      if (h.renew) clearInterval(h.renew);
      markHeld(workId, lineId, false);
      void presenceCall(workId, lineId, 'leave');
    };

    const unitOf = async (productId: string, fresh: boolean) => {
      const hit = catalog.get(productId);
      if (hit && !fresh) return hit;
      const got = await api.catalogItem(productId);
      catalog.set(productId, got);
      return got;
    };

    /**
     * 1 読取を送る。送れたら true。版がずれて断られたら最新の snapshot を読み直し、外場の最新に PC が直した格だけ重ねて送り直す
     * （同じ古い版を送り直しても必ず断られる）。3 回続けて版ずれ・それ以外で断られたら false
     */
    const write = async (tabId: string, workId: string, readingId: string, mine: FieldWriteInputs): Promise<boolean | 'returned' | 'returning'> => {
      // PC が直した格を決める基準＝直す前に知っていた外場の値。送る値は<b>いまの行</b>から取り直す —— 待っている間に外場の直しが
      // 行へ入っていれば、基準（記録）と行の両方がその後の値になる（古い行の値を「PC が直した格」と取り違えない・Codex #1479 P1）
      const base = works.get(workId)?.index.recorded.get(readingId);
      const row = useSlipTabStore.getState().tabs.find((x) => x.id === tabId)?.items.find((it) => fieldReadingIdOf(it) === readingId);
      mine = (row && writeInputsOf(row)) ?? mine;
      if (sameAsRecorded(mine, base)) return true;
      let inputs = mine;
      for (let attempt = 0; attempt < MAX_CONFLICT_SENDS; attempt++) {
        const blocked = blockOf(tabId);
        if (blocked) return blocked;
        const ctx = works.get(workId);
        const lineId = ctx?.index.readingLine.get(readingId);
        if (!ctx || !lineId || !ctx.index.open) return false;
        if (attempt > 0) {
          const latest = ctx.index.recorded.get(readingId);
          inputs = overlayOwnCells(mine, base, latest);
          // 読み直した外場の値が既に送る値と同じなら、送るものは無い
          if (sameAsRecorded(inputs, latest)) return true;
        }
        const line = ctx.index.lines.get(lineId)!;
        let unit;
        try { unit = await unitOf(inputs.itemId, attempt > 0); } catch { return false; }
        // 目録を待つ間に戻したかもしれない —— 送るその瞬間にもう一度見る
        const late = blockOf(tabId);
        if (late) return late;
        let reply;
        try {
          reply = await api.correctReading({
            deviceKey: ctx.deviceKey, clientSessionKey: ctx.session, requestId: crypto.randomUUID(), workId, epoch: ctx.index.epoch,
            clientSeq: nextClientSeq(), lineId, readingId, expectedVersion: line.version, fence: line.fence,
            inputs: { itemId: inputs.itemId, unitCode: unit.unitCode, weight: inputs.weight, deductionWeight: inputs.deductionWeight, tareWeight: inputs.tareWeight, dustRate: inputs.dustRate },
            masterRevision: unit.masterRevision, pendingContext: line.pendingContext,
          });
        } catch { return false; }
        const r = reply?.result;
        if (r?.outcome === 'accepted') {
          for (const a of r.affectedLines ?? []) {
            ctx.index.lines.set(a.lineId, mergeLineState(ctx.index.lines.get(a.lineId), { version: a.lineVersion, fence: a.fence }));
          }
          ctx.index.recorded.set(readingId, { ...inputs, unitCode: unit.unitCode });
          // 外場と「この値で揃った」記録 —— 開単タブへの取り込みが前回値に使う（PC の直しを読む前に外場が直しても、後の直しとして入る）。
          // 重ねて送った外場の格（mine と違う格）はまだ PC の行に無いので記録しない（Codex #1569 P1）
          const v = r.affectedLines?.find((x) => x.lineId === lineId)?.lineVersion;
          if (v !== undefined) notePcAccepted(workId, readingId, ctx.index.epoch, v, inputs, mine);
          return true;
        }
        // 版・柵・世代のずれだけ読み直して重ね直す。それ以外（行が消えた・作業が閉じた等）は読み直しても変わらない
        if (!staleLineRejection(r?.reasonCode)) return false;
        await refresh(workId);
      }
      return false;
    };

    const focusedLine = (): { tabId: string; workId: string; lineId: string } | null => {
      const el = document.activeElement as HTMLElement | null;
      const idxRaw = el?.getAttribute?.('data-entry-row');
      if (idxRaw == null) return null;
      const s = useSlipTabStore.getState();
      const tab = s.tabs.find((x) => x.id === s.activeTabId);
      const readingId = fieldReadingIdOf(tab?.items[Number(idxRaw)]);
      if (!tab?.fieldWork || !readingId) return null;
      const lineId = works.get(tab.fieldWork.workId)?.index.readingLine.get(readingId);
      return lineId ? { tabId: tab.id, workId: tab.fieldWork.workId, lineId } : null;
    };

    /** 送り残し（待っている書き込み）が無くなったら、欄に居ない行の租約を放す */
    const releaseIdle = () => {
      const here = focusedLine();
      for (const h of [...held.values()]) {
        const mine = here && here.workId === h.workId && here.lineId === h.lineId;
        const pending = [...timers.keys()].some((k) => k.startsWith(`${h.tabId}:`));
        // 戻した伝票の行は、欄に居ても放す（外場が量り直すのに「内場が入力中」で塞がない）
        if (blockOf(h.tabId) === 'returned' || (!mine && !pending)) leaveLine(h.workId, h.lineId);
      }
    };

    const flush = (tabId: string, readingId: string) => {
      timers.delete(`${tabId}:${readingId}`);
      const s = useSlipTabStore.getState();
      const tab = s.tabs.find((x) => x.id === tabId);
      const item = tab?.items.find((it) => fieldReadingIdOf(it) === readingId);
      const workId = tab?.fieldWork?.workId;
      if (!tab || !item || !workId || tab.saving || tab.fieldWork?.discardedAt !== undefined) { releaseIdle(); return; }
      const sentKey = `${workId}:${readingId}`;
      const blocked = blockOf(tabId);
      if (blocked === 'returning') { queue(tabId, readingId); return; }   // 戻すの答えを待つ（戻せなかったら送る）
      if (blocked === 'returned') { sent.delete(sentKey); failed.delete(sentKey); releaseIdle(); return; }
      const inputs = writeInputsOf(item);
      const ctx = works.get(workId);
      // PC で足した行で、外場の snapshot にまだ現れていない（useFieldPcEdit が送った・送っている）: 現れるまで待つ。
      // 現れたら外場の記録と比べ、送った後に直した分だけ送る
      if (inputs && ctx && !ctx.index.readingLine.has(readingId) && pcPlacedReading(workId, readingId)) { queue(tabId, readingId); return; }
      if (!inputs || !ctx || sameAsRecorded(inputs, ctx.index.recorded.get(readingId))) { releaseIdle(); return; }
      const sig = JSON.stringify(inputs);
      if (sent.get(sentKey) === sig) { releaseIdle(); return; }
      sent.set(sentKey, sig);
      failed.delete(sentKey);
      return serial(() => write(tabId, workId, readingId, inputs)).then((ok) => {
        if (ok === 'returning' || ok === 'returned') {
          // 送る瞬間に戻していた: 送っていない。答え待ちなら待ち直す、戻してあれば捨てる（外場の量り直しが正）
          sent.delete(sentKey);
          failed.delete(sentKey);
          if (ok === 'returning' && !stopped) queue(tabId, readingId);
          if (!stopped) releaseIdle();
          return;
        }
        // 送れた値は覚えない（外場が後で別の値へ変えたら、同じ値へ戻す書き込みも送る）。断られた値だけ覚えて、
        // 同じ版のままなら繰り返さない —— 外場が行を進めたら onWork が覚えを消して送り直す
        if (ok) sent.delete(sentKey);
        else if (sent.get(sentKey) === sig) failed.set(sentKey, { tabId, workId, readingId });
        if (!ok && !stopped) fail();
        if (!stopped) releaseIdle();
      });
    };

    /** その伝票の送り残しを今すぐ送り、送り終えるまで待つ（{@link beforeFieldReturn}） */
    const flushNow = async (tabId: string) => {
      const jobs: Promise<unknown>[] = [];
      for (const [key, timer] of [...timers]) {
        if (!key.startsWith(`${tabId}:`)) continue;
        clearTimeout(timer);
        const job = flush(tabId, key.slice(tabId.length + 1));
        if (job) jobs.push(job);
      }
      await Promise.all(jobs);
    };
    flushTab = flushNow;

    const queue = (tabId: string, readingId: string) => {
      const key = `${tabId}:${readingId}`;
      const prevTimer = timers.get(key);
      if (prevTimer) clearTimeout(prevTimer);
      timers.set(key, setTimeout(() => flush(tabId, readingId), DEBOUNCE_MS));
    };

    /** snapshot が届き、断られた値の行を外場が進めていたら（新しい版・柵が分かった）、同じ PC の値をもう一度送る */
    const onWork: WorkListener = (workId, advanced) => {
      if (stopped) return;
      const ctx = works.get(workId);
      for (const [key, f] of [...failed]) {
        if (f.workId !== workId) continue;
        const lineId = ctx?.index.readingLine.get(f.readingId);
        if (!lineId || !advanced.has(lineId)) continue;
        failed.delete(key);
        sent.delete(key);
        // 戻した伝票の断られた値は送り直さない（外場の量り直しで行が進んだのに、戻す前の値で上書きしてしまう）
        if (blockOf(f.tabId) === 'returned') continue;
        queue(f.tabId, f.readingId);
      }
    };
    listeners.add(onWork);

    /** 外場の行の値が変わったら、手が止まるのを待って送る */
    const unsubscribe = useSlipTabStore.subscribe((state, prev) => {
      if (state.tabs === prev.tabs) return;
      let newlyReturned = false;
      for (const tab of state.tabs) {
        if (!tab.fieldWork) continue;
        const before = prev.tabs.find((x) => x.id === tab.id);
        if (isFieldReturned(tab) && !isFieldReturned(before)) {
          // 戻した瞬間: 送り残し・断られた値を捨て、租約を放す
          newlyReturned = true;
          for (const [key, timer] of [...timers]) if (key.startsWith(`${tab.id}:`)) { clearTimeout(timer); timers.delete(key); }
          for (const [key, f] of [...failed]) if (f.tabId === tab.id) { failed.delete(key); sent.delete(key); }
        }
        if (before?.items === tab.items) continue;
        for (const item of tab.items) {
          const readingId = fieldReadingIdOf(item);
          if (!readingId) continue;
          const old = before?.items.find((x) => x.clientItemKey === item.clientItemKey);
          if (old && old.productId === item.productId && old.grossWeight === item.grossWeight && old.emptyWeight === item.emptyWeight
            && old.dustRate === item.dustRate && old.weightDeduction === item.weightDeduction) continue;
          queue(tab.id, readingId);
        }
      }
      if (newlyReturned) releaseIdle();
    });

    /** 外場の行の欄へ入ったら札を立てる（外場の端末に「内場が入力中」を出す）。出たら下ろす */
    const onFocusIn = () => {
      const here = focusedLine();
      if (here && works.get(here.workId)?.index.open) enterLine(here.tabId, here.workId, here.lineId);
      releaseIdle();
    };
    const onFocusOut = () => { setTimeout(() => { if (!stopped) releaseIdle(); }, 0); };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      stopped = true;
      if (flushTab === flushNow) flushTab = null;
      abort.abort();
      listeners.delete(onWork);
      unsubscribe();
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      for (const timer of timers.values()) clearTimeout(timer);
      for (const h of held.values()) {
        if (h.renew) clearInterval(h.renew);
        markHeld(h.workId, h.lineId, false);
        void presenceCall(h.workId, h.lineId, 'leave');
      }
      held.clear();
    };
  }, [api]);
}
