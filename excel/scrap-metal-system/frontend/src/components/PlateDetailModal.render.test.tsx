// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import PlateDetailModal from './PlateDetailModal';
import { useLayoutStore } from '../stores/useLayoutStore';
import { VALID_PLATE_KANA } from '../utils/plateValidation';
import plateCss from '../styles/PlateQuickEntry.css?raw';
import orderEntryCss from '../styles/order-entry.css?raw';

vi.mock('../hooks/usePlateSuggestions', () => ({ usePlateSuggestions: () => ({ regions: ['品川', '湘南'], classes: ['300'], kanas: [], loading: false }) }));

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
});
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

const initial = { region: '品川', plateClass: '300', kana: 'あ', plateNo: '333' };
function show(over: Partial<Parameters<typeof PlateDetailModal>[0]> = {}) {
  const onSave = vi.fn().mockResolvedValue(true);
  const onCancel = vi.fn();
  const onParentClick = vi.fn();
  const onParentKey = vi.fn();
  render(<div role="presentation" onClick={onParentClick} onKeyDown={onParentKey}>
    <PlateDetailModal title="見本" initial={initial} saveLabel="保存" askOverwrite={false} onSave={onSave} onCancel={onCancel} getAnchor={() => document.body} {...over} />
  </div>);
  return { onSave, onCancel, onParentClick, onParentKey };
}
const modal = () => within(screen.getByTestId('plate-detail-modal'));
const save = () => fireEvent.click(screen.getByTestId('plate-detail-modal-save'));
const outside = () => fireEvent.click(document.querySelector('.bg-black\\/35')!);

describe('下書き', () => {
  it('札を押しても保存しない。主釦で 1 回だけ下書きを渡す', async () => {
    const { onSave } = show();
    fireEvent.click(modal().getByRole('button', { name: '湘南' }));
    fireEvent.click(modal().getByRole('button', { name: 'か' }));
    expect(onSave).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith({ region: '湘南', plateClass: '300', kana: 'か', plateNo: '333' });
  });
  it('🔴 かなをローマ字で打ちかけのまま保存しない（前の字を黙って送らない）。外を押しても捨てない', async () => {
    const { onSave, onCancel } = show();
    const kana = screen.getByLabelText('かな') as HTMLInputElement;
    fireEvent.change(kana, { target: { value: 'k' } });
    save();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('plate-detail-modal-foot').textContent).not.toBe('');
    outside();
    expect(onCancel).not.toHaveBeenCalled();
  });
  it('取消は保存しない', () => {
    const { onSave, onCancel } = show();
    fireEvent.click(modal().getByRole('button', { name: '湘南' }));
    fireEvent.click(screen.getByTestId('plate-detail-modal-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });
  it('🔴 Esc は変えた後でも閉じて捨てる（外を押したときと違う）', () => {
    const { onSave, onCancel } = show();
    fireEvent.click(modal().getByRole('button', { name: '湘南' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });
  it('保存に失敗したら閉じず、失敗を言う', async () => {
    show({ onSave: vi.fn().mockResolvedValue(false) });
    save();
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByTestId('plate-detail-modal')).toBeTruthy();
  });
  it('打ちかけの地域があると保存せず理由を言う', () => {
    const { onSave } = show();
    fireEvent.change(modal().getByLabelText('地域'), { target: { value: 'zz' } });
    save();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('plate-detail-modal-foot').textContent).toBe('車牌詳細の入力内容を確認してください');
  });
  it('既存の値を変えるときは今までどおり確かめてから保存する', async () => {
    const { onSave } = show({ askOverwrite: true });
    fireEvent.click(modal().getByRole('button', { name: '湘南' }));
    save();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });
  it('🔴 開いた直後の 1 コマ目に押しても、遅れて来る「焦点をもう一度置く」が焦点を地名へ引き戻さない（2026-12-06 時好時坏の根因）', async () => {
    show({ askOverwrite: true });
    fireEvent.click(modal().getByRole('button', { name: '湘南' }));
    const after = document.activeElement;
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(after);
  });
  it('🔴 上書きの確認が出ている間、保存の口は確認の中の 1 つだけ（下の主釦は止まり、焦点は確認の保存へ）', async () => {
    const { onSave } = show({ askOverwrite: true });
    fireEvent.click(modal().getByRole('button', { name: '湘南' }));
    save();
    const confirmSave = within(screen.getByRole('alertdialog')).getAllByRole('button').at(-1)!;
    await waitFor(() => expect((screen.getByTestId('plate-detail-modal-save') as HTMLButtonElement).disabled).toBe(true));
    expect(document.activeElement).toBe(confirmSave);
    save();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getAllByRole('button')[0]);
    await waitFor(() => expect((screen.getByTestId('plate-detail-modal-save') as HTMLButtonElement).disabled).toBe(false));
  });
  it('🔴 上書きの確認を出した後にかなを打ちかけても、確認の保存から古い字を送らない（確認を閉じて理由を言う）', async () => {
    const { onSave, onCancel } = show({ askOverwrite: true });
    fireEvent.click(modal().getByRole('button', { name: '湘南' }));
    save();
    fireEvent.change(screen.getByLabelText('かな'), { target: { value: 'k' } });
    fireEvent.click(within(screen.getByRole('alertdialog')).getAllByRole('button').at(-1)!);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByTestId('plate-detail-modal-foot').textContent).toBe('車牌詳細の入力内容を確認してください');
  });
});

describe('開く・閉じる', () => {
  it('何も変えていなければ外を押すと閉じる。変えた後は閉じず閉じ方を言う', () => {
    const first = show();
    outside();
    expect(first.onCancel).toHaveBeenCalledTimes(1);
    cleanup();
    const second = show();
    fireEvent.click(modal().getByRole('button', { name: '湘南' }));
    outside();
    expect(second.onCancel).not.toHaveBeenCalled();
    expect(screen.getByTestId('plate-detail-modal-foot').textContent).toContain('取消（Esc）');
  });
  it('窓の押下と打鍵は親へ伝わらない（portal でも React の親へ届く）', () => {
    const { onParentClick, onParentKey } = show();
    fireEvent.click(modal().getByRole('button', { name: '湘南' }));
    fireEvent.keyDown(modal().getByRole('button', { name: '湘南' }), { key: 'a' });
    outside();
    expect(onParentClick).not.toHaveBeenCalled();
    expect(onParentKey).not.toHaveBeenCalled();
  });
  it('指定の欄へ焦点が入る・番号を直せる窓は番号へ', () => {
    show({ focusField: 'kana' });
    expect(document.activeElement).toBe(modal().getByLabelText('かな'));
    cleanup();
    show({ plateNoEditable: true });
    expect(document.activeElement).toBe(screen.getByTestId('plate-detail-modal-no'));
  });
  it('番号は全角も半角へ・数字だけ・4 桁まで。Enter で地域へ', async () => {
    const { onSave } = show({ plateNoEditable: true });
    const input = screen.getByTestId('plate-detail-modal-no') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '１２a３４５' } });
    expect(input.value).toBe('1234');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(document.activeElement).toBe(modal().getByLabelText('地域'));
    save();
    await waitFor(() => expect(onSave.mock.calls[0][0].plateNo).toBe('1234'));
  });
});

describe('かな（裁定 29 補注: PC 車牌詳細は 5 列＋行見出し）', () => {
  it('行見出し 10 本・使えるかなを 1 文字も落とさない', () => {
    show();
    const rows = document.querySelectorAll('.plate-quick-entry__kana-row');
    expect(rows).toHaveLength(10);
    expect(rows[0].querySelector('span')?.textContent).toBe('あ行');
    const shown = [...document.querySelectorAll('.plate-quick-entry__kana-row button')].map(b => b.textContent);
    expect(new Set(shown)).toEqual(new Set(VALID_PLATE_KANA));
  });
});

describe('顧客管理から直接開いても形が出る（order-entry.css は開単を開くまで読まれない）', () => {
  it('🔴 窓の CSS は部品と一緒に読まれる側に在り、主釦の色も自前で持つ', () => {
    expect(plateCss).toContain('.cand-new-car__primary');
    // 主釦の青は全系統の唯一の #0071e3（深色も同じ。淡い青では白字が読めない）
    expect(plateCss).toMatch(/\.cand-new-car \{ --accent: 0 113 227;/);
    expect(plateCss).not.toMatch(/\.dark \.cand-new-car \{ --accent:/);
    expect(orderEntryCss.length).toBeGreaterThan(1000);
    expect(orderEntryCss).not.toContain('.cand-new-car');
  });
});
