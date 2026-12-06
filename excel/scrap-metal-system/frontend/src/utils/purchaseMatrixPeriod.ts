/**
 * 仕入記録の期間まわりの純関数。
 *
 * <p>判断を JSX に直書きしない（並行窓口の作法⑦）。ここに置いた分だけ vitest で固定できる。</p>
 *
 * <p><b>`now` は必ず引数で受け取る</b> —— 実時計を直接掴むとテストが実行日に依存して壊れる
 * （`cashLedgerPending.selectPendingSlips` と同じ流儀）。</p>
 */

/** `YYYY-MM-DD`。`toISOString()` は UTC へ倒すので使わない（JST の午前中が前日になる） */
function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export type PeriodPreset = 'thisMonth' | 'lastMonth' | 'thisYear' | 'last30';

export interface PeriodRange {
  dateFrom: string;
  dateTo: string;
}

/**
 * 期間プリセット。終了日は「今日」を超えない —— 未来日を指定しても集計は空になるだけで、
 * 画面には「データが無い」としか出ない（先月だけは月末で閉じる。過ぎた月なので今日を跨がない）。
 */
export function periodPresetRange(preset: PeriodPreset, now: Date): PeriodRange {
  const today = ymd(now);
  switch (preset) {
    case 'thisMonth':
      return { dateFrom: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), dateTo: today };
    case 'lastMonth': {
      const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      // 「0 日」は前月末日。月末が28/29/30/31 のどれでも自前で判定しない
      const last = new Date(now.getFullYear(), now.getMonth(), 0);
      return { dateFrom: ymd(first), dateTo: ymd(last) };
    }
    case 'thisYear':
      return { dateFrom: ymd(new Date(now.getFullYear(), 0, 1)), dateTo: today };
    case 'last30': {
      const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
      // 既定(直近14日 = daysAgoStr(13)→today)と同じ「両端を含めて N 日」の数え方
      return { dateFrom: ymd(from), dateTo: today };
    }
  }
}

/**
 * 取引履歴のアーカイブ退避日（2026-09-01）。
 *
 * <p>この日に本番の 65 表 / 136,539 行が `archive_20260901` スキーマへ移され、
 * 画面・API・統計は `public` しか見ない。つまり<b>これより前の期間を指定すると、
 * 壊れているのではなく仕様として空表になる</b>。無言で空を返すと利用者は不具合と読むので、
 * 画面はこの境界を跨いだときだけ注記を出す。</p>
 *
 * <p>ハードコードを1箇所に閉じ込めるための定数 —— 将来アーカイブを引けるようにするか、
 * 別の退避を行ったときに直す場所がここだけになる。</p>
 */
export const ARCHIVE_FLOOR_DATE = '2026-09-01';

/** 選んだ期間がアーカイブ境界より前へ踏み込んでいるか（＝注記を出すか） */
export function crossesArchiveFloor(dateFrom: string, floor: string = ARCHIVE_FLOOR_DATE): boolean {
  return dateFrom < floor;
}
