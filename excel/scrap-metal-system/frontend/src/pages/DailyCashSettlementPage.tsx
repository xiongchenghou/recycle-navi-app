import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import PageHeader from '../components/PageHeader';
import ConfirmDialog from '../components/ConfirmDialog';
import DenominationGrid from '../components/cash/DenominationGrid';
import { Alert, Badge, Button, Skeleton } from '../components/ui';
import { cashApi } from '../api/cashManagement';
import { getApiErrorMessage } from '../api/client';
import { useAuthStore } from '../stores/useAuthStore';
import { useI18n } from '../i18n/useI18n';
import {
  DENOMINATIONS, emptySheetInput, parseSheets, stepSheets, totalAmount, totalSheets,
  toCountPayload, toCountRecord, toSheetInput, depositBreakdownLines, depositEditPayload,
  isLegacyDepositWithoutBreakdown, type SheetInput, type DenominationKey,
} from '../utils/denominations';
import { createEpochGuard } from '../utils/epochGuard';
import { formatYen, formatSignedYen } from '../utils/money';
import { cashDifferenceWord } from '../utils/cashDifferenceWord';
import { depositListPrefKey, readDepositListOpen, writeDepositListOpen } from '../utils/dailyDepositListPref';
import { deriveBalanceStrip } from '../utils/cashBalanceStrip';
import { deriveDayStatus } from '../utils/cashDayStatus';
import { cashFormulaTerms } from '../utils/cashFormulaTerms';
import { openingFace, parseOpeningInput, openingEditDirty } from '../utils/dailyOpening';
import { verifyDay, type DailySettlementVerification } from '../utils/dailySettlementVerify';
import { ledgerSummaryTail, ledgerDeductionMark } from '../utils/cashLedgerRow';
import {
  clearDailyCashSettlementDraft,
  clearDailyCashSettlementDraftPart,
  loadDailyCashSettlementDraft,
  saveDailyCashSettlementDraft,
  type DailyCashSettlementDraft,
} from '../utils/dailyCashSettlementDraft';
import { isSettledInCash } from '../utils/payables';
import {
  canShiftSettlementDay, daysInMonthOf, isToday,
  firstMissingSettlementDay,
  monthOf, monthTabDays, pickDayForMonth, shiftSettlementDay,
  settlementDayParts,
} from '../utils/settlementDay';
import type { CashDeposit, CashLedgerEntry, DailyCashSummary, DailyCashCount } from '../types';
import MonthButton from '../components/ui/MonthButton';

/**
 * 現金日結 — 「日繰り帳」。オーナーが4年使ってきた Google Sheet の直訳。
 *
 * <p>大王の裁定 2026-09-02: V71 三勘定現金締めは複雑すぎて使えない。欲しいのは
 * 「今日いくら入れた・いくら出た・実測と合うか」だけの、日をまたがない1枚。</p>
 *
 * <p>形は3つの柱で決まっている:</p>
 * <ol>
 *   <li><b>貼付き日タブ帯</b> —— Excel のシートタブの直訳。1日〜末日を横スクロール</li>
 *   <li><b>現金支払の明細</b> —— No・顧客名+品目・金額の縦列。4年間これを目で追って検算していた</li>
 *   <li><b>縦の筆算</b> —— 繰越 ＋入金 −現金支払 −買掛金現金 ＝理論 ／ 実測 ＝差額。
 *       画面で色が付く数字は差額ただ1つ</li>
 * </ol>
 *
 * <p><b>基準なしの日は差額を出さない</b>（裁定3）。本番の daily_cash_counts は
 * 1行しかないので、過去日の大半が「開始金額の記録が無い日」になる。素朴に引き算すると
 * 9月1日を開いた瞬間に数百万の偽の赤字が出る。判断は utils/dailySettlementVerify.ts。</p>
 *
 * <p><b>関所を1つも置かない</b>（裁定2「谁都可以，直接没有什么权限不权限」）。入金の訂正・削除は
 * 全ロールで押せ、後端も同便で @RequireRole を外した。<b>過去日にも門を置かない</b> ——
 * 権限という名の関所を外しておいて『過去日モード』という名の同じ関所を置き直したら意味が無い。
 * 過去日である事実は確定の直前に1回だけ言う。追跡性は cash_audit_log が持つ。</p>
 *
 * <p><b>締め忘れの日がある日も差額を出さない</b>（裁定3の射程）。繰越元が2日前だと
 * 開始残高だけが繰り越され、間の払い出しは理論残高から引かれない —— 引き算の両辺の
 * 日付が違う。土曜を締め忘れて月曜に開くだけで数百万の偽の赤字が出るので、
 * 後端の prevCloseWarning を必ず描き、差額は出さない（utils/cashFormulaTerms の carryStale）。</p>
 *
 * <p>後端は新設していない。2026-08-07 に確定した口径（経費は理論残高に算入しない）の
 * /cash/deposits・/cash/count・/cash/summary・/cash/ledger をそのまま使う。</p>
 */

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtTime(ts: string): string {
  const m = /T(\d{2}:\d{2})/.exec(ts) ?? /(\d{2}:\d{2}):\d{2}/.exec(ts);
  return m ? m[1] : ts;
}

/** HTTP の状態コード。三勘定ゲート（410 / 409）の判定にだけ使う */
function httpStatus(err: unknown): number | null {
  const res = (err as { response?: { status?: number } } | null | undefined)?.response;
  return typeof res?.status === 'number' ? res.status : null;
}

/**
 * 入金の備考へ書く「開始残高の修正」の印。
 *
 * <p><b>翻訳しない</b> —— これは画面の文言ではなく <b>DB に残る業務データ</b>で、
 * 一覧のバッジ判定（`d.notes === OPENING_ADJUST_NOTE`）の唯一の手掛かりでもある。
 * <code>t()</code> の結果を書き込むと、表示言語を切り替えた日の記録だけ
 * 中国語・英語で入り、その行はバッジが外れて「14時に足した普通の入金」と
 * 見分けが付かなくなる（i18n/businessOutputIsolation.guard.test.ts と同じ原則）。</p>
 */
const OPENING_ADJUST_NOTE = '開始残高の修正';

const setSheetField = (setter: (fn: (prev: SheetInput) => SheetInput) => void) =>
  (key: DenominationKey, raw: string) => setter((prev) => ({ ...prev, [key]: raw }));

const stepSheetField = (setter: (fn: (prev: SheetInput) => SheetInput) => void) =>
  (key: DenominationKey, delta: number) => setter((prev) => ({ ...prev, [key]: stepSheets(prev[key], delta) }));

/* ── 筆算グリッドの字階トークン（任意値を書かない） ───────────────────── */
const LABEL = 'text-3xs font-semibold tracking-[0.14em] text-content-secondary';
const OP = 'text-2xs font-bold text-content-tertiary text-center';
const TERM = 'text-base md:text-lg font-semibold tabular-nums text-right text-content';
/**
 * 筆算の行の下に添える注記（繰越元の日付など）。
 *
 * ⚠️ **`col-span-3` は必須**。この grid は 3 列（ラベル / 符号 / 金額）で、要素は
 * 書いた順に流れる。注記が 1 列ぶんしか占めないと、**残り 2 セルに次の行の要素が
 * 吸い込まれて、以降の全行が 1 セルずつずれる**。実際に起きた壊れ方（2026-09-02 実測）:
 * 「入金」が 20px の符号列に落ちて 1 文字ずつの縦書きになり、金額が 845px の
 * ラベル列に落ちて桁の柱から外れた —— この画面の中心命題（右端の桁が 1 本に揃う）が
 * 結論行だけで崩れていた。
 *
 * jsdom にはレイアウトが無いので**この壊れ方は描画テストでは検出できない**。
 * 実ブラウザのスクリーンショットでしか見えない。触るときは必ず目で見ること。
 */
const SUB = 'col-start-1 col-span-3 text-4xs text-content-tertiary tabular-nums';
const WEEKDAY_KEYS = [
  'ledger.weekdayShort.0',
  'ledger.weekdayShort.1',
  'ledger.weekdayShort.2',
  'ledger.weekdayShort.3',
  'ledger.weekdayShort.4',
  'ledger.weekdayShort.5',
  'ledger.weekdayShort.6',
] as const;

export default function DailyCashSettlementPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const tRef = useRef(t);
  tRef.current = t;
  const operatorName = useAuthStore((s) => s.operatorName);
  const loginCode = useAuthStore((s) => s.loginCode);
  const operatorId = useAuthStore((s) => s.operatorId);
  const today = todayStr();
  const [date, setDate] = useState(today);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [summary, setSummary] = useState<DailyCashSummary | null>(null);
  const [deposits, setDeposits] = useState<CashDeposit[]>([]);
  const [existingCount, setExistingCount] = useState<DailyCashCount | null>(null);
  const [loadedDate, setLoadedDate] = useState<string | null>(null);
  const [draftReadyDate, setDraftReadyDate] = useState<string | null>(null);
  const [reopened, setReopened] = useState(false);

  /** 三勘定ゲート。書き込みが 410 の環境では入力面を丸ごと畳む（押せて必ず失敗する物を置かない） */
  const [writeRetired, setWriteRetired] = useState(false);
  const [readBlocked, setReadBlocked] = useState(false);

  const mainGuard = useRef(createEpochGuard());
  const entriesGuard = useRef(createEpochGuard());

  const load = useCallback(async () => {
    const epoch = mainGuard.current.next();
    setLoading(true);
    setLoadedDate(null);
    setLoadError(false);
    try {
      const [sumRes, depRes, cntRes] = await Promise.all([
        // ⚠️ 第2引数を渡さないこと。後端が範囲サマリーへ落ち openingBalance / cashCount が消える
        cashApi.getDailySummary(date),
        cashApi.getDeposits(date),
        cashApi.getCashCount(date),
      ]);
      if (!mainGuard.current.isCurrent(epoch)) return;
      setReadBlocked(false);
      setLoadError(false);
      setSummary(sumRes.data);
      // 経費用の補充（EXPENSE_FUND）は小口現金の財布 — この画面には出さない
      setDeposits(depRes.data.filter((d) => d.depositType !== 'EXPENSE_FUND'));
      setExistingCount(cntRes.data ?? null);
      setLoadedDate(date);
    } catch (err) {
      if (!mainGuard.current.isCurrent(epoch)) return;
      if (httpStatus(err) === 409) {
        setLoadError(false);
        setReadBlocked(true);
        return;
      }
      setReadBlocked(false);
      setLoadError(true);
      setSummary(null);
      setDeposits([]);
      setExistingCount(null);
      toast.error(getApiErrorMessage(err, tRef.current('dailySettlement.loadFailed')));
    } finally {
      if (mainGuard.current.isCurrent(epoch)) setLoading(false);
    }
  }, [date]);

  useEffect(() => { load(); }, [load]);

  /* ── 日タブの「動きがあった日」の印 ────────────────────────────────
     月が変わったときだけ2本。31回 getCashCount を叩かない。取れなくても
     印が出ないだけで機能は動く（fail-soft） */
  const ym = monthOf(date);
  const [monthActivity, setMonthActivity] = useState<ReadonlySet<string>>(() => new Set<string>());
  useEffect(() => {
    if (!ym) return;
    let alive = true;
    const last = daysInMonthOf(ym);
    if (!last) return;
    const from = `${ym}-01`;
    const to = `${ym}-${String(last).padStart(2, '0')}`;
    (async () => {
      try {
        const [totals, deps] = await Promise.all([
          cashApi.getLedgerDailyTotals(from, to),
          cashApi.getDeposits(from, to),
        ]);
        if (!alive) return;
        const marked = new Set<string>();
        for (const row of totals.data ?? []) if (row?.date) marked.add(row.date);
        for (const d of deps.data ?? []) if (d?.depositDate) marked.add(d.depositDate);
        setMonthActivity(marked);
      } catch {
        // 印が出ないだけ。式も入力も動く
      }
    })();
    return () => { alive = false; };
  }, [ym]);

  /* ── 現金支払の明細 ──────────────────────────────────────────── */
  // 既定は常に開。1件ずつ目で追って検算するのがこの画面の存在理由なので、
  // 現場で一番使う幅（手機）で初期非表示にしない（査読 2026-09-02）
  const [entriesOpen, setEntriesOpen] = useState(true);
  const [entries, setEntries] = useState<CashLedgerEntry[] | null>(null);
  const [entriesFailed, setEntriesFailed] = useState(false);
  const [entriesReloadKey, setEntriesReloadKey] = useState(0);

  useEffect(() => {
    setEntries(null);
    setEntriesFailed(false);
  }, [date]);

  useEffect(() => {
    if (!entriesOpen || readBlocked || loadError) return;
    // 日タブを連打しても取りこぼさない
    const timer = setTimeout(() => {
      const epoch = entriesGuard.current.next();
      (async () => {
        try {
          const res = await cashApi.getLedgerEntries(date);
          if (!entriesGuard.current.isCurrent(epoch)) return;
          setEntries(res.data ?? []);
          setEntriesFailed(false);
        } catch {
          if (!entriesGuard.current.isCurrent(epoch)) return;
          setEntriesFailed(true);
        }
      })();
    }, 250);
    return () => clearTimeout(timer);
  }, [entriesOpen, readBlocked, loadError, date, entriesReloadKey]);

  const cashEntries = useMemo(
    () => (entries ?? []).filter((e) => isSettledInCash(e.paymentMethod)),
    [entries],
  );
  const nonCashEntries = useMemo(
    () => (entries ?? []).filter((e) => !isSettledInCash(e.paymentMethod)),
    [entries],
  );

  /* ── 派生: 帯・状態・式・検算 ─────────────────────────────────── */
  const alreadySettled = !reopened && !!existingCount?.closedAt;
  const settledCount = alreadySettled ? existingCount : null;

  const summaryForStatus = useMemo<DailyCashSummary | null>(
    () => (summary ? { ...summary, cashCount: settledCount } : null),
    [summary, settledCount],
  );
  const strip = useMemo(() => deriveBalanceStrip(summaryForStatus, false), [summaryForStatus]);
  const terms = useMemo(
    () => (summaryForStatus && strip ? cashFormulaTerms(summaryForStatus, strip) : null),
    [summaryForStatus, strip],
  );
  const status = useMemo(
    () => deriveDayStatus(summaryForStatus, false, strip),
    [summaryForStatus, strip],
  );

  const isTodayView = isToday(date, today);
  const formatDayLabel = useCallback((value: string): string => {
    const parts = settlementDayParts(value);
    if (!parts) return value;
    return t('dailySettlement.date.full', {
      year: parts.year,
      month: parts.month,
      day: parts.day,
      weekday: t(WEEKDAY_KEYS[parts.weekday]),
    });
  }, [t]);
  const dayLabel = formatDayLabel(date);

  /* ── 今日の開始残高（自由入力が主・Q-20260926-16） ─────────────────
     大王 09-26:「今天开始有多少钱以自由输入为主」「过去的日子也能改，原因可写可不写」。
     初期値は前回の実測（後端が引き継いだ額）。減らすこともできる。保存は後端の
     daily_cash_openings へ（1 日 1 行・監査つき）—— 以前の「増額分を入金として記録する」
     回避策はやめた（既に記録された「開始残高の修正」入金は履歴としてそのまま残る）。
     見せ方の判断は utils/dailyOpening.ts が持つ */
  const [openingEditOpen, setOpeningEditOpen] = useState(false);
  const [openingEditValue, setOpeningEditValue] = useState('');
  const [openingEditNotes, setOpeningEditNotes] = useState('');
  const [openingAdjustSubmitting, setOpeningAdjustSubmitting] = useState(false);
  const opening = openingFace(summary);
  const autoOpeningBalance = opening.amount;

  const openingDirty = openingEditDirty(opening, openingEditOpen, openingEditValue, openingEditNotes);

  const openOpeningEdit = () => {
    // 未入力の日は前回の実測（参考）を初期値にする: 同じ額ならそのまま保存を押すだけ（確認の一手、数字は操作員が確定する）
    setOpeningEditValue(opening.empty ? (opening.carried > 0 ? String(opening.carried) : '') : String(autoOpeningBalance));
    setOpeningEditNotes(opening.notes ?? '');
    setOpeningEditOpen(true);
  };

  const submitOpeningAdjust = async () => {
    if (openingAdjustSubmitting) return;
    const target = parseOpeningInput(openingEditValue);
    if (target === null) {
      toast.error(t('dailySettlement.opening.editInvalid'));
      return;
    }
    setOpeningAdjustSubmitting(true);
    try {
      await cashApi.setOpening({ date, amount: target, notes: openingEditNotes.trim() || undefined });
      toast.success(t('dailySettlement.opening.editSaved'));
      clearDailyCashSettlementDraftPart(date, 'opening');
      setOpeningEditOpen(false);
      await load();
    } catch (err) {
      if (httpStatus(err) === 410) setWriteRetired(true);
      else toast.error(getApiErrorMessage(err, t('dailySettlement.opening.editFailed')));
    } finally {
      setOpeningAdjustSubmitting(false);
    }
  };

  /** 手で決めた開始残高を外して、前回の実測の引き継ぎへ戻す（手入力の出口） */
  const revertOpening = async () => {
    if (openingAdjustSubmitting) return;
    setOpeningAdjustSubmitting(true);
    try {
      await cashApi.clearOpening(date);
      toast.success(t('dailySettlement.opening.reverted'));
      clearDailyCashSettlementDraftPart(date, 'opening');
      setOpeningEditOpen(false);
      await load();
    } catch (err) {
      if (httpStatus(err) === 410) setWriteRetired(true);
      else toast.error(getApiErrorMessage(err, t('dailySettlement.opening.editFailed')));
    } finally {
      setOpeningAdjustSubmitting(false);
    }
  };

  /* ── 入金 ─────────────────────────────────────────────────── */
  const [depositOpen, setDepositOpen] = useState(false);
  /* 入金の一覧を開いておくか（大王 09-27「存入要可以展开也可以收起…今天要入个 7 回 8 回」）。
     既定は畳む。人ごとに憶える（同じ端末を複数人が使う）。判断と記憶は utils/dailyDepositListPref.ts */
  const depositPrefKey = depositListPrefKey(loginCode ?? operatorId);
  const [depositListOpen, setDepositListOpen] = useState(() => readDepositListOpen(depositPrefKey));
  useEffect(() => { setDepositListOpen(readDepositListOpen(depositPrefKey)); }, [depositPrefKey]);
  const toggleDepositList = () => {
    setDepositListOpen((v) => { writeDepositListOpen(depositPrefKey, !v); return !v; });
  };
  const [depositSheets, setDepositSheets] = useState<SheetInput>(() => emptySheetInput());
  const [depositNotes, setDepositNotes] = useState('');
  const [depositSubmitting, setDepositSubmitting] = useState(false);
  const [depositToDelete, setDepositToDelete] = useState<CashDeposit | null>(null);
  const [deletingDeposit, setDeletingDeposit] = useState(false);
  const [editingDepositId, setEditingDepositId] = useState<number | null>(null);
  /** 入金の訂正は金種で直す（Q-20260926-16）。金額だけを直すと後端が内訳を捨てるため */
  const [editSheets, setEditSheets] = useState<SheetInput>(() => emptySheetInput());
  const [editNotes, setEditNotes] = useState('');
  const [editSubmitting, setEditSubmitting] = useState(false);
  const depositNotesRef = useRef<HTMLInputElement>(null);

  const depositTotal = totalAmount(depositSheets);
  const depositSheetCount = totalSheets(depositSheets);
  const scopedTotal = deposits.reduce((s, d) => s + (d.amount ?? 0), 0);

  const submitDeposit = async () => {
    if (depositSubmitting) return;
    if (depositTotal <= 0) {
      toast.error(t('dailySettlement.deposit.amountRequired'));
      return;
    }
    setDepositSubmitting(true);
    try {
      await cashApi.addDeposit({
        date,
        amount: depositTotal,
        depositType: 'ADDITIONAL',
        operatorName: operatorName ?? '',
        notes: depositNotes,
        denominations: toCountPayload(depositSheets),
      });
      toast.success(t('dailySettlement.deposit.recorded', { amount: formatYen(depositTotal) }));
      clearDailyCashSettlementDraftPart(date, 'deposit');
      setDepositSheets(emptySheetInput());
      setDepositNotes('');
      await load();
    } catch (err) {
      if (httpStatus(err) === 410) setWriteRetired(true);
      else toast.error(getApiErrorMessage(err, t('dailySettlement.deposit.recordFailed')));
    } finally {
      setDepositSubmitting(false);
    }
  };

  const confirmDeleteDeposit = async () => {
    if (!depositToDelete || deletingDeposit) return;
    setDeletingDeposit(true);
    try {
      await cashApi.deleteDeposit(depositToDelete.id, operatorName ?? undefined);
      toast.success(t('dailySettlement.deposit.deleted'));
      setDepositToDelete(null);
      await load();
    } catch (err) {
      if (httpStatus(err) === 410) setWriteRetired(true);
      else toast.error(getApiErrorMessage(err, t('dailySettlement.deposit.deleteFailed')));
    } finally {
      setDeletingDeposit(false);
    }
  };

  const startEditDeposit = (d: CashDeposit) => {
    setEditingDepositId(d.id);
    setEditSheets(toSheetInput(d));
    setEditNotes(d.notes ?? '');
  };

  const submitEditDeposit = async () => {
    if (editingDepositId === null || editSubmitting) return;
    const original = deposits.find((item) => item.id === editingDepositId);
    const payload = original ? depositEditPayload(original, editSheets, editNotes) : null;
    if (!payload) {
      toast.error(t('dailySettlement.deposit.amountRequired'));
      return;
    }
    setEditSubmitting(true);
    try {
      await cashApi.updateDeposit(editingDepositId, { date, ...payload });
      toast.success(t('dailySettlement.deposit.editSaved'));
      clearDailyCashSettlementDraftPart(date, 'depositEdit');
      setEditingDepositId(null);
      await load();
    } catch (err) {
      if (httpStatus(err) === 410) setWriteRetired(true);
      else toast.error(getApiErrorMessage(err, t('dailySettlement.deposit.editSaveFailed')));
    } finally {
      setEditSubmitting(false);
    }
  };

  /* ── 手元の現金（実測） ───────────────────────────────────────── */
  const [countSheets, setCountSheets] = useState<SheetInput>(() => emptySheetInput());
  const [countNotes, setCountNotes] = useState('');
  const [countOpen, setCountOpen] = useState(false);
  const [settleConfirming, setSettleConfirming] = useState(false);
  const [settleSubmitting, setSettleSubmitting] = useState(false);
  const [recheckFailed, setRecheckFailed] = useState(false);
  const [recheckUnavailable, setRecheckUnavailable] = useState(false);
  const [reopenConfirming, setReopenConfirming] = useState(false);
  const countNotesRef = useRef<HTMLInputElement>(null);
  const settlementSectionRef = useRef<HTMLElement>(null);

  const countedTotal = totalAmount(countSheets);
  const hasCountInput = totalSheets(countSheets) > 0;
  const editingDeposit = editingDepositId === null
    ? null
    : deposits.find((item) => item.id === editingDepositId) ?? null;
  const hasUnsavedDepositEdit = editingDeposit !== null && (
    JSON.stringify(editSheets) !== JSON.stringify(toSheetInput(editingDeposit))
    || editNotes !== (editingDeposit.notes ?? '')
  );

  /* 入力内容がある間は、日付切替・頁内遷移・戻る・ブラウザ離脱の全部を同じ基準で守る。
     確定後は existingCount が入り alreadySettled=true になるため、残った入力 state だけで
     誤って警告しない。 */
  const hasUnsavedDraft = (
    openingDirty
    || depositTotal > 0
    || depositNotes.trim() !== ''
    || hasUnsavedDepositEdit
    || (!alreadySettled && (hasCountInput || countNotes.trim() !== ''))
  );
  const [pendingNavigation, setPendingNavigation] = useState<null | (() => void)>(null);

  const requestNavigation = useCallback((proceed: () => void) => {
    if (hasUnsavedDraft) {
      // 関数を state に保存する。直接渡すと React が updater として即時実行する。
      // 確認中の連打は first-wins。後のクリックで最初の行き先を差し替えない。
      setPendingNavigation((current) => current ?? proceed);
      return;
    }
    proceed();
  }, [hasUnsavedDraft]);

  /* BrowserRouter は data router ではないため useBlocker が使えない。
     document capture で Layout / MobileBottomNav / NavOverflowMenu を含む同源 anchor を
     1か所で止める。命令式 navigate や browser back は下書き復元が兜底する。 */
  useEffect(() => {
    if (!hasUnsavedDraft) return;
    const guardSameOriginAnchor = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0
          || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const element = event.target instanceof Element ? event.target : null;
      const anchor = element?.closest<HTMLAnchorElement>('a[href]');
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      const destination = new URL(anchor.href, window.location.href);
      if (destination.origin !== window.location.origin) return;
      const current = `${location.pathname}${location.search}${location.hash}`;
      const next = `${destination.pathname}${destination.search}${destination.hash}`;
      if (next === current) return;
      event.preventDefault();
      event.stopPropagation();
      requestNavigation(() => navigate(next));
    };
    document.addEventListener('click', guardSameOriginAnchor, true);
    return () => document.removeEventListener('click', guardSameOriginAnchor, true);
  }, [hasUnsavedDraft, location.hash, location.pathname, location.search, navigate, requestNavigation]);

  useEffect(() => {
    if (!hasUnsavedDraft) return;
    const preventUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', preventUnload);
    return () => window.removeEventListener('beforeunload', preventUnload);
  }, [hasUnsavedDraft]);

  const verification: DailySettlementVerification | null = useMemo(
    () => (terms
      ? verifyDay({
        terms,
        status,
        cashCount: settledCount,
        liveCounted: hasCountInput ? countedTotal : null,
      })
      : null),
    [terms, status, settledCount, hasCountInput, countedTotal],
  );
  const difference = verification?.difference ?? null;
  // No reliable baseline (including a gap in closing records) is not a zero difference.
  const settleConfirmMessage = difference === null
    ? t('dailySettlement.settle.confirmMessageUnverified')
    : difference === 0
      ? t('dailySettlement.settle.confirmMessageClean')
      : t('dailySettlement.settle.confirmMessageDiff', { diff: formatSignedYen(difference) });

  /* ── 書き込めるか ─────────────────────────────────────────────
     <b>過去日にも関所を置かない</b>（査読 2026-09-02）。裁定2で外したのは
     「権限」という名の関所であって、名前を『過去日モード』に変えた同じ関所を
     同じ操作の前に置き直したら意味が無い。昨日の打ち間違いを直すのに
     5手（日タブ→スクロール→追記する→警告3項目→編集する）は多すぎる。
     過去日である事実は<b>確定の直前の1回</b>（ConfirmDialog の
     confirmMessagePastDay）で言えば足りる。
     止めるのは三勘定ゲート（410/409）だけ —— 押せて必ず失敗する物は置かない */
  const writable = !writeRetired && !readBlocked && !loadError && !loading;

  const openSettleConfirm = async () => {
    if (opening.empty) {
      // 初期資金が未入力のまま結算すると、式の開始残高 0 で組み直して差額が巨大になる（新式）
      toast.error(t('dailySettlement.settle.openingRequired'));
      return;
    }
    if (countedTotal <= 0) {
      toast.error(t('dailySettlement.settle.amountRequired'));
      return;
    }
    if (difference !== null && difference !== 0 && countNotes.trim() === '') {
      toast.error(t('dailySettlement.settle.notesRequired'));
      return;
    }
    // 確定の直前に取り直す。saveCashCount は送った expectedTotal を捨てて再計算するので、
    // 開いたまま放置した間に伝票が1枚入ると、確認に出した差額と台帳の差額が食い違う
    setRecheckUnavailable(false);
    try {
      const fresh = await cashApi.getDailySummary(date);
      const nextSummary = fresh.data;
      const changed = (nextSummary?.expectedRemaining ?? 0) !== (summary?.expectedRemaining ?? 0);
      if (changed) {
        setSummary(nextSummary);
        setRecheckFailed(true);
        return;
      }
    } catch {
      // 古い理論残高の確認画面を出さない。保存時に後端が再計算しても、利用者が
      // 承認した金額と実際に保存される金額が違えば、日結の確認として成立しない。
      setRecheckFailed(false);
      setRecheckUnavailable(true);
      return;
    }
    setRecheckFailed(false);
    setRecheckUnavailable(false);
    setSettleConfirming(true);
  };

  const submitSettle = async () => {
    if (settleSubmitting) return;
    setSettleConfirming(false);
    setSettleSubmitting(true);
    try {
      await cashApi.saveCashCount({
        countDate: date,
        ...toCountRecord(countSheets),
        countedTotal,
        expectedTotal: summary?.expectedRemaining ?? 0,
        difference: countedTotal - (summary?.expectedRemaining ?? 0),
        closedBy: operatorName ?? '',
        closedAt: '',
        notes: countNotes,
      });
      toast.success(t('dailySettlement.settle.saved'));
      clearDailyCashSettlementDraftPart(date, 'count');
      setCountSheets(emptySheetInput());
      setCountNotes('');
      setCountOpen(false);
      setReopened(false);
      await load();
    } catch (err) {
      if (httpStatus(err) === 410) setWriteRetired(true);
      else toast.error(getApiErrorMessage(err, t('dailySettlement.settle.saveFailed')));
    } finally {
      setSettleSubmitting(false);
    }
  };

  /** 確定済みの日を入力し直す。サーバは触らない（保存し直すまで記録は変わらない） */
  const reopenSettle = () => {
    setReopenConfirming(false);
    if (!existingCount) return;
    setCountSheets(toSheetInput(existingCount));
    setCountNotes(existingCount.notes ?? '');
    setReopened(true);
  };

  /* ── 日付切替時は画面 state を初期化する ─────────────────────────
     API 読込後に日付別の保存済み草稿を戻すまで、前日の入力を見せたり保存したりしない。 */
  useEffect(() => {
    setDraftReadyDate(null);
    setDepositSheets(emptySheetInput());
    setDepositNotes('');
    setCountSheets(emptySheetInput());
    setCountNotes('');
    setEditingDepositId(null);
    setEditSheets(emptySheetInput());
    setEditNotes('');
    setOpeningEditOpen(false);
    setOpeningEditValue('');
    setOpeningEditNotes('');
    setDepositOpen(false);
    setCountOpen(false);
    setReopened(false);
    setRecheckFailed(false);
    setRecheckUnavailable(false);
  }, [date]);

  /* API が当日データを読み終えてから復元する。確定レコードを知らないうちに戻すと、
     保存済みの日へ古い実測を一瞬復活させるため。 */
  useEffect(() => {
    if (loadedDate !== date || draftReadyDate === date) return;
    const draft = loadDailyCashSettlementDraft(date);
    if (draft) {
      if (draft.opening) {
        setOpeningEditValue(draft.opening.value);
        setOpeningEditNotes(draft.opening.notes ?? '');
        setOpeningEditOpen(true);
      }
      if (draft.deposit) {
        setDepositSheets(draft.deposit.sheets);
        setDepositNotes(draft.deposit.notes);
        setDepositOpen(draft.deposit.open);
      }
      if (draft.depositEdit && deposits.some((item) => item.id === draft.depositEdit?.id)) {
        setEditingDepositId(draft.depositEdit.id);
        setEditSheets(draft.depositEdit.sheets);
        setEditNotes(draft.depositEdit.notes);
      }
      const currentClosedAt = existingCount?.closedAt ?? null;
      if (draft.count?.baseClosedAt === currentClosedAt) {
        setCountSheets(draft.count.sheets);
        setCountNotes(draft.count.notes);
        setCountOpen(draft.count.open);
        setReopened(draft.count.reopened);
      } else if (draft.count) {
        // 別の締め結果が既に成立している。古い実測だけを除き、他の入力は残す。
        saveDailyCashSettlementDraft(date, { ...draft, count: undefined });
      }
    }
    setDraftReadyDate(date);
  }, [date, deposits, draftReadyDate, existingCount, loadedDate]);

  /* 入力ごとに即時保存。デバウンスしないのは「入力直後に戻る/手勢」で抜けても
     その1文字を失わないため。空になった部品は保存しない。 */
  useEffect(() => {
    if (draftReadyDate !== date) return;
    const draft: DailyCashSettlementDraft = {
      savedAt: Date.now(),
      opening: openingDirty
        ? { value: openingEditValue, notes: openingEditNotes }
        : undefined,
      deposit: depositTotal > 0 || depositNotes.trim() !== ''
        ? { sheets: depositSheets, notes: depositNotes, open: depositOpen }
        : undefined,
      depositEdit: hasUnsavedDepositEdit && editingDepositId !== null
        ? { id: editingDepositId, sheets: editSheets, notes: editNotes }
        : undefined,
      count: !alreadySettled && (hasCountInput || countNotes.trim() !== '')
        ? {
            sheets: countSheets,
            notes: countNotes,
            open: countOpen,
            reopened,
            baseClosedAt: existingCount?.closedAt ?? null,
          }
        : undefined,
    };
    saveDailyCashSettlementDraft(date, draft);
  }, [alreadySettled, openingDirty, countNotes, countOpen, countSheets, date,
    depositNotes, depositOpen, depositSheets, depositTotal, editSheets, editNotes,
    draftReadyDate, editingDepositId, existingCount?.closedAt, hasCountInput, hasUnsavedDepositEdit,
    openingEditNotes, openingEditOpen, openingEditValue, reopened]);

  /* ── 日タブ ─────────────────────────────────────────────────── */
  const tabScrollerRef = useRef<HTMLDivElement>(null);
  const dayTabs = useMemo(() => monthTabDays(ym, today, monthActivity), [ym, today, monthActivity]);

  useEffect(() => {
    const scroller = tabScrollerRef.current;
    if (!scroller) return;
    const revealSelectedDay = () => {
      const selected = scroller.querySelector<HTMLElement>(`[data-day-tab="${date}"]`);
      if (!selected) return;
      const track = scroller.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      if (track.width <= 0 || (tab.left >= track.left && tab.right <= track.right)) return;
      // Move only this calendar strip. Resizing must not change the date or scroll the whole page.
      scroller.scrollTo?.({ left: scroller.scrollLeft + tab.left - track.left - (track.width - tab.width) / 2, behavior: 'instant' });
    };
    revealSelectedDay();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(revealSelectedDay);
    observer?.observe(scroller);
    window.addEventListener('resize', revealSelectedDay);
    return () => { observer?.disconnect(); window.removeEventListener('resize', revealSelectedDay); };
  }, [date, dayTabs, loading, readBlocked]);

  const requestDateChange = (nextDate: string) => {
    if (nextDate === date) return;
    requestNavigation(() => setDate(nextDate));
  };
  const goToday = () => requestDateChange(today);
  const jumpToMonth = (nextYm: string) => {
    if (!nextYm) return;
    requestDateChange(pickDayForMonth(nextYm, today));
  };
  const goShiftDay = (delta: -1 | 1) => {
    if (!canShiftSettlementDay(date, delta, today)) return;
    requestDateChange(shiftSettlementDay(date, delta));
  };

  const discardDraftAndNavigate = () => {
    const proceed = pendingNavigation;
    clearDailyCashSettlementDraft(date);
    setDraftReadyDate(null);
    setPendingNavigation(null);
    proceed?.();
  };

  const busy = loading && !!summary;
  const skeleton = (w: string) => <Skeleton className={`inline-block align-middle h-5 ${w}`} />;

  /* ── 初回読み込み ─────────────────────────────────────────── */
  if (loading && !summary && !readBlocked) {
    return (
      <div className="max-w-[1100px] mx-auto">
        <PageHeader title={t('dailySettlement.title')} subtitle={t('dailySettlement.subtitle')} />
        <div
          role="status"
          aria-label={t('dailySettlement.loadingAria')}
          className="px-4 md:px-6 py-10 text-center text-content-secondary text-sm"
        >
          {t('dailySettlement.loadingAria')}
        </div>
      </div>
    );
  }

  /* ── 差額チップ（貼付き帯の右端・押せない） ───────────────────── */
  // 差額の色: 合っている＝緑・多い＝琥珀・少ない＝赤。色だけに頼らず記号と文でも言う（cashDifferenceWord）
  const diffWord = difference === null ? null : cashDifferenceWord(difference);
  const chipTone = diffWord === null
    ? 'text-content-tertiary'
    : diffWord.tone === 'match' ? 'accent-emerald' : diffWord.tone === 'over' ? 'accent-amber' : 'accent-red';
  const chipText = diffWord === null
    ? '—'
    : diffWord.tone === 'match' ? `✓ ${formatSignedYen(0)}` : `${diffWord.mark} ${formatSignedYen(difference ?? 0)}`;

  const statusBadge = (() => {
    if (!status) return null;
    if (status.kind === 'open') {
      return <Badge variant="amber" size="sm">{t('dailySettlement.status.open')}</Badge>;
    }
    if (status.kind === 'closed-stale') {
      return <Badge variant="red" size="sm">{t('dailySettlement.status.stale')}</Badge>;
    }
    if (status.kind === 'closed') {
      return (
        <Badge variant="gray" size="sm">
          {t('dailySettlement.status.closed', {
            time: fmtTime(status.closedAt), operator: status.closedBy || '-',
          })}
        </Badge>
      );
    }
    return null;
  })();

  // 手で決めた日は「繰り越し」と言わない（筆算の注記にも同じ文を使う）
  const carryNote = opening.manual
    ? t('dailySettlement.opening.manualNote')
    : opening.empty
      ? t('dailySettlement.opening.emptyNote')
      : strip?.kind === 'tracked' && strip.carryDate
      ? t('dailySettlement.opening.fromDate', { date: strip.carryDate })
      : t('dailySettlement.opening.noBaseline');

  /* 締め忘れの空白（後端の prevCloseWarning）。これを描かないと、
     土曜を締め忘れて月曜に開いただけで数百万の偽の赤字が出る。
     文面は後端が作る（「9月2日の締め以降、9月3日〜9月4日に現金の動きがあります」）*/
  const carryStaleWarning = terms?.carryStale ? (summary?.prevCloseWarning ?? '') : '';
  const missingSettlementDay = carryStaleWarning
    ? firstMissingSettlementDay(summary?.openingBalanceDate, date)
    : null;

  const cashOutTotal = (terms?.cashSlipPayments ?? 0) + (terms?.cashPayablePayments ?? 0);
  const nonCashTotal = nonCashEntries.reduce((s, e) => s + (e.amount ?? 0), 0);

  const differenceWord = (() => {
    if (!verification) return '';
    if (verification.baseline === 'none') return t('dailySettlement.verify.noBaselineNote');
    if (verification.baseline === 'stale') return t('dailySettlement.verify.carryStaleNote');
    if (verification.difference === null) return t('dailySettlement.verify.notCounted');
    // 大王 09-27「保留正负号的数学表达，同时括号里提示我：按理说应该是 0，你现在钱多了／钱少了」
    const w = cashDifferenceWord(verification.difference);
    return `${w.mark} ${t(w.key, { amount: formatYen(w.amount) })}`;
  })();

  const settleCtaLabel = difference === null
    ? t('dailySettlement.settle.submit')
    : difference === 0
      ? t('dailySettlement.settle.submitClean')
      : t('dailySettlement.settle.submitDiff', { diff: formatSignedYen(difference) });

  const chevron = (open: boolean) => (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      className={`w-3 h-3 shrink-0 text-content-tertiary transition-transform ${open ? 'rotate-180' : ''}`}
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
    </svg>
  );

  return (
    <div className="system-page" data-system-page="DailyCashSettlementPage"><div className="max-w-[1100px] mx-auto max-md:pb-20">
      <PageHeader
        title={t('dailySettlement.title')}
        beforeBackNavigate={requestNavigation}
        subtitle={isTodayView
          ? t('dailySettlement.subtitle')
          : t('dailySettlement.subtitlePast', { date: dayLabel })}
        actions={(
          <>
            {!isTodayView && (
              <Button variant="ghost" size="sm" onClick={goToday}>
                {t('dailySettlement.date.today')}
              </Button>
            )}
            <MonthButton
              value={ym} max={today.slice(0, 7)} ariaLabel={t('ledger.range.pickMonth')}
              onChange={jumpToMonth}
              className="system-caption system-number px-2 py-1 rounded-lg border border-line bg-surface-card text-2xs font-semibold text-content tabular-nums max-md:min-h-touch max-md:inline-flex max-md:items-center"
            >
              {ym}
            </MonthButton>
            <Link
              to={`/ledger?ym=${ym}`}
              className="inline-flex items-center px-3 py-1.5 rounded-lg text-sm font-medium text-content hover:bg-surface-hover max-md:min-h-touch"
            >
              {t('dailySettlement.link.monthTotal')} ›
            </Link>
          </>
        )}
      />

      <div className="px-4 md:px-6">
        {/* ── 貼付き日タブ帯。Excel のシートタブの直訳 ───────────── */}
        <div className="sticky top-0 z-sticky -mx-4 px-4 py-2 md:-mx-6 md:px-6 bg-surface-content/95 backdrop-blur supports-[backdrop-filter]:bg-surface-content/80 border-b border-line">
          <div className="flex items-center gap-2">
            {/* 1日ずつ動く手段。月ピッカーだけにすると、月初から前月末へ行くのに
                2段構えになり、input[type=month] を実装していない環境（デスクトップ
                Safari）では表示中の月から一歩も出られなくなる。
                /ledger も /petty-cash も ← → を併置している（査読 2026-09-02）*/}
            <button
              type="button"
              onClick={() => goShiftDay(-1)}
              aria-label={t('dailySettlement.date.prevDay')}
              className={`system-action ${// 手機では幅も 48px にする（ui/Button の md と同じ `max-md:min-w-touch` の形）。
              // PC は 36px —— 日タブの横幅予算を食わないため
              'shrink-0 w-9 max-md:w-touch min-h-touch rounded-lg flex items-center justify-center text-content-secondary hover:bg-surface-hover hover:text-content disabled:opacity-30 disabled:pointer-events-none'}`}
            >
              <span aria-hidden className="text-lg leading-none">‹</span>
            </button>
            <div
              ref={tabScrollerRef}
              className="flex-1 min-w-0 overflow-x-auto flex items-stretch gap-0.5 motion-safe:scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {dayTabs.map((d) => {
                const selected = d.date === date;
                return (
                  <button
                    key={d.date}
                    type="button"
                    data-day-tab={d.date}
                    onClick={() => requestDateChange(d.date)}
                    disabled={d.isFuture}
                    aria-pressed={selected}
                    aria-label={t('dailySettlement.date.dayTabAria', {
                      date: formatDayLabel(d.date),
                    })}
                    className={`system-action ${[
                      'shrink-0 w-touch min-h-touch rounded-lg flex flex-col items-center justify-center transition-colors',
                      // 実心塗りにしない —— 実心は確定 CTA の1個だけ（配色憲法①）。
                      // 選択は無彩の輪郭＋地色＋太字で示す
                      selected
                        ? 'bg-surface-alt text-content font-bold ring-2 ring-inset ring-content-secondary'
                        : 'text-content-secondary hover:bg-surface-hover hover:text-content',
                      d.isToday && !selected ? 'ring-1 ring-inset ring-line-strong' : '',
                      'disabled:opacity-30 disabled:pointer-events-none',
                    ].join(' ')}`}
                  >
                    <span className="system-number text-sm font-bold tabular-nums leading-none">{d.day}</span>
                    <span className={`text-3xs leading-none mt-0.5 ${selected ? '' : 'text-content-tertiary'}`}>
                      {t(WEEKDAY_KEYS[d.weekday])}
                    </span>
                    <span
                      aria-hidden
                      className={`h-[3px] w-4 rounded-full mt-0.5 ${d.hasActivity
                        ? (selected ? 'bg-content-secondary' : 'bg-content-tertiary/60')
                        : 'bg-transparent'}`}
                    />
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => goShiftDay(1)}
              disabled={!canShiftSettlementDay(date, 1, today)}
              aria-label={t('dailySettlement.date.nextDay')}
              className={`system-action ${// 手機では幅も 48px にする（ui/Button の md と同じ `max-md:min-w-touch` の形）。
              // PC は 36px —— 日タブの横幅予算を食わないため
              'shrink-0 w-9 max-md:w-touch min-h-touch rounded-lg flex items-center justify-center text-content-secondary hover:bg-surface-hover hover:text-content disabled:opacity-30 disabled:pointer-events-none'}`}
            >
              <span aria-hidden className="text-lg leading-none">›</span>
            </button>
            <span
              className={`system-caption system-number shrink-0 max-w-[7rem] truncate rounded-lg px-2 py-1 text-2xs font-bold tabular-nums ${chipTone}`}
            >
              {chipText}
            </span>
          </div>
        </div>

        {/* ── 帳面カード1枚 ─────────────────────────────────────── */}
        <div
          aria-busy={busy}
          className="system-panel mt-3 bg-surface-card rounded-2xl border border-line shadow-sm overflow-hidden"
        >
          {readBlocked ? (
            <div className="p-5">
              <Alert variant="warning">{t('dailySettlement.gate.readBlocked')}</Alert>
            </div>
          ) : loadError ? (
            <div className="p-5 space-y-3">
              <Alert variant="error">{t('dailySettlement.loadError')}</Alert>
              <Button variant="secondary" onClick={() => void load()}>
                {t('dailySettlement.loadRetry')}
              </Button>
            </div>
          ) : (
            <>
              {writeRetired && (
                <div className="p-4 border-b border-line">
                  <Alert variant="error">{t('dailySettlement.gate.writeRetired')}</Alert>
                </div>
              )}

              {carryStaleWarning && (
                <div className="p-4 border-b border-line space-y-3">
                  {/* 文面は後端が作る。差額を出さない理由そのものは
                      筆算の直下（differenceWord）で言うので、ここでは繰り返さない */}
                  <Alert variant="warning">{carryStaleWarning}</Alert>
                  {missingSettlementDay && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => requestDateChange(missingSettlementDay)}
                    >
                      {t('dailySettlement.gap.resume', { date: formatDayLabel(missingSettlementDay) })}
                    </Button>
                  )}
                </div>
              )}

              {recheckFailed && (
                <div className="p-4 border-b border-line">
                  <Alert variant="warning">{t('dailySettlement.settle.recheckFailed')}</Alert>
                </div>
              )}

              {recheckUnavailable && (
                <div className="p-4 border-b border-line">
                  <Alert variant="warning">{t('dailySettlement.settle.recheckUnavailable')}</Alert>
                </div>
              )}

              {/* ── 表紙行 ─────────────────────────────────────── */}
              <div className="px-5 py-4 flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-line">
                <div className="flex items-baseline gap-2 min-w-0">
                  <h2 className="text-lg md:text-xl font-bold text-content">{dayLabel}</h2>
                  {statusBadge}
                </div>
                <div className="ml-auto flex items-baseline gap-2">
                  <span className="system-caption text-2xs font-semibold text-content-secondary">
                    {t('dailySettlement.opening.label')}
                  </span>
                  {opening.manual && (
                    <Badge variant="amber" size="sm">{t('dailySettlement.opening.manualBadge')}</Badge>
                  )}
                  <span className="system-number text-2xl font-bold tabular-nums text-content" data-testid="daily-opening-amount">
                    {busy ? skeleton('w-24') : formatYen(autoOpeningBalance)}
                  </span>
                  {writable && !openingEditOpen && (
                    <Button variant="ghost" size="sm" onClick={openOpeningEdit}>
                      {t('dailySettlement.opening.edit')}
                    </Button>
                  )}
                </div>
                <p className="system-note w-full text-2xs text-content-tertiary">{carryNote}</p>
                {opening.empty && writable && (
                  <div className="w-full mt-1 flex flex-wrap items-center gap-2" data-testid="daily-opening-empty">
                    <Alert variant="warning">
                      {t('dailySettlement.opening.emptyWarning', { carried: formatYen(opening.carried) })}
                    </Alert>
                    {!openingEditOpen && (
                      <Button variant="primary" size="sm" onClick={openOpeningEdit}>
                        {t('dailySettlement.opening.emptyAction')}
                      </Button>
                    )}
                  </div>
                )}
                {/* 手で決めた日は「前回の実測との差」と「誰が決めたか」を必ず見せる ——
                    自由入力にした代価（金が合わなくなった日を後で追いにくい）を埋める控え */}
                {opening.manual && (
                  <p className="system-note w-full text-2xs text-amber-700 dark:text-amber-300 tabular-nums" data-testid="daily-opening-diff">
                    {opening.diff === 0
                      ? t('dailySettlement.opening.sameAsCarry', { carried: formatYen(opening.carried) })
                      : t('dailySettlement.opening.diffFromCarry', {
                          carried: formatYen(opening.carried), diff: formatSignedYen(opening.diff),
                        })}
                    {opening.setBy ? ` · ${t('dailySettlement.opening.setBy', { name: opening.setBy })}` : ''}
                    {opening.notes ? ` · ${opening.notes}` : ''}
                  </p>
                )}
                {writable && openingEditOpen && (
                  <div className="w-full mt-2 space-y-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoFocus
                      value={openingEditValue}
                      onChange={(e) => setOpeningEditValue(e.target.value)}
                      aria-label={t('dailySettlement.opening.label')}
                      className="system-field system-number w-full border border-line rounded-lg px-3 min-h-touch text-xl font-bold tabular-nums bg-surface-input text-content   "
                    />
                    <input
                      type="text"
                      value={openingEditNotes}
                      maxLength={200}
                      onChange={(e) => setOpeningEditNotes(e.target.value)}
                      placeholder={t('dailySettlement.opening.notesPlaceholder')}
                      aria-label={t('dailySettlement.opening.notesPlaceholder')}
                      className="system-field w-full border border-line rounded-lg px-3 min-h-touch text-base md:text-sm bg-surface-input text-content   "
                    />
                    <p className="system-note text-2xs text-content-tertiary">
                      {t('dailySettlement.opening.editHint', { carried: formatYen(opening.carried) })}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        disabled={openingAdjustSubmitting}
                        onClick={() => setOpeningEditOpen(false)}
                      >
                        {t('dailySettlement.cancel')}
                      </Button>
                      {opening.manual && (
                        <Button
                          variant="ghost"
                          disabled={openingAdjustSubmitting}
                          onClick={() => void revertOpening()}
                        >
                          {t('dailySettlement.opening.revert')}
                        </Button>
                      )}
                      <Button
                        variant="primary"
                        disabled={openingAdjustSubmitting}
                        onClick={submitOpeningAdjust}
                      >
                        {openingAdjustSubmitting
                          ? t('dailySettlement.opening.editSaving')
                          : t('dailySettlement.opening.editSave')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              {/* ── 二段組（縦罫はこの1本だけ） ─────────────────── */}
              <div className="md:grid md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] md:divide-x md:divide-line">
                <section>
                  {/* 入金 — 現金支払の明細より上（Q-20260926-16 ②）。1 件ずつ・金種まで見せる（①）。
                      大王「每一笔存入都要看清面额、枚数、金额，不要合并」 */}
                  {/* 見出し＝開け閉めの釦（入金がある日だけ）。畳んでも「入金 N 件 ¥合計」は見える。
                      「入金を記録する」は下に別にあるので、畳んだままでも記録できる */}
                  <button
                    type="button"
                    onClick={deposits.length > 0 ? toggleDepositList : undefined}
                    disabled={deposits.length === 0}
                    aria-expanded={deposits.length > 0 ? depositListOpen : undefined}
                    data-testid="daily-deposit-toggle"
                    className="system-action w-full px-5 py-2.5 min-h-touch bg-surface-alt border-b border-line flex items-baseline gap-3 text-left enabled:hover:bg-surface-hover disabled:cursor-default"
                  >
                    <span className="text-sm font-semibold text-content">
                      {t('dailySettlement.deposit.title')}
                    </span>
                    {deposits.length > 0 && (
                      <span className="system-caption system-number text-2xs text-content-tertiary tabular-nums">
                        {t('dailySettlement.verify.count', { count: String(deposits.length) })}
                      </span>
                    )}
                    <span className="system-number ml-auto text-base font-bold tabular-nums text-content">
                      {formatYen(scopedTotal)}
                    </span>
                    {deposits.length > 0 && <span className="self-center">{chevron(depositListOpen)}</span>}
                  </button>
                  {opening.legacyExcluded > 0 && (
                    <p className="system-note px-5 py-2 text-2xs accent-amber border-b border-line" data-testid="daily-legacy-opening-excluded">
                      {t('dailySettlement.deposit.legacyExcluded', { amount: formatYen(opening.legacyExcluded) })}
                    </p>
                  )}

                  {deposits.length === 0 ? (
                    <p className="system-note px-5 py-3 text-2xs text-content-tertiary border-b border-line">
                      {t('dailySettlement.deposit.empty')}
                    </p>
                  ) : !depositListOpen && editingDepositId === null ? null : (
                    <div className="divide-y divide-line border-b border-line" data-testid="daily-deposit-list">
                      {deposits.map((d) => {
                        if (editingDepositId === d.id) {
                          const legacyEdit = isLegacyDepositWithoutBreakdown(d) && totalSheets(editSheets) === 0;
                          const editTotal = legacyEdit ? d.amount : totalAmount(editSheets);
                          return (
                            <div key={d.id} className="bg-surface-alt/40">
                              <p className="system-note px-5 pt-2.5 text-2xs text-content-secondary">
                                {isLegacyDepositWithoutBreakdown(d)
                                  ? t('dailySettlement.deposit.editHintLegacy', { time: fmtTime(d.depositTime), amount: formatYen(d.amount) })
                                  : t('dailySettlement.deposit.editHint', { time: fmtTime(d.depositTime) })}
                              </p>
                              <DenominationGrid
                                value={editSheets}
                                onChange={setSheetField(setEditSheets)}
                                onStep={stepSheetField(setEditSheets)}
                                accent="emerald"
                                showBundleHint
                              />
                              <div className="px-5 py-2.5 flex flex-col gap-2 border-t border-line">
                                <div className="flex items-baseline justify-between gap-3">
                                  <span className="system-caption text-2xs font-semibold text-content-secondary">
                                    {t('dailySettlement.deposit.title')}
                                  </span>
                                  <span className={`system-number text-xl font-bold tabular-nums ${editTotal > 0 ? 'text-content' : 'text-content-tertiary'}`}>
                                    {formatYen(editTotal)}
                                  </span>
                                </div>
                                <input
                                  type="text"
                                  value={editNotes}
                                  onChange={(e) => setEditNotes(e.target.value)}
                                  placeholder={t('dailySettlement.deposit.notesPlaceholder')}
                                  aria-label={t('dailySettlement.deposit.notesPlaceholder')}
                                  className="system-field w-full border border-line rounded-lg px-3 min-h-touch text-base md:text-sm bg-surface-input text-content   "
                                />
                                <div className="flex items-center justify-end gap-2">
                                  <Button variant="ghost" size="sm" onClick={() => setEditingDepositId(null)}>
                                    {t('ui.common.cancel')}
                                  </Button>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={editSubmitting}
                                    onClick={submitEditDeposit}
                                  >
                                    {t('ui.common.save')}
                                  </Button>
                                </div>
                              </div>
                            </div>
                          );
                        }
                        const lines = depositBreakdownLines(d);
                        return (
                          <div key={d.id} className="px-5 py-2.5" data-testid="daily-deposit-row">
                            <div className="flex items-baseline gap-3">
                              <span className="system-caption system-number shrink-0 text-2xs text-content-tertiary tabular-nums">
                                {fmtTime(d.depositTime)}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-xs text-content-secondary">
                                {d.notes !== OPENING_ADJUST_NOTE ? d.notes : ''}
                                {d.notes === OPENING_ADJUST_NOTE && (
                                  <Badge variant="gray" size="sm">
                                    {t('dailySettlement.opening.editNote')}
                                  </Badge>
                                )}
                              </span>
                              <span className="system-number shrink-0 text-sm font-semibold tabular-nums text-content">
                                {formatYen(d.amount)}
                              </span>
                            </div>
                            {lines.length > 0 ? (
                              <ul className="mt-1.5 flex flex-wrap gap-1.5" data-testid="daily-deposit-breakdown">
                                {lines.map((l) => (
                                  <li
                                    key={l.key}
                                    className="system-number rounded-md border border-line bg-surface-alt px-2 py-0.5 text-2xs text-content tabular-nums"
                                  >
                                    {t('dailySettlement.deposit.breakdownLine', {
                                      label: l.label,
                                      sheets: String(l.sheets),
                                      bundle: l.bundleText !== `${l.sheets}枚` ? `（${l.bundleText}）` : '',
                                      amount: formatYen(l.amount),
                                    })}
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <p className="system-note mt-1 text-2xs text-content-tertiary">
                                {t('dailySettlement.deposit.noBreakdown')}
                              </p>
                            )}
                            {writable && (
                              <div className="mt-1 flex items-center justify-end gap-1">
                                {/* 権限の門は置かない — 大王の裁定 2026-09-02。
                                    同じ3人で回す現場で、打ち間違いを直せないほうが危ない。
                                    追跡は cash_audit_log が同一トランザクションで持つ */}
                                <Button variant="ghost" size="sm" onClick={() => startEditDeposit(d)}>
                                  {t('dailySettlement.deposit.editCta')}
                                </Button>
                                <Button variant="ghost" size="sm" onClick={() => setDepositToDelete(d)}>
                                  {t('dailySettlement.deposit.delete')}
                                </Button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* 入金を記録する（金種で入力）。畳んでおき、押したら開く */}
                  {writable && (
                    <>
                      <button
                        type="button"
                        onClick={() => setDepositOpen((v) => !v)}
                        aria-expanded={depositOpen}
                        className="system-action w-full px-5 py-2.5 min-h-touch border-b border-line flex items-baseline gap-3 text-left text-sm font-semibold text-content-secondary hover:bg-surface-hover"
                      >
                        {t('dailySettlement.deposit.addOpen')}
                        <span className="ml-auto">{chevron(depositOpen)}</span>
                      </button>
                      {depositOpen && (
                        <>
                          <DenominationGrid
                            value={depositSheets}
                            onChange={setSheetField(setDepositSheets)}
                            onStep={stepSheetField(setDepositSheets)}
                            accent="emerald"
                            showBundleHint
                            onLastFieldNext={() => depositNotesRef.current?.focus()}
                          />
                          <div className="flex items-baseline justify-between gap-3 px-5 py-3 border-t border-line bg-surface-alt">
                            <span className="system-caption text-2xs font-semibold text-content-secondary">
                              {t('dailySettlement.deposit.title')}
                            </span>
                            <span className="text-right">
                              <span className={`system-number block text-xl font-bold tabular-nums ${depositTotal > 0 ? 'text-content' : 'text-content-tertiary'}`}>
                                {formatYen(depositTotal)}
                              </span>
                              {depositSheetCount > 0 && (
                                <span className="system-caption system-number block text-2xs text-content-tertiary tabular-nums">
                                  {t('dailySettlement.verify.sheets', { count: String(depositSheetCount) })}
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="p-4 space-y-3">
                            <input
                              ref={depositNotesRef}
                              type="text"
                              value={depositNotes}
                              onChange={(e) => setDepositNotes(e.target.value)}
                              placeholder={t('dailySettlement.deposit.notesPlaceholder')}
                              aria-label={t('dailySettlement.deposit.notesPlaceholder')}
                              className="system-field w-full border border-line rounded-lg px-3 min-h-touch text-base md:py-2.5 md:text-sm bg-surface-input text-content   "
                            />
                            {/* 実心塗りにしない —— 1画面の実心は確定 CTA の1個だけ
                                （配色憲法①）。入金の記録はその画面の主決定ではない */}
                            <Button
                              variant="secondary"
                              className="w-full rounded-xl font-semibold text-sm"
                              disabled={depositSubmitting}
                              onClick={submitDeposit}
                            >
                              {depositSubmitting
                                ? t('dailySettlement.deposit.submitting')
                                : t('dailySettlement.deposit.submit')}
                            </Button>
                          </div>
                        </>
                      )}
                    </>
                  )}


                  {/* 現金支払の明細 */}
                  <button
                    type="button"
                    onClick={() => setEntriesOpen((v) => !v)}
                    aria-expanded={entriesOpen}
                    className="system-action w-full px-5 py-2.5 min-h-touch bg-surface-alt border-b border-line flex items-baseline gap-3 text-left hover:bg-surface-hover"
                  >
                    <span className="text-sm font-semibold text-content">
                      {t('dailySettlement.entries.title')}
                    </span>
                    {entries !== null && (
                      <span className="system-caption system-number text-2xs text-content-tertiary tabular-nums">
                        {t('dailySettlement.verify.count', { count: String(cashEntries.length) })}
                      </span>
                    )}
                    <span className="system-number ml-auto text-base font-bold tabular-nums text-content">
                      {busy ? skeleton('w-20') : formatYen(cashOutTotal)}
                    </span>
                    {chevron(entriesOpen)}
                  </button>

                  {entriesOpen && (
                    <>
                      {entriesFailed ? (
                        <div className="px-5 py-3 flex items-center gap-3">
                          <span className="system-caption text-2xs text-content-secondary">
                            {t('dailySettlement.entries.loadFailed')}
                          </span>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setEntriesReloadKey((k) => k + 1)}
                          >
                            {t('dailySettlement.entries.retry')}
                          </Button>
                        </div>
                      ) : entries === null ? (
                        // 読み込み中を「明細なし」と見せない
                        <p role="status" className="system-note px-5 py-3 text-2xs text-content-tertiary">
                          {t('ui.loadGate.slow')}
                        </p>
                      ) : cashEntries.length === 0 ? (
                        <p className="system-note px-5 py-3 text-2xs text-content-tertiary">
                          {t('dailySettlement.entries.empty')}
                        </p>
                      ) : (
                        <div className="divide-y divide-line">
                          {cashEntries.map((e, i) => (
                            <div key={e.id} className="px-5 py-2 md:py-1.5 flex items-baseline gap-3">
                              <span className="system-caption system-number w-8 shrink-0 text-right text-2xs text-content-tertiary tabular-nums">
                                {e.daySeq ?? i + 1}
                              </span>
                              <span className="min-w-0 flex-1 truncate">
                                <span className="system-caption text-xs font-medium text-content">{e.customerName}</span>{' '}
                                <span className="system-caption text-xs text-content-secondary">{ledgerSummaryTail(e)}</span>
                                {(() => {
                const mark = ledgerDeductionMark(e);
                return mark ? (
                  <span
                    title={mark.title}
                    className="ml-1 whitespace-nowrap rounded border border-amber-300 bg-amber-50 px-1 text-[10px] font-bold text-amber-700 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-300"
                  >{mark.label}</span>
                ) : null;
              })()}
                              </span>
                              <span className="system-number shrink-0 text-sm font-semibold tabular-nums text-content">
                                {formatYen(e.amount)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {nonCashEntries.length > 0 && (
                        <div className="px-5 py-2 border-t border-line flex items-center gap-2">
                          <Badge variant="amber" size="sm">
                            {t('dailySettlement.entries.nonCash', {
                              count: String(nonCashEntries.length),
                              amount: formatYen(nonCashTotal),
                            })}
                          </Badge>
                          <span className="system-caption text-2xs text-content-tertiary">
                            {t('dailySettlement.entries.nonCashNote')}
                          </span>
                        </div>
                      )}
                    </>
                  )}

                  {/* 小計ブロック — 筆算と同じ右揃え */}
                  <div className="px-5 py-2.5 bg-surface-alt border-t border-line space-y-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="system-caption text-2xs font-semibold text-content-secondary">
                        {t('dailySettlement.entries.subtotal')}
                      </span>
                      <span className="system-number text-sm font-semibold tabular-nums text-content">
                        {formatYen(terms?.cashSlipPayments ?? 0)}
                      </span>
                    </div>
                    {terms?.showPayableTerm && (
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="system-caption text-2xs font-semibold text-content-secondary">
                          {t('dailySettlement.entries.payableCashRow')}
                        </span>
                        <span className="system-number text-sm font-semibold tabular-nums text-content">
                          {formatYen(terms.cashPayablePayments)}
                        </span>
                      </div>
                    )}
                    <div className="flex items-baseline justify-between gap-3 border-t border-line pt-1">
                      <span className="system-caption text-2xs font-semibold text-content-secondary">
                        {t('dailySettlement.entries.total')}
                      </span>
                      <span className="system-number text-base font-bold tabular-nums text-content">
                        {formatYen(cashOutTotal)}
                      </span>
                    </div>
                  </div>

                </section>

                {/* ── 右段: 手元の現金（実測） ─────────────────── */}
                <section ref={settlementSectionRef} className="max-md:border-t max-md:border-line">
                  <div className="px-5 py-2.5 bg-surface-alt border-b border-line">
                    <h3 className="system-section-title text-sm font-semibold text-content">{t('dailySettlement.settle.title')}</h3>
                    <p className="system-note text-2xs text-content-secondary">{t('dailySettlement.settle.subtitle')}</p>
                  </div>

                  {alreadySettled ? (
                    <div className="p-5 space-y-3">
                      <p className="text-sm text-content">
                        {t('dailySettlement.settle.alreadySettled', {
                          time: fmtTime(existingCount?.closedAt ?? ''),
                        })}
                      </p>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="system-caption text-2xs font-semibold text-content-secondary">
                          {t('dailySettlement.settle.countedLabel')}
                        </span>
                        <span className="system-number text-xl font-bold tabular-nums text-content">
                          {formatYen(existingCount?.countedTotal ?? 0)}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => setCountOpen((v) => !v)}
                        aria-expanded={countOpen}
                        className="system-action w-full min-h-touch flex items-center gap-2 text-left text-2xs font-semibold text-content-secondary hover:text-content"
                      >
                        {t('dailySettlement.settle.countedBreakdown')}
                        {chevron(countOpen)}
                      </button>
                      {countOpen && existingCount && (
                        <div className="divide-y divide-line border-y border-line">
                          {DENOMINATIONS.map((den) => {
                            const sheets = parseSheets(toSheetInput(existingCount)[den.key]);
                            if (sheets <= 0) return null;
                            return (
                              <div key={den.key} className="py-1.5 flex items-baseline gap-3">
                                <span className="system-caption flex-1 text-2xs text-content-secondary">{den.label}</span>
                                <span className="system-caption system-number w-16 text-right text-2xs tabular-nums text-content-secondary">
                                  {t('dailySettlement.verify.sheets', { count: String(sheets) })}
                                </span>
                                <span className="system-caption system-number w-24 text-right text-2xs font-semibold tabular-nums text-content">
                                  {formatYen(sheets * den.value)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {existingCount?.notes && (
                        <p className="system-note accent-amber-bg accent-amber-border border rounded-lg px-3 py-2 text-2xs text-content">
                          {existingCount.notes}
                        </p>
                      )}
                      {writable && (
                        <Button
                          variant="secondary"
                          className="w-full"
                          onClick={() => setReopenConfirming(true)}
                        >
                          {t('dailySettlement.settle.reopen')}
                        </Button>
                      )}
                    </div>
                  ) : writable ? (
                    <>
                      <DenominationGrid
                        value={countSheets}
                        onChange={setSheetField(setCountSheets)}
                        onStep={stepSheetField(setCountSheets)}
                        accent="purple"
                        onLastFieldNext={() => countNotesRef.current?.focus()}
                      />
                      <div className="flex items-baseline justify-between gap-3 px-5 py-3 border-t border-line bg-surface-alt">
                        <span className="system-caption text-2xs font-semibold text-content-secondary">
                          {t('dailySettlement.settle.countedLabel')}
                        </span>
                        <span className="system-number text-xl font-bold tabular-nums text-content">
                          {formatYen(countedTotal)}
                        </span>
                      </div>
                      <div className="p-4 space-y-2 border-t border-line">
                        {/* バッジは label の外に置く — 中に入れると入力欄の
                            アクセシブル名が「差額の説明 必須」に化ける */}
                        <div className="flex items-center gap-2">
                          <label
                            htmlFor="daily-settlement-notes"
                            className="text-2xs font-semibold text-content-secondary"
                          >
                            {t('dailySettlement.settle.notesLabel')}
                          </label>
                          {difference !== null && difference !== 0 && (
                            <Badge variant="amber" size="sm">
                              {t('cashDialog.safeFinalize.required')}
                            </Badge>
                          )}
                        </div>
                        <input
                          id="daily-settlement-notes"
                          ref={countNotesRef}
                          type="text"
                          value={countNotes}
                          onChange={(e) => setCountNotes(e.target.value)}
                          placeholder={t('dailySettlement.settle.notesPlaceholder')}
                          className="system-field w-full border border-line rounded-lg px-3 min-h-touch text-base md:py-2.5 md:text-sm bg-surface-input text-content   "
                        />
                      </div>
                    </>
                  ) : null}
                </section>
              </div>

              {/* ── 検算行 ＝ 縦の筆算 ─────────────────────────── */}
              <div className="border-t-2 border-line-strong bg-surface-alt px-5 py-4 md:py-5">
                <div className="grid grid-cols-[1fr_1.25rem_auto] items-baseline gap-x-2 gap-y-2">
                  <span className={LABEL}>{opening.manual ? t('dailySettlement.opening.label') : t('dailySettlement.verify.opening')}</span>
                  <span className={OP} />
                  <span className={TERM}>{busy ? skeleton('w-20') : formatYen(terms?.opening ?? 0)}</span>
                  <span className={SUB}>{carryNote}</span>

                  {terms?.showDepositTerm && (
                    <>
                      <span className={LABEL}>{t('dailySettlement.verify.deposit')}</span>
                      <span className={OP}>＋</span>
                      <span className={TERM}>{formatYen(terms.deposits)}</span>
                    </>
                  )}

                  <span className={LABEL}>{t('dailySettlement.verify.cashOut')}</span>
                  <span className={OP}>−</span>
                  <span className={TERM}>{busy ? skeleton('w-20') : formatYen(terms?.cashSlipPayments ?? 0)}</span>
                  {entries !== null && (
                    <span className={SUB}>
                      {t('dailySettlement.verify.count', { count: String(cashEntries.length) })}
                    </span>
                  )}

                  {terms?.showPayableTerm && (
                    <>
                      <span className={LABEL}>{t('dailySettlement.verify.payableCash')}</span>
                      <span className={OP}>−</span>
                      <span className={TERM}>{formatYen(terms.cashPayablePayments)}</span>
                    </>
                  )}

                  <span className="col-span-3 border-t border-line-strong my-0.5" />

                  <span className={LABEL}>
                    {terms?.hasBaseline
                      ? t('dailySettlement.verify.expected')
                      : t('dailySettlement.verify.expectedNoBaseline')}
                  </span>
                  <span className={OP}>＝</span>
                  <span className="system-number text-xl md:text-2xl font-bold tabular-nums text-right text-content">
                    {busy ? skeleton('w-28') : formatYen(verification?.expected ?? 0)}
                  </span>
                  {verification?.stale && (
                    <span className={SUB}>
                      {t('dailySettlement.status.staleDetail', {
                        saved: formatYen(verification.savedExpected),
                        current: formatYen(verification.currentExpected),
                      })}
                    </span>
                  )}

                  <span className={LABEL}>{t('dailySettlement.verify.counted')}</span>
                  <span className={OP} />
                  <span className="system-number text-xl md:text-2xl font-bold tabular-nums text-right text-content">
                    {verification?.counted === null || verification?.counted === undefined
                      ? '—'
                      : formatYen(verification.counted)}
                  </span>

                  <span className="col-span-3 border-t-2 border-line-strong mt-1 pt-1" />

                  <span className={LABEL}>{t('dailySettlement.verify.difference')}</span>
                  <span className={OP}>＝</span>
                  <span
                    className={`system-number text-4xl md:text-6xl font-bold leading-none tracking-tight tabular-nums text-right ${chipTone}`}
                  >
                    {difference === null
                      ? '—'
                      : difference === 0
                        ? `✓ ${formatSignedYen(0)}`
                        : formatSignedYen(difference)}
                  </span>
                </div>
                <p
                  className={`system-note mt-1 ${diffWord && verification?.baseline !== 'none' && verification?.baseline !== 'stale'
                    ? `text-sm font-semibold ${chipTone}` : 'text-2xs text-content-secondary'}`}
                  data-testid="daily-difference-word"
                >
                  {differenceWord}
                </p>
              </div>

              {/* ── 確定操作行（実心ボタンは画面に1つだけ） ───────── */}
              {writable && !alreadySettled && (
                <div className="px-5 pb-5 pt-1">
                  <Button
                    variant="primary"
                    className="w-full rounded-xl font-semibold"
                    disabled={settleSubmitting || opening.empty}
                    onClick={openSettleConfirm}
                  >
                    {settleSubmitting ? t('dailySettlement.settle.submitting') : settleCtaLabel}
                  </Button>
                </div>
              )}

              {/* ── カードの足 ─────────────────────────────────── */}
              <div className="px-5 py-3 border-t border-line flex flex-wrap items-center gap-2">
                <Link
                  to={`/ledger?date=${date}`}
                  className="inline-flex items-center px-3 py-1.5 rounded-lg text-2xs font-medium text-content-secondary hover:bg-surface-hover hover:text-content max-md:min-h-touch"
                >
                  {t('dailySettlement.link.ledgerDay')} ›
                </Link>
              </div>
            </>
          )}
        </div>
      </div>

      {writable && !alreadySettled && (
        <div
          className="md:hidden fixed inset-x-0 z-sticky border-t border-line bg-surface-card/95 px-4 pb-2 pt-2 shadow-[0_-8px_24px_rgba(0,0,0,0.12)] backdrop-blur"
          style={{ bottom: 'calc(64px + env(safe-area-inset-bottom, 0px))' }}
        >
          <div className="mx-auto flex max-w-[1100px] items-center gap-3">
            <div className="min-w-0 flex-1">
              <span className="system-caption block text-2xs text-content-secondary">
                {t('dailySettlement.settle.countedLabel')}
              </span>
              <span className="system-number block truncate text-lg font-bold tabular-nums text-content">
                {hasCountInput ? formatYen(countedTotal) : '—'}
              </span>
            </div>
            <Button
              variant="primary"
              className="min-w-[11rem] rounded-lg font-semibold"
              aria-label={t('dailySettlement.mobile.actionAria')}
              disabled={settleSubmitting || opening.empty}
              onClick={() => {
                if (hasCountInput) openSettleConfirm();
                else {
                  const section = settlementSectionRef.current;
                  section?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
                  const firstInput = section?.querySelector<HTMLInputElement>('input[data-denom-input]');
                  firstInput?.focus();
                  firstInput?.select();
                }
              }}
            >
              {hasCountInput ? settleCtaLabel : t('dailySettlement.mobile.startCount')}
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={pendingNavigation !== null}
        onConfirm={discardDraftAndNavigate}
        onCancel={() => setPendingNavigation(null)}
        title={t('dailySettlement.unsaved.title')}
        message={t('dailySettlement.unsaved.message')}
        variant="warning"
        confirmText={t('dailySettlement.unsaved.discard')}
        cancelText={t('dailySettlement.unsaved.continue')}
      />

      <ConfirmDialog
        open={settleConfirming}
        onConfirm={submitSettle}
        onCancel={() => setSettleConfirming(false)}
        title={t('dailySettlement.settle.confirmTitle')}
        message={[
          settleConfirmMessage,
          isTodayView ? '' : t('dailySettlement.settle.confirmMessagePastDay'),
        ].filter(Boolean).join(' ')}
        variant={difference === 0 ? 'confirm' : 'warning'}
        confirmText={t('dailySettlement.settle.confirmCta')}
        cancelText={t('dailySettlement.cancel')}
      />

      <ConfirmDialog
        open={!!depositToDelete}
        onConfirm={confirmDeleteDeposit}
        onCancel={() => setDepositToDelete(null)}
        title={t('dailySettlement.deposit.deleteConfirmTitle')}
        message={t('dailySettlement.deposit.deleteConfirmMessage', {
          time: fmtTime(depositToDelete?.depositTime ?? ''),
          amount: formatYen(depositToDelete?.amount ?? 0),
          notes: depositToDelete?.notes || '-',
        })}
        variant="warning"
        confirmText={t('dailySettlement.deposit.deleteConfirmCta')}
        cancelText={t('dailySettlement.cancel')}
      />

      <ConfirmDialog
        open={reopenConfirming}
        onConfirm={reopenSettle}
        onCancel={() => setReopenConfirming(false)}
        title={t('dailySettlement.settle.reopenConfirmTitle')}
        message={t('dailySettlement.settle.reopenConfirmMessage')}
        variant="warning"
        confirmText={t('dailySettlement.settle.reopenConfirmCta')}
        cancelText={t('dailySettlement.cancel')}
      />
    </div></div>
  );
}
