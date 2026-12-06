import type { PlateLook } from '../api/plateLook';

/**
 * 伝票（タブ）ごとに、最後に読んだ「看车牌」の答えを残す（大王 2026-12-05「按别的标签再切回来，原本被识别到的车牌信息就消失了，车如果动了，就再也找不回来了」）。
 * 別のタブ・別の画面へ行って開単頁が描き直されても、戻れば同じ答えの小窓が出る（hooks/usePlateLook.ts）。
 *
 * 🔴 同じタブを次の客に使い直すとき（クリア・タブリセット・保存後の新規・タブを閉じる）は必ず {@link forgetPlateLook} を呼ぶ。
 * 呼ばないと、前の車の答えの小窓が次の客の伝票の上に戻り、「填入」で別の客が結ばれる（#1933 A 審 R1）。
 * 店の 1 か所に置くのは、ストア（closeTab・resetTabToNew）からも API を引き込まずに呼べるようにするため。
 */
const kept = new Map<string, PlateLook>();
const listeners = new Map<string, Set<() => void>>();

export function keptPlateLook(key: string): PlateLook | null {
  return kept.get(key) ?? null;
}

export function keepPlateLook(key: string, look: PlateLook | null): void {
  if (look && look.id) kept.set(key, look); else kept.delete(key);
}

/** このタブの答えを捨て、開いている小窓も閉じさせる（読みも止める） */
export function forgetPlateLook(key: string): void {
  kept.delete(key);
  listeners.get(key)?.forEach((fn) => fn());
}

/** 描かれている開単頁が「捨てられた」を聞く。戻り値で外す */
export function onPlateLookForgotten(key: string, fn: () => void): () => void {
  let set = listeners.get(key);
  if (!set) { set = new Set(); listeners.set(key, set); }
  set.add(fn);
  return () => {
    const s = listeners.get(key);
    if (!s) return;
    s.delete(fn);
    if (s.size === 0) listeners.delete(key);
  };
}

/** テスト用 */
export function resetKeptPlateLooks(): void { kept.clear(); listeners.clear(); }
