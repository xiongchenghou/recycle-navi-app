import type { ScannerStatus } from '../api/types';
import type { HealthResult } from '../scan/ScannerBackend';

/**
 * 代理が「いま自分はどういう状態か」を1か所で持つ。poll の本文はここから作る。
 *
 * 🔴 `OFFLINE` は存在しない。オフラインは **poll が届いていない**というサーバ側の推論であって、
 * poll できている代理は定義上オフラインではない。`ScannerStatus` の型に無いので送りようがない。
 */

/** 最後に成功した健全性確認が有効な時間。 */
export const HEALTH_TTL_MS = 60_000;

export interface AgentState {
  isBusy(): boolean;
  setBusy(busy: boolean): void;
  noteHealth(health: HealthResult, at: number): void;
  scannerStatus(at: number): ScannerStatus;
  scannerModel(): string | undefined;
  healthDetail(): string | undefined;
  appliedConfigVersion(): number | undefined;
  configError(): string | undefined;
  noteConfigApplied(version: number): void;
  noteConfigError(error: string): void;
}

export function createAgentState(healthTtlMs = HEALTH_TTL_MS): AgentState {
  let busy = false;
  let lastOkAt = Number.NEGATIVE_INFINITY;
  let model: string | undefined;
  let detail: string | undefined;
  let appliedConfigVersion: number | undefined;
  let configError: string | undefined;

  return {
    isBusy: () => busy,
    setBusy: (v) => {
      busy = v;
    },
    noteHealth(health, at) {
      if (health.ok) {
        lastOkAt = at;
        detail = undefined;
      } else {
        detail = health.detail ?? 'not ready';
      }
      if (health.model) model = health.model;
    },
    scannerStatus(at) {
      if (busy) return 'BUSY';
      return at - lastOkAt <= healthTtlMs ? 'READY' : 'ERROR';
    },
    scannerModel: () => model,
    healthDetail: () => detail,
    appliedConfigVersion: () => appliedConfigVersion,
    configError: () => configError,
    noteConfigApplied(version) {
      appliedConfigVersion = version;
      configError = undefined;
    },
    noteConfigError(error) {
      configError = error.slice(0, 200);
    },
  };
}
