/**
 * PC の生中継が端末よりどれだけ遅れて映ったかを 1 分ごとに畳む（大王 2026-11-20 問答卡「先在PC端记延迟（推荐）」）。
 * 端末→後端の遅れは束の last_ts と received_at から DB で測れるが、<b>PC に映るまで</b>は今まで何も残っていなかった。
 * 1 週間ためて、緩衝 LIVE_BUFFER_MS（0.6 秒）をさらに縮められるかを数字で決める。
 *
 * 1 件の値 = 束を再生器へ足し終えた瞬間の PC の時計 − 束の最後の事象の時刻（端末の時計）。
 * 2 つの時計のずれ（実測 ±0.3 秒程度）が乗るので、絶対値より<b>その分の最小からの揺れ</b>（jitter・late*）で読む。
 * 最小 ≒ ずれ＋最短の経路。緩衝が吸うべきなのはこの揺れで、揺れが緩衝を超えた束は少し跳んで映る。
 *
 * 🔴 meta に載せるのは件数・ミリ秒・真偽だけ（画面の中身・端末名・客の情報は載せない）。
 */
export interface LagMinute {
  n: number;
  min: number;
  p50: number;
  p90: number;
  max: number;
  /** p90 − min（時計のずれを除いた揺れ） */
  jitter90: number;
  /** 最小より 300ms 以上遅れた束（緩衝を 0.3 秒にしたら跳ぶ数） */
  late300: number;
  /** 最小より 600ms 以上遅れた束（今の緩衝 0.6 秒でも跳ぶ数） */
  late600: number;
  /** タブが裏に回っていた間に測った件数（ブラウザがタイマーを間引くので遅れて見える） */
  hidden: number;
  /** 読みに失敗して聞き直した回数 */
  errors: number;
  /** 端末が頁を開き直して再生を作り直した回数 */
  resets: number;
  /** 長ポーリングを知らない旧い後端の相手（1 秒ごとに聞く方式）で測った */
  legacy: boolean;
  bufferMs: number;
}

function pct(sorted: number[], p: number): number {
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[i];
}

export function createLagStats(bufferMs: number) {
  let lags: number[] = [];
  let hidden = 0;
  let errors = 0;
  let resets = 0;
  let legacy = false;
  return {
    add(lagMs: number, isHidden: boolean, isLegacy: boolean) {
      if (!Number.isFinite(lagMs)) return;
      lags.push(Math.round(lagMs));
      if (isHidden) hidden += 1;
      if (isLegacy) legacy = true;
    },
    error() { errors += 1; },
    reset() { resets += 1; },
    /** 1 分ぶんを取り出して空にする。何も起きていなければ null（送らない） */
    take(): LagMinute | null {
      if (lags.length === 0 && errors === 0 && resets === 0) return null;
      const s = [...lags].sort((a, b) => a - b);
      const has = s.length > 0;
      const min = has ? s[0] : 0;
      const out: LagMinute = {
        n: s.length,
        min,
        p50: has ? pct(s, 0.5) : 0,
        p90: has ? pct(s, 0.9) : 0,
        max: has ? s[s.length - 1] : 0,
        jitter90: has ? pct(s, 0.9) - min : 0,
        late300: s.filter((v) => v - min >= 300).length,
        late600: s.filter((v) => v - min >= 600).length,
        hidden, errors, resets, legacy, bufferMs,
      };
      lags = []; hidden = 0; errors = 0; resets = 0; legacy = false;
      return out;
    },
  };
}
