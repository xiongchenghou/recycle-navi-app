import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CashDailyApi } from '../api/cashDaily';
import { cashDailyErrorBody, cashDailyErrorCode } from '../api/cashDaily';
import type {
  CancelledReplenishRow, CashClosed, CashDaySummary, CashReconcile, CashSpentRow, LedgerChange, ReplenishKind, ReplenishRow, ReplenishToday, SettlementDraft,
} from '../types/cashDaily';
import {
  computeCashDaily, countsToDenoms, countsTotal, denomsToCounts, emptyCounts, signedCounts, type CashCounts, type CashDailyFigures,
} from '../utils/cashDaily';
import { latestChangeTime } from '../utils/replenishGrid';
import { calcBarFigures, carryOverOpening, cashLoadFailure, openingFollowUp, countedForView, isWriteRetired, stampStep } from '../utils/cashDailyPage';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';
export type SettleResult =
  | { kind: 'ok' | 'notes-required' | 'notes-too-long' | 'failed' }
  | { kind: 'expected-changed'; expected: number | null };

/** warning: サーバが成功と一緒に返した注意（例: 取引先未登録の月結・振込を補記しても買掛金は作られない）。画面は必ず見せる */
export type LedgerActionResult = { kind: 'ok' | 'failed'; warning?: string | null };
/**
 * ② の書き込みの結果。negative＝その日の累計が負になる面額がある・gone＝既に取り消されている・
 * stale＝別の画面が先に直していた（格子は最新の数に置き換え済み。at はその更新の時刻）
 */
export type TopActionResult = { kind: 'ok' | 'negative' | 'gone' | 'failed' } | { kind: 'stale'; at: string | null };

export interface DayNotice { id: number; kind: 'info' | 'warn' | 'error'; textKey: string; vars?: Record<string, string | number> }

export interface DraftConflict { updatedBy: string; updatedAt: string; payload: Record<string, unknown> }

const DEFAULT_DEBOUNCE_MS = 800;

function newKey(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/[x]/g, () => Math.floor(Math.random() * 16).toString(16));
}

function draftCounts(payload: Record<string, unknown> | undefined): CashCounts | null {
  const raw = payload?.counted;
  if (!Array.isArray(raw)) return null;
  const out = emptyCounts();
  raw.slice(0, out.length).forEach((v, i) => { out[i] = Number.isFinite(v) && v > 0 ? Math.floor(v) : 0; });
  return out;
}

/**
 * 現金日結（新）の 1 日分の状態と読み書き（契約 v1.1）。画面は CashDailyApi だけを知る＝本物／モックの差し替えは呼び出し側。
 *
 * 書き込みの分け方（1.4 と合意）:
 *  ① 初期資金 … 一つ変えるたび 800ms 後に PUT /cash/opening（正式データ・草稿ではない）
 *  ② 補充    … 「＋ 補充する」ごとに POST /cash/replenish（入れた枚数 add・idempotencyKey）＝ 1 行。1 行の訂正・取消は理由必須（v3）。
 *              サーバの値が正で、応答で置き換える
 *  🔴 v3（大王 2026-10-16）: 決算後も ①② は直せる。差額は今の数字で計算し直し、画面は「決算後に修正あり」で知らせる
 *  ④ 数えた枚数＋備考 … 草稿（PUT /cash/settlement-draft・baseUpdatedAt）。決算で POST /cash/count、成功で草稿は消える
 *  ③ ＋ 突合 … 読み取りだけ
 * 🔴 式（本来あるはずの額・差額）は utils/cashDaily.computeCashDaily の 1 本。サーバが決算時に権威的に再計算し、
 * 画面が見ていた値と違えば EXPECTED_CHANGED で返してくる。
 */
export function useCashDailyDay(api: CashDailyApi, date: string, options: { debounceMs?: number } = {}) {
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  // 'blocked' ＝ 409（盲点検の実施中で金額を見せられない）。失敗ではないので再読込の釦ではなく警告を出す
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'blocked'>('loading');
  const [summary, setSummary] = useState<CashDaySummary | null>(null);
  const [init, setInit] = useState<CashCounts>(emptyCounts());
  const [initLegacy, setInitLegacy] = useState<number | null>(null);
  const [initStatus, setInitStatus] = useState<SaveStatus>('idle');
  // ① に前回の結算の残りを写した（まだ保存していない）。その結算の日。手で直して保存したら null
  const [initCarriedFrom, setInitCarriedFrom] = useState<string | null>(null);
  const [top, setTop] = useState<CashCounts>(emptyCounts());
  const [topRows, setTopRows] = useState<ReplenishRow[]>([]);
  const [topCancelled, setTopCancelled] = useState<CancelledReplenishRow[]>([]);
  const [topBusy, setTopBusy] = useState(false);
  /** ② の応答そのもの（草稿 v3: 入れた／取り出した・マイナスの面額・② の変更）。格子・記録・変更はここから読む */
  const [topToday, setTopToday] = useState<ReplenishToday | null>(null);
  /** ② の応答を画面へ: 🔴 累計は符号つき（取り出しが多ければ負。denomsToCounts は負を 0 にするので使わない） */
  const takeTop = useCallback((rep: ReplenishToday) => {
    topVersion.current = rep.version;
    setTop(signedCounts(rep.totals)); setTopRows(rep.rows); setTopCancelled(rep.cancelled ?? []); setTopToday(rep);
  }, []);
  const [counted, setCounted] = useState<CashCounts>(emptyCounts());
  const [notes, setNotes] = useState('');
  const [draftStatus, setDraftStatus] = useState<SaveStatus>('idle');
  const [draftSavedAt, setDraftSavedAt] = useState<Date | null>(null);
  const [draftConflict, setDraftConflict] = useState<DraftConflict | null>(null);
  const [spentRows, setSpentRows] = useState<CashSpentRow[]>([]);
  // ③ の明細だけ読めなかった（式は summary.purchaseSpent で動くので画面全体は止めない・旧日結 ⑨）
  const [spentError, setSpentError] = useState(false);
  // 前日までの未決算（頁上の横幅）。🔴 最高指示 111 ④: 開いたときの 1 日分の読み込みでだけ決める。
  // 出納帳の操作の後の summary 引き直しで出たり消えたりすると下の磁貼・表が上下に跳ねるので、日を替える／再読込まで固定する
  const [prevUnsettled, setPrevUnsettled] = useState<NonNullable<CashDaySummary['prevUnsettled']> | null>(null);
  // 410: 旧来の現金記録の書き込みが退役した。以後この画面の入力を全部止める（旧日結 ⑭）
  const [writeRetired, setWriteRetired] = useState(false);
  // 決算済みの日の ④ を入れ直している（保存された枚数を手元へ写した・もう一度決算して初めて記録が変わる）
  const [reentering, setReentering] = useState(false);
  const [spentTotal, setSpentTotal] = useState(0);
  const [spentStampTotal, setSpentStampTotal] = useState(0);
  const [reconcile, setReconcile] = useState<CashReconcile | null>(null);
  const [closed, setClosed] = useState<CashClosed | null>(null);
  const [notices, setNotices] = useState<DayNotice[]>([]);
  // v3 ④ STEP 1 の送信中（二度押しで 2 回送らない）
  const [stampBusy, setStampBusy] = useState(false);

  const topVersion = useRef(0);
  const draftUpdatedAt = useRef<string | null>(null);
  const noticeSeq = useRef(0);
  // 「どの日の入力が未保存か」（日付で持つ。真偽で持つと、日を替えた直後に新しい日の読み込みが終わる前の
  // 保存 effect が「未保存あり」と見て、前の日の値を新しい日へ書いてしまう・A #867 P1）
  const initDirty = useRef<string | null>(null);
  const draftDirty = useRef<string | null>(null);
  // 待っている保存（800ms の間に画面を離れても落とさないため、離れる時にすぐ送る）
  const pendingInit = useRef<{ timer: ReturnType<typeof setTimeout>; run: () => void } | null>(null);
  // 送信中の ① 保存（決算はこれの結果を待ってから送る）。true＝保存できた
  const initInFlight = useRef<Promise<boolean> | null>(null);
  const pendingDraft = useRef<{ timer: ReturnType<typeof setTimeout>; run: () => void } | null>(null);
  const dayRef = useRef(date);
  dayRef.current = date;
  const closedRef = useRef<CashClosed | null>(null);

  const notify = useCallback((kind: DayNotice['kind'], textKey: string, vars?: DayNotice['vars']) => {
    setNotices(prev => [...prev.slice(-2), { id: ++noticeSeq.current, kind, textKey, vars }]);
  }, []);
  const dismissNotice = useCallback((id: number) => setNotices(prev => prev.filter(n => n.id !== id)), []);
  /** 書き込みの失敗が 410 なら退役として扱う（true を返したら呼び出し側は他の通知を出さない） */
  const retireIfGone = useCallback((e: unknown): boolean => {
    if (!isWriteRetired(e)) return false;
    setWriteRetired(true);
    return true;
  }, []);

  const applySummary = useCallback((s: CashDaySummary) => {
    setSummary(s);
    setClosed(s.closed ?? null);
    closedRef.current = s.closed ?? null;
    const hasCounts = s.opening.hasDenominations && s.opening.denominations;
    const carry = carryOverOpening(s);
    setInit(carry ? carry.counts : denomsToCounts(hasCounts ? s.opening.denominations : undefined));
    setInitCarriedFrom(carry ? carry.fromDate : null);
    setInitLegacy(s.opening.source === 'MANUAL' && !s.opening.hasDenominations ? s.opening.amount : null);
  }, []);

  const load = useCallback(async () => {
    const day = date;
    setPhase('loading');
    try {
      const [sum, rep, draft, spent] = await Promise.all([
        api.getDaySummary(day), api.getReplenishToday(day), api.getDraft(day), api.getSpentRows(day).catch(() => null),
      ]);
      const rec = await api.getReconcile(day).catch(() => null);   // 突合は 2b の接口。無くても日結そのものは動く
      if (dayRef.current !== day) return;                           // 日が替わった後に届いた応答は捨てる
      applySummary(sum);
      setPrevUnsettled(sum.prevUnsettled ?? null);
      takeTop(rep);
      applyDraft(draft);
      setReentering(false);
      setSpentError(spent === null);
      setSpentRows(spent?.rows ?? []);
      setSpentTotal(spent?.total ?? 0);
      setSpentStampTotal(spent?.stampDeductionTotal ?? 0);
      setReconcile(rec);
      setPhase('ready');
    } catch (e) {
      if (dayRef.current === day) setPhase(cashLoadFailure(e) === 'read-blocked' ? 'blocked' : 'error');
    }
  }, [api, date, applySummary, takeTop]);

  /** 突合・③・summary だけ引き直す（画面全体を「読み込み中」に戻さない。初期資金などの入力中の値は触らない） */
  const refreshLedger = useCallback(async () => {
    const day = date;
    const [rec, spent, sum] = await Promise.all([
      api.getReconcile(day).catch(() => null), api.getSpentRows(day).catch(() => null), api.getDaySummary(day),
    ]);
    if (dayRef.current !== day) return;
    setReconcile(rec);
    setSpentError(spent === null);
    if (spent) {
      setSpentRows(spent.rows);
      setSpentTotal(spent.total);
      setSpentStampTotal(spent.stampDeductionTotal);
    }
    setSummary(sum);
  }, [api, date]);

  /**
   * 決算済みの日に ①② を直した後、summary だけ引き直す（「決算後に修正あり」と旧式の日の理論残高を最新にする）。
   * 引き直しに失敗しても、直したことは手元で印を付ける（修正 1 件以上）—— 計算条を今の数字へ切り替え、橙の箱を出す。
   * 印を付けないと、正式データは変わったのに決算時の古い差額を出し続ける（#878 Codex P2）。明細は次の読み込みで揃う
   */
  const refreshSummaryIfClosed = useCallback(async (day: string) => {
    if (!closedRef.current) return;
    try {
      const sum = await api.getDaySummary(day);
      if (dayRef.current === day) setSummary(sum);
    } catch {
      if (dayRef.current !== day) return;
      setSummary(prev => prev && {
        ...prev,
        postCloseChanges: {
          count: Math.max(1, prev.postCloseChanges?.count ?? 0),
          lastAt: prev.postCloseChanges?.lastAt ?? null,
          items: prev.postCloseChanges?.items,
        },
      });
    }
  }, [api]);

  /** 印刷済み・未記入の伝票を出納帳へ補記する（金額は伝票のまま・サーバが決める） */
  const addLedger = useCallback(async (slipId: number): Promise<LedgerActionResult> => {
    try {
      const res = await api.addLedgerEntry(slipId);
      await refreshLedger();
      return { kind: 'ok', warning: res?.warning ?? null };
    } catch {
      await refreshLedger().catch(() => undefined);
      return { kind: 'failed' };
    }
  }, [api, refreshLedger]);

  const cancelLedger = useCallback(async (ledgerId: number, reason: string): Promise<LedgerActionResult> => {
    try {
      const res = await api.cancelLedgerEntry({ ledgerId, reason });
      await refreshLedger();
      return { kind: 'ok', warning: res?.warning ?? null };
    } catch { return { kind: 'failed' }; }
  }, [api, refreshLedger]);

  /** 手書き経費の金額を直す（第 4 批・理由必須）。表は突合を引き直して最新にする */
  const amendExpense = useCallback(async (expenseId: number, amount: number, reason: string): Promise<LedgerActionResult> => {
    try {
      await api.amendExpense({ expenseId, amount, reason });
      await refreshLedger();
      return { kind: 'ok' };
    } catch {
      await refreshLedger().catch(() => undefined);
      return { kind: 'failed' };
    }
  }, [api, refreshLedger]);

  /** 手書き経費を取り消す（第 4 批・理由必須）。伝票の無い行なので出納帳から消えるだけ */
  const cancelExpense = useCallback(async (expenseId: number, reason: string): Promise<LedgerActionResult> => {
    try {
      await api.cancelExpense({ expenseId, reason });
      await refreshLedger();
      return { kind: 'ok' };
    } catch {
      await refreshLedger().catch(() => undefined);
      return { kind: 'failed' };
    }
  }, [api, refreshLedger]);

  /** 記入を別の日へ移す（第 7 批・理由必須）。この日の表から消えるので突合を引き直す */
  const moveLedger = useCallback(async (ledgerId: number, toDate: string, reason: string): Promise<LedgerActionResult> => {
    try {
      await api.moveLedgerEntry({ ledgerId, toDate, reason });
      await refreshLedger();
      return { kind: 'ok' };
    } catch {
      await refreshLedger().catch(() => undefined);
      return { kind: 'failed' };
    }
  }, [api, refreshLedger]);

  /** 手書き経費を別の日へ移す（第 7 批・理由必須） */
  const moveExpense = useCallback(async (expenseId: number, toDate: string, reason: string): Promise<LedgerActionResult> => {
    try {
      await api.moveExpense({ expenseId, toDate, reason });
      await refreshLedger();
      return { kind: 'ok' };
    } catch {
      await refreshLedger().catch(() => undefined);
      return { kind: 'failed' };
    }
  }, [api, refreshLedger]);

  /** 移す先の日が精算済みか（読めなければ false＝注意を出さない。移すことは止めない） */
  const isDaySettled = useCallback((d: string): Promise<boolean> =>
    api.getDaySummary(d).then(s => !!s.closed).catch(() => false), [api]);

  const ledgerChanges = useCallback((ledgerId: number): Promise<LedgerChange[]> => api.getLedgerChanges(ledgerId), [api]);

  function applyDraft(draft: SettlementDraft | null) {
    draftUpdatedAt.current = draft?.updatedAt ?? null;
    const restored = draftCounts(draft?.payload);
    setCounted(restored ?? emptyCounts());
    setNotes(typeof draft?.payload?.notes === 'string' ? draft.payload.notes : '');
    initDirty.current = null;
    draftDirty.current = null;
    setDraftStatus('idle');
    setDraftConflict(null);
  }

  useEffect(() => { void load(); }, [load]);

  /** 待っている保存をすぐ送る（日を替える・画面を離れる前。旧日結 ④ の「未保存で離れない」を自動保存で置き換える） */
  const flushPending = useCallback(() => {
    for (const ref of [pendingInit, pendingDraft]) {
      const p = ref.current;
      if (!p) continue;
      clearTimeout(p.timer);
      ref.current = null;
      p.run();
    }
  }, []);
  // 画面を離れる（ルートが替わって外れる）時も送る。🔴 下の 2 つの保存より先に宣言する（後片付けは宣言順に走るので、
  // 後に置くと保存側の後片付けが先に予約を消してしまい、送るものが無くなる）
  useEffect(() => () => flushPending(), [flushPending]);

  // ① 初期資金: 一つ変えるたび debounce → PUT /cash/opening
  useEffect(() => {
    if (initDirty.current !== date || writeRetired) return;
    const day = date;
    const body = { date: day, denominations: countsToDenoms(init) };
    setInitStatus('saving');
    const send = async (): Promise<boolean> => {
      pendingInit.current = null;
      try {
        const saved = await api.putOpening(body);
        if (dayRef.current !== day) return true;
        initDirty.current = null;
        setInitLegacy(null);
        setInitCarriedFrom(null);
        setInitStatus('saved');
        // サーバは保存のたびに「いまの前回の残り」を控えに書く。手元の控えも揃えないと「この金額にする」が出続ける（#899 Codex P2）
        setSummary(prev => prev && {
          ...prev,
          opening: {
            ...prev.opening, source: 'MANUAL',
            carriedAtSet: prev.opening.referenceCarried ?? null, carriedFromAtSet: prev.opening.referenceCarriedDate ?? null,
            // ① の磁貼の「誰が・何時」は保存の応答から（初回は空のまま・直した後も前の人を出し続けた・#1020 Codex P2）
            setBy: saved?.setBy ?? prev.opening.setBy, setAt: saved?.setAt ?? prev.opening.setAt,
          },
        });
        void refreshSummaryIfClosed(day);
        return true;
      } catch (e) {
        if (dayRef.current !== day) return false;
        setInitStatus('error');
        if (!retireIfGone(e)) notify('error', 'cashDaily.saveFailed');
        return false;
      }
    };
    const run = () => {
      const p = send();
      initInFlight.current = p;
      void p.finally(() => { if (initInFlight.current === p) initInFlight.current = null; });
      return p;
    };
    const timer = setTimeout(() => void run(), debounceMs);
    pendingInit.current = { timer, run: () => void run() };
    return () => {
      clearTimeout(timer);
      if (pendingInit.current?.timer !== timer) return;
      pendingInit.current = null;
      if (dayRef.current !== day) void run();   // 日が替わった（戻る釦など）: 落とさずに前の日の分を送る
    };
  }, [init, api, date, writeRetired, debounceMs, notify, retireIfGone, refreshSummaryIfClosed]);

  // ④ 数えた枚数＋備考: 草稿へ（衝突したら止めて、どちらを使うか聞く）
  useEffect(() => {
    if (draftDirty.current !== date || (closed && !reentering) || draftConflict || writeRetired) return;
    const day = date;
    const payload = { counted, notes };
    setDraftStatus('saving');
    const run = async () => {
      pendingDraft.current = null;
      try {
        const saved = await api.putDraft({ date: day, payload, baseUpdatedAt: draftUpdatedAt.current });
        if (dayRef.current !== day) return;
        draftUpdatedAt.current = saved.updatedAt;
        draftDirty.current = null;
        setDraftSavedAt(new Date());
        setDraftStatus('saved');
      } catch (e) {
        if (dayRef.current !== day) return;
        if (cashDailyErrorCode(e) === 'DRAFT_CONFLICT') {
          const body = cashDailyErrorBody<{ current: DraftConflict }>(e);
          if (body?.current) { setDraftConflict(body.current); setDraftStatus('error'); return; }
        }
        setDraftStatus('error');
        if (!retireIfGone(e)) notify('error', 'cashDaily.saveFailed');
      }
    };
    const timer = setTimeout(() => void run(), debounceMs);
    pendingDraft.current = { timer, run: () => void run() };
    return () => {
      clearTimeout(timer);
      if (pendingDraft.current?.timer !== timer) return;
      pendingDraft.current = null;
      if (dayRef.current !== day) void run();   // 日が替わった（戻る釦など）: 落とさずに前の日の分を送る
    };
  }, [counted, notes, api, date, closed, reentering, draftConflict, writeRetired, debounceMs, notify, retireIfGone]);
  const pendingSave = initStatus === 'saving' || draftStatus === 'saving';

  const setInitCount = useCallback((i: number, n: number) => {
    initDirty.current = dayRef.current;
    setInit(prev => prev.map((v, k) => (k === i ? n : v)));
  }, []);
  /** 「この金額にする」: 前回の結算の残り（枚数）を ① へ写す。保存はいつもの debounce（写した後は initFollowUp が消える） */
  const adoptCarried = useCallback((counts: CashCounts) => {
    initDirty.current = dayRef.current;
    setInit([...counts]);
  }, []);
  const setCountedCount = useCallback((i: number, n: number) => {
    draftDirty.current = dayRef.current;
    setCounted(prev => prev.map((v, k) => (k === i ? n : v)));
  }, []);
  const changeNotes = useCallback((text: string) => { draftDirty.current = dayRef.current; setNotes(text); }, []);

  const applyTop = useCallback((day: string, res: ReplenishToday) => {
    if (dayRef.current !== day) return;
    takeTop(res);
  }, [takeTop]);

  /** ② の書き込みを 1 か所で: 応答で置き換え、決算済みなら summary を引き直す。失敗は通知と結果の種類で返す */
  const writeTop = useCallback(async (call: () => Promise<ReplenishToday>): Promise<TopActionResult> => {
    if (topBusy || writeRetired) return { kind: 'failed' };
    const day = date;
    setTopBusy(true);
    try {
      applyTop(day, await call());
      void refreshSummaryIfClosed(day);
      return { kind: 'ok' };
    } catch (e) {
      if (dayRef.current !== day) return { kind: 'failed' };
      const code = cashDailyErrorCode(e);
      if (code === 'REPLENISH_NEGATIVE') { notify('warn', 'cashDaily.topNegative'); return { kind: 'negative' }; }
      if (code === 'REPLENISH_STALE') {
        // 古い数で他人の更新を上書きしない: 最新を読み込み、もう一度確かめて押してもらう
        const current = cashDailyErrorBody<{ current?: ReplenishToday }>(e)?.current
          ?? await api.getReplenishToday(day).catch(() => null);
        if (!current) { notify('error', 'cashDaily.saveFailed'); return { kind: 'failed' }; }
        applyTop(day, current);
        // 決算済みの日は、別の画面の保存で「決算後に修正あり」も増えているので summary も引き直す
        void refreshSummaryIfClosed(day);
        return { kind: 'stale', at: latestChangeTime(current) };
      }
      // 消えた・消された行・取り消せない変更: 最新を読み直す（別の画面が先に動かした）
      if (code === 'REPLENISH_NOT_FOUND' || code === 'REPLENISH_LINE_NOT_FOUND' || code === 'REPLENISH_LINE_DELETED' || code === 'REPLENISH_UNDO_UNAVAILABLE') {
        await api.getReplenishToday(day).then(r => applyTop(day, r)).catch(() => undefined);
        void refreshSummaryIfClosed(day);     // 決算済みの日は別の画面の変更が「決算後に修正あり」に増えている
        return { kind: 'gone' };
      }
      if (!retireIfGone(e)) notify('error', 'cashDaily.saveFailed');
      return { kind: 'failed' };
    } finally { setTopBusy(false); }
  }, [api, applyTop, date, notify, refreshSummaryIfClosed, retireIfGone, topBusy, writeRetired]);

  /** 草稿 v3「記録を追加」: 入れる／取り出す／両替を 1 件の記録で（理由は任意・負の累計も止めない） */
  const recordTop = useCallback((req: { kind: ReplenishKind; in?: CashCounts; out?: CashCounts; reason?: string }) => writeTop(() => api.postReplenish({
    date, kind: req.kind, in: req.in ? countsToDenoms(req.in) : undefined, out: req.out ? countsToDenoms(req.out) : undefined,
    reason: req.reason?.trim() || undefined, idempotencyKey: newKey(),
  })), [api, date, writeTop]);
  const editTopLine = useCallback((id: number | string, line: number, count: number) => writeTop(() => api.editReplenishLine({ id, line, count })), [api, writeTop]);
  const deleteTopLine = useCallback((id: number | string, line: number) => writeTop(() => api.deleteReplenishLine({ id, line })), [api, writeTop]);
  const restoreTopLine = useCallback((id: number | string, line: number) => writeTop(() => api.restoreReplenishLine({ id, line })), [api, writeTop]);
  const deleteTopEntry = useCallback((id: number | string) => writeTop(() => api.deleteReplenish({ id })), [api, writeTop]);
  const restoreTopEntry = useCallback((id: number | string) => writeTop(() => api.restoreReplenish({ id })), [api, writeTop]);
  const undoTopChange = useCallback((changeId: number) => writeTop(() => api.undoReplenishChange(changeId)), [api, writeTop]);

  const resolveConflict = useCallback((choice: 'theirs' | 'mine') => {
    const conflict = draftConflict;
    if (!conflict) return;
    if (choice === 'theirs') {
      draftUpdatedAt.current = conflict.updatedAt;
      const restored = draftCounts(conflict.payload);
      setCounted(restored ?? emptyCounts());
      setNotes(typeof conflict.payload.notes === 'string' ? conflict.payload.notes : '');
      draftDirty.current = null;
      setDraftStatus('saved');
    } else {
      draftUpdatedAt.current = conflict.updatedAt;   // 相手の最新を基準にして自分の内容で上書きする
      draftDirty.current = dayRef.current;
      setDraftStatus('idle');
    }
    setDraftConflict(null);
  }, [draftConflict]);

  const spent = summary ? summary.purchaseSpent : spentTotal;
  // 決算済みの日は保存された枚数を見せる（草稿は決算で消えている・旧日結 ⑬）
  const countedView = useMemo(() => countedForView(closed, reentering, counted), [closed, reentering, counted]);
  // 各塊の合計（今の値）
  const figures: CashDailyFigures = useMemo(
    () => computeCashDaily({ init, top, spent, counted: countedView, initAmountOverride: initLegacy }),
    [init, top, spent, countedView, initLegacy],
  );
  // 計算条・決算に使う数字（v3: 決算済みも今の数字。旧式で決算した日はサーバの旧式 expected・④ は保存された実測）
  const calcFigures = useMemo(() => calcBarFigures(closed, reentering, figures, summary), [closed, reentering, figures, summary]);

  /** 決算済みの日の「入れ直す」: 保存された枚数と備考を手元へ写すだけ（API は呼ばない。もう一度決算して初めて記録が変わる） */
  const startReenter = useCallback(() => {
    if (!closed) return;
    setCounted(countedForView(closed, false, emptyCounts()));
    setNotes(closed.notes ?? '');
    draftDirty.current = null;
    setReentering(true);
  }, [closed]);
  const cancelReenter = useCallback(() => { draftDirty.current = null; setReentering(false); }, []);

  const settleNow = useCallback(async (day: string, finalNotes: string): Promise<SettleResult> => {
    try {
      // ① の保存が待ち（debounce 中）・送信中なら、送り切ってから決算する（後端は保存済みの初期資金で理論残高を組む）
      const waiting = pendingInit.current;
      if (waiting) { clearTimeout(waiting.timer); waiting.run(); }
      const flushed = initInFlight.current;
      if (flushed && !(await flushed)) return { kind: 'failed' };
      // 写しただけの初期資金（未保存）は、決算の前に保存する。その前に読み直し、別の端末が ① を入れた・
      // 前日を結算し直した（写した元が変わった）なら書かずに最新を見せる（古い写しで上書きしない）
      if (!flushed && initCarriedFrom !== null && initDirty.current !== day && !closed) {
        const fresh = await api.getDaySummary(day);
        const again = carryOverOpening(fresh);
        if (!again || again.fromDate !== initCarriedFrom || again.counts.some((n, i) => n !== init[i])) {
          if (dayRef.current === day) applySummary(fresh);
          const opening = again ? countsTotal(again.counts) : fresh.opening.amount;
          return { kind: 'expected-changed', expected: fresh.expectedRemaining - fresh.opening.amount + opening };
        }
        await api.putOpening({ date: day, denominations: countsToDenoms(init) });
      }
      await api.postCount({
        countDate: day, denominations: countsToDenoms(countedView), countedTotal: calcFigures.countedTotal,
        notes: finalNotes, expectedTotalSeen: calcFigures.expected,
      });
      draftDirty.current = null; initDirty.current = null;
      const fresh = await api.getDaySummary(day);
      if (dayRef.current === day) { applySummary(fresh); setDraftStatus('idle'); setReentering(false); }
      return { kind: 'ok' };
    } catch (e) {
      if (retireIfGone(e)) return { kind: 'failed' };
      const code = cashDailyErrorCode(e);
      if (code === 'NOTES_REQUIRED') return { kind: 'notes-required' };
      if (code === 'NOTES_TOO_LONG') return { kind: 'notes-too-long' };
      if (code === 'EXPECTED_CHANGED') {
        // 画面が見ていた理論残高がサーバの再計算と違った: 最新を読み直して見せる（確認し直してからもう一度）
        try {
          const [sum, rep, spentNow] = await Promise.all([api.getDaySummary(day), api.getReplenishToday(day), api.getSpentRows(day)]);
          if (dayRef.current === day) {
            setSummary(sum); takeTop(rep);
            setSpentRows(spentNow.rows); setSpentTotal(spentNow.total); setSpentStampTotal(spentNow.stampDeductionTotal);
          }
        } catch { /* 読み直せなくても結果は expected-changed のまま */ }
        return { kind: 'expected-changed', expected: cashDailyErrorBody<{ expectedTotal?: number }>(e)?.expectedTotal ?? null };
      }
      return { kind: 'failed' };
    }
  }, [api, applySummary, closed, countedView, init, initCarriedFrom, calcFigures.countedTotal, calcFigures.expected, retireIfGone, takeTop]);
  const settle = useCallback(async (finalNotes: string): Promise<SettleResult> => {
    const day = date;
    // ④・備考の草稿の保存が待ち（debounce 中）なら止める —— 中身は決算そのものが運ぶ。止めないと決算の途中で草稿の PUT が割り込み、
    // 決算で消えたはずの草稿が残る（PR3: 備考は day.notes なので、書いてすぐ「決算する」でこの形になる）。決算できなかったときだけ送り直す
    const waitingDraft = pendingDraft.current;
    if (waitingDraft) { clearTimeout(waitingDraft.timer); pendingDraft.current = null; }
    const result = await settleNow(day, finalNotes);
    if (result.kind !== 'ok' && waitingDraft && dayRef.current === day) waitingDraft.run();
    return result;
  }, [settleNow, date]);

  const stamp = useMemo(() => stampStep(summary, closed, reentering), [summary, closed, reentering]);
  /**
   * v3 ④ STEP 1「印紙代を取り出しました」／その取り消し。押した後は summary だけ読み直す
   * （① の未保存の入力を上書きしないよう applySummary は使わない）。true＝記録できた
   */
  const setStampOut = useCallback(async (taken: boolean): Promise<boolean> => {
    const day = date;
    setStampBusy(true);
    try {
      if (taken) await api.markStampOut(day); else await api.clearStampOut(day);
      const fresh = await api.getDaySummary(day);
      if (dayRef.current === day) setSummary(fresh);
      return true;
    } catch (e) {
      if (!retireIfGone(e)) notify('error', 'cashDaily.b4.stampFailed');
      return false;
    } finally {
      setStampBusy(false);
    }
  }, [api, date, notify, retireIfGone]);

  return {
    phase, reload: load, summary, closed, prevUnsettled,
    init, initLegacy, initStatus, initCarriedFrom, setInitCount, adoptCarried,
    initFollowUp: openingFollowUp(summary, countsTotal(init)),
    top, topRows, topCancelled, topBusy, topToday,
    recordTop, editTopLine, deleteTopLine, restoreTopLine, deleteTopEntry, restoreTopEntry, undoTopChange,
    counted: countedView, setCountedCount, notes, setNotes: changeNotes,
    reentering, startReenter, cancelReenter, writeRetired, spentError, refreshLedger, flushPending, pendingSave,
    draftStatus, draftSavedAt, draftConflict, resolveConflict,
    spentRows, spentTotal: spent, spentNetTotal: spentTotal, spentStampTotal, reconcile, addLedger, cancelLedger, ledgerChanges, amendExpense, cancelExpense, moveLedger, moveExpense, isDaySettled,
    figures, calcFigures, settle, notices, dismissNotice,
    stamp, stampBusy, setStampOut,
  };
}
