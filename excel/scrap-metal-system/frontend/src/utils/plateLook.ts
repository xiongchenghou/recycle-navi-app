import type { PlateLook, PlateLookState } from '../api/plateLook';
import type { TranslationKey } from '../i18n/types';
import { plateKey } from './yardArrival';

/**
 * 「看车牌」の小窓に何を出し、押したら伝票へ何を書くか（大王 2026-11-25・草稿 8mPJ6PHR4LGMuya7x5AJ21 の 9 つの顔）。
 * 🔴 書くのは人が押したときだけ。打ってある格は「車号を替える」を押したとき以外は変えない・読めない格は空けたまま（当てない）。
 */
export interface LookSlip { plateNo: string; region: string; classNo: string; kana: string }

export type LookMode = 'fill' | 'detail' | 'change' | 'none';
export type LookCellState = 'ok' | 'same' | 'miss' | 'diff' | 'wait' | 'blank';
export type LookTone = 'ok' | 'warn' | 'bad' | 'mut';
export interface LookCell { key: 'region' | 'classNo' | 'kana' | 'plateNo'; value: string; state: LookCellState }
/** 伝票へ書く値。undefined の欄は触らない・'' は空にする（車号を替えたとき前の車の詳細を残さない） */
export interface LookWrite { plateNo?: string; region?: string; classNo?: string; kana?: string }
export interface LookText { key: TranslationKey; vars?: Record<string, string | number> }
export interface LookView {
  mode: LookMode;
  tone: LookTone;
  message: LookText;
  /** PART で読めなかった欄（文の {cells} へ呼ぶ側が字にして入れる） */
  missing: LookCell['key'][];
  action: LookText;
  canFill: boolean;
  cells: LookCell[];
  write: LookWrite;
}

const DETAIL = ['region', 'classNo', 'kana'] as const;
const CELLS = [...DETAIL, 'plateNo'] as const;
const FILL: LookText = { key: 'ui.yard.look.fill' };

/** 読み取りが決まったか（READING だけが途中） */
export const lookRunning = (look: PlateLook | null): boolean => look?.state === 'READING';

/**
 * F8／F9 で大秤の重さを取った瞬間、「看车牌」も一緒に押すか（大王 2026-11-30 問答卡「弹小窗等店员点填入（推荐）」）。
 * 押すのは釦が見えて押せる・車号がまだ空・小窓が開いていない・大秤カメラの自動読み取り（F8 で直接書く経路）が切のときだけ。
 * 🔴 書くのは今までどおり小窓の「填入」を人が押したときだけ。
 */
export interface ScalePressLookInput {
  /** 表に出ている PC の画面 */
  active: boolean;
  /** 「看车牌」の釦が出ていて押せる（使えない・鍵の掛かった伝票では false） */
  buttonReady: boolean;
  plateNo: string;
  /** 小窓がもう開いている（読み中・結果を見ている） */
  lookOpen: boolean;
  /** 来車の読み取りが入っている（F8 がそちらで車号を書く＝二重に撮らない） */
  scaleReadEnabled: boolean;
}
export function shouldLookOnScalePress(i: ScalePressLookInput): boolean {
  return i.active && i.buttonReady && i.plateNo.trim() === '' && !i.lookOpen && !i.scaleReadEnabled;
}

const isAnswer = (s: PlateLookState) => s === 'FULL' || s === 'PART' || s === 'SPLIT';
const NO_ANSWER: Partial<Record<PlateLookState, { key: TranslationKey; tone: LookTone }>> = {
  UNSURE: { key: 'ui.yard.look.msg.unsure', tone: 'warn' },
  NONE: { key: 'ui.yard.look.msg.none', tone: 'mut' },
  FORKLIFT: { key: 'ui.yard.look.msg.forklift', tone: 'mut' },
  OFFLINE: { key: 'ui.yard.look.msg.offline', tone: 'bad' },
  LIMIT: { key: 'ui.yard.look.msg.limit', tone: 'bad' },
  STOPPED: { key: 'ui.yard.look.msg.stopped', tone: 'mut' },
};

function valuesOf(look: PlateLook) {
  return {
    region: look.region ?? '', classNo: look.classNo ?? '', kana: look.kana ?? '',
    plateNo: look.plateNo ? plateKey(look.plateNo) : '',
  };
}

/** 窓の 1 枚。look が null（押した直後でまだ返っていない）は「読んでいる」と同じ顔 */
export function plateLookView(look: PlateLook | null, slip: LookSlip): LookView {
  const channels = (look?.cameras ?? []).map((c) => c.channel);
  const blank = (state: LookCellState): LookCell[] => CELLS.map((key) => ({ key, value: '', state }));
  const none = (message: LookText, tone: LookTone, cells: LookCell[]): LookView =>
    ({ mode: 'none', tone, message, missing: [], action: FILL, canFill: false, cells, write: {} });

  if (!look || look.state === 'READING') {
    const v = look ? valuesOf(look) : null;
    return none(
      channels.length > 0 ? { key: 'ui.yard.look.msg.reading', vars: { channels: channels.join('・') } } : { key: 'ui.yard.look.msg.start' },
      'mut',
      CELLS.map((key) => ({ key, value: v?.[key] ?? '', state: v?.[key] ? 'wait' : 'blank' })),
    );
  }
  const v = valuesOf(look);
  if (!isAnswer(look.state) || !v.plateNo) {
    const m = NO_ANSWER[look.state] ?? { key: 'ui.yard.look.msg.unsure' as TranslationKey, tone: 'warn' as LookTone };
    return none({ key: m.key }, m.tone, blank(look.state === 'UNSURE' ? 'miss' : 'blank'));
  }

  const mine = slip.plateNo ? plateKey(slip.plateNo) : '';
  const missing = DETAIL.filter((k) => !v[k]);
  const change = mine !== '' && mine !== v.plateNo;
  // 打ってある詳細と違う（車号を替えるときは前の車の詳細なので比べない）
  const clash = change ? [] : DETAIL.filter((k) => v[k] && slip[k] && slip[k] !== v[k]);
  const write: LookWrite = {};
  if (change) {
    write.plateNo = v.plateNo;
    DETAIL.forEach((k) => { write[k] = v[k]; });
  } else {
    if (!mine) write.plateNo = v.plateNo;
    DETAIL.forEach((k) => { if (v[k] && !slip[k]) write[k] = v[k]; });
  }
  const mode: LookMode = change ? 'change' : mine ? 'detail' : 'fill';
  const canFill = Object.keys(write).length > 0;
  const cells: LookCell[] = CELLS.map((key) => {
    if (key === 'plateNo') return { key, value: v.plateNo, state: change ? 'diff' : mine ? 'same' : 'ok' };
    return { key, value: v[key], state: !v[key] ? 'miss' : clash.includes(key) ? 'diff' : 'ok' };
  });

  const sub = look.cameras.find((c) => !c.primary)?.channel;
  const agreedBoth = look.cameras.length > 1 && look.cameras.every((c) => c.plateNo && plateKey(c.plateNo) === v.plateNo);
  // 取り違えに近い順に 1 つだけ言う
  const say = (): { message: LookText; tone: LookTone } => {
    if (change) return { message: { key: 'ui.yard.look.msg.other', vars: { mine, car: v.plateNo } }, tone: 'bad' };
    if (clash.length > 0) return { message: { key: 'ui.yard.look.msg.detailClash' }, tone: 'bad' };
    if (look.single) return { message: { key: 'ui.yard.look.msg.single' }, tone: 'warn' };
    if (look.state === 'SPLIT') return { message: { key: 'ui.yard.look.msg.split', vars: { channel: sub ?? '' } }, tone: 'warn' };
    if (look.differs) return { message: { key: 'ui.yard.look.msg.differs' }, tone: 'warn' };
    if (missing.length > 0) return { message: { key: 'ui.yard.look.msg.part' }, tone: 'warn' };
    if (mine) return { message: { key: 'ui.yard.look.msg.same' }, tone: 'ok' };
    if (look.fromHistory) return { message: { key: 'ui.yard.look.msg.history' }, tone: 'ok' };
    if (agreedBoth) return { message: { key: 'ui.yard.look.msg.both' }, tone: 'ok' };
    return { message: { key: 'ui.yard.look.msg.ok' }, tone: 'ok' };
  };
  const action: LookText = mode === 'change' ? { key: 'ui.yard.look.change', vars: { car: v.plateNo } }
    : mode === 'detail' ? { key: 'ui.yard.look.fillDetail' }
      : missing.length > 0 ? { key: 'ui.yard.look.fillPart' } : FILL;
  return { mode, ...say(), missing, action, canFill, cells, write };
}

/** 「HH:mm:ss」。読めなければ空 */
export function lookClock(at: string | null | undefined): string {
  return /T(\d{2}:\d{2}:\d{2})/.exec(String(at ?? ''))?.[1] ?? '';
}

/**
 * 2 号（車頭）と 7 号（車尾）の絵を<b>両方とも欠けず・灰の帯なしで</b>並べる（大王 2026-12-04 問答卡「两张都完整显示」・草稿 v3）。
 * 絵の枠は 16:9（NVR の主ストリームは横 3,840・4K）。枠の大きさは状態で変えない（裁定 111）。
 * 窓 = 左右の余白 12 + 絵 288 + 間 8 + 絵 288 + 12 ／ 頭 36 + 上 10 + 絵 162 + 間 8 + 格 56 + 下 10 + 足 48。
 */
export const LOOK_PIC_W = 288;
export const LOOK_PIC_H = 162;
export const LOOK_CELL_H = 56;
export const LOOK_WINDOW_W = 12 + LOOK_PIC_W + 8 + LOOK_PIC_W + 12;
export const LOOK_WINDOW_H = 36 + 10 + LOOK_PIC_H + 8 + LOOK_CELL_H + 10 + 48;
const GAP = 14;

/**
 * 窓の置き場（画面に固定・何も押し下げない＝裁定 111）。
 * 右の柱（新しい配置）: 柱の左隣・明細の 1 行目の下（秤の数字・車号・客・1 行目を隠さない）。
 * 元の配置: 秤台条の下・釦の右端に揃える。どちらも無ければ（大秤 OFF で快捷键）車号の欄の下。
 */
export function lookWindowPos(
  a: { rail?: DOMRect | null; row?: DOMRect | null; button?: DOMRect | null; plate?: DOMRect | null },
  screen: { width: number; height: number },
): { left: number; top: number } {
  const clamp = (left: number, top: number) => ({
    left: Math.max(8, Math.min(left, screen.width - LOOK_WINDOW_W - 8)),
    top: Math.max(8, Math.min(top, screen.height - LOOK_WINDOW_H - 8)),
  });
  if (a.rail) return clamp(a.rail.left - GAP - LOOK_WINDOW_W, (a.row?.bottom ?? a.rail.top) + 6);
  if (a.button) return clamp(a.button.right - LOOK_WINDOW_W, a.button.bottom + 6);
  return clamp(a.plate?.left ?? 8, (a.plate?.bottom ?? 8) + 4);
}
