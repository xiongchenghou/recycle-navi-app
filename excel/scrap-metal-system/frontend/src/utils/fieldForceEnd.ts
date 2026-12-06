import { fieldSharedWorkApi } from '../api/fieldSharedWork';

/**
 * 管理者の「外場来場を強制削除」（大王 2026-10-12）。判断は後端（ADMIN だけ・伝票に結び付いた作業は拒否）。
 * ここは結果を 3 つに分けて画面へ返すだけ。
 */
export type ForceEndOutcome = 'ended' | 'hasSlip' | 'failed';

/** この PC が外場の班次へ登録した deviceKey（フックが sessionStorage に持つ `field-viewer/1:{actor}:{mode}:{shiftId}`）。無ければ null */
export function fieldDeviceKeyFor(actor: number | null, shiftId: string, storage: Pick<Storage, 'length' | 'key' | 'getItem'> = sessionStorage): string | null {
  if (actor === null) return null;
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || !key.startsWith(`field-viewer/1:${actor}:`) || !key.endsWith(`:${shiftId}`)) continue;
      const value = JSON.parse(storage.getItem(key) ?? 'null');
      if (value && typeof value.deviceKey === 'string' && value.deviceKey) return value.deviceKey;
    }
  } catch {
    return null;
  }
  return null;
}

function codeOf(error: unknown): string | undefined {
  return (error as { response?: { data?: { error?: { code?: string } } } })?.response?.data?.error?.code;
}

export async function forceEndFieldWork(
  deviceKey: string,
  workId: string,
  api: Pick<typeof fieldSharedWorkApi, 'adminEnd'> = fieldSharedWorkApi,
): Promise<ForceEndOutcome> {
  try {
    await api.adminEnd(deviceKey, workId);
    return 'ended';
  } catch (error) {
    const code = codeOf(error);
    if (code === 'ALREADY_FINAL') return 'ended';   // もう終わっている（外場が先に削除した等）。目的は達している
    if (code === 'WORK_HAS_ASSOCIATIONS') return 'hasSlip';
    return 'failed';
  }
}
