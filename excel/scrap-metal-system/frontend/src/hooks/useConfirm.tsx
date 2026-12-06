import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import ConfirmDialog from '../components/ConfirmDialog';
import { useLayer } from './useLayer';

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmText: string;
  cancelText: string;
  variant?: 'confirm' | 'warning' | 'error';
}

/**
 * `window.confirm` の置き換え。処理の途中で `await ask({...})` と聞ける（呼び出し側は状態を持たない）。
 * `dialog` は画面のどこへ置いてもよい —— body 直下へ出すので、弹窗の中から呼んでも裁たれない。
 *
 * - 帳簿（useLayer）へ載せるので、宿主の Escape は確認の裏で走らない
 * - 開いている間に重ねて聞かれたら「いいえ」（確認の上に確認を積まない）
 * - 答える前に画面が消えたら「いいえ」（待っている処理を宙づりにしない）
 */
export function useConfirm(): { ask: (request: ConfirmRequest) => Promise<boolean>; dialog: ReactNode } {
  const uid = useId();
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  useLayer(`confirm:${uid}`, !!request);

  const settle = useCallback((ok: boolean) => {
    const resolve = resolver.current;
    resolver.current = null;
    setRequest(null);
    resolve?.(ok);
  }, []);

  const ask = useCallback((next: ConfirmRequest) => {
    if (resolver.current) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setRequest(next);
    });
  }, []);

  useEffect(() => () => {
    resolver.current?.(false);
    resolver.current = null;
  }, []);

  const dialog = request ? createPortal(
    // portal でも React の出来事は親へ伝わるので、宿主の弹窗へ漏らさない
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
    <div onClick={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()}>
      <ConfirmDialog
        open
        title={request.title}
        message={request.message}
        variant={request.variant ?? 'confirm'}
        confirmText={request.confirmText}
        cancelText={request.cancelText}
        onConfirm={() => settle(true)}
        onCancel={() => settle(false)}
      />
    </div>,
    document.body,
  ) : null;

  return { ask, dialog };
}
