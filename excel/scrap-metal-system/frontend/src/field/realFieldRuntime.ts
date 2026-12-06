/**
 * 画面が使う本物の外場ランタイム（1 タブに 1 つ）。
 * 規約の約束どおり、前面／オンラインの見張りは React の effect ではなくここで 1 回だけ張る（fieldWorkActivity.mjs）。
 */
import { localFieldPortMemory } from './fieldPortMemory';
import { localFieldTerminalKeyStore } from './realFieldEntry';
import { createRealFieldRuntime } from './realFieldPort';
import { lockdownObservingFetch, probeDeviceLockdown } from '../utils/deviceLockdown';

/** 主前端と同じ API の基点（VITE_API_URL || '/api'）を、今のページの origin で絶対 URL にする */
export function fieldApiBaseUrl(apiUrl: string | undefined, origin: string): string {
  return new URL(apiUrl || '/api', origin).href;
}

let runtime: ReturnType<typeof createRealFieldRuntime> | null = null;

export function realFieldRuntime(): ReturnType<typeof createRealFieldRuntime> {
  if (!runtime) {
    runtime = createRealFieldRuntime({
      apiBaseUrl: fieldApiBaseUrl(import.meta.env.VITE_API_URL as string | undefined, window.location.origin),
      // 緊急ロック（裁定 300）の見張り: 423 lockdown で停止画面・別の応答で外れる。鍵は 401 だけで捨てる約束のまま
      fetchImpl: lockdownObservingFetch(window.fetch.bind(window)),
      activity: { page: document, events: window, network: navigator },
      memory: localFieldPortMemory(window.localStorage),
      // 固定端末の鍵（V164）。ホーム画面のアイコンから開く端末は消されにくくする（効かないブラウザもある）
      keyStore: localFieldTerminalKeyStore(window.localStorage, () => navigator.storage?.persist?.()),
    });
  }
  return runtime;
}

/** 停止画面が出ている間の確かめ（鍵を付けずに外場の通路を 1 回）。ロック中は 423・解除後は 401 など */
export function probeFieldLockdown(): Promise<void> {
  // 外場の口と同じ組み方（origin + /api/field-agent/… ・realFieldEntry.ts）
  const api = new URL(fieldApiBaseUrl(import.meta.env.VITE_API_URL as string | undefined, window.location.origin)).origin;
  return probeDeviceLockdown(`${api}/api/field-agent/catalog`, { method: 'GET' });
}
