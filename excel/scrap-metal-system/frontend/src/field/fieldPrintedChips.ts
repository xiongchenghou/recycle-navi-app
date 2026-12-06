/**
 * 印刷で閉じた来場の小札「№N 印刷済み」（大王 11-08 卡答「外场标签自动收起，留一句『№N 印刷済み』，历史里能查」・D 手袋版草稿 f-printed）。
 * タブは印刷で消える。その場に点線の小札だけ残し、押せば「履歴」を開く。
 * 残すのは最新の 1 枚・今日（日本時間）の分だけ。札は標签栏の右の幅固定の予約枠に入る（裁定 111：出入りで ＋ やタブを動かさない）ので、
 * 手袋で読める大きさでは 1 枚しか入らない。前の分は「履歴」で見る。
 */
export type FieldPrintedChip = {
  workId: string;
  vehicleNo: string;
  /** 伝票番号（旧い後端は無い → 車番で出す） */
  slipNo: number | null;
  /** この端末が印刷を知った時刻（日を跨いだら消すため） */
  at: number;
};

export const FIELD_PRINTED_CHIP_MAX = 1;

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const jstDay = (ms: number) => new Date(ms + JST_OFFSET_MS).toISOString().slice(0, 10);

/** 新しい札を先頭へ（古いものは押し出す）。同じ来場は 1 枚だけ */
export function addPrintedChip(list: FieldPrintedChip[], chip: FieldPrintedChip): FieldPrintedChip[] {
  return [chip, ...list.filter((c) => c.workId !== chip.workId)].slice(0, FIELD_PRINTED_CHIP_MAX);
}

/** 今日（日本時間）の札だけを、新しい順に */
export function visiblePrintedChips(list: FieldPrintedChip[], nowMs: number): FieldPrintedChip[] {
  const today = jstDay(nowMs);
  return list.filter((c) => jstDay(c.at) === today);
}
