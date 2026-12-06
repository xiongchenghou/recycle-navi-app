// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CounterFaceSearchCard, FaceLookupView } from '../../api/counterFace';
import { ORDER_SHORTCUT_EVENT } from '../../utils/orderShortcuts';
import { enUS } from '../../i18n/locales/en-US';
import { jaJP } from '../../i18n/locales/ja-JP';
import { zhCN } from '../../i18n/locales/zh-CN';
import CounterFaceLookup from './CounterFaceLookup';

/**
 * 「顔で探す」PC 側を実際に描いて押す（大王 2026-11-23）。守る約束:
 * - 操作員が押すまで何も始めない／渡し先の iPad が無ければ始めない
 * - 候補は並べるだけ。押した時だけ客を入れる
 * - 見比べる物の無い結果（見つからない・断られた等）が出たら、その場で探索を閉じる＝撮った 1 枚を消す
 * - 選んだら探索を閉じ、今日の車番がまだ空なら「以前の車」を押せる 1 行を出す
 */
const api = vi.hoisted(() => ({
  startLookup: vi.fn(), lookup: vi.fn(), closeLookup: vi.fn(), lookupPhoto: vi.fn(),
}));
const enabled = vi.hoisted(() => ({ value: true as boolean | null }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('../../api/counterFace', async (orig) => ({
  ...(await orig<typeof import('../../api/counterFace')>()),
  counterFaceApi: api,
}));
vi.mock('../../hooks/useFaceLookupEnabled', () => ({ useFaceLookupEnabled: () => enabled.value }));
vi.mock('sonner', () => ({ toast }));

const hang = () => new Promise<never>(() => {});
const view = (v: Partial<FaceLookupView>): { data: FaceLookupView } => ({ data: { id: 'L1', stage: 'WAITING', ipadSeen: true, ...v } as FaceLookupView });
const card = (customerId: number, name: string, extra: Partial<CounterFaceSearchCard> = {}): CounterFaceSearchCard =>
  ({ customerId, name, similarity: 91, visits: 3, source: 'ID_DOCUMENT', ...extra });
const car = { plateNo: '1234', plateRegion: '見本', plateClass: '300', plateKana: 'あ', useCount: 5 };

const button = () => document.querySelector<HTMLButtonElement>('[data-testid="face-lookup-button"]');
const line = () => document.querySelector('[data-face-lookup-line]')?.getAttribute('data-face-lookup-line') ?? null;
const cards = () => [...document.querySelectorAll('[data-face-lookup-card]')].map(e => e.getAttribute('data-face-lookup-card'));

function mount(props: Partial<Parameters<typeof CounterFaceLookup>[0]> = {}) {
  const onChoose = vi.fn(async (_card: unknown) => true);
  const onPickCar = vi.fn(async (_card: unknown, _car: unknown) => {});
  const all = { active: true, locked: false, customerId: null as number | null, plateNo: '', deviceId: () => 'ipad-1' as string | null, onChoose, onPickCar, ...props };
  const ui = render(<CounterFaceLookup {...all} />);
  return { ...ui, onChoose: all.onChoose as typeof onChoose, onPickCar: all.onPickCar as typeof onPickCar, all };
}

beforeEach(() => {
  enabled.value = true;
  Object.values(api).forEach(fn => fn.mockReset());
  toast.error.mockReset(); toast.success.mockReset();
  api.startLookup.mockResolvedValue({ data: { id: 'L1' } });
  api.closeLookup.mockResolvedValue({});
  api.lookupPhoto.mockImplementation(hang);
  api.lookup.mockResolvedValue(view({}));
});
afterEach(() => { cleanup(); document.getElementById('floating-notice-stack')?.remove(); });

describe('CounterFaceLookup（PC の「顔で探す」）', () => {
  it('機能が切ってあれば釦を出さない。押すまで後端へ何も送らない', () => {
    enabled.value = false;
    mount();
    expect(button()).toBeNull();
    enabled.value = true;
    cleanup();
    mount();
    expect(button()?.getAttribute('data-face-lookup-button')).toBe('start');
    expect(api.startLookup).not.toHaveBeenCalled();
    expect(api.lookup).not.toHaveBeenCalled();
  });

  it('渡し先の iPad が無ければ始めず、一言で知らせる', () => {
    mount({ deviceId: () => null });
    fireEvent.click(button()!);
    expect(api.startLookup).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it('錠のかかった伝票では始めず、理由を言う（黙って何もしない釦にしない）', () => {
    mount({ locked: true });
    fireEvent.click(button()!);
    expect(api.startLookup).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(1);
    // 「iPad が選ばれていません」「始められませんでした」ではなく、完了伝票の句であること（試験の言語に依らない）
    const said = [jaJP, zhCN, enUS].map(d => (d as Record<string, string>)['faceLookup.locked']);
    expect(said.every(Boolean)).toBe(true);
    expect(said).toContain(toast.error.mock.calls[0][0]);
  });

  it('探している最中に錠がかかっても、止めることはできる', async () => {
    const m = mount();
    fireEvent.click(button()!);
    await waitFor(() => expect(line()).toBe('waiting'));
    m.rerender(<CounterFaceLookup {...m.all} locked />);
    fireEvent.click(button()!);
    expect(api.closeLookup).toHaveBeenCalledWith('L1');
    await waitFor(() => expect(line()).toBeNull());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('押す → その iPad で始まり「停止」になる。もう一度押すと探索を閉じて元に戻る', async () => {
    mount();
    fireEvent.click(button()!);
    await waitFor(() => expect(line()).toBe('waiting'));
    expect(api.startLookup).toHaveBeenCalledWith('ipad-1');
    expect(button()?.getAttribute('data-face-lookup-button')).toBe('stop');
    expect(api.closeLookup).not.toHaveBeenCalled();

    fireEvent.click(button()!);
    expect(api.closeLookup).toHaveBeenCalledWith('L1');
    await waitFor(() => expect(button()?.getAttribute('data-face-lookup-button')).toBe('start'));
    expect(line()).toBeNull();
  });

  it.each(['NOT_FOUND', 'DECLINED', 'CAMERA_FAILED', 'ERROR'] as const)('🔴 %s は結果の 1 行を出し、探索をその場で閉じる（撮った 1 枚を待たずに消す）', async (stage) => {
    api.lookup.mockResolvedValue(view({ stage }));
    mount();
    fireEvent.click(button()!);
    await waitFor(() => expect(api.closeLookup).toHaveBeenCalledWith('L1'));
    await waitFor(() => expect(line()).toBe({ NOT_FOUND: 'notFound', DECLINED: 'declined', CAMERA_FAILED: 'cameraFailed', ERROR: 'error' }[stage]));
    expect(button()?.getAttribute('data-face-lookup-button')).toBe('start');
    expect(cards()).toEqual([]);
  });

  it('🔴 候補は並べるだけ。押した人だけを伝票へ入れ、探索を閉じる。今日の車番が空なら「以前の車」を押せる', async () => {
    api.lookup.mockResolvedValue(view({ stage: 'FOUND', candidates: [card(11, '見本 太郎', { cars: [car] }), card(22, '見本 次郎', { contactId: 5 })] }));
    const m = mount();
    fireEvent.click(button()!);
    await waitFor(() => expect(cards()).toEqual(['11:', '22:5']));
    // 並んだだけでは誰も入れない・探索も閉じない（写真のために開けておく）
    expect(m.onChoose).not.toHaveBeenCalled();
    expect(api.closeLookup).not.toHaveBeenCalled();
    expect(line()).toBeNull();
    // 写真は いま撮った 1 枚＋候補の人数ぶん
    await waitFor(() => expect(api.lookupPhoto.mock.calls.map(c => [c[1], c[2]])).toEqual([[null, null], [11, null], [22, 5]]));

    fireEvent.click(document.querySelectorAll<HTMLButtonElement>('[data-face-lookup-action="choose"]')[1]);
    await waitFor(() => expect(m.onChoose).toHaveBeenCalledTimes(1));
    expect(m.onChoose.mock.calls[0][0]).toMatchObject({ customerId: 22, contactId: 5 });
    await waitFor(() => expect(cards()).toEqual([]));
    expect(api.closeLookup).toHaveBeenCalledWith('L1');
    // 22 には以前の車が無い → 1 行は出るが車の釦は無い（伝票の客が 22 に替わった後）
    m.rerender(<CounterFaceLookup {...m.all} customerId={22} />);
    await waitFor(() => expect(document.querySelector('[data-testid="face-lookup-chosen"]')).not.toBeNull());
    expect(document.querySelectorAll('[data-face-lookup-car]').length).toBe(0);
    expect(toast.success).not.toHaveBeenCalled();
    // 今日の車番を打ったら、その 1 行は消える
    m.rerender(<CounterFaceLookup {...m.all} customerId={22} plateNo="8888" />);
    await waitFor(() => expect(document.querySelector('[data-testid="face-lookup-chosen"]')).toBeNull());
  });

  it('選んだ人に以前の車があれば、押した車だけを今日の車として渡す', async () => {
    api.lookup.mockResolvedValue(view({ stage: 'FOUND', candidates: [card(11, '見本 太郎', { cars: [car] })] }));
    const m = mount();
    fireEvent.click(button()!);
    await waitFor(() => expect(cards()).toEqual(['11:']));
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-face-lookup-action="choose"]')!);
    await waitFor(() => expect(m.onChoose).toHaveBeenCalled());
    m.rerender(<CounterFaceLookup {...m.all} customerId={11} />);
    await waitFor(() => expect(document.querySelector('[data-face-lookup-car="1234"]')).not.toBeNull());
    expect(m.onPickCar).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-face-lookup-car="1234"]')!);
    await waitFor(() => expect(m.onPickCar).toHaveBeenCalledTimes(1));
    expect(m.onPickCar.mock.calls[0][1]).toMatchObject({ plateNo: '1234' });
  });

  it('今日の車番をもう打ってあれば、選んだ後は一言だけ（1 行は出さない）', async () => {
    api.lookup.mockResolvedValue(view({ stage: 'FOUND', candidates: [card(11, '見本 太郎', { cars: [car] })] }));
    const m = mount({ plateNo: '8888' });
    fireEvent.click(button()!);
    await waitFor(() => expect(cards()).toEqual(['11:']));
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-face-lookup-action="choose"]')!);
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    m.rerender(<CounterFaceLookup {...m.all} plateNo="8888" customerId={11} />);
    expect(document.querySelector('[data-testid="face-lookup-chosen"]')).toBeNull();
  });

  it('伝票へ入れられなかったら窓を閉じない（候補はそのまま・探索も閉じない）', async () => {
    api.lookup.mockResolvedValue(view({ stage: 'FOUND', candidates: [card(11, '見本 太郎')] }));
    const m = mount({ onChoose: vi.fn(async () => false) });
    fireEvent.click(button()!);
    await waitFor(() => expect(cards()).toEqual(['11:']));
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-face-lookup-action="choose"]')!);
    await waitFor(() => expect(m.onChoose).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(cards()).toEqual(['11:']);
    expect(api.closeLookup).not.toHaveBeenCalled();
  });

  it('「閉じる」は誰も入れずに探索を閉じる', async () => {
    api.lookup.mockResolvedValue(view({ stage: 'FOUND', candidates: [card(11, '見本 太郎')] }));
    const m = mount();
    fireEvent.click(button()!);
    await waitFor(() => expect(cards()).toEqual(['11:']));
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-face-lookup-action="close"]')!);
    await waitFor(() => expect(cards()).toEqual([]));
    expect(api.closeLookup).toHaveBeenCalledWith('L1');
    expect(m.onChoose).not.toHaveBeenCalled();
  });

  it('探索が後端から消えた（404）ら、そう知らせて釦を元に戻す', async () => {
    api.lookup.mockRejectedValue({ response: { status: 404 } });
    mount();
    fireEvent.click(button()!);
    await waitFor(() => expect(line()).toBe('lost'));
    expect(button()?.getAttribute('data-face-lookup-button')).toBe('start');
  });

  it('快捷键は開いている伝票タブだけに効く／伝票タブを閉じたら探索も閉じる', async () => {
    const back = mount({ active: false });
    act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'faceLookup' })); });
    expect(api.startLookup).not.toHaveBeenCalled();
    back.unmount();

    const front = mount();
    act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'faceLookup' })); });
    await waitFor(() => expect(line()).toBe('waiting'));
    expect(api.startLookup).toHaveBeenCalledTimes(1);
    front.unmount();
    expect(api.closeLookup).toHaveBeenCalledWith('L1');
  });
});
