/**
 * 出納帳の環比・「比平时多少」の判断。
 *
 * <p>大王の要望は2つの別物: ①月モードでの環比（今月と先月を並べる）、
 * ②日モードでの「今日は普段より多いか少ないか」。前者は単純な2値比較で
 * 済むが、後者は「普段」の定義そのものが判断（同じ曜日の中央値、
 * サンプルが薄ければ全日の中央値へ退避）なので、ここへ純関数として出す。</p>
 */

export type DeltaTone = 'up' | 'down' | 'flat' | 'new' | 'none';

export interface LedgerDelta {
  diff: number | null;
  percent: number | null;
  tone: DeltaTone;
  text: string;
}

export interface LedgerDeltaOptions {
  /** 変化なしとみなす閾値（%）。既定 3 — 為替のような小さな揺れを「増えた/減った」と騒がない */
  flatThresholdPercent?: number;
}

const DEFAULT_FLAT_THRESHOLD = 3;

/**
 * 単純な当期・前期の比較。
 *
 * <p>⚠️ <b>previous が 0 のとき percent は必ず null。</b> 0 除算で +Infinity% が
 * 出るのを防ぐ。current はあるが previous が無い（0 または未取得）ときは
 * tone: 'new' — 「先月は無かった」という事実自体に意味がある。</p>
 */
export function buildLedgerDelta(
  current: number | null | undefined,
  previous: number | null | undefined,
  opts: LedgerDeltaOptions = {}
): LedgerDelta {
  const flatThreshold = opts.flatThresholdPercent ?? DEFAULT_FLAT_THRESHOLD;

  if (current == null || previous == null) {
    return { diff: null, percent: null, tone: 'none', text: '—' };
  }
  if (previous === 0) {
    if (current === 0) return { diff: 0, percent: null, tone: 'flat', text: '±0' };
    return { diff: current, percent: null, tone: 'new', text: '新規' };
  }

  const diff = current - previous;
  const percent = (diff / Math.abs(previous)) * 100;
  const tone: DeltaTone = Math.abs(percent) < flatThreshold ? 'flat' : percent > 0 ? 'up' : 'down';
  const sign = percent > 0 ? '+' : percent < 0 ? '' : '±';
  const text = `${sign}${percent.toFixed(0)}%`;
  return { diff, percent, tone, text };
}

/** {@link buildTypicalDayDelta} が読む最小限の形。cashLedgerStats.LedgerDailyPoint と互換 */
export interface DailyMetricPoint {
  date: string;
  count: number;
  cashOut: number;
  nonCashOut: number;
  refill: number;
}

export type DailyMetricKey = 'count' | 'cashOut' | 'grossOut';

function readMetric(p: DailyMetricPoint, metric: DailyMetricKey): number {
  if (metric === 'count') return p.count;
  if (metric === 'cashOut') return p.cashOut;
  return p.cashOut + p.nonCashOut; // grossOut
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/** 同じ曜日の判定に必要な最小サンプル数。これ未満は全日の中央値へ退避する */
const MIN_SAME_WEEKDAY_SAMPLES = 3;

/** `YYYY-MM-DD` の曜日（0=日〜6=土）。タイムゾーン依存を避けローカル日付として組む */
function weekdayOf(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

/**
 * 「今日は普段より多いか少ないか」。
 *
 * <p>判断は3つ: ①<b>中央値を使う</b>（平均だと1件の巨額伝票で「普段」が
 * 跳ね上がる）②<b>同じ曜日で揃える</b>（土曜と水曜を混ぜて比べても意味が無い）
 * ③同曜日のサンプルが {@link MIN_SAME_WEEKDAY_SAMPLES} 未満なら全日の中央値へ
 * 退避し、それも無ければ何も言わない（<code>basis: 'none'</code>）—
 * 2つのサンプルから「普段より340%多い」を言わせないための下限。</p>
 *
 * <p><b>today 自身は window から除く</b>（呼び出し側が window に today を含めて
 * 渡してきても、比較対象は「today を除いた過去」であるべきため、ここで
 * 自己一致を弾く）。</p>
 */
export function buildTypicalDayDelta(
  today: DailyMetricPoint,
  window: readonly DailyMetricPoint[],
  metric: DailyMetricKey
): LedgerDelta & { basis: 'same-weekday' | 'all-days' | 'none'; sampleSize: number } {
  const past = window.filter((p) => p.date !== today.date);
  const todayWeekday = weekdayOf(today.date);
  const sameWeekday = past.filter((p) => weekdayOf(p.date) === todayWeekday);

  const pickBasis = (): { basis: 'same-weekday' | 'all-days' | 'none'; sample: DailyMetricPoint[] } => {
    if (sameWeekday.length >= MIN_SAME_WEEKDAY_SAMPLES) return { basis: 'same-weekday', sample: sameWeekday };
    if (past.length >= MIN_SAME_WEEKDAY_SAMPLES) return { basis: 'all-days', sample: past };
    return { basis: 'none', sample: [] };
  };

  const { basis, sample } = pickBasis();
  if (basis === 'none') {
    return { diff: null, percent: null, tone: 'none', text: '—（データ不足）', basis, sampleSize: sample.length };
  }

  const typical = median(sample.map((p) => readMetric(p, metric)));
  const current = readMetric(today, metric);
  const base = buildLedgerDelta(current, typical);
  const basisLabel = basis === 'same-weekday' ? '同じ曜日の普段' : '普段';
  const text = base.tone === 'none' ? base.text : `${base.text}（${basisLabel}より）`;
  return { ...base, text, basis, sampleSize: sample.length };
}
