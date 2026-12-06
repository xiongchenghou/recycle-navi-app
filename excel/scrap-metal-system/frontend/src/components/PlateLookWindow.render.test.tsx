// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PlateLook } from '../api/plateLook';
import { plateLookApi } from '../api/plateLook';
import { useLayoutStore } from '../stores/useLayoutStore';
import { resetPlateLookAvailability, usePlateLook } from '../hooks/usePlateLook';
import type { LookSlip, LookView } from '../utils/plateLook';
import { PlateLookButton, PlateLookWindow } from './PlateLookWindow';

// 「看车牌」の釦と小窓を本物の hook で動かす（api だけ偽物・車番は架空）。
// 守るのは「押すまで読まない」「読み終えるまで聞き直す」「填入を押した時だけ書く」「Esc・✕ で読みを止める」「書けない伝票では填入が押せない」。

vi.mock('../api/plateLook', () => ({
  plateLookApi: { available: vi.fn(), start: vi.fn(), get: vi.fn(), stop: vi.fn(), image: vi.fn() },
}));
const api = vi.mocked(plateLookApi);

const reading: PlateLook = { id: 'L1', state: 'READING', cameras: [{ channel: 2, primary: true, image: 0 }, { channel: 6, primary: false, image: 0 }] };
const done: PlateLook = {
  id: 'L1', state: 'FULL', takenAt: '2026-11-27T10:15:30', plateNo: '1234', region: '品川', classNo: '300', kana: 'あ',
  cameras: [{ channel: 2, primary: true, image: 1, plateNo: '1234' }, { channel: 6, primary: false, image: 1, plateNo: '1234' }],
};

beforeAll(() => {
  URL.createObjectURL = vi.fn(() => 'blob:fake');
  URL.revokeObjectURL = vi.fn();
});
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  resetPlateLookAvailability();
  vi.clearAllMocks();
  api.available.mockResolvedValue(true);
  api.start.mockResolvedValue(reading);
  api.get.mockResolvedValue(done);
  api.stop.mockResolvedValue({ ...reading, state: 'STOPPED' });
  api.image.mockResolvedValue(new Blob(['x']));
});
afterEach(cleanup);

const empty: LookSlip = { plateNo: '', region: '', classNo: '', kana: '' };
function Harness({ canWrite = true, onFill }: { canWrite?: boolean; onFill: (v: LookView) => void }) {
  const look = usePlateLook(77);
  return (
    <div>
      {look.available && <PlateLookButton handle={look} disabled={!canWrite} />}
      <PlateLookWindow handle={look} slip={empty} canWrite={canWrite} anchor={() => ({})}
        onFill={(v) => { onFill(v); look.close(); }} />
    </div>
  );
}

describe('看车牌', () => {
  it('後端で使えないときは釦を出さない', async () => {
    api.available.mockResolvedValue(false);
    render(<Harness onFill={vi.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('plate-look-button')).toBeNull();
    expect(api.start).not.toHaveBeenCalled();
  });

  it('押すと読み始め・読み終えるまで聞き直し・填入を押した時だけ書く', async () => {
    const onFill = vi.fn();
    render(<Harness onFill={onFill} />);
    fireEvent.click(await screen.findByTestId('plate-look-button'));
    expect(api.start).toHaveBeenCalledWith(77, false);
    expect(await screen.findByTestId('plate-look-window')).toBeTruthy();
    // 読んでいる間は填入を押せない
    await waitFor(() => expect(screen.getByTestId('plate-look-window').dataset.state).toBe('READING'));
    expect((screen.getByTestId('plate-look-fill') as HTMLButtonElement).disabled).toBe(true);
    // 0.7 秒ごとに聞き直して FULL になる
    await waitFor(() => expect(screen.getByTestId('plate-look-window').dataset.state).toBe('FULL'), { timeout: 2500 });
    expect(api.get).toHaveBeenCalledWith('L1');
    expect(onFill).not.toHaveBeenCalled();
    const fill = screen.getByTestId('plate-look-fill') as HTMLButtonElement;
    expect(fill.disabled).toBe(false);
    fireEvent.click(fill);
    expect(onFill).toHaveBeenCalledTimes(1);
    expect(onFill.mock.calls[0][0].write).toEqual({ plateNo: '1234', region: '品川', classNo: '300', kana: 'あ' });
    expect(screen.queryByTestId('plate-look-window')).toBeNull();
  });

  it('2 号と 7 号は同じ 16:9 の枠に丸ごと・窓も枠も読む前と読んだ後で大きさが変わらない（大王 2026-12-04・裁定 111）', async () => {
    render(<Harness onFill={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('plate-look-button'));
    await waitFor(() => expect(screen.getByTestId('plate-look-window').dataset.state).toBe('READING'));
    const sizes = () => ['plate-look-window', 'plate-look-pic-primary', 'plate-look-pic-sub']
      .map((id) => { const el = screen.getByTestId(id); return `${el.style.width}x${el.style.height}`; });
    const before = sizes();
    expect(before).toEqual(['608pxx330px', '288pxx162px', '288pxx162px']);
    await waitFor(() => expect(screen.getByTestId('plate-look-window').dataset.state).toBe('FULL'), { timeout: 2500 });
    expect(sizes()).toEqual(before);
    // 絵は切らない（cover にしない）
    await waitFor(() => expect(screen.getByTestId('plate-look-window').querySelectorAll('img').length).toBe(2));
    const imgs = screen.getByTestId('plate-look-window').querySelectorAll('img');
    imgs.forEach((img) => expect(img.className).toContain('object-contain'));
  });

  it('最初の 1 回は大秤の先読みを使ってよい・再看一次は必ず撮り直す（大王 2026-12-01）', async () => {
    api.start.mockResolvedValue(done);
    render(<Harness onFill={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('plate-look-button'));
    expect(api.start).toHaveBeenLastCalledWith(77, false);
    await waitFor(() => expect(screen.getByTestId('plate-look-window').dataset.state).toBe('FULL'));
    fireEvent.click(screen.getByTestId('plate-look-again'));
    expect(api.start).toHaveBeenLastCalledWith(77, true);
  });

  it('書けない伝票では読めても填入を押せない', async () => {
    api.start.mockResolvedValue(done);
    const onFill = vi.fn();
    render(<Harness canWrite={false} onFill={onFill} />);
    const btn = await screen.findByTestId('plate-look-button');
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    // 釦は押せないが、快捷键など start を直接呼ぶ道で開いても填入は押せない
    function Locked() {
      const look = usePlateLook(null);
      return (<>
        <button data-testid="go" onClick={() => look.start()} />
        <PlateLookWindow handle={look} slip={empty} canWrite={false} anchor={() => ({})} onFill={onFill} />
      </>);
    }
    render(<Locked />);
    fireEvent.click(screen.getByTestId('go'));
    await waitFor(() => expect(screen.getByTestId('plate-look-window').dataset.state).toBe('FULL'));
    const fill = screen.getByTestId('plate-look-fill') as HTMLButtonElement;
    expect(fill.disabled).toBe(true);
    fireEvent.click(fill);
    expect(onFill).not.toHaveBeenCalled();
  });

  it('読んでいる途中の Esc は読みを止めて閉じる', async () => {
    api.get.mockResolvedValue(reading);
    render(<Harness onFill={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('plate-look-button'));
    await waitFor(() => expect(screen.getByTestId('plate-look-window').dataset.state).toBe('READING'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(api.stop).toHaveBeenCalledWith('L1');
    expect(screen.queryByTestId('plate-look-window')).toBeNull();
  });

  it('返事が来る前に閉じたら、後から来た回の読みを止める', async () => {
    let resolveStart: (l: PlateLook) => void = () => {};
    api.start.mockImplementationOnce(() => new Promise((r) => { resolveStart = r; }));
    render(<Harness onFill={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('plate-look-button'));
    fireEvent.click(await screen.findByTestId('plate-look-close'));
    expect(api.stop).not.toHaveBeenCalled();
    await act(async () => { resolveStart(reading); await Promise.resolve(); });
    expect(api.stop).toHaveBeenCalledWith('L1');
    expect(screen.queryByTestId('plate-look-window')).toBeNull();
  });

  it('画面を離れた後に返事が来ても読みを止める', async () => {
    let resolveStart: (l: PlateLook) => void = () => {};
    api.start.mockImplementationOnce(() => new Promise((r) => { resolveStart = r; }));
    const { unmount } = render(<Harness onFill={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('plate-look-button'));
    unmount();
    await act(async () => { resolveStart(reading); await Promise.resolve(); });
    expect(api.stop).toHaveBeenCalledWith('L1');
  });

  it('押し直したら前の回の返事は捨てる', async () => {
    let resolveFirst: (l: PlateLook) => void = () => {};
    api.start.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }));
    api.start.mockResolvedValueOnce({ ...done, id: 'L2', plateNo: '5678' });
    render(<Harness onFill={vi.fn()} />);
    const btn = await screen.findByTestId('plate-look-button');
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByTestId('plate-look-cell-plateNo').textContent).toContain('5678'));
    await act(async () => { resolveFirst({ ...done, plateNo: '9999' }); await Promise.resolve(); });
    expect(screen.getByTestId('plate-look-cell-plateNo').textContent).toContain('5678');
  });
});
