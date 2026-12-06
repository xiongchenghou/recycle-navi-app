import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** 開いた直後の Enter（開く前から押していた／前の画面の確定の続き）を拾わない保護期間 */
export const ENTER_CONFIRM_GUARD_MS = 300;

/**
 * 帳簿へ載せる確認ダイアログ（出納帳へ記入・売鉄記録へ計上）を Enter で確定する。
 *
 * <p>大王 2026-10-18「最后的记入出纳账按钮能不能做成按回车键就能确认，现在只能用鼠标点确认」。</p>
 * <ul>
 *   <li>開いたら主ボタンへ焦点を置く（Modal は子が既に焦点を持っていればそれを尊重する）</li>
 *   <li>Enter は開いてから新しく押されたものだけ: キーリピート・IME 変換中（keyCode 229 を含む）・開いて {@link ENTER_CONFIRM_GUARD_MS} ms 以内は無視</li>
 *   <li>処理中（busy／前の確定がまだ終わっていない）は 2 回目を送らない</li>
 *   <li>焦点が別のボタン（「あとで」等）にあるときはそのボタンの既定動作に任せる</li>
 * </ul>
 * 主ボタンの Enter も既定動作（click）を止めてここで一本化する —— 止めないと保護期間を素通りする。
 *
 * <p>{@code enabled=false} の間は焦点も Enter も一切触らない（既定 true）。</p>
 */
export function useEnterToConfirm({ onConfirm, busy, primaryRef, enabled = true }: {
  onConfirm: () => unknown;
  busy: boolean;
  primaryRef: RefObject<HTMLButtonElement | null>;
  enabled?: boolean;
}) {
  const onConfirmRef = useRef(onConfirm);
  const busyRef = useRef(busy);
  useLayoutEffect(() => {
    onConfirmRef.current = onConfirm;
    busyRef.current = busy;
  });

  useEffect(() => {
    if (!enabled) return;
    const openedAt = Date.now();
    let firing = false;
    primaryRef.current?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      // Safari／iPad は変換確定の Enter を isComposing=false・keyCode 229 で送ってくる（ui/Modal と同じ扱い）
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
      const primary = primaryRef.current;
      const dialog = primary?.closest('[role="dialog"]');
      if (!primary || !dialog) return;
      const target = event.target instanceof Element ? event.target : null;
      // 別のダイアログ・別の入力欄に焦点があるときは触らない
      if (target && target !== document.body && !dialog.contains(target)) return;
      if (target && target !== primary && target.closest('button, a, input, textarea, select, [role="button"]')) return;
      event.preventDefault();
      if (event.repeat || firing || busyRef.current) return;
      if (Date.now() - openedAt < ENTER_CONFIRM_GUARD_MS) return;
      firing = true;
      void Promise.resolve()
        .then(() => onConfirmRef.current())
        .finally(() => { firing = false; });
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [primaryRef, enabled]);
}
