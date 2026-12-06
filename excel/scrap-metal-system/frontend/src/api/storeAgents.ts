import client from './client';
import type { IssuedTerminalCode, OpenTerminalCode } from './counterTerminals';

/**
 * 設定 → 店舗アプリ（V212〔仮番〕・大王 2026-11-11 設計草稿 v1）。{@code /store-agents}。全部 ADMIN だけ。
 *
 * <p>🔴 暗証番号の値はどの応答にも無い —— {@code secretsSet} は「設定済みの名前」だけ。
 * 入れるときは {@link storeAgentApi.setSecret} で送るだけで、送った値は画面の state にも残さない。</p>
 *
 * ⚠️ 後端は `non_null` なので null の項目は応答から消える。型は optional。
 */

export interface StoreModuleConfig {
  enabled?: boolean | null;
  settings?: Record<string, string> | null;
}

export interface StoreModuleStatus {
  state?: string | null;
  message?: string | null;
}

export interface StoreAgentRow {
  id: string;
  name: string;
  status: 'ACTIVE' | 'REVOKED' | string;
  online: boolean;
  registeredAt?: string | null;
  registeredBy?: string | null;
  rekeyedAt?: string | null;
  lastSeenAt?: string | null;
  revokedAt?: string | null;
  revokedReason?: string | null;
  agentVersion?: string | null;
  configRevision?: number | null;
  modules?: Record<string, StoreModuleConfig> | null;
  moduleStatus?: Record<string, StoreModuleStatus> | null;
  /** 暗証番号が入っている名前（値は無い） */
  secretsSet?: Record<string, string[]> | null;
  /** 保存してあるが今の鍵で読めない名前（鍵を替えた・別の行の暗号文）。代理には渡らないので入れ直す */
  secretsUnreadable?: Record<string, string[]> | null;
  /** いまこの PC が租約を持っているモジュール */
  leasedModules?: string[] | null;
}

export interface StoreAgentOverview {
  /** サーバーに STORE_AGENT_SECRET_KEY があるか（無ければ暗証番号を保存できない） */
  secretKeyConfigured: boolean;
  heartbeatSeconds: number;
  terminals: StoreAgentRow[];
  openCodes: OpenTerminalCode[];
}

export const storeAgentApi = {
  overview: async (): Promise<StoreAgentOverview> => {
    const { data } = await client.get<StoreAgentOverview>('/store-agents');
    return { ...data, terminals: data.terminals ?? [], openCodes: data.openCodes ?? [] };
  },
  /** 「＋ この PC を追加」の 6 桁 */
  registerCode: async (): Promise<IssuedTerminalCode> =>
    (await client.post<IssuedTerminalCode>('/store-agents/register-code')).data,
  /** 「別の PC へ移す」の 6 桁（新しい PC で打つと、この行の設定のまま鍵が替わる） */
  moveCode: async (id: string): Promise<IssuedTerminalCode> =>
    (await client.post<IssuedTerminalCode>(`/store-agents/${id}/move-code`)).data,
  cancelCode: (codeId: string) => client.post<void>(`/store-agents/codes/${codeId}/cancel`),
  saveModules: (id: string, modules: Record<string, StoreModuleConfig>) =>
    client.put<void>(`/store-agents/${id}/modules`, { modules }),
  /** 空の value は消す。応答に値は返らない */
  setSecret: (id: string, module: string, name: string, value: string) =>
    client.put<void>(`/store-agents/${id}/secret`, { module, name, value }),
  copyFrom: (id: string, sourceId: string) => client.post<void>(`/store-agents/${id}/copy-from/${sourceId}`),
  revoke: (id: string, reason?: string) => client.post<void>(`/store-agents/${id}/revoke`, { reason }),
};
