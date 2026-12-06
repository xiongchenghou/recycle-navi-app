/**
 * 出納帳の統計区が要る追加データの取得。
 *
 * <p>⚠️ <b>6本を Promise.all にまとめない。</b> 1本の失敗が他を巻き込むと、
 * 画面は「取得できた分だけ0扱い」で嘘をつく — `PublicPricePage.modeState` の
 * 実例と同じ罠（無関係な取得が失敗しただけで、正しく取れた分まで無かった
 * ことにされた）。各スライスは自分の {data,loading,error} を持ち、
 * 失敗した部分だけ「読み込めませんでした」と言う。</p>
 *
 * <p>⚠️ <b>グラフ・品目の4本（当期補充・環比・曜日分布・品目別集計）は展開されている間だけ
 * 発火する。</b> 収起時は何もリクエストしない — 大王が /ledger を開くたび、見てもいない統計の
 * ために毎回追加でリクエストが飛ぶのは無駄（月次表示は既に 1,500 行ぶん
 * 取得済み）。<b>印刷済未確定（pending）だけは例外</b> — 「打印了超过一天没确认」の
 * 注意喚起は統計を開かなくても見えているべきなので、マウント時に即発火する。</p>
 */

import { useCallback, useEffect, useState } from 'react';
import { cashApi } from '../api/cashManagement';
import type {
  CashDeposit,
  CashLedgerEntry,
  QuantityAnalysis,
  LedgerDailyTotalRow,
  LedgerMisfiledRow,
  LedgerProductSummaryRow,
  LedgerUnconfirmedSalesPartnerRow,
  Slip
} from '../types';
import { type LedgerRange, ledgerApiArgs, previousLedgerRange, rollingWindow } from '../utils/ledgerRange';
import { LEDGER_STATS_ROLLING_WINDOW_DAYS } from '../utils/cashLedgerStats';

export interface AsyncSlice<T> {
  data: T | null;
  loading: boolean;
  error: boolean;
}

function idleSlice<T>(): AsyncSlice<T> {
  return { data: null, loading: false, error: false };
}

export interface LedgerDailyTotalsAndDeposits {
  dailyTotals: LedgerDailyTotalRow[];
  deposits: CashDeposit[];
}

export interface LedgerStatsData {
  /** 当期の補充記録（毎日の推移の「補充」線に要る。ledger 本体は呼び出し元から渡ってくる） */
  deposits: AsyncSlice<CashDeposit[]>;
  /** 環比の相手（前日 or 前月）。明細は使わないので日別合計の軽量パスで取る */
  previous: AsyncSlice<LedgerDailyTotalsAndDeposits>;
  /** 曜日別統計の元になる直近90日（範囲の末端が基準 — today ではない） */
  rolling: AsyncSlice<LedgerDailyTotalsAndDeposits>;
  /** 印刷済み・支払確定されていない伝票（跨日のみを画面側で選ぶ） */
  pending: AsyncSlice<Slip[]>;
  /**
   * pending スライスだけを取り直す（2026-08-22・Codex 査読 P2）。
   *
   * <p>先出し帯（{@link unconfirmedSalesPartner}）で伝票の区分を売りへ訂正すると、
   * その伝票はもう `slipType: 'PURCHASE'` の検索条件に当たらなくなるはずだが、
   * pending は<b>マウント時に一度取得したきり</b>なので、訂正した直後は
   * 古いスナップショットのまま「印刷済み・日をまたいで未記入」帯に居座り続ける
   * ——「直したのに、別の帯にはまだ残っている」ように見える。unconfirmedSalesPartner
   * を訂正したときはこちらも一緒に取り直す（refetchMisfiled と同じ理由）。</p>
   */
  refetchPending: () => void;
  /** 当期の品目別集計（重量・金額・加重平均単価）。口径は出納帳そのもの — Service側の注釈参照 */
  productSummary: AsyncSlice<LedgerProductSummaryRow[]>;
  quantitySummary: AsyncSlice<QuantityAnalysis>;
  refetchQuantities: () => void;
  /**
   * 出納帳に居てはいけない/居るのが怪しい行（2026-08-22）。
   *
   * 一覧も理論残高も仕入だけを見るようになったので、外れた行はここでしか見えない。
   * pending と同じく**常時発火**する — 数えずに隠すのは元のバグより悪い。
   */
  misfiled: AsyncSlice<LedgerMisfiledRow[]>;
  /**
   * 要確認スライスだけを取り直す。
   *
   * <p>1 件片付けたあとに呼ぶ。ページ側の `load()` は出納帳と日次サマリしか取り直さず、
   * このスライスは `range` にしか依存しないので、<b>片付けた行と件数が画面に残り続ける</b>。
   * 残ったボタンをもう一度押すと「出納帳に記録されていません」の 409 になり、
   * 直したのに失敗したように見える。</p>
   */
  refetchMisfiled: () => void;
  /**
   * まだ出納帳に届いていない・届いたら {@link misfiled} と同じ形の事故になる伝票
   * （2026-08-22）。misfiled と同じく**常時発火**するが、日付パラメータが無いので
   * `range` には依存しない —— 月を切り替えても取り直す必要が無い。
   */
  unconfirmedSalesPartner: AsyncSlice<LedgerUnconfirmedSalesPartnerRow[]>;
  /** unconfirmedSalesPartner だけを取り直す（misfiled の refetchMisfiled と同じ理由） */
  refetchUnconfirmedSalesPartner: () => void;
}

/** searchPaged は size 必須。跨日リマインダーは元々件数が少ない想定だが、暴走の歯止めは持つ */
const PENDING_FETCH_SIZE = 200;

/**
 * @param range 表示中の日/月範囲
 * @param statsEnabled 統計区（現金の帯・生意の帯）が展開されているか。
 *   deposits/previous/rolling の3本はこれが true の間だけ発火する。
 *   pending（印刷済未確定）は常に発火する — 上の JSDoc 参照。
 */
export function useLedgerStats(range: LedgerRange, statsEnabled: boolean, ledger?: readonly CashLedgerEntry[]): LedgerStatsData {
  const [deposits, setDeposits] = useState<AsyncSlice<CashDeposit[]>>(idleSlice);
  const [previous, setPrevious] = useState<AsyncSlice<LedgerDailyTotalsAndDeposits>>(idleSlice);
  const [rolling, setRolling] = useState<AsyncSlice<LedgerDailyTotalsAndDeposits>>(idleSlice);
  const [pending, setPending] = useState<AsyncSlice<Slip[]>>(idleSlice);
  const [pendingNonce, setPendingNonce] = useState(0);
  const [productSummary, setProductSummary] = useState<AsyncSlice<LedgerProductSummaryRow[]>>(idleSlice);
  const [quantitySummary, setQuantitySummary] = useState<AsyncSlice<QuantityAnalysis>>(idleSlice);
  const [quantityNonce, setQuantityNonce] = useState(0);
  const [misfiled, setMisfiled] = useState<AsyncSlice<LedgerMisfiledRow[]>>(idleSlice);
  /** 要確認スライスの再取得トリガ（片付けた直後に画面を実物へ合わせるため） */
  const [misfiledNonce, setMisfiledNonce] = useState(0);
  const [unconfirmedSalesPartner, setUnconfirmedSalesPartner] =
    useState<AsyncSlice<LedgerUnconfirmedSalesPartnerRow[]>>(idleSlice);
  const [unconfirmedSalesPartnerNonce, setUnconfirmedSalesPartnerNonce] = useState(0);

  useEffect(() => {
    if (!statsEnabled) return;
    let cancelled = false;
    const args = ledgerApiArgs(range);
    setDeposits((prev) => ({ ...prev, loading: true, error: false }));
    cashApi
      .getDeposits(args.date, args.dateTo)
      .then((res) => {
        if (!cancelled) setDeposits({ data: res.data, loading: false, error: false });
      })
      .catch(() => {
        if (!cancelled) setDeposits({ data: null, loading: false, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [statsEnabled, range]);

  useEffect(() => {
    if (!statsEnabled) return;
    let cancelled = false;
    const { dateFrom, dateTo } = previousLedgerRange(range);
    setPrevious((prev) => ({ ...prev, loading: true, error: false }));
    Promise.all([cashApi.getLedgerDailyTotals(dateFrom, dateTo), cashApi.getDeposits(dateFrom, dateTo)])
      .then(([totalsRes, depositRes]) => {
        if (!cancelled) setPrevious({ data: { dailyTotals: totalsRes.data, deposits: depositRes.data }, loading: false, error: false });
      })
      .catch(() => {
        if (!cancelled) setPrevious({ data: null, loading: false, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [statsEnabled, range]);

  useEffect(() => {
    if (!statsEnabled) return;
    let cancelled = false;
    const { dateFrom, dateTo } = rollingWindow(range, LEDGER_STATS_ROLLING_WINDOW_DAYS);
    setRolling((prev) => ({ ...prev, loading: true, error: false }));
    // ⚠️ getLedgerEntries(範囲版) を90日窓に使い回さない — enrichLedgerSequences が
    // selectBatchIds + findDaySequences + findBySlipIds を追加で走らせる。
    // 曜日別統計は日付・件数・現金/非現金だけで足りるので、専用の軽量集計APIを使う
    // （LedgerAnalyticsMapper#findDailyTotals のJavadoc参照）。
    Promise.all([cashApi.getLedgerDailyTotals(dateFrom, dateTo), cashApi.getDeposits(dateFrom, dateTo)])
      .then(([totalsRes, depositRes]) => {
        if (!cancelled) setRolling({ data: { dailyTotals: totalsRes.data, deposits: depositRes.data }, loading: false, error: false });
      })
      .catch(() => {
        if (!cancelled) setRolling({ data: null, loading: false, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [statsEnabled, range]);

  useEffect(() => {
    if (!statsEnabled) return;
    let cancelled = false;
    setProductSummary({ data: null, loading: true, error: false });
    cashApi
      .getLedgerProductSummary(range.dateFrom, range.dateTo)
      .then((res) => {
        if (!cancelled) setProductSummary({ data: res.data, loading: false, error: false });
      })
      .catch(() => {
        if (!cancelled) setProductSummary({ data: null, loading: false, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [statsEnabled, range, quantityNonce, ledger]);

  useEffect(() => {
    if (!statsEnabled) return;
    let cancelled = false;
    setQuantitySummary({ data: null, loading: true, error: false });
    cashApi.getLedgerQuantitySummary(range.dateFrom, range.dateTo)
      .then(res => { if (!cancelled) setQuantitySummary({ data: res.data, loading: false, error: false }); })
      .catch(() => { if (!cancelled) setQuantitySummary({ data: null, loading: false, error: true }); });
    return () => { cancelled = true; };
  }, [statsEnabled, range, quantityNonce, ledger]);

  const refetchQuantities = useCallback(() => setQuantityNonce(n => n + 1), []);

  useEffect(() => {
    // ⚠️ enabled 判定なし — 印刷済未確定の注意喚起はマウント時に常に取りに行く（上の JSDoc 参照）
    let cancelled = false;
    setPending((prev) => ({ ...prev, loading: true, error: false }));
    // floor date は後端設定 app.cash.pending-floor-date が持つ（既定 2026-04-01）。
    // 以前ここに '2026-04-01' を直書きしていた — 8/21 の生産実測で決めた一回性の定数で、
    // 9/01 の正式運用リセット後は前提ごと変わり得るため、サーバー側へ移した（2026-09-01 L-11）。
    // 由来（月別分布の断崖 = Excel 移行データと実記帳待ちの境目）の記録は後端プロパティの
    // コメントと docs を参照。件数上限の歯止めは selectPendingSlips 側の閾値と後端の ORDER で担保。
    cashApi
      .getLedgerPending()
      .then((res) => {
        if (!cancelled) setPending({ data: res.data.slice(0, PENDING_FETCH_SIZE), loading: false, error: false });
      })
      .catch(() => {
        if (!cancelled) setPending({ data: null, loading: false, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [pendingNonce]);

  const refetchPending = useCallback(() => setPendingNonce((n) => n + 1), []);

  useEffect(() => {
    // ⚠️ statsEnabled を見ない。売りが出納帳に混ざっているという事実は、
    // 統計を開いたかどうかとは無関係に見えていなければならない（pending と同じ扱い）。
    let cancelled = false;
    setMisfiled((prev) => ({ ...prev, loading: true, error: false }));
    cashApi
      .getLedgerMisfiled(range.dateFrom, range.dateTo)
      .then((res) => {
        if (!cancelled) setMisfiled({ data: res.data, loading: false, error: false });
      })
      .catch(() => {
        if (!cancelled) setMisfiled({ data: null, loading: false, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [range, misfiledNonce]);

  const refetchMisfiled = useCallback(() => setMisfiledNonce((n) => n + 1), []);

  useEffect(() => {
    // ⚠️ statsEnabled も range も見ない。日付パラメータの無い API なので、月を切り替えても
    // 取り直す必要が無い（misfiled と違い range に依存させると、選んでいる月の外にある
    // 古い伝票が見えなくなり先出しする意味が無くなる — 後端 SQL のコメント参照）
    let cancelled = false;
    setUnconfirmedSalesPartner((prev) => ({ ...prev, loading: true, error: false }));
    cashApi
      .getUnconfirmedSalesPartnerPurchases()
      .then((res) => {
        if (!cancelled) setUnconfirmedSalesPartner({ data: res.data, loading: false, error: false });
      })
      .catch(() => {
        if (!cancelled) setUnconfirmedSalesPartner({ data: null, loading: false, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [unconfirmedSalesPartnerNonce]);

  const refetchUnconfirmedSalesPartner = useCallback(
    () => setUnconfirmedSalesPartnerNonce((n) => n + 1),
    []
  );

  return {
    deposits,
    previous,
    rolling,
    pending,
    refetchPending,
    productSummary,
    quantitySummary,
    refetchQuantities,
    misfiled,
    refetchMisfiled,
    unconfirmedSalesPartner,
    refetchUnconfirmedSalesPartner,
  };
}
