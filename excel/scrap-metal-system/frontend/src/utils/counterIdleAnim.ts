import type { Locale } from '../i18n/types';

/**
 * 待機の説明・第 3 版（程序動画）の時間割と言語の決め方（大王 11-21 裁定・D 稿 PU6xzHNw）。
 *
 * <p>判断はここだけに置き、部品（{@code IdleAnimFace}）は並べるだけにする（並行窓口の作法 ⑦）。</p>
 *
 * <ul>
 *   <li>6 幕・1 周 20.3 秒・無音でくり返す。幕の切り替えは<b>幕ごとの setTimeout</b>（毎フレームの rAF は使わない）。</li>
 *   <li>字幕は日本語が主。下の小字は 1 周ごとに 中文 → English → 中文 …。</li>
 *   <li>待機の間に客が言語釦を押したら、画面ぜんぶをその言語にして小字は出さない。
 *       派単で待機を外れれば部品ごと消えるので、次の待機はまた日本語から始まる（持続した言語には従わない）。</li>
 * </ul>
 */

/** 幕の名前（DOM の data-scene とそろえる） */
export const IDLE_ANIM_SCENES = ['handwrite', 'idScan', 'sign', 'details', 'returning', 'ready'] as const;
export type IdleAnimScene = (typeof IDLE_ANIM_SCENES)[number];

/** 各幕の長さ（ms）。合計が 1 周 */
export const IDLE_ANIM_SCENE_MS: Record<IdleAnimScene, number> = {
  handwrite: 3_400,
  idScan: 4_200,
  sign: 3_000,
  details: 3_200,
  returning: 3_200,
  ready: 3_300,
};

export const IDLE_ANIM_LOOP_MS = IDLE_ANIM_SCENES.reduce((sum, s) => sum + IDLE_ANIM_SCENE_MS[s], 0);

/** 次の幕（最後の次は最初へ戻り、周回数が 1 つ進む） */
export function nextIdleAnimStep(step: { scene: number; loop: number }): { scene: number; loop: number } {
  const scene = step.scene + 1;
  return scene >= IDLE_ANIM_SCENES.length ? { scene: 0, loop: step.loop + 1 } : { scene, loop: step.loop };
}

/**
 * 画面の言語と小字の言語。
 *
 * @param chosen 待機の間に客が選んだ言語（選んでいなければ null）
 * @param loop   何周目か（0 始まり）
 */
export function idleAnimLocales(chosen: Locale | null, loop: number): { main: Locale; sub: Locale | null } {
  if (chosen) return { main: chosen, sub: null };
  return { main: 'ja-JP', sub: loop % 2 === 0 ? 'zh-CN' : 'en-US' };
}

/**
 * 客が言語釦を押した知らせ（同じ言語を押し直しても届く）。
 *
 * <p>頁の locale の<b>変化</b>から推し量ると 2 つ取りこぼす（Codex #1802 P2）:
 * 英語 → 日本語と戻したとき（挂載時と同じ値に戻るので「選んでいない」に見える）と、
 * 前の客の中文が残った頁で「中文」を押したとき（値が変わらない）。だから頁の setLocale から直接知らせる。</p>
 */
type LocalePickListener = (locale: Locale) => void;
const localePickListeners = new Set<LocalePickListener>();

export function emitCounterLocalePick(locale: Locale): void {
  localePickListeners.forEach((fn) => fn(locale));
}

/** 購読する。戻り値で解除（effect の後始末にそのまま渡せる） */
export function onCounterLocalePick(fn: LocalePickListener): () => void {
  localePickListeners.add(fn);
  return () => { localePickListeners.delete(fn); };
}

/**
 * 待機の説明をどちらで出すか。'video'＝旧い AI の短片 counter-idle.mp4・'anim'＝第 3 版の程序動画（IdleAnimFace）。
 * 大王 11-23「这一版本做效果太差了，还不如原来的动画效果好呢，希望暂时恢复原来的AI动画再说」で<b>暫定で</b> video へ戻した。
 * 第 3 版の部品・CSS・文言は消さずに残す（改版し直すときは 'anim' へ戻すだけ）。
 */
export type CounterIdleFaceKind = 'anim' | 'video';

export function counterIdleFaceKind(): CounterIdleFaceKind {
  return 'video';
}
