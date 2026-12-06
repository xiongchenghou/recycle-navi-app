/**
 * 外場モード（DT3）の開単画面 —— 内場の開単ページと同じ形（大王 10-17・D 草稿 v5.1）。
 * タブ＝1 台の車。車番＋車両詳細・品目明細（単価・金額なし）・備考・下の帯（正味重量の合計と「内場へ送信」）。
 * 判断は fieldModel.ts、寸法の段は fieldViewport.ts、文言は fieldCopy.ts。ここは並べて、ポートへ渡すだけ。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { armChimeOnFirstGesture, playArrivalChime } from '../utils/arrivalChime';
import { armFieldSoundOnFirstGesture, playFieldSound } from './fieldSound';
import { FieldSoundSettings } from './FieldSoundSettings';
import { FIELD_SOUND_COPY } from './fieldSoundCopy';
import { FIELD_COPY, FIELD_LANGS, FIELD_LANG_NAME, FIELD_LANG_SHORT, fieldText, type FieldLang } from './fieldCopy';
import { loadFieldLang, saveFieldLang, useFieldHtmlLang } from './fieldLangStore';
import { tabsWithLocalEdits, unsentVehicleNos } from './fieldPairing';
import { FIELD_PAIRING_COPY } from './fieldPairingCopy';
import { productLabel, regionLabel } from './fieldDataI18n';
import { plateKanaText } from './fieldPlateSheet';
import { plateCandidateOutcome, shouldAskPlateCandidates, type PlateCandTarget } from './fieldPlateCands';
import { FieldPlateCandsSheet } from './FieldPlateCandsSheet';
import {
  discardRisks, hasProduct, officeArrivals, mergeEdited, neighbourKey, paddedRows, fieldRowView, gomiBlocked, gomiRow, isGomiRow, isOfficeRow, weightCellText, rowEditable, padOfficeValue, padRowGone, coeditText, writtenBy, busyBy, deletedBy, unsoundedOverwrite, rowNeedsProduct, rowUnsaved, rowWeights, sendButtonOf, settledLocalRows, withPickedProduct, statusLineOf, sendButtonSolid, tabChipView, withBackReviewed, keepReviewed,
  type CoeditActor, type FieldCell, type FieldChipTone, type FieldPlateValue, type FieldRow, type FieldTab,
  vehicleLabel,
} from './fieldModel';
import { FieldPortError, type FieldCatalogItem, type FieldHistoryEntry, type FieldPort, type FieldUsualProductsResult } from './fieldPort';
import { USUAL_CACHE_MS, USUAL_TIMEOUT_MS, pickerRowNo, readMasterCategories, stableUsualTiles, usualGridView, usualKey, type FieldMasterCategory, type FieldUsualTile, type FieldUsualView } from './fieldUsualPicker';
import { lastDays } from './fieldHistory';
import { FieldHistoryPanel, FieldNumberPad, FieldPlateSheet, FieldProductSheet, FieldRemarkSheet, FieldWeightPad, type FieldTakeSlot } from './FieldSheets';
import type { ScaleSource } from '../api/scale';
import { useScaleFeed } from '../hooks/useScaleLive';
import { fieldTakeSlots, formatScaleKg, scaleReadingView, scaleValueText } from '../utils/scaleTake';
import { RESERVE_TIMEOUT_MS, truckBand, truckReservationStep } from '../utils/scaleTruckEntry';
import type { ScaleMarks } from '../types';
import { type FieldTruckTarget, fieldCopyUpLabel, fieldCopyUpValue, fieldCellSourceGlyph, fieldTruckTakenAt, fieldMarksOnClose, fieldMovedRowKey, fieldTakeSlotView, fieldTruckCardView, fieldTruckChipText, fieldTruckFocusTarget, fieldTruckLabel, fieldTruckTarget, fieldTareClearable } from './fieldTruck';
import { dustBase, dustKgText, dustRateFromKg, isKgDustRate, padCommitValue, padPlusAllowed, padStartValue, pressWeightKey, type DustMode, type WeightField } from './fieldWeightPad';
import { fieldGloveRows, fieldViewport, fieldViewportLabel } from './fieldViewport';
import { stripSlots } from './fieldCarStrip';
import { gloveDedNote, gloveNewCarLabel, gloveNextSpot, glovePadTabs, gloveScrollTop, gloveScrollView } from './fieldGlove';
import { circledNumber, plateDetailCandidates, sameVehicleNumbers } from './fieldTabLabel';
import FieldTabDetail from './FieldTabDetail';
import { keepDraftRows, type FieldDraftRows } from './fieldDraftRows';
import { readCommonRemarks } from './fieldRemark';
import { customerNameOf } from './fieldCustomerSlot';
import FieldVehicleBand from './FieldVehicleBand';
import { addPrintedChip, visiblePrintedChips, type FieldPrintedChip } from './fieldPrintedChips';
import { UNDO_MS, clearTargets, grossClearable, placeLocalRows, revivedRow, undoVisible, weightsChanged, withGrossCleared, withWeightsOf, type FieldUndoOffer } from './fieldUndo';
import './field.css';
import ReservedSlot from '../components/ui/ReservedSlot';
// 別の行に分けてある: 同じ行を 2.2 の #1616 が触るので（合流の衝突を避ける）
import { undoDismissedBy, undoLayerOpen } from './fieldUndo';
import { FieldLangMenuContext, FieldSheetLang, type FieldLangMenuApi } from './FieldSheetLang';

async function enterFullscreen(): Promise<void> {
  try { await document.documentElement.requestFullscreen?.(); } catch { /* 端末が許さないときは何もしない */ }
}
function todayJst(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
}

/** 削除の前に確認しない（この端末だけ・D 草稿 v5）。読めない・書けない端末は「確認する」のまま */
const SKIP_DISCARD_CONFIRM_KEY = 'field.discard.skipConfirm';
function loadSkipConfirm(): boolean {
  try { return window.localStorage.getItem(SKIP_DISCARD_CONFIRM_KEY) === '1'; } catch { return false; }
}
function saveSkipConfirm(v: boolean): void {
  try { if (v) window.localStorage.setItem(SKIP_DISCARD_CONFIRM_KEY, '1'); else window.localStorage.removeItem(SKIP_DISCARD_CONFIRM_KEY); } catch { /* 覚えられなくても削除は通す */ }
}

/** 黒い通知（3 秒）。文言は言語を替えても追従するよう、種類と値だけ持つ */
type Toast =
  | { kind: 'printed'; n: string }
  | { kind: 'slip'; n: string; no: number }
  | { kind: 'deleted'; n: string }
  | { kind: 'adminDeleted'; n: string }
  | { kind: 'officeClosed'; n: string }
  | { kind: 'officeRow' }
  | { kind: 'candFail' }
  | { kind: 'truckValueOnly' }
  | { kind: 'fromOffice'; n: string };
/** 車番の字の形：0＝ナンバーなし・空＝黄色の「車番 未入力」（10-26 裁定 140）・他は数字 */
/** 車卡の枠割りで、空白の札・作成中の札に使う仮の鍵（本物の来場の key とは重ならない） */
const STRIP_BLANK = '__blank__';
const STRIP_CREATING = '__creating__';
const vehicleNoCls = (no: string) => (no === '0' ? 'fm-nop' : no === '' ? 'fm-noyet' : 'fm-num');
/** 車番候補を待つ上限。過ぎたら候補なしで車両詳細へ（車番の決定を待たせない） */
const PLATE_CAND_TIMEOUT_MS = 1500;
const EMPTY_PLATE: FieldPlateValue = { region: '', plateClass: '', kana: '' };
const hasPlateDetail = (p: FieldPlateValue | undefined) => !!p && !!(p.region || p.plateClass || p.kana);
const CHIP_CLS: Record<FieldChipTone, string> = { gray: 'fm-st-in', green: 'fm-st-sent', orange: 'fm-st-warn', red: 'fm-st-red', lock: 'fm-st-lock', office: 'fm-st-office' };

type Sheet =
  | { kind: 'numpad'; value: string }
  /** 「車番はあとで」の来場に後から車番を入れる（10-26 裁定 140）。新しい車ではないので creating にしない */
  | { kind: 'plateNo'; value: string; was?: string }
  /** fix＝新しい車の流れで候補が無く来た（「車番を直す」を出す・手袋版） */
  | { kind: 'plate'; fix?: boolean }
  /** 車番候補（作る前の車番・押せる枡） */
  | { kind: 'cands'; no: string; tiles: FieldPlateValue[]; target: PlateCandTarget }
  | { kind: 'product'; rowKey: string | null }
  | { kind: 'history' }
  | { kind: 'remark'; remarks: readonly string[]; value: string }
  | { kind: 'sound' }
  | null;

export type FieldPageProps = {
  port: FieldPort;
  /** 截图・描画テスト用：最初に開いておく層 */
  initialSheet?: 'numpad' | 'plate' | 'history' | 'product';
  initialLang?: FieldLang;
  /** 隅に実寸を出す（DT3 で量るため） */
  showSize?: boolean;
  /** 偽データで動いている（保存されない）ことを画面の隅に常に出す */
  demo?: boolean;
  /** 截图用：黒い通知を最初から出しておく */
  initialToast?: string;
  /** 「⋯」→「この端末を外す」。無ければ菜単に出さない。外せたか分からなければ throw する */
  onLeave?: () => Promise<void>;
  /** 班次が閉じた・外された（⑤ 接続コード画面へ） */
  onEnded?: () => void;
  /** 截图用：「⋯」の菜単か外す確認を開いておく */
  initialMenu?: 'menu' | 'leave' | 'lang';
  /** 品名待ちの行を端末に覚えておく所（本番は localStorage）。無ければ画面の間だけ持つ */
  drafts?: FieldDraftRows;
};

let localSeq = 0;
// ダスト・重量引は空＝まだ打っていない（品名を選んだとき品目の既定を入れる）。打って決定した 0 は '0' で区別する（withPickedProduct）
/** 「現場が触っている」札の続け直し（後端の TTL 60 秒の半分より短く） */
const FIELD_PRESENCE_RENEW_MS = 25_000;
const blankRow = (): FieldRow => ({
  key: `local:${++localSeq}`, readingId: null, lineId: null, productId: null, productName: '',
  gross: '', tare: '0', dustRate: '', deduction: '',
});
/** ゴミの行で打てる重さは皮重だけ（ダスト・重量引は灰色で押せない・2.0 10-31） */
const newGomiRow = (): FieldRow => gomiRow(`local:${++localSeq}`);

/** HH:mm（JST）。時刻が分からなければ「—」 */
function fieldClockJst(ms: number | null): string {
  return ms == null ? '—' : new Date(ms + 9 * 3600_000).toISOString().slice(11, 16);
}

const WEIGHT_COL = { gross: 2, tare: 3, dustRate: 4, deduction: 5 } as const;

/** 言語の一覧を釦の真下 6px・右端揃えに置く位置（app 基準）。app が無ければ null＝CSS の既定の位置 */
function langAnchorBelow(appEl: HTMLElement | null, btn: HTMLElement): { top: number; right: number } | null {
  if (!appEl) return null;
  const app = appEl.getBoundingClientRect();
  const r = btn.getBoundingClientRect();
  return { top: r.bottom - app.top + 6, right: app.right - r.right };
}

export default function FieldPage({ port, initialSheet, initialLang, showSize, demo, initialToast, onLeave, onEnded, initialMenu, drafts }: FieldPageProps) {
  const [lang, setLangState] = useState<FieldLang>(() => initialLang ?? loadFieldLang());
  const copy = FIELD_COPY[lang];
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const vp = fieldViewport(size.w, size.h);
  const [tabs, setTabs] = useState<FieldTab[]>([]);
  const dupNumbers = useMemo(() => sameVehicleNumbers(tabs), [tabs]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  /** 差し戻しで「修正する」→「決定」まで押した来場（値が同じでも送り直せる・withBackReviewed） */
  const [reviewed, setReviewed] = useState<ReadonlySet<string>>(() => new Set());
  const [catalog, setCatalog] = useState<FieldCatalogItem[]>([]);
  /** PC の商品管理の分類（並び・色）。null＝読めない（品目の分類名を出てきた順に） */
  const [masterCats, setMasterCats] = useState<FieldMasterCategory[] | null>(null);
  const [online, setOnline] = useState(true);
  const [sheet, setSheet] = useState<Sheet>(() =>
    initialSheet === 'numpad' ? { kind: 'numpad', value: '' }
      : initialSheet === 'plate' ? { kind: 'plate' }
        : initialSheet === 'history' ? { kind: 'history' }
          : initialSheet === 'product' ? { kind: 'product', rowKey: 'a' } : null);
  const [history, setHistory] = useState<FieldHistoryEntry[] | null>(null);
  /** 品目選びの上段「この車のいつもの」（裁定 162〔仮番〕）。車番ごとに 5 分覚える */
  const [usualState, setUsualState] = useState<{ no: string; res: FieldUsualProductsResult } | null>(null);
  const usualCache = useRef(new Map<string, { at: number; res: FieldUsualProductsResult }>());
  const [histRange, setHistRange] = useState<'today' | 'week'>('today');
  const [toast, setToast] = useState<Toast | null>(initialToast ? { kind: 'printed', n: initialToast } : null);
  /** 「20分以上未処理」の札と削除の ⚠ のための時計（30 秒ごと） */
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const [skipConfirm, setSkipConfirmState] = useState(loadSkipConfirm);
  /** 一度でも一覧に見えた来場（内場から回ってきた来場の到着を 1 回だけ知らせる） */
  const seenWorks = useRef<Set<string> | null>(null);
  const setSkipConfirm = (v: boolean) => { setSkipConfirmState(v); saveSkipConfirm(v); };
  /** 行末の ✕ で消すか聞いている行（一度に 1 行だけ） */
  // 行末 ✕ の確認中の行（どのタブの行かも持つ。タブを替えれば自然に消える・effect で消すと押した直後の切替と競う）
  const [rowAskAt, setRowAskAt] = useState<{ tab: string; row: string } | null>(null);
  const rowAsk = rowAskAt && rowAskAt.tab === activeKey ? rowAskAt.row : null;
  const setRowAsk = (row: string | null) => setRowAskAt(row && activeKey ? { tab: activeKey, row } : null);
  // 戻されたまま内場が強制印刷した来場（D 草稿 v2 f）。消える通知ではなく「わかった」まで残し、押したら履歴へ
  const [forced, setForced] = useState<{ workId: string; vehicleNo: string; printedAt: number | null; unsent: number }[]>([]);
  /** 印刷で閉じたタブの跡（「№N 印刷済み」・押せば履歴）。最新の 1 枚・今日の分だけ（fieldPrintedChips） */
  const [printedChips, setPrintedChips] = useState<FieldPrintedChip[]>([]);
  const [error, setError] = useState<string | null>(null);
  // 書き込みの数（並んで走ることがある）。0 でないあいだは「外す」を押させない
  const [inflight, setInflight] = useState(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  /** 後端の返事を、外れていない間だけ渡す。外れた後に返事が来たら決して返さない（続きの setState を走らせない）。
   *  試験の後片付けで window が消えた後に setState すると React が window.event を読んで落ちる（2026-11-08 main の CI 偶発赤） */
  const whileMounted = useCallback(<T,>(p: Promise<T>): Promise<T> => p.then(
    (v) => (mounted.current ? v : new Promise<T>(() => undefined)),
    (e: unknown) => (mounted.current ? Promise.reject(e) : new Promise<T>(() => undefined)),
  ), []);
  const busy = inflight > 0;
  /** 画面鍵盤で打っている欄（null＝鍵盤を閉じている） */
  const [focus, setFocus] = useState<{ rowKey: string; field: WeightField } | null>(null);
  /** 欄を押した直後（最初の数字で前の値を置き換える） */
  const [fresh, setFresh] = useState(false);
  /** 秤（重量鍵盤の「↓」）。port.scale が無ければ null のまま＝何も出さない */
  const scaleBoth = useScaleFeed(port.scale);
  const truckOn = !!scaleBoth?.truck?.enabled;
  /** 鍵盤を開いた時に決めた「↓」の並び */
  const [padSlots, setPadSlots] = useState<ScaleSource[]>([]);
  /** 断られた直後の一言（その枡の中で差し替える・2.5 秒） */
  const [scaleNote, setScaleNote] = useState<ScaleSource | null>(null);
  const scaleNoteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(scaleNoteTimer.current), []);
  const sayScale = (source: ScaleSource) => {
    setScaleNote(source);
    clearTimeout(scaleNoteTimer.current);
    scaleNoteTimer.current = setTimeout(() => setScaleNote(null), 2500);
  };
  /** 大秤から入れた印（行ごと・この端末の画面だけ。重開で消えても重量は残る・草稿 C1znM8WAsu8pdJUTd8685A） */
  const [truckMarks, setTruckMarks] = useState<Record<string, ScaleMarks>>({});
  /** 揺れている間に押した＝安定したら書く予約。spot が null なら開いている鍵盤の格へ、あれば（鍵盤は閉じている）その格へ。20 秒・もう一度押す／別の格／数字／タブ替えで消える */
  const [reserve, setReserve] = useState<{ atMs: number; spot: FieldTruckTarget | null } | null>(null);
  /** この読み値を入れて後端が返事をするまで（札を緑にして 2 回目を押させない）。戻す・失敗で解く */
  const [tookSeq, setTookSeq] = useState<number | null>(null);
  /** 大秤の読み値を返す唯一の口。後端へ返すだけだと tookSeq が札を「入れた」で止め、返した読み値を取り直せない */
  const giveBackTruck = (seq: number) => {
    port.scale?.discard?.('truck', seq).catch(() => {});
    setTookSeq((s) => (s === seq ? null : s));
  };
  /** × の後の「元に戻す」: 返した読み値を取り直す。取り直せなければ false（値だけ戻す＝⚖ を付けない）。黙って値だけ戻すと、同じ読み値を別の行へ入れられる */
  const retakeTruck = async (seq: number, workId: string | null | undefined, targetRow: number, field: 'gross' | 'tare') => {
    if (!port.scale || truckWriting.current) return false;
    truckWriting.current = true;
    try {
      const res = await whileMounted(port.scale.take('truck', seq, { targetRef: workId ?? null, targetSlipId: null, targetRow, targetField: field }));
      if (!res.ok || res.value == null) return false;
      setTookSeq(seq);
      return true;
    } catch {
      return false;
    } finally {
      truckWriting.current = false;
    }
  };
  /** 送信の回数（後端へ送る直前に数える・断られた送信は数えない）。札の返事を待つ間に送ったら書かない（送った来場へ次の車の読み値を入れない） */
  const sendSeq = useRef(0);
  /** 「元に戻す」の取り直しの行方。'stop'＝待つ間に送った・行が消えた（何も戻さない）／'value'＝値だけ（画面で言う）／'mark'＝⚖ ごと戻す */
  const retakeForUndo = async (seq: number, workId: string | null | undefined, targetRow: number, field: 'gross' | 'tare', rowKey: string) => {
    const sends = sendSeq.current;
    const got = await retakeTruck(seq, workId, targetRow, field);
    if (sends !== sendSeq.current || !latest.current.rows.some((r) => r.key === rowKey)) {
      if (got) giveBackTruck(seq);
      return 'stop';
    }
    if (!got) setToast({ kind: 'truckValueOnly' });
    return got ? 'mark' : 'value';
  };
  /** 入れようとして入らなかった読み値（札を赤く・もう一度押せる） */
  const [truckFailed, setTruckFailed] = useState<number | null>(null);
  /** 予約が時間切れ等で消えた（次に押すまで札に言う） */
  const [truckEnded, setTruckEnded] = useState(false);
  /** 書いたばかりの格（一度だけ光らせる） */
  const [truckFlash, setTruckFlash] = useState<{ rowKey: string; field: WeightField } | null>(null);
  /** 取り入れの返事待ち（押し直しで 2 回取らない） */
  const truckWriting = useRef(false);
  /** 予約の時間切れを聞き直す合図 */
  const [reserveTick, setReserveTick] = useState(0);
  /** 鍵盤を開いた時に決めた「上の皮重と同じ」の数（開いている間は出入りしない・裁定 111） */
  const [padCopy, setPadCopy] = useState<number | null>(null);
  /** 鍵盤の表示が複写した値か（「決定」で複写の印を付ける） */
  const padCopied = useRef(false);
  // ダスト欄の鍵盤: 率で打つか kg で打つか。kg の時は打った kg を kgBuf に持ち、行には率へ直して入れる
  const [dustMode, setDustMode] = useState<DustMode>('pct');
  const [kgBuf, setKgBuf] = useState('');
  /** 前に品目を選んだ分類（新しい行の品目の層はここで開く・D 草稿 B） */
  /** まだ後端へ書いていない行（品目か総重量が欠けている）。タブごと。品名待ちの行は作り直しても戻す（drafts） */
  const [localRows, setLocalRows] = useState<Record<string, FieldRow[]>>(() => drafts?.load(Date.now()) ?? {});
  /** 打っている途中の行（後端の更新で上書きしない） */
  const editing = useRef<Record<string, FieldRow>>({});
  // 打ち始めた時点の後端の行。保存では「この行から変えた欄」だけを最新の後端の行へ重ねる（#983 Codex P1:
  // 打っている間に内場が別の欄を直していたら、古い行を丸ごと送ると内場の値を黙って戻してしまう）
  const editBase = useRef<Record<string, FieldRow>>({});
  /** 送った行（返りを待つ間）。返るまで送った値を出す（出さないと「完了」の直後に前の数字へ一瞬戻る） */
  const saving = useRef<Record<string, FieldRow>>({});
  const onlineRef = useRef(true);
  /** editing は ref なので、変えたら版を上げて行を組み直させる（上げないと打った字が戻る・#920 査読） */
  const [editRev, setEditRev] = useState(0);
  const bumpEdit = () => setEditRev((n) => n + 1);
  const [menu, setMenu] = useState<'menu' | 'leave' | null>(initialMenu === 'lang' ? null : (initialMenu ?? null));
  // 言語の一覧は menu と別に持つ：確認框（端末を外す・削除）の上から開いても下の確認框を消さない（Codex #1480 指摘）
  const [langOpen, setLangOpen] = useState(initialMenu === 'lang');
  const [moreOpen, setMoreOpen] = useState(false);
  const [leaving, setLeaving] = useState<'idle' | 'busy' | 'failed'>('idle');
  /** 未送信の来場の削除（大王 10-22 草稿 A）。null＝確認框を閉じている */
  const [discardAsk, setDiscardAsk] = useState<{ tab: FieldTab; busy: boolean; error: string | null; skipNext: boolean } | null>(null);
  /** 「元に戻す」の条（槽は 1 つ・15 秒・タブを替えたら消す。2.2 の車番／車両詳細の × も offerUndo で使う） */
  const [undo, setUndo] = useState<FieldUndoOffer | null>(null);
  const undoSeq = useRef(0);
  /** 購読の中から「いま開いている来場」を見る（購読は port ごとに 1 回なので state を直接読めない） */
  const activeWorkRef = useRef<string | null>(null);
  const pc = FIELD_PAIRING_COPY[lang];
  const onEndedRef = useRef(onEnded);
  useEffect(() => { onEndedRef.current = onEnded; }, [onEnded]);

  const setLang = (l: FieldLang) => { setLangState(l); saveFieldLang(l); };
  useFieldHtmlLang(lang);

  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useEffect(() => armChimeOnFirstGesture(), []);
  // 手袋版 ④（裁定 259〔仮番〕Q4）: 押す音・保存の音は端末で消せる、警告音は消せない。音は最初に画面を押した時から鳴らせる（ブラウザの決まり）
  useEffect(() => armFieldSoundOnFirstGesture(), []);
  // 自分が打った格を内場が後から変えた（被盖）: 一度だけ短く鳴らす。警告なので消せない（Q4・到着の音の開閉とは別になった）
  // 上の赤い帯が出た瞬間に 1 回（送れない・書けない・切れた）。出ている間は鳴らし続けない
  useEffect(() => { if (error) playFieldSound('warn'); }, [error]);
  const wasOnline = useRef(true);
  useEffect(() => {
    if (wasOnline.current && !online) playFieldSound('warn');
    wasOnline.current = online;
  }, [online]);
  const soundedOverwrite = useRef(0);
  useEffect(() => {
    const seq = unsoundedOverwrite(tabs, soundedOverwrite.current);
    if (seq === null) return;
    soundedOverwrite.current = seq;
    playFieldSound('officeChanged');
  }, [tabs]);

  useEffect(() => {
    let alive = true;
    // 品目と大分類は揃えてから入れる（後から分類の並びが替わって枡が動かないように・裁定 111）
    void Promise.all([port.catalog(), readMasterCategories(port)]).then(([c, m]) => {
      if (!alive) return;
      setMasterCats(m);
      setCatalog(c);
    }).catch(() => undefined);
    void port.openTabs().then((t) => {
      if (!alive) return;
      officeArrivals(seenWorks, t);
      setTabs(t);
      setActiveKey((k) => k ?? t[0]?.key ?? null);
    }).catch(() => undefined);
    const off = port.subscribe((e) => {
      if (e.kind === 'tabs') {
        // 内場が「外場へ回す」で作った来場が初めて見えたらチン＋黒い通知（D 草稿 7ZMZzo7fqxi1DYqiDz9zd4）。最初の一覧に在った分は鳴らさない
        const arrived = officeArrivals(seenWorks, e.tabs);
        if (arrived) { playArrivalChime(); setToast({ kind: 'fromOffice', n: arrived.vehicleNo }); }
        setTabs(e.tabs);
      } else if (e.kind === 'returned') playArrivalChime();
      else if (e.kind === 'ended') onEndedRef.current?.();
      else if (e.kind === 'printed') {
        setTabs((ts) => ts.filter((t) => t.workId !== e.workId));
        setPrintedChips((cs) => addPrintedChip(cs, { workId: e.workId, vehicleNo: e.vehicleNo, slipNo: e.slipNo ?? null, at: Date.now() }));
        if (e.forced) {
          setForced((fs) => [...fs.filter((f) => f.workId !== e.workId),
            { workId: e.workId, vehicleNo: e.vehicleNo, printedAt: e.printedAt ?? null, unsent: e.unsent ?? 0 }]);
        } else setToast(e.slipNo != null ? { kind: 'slip', n: e.vehicleNo, no: e.slipNo } : { kind: 'printed', n: e.vehicleNo });
      } else if (e.kind === 'deleted') {
        // 内場の管理者が消した（D 草稿 v5）。開いていた層もその来場のものなら閉じて一覧へ戻す
        setTabs((ts) => ts.filter((t) => t.workId !== e.workId));
        if (activeWorkRef.current === e.workId) {
          setSheet((s) => (s?.kind === 'history' || s?.kind === 'numpad' ? s : null));
          // 「↓」で入れて書く前に来場ごと消えた —— 取り入れは捨てたと返す（返さないと読数が「取り入れ済み」のまま取り直せない）
          dropTakenRef.current();
          setFocus(null);
        }
        setDiscardAsk((d) => (d?.tab.workId === e.workId ? null : d));
        setToast({ kind: e.office ? 'officeClosed' : 'adminDeleted', n: e.vehicleNo });
      }
    }, (o) => {
      // 切れたら打ちかけの字は捨てる（灰色の欄に送れない字を残さない）。つながったら後端の値から打ち直す
      // 新しい行の打ちかけ（localRows）も、開いていた書き込みの層（車番・車牌・品目・備考）も同じく捨てる（#985 Codex P1）。
      // ただし「決定」まで済んで品名を待っている重量の行は灰色で残す —— 量った重量は後端に無く、捨てると内場も見られない
      // （大王 10-24 問答卡「断线也留在平板」）。鍵盤で打っている途中の字は値ではないので、開く前の形へ戻す。
      // 履歴は読むだけなので開いたまま
      onlineRef.current = o;
      if (!o) {
        const open = padOrig.current;
        padOrig.current = null;
        // 「↓」で入れて「決定」前の数も打ちかけの字と同じく捨てるが、「捨てた」は返さない（切れていて届かない・
        // 外場は切れたら手を止め内場が全部やる 10-19・#1064 10-24 は「決定」済みの行だけ残す）。記録は「取り入れた」のまま
        padTaken.current = [];
        // 車番候補の問い合わせも止める（切れた後に候補の層が出てこないように）
        candAbort.current?.abort(); candAbort.current = null;
        editing.current = {}; editBase.current = {}; saving.current = {};
        setLocalRows((m) => keepDraftRows(m, open && !open.row.readingId ? open : null));
        setFocus(null); setEditRev((n) => n + 1);
        setSheet((s) => (s?.kind === 'history' ? s : null));
      }
      setOnline(o);
    });
    return () => { alive = false; off(); };
  }, [port]);

  useEffect(() => {
    if (!undo) return;
    const id = window.setTimeout(() => setUndo((u) => (u?.id === undo.id ? null : u)), UNDO_MS);
    return () => window.clearTimeout(id);
  }, [undo]);
  // 別の来場へ替えたら条を消す（別の来場の物を戻さない）
  useEffect(() => { setUndo(null); }, [activeKey]);
  useEffect(() => {
    if (!toast || initialToast) return;
    const id = window.setTimeout(() => setToast(null), 3000);
    return () => window.clearTimeout(id);
  }, [toast, initialToast]);
  useEffect(() => {
    if (!error) return;
    const id = window.setTimeout(() => setError(null), 5000);
    return () => window.clearTimeout(id);
  }, [error]);

  // 選んでいたタブが消えたら（内場で印刷・削除・管理者の削除）右隣へ（無ければ左隣・D 草稿 v5）
  const prevTabs = useRef<FieldTab[]>([]);
  useEffect(() => {
    const before = prevTabs.current;
    prevTabs.current = tabs;
    if (activeKey && tabs.some((t) => t.key === activeKey)) return;
    if (sheet?.kind === 'numpad') return;
    const near = activeKey ? neighbourKey(before.filter((t) => t.key === activeKey || tabs.some((x) => x.key === t.key)), activeKey) : null;
    setActiveKey(near ?? tabs[0]?.key ?? null);
  }, [tabs, activeKey, sheet]);

  const histOpen = sheet?.kind === 'history';
  useEffect(() => {
    if (!histOpen) return;
    setHistory(null);
    let alive = true;
    // 7日間は日ごとに読んで並べる（後端は 1 日ずつ）
    const days = histRange === 'today' ? [todayJst()] : lastDays(todayJst(), 7);
    void Promise.all(days.map((d) => port.history(d).then((h) => h.map((e) => ({ ...e, dateJst: e.dateJst ?? d })))))
      .then((hs) => alive && setHistory(hs.flat()))
      .catch(() => alive && setHistory([]));
    return () => { alive = false; };
  }, [port, histOpen, histRange]);

  const creating = sheet?.kind === 'numpad';
  const active = creating ? null : tabs.find((t) => t.key === activeKey) ?? null;
  // 来場が 1 つも無い（朝いち・全部閉じた後）でも PC と同じく空の「新規」札を 1 枚置く（大王 10-26「至少要保证标签行有一个新建空标签」）。
  // 押した時に初めて来場を作る（車番はあとで＝裁定 141 と同じ来場）。切れている間は押せない
  const blankTab = !creating && tabs.length === 0;
  /** 画面にだけある行のうち、元の位置に置く行: 行キー → すぐ下にいた行のキー */
  const anchors = useRef<Record<string, string>>({});
  const rows: FieldRow[] = useMemo(() => {
    if (!active) return [];
    const local = localRows[active.key] ?? [];
    // 画面にだけある行が試した読取を後端が記録していたら、その後端の行は重ねて出さない（書き直せば結ばれて 1 行になる・A 10-25 ①）
    const claimed = new Set(local.flatMap((r) => (r.attempt ? [r.attempt] : [])));
    const server = active.rows.filter((r) => !r.readingId || !claimed.has(r.readingId))
      .map((r) => editing.current[r.key] ?? saving.current[r.key] ?? r);
    // 総重量の × で読取を外した行は元の位置に（裁定 111）
    return placeLocalRows(server, local, anchors.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- editRev は editing（ref）が変わった合図
  }, [active, localRows, editRev]);
  const viewTab: FieldTab | null = active ? withBackReviewed({ ...active, rows }, reviewed) : null;
  const usualNo = sheet?.kind === 'product' && viewTab ? usualKey(viewTab.vehicleNo) : null;
  useEffect(() => {
    if (usualNo === null) return;
    let live = true;
    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), USUAL_TIMEOUT_MS);
    const hit = usualCache.current.get(usualNo);
    const ask: Promise<FieldUsualProductsResult> = hit && Date.now() - hit.at < USUAL_CACHE_MS ? Promise.resolve(hit.res)
      : port.usualProducts ? port.usualProducts(usualNo, { signal: ac.signal }).catch(() => ({ ok: false as const }))
        : Promise.resolve({ ok: false as const });
    void ask.then((got) => {
      // 外れた後は片付けが timer を止め済み。window に触らない（試験の後片付け後に返事が来ても落ちない）
      if (!live) return;
      window.clearTimeout(timer);
      const res: FieldUsualProductsResult = 'aborted' in got ? { ok: false } : got;
      if (res.ok && hit?.res !== res) usualCache.current.set(usualNo, { at: Date.now(), res });
      setUsualState({ no: usualNo, res });
    });
    return () => { live = false; ac.abort(); window.clearTimeout(timer); };
  }, [usualNo, port]);
  // 手袋版 ③: 12 枡（この車 ≤6＋全店）。同じ車の間は枡の場所を動かさない（読み直しで中身だけ・111）。車を替えれば並べ直す
  const usualRaw = usualGridView(usualNo !== null && usualState?.no === usualNo ? usualState.res : null, catalog);
  const usualShown = useRef<{ key: string; tiles: FieldUsualTile[] } | null>(null);
  const usual: FieldUsualView = usualNo !== null && (usualRaw.kind === 'vehicle' || usualRaw.kind === 'shop')
    ? { ...usualRaw, tiles: stableUsualTiles(usualShown.current, usualNo, usualRaw.tiles) } : usualRaw;
  useEffect(() => {
    if (usualNo !== null && (usual.kind === 'vehicle' || usual.kind === 'shop')) usualShown.current = { key: usualNo, tiles: usual.tiles };
  });
  useEffect(() => {
    setReviewed((prev) => { const next = keepReviewed(prev, tabs); return next.size === prev.size ? prev : next; });
  }, [tabs]);
  useEffect(() => { activeWorkRef.current = active?.workId ?? null; });
  // 秤の返事を待つ間に変わったかを、返事が来た時の姿で確かめる
  const latest = useRef({ focus, rows, truckMarks, activeKey });
  // 被動 effect だと、描画の直後に押した操作が古い行を読む（元に戻すが黙って何もしない）
  useLayoutEffect(() => { latest.current = { focus, rows, truckMarks, activeKey }; });

  const run = useCallback(async <T,>(fn: () => Promise<T>, failText: string | ((e: unknown) => string)): Promise<T | null> => {
    setInflight((n) => n + 1);
    try {
      return await whileMounted(fn());
    } catch (e) {
      setError(typeof failText === 'function' ? failText(e) : failText);
      return null;
    } finally {
      setInflight((n) => n - 1);
    }
  }, [whileMounted]);

  // 切れている間は書かない。灰色にしただけでは、切れる前に開いた層や欄の blur から書き込みが出る（#985 Codex P1）
  const write = <T,>(fn: () => Promise<T>, failText: string | ((e: unknown) => string)): Promise<T | null> =>
    (onlineRef.current ? run(fn, failText) : Promise.resolve(null));

  const replaceTab = (t: FieldTab) => setTabs((ts) => ts.map((x) => (x.key === t.key ? t : x)));
  /**
   * 外場がこの行の欄で「決定」した＝外場の数を採った: 「内場が変更」の札を外す（裁定 278〔仮番〕・値を変えなくても外す）。
   * port に覚えさせ（次の読み直しでも出さない）、画面のタブからもすぐ外す（書く物が無く読み直しが来なくても消える）
   */
  const ackOffice = (row: FieldRow, cells: FieldCell[]) => {
    if (!active?.workId || !row.readingId) return;
    const keys = cells.map((c) => `${row.key}:${c}`);
    const has = (x: FieldTab) => keys.some((k) => x.officeChangedCells.includes(k) || !!x.officeMarkedCells?.includes(k));
    if (!has(active)) return;
    port.ackOfficeChanged?.(active.workId, row.readingId, cells);
    const tabKey = active.key;
    setTabs((ts) => ts.map((x) => (x.key !== tabKey || !has(x) ? x : {
      ...x,
      officeChangedCells: x.officeChangedCells.filter((k) => !keys.includes(k)),
      officeMarkedCells: x.officeMarkedCells?.filter((k) => !keys.includes(k)),
    })));
  };

  const updateRow = (row: FieldRow) => {
    if (!active) return;
    if (row.readingId) {
      // 基準は画面に出ている値（前の「決定」の保存が返る前なら、送った値）。後端の古い値と比べると、
      // 送った値を元へ戻す直しが「何も変えていない」になって消える
      if (!editBase.current[row.key]) editBase.current[row.key] = saving.current[row.key] ?? active.rows.find((r) => r.key === row.key) ?? row;
      editing.current[row.key] = row;
    }
    else setLocalRows((m) => ({ ...m, [active.key]: (m[active.key] ?? []).map((r) => (r.key === row.key ? row : r)) }));
    bumpEdit();
  };

  /** 書いても後端に入らなかった行（網の上では通っても読取が残らなかった）。赤く示し、送信の前に書き直す。端末に覚えていた行もこれ */
  const [failedKeys, setFailedKeys] = useState<ReadonlySet<string>>(() => new Set(Object.values(localRows).flat().filter(rowUnsaved).map((r) => r.key)));
  const markFailed = (key: string, failed: boolean) => setFailedKeys((s) => {
    if (s.has(key) === failed) return s;
    const next = new Set(s);
    if (failed) next.add(key); else next.delete(key);
    return next;
  });

  // 書けなかった行の試した読取を後端が別の道で記録して届けたら、送信を待たずに赤を下ろす（#1115・打っている行は触らない）
  useEffect(() => {
    const done: Record<string, string[]> = {};
    for (const t of tabs) {
      const ks = settledLocalRows(t.rows, localRows[t.key] ?? []).filter((k) => k !== focus?.rowKey);
      if (ks.length) done[t.key] = ks;
    }
    if (!Object.keys(done).length) return;
    setLocalRows((m) => {
      const next = { ...m };
      for (const [k, ks] of Object.entries(done)) next[k] = (m[k] ?? []).filter((r) => !ks.includes(r.key));
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 後端の姿（tabs）と画面の行が変わった時だけ
  }, [tabs, localRows]);

  /** 行を後端へ書く。書けた（書く物が無い）なら true */
  const commitRow = async (row: FieldRow): Promise<boolean> => {
    if (!active) return false;
    const base = editBase.current[row.key];
    delete editing.current[row.key];
    delete editBase.current[row.key];
    bumpEdit();
    const latestRow = row.readingId ? saving.current[row.key] ?? active.rows.find((r) => r.key === row.key) : undefined;
    const next = latestRow ? mergeEdited(latestRow, base ?? latestRow, row) : row;
    if (latestRow && next === latestRow) return true; // 何も変えていない
    if (!hasProduct(next) || !rowWeights(next)) return true;
    // ゴミの正味 0 以下は後端が断る —— 書かない。新しい行は赤字で残り送らない（他の行は止めない）。
    // 書いてあったゴミの行をそう直した時は書かずに元の値へ戻し、理由を言う（黙って捨てない）
    if (gomiBlocked(next)) { if (next.readingId) setError(copy.gomiBlocked); return true; }
    if (next.readingId) { saving.current[next.key] = next; bumpEdit(); }
    // 新しい行の失敗は赤い行（「送信で保存し直します」）と同じ言い方にする（DT3 実測：「もう一度入れて」と食い違った）
    const saved = await write(() => port.saveRow(active, next), (e) => ((e as { code?: string } | null)?.code === 'FIELD_READING_COEDIT_STOPPED'
      // 誰とぶつかったかは port が読み直して付ける（e.by）。付いていなければ画面の知っている作者
      ? coeditText(copy, 'coeditStopped', (e as { by?: CoeditActor }).by ?? writtenBy(tabsRef.current.find((t) => t.key === active.key) ?? active, next.readingId)) : next.readingId ? copy.writeFailed : copy.rowWriteFailed));
    if (saving.current[next.key] === next) { delete saving.current[next.key]; bumpEdit(); }
    let attempt: string | null = null;
    if (!next.readingId) {
      // 赤く出すのはつながっている間だけ（切れている間は灰色・行は keepDraftRows で残る）
      markFailed(next.key, !saved);
      // 試した読取を行に覚える（端末にも置かれる）。後端が記録まで済ませていたら、作り直した画面でもそれに結ぶ（A 10-25 ①）。
      // 書けたら、その読取を自分のものと覚えていた別の行から外す（止まった読取をこの行が引き継いだ・#1104）
      attempt = port.attemptOf?.(active, next) ?? null;
      if (attempt) {
        setLocalRows((m) => ({
          ...m, [active.key]: (m[active.key] ?? []).map((r) => (saved
            ? (r.key !== next.key && r.attempt === attempt ? { ...r, attempt: null } : r)
            : (r.key === next.key ? { ...r, attempt } : r))),
        }));
      }
    }
    if (saved) {
      // 書けて行のキーが変わったら印も付け替える（皮重待ちを失わない）
      // 新しい行は書けた読取で探す（同じ重さの行を続けて書いても取り違えない）。分からなければ重さで、既に引き取られた行・画面が知っている行は除く
      const movedTo = fieldMovedRowKey([...active.rows, ...latest.current.rows], saved.rows, next, {
        readingId: next.readingId ? null : attempt, claimed: new Set(Object.values(movedKeys.current)),
      });
      // 描き直す前の画面（旧いキーの行）を押されても鍵盤を付け替えられるように覚えておく（11-12）
      if (movedTo) movedKeys.current[next.key] = movedTo;
      if (movedTo) setTruckMarks((m) => { const mark = m[next.key]; if (!mark) return m; const rest = { ...m }; delete rest[next.key]; return { ...rest, [movedTo]: mark }; });
      // 返事を待つ間にこの行の鍵盤を開いていた（例: ゴミの総重量を決めてすぐ皮重を押した）—— 鍵盤を新しいキーの行へ付け替え、
      // 打ちかけの字は後端の行への直しとして持ち越す。付け替えないと行が見つからず鍵盤が閉じ、打った字が消える（11-11）
      const cur = latest.current;
      const savedRow = movedTo ? saved.rows.find((r) => r.key === movedTo) : undefined;
      if (movedTo && savedRow && cur.focus?.rowKey === next.key && cur.activeKey === active.key) {
        const typing = cur.rows.find((r) => r.key === next.key) ?? next;
        editBase.current[movedTo] = savedRow;
        editing.current[movedTo] = { ...typing, key: movedTo, readingId: savedRow.readingId, lineId: savedRow.lineId };
        // 外を押した取消は「書けた行」へ戻す（行ごと消さない）
        if (padOrig.current && padOrig.current.row.key === next.key) padOrig.current = { ...padOrig.current, row: savedRow, editing: undefined, base: undefined, created: false };
        setFocus({ rowKey: movedTo, field: cur.focus.field });
        bumpEdit();
      }
      replaceTab(saved);
      if (!next.readingId) setLocalRows((m) => ({ ...m, [active.key]: (m[active.key] ?? []).filter((r) => r.key !== next.key) }));
    }
    return !!saved;
  };

  // 「元に戻す」は後から押される —— その時の来場と行で書く（作った時の姿で書くと「何も変えていない」になって消える）
  const commitRowRef = useRef(commitRow);
  useLayoutEffect(() => { commitRowRef.current = commitRow; });
  /** 「元に戻す」の条を出す（前の条は置き換え）。revert が投げたら書けなかったと言う */
  const offerUndo = (text: string, revert: () => Promise<unknown> | void, tabKey: string | null = activeKey) => {
    undoSeq.current += 1;
    setUndo({ id: undoSeq.current, tabKey, text, revert });
  };
  const runUndo = async () => {
    const o = undo;
    if (!o) return;
    setUndo(null);
    try { await o.revert(); } catch { if (mounted.current) setError(copy.writeFailed); }
  };
  // 条は手を塞がない（大王 11-13 問答卡「不挡手」）: 層が開いている間は出さない／明細の画面で条の外を押したら下げる。
  // 捕獲段で聞くだけで止めない —— 押した物（品名の枡・重量の格…）はそのまま効く。15 秒の上限は今まで通り（259 ⑧）
  const undoShown = undoVisible(undo, activeKey, undoLayerOpen({ sheet, focus, menu, langOpen, discardAsk }));
  // 条が描かれるのと同時に聞き始める（被動の useEffect だと、出た直後の一押しを聞き逃して条が残る）
  useLayoutEffect(() => {
    if (!undoShown) return;
    const onDown = (e: PointerEvent) => { if (undoDismissedBy(e.target as Element | null)) setUndo(null); };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [undoShown]);
  const rowName = (row: FieldRow) => {
    const p = catalog.find((x) => x.id === row.productId);
    return (p ? productLabel(lang, p) : row.productName) || '';
  };
  const undoText = (tpl: string, row: FieldRow) => fieldText(tpl, { n: rows.findIndex((r) => r.key === row.key) + 1, name: rowName(row) });
  /** 消した行を新しい行として順に書き直す（品名か重量が欠ける行は端末に戻すだけ） */
  const activeKeyRef = useRef(activeKey);
  useLayoutEffect(() => { activeKeyRef.current = activeKey; });
  // 書き戻しの途中で画面を閉じたら止める（閉じた後に状態を書かない）
  const restoreRows = async (tabKey: string, gone: readonly FieldRow[]) => {
    const back = gone.map((r) => revivedRow(r, `local:${++localSeq}`));
    setLocalRows((m) => ({ ...m, [tabKey]: [...(m[tabKey] ?? []), ...back] }));
    for (const r of back) {
      if (!hasProduct(r) || !rowWeights(r)) continue;
      // 途中で別のタブへ移ったら止める：commitRow は今のタブへ書くので、残りの行を移った先の来場へ書いてしまう（#1266 Codex P1）。
      // 残りは元の来場の端末の行として残る（消えない）
      if (!mounted.current || activeKeyRef.current !== tabKey) break;
      await commitRowRef.current(r);
      // 描き直しを待ってから次の行（次の行は書き戻した後の来場で書く。待たないと前の行を古い来場で上書きする口がある）。長くても 1 秒
      const used = commitRowRef.current;
      for (let i = 0; i < 50 && mounted.current && commitRowRef.current === used; i++) await new Promise((ok) => setTimeout(ok, 20));
    }
  };

  /** 空の「新規」札で押された時に来場を作り、できたら after を 1 回だけ走らせる。
   *  作っている間の 2 回目以降の押下は丸ごと捨てる（来場も行も 1 つ —— 後追いの押下ごとに行を足すと空行が残る） */
  const materializing = useRef(false);
  const materialize = (after: (t: FieldTab) => void) => {
    if (materializing.current) return;
    materializing.current = true;
    void write(() => port.createWork(''), copy.writeFailed).then((t) => {
      materializing.current = false;
      if (!t) return;
      setTabs((ts) => (ts.some((x) => x.key === t.key) ? ts : [...ts, t]));
      setActiveKey(t.key);
      after(t);
    });
  };
  const addRowTo = (key: string) => {
    const r = blankRow();
    setLocalRows((m) => ({ ...m, [key]: [...(m[key] ?? []), r] }));
    setSheet({ kind: 'product', rowKey: r.key });
  };
  const addRow = () => {
    if (active) { addRowTo(active.key); return; }
    if (blankTab) materialize((t) => addRowTo(t.key));
  };
  /** 「＋ ゴミ」: ゴミの行を最下段に足し、総重量の鍵盤を開く（外を押せば行ごと取消・決定で書く） */
  const addGomi = () => {
    if (focus || swallow.current) return;
    const open = (key: string) => {
      const r = newGomiRow();
      setLocalRows((m) => ({ ...m, [key]: [...(m[key] ?? []), r] }));
      openCell(r, 'gross', true);
    };
    if (active) open(active.key);
    else if (blankTab) materialize((t) => open(t.key));
  };
  const blankPlate = () => { materialize(() => setSheet({ kind: 'plate' })); };

  const pickProduct = (p: FieldCatalogItem) => {
    if (!active || sheet?.kind !== 'product') return;
    playFieldSound('key');
    let row = rows.find((r) => r.key === sheet.rowKey) ?? null;
    if (!row) {
      row = blankRow();
      setLocalRows((m) => ({ ...m, [active.key]: [...(m[active.key] ?? []), row!] }));
    }
    const next = withPickedProduct(row, p);
    ackOffice(row, ['product']);
    setSheet(null);
    if (next.readingId) void commitRow(next);
    else {
      setLocalRows((m) => ({ ...m, [active.key]: [...(m[active.key] ?? []).filter((r) => r.key !== next.key), next] }));
      // 品名より先に総重量を打ってあれば、品名がそろったここで書く（大王 10-23「没有先后顺序」）
      if (rowWeights(next)) void commitRow(next);
      // 手袋版（裁定 259〔仮番〕「押せば次の段へ自動」・10-23「選んだだけでは開かない」を改める）: 総重量がまだなら、そのまま総重量の鍵盤を開く。
      // 外を押せば品名だけ選んだ行に戻る（行は消さない）。書いてあった行の品名を替えた時・重量を先に打ってあった時（上の 2 つの枝）は開かない
      else openCell(next, 'gross');
    }
  };

  const removeRow = async () => {
    if (!active || sheet?.kind !== 'product') return;
    const row = rows.find((r) => r.key === sheet.rowKey);
    setSheet(null);
    if (row) await removeThisRow(row);
  };
  /** 内場（PC）が作った行は外場で行ごと消さない: 黒い通知で言う（浮き層・他を動かさない・裁定 111）。手袋でも気付くよう警告の音 */
  const denyOfficeRow = () => { playFieldSound('warn'); setToast({ kind: 'officeRow' }); };
  /** 行を消す（品目の層の「この行を消す」と行末の ✕ の両方）。内場の行はここで止める（どの入口から来ても消さない） */
  const removeThisRow = async (row: FieldRow) => {
    if (!active) return;
    if (isOfficeRow(row)) { denyOfficeRow(); return; }
    const tabKey = active.key;
    const text = undoText(copy.undoRemoved, row);
    if (!row.readingId) {
      setLocalRows((m) => ({ ...m, [active.key]: (m[active.key] ?? []).filter((r) => r.key !== row.key) }));
      // 何も入っていない空の行は戻す物が無い
      if (hasProduct(row) || rowNeedsProduct(row)) offerUndo(text, () => restoreRows(tabKey, [row]));
      return;
    }
    const saved = await write(() => port.removeRow(active, row), copy.discardFailed);
    if (saved) { replaceTab(saved); offerUndo(text, () => restoreRows(tabKey, [row])); }
  };
  /** 「明細をクリア」（⋯ の中）: 直せる行を全部消す。車番・車両詳細・来場は残す。確認は出さず「元に戻す」（第二版 第 3 条） */
  const clearItems = async () => {
    setMenu(null);
    if (!active) return;
    const tab = active;
    let cur = tab; // 1 行ずつ消した後の来場を次へ渡す（古い来場で消すと前の削除を巻き戻す口がある）
    const gone: FieldRow[] = [];
    // 内場の行は残る（clearTargets が除く）。残した事は黙らずに言う
    if (rows.some((r) => rowEditable(tab, r) && isOfficeRow(r))) denyOfficeRow();
    for (const r of clearTargets(rows, (x) => rowEditable(tab, x))) {
      if (!r.readingId) {
        setLocalRows((m) => ({ ...m, [tab.key]: (m[tab.key] ?? []).filter((x) => x.key !== r.key) }));
        gone.push(r);
        continue;
      }
      const t = await write(() => port.removeRow(cur, r), copy.discardFailed);
      if (!t) break; // 書けなかった行から先は残す（消えた分だけ戻せる）
      replaceTab(t);
      cur = t;
      gone.push(r);
    }
    if (!gone.length) return;
    const n = gone.filter((r) => !isGomiRow(r)).length || gone.length;
    offerUndo(fieldText(copy.undoCleared, { n }), () => restoreRows(tab.key, gone));
  };
  /** 重量の格の左端の ×: 総重量だけを空にする。書いてある行は読取を外し、品名だけの行に戻す（第二版 第 5 条） */
  const clearGross = async (row: FieldRow) => {
    if (!active || focus) return;
    const tabKey = active.key;
    const text = undoText(copy.undoGross, row);
    // 秤から入れた総重量を消した —— 読み値を返す（同じ読み値を取り直せる・裁定 215 ⑥）。
    // 🔴 書いてある行は消せてから。失敗で返すと、重量が残ったまま同じ読み値を別の行へ取れてしまう
    const grossMark = truckMarks[row.key]?.gross;
    const releaseGrossMark = () => {
      if (!grossMark) return;
      if (grossMark.kind === 'scale') giveBackTruck(grossMark.seq);
      setTruckMarks((m) => { const rest = { ...m[row.key] }; delete rest.gross; return { ...m, [row.key]: rest }; });
    };
    const putBack = (key: string) => {
      const cur = latest.current.rows.find((r) => r.key === key);
      if (!cur) return;
      const back = { ...cur, gross: row.gross };
      setLocalRows((m) => ({ ...m, [tabKey]: (m[tabKey] ?? []).map((r) => (r.key === key ? back : r)) }));
      if (hasProduct(back) && rowWeights(back)) return commitRowRef.current(back);
    };
    const retakeAndPutBack = async (key: string) => {
      if (grossMark?.kind === 'scale') {
        const step = await retakeForUndo(grossMark.seq, active?.workId, goodsRows.indexOf(row), 'gross', key);
        if (step === 'stop') return;
        if (step === 'mark') setTruckMarks((m) => ({ ...m, [key]: { ...m[key], gross: grossMark } }));
      }
      return putBack(key);
    };
    if (!row.readingId) {
      releaseGrossMark();
      setLocalRows((m) => ({ ...m, [tabKey]: (m[tabKey] ?? []).map((r) => (r.key === row.key ? withGrossCleared(r) : r)) }));
      offerUndo(text, () => retakeAndPutBack(row.key));
      return;
    }
    const left = await unsaveRow(row, releaseGrossMark);
    if (left) offerUndo(text, () => retakeAndPutBack(left.key));
  };
  /**
   * 秤で入れた皮重を消す（紙のメモ版で行の皮重の × は無くなり、鍵盤の「引く」→皮重→クリア→決定がここへ来る）。
   * 読み値を返し、「元に戻す」は読み値を取り直してから値を戻す（同じ読み値を 2 行へ入れない・取り直せなければ値だけ）。
   * 消せたかを返す —— 書いてある行で保存に失敗したら false（「決定して送信」は旧い皮重のまま送らない・Codex #1609 P1）
   */
  const clearTare = async (row: FieldRow): Promise<boolean> => {
    if (!active) return false;
    const tabKey = active.key;
    const mark = truckMarks[row.key]?.tare;
    const release = () => {
      if (mark?.kind === 'scale') giveBackTruck(mark.seq);
      setTruckMarks((m) => { const rest = { ...m[row.key] }; delete rest.tare; return { ...m, [row.key]: rest }; });
    };
    const text = fieldText(copy.truckCleared, { w: fieldTruckLabel({ rowKey: row.key, row: goodsRows.indexOf(row), col: 2, field: 'tare' }, copy) });
    const setLocal = (tare: string) => setLocalRows((m) => ({ ...m, [tabKey]: (m[tabKey] ?? []).map((r) => (r.key === row.key ? { ...r, tare } : r)) }));
    const restore = () => {
      const cur = latest.current.rows.find((r) => r.key === row.key);
      if (!cur) return;
      if (!cur.readingId) setLocal(row.tare);
      if (hasProduct(cur) && rowWeights({ ...cur, tare: row.tare })) return commitRowRef.current({ ...cur, tare: row.tare });
    };
    const retakeAndRestore = async () => {
      if (mark?.kind === 'scale') {
        const step = await retakeForUndo(mark.seq, active?.workId, goodsRows.indexOf(row), 'tare', row.key);
        if (step === 'stop') return;
        if (step === 'mark') {
          setTruckMarks((m) => ({ ...m, [row.key]: { ...m[row.key], tare: mark } }));
          const saved = !!latest.current.rows.find((r) => r.key === row.key)?.readingId;
          // 書いてある行は書けなければ皮重 0 のまま —— 印と読み値を残すと札が押せなくなる（画面にだけある行は値が戻るので残す）
          if ((await restore()) !== true && saved) release();
          return;
        }
      }
      return restore();
    };
    if (!row.readingId) {
      release();
      setLocal('0');
      offerUndo(text, retakeAndRestore);
      return true;
    }
    const ok = await commitRow({ ...row, tare: '0' });
    if (ok) { release(); offerUndo(text, retakeAndRestore); }
    return ok;
  };
  /** 書いてある行の読取を外し、総重量の無い「画面にだけある行」に戻す（同じ場所に残す）。消せなければ null で、何も変えない */
  const unsaveRow = async (row: FieldRow, onRemoved: () => void): Promise<FieldRow | null> => {
    if (!active) return null;
    const tabKey = active.key;
    const saved = await write(() => port.removeRow(active, row), copy.writeFailed);
    if (!saved) return null;
    onRemoved();
    replaceTab(saved);
    const left = withGrossCleared(revivedRow(row, `local:${++localSeq}`));
    const now = latest.current.rows;
    const below = now[now.findIndex((r) => r.key === row.key) + 1];
    if (below) anchors.current[left.key] = below.key;
    setLocalRows((m) => ({ ...m, [tabKey]: [...(m[tabKey] ?? []), left] }));
    return left;
  };

  /** next: 'plate'＝車両詳細を開く／'none'＝明細へ（候補の「あとで」）／値＝候補で選んだ車両詳細を書く */
  const createWork = async (no: string, next: 'plate' | 'none' | FieldPlateValue = 'plate', flow = false) => {
    setSheet(null);
    const t = await write(() => port.createWork(no), copy.writeFailed);
    if (!t) return;
    setTabs((ts) => (ts.some((x) => x.key === t.key) ? ts : [...ts, t]));
    setActiveKey(t.key);
    newCarFlow.current = flow ? t.key : null;
    if (next === 'plate') { setSheet({ kind: 'plate', fix: flow && no !== '' }); return; }
    if (next !== 'none') {
      const t2 = await write(() => port.amendPlate(t, next), copy.writeFailed);
      if (t2) replaceTab(t2);
    }
    afterVehicle(t.key);
  };
  /**
   * 手袋版（裁定 259〔仮番〕「押せば次の段へ自動」）: 新しい車の車番・車両詳細が済んだら、第 1 行の品名を開く。
   * 「＋ 新しい車」から来た来場だけ（tabKey が合う時）・まだ行が無い時だけ・一度だけ。行があれば何もしない（打っている物を邪魔しない）
   */
  const newCarFlow = useRef<string | null>(null);
  const [autoProduct, setAutoProduct] = useState<string | null>(null);
  const afterVehicle = (tabKey: string | undefined) => {
    if (!tabKey || newCarFlow.current !== tabKey) return;
    newCarFlow.current = null;
    if (mounted.current) setAutoProduct(tabKey);
  };
  // 開くのは描画が追いついてから（来場を作った直後は active も行もまだ前の姿）。別の来場へ移った・層が開いている・行がある、なら開かない
  useEffect(() => {
    if (!autoProduct) return;
    setAutoProduct(null);
    if (active?.key !== autoProduct || sheet || focus || rows.length) return;
    addRowTo(autoProduct);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 合図（autoProduct）が立った時だけ
  }, [autoProduct]);
  /** ⋯「同じ車でもう 1 枚」: 車番・車両詳細をそのまま、明細は空の来場をもう 1 つ（大王 11-01 ⑦・PC の複製タブ Ctrl+D の外場版） */
  const sameCarAgain = async () => {
    setMenu(null);
    if (!active) return;
    const p = active.plate;
    await createWork(active.vehicleNo, p.region || p.plateClass || p.kana ? p : 'none');
  };
  /** 車番候補の問い合わせ（後から「決定」が来たら前のは取り消す）・同じ車番の失敗は一言だけ */
  const candAbort = useRef<AbortController | null>(null);
  const candFailed = useRef<Set<string>>(new Set());
  const stopCands = () => { candAbort.current?.abort(); candAbort.current = null; };
  /** 決めた車番を書く。new＝新しい車（createWork）／amend＝「車番はあとで」の来場へ後から入れた車番（10-26 裁定 140） */
  const applyNumber = async (no: string, target: PlateCandTarget, next: 'plate' | 'none' | FieldPlateValue) => {
    if (target === 'new') { await createWork(no, next, true); return; }
    setSheet(null);
    if (!active) return;
    const was = active.vehicleNo;
    const wasPlate = active.plate;
    // 車番の ×（大王 11-01 ①）で同じ番号を決めたら何も書かない
    if (was !== '' && was === no && typeof next !== 'object') { afterVehicle(active.key); return; }
    const t = await write(() => port.amendPlate(active, typeof next === 'object' ? next : active.plate, no), plateWriteFailText);
    if (!t) { afterVehicle(active.key); return; }
    replaceTab(t);
    if (was !== '' && was !== no) {
      // 入っていた車番を直した時だけ「元に戻す」（車番はあとで→入れた時は出さない）。戻すのは今のタブで
      const key = t.key;
      offerUndo(fieldText(copy.undoPlateNo, { from: was, to: no }), async () => {
        const cur = tabsRef.current.find((x) => x.key === key);
        if (!cur) throw new Error('tab gone');
        // 候補の車両詳細も一緒に入れた時はそれも前の車へ戻す。車番だけ直した時は車両詳細に触らない（その後で直した分を消さない）
        replaceTab(await whileMounted(port.amendPlate(cur, typeof next === 'object' ? wasPlate : cur.plate, was)));
      });
    }
    if (next === 'plate') setSheet({ kind: 'plate' }); else afterVehicle(t.key);
  };
  /** 車番の「決定」: 候補があれば枡、無ければ／読めなければ今までどおり（D 草稿 TgFsvkK2GsAzGiNu3hQWVG）。空・0 は聞かない */
  const decideNumber = async (no: string, target: PlateCandTarget) => {
    stopCands();
    const fallback = target === 'new' ? 'plate' : 'none';
    const ask = port.plateCandidates?.bind(port);
    if (!ask || !shouldAskPlateCandidates(no, onlineRef.current)) { await applyNumber(no, target, fallback); return; }
    const ac = new AbortController();
    candAbort.current = ac;
    const timer = window.setTimeout(() => ac.abort(), PLATE_CAND_TIMEOUT_MS);
    const res = await whileMounted(ask(no, { signal: ac.signal }).catch(() => ({ ok: false as const })));
    window.clearTimeout(timer);
    const out = plateCandidateOutcome(no, res, candAbort.current !== ac);
    if (out.kind === 'ignore') return;
    candAbort.current = null;
    if (out.kind === 'show') { setSheet({ kind: 'cands', no, tiles: out.tiles, target }); return; }
    if (out.kind === 'plateFail' && !candFailed.current.has(no)) {
      candFailed.current.add(no);
      setToast({ kind: 'candFail' });
    }
    await applyNumber(no, target, fallback);
  };

  /** 車番・車両詳細を直せなかった訳（総司令 11-01 条件 3）：印刷で終わった来場は「印刷済み」と言う（コードだけ見せない） */
  const plateWriteFailText = (e: unknown) => {
    const code = (e as { code?: unknown } | null)?.code;
    return code === 'FIELD_WORK_NOT_EDITABLE' ? copy.plateLockedPrinted : code === 'FIELD_PLATE_CHANGED_ELSEWHERE' ? copy.plateChangedElsewhere : copy.writeFailed;
  };
  const amendPlate = async (p: FieldPlateValue) => {
    setSheet(null);
    if (!active) return;
    const t = await write(() => port.amendPlate(active, p), plateWriteFailText);
    if (t) replaceTab(t);
    afterVehicle(active.key);
  };

  /** 車両詳細の ×（大王 11-01 ②）：確認なしで三つとも消し、「元に戻す」で前の値を書き直す。
   *  戻すときは今のタブ（tabsRef）を使う —— 作った時の active は消した後の版より古い。
   *  tabsRef は描画の確定と同時に（layout effect で）入れる：useEffect だと「元に戻す」の条が見えてから
   *  後始末が走るまでの間に押されると直す前の来場で戻してしまう（#1266 間歇赤・A 11-02） */
  const tabsRef = useRef(tabs);
  useLayoutEffect(() => { tabsRef.current = tabs; });
  const clearPlateDetail = async () => {
    if (!active) return;
    const key = active.key;
    const prev = active.plate;
    const t = await write(() => port.amendPlate(active, EMPTY_PLATE), plateWriteFailText);
    if (!t) return;
    replaceTab(t);
    offerUndo(fieldText(copy.undoPlateDetail, { plate: [prev.region, prev.plateClass, prev.kana].filter(Boolean).join(' ') }), async () => {
      const cur = tabsRef.current.find((x) => x.key === key);
      if (!cur) throw new Error('tab gone');
      replaceTab(await whileMounted(port.amendPlate(cur, prev)));
    });
  };

  // よく使う備考（PC の▼と同じ一覧）。開く前に読んでおき、閉じるたびに読み直す（PC で直した句が次に開いた時に出る）
  const [commonRemarks, setCommonRemarks] = useState<readonly string[]>([]);
  const remarkOpen = sheet?.kind === 'remark';
  useEffect(() => {
    if (remarkOpen) return;
    let live = true;
    void readCommonRemarks(port).then((r) => { if (live) setCommonRemarks(r); });
    return () => { live = false; };
  }, [port, remarkOpen]);
  const remarkInFlight = useRef<{ key: string; value: string } | null>(null);
  const saveRemark = async (v: string) => {
    if (sheet?.kind === 'remark') setSheet(null);
    if (!active) return;
    // 送り中の字があれば、変わったかどうかはそれと比べる（active.remark はまだ古く、打ちかけの後に面板で空へ戻すと「変更なし」で落ちて打ちかけが残った）
    const pending = remarkInFlight.current;
    // 届いていない字（送信の失敗後も読み直しで remark に出る）は、同じ字でも送り直す
    if (pending?.key === active.key ? v === pending.value : v === active.remark && !active.remarkUnsent) return;
    const mine = { key: active.key, value: v };
    remarkInFlight.current = mine;
    const t = await write(() => port.saveRemark(active, v), copy.writeFailed);
    if (remarkInFlight.current === mine) remarkInFlight.current = null;
    if (t) replaceTab(t);
  };
  const liveRemark = viewTab?.remark ?? '';
  // ✎ 備考（⋯ の中）: 送り中の字があればその字で開く（保存が返る前でも古い字を見せない・キャンセルで古い字へ戻さない）
  const openRemarkSheet = () => {
    const pending = remarkInFlight.current;
    setSheet({ kind: 'remark', remarks: commonRemarks, value: pending && pending.key === viewTab?.key ? pending.value : liveRemark });
  };

  const send = async () => {
    if (!viewTab) return;
    // 予約を残すと、送った後に安定した読み値（次の車かもしれない）が送った来場へ書かれる
    setReserve(null);
    if (!online) {
      const ts = await run(() => port.recheck(), copy.sendFailed);
      if (ts) setTabs(ts);
      return;
    }
    // 品名の無い行は後端へ書けていない。黙って抜いて送らず、品名を選ぶよう言う（出口＝品名を選ぶ／行を外す）
    if (viewTab.rows.some(rowNeedsProduct)) { setError(copy.needProduct); return; }
    // 画面にだけある行（書けなかった・書いている最中）は先に書き直す。一行でも残れば送らない（送れたと見せない・8606 2026-10-25）
    for (const r of viewTab.rows.filter(rowUnsaved)) {
      if (!(await commitRow(r))) { setError(copy.unsavedRows); return; }
    }
    // 届いていない備考は先に 1 回だけ送り直す（内場に古い字が渡り、画面の字と食い違うのを防ぐ）。失敗しても送信は止めない（2.0 11-06）
    if (active?.remarkUnsent) {
      const saved = await write(() => port.saveRemark(active, active.remark), copy.writeFailed);
      if (saved) replaceTab(saved);
    }
    sendSeq.current += 1;
    const t = await write(() => port.send(viewTab), copy.sendFailed); // 備考の送り直しが失敗しても、ここは通る
    if (t) { replaceTab(t); playFieldSound('save'); }
  };

  // つながったら（開いた時も）書けていない行を書き直す。切れていた間に残した行・端末に覚えていた行が黙って画面にだけ残らない（A 10-25）。
  // 書けなければ赤のまま（送信はまた書き直し、残れば送らない）
  const resaving = useRef(false);
  useEffect(() => {
    if (!online || !active || resaving.current) return;
    const pend = (localRows[active.key] ?? []).filter((r) => rowUnsaved(r) && failedKeys.has(r.key));
    if (!pend.length) return;
    resaving.current = true;
    void (async () => {
      try { for (const r of pend) await commitRow(r); } finally { resaving.current = false; }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- つながった時・来場を開いた時だけ（行が変わるたびには書かない）
  }, [online, active?.key]);

  // 後端が「もう送った・内場にタブがある」で断った削除。押し直しても通らないので、内場へ連絡する案内に替える
  // 伝票になっていない来場は送信済み・戻り後でも消せる（大王 10-23）。後端が断るのは「伝票に結び付いた」「もう閉じた」だけ
  const DISCARD_REFUSED = ['FIELD_WORK_HAS_ASSOCIATIONS', 'FIELD_WORK_NOT_EDITABLE'];
  /** 削除する。確認框から（ask あり）でも、「次から確認しない」の端末で直接でも同じ道 */
  const discardWork = async (tab: FieldTab, ask: { skipNext: boolean } | null) => {
    if (!onlineRef.current) return;
    if (ask) setDiscardAsk({ tab, busy: true, error: null, skipNext: ask.skipNext });
    setInflight((n) => n + 1);
    try {
      await whileMounted(port.discard(tab));
      setDiscardAsk(null);
      if (ask?.skipNext) setSkipConfirm(true);
      setTabs((ts) => ts.filter((t) => t.key !== tab.key));
      setLocalRows((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== tab.key)));
      setToast({ kind: 'deleted', n: tab.vehicleNo });
    } catch (e) {
      const code = e instanceof FieldPortError ? e.code : '';
      const text = DISCARD_REFUSED.includes(code) ? copy.discardSent : copy.discardFailed;
      if (ask) setDiscardAsk({ tab, busy: false, error: text, skipNext: ask.skipNext });
      else setError(text);
    } finally {
      setInflight((n) => n - 1);
    }
  };
  const askDiscard = () => {
    if (!viewTab) return;
    if (skipConfirm) void discardWork(viewTab, null);
    else setDiscardAsk({ tab: viewTab, busy: false, error: null, skipNext: false });
  };
  const canDiscard = !!viewTab && (viewTab.status === 'input' || viewTab.status === 'sent' || viewTab.status === 'back') && !!viewTab.workId && !creating;

  const cls = ['fm-app', lang === 'vi' ? 'vi' : '', vp.compact ? 'cmp' : '', vp.short ? 'sht' : '', vp.narrow ? 'nar' : '', vp.tight ? 'tight' : '', focus ? 'kpo' : '', !online ? 'offl' : ''].filter(Boolean).join(' ');
  const plusLabel = gloveNewCarLabel(tabs.length, copy);
  const tabChip = (t: FieldTab) => {
    const waitChip = truckOn ? fieldTruckChipText(t, t.key === active?.key ? rows : [...t.rows, ...(localRows[t.key] ?? [])], truckMarks, copy.stWaitTare) : null;
    return waitChip ? { text: waitChip, tone: 'orange' as const } : tabChipView(withBackReviewed(t, reviewed), nowMs, copy);
  };
  // 車卡の枠割り（3 枠・溢れは「ほか N 台」・選んでいる車は必ず見える枠）。空白の札・作成中の札も 1 台として数える
  const strip = stripSlots(
    [...tabs.map((t) => t.key), ...(blankTab ? [STRIP_BLANK] : []), ...(creating ? [STRIP_CREATING] : [])],
    creating ? STRIP_CREATING : activeKey,
  );
  // 畳む車が無くなったら「ほか」の一覧も閉じたことにする（残すと、次にまた 4 台になった瞬間に一覧が勝手に開く・A #1659 意見②）
  if (moreOpen && strip.hidden.length === 0) setMoreOpen(false);
  const hiddenFromOffice = strip.hidden.filter((k) => tabs.find((t) => t.key === k)?.fromOffice).length;
  const btn = viewTab ? sendButtonOf(viewTab, online) : { kind: 'send' as const, enabled: false };
  const line = viewTab
    ? statusLineOf(viewTab, online, copy)
    : online ? { text: copy.hintPlate, tone: 'plain' as const } : { text: copy.lineOffline, tone: 'off' as const };
  // 状態は色の札（灰＝入力待ち・緑＝送った・橙＝戻された・赤＝送れない）。切れたら札は短く、長い説明は上の赤い帯へ（D 草稿 (5)）
  // 送れる＝青い字（外場改動清单 第 6 条。文は「全部入りました 送信できます」＝裁定 259〔仮番〕⑥ で合計を言わない）
  const lineCls = { plain: 'i', ok: 'g', warn: 'o', lock: 'i', off: 'r', back: 'r', ready: 'b' }[line.tone];
  // 差し戻しで、まだ直していない: 下の帯は「削除する」「修正する」の同じ幅 2 つ（D 草稿 v5）。直したら「もう一度送信」へ
  const backFix = !!viewTab && viewTab.status === 'back' && !viewTab.dirtySinceSend && online && !creating;
  // 通信が切れたら外場は手を止める（離線で溜めて後から送り直さない）。その車は内場が全部やる（大王 10-19「断网了，外场就放弃了…直接让内场负责全单」）
  const locked = !viewTab || viewTab.status === 'lock' || !online;

  const plateText = (p: FieldPlateValue) => {
    const ja = [p.region, p.plateClass, p.kana].filter(Boolean).join(' ');
    if (lang === 'ja' || !p.region) return <span>{ja}</span>;
    const other = [regionLabel(lang, p.region), p.plateClass, p.kana && plateKanaText(lang, p.kana)].filter(Boolean).join(' ');
    return <span className="fm-plate2"><span>{other}</span><span className="fm-jp">{ja}</span></span>;
  };

  // 重量の欄は画面鍵盤で打つ（系統の鍵盤を出さない・D 草稿 (1)）。欄は読むだけの input（readOnly＋inputMode none）
  const isFocus = (row: FieldRow, field: WeightField) => focus?.rowKey === row.key && focus.field === field;
  /** 打っていた欄の空を 0 へ（総重量以外）。行は変えずに値だけ整える */
  const settleFocused = (): FieldRow | null => {
    if (!focus) return null;
    const row = rows.find((r) => r.key === focus.rowKey);
    if (!row) return null;
    const v = padCommitValue(focus.field, row[focus.field]);
    return v === row[focus.field] ? row : { ...row, [focus.field]: v };
  };
  /** 開いた時の行（取消で戻す）。readingId の行は editing に、足したばかりの行は localRows に打ちかけが載る */
  /** 書けて行のキーが変わった: 旧いキー → 新しいキー（描き直す前の画面を押された時の付け替えに使う） */
  const movedKeys = useRef<Record<string, string>>({});
  const padOrig = useRef<{ row: FieldRow; editing: FieldRow | undefined; base: FieldRow | undefined; created: boolean; tabKey: string; n: number } | null>(null);
  // 品名待ちの行を端末に覚える。鍵盤を開いている行は開く前の形で（足したばかりなら覚えない）—— 打ちかけの字は「決定」まで値ではない
  useEffect(() => {
    if (!drafts) return;
    const o = focus ? padOrig.current : null;
    const open = o && !o.row.readingId ? o : null;
    const view = open
      ? Object.fromEntries(Object.entries(localRows).map(([k, rs]) => [k, open.created
        ? rs.filter((r) => r.key !== open.row.key)
        : rs.map((r) => (r.key === open.row.key ? open.row : r))]))
      : localRows;
    drafts.save(view, Date.now());
  }, [drafts, localRows, focus]);
  /** 「↓」で表示へ入れた取り入れ。「決定」で書けば用済み、書かずに消えたら後端へ「捨てた」と返す（記録は「未反映」・同じ読数を取り直せる） */
  // field＝取り入れた欄。欄ごとに鍵盤が別なので、皮重へ入れた後にダスト・重量引を打っても、皮重の取り入れは「決定」で書かれる —— 捨てるのは同じ欄を打ち直した時だけ（#1225 査読）
  // 鍵盤の中で欄を替えられる（総重量⇄引く）ので、取り入れは欄ごとに 1 つずつ持つ
  const padTaken = useRef<Array<{ source: ScaleSource; seq: number; field: WeightField }>>([]);
  /** field を渡せば、その欄の取り入れだけを捨てる（他の欄の取り入れは残す）。渡さなければ全部（取消・来場が消えた） */
  const dropTaken = (field?: WeightField) => {
    const drop = padTaken.current.filter((t) => !field || t.field === field);
    if (!drop.length) return;
    padTaken.current = padTaken.current.filter((t) => !drop.includes(t));
    for (const t of drop) port.scale?.discard?.(t.source, t.seq).catch(() => {});
  };
  /** 「決定」: 打った値を書いて閉じる（一格一事 —— 欄ごとに 1 回）。書き終わり（書かない枝はすぐ）を返す —— 「決定して送信」が待つ */
  /** 書けたか（書く物が無ければ true）。「決定して送信」は false なら送らない（書けなかった重さを旧い値のまま送ってしまう・Codex #1566 P1） */
  const closePad = (): Promise<boolean> => {
    const row = settleFocused();
    const orig = padOrig.current?.row ?? null;
    const takes = padTaken.current;
    const copied = padCopied.current;
    if (row && orig && !takes.length && !copied && padClearsScaleTare(orig, row)) {
      // 秤で入れた皮重だけを鍵盤で消した —— 取消で開く前に戻してから、皮重を消す道へ（読み値を返す・元に戻すで取り直す）
      // ここも「決定」: 内場が変えた重さの札を外す（#1646 Codex P2）
      ackOffice(orig, ['gross', 'tare', 'dust', 'deduction']);
      cancelPad();
      return clearTare(orig);
    }
    padOrig.current = null;
    padTaken.current = [];
    padCopied.current = false;
    setReserve(null);
    setFocus(null);
    if (row && (takes.length || copied || truckMarks[row.key])) {
      // 欄ごとの取り入れを順に当てる（1 つも無ければ印の始末だけ）
      let marks = truckMarks[row.key];
      for (const taken of takes.length ? takes : [null]) {
        const r = fieldMarksOnClose(marks, row, taken, copied);
        marks = r.marks;
        for (const seq of r.discardSeqs) giveBackTruck(seq);
      }
      setTruckMarks((m) => ({ ...m, [row.key]: marks ?? {} }));
    }
    const wid = active?.status === 'back' ? active.workId : null;
    if (wid) setReviewed((prev) => (prev.has(wid) ? prev : new Set(prev).add(wid)));
    if (!row || !active) return Promise.resolve(true);
    ackOffice(row, ['gross', 'tare', 'dust', 'deduction']);
    if (!row.readingId && isGomiRow(row) && !rowWeights(row)) {
      // 総重量を打たずに閉じたゴミの行は残さない（空の行と同じ）
      setLocalRows((m) => ({ ...m, [active.key]: (m[active.key] ?? []).filter((r) => r.key !== row.key) }));
      return Promise.resolve(true);
    }
    if (!row.readingId && !hasProduct(row)) {
      // 品名がまだの行は端末に持つだけ（品名を選んだ時に書く）。何も打たずに閉じた空の行は残さない
      setLocalRows((m) => ({
        ...m,
        [active.key]: rowNeedsProduct(row)
          ? (m[active.key] ?? []).map((r) => (r.key === row.key ? row : r))
          : (m[active.key] ?? []).filter((r) => r.key !== row.key),
      }));
      if (rowNeedsProduct(row)) playFieldSound('save'); // 端末に持った（品名を選べば書く）
      return Promise.resolve(true);
    }
    // 書いてあった行の重量を直した —— 直す前の値へ戻せる（第二版 第 4 条）
    const changed = !!orig?.readingId && weightsChanged(orig, row) && !!rowWeights(row) && !gomiBlocked(row);
    const text = changed ? undoText(copy.undoWeight, row) : '';
    return commitRow(row).then((ok) => {
      if (ok) playFieldSound('save');
      if (!ok || !changed || !orig) return ok;
      offerUndo(text, () => {
        const now = latest.current.rows;
        const cur = now.find((r) => r.key === row.key) ?? now.find((r) => !!r.lineId && r.lineId === row.lineId);
        if (cur) return commitRowRef.current(withWeightsOf(cur, orig));
      });
      return true;
    });
  };
  /** 鍵盤で変えたのが「秤で入れた皮重を空（0）にした」ことだけか（他の重さは開いた時のまま） */
  const padClearsScaleTare = (orig: FieldRow, row: FieldRow) =>
    fieldTareClearable(orig, truckMarks, true, false) && !Number(row.tare)
    && (['gross', 'dustRate', 'deduction'] as const).every((f) => Number(row[f] || 0) === Number(orig[f] || 0));
  /** 鍵盤の外を押した: 取消。打った字を捨てて開く前に戻し、何も書かない（大王 10-23「啥事都没发生」） */
  const cancelPad = () => {
    const o = padOrig.current;
    padOrig.current = null;
    padCopied.current = false;
    setReserve(null);
    dropTaken();
    setFocus(null);
    if (!o || !active) return;
    if (o.created) {
      // 空行の重量欄を押して足した行：外を押したら行ごと無かったことにする
      setLocalRows((m) => ({ ...m, [active.key]: (m[active.key] ?? []).filter((r) => r.key !== o.row.key) }));
    } else if (o.row.readingId) {
      if (o.editing) editing.current[o.row.key] = o.editing; else delete editing.current[o.row.key];
      if (o.base) editBase.current[o.row.key] = o.base; else delete editBase.current[o.row.key];
      bumpEdit();
    } else {
      setLocalRows((m) => ({ ...m, [active.key]: (m[active.key] ?? []).map((r) => (r.key === o.row.key ? o.row : r)) }));
    }
  };
  // 全画面の鍵盤の「決定→次の品目」「決定して送信」（裁定 259〔仮番〕③⑧）: 「決定」と同じ道で書いてから次へ。
  // 次の段は描き直した後に始める（書いた直後の画面はまだ前の姿 —— 書いた行のキーが変わる前の行・前の送信可否を読まない）
  const [afterPad, setAfterPad] = useState<{ kind: 'next' | 'send'; tabKey: string } | null>(null);
  const decideNext = () => {
    const tabKey = active?.key;
    void closePad();
    if (tabKey) setAfterPad({ kind: 'next', tabKey });
  };
  const decideSend = () => {
    const tabKey = active?.key;
    void closePad().then((ok) => { if (ok && mounted.current && tabKey) setAfterPad({ kind: 'send', tabKey }); });
  };
  useEffect(() => {
    if (!afterPad) return;
    setAfterPad(null);
    // 別の来場へ移った・別の層が開いた（書けずに赤い帯が出た等は send 自身が止める）なら何もしない
    if (active?.key !== afterPad.tabKey || sheet || focus) return;
    if (afterPad.kind === 'next') addRowTo(afterPad.tabKey);
    else void send();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 合図（afterPad）が立った時だけ
  }, [afterPad]);
  /** 外を押して閉じた、その同じ押下の click／focus を効かせない（閉じるだけ・大王 10-23）。次の押下で解く */
  const swallow = useRef(false);
  const openCell = (row: FieldRow, field: WeightField, created = false) => {
    if (focus || swallow.current) return;
    padOrig.current = { row, editing: editing.current[row.key], base: editBase.current[row.key], created, tabKey: active?.key ?? '', n: rows.filter((r) => !isGomiRow(r)).findIndex((r) => r.key === row.key) + 1 };
    padTaken.current = [];
    padCopied.current = false;
    setReserve(null);
    setPadCopy(truckOn ? fieldCopyUpValue(rows, truckMarks, row, field) : null);
    setFocus({ rowKey: row.key, field });
    setFresh(true);
    // 秤の「↓」の数はこの時に決める（開いている間は増減しない・裁定 111）。開関 OFF なら空＝今までどおり
    setPadSlots(fieldTakeSlots(field, scaleBoth));
    setScaleNote(null);
    if (field === 'dustRate') {
      const kg = isKgDustRate(row.dustRate);
      setDustMode(kg ? 'kg' : 'pct');
      setKgBuf(kg ? dustKgText(dustBase(row.gross, row.tare), row.dustRate) : '');
    }
  };
  /**
   * 全画面の鍵盤の頭の「総重量｜引く」と、引くの中の 皮重・ダスト・重量引（裁定〔仮番〕① 11-12「挪进键盘」）: 同じ行のまま打つ欄を替える。
   * 打っていた欄は空を 0 へ整えて表示へ置くだけ（書くのは「決定」・取消は開いた時の行へ全部戻す）。取り入れは欄ごとに残る
   */
  const switchPadField = (field: WeightField) => {
    if (!focus || field === focus.field) return;
    const cur = rows.find((r) => r.key === focus.rowKey);
    const row = settleFocused();
    if (!cur || !row) return;
    if (row !== cur) updateRow(row);
    setReserve(null);
    setPadCopy(truckOn ? fieldCopyUpValue(rows, truckMarks, row, field) : null);
    setFocus({ rowKey: row.key, field });
    setFresh(true);
    setPadSlots(fieldTakeSlots(field, scaleBoth));
    setScaleNote(null);
    if (field === 'dustRate') {
      const kg = isKgDustRate(row.dustRate);
      setDustMode(kg ? 'kg' : 'pct');
      setKgBuf(kg ? dustKgText(dustBase(row.gross, row.tare), row.dustRate) : '');
    }
  };
  /** 空行の重量欄を押した：品名を待たずに行を足し、その欄から打つ（大王 10-23「哪个重量都可以先点」） */
  const openBlankCell = (field: WeightField) => {
    if (focus || swallow.current) return;
    const open = (key: string) => {
      const r = blankRow();
      setLocalRows((m) => ({ ...m, [key]: [...(m[key] ?? []), r] }));
      openCell(r, field, true);
    };
    if (active) open(active.key);
    else if (blankTab) materialize((t) => open(t.key));
  };
  /** 差し戻しの「修正する」: 直せる最初の行の総重量を開く。行が無ければ行を足す */
  const startFix = () => {
    if (!viewTab) return;
    const row = rows.find((r) => rowEditable(viewTab, r));
    if (row) openCell(row, 'gross'); else addRow();
  };
  const pressKey = (k: string) => {
    if (!focus) return;
    playFieldSound('key');
    const row = rows.find((r) => r.key === focus.rowKey);
    if (!row) return;
    // 取り入れた数の上に打った —— 欄に入るのは打った数。取り入れは捨てたと返す（打った欄の取り入れだけ）
    dropTaken(focus.field);
    padCopied.current = false;
    setReserve(null); // 打った数を秤で上書きしない
    if (focus.field === 'dustRate' && dustMode === 'kg') {
      const base = dustBase(row.gross, row.tare);
      if (!(base > 0)) return;
      const kg = pressWeightKey(kgBuf, k, fresh);
      setKgBuf(kg);
      updateRow({ ...row, dustRate: dustRateFromKg(base, kg) });
    } else {
      updateRow({ ...row, [focus.field]: pressWeightKey(padStartValue(row[focus.field]), k, fresh) });
    }
    setFresh(false);
  };
  /** 小秤の「↓」: 後端が取り入れを認めた数を表示へ入れるだけ（書くのは「決定」・外を押せば取消で戻る）。次の数字は置き換え。大秤は takeTruckIntoPad */
  const takeScale = async (source: ScaleSource) => {
    if (source === 'truck') { await takeTruckIntoPad(); return; }
    const at = focus;
    const row = at ? rows.find((r) => r.key === at.rowKey) : null;
    const view = scaleReadingView(scaleBoth?.[source]);
    if (!at || !row || !port.scale || view.kind !== 'ready' || (at.field !== 'gross' && at.field !== 'tare')) return;
    try {
      const res = await whileMounted(port.scale.take(source, view.seq, {
        targetRef: viewTab?.workId ?? null, targetSlipId: null, targetRow: rows.indexOf(row), targetField: at.field,
      }));
      const now = latest.current;
      const cur = now.rows.find((r) => r.key === at.rowKey);
      // 返事を待つ間に鍵盤を閉じた・別の欄へ移った・行が消えた —— 入れない。
      // 認められた値なら後端はもう「取り入れ済み」と記録した —— 捨てたと返す（記録は「未反映」・同じ読数を取り直せる・失敗しても止めない）
      if (!now.focus || now.focus.rowKey !== at.rowKey || now.focus.field !== at.field || !cur) {
        if (res.ok && res.value != null) port.scale.discard?.(source, view.seq).catch(() => {});
        return;
      }
      if (!res.ok || res.value == null) { sayScale(source); return; }
      updateRow({ ...cur, [at.field]: scaleValueText(res.value) });
      setFresh(true);
      // もう一方の秤で入れ直した —— 前の取り入れは欄から消えた
      dropTaken(at.field);
      padTaken.current = [...padTaken.current, { source, seq: view.seq, field: at.field }];
      padCopied.current = false;
    } catch {
      sayScale(source);
    }
  };
  /**
   * 大秤の読み値を格へ直接書いた後の始末（裁定 230〔仮番〕・鍵盤も「決定」も通らない）。
   * 印を付け、書く物があれば書き、15 秒の「元に戻す」を出す。書いてある行へ書けなければ読み値を返して札を赤くする（格は元の値のまま）。
   * 新しい行が書けなかった時は従来どおり赤い行で端末に残る（送信で書き直す）—— 読み値はその行にあるので返さない。
   */
  const settleTruck = (tabKey: string, before: FieldRow, next: FieldRow, created: boolean, seq: number, field: 'gross' | 'tare', copied = false) => {
    setTookSeq(seq);
    setTruckFailed(null);
    setTruckEnded(false);
    setTruckFlash({ rowKey: next.key, field });
    const label = fieldTruckLabel({ rowKey: next.key, row: goodsRows.findIndex((r) => r.key === next.key) < 0 ? goodsRows.length : goodsRows.findIndex((r) => r.key === next.key), col: field === 'gross' ? 1 : 2, field }, copy);
    const text = fieldText(copy.truckDone, { w: label, v: formatScaleKg(Number(next[field])) });
    // copied: 同じ鍵盤で総重量へ「上の皮重と同じ」を入れてから皮重を大秤で取った —— 総重量の「複」の印も付ける（決定で閉じた時と同じ）
    const { marks, discardSeqs } = fieldMarksOnClose(truckMarks[next.key], next, { source: 'truck', seq, field }, copied);
    setTruckMarks((m) => ({ ...m, [next.key]: marks }));
    for (const old of discardSeqs) giveBackTruck(old);
    const dropMark = (key: string) => setTruckMarks((m) => {
      if (!m[key]) return m;
      const rest = { ...m[key] };
      delete rest[field];
      return { ...m, [key]: rest };
    });
    const release = () => giveBackTruck(seq);
    const revert = async () => {
      // 書くと行のキーが変わることがある —— 読み値の印から今の行を引く
      const marksNow = latest.current.truckMarks;
      const key = Object.keys(marksNow).find((k) => marksNow[k]?.[field]?.kind === 'scale' && (marksNow[k][field] as { seq?: number }).seq === seq) ?? next.key;
      const cur = latest.current.rows.find((r) => r.key === key);
      if (!cur) { release(); return; }
      if (!cur.readingId) {
        const back = { ...cur, [field]: before[field] };
        setLocalRows((m) => ({
          ...m,
          [tabKey]: created && !hasProduct(cur)
            ? (m[tabKey] ?? []).filter((r) => r.key !== key)
            : (m[tabKey] ?? []).map((r) => (r.key === key ? back : r)),
        }));
        dropMark(key);
        release();
        return;
      }
      const back = { ...cur, [field]: before[field] };
      // 前は総重量が空だった行: 書く重量が無くなるので読取を外す。消せなければ読み値も印も残す（2 行へ入れない）
      if (!rowWeights(back)) {
        await unsaveRow(cur, () => { dropMark(key); release(); });
        return;
      }
      if (await commitRowRef.current(back)) { dropMark(key); release(); }
    };
    if (!next.readingId) {
      setLocalRows((m) => ({ ...m, [tabKey]: (m[tabKey] ?? []).map((r) => (r.key === next.key ? next : r)) }));
    }
    if (!hasProduct(next)) { offerUndo(text, revert, tabKey); return; }
    void commitRow(next).then((ok) => {
      if (ok) { offerUndo(text, revert, tabKey); return; }
      if (!next.readingId) return;
      setTruckMarks((m) => ({ ...m, [next.key]: truckMarks[next.key] ?? {} }));
      setTruckFlash(null);
      release();
      setTruckFailed(seq);
    });
  };
  /** 読み値を後端に認めてもらう。認められれば数と番号、断られた・切れた時は札を赤くして null（読み値は使っていない） */
  const claimTruck = async (workId: string | null | undefined, targetRow: number, field: 'gross' | 'tare') => {
    const view = scaleReadingView(scaleBoth?.truck);
    if (!port.scale || view.kind !== 'ready' || truckWriting.current) return null;
    truckWriting.current = true;
    try {
      const res = await whileMounted(port.scale.take('truck', view.seq, { targetRef: workId ?? null, targetSlipId: null, targetRow, targetField: field }));
      if (res.ok && res.value != null) return { seq: view.seq, value: res.value };
      setTruckFailed(view.seq);
    } catch {
      setTruckFailed(view.seq);
    } finally {
      truckWriting.current = false;
    }
    return null;
  };
  /** 開いている総重量・皮重の鍵盤へ大秤を書いて閉じる。打っていた字は捨てる（札を押すのは明確な操作なので読み値が勝つ）。入らなければ鍵盤も字も残す */
  const takeTruckIntoPad = async () => {
    const at = focus;
    const row = at ? rows.find((r) => r.key === at.rowKey) : null;
    if (!at || !row || !active || (at.field !== 'gross' && at.field !== 'tare')) return;
    const field = at.field;
    const got = await claimTruck(viewTab?.workId, goodsRows.indexOf(row), field);
    if (!got) return;
    const now = latest.current;
    const cur = now.rows.find((r) => r.key === at.rowKey);
    // 返事を待つ間に閉じた・別の欄へ移った・行が消えた —— 入れない（後端は取り入れ済みと記録した。捨てたと返す）
    if (!now.focus || now.focus.rowKey !== at.rowKey || now.focus.field !== field || !cur) {
      giveBackTruck(got.seq);
      return;
    }
    const o = padOrig.current;
    const copied = padCopied.current && field !== 'gross'; // 総重量へ大秤を入れたなら複写は上書きされた
    padOrig.current = null;
    padCopied.current = false;
    dropTaken(field);
    // 他の欄の取り入れは行ごと書くので用済み（小秤の取り入れは印を持たない＝決定で閉じた時と同じ。複写の印だけは渡す）
    padTaken.current = [];
    setReserve(null);
    setFocus(null);
    settleTruck(active.key, o?.row ?? row, { ...cur, [field]: scaleValueText(got.value) }, !!o?.created, got.seq, field, copied);
  };
  /** 鍵盤が閉じている時: 札に書いてある格へ直接書く。行がまだ無ければ足す（空の「新規」札なら来場も作ってから取る） */
  const takeTruckToSpot = async (spot: FieldTruckTarget, tab: Pick<FieldTab, 'key' | 'workId'> | null = active) => {
    if (!tab) {
      if (blankTab) materialize((t) => { void takeTruckToSpot(spot, t); });
      return;
    }
    const sends = sendSeq.current;
    const got = await claimTruck(tab.workId, spot.row, spot.field);
    if (!got) return;
    const now = latest.current;
    const before = spot.rowKey ? now.rows.find((r) => r.key === spot.rowKey) : null;
    // 返事を待つ間に鍵盤を開いた・タブを替えた・行が消えた —— 入れない（読み値を返す）。空の札から作った直後は activeKey がまだ追いついていないので見ない
    if (sends !== sendSeq.current || now.focus || (tab === active && now.activeKey !== tab.key) || (spot.rowKey && !before)) {
      giveBackTruck(got.seq);
      return;
    }
    const value = scaleValueText(got.value);
    if (before) {
      settleTruck(tab.key, before, { ...before, [spot.field]: value }, false, got.seq, spot.field);
      return;
    }
    const fresh0 = blankRow();
    setLocalRows((m) => ({ ...m, [tab.key]: [...(m[tab.key] ?? []), fresh0] }));
    settleTruck(tab.key, fresh0, { ...fresh0, [spot.field]: value }, true, got.seq, spot.field);
  };
  // 予約の行方は 1 か所で決める: 読み値が変わる度・時間切れの時に聞く。札を押して開いた時の「入れる」もここを通る
  const reserveLive = reserve;
  useEffect(() => {
    if (!reserveLive) return;
    const elapsed = Date.now() - reserveLive.atMs;
    const step = truckReservationStep(scaleBoth?.truck, elapsed);
    if (step.do === 'wait') {
      // 札の秒読みのため 1 秒ごとに聞き直す
      const id = setTimeout(() => setReserveTick((n) => n + 1), Math.min(1000, Math.max(RESERVE_TIMEOUT_MS - elapsed, 0)));
      return () => clearTimeout(id);
    }
    setReserve(null);
    if (step.do === 'fire') {
      if (reserveLive.spot) void takeTruckToSpot(reserveLive.spot);
      else void takeTruckIntoPad();
    } else {
      setTruckEnded(true);
      sayScale('truck');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 予約・読み値・時間切れの合図が変わった時だけ（takeTruck* は毎回作り直される）
  }, [reserveLive, scaleBoth, reserveTick]);
  // タブを替えたら予約は消える（別の来場へ書かない）
  useEffect(() => { setReserve(null); setTruckEnded(false); }, [activeKey]);
  /** 複写: 「上の皮重と同じ」を総重量へ。読み値は使わない（読み値 1 つを 2 行へ入れない）。書くのは「決定」 */
  const copyUpToPad = () => {
    if (padCopy == null || focus?.field !== 'gross') return;
    const row = rows.find((r) => r.key === focus.rowKey);
    if (!row) return;
    dropTaken('gross');
    setReserve(null);
    updateRow({ ...row, gross: scaleValueText(padCopy) });
    setFresh(true);
    padCopied.current = true;
  };
  /** ％／kg の切替。引いている kg は変えない（率はそのまま・見せ方だけ替える）。次の数字で置き換え */
  const switchDustMode = (m: DustMode) => {
    if (!focus || focus.field !== 'dustRate' || m === dustMode) return;
    const row = rows.find((r) => r.key === focus.rowKey);
    setDustMode(m);
    setKgBuf(m === 'kg' && row ? dustKgText(dustBase(row.gross, row.tare), row.dustRate) : '');
    setFresh(true);
  };
  // 鍵盤の外（別の重量欄・送信・タブも）を押したら取消して閉じるだけ。その押下は他に効かせない（大王 10-23）
  const cancelPadRef = useRef(cancelPad);
  useEffect(() => { cancelPadRef.current = cancelPad; });
  const dropTakenRef = useRef(dropTaken);
  useEffect(() => { dropTakenRef.current = dropTaken; });
  useEffect(() => {
    // 押下ごとに解く（先に登録＝取消より先に走る）。閉じた押下の click だけを握りつぶす
    const reset = () => { swallow.current = false; };
    const eat = (c: Event) => { if (swallow.current) { swallow.current = false; c.stopPropagation(); c.preventDefault(); } };
    document.addEventListener('pointerdown', reset, true);
    document.addEventListener('click', eat, true);
    return () => { document.removeEventListener('pointerdown', reset, true); document.removeEventListener('click', eat, true); };
  }, []);
  useEffect(() => {
    if (!focus) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      // 大秤の札は鍵盤の続き（開いている格へ入れる）。取消にしない
      if (t?.closest?.('.fm-wpad, .fm-tcard')) return;
      e.preventDefault();
      swallow.current = true;
      cancelPadRef.current();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [focus]);
  // 打っている行が消えた・直せなくなった（内場が入力中・印刷・切断）ら鍵盤を閉じる
  const focusRow = focus ? rows.find((r) => r.key === focus.rowKey) ?? null : null;
  const focusEditable = !!(focusRow && viewTab && online && rowEditable(viewTab, focusRow));
  // 内場が打っている行を消した: 鍵盤は閉じず、「決定」を「新しい行に入れる／捨てる」へその場で替える（2.0 11-09 ③）
  const padOpen = focus ? padOrig.current : null;
  const padGone = !!(focus && !focusRow && viewTab && online && rowEditable(viewTab, null) &&
    padRowGone(padOpen ? { tabKey: padOpen.tabKey, readingId: padOpen.row.readingId } : null, active));
  const goneRow = padGone && focus && padOpen ? editing.current[focus.rowKey] ?? padOpen.row : null;
  // 描く前（useLayoutEffect）に決める —— 付け替えるときに鍵盤の無い画面を 1 枚挟まない
  useLayoutEffect(() => {
    if (!focus || focusEditable || padGone) return;
    // 書けた返事で行のキーが変わった直後・描き直す前の数 ms に旧い行を押した（11-12 偶発の赤・実機では一度目が効かない）。
    // その行は書けた行として在るので、閉じずに付け替える（返事の前に開いた分は commitRow が付け替える・11-11）
    const to = movedKeys.current[focus.rowKey];
    const toRow = to ? rows.find((r) => r.key === to) : undefined;
    if (to && toRow && viewTab && online && rowEditable(viewTab, toRow)) {
      delete movedKeys.current[focus.rowKey];
      const o = padOrig.current;
      if (o && o.row.key === focus.rowKey) padOrig.current = { ...o, row: toRow, editing: editing.current[to], base: editBase.current[to], created: false };
      setFocus({ rowKey: to, field: focus.field });
      return;
    }
    dropTakenRef.current(); setFocus(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rows・viewTab は focusEditable が変わった時に読むだけ
  }, [focus, focusEditable, padGone]);
  /** 消えた行の鍵盤を閉じる（打った字は捨てる） */
  const discardGonePad = () => {
    const o = padOrig.current;
    padOrig.current = null;
    padCopied.current = false;
    setReserve(null);
    dropTaken();
    setFocus(null);
    if (o) { delete editing.current[o.row.key]; delete editBase.current[o.row.key]; bumpEdit(); }
  };
  /** 消えた行に打っていた字を、同じ品名の新しい行へ入れる（他の格は持ち越さない＝内場が消した物を黙って生き返らせない） */
  const goneToNewRow = () => {
    const o = padOrig.current;
    const f = focus;
    const tab = active;
    const typed = goneRow;
    discardGonePad();
    if (!o || !f || !tab || !typed) return;
    const fresh0: FieldRow = { ...blankRow(), productId: typed.productId, productName: typed.productName, [f.field]: padCommitValue(f.field, typed[f.field]) };
    setLocalRows((m) => ({ ...m, [tab.key]: [...(m[tab.key] ?? []), fresh0] }));
    void commitRow(fresh0);
  };
  // 鍵盤を開いている格を内場が変えた: 鍵盤の字は変えず、値の欄に小さく出す（「決定」＝自分の値・外を押す＝内場の値・設計 v3 §5）
  // 鍵盤を開いた行に「現場が触っている」札（#1478・TTL 60 秒）: 開いたら enter・25 秒ごとに renew・閉じたら leave。借りではない（書き込みは版で判定）
  const presenceAt = focus && focusRow?.lineId && active?.workId ? `${active.workId}\u0000${focusRow.lineId}` : null;
  useEffect(() => {
    if (!presenceAt || !port.presence) return;
    const [w, l] = presenceAt.split('\u0000');
    port.presence(w, l, 'enter');
    const id = window.setInterval(() => port.presence?.(w, l, 'renew'), FIELD_PRESENCE_RENEW_MS);
    return () => { window.clearInterval(id); port.presence?.(w, l, 'leave'); };
  }, [presenceAt, port]);
  /** 鍵盤に出す行: 打っている行、消えた行なら打っていた字の行 */
  const padRow = focusRow && focusEditable ? focusRow : goneRow;
  const padOffice = focus && focusRow && padOpen && active ? padOfficeValue(padOpen.row, focus.field, active.rows) : null;

  // 鍵盤は品名の列（No と品名）の上に浮かべる。表は縮めない（大王 10-23「明细页始终保持一样大小」）。3 列に戻して総重量の左（× の場所）に少し掛かる（数字は隠れない・11-07 草稿）
  const appRef = useRef<HTMLDivElement>(null);
  // 層の見出しの言語釦から開いたときは、その釦の真下へ一覧を出す（上の帯から開けば CSS の既定の位置）。null＝上の帯
  const [langAnchor, setLangAnchor] = useState<{ top: number; right: number } | null>(null);
  const langAnchorEl = useRef<HTMLElement | null>(null);
  const langMenu = useMemo<FieldLangMenuApi>(() => ({
    lang, label: copy.language, open: langOpen,
    toggle: (el) => {
      if (langOpen) { setLangOpen(false); return; }
      langAnchorEl.current = el;
      setLangAnchor(langAnchorBelow(appRef.current, el));
      setLangOpen(true);
    },
  }), [lang, copy.language, langOpen]);
  // 一覧を開いたまま画面の大きさが変わったら（回転・拡大縮小）、いまの釦の真下から置き直す（下の clamp がもう一度掛かる）。
  // 上の帯から開いた一覧（langAnchor=null）は CSS の位置のままなので何もしない。釦がもう画面に無ければ動かさない
  const langAnchored = langAnchor !== null;
  useEffect(() => {
    if (!langOpen || !langAnchored) return;
    const replace = () => {
      const el = langAnchorEl.current;
      if (!el?.isConnected) return;
      const next = langAnchorBelow(appRef.current, el);
      if (next) setLangAnchor(next);
    };
    window.addEventListener('resize', replace);
    window.addEventListener('orientationchange', replace);
    return () => { window.removeEventListener('resize', replace); window.removeEventListener('orientationchange', replace); };
  }, [langOpen, langAnchored]);
  // 釦の真下に置いて下へはみ出すなら、一覧の下端が画面の下 12px に収まるまで上げる（上は 12px で止める）。描く前に直すので動いて見えない（裁定 111）
  const langListRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!langOpen || !langAnchor) return;
    const app = appRef.current?.getBoundingClientRect();
    const list = langListRef.current?.getBoundingClientRect();
    if (!app || !list) return;
    const top = Math.max(12, Math.min(langAnchor.top, app.height - list.height - 12));
    if (top !== langAnchor.top) setLangAnchor({ ...langAnchor, top });
  }, [langOpen, langAnchor]);
  // 手袋版の明細: 1 画面の行数・滾らせた位置
  const gloveRows = fieldGloveRows(vp.height);
  const listRef = useRef<HTMLDivElement>(null);
  const [listTop, setListTop] = useState(0);
  /** 明細の箱で実際に滾れる下端（scrollHeight − clientHeight）。測れない間（jsdom・描く前）は null で行の数から数える */
  const [listMax, setListMax] = useState<number | null>(null);
  // 毎回の描画の後に測る（行の増減・窓の大きさのどれでも変わる）。値が変わった時だけ set するので回り続けない
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = listRef.current;
    const m = el && el.clientHeight > 0 ? Math.max(0, el.scrollHeight - el.clientHeight) : null;
    if (m !== listMax) setListMax(m);
  });
  const scrollList = (top: number) => {
    const el = listRef.current;
    if (el) el.scrollTop = top;
    setListTop(top);
  };

  // 空の枠の字: 次に押す格だけ「ここをタップ」、他は空（内場の開単と同じ見え方・D 草稿 KdM1fJ ②・値ではなく占位字）
  const blankHint = (isNext: boolean) => (isNext ? (truckOn ? copy.truckHere : copy.tapHere) : '');
  // 品名も白い枠＋右に ▾（内場の開単と同じ・D 草稿 KdM1fJ ①）。▾ も同じ釦の中＝枠のどこを押しても開く。押せない間は枠を消す（重量の枠と同じ）
  // 次に押すのが品名なら、この枠だけ青く光る（紙のメモ版・光るのは 1 か所）
  // v2（裁定 278〔仮番〕）: 中身の無い格（empty）は枠を描かず浅い灰。光る格（isNext）が優先
  const nameBox = (content: ReactNode, on: boolean, btn: ButtonHTMLAttributes<HTMLButtonElement> & { 'data-testid'?: string }, isNext = false, empty = false) => (
    <span className={on ? `fm-nbx${isNext ? ` nx${glowDone === nextId ? '' : ' nxa'}` : empty ? ' em' : ''}` : 'fm-bxoff'} onAnimationEnd={isNext ? () => setGlowDone(nextId) : undefined} data-next={isNext || undefined}>
      <button className="pn" {...btn}><span className="pc">{content}</span>{on && <span className="dd" aria-hidden="true">▾</span>}</button>
    </span>
  );
  /**
   * 行の重さの格（紙のメモ版）: 見せるのは総重量だけ。押せば総重量の鍵盤（大秤の次が皮重なら皮重の鍵盤）。
   * 引いた物（皮重・ダスト・重量引）は右下に小さく「引 −X kg」。内場がどの重さを変えても、この格が黄色に光る
   */
  const memoWeightTd = (row: FieldRow, editable: boolean, i: number, dustKg: number, isChg: boolean, isMarked: boolean) => {
    const tareNext = tareNextKey === row.key;
    const isNext = tareNext || i === nextIdx;
    const field: WeightField = tareNext ? 'tare' : 'gross';
    const reserved = reserveSpotIs(row.key, 'gross') || reserveSpotIs(row.key, 'tare');
    const flash = truckFlash?.rowKey === row.key && (truckFlash.field === 'gross' || truckFlash.field === 'tare');
    const note = gloveDedNote(row, dustKg, copy);
    const glyph = fieldCellSourceGlyph(row, truckMarks, 'gross', copy);
    return (
      <td
        className={`fm-num${isChg ? ' chg' : ''}${focus?.rowKey === row.key ? ' cur' : ''}${flash ? ' fl' : ''}`}
        onClick={() => { if (editable) openCell(row, field); }}
      >
        {box(
          <input
            readOnly
            inputMode="none"
            data-wcell=""
            className="fm-num"
            disabled={!editable}
            value={isFocus(row, 'gross') ? padStartValue(row.gross) : weightCellText('gross', row.gross)}
            placeholder={editable ? (reserved ? copy.scaleMoving : blankHint(isNext)) : '—'}
            onFocus={() => openCell(row, field)}
            data-testid={tareNext ? 'field-truck-next-tare' : 'field-cell-gross'}
          />, isNext, editable, reserved, weightCellText('gross', row.gross) === '' && !isFocus(row, 'gross'))}
        {glyph && <span className="fm-src" data-testid="field-gross-source">{glyph}</span>}
        {/* 値がある格だけ左端に丸い ×（数字から遠い側・押すと空・確認なしで「元に戻す」・第二版 第 5 条） */}
        {grossClearable(row, editable, isFocus(row, 'gross')) && (
          <button type="button" className="fm-gx" aria-label={copy.grossClear} disabled={busy} onClick={(e) => { e.stopPropagation(); void clearGross(row); }} data-testid="field-gross-x">×</button>
        )}
        {note && <span className="fm-wded" data-no-jump="float" data-testid="field-ded-note">{note}</span>}
        {isMarked && <span className="fm-chg" data-testid="field-office-mark">{coeditText(copy, 'changed', writtenBy(viewTab, row.readingId))}</span>}
      </td>
    );
  };

  // 空行の重量欄も押せる（品名を待たない）。押せる条件は品名の釦と同じ（切れた・印刷済み・内場が持っている間は押せない）
  const blankOpen = blankTab ? online : !!viewTab && !locked && rowEditable(viewTab, null);
  // 画面の行が埋まっても空行を 1 つ残す（次の車の重量も品名を待たずに打てるように・大王 10-23）
  // ゴミの行は最下段（7 行に数えない・品目を足してもゴミの上に入る）
  // 手袋版: 1 画面の行数は 120px の行で数える（719 で 3 行）。それより多い行は明細の中で滾らせる（▲▼ と指）
  const view = viewTab ? fieldRowView(rows, gloveRows, blankOpen) : paddedRows([], gloveRows);
  const scrollView = gloveScrollView(listTop, view.length, rows.length, gloveRows, listMax);
  const goodsRows = rows.filter((r) => !isGomiRow(r));
  // 次に押す格（裁定 122 ③）: 鍵盤が開いている間・切れている間（locked）は出さない。光るのは行き先が変わったときの 3 回だけ（無限にしない）
  const canTakeHere = !focus && ((viewTab && !locked) || (blankTab && blankOpen));
  // 大秤の次の行き先（開関 OFF なら null＝今までどおり）。皮重待ちの行があれば、次に押す格はその行の重さ（青い枠・押せば皮重の鍵盤）
  // ダスト・重量引の鍵盤で打っていない間は、札は「閉じて次の格へ入れる」＝閉じた後の姿で行き先を言う（足したばかりの行は取消で消える）
  const padCreated = !!focus && !!padOrig.current?.created;
  const rowsAfterCancel = padCreated ? rows.filter((r) => r.key !== focus?.rowKey) : rows;
  const truckOpenSpot = truckOn && ((viewTab && !locked) || (blankTab && blankOpen))
    ? fieldTruckTarget(rowsAfterCancel, truckMarks, (r) => !!viewTab && rowEditable(viewTab, r), blankOpen)
    : null;
  const truckSpot = canTakeHere ? truckOpenSpot : null;
  const tareNextKey = !reserve && !blankTab && truckSpot?.field === 'tare' ? truckSpot.rowKey : null;
  // 札が入れる格と青い枠を食い違わせない（開関 ON の時は札の行き先が「次の格」）
  const truckSpotIdx = truckSpot ? (truckSpot.rowKey ? view.findIndex((r) => r?.key === truckSpot.rowKey) : view.findIndex((r) => !r)) : -1;
  // 紙のメモ版（裁定〔仮番〕11-12 ④）: 光るのは次の 1 か所だけ —— 来場が無ければ車番、大秤が開いていればその行き先、それ以外は上から最初に足りない品名か重さ
  const vehicleNext = canTakeHere && !reserve && !!blankTab;
  const memoSpot = canTakeHere && !reserve && !blankTab && !truckSpot
    ? gloveNextSpot(view, (r) => (r && viewTab ? rowEditable(viewTab, r) : blankOpen))
    : null;
  const nextIdx = canTakeHere && !tareNextKey && !reserve && !blankTab
    ? (truckSpot ? truckSpotIdx : memoSpot?.field === 'gross' ? memoSpot.idx : -1)
    : -1;
  const productNextIdx = memoSpot?.field === 'product' ? memoSpot.idx : -1;
  // v2: 行番号の丸は「次に押す格」がある行だけ青（光る格と同じ行・D 定稿 J3TefZ9opoLLkNSu9gMsxq）
  const rnoOn = (i: number, key?: string) => i === productNextIdx || i === nextIdx || (!!key && tareNextKey === key);
  /** 鍵盤を閉じたまま予約している格（橙の枠） */
  const reserveSpotIs = (rowKey: string | null, field: WeightField) => !!reserve?.spot && !focus && reserve.spot.rowKey === rowKey && reserve.spot.field === field;
  const nextId = vehicleNext ? 'veh'
    : tareNextKey ? `tare:${tareNextKey}`
      : productNextIdx >= 0 ? `pn:${view[productNextIdx]?.key ?? productNextIdx}`
        : nextIdx < 0 ? null : view[nextIdx]?.key ?? `blank:${nextIdx}`;
  const padOnScaleCell = focus?.field === 'gross' || focus?.field === 'tare';
  // 打ちかけ＝開いた時の値から変わった（読み値で黙って消さない）
  const padDirty = !!focus && !padOnScaleCell && !!focusRow && !!padOrig.current && padOrig.current.row[focus.field] !== focusRow[focus.field];
  const truckAt = focus
    ? (truckOn ? (padOnScaleCell ? fieldTruckFocusTarget(rows, focus.rowKey, focus.field) : truckOpenSpot) : null)
    : (reserve?.spot ?? truckSpot);
  const truckRaw = scaleBoth?.truck;
  // 入れた直後は後端の次の知らせを待たず「入れた」にする（同じ読み値を 2 回押させない）
  const truckOne = truckRaw && tookSeq != null && truckRaw.seq === tookSeq ? { ...truckRaw, taken: true } : truckRaw;
  const custName = customerNameOf(creating ? null : viewTab);
  const truckCard = truckOn ? fieldTruckCardView(
    truckBand(truckOne, truckAt, !!reserve), truckAt ? fieldTruckLabel(truckAt, copy) : null,
    {
      blocked: padDirty,
      failed: truckFailed != null && truckFailed === truckOne?.seq,
      leftSec: reserve ? Math.ceil((RESERVE_TIMEOUT_MS - (Date.now() - reserve.atMs)) / 1000) : undefined,
      takenAt: fieldTruckTakenAt(rows, truckMarks, truckOne?.seq, copy),
      ended: truckEnded,
    },
    copy,
  ) : null;
  /** 札を押す: 鍵盤は開かない。書いてある格へ直接書く（揺れていれば予約・もう一度押すと予約の取消・裁定 230〔仮番〕） */
  const pressTruck = () => {
    if (swallow.current || !truckCard?.pressable) return;
    setTruckEnded(false);
    if (reserve) { setReserve(null); return; }
    const moving = truckCard.tone === 'moving';
    if (padOnScaleCell) {
      if (moving) setReserve({ atMs: Date.now(), spot: null });
      else void takeTruckIntoPad();
      return;
    }
    // ダスト・重量引の鍵盤（打っていない）: 外を押したのと同じに閉じて、次の格へ
    if (focus) cancelPad();
    if (!truckOpenSpot) return;
    if (moving) setReserve({ atMs: Date.now(), spot: truckOpenSpot });
    else void takeTruckToSpot(truckOpenSpot);
  };
  const [glowDone, setGlowDone] = useState<string | null>(null);
  // 重量の格を白い入力の枠に見せる（枠は td の内側 6px・行の高さも列幅も変えない・裁定 111）
  // 押せない間も包みは残す（中の入力を作り直さない）。枠だけ消す
  const box = (content: ReactNode, isNext: boolean, on: boolean, reserved = false, empty = false) => (
    <span className={on ? `fm-bx${reserved ? ' res' : isNext ? ` nx${glowDone === nextId ? '' : ' nxa'}` : empty ? ' em' : ''}` : 'fm-bxoff'} onAnimationEnd={isNext ? () => setGlowDone(nextId) : undefined}>{content}</span>
  );
  const unsent = unsentVehicleNos(tabs, tabsWithLocalEdits(tabs, localRows, Object.keys(editing.current)));
  const leave = async () => {
    if (!onLeave) return;
    setLeaving('busy');
    try {
      await onLeave();
    } catch {
      setLeaving('failed');
    }
  };


  return (
    <FieldLangMenuContext.Provider value={langMenu}>
    <div className={cls} data-testid="field-app" ref={appRef}>
      {/* 上の帯（v2・裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq）：＋新しい車｜車卡 3 枠（溢れは「ほか N 台」）｜印刷済み｜●｜🌐｜⋯。
          どの枠も幅と高さを固定し、車が増えても札が変わっても他の物は動かない（裁定 111） */}
      <div className="fm-tabs">
        {/* 新しい車は左端に固定・字つき（D 稿 156×76・白地に青枠） */}
        <button className={`fm-plus wide${creating ? ' on' : ''}`} disabled={!online && !creating} title={copy.newVehicle} aria-label={copy.newVehicle} onClick={() => { setMoreOpen(false); setSheet({ kind: 'numpad', value: '' }); }} data-testid="field-new-car">{plusLabel}</button>
        <div className="fm-tabscroll" data-testid="field-car-strip">
          {strip.shown.map((k) => {
            if (k === STRIP_BLANK) return (
              <div key={k} className="fm-tab on" data-testid="field-tab-blank">
                <div className="l1"><span className="fm-noyet">{copy.carNotYet}</span></div>
                <div className="l2"><span className="fm-chip fm-st-in">{copy.stNew}</span></div>
              </div>
            );
            if (k === STRIP_CREATING) return (
              <div key={k} className="fm-tab on">
                <div className="l1">{sheet?.kind === 'numpad' && sheet.value ? <span className="fm-num">{sheet.value}</span> : <span className="fm-noyet">{copy.carNotYet}</span>}</div>
                <div className="l2"><span className="fm-chip fm-st-in">{copy.stNew}</span></div>
              </div>
            );
            const t = tabs.find((x) => x.key === k);
            if (!t) return null;
            const on = !creating && t.key === activeKey;
            const dup = dupNumbers.get(t.key);
            const detail = plateDetailCandidates(t.plate);
            const ret = t.status === 'back';
            const chip = tabChip(t);
            return (
              <button key={t.key} className={`fm-tab${ret ? ' ret' : on ? ' on' : ''}${t.fromOffice ? ' frm' : ''}`} onClick={() => { setMoreOpen(false); setSheet(null); setRowAskAt(null); setActiveKey(t.key); }} data-testid="field-tab">
                <div className="l1">
                  <span className={vehicleNoCls(t.vehicleNo)}>{t.vehicleNo === '' ? copy.carNotYet : vehicleLabel(t.vehicleNo, copy)}</span>
                  {dup !== undefined && <span className="fq" data-testid="field-tab-dup">{circledNumber(dup)}</span>}
                  <FieldTabDetail key={detail.join('|')} candidates={detail} />
                </div>
                <div className="l2"><span className={`fm-chip ${CHIP_CLS[chip.tone]}`} data-tone={chip.tone} data-testid="field-tab-chip">{chip.text}</span>{dup !== undefined && dup >= 2 && <span className="fn" data-testid="field-tab-nth">{fieldText(copy.nthSheet, { n: dup })}</span>}</div>
              </button>
            );
          })}
          {strip.hidden.length > 0 && (
            <button className={`fm-tab mor${moreOpen ? ' open' : ''}`} aria-expanded={moreOpen} onClick={() => { setMenu(null); setLangOpen(false); setMoreOpen((o) => !o); }} data-testid="field-more-cars" data-hidden={strip.hidden.length}>
              <div className="l1"><span className="mc">{fieldText(copy.moreCars, { n: strip.hidden.length })}</span></div>
              {hiddenFromOffice > 0 && <div className="l2"><span className="mf" data-testid="field-more-office">{fieldText(copy.moreFromOffice, { n: hiddenFromOffice })}</span></div>}
            </button>
          )}
        </div>
        {/* 印刷で閉じたタブの跡「№N 印刷済み」（D 手袋版 f-printed）。幅を固定した予約枠で、空でも場所を取る —— 出ても消えても ＋ やタブは動かない（裁定 111）。押せば履歴 */}
        <div className="fm-printslot" data-no-jump="reserved" data-testid="field-printed-slot">
          {visiblePrintedChips(printedChips, nowMs).map((c) => (
            <button key={c.workId} type="button" className="fm-printed" onClick={() => { setMenu(null); setRowAskAt(null); setSheet({ kind: 'history' }); }} data-testid="field-printed-chip">
              {c.slipNo != null ? fieldText(copy.printedChip, { no: c.slipNo }) : fieldText(copy.printedChipVeh, { n: vehicleLabel(c.vehicleNo, copy) })}
            </button>
          ))}
        </div>
        {/* つながっている間は緑の点だけ（字は読み上げ・長押しの札へ）。切れた時だけ赤い字（紙のメモ版 ④） */}
        <div className={`fm-rb${online ? ' dot' : ' off'}`} role="status" aria-label={online ? copy.online : copy.offline} title={online ? copy.online : copy.offline} data-testid="field-online"><i />{online ? null : copy.offline}</div>
        {/* 言語は 1 つの釦にまとめる（D 草稿 (6)）。開くと 4 つの大きい選択肢 */}
        <button className={`fm-langbtn${langOpen ? ' on' : ''}`} aria-label={copy.language} aria-expanded={langOpen} onClick={() => { setMoreOpen(false); setLangAnchor(null); setMenu((m) => (m === 'menu' ? null : m)); setLangOpen((o) => !o); }} data-testid="field-lang">
          🌐 {FIELD_LANG_SHORT[lang]}
        </button>
        {/* 履歴・備考は ⋯ の中（手袋版 ⑦）。🌐 と ⋯ はどの画面でも同じ場所 */}
        <button className={`fm-menu${menu === 'menu' ? ' on' : ''}`} aria-label={pc.menu} aria-expanded={menu === 'menu'} onClick={() => { setMoreOpen(false); setMenu((m) => (m === 'menu' ? null : 'menu')); }} data-testid="field-menu">⋯</button>
      </div>
      {/* 「ほか N 台」の一覧：畳んだ車を並べ、押せばその車へ（⋯ と同じ浮き層・下の物は動かない） */}
      {moreOpen && strip.hidden.length > 0 && (
        <>
          <button className="fm-dropscrim" tabIndex={-1} aria-label={pc.back} onClick={() => setMoreOpen(false)} />
          <div className="fm-drop fm-moredrop" role="menu" data-testid="field-more-list">
            {strip.hidden.map((k) => {
              const t = tabs.find((x) => x.key === k);
              if (!t) return null;
              const chip = tabChip(t);
              // 同じ車番を見分ける字は車卡と同じ（車両詳細の全文・①②・N 枚目）。一覧は幅があるので詳細は一番長い字で
              const dup = dupNumbers.get(t.key);
              const detail = plateDetailCandidates(t.plate)[0];
              return (
                <button key={k} role="menuitem" className="two" onClick={() => { setMoreOpen(false); setSheet(null); setRowAskAt(null); setActiveKey(t.key); }} data-testid="field-more-item">
                  <span className={vehicleNoCls(t.vehicleNo)}>{t.vehicleNo === '' ? copy.carNotYet : vehicleLabel(t.vehicleNo, copy)}</span>
                  {dup !== undefined && <span className="fq" data-testid="field-more-dup">{circledNumber(dup)}</span>}
                  {detail && <span className="fd" data-testid="field-more-detail">{detail}</span>}
                  {dup !== undefined && dup >= 2 && <span className="fn">{fieldText(copy.nthSheet, { n: dup })}</span>}
                  <span className={`fm-chip sub ${CHIP_CLS[chip.tone]}`} data-tone={chip.tone}>{chip.text}</span>
                </button>
              );
            })}
          </div>
        </>
      )}

      {/* 車の段（v2・5 つの固定格）。中身の組み立ては FieldVehicleBand（裁定 278〔仮番〕） */}
      <FieldVehicleBand
        copy={copy}
        no={creating ? { kind: 'typing', value: sheet.value }
          : viewTab && viewTab.vehicleNo === '' ? { kind: 'notYet' }
            : blankTab ? { kind: 'blank', next: vehicleNext, glow: glowDone !== nextId }
              : viewTab ? { kind: 'has', text: vehicleLabel(viewTab.vehicleNo, copy), cls: vehicleNoCls(viewTab.vehicleNo) }
                : { kind: 'none' }}
        editable={blankTab ? online : !locked}
        canClearNo={!creating && !!viewTab && !locked && viewTab.vehicleNo !== ''}
        canClearPlate={!blankTab && !locked && hasPlateDetail(viewTab?.plate)}
        plateText={viewTab && viewTab.plate.region ? plateText(viewTab.plate) : null}
        customerName={custName}
        back={viewTab?.status === 'back'}
        truck={truckCard}
        onNo={() => setSheet(blankTab ? { kind: 'numpad', value: '' } : { kind: 'plateNo', value: '' })}
        onNoGlowEnd={() => setGlowDone(nextId)}
        onClearNo={() => viewTab && setSheet({ kind: 'plateNo', value: '', was: viewTab.vehicleNo })}
        onPlate={() => (blankTab ? blankPlate() : setSheet({ kind: 'plate' }))}
        onClearPlate={() => void clearPlateDetail()}
        onTruck={pressTruck}
        onGomi={addGomi}
      />

      {/* 品目明細（紙のメモ版・裁定〔仮番〕11-12）: 1 行は 品名｜重さ｜✕ の 3 本だけ。皮重・ダスト・重量引は重さの鍵盤の「引く」の札で打ち、
          引いた時だけ重さの格の右下に小さく「引 −26.5 kg」。光るのは次に押す 1 か所だけ（品名か重さ） */}
      <div className="fm-box fm-items">
        <div className="fm-tablewrap" ref={listRef} onScroll={(e) => setListTop(e.currentTarget.scrollTop)} data-testid="field-list">
          <table className="fm-table">
            <colgroup><col className="fg-n" /><col className="fg-w" /><col className="fg-x" /></colgroup>
            <tbody>
              {view.map((row, i) => {
                if (!row || !viewTab) {
                  const pnOn = blankTab ? online && i === 0 : !!viewTab && !locked && i === goodsRows.length;
                  const pnBoxOn = blankTab ? online : !!viewTab && !locked;
                  const isNext = i === nextIdx;
                  const firstBlank = i === view.findIndex((r) => !r);
                  // 空行で大秤を予約した（総重量でも皮重でも）: 総重量の格を橙に
                  const reserved = (reserveSpotIs(null, 'gross') || reserveSpotIs(null, 'tare')) && firstBlank;
                  return (
                    <tr className="e" key={`e${i}`}>
                      {/* 空行にも品名の枠（どの空行を押しても次の行を足して品名を選ぶ）。字は最初の空行だけ */}
                      <td><span className={`fm-rno${rnoOn(i) ? ' on' : ''}`}>{i + 1}</span>{pnBoxOn ? nameBox(
                        pnOn ? <span className="ph">{copy.pickProduct}</span> : null,
                        true, { onClick: addRow, 'aria-label': copy.addRow, 'data-testid': 'field-blank-name' }, i === productNextIdx, true) : null}</td>
                      {/* 空行は重さだけ（品名より先に打てる・皮重から打つなら鍵盤の「引く」へ）。✕ の席は空けたまま（塌らない・111） */}
                      {blankOpen ? (
                        <td className="fm-num" data-wcell="" onClick={() => openBlankCell('gross')}>
                          {box(<input readOnly inputMode="none" className="fm-num" value="" aria-label="gross" placeholder={reserved ? copy.scaleMoving : blankHint(isNext)} data-testid="field-blank-gross" />, isNext, true, reserved, true)}
                        </td>
                      ) : <td />}
                      <td />
                    </tr>
                  );
                }
                const editable = online && rowEditable(viewTab, row);
                const isBusy = viewTab.officeBusyRowKeys.includes(row.key);
                const chg = (c: FieldCell) => viewTab.officeChangedCells.includes(`${row.key}:${c}`);
                // 札は外場が「決定」するまで残る（裁定 278〔仮番〕）。光る chg はその読み直しの差分だけ
                const mk = (c: FieldCell) => chg(c) || !!viewTab.officeMarkedCells?.includes(`${row.key}:${c}`);
                const w = rowWeights(row);
                const product = catalog.find((p) => p.id === row.productId);
                const label = product ? productLabel(lang, product) : row.productName;
                // 切れている間は灰色で残す（橙の「品名を選ぶと保存」はつながっていて選べるときだけ・裁定 122）
                const needProduct = online && rowNeedsProduct(row);
                const unsaved = online && failedKeys.has(row.key) && rowUnsaved(row);
                // 品名の無い行は占位字を品名にせず「N 行目」で聞く
                const askText = label ? fieldText(copy.rowAsk, { name: label }) : fieldText(copy.rowAskBlank, { n: i + 1 });
                const gomi = isGomiRow(row);
                // 内場（PC）が作った行: ✕ は同じ場所・同じ寸法で灰色。押すと確認へ進まず通知だけ（2.0 11-12 裁決①）
                const office = isOfficeRow(row);
                const xTd = (
                  <td className="fm-x">
                    {editable && (
                      <button className={office ? 'office' : undefined} aria-disabled={office || undefined} aria-label={office ? copy.officeRowOnPc : askText}
                        onClick={() => (office ? denyOfficeRow() : setRowAsk(row.key))} data-testid="field-row-x">✕</button>
                    )}
                  </td>
                );
                const wTd = memoWeightTd(row, editable, i, w && !gomi ? w.dustKg : 0, chg('gross') || chg('tare') || (!gomi && (chg('dust') || chg('deduction'))),
                  mk('gross') || mk('tare') || (!gomi && (mk('dust') || mk('deduction'))));
                if (rowAsk === row.key) {
                  // 行末の ✕ を押した: 行だけ同じ高さのまま薄い赤の確認に替える（一度に 1 行・D 草稿 v5）
                  return (
                    <tr className="ask" key={row.key} data-testid="field-row-ask">
                      <td colSpan={3}>
                        <div className="fm-rowask">
                          <span className="q">{askText}</span>
                          <button className="fm-btn" onClick={() => setRowAsk(null)} data-testid="field-row-ask-no">{copy.rowAskNo}</button>
                          <button className="fm-btn rd" disabled={!editable || busy} onClick={() => { setRowAsk(null); void removeThisRow(row); }} data-testid="field-row-ask-yes">{copy.removeYes}</button>
                        </div>
                      </td>
                    </tr>
                  );
                }
                if (gomi) {
                  // ゴミの行（案 1）: 縞の行・品名は固定の濃い灰「ゴミ 紙に出ない」（選べない）・番号なし。皮重は鍵盤の「引く」の中。
                  // 正味 0 以下は 2 行目を赤字に替える（同じ場所・裁定 111）。その行は送らず、他の行は止めない
                  const bad = gomiBlocked(row);
                  return (
                    <tr key={row.key} className={`gomi${bad ? ' bad' : ''}${unsaved ? ' unsaved' : ''}`} data-testid="field-gomi-row">
                      <td>
                        <span className="fm-gomin">
                          <span>{copy.gomiName}</span>
                          {bad ? <span className="fm-gomibad" data-testid="field-gomi-blocked">{copy.gomiRowBlocked}</span>
                            : unsaved ? <span className="fm-unsaved" data-testid="field-row-unsaved">{copy.rowUnsaved}</span>
                              : <small>{copy.gomiOffPaper}</small>}
                        </span>
                        {isBusy && <span className="fm-busy"><i />{coeditText(copy, 'busy', busyBy(viewTab, row.lineId))}</span>}
                      </td>
                      {wTd}
                      {xTd}
                    </tr>
                  );
                }
                return (
                  <tr key={row.key} className={unsaved ? 'unsaved' : ''} data-testid="field-row">
                    <td className={`${chg('product') ? 'chg' : ''}${needProduct ? ' need' : ''}`}>
                      <span className={`fm-rno${rnoOn(i, row.key) ? ' on' : ''}`}>{i + 1}</span>
                      {nameBox(
                        <>
                          <span>{label || <span style={{ color: needProduct ? '#b25000' : '#8a94a0', fontWeight: needProduct ? 700 : 500 }}>{copy.tapToChoose}</span>}</span>
                          {needProduct ? <span className="fm-need" data-testid="field-need-product">{copy.pickToSave}</span> : null}
                          {/* 2 行目の同じ場所に替えて出す（行の高さを変えない・裁定 111） */}
                          {unsaved ? <span className="fm-unsaved" data-testid="field-row-unsaved">{copy.rowUnsaved}</span>
                            : label && label !== row.productName && row.productName ? <span className="fm-jp">{row.productName}</span> : null}
                        </>, editable, { disabled: !editable, onClick: () => setSheet({ kind: 'product', rowKey: row.key }) }, i === productNextIdx, !label)}
                      {isBusy && <span className="fm-busy"><i />{coeditText(copy, 'busy', busyBy(viewTab, row.lineId))}</span>}
                      {mk('product') && !isBusy && <span className="fm-chg" data-testid="field-office-mark">{coeditText(copy, 'changed', writtenBy(viewTab, row.readingId))}</span>}
                    </td>
                    {wTd}
                    {xTd}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {/* ▲▼ は 1 行ずつ。列はいつも在り、滾らない間（1 画面に収まる）は淡くする（出入りで明細の幅を変えない・111） */}
        <div className={`fm-gscroll${scrollView.canUp || scrollView.canDown ? '' : ' idle'}`} data-testid="field-scroll">
          <button type="button" disabled={!scrollView.canUp} aria-label={copy.gloveUp} onClick={() => scrollList(gloveScrollTop(listTop, -1, view.length, gloveRows, listMax))} data-testid="field-scroll-up">▲</button>
          <span className="ix fm-num" data-testid="field-scroll-label">{scrollView.a ? fieldText(copy.gloveRows, { a: scrollView.a, b: scrollView.b, n: scrollView.n }) : ''}</span>
          <button type="button" disabled={!scrollView.canDown} aria-label={copy.gloveDown} onClick={() => scrollList(gloveScrollTop(listTop, 1, view.length, gloveRows, listMax))} data-testid="field-scroll-down">▼</button>
        </div>
      </div>

      {/* 下の帯（手袋版）: 左「＋ 次の品目」｜まん中 状態の一行｜右 送信（fm-acts は display:contents で 2 格に分かれる）。合計 kg・品目数・「外場」の札は出さない（⑥） */}
      <div className="fm-co">
        <button className="fm-btn fm-next" disabled={blankTab ? !online : locked} onClick={() => { const el = listRef.current; if (el) scrollList(Math.max(0, el.scrollHeight - el.clientHeight)); addRow(); }} data-testid="field-next-row">{copy.gloveNext}</button>
        <div className="fm-acts">
          {/* 「この来場を削除」は右上の ⋯ へ（外場改動清单 第 5 条）。下の帯の主釦は送信 1 つ。切れている間は説明を上の赤い帯だけに書き、この枠は空けたまま残す（第 10 条・裁定 111） */}
          <div className={`fm-line ${online ? lineCls : 'i fm-hide'}`} aria-hidden={online ? undefined : true} data-testid={online ? 'field-status-line' : 'field-status-pill'}>{online ? line.text : ''}</div>
          <div className={`fm-btns${backFix ? ' two' : ''}`}>
            {backFix ? (
              <>
                <button className="fm-btn fm-del" disabled={busy || !!focus} onClick={askDiscard} data-testid="field-discard">{copy.discardYes}</button>
                <button className="fm-btn p" disabled={busy || !!focus} onClick={startFix} data-testid="field-fix">{copy.fix}</button>
              </>
            ) : btn.kind === 'check' ? (
              // 切れている間に押せるのは「結果を確認」1 つだけ（第 10 条・D 草稿 aft-off の青＋黄の縁）
              <button className="fm-btn p fm-hl" disabled={busy} onClick={send} data-testid="field-check-result">{copy.checkResult}</button>
            ) : (
              // 押せるかは今までどおり（249）。実心の青は「全部そろった」最後の一歩だけ、その前は白地に青の縁（紙のメモ版 ④）
              <button className={`fm-btn${btn.enabled ? (viewTab && sendButtonSolid(viewTab, btn) ? ' p' : ' po') : ''}`} disabled={!btn.enabled || busy || creating} onClick={send} data-testid="field-send">
                {btn.enabled && <span className="fm-tri" />}{btn.kind === 'resend' ? copy.resend : copy.send}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 断線の赤い帯は車の段にだけ重なる（上の車卡は見えたまま・D v2） */}
      {!online && <div data-no-jump="float" className="fm-offband" role="alert"><b>⚠ {copy.offline}</b><span data-testid="field-status-line">{line.text}</span></div>}
      {focus && padRow && (
        <FieldWeightPad
          // 明細は鍵盤の下に隠れるので、どの車の・何行目の・どの品名かを頭の 1 行に、どの欄かを下の小字に書く（裁定 278〔仮番〕・D v2 場面 11「9997 ・ 1 行目 雑線」）
          vehicle={viewTab ? vehicleLabel(viewTab.vehicleNo, copy) : ''}
          title={isGomiRow(padRow)
            ? (focus.field === 'gross' ? copy.gomiPad : `${copy.gomiName}・${copy.cols[3]}`)
            : [fieldText(copy.kpRow, { n: padRow === focusRow ? goodsRows.indexOf(padRow) + 1 : padOpen?.n ?? 0 }), (() => { const p = catalog.find((x) => x.id === padRow.productId); return (p ? productLabel(lang, p) : padRow.productName) || ''; })()].filter(Boolean).join('\u3000')}
          sub={isGomiRow(padRow) ? copy.gomiOffPaper : copy.cols[WEIGHT_COL[focus.field]]}
          value={focus.field === 'dustRate' && dustMode === 'kg' ? kgBuf : padStartValue(padRow[focus.field])}
          unit={focus.field === 'dustRate' && dustMode === 'pct' ? '%' : 'kg'}
          dust={focus.field === 'dustRate' ? { mode: dustMode, onMode: switchDustMode } : null}
          blocked={focus.field === 'dustRate' && dustMode === 'kg' && !(dustBase(padRow.gross, padRow.tare) > 0)}
          copy={copy} onKey={pressKey} onDone={() => void closePad()}
          // 紙のメモ版 ①: 頭の「総重量｜引く」と 引くの中の 皮重・ダスト・重量引（同じ行のまま欄を替える）
          field={focus.field}
          tabs={{
            ...glovePadTabs(padRow, isGomiRow(padRow), rowWeights(padRow)?.dustKg ?? 0,
              (c) => !!viewTab?.officeChangedCells.includes(`${padRow.key}:${c}`), fieldCellSourceGlyph(padRow, truckMarks, 'tare', copy), copy),
            onPick: switchPadField,
          }}
          // 手袋版（裁定 259〔仮番〕③）: 全画面の電卓。取消は釦（外が無い）・「＋」は総重量だけ・送信の可否は下の帯の送信釦と同じ（249）
          full={{ onCancel: cancelPad }} plus={padPlusAllowed(focus.field)} lang={lang}
          onDecideNext={decideNext} onDecideSend={decideSend} sendEnabled={btn.kind === 'send' && btn.enabled && !busy && !creating}
          office={padOffice !== null ? fieldText(coeditText(copy, 'padOfficeValue', writtenBy(active, padOpen?.row.readingId ?? null)), { v: focus.field === 'dustRate' ? `${padOffice}%` : `${weightCellText(focus.field, padOffice) || '0'}kg` }) : null}
          gone={goneRow ? { onNewRow: goneToNewRow, onDiscard: discardGonePad } : null}
          takes={padSlots.map((source): FieldTakeSlot => fieldTakeSlotView(source, focus.field, scaleBoth?.[source], source === 'truck' && !!reserveLive, scaleNote === source ? copy.scaleNo : null))}
          onTake={(source) => {
            if (source === 'truck' && scaleBoth?.truck && !scaleBoth.truck.stable) setReserve({ atMs: Date.now(), spot: null });
            else void takeScale(source);
          }}
          copyUp={padCopy != null && focus.field === 'gross' ? { label: fieldCopyUpLabel(copy.copyTare, padCopy), onPress: copyUpToPad } : null}
        />
      )}
      {padGone && <div data-no-jump="float" className="fm-goneband" role="alert" data-testid="field-pad-row-gone">{coeditText(copy, 'padRowGone', deletedBy(active, padOpen?.row.readingId ?? null))}</div>}

      {/* 層 */}
      {sheet?.kind === 'numpad' && (
        <FieldNumberPad value={sheet.value} copy={copy} onChange={(v) => { playFieldSound('key'); stopCands(); setSheet({ kind: 'numpad', value: v }); }} onOk={(v) => void decideNumber(v, 'new')} onLater={() => { stopCands(); void createWork('', 'plate', true); }} onCancel={() => { stopCands(); setSheet(null); }} />
      )}
      {sheet?.kind === 'plateNo' && viewTab && (
        <FieldNumberPad value={sheet.value} was={sheet.was} copy={copy} onChange={(v) => { playFieldSound('key'); stopCands(); setSheet({ kind: 'plateNo', value: v, was: sheet.was }); }} onOk={(v) => void decideNumber(v, 'amend')} onCancel={() => { stopCands(); setSheet(null); afterVehicle(viewTab.key); }} />
      )}
      {sheet?.kind === 'cands' && (
        <FieldPlateCandsSheet
          no={sheet.no} tiles={sheet.tiles} lang={lang} copy={copy}
          onPick={(p) => void applyNumber(sheet.no, sheet.target, p)} onNone={() => void applyNumber(sheet.no, sheet.target, 'plate')}
          onFix={() => setSheet({ kind: sheet.target === 'new' ? 'numpad' : 'plateNo', value: sheet.no })} onLater={() => void applyNumber(sheet.no, sheet.target, 'none')}
        />
      )}
      {sheet?.kind === 'plate' && viewTab && (
        <FieldPlateSheet
          initial={viewTab.plate} lang={lang} copy={copy} onCancel={() => { setSheet(null); afterVehicle(viewTab.key); }} onOk={(p) => void amendPlate(p)}
          onFixNo={sheet.fix ? () => setSheet({ kind: 'plateNo', value: '', was: viewTab.vehicleNo }) : undefined}
        />
      )}
      {sheet?.kind === 'product' && viewTab && (
        <FieldProductSheet
          catalog={catalog} categories={masterCats} lang={lang} copy={copy} usual={usual} rowNo={pickerRowNo(rows.map((r) => r.key), sheet.rowKey)}
          vehicle={vehicleLabel(viewTab.vehicleNo, copy)}
          currentId={rows.find((r) => r.key === sheet.rowKey)?.productId ?? null}
          canRemove={!!rows.find((r) => r.key === sheet.rowKey)}
          onPick={pickProduct} onRemove={() => void removeRow()}
          onRemoveDenied={rows.some((r) => r.key === sheet.rowKey && isOfficeRow(r)) ? denyOfficeRow : undefined}
          onCancel={() => {
            const r = rows.find((x) => x.key === sheet.rowKey);
            if (r && !r.readingId && !hasProduct(r)) setLocalRows((m) => ({ ...m, [viewTab.key]: (m[viewTab.key] ?? []).filter((x) => x.key !== r.key) }));
            setSheet(null);
          }}
        />
      )}
      {sheet?.kind === 'history' && (
        <FieldHistoryPanel range={histRange} onRange={setHistRange} entries={history} copy={copy} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === 'sound' && <FieldSoundSettings lang={lang} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'remark' && viewTab && <FieldRemarkSheet value={sheet.value} remarks={sheet.remarks} copy={copy} onDone={(v) => void saveRemark(v)} onCancel={() => setSheet(null)} />}
      {menu === 'menu' && (
        <>
          <button className="fm-dropscrim" tabIndex={-1} aria-label={pc.back} onClick={() => setMenu(null)} />
          <div className="fm-drop" role="menu" data-testid="field-menu-list">
            <div className="mut">{pc.menu}</div>
            {/* 履歴・備考は ⋯ の中（手袋版 ⑦・裁定 116 の位置と 176 ⑥ の「✎ 備考」の位置を覆す）。備考は今の字を小さく添える */}
            <button role="menuitem" onClick={() => { setMenu(null); setSheet({ kind: 'history' }); }} data-testid="field-history">🕘 {copy.history}</button>
            <button role="menuitem" className="two" disabled={locked} onClick={() => { setMenu(null); openRemarkSheet(); }} data-testid="field-remark">
              ✎ {copy.remark}<small className="sub">{liveRemark || copy.remarkPlaceholder}</small>
            </button>
            <button role="menuitem" onClick={() => { setMenu(null); void enterFullscreen(); }}>{pc.fullscreen}</button>
            <button role="menuitem" onClick={() => { setMenu(null); setSheet({ kind: 'sound' }); }} data-testid="field-menu-sound">{FIELD_SOUND_COPY[lang].menuItem}</button>
            {/* 上の段（削除の仲間ではない・D 草稿 ⑦）。来場が無い・切れている・書いている間は押せない */}
            <button role="menuitem" className="two" disabled={!active || !online || busy || creating} onClick={() => void sameCarAgain()} data-testid="field-same-car-again">
              {copy.sameCarAgain}<small className="sub">{copy.sameCarAgainNote}</small>
            </button>
            {/* 確認を切った端末だけ、戻す口を出す（D 草稿 v5） */}
            {skipConfirm && <button role="menuitem" onClick={() => { setSkipConfirm(false); setMenu(null); }} data-testid="field-confirm-delete-on">{copy.confirmBeforeDelete}</button>}
            {/* 「明細をクリア」は削除の仲間として「この来場を削除」の上（第二版 第 3 条）。確認は出さず、下に「元に戻す」 */}
            {canDiscard && (
              <>
                <div className="dv" />
                <button role="menuitem" disabled={locked || busy || !!focus || !clearTargets(rows, (x) => !!viewTab && rowEditable(viewTab, x)).length} onClick={() => void clearItems()} data-testid="field-clear-items">{copy.clearItems}</button>
                <div className="mut">{copy.clearItemsNote}</div>
              </>
            )}
            {/* 下の帯から移した削除（外場改動清单 第 5 条・D 草稿 aft-menu）。差し戻しの間は下の帯の「削除する」がある */}
            {canDiscard && !backFix && (
              <>
                <div className="dv" />
                <button role="menuitem" className="rd" disabled={!online || busy || !!focus} onClick={() => { setMenu(null); askDiscard(); }} data-testid="field-discard">{copy.discard}</button>
                {!skipConfirm && <div className="mut">{copy.discardNote}</div>}
              </>
            )}
            {onLeave && (
              <>
                <div className="dv" />
                <button role="menuitem" className="rd" onClick={() => { setLeaving('idle'); setMenu('leave'); }} data-testid="field-leave">{pc.leave}</button>
                <div className="mut">{pc.leaveNote}</div>
              </>
            )}
          </div>
        </>
      )}
      {langOpen && (
        <>
          {/* 層（.fm-mask/.fm-scrim）の上に出す：幕も一覧も層より上（fm-langscrim / fm-langmenu の z-index） */}
          <button className="fm-dropscrim fm-langscrim" tabIndex={-1} aria-label={pc.back} onClick={() => setLangOpen(false)} />
          <div ref={langListRef} className="fm-drop fm-langmenu" role="menu" data-testid="field-lang-list" style={langAnchor ? { top: langAnchor.top, right: langAnchor.right } : undefined}>
            {FIELD_LANGS.map((l) => (
              <button key={l} role="menuitemradio" aria-checked={l === lang} className={l === lang ? 'on' : ''} onClick={() => { setLang(l); setLangOpen(false); }}>
                {FIELD_LANG_NAME[l]}{l === lang ? <small>✓</small> : null}
              </button>
            ))}
          </div>
        </>
      )}
      {menu === 'leave' && (
        <div className="fm-scrim">
          <div className="fm-dlg" role="dialog" aria-modal="true" aria-label={pc.leaveTitle} data-testid="field-leave-dialog">
            <div className="fm-dlghd"><h3>{pc.leaveTitle}</h3><FieldSheetLang /></div>
            <p>{pc.leaveBody}</p>
            {unsent.length > 0 && (
              <div className="fm-msg warn"><span className="ic">!</span><div>{pc.leaveUnsent} <span className="fm-num">{unsent.map((v) => vehicleLabel(v, copy)).join('・')}</span><small>{pc.leaveUnsentSub}</small></div></div>
            )}
            {/* 最高指示 111: 保存待ち・離脱失敗は釦の上の予約枠に出す（出た瞬間に釦が押し下がらない） */}
            <ReservedSlot heightClass="h-24">
              {busy && leaving !== 'busy' && <div className="fm-msg info" role="status" data-no-jump="reserved" data-testid="field-leave-wait"><span className="fm-spin" /><div>{pc.leaveWaitSave}</div></div>}
              {leaving === 'failed' && <div className="fm-msg err" role="alert" data-no-jump="reserved"><span className="ic">!</span><div>{pc.leaveFailed}</div></div>}
            </ReservedSlot>
            <div className="fm-pbtns">
              <button className="fm-pbtn pri" autoFocus disabled={leaving === 'busy'} onClick={() => setMenu(null)}>{pc.back}</button>
              <button className="fm-pbtn redf" disabled={leaving === 'busy' || busy} onClick={() => void leave()} data-testid="field-leave-yes">{leaving === 'busy' ? pc.leaving : pc.leaveYes}</button>
            </div>
          </div>
        </div>
      )}
      {discardAsk && (() => {
        // ⚠ は開いた時点の事実で決める（框を開いている間に増減して釦が動かないよう・最高指示 111）
        const risks = discardRisks(discardAsk.tab, nowMs, copy);
        const office = !!discardAsk.tab.fromOffice;
        const title = office ? fieldText(copy.discardOfficeTitle, { n: vehicleLabel(discardAsk.tab.vehicleNo, copy) })
          : risks.length > 0 ? fieldText(copy.discardTitle, { n: vehicleLabel(discardAsk.tab.vehicleNo, copy) }) : copy.discardPlain;
        return (
          <div className="fm-scrim">
            <div className="fm-dlg-col">
            <div className="fm-dlg" role="dialog" aria-modal="true" aria-label={title} data-testid="field-discard-dialog">
              <div className="fm-dlghd"><h3>{title}</h3><FieldSheetLang /></div>
              {risks.map((r) => <div key={r} className="fm-msg warn" data-testid="field-discard-risk"><span className="ic">⚠</span><div>{r}</div></div>)}
              <div className="fm-pbtns">
                <label className="fm-skip">
                  <input type="checkbox" checked={discardAsk.skipNext} disabled={discardAsk.busy} onChange={(e) => setDiscardAsk({ ...discardAsk, skipNext: e.target.checked })} data-testid="field-discard-skip" />
                  {copy.skipConfirm}
                </label>
                <button className="fm-pbtn pri" autoFocus disabled={discardAsk.busy} onClick={() => setDiscardAsk(null)} data-testid="field-discard-no">{copy.discardNo}</button>
                <button className="fm-pbtn redf" disabled={discardAsk.busy || !online || discardAsk.error === copy.discardSent} onClick={() => void discardWork(discardAsk.tab, { skipNext: discardAsk.skipNext })} data-testid="field-discard-yes">{office ? copy.discardOfficeYes : copy.discardYes}</button>
              </div>
            </div>
            {/* 失敗は框の下の予約枠（框の外なので框の中に空白を取らない・框と一緒に中央へ置くので、
                画面が低くても ⚠ が折り返しても釦に重ならない・出ても何も動かない・裁定 111） */}
            <div className="fm-dlg-errslot" data-testid="field-discard-errslot">
              {discardAsk.error && <div className="fm-msg err fm-dlg-err" role="alert" data-no-jump="reserved" data-testid="field-discard-error"><span className="ic">!</span><div>{discardAsk.error}</div></div>}
            </div>
            </div>
          </div>
        );
      })()}
      {forced.length > 0 && (
        <div data-no-jump="float" className="fm-forced" role="alert" data-testid="field-forced-printed">
          {forced.map((f) => (
            <div key={f.workId} className="fm-forced-card">
              <div className="fm-forced-line">{fieldText(copy.forcedPrinted, { n: vehicleLabel(f.vehicleNo, copy), time: fieldClockJst(f.printedAt) })}</div>
              {f.unsent > 0 && <div className="fm-forced-line warn" data-testid="field-forced-unsent">{fieldText(copy.forcedUnsent, { count: f.unsent })}</div>}
              <button className="fm-pbtn pri" onClick={() => { port.ackForced?.(f.workId); setForced((fs) => fs.filter((x) => x.workId !== f.workId)); }}>{copy.forcedOk}</button>
            </div>
          ))}
        </div>
      )}
      {toast && (
        <div data-no-jump="float" className="fm-toast" data-testid="field-toast">
          {toast.kind === 'printed' && <>✓ {fieldText(copy.printedToast, { n: vehicleLabel(toast.n, copy) })}<small>{copy.printedToast2}</small></>}
          {toast.kind === 'slip' && <>✓ {fieldText(copy.slipToast, { n: vehicleLabel(toast.n, copy), no: toast.no })}</>}
          {toast.kind === 'deleted' && fieldText(copy.deletedToast, { n: vehicleLabel(toast.n, copy) })}
          {toast.kind === 'adminDeleted' && fieldText(copy.adminDeletedToast, { n: vehicleLabel(toast.n, copy) })}
          {toast.kind === 'officeClosed' && fieldText(copy.officeClosedToast, { n: vehicleLabel(toast.n, copy) })}
          {toast.kind === 'officeRow' && copy.officeRowOnPc}
          {toast.kind === 'candFail' && copy.candFailToast}
          {toast.kind === 'truckValueOnly' && copy.truckValueOnly}
          {toast.kind === 'fromOffice' && fieldText(copy.fromOfficeToast, { n: vehicleLabel(toast.n, copy) })}
        </div>
      )}
      {undoShown && (
        // 浮き層（裁定 111）。15 秒で消える。押せば最近の 1 回だけ戻す（第二版 第 4 条）。層の上には出さない・他を押せば下がる（11-13「不挡手」）
        <div data-no-jump="float" className="fm-undo" role="status" data-testid="field-undo" data-field-undo="">
          <span className="tx">{undo.text}</span>
          <button type="button" className="ub" onClick={() => void runUndo()} data-testid="field-undo-btn">{copy.undo}</button>
        </div>
      )}
      {error && <div data-no-jump="float" className="fm-err" role="alert">{error}</div>}
      {(showSize || demo) && <div className="fm-size" data-testid="field-demo-mark">{demo ? copy.demo : ''}{demo && showSize ? ' · ' : ''}{showSize ? fieldViewportLabel(vp) : ''}</div>}
    </div>
    </FieldLangMenuContext.Provider>
  );
}
