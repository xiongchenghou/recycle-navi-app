import { create } from 'zustand';
import client from '../api/client';

/**
 * 後端の外場開関（`app.field.enabled`・既定 false）を、画面側が一度だけ実測して持つ。
 *
 * <p>開関が閉じている間、後端は外場の controller 自体を作らない（ConditionalOnProperty）ので
 * `GET /field-shifts` は 200 にならない。**200 のときだけ「開いている」**とみなし、
 * 404・403・通信失敗・未実測はすべて閉じている側（fail-closed）に倒す。
 * メニュー項目だけを隠すための値で、権限判定ではない（権限は後端と RequireRole が持つ）。</p>
 */
export type FieldFeatureStatus = 'unknown' | 'on' | 'off';

interface FieldFeatureState {
  status: FieldFeatureStatus;
  /** 実測した利用者。別の利用者に替わったら測り直す。 */
  key: string | null;
  probe: (key: string) => Promise<void>;
  reset: () => void;
}

let inFlightKey: string | null = null;

export const useFieldFeatureStore = create<FieldFeatureState>((set, get) => ({
  status: 'unknown',
  key: null,
  probe: async (key) => {
    if (inFlightKey === key) return;
    if (get().key === key && get().status !== 'unknown') return;
    inFlightKey = key;
    set({ status: 'unknown', key });
    let status: FieldFeatureStatus = 'off';
    try {
      const res = await client.get('/field-shifts', {
        params: { state: 'OPEN', limit: 1 },
        timeout: 8000,
        // 401 でもログアウトさせない・4xx を例外にしない（開関の実測であって業務の読み取りではない）
        skipAuthRedirect: true,
        validateStatus: () => true,
        responseType: 'text',
        transformResponse: [(value: unknown) => value],
      });
      if (res.status === 200) status = 'on';
    } catch {
      status = 'off';
    } finally {
      if (inFlightKey === key) inFlightKey = null;
    }
    // 測っている間に利用者が替わった／ログアウトした結果は捨てる
    if (get().key === key) set({ status });
  },
  reset: () => {
    inFlightKey = null;
    set({ status: 'unknown', key: null });
  },
}));
