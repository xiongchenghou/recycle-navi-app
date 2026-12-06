// @vitest-environment jsdom
//
// 外れた後に返事が来ても落ちない（2026-11-08 main の CI が偶発で赤: 試験の後片付けで window が消えた後、
// 書き込みの返事で setState → React が window.event を読み「window is not defined」の Unhandled Rejection）
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import FieldPairingPage from './FieldPairingPage';
import { createFakeFieldPairing } from './fakeFieldPairing';
import type { FieldJoinOutcome } from './fieldPairing';
import { createFakeFieldPort } from './fakeFieldPort';
import { openDedField } from './fieldRows.testHelper';

afterEach(cleanup);

/** 後片付けの後（window が無い）に返事を返し、その間に投げられた未処理の拒否を集める */
async function answerAfterTeardown(answer: () => Promise<unknown> | void): Promise<unknown[]> {
  const caught: unknown[] = [];
  const onRejection = (e: unknown) => { caught.push(e); };
  process.on('unhandledRejection', onRejection);
  const g = globalThis as { window?: unknown };
  const w = g.window;
  delete g.window;
  try {
    await answer();
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  } finally {
    g.window = w;
    process.off('unhandledRejection', onRejection);
  }
  return caught;
}

describe('外れた後の返事', () => {
  it('🔴 行の保存の返事が後片付けの後に来ても、未処理の拒否を出さない', async () => {
    const port = createFakeFieldPort('input');
    let release!: () => Promise<unknown>;
    const real = port.saveRow.bind(port);
    vi.spyOn(port, 'saveRow').mockImplementation((tab, row) => new Promise((ok, ng) => { release = () => { const p = real(tab, row); p.then(ok, ng); return p.catch(() => undefined); }; }));
    const { unmount } = render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    openDedField(screen.getAllByTestId('field-row')[0], 'tare');
    fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByLabelText('key 2'));
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await waitFor(() => expect(port.saveRow).toHaveBeenCalledTimes(1));
    unmount();
    expect(await answerAfterTeardown(() => release())).toEqual([]);
  });

  it('🔴 接続コードの返事が後片付けの後に来ても、未処理の拒否を出さない', async () => {
    const port = createFakeFieldPairing({ delayMs: 0 });
    let release!: () => void;
    vi.spyOn(port, 'join').mockImplementation(() => new Promise<FieldJoinOutcome>((ok) => { release = () => ok({ kind: 'unknown' }); }));
    const { unmount } = render(<FieldPairingPage port={port} onJoined={() => undefined} initialLang="ja" />);
    for (const c of '482617') fireEvent.click(screen.getByRole('button', { name: c }));
    fireEvent.click(screen.getByTestId('pairing-connect'));
    await waitFor(() => expect(port.join).toHaveBeenCalledTimes(1));
    unmount();
    expect(await answerAfterTeardown(() => release())).toEqual([]);
  });

  it('🔴 来場の削除の返事が後片付けの後に来ても、未処理の拒否を出さない', async () => {
    const port = createFakeFieldPort('input');
    let release!: () => void;
    vi.spyOn(port, 'discard').mockImplementation(() => new Promise<void>((ok) => { release = () => ok(); }));
    const { unmount } = render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    if (!screen.queryByTestId('field-discard')) fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-discard'));
    fireEvent.click(screen.getByTestId('field-discard-yes'));
    await waitFor(() => expect(port.discard).toHaveBeenCalledTimes(1));
    unmount();
    expect(await answerAfterTeardown(() => release())).toEqual([]);
  });

  it('🔴 「結果を確認」の返事が後片付けの後に来ても、未処理の拒否を出さない', async () => {
    const port = createFakeFieldPairing({ delayMs: 0 });
    let release!: () => void;
    vi.spyOn(port, 'join').mockResolvedValue({ kind: 'unknown' });
    vi.spyOn(port, 'checkResult').mockImplementation(() => new Promise<FieldJoinOutcome>((ok) => { release = () => ok({ kind: 'unknown' }); }));
    const { unmount } = render(<FieldPairingPage port={port} onJoined={() => undefined} initialLang="ja" />);
    for (const c of '999999') fireEvent.click(screen.getByRole('button', { name: c }));
    fireEvent.click(screen.getByTestId('pairing-connect'));
    fireEvent.click(await screen.findByText('結果を確認'));
    await waitFor(() => expect(port.checkResult).toHaveBeenCalledTimes(1));
    unmount();
    expect(await answerAfterTeardown(() => release())).toEqual([]);
  });
});
