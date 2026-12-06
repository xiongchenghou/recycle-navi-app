import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useBrowserOffline } from './browserOffline.mjs';

export const LIST_REACHABILITY_REFRESH_MS = 1000;
const idle = { status: 'idle' };
const noSubscribe = () => () => {};

// Is the backend known to answer? One answer for the home and the new-car page, so leaving one for the other cannot reset it
// (#993 Codex P1). The connection counts as gone when the browser says so, when the background list re-read fails while Wi-Fi
// is up (the receiver keeps the list on screen and publishes nothing, so the failure itself is the signal), or when the list read
// itself failed (first load or 再取得 — the background re-read does not run over an error, #992 Codex P1).
// 🔴 It is latched: the browser coming back online is not proof that the backend answers (#993 Codex P1), so a cut stays a cut
// until a read actually answers — a re-read that resolves (changed or not) or a published ready / partial list. A re-read the
// receiver skipped (another read in flight, not ready) resolves null and changes nothing; a load in progress keeps the last answer.
// The re-read runs only while `active` (the screens that write a new car); elsewhere the last answer is kept as it was.
// `answered` is false until this controller's list has answered at least once (a ready / partial list, or a re-read that
// resolved): before that a new car must not be made either (#994 Codex P1 — a first read still loading or hanging left 来場を作る
// open), but that is not yet a cut, so `offline` (the notice) stays off; a first read that fails or times out becomes `error`.
export function useListReachability(controller, { active = true } = {}) {
  const browserOffline = useBrowserOffline();
  const state = useSyncExternalStore(
    controller ? listener => controller.subscribe(listener) : noSubscribe,
    () => controller ? controller.getSnapshot() : idle,
    () => controller ? controller.getSnapshot() : idle);
  const [unreachable, setUnreachable] = useState(browserOffline);
  const [listFailed, setListFailed] = useState(() => state.status === 'error');
  useEffect(() => { if (browserOffline) setUnreachable(true); }, [browserOffline]);
  const listed = state.status === 'ready' || state.status === 'partial';
  const [answeredBy, setAnsweredBy] = useState(() => listed ? controller : null);
  const seen = useRef(state);
  useEffect(() => {
    if (state.status === 'error') setListFailed(true);
    else if (state.status === 'ready' || state.status === 'partial') {
      setListFailed(false); setAnsweredBy(controller);
      // Only a list published after this screen came up is an answer; the snapshot it found on mounting is not.
      if (seen.current !== state && !browserOffline) setUnreachable(false);
    }
    seen.current = state;
  }, [state, browserOffline, controller]);
  useEffect(() => {
    if (!active || !controller || typeof controller.refresh !== 'function') return undefined;
    let flight = false;
    const id = setInterval(() => {
      if (flight || (typeof document !== 'undefined' && document.visibilityState === 'hidden') || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
      flight = true;
      try {
        Promise.resolve(controller.refresh()).then(
          answered => { flight = false; if (answered !== null && !(typeof navigator !== 'undefined' && navigator.onLine === false)) { setUnreachable(false); setAnsweredBy(controller); } },
          () => { flight = false; setUnreachable(true); });
      } catch { flight = false; /* the next tick tries again */ }
    }, LIST_REACHABILITY_REFRESH_MS);
    return () => clearInterval(id);
  }, [controller, active]);
  const offline = browserOffline || unreachable || listFailed;
  const answered = controller != null && answeredBy === controller;
  return { browserOffline, offline, answered, writable: !offline && answered };
}
