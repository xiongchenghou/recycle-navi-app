// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FieldWorkBand from './FieldWorkBand';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { FieldWorkRef, SlipTabState } from '../../types';
import { noteFieldReachFailed, noteFieldReachOk, resetFieldReach, startFieldReachCount } from '../../utils/fieldReach';

const actions = vi.hoisted(() => ({ returnTabToField: vi.fn(), cancelTabReturn: vi.fn() }));
vi.mock('../../utils/fieldLaunchActions', () => actions);
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));

const AT = Date.UTC(2026, 9, 18, 1, 5);        // 10:05 JST
const tab = (field: Partial<FieldWorkRef>, over: Partial<SlipTabState> = {}) =>
  ({ id: 'tab1', plateNo: '8', createdAt: AT, slipStatus: 'INPUTTING', fieldWork: { workId: 'w1', shiftId: 's1', ...field }, ...over }) as unknown as SlipTabState;
const band = (c: HTMLElement) => c.querySelector('[data-field-band]')!;

beforeEach(() => { vi.clearAllMocks(); useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); resetFieldReach(); vi.useRealTimers(); });

describe('FieldWorkBand（表単カード最上段の「外場」の線・D 草稿 A 10-22）', () => {
  it('通常: 🚚 外場＋受信時刻、メモは 1 行＋「全文 ›」で全文（見るだけ・閉じるに焦点）・伝票に刷らないと書く', () => {
    const { container } = render(<FieldWorkBand tab={tab({ remark: '雨で濡れています\n2 行目' })} />);
    expect(band(container).getAttribute('data-field-band')).toBe('normal');
    expect(band(container).textContent).toContain('🚚 外場');
    expect(band(container).textContent).toContain('10:05 受信');
    expect(band(container).textContent).toContain('（伝票に刷りません）');
    expect(container.querySelector('[data-field-memo]')!.textContent).toContain('雨で濡れています');
    fireEvent.click(screen.getByText('全文 ›'));
    expect(screen.getByRole('dialog').querySelector('[data-field-memo-full]')!.textContent).toBe('雨で濡れています\n2 行目');
    expect(document.activeElement?.textContent).toBe('閉じる');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('メモが無ければ「（外場メモなし）」・外場で削除したタブは同じ場所に赤い帯（誰が・いつ・閉じる釦だけ・D 草稿 v5 ③）', () => {
    const { container, rerender } = render(<FieldWorkBand tab={tab({ remark: '  ' })} />);
    expect(container.textContent).toContain('（外場メモなし）');
    expect(screen.queryByText('全文 ›')).toBeNull();
    rerender(<FieldWorkBand tab={tab({ discardedAt: Date.UTC(2026, 9, 23, 22, 12), discardedBy: 'DT3-1' })} />);
    const band = container.querySelector('[data-field-band="deleted"]')!;
    expect(band.textContent).toContain('外場で削除');
    expect(band.textContent).toContain('07:12（DT3-1）');
    expect(band.querySelectorAll('button')).toHaveLength(1);
    expect(band.querySelector('[data-field-deleted-close]')!.textContent).toBe('この札を閉じる');
  });

  it('🔴 「↩ 外場へ戻す」は確認を挟む。既定の焦点は「キャンセル」・Esc もキャンセル（戻さない）', () => {
    render(<FieldWorkBand tab={tab({})} />);
    fireEvent.click(screen.getByText('↩ 外場へ戻す'));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('車番 8 を外場へ戻しますか？');
    expect(document.activeElement?.textContent).toBe('キャンセル');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByText('↩ 外場へ戻す'));
    fireEvent.click(screen.getByText('キャンセル'));
    expect(actions.returnTabToField).not.toHaveBeenCalled();
  });

  it('🔴 確認で戻す → returnTabToField。失敗の理由は toast で言う', async () => {
    actions.returnTabToField.mockResolvedValue('notSubmitted');
    const { container } = render(<FieldWorkBand tab={tab({})} />);
    fireEvent.click(screen.getByText('↩ 外場へ戻す'));
    await act(async () => { fireEvent.click(container.ownerDocument.querySelector('[data-field-return-confirm]')!); });
    expect(actions.returnTabToField).toHaveBeenCalledWith('tab1');
    expect(toastError).toHaveBeenCalledWith('外場がまだ送信していないため戻せません');
  });

  it('戻した: 橙の帯・時刻・案内、出口は「戻すを取り消す」（押すと cancelTabReturn）', async () => {
    actions.cancelTabReturn.mockResolvedValue('ok');
    const { container } = render(<FieldWorkBand tab={tab({ returnedAt: AT + 60_000, remark: 'x' })} />);
    expect(band(container).getAttribute('data-field-band')).toBe('returned');
    expect(band(container).textContent).toContain('外場へ戻しました');
    expect(band(container).textContent).toContain('10:06');
    expect(band(container).textContent).toContain('印刷はそれまで止まります');
    expect(screen.queryByText('↩ 外場へ戻す')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByText('戻すを取り消す')); });
    expect(actions.cancelTabReturn).toHaveBeenCalledWith('tab1');
    expect(toastError).not.toHaveBeenCalled();
  });

  it('🔴 戻した後に外場が直し始めた: 橙のまま「戻すを取り消す」は灰・理由を書く・出口は赤い強制印刷（大王 10-22「补录后不能取消」・裁定 92）', () => {
    const onForcePrint = vi.fn();
    const { container } = render(<FieldWorkBand tab={tab({ returnedAt: AT + 60_000, returnFieldTouched: true }, { slipStatus: 'SAVED' } as Partial<SlipTabState>)} onForcePrint={onForcePrint} />);
    expect(band(container).getAttribute('data-field-band')).toBe('returned');
    const cancel = screen.getByText('戻すを取り消す') as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    expect(container.querySelector('[data-field-editing]')!.textContent).toBe(
      '外場が直し始めたため、戻しは取り消せません。外場の再送信を待つか、お客様を待たせられないときは署名なしで強制印刷できます。');
    expect(container.querySelector('[data-field-force-print="band"]')!.textContent).toBe('署名なしで強制印刷');
    fireEvent.click(cancel);
    expect(actions.cancelTabReturn).not.toHaveBeenCalled();
  });

  it('再送信: 緑の帯・時刻・変更 N か所（0 なら出さない）、もう一度戻せる', () => {
    const { container, rerender } = render(<FieldWorkBand tab={tab({ resentAt: AT + 120_000, changesSinceReturn: 2 })} />);
    expect(band(container).getAttribute('data-field-band')).toBe('resent');
    expect(band(container).textContent).toContain('外場から再送信');
    expect(band(container).textContent).toContain('10:07');
    expect(band(container).textContent).toContain('変更 2 か所');
    expect((screen.getByText('↩ 外場へ戻す') as HTMLButtonElement).disabled).toBe(false);
    rerender(<FieldWorkBand tab={tab({ resentAt: AT, changesSinceReturn: 0 })} />);
    expect(band(container).textContent).not.toContain('変更');
  });

  it('印刷済: 灰の線・戻す釦は出さない・線に乗せると「印刷済みのため戻せません」（大王 10-22）', () => {
    const { container } = render(<FieldWorkBand tab={tab({}, { slipStatus: 'PRINTED' } as Partial<SlipTabState>)} />);
    expect(band(container).getAttribute('data-field-band')).toBe('printed');
    expect(band(container).textContent).toContain('印刷済');
    expect(band(container).getAttribute('title')).toBe('印刷済みのため戻せません');
    expect(screen.queryByText('↩ 外場へ戻す')).toBeNull();
  });
});

describe('戻し中に「戻すを取り消す」が届かない（D 草稿 v2 b〜e・大王 10-19）', () => {
  const stuckTab = (over: Partial<FieldWorkRef> = {}) => tab({ returnedAt: AT + 60_000, cancelReturnFailed: { at: AT + 600_000, ended: false }, ...over }, { slipStatus: 'SAVED' } as Partial<SlipTabState>);

  it('🔴 b: 取り消しが 1 回届かなければ帯が赤・「● 外場につながりません」・届かなかった時刻・もう一度取り消す／赤い強制印刷', () => {
    actions.cancelTabReturn.mockResolvedValue('ok');
    const onForcePrint = vi.fn();
    const { container } = render(<FieldWorkBand tab={stuckTab()} onForcePrint={onForcePrint} />);
    expect(band(container).getAttribute('data-field-band')).toBe('stuck');
    expect(band(container).textContent).toContain('● 外場につながりません');
    expect(band(container).textContent).toContain('↩ 戻し中');
    expect(band(container).textContent).toContain('10:06');
    expect(container.querySelector('[data-field-stuck-message]')!.textContent).toBe(
      '「戻すを取り消す」が届きませんでした（10:15）。つながるまで待つか、お客様を待たせられないときは署名なしで強制印刷できます。');
    fireEvent.click(screen.getByText('もう一度 取り消す'));
    expect(actions.cancelTabReturn).toHaveBeenCalledWith('tab1');
    expect(container.querySelector('[data-field-force-print="band"]')!.textContent).toBe('署名なしで強制印刷');
  });

  it('🔴 c: 赤い釦は確認を挟む。既定の焦点は「キャンセル」・Esc でやめる・「強制印刷する」で刷る', () => {
    const onForcePrint = vi.fn();
    const { container } = render(<FieldWorkBand tab={stuckTab()} onForcePrint={onForcePrint} />);
    fireEvent.click(container.querySelector('[data-field-force-print="band"]')!);
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('署名なしで強制印刷しますか？');
    expect(dialog.textContent).toContain('この伝票は署名欄が空のまま印刷されます。');
    expect(dialog.textContent).toContain('印刷するのは画面の今の数字です（黄色「外場が変更」の欄は入ります）。画面に届いていない外場の直しは入りません。');
    expect(dialog.textContent).not.toContain('戻す前の値');   // 黄色の欄は同期済みで伝票に入る（T 実測 10-19 A: 1250→1260 が伝票に入っていた）
    expect(dialog.textContent).toContain('外場にはつながったときに自動で「印刷済み」と知らせ、戻しを終わらせます。');
    expect(document.activeElement?.textContent).toBe('キャンセル');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onForcePrint).not.toHaveBeenCalled();
    fireEvent.click(container.querySelector('[data-field-force-print="band"]')!);
    fireEvent.click(screen.getByText('強制印刷する'));
    expect(onForcePrint).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('車番・顧客名が空なら赤い釦は灰色で押せない（裁定 92 と同じ）', () => {
    const { container } = render(<FieldWorkBand tab={stuckTab()} onForcePrint={vi.fn()} forceNeedsInput />);
    expect((container.querySelector('[data-field-force-print="band"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('外場が終わっていたら「● 外場が終了しています」（赤い釦は同じ）', () => {
    const { container } = render(<FieldWorkBand tab={stuckTab({ cancelReturnFailed: { at: AT, ended: true } })} onForcePrint={vi.fn()} />);
    expect(band(container).textContent).toContain('● 外場が終了しています');
    expect(container.querySelector('[data-field-force-print="band"]')).not.toBeNull();
  });

  it('🔴 15 秒続けて読みが落ちたら、取り消しを押していなくても赤くなる（それまでは橙・通ったら戻る）', () => {
    vi.useFakeTimers();
    vi.setSystemTime(AT + 100_000);
    startFieldReachCount();
    noteFieldReachFailed('wait');
    const { container } = render(<FieldWorkBand tab={stuckTab({ cancelReturnFailed: null })} onForcePrint={vi.fn()} />);
    expect(band(container).getAttribute('data-field-band')).toBe('returned');
    act(() => { vi.advanceTimersByTime(14_000); });
    expect(band(container).getAttribute('data-field-band')).toBe('returned');
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(band(container).getAttribute('data-field-band')).toBe('stuck');
    expect(container.querySelector('[data-field-stuck-message]')!.textContent).toContain('外場へ 15 秒以上つながっていません');
    act(() => { noteFieldReachOk('wait'); vi.advanceTimersByTime(1_000); });
    expect(band(container).getAttribute('data-field-band')).toBe('returned');
  });

  it('🔴 読みが落ちていなければ、何秒読まなくても赤くしない（変化待ちの 25 秒・A 査読）', () => {
    vi.useFakeTimers();
    startFieldReachCount();
    const { container } = render(<FieldWorkBand tab={stuckTab({ cancelReturnFailed: null })} onForcePrint={vi.fn()} />);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(band(container).getAttribute('data-field-band')).toBe('returned');
    expect(container.querySelector('[data-field-force-print]')).toBeNull();
  });

  it('🔴 d: 戻し中に強制印刷して外場へまだ伝わっていない —— 赤・時刻・操作員・「● 外場へ未通知」', () => {
    const { container } = render(<FieldWorkBand tab={tab({ returnedAt: AT, forcedWhileReturnedAt: AT + 3_120_000, forcedWhileReturnedBy: '佐藤' }, { slipStatus: 'PRINTED' } as Partial<SlipTabState>)} />);
    expect(band(container).getAttribute('data-field-band')).toBe('forcedPending');
    expect(band(container).textContent).toContain('⚠ 戻し中に強制印刷しました');
    expect(band(container).textContent).toContain('10:57・佐藤');
    expect(band(container).textContent).toContain('● 外場へ未通知');
    expect(band(container).textContent).toContain('つながったら自動で知らせます（何もしなくて大丈夫）');
    expect(container.querySelector('[data-field-force-print]')).toBeNull();
  });

  it('🔴 刷ったが「印刷済み」の記録が届かない（SAVED のまま）: 赤い強制印刷は出さず「印刷済みを送り直す」だけ（T 実測 10-19 C）', async () => {
    const onRetryMark = vi.fn().mockResolvedValue(undefined);
    const onForcePrint = vi.fn();
    const { container } = render(<FieldWorkBand
      tab={tab({ returnedAt: AT, cancelReturnFailed: { at: AT, ended: false }, forcedWhileReturnedAt: AT + 3_120_000, forcedWhileReturnedBy: '佐藤' }, { slipStatus: 'SAVED' } as Partial<SlipTabState>)}
      onForcePrint={onForcePrint} onRetryMark={onRetryMark} />);
    expect(band(container).getAttribute('data-field-band')).toBe('forcedPending');
    expect(band(container).textContent).toContain('10:57・佐藤');
    expect(band(container).textContent).toContain('印刷済みが未記録');
    expect(band(container).textContent).toContain('もう一度刷らないでください');
    expect(container.querySelector('[data-field-force-print]')).toBeNull();
    await act(async () => { fireEvent.click(container.querySelector('[data-field-retry-mark]')!); });
    expect(onRetryMark).toHaveBeenCalledTimes(1);
    expect(onForcePrint).not.toHaveBeenCalled();
  });

  it('記録が届いた（PRINTED）なら「送り直す」は出さない', () => {
    const { container } = render(<FieldWorkBand tab={tab({ returnedAt: AT, forcedWhileReturnedAt: AT + 3_120_000 }, { slipStatus: 'PRINTED' } as Partial<SlipTabState>)} onRetryMark={vi.fn()} />);
    expect(container.querySelector('[data-field-retry-mark]')).toBeNull();
    expect(band(container).textContent).toContain('● 外場へ未通知');
  });

  it('e: 外場へ伝わったら灰の「印刷済」帯に「外場へ通知済み HH:mm」・戻せない', () => {
    const { container } = render(<FieldWorkBand tab={tab({ printedAt: AT + 3_480_000, forcedWhileReturnedAt: AT + 3_120_000 }, { slipStatus: 'PRINTED' } as Partial<SlipTabState>)} />);
    expect(band(container).getAttribute('data-field-band')).toBe('printed');
    expect(container.querySelector('[data-field-forced-printed]')!.textContent).toBe('戻し中に強制印刷（署名なし）・外場へ通知済み 11:03');
    expect(screen.queryByText('↩ 外場へ戻す')).toBeNull();
    expect(band(container).getAttribute('title')).toBe('印刷済みのため戻せません');
  });
});

