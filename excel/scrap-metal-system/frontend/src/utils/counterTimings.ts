import type { CounterTimings } from '../api/counter';
import type { TranslationKey } from '../i18n/types';
import { toHalfWidthNum } from './toHalfWidth';

/**
 * 受付端末の「いま何秒か」を画面の言葉へ直す（2026-09-18）。
 *
 * <p><b>なぜ要るか。</b> この 3 つは環境変数でしか動かせないのに、
 * <b>いま何秒なのかが画面のどこにも出ていなかった</b>。3 台の iPad が現に動いている状態で
 * 現場が「なぜ離線と出る」「なぜ客が書き終える前に切れた」と聞いたとき、
 * サーバの `.env` を読める人にしか答えられない。</p>
 *
 * <p>🔴 <b>秒数をそのまま並べない。</b>「40」ではなく「40 秒応答が無いと離線と表示する」まで
 * 書く —— 数字だけ出しても、それが何の 40 なのかは現場には判らない。</p>
 *
 * <p>⚠️ 離線・待つ上限は<b>覗き窓</b>（正本は後端の application.properties `app.counter.*`）。
 * 受付の無操作タイムアウトだけは<b>画面で変えられる</b>（V121・大王 2026-09-26「默认3分钟，后台可调节」。
 * 正本は {@code company_settings.counter_idle_minutes}）。</p>
 */
export interface CounterTimingRow {
  key: 'expires' | 'offline' | 'longPoll';
  /** 見出し */
  labelKey: TranslationKey;
  /** 数字そのもの（単位は文言側が持つ） */
  value: number;
  /** 「それが何の数字か」の一文 */
  hintKey: TranslationKey;
  /** 画面で変えられるか（受付の無操作タイムアウトだけ） */
  editable: boolean;
  /** 単位の文言 */
  unitKey: TranslationKey;
}

/** ミリ秒を秒へ。<b>四捨五入ではなく切り捨て</b> —— 上限は「これ以上待たない」なので、多く見せない */
export function capSeconds(millis: number): number {
  return Math.floor(millis / 1000);
}

/**
 * 並べる 3 行。<b>順番は「現場が困る順」</b> ——
 * ① 客が書き終える前に切れた ② 離線と出る ③ 反応が遅い。
 */
export function describeCounterTimings(t: CounterTimings): CounterTimingRow[] {
  return [
    {
      key: 'expires',
      labelKey: 'counterDevice.timing.expires',
      value: t.sessionExpiresMinutes,
      hintKey: 'counterDevice.timing.expiresHint',
      editable: true,
      unitKey: 'counterDevice.timing.unit.minutes',
    },
    {
      key: 'offline',
      labelKey: 'counterDevice.timing.offline',
      value: t.offlineAfterSeconds,
      hintKey: 'counterDevice.timing.offlineHint',
      editable: false,
      unitKey: 'counterDevice.timing.unit.seconds',
    },
    {
      key: 'longPoll',
      labelKey: 'counterDevice.timing.longPoll',
      value: capSeconds(t.longPollCapMillis),
      hintKey: 'counterDevice.timing.longPollHint',
      editable: false,
      unitKey: 'counterDevice.timing.unit.seconds',
    },
  ];
}

/**
 * 長ポーリングの上限が<b>離線判定から導かれている</b>かを確かめる。
 *
 * <p>🔴 これを画面へ出す理由: 現場が「離線が早すぎる」と言って
 * {@code COUNTER_OFFLINE_AFTER_SECONDS} を伸ばすと、<b>長ポーリングの上限も一緒に伸びる</b>。
 * 逆に縮めると iPad の聞き直しが増える。**片方だけ動かしたつもり**にさせないための一言。</p>
 *
 * <p>後端の式は {@code max(1000, offlineAfterSeconds*1000 - 安全代)}。安全代そのものは
 * 後端の定数なので前端は知らない —— <b>知らないまま「導かれている」とだけ言う</b>
 * （数式を写すと、後端が安全代を変えた日に画面が嘘をつく）。</p>
 */
export function longPollIsDerivedFromOffline(t: CounterTimings): boolean {
  return t.longPollCapMillis < t.offlineAfterSeconds * 1000;
}

/** 受付の無操作タイムアウトとして保存できる範囲（後端 {@code CounterIdleExpiry} と DB の CHECK と同じ） */
export const IDLE_MINUTES_MIN = 1;
export const IDLE_MINUTES_MAX = 60;

/**
 * 画面の入力から保存する分を取り出す。1〜60 の整数でなければ null（保存させない）。
 * 全角数字は半角へ（数字の入力はこの仓库の約束）。
 */
export function parseIdleMinutesInput(input: string): number | null {
  const s = toHalfWidthNum(input ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= IDLE_MINUTES_MIN && n <= IDLE_MINUTES_MAX ? n : null;
}
