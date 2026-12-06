/**
 * 外場（DT3）の画面寸法 → 版面の段。D 草稿 v5.1「DT3 の寸法対応」の規則をそのまま書いた。
 *
 * - 高さ < 600 → short：層の「取消・決定」を見出しの帯へ上げ、地名・分類番号の格子を詰める（1000×480 で釦が下の帯に潰れた・#1017 Codex P1）
 * - 高さ < 700 → compact：タブ 60・車の行 66・明細行 66（枠 58・10-31 清单 第 2 条）・下の帯 76・備考は車の行の釦へ
 * - 幅 < 1000 → narrow：ダストの欄を一段小さく・折り返さない
 * - 幅 < 1200 → tight：「履歴」は絵だけ・タブ最小 104
 * - 行数は高さで決める（2〜14）。全体を縮小（scale）はしない
 *
 * 🔴 DT3 の実寸は推定（1569×821 / 1333×680 / 1143×566 / 1000×480・縦 941×1449）。実機で量って直すときはここだけ。
 */
export type FieldViewport = {
  width: number;
  height: number;
  compact: boolean;
  /** 高さ < 600（1000×480・1143×566） */
  short: boolean;
  narrow: boolean;
  tight: boolean;
  /** 一画面に見せる明細の行数（足りない分は空行で埋める） */
  rows: number;
};

export const FIELD_ROWS_MIN = 2;
export const FIELD_ROWS_MAX = 14;

export function fieldViewport(width: number, height: number): FieldViewport {
  const w = Number.isFinite(width) && width > 0 ? width : 1280;
  const h = Number.isFinite(height) && height > 0 ? height : 800;
  const compact = h < 700;
  const short = h < 600;
  const narrow = w < 1000;
  const tight = w < 1200;
  // 明細の見出しの帯（品目明細・行を追加）は車の行の右へ移した（外場改動清单 第 2 条）。行は compact でも 66（枠 58）
  const raw = compact
    ? Math.floor((h - 140 - 84 - 32) / 66)
    : Math.floor((h - 178 - 156 - 40) / 66);
  const rows = Math.min(FIELD_ROWS_MAX, Math.max(FIELD_ROWS_MIN, raw));
  return { width: w, height: h, compact, short, narrow, tight, rows };
}

/** 画面の隅に小さく出す実寸（DT3 で量るため）。例「1333×680 cmp·tight 7行」 */
export function fieldViewportLabel(v: FieldViewport): string {
  const flags = [v.compact ? 'cmp' : '', v.short ? 'sht' : '', v.narrow ? 'nar' : '', v.tight ? 'tight' : ''].filter(Boolean).join('·');
  return `${Math.round(v.width)}×${Math.round(v.height)}${flags ? ` ${flags}` : ''} ${v.rows}行`;
}

/**
 * 明細の寸法（v2・裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq・DT3 1200×719）:
 * 明細は 216〜594（上＝車卡の帯 92＋車の段 100〜204＋12・下＝送信の帯の上 596 まで）、格 116・間 10（1 行 126）、内側の余白なし。
 * 箱の高さ 378＝126×3 で 3 行ちょうど（旧: 手套版 11-10 の 168〜576・行 120・間 12）。
 */
export const FIELD_GLOVE = { row: 116, gap: 10, top: 216, bottom: 125, pad: 0 } as const;

/** 手套版で一度に見せる明細の行数（DT3 は 3）。低い窓でも 2 行は出す。rowPx: 主釦が収まらない時に行を 116 へ退く用 */
export function fieldGloveRows(height: number, rowPx: number = FIELD_GLOVE.row): number {
  const room = height - FIELD_GLOVE.top - FIELD_GLOVE.bottom - FIELD_GLOVE.pad + FIELD_GLOVE.gap;
  return Math.min(FIELD_ROWS_MAX, Math.max(FIELD_ROWS_MIN, Math.floor(room / (rowPx + FIELD_GLOVE.gap))));
}
