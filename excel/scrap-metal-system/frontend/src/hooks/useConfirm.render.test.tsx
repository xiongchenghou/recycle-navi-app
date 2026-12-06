// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import Modal from '../components/ui/Modal';
import { topLayer } from '../utils/layerStack';
import { useConfirm, type ConfirmRequest } from './useConfirm';

afterEach(cleanup);

const REQ: ConfirmRequest = { title: '消します', message: '戻せません', confirmText: '消す', cancelText: 'やめる', variant: 'error' };

function Host({ onAnswer, onCloseModal }: { onAnswer: (ok: boolean) => void; onCloseModal?: () => void }) {
  const { ask, dialog } = useConfirm();
  const go = () => void ask(REQ).then(onAnswer);
  const body = <><button type="button" onClick={go}>聞く</button><button type="button" onClick={() => void ask(REQ).then(a => onAnswer(a))}>もう一度</button>{dialog}</>;
  return onCloseModal ? <Modal title="宿主" onClose={onCloseModal}>{body}</Modal> : body;
}

describe('useConfirm', () => {
  it('🔴 押した釦の答えが await で返り、消えたら元の釦へ焦点が戻る', async () => {
    const answers: boolean[] = [];
    render(<Host onAnswer={a => answers.push(a)} />);
    const trigger = screen.getByRole('button', { name: '聞く' });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog').textContent).toContain('戻せません');
    // 安全側（やめる）に焦点が居る
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'やめる' }));
    fireEvent.click(screen.getByRole('button', { name: '消す' }));
    await waitFor(() => expect(answers).toEqual([true]));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    await waitFor(() => expect(answers).toEqual([true, false]));
  });

  it('🔴 弹窗の中で聞いても Escape は確認だけを閉じ、宿主の弹窗は閉じない', async () => {
    const onClose = vi.fn();
    const answers: boolean[] = [];
    render(<Host onAnswer={a => answers.push(a)} onCloseModal={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: '聞く' }));
    // 帳簿の一番上に載る＝宿主の Escape と戻るは確認の裏で走らない
    expect(topLayer()).toMatch(/^confirm:/);
    // body 直下へ出る＝弹窗の箱に裁たれない
    const card = screen.getByRole('button', { name: 'やめる' }).closest('[role="dialog"]') as HTMLElement;
    expect(card.closest('.z-\\[60\\]')).toBeNull();
    expect(card.closest('.z-\\[80\\]')).not.toBeNull();
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    await waitFor(() => expect(answers).toEqual([false]));
    expect(onClose).not.toHaveBeenCalled();
    expect(topLayer()).toBeNull();
  });

  it('確認の中の押下は宿主へ漏れない', () => {
    const outer = vi.fn();
    function Wrap() {
      const [, force] = useState(0);
      return <div onClick={() => { outer(); force(n => n + 1); }} role="presentation"><Host onAnswer={() => {}} /></div>;
    }
    render(<Wrap />);
    fireEvent.click(screen.getByRole('button', { name: '聞く' }));
    outer.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(outer).not.toHaveBeenCalled();
  });

  it('開いている間に重ねて聞かれたら「いいえ」、先の確認はそのまま', async () => {
    let ask: (r: ConfirmRequest) => Promise<boolean> = async () => false;
    function Probe() { const c = useConfirm(); ask = c.ask; return <>{c.dialog}</>; }
    render(<Probe />);
    let first: Promise<boolean> = Promise.resolve(false);
    act(() => { first = ask(REQ); });
    await expect(ask({ ...REQ, title: '二つ目' })).resolves.toBe(false);
    expect(screen.getByRole('heading').textContent).toBe('消します');
    fireEvent.click(screen.getByRole('button', { name: '消す' }));
    await expect(first).resolves.toBe(true);
  });

  it('答える前に画面が消えたら「いいえ」で終わる（待ちが宙づりにならない）', async () => {
    let ask: (r: ConfirmRequest) => Promise<boolean> = async () => false;
    function Probe() { const c = useConfirm(); ask = c.ask; return <>{c.dialog}</>; }
    const { unmount } = render(<Probe />);
    let p: Promise<boolean> = Promise.resolve(true);
    act(() => { p = ask(REQ); });
    unmount();
    await expect(p).resolves.toBe(false);
  });
});
