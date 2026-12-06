// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { scaleRestBandView } from '../../utils/scaleRestBand';
import ScaleRestBand from './ScaleRestBand';

// 元の配置の秤台条の灰の条（大王 11-19 旧版草稿 Bb5jWyMxwVu3TzvniZCHvC・数は虚構）
const weighing = { gross: 1200, tare: 200, deduct: 12.5, net: [{ unit: 'kg', quantity: 987.5 }], lines: 2, source: { scale: 1, manual: 1 } };

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); });

describe('裁定 296 ScaleRestBand', () => {
  it('rest: 札は「計量終了」・正味は「正味」と書いて灰・式は 総重量 − 皮重 − 引き・来源と行数・「もう一度量る」とキー', () => {
    const onWake = vi.fn();
    render(<ScaleRestBand view={scaleRestBandView(weighing, 'rest')} keyLabel="⇧F9" onWake={onWake} />);
    expect(screen.getByTestId('scale-band-rest').dataset.mode).toBe('rest');
    expect(screen.getByTestId('scale-band-rest-chip').textContent).toBe('計量終了');
    const net = screen.getByTestId('scale-band-rest-net');
    expect(net.textContent).toContain('正味');
    expect(net.textContent).toContain('987.5');
    expect(net.className).toContain('text-gray-600');
    expect(net.className).not.toMatch(/text-blue|text-\[#0/);
    expect(screen.getByTestId('scale-band-rest-formula').textContent).toBe('総重量 1,200.0 − 皮重 200.0 − 引き 12.5 kg');
    expect(screen.getByTestId('scale-band-rest-source').textContent).toBe('大秤から 1 回 · 手入力 1 回 · 品目 2 行');
    const wake = screen.getByTestId('scale-band-wake');
    expect(wake.querySelector('kbd')?.textContent).toBe('⇧F9');
    fireEvent.click(wake);
    expect(onWake).toHaveBeenCalledTimes(1);
  });

  it('locked: 札は「この伝票」・「もう一度量る」は無い', () => {
    render(<ScaleRestBand view={scaleRestBandView(weighing, 'locked')} keyLabel="⇧F9" onWake={vi.fn()} />);
    expect(screen.getByTestId('scale-band-rest-chip').textContent).toBe('この伝票');
    expect(screen.queryByTestId('scale-band-wake')).toBeNull();
  });

  it('引きが 0 なら式に書かない・kg 以外の正味は式の後ろに足す・開き直した伝票は来源を言わない', () => {
    render(<ScaleRestBand view={scaleRestBandView({ ...weighing, deduct: 0, net: [{ unit: 'kg', quantity: 1000 }, { unit: '本', quantity: 4 }], source: null }, 'rest')} keyLabel="F8" onWake={vi.fn()} />);
    expect(screen.getByTestId('scale-band-rest-formula').textContent).toBe('総重量 1,200.0 − 皮重 200.0 kg　＋ 4 本');
    expect(screen.getByTestId('scale-band-rest-source').textContent).toBe('品目 2 行');
  });

  it('② 小秤の単（D 稿 7BtAJkyZ）: 札は「この伝票」・式の席に「手入力 N 回・大秤は読んでいません」・「もう一度量る」は残す・同じ高さ', () => {
    render(<ScaleRestBand view={scaleRestBandView(weighing, 'rest', { typed: 3 })} keyLabel="⇧F9" onWake={vi.fn()} />);
    const band = screen.getByTestId('scale-band-rest');
    expect(band.dataset.small).toBe('');
    expect(screen.getByTestId('scale-band-rest-chip').textContent).toBe('この伝票');
    expect(screen.getByTestId('scale-band-rest-formula').textContent).toBe('手入力 3 回・大秤は読んでいません');
    expect(screen.getByTestId('scale-band-wake')).toBeTruthy();
    expect(band.className).toContain('h-[60px]');
  });

  it('② 小秤の単でなければ data-small を付けない', () => {
    render(<ScaleRestBand view={scaleRestBandView(weighing, 'rest')} keyLabel="⇧F9" onWake={vi.fn()} />);
    expect(screen.getByTestId('scale-band-rest').dataset.small).toBeUndefined();
  });

  it('高さは実時の条と同じ 60／76px（裁定 111）', () => {
    render(<ScaleRestBand view={scaleRestBandView(weighing, 'rest')} keyLabel="⇧F9" onWake={vi.fn()} />);
    const cls = screen.getByTestId('scale-band-rest').className;
    expect(cls).toContain('h-[60px]');
    expect(cls).toContain('min-[1680px]:h-[76px]');
  });
});
