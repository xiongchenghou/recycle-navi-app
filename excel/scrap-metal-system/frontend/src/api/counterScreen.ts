import client from './client';
import { counterAgentClient } from './counterAgent';
import type { ScreenEncoding } from '../utils/counterScreenCodec';

/**
 * OCR 端末の画面を PC へ映す（大王 2026-10-16）。
 * 端末は設備資格の通路 {@code /counter-agent/screen} で書き、PC は {@code /counter/screen/*} で読む。
 * 生中継は ADMIN・OPERATOR、録画の回放は ADMIN だけ（大王裁定）。
 */
export interface ScreenChunkIn {
  pageId: string;
  seq: number;
  hasFullSnapshot: boolean;
  firstTs: number;
  lastTs: number;
  encoding: ScreenEncoding;
  payload: string;
}

export interface ScreenChunk extends ScreenChunkIn {
  id: number;
}

export interface ScreenDevice {
  deviceId: string;
  deviceName?: string | null;
  pageId: string;
  lastReceivedAt: string;
}

export interface ScreenLive {
  chunks: ScreenChunk[];
  lastReceivedAt?: string | null;
}

export interface ScreenRecording {
  pageId: string;
  deviceId: string;
  deviceName?: string | null;
  firstTs: number;
  lastTs: number;
  chunks: number;
  bytes: number;
}

/** 録画の状態。RECORDING＝録っている／DISABLED＝管理者が止めた／FULL＝容量の上限で止まった */
export type ScreenRecordState = 'RECORDING' | 'DISABLED' | 'FULL';

/** 後端から端末への答え。record=false なら録るのも送るのもやめる */
export interface ScreenDirective {
  record: boolean;
  state: ScreenRecordState;
}

export interface ScreenStatus {
  state: ScreenRecordState;
  enabled: boolean;
  usedBytes: number;
  quotaBytes: number;
  percent: number;
  warn: boolean;
  retentionHours: number;
  lastPurgedAt?: string | null;
  lastPurgedBy?: string | null;
  lastPurgedBytes?: number | null;
}

export async function sendScreenChunk(chunk: ScreenChunkIn): Promise<ScreenDirective | undefined> {
  // 束が大きい・電波が弱いときに長く握らない（握っている間は次の束を作らない＝溜めるだけ）
  const res = await counterAgentClient.post<ScreenDirective | ''>('/counter-agent/screen', chunk, { timeout: 15_000 });
  return res.data && typeof res.data === 'object' ? res.data : undefined;
}

/** 録り始める前・止まっている間に聞く。束を持たないので軽い */
export async function fetchScreenConfig(): Promise<ScreenDirective> {
  return (await counterAgentClient.get<ScreenDirective>('/counter-agent/screen/config', { timeout: 10_000 })).data;
}

export async function fetchScreenStatus(): Promise<ScreenStatus> {
  return (await client.get<ScreenStatus>('/counter/screen/status')).data;
}

export async function updateScreenSettings(enabled: boolean, quotaBytes: number): Promise<ScreenStatus> {
  return (await client.put<ScreenStatus>('/counter/screen/settings', { enabled, quotaBytes })).data;
}

export async function purgeScreenRecordings(): Promise<{ deletedBytes: number; status: ScreenStatus }> {
  return (await client.post<{ deletedBytes: number; status: ScreenStatus }>('/counter/screen/purge')).data;
}

export async function fetchScreenDevices(): Promise<ScreenDevice[]> {
  return (await client.get<ScreenDevice[]>('/counter/screen/devices')).data;
}

export async function fetchScreenLive(deviceId: string, afterId?: number | null): Promise<ScreenLive> {
  const params: Record<string, string | number> = { deviceId };
  if (afterId != null) params.afterId = afterId;
  return (await client.get<ScreenLive>('/counter/screen/live', { params })).data;
}

/** 長ポーリングで待つ長さ。後端の上限（20 秒）と前段の読み取り期限より短く */
export const LIVE_WAIT_MS = 15_000;

/**
 * 生中継の続き（長ポーリング・大王 2026-10-18 提速）。{@code afterId} より後の束が届いた瞬間に返る。
 * 待つ分だけ HTTP の期限を延ばす（既定の期限で切れると、待っている途中で毎回失敗になる）。
 */
export async function fetchScreenLiveNext(deviceId: string, afterId: number, waitMs = LIVE_WAIT_MS): Promise<ScreenLive> {
  return (await client.get<ScreenLive>('/counter/screen/live/next', {
    params: { deviceId, afterId, waitMs },
    timeout: waitMs + 10_000,
  })).data;
}

export async function fetchScreenRecordings(date: string): Promise<ScreenRecording[]> {
  return (await client.get<ScreenRecording[]>('/counter/screen/recordings', { params: { date } })).data;
}

export async function fetchScreenRecording(pageId: string, fromTs: number, toTs: number): Promise<ScreenChunk[]> {
  return (await client.get<ScreenChunk[]>(`/counter/screen/recordings/${pageId}`, { params: { fromTs, toTs } })).data;
}
