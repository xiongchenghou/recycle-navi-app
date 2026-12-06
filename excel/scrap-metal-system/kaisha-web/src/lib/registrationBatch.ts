import type { CorporationHit } from '../api/lookup';

/**
 * 候補ぜんぶの登録状況を<b>押す前に</b>出すための分け方（大王の裁定 2026-09-16）。
 *
 * <p>登録状況は <b>10 件まとめて 1 回</b>で聞ける（国税庁の上限・後端 {@code MAX_NUMBERS_PER_REQUEST} と同じ）。
 * だから 4 社なら 4 回押させる必要はなく、1 回の通信で 4 社ぶん札が付く。</p>
 *
 * <p>ただし 1 回の検索で無制限に聞くと配額（車道 8/分・1 日 300）を食うので、
 * <b>自動で確かめるのは 30 件まで</b>（＝通信 3 回）。それ以上は画面の釦で明示的に。</p>
 */
export const REG_BATCH_SIZE = 10;
export const AUTO_CHECK_MAX = 30;

/** 10 件ずつに割る。空は返さない */
export function chunkNumbers(numbers: readonly string[], size: number = REG_BATCH_SIZE): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < numbers.length; i += size) out.push(numbers.slice(i, i + size));
  return out;
}

/**
 * いま見えている候補のうち、<b>まだ確かめていない</b>登録番号を上限まで。
 * 重複は 1 回だけ・並びは画面の順（上から確かめたほうが人の期待に合う）。
 */
export function pendingNumbers(
  visible: readonly CorporationHit[],
  known: ReadonlySet<string>,
  max: number = AUTO_CHECK_MAX,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const h of visible) {
    const n = h.registrationNumber;
    if (!n || known.has(n) || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
    if (out.length >= max) break;
  }
  return out;
}
