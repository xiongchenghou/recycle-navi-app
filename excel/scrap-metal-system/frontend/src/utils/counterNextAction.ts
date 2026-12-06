import type { TranslationKey } from '../i18n/types';

/**
 * 客への合図だけを判断する。受付・確認・署名の可否は既存の釦が持つ。
 *
 * <p>🔴 ここに在る 6 つは<b>釦の上に「下の「○○」を押してください」の 1 行を持つ</b>釦（席が在る頁だけ）。
 * 手の合図（動効 2「精致手势」）はこの一覧に<b>関係なく</b>、受付画面の中の青い主釦すべてに出る
 * （大王 2026-10-11「OCR 系统里所有需要客户点击的按钮部分都做成这种提醒动效」）。
 * 一覧に無い釦（電話の「完了」・編集の「決定」等）は 1 行を足さない —— 頁の高さを 1px も変えない。</p>
 */
export const COUNTER_NEXT_ACTIONS = {
  'counter-yes': 'counter.identity.yes',
  'counter-scan-read': 'counterTablet.scan.read',
  'counter-profile-ok': 'counterTablet.confirm.yes',
  'counter-contact-ok': 'counterTablet.confirm.yes',
  'counter-sign-submit': 'counterTablet.sign.submit',
  'counter-details-ok': 'counterTablet.details.ok',
} as const;

/** 釦の上の 1 行（案内・押せない理由）を持つ釦なら、その操作名の鍵。持たなければ null */
export function counterNextActionKey(target: string) {
  return Object.prototype.hasOwnProperty.call(COUNTER_NEXT_ACTIONS, target)
    ? COUNTER_NEXT_ACTIONS[target as keyof typeof COUNTER_NEXT_ACTIONS]
    : null;
}

/**
 * 押せない理由（大王 2026-10-11「添加完了以后底下那个按钮才能变蓝」・草稿 ①③）。
 * fix＝客が直す物が残っている（赤）／todo＝次にすること（青。署名の前など、何も間違っていない）／
 * wait＝係員を待っている（灰）。理由を言わない灰色の釦を作らない（`guard-must-offer-an-exit`）。
 */
export type CounterPrimaryReason = { key: TranslationKey; tone: 'fix' | 'todo' | 'wait' | 'staff'; params?: Record<string, string | number> };

export function counterNextActionBlocked(state: {
  serving: boolean;
  active: boolean;
  busy: boolean;
  registrationBusy: boolean;
  hasError: boolean;
  sourceConflict: boolean;
  restoring: boolean;
}): boolean {
  return !state.serving || !state.active || state.busy || state.registrationBusy
    || state.hasError || state.sourceConflict || state.restoring;
}

/**
 * いまこの釦に手の合図を出してよいか。
 * `cue: false` は「客に押させたくない」釦（「はい、私ではありません」・電話を「とばす」の確かめ）—— 合図で背中を押さない。
 */
export function counterNextActionReady(state: {
  cue: boolean;
  scoped: boolean;
  blocked: boolean;
  disabled: boolean;
  editing: boolean;
  hidden: boolean;
  handled: boolean;
}): boolean {
  return state.cue && state.scoped
    && !state.blocked && !state.disabled && !state.editing && !state.hidden && !state.handled;
}

/**
 * 釦が押せるようになってから手を出すまで（大王 2026-10-28 草稿 v10「按钮真能按的那一刻起 1 秒后出」）。
 * 頁が入れ替わる動き（counter-face-in・段差込み 340ms）より長いので、入れ替わりの途中には出ない。
 */
export const COUNTER_CUE_INITIAL_MS = 1_000;
/** 押せるようになってからこれだけ押されなければ、光の輪を明るく大きくする（草稿 v10 の時間軸「8 秒没点→光圈加亮加大」） */
export const COUNTER_CUE_STRONG_MS = 8_000;
/** 押せるようになってからこれだけ押されなければ、穏やかな声を 1 回（「こちらを押してください」・熟練モードでも鳴らす・草稿 v10 の 16 秒） */
export const COUNTER_CUE_VOICE_MS = 16_000;

/** 青い主釦の合図の強さ。off＝出さない／gentle＝三層（手・光の輪の呼吸・釦の軽い膨らみ）／strong＝光の輪を強く */
export type CounterCueLevel = 'off' | 'gentle' | 'strong';

/**
 * 押せるようになってからの経過（ms・押せない間は null）→ 合図の強さ（大王 2026-10-28 草稿 v10・新客も老客も同じ）。
 * 声を鳴らした後もそれ以上は強めない —— 強いまま、手と同じ巡りの間を置いて繰り返すだけ。
 */
export function counterCueLevel(readyForMs: number | null): CounterCueLevel {
  if (readyForMs == null || readyForMs < COUNTER_CUE_INITIAL_MS) return 'off';
  return readyForMs < COUNTER_CUE_STRONG_MS ? 'gentle' : 'strong';
}
/**
 * 手の合図 1 巡の長さ（大王 2026-10-11 動効 2「精致手势」: 手が入る→押す→釦が縮んで戻る→指先の波紋→手が消える→間）。
 * 値の実体は `styles/counter-next-action.css`。ここは試験と注記のための写し。
 */
export const COUNTER_CUE_GESTURE_MS = 2_800;
/**
 * 署名の頁で「同意して送信」の合図を点けるまで、筆が止まっている時間（大王 2026-10-10 動画「确认按钮一直在乱跳」）。
 * 一画ごとに点けたり消したりせず、書き終えて手が止まってから 1 度だけ点け、点いたら書き足しても消さない。
 */
export const COUNTER_SIGN_CUE_SETTLE_MS = 1_000;
