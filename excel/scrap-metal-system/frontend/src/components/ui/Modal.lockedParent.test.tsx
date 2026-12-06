// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import Modal from './Modal';

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

// Tailwind utilities used by the actual locked SlipForm customer card and modal.
const pointerStyles = '.pointer-events-none { pointer-events: none; } .pointer-events-auto { pointer-events: auto; }';

it('restores pointer interaction inside a completed-slip customer card without unlocking the card', () => {
  const onApply = vi.fn();
  function Host() {
    const [open, setOpen] = useState(true);
    return <>
      <style>{pointerStyles}</style>
      <section className="pointer-events-none" data-testid="locked-customer-card">
        <input disabled aria-label="保存済みの顧客" value="TEST CUSTOMER" readOnly />
        {open && <Modal title="本人確認記録" onClose={() => setOpen(false)}>
          <button onClick={onApply}>選択項目を確認</button>
        </Modal>}
      </section>
    </>;
  }
  render(<Host />);
  const card = screen.getByTestId('locked-customer-card');
  const dialog = screen.getByRole('dialog', { name: '本人確認記録' });
  // fireEvent does not perform browser hit testing: check CSS inheritance first.
  expect(getComputedStyle(card).pointerEvents).toBe('none');
  expect(getComputedStyle(dialog).pointerEvents).toBe('auto');
  expect(getComputedStyle(screen.getByRole('button', { name: '閉じる （Esc）' })).pointerEvents).toBe('auto');
  fireEvent.click(screen.getByRole('button', { name: '選択項目を確認' }));
  expect(onApply).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '閉じる （Esc）' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(getComputedStyle(card).pointerEvents).toBe('none');
  expect((screen.getByRole('textbox', { name: '保存済みの顧客' }) as HTMLInputElement).disabled).toBe(true);
  expect((screen.getByRole('textbox', { name: '保存済みの顧客' }) as HTMLInputElement).value).toBe('TEST CUSTOMER');
});

it('preserves the caller close guard while a request is pending and permits closing after rejection', async () => {
  let rejectRequest!: (error: Error) => void;
  const request = new Promise<void>((_, reject) => { rejectRequest = reject; });
  const onClose = vi.fn();
  function Host() {
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const submit = async () => {
      setBusy(true);
      try { await request; }
      catch { setFailed(true); }
      finally { setBusy(false); }
    };
    return <>
      <style>{pointerStyles}</style>
      <section className="pointer-events-none">
        <Modal title="本人確認記録" onClose={() => { if (!busy) onClose(); }}>
          <button disabled={busy} onClick={() => { void submit(); }}>送信</button>
          {failed && <p>保存できませんでした</p>}
        </Modal>
      </section>
    </>;
  }
  render(<Host />);
  fireEvent.click(screen.getByRole('button', { name: '送信' }));
  fireEvent.click(screen.getByRole('button', { name: '閉じる （Esc）' }));
  expect(onClose).not.toHaveBeenCalled();
  expect((screen.getByRole('button', { name: '送信' }) as HTMLButtonElement).disabled).toBe(true);
  rejectRequest(new Error('permission denied'));
  await screen.findByText('保存できませんでした');
  fireEvent.click(screen.getByRole('button', { name: '閉じる （Esc）' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
