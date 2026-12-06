import type { StoreAgentRow, StoreModuleConfig } from '../api/storeAgents';

/**
 * 店舗アプリの画面の判断（V212〔仮番〕）。JSX には書かない（描画テストの守りが薄いので純関数で釘を刺す）。
 *
 * 🔴 {@link STORE_MODULES} は後端 `StoreAgentModule` の写し。名前・設定名・暗証番号名が食い違うと、
 * 画面で入れた設定が 400 で弾かれる。後端の `StoreAgentModuleFrontEndParityTest` が両方を読んで突き合わせる。
 */
export const STORE_MODULES = [
  { id: 'PRINT_SCAN', settings: ['scanBackend', 'scannerUrl', 'wiaDeviceName', 'wiaDeviceId', 'printBackend', 'printerIppUrl', 'windowsPrinterName', 'slipPrinterIppUrl', 'slipPrinterName', 'slipPrintMediaSource'], secrets: [] },
  { id: 'YARD', settings: ['nvrBase', 'nvrUser', 'gateChannel', 'workChannel', 'maxPerHour'], secrets: ['nvrPassword'] },
  { id: 'CAMERA', settings: ['nvrBase', 'nvrUser', 'ptzUser', 'storeDir', 'retentionDays', 'maxStoreMb'], secrets: ['nvrPassword', 'ptzPassword'] },
  { id: 'SCALE', settings: ['scales', 'smallPort', 'smallBaud', 'truckPort', 'truckBaud'], secrets: [] },
] as const satisfies readonly { id: string; settings: readonly string[]; secrets: readonly string[] }[];

export type StoreModuleId = typeof STORE_MODULES[number]['id'];

/** 1 台の札: 使える＋心跳あり＝online／使える＋心跳なし＝offline／作廃＝revoked */
export type StoreTerminalState = 'online' | 'offline' | 'revoked';

export function terminalState(row: Pick<StoreAgentRow, 'status' | 'online'>): StoreTerminalState {
  if (row.status !== 'ACTIVE') return 'revoked';
  return row.online ? 'online' : 'offline';
}

/**
 * 1 モジュールの札。
 * - off: この PC では切ってある
 * - running: この PC が租約を持っている（動かしてよい）
 * - standby: 入れてあるが別の PC が動かしている（または PC がつながっていない）
 */
export type StoreModuleBadge = 'off' | 'running' | 'standby';

export function moduleBadge(row: StoreAgentRow, module: string): StoreModuleBadge {
  if (!row.modules?.[module]?.enabled) return 'off';
  if (row.status === 'ACTIVE' && row.online && (row.leasedModules ?? []).includes(module)) return 'running';
  return 'standby';
}

/** 画面の下書き（入切と設定）を後端へ送る形へ。空の設定は落とす（後端も「入れていない」と読む） */
export function toModulesPayload(draft: Record<string, StoreModuleConfig>): Record<string, StoreModuleConfig> {
  const out: Record<string, StoreModuleConfig> = {};
  for (const m of STORE_MODULES) {
    const c = draft[m.id];
    if (!c) continue;
    const settings: Record<string, string> = {};
    for (const key of m.settings) {
      const v = (c.settings?.[key] ?? '').trim();
      if (v) settings[key] = v;
    }
    out[m.id] = { enabled: !!c.enabled, settings };
  }
  return out;
}

/** 後端の行から画面の下書きを作る（知らないモジュールは捨てる） */
export function draftFromRow(row: StoreAgentRow): Record<string, StoreModuleConfig> {
  const out: Record<string, StoreModuleConfig> = {};
  for (const m of STORE_MODULES) {
    const c = row.modules?.[m.id];
    out[m.id] = { enabled: !!c?.enabled, settings: { ...(c?.settings ?? {}) } };
  }
  return out;
}

/** 下書きが保存済みと違うか（保存釦を活かすかどうか） */
export function isDraftDirty(row: StoreAgentRow, draft: Record<string, StoreModuleConfig>): boolean {
  return JSON.stringify(toModulesPayload(draftFromRow(row))) !== JSON.stringify(toModulesPayload(draft));
}

/** 「設定を写す」の写し元の候補: 自分以外の行（作廃済みが普通） */
export function copySources(rows: StoreAgentRow[], targetId: string): StoreAgentRow[] {
  return rows.filter(r => r.id !== targetId);
}

export function secretIsSet(row: StoreAgentRow, module: string, name: string): boolean {
  return (row.secretsSet?.[module] ?? []).includes(name);
}

export type SecretState = 'set' | 'unset' | 'unreadable';

/**
 * 暗証番号の欄の見出しに出す状態。保存はあるが今の鍵で読めない物は「設定済み」と言わない ——
 * 代理には渡らず（後端が黙って外す）、画面が言わないと誰も気づかない
 */
export function secretState(row: StoreAgentRow, module: string, name: string): SecretState {
  if (!secretIsSet(row, module, name)) return 'unset';
  return (row.secretsUnreadable?.[module] ?? []).includes(name) ? 'unreadable' : 'set';
}
