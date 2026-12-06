import type { AgentConfig, HeartbeatResult } from './api';
import type { LegacyState } from './legacy';
import type { EnvResult } from './printScan';

/**
 * 「いまこの PC でどのモジュールを動かすか」の判断。副作用なし（試験で釘を刺す）。
 * 状態の語は後端 `StoreAgentService.sanitizeStatuses` が受ける形（大文字・16 字以内）。
 */
export type ModuleState =
  | 'OFF' | 'STANDBY' | 'RUNNING' | 'STARTING' | 'RESTARTING' | 'STOPPED'
  | 'BLOCKED_LEGACY' | 'CONFIG_MISSING' | 'NOT_INSTALLED' | 'OFFLINE';

/** 第 2 期で中身が在るのは打印・扫描だけ。他は「入れてあるが未対応」と報告する（第 3 期） */
export const IMPLEMENTED_MODULES = ['PRINT_SCAN'] as const;
export const ALL_MODULES = ['PRINT_SCAN', 'YARD', 'CAMERA', 'SCALE'] as const;

export type PrintScanDecision =
  | { run: true }
  | { run: false; state: ModuleState; message?: string };

export function decidePrintScan(input: {
  config: AgentConfig | null;
  heartbeat: HeartbeatResult | null;
  legacy: LegacyState;
  env: EnvResult | null;
}): PrintScanDecision {
  const mod = input.config?.modules.PRINT_SCAN;
  if (!mod?.enabled) return { run: false, state: 'OFF' };
  const lease = input.heartbeat?.modules.find(m => m.module === 'PRINT_SCAN');
  if (!lease || lease.state === 'OFF') return { run: false, state: 'OFF' };
  if (lease.state === 'STANDBY') {
    return { run: false, state: 'STANDBY', message: lease.heldBy ? `${lease.heldBy} で動作中` : '別の PC で動作中' };
  }
  // 🔴 旧来の代理が動いている（または確かめられない）間は始めない —— 同じ依頼を 2 つが引き取ると紙が 2 回出る
  if (input.legacy !== 'none') {
    return {
      run: false,
      state: 'BLOCKED_LEGACY',
      message: input.legacy === 'running' ? '旧来のスキャナ代理がこの PC で動いています。止めてから使います'
        : '旧来のスキャナ代理が動いていないか確かめられません',
    };
  }
  if (!input.env || !input.env.ok) {
    return { run: false, state: 'CONFIG_MISSING', message: `設定が足りません: ${input.env && !input.env.ok ? input.env.missing.join(', ') : '?'}` };
  }
  return { run: true };
}

/** 心跳が途絶えて租約が切れた後も子を動かし続けない（サーバーはもう通さないので、止めて状態を合わせる） */
export function heartbeatStale(lastOkAt: number | null, now: number, leaseSeconds = 45): boolean {
  return lastOkAt === null || now - lastOkAt > leaseSeconds * 1000;
}
