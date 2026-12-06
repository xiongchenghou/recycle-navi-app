// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import FieldReturnForcePrint from './FieldReturnForcePrint';
import FieldWorkBand from './FieldWorkBand';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { FieldWorkRef, SlipTabState } from '../../types';
import { pushLayer, resetLayerStack } from '../../utils/layerStack';
import { resetFieldReach } from '../../utils/fieldReach';

vi.mock('../../utils/fieldLaunchActions', () => ({ returnTabToField: vi.fn(), cancelTabReturn: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

/** 前の頁 → 開単頁。ブラウザの「戻る」と、いまの頁を見せる */
function Page({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return <>{children}<button onClick={() => navigate(-1)}>ブラウザの戻る</button><output data-testid="path">{pathname}</output></>;
}
const routed = (ui: ReactNode) => render(
  <MemoryRouter initialEntries={['/history', '/new-slip']} initialIndex={1}><Page>{ui}</Page></MemoryRouter>,
);
const back = () => act(() => { fireEvent.click(screen.getByText('ブラウザの戻る')); });
const path = () => screen.getByTestId('path').textContent;

const AT = Date.UTC(2026, 9, 18, 1, 5);
const tab = (field: Partial<FieldWorkRef>) =>
  ({ id: 'tab1', plateNo: '8', createdAt: AT, slipStatus: 'INPUTTING', fieldWork: { workId: 'w1', shiftId: 's1', ...field } }) as unknown as SlipTabState;

beforeEach(() => { resetLayerStack(); useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); resetFieldReach(); });

describe('🔴 外場の確認窓はブラウザの「戻る」で窓だけ閉じる（開単頁を離れない・#960 Codex P2）', () => {
  it('強制印刷の確認: 戻るで窓だけ閉じ、印刷しない。頁はそのまま', () => {
    const onConfirm = vi.fn();
    routed(<FieldReturnForcePrint variant="band" onConfirm={onConfirm} />);
    fireEvent.click(screen.getByText('署名なしで強制印刷'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    back();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(path()).toBe('/new-slip');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('キャンセルで閉じたら積んだ履歴を回収する（次の戻るは 1 回で前の頁へ）', async () => {
    routed(<FieldReturnForcePrint variant="bar" onConfirm={vi.fn()} />);
    fireEvent.click(screen.getByText('署名なしで強制印刷'));
    await act(async () => { fireEvent.click(screen.getByText('キャンセル')); });
    expect(screen.queryByRole('dialog')).toBeNull();
    back();
    expect(path()).toBe('/history');
  });

  it('「外場へ戻す」の確認と外場メモの全文も、戻るで窓だけ閉じる', () => {
    routed(<FieldWorkBand tab={tab({ remark: '雨で濡れています' })} />);
    fireEvent.click(screen.getByText('↩ 外場へ戻す'));
    back();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByText('全文 ›'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    back();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(path()).toBe('/new-slip');
  });

  it('上に別の層が乗っている間は Escape で閉じない（帳簿で最前面のときだけ）', () => {
    routed(<FieldReturnForcePrint variant="band" onConfirm={vi.fn()} />);
    fireEvent.click(screen.getByText('署名なしで強制印刷'));
    act(() => { pushLayer('someone-above'); });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('「外場へ戻す」の確認も、上に別の層があれば Escape で閉じない', () => {
    routed(<FieldWorkBand tab={tab({})} />);
    fireEvent.click(screen.getByText('↩ 外場へ戻す'));
    act(() => { pushLayer('someone-above'); });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('ルーターの外でも描ける（帳簿だけ・Escape は効く）', () => {
    render(<FieldReturnForcePrint variant="band" onConfirm={vi.fn()} />);
    fireEvent.click(screen.getByText('署名なしで強制印刷'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
