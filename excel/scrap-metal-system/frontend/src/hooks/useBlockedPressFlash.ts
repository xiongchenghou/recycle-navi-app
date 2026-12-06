import { useEffect, useState, type RefObject } from 'react';

/** 灰の釦を押した瞬間、釦を深くしている時間（3-13・iPad 流程改版草稿 52HLVbtLd7ojozowwZKt12） */
export const BLOCKED_PRESS_DARK_MS = 120;
/** 同じく、釦の上の「押せない理由」の行を濃くしている時間 */
export const BLOCKED_REASON_FLASH_MS = 1000;

/**
 * 押せない（disabled）釦を押されたときの手応え。色だけを変える —— 縮めない・動かさない（裁定 111）。
 *
 * <p>disabled の原生釦は click を受けないので、統計（`useCounterUx` の VALIDATION_BLOCK）と同じく
 * 文書の捕獲段で pointerdown / touchstart を拾い、指の下がこの釦かを見る。
 * `elementFromPoint` が無い環境（jsdom）では事象の的で判断する。</p>
 */
export function useBlockedPressFlash(ref: RefObject<HTMLElement | null>, active: boolean): { dark: boolean; reasonFlash: boolean } {
  const [dark, setDark] = useState(false);
  const [reasonFlash, setReasonFlash] = useState(false);
  useEffect(() => {
    if (!active) return;
    let darkTimer: ReturnType<typeof setTimeout> | null = null;
    let flashTimer: ReturnType<typeof setTimeout> | null = null;
    const onDown = (e: Event) => {
      const el = ref.current;
      if (!el) return;
      const p = 'touches' in e ? (e as TouchEvent).touches[0] : (e as PointerEvent);
      const atPoint = p && typeof document.elementFromPoint === 'function' && Number.isFinite(p.clientX)
        ? document.elementFromPoint(p.clientX, p.clientY) : null;
      const hit = atPoint ?? (e.target instanceof Node ? e.target : null);
      if (!hit || !el.contains(hit)) return;
      if (darkTimer) clearTimeout(darkTimer);
      if (flashTimer) clearTimeout(flashTimer);
      setDark(true);
      setReasonFlash(true);
      darkTimer = setTimeout(() => setDark(false), BLOCKED_PRESS_DARK_MS);
      flashTimer = setTimeout(() => setReasonFlash(false), BLOCKED_REASON_FLASH_MS);
    };
    document.addEventListener('pointerdown', onDown, { capture: true, passive: true });
    document.addEventListener('touchstart', onDown, { capture: true, passive: true });
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('touchstart', onDown, true);
      if (darkTimer) clearTimeout(darkTimer);
      if (flashTimer) clearTimeout(flashTimer);
      setDark(false);
      setReasonFlash(false);
    };
  }, [active, ref]);
  return { dark, reasonFlash };
}
