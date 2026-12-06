import type { ScaleHistoryCam, ScaleHistoryRow, ScaleHistorySlipLine } from '../api/scaleHistory';
import type { TranslationKey } from '../i18n';

/**
 * 大秤の読数に付いた「その時に秤の上にいたとカメラが見た車」の出し方（大王 2026-11-24 問答卡）。
 * 判定は全部ここ（JSX に条件を埋めない）。ナンバーを決めるのは車牌の窓（yard の scaleAt）で、ここは写すだけ。
 *
 * - SOLID＝2 台一致、または 1 台で 2 枚とも同じ（11-27）・四要素揃い →「📷1234」
 * - WEAK＝読めたが弱い →「📷1234?」（淡い色）
 * - UNPLATED＝板が無い（叉車・台車）→「📷板なし」
 * - UNREAD＝まだ読んでいない →「📷待読」（灰色・杂项に数えない）
 * - AMBIGUOUS＝2 台が違う番号 →「📷読み違い」
 * - NONE・届かない →何も出さない（席は空けたまま・裁定 111）
 */

export type CamTone = 'solid' | 'weak' | 'muted' | 'warn';
export interface CamLabel { key: TranslationKey; params?: Record<string, string>; tone: CamTone; plate: string | null }

/** 4 桁の番号から数字だけを取り、先頭の 0 を落とす（「0123」と「・123」を同じ車に見る）。後端 ScaleHistoryQueryService.digits と同じ口径 */
export function camDigits(v: string | null | undefined): string {
  return (v ?? '').replace(/[^0-9]/g, '').replace(/^0+(?=.)/, '');
}

const plateOf = (c: ScaleHistoryCam): string | null => {
  const d = camDigits(c.plateNo);
  return d ? d : null;
};

export function camLabel(c: ScaleHistoryCam | null | undefined): CamLabel | null {
  if (!c) return null;
  switch (c.state) {
    case 'SOLID': {
      const p = plateOf(c);
      return p ? { key: 'scaleHistory.cam.plate', params: { p }, tone: 'solid', plate: p } : null;
    }
    case 'WEAK': {
      const p = plateOf(c);
      return p ? { key: 'scaleHistory.cam.weak', params: { p }, tone: 'weak', plate: p } : null;
    }
    case 'UNPLATED': return { key: 'scaleHistory.cam.unplated', tone: 'muted', plate: null };
    case 'UNREAD': return { key: 'scaleHistory.cam.unread', tone: 'muted', plate: null };
    case 'AMBIGUOUS': return { key: 'scaleHistory.cam.ambiguous', tone: 'warn', plate: null };
    default: return null;
  }
}

/** 地域・分類・かなまで読めていれば 1 行に並べる（詳細欄の説明用）。番号だけなら番号だけ */
export function camFullText(c: ScaleHistoryCam | null | undefined): string | null {
  if (!c || (c.state !== 'SOLID' && c.state !== 'WEAK')) return null;
  const p = (c.plateNo ?? '').trim();
  if (!p) return null;
  const head = [c.region, c.classNo, c.kana].map((x) => (x ?? '').trim()).filter(Boolean).join(' ');
  const body = head ? `${head} ${p}` : p;
  return c.state === 'WEAK' ? `${body} ?` : body;
}

/**
 * 「车牌（摄像头读的）」列（12-05 裁定 347〔仮番〕・D 稿 HAU5）に並べる要素。読めた要素だけ・欠けた要素は null（画面は「·」）。
 * F8・看车牌は読めた組だけ書く（例: 番号だけ）ので、番号が無くても地名だけ読めていれば返す。SOLID・WEAK だけ（読み違い・板なし・待読は {@link camLabel} の札）
 */
export interface CamPlateParts { region: string | null; classNo: string | null; kana: string | null; no: string | null; weak: boolean }
const part = (v: string | null | undefined): string | null => {
  const s = (v ?? '').trim();
  return s ? s : null;
};
export function camPlateParts(c: ScaleHistoryCam | null | undefined): CamPlateParts | null {
  if (!c || (c.state !== 'SOLID' && c.state !== 'WEAK')) return null;
  const p: CamPlateParts = { region: part(c.region), classNo: part(c.classNo), kana: part(c.kana), no: part(c.plateNo), weak: c.state === 'WEAK' };
  return p.region || p.classNo || p.kana || p.no ? p : null;
}

/**
 * 車牌が「挂了」読数（硬约束 d「挂了车牌的那一笔不默认藏」）。読めた要素がある（SOLID・WEAK）か、読んだが 2 台が食い違った（AMBIGUOUS）。
 * 待読（UNREAD）・進場なし（NONE）・板なし（UNPLATED）は車牌が挂かっていない —— 秤の 700kg 以上には全部待読の行が付くので、ここに入れると畳む意味が無くなる
 */
export function camHasPlate(c: ScaleHistoryCam | null | undefined): boolean {
  return !!c && (c.state === 'AMBIGUOUS' || camPlateParts(c) != null);
}

/** 誰が読んだかの札。F8＝店員が F8・看车牌で読んだ（青）／自動＝来場の自動読み・看车牌の先読み（灰）。車牌が挂かっていない・旧い後端（source なし）は出さない */
export type CamSourceTag = 'f8' | 'auto';
export function camSourceTag(c: ScaleHistoryCam | null | undefined): CamSourceTag | null {
  if (!c || !camHasPlate(c)) return null;
  if (c.source === 'F8') return 'f8';
  if (c.source === 'YARD' || c.source === 'PREFETCH') return 'auto';
  return null;
}

const RANK: Record<ScaleHistoryCam['state'], number> = { SOLID: 0, WEAK: 1, AMBIGUOUS: 2, UNPLATED: 3, UNREAD: 4, NONE: 5 };

/** 一趟の行に出す 1 つ。総重量と空車で見えた物のうち確かな方（同じなら総重量＝先に読んだ方） */
export function tripCam(gross: ScaleHistoryCam | null | undefined, tare: ScaleHistoryCam | null | undefined): ScaleHistoryCam | null {
  const g = gross && gross.state !== 'NONE' ? gross : null;
  const w = tare && tare.state !== 'NONE' ? tare : null;
  if (!g) return w;
  if (!w) return g;
  return RANK[w.state] < RANK[g.state] ? w : g;
}

/**
 * 伝票の車番と違うカメラの車番（SOLID だけ・総重量を先に）。後端 ScaleHistoryQueryService.plateDiff と同じ口径 ——
 * どちらかに数字が無ければ違うとは言わない。違う物が無ければ null
 */
export function diffCam(slipPlate: string | null | undefined, gross: ScaleHistoryCam | null | undefined, tare: ScaleHistoryCam | null | undefined): ScaleHistoryCam | null {
  const mine = camDigits(slipPlate);
  if (!mine) return null;
  for (const c of [gross, tare]) {
    if (c?.state !== 'SOLID') continue;
    const d = camDigits(c.plateNo);
    if (d && d !== mine) return c;
  }
  return null;
}

/** 一趟の行・詳細に出す 1 つ。車番が違う趟は「違う」と言った根拠の読数を出す（同じ等級でも総重量を選ばない） */
export function shownTripCam(slipPlate: string | null | undefined, gross: ScaleHistoryCam | null | undefined, tare: ScaleHistoryCam | null | undefined): ScaleHistoryCam | null {
  return diffCam(slipPlate, gross, tare) ?? tripCam(gross, tare);
}

/** 総重量と空車でカメラが別の車を見た（両方とも SOLID で番号が違う）。開単頁の黄色と同じ判定 */
export function camSwapped(gross: ScaleHistoryCam | null | undefined, tare: ScaleHistoryCam | null | undefined): boolean {
  if (gross?.state !== 'SOLID' || tare?.state !== 'SOLID') return false;
  const a = camDigits(gross.plateNo);
  const b = camDigits(tare.plateNo);
  return !!a && !!b && a !== b;
}

/**
 * 車番で探したとき、伝票の車番では引けずカメラだけが見た読数（未開単・伝票の車番の打ち違い）。
 * 伝票の行がもう使っている読数と、伝票の車番が同じ読数は伝票の行の側に出ているので外す（二重に出さない）
 */
export function camOnlyRows(rows: readonly ScaleHistoryRow[], lines: readonly ScaleHistorySlipLine[], plate: number | string): ScaleHistoryRow[] {
  const want = camDigits(String(plate));
  const used = new Set<number>();
  for (const l of lines) {
    if (l.gross?.readingId != null) used.add(l.gross.readingId);
    if (l.tare?.readingId != null) used.add(l.tare.readingId);
  }
  const seen = new Set<number>();
  return rows.filter((r) => {
    if (seen.has(r.id) || used.has(r.id)) return false;
    seen.add(r.id);
    return !(want && camDigits(r.plate) === want);
  });
}
