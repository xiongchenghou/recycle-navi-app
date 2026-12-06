import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { cashDailyApi, type CashDailyApi } from '../api/cashDaily';
import { createCashDailyMock } from '../api/cashDailyMock';
import PageHeader from '../components/PageHeader';
import LoadGate from '../components/ui/LoadGate';
import Skeleton from '../components/ui/Skeleton';
import CashCalcBar, { type CashTileSubs } from '../components/cashDaily/CashCalcBar';
import CashChangeTimeline from '../components/cashDaily/CashChangeTimeline';
import CashDateNav from '../components/cashDaily/CashDateNav';
import CashPeriodView from '../components/cashDaily/CashPeriodView';
import CashViewSwitch from '../components/cashDaily/CashViewSwitch';
import CashNotices from '../components/cashDaily/CashNotices';
import CashOpeningDialog from '../components/cashDaily/CashOpeningDialog';
import CashPostCloseBox from '../components/cashDaily/CashPostCloseBox';
import CashLedgerTable from '../components/cashDaily/CashLedgerTable';
import CashReplenishDialog from '../components/cashDaily/CashReplenishDialog';
import CashSettleWorkbench from '../components/cashDaily/CashSettleWorkbench';
import CashSpentSummary from '../components/cashDaily/CashSpentSummary';
import CashSpentTable from '../components/cashDaily/CashSpentTable';
import { useCashDailyDay } from '../hooks/useCashDailyDay';
import { useI18n } from '../i18n/useI18n';
import { useAuthStore } from '../stores/useAuthStore';
import type { ReplenishKind } from '../types/cashDaily';
import { countsTotal, isCashDailyLive, yen } from '../utils/cashDaily';
import { cashInputsLocked, liveSettleBlocked, resolveCashDate, settlePrecheck } from '../utils/cashDailyPage';
import { cashDailySampleSeed } from '../utils/cashDailySample';
import {
  clueAction, countCashMissing, countedTileSub, diffTileSub, initTileSub, spentTileParts, tileAction, topTileSub,
  type CashDialogKind, type CashTile, type TileAction,
} from '../utils/cashDailyTiles';
import type { LedgerChip } from '../utils/cashLedgerTable';
import { summarizeSpent } from '../utils/cashSpentSummary';
import { periodLabel, periodStart, resolveAnchor, resolveCashView, unitOf, type CashView } from '../utils/cashPeriodSummary';
import type { TranslationKey } from '../i18n/types';

/**
 * 🔴 最高指示 111 ④「等齐再画」: 1 日分（summary・②・草稿・③・突合）が全部返るまで、本物の頁と同じ形の灰色の骨架を出す。
 * 前日未決算の横幅が出得る 1 行・算式の磁貼の列・③④ の 2 枚・明細の表の行。日付条（CashDateNav）と見出しは外で普通に出す
 */
function CashDailySkeleton() {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Skeleton className="h-10 w-full rounded-lg" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 min-[1500px]:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-28 rounded-[14px]" />)}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {[0, 1].map(i => (
          <div key={i} className="flex flex-col gap-2 rounded-xl border border-line bg-surface-card p-3">
            <Skeleton className="h-6 w-40" />
            {Array.from({ length: 6 }, (_, r) => <Skeleton key={r} className="h-8 w-full" />)}
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface-card p-3">
        <Skeleton className="h-6 w-48" />
        {Array.from({ length: 5 }, (_, r) => <Skeleton key={r} className="h-7 w-full" />)}
      </div>
    </div>
  );
}

function flash(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  el.classList.remove('cash-flash');
  void el.offsetWidth;
  el.classList.add('cash-flash');
}

/** 営業日（JST）の今日。端末の時刻帯に依らず日本の日付で決める */
function todayJst(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
}

/**
 * 現金日結（新・横並び版）。大王が選んだ設計（artifact 版 8）: 上に計算、①②③④ の 4 つの塊を 1 行、下に出納帳との突き合わせ。
 * v4（大王 2026-10-20「照 v4 做」）: 計算は押せる磁貼になり、幅の上限（1500px）を外して出納帳は画面の幅いっぱい。
 *
 * 🔴 `/cash`（と旧ブックマーク用の `/cash/new`）は**本物の接口**で動く（契約 v1.1・formulaVersion 2）。見本データは `?mock=1`
 * のときだけ（画面に明記）。旧画面（DailyCashSettlementPage）は `/cash/old` に退いた（メニューに出さない・触らない）。
 * （api／date の引数は試験用。画面からは渡さない）
 * 1 日分の読み書きは hooks/useCashDailyDay、式は utils/cashDaily.computeCashDaily の 1 本。
 */
export default function CashDailyPage({ api: injectedApi, date: injectedDate }: { api?: CashDailyApi; date?: string } = {}) {
  const { t } = useI18n();
  const role = useAuthStore(s => s.role);
  const [params, setParams] = useSearchParams();
  const isAdmin = role === 'ADMIN';
  // 月／四半期／年は管理者だけ（大王 2026-10-25 問答卡）。操作員は URL に view があっても日のまま・切替も出さない
  const view = resolveCashView(params.get('view'), isAdmin);
  const today = todayJst();
  const changeView = (next: CashView) => {
    const p = new URLSearchParams(params);
    if (next === 'day') { p.delete('view'); p.delete('anchor'); }
    else {
      // 日から入るときは見ていた日を含む期間を出す（過去の日を見ていれば、その月）
      if (view === 'day') { const d = resolveAnchor(params.get('date'), today); if (d === today) p.delete('anchor'); else p.set('anchor', d); }
      p.set('view', next);
    }
    setParams(p);
  };
  const switcher = isAdmin ? <CashViewSwitch view={view} onChange={changeView} /> : null;
  if (view === 'day') {
    return <CashDailyDayView api={injectedApi} date={injectedDate} topBar={switcher && <div className="flex items-center">{switcher}</div>} />;
  }
  const unit = unitOf(view);
  const anchor = resolveAnchor(params.get('anchor'), today);
  const label = periodLabel(unit, anchor);
  const goAnchor = (next: string) => {
    const p = new URLSearchParams(params);
    if (periodStart(unit, next) === periodStart(unit, today)) p.delete('anchor'); else p.set('anchor', next);
    setParams(p);
  };
  return (
    <div data-testid="cash-daily-page" data-phase="period">
      <PageHeader title={t('cashDaily.title')} subtitle={t(label.key as TranslationKey, label.params)} />
      <div className="flex min-w-0 flex-col gap-3 p-3 md:p-4">
        <CashPeriodView unit={unit} anchor={anchor} today={today} switcher={switcher} onAnchor={goAnchor} />
      </div>
    </div>
  );
}

/** 日の表示（今までの現金日結そのもの）。topBar＝管理者だけの「日／月／四半期／年」の切替（日付条の上・月以降と同じ位置） */
function CashDailyDayView({ api: injectedApi, date: injectedDate, topBar }: { api?: CashDailyApi; date?: string; topBar?: ReactNode }) {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const live = isCashDailyLive(!!injectedApi, params);
  const today = todayJst();
  const date = injectedDate ?? resolveCashDate(params.get('date'), today);
  const api: CashDailyApi = useMemo(() => injectedApi ?? (live ? cashDailyApi : createCashDailyMock(cashDailySampleSeed())), [injectedApi, live]);
  const day = useCashDailyDay(api, date);
  // ③ の磁貼から出納帳の表へ絞って飛ぶ合図（id＝飛ぶ先）。表が絞り込みを描いてから飛ぶ（下の effect）
  const [ledgerFocus, setLedgerFocus] = useState<{ chip: LedgerChip; id: string; seq: number } | null>(null);
  useEffect(() => { if (ledgerFocus) flash(ledgerFocus.id); }, [ledgerFocus]);
  const { calcFigures } = day;
  // 今日の変更を読み直す合図: 1 日分の読み直し・補充・出納帳・決算のどれかが変わったとき（同じ値なら同じ物）
  const changesKey = useMemo(() => ({}), [day.summary, day.topRows, day.topCancelled, day.topToday, day.reconcile, day.closed]); // eslint-disable-line react-hooks/exhaustive-deps -- 中身は使わない。変わったことだけを伝える
  // ③ の磁貼の「要確認 N 人」は ③ の塊（CashSpentSummary）と同じ数え方
  const spentSummary = useMemo(() => summarizeSpent(day.spentRows), [day.spentRows]);
  // ③ の「未記入 N 件」と、押したときに出納帳の表へ飛ぶかは同じ数（現金の伝票だけ・utils/cashDailyTiles）
  const cashMissing = useMemo(() => countCashMissing(day.reconcile), [day.reconcile]);
  // ①② の小窓（v4 PR2）。開いた日を控え、日が替わったら（日付条・ブラウザの戻る）閉じる —— 別の日の ① を黙って直させない。
  // 控えも捨てる（元の日へ戻ったとき勝手に開き直さない）。recordKind＝② の磁貼の下のボタンから開いた種類
  const [dialog, setDialog] = useState<{ kind: CashDialogKind; recordKind: ReplenishKind | null; date: string } | null>(null);
  if (dialog && dialog.date !== date) setDialog(null);
  const openDialog = dialog?.date === date ? dialog : null;
  const closeDialog = () => setDialog(null);
  // 全画面の決算台（v4 PR3）。①② の小窓と同じく開いた日を控え、日が替わったら閉じる。①② の小窓はこの上に重ねて開く
  const [wb, setWb] = useState<{ date: string } | null>(null);
  if (wb && wb.date !== date) setWb(null);
  const wbOpen = wb?.date === date;
  const openWb = () => setWb({ date });
  /** 磁貼・手がかりを押したときに起きること（決めるのは utils/cashDailyTiles の tileAction / clueAction。ここは実行するだけ） */
  const run = (action: TileAction) => {
    if (action.kind === 'dialog') {
      if (action.dialog === 'settle') openWb();
      else setDialog({ kind: action.dialog, recordKind: null, date });
      return;
    }
    const chip = action.ledgerChip;
    if (chip) setLedgerFocus(f => ({ chip, id: action.id, seq: (f?.seq ?? 0) + 1 }));
    else flash(action.id);
  };
  const onTile = (tile: CashTile) => run(tileAction(tile, cashMissing));
  const lock = cashInputsLocked(day.closed, day.reentering, day.writeRetired);
  const settledView = day.closed !== null && !day.reentering;
  const goDate = (next: string) => {
    day.flushPending();                       // 待っている保存を先に送ってから日を替える
    const p = new URLSearchParams(params);
    if (next === today) p.delete('date'); else p.set('date', next);
    setParams(p);
  };
  const v3 = day.stamp.kind !== 'off';
  const stampPending = day.stamp.kind === 'todo' || day.stamp.kind === 'done'
    ? { kind: day.stamp.kind, total: day.stamp.total, count: day.stamp.count } : null;
  // 保存がまだ届いていない間だけ、ブラウザを閉じる・再読込を止める（旧日結 ④）
  useEffect(() => {
    if (!day.pendingSave) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { day.flushPending(); e.preventDefault(); };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [day.pendingSave, day.flushPending]);   // eslint-disable-line react-hooks/exhaustive-deps -- day は毎回作り直す入れ物。見るのはこの 2 つだけ
  // 後端の新口径（formulaVersion 2）が稼働するまで、本物の接口では日結を書かせない（旧口径で誤った日結が残る・A 条件）。見本は対象外
  const settleBlocked = liveSettleBlocked(live, day.summary, day.closed, day.reentering);
  const settleBlockedNote = day.writeRetired ? t('cashDaily.writeRetired') : settleBlocked ? t('cashDaily.liveSettleBlocked') : undefined;
  const hhmm = day.draftSavedAt
    ? `${String(day.draftSavedAt.getHours()).padStart(2, '0')}:${String(day.draftSavedAt.getMinutes()).padStart(2, '0')}` : '';

  /**
   * 画面に残る塊（D 草稿 v2・2026-10-20「照 v2 做」）。v4 PR2 で ①② は小窓へ移し、残るのは ③ ④ の 2 枚（同じ高さ）。
   * ③ は中身が増えても<b>カードの中で</b>スクロールし、行の高さは ④（面額の表・高さが決まっている）が決める。明細は下の整頁幅の表へ出した（一張一行・点開不要）。
   * scroll＝中身を絶対配置して行の高さに寄与させない（md 以上）。1 列の手機幅では最大高さで止める。
   * overlay＝scroll の枠の下端に重ねる 1 行（最高指示 111: 出ても消えても中身を押し下げない。重なる分だけ中身の下に余白を足す）。
   */
  const blockShell = (id: string, no: string, title: string, total: number, children: React.ReactNode, scroll = false, overlay: React.ReactNode = null) => (
    <section id={id} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-surface-card" data-testid={id}>
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span aria-hidden="true" className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-blue-600 text-[13px] font-extrabold text-white">{no}</span>
        <h2 className="flex-1 text-[15px] font-bold text-content">{title}</h2>
        <b className="text-xl tabular-nums text-content" data-testid={`${id}-total`}>{yen(total)}</b>
      </header>
      {scroll
        ? (
          <div className="relative min-h-0 flex-1 md:min-h-[320px]">
            <div className={`max-h-[60vh] overflow-y-auto md:absolute md:inset-0 md:max-h-none ${overlay ? 'pb-12' : ''}`} data-testid={`${id}-scroll`}>{children}</div>
            {overlay}
          </div>
        )
        : children}
    </section>
  );

  if (day.phase !== 'ready') {
    return (
      <div data-testid="cash-daily-page" data-phase={day.phase}>
        <PageHeader title={t('cashDaily.title')} subtitle={date} />
        <div className="flex min-w-0 flex-col gap-3 p-3 md:p-4">
        {topBar}
        <CashDateNav date={date} today={today} onGo={goDate} />
        {day.phase === 'loading'
          // 骨架は読み込みのたびに付け直す（日を替える・再読込も同じ形の骨架から一度で画く）。2 秒を超えたら LoadGate が「読み込み中…」を重ねる
          ? <LoadGate settled={false} skeleton={<CashDailySkeleton />} testId="cash-daily-skeleton">{null}</LoadGate>
          : day.phase === 'blocked'
          ? <p role="status" data-testid="cash-read-blocked" className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{t('cashDaily.readBlocked')}</p>
          : (
            <div role="alert" className="flex items-center gap-3 text-red-700 dark:text-red-300">
              <span>{t('cashDaily.loadFailed')}</span>
              <button type="button" onClick={() => void day.reload()} data-testid="cash-reload" className="h-10 rounded-lg border border-line px-3 font-bold text-content">{t('cashDaily.retry')}</button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const openingSaving = day.initStatus === 'saving';
  // 前日までの未決算は開いたときの読み込みでだけ決める（hook 側で固定・出納帳の操作後の引き直しで出たり消えたりしない）
  const gap = day.prevUnsettled;
  // 磁貼の下の一行（判断は utils/cashDailyTiles。金額・件数はサーバの値）
  const tileSubs: CashTileSubs = {
    init: initTileSub({
      countsTotal: countsTotal(day.init), legacy: day.initLegacy, carriedFrom: day.initCarriedFrom, saving: openingSaving,
      setAt: day.summary?.opening?.setAt, setBy: day.summary?.opening?.setBy,
    }),
    top: topTileSub(day.topRows, calcFigures.topTotal),
    spent: spentTileParts(spentSummary.count, spentSummary.suspects.length, cashMissing),
    counted: countedTileSub(calcFigures.countedTotal, day.stamp, day.closed?.stamp?.takenBy != null),
    diff: diffTileSub({
      countedTotal: calcFigures.countedTotal, difference: calcFigures.difference,
      settled: settledView && day.closed ? { closedAt: day.closed.closedAt, closedBy: day.closed.closedBy, difference: day.closed.components.difference } : null,
      changesAfter: day.summary?.postCloseChanges?.count ?? 0,
    }),
  };
  return (
    <div data-testid="cash-daily-page" data-phase="ready">
      <PageHeader
        title={t('cashDaily.title')}
        subtitle={<span data-testid="cash-date">{date}</span>}
        actions={(
          <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-lg px-2.5 py-1 text-[13px] font-bold ${day.draftStatus === 'error'
          ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
          : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'}`} data-testid="cash-draft-saved" data-status={day.draftStatus}>
          {day.draftStatus === 'saving' ? t('cashDaily.saving')
            : day.draftStatus === 'error' ? t('cashDaily.saveFailed')
              : hhmm ? t('cashDaily.draftSaved', { time: hhmm }) : t('cashDaily.draftIdle')}
        </span>
        {!live && <span data-no-jump="initial" className="rounded-lg border border-dashed border-line bg-surface-alt px-2.5 py-1 text-[13px] text-content-secondary" data-testid="cash-sample-banner">{t('cashDaily.sample')}</span>}
        {day.closed && <span className="rounded-lg bg-blue-50 px-2.5 py-1 text-[13px] font-bold text-blue-700 dark:bg-blue-950/40 dark:text-blue-300" data-testid="cash-closed-badge">
          {t('cashDaily.closedAt', { time: day.closed.closedAt.slice(11, 16), by: day.closed.closedBy })}</span>}
          </div>
        )}
      />
    <div className="flex min-w-0 flex-col gap-3 p-3 md:p-4">
      {topBar}
        <CashDateNav date={date} today={today} onGo={goDate} />
      <style>{`.cash-flash{animation:cashFlash 1.4s}@keyframes cashFlash{0%{box-shadow:0 0 0 4px #d97706}100%{box-shadow:0 0 0 0 transparent}}@media (prefers-reduced-motion: reduce){.cash-flash{animation:none;outline:3px solid #d97706}}`}</style>
      {date < today && <p className="text-sm font-semibold text-content-secondary" data-testid="cash-past-day">{t('cashDaily.pastDay', { date })}</p>}
      {day.writeRetired && (
        <p role="alert" data-testid="cash-write-retired" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 dark:bg-red-950/40 dark:text-red-200">{t('cashDaily.writeRetired')}</p>
      )}
      {gap && (
        <div role="status" data-no-jump="initial" data-testid="cash-prev-unsettled" className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="flex-1">{t(gap.from === gap.to ? 'cashDaily.prevUnsettled.one' : 'cashDaily.prevUnsettled.range', { from: gap.from, to: gap.to, lastClosed: gap.lastClosed })}</span>
          <button type="button" onClick={() => goDate(gap.from)} data-testid="cash-prev-unsettled-go" className="h-9 rounded-lg border border-amber-600 px-3">{t('cashDaily.prevUnsettled.go', { date: gap.from })}</button>
        </div>
      )}
      {/* 知らせの置き場は 1 か所: 小窓・決算台を開いている間はその中（暗い覆いの後ろに出すと気づけない） */}
      {!openDialog && !wbOpen && <CashNotices notices={day.notices} onDismiss={day.dismissNotice} />}
      {day.draftConflict && !wbOpen && (
        <div role="alert" data-testid="cash-draft-conflict" className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <span>{t('cashDaily.draft.conflict', { by: day.draftConflict.updatedBy, time: day.draftConflict.updatedAt.slice(11, 16) })}</span>
          <button type="button" onClick={() => day.resolveConflict('theirs')} data-testid="cash-conflict-theirs" className="h-9 rounded-lg border border-amber-600 px-3">{t('cashDaily.draft.useTheirs')}</button>
          <button type="button" onClick={() => day.resolveConflict('mine')} data-testid="cash-conflict-mine" className="h-9 rounded-lg border border-amber-600 px-3">{t('cashDaily.draft.keepMine')}</button>
        </div>
      )}

      {/* 決算の後に直された日の橙の箱。決算台を開いている間は決算台の中に出す（置き場は 1 か所） */}
      {settledView && !wbOpen && day.closed && (day.summary?.postCloseChanges?.count ?? 0) > 0 && (
        <CashPostCloseBox settledDifference={day.closed.components.difference} nowDifference={calcFigures.difference}
          items={day.summary?.postCloseChanges?.items ?? []} />
      )}

      {/* 算式の磁貼（v4）。下へ送って磁貼が上へ抜けると、44px の細い算式条が上に貼り付く（CashCalcBar の中） */}
      <CashCalcBar figures={calcFigures} settled={settledView} settleBlockedNote={settleBlockedNote} onSettle={openWb} onJump={target => run(clueAction(target))}
        onTile={onTile} onTopAction={kind => setDialog({ kind: 'top', recordKind: kind, date })} topActionsDisabled={lock.opening} subs={tileSubs}
        v3={v3} stamp={stampPending} legacyNote={settledView && day.closed?.formulaVersion === 2} />

      {/* ①② の塊は畳んだ（v4 PR2）: 入力は磁貼から開く小窓だけ。④ は全画面の決算台（CashSettleWorkbench・PR3）へ移した。残るのは ③ */}

      <div className="grid gap-3">
        {blockShell('cash-block-3', '③', t(v3 ? 'cashDaily.b3.titleV3' : 'cashDaily.b3.title'), day.spentTotal, (
          <CashSpentSummary rows={day.spentRows} v3={v3} onJump={() => flash('cash-spent-detail')} />
        ), true,
        // ③ の明細だけ読めなかった: 出納帳の操作の後の引き直しでも出たり消えたりするので、流れに入れず ③ の枠の下端に重ねる（最高指示 111）
        day.spentError && (
          <p role="status" data-no-jump="float" data-testid="cash-spent-error" className="absolute inset-x-0 bottom-0 z-10 flex flex-wrap items-center gap-2 border-t border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
            <span className="flex-1">{t('cashDaily.b3.loadFailed')}</span>
            <button type="button" onClick={() => void day.refreshLedger().catch(() => undefined)} data-testid="cash-spent-retry" className="h-8 rounded-lg border border-amber-600 px-2">{t('cashDaily.retry')}</button>
          </p>
        ))}
      </div>

      {settledView && <p className="text-xs text-content-secondary" data-testid="cash-settled-footer">{t('cashDaily.settledFooter')}</p>}

      <section id="cash-spent-detail" className="min-w-0 overflow-x-auto rounded-xl border border-line bg-surface-card" data-testid="cash-spent-detail">
        <h2 className="border-b border-line px-3 py-2 text-[15px] font-bold text-content">{t('cashDaily.b3s.detailTitle')}</h2>
        <CashSpentTable rows={day.spentRows} total={day.spentNetTotal} stampDeductionTotal={day.spentStampTotal} v3={v3} />
      </section>

      <div id="cash-reconcile-anchor">
        <CashLedgerTable data={day.reconcile} canAdd={date === today} daySettled={day.closed !== null} date={date} today={today} spentRows={day.spentRows} focusChip={ledgerFocus}
          difference={settlePrecheck(calcFigures.countedTotal) ? null : calcFigures.difference}
          actions={{
            add: day.addLedger, cancel: day.cancelLedger, changes: day.ledgerChanges,
            amendExpense: day.amendExpense, cancelExpense: day.cancelExpense,
            moveLedger: day.moveLedger, moveExpense: day.moveExpense, isSettled: day.isDaySettled,
            afterChanged: () => day.refreshLedger().catch(() => undefined),
          }} />
      </div>

      <CashChangeTimeline api={api} date={date} refreshKey={changesKey} />

      {/* 決算台は ①② の小窓より先に描く —— 小窓は決算台の上に重なる（層の帳簿で Esc は最前面だけ閉じる） */}
      {wbOpen && (
        <CashSettleWorkbench day={day} date={date} today={today} settleBlockedNote={settleBlockedNote}
          dialogOpen={openDialog !== null} onOpenDialog={kind => setDialog({ kind, recordKind: null, date })} onClose={() => setWb(null)} />
      )}

      {openDialog?.kind === 'init' && <CashOpeningDialog day={day} disabled={lock.opening} onClose={closeDialog} />}
      {openDialog?.kind === 'top' && (
        <CashReplenishDialog key={date} day={day} disabled={lock.opening || day.topBusy} closed={day.closed !== null}
          initialKind={openDialog.recordKind} onClose={closeDialog} />
      )}

    </div>
    </div>
  );
}
