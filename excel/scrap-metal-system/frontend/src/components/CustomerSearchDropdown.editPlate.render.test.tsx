// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { customerApi } from '../api/customers';
import { translate } from '../i18n';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Customer } from '../types';

/** 候補行の「編集」の車牌（裁定 233）: 札を押すたびに档案へ書かず、保存を押したときだけ書く。 */
const suggestions = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('../hooks/usePlateSuggestions', () => ({ usePlateSuggestions: (customerId: unknown) => {
  suggestions.calls.push(customerId);
  return { regions: ['品川', '湘南'], classes: ['300'], kanas: [], loading: false };
} }));

beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); }, clear: () => values.clear(),
    } });
  }
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
  (Element.prototype as { scrollTo?: unknown }).scrollTo = vi.fn();
});
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 9 });
  vi.spyOn(customerApi, 'update').mockResolvedValue({ data: {} } as never);
  vi.spyOn(customerApi, 'listContacts').mockResolvedValue({ data: [] } as never);
  vi.spyOn(customerApi, 'getDetail').mockReturnValue(new Promise(() => {}) as never);
  vi.spyOn(customerApi, 'getTransactions').mockReturnValue(new Promise(() => {}) as never);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const customer = { id: 1, name: '見本 太郎', plateNo: '333', region: '品川', plateRegion: '品川', plateClass: '300', plateKana: 'あ' } as Customer;

function open() {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  render(<MemoryRouter><CustomerSearchDropdown results={[customer]} onSelect={onSelect} onClose={onClose} visible loading={false} counterTestMode={false} /></MemoryRouter>);
  fireEvent.mouseDown(screen.getByTitle(translate('ja-JP', 'ui.customerSearch.editFeaturesTitle')));
  fireEvent.click(screen.getByTestId('candidate-edit-plate'));
  return { onSelect, onClose, modal: within(screen.getByTestId('plate-detail-modal')) };
}

describe('候補行の編集: 車牌', () => {
  it('🔴 札を押しても書かない。保存で 1 回だけ書き、行の字が変わる', async () => {
    const { modal, onSelect } = open();
    fireEvent.click(modal.getByRole('button', { name: '湘南' }));
    expect(customerApi.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('plate-detail-modal-save'));
    fireEvent.click(await screen.findByRole('button', { name: 'この内容で保存' }));
    await waitFor(() => expect(customerApi.update).toHaveBeenCalledTimes(1));
    expect(customerApi.update).toHaveBeenCalledWith(1, { plateRegion: '湘南', region: '湘南', plateClass: '300', plateKana: 'あ' });
    await waitFor(() => expect(screen.queryByTestId('plate-detail-modal')).toBeNull());
    expect(screen.getByTestId('candidate-edit-plate-summary').textContent).toBe('湘南 300 あ');
    expect(onSelect).not.toHaveBeenCalled();
  });
  it('🔴 取消は書かず、候補の一覧も編集欄も残る', () => {
    const { modal, onClose } = open();
    fireEvent.click(modal.getByRole('button', { name: '湘南' }));
    fireEvent.click(screen.getByTestId('plate-detail-modal-cancel'));
    expect(customerApi.update).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('candidate-edit-plate-summary').textContent).toBe('品川 300 あ');
  });
  it('🔴 Esc は上の窓だけ閉じる（候補の一覧は閉じない・行も選ばない）', () => {
    const { onClose, onSelect, modal } = open();
    fireEvent.click(modal.getByRole('button', { name: '湘南' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByTestId('plate-detail-modal')).toBeNull();
    expect(screen.getByTestId('candidate-edit-plate')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(customerApi.update).not.toHaveBeenCalled();
  });
  it('🔴 窓の中の Enter・押下で候補を選ばない', () => {
    const { modal, onSelect, onClose } = open();
    fireEvent.keyDown(modal.getByLabelText('分類番号'), { key: 'Enter' });
    fireEvent.mouseDown(modal.getByRole('button', { name: '湘南' }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
  it('🔴 窓はこの候補の顧客で開く（よく使う地名・分類はこの人の分）・今のかなが格で押されている', () => {
    suggestions.calls.length = 0;
    const { modal } = open();
    expect(suggestions.calls).toContain(1);
    expect(modal.getByRole('button', { name: 'あ', pressed: true })).toBeTruthy();
  });
  it('🔴 窓の中を押しても候補の一覧はそれを「外」と読まない（編集欄も一覧も残る）', async () => {
    const { modal, onClose } = open();
    // 位置が決まる前の 1 コマ（data-placement がまだ無い）でも窓自身の印で「子の層」と読む。
    // 窓の onMouseDown の stopPropagation と二重の守り（両方外すと赤・片方なら緑を確認済み）
    document.querySelector('[role="group"][data-placement]')?.removeAttribute('data-placement');
    expect(document.querySelector('[role="group"][data-placement]')).toBeNull();
    fireEvent.mouseDown(modal.getByRole('button', { name: '湘南' }));
    fireEvent.mouseDown(modal.getByLabelText('かな'));
    // 一覧の「外」の処理は保存を待ってから閉じる（非同期）ので、待ってから見る
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('plate-detail-modal')).toBeTruthy();
    expect(screen.getByTestId('candidate-edit-plate')).toBeTruthy();
  });
  it('保存に失敗したら閉じず、行の字も変えない', async () => {
    vi.mocked(customerApi.update).mockRejectedValue(new Error('x'));
    const { modal } = open();
    fireEvent.click(modal.getByRole('button', { name: '湘南' }));
    fireEvent.click(screen.getByTestId('plate-detail-modal-save'));
    fireEvent.click(await screen.findByRole('button', { name: 'この内容で保存' }));
    await waitFor(() => expect(customerApi.update).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByTestId('plate-detail-modal')).toBeTruthy();
    expect(screen.getByTestId('candidate-edit-plate-summary').textContent).toBe('品川 300 あ');
  });
});
