import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { IpadJumpTarget } from './ipadTabJump';

/** 開単頁の道。`navConfig.CTA_ENTRY.to` と同じ */
export const ENTRY_PATH = '/new-slip';

/**
 * 「受け取る」へ焦点を置く。受付条は 1.5 秒おきに読み直すので、跳んだ直後にはまだ
 * 釦が出ていないことがある —— 出るまで少し待つ（最長 5 秒。出なければ何もしない）。
 *
 * <p>⚠️ 伝票タブは全部が同時に DOM に居る。タブ id で受付条を名指しして、
 * 別タブの同名の釦を拾わない。</p>
 */
export function focusCollectWhenReady(tabKey: string, timeoutMs = 5000): () => void {
  return focusWhenReady(`[data-counter-strip-tab="${CSS.escape(tabKey)}"] [data-testid="counter-strip-collect"]`, timeoutMs);
}

/**
 * 印刷待ちのタブの実行釦へ焦点を置く（大王 2026-10-13 方案 B）。Enter でそのまま印刷できる ——
 * 押すのは人。ここは焦点を置くだけで、印刷はしない。
 */
export function focusPrintWhenReady(tabKey: string, timeoutMs = 5000): () => void {
  return focusWhenReady(`[data-order-tab-id="${CSS.escape(tabKey)}"] [data-tour="btn-execute"]`, timeoutMs);
}

/**
 * 旧写しの帯の最初の釦へ焦点を置く（「証明書がない」の札で「前回の写しを使う」を押した直後・大王 2026-10-17）。
 * 人が押した直後だけ呼ぶ。採用はしない —— 自動採用できる写しは帯が自分で採る。
 */
export function focusStoredFrontWhenReady(tabKey: string, timeoutMs = 5000): () => void {
  return focusWhenReady(`[data-order-tab-id="${CSS.escape(tabKey)}"] [data-testid="stored-front-strip"] [data-stored-front-action]`, timeoutMs);
}

function focusWhenReady(selector: string, timeoutMs: number): () => void {
  const deadline = Date.now() + timeoutMs;
  let handle: number | null = null;
  const attempt = () => {
    // 呼んだ側は戻り値（取り消し）を捨てることがある（jumpToIpadTab）。画面が片付いた後に
    // 計時器だけ走っても投げずに止まる —— 試験では jsdom の片付け後に「document is not defined」になった。
    if (typeof document === 'undefined' || !document) {
      handle = null;
      return;
    }
    const btn = document.querySelector<HTMLButtonElement>(selector);
    if (btn && !btn.disabled) {
      btn.focus();
      handle = null;
      return;
    }
    if (Date.now() < deadline) handle = window.setTimeout(attempt, 150);
  };
  attempt();
  return () => { if (handle != null) window.clearTimeout(handle); };
}

/**
 * そのタブへ跳ぶ。開単頁の外に居れば開単頁へ移ってから。
 *
 * <p>🔴 <b>人が押したときだけ</b>呼ぶ（F8・「このタブへ」・「受け取りへ」）。
 * 署名が届いても勝手には跳ばない —— 打っている数字が別の伝票へ入る。</p>
 */
export function jumpToIpadTab(
  target: IpadJumpTarget,
  navigate: (to: string) => void,
  pathname: string,
): void {
  useSlipTabStore.getState().setActiveTab(target.tabKey);
  if (pathname !== ENTRY_PATH) navigate(ENTRY_PATH);
  if (target.focusCollect) focusCollectWhenReady(target.tabKey);
  else if (target.focusPrint) focusPrintWhenReady(target.tabKey);
}
