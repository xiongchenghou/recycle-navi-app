// @vitest-environment jsdom
//
// 外場へ戻した札（大王 2026-10-24 問答卡①）: 何も変えずに「修正する→決定」でも、もう一度送れる状態になる描画テスト（偽ポート）。
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';

const mem = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
});
afterEach(() => { cleanup(); mem.clear(); });

const press = (label: string) => {
  const b = screen.getAllByRole('button').filter((x) => x.textContent?.trim() === label && !(x as HTMLButtonElement).disabled).pop();
  expect(b, label).toBeTruthy();
  fireEvent.click(b!);
};

describe('外場へ戻した札の「決定」', () => {
  it('🔴 値を変えずに「修正する→決定」でも、その来場は直したことになり「もう一度送ってください」が出る（A 変異 PG-NOMARK）', async () => {
    render(<FieldPage port={createFakeFieldPort('back')} initialLang="ja" />);
    const line = await screen.findByTestId('field-status-line');
    expect(line.textContent).not.toContain('直しました');
    press('修正する');
    press('決定');
    expect(screen.getByTestId('field-status-line').textContent).toContain('直しました。もう一度送ってください');
  });
});
