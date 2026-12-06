import { createContext, Fragment, useContext, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '../Locale.jsx';
import { CapsuleButton } from './CapsuleButton.jsx';
import { PauseIcon, PlusIcon, UndoIcon } from './icons.jsx';
import { settledPress } from '../navGuard.mjs';

// Whether the vehicle entry overlay is open (App). A page under it does not remount when it closes, but its
// controls do appear under the finger again (the V1 pill → the ＋ of the weight page), so closing counts as
// appearing for useSettledPress.
export const OverlayContext = createContext(false);

// I2: a screen-changing control that appears in the spot of a just-pressed one ignores pointer activation for
// its first ~400 ms on screen (rules in navGuard.mjs). `enabled` = only where such a collision exists.
// Returns the click handler to put on the button.
export function useSettledPress(onPress, enabled = true) {
  const settled = useSettledGate();
  return event => {
    if (!enabled || settled(event)) onPress?.(event);
  };
}

// The same rule as a check, for a page whose many controls share one mount (大秤 item tiles, task-22):
// `settled(event)` = this pointer press may act.
export function useSettledGate() {
  const shownAt = useRef(Infinity);
  const covered = useContext(OverlayContext);
  useLayoutEffect(() => { shownAt.current = performance.now(); }, [covered]);
  return event => settledPress({ detail: event?.detail, at: performance.now(), shownAt: shownAt.current });
}

// A plain button whose press is held back while it has just appeared under the finger (I2).
export function SettledButton({ onClick, ...props }) {
  const press = useSettledPress(onClick);
  return <button type="button" {...props} onClick={press}/>;
}

// H2-Quick-FromWeight: 「＋ 新しい来場」 next to the back control of every field work page —
// white, blue 2 px outline, 56 high. The page underneath keeps its half-done state.
export function QuickNewButton({ onClick }) {
  const t = useT();
  const press = useSettledPress(onClick);
  return <CapsuleButton variant="plain" className="c-quick-new" icon={<PlusIcon size={20}/>} aria-label={t('新しい来場を作る（この画面は途中のまま残る）')} onClick={press}>{t('新しい来場')}</CapsuleButton>;
}

// Left cluster of a toolbar: back capsule + 「＋ 新しい来場」. When the pair does not fit the toolbar's left
// column (portrait, en/vi labels) it steps down: 1 = the ＋ becomes a 56 × 56 round button; 2 = the back
// capsule also shows only its chevron. Labels stay as accessible names (visually hidden, not removed).
// Measured on a hidden full-width copy (same pattern as the bubble state line) so it cannot flip-flop.
const ROUND = 56, GAP = 12;
export function NavLead({ children }) {
  const box = useRef(null), probe = useRef(null);
  const [level, setLevel] = useState(0);
  const check = useRef(null);
  check.current = () => {
    if (!box.current || !probe.current) return;
    const [back, plus] = probe.current.children;
    const room = box.current.clientWidth + .5, full = probe.current.offsetWidth;
    const roundPlus = back ? back.offsetWidth + GAP + ROUND : ROUND;
    setLevel(full <= room ? 0 : roundPlus <= room || !back?.classList.contains('c-has-icon') || !plus ? 1 : 2);
  };
  // Every render: the back capsule can change (キャンセル ⇄ 戻る) without changing the probe's width.
  useLayoutEffect(() => check.current());
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => check.current());
    observer.observe(box.current); observer.observe(probe.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={box} className="c-navbar-lead" data-compact={level || undefined}>
    {children}
    <div ref={probe} className="c-navbar-lead-probe" aria-hidden="true" inert>{children}</div>
  </div>;
}

// The visit number inside the translated title is set in the numeral face (H2-Quick-NewVisit: 21 px).
function Numbered({ text, number }) {
  const parts = String(text).split(String(number));
  if (parts.length < 2) return text;
  return parts.map((part, i) => <Fragment key={i}>{part}{i < parts.length - 1 && <span className="c-num">{number}</span>}</Fragment>);
}

// H2-Quick-NewVisit / H2-Quick-Board: dark-green pill 「来場 N の計量に戻る」 + where you were.
// `back` = { title, detail, callNumber } from describeReturnPoint (Japanese source strings).
export function ReturnPill({ back, onClick, className = '' }) {
  const t = useT();
  const press = useSettledPress(onClick);
  const title = t(back.title), detail = t(back.detail);
  return <button type="button" className={`c-return-pill${className ? ` ${className}` : ''}`} aria-label={`${title} · ${detail}`} onClick={press}>
    <span className="c-return-pill-icon" aria-hidden="true"><UndoIcon size={22}/></span>
    <span className="c-return-pill-text" aria-hidden="true">
      <span className="c-return-pill-title"><Numbered text={title} number={back.callNumber}/></span>
      <span className="c-return-pill-detail">{detail}</span>
    </span>
  </button>;
}

// Neutral note (grey, pause mark, no green, no check): the interrupted input is still there.
export function PauseNote({ text }) {
  const t = useT();
  return <p className="c-pause-note" role="note"><PauseIcon/><span>{t(text)}</span></p>;
}
