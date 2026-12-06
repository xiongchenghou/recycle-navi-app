// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import type { SlipTabState } from '../../types';

const deviceKeyFor = vi.hoisted(() => vi.fn());
const officeClose = vi.hoisted(() => vi.fn());
vi.mock('../../utils/fieldForceEnd', () => ({ fieldDeviceKeyFor: deviceKeyFor }));
vi.mock('../../utils/fieldParked', () => ({ officeCloseFieldWork: officeClose }));
import FieldReturnCloseDialog from './FieldReturnCloseDialog';

const tab = { id: 't1', plateNo: '5678', fieldWork: { workId: 'w1', shiftId: 's1', returnedAt: 1000 } } as unknown as SlipTabState;
function show() {
  const on = { onCancel: vi.fn(), onKeep: vi.fn(), onEnded: vi.fn() };
  render(<FieldReturnCloseDialog tab={tab} {...on} />);
  return on;
}
const endButton = () => screen.getByTestId('field-return-close-end') as HTMLButtonElement;

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorId: 7 });
  deviceKeyFor.mockReturnValue('dev_key');
});
afterEach(cleanup);

describe('外場へ戻したままの札を閉じる一問（大王 10-24「关时问一句」）', () => {
  it('①「戻したまま閉じる」は onKeep だけ（後端を呼ばない）', () => {
    const on = show();
    fireEvent.click(screen.getByTestId('field-return-close-keep'));
    expect(on.onKeep).toHaveBeenCalledTimes(1);
    expect(officeClose).not.toHaveBeenCalled();
  });

  it('②「終わらせる」: この端末の鍵で office-close を呼び、終われば onEnded', async () => {
    officeClose.mockResolvedValue('ended');
    const on = show();
    await act(async () => { fireEvent.click(endButton()); });
    expect(deviceKeyFor).toHaveBeenCalledWith(7, 's1');
    expect(officeClose).toHaveBeenCalledWith('dev_key', 'w1');
    expect(on.onEnded).toHaveBeenCalledTimes(1);
  });

  it.each(['hasSlip', 'notReturned'] as const)('🔴 断られた（%s）ら理由を出し、「終わらせる」は押せなくなる（A 変異 DL-HASSLIP-EN）', async (outcome) => {
    officeClose.mockResolvedValue(outcome);
    const on = show();
    await act(async () => { fireEvent.click(endButton()); });
    expect(on.onEnded).not.toHaveBeenCalled();
    expect(screen.getByTestId('field-return-close-dialog').getAttribute('data-phase')).toBe(outcome);
    expect(screen.getByTestId('field-return-close-message').textContent).not.toBe('');
    expect(endButton().disabled).toBe(true);
  });

  it('通信の失敗はもう一度押せる', async () => {
    officeClose.mockResolvedValue('failed');
    show();
    await act(async () => { fireEvent.click(endButton()); });
    expect(screen.getByTestId('field-return-close-dialog').getAttribute('data-phase')).toBe('failed');
    expect(endButton().disabled).toBe(false);
  });

  it('🔴 この PC に外場の端末の鍵が無ければ、後端を呼ばずに失敗を出す（A 変異 DL-NODEVICE）', async () => {
    deviceKeyFor.mockReturnValue(null);
    const on = show();
    await act(async () => { fireEvent.click(endButton()); });
    expect(officeClose).not.toHaveBeenCalled();
    expect(on.onEnded).not.toHaveBeenCalled();
    expect(screen.getByTestId('field-return-close-dialog').getAttribute('data-phase')).toBe('failed');
  });

  it('🔴 理由の枠は空のときから高さを取ってある（出ても釦を押し下げない・裁定 111・A 変異 DL-MINH）', () => {
    show();
    const box = screen.getByTestId('field-return-close-message');
    expect(box.textContent).toBe('');
    expect(box.className).toMatch(/\bmin-h-\[2\.5rem\]/);
  });
});

describe('普通の外場の札を × で閉じる一問（大王「关闭时问一句」・裁定 145〔仮番〕）', () => {
  const openTab = { id: 't2', plateNo: '1234', fieldWork: { workId: 'w2', shiftId: 's1' } } as unknown as SlipTabState;
  function showOpen() {
    const on = { onCancel: vi.fn(), onKeep: vi.fn(), onEnded: vi.fn(), onRefused: vi.fn() };
    render(<FieldReturnCloseDialog mode="open" tab={openTab} {...on} />);
    return on;
  }

  it('「この来場を終わらせる」が先頭で既定（フォーカス）・文言は戻した札とは別', () => {
    showOpen();
    const buttons = screen.getByTestId('field-return-close-dialog').querySelectorAll('button');
    expect(buttons[0].getAttribute('data-testid')).toBe('field-return-close-end');
    expect(document.activeElement).toBe(endButton());
    expect(endButton().textContent).toContain('この来場を終わらせる（おすすめ）');
    expect(screen.getByTestId('field-return-close-keep').textContent).toContain('来場を残して閉じる');
    expect(screen.getByTestId('field-return-close-dialog').textContent).not.toContain('戻したまま');
  });

  it('終われば onEnded・残すは後端を呼ばず onKeep', async () => {
    officeClose.mockResolvedValue('ended');
    const on = showOpen();
    await act(async () => { fireEvent.click(endButton()); });
    expect(officeClose).toHaveBeenCalledWith('dev_key', 'w2', undefined, true);   // 普通の札の口（open）
    expect(on.onEnded).toHaveBeenCalledTimes(1);
    cleanup();
    vi.clearAllMocks();
    const on2 = showOpen();
    fireEvent.click(screen.getByTestId('field-return-close-keep'));
    expect(on2.onKeep).toHaveBeenCalledTimes(1);
    expect(officeClose).not.toHaveBeenCalled();
  });

  it.each(['hasSlip', 'failed'] as const)('🔴 終わらせられない（%s）ときは閉じるのを止めない —— onRefused で呼び手へ渡す', async (outcome) => {
    officeClose.mockResolvedValue(outcome);
    const on = showOpen();
    await act(async () => { fireEvent.click(endButton()); });
    expect(on.onRefused).toHaveBeenCalledWith(outcome);
    expect(on.onEnded).not.toHaveBeenCalled();
  });

  it('🔴 この PC に外場の鍵が無くても、後端を呼ばずに onRefused(failed)（閉じるのを止めない）', async () => {
    deviceKeyFor.mockReturnValue(null);
    const on = showOpen();
    await act(async () => { fireEvent.click(endButton()); });
    expect(officeClose).not.toHaveBeenCalled();
    expect(on.onRefused).toHaveBeenCalledWith('failed');
  });
});
