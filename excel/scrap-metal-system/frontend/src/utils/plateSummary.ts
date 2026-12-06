/**
 * 手機の顧客詳細で車牌を「畳んで出す」ための 4 格。
 *
 * 背景（大王が実機で指摘、2026-08-16）: 顧客詳細では地域 16 / 分類番号 8 / かな 40 余りの
 * 選択肢が**常に全部開いていた**。375px では車牌カードの右 180px しか無く、
 * 選択肢が 1 列ずつ縦に積まれて画面 2 つ分の高さになっていた。
 *
 * 方向 B（大王採択）: 既定はこの 4 格だけ。押した 1 つだけを下に開く。
 *
 * 空欄の見せ方は [[plateFace]] の点線ゴースト（2026-08-15 に大王が選んだ形）と揃える。
 * 「—」の 1 文字に戻すと、**在るのに無いように見える**状態へ逆戻りする。
 */
import { PLATE_SLOT_GHOST, isPlateSlotFilled } from './plateFace';

export type PlateSummaryKey = 'region' | 'plateClass' | 'plateKana' | 'plateNo';

export interface PlateSummaryCell {
  key: PlateSummaryKey;
  /** 見出し。短さが命 — 4 格が 375px に並ぶ */
  label: string;
  /** 入っている値。空なら '' */
  value: string;
  /** 空欄のときに薄く出す例示 */
  ghost: string;
  filled: boolean;
}

const LABEL: Record<PlateSummaryKey, string> = {
  region: '地域',
  plateClass: '分類',
  plateKana: 'かな',
  plateNo: '番号',
};

export interface PlateSummaryInput {
  region?: string | null;
  plateClass?: string | null;
  plateKana?: string | null;
  plateNo?: string | null;
}

/** 4 格を作る。順序は車牌の読み順（地域 → 分類 → かな → 番号）で固定。 */
export function plateSummaryCells(src: PlateSummaryInput): PlateSummaryCell[] {
  const order: PlateSummaryKey[] = ['region', 'plateClass', 'plateKana', 'plateNo'];
  return order.map((key) => {
    const raw = src[key] ?? '';
    const value = String(raw).trim();
    return {
      key,
      label: LABEL[key],
      value,
      ghost: PLATE_SLOT_GHOST[key],
      filled: isPlateSlotFilled(value),
    };
  });
}

/**
 * まだ埋まっていない項目の数。
 * 大王が「空いた時間にまとめて補う」と決めた作業の進み具合がこれで一目で分かる。
 */
export function plateMissingCount(src: PlateSummaryInput): number {
  return plateSummaryCells(src).filter((c) => !c.filled).length;
}

/**
 * 4 格のどれを開いているかを切り替える。同じものを押したら閉じる（トグル）。
 * **一度に 1 つしか開かない** — 全部開くのが元の不具合だった。
 */
export function toggleSummaryOpen(
  current: PlateSummaryKey | null,
  pressed: PlateSummaryKey
): PlateSummaryKey | null {
  return current === pressed ? null : pressed;
}
