import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { cashApi } from '../api/cashManagement';
import { DifferenceWarning, SummaryCards } from './CashManagementPage';
import { useAuthStore } from '../stores/useAuthStore';
import { useI18n } from '../i18n/useI18n';
import type { CashLedgerEntry, DailyCashSummary } from '../types';
import { parseLedgerRange, ledgerRangeParams, ledgerApiArgs, type LedgerRange } from '../utils/ledgerRange';
import { LedgerStatsPanel } from '../components/cash/LedgerStatsPanel';
import PageHeader from '../components/PageHeader';
import { LedgerBook } from '../components/cash/LedgerBook';
import DayStatusBar from '../components/cash/DayStatusBar';
import type { LedgerFacet } from '../utils/cashLedgerFacet';
import { jstToday } from '../utils/transitionalDeduction';
import { buildLedgerFormulaChip } from '../utils/ledgerSummaryStrip';
import { deriveBalanceStrip } from '../utils/cashBalanceStrip';
import { deriveDayStatus } from '../utils/cashDayStatus';

/**
 * 出納帳（独立ページ）— 月次の査帳の居場所。
 *
 * <p><b>なぜ独立させるのか</b>（大王の裁定 2026-08-08）: 範囲表示は日常運用ページ
 * （式帯・点鈔・補充）の下に埋もれており、月をまたいで帳簿を読む仕事の居場所が
 * 無かった。ここは<b>読むためだけの画面</b> — 記録・点鈔・補充は置かない。</p>
 *
 * <p><b>画面は {@link LedgerBook}</b>（裁定 178〔仮番〕・2026-11-02〜）。以前は /cash/old と共用の
 * <code>LedgerTab</code> に頁見出し・貼付き帯を重ねていたが、1920 幅でも表が下半分しか使えなかった。
 * <code>LedgerTab</code> は /cash/old のためにそのまま残す（あちらは変えない）。
 * 行の ⋯ から「伝票を見る」で読取専用の取引履歴へ下钻する（旧 /cash へは戻さない —
 * 補充・点鈔の旧書込み導線が復活するため）。</p>
 *
 * <p>⚠️ 単日の API 呼び出しは {@link ledgerApiArgs} が dateTo を絶対に付けない —
 * ここを壊すと繰越が理由も無く消える（このモジュールの最重要の契約）。</p>
 */

export default function CashLedgerPage() {
  const { t } = useI18n();
  const operatorName = useAuthStore((s) => s.operatorName);
  const role = useAuthStore((s) => s.role);
  // 業務日は JST（Windows の PC が JST でなくても「今日」がずれない）。URL に期間が無い入口は「日＝今日」
  const today = jstToday();
  /**
   * 見ている範囲は **URL に持つ**。
   *
   * `useState` だけだと「3 年前を見る → 1 件下钻 → 戻る」で**今月へ巻き戻る**。
   * 月次査帳は 1 か月ぶん眺めてから何度も下钻する使い方なので、
   * 戻るたびに今月へ飛ばされると 36 回押し直しになる。
   *
   * ⚠️ 書き戻しは `{ replace: true }`。月を送るたびに履歴が積まれると
   * 「戻る」が月送りの取り消しに化けて、前の画面へ帰れなくなる。
   * 期間の無い／壊れた値は黙って「日＝今日」へ倒す（2026-10-09〜。以前は今月）（`localStorage` に「今どの画面か」を入れる形は
   * 取らない —— 開くたび再現して抜けられなくなる罠が既知）。
   */
  const [searchParams, setSearchParams] = useSearchParams();
  const [range, setRange] = useState<LedgerRange>(() =>
    parseLedgerRange({ date: searchParams.get('date'), ym: searchParams.get('ym') }, today, 'day')
  );
  const [ledger, setLedger] = useState<CashLedgerEntry[]>([]);
  const [summary, setSummary] = useState<DailyCashSummary | null>(null);
  /** 手元の ledger／summary がどの期間の物か（`dateFrom|dateTo`）。今の期間と違う間は表を骨架にする（裁定 120） */
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  /** 今の期間の読込みが失敗したか。失敗は表の位置に赤＋再読み込み（toast だけだと見落とす） */
  const [loadFailed, setLoadFailed] = useState(false);
  /**
   * 統計区からの連動絞込み。状態はこのページが持つ（統計区は表示だけ）—
   * 表（{@link LedgerTab}）と統計区（{@link LedgerStatsPanel}）の両方が
   * 同じ facet を見る必要があるため、どちらの内部 state にもできない。
   */
  const [facet, setFacet] = useState<LedgerFacet | null>(null);

  const { dateFrom, dateTo } = range;

  /**
   * 最後に出した読込みの番号。期間の切替は読込み中も押せるので、
   * 「月（遅い）→ 日（速い・成功）→ 月が後から失敗」の順で古い応答が今の期間を
   * 上書き／空にしないよう、今の番号の応答だけを反映する。
   */
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const args = ledgerApiArgs(range);
      const [ledRes, sumRes] = await Promise.all([
        cashApi.getLedgerEntries(args.date, args.dateTo),
        cashApi.getDailySummary(args.date, args.dateTo),
      ]);
      if (seq !== loadSeq.current) return;
      setLedger(ledRes.data);
      setSummary(sumRes.data);
      setLoadFailed(false);
      setLoadedKey(`${range.dateFrom}|${range.dateTo}`);
    } catch {
      if (seq !== loadSeq.current) return;
      setLoadedKey(`${range.dateFrom}|${range.dateTo}`);
      // 🔴 前の期間の行を残さない（2026-10-25 大王:「月」を押して失敗したのに 10/25 の行が
      //    「10/1〜10/31」の見出しの下に残り、月の帳簿に見えた）。失敗は空の表＋通知で言う
      setLedger([]);
      setSummary(null);
      setLoadFailed(true);
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load]);
  // 行へ渡す —— 毎回新しい関数だと LedgerRow の memo が全行で外れる
  const reload = useCallback(() => { void load(); }, [load]);
  // 失敗からの再読み込みは骨架へ戻してから読む（赤い枠のまま待たせない）。行の操作後の reload は骨架にしない
  const retry = useCallback(() => { setLoadedKey(null); void load(); }, [load]);

  // 期間を変えたら絞込みも解除する。前の月で選んだ客が今月にたまたま同名で居て、
  // 気づかないまま絞られ続ける事故を防ぐ（統計区からの facet は「この期間の話」）
  useEffect(() => {
    setFacet(null);
  }, [dateFrom, dateTo]);

  // 画面の範囲 → URL（履歴は増やさない）。戻ってきたときに同じ月が復元される
  useEffect(() => {
    const want = ledgerRangeParams(range);
    const wantYm = want.ym ?? '';
    const wantDate = want.date ?? '';
    if ((searchParams.get('ym') ?? '') === wantYm && (searchParams.get('date') ?? '') === wantDate) return;
    const next = new URLSearchParams(searchParams);
    if (want.ym) next.set('ym', want.ym); else next.delete('ym');
    if (want.date) next.set('date', want.date); else next.delete('date');
    setSearchParams(next, { replace: true });
  }, [range, searchParams, setSearchParams]);

  // URL → 画面（ブラウザの戻る/進みで URL だけが変わる経路）
  useEffect(() => {
    const fromUrl = parseLedgerRange({ date: searchParams.get('date'), ym: searchParams.get('ym') }, today, 'day');
    if (fromUrl.dateFrom === range.dateFrom && fromUrl.dateTo === range.dateTo && fromUrl.mode === range.mode) return;
    setRange(fromUrl);
    // range・today は意図的に依存から外す — searchParams が変わったときだけ拾う一方向の同期
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const isMonth = range.mode === 'month';
  const state: 'loading' | 'ok' | 'error' =
    loadedKey !== `${dateFrom}|${dateTo}` ? 'loading' : loadFailed ? 'error' : 'ok';
  const dayStatus = summary && !isMonth ? deriveDayStatus(summary, false, deriveBalanceStrip(summary, false)) : null;

  return (
    /* ページ枠は p-4 md:p-6（他の全画面と同じ）。`max-w-[1600px] mx-auto` は付けない —
       1920px の画面で表が 1552 に縮む（毎月の査帳で使う画面なので実害がある）。 */
    <div className="system-page" data-system-page="CashLedgerPage">
      {/* 見出しは全画面共通の PageHeader（戻る・図標・x 位置を揃える・2026-08-17 大王）。日／月・日付・合図は表の顶栏 */}
      <PageHeader title={t('ledger.title')} />
      <div className="px-4 pb-4 md:px-6 md:pb-6">
        <LedgerStatsPanel
          range={range}
          ledger={ledger}
          facet={facet}
          onFacetChange={setFacet}
          role={role}
          operatorName={operatorName || ''}
          onLedgerChanged={reload}
          strip={{
            formula: buildLedgerFormulaChip(state === 'ok' ? summary : null, isMonth),
            // 式の浮層の中身：締めの状態（単日）→ 式の帯 → 締めた後の差額の警告
            summaryNode: summary && state === 'ok' ? (
              <div className="space-y-3">
                <DayStatusBar status={dayStatus} actions={[]} onGo={() => undefined} />
                <SummaryCards
                  summary={summary}
                  ledger={ledger}
                  isRangeMode={isMonth}
                  onGo={() => undefined}
                  showInlineDetails={false}
                  showOperationalCashActions={false}
                />
                {!isMonth && <DifferenceWarning summary={summary} />}
              </div>
            ) : null,
            render: (bar) => (
              <LedgerBook
                range={range}
                today={today}
                onRangeChange={setRange}
                ledger={ledger}
                summary={state === 'ok' ? summary : null}
                state={state}
                onReload={reload}
                onRetry={retry}
                facet={facet}
                onClearFacet={() => setFacet(null)}
                role={role}
                bar={bar}
              />
            ),
          }}
        />
      </div>
    </div>
  );
}
