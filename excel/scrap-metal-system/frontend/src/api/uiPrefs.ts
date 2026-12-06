import client from './client';

/**
 * 操作員ごとの画面の好み（後端 `/ui-prefs/{key}`・本人の分だけ・key は後端の白名単）。
 * 値が無いとき GET は 204 で、ここでは `null` を返す。
 */
export const uiPrefsApi = {
  get: async (key: string): Promise<unknown | null> => {
    const res = await client.get<{ key: string; value: unknown; updatedAt: string } | ''>(`/ui-prefs/${encodeURIComponent(key)}`);
    if (res.status === 204 || !res.data || typeof res.data !== 'object') return null;
    return res.data.value ?? null;
  },
  /** 後に書いたものが勝つ。value は JSON object（16KB まで） */
  put: (key: string, value: object) =>
    client.put<{ updatedAt: string }>(`/ui-prefs/${encodeURIComponent(key)}`, { value }),
};
