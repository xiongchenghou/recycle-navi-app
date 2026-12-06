// 画面が切り替わった直後の残留クリック・連打だけを次の操作に流さない。
export const ENTRY_TRANSITION_GUARD_MS = 400;

export function shouldIgnoreEntryTransitionClick(detail, blockedUntil, now, freshPointerPress = false) {
  return detail > 0 && now < blockedUntil && !(detail === 1 && freshPointerPress === true);
}
