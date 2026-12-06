// I2 (round-2 review, fix round 1 ruling): a double tap (or a glove bounce) 180 ms apart pressed ＋ and then
// the return pill that appeared under the finger — two screen changes for one intent. Per control and
// mount-based: a control that takes the place of a just-pressed one ignores POINTER activation for its first
// NAV_SETTLE_MS on screen. Keyboard activation (Enter / Space, click detail 0) always acts. No shared clock:
// pressing one control never holds back another. No visible feedback: nobody means to tap a control within
// 400 ms of it appearing. Times are milliseconds on one clock (performance.now() in the browser).
export const NAV_SETTLE_MS = 400;

export function settledPress({ detail, at, shownAt, ms = NAV_SETTLE_MS }) {
  return detail === 0 || at - shownAt >= ms;
}
