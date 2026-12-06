// @vitest-environment jsdom
//
// 紙のメモ版（裁定 270〔仮番〕・大王 11-12 問答卡）の「送信」の色と状態の一句の画面の接線（A #1609 追い ②）:
// 判断は fieldModel の sendButtonSolid / statusLineOf（単体テスト済み）。ここでは画面がそれを読んでいることを固定する。
// - 全部そろった来場 → 実心の青（.p）・「できました。送信してください」
// - 品名だけで重さがまだ → 白抜き（.po）・「重さを入れてください」
// - 戻された来場を「修正する→決定」→ 実心の青（再送は入力の途中ではない）
// - 車番を「あとで」にした来場 → 灰色（.p も .po も無い・裁定 249）
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { catsBox } from './fieldRows.testHelper';

const mem = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
});
afterEach(() => { cleanup(); mem.clear(); });

const sendBtn = () => screen.getByTestId('field-send');
const line = () => screen.getByTestId('field-status-line').textContent ?? '';
const press = (label: string) => {
  const b = screen.getAllByRole('button').filter((x) => x.textContent?.trim() === label && !(x as HTMLButtonElement).disabled).pop();
  expect(b, label).toBeTruthy();
  fireEvent.click(b!);
};

describe('送信の色と状態の一句（画面の接線）', () => {
  it('🔴 全部そろった来場: 送信は実心の青（.p）・「できました。送信してください」', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(sendBtn().classList.contains('p')).toBe(true);
    expect(sendBtn().classList.contains('po')).toBe(false);
    expect(line()).toContain('できました');
  });

  it('🔴 品名だけで重さがまだ: 送信は白抜き（.po）で押せる・「重さを入れてください」', async () => {
    const port = createFakeFieldPort('input');
    port.plateCandidates = async (v) => ({ ok: true, number: v, items: v === '4321' ? [{ number: '4321', region: '姫路', class: '400', kana: 'え' }] : [] });
    const amendPlate = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByLabelText('新しい車'));
    const np = within(screen.getByTestId('field-numpad'));
    for (const k of '4321') fireEvent.click(np.getByLabelText(k));
    fireEvent.click((await screen.findAllByTestId('field-plate-cand'))[0]);
    await waitFor(() => expect(amendPlate).toHaveBeenCalledTimes(1));
    await screen.findByTestId('field-product-sheet');
    fireEvent.click(within(catsBox()).getByText('アルミ'));
    fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    await waitFor(() => expect(line()).toContain('重さを入れてください'));
    expect(sendBtn().classList.contains('po')).toBe(true);
    expect(sendBtn().classList.contains('p')).toBe(false);
    expect((sendBtn() as HTMLButtonElement).disabled).toBe(false);
  });

  it('🔴 戻された来場を「修正する→決定」: 送信は実心の青（.p）・「もう一度送ってください」', async () => {
    render(<FieldPage port={createFakeFieldPort('back')} initialLang="ja" />);
    await screen.findByTestId('field-status-line');
    press('修正する');
    press('決定');
    expect(line()).toContain('もう一度送ってください');
    expect(sendBtn().classList.contains('p')).toBe(true);
    expect(sendBtn().classList.contains('po')).toBe(false);
  });

  it('車番を「あとで」にした来場: 灰色の送信は .p も .po も持たない（文言と押せないことは weightFirst の 140 が見る）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" initialSheet="numpad" />);
    fireEvent.click(await screen.findByTestId('field-plate-later'));
    fireEvent.click(await screen.findByTestId('field-plate-skip'));
    await screen.findByTestId('field-plate-not-yet');
    expect((sendBtn() as HTMLButtonElement).disabled).toBe(true);
    expect(sendBtn().classList.contains('p')).toBe(false);
    expect(sendBtn().classList.contains('po')).toBe(false);
  });
});
