import type { ScreenStatus } from '../api/counterScreen';

/**
 * OCR 画面の録画の「いま画面に何を出すか」（大王 2026-10-16 草稿 v1 承認）。
 * 判断は JSX に書かずここへ出す（描画テストの無い画面でも vitest で守れる）。
 */

const GB = 1024 ** 3;
export const MIN_QUOTA_GB = 0.1;
export const MAX_QUOTA_GB = 100;

/** 横幅。管理者が止めているときは出さない（草稿: 止めた本人へ容量の話をしても意味が無い） */
export type BannerFace = null | { level: 'warn' | 'full'; percent: number };

export function bannerFace(status: ScreenStatus | null): BannerFace {
  if (!status || !status.enabled) return null;
  if (status.state === 'FULL') return { level: 'full', percent: Math.min(100, status.percent) };
  if (status.warn) return { level: 'warn', percent: status.percent };
  return null;
}

/** 観覧窓の左上の札。録画を止めても生中継は続く（大王裁定 2026-10-16）ので、止めた印は札だけで出す */
export type WatchBadge = 'recording' | 'full' | 'off' | 'unknown';

export function watchBadge(status: ScreenStatus | null): WatchBadge {
  if (!status) return 'unknown';
  if (status.state === 'DISABLED') return 'off';
  if (status.state === 'FULL') return 'full';
  return 'recording';
}

/** 用量の帯の色。90% で琥珀・上限で赤 */
export function usageTone(status: ScreenStatus): 'ok' | 'warn' | 'full' {
  if (status.state === 'FULL' || status.percent >= 100) return 'full';
  if (status.warn) return 'warn';
  return 'ok';
}

export function formatGb(bytes: number): string {
  const gb = bytes / GB;
  return `${gb >= 10 ? gb.toFixed(1) : gb.toFixed(2)} GB`;
}

export function bytesToGbInput(bytes: number): string {
  return String(Math.round((bytes / GB) * 10) / 10);
}

/** 入力の GB を bytes へ。範囲外・数でなければ null（保存させない） */
export function parseQuotaGb(input: string): number | null {
  const n = Number(input.trim());
  if (!input.trim() || !Number.isFinite(n) || n < MIN_QUOTA_GB || n > MAX_QUOTA_GB) return null;
  return Math.round(n * GB);
}

/** 端末が署名・手書きの頁に入って録画を止めた印／出た印（rrweb の Custom 事象の tag） */
export const SCREEN_TAG_SIGNING = 'signing';
export const SCREEN_TAG_SIGNING_END = 'signing-end';
/** rrweb の FullSnapshot。録画が起き直した＝署名が終わった、と読む */
const FULL_SNAPSHOT = 2;
const CUSTOM = 5;

/**
 * 届いた事象から「署名中か」を進める。戻り値は署名に入った時刻（観る側の時計）か null。
 * 印が無い事象は今の状態を保つ。
 */
export function nextSigningSince(
  current: number | null,
  events: ReadonlyArray<{ type: number; data?: unknown }>,
  now: number,
): number | null {
  let since = current;
  for (const e of events) {
    if (e.type === FULL_SNAPSHOT) since = null;
    else if (e.type === CUSTOM) {
      const tag = (e.data as { tag?: unknown } | undefined)?.tag;
      if (tag === SCREEN_TAG_SIGNING) since = since ?? now;
      else if (tag === SCREEN_TAG_SIGNING_END) since = null;
    }
  }
  return since;
}

/** 「0:12」。秒が跳ねることで、繋がりが生きていると操作員に分かる（D 2026-10-16） */
export function formatSigningClock(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
