/**
 * 会社しらべの端末を「人が読める形」にする純関数（V100）。
 *
 * <p>🔴 大王の裁定 2026-09-16:「誰が繋いだのか、どの端末なのか、いま生きているのかが分からないと管理にならない」。
 * <b>MAC アドレスはブラウザから取れない</b>（OS が渡さない）ので、機種は User-Agent からの<b>推定</b>。
 * 推定であることを画面でも隠さない（読めないときは素直に「不明」）。</p>
 */
export type DeviceLiveness = 'live' | 'today' | 'idle' | 'stopped' | 'never';

export interface DeviceStatus {
  kind: DeviceLiveness;
  /** 分単位の経過。判定の根拠を画面に出せるように返す */
  minutesAgo: number | null;
}

/** 使用中（5 分以内）／今日使った／しばらく使っていない／停止中／一度も使っていない */
export function deviceStatus(
  lastSeenAt: string | null | undefined,
  revokedAt: string | null | undefined,
  now: Date = new Date(),
): DeviceStatus {
  if (revokedAt) return { kind: 'stopped', minutesAgo: null };
  if (!lastSeenAt) return { kind: 'never', minutesAgo: null };
  const seen = new Date(lastSeenAt).getTime();
  if (Number.isNaN(seen)) return { kind: 'never', minutesAgo: null };
  const minutes = Math.max(0, Math.floor((now.getTime() - seen) / 60000));
  if (minutes <= 5) return { kind: 'live', minutesAgo: minutes };
  if (minutes <= 60 * 24) return { kind: 'today', minutesAgo: minutes };
  return { kind: 'idle', minutesAgo: minutes };
}

/**
 * User-Agent から機種とブラウザを推定する。<b>当てに行くのは「iPhone か iPad か PC か」まで</b> ——
 * 細かい版まで当てようとすると外れたときに嘘になるので踏み込まない。
 */
export function describeDevice(userAgent: string | null | undefined): string | null {
  const ua = (userAgent ?? '').trim();
  if (!ua) return null;
  const device =
    /iPad/i.test(ua) ? 'iPad'
    : /iPhone/i.test(ua) ? 'iPhone'
    : /Android/i.test(ua) ? (/Mobile/i.test(ua) ? 'Android スマホ' : 'Android タブレット')
    : /Windows/i.test(ua) ? 'Windows パソコン'
    : /Macintosh|Mac OS X/i.test(ua) ? 'Mac'
    : /Linux/i.test(ua) ? 'Linux'
    : null;
  const browser =
    /Edg\//i.test(ua) ? 'Edge'
    : /OPR\//i.test(ua) ? 'Opera'
    : /Chrome\//i.test(ua) && !/Edg\//i.test(ua) ? 'Chrome'
    : /Firefox\//i.test(ua) ? 'Firefox'
    : /Safari\//i.test(ua) ? 'Safari'
    : null;
  if (!device && !browser) return null;
  return [device, browser].filter(Boolean).join('・');
}
