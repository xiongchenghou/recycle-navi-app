import { pettyEntryKey, selectableKeys, summarizeSelection } from '../utils/pettyCashSelection';
import { placeTransferFees, transferFeeLabelParams, type PettyTransferFee } from '../utils/pettyTransferFees';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { cashApi, type PettyCashEntry, type PettyCashMonth } from '../api/cashManagement';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../api/client';
import { expenseAccountApi } from '../api/expenseAccounts';
import { useCashCommandKey } from '../hooks/useCashCommandKey';
import { useCashBusinessContext } from '../hooks/useCashBusinessContext';
import { useAuthStore } from '../stores/useAuthStore';
import { useI18n } from '../i18n/useI18n';
import type { ExpenseAccountOption } from '../types';
import { toHalfWidthNum } from '../utils/toHalfWidth';
import { parsePositiveYen } from '../utils/money';
import { Button } from '../components/ui';
import AccountSelect from '../components/expense/AccountSelect';
import QuickAccountPopover from '../components/expense/QuickAccountPopover';
import { mergeAccountOption } from '../utils/quickAccount';
import { isPettyExpenseDateRejected } from '../utils/pettyExpenseDate';
import PageHeader from '../components/PageHeader';
import ConfirmDialog from '../components/ConfirmDialog';
import CashReturnDialog from '../components/cash/CashReturnDialog';
import PettyCashRefillForm from '../components/cash/PettyCashRefillForm';
import { useCashCommandOutcomeGuard } from '../components/cash/useCashCommandOutcomeGuard';
import ReservedSlot from '../components/ui/ReservedSlot';
import FloatingNotice from '../components/ui/FloatingNotice';
import LoadGate from '../components/ui/LoadGate';
import LoadNoticeSlot from '../components/ui/LoadNoticeSlot';
import Skeleton from '../components/ui/Skeleton';
import DateField from '../components/ui/DateField';

/**
 * 小口現金 — 経費専用の財布の、一冊の電子出納帳。
 *
 * <p>大王の運用定義（2026-08-07）: 経費はここから出る。買い取り用の手元の現金とは
 * 完全に別勘定で、互いの残高に一切影響しない。</p>
 *
 * <p>初版への大王の実操作フィードバック（2026-08-07）で直したこと:</p>
 * <ul>
 *   <li>カテゴリを選んだのに帳簿は「未分類」— 記録時に別名索引で科目を自動解決する
 *       ようにした（後端）。一致しない行は未分類のまま出し、管理者はその場で行内指定できる</li>
 *   <li>記録の訂正・削除ができない — 行ごとに 編集/削除（監査付き）。
 *       <b>資金補充（入金）の行は全ロールが訂正・削除できる</b>（大王の裁定 2026-09-02
 *       「谁都可以，直接没有什么权限不权限」。現金日結と同じ後端端点
 *       {@code PUT/DELETE /cash/deposits/&#123;id&#125;} を使い、そちらの
 *       {@code @RequireRole} は同便で外してある）。
 *       支出（経費）も 2026-09-06 の大王の裁定により ADMIN・OPERATOR とも
 *       訂正・削除できる。既に不変の現金イベントに結び付いた記録は別途保護する</li>
 *   <li>月切替が←→の連打だけ — 年月ピッカーで任意の月へ直接跳べる</li>
 * </ul>
 *
 * <p><b>分類は 27 の正式科目に一本化した（2026-08-07 後半、大王の裁定）。</b>
 * それまでこの画面で選んでいたのは {@code expense_categories}（別テーブル・16 件・コード無し）で、
 * 27 の正式科目は別名索引で自動翻訳された結果が「科目」列に出るだけだった。
 * ところが<b>税理士へ渡す経費一覧 CSV の摘要列に出るのは、選んだカテゴリ名の原文</b>。
 * つまり交付物には「昼食・飲料代」「ゴミ処分費」「銀行手数料」が出ており、
 * 正式科目名（飲料代／産業廃棄物処理費／手数料）は一度も出ていなかった。</p>
 *
 * <p>いまは記録も訂正も行内指定も、同じ {@code AccountSelect}（コード付き・大分類ごと）で
 * 正式科目を直接選ぶ。<b>三つを同時に切り替えたのは意図的</b> — 記録だけ科目にすると、
 * 科目で記録した行を訂正したときに旧カテゴリ経路が走って科目を黙って壊す。</p>
 *
 * <p>選択肢に無い支出は、判断保留の受け皿科目（臨時項目／不明項目／税理士確認待ち）へ
 * 入れておき、管理者が後から正しい科目へ振り替える。
 * 「その場で新しいカテゴリを足す」入口は廃した — 誰でも自由に足せると、
 * その名前がそのまま税理士の CSV に出てしまうため。</p>
 *
 * <p>残高の計算はすべて後端（getPettyCashMonth）— 画面は一切足し算をしない。
 * 口径は税理士の経費一覧CSVと完全同一なので、ここで見える数字がそのまま申告の数字になる。</p>
 */

const CONTINUOUS_KEY = 'pettyCash.continuousEntry';
function readContinuous(): boolean {
  try { return window.localStorage.getItem(CONTINUOUS_KEY) !== '0'; } catch { return true; }
}
function writeContinuous(on: boolean) {
  try { window.localStorage.setItem(CONTINUOUS_KEY, on ? '1' : '0'); } catch { /* 保存できなくても動く（既定は入） */ }
}

const fmtYen = (n: number) => `${n < 0 ? '-' : ''}¥${Math.abs(Math.round(n)).toLocaleString('ja-JP')}`;

function ymValue(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function fmtDay(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${m}/${d}`;
}

function todayStr(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 行内編集の下書き。EXPENSE と REFILL で使う欄が違う */
interface EditDraft {
  kind: 'REFILL' | 'EXPENSE';
  sourceId: number;
  date: string;
  amount: string;
  /** 初期値は必ず行の accountId から。表示文字列からの逆算は禁止（摘要つきの行で必ず外れる） */
  accountId: number | null;
  /** EXPENSE: 摘要 ／ REFILL: 備考 */
  text: string;
  /** EXPENSE のみ。領収書日（'' = 未入力）。付款日 date とは別物 */
  receiptDate: string;
}

/** 最高指示 111 ④: 帳簿（月のまとめ 4 枠・帳簿の表）の形の骨架 */
function PettyBookSkeleton() {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface-card p-4 sm:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-8" />)}
      </div>
      <div className="overflow-hidden rounded-xl border border-line bg-surface-card">
        <div className="border-b border-line bg-surface-alt px-5 py-3"><Skeleton className="h-5 w-48" /></div>
        <div className="flex flex-col gap-3 p-4">
          {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-7 w-full" />)}
        </div>
      </div>
    </div>
  );
}

/** 最高指示 111 ④: 底の入力条（切替・状態の 1 行・入力欄と記録の釦）の形の骨架 */
function PettyEntryBarSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3"><Skeleton className="h-11 w-56 rounded-lg" /><Skeleton className="h-5 w-48" /></div>
      <Skeleton className="h-12 w-full rounded-lg" />
      <div className="flex flex-wrap items-end gap-3">
        <Skeleton className="h-12 w-40 rounded-lg" /><Skeleton className="h-12 w-40 rounded-lg" />
        <Skeleton className="h-12 min-w-[14rem] flex-1 rounded-lg" /><Skeleton className="h-12 w-40 rounded-lg" />
      </div>
    </div>
  );
}

export default function PettyCashPage() {
  const { t } = useI18n();
  const translateRef = useRef(t);
  translateRef.current = t;
  const authOperatorName = useAuthStore((state) => state.operatorName);
  const operatorName = authOperatorName ?? '';
  const cashOperatorKnown = authOperatorName != null && authOperatorName.trim() !== '';
  const role = useAuthStore((s) => s.role);
  const isAdmin = role === 'ADMIN';

  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth() + 1;

  const [data, setData] = useState<PettyCashMonth | null>(null);
  /** 勾選した支出行（キー）。月を替えたら空にする。合計は現在の行から数え直す */
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [bookError, setBookError] = useState(false);
  /**
   * いま画面にある帳簿（data / bookError）が何年何月の物か（読み込みが返った時点で書く）。
   * 🔴 最高指示 111 ④: 月を替えた直後はこれが食い違う間だけ骨架を出し、同じ月の読み直し（記録の後など）は
   * 前の内容を出したまま差し替える（空の表へ一度縮めてから戻すと下の行・小計が上下に跳ねる）
   */
  const [bookLoadedKey, setBookLoadedKey] = useState<string | null>(null);
  /** 正式科目の選択肢。記録・訂正・行内指定の三つが同じ配列を使う */
  const [accounts, setAccounts] = useState<ExpenseAccountOption[]>([]);

  // 支出フォーム（最頻の操作なので常時出す。科目は連続入力のため保持）
  const [expAmount, setExpAmount] = useState('');
  const [expAccountId, setExpAccountId] = useState<number | ''>('');
  const [expDescription, setExpDescription] = useState('');
  /** 領収書日（任意・''=未入力）。付款日（今日）とは別物。保存成功で空に戻す（次の領収書は日付が違う） */
  const [expReceiptDate, setExpReceiptDate] = useState('');
  const [editReceiptDateError, setEditReceiptDateError] = useState('');
  const [editDateError, setEditDateError] = useState('');
  const [expReceiptDateError, setExpReceiptDateError] = useState('');
  const [expSubmitting, setExpSubmitting] = useState(false);
  const [expOutcomeUncertain, setExpOutcomeUncertain] = useState(false);
  const [expCommandRecorded, setExpCommandRecorded] = useState(false);
  const [expSafetyMessage, setExpSafetyMessage] = useState<string | null>(null);
  /** 確定した失敗（通信結果が不明ではない）。金額・科目は残し、釦を「もう一度記録する」へ変える */
  const [expFailed, setExpFailed] = useState(false);
  /** 底の入力条の切替。支出と資金補充は別の端点・別の安全機構なので、条の中で出し分けるだけで混ぜない */
  const [entryMode, setEntryMode] = useState<'EXPENSE' | 'REFILL'>('EXPENSE');
  /** 連続入力: 入れておく既定。切ると記録のたびに科目も空へ戻る（日付は業務日固定なので元から動かない） */
  const [continuous, setContinuous] = useState(readContinuous);
  /** 補充の側に「結果不明／確認待ち」が残っているか。支出側に切り替えても見落とさないための印 */
  const [refillPending, setRefillPending] = useState(false);
  const pendingExpense = useRef<Parameters<typeof cashApi.addExpense>[0] | null>(null);
  /** 「＋ 新科目」の作成が通信中。通信中は支出を送らせない（送信中に科目が差し替わると冪等キーが変わる） */
  const [quickBusy, setQuickBusy] = useState(false);
  useCashCommandOutcomeGuard(expOutcomeUncertain);
  const expAmountRef = useRef<HTMLInputElement>(null);
  const { getKey, markSucceeded, discardDraft } = useCashCommandKey();
  const {
    context: cashContext,
    loading: cashContextLoading,
    refreshing: cashContextRefreshing,
    error: cashContextError,
    refetch: refetchCashContext,
  } = useCashBusinessContext();
  const cashContextReady = cashContext != null && cashContextError == null
    && !cashContextLoading
    && !cashContextRefreshing;
  const canRecordExpense = cashContextReady
    && cashContext?.allowedActions.includes('RECORD_PETTY_EXPENSE') === true;
  const canRefill = cashContextReady && cashContext?.mode === 'TWO_WALLET';
  const expBusinessFieldsLocked = !canRecordExpense
    || expSubmitting
    || expOutcomeUncertain
    || expCommandRecorded
    || !cashOperatorKnown;

  // 遅れて届く「＋ 新科目」の応答が、最新の施錠状態を見られるように ref へ写す
  const expLockedRef = useRef(false);
  useEffect(() => { expLockedRef.current = expBusinessFieldsLocked; }, [expBusinessFieldsLocked]);

  // 行内編集
  const [editDraft, setEditDraft] = useState<EditDraft | null>(null);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PettyCashEntry | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const deleteSubmittingRef = useRef(false);
  const [returnPayoutEventId, setReturnPayoutEventId] = useState<number | null>(null);

  const bookRequest = useRef(0);
  /**
   * 直近に取りに行った年月。<b>effect の二度取りを止めるためだけ</b>に見る
   * （画面から明示的に呼ぶ `load()` は毎回必ず取りに行く）。
   */
  const fetchedMonth = useRef<string | null>(null);
  /**
   * 画面に居るか。離脱後に遅れて届いた応答で描画も通知もしないためのもの。
   * <p>⚠️ <b>`bookRequest` を増やして代用しない</b> —— StrictMode の二度マウントで
   * 採番だけが進み、一度目の読込が無効化されたまま二度目が省かれて、
   * 開発時に帳簿が永久に空になる。</p>
   */
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const load = useCallback(async (bookYear = year, bookMonth = month): Promise<boolean> => {
    const request = ++bookRequest.current;
    fetchedMonth.current = `${bookYear}-${bookMonth}`;
    setLoading(true);
    setBookError(false);
    try {
      const res = await cashApi.getPettyCashMonth(bookYear, bookMonth);
      if (!mounted.current || request !== bookRequest.current) return false;
      setData(res.data);
      return true;
    } catch {
      if (!mounted.current || request !== bookRequest.current) return false;
      // 失敗した月は「取得済み」にしない。年月がここへ戻ってきたら取り直す
      fetchedMonth.current = null;
      setData(null);
      setBookError(true);
      toast.error(translateRef.current('pettyCash.error.load'));
      return false;
    } finally {
      if (mounted.current && request === bookRequest.current) {
        setLoading(false);
        setBookLoadedKey(`${bookYear}-${bookMonth}`);
      }
    }
  }, [year, month]);

  /**
   * 年月が変わったときだけ取りに行く。
   *
   * 🔴 <b>`refreshBookMonth` が先に読み込んで月を移した直後は取り直さない。</b>
   * 取り直すと同じ GET が 2 回飛ぶだけでなく、その採番（`bookRequest`）が
   * <b>進行中の別の読込を巻き添えで stale 扱いにする</b> —— 「記録済みの支出を確認」の
   * 読込がそれに当たると `refreshRecordedExpense` が黙って早期 return し、
   * 金額欄が入力したまま固まる。クリックとこの effect のどちらが先に着地するかは
   * スケジューラ次第なので、同じコードが緑にも赤にもなっていた
   * （2026-09-20、CI と全量実行でだけ落ちる `expected '900' to be ''` の正体）。
   */
  useEffect(() => {
    if (fetchedMonth.current !== `${year}-${month}`) void load();
  }, [load, year, month]);

  const refreshBookMonth = async (recordedDate: string) => {
    const [recordedYear, recordedMonth] = recordedDate.split('-').map(Number);
    const refreshed = await load(recordedYear, recordedMonth);
    if (refreshed) {
      setYear(recordedYear);
      setMonth(recordedMonth);
      setEditDraft(null);
    }
    return refreshed;
  };
  useEffect(() => {
    // 記録も訂正も行内指定も、この一つの選択肢を使う。
    // 専用の端点（有効な科目だけ・絞った DTO）なので OPERATOR でも読める
    expenseAccountApi.getAccountOptions()
      .then((r) => setAccounts(r.data))
      .catch(() => toast.error(translateRef.current('pettyCash.error.accounts')));
  }, []);

  useEffect(() => { setSelectedKeys(new Set()); }, [year, month]);

  const shiftMonth = (delta: number) => {
    if (expOutcomeUncertain) return;
    const d = new Date(year, month - 1 + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth() + 1);
    setEditDraft(null);
  };

  /** 年月ピッカー（任意の月へ直接。←→の連打で3年前まで戻らせない） */
  const jumpToMonth = (value: string) => {
    if (expOutcomeUncertain) return;
    const [y, m] = value.split('-').map(Number);
    if (!y || !m) return;
    setYear(y);
    setMonth(m);
    setEditDraft(null);
  };

  const handleAddExpense = async () => {
    // 摘要欄の Enter は釦を通らずここへ来る。領収日の字が読めないときは古い値で記帳しない（誤りは欄の下に出ている）
    if (expSubmitting || expCommandRecorded || quickBusy || expReceiptDateError) return;
    if ((!canRecordExpense && !expOutcomeUncertain)
        || !cashContext || !cashOperatorKnown) {
      toast.error(t('pettyCash.error.unavailable'));
      return;
    }
    const amt = parsePositiveYen(expAmount);
    if (amt == null) { toast.error(t('pettyRefill.amountError')); expAmountRef.current?.focus(); return; }
    if (expAccountId === '') { toast.error(t('pettyCash.error.accountRequired')); return; }
    setExpSubmitting(true);
    setExpSafetyMessage(null);
    setExpFailed(false);
    let recorded = false;
    try {
      // 科目だけを送る。後端が科目名を category_name へ写す
      // — その文字がそのまま税理士の経費一覧 CSV の摘要列に出る
      const business = expOutcomeUncertain && pendingExpense.current ? pendingExpense.current : {
        date: cashContext.serverBusinessDate,
        accountId: expAccountId,
        amount: amt,
        description: expDescription,
        ...(expReceiptDate ? { receiptDate: expReceiptDate } : {}),
      };
      pendingExpense.current = business;
      const response = await cashApi.addExpense(business, getKey());
      recorded = true;
      markSucceeded();
      setExpCommandRecorded(true);
      setExpOutcomeUncertain(false);
      toast.success(response.data.cashCommandDisposition === 'REPLAYED_SNAPSHOT'
        ? t('cashBusiness.replayed') : t('pettyCash.toast.expenseRecorded', { amount: fmtYen(amt) }));
      const [pettyCashRefreshed, workspaceRefreshed] = await Promise.all([
        refreshBookMonth(business.date),
        refetchCashContext(),
      ]);
      if (!pettyCashRefreshed || !workspaceRefreshed) {
        const message = t('pettyCash.error.recordedRefresh');
        setExpSafetyMessage(message);
        toast.error(message);
        return;
      }
      // 科目と日付は残す（同じ日の連続入力が実勢）。金額と摘要だけ空にして
      // フォーカスを金額へ — 2件目が開き直しから始まらないように。
      // 連続入力を切っているときだけ科目も空へ戻す（次の 1 件は科目から選び直す）
      setExpAmount('');
      setExpDescription('');
      setExpReceiptDate('');
      if (!continuous) setExpAccountId('');
      setExpCommandRecorded(false);
      pendingExpense.current = null;
      requestAnimationFrame(() => expAmountRef.current?.focus());
    } catch (error) {
      if (recorded) {
        const message = t('pettyCash.error.recordedRefresh');
        setExpSafetyMessage(message);
        toast.error(message);
        return;
      }
      if (isCashCommandOutcomeUncertain(error)) {
        const message = t('pettyCash.error.outcomeUncertain');
        setExpOutcomeUncertain(true);
        setExpSafetyMessage(message);
        toast.error(message);
        return;
      }
      // 🔴 0 時を跨いだ画面の出口（#548 の日付の門）。断られた＝何も書かれていないので、
      // 業務日を読み直し、<b>新しいキー</b>で出し直せる状態へ戻す。金額・科目・摘要は残す。
      // （同じキーのまま新しい日付で送ると、中身の違う同じキーとして冪等の衝突になる）
      if (isPettyExpenseDateRejected(error)) {
        discardDraft();
        pendingExpense.current = null;
        setExpOutcomeUncertain(false);
        const refreshed = await refetchCashContext();
        const message = t(refreshed ? 'pettyCash.error.dateChanged' : 'pettyCash.error.dateChangedReload');
        // 「記録できませんでした」の汎用の知らせは出さない（理由と出口はこの一文が言う・二重に出さない）
        setExpSafetyMessage(message);
        toast.error(message);
        return;
      }
      // 確定した失敗。入力は消さずに残す（金額・科目・摘要）。PIN だけは上で空にしてある
      setExpFailed(true);
      toast.error(getApiErrorMessage(error, t('pettyCash.error.record')));
    } finally {
      setExpSubmitting(false);
    }
  };

  const refreshRecordedExpense = async () => {
    if (!expCommandRecorded || expSubmitting || !pendingExpense.current) return;
    setExpSubmitting(true);
    try {
      const [bookOk, contextOk] = await Promise.all([
        refreshBookMonth(pendingExpense.current.date), refetchCashContext(),
      ]);
      if (!bookOk || !contextOk) return;
      setExpAmount(''); setExpDescription('');
      // 普通の成功経路（handleAddExpense）と同じ: 連続入力を切っているときは科目も空へ戻す。
      // 復旧経路だけこれが抜けていて、科目が前の値のまま残った（Codex 原 1.3・#544 の P2）
      if (!continuous) setExpAccountId('');
      setExpSafetyMessage(null); setExpCommandRecorded(false);
      pendingExpense.current = null;
      requestAnimationFrame(() => expAmountRef.current?.focus());
    } finally { setExpSubmitting(false); }
  };

  const startEdit = (e: PettyCashEntry) => {
    if (!canCorrectEntry(e)) return;
    if (e.cashFactImmutable) {
      toast.error(t('pettyCash.error.immutableEdit'));
      return;
    }
    setEditDraft({
      kind: e.kind,
      sourceId: e.sourceId,
      date: e.date,
      amount: String(e.amount),
      // 科目は entries が持つ ID をそのまま使う。表示文字列(description / accountName)からの
      // 名前照合は禁止 — 摘要つきの行では必ず外れて null になり、金額だけ直した
      // つもりの保存で分類が書き潰されていた（同じ穴を旧カテゴリ経路で一度踏んでいる）
      accountId: e.accountId ?? null,
      // description は「摘要があれば摘要、無ければ分類名」の表示用合成。
      // 分類名の代打表示だった場合、摘要の実体は空
      text: e.description === e.categoryName || e.description === e.accountName
        ? '' : (e.description ?? ''),
      receiptDate: e.receiptDate ?? '',
    });
  };

  const handleSaveEdit = async () => {
    if (!editDraft || editSubmitting) return;
    if (!canCorrectEntry(editDraft)) { toast.error(t('cashBusiness.unavailable')); return; }
    const amt = parsePositiveYen(editDraft.amount);
    if (amt == null) { toast.error(t('pettyRefill.amountError')); return; }
    setEditSubmitting(true);
    try {
      if (editDraft.kind === 'EXPENSE') {
        if (editDraft.accountId == null) { toast.error(t('pettyCash.error.accountRequired')); setEditSubmitting(false); return; }
        // 記録と同じく科目だけを送る。訂正だけ旧経路のままにすると、
        // 科目で記録した行を一度直しただけで分類が消える
        await cashApi.updateExpense(editDraft.sourceId, {
          date: editDraft.date,
          accountId: editDraft.accountId,
          amount: amt,
          description: editDraft.text,
          // 常に送る（空＝消す）。送らないと旧クライアントと同じ「変えない」になり、消せない
          receiptDate: editDraft.receiptDate || null,
        });
      } else {
        await cashApi.updateDeposit(editDraft.sourceId, {
          date: editDraft.date,
          amount: amt,
          notes: editDraft.text,
        });
      }
      toast.success(t('pettyCash.toast.updated'));
      setEditDraft(null);
      await load();
    } catch {
      toast.error(t('pettyCash.error.update'));
    } finally {
      setEditSubmitting(false);
    }
  };

  const requestDelete = (e: PettyCashEntry) => {
    if (!canDeleteEntry(e)) return;
    if (e.cashFactImmutable) {
      toast.error(t('pettyCash.error.immutableDelete'));
      return;
    }
    setDeleteTarget(e);
  };

  const confirmDelete = async () => {
    const e = deleteTarget;
    if (!e || deleteSubmittingRef.current) return;
    if (!canDeleteEntry(e)) {
      toast.error(t('cashBusiness.unavailable'));
      setDeleteTarget(null);
      return;
    }
    if (e.cashFactImmutable) {
      toast.error(t('pettyCash.error.immutableDelete'));
      setDeleteTarget(null);
      return;
    }
    deleteSubmittingRef.current = true;
    setDeleteSubmitting(true);
    try {
      if (e.kind === 'EXPENSE') await cashApi.deleteExpense(e.sourceId, operatorName);
      else await cashApi.deleteDeposit(e.sourceId, operatorName);
      toast.success(t('pettyCash.toast.deleted'));
      setDeleteTarget(null);
      await load();
    } catch {
      // DELETE の通信結果が不明な場合に同じ書き込みを即座に繰り返さない。
      // ダイアログを閉じ、GET で帳簿を照合してから次の操作を判断する。
      setDeleteTarget(null);
      toast.error(t('pettyCash.error.deleteUncertain'));
      await load();
    } finally {
      deleteSubmittingRef.current = false;
      setDeleteSubmitting(false);
    }
  };

  const handleAssignAccount = async (e: PettyCashEntry, accountId: number) => {
    try {
      await expenseAccountApi.assignAccount(e.sourceId, accountId);
      toast.success(t('pettyCash.toast.accountAssigned'));
      await load();
    } catch {
      toast.error(t('pettyCash.error.accountAssign'));
    }
  };

  const bookKey = `${year}-${month}`;
  /** 画面の帳簿が今の年月の物か（同じ月の読み直し中も真＝前の内容を出したまま） */
  const bookShown = bookLoadedKey === bookKey;
  /**
   * 最高指示 111 ④: 初めて開いたときは帳簿と現金の業務状態（入力条の「確認中／読めません」を決める）の両方が返るまで
   * 頁の形の骨架。月を替えたら帳簿の側だけ骨架からやり直す（resetKey）
   */
  const bookSettled = bookShown && !loading && !cashContextLoading;
  const [firstSettled, setFirstSettled] = useState(false);
  if (bookSettled && !firstSettled) setFirstSettled(true);
  const bookEntries = useMemo(() => (bookShown ? data?.entries ?? [] : []), [bookShown, data]);
  const selection = useMemo(() => summarizeSelection(bookEntries, selectedKeys), [bookEntries, selectedKeys]);
  const selectableCount = useMemo(() => selectableKeys(bookEntries).length, [bookEntries]);
  const toggleSelected = (key: string) => setSelectedKeys(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  // 現金外の注記行（振込手数料・裁定 275）。残高・選択・科目別には入れない
  const transferFeePlacement = useMemo(
    () => placeTransferFees(bookEntries, bookShown ? data?.transferFees : []),
    [bookEntries, bookShown, data],
  );
  const renderTransferFeeRows = (fees: PettyTransferFee[] | undefined) => (fees ?? []).map((f) => {
    const label = transferFeeLabelParams(f);
    return (
      <tr key={`fee-${f.paymentId}-${f.slipNo ?? ''}-${f.date}`} data-petty-entry data-petty-transfer-fee
        title={t('pettyCash.transferFee.note')} className="bg-surface-alt text-content-tertiary">
        <td data-label={t('pettyCash.column.date')} data-petty-date className="system-number px-4 py-2.5 tabular-nums">{fmtDay(f.date)}</td>
        <td data-label={t('pettyCash.column.description')} data-petty-primary className="px-4 py-2.5">
          <span className="system-caption mr-2 inline-flex rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-content-secondary">
            {t('pettyCash.transferFee.badge')}
          </span>
          {t('pettyCash.transferFee.description', label)}
        </td>
        <td data-label={t('pettyCash.column.account')} data-petty-secondary className="px-4 py-2.5">
          <span className="system-caption inline-flex rounded-full bg-surface px-2 py-0.5 text-xs text-content-secondary">
            {t('pettyCash.transferFee.account')}
          </span>
        </td>
        <td data-label={t('pettyCash.column.refill')} data-petty-value className="px-4 py-2.5" />
        <td data-label={t('pettyCash.column.expense')} data-petty-value className="system-number px-4 py-2.5 text-right tabular-nums">
          ({fmtYen(f.amount)})
        </td>
        <td data-label={t('pettyCash.column.balance')} data-petty-balance className="system-number px-4 py-2.5 text-right tabular-nums">—</td>
        {showEntryActions && <td data-petty-actions className="px-4 py-2.5" />}
      </tr>
    );
  });
  const byAccountRows = useMemo(() => {
    if (!data) return [];
    return Object.entries(data.byAccount).sort((a, b) => b[1] - a[1]);
  }, [data]);
  /** ADMIN・OPERATOR が両方の財布を扱う（裁定 2026-09-06）。不変記録は行ごとに保護。 */
  const canCorrectEntry = (entry: Pick<PettyCashEntry, 'kind'>) => cashContextReady && (entry.kind === 'REFILL'
    ? cashContext?.mode === 'TWO_WALLET'
    : cashContext?.allowedActions.includes('CORRECT_PETTY_EXPENSE') === true);
  const canDeleteEntry = (entry: Pick<PettyCashEntry, 'kind'>) => cashContextReady && (entry.kind === 'REFILL'
    ? cashContext?.mode === 'TWO_WALLET'
    : cashContext?.allowedActions.includes('DELETE_PETTY_EXPENSE') === true);
  const showEntryActions = role === 'ADMIN' || role === 'OPERATOR'
    || (data?.entries.some(entry => entry.cashPayoutEventId != null) ?? false);

  const selectClass =
    'border border-line rounded-lg px-2 py-1.5 text-sm bg-surface-input text-content';

  /* 月切替は前月・翌月ボタン、ピッカーで任意の月へ直接。見出し行の右端へ渡す */
  const monthSwitcher = (
    <>
          <button
            type="button"
            onClick={() => shiftMonth(-1)}
            className="system-action min-h-10 rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content-secondary hover:bg-surface-hover"
            aria-label={t('pettyCash.month.previousAria')}
          >
            {t('pettyCash.month.previous')}
          </button>
          <DateField kind="month" required value={ymValue(year, month)} max={ymValue(now.getFullYear(), now.getMonth() + 1)}
            onChange={(v) => { if (v) jumpToMonth(v); }} ariaLabel={t('pettyCash.month.pickerAria')} />
          <button
            type="button"
            onClick={() => shiftMonth(1)}
            disabled={isCurrentMonth}
            className="system-action min-h-10 rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content-secondary hover:bg-surface-hover disabled:opacity-30"
            aria-label={t('pettyCash.month.nextAria')}
          >
            {t('pettyCash.month.next')}
          </button>
    </>
  );

  return (
    <div className="system-page flex min-h-full flex-col" data-system-page="PettyCashPage">
      <PageHeader
        title={t('pettyCash.title')}
        subtitle={t('pettyCash.subtitle')}
        actions={monthSwitcher}
      />
      {/*
        ⚠️ padding は `p-4 md:p-6`（`lg:` にしない）。この画面は**元は padding を
        1 つも持っておらず**、見出しが画面左端 0px に貼り付いていた（大王「怎么这边靠左上呢？」）。
        出納帳が同じ状態だったのを直したときの片割れが、ここに残っていた。
        断点を `lg:` にすると 768〜1023px で他画面とまたズレる。
      */}
      {/* 手機では入力条を<b>帳簿の上</b>へ（従来も手機は「記録フォームが先・帳簿が後」だった）。
          PC・iPad は帳簿が上・入力条が底の固定 */}
      <div className="flex-1 px-4 pb-4 max-md:order-2 md:px-6 md:pb-6 space-y-5">

      <LoadGate settled={bookSettled} resetKey={bookKey} skeleton={<PettyBookSkeleton />} testId="petty-book-skeleton">
      <div className="space-y-5">
      {/* 月のまとめ — 紙の小口帳の欄外合計と同じ4つ */}
      <div className="system-panel bg-surface-card rounded-xl border border-line p-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <span className="system-caption min-w-0 text-xs text-content-secondary">
          {t('pettyCash.summary.carry', { month })} <b className="system-number text-sm text-content tabular-nums ml-1">{bookShown && data ? fmtYen(data.openingBalance) : '—'}</b>
        </span>
        <span className="system-caption min-w-0 text-xs text-content-secondary">
          {t('pettyCash.summary.refill')} <b className="system-number text-sm accent-green tabular-nums ml-1">{bookShown && data ? fmtYen(data.totalRefill) : '—'}</b>
        </span>
        <span className="system-caption min-w-0 text-xs text-content-secondary">
          {t('pettyCash.summary.expense')} <b className="system-number text-sm accent-red tabular-nums ml-1">{bookShown && data ? fmtYen(data.totalExpense) : '—'}</b>
        </span>
        <span className="system-caption system-number min-w-0 rounded-lg border accent-purple-border accent-purple-bg px-3 py-2 text-xs font-semibold accent-purple tabular-nums sm:text-right">
          {t('pettyCash.summary.balance')} {bookShown && data ? fmtYen(data.closingBalance) : '—'}
        </span>
      </div>

      <div className="system-panel bg-surface-card rounded-xl border border-line overflow-hidden">
        <div className="px-5 py-3 border-b border-line bg-surface-alt flex items-center justify-between">
          <h3 className="system-section-title font-semibold text-content text-sm">{t('pettyCash.book.title', { year, month })}</h3>
          <span className="system-caption text-[11px] text-content-secondary">{t('pettyCash.book.outputHint')}</span>
        </div>
        {selectableCount > 0 && (
          <div data-testid="petty-selection-bar" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-5 py-2 text-xs text-content-secondary">
            {selection.count > 0 ? (
              <span role="status" className="system-number tabular-nums">
                {t('pettyCash.selection.summary', { count: selection.count, total: fmtYen(selection.total) })}
              </span>
            ) : (
              <span>{t('pettyCash.selection.hint')}</span>
            )}
            <button type="button" data-testid="petty-select-all"
              onClick={() => setSelectedKeys(new Set(selectableKeys(bookEntries)))}
              className="system-action min-h-8 underline underline-offset-2 hover:text-content">
              {t('pettyCash.selection.all', { count: selectableCount })}
            </button>
            {selection.count > 0 && (
              <button type="button" data-testid="petty-select-clear"
                onClick={() => setSelectedKeys(new Set())}
                className="system-action min-h-8 underline underline-offset-2 hover:text-content">
                {t('pettyCash.selection.clear')}
              </button>
            )}
          </div>
        )}
        <FloatingNotice>{bookError && <div data-no-jump="float" role="alert" className="flex flex-wrap items-center gap-3 border-b border-line p-4 text-sm text-content">
          <span>{t('pettyCash.book.loadError')}</span>
          <Button variant="secondary" onClick={() => { void load(); }}>{t('pettyCash.book.reload')}</Button>
        </div>}</FloatingNotice>
        {/* 読み込み中の 1 行は撤去（最高指示 111 ④）: 開いたとき・月を替えたときは骨架、同じ月の読み直しは前の内容のまま差し替える */}
        <div className="system-data-region system-petty-ledger overflow-x-auto">
          <table className="system-table system-petty-table w-full text-sm min-w-[960px]">
            <thead className="bg-surface-alt">
              <tr className="border-b border-line text-xs text-content-secondary">
                <th className="px-4 py-2.5 text-left font-semibold">{t('pettyCash.column.date')}</th>
                <th className="px-4 py-2.5 text-left font-semibold">{t('pettyCash.column.description')}</th>
                <th className="px-4 py-2.5 text-left font-semibold">{t('pettyCash.column.account')}</th>
                <th className="px-4 py-2.5 text-right font-semibold">{t('pettyCash.column.refill')}</th>
                <th className="px-4 py-2.5 text-right font-semibold">{t('pettyCash.column.expense')}</th>
                <th className="px-4 py-2.5 text-right font-semibold">{t('pettyCash.column.balance')}</th>
                {showEntryActions && <th className="px-4 py-2.5 w-36 text-center font-semibold">{t('pettyCash.column.actions')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y t-divide">
              <tr className="text-content-tertiary" data-petty-entry>
                <td data-label={t('pettyCash.column.date')} data-petty-date className="px-4 py-2.5">{month}/1</td>
                <td data-label={t('pettyCash.column.description')} data-petty-primary className="px-4 py-2.5">{t('pettyCash.book.previousCarry')}</td>
                <td data-label={t('pettyCash.column.account')} data-petty-secondary className="px-4 py-2.5">—</td>
                <td data-label={t('pettyCash.column.refill')} data-petty-value className="px-4 py-2.5" />
                <td data-label={t('pettyCash.column.expense')} data-petty-value className="px-4 py-2.5" />
                <td data-label={t('pettyCash.column.balance')} data-petty-balance className="system-number px-4 py-2.5 text-right font-bold tabular-nums text-content">
                  {bookShown && data ? fmtYen(data.openingBalance) : '—'}
                </td>
                {showEntryActions && <td data-petty-actions className="px-4 py-2.5" />}
              </tr>
              {renderTransferFeeRows(transferFeePlacement.get(-1))}
              {bookEntries.map((e, i) => {
                const isEditing = editDraft
                  && editDraft.kind === e.kind && editDraft.sourceId === e.sourceId;
                return (
                <Fragment key={`${e.kind}-${e.sourceId}-${i}`}>
                <tr className="hover:bg-surface-hover" data-petty-entry>
                  <td data-label={t('pettyCash.column.date')} data-petty-date className="system-number px-4 py-2.5 text-content-secondary tabular-nums">
                    {e.kind === 'EXPENSE' && (
                      <input type="checkbox" className="mr-2 h-4 w-4 align-middle accent-blue-600"
                        aria-label={t('pettyCash.selection.rowAria', { description: e.description ?? '' })}
                        checked={selectedKeys.has(pettyEntryKey(e))}
                        onChange={() => toggleSelected(pettyEntryKey(e))} />
                    )}
                    {fmtDay(e.date)}
                  </td>
                  <td data-label={t('pettyCash.column.description')} data-petty-primary className="px-4 py-2.5 text-content">
                    {e.description || (e.kind === 'REFILL' ? t('pettyCash.entry.refill') : '')}
                    {e.kind === 'EXPENSE' && e.receiptDate && (
                      <span data-testid="petty-receipt-date" className="system-caption ml-2 whitespace-nowrap text-[11px] text-content-secondary">
                        {t('pettyCash.entry.receiptDate', { date: fmtDay(e.receiptDate) })}
                      </span>
                    )}
                  </td>
                  <td data-label={t('pettyCash.column.account')} data-petty-secondary className="px-4 py-2.5">
                    {e.kind === 'EXPENSE' ? (
                      e.accountName === '未分類' && isAdmin ? (
                        // 未分類はここで直せる — 別ページの分類画面まで行かせない。
                        // 指定は監査に残る（classifiedBy=操作員名）
                        // 記録・訂正と同じ部品。以前ここだけ「名前だけを 26 件平積み」で、
                        // 飲料代 / 昼食・飲料代 のように似た名前が並ぶ中を一段ずれて
                        // 選んでも気づけなかった
                        <AccountSelect
                          accounts={accounts}
                          value=""
                          onChange={(v) => { if (v !== '') handleAssignAccount(e, v); }}
                          ariaLabel={t('pettyCash.account.assignAria')}
                          placeholder={t('pettyCash.account.unclassifiedPlaceholder')}
                          inputClass={`${selectClass} text-xs accent-amber-bg accent-amber-border`}
                        />
                      ) : (
                        <span className={`system-caption inline-flex px-2 py-0.5 rounded-full text-xs ${
                          e.accountName === '未分類'
                            ? 'accent-amber-bg accent-amber'
                            : 'bg-surface-alt text-content-secondary'
                        }`}>
                          {e.accountName}
                        </span>
                      )
                    ) : (
                      <span className="text-content-tertiary">—</span>
                    )}
                  </td>
                  <td data-label={t('pettyCash.column.refill')} data-petty-value className="system-number px-4 py-2.5 text-right tabular-nums accent-green font-semibold">
                    {e.kind === 'REFILL' ? fmtYen(e.amount) : ''}
                  </td>
                  <td data-label={t('pettyCash.column.expense')} data-petty-value className="system-number px-4 py-2.5 text-right tabular-nums accent-red">
                    {e.kind === 'EXPENSE' ? fmtYen(e.amount) : ''}
                  </td>
                  <td data-label={t('pettyCash.column.balance')} data-petty-balance className="system-number px-4 py-2.5 text-right tabular-nums font-bold text-content">{fmtYen(e.balance)}</td>
                  {showEntryActions && (
                    <td data-petty-actions className="px-4 py-2.5 text-center whitespace-nowrap">
                      {e.cashFactImmutable ? (
                        <div className="flex flex-col items-center gap-2">
                          <span className="system-caption inline-flex rounded-full border border-blue-500/30 bg-blue-500/10 px-2 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                            {t(e.cashReturnEventId ? 'pettyCash.entry.cashReturnedFixed' : 'pettyCash.entry.cashRecordedFixed')}
                          </span>
                          {e.cashPayoutEventId != null && (
                            <button
                              type="button"
                              onClick={() => setReturnPayoutEventId(e.cashPayoutEventId ?? null)}
                              className="system-action min-h-10 rounded-lg border border-line bg-surface-alt px-3 text-xs font-semibold text-content hover:bg-surface-hover   "
                            >
                              {t('pettyCash.entry.reviewCash')}
                            </button>
                          )}
                        </div>
                      ) : (
                        <>
                          {canCorrectEntry(e) && <button
                            type="button"
                            onClick={() => (isEditing ? setEditDraft(null) : startEdit(e))}
                            className="system-action text-xs text-content-secondary hover:text-content underline underline-offset-2 mr-2"
                          >
                            {t(isEditing ? 'pettyCash.action.cancel' : 'pettyCash.action.edit')}
                          </button>}
                          {canDeleteEntry(e) && <button
                            type="button"
                            onClick={() => requestDelete(e)}
                            className="system-action text-xs accent-red hover:opacity-70 underline underline-offset-2"
                          >
                            {t('pettyCash.action.delete')}
                          </button>}
                        </>
                      )}
                    </td>
                  )}
                </tr>
                {isEditing && editDraft && (
                  <tr className="bg-surface-alt" data-petty-edit>
                    <td colSpan={showEntryActions ? 7 : 6} className="px-4 py-3">
                      <div className="flex flex-wrap items-end gap-3">
                        <label className="system-label text-xs text-content-secondary">
                          {t('pettyCash.column.date')}
                          <DateField className="mt-1 flex" value={editDraft.date} max={todayStr()} required onErrorChange={setEditDateError}
                            onChange={(v) => { if (v) setEditDraft({ ...editDraft, date: v }); }} />
                        </label>
                        <label className="system-label text-xs text-content-secondary">
                          {t('pettyCash.field.amount')}
                          <input
                            type="text"
                            inputMode="numeric"
                            value={editDraft.amount}
                            onChange={(ev) => setEditDraft({ ...editDraft, amount: toHalfWidthNum(ev.target.value) })}
                            className={`system-field system-number ${selectClass} block mt-1 w-28 text-right tabular-nums`}
                          />
                        </label>
                        {editDraft.kind === 'EXPENSE' && (
                          <label className="system-label text-xs text-content-secondary">
                            {t('pettyCash.column.account')}
                            {/* 記録フォームと同じ部品。初期値は行の accountId から入っており、
                                表示文字列から逆算していない */}
                            <AccountSelect
                              accounts={accounts}
                              value={editDraft.accountId ?? ''}
                              onChange={(v) => setEditDraft({ ...editDraft, accountId: v === '' ? null : v })}
                              ariaLabel={t('pettyCash.column.account')}
                              className="block mt-1"
                              inputClass={`${selectClass} block mt-1 min-w-[12rem]`}
                            />
                          </label>
                        )}
                        {editDraft.kind === 'EXPENSE' && (
                          <label className="system-label text-xs text-content-secondary">
                            {t('pettyCash.field.receiptDate')}
                            <DateField className="mt-1 flex" value={editDraft.receiptDate} max={todayStr()} testId="petty-edit-receipt-date" onErrorChange={setEditReceiptDateError}
                              onChange={(v) => setEditDraft({ ...editDraft, receiptDate: v })} />
                          </label>
                        )}
                        <label className="system-label text-xs text-content-secondary flex-1 min-w-[10rem]">
                          {t(editDraft.kind === 'EXPENSE' ? 'pettyCash.column.description' : 'pettyCash.field.notes')}
                          <input
                            type="text"
                            value={editDraft.text}
                            onChange={(ev) => setEditDraft({ ...editDraft, text: ev.target.value })}
                            className={`system-field ${selectClass} block mt-1 w-full`}
                          />
                        </label>
                        <Button
                          variant="primary"
                          onClick={handleSaveEdit}
                          disabled={editSubmitting || !!editDateError || !!editReceiptDateError || !canCorrectEntry(editDraft)}
                          className="py-1.5 px-4 text-xs font-semibold"
                        >
                          {t(editSubmitting ? 'pettyCash.action.saving' : 'pettyCash.action.save')}
                        </Button>
                      </div>
                      <p className="system-note mt-1.5 text-[10px] text-content-tertiary">
                        {t('pettyCash.edit.auditNote')}
                        {editDraft.kind === 'REFILL' && t('pettyCash.edit.refillBreakdownDiscarded')}
                      </p>
                    </td>
                  </tr>
                )}
                {renderTransferFeeRows(transferFeePlacement.get(i))}
                </Fragment>
                );
              })}
              {bookShown && !bookError && data?.entries.length === 0 && (
                <tr>
                  <td colSpan={showEntryActions ? 7 : 6} className="px-4 py-8 text-center text-content-tertiary text-sm">
                    {t('pettyCash.book.empty', { year, month })}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* 科目別小計 — 税理士対応の要（未分類が残っていれば黄色で分かる） */}
        {/* 振込手数料（現金外・裁定 275）は現金の支出と独立 —— 支出の無い月でも合計を出す */}
        {bookShown && (byAccountRows.length > 0 || (data?.totalTransferFee ?? 0) > 0) && (
          <div className="px-5 py-3 border-t border-line bg-surface-alt flex flex-wrap gap-x-5 gap-y-1">
            <span className="system-caption text-[11px] font-semibold text-content-secondary">{t('pettyCash.account.summary')}</span>
            {byAccountRows.map(([name, amt]) => (
              <span key={name} className={`system-caption system-number text-[11px] tabular-nums ${name === '未分類' ? 'accent-amber font-semibold' : 'text-content-secondary'}`}>
                {name} {fmtYen(amt)}
              </span>
            ))}
            {(data?.totalTransferFee ?? 0) > 0 && (
              <span data-testid="petty-transfer-fee-total" className="system-caption system-number text-[11px] tabular-nums text-content-tertiary">
                {t('pettyCash.transferFee.summary', { amount: fmtYen(data?.totalTransferFee ?? 0) })}
              </span>
            )}
          </div>
        )}
      </div>
      </div>
      </LoadGate>

      {returnPayoutEventId != null && (
        <CashReturnDialog
          payoutEventId={returnPayoutEventId}
          onClose={() => setReturnPayoutEventId(null)}
          onCompleted={async () => {
            const [pettyCashRefreshed, workspaceRefreshed] = await Promise.all([
              load(),
              refetchCashContext(),
            ]);
            if (!pettyCashRefreshed || !workspaceRefreshed) {
              throw new Error('cash return refresh failed');
            }
          }}
        />
      )}
      <ConfirmDialog
        open={deleteTarget != null}
        title={t('pettyCash.delete.title')}
        message={deleteTarget
          ? t('pettyCash.delete.message', {
            date: fmtDay(deleteTarget.date),
            kind: t(deleteTarget.kind === 'REFILL' ? 'pettyCash.entry.refill' : 'pettyCash.summary.expense'),
            amount: fmtYen(deleteTarget.amount),
          })
          : ''}
        variant="error"
        busy={deleteSubmitting}
        confirmText={t(deleteSubmitting ? 'pettyCash.delete.deleting' : 'pettyCash.delete.confirm')}
        cancelText={t('pettyCash.delete.back')}
        onCancel={() => { if (!deleteSubmittingRef.current) setDeleteTarget(null); }}
        onConfirm={() => { void confirmDelete(); }}
      />
      </div>
      {/*
        固定の入力条（V6・大王承認 2026-10-04）。帳簿を全幅にして、記録の入口は常に画面の底に置く。
        🔴 支出と資金補充は<b>別の端点・別の安全機構</b>（支出は冪等キー＋結果不明の保護、補充は
        耐久キー無しの旧 POST ＋ 結果不明の確認）。条の中で出し分けるだけで、<b>どちらも描画したまま</b>
        隠す（アンマウントすると「結果不明」の状態が消え、同じ補充を二重に送れてしまう）。
        日付は業務日固定のまま（設計図には日付欄が編集可に見えるが、過去日付の記録は口径の変更になるので
        この便では動かさない）。
      */}
      <section
        data-petty-entry-bar
        aria-label={t('pettyCash.bar.aria')}
        className="system-panel z-20 border-y border-line bg-surface-card px-4 py-3 max-md:order-1 shadow-[0_-6px_16px_-8px_rgb(0_0_0/0.18)] md:sticky md:bottom-[calc(64px+env(safe-area-inset-bottom,0px))] md:px-6 [@media(min-width:768px)_and_(pointer:fine)]:bottom-0"
      >
        {/* 入力条も初回だけ帳簿と揃えて一度で出す（最高指示 111 ④）。以後は月を替えても骨架へ戻さない（入力中の値・焦点を守る） */}
        <LoadGate settled={firstSettled} skeleton={<PettyEntryBarSkeleton />} testId="petty-entry-skeleton">
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <div role="group" aria-label={t('pettyCash.bar.modeAria')} className="inline-flex overflow-hidden rounded-lg border border-line">
            <button
              type="button"
              aria-pressed={entryMode === 'EXPENSE'}
              onClick={() => setEntryMode('EXPENSE')}
              className={`system-action min-h-11 px-5 text-sm font-bold ${entryMode === 'EXPENSE' ? 'bg-red-600 text-white' : 'bg-surface-alt text-content-secondary hover:bg-surface-hover'}`}
            >
              {t('pettyCash.bar.expense')}
              {(expOutcomeUncertain || expCommandRecorded) && entryMode !== 'EXPENSE' && <span aria-label={t('pettyCash.bar.needsCheck')} className="ml-1.5 inline-block size-2 rounded-full bg-amber-400 align-middle" />}
            </button>
            <button
              type="button"
              aria-pressed={entryMode === 'REFILL'}
              onClick={() => setEntryMode('REFILL')}
              className={`system-action min-h-11 px-5 text-sm font-bold ${entryMode === 'REFILL' ? 'bg-green-600 text-white' : 'bg-surface-alt text-content-secondary hover:bg-surface-hover'}`}
            >
              {t('pettyCash.bar.refill')}
              {refillPending && entryMode !== 'REFILL' && <span aria-label={t('pettyCash.bar.needsCheck')} className="ml-1.5 inline-block size-2 rounded-full bg-amber-400 align-middle" />}
            </button>
          </div>
          <span className="system-caption min-w-0 text-xs text-content">
            <strong>{t('pettyCash.form.loggedIn', { operator: authOperatorName ?? t('pettyCash.form.operatorUnknown') })}</strong>
            <span className="ml-2 text-content-secondary">{t('pettyCash.form.operatorHelp')}</span>
          </span>
          <label className="system-caption ml-auto inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs font-medium text-content-secondary">
            <input
              type="checkbox"
              role="switch"
              checked={continuous}
              onChange={(e) => { setContinuous(e.target.checked); writeContinuous(e.target.checked); }}
              className="size-5"
            />
            {t('pettyCash.bar.continuous')}
          </label>
        </div>

        <div hidden={entryMode !== 'EXPENSE'}>
          {/* 最高指示 111: 記録結果の注意・失敗は入力行の上の予約枠に出す（入力行を押し下げない） */}
          <ReservedSlot heightClass="h-14" className="mb-3" innerClassName="flex flex-col gap-1">
            {expSafetyMessage && (
              <div data-no-jump="reserved" role="alert" className={`system-caption rounded-lg border px-3 py-2 text-xs font-semibold ${
                expOutcomeUncertain
                  ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
              }`}>
                {expSafetyMessage}
                {expCommandRecorded && <Button variant="secondary" className="ml-3" disabled={expSubmitting}
                  onClick={() => { void refreshRecordedExpense(); }}>{t('cashBusiness.refreshRecorded')}</Button>}
              </div>
            )}
            {expFailed && (
              <div data-no-jump="reserved" role="alert" className="system-caption rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-300">
                {t('pettyCash.bar.failed')}
              </div>
            )}
          </ReservedSlot>
          {/*
            現金の業務状態は窓へ戻るたびに読み直す（useCashBusinessContext）ので、「確認中／読めません／使えません」が
            出たり消えたりする。最高指示 111: 1 行の場所を常に取り、確認中→警告か「問題なし」へ同じ場所で置き換える（入力行を動かさない）
          */}
          <LoadNoticeSlot loading={cashContextLoading || cashContextRefreshing} heightClass="h-12" className="mb-3" testId="petty-context-slot">
            {!canRecordExpense && (
              <div role="status" data-no-jump="reserved" className="system-caption flex flex-wrap items-center gap-3 rounded-lg border accent-amber-border accent-amber-bg px-3 py-1.5 text-xs leading-relaxed accent-amber">
                {t(cashContextError ? 'cashBusiness.readFailed' : 'cashBusiness.unavailable')}
                <Button variant="secondary" size="sm" onClick={() => { void refetchCashContext(); }}>{t('cashBusiness.retry')}</Button>
              </div>
            )}
          </LoadNoticeSlot>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label htmlFor="petty-exp-date" className="system-label mb-1.5 block text-xs font-medium text-content-secondary">{t('pettyCash.column.date')}</label>
              <DateField id="petty-exp-date" size="l" readOnly className="h-12 bg-surface-alt text-content-secondary" value={cashContext?.serverBusinessDate ?? ''}
                title={t('pettyCash.form.serverDate')} onChange={() => undefined} />
            </div>
            <div>
              <label htmlFor="petty-exp-amount" className="system-label mb-1.5 block text-xs font-medium text-content-secondary">{t('pettyCash.field.amount')}</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-content-tertiary">¥</span>
                <input
                  id="petty-exp-amount"
                  ref={expAmountRef}
                  type="text"
                  inputMode="numeric"
                  placeholder="0"
                  value={expAmount}
                  disabled={expBusinessFieldsLocked}
                  onChange={(e) => {
                    discardDraft();
                    setExpFailed(false);
                    setExpAmount(toHalfWidthNum(e.target.value));
                  }}
                  className="system-field system-number min-h-12 w-40 rounded-lg border border-line bg-surface-input py-2.5 pl-8 pr-3 text-right text-xl font-semibold tabular-nums text-content"
                />
              </div>
            </div>
            {/* 正式科目（コード付き・大分類ごと）を直接選ぶ。選んだ科目名がそのまま税理士の経費一覧 CSV に出る */}
            <div className="min-w-[14rem] flex-1 basis-56">
              <div className="system-label block text-xs font-medium text-content-secondary" role="group" aria-label={t('pettyCash.column.account')}>
                <span className="mb-1.5 block">{t('pettyCash.column.account')}</span>
                <AccountSelect
                  accounts={accounts}
                  value={expAccountId}
                  disabled={expBusinessFieldsLocked}
                  onChange={(value) => {
                    discardDraft();
                    setExpFailed(false);
                    setExpAccountId(value);
                  }}
                  ariaLabel={t('pettyCash.column.account')}
                  placeholder={t('pettyCash.account.select')}
                  inputClass="w-full border border-line rounded-lg px-3 py-2.5 text-sm bg-surface-input text-content min-h-12"
                />
              </div>
            </div>
            {/* 🔴 その場で科目を足す（V6・大王 2026-10-05）。既存の大分類の下に名前だけで作る・同名は既存を使う。
                作った科目はそのまま選ばれ、金額と摘要は触らない */}
            <div>
              <span className="mb-1.5 block text-xs font-medium text-transparent select-none" aria-hidden="true">.</span>
              <QuickAccountPopover
                accounts={accounts}
                selectedAccountId={expAccountId}
                disabled={expBusinessFieldsLocked}
                triggerClassName="system-action min-h-12 whitespace-nowrap rounded-lg border border-line bg-surface-alt px-4 text-sm font-semibold text-content hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
                onBusyChange={setQuickBusy}
                onCreated={(account) => {
                  setAccounts((prev) => mergeAccountOption(prev, account));
                  // 🔴 遅れて届いた科目の応答が、送信中・結果不明・記録済みの支出の中身を書き換えてはいけない
                  // （discardDraft は冪等キーを捨てる＝同じ支出が別の命令になり、二重計上になり得る）。
                  // 選択肢には足すが、選択は支出の入力が確定していないときだけ動かす
                  if (expLockedRef.current) return;
                  discardDraft();
                  setExpFailed(false);
                  setExpAccountId(account.id);
                }}
              />
            </div>
            <div className="basis-44">
              <label htmlFor="petty-exp-receipt-date" className="system-label mb-1.5 block text-xs font-medium text-content-secondary">{t('pettyCash.form.receiptDateOptional')}</label>
              <DateField id="petty-exp-receipt-date" size="l" full className="h-12" value={expReceiptDate} max={todayStr()} onErrorChange={setExpReceiptDateError} disabled={expBusinessFieldsLocked}
                onChange={(v) => {
                  discardDraft();
                  setExpFailed(false);
                  setExpReceiptDate(v);
                }} />
            </div>
            <div className="min-w-[12rem] flex-1 basis-48">
              <label htmlFor="petty-exp-desc" className="system-label mb-1.5 block text-xs font-medium text-content-secondary">{t('pettyCash.form.descriptionOptional')}</label>
              <input
                id="petty-exp-desc"
                type="text"
                placeholder={t('pettyCash.form.descriptionPlaceholder')}
                value={expDescription}
                disabled={expBusinessFieldsLocked}
                onChange={(e) => {
                  discardDraft();
                  setExpFailed(false);
                  setExpDescription(e.target.value);
                }}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleAddExpense(); }}
                className="system-field min-h-12 w-full rounded-lg border border-line bg-surface-input px-3 py-2.5 text-sm text-content"
              />
            </div>
            <Button
              variant="danger"
              onClick={handleAddExpense}
              disabled={expSubmitting || !!expReceiptDateError || expCommandRecorded || quickBusy || !cashOperatorKnown
                || (!canRecordExpense && !expOutcomeUncertain)}
              className="min-h-12 min-w-40 px-6 py-2.5 text-sm font-semibold"
            >
              {expSubmitting
                ? t('pettyCash.form.recording')
                : expFailed
                  ? t('pettyCash.bar.retry')
                  : parsePositiveYen(expAmount) != null
                    ? t('pettyCash.form.recordAmount', { amount: fmtYen(parsePositiveYen(expAmount)!) })
                    : t('pettyCash.form.record')}
            </Button>
          </div>
          <p className="system-note mt-2 text-[11px] leading-relaxed text-content-tertiary">
            {t('pettyCash.form.accountHelp')}
          </p>
        </div>

        <div hidden={entryMode !== 'REFILL'}>
          <PettyCashRefillForm
            variant="bar"
            initialDate={cashContext?.serverBusinessDate ?? todayStr()}
            operatorName={authOperatorName}
            available={canRefill}
            onRecorded={refreshBookMonth}
            onPendingChange={setRefillPending}
          />
        </div>
        </LoadGate>
      </section>
    </div>
  );
}
