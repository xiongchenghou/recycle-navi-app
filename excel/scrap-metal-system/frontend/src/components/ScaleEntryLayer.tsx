import { traceTakeResult, traceUsage } from '../utils/pcTrace/usageTrace';
import { pcTraceKey } from '../hooks/usePcTrace';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import ScaleRestBand from './slip/ScaleRestBand';
import { useUsualTare } from '../hooks/useSlipTakeCam';
import { slipTakeIds, usualTareHint, usualTarePlate } from '../utils/slipTakeCam';
import type { ScaleRestBandView } from '../utils/scaleRestBand';
import type { ScaleOne, ScaleSource } from '../api/scale';
import { scaleApi } from '../api/scale';
import type { ScaleHistoryRow } from '../api/scaleHistory';
import { useScaleStore } from '../hooks/useScaleLive';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n/types';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useTruckSessionStore } from '../stores/useTruckSessionStore';
import { useScaleMeterColorStore } from '../stores/useScaleMeterColorStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { scaleMeterColorVars, scaleMeterFaceKind } from '../utils/scaleMeterColor';
import type { ScaleMarks, SlipFormItem } from '../types';
import { scaleWasAfterEdit } from '../utils/scaleCompare';
import { ORDER_SHORTCUT_EVENT, scaleSmallKeyLabel, scaleTruckKeyLabel } from '../utils/orderShortcuts';
import { emitYardScalePress, scalePressMoving } from '../utils/yardScale';
import { scaleFieldOfCol, scaleFocusOf, scaleLiveOn, scaleValueText, type ScaleField } from '../utils/scaleTake';
import {
  scaleCopyLine, scaleCopyShown, scaleMarkValid, scaleSourceOf, scalePillLayout, truckLastTaken, truckLastTakenLive, truckCardShows, truckNextCol, truckOfflineKey,
  truckRecentNow, truckTakenHere, truckTarget, truckTargetFor, RESERVE_TIMEOUT_MS,
  type ScaleTarget, type TruckBand, type TruckRecent,
} from '../utils/scaleTruckEntry';
import {
  scaleCardSources, truckBandClick, truckBandPc, truckWakeWaits, truckOwnerLabel, truckOwnerOf, truckPressPc, truckReservationStepPc, truckSessionTakes, truckWaitTakeable,
  type TruckOwnerTab, type TruckPrime, type TruckSession, type TruckWaitKind,
} from '../utils/scaleTruckQuiet';
import ScaleHistoryOverlay from './scaleHistory/ScaleHistoryOverlay';
import ScaleTakeCard from './ScaleTakeCard';
import ScaleCellGhost from './ScaleCellGhost';
import {
  SCALE_JUST_LEFT_WINDOW_MS, SCALE_TAKEN_GREEN_MS, scaleBandAction, scaleBandPillKey, scaleBandPressable, scaleBandTone, scaleEmptyMin, scaleGhostShown, scaleLeftRemaining,
  scaleMeterBlinks, scaleMeterTone, scaleNoticeQuiet, scaleQuietLine, scaleSteps, scaleWaitRemaining,
  type ScaleBandTone,
} from '../utils/scaleBandFace';

/**
 * 開単頁の秤の層（裁定 215〔仮番〕）。読み値の帯・行き先の標示・札・⇧F9／Ctrl+Shift+D・予約・読み値の返却をここへ集める。
 *
 * <p>🔴 秤の読み値はここだけで購読する。車が動く間は毎秒約 3 回変わるので、1 万行の SlipForm を描き直さない。</p>
 * <p>🔴 開関 OFF は null を返し、聞き耳も立てない（今の画面と 1 像素も変えない）。</p>
 * <p>帯は枠を固定して中身だけ差し替える（裁定 111）。標示と来源の字は data 属性と CSS の outline・絶対配置で出すので表を動かさない。</p>
 */

interface Props {
  tabId: string;
  tableRef: RefObject<HTMLTableElement | null>;
  isActive: boolean;
  /** 鍵が掛かった・外場へ返した伝票。行き先を出さない（読み値は見せる） */
  locked: boolean;
  rowUsable: (index: number, items: SlipFormItem[]) => boolean;
  notice: { source: ScaleSource; key: TranslationKey } | null;
  say: (source: ScaleSource, key: TranslationKey) => void;
  /**
   * 取り入れる。入れたら読み値の seq、入れなければ null（理由は say 済み）。
   * recent＝直前の安定値・揺れの値を取る（大秤データ活用 第 1・2 条・大秤だけ）
   */
  take: (source: ScaleSource, row: number, col: number, recent?: TruckRecent) => Promise<number | null>;
  guardEdit: () => boolean;
  /** 履歴の読数を行き先の格へ入れる。だめなら理由の文言キー（裁定 229〔仮番〕・人が押した時だけ） */
  takeFromHistory: (reading: ScaleHistoryRow, target: ScaleTarget) => Promise<TranslationKey | null>;
  undoFromHistory: () => Promise<void>;
  /** 秤台条の置き場（品目明細の見出しの下・裁定 238〔仮番〕）。無ければその場に描く（試験・古い呼び出し） */
  bandHost?: HTMLElement | null;
  /**
   * 新しい配置で取数が終わり、大秤の格が灰の「この伝票の計量」に退いている（大王 11-19「取数结束后退场」）。
   * この間の F8・F9・⇧F9・Ctrl+Shift+D は<b>読み値を書かず</b>、まず大秤の格を呼び戻す（onWake）。
   */
  resting?: boolean;
  onWake?: (via: string) => void;
  /**
   * 「看车牌」の釦（大王 2026-11-25・草稿 8mPJ6PHR4LGMuya7x5AJ21）。履歴の釦の左に置く。
   * 渡すのは後端で使えるときだけ（渡さなければ席も作らない）。灰の「この伝票の計量」の間は出さない。
   */
  lookSlot?: ReactNode;
  /**
   * 元の配置で取数が終わった・鎖定した伝票: 実時の条の代わりに、同じ席・同じ高さで灰の「この伝票の計量」を出す
   * （大王 11-19 問答卡 Q1「A」・Q2・草稿 Bb5jWyMxwVu3TzvniZCHvC）。読み値は出さない。新しい配置は右栏の格が受けるので渡さない
   */
  restFace?: ScaleRestBandView | null;
}

/** 条の地の色（裁定 238）。判断は utils/scaleBandFace.scaleBandTone */
const BAND_TONE: Record<ScaleBandTone, string> = {
  // 灰＝0・行き先なし・入れて 3 秒過ぎ（裁定 238「灰＝0／未接続」・本地窓 11-07 指摘④: 地が白だった）
  idle: 'border-gray-300 bg-gray-100 text-gray-600 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300',
  offline: 'border-dashed border-gray-400 bg-surface-alt text-content-secondary',
  wait: 'border-amber-400 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200',
  ready: 'border-[#0071e3] bg-[#0071e3] text-white',
  taken: 'border-emerald-600 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200',
  notice: 'border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200',
  // 直前の安定値（第 1 条・D 稿 AtpaQw）: 青の破線＝入れられるが今の秤の数ではない
  recent: 'border-dashed border-[#0071e3] bg-white text-[#0058b0] dark:bg-gray-900 dark:text-blue-300',
};
const BAND_PILL: Record<ScaleBandTone, string> = {
  idle: 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200',
  offline: 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200',
  wait: 'bg-amber-500 text-white',
  ready: 'bg-white text-[#0058b0]',
  taken: 'bg-emerald-600 text-white',
  notice: 'bg-amber-500 text-white',
  recent: 'bg-[#0071e3] text-white',
};

interface FocusCell { row: number; col: number; input: HTMLInputElement }
/**
 * rowItem: 予約した行そのもの。行番号と空欄だけでは、行を消して繰り上がった別の品目と見分けられない。
 * kind: stable＝揺れている車に押した（安定した値を入れる）／truck＝① 700kg 未満で押した（車が来たら入れる・D 稿 7BtAJkyZ）。
 * confirmed＝③④ を承知で押した（安定した時に黙ってやめない）
 */
interface Reservation extends ScaleTarget { at: number; rowItem: SlipFormItem | undefined; via?: string; kind: TruckWaitKind; confirmed?: boolean }

/** 通信が切れても帯を消さない（押していた場所が動かない・古い数を見せない） */
const OFFLINE_ONE: ScaleOne = { enabled: true, connected: false, value: null, stable: false, seq: null, taken: false, ageMs: null, step: null };

const fieldPatch = (field: ScaleField, value: string) =>
  (field === 'gross' ? { grossWeight: value } : { emptyWeight: value });

const readFocusCell = (table: HTMLTableElement | null): FocusCell | null => scaleFocusOf(document.activeElement, table);
const isComposingKey = (e: KeyboardEvent) => e.isComposing || e.keyCode === 229;
const modalOpen = () => !!document.querySelector('[aria-modal="true"]');

/** 記録の meta: 直前・揺れのときだけ取り方を足す（普通の取り入れの記録は今までどおり） */
const modeMeta = (recent?: TruckRecent): { mode?: TruckRecent['mode'] } => (recent ? { mode: recent.mode } : {});

export default function ScaleEntryLayer({ tabId, tableRef, isActive, locked, rowUsable, notice, say, take, guardEdit, takeFromHistory, undoFromHistory, bandHost, resting = false, onWake, restFace = null, lookSlot }: Props) {
  const { t } = useI18n();
  const both = useScaleStore((s) => s.both);
  const receivedAt = useScaleStore((s) => s.receivedAt);
  const items = useSlipTabStore((s) => s.getTab(tabId)?.items);
  const isSale = useSlipTabStore((s) => s.getTab(tabId)?.slipType === 'SALE');
  const plateNo = useSlipTabStore((s) => s.getTab(tabId)?.plateNo);
  const savedSlipId = useSlipTabStore((s) => s.getTab(tabId)?.savedSlipId ?? null);
  const updateItem = useSlipTabStore((s) => s.updateTabItem);
  const bindings = useOrderShortcutStore((s) => s.bindings);
  const gate = useOrderShortcutStore((s) => s.gate);

  const [truckWasOn, setTruckWasOn] = useState(false);
  // 履歴を開いている間だけ。行き先は開いた時に決める（裏で動かない）
  const [history, setHistory] = useState<{ target: ScaleTarget | null } | null>(null);
  if (both && !!both.truck?.enabled !== truckWasOn) setTruckWasOn(!!both.truck?.enabled);
  const truckOne: ScaleOne | null = both ? both.truck : truckWasOn ? OFFLINE_ONE : null;
  const truckOn = !!truckOne?.enabled;
  const [reservation, setReservation] = useState<Reservation | null>(null);
  // 直前の安定値（第 1 条）は受け取ってからの秒を数え、60 秒で画面からも消す。① 車待ちは残りの秒を数える。出ている間だけ 1 秒ごとに描き直す
  const [nowMs, setNowMs] = useState(() => Date.now());
  const justLeftShown = truckOn && !!truckOne?.justLeft;
  const waitingTruck = reservation?.kind === 'truck';
  useEffect(() => {
    if (!justLeftShown && !waitingTruck) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [justLeftShown, waitingTruck]);
  const truckLive = truckRecentNow(truckOne, receivedAt, nowMs);
  const anyOn = scaleLiveOn(both) || truckOn;

  const [focusCell, setFocusCell] = useState<FocusCell | null>(null);
  // ③④ の 1 回目に押した印（同じ車・同じ格の 2 回目に入れる）
  const [prime, setPrime] = useState<TruckPrime | null>(null);
  const [targetInput, setTargetInput] = useState<HTMLInputElement | null>(null);

  // ③ 秤の上の「今の 1 台」（全タブで 1 つ・stores/useTruckSessionStore）。この車を入れた<b>別の</b>タブが在れば、その名前で灰の帯にする
  const sessOwner = useTruckSessionStore((s) => s.owner);
  const epoch = useTruckSessionStore((s) => s.epoch);
  const arrivedAt = useTruckSessionStore((s) => s.arrivedAt);
  const ownerTab = useSlipTabStore((s) => (sessOwner && sessOwner.tabId !== tabId ? s.getTab(sessOwner.tabId) : undefined));
  const newSlipLabel = t('ui.tab.newSlip');
  const ownerOf = useCallback((o: TruckSession['owner'], getTab: (id: string) => TruckOwnerTab | undefined) => {
    const found = truckOwnerOf(o, tabId, getTab);
    return found ? { tabId: found.tabId, label: truckOwnerLabel(found, newSlipLabel) } : null;
  }, [tabId, newSlipLabel]);
  const owner = useMemo(() => ownerOf(sessOwner, () => ownerTab), [ownerOf, sessOwner, ownerTab]);
  /**
   * 押した瞬間・予約の行方を見る瞬間の PC の帯（描画を待たない・今の秤と今の「1 台」で出し直す）。
   * wait を渡すと車待ちの帯・prime は 2 回目かどうか（予約の行方を見る時は渡さない）
   */
  const bandNow = useCallback((one: ScaleOne | null | undefined, to: ScaleTarget | null, rows: readonly SlipFormItem[] | undefined,
    wait: { at: number } | null, primeNow: TruckPrime | null): TruckBand => {
    const sess = useTruckSessionStore.getState();
    const last = truckLastTaken(rows);
    return truckBandPc({
      one, target: to, rows, reserved: false, wait, now: Date.now(), lastTaken: last,
      liveLastTaken: truckLastTakenLive(last, sess.arrivedAt),
      owner: ownerOf(sess.owner, (id) => useSlipTabStore.getState().getTab(id)), prime: primeNow, epoch: sess.epoch,
    });
  }, [ownerOf]);

  // 焦点を追う（OFF の間は追わない）
  useEffect(() => {
    if (!anyOn || !isActive) return undefined;
    const sync = () => setFocusCell((prev) => {
      const next = readFocusCell(tableRef.current);
      return prev?.input === next?.input ? prev : next;
    });
    sync();
    document.addEventListener('focusin', sync);
    document.addEventListener('focusout', sync);
    return () => { document.removeEventListener('focusin', sync); document.removeEventListener('focusout', sync); };
  }, [anyOn, isActive, tableRef]);

  const usable = useCallback((row: number) => (items ? rowUsable(row, items) : false), [items, rowUsable]);
  const computed = useMemo(
    () => (truckOn && !locked && items ? truckTarget(items, isSale, focusCell, usable) : null),
    [truckOn, locked, items, isSale, focusCell, usable],
  );
  const target: ScaleTarget | null = reservation ?? computed;
  // 裁定 313: この単で最後に大秤から入れた値。±20kg の安定値は「同じ計量」＝催さない（今の秤の値は、今の車で入れた値とだけ比べる）
  const lastTaken = useMemo(() => truckLastTaken(items), [items]);
  // ①③④ を掛けた PC の帯（大王 2026-12-05・D 稿 7BtAJkyZ）。判断は utils/scaleTruckQuiet.truckBandPc
  const band: TruckBand = truckBandPc({
    one: truckLive, target, rows: items, reserved: reservation?.kind === 'stable',
    wait: reservation?.kind === 'truck' ? { at: reservation.at } : null,
    now: Math.max(nowMs, reservation?.at ?? 0), lastTaken, liveLastTaken: truckLastTakenLive(lastTaken, arrivedAt),
    owner, prime, epoch,
  });
  // copyLine＝写せる線（Ctrl+Shift+D はいつでも効く）・copy＝画面に出す線（行き先の行が使われた時だけ・裁定 313 ②）
  const copyLine = useMemo(() => (items && !reservation ? scaleCopyLine(items, target, isSale) : null), [items, reservation, target, isSale]);
  const copy = scaleCopyShown({ line: copyLine, targetName: copyLine ? items?.[copyLine.row]?.productName : null, focus: focusCell, band: band.kind })
    ? copyLine : null;

  const takenHere = useMemo(() => (truckOne?.taken ? truckTakenHere(items, truckOne.seq) : null), [truckOne?.taken, truckOne?.seq, items]);

  // 入れた直後の緑は 3 秒だけ（裁定 238・本地窓 11-07 指摘②: 読み値が同じ間ずっと緑だった）。
  // 鍵は「どの読み値をどの格へ入れたか」。時間切れを覚えるだけで、取り入れの判断（truckBand）には触らない
  const takenKey = band.kind === 'taken' ? `${truckOne?.seq}:${takenHere?.row}:${takenHere?.field}` : null;
  const [greenOver, setGreenOver] = useState<string | null>(null);
  useEffect(() => {
    if (!takenKey) return undefined;
    const timer = setTimeout(() => setGreenOver(takenKey), SCALE_TAKEN_GREEN_MS);
    return () => clearTimeout(timer);
  }, [takenKey]);
  const takenAgeMs = takenKey && greenOver === takenKey ? SCALE_TAKEN_GREEN_MS : 0;

  /** 取り入れ＋使い方の記録（大王 11-09: 秤から入ったか・どのキーか・入らなかったか） */
  /** この層のタブ・この回の開単の軌跡の鍵。記録は全部ここへ（今見えているタブではなく） */
  const traceKeyNow = useCallback(() => pcTraceKey(tabId, useSlipTabStore.getState().getTab(tabId)?.createdAt), [tabId]);
  const takeTraced = useCallback((source: ScaleSource, row: number, col: number, via: string, recent?: TruckRecent) => {
    const key = traceKeyNow(); // 押した時に決める。応答までにタブを替えられても結果は元の伝票の軌跡へ
    // mode: 直前・揺れの取り入れが入場の何割か（handoff §6 の復盤の数）
    return traceTakeResult(take(source, row, col, recent), { via, source, row, col, ...modeMeta(recent) }, key);
  }, [take, traceKeyNow]);

  /**
   * 今の秤から入れる（帯・F8・F9・予約・車待ち）。入れた後、③ この車を入れたタブとして覚える ——
   * 車が秤に居る間に 700kg 以上で入れた時だけ（utils/scaleTruckQuiet.truckSessionTakes）。履歴からの取り入れは通らない
   */
  const takeLive = useCallback((to: ScaleTarget, via: string, recent?: TruckRecent) => {
    const liveValue = useScaleStore.getState().both?.truck?.value;
    return takeTraced('truck', to.row, to.col, via, recent).then((seq) => {
      if (seq == null) return;
      const row = useSlipTabStore.getState().getTab(tabId)?.items[to.row];
      const raw = to.field === 'gross' ? row?.grossWeight : row?.emptyWeight;
      const cellValue = raw == null || String(raw).trim() === '' ? null : Number(raw);
      if (truckSessionTakes({ recent, liveValue, cellValue })) useTruckSessionStore.getState().take(tabId, seq);
    }, () => {});
  }, [takeTraced, tabId]);

  /** ① 車を待ち始める（20 秒・最初の 700kg 以上の安定値を自動で入れる）。押した印は捨てる */
  const startWait = useCallback((to: ScaleTarget, via: string, rowItem: SlipFormItem | undefined) => {
    setPrime(null);
    setReservation({ ...to, kind: 'truck', at: Date.now(), rowItem, via });
    traceUsage('SCALE_RESERVE', { via, row: to.row, field: to.field, kind: 'truck' }, traceKeyNow());
  }, [traceKeyNow]);

  /**
   * field: F8・F9 が決めた格。無ければ（札・帯・⇧F9）今までどおり「次の格」。via は記録だけに使う。
   * 何をするかは utils/scaleTruckQuiet.truckPressPc（①③④・D 稿 7BtAJkyZ）。🔴 どの帯でも押せば入る（多くて 2 回）
   */
  const press = useCallback((field?: ScaleField, via = 'band') => {
    const now = useSlipTabStore.getState().getTab(tabId);
    const store = useScaleStore.getState();
    const one = truckRecentNow(store.both?.truck ?? truckOne, store.receivedAt, Date.now());
    const focusNow = readFocusCell(tableRef.current);
    const canUse = (row: number) => (now ? rowUsable(row, now.items) : false);
    const targetOf = (f?: ScaleField) => (locked || !now ? null
      : f ? truckTargetFor(f, now.items, focusNow, canUse)
        : truckTarget(now.items, now.slipType === 'SALE', focusNow, canUse));
    if (resting) {
      onWake?.(via);
      // 1 回目は呼び戻すだけ（入れない）。ただ醒めた時が軽い値なら、この 1 回で車を待ち始める（D 稿: 総じて多くて 2 回・utils/scaleTruckQuiet.truckWakeWaits）
      const to = truckOn ? targetOf(field) : null;
      const kind = to ? bandNow(one, to, now?.items, null, null).kind : null;
      if (to && kind && truckWakeWaits(kind) && guardEdit()) startWait(to, `wake:${via}`, now?.items[to.row]);
      return;
    }
    traceUsage('SCALE_PRESS', { via, field: field ?? null, reserved: !!reservation, waiting: reservation?.kind === 'truck' }, traceKeyNow());
    // 安定待ちの予約中でも反対のキーなら予約を付け替える（F8 を押し間違えて F9 を押し直せる）
    if (reservation?.kind === 'stable' && (!field || field === reservation.field)) return;
    // ① 車待ちの間にもう一度押す（同じ格・格を言わない⇧F9・帯）＝今の値をそのまま入れる。反対のキーは待ちを付け替える
    const keep = reservation?.kind === 'truck' && (!field || field === reservation.field) ? reservation : null;
    const to = keep ?? targetOf(field);
    const band = bandNow(one, to, now?.items, keep ? { at: keep.at } : null, prime);
    const action = truckPressPc(band, to, !!truckTakenHere(now?.items, one?.seq), one);
    // 大秤の重さを取る（予約も）瞬間、大秤の上の車も見に行く（大王 2026-11-24「读得稳就直接填」・hooks/useYardScalePress.ts）。車号の判断はあちら
    if (to && (action.do === 'take' || action.do === 'reserve')) emitYardScalePress(tabId, to.field, scalePressMoving(action));
    switch (action.do) {
      case 'wait':
        if (to && guardEdit()) startWait(to, via, now?.items[to.row]);
        return;
      case 'prime':
        // ③④ 1 回目: 帯が訳と「もう一度押すと入れます」を言う。同じ車・同じ格の 2 回目で入れる
        if (!to) return;
        setPrime({ kind: action.kind, row: to.row, field: to.field, epoch: useTruckSessionStore.getState().epoch, ownerTab: band.owner?.tabId });
        traceUsage('SCALE_PRIME', { via, kind: action.kind, row: to.row, field: to.field }, traceKeyNow());
        return;
      case 'say':
        say('truck', action.key);
        traceUsage('SCALE_TAKE', { via, source: 'truck', ok: false, reason: action.key }, traceKeyNow());
        return;
      case 'take':
        if (!to) return;
        if (keep) traceUsage('SCALE_RESERVE_END', { end: 'press2', kind: 'truck', ms: Date.now() - keep.at }, traceKeyNow());
        setReservation(null);
        setPrime(null);
        void takeLive(to, keep ? 'wait:press2' : via, action.recent);
        return;
      case 'reserve':
        if (!to || !guardEdit()) return;
        setPrime(null);
        setReservation({ ...to, kind: 'stable', at: Date.now(), rowItem: now?.items[to.row], via, confirmed: action.confirmed });
        traceUsage('SCALE_RESERVE', { via, row: to.row, field: to.field, kind: 'stable' }, traceKeyNow());
        return;
      default:
        // keepWaiting（待っている間・入れられる値がまだ無い）・none
        return;
    }
  }, [reservation, prime, tabId, truckOn, truckOne, locked, tableRef, rowUsable, say, takeLive, startWait, bandNow, guardEdit, traceKeyNow, resting, onWake]);

  /** ③ 帯の「304 へ」: この車を入れたタブへ移る。打ちかけの格はタブの切替と同じく離れる前に確定させる */
  const goTab = useCallback((id: string) => {
    traceUsage('SCALE_PRESS', { via: 'band:goTab' }, traceKeyNow());
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) active.blur();
    useSlipTabStore.getState().setActiveTab(id);
  }, [traceKeyNow]);

  const doCopy = useCallback(() => {
    if (resting) { onWake?.('copy'); return; }
    const now = useSlipTabStore.getState().getTab(tabId);
    if (!now || locked) return;
    const sale = now.slipType === 'SALE';
    const line = scaleCopyLine(now.items, truckTarget(now.items, sale, readFocusCell(tableRef.current), (row) => rowUsable(row, now.items)), sale);
    if (!line || !guardEdit()) return;
    traceUsage('SCALE_COPY', { row: line.row, field: line.field }, traceKeyNow());
    const text = scaleValueText(line.value);
    const row = now.items[line.row];
    updateItem(tabId, line.row, {
      ...fieldPatch(line.field, text),
      scaleMarks: { ...row.scaleMarks, [line.field]: { kind: 'copy', value: Number(text), at: Date.now() } },
    });
    const cell = tableRef.current?.querySelector<HTMLInputElement>(`input[data-row="${line.row}"][data-col="${line.col}"]`);
    if (cell && document.activeElement === cell) {
      const next = tableRef.current?.querySelector<HTMLInputElement>(`input[data-row="${line.row}"][data-col="${truckNextCol(line.col, sale)}"]`);
      if (next && !next.disabled) { next.focus(); next.select(); }
    }
  }, [tabId, locked, tableRef, rowUsable, guardEdit, updateItem, traceKeyNow, resting, onWake]);

  // ⇧F9・Ctrl+Shift+D・Esc（予約の取消）。弹窗中と IME 組字中は奪わない
  useEffect(() => {
    if (!truckOn || !isActive) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (isComposingKey(e) || modalOpen()) return;
      if (e.key === 'F9' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        press(undefined, 'shiftF9');
        return;
      }
      if (e.key === 'Escape' && reservation) {
        e.preventDefault();
        e.stopPropagation();
        traceUsage('SCALE_RESERVE_END', { end: 'cancel', kind: reservation.kind, ms: Date.now() - reservation.at }, traceKeyNow());
        setReservation(null);
        say('truck', 'scale.reserve.cancelled');
        return;
      }
      // Ctrl+D は「同じ客でタブ複製」（NewSlip）。写せない時も既定（全タブをブックマーク）は止める
      if ((e.key === 'd' || e.key === 'D') && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        if (copyLine) doCopy();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [truckOn, isActive, press, doCopy, reservation, copyLine, say, traceKeyNow]);

  // ☰ のショートカット（F8・F9・本人が録ったキー）。判定は useOrderShortcuts
  useEffect(() => {
    if (!anyOn || !isActive) return undefined;
    const onShortcut = (e: Event) => {
      const id = (e as CustomEvent).detail;
      if (id === 'scaleGross') press('gross', 'key:scaleGross');
      else if (id === 'scaleTare') press('tare', 'key:scaleTare');
      else if (id === 'scaleSmall') {
        // 小秤は光標の総重量の格だけ（F9 と同じ）
        const cell = readFocusCell(tableRef.current);
        if (cell && scaleFieldOfCol(cell.col) === 'gross') void takeTraced('small', cell.row, cell.col, 'key:scaleSmall');
      }
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, [anyOn, isActive, press, takeTraced, tableRef]);

  // 予約の行方（読み値が変わるたび・時間切れ・その行が変わったとき）
  // 手で直した・消した・上の行を消して繰り上がった —— どれも行の物が差し替わる（取り入れ時の #1076 と同じ見方）
  // ① 車待ちは 700kg 以上の安定値が来たら入れる・20 秒で取消。安定待ちの予約が 700kg 未満で安定したら車待ちに替える。
  // 判断は utils/scaleTruckQuiet.truckReservationStepPc（③④・同じ計量の値なら黙ってやめる＝帯が訳を言い、押せば入る）
  useEffect(() => {
    if (!reservation) return undefined;
    const run = () => {
      const rows = useSlipTabStore.getState().getTab(tabId)?.items;
      const ms = Date.now() - reservation.at;
      if (rows?.[reservation.row] !== reservation.rowItem) {
        traceUsage('SCALE_RESERVE_END', { end: 'changed', kind: reservation.kind, ms }, traceKeyNow());
        setReservation(null);
        say('truck', 'scale.err.changed');
        return;
      }
      const pcKind = bandNow(truckOne, reservation, rows, null, null).kind;
      const step = truckReservationStepPc(reservation.kind, truckOne, ms, pcKind, reservation.confirmed);
      if (step.do === 'wait') return;
      if (step.do === 'toTruck') {
        traceUsage('SCALE_RESERVE_END', { end: 'toTruck', kind: reservation.kind, ms }, traceKeyNow());
        setReservation({ ...reservation, kind: 'truck', confirmed: false });
        return;
      }
      setReservation(null);
      traceUsage('SCALE_RESERVE_END', {
        end: step.do === 'fire' ? 'fire' : step.do === 'end' ? 'end' : 'timeout', kind: reservation.kind, ms,
        ...(step.do === 'cancel' ? { reason: step.key } : {}),
      }, traceKeyNow());
      if (step.do === 'fire') {
        // 車待ちは押した時ではなく車が来た時に入る —— 大秤の上の車もこの時に見に行く
        if (reservation.kind === 'truck') emitYardScalePress(tabId, reservation.field, false);
        void takeLive(reservation, reservation.kind === 'truck' ? 'wait:auto' : `reserve:${reservation.via ?? 'band'}`);
      } else if (step.do === 'cancel') say('truck', step.key);
    };
    run();
    const timer = setTimeout(run, Math.max(0, RESERVE_TIMEOUT_MS - (Date.now() - reservation.at)));
    return () => clearTimeout(timer);
  }, [reservation, truckOne, items, tabId, say, takeLive, bandNow, traceKeyNow]);

  // ① 車待ちはこの単が見えている間だけ。タブを離れた・格が退いた → 黙ってやめる（戻って押せばまた待つ・他のタブの単へ勝手に入れない）
  const waitAway = reservation?.kind === 'truck' && (!isActive || resting || !!restFace);
  useEffect(() => {
    if (!waitAway || !reservation) return;
    traceUsage('SCALE_RESERVE_END', { end: 'hidden', kind: 'truck', ms: Date.now() - reservation.at }, traceKeyNow());
    setReservation(null);
  }, [waitAway, reservation, traceKeyNow]);

  // 裁定 215 ⑥ 秤の値を手で変えた・消した → 読み値を返す（もう一度取れる）・印を外す。後端が断っても止めない
  // 手で直した（空にしていない）ときは直す前の読み値を scaleWas に残す —— 対比行の「秤の差し引き」用（第 4 条〔仮番〕）。
  // 判断は utils/scaleCompare.scaleWasAfterEdit
  useEffect(() => {
    items?.forEach((item, row) => {
      if (!item.scaleMarks && !item.scaleWas) return;
      const next: ScaleMarks = { ...item.scaleMarks };
      let changed = false;
      (['gross', 'tare'] as const).forEach((field) => {
        const mark = next[field];
        if (!mark || scaleMarkValid(item, field)) return;
        if (mark.kind === 'scale') scaleApi.discard(mark.source, mark.seq).catch(() => {});
        const cleared = !(field === 'gross' ? item.grossWeight : item.emptyWeight); // 値は載せない・空にしたかだけ
        traceUsage('SCALE_VALUE_EDITED', { row, field, kind: mark.kind, cleared }, traceKeyNow());
        delete next[field];
        changed = true;
      });
      const was = scaleWasAfterEdit(item);
      if (changed || was !== item.scaleWas) updateItem(tabId, row, { ...(changed ? { scaleMarks: next } : {}), scaleWas: was });
    });
  }, [items, tabId, updateItem, traceKeyNow]);

  // 灰に退いている間（② 小秤の単・取数が終わった・鎖定）は格の預填・大秤の札・行き先の青い枠を出さない —— 秤の読み値を画面に出さない（11-19 裁定の第 4 点）。
  // ② では小秤の客の単を打っている最中なので、空いた格に青い枠が残ると「大秤がそこへ入る」と見えて邪魔になる（D 稿 7BtAJkyZ）
  const quiet = resting || !!restFace;
  // 行き先の格（札の置き場所）を探し、標示を付ける。表の外から data 属性で付けるので表は描き直さない
  const shouldMark = !quiet && (band.kind === 'ready' || band.kind === 'moving' || band.kind === 'reserved'
    || band.kind === 'justLeft' || band.kind === 'swing'
    // ① 車待ち・③④ の 2 回目の前（押せばこの格へ入る）。軽い値・別のタブの車・ありえない値の 1 回目は標示しない
    || band.kind === 'waitTruck' || band.kind === 'otherHint' || band.kind === 'again');
  const targetRow = target?.row;
  const targetCol = target?.col;
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table || !truckOn || !isActive || targetRow == null || targetCol == null) { setTargetInput(null); return undefined; }
    const input = table.querySelector<HTMLInputElement>(`input[data-row="${targetRow}"][data-col="${targetCol}"]`);
    setTargetInput(input);
    if (!input || !shouldMark) return undefined;
    input.setAttribute('data-scale-target', '');
    return () => input.removeAttribute('data-scale-target');
  }, [tableRef, truckOn, isActive, targetRow, targetCol, shouldMark, items]);

  // 来源の胶囊（秤・複・D 草稿 Gn96tUfX5TjsiT8LPHp64r・大王 11-08 卡答）。手打ちは出さない。
  // 数字の左端に付けるので、格の実際の字体で数字の幅を測る（字号は画面の高さで変わる → resize で測り直す）
  const [pillTick, setPillTick] = useState(0);
  useEffect(() => {
    if (!anyOn) return;
    const bump = () => setPillTick((n) => n + 1);
    window.addEventListener('resize', bump);
    return () => window.removeEventListener('resize', bump);
  }, [anyOn]);
  useLayoutEffect(() => {
    const table = tableRef.current;
    // 隠れた単（NewSlip は全タブを hidden で載せる）は幅 0 で測ってしまうので測らない。前の印のまま残し、
    // 戻ってきた時（isActive が依存にある）に測り直す
    if (!table || !isActive) return;
    // 字の幅は本物の DOM で測る。canvas の ctx.font へ getComputedStyle().font を渡すと、tabular-nums 付きの格では
    // Chrome が簡写を空で返し 10px で測ってしまう（A 実測 11-08: 1234.5 を 31px と測り実物 56px・胶囊が数字に重なった）
    const measurer = anyOn ? document.createElement('span') : null;
    if (measurer) {
      measurer.setAttribute('data-scale-measure', '');
      measurer.setAttribute('aria-hidden', 'true');
      Object.assign(measurer.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre', left: '-9999px', top: '0' });
      document.body.appendChild(measurer);
    }
    const widthOf = (text: string, cs: CSSStyleDeclaration | null, font?: { weight: string; size: string }) => {
      if (!measurer || !text) return 0;
      const st = measurer.style;
      st.fontFamily = cs?.fontFamily ?? ''; st.fontStyle = cs?.fontStyle ?? '';
      st.fontWeight = font?.weight ?? cs?.fontWeight ?? ''; st.fontSize = font?.size ?? cs?.fontSize ?? '';
      st.fontVariantNumeric = font ? '' : cs?.fontVariantNumeric ?? ''; st.letterSpacing = font ? '' : cs?.letterSpacing ?? '';
      measurer.textContent = text;
      return measurer.getBoundingClientRect().width;
    };
    const px = (v: string | undefined) => { const n = parseFloat(v ?? ''); return Number.isFinite(n) ? n : NaN; };
    // 途中で例外が出ても測り用の span を body に残さない（#1463 A 意見②）
    try {
      items?.forEach((item, row) => {
        (['gross', 'tare'] as const).forEach((field) => {
          const input = table.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-col="${field === 'gross' ? 1 : 2}"]`);
          const box = input?.parentElement;
          if (!input || !box) return;
          const src = anyOn ? scaleSourceOf(item, field) : null;
          if (!src) {
            box.removeAttribute('data-scale-src'); box.removeAttribute('data-scale-kind'); box.removeAttribute('data-scale-pill'); box.removeAttribute('title');
            box.style.removeProperty('--scale-pill-right');
            return;
          }
          const hm = src.at != null
            ? new Date(src.at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Tokyo' }) : '';
          const kgText = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
          const hand = kgText(Number(input.value));
          const tip = src.kind === 'edited'
            ? (src.was === 'copy' ? t('scale.src.editedCopyTip', { hand })
              : t('scale.src.editedTip', { scale: kgText(src.was), hand }))
            : t(src.kind === 'copy' ? 'scale.src.copyTip'
              : src.kind === 'scale' && src.mode === 'JUST_LEFT' ? 'scale.src.justLeftTip'
                : src.kind === 'scale' && src.mode === 'UNSTABLE' ? 'scale.src.swingTip' : 'scale.src.scaleTip', { time: hm }).trim();
          // 直前・揺れの値は別の字（第 1・2 条「秤・直前」「秤・ゆれ中」）。開き直した伝票は「秤」に戻る（取り方は保存の形に載らない）
          const label = t(src.kind === 'copy' ? 'scale.src.copy' : src.kind === 'edited' ? 'scale.src.edited'
            : src.mode === 'JUST_LEFT' ? 'scale.src.scaleJustLeft' : src.mode === 'UNSTABLE' ? 'scale.src.scaleSwing' : 'scale.src.scale');
          const cs = getComputedStyle(input);
          const textWidth = widthOf(input.value, cs);
          const labelWidth = widthOf(label, cs, { weight: '600', size: '11px' });
          const pillWidth = labelWidth > 0 ? labelWidth + 8 : undefined;
          // 格の枠（胶囊の right は box の右端から）。実測できなければ既定の band / padLeft
          const boxRect = box.getBoundingClientRect(); const inRect = input.getBoundingClientRect();
          const measured = boxRect.width > 0 && inRect.width > 0;
          const edges = measured ? {
            band: boxRect.right - (inRect.right - px(cs.borderRightWidth) - px(cs.paddingRight)),
            padLeft: (inRect.left + px(cs.borderLeftWidth) + px(cs.paddingLeft)) - boxRect.left,
          } : {};
          const cellWidth = measured ? boxRect.width : input.clientWidth;
          box.setAttribute('data-scale-src', label);
          box.setAttribute('data-scale-kind', src.kind);
          box.setAttribute('title', tip);
          // まだ描かれていない格（幅 0）は位置を測らない —— 0 で none に落とすと戻っても印が消えたままになる
          if (input.clientWidth <= 0 && box.hasAttribute('data-scale-pill')) return;
          const layout = scalePillLayout(cellWidth, textWidth, pillWidth, edges);
          box.setAttribute('data-scale-pill', layout.mode);
          box.style.setProperty('--scale-pill-right', `${Math.round(layout.right)}px`);
        });
      });
    } finally {
      measurer?.remove();
    }
  }, [tableRef, anyOn, isActive, items, pillTick, t]);

  // 札: 大秤 ON は行き先の行へ・小秤だけ ON と退いている間は焦点の重量格へ（退いている間も小秤の行は残す・utils/scaleTruckQuiet.scaleCardSources）
  const focusField = focusCell ? scaleFieldOfCol(focusCell.col) : null;
  const truckCard = truckOn && !quiet;
  const cardInput = truckCard ? targetInput : focusField ? focusCell!.input : null;
  // 大秤 ON の名片は大秤の行を出さない —— 読み値は秤台条と格の預填が見せる（裁定 238）。残るのは「上の皮重と同じ」と小秤だけ
  const cardSources: ScaleSource[] = scaleCardSources({ quiet, locked, truckOn, focusField, reserving: !!reservation, both });
  const cardCopy = quiet ? null : copy;
  const cardShown = !isActive || !cardInput || (cardSources.length === 0 && !(truckCard && cardCopy)) ? false
    : truckCard ? truckCardShows({ band: band.kind, target, focus: focusCell, hasCopy: !!cardCopy }) : true;
  const cover = useMemo(() => {
    if (!cardInput) return [];
    const gross = cardInput.closest('tr')?.querySelector('input[data-col="1"]')?.closest('td');
    const dust = gross?.nextElementSibling?.nextElementSibling as HTMLElement | null | undefined;
    const deduction = dust?.nextElementSibling as HTMLElement | null | undefined;
    if (!dust) return [];
    return cardSources.length + (cardCopy ? 1 : 0) > 1 && deduction ? [dust, deduction] : [dust];
  }, [cardInput, cardSources.length, cardCopy]);
  const historyUse = useCallback(
    (reading: ScaleHistoryRow) => (history?.target ? takeFromHistory(reading, history.target) : Promise.resolve<TranslationKey | null>('scale.err.failed')),
    [history, takeFromHistory],
  );
  const closeHistory = useCallback(() => {
    const to = history?.target;
    setHistory(null);
    // 開く前に居た格へ戻す（続けて打てるように）
    if (to) requestAnimationFrame(() => tableRef.current?.querySelector<HTMLInputElement>(`input[data-row="${to.row}"][data-col="${to.col}"]`)?.focus());
  }, [history, tableRef]);
  const openHistory = useCallback(() => {
    const now = useSlipTabStore.getState().getTab(tabId);
    traceUsage('SCALE_HISTORY_OPEN', { from: 'slip', locked }, traceKeyNow());
    setHistory({
      target: !locked && now ? truckTarget(now.items, now.slipType === 'SALE', readFocusCell(tableRef.current), (row) => rowUsable(row, now.items)) : null,
    });
  }, [tabId, locked, tableRef, rowUsable, traceKeyNow]);

  const rowFieldText = (row: number, field: ScaleField) =>
    t('scale.band.rowField', { row: row + 1, field: t(field === 'gross' ? 'scale.field.gross' : 'scale.field.tare') });

  // 大秤メーターの地の色（端末ごと・☰「大秤の色」）。早退より前で読む（hook の順を変えない）
  const meterColor = useScaleMeterColorStore(s => s.color);
  // 既定の白だけは頁の明暗に従う（暗い頁では炭灰・大王 11-22 裁定①）。判定は scaleMeterColorVars 1 か所
  const pageTheme = useLayoutStore(s => s.resolvedTheme);
  // この車のふだんの空車（大王 11-24「只提示不填」）。大秤が動いている間だけ聞く・自分の伝票は数えない。早退より前（hook の順）
  const usualTare = useUsualTare(truckOn && isActive && !locked ? usualTarePlate(plateNo) : null, savedSlipId);
  if (!anyOn || !isActive) return null;
  // 行と欄が先（帯が狭い画面で省略されても、どの格へ入るかは読める）
  // 皮重へ入る時だけ「ふだんの空車 X〜Y kg」を後ろに足す（同じ一行の中・行を増やさない・裁定 111）
  const tareHint = usualTareHint(target?.field, plateNo, usualTare);
  const toText = target ? `→ ${rowFieldText(target.row, target.field)}${plateNo ? `・${plateNo}` : ''}${tareHint ? `・${t(tareHint.key, tareHint.params)}` : ''}` : '';
  // 予約が立っている間は前の一言（「予約を取り消しました」等）を出さない —— 予約中なのに取り消した画面に見えた（本地窓 11-07 指摘③）
  const said = !reservation && notice?.source === 'truck' ? t(notice.key) : null;
  // 車が来なかった（① の時間切れ）は灰のまま一言だけ（琥珀で騒がない・D 稿 7BtAJkyZ）
  // 空なのに 0 に戻っていない（10 分から）も琥珀。字だけ替わり、高さ・釦・押したときの動きは同じ
  const loud = said ? !scaleNoticeQuiet(notice?.key) : scaleEmptyMin(band, truckLive?.emptyMin) != null;
  const pressable = scaleBandPressable(band.kind, !!target);
  const recent = band.recent;
  const truckKey = scaleTruckKeyLabel(bindings, target?.field);
  // ①③④ の一言（「秤上 650 kg・車ではありません」等）。判断は utils/scaleBandFace.scaleQuietLine
  const quietLine = scaleQuietLine(band, truckLive?.emptyMin);
  const lineText = said ?? (
    quietLine ? `${t(`scale.band.${quietLine.key}`, quietLine.params)}${quietLine.withTo && toText ? ` ${toText}` : ''}`
    // 裁定 313 ③: 同じ計量は灰の一言だけ（どの格の計量か）。行き先・押せの案内は出さない
    : band.kind === 'sameWeigh' && band.same ? t('scale.band.sameWeigh', { row: band.same.row + 1, field: t(band.same.field === 'gross' ? 'scale.field.gross' : 'scale.field.tare') })
    : band.kind === 'offline' ? t(truckOfflineKey(truckOne))
      : band.kind === 'stepUnset' ? t('scale.band.stepUnset')
        : recent?.mode === 'JUST_LEFT' ? `${t('scale.band.justLeft', { sec: Math.floor(recent.agoMs / 1000) })} ${toText}`.trim()
        : recent?.mode === 'UNSTABLE' ? `${t('scale.band.swing', { min: recent.minText, max: recent.maxText, mode: recent.text })} ${toText}`.trim()
        : band.kind === 'zero' ? t('scale.band.zero')
          : band.kind === 'moving' ? `${t('scale.band.moving')} ${toText}`.trim()
            : band.kind === 'reserved' ? `${t('scale.band.reserved')} ${toText}`.trim()
              : band.kind === 'taken' && takenAgeMs > 0 && toText ? toText
              : band.kind === 'taken' ? (takenHere ? `✓ ${rowFieldText(takenHere.row, takenHere.field)} ${t('scale.band.taken')}` : `✓ ${t('scale.band.taken')}`)
                : band.kind === 'noRow' ? t('scale.band.noRow')
                  : toText
  );
  const hasValue = band.text != null && !said;
  const bandTone = scaleBandTone(band.kind, loud, takenAgeMs);
  // 新しい配置（右の柱）の大秤メーターだけが読む印（裁定 287〔仮番〕・大王 11-18「甲」）。旧い配置の条は data-tone のまま
  const meterTone = scaleMeterTone(band.kind, loud, takenAgeMs);
  // 残りの棒: 直前の値は 60 秒・① 車待ちは 20 秒
  const meterLeft = band.kind === 'waitTruck' ? scaleWaitRemaining(band.leftSec, RESERVE_TIMEOUT_MS)
    : recent?.mode === 'JUST_LEFT' ? scaleLeftRemaining(recent.agoMs, SCALE_JUST_LEFT_WINDOW_MS) : 0;
  const targetRowItem = target && items ? items[target.row] : undefined;
  const steps = scaleSteps(targetRowItem, isSale, target?.field ?? null);
  const ghostShown = isActive && !locked && !quiet && scaleGhostShown({
    kind: band.kind, hasNotice: !!said, hasText: band.text != null,
    cellValue: target ? (target.field === 'gross' ? targetRowItem?.grossWeight : targetRowItem?.emptyWeight) : null,
  });
  const stepLabel = (field: 'gross' | 'tare' | 'net') =>
    t(field === 'gross' ? 'scale.field.gross' : field === 'tare' ? 'scale.field.tare' : 'scale.field.net');
  // 右の釦の席（固定幅・裁定 111）に出す物。③ の「304 へ」もこの席（D 稿 7BtAJkyZ）。判断は utils/scaleBandFace.scaleBandAction
  const bandAction = scaleBandAction(band.kind, !!target, !!said, truckWaitTakeable(truckLive));
  const actionText = bandAction ? t(`scale.band.${bandAction.key}`, { w: band.text ?? '', tab: band.owner?.label ?? '' }) : null;
  const actionClass = bandAction?.weight === 'secondary'
    ? 'border-2 border-gray-400 bg-white text-gray-700 dark:border-gray-500 dark:bg-transparent dark:text-gray-200'
    : bandTone === 'ready' ? 'bg-white text-[#0058b0]'
      : bandTone === 'recent' ? 'border-2 border-[#0071e3] bg-white text-[#0058b0] dark:bg-transparent dark:text-blue-300'
        : bandTone === 'notice' ? 'bg-amber-500 text-white'
          : 'border-2 border-amber-400 bg-white text-amber-900 dark:bg-transparent dark:text-amber-200';
  const onBandClick = () => {
    const click = truckBandClick(band);
    if (click.do === 'goTab') goTab(click.tabId);
    else press();
  };

  // 🔴 秤台条（裁定 238〔仮番〕・D 稿 BWQQB1Ujkupt2B48XzMcK1 S1）: 大秤 ON の間だけ、品目明細の見出しの下に全幅で 1 本。
  // 高さ・席は状態で変えない（裁定 111）—— 地の色・字・右の案内だけを差し替える。条のどこを押しても ⇧F9（次の格）と同じ。
  const bandNode = (
    // 地の色はこのパソコンで選んだ色（☰「大秤の色」・端末ごと）。既定の炭灰は何も載せない＝tokens.css のまま。新しい配置の CSS だけが読む変数なので元の配置には効かない
    <div className="flex w-full items-stretch gap-2" data-testid="scale-band-row" data-meter-color={meterColor} data-meter-face={scaleMeterFaceKind(meterColor, pageTheme)} style={scaleMeterColorVars(meterColor, pageTheme) as CSSProperties | undefined}>
    {restFace ? (
      <ScaleRestBand view={restFace} keyLabel={scaleTruckKeyLabel(bindings)} onWake={() => onWake?.('button')} takeIds={slipTakeIds(items ?? [])} />
    ) : (
    <button
      type="button"
      tabIndex={-1}
      data-testid="scale-band"
      data-band={band.kind}
      data-tone={bandTone}
      data-meter={meterTone}
      data-blink={!loud && scaleMeterBlinks(band.kind) ? '' : undefined}
      style={{ '--scale-left': meterLeft } as CSSProperties}
      aria-disabled={!pressable}
      title={lineText}
      // 押しても焦点を奪わない（重量格・品名に居たまま続けられる）
      onMouseDown={(e) => e.preventDefault()}
      onClick={onBandClick}
      className={`entry-form__scale-band flex min-w-0 flex-1 items-center gap-4 overflow-hidden whitespace-nowrap rounded-lg border-2 px-3 text-left transition-colors motion-reduce:transition-none h-[60px] min-[1680px]:h-[76px] ${BAND_TONE[bandTone]} ${pressable ? 'cursor-pointer' : 'cursor-default'}`}
    >
      <span className="flex w-[4.5rem] shrink-0 flex-col items-start gap-1">
        <span className="text-sm font-bold">{t('scale.truck')}</span>
        <span data-testid="scale-band-state" className={`rounded-full px-2 py-px text-[11px] font-bold ${BAND_PILL[bandTone]}`}>{t(`scale.state.${scaleBandPillKey(band.kind, bandTone)}`)}</span>
      </span>
      <span data-testid="scale-band-value" data-len={hasValue ? band.text?.length : undefined} className="flex w-[10.5rem] min-[1680px]:w-[13.5rem] shrink-0 items-baseline gap-1.5 tabular-nums">
        {hasValue ? (
          <>
            {/* 直前の値は薄め（今の秤の数ではない・D 稿 AtpaQw）。① 車待ちの間の今の値はもっと薄く（入るのはこれから来る車） */}
            <span className={`text-[40px] min-[1680px]:text-[52px] font-extrabold leading-none tracking-tight ${band.kind === 'justLeft' ? 'opacity-70' : band.kind === 'waitTruck' ? 'opacity-50' : ''}`}>{band.text}</span>
            <span className="text-base min-[1680px]:text-xl font-semibold opacity-80">kg</span>
          </>
        ) : (
          <span className="text-[40px] min-[1680px]:text-[52px] font-extrabold leading-none opacity-40">—</span>
        )}
      </span>
      <span data-testid="scale-band-to" className="min-w-0 flex-1 truncate text-[15px] min-[1680px]:text-[17px] font-bold">{lineText}</span>
      <span data-testid="scale-band-steps" aria-hidden="true" className="hidden min-[1440px]:flex w-[19rem] shrink-0 items-center justify-end gap-1.5 text-[13px]">
        {steps.map((step, i) => (
          <span key={step.field} className="flex items-center gap-1.5">
            {i > 0 && <span className="opacity-60">→</span>}
            <span data-step={step.field} data-state={step.state}
              className={`rounded-full px-2.5 py-0.5 font-bold ${step.state === 'now' ? (bandTone === 'ready' ? 'bg-white text-[#0058b0]' : 'bg-[#0071e3] text-white') : step.state === 'done' ? 'opacity-70' : 'border border-current opacity-60'}`}>
              {step.state === 'done' ? '✓ ' : ''}{stepLabel(step.field)}
            </span>
          </span>
        ))}
      </span>
      <span data-testid="scale-band-action" className="flex w-[11rem] min-[1680px]:w-[13rem] shrink-0 justify-end">
        {actionText && (
          <span data-weight={bandAction?.weight} data-no-jump="reserved" className={`flex h-10 min-[1680px]:h-[52px] min-w-0 items-center gap-2 rounded-xl px-4 text-base min-[1680px]:text-lg font-extrabold ${actionClass}`}>
            <span className="min-w-0 truncate">{actionText}</span>
            {bandAction?.kbd && <kbd className="shrink-0 rounded border border-current px-1.5 py-0.5 text-xs font-bold leading-none opacity-80">{truckKey}</kbd>}
          </span>
        )}
      </span>
    </button>
    )}
    {!restFace && lookSlot}
    {/* 大秤の履歴（裁定 229〔仮番〕）の入口。条の右に固定の幅で常に置く（条の幅を状態で変えない・111） */}
    <button
      type="button"
      tabIndex={-1}
      data-testid="scale-history-open"
      title={t('nav.menu.scaleHistory')}
      onMouseDown={(e) => e.preventDefault()}
      onClick={openHistory}
      className="w-16 shrink-0 rounded-lg border-2 border-line bg-surface-card text-sm font-bold text-content-secondary hover:bg-surface-alt"
    >
      {t('scale.history.open')}
    </button>
    </div>
  );

  return (
    <>
      {truckOn && (bandHost ? createPortal(bandNode, bandHost) : bandNode)}
      {history && (
        <ScaleHistoryOverlay
          label={history.target ? rowFieldText(history.target.row, history.target.field) : null}
          use={historyUse}
          undo={undoFromHistory}
          onClose={closeHistory}
          plate={plateNo}
        />
      )}
      {ghostShown && targetInput && band.text && (
        // 直前・揺れの間は格に入る見込みの数（直前の値・一番長く出ていた値の切り下げ）を見せる。押せば入る＝青
        <ScaleCellGhost input={targetInput} text={recent?.text ?? band.text} ready={band.kind === 'ready' || !!recent} keyLabel={truckKey} onTake={() => press(undefined, 'ghost')} />
      )}
      {cardShown && cardInput && both && (
        <ScaleTakeCard
          both={both}
          sources={cardSources}
          input={cardInput}
          cover={cover}
          notice={notice}
          truckBand={truckCard ? band : undefined}
          truckKey={truckKey}
          smallKey={scaleSmallKeyLabel(bindings, gate)}
          copy={cardCopy ? { label: t(cardCopy.labelField === 'gross' ? 'scale.copy.gross' : 'scale.copy.tare'), value: cardCopy.value, onCopy: doCopy } : undefined}
          onTake={(source) => {
            if (source === 'truck') press(undefined, 'card');
            else if (focusCell) void takeTraced('small', focusCell.row, focusCell.col, 'card');
          }}
        />
      )}
    </>
  );
}
