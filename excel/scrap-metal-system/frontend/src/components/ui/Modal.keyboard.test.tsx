// @vitest-environment jsdom
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Modal from './Modal';
import { useLayoutStore } from '../../stores/useLayoutStore';

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

describe('Modal keyboard ownership', () => {
  // 🔴 描画が確定してから passive effect が走るまでの隙間に来た Escape も、
  // **その時点の** onClose で閉じること。listener の依存配列に onClose を置くと、
  // この隙間では一つ前の描画の閉包が document に張られたままで、
  // 「送信中だから閉じない」のような古い状態を見て Escape が黙って無視される。
  // CashCountDialog がこれで CI だけ偶発的に赤くなっていた
  //（400 の拒否文言が出た瞬間の Escape が working:true の閉包に食われた）。
  it('描画済み・effect 未実行の隙間に来た Escape も最新の onClose で閉じる', async () => {
    const onClose = vi.fn();
    function Host() {
      const [busy, setBusy] = useState(false);
      const [done, setDone] = useState(false);
      const run = async () => {
        setBusy(true);
        await Promise.resolve();
        setBusy(false);
        setDone(true);
      };
      return (
        <Modal title="点検" onClose={() => { if (!busy) onClose(); }}>
          <button onClick={() => { void run(); }}>送信</button>
          <p>{done ? '応答が来ました' : '未送信'}</p>
        </Modal>
      );
    }
    render(<Host />);

    // 「応答が来ました」が DOM に出た直後（= commit 済み・passive effect はまだ）の
    // マイクロタスクで Escape を撃つ。スケジューラ次第で実際に起きる並び
    const fired = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (screen.queryByText('応答が来ました')) {
          observer.disconnect();
          fireEvent.keyDown(document, { key: 'Escape' });
          resolve();
        }
      });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    fireEvent.click(screen.getByRole('button', { name: '送信' }));
    await fired;

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([['ja-JP', '閉じる （Esc）'], ['zh-CN', '关闭 （Esc）'], ['en-US', 'Close (Esc)']] as const)('localizes the default close control for %s', (locale, name) => {
    useLayoutStore.setState({ locale });
    render(<Modal title="詳細" onClose={vi.fn()}>内容</Modal>);
    expect(screen.getByRole('button', { name })).toBeTruthy();
  });

  it('opens on the container, wraps Tab, skips disabled controls and returns focus to its trigger', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const close = vi.fn();
    const { unmount } = render(<Modal title="入金" onClose={close}><input aria-label="金額" /><button disabled>保存中</button><button>取消</button></Modal>);
    const dialog = screen.getByRole('dialog', { name: '入金' });
    const closeButton = screen.getByRole('button', { name: '閉じる （Esc）' });
    const cancel = screen.getByRole('button', { name: '取消' });
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);
    fireEvent.keyDown(closeButton, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);
    fireEvent.click(closeButton);
    expect(close).toHaveBeenCalledTimes(1);
    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('keeps an intentional autofocus choice and restores the opening trigger', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const { unmount } = render(<Modal title="検索" onClose={vi.fn()}><input autoFocus aria-label="顧客" /></Modal>);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '顧客' }));
    unmount();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('leaves portalled child dialog Tab and Escape with the child and preserves IME cancellation', () => {
    const parentClose = vi.fn();
    const childClose = vi.fn();
    render(<Modal title="親" onClose={parentClose}>{createPortal(<Modal title="子" onClose={childClose}><input autoFocus aria-label="子入力" /><button>子の最後</button></Modal>, document.body)}</Modal>);
    const childInput = screen.getByRole('textbox', { name: '子入力' });
    expect(document.activeElement).toBe(childInput);
    childInput.focus();
    fireEvent.keyDown(childInput, { key: 'Escape', isComposing: true });
    expect(childClose).not.toHaveBeenCalled();
    fireEvent.keyDown(childInput, { key: 'Escape' });
    expect(childClose).toHaveBeenCalledTimes(1);
    expect(parentClose).not.toHaveBeenCalled();
    const childLast = screen.getByRole('button', { name: '子の最後' });
    childLast.focus();
    fireEvent.keyDown(childLast, { key: 'Tab' });
    expect(document.activeElement?.closest('[role="dialog"]')?.getAttribute('aria-label')).toBe('子');
  });

  it('does not steal focus when another layer has taken ownership before this one unmounts', () => {
    const { unmount } = render(<Modal title="詳細" onClose={vi.fn()}>内容</Modal>);
    const next = document.createElement('button');
    document.body.append(next);
    next.focus();
    unmount();
    expect(document.activeElement).toBe(next);
    next.remove();
  });

  it('closes from the backdrop but not from clicks inside the dialog', () => {
    const close = vi.fn();
    const { container } = render(<Modal title="詳細" onClose={close}><button>内容</button></Modal>);
    fireEvent.click(screen.getByRole('button', { name: '内容' }));
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(container.querySelector('.system-modal__backdrop')!);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
