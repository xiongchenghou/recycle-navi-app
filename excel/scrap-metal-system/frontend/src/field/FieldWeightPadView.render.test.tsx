// @vitest-environment jsdom
//
// 重量の鍵盤（手套版 PR4）: full を渡すと全画面の電卓。渡さなければ今までの浮き鍵盤のまま（2.3 が接線するまで何も変わらない）
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { FieldWeightPad } from './FieldWeightPadView';
import { FieldWeightPad as FromSheets } from './FieldSheets';
import { FIELD_COPY } from './fieldCopy';
import { FIELD_WEIGHT_PAD_COPY } from './fieldWeightPadCopy';

afterEach(cleanup);

const copy = FIELD_COPY.ja;
type Props = Parameters<typeof FieldWeightPad>[0];
const base = (more: Partial<Props> = {}): Props => ({
  title: '1 行目　総重量', value: '', unit: 'kg', dust: null, blocked: false, copy, onKey: vi.fn(), onDone: vi.fn(), ...more,
});
const keyLabels = () => Array.from(screen.getByTestId('field-weight-pad').querySelectorAll('.kk > *')).map((e) => e.textContent);

describe('浮き鍵盤（full を渡さない＝今まで）', () => {
  it('「.5」があり・取消の釦も「＋」も無い・FieldSheets からも同じ部品が取れる', () => {
    expect(FromSheets).toBe(FieldWeightPad);
    render(<FieldWeightPad {...base({ plus: true, onDecideNext: vi.fn(), onDecideSend: vi.fn(), sendEnabled: true })} />);
    const pad = screen.getByTestId('field-weight-pad');
    expect(pad.dataset.full).toBeUndefined();
    expect(keyLabels()).toContain('.5');
    expect(keyLabels()).not.toContain('＋');
    expect(screen.queryByTestId('field-weight-cancel')).toBeNull();
    expect(screen.queryByTestId('field-weight-decide-next')).toBeNull();
    expect(screen.queryByTestId('field-weight-decide-send')).toBeNull();
  });
  it('「先に総重量」は鍵の区の中に浮かせる（鍵と決定の間に行を足して鍵を縮めない・裁定 111・審計 06 #3）', () => {
    const { rerender } = render(<FieldWeightPad {...base()} />);
    const pad = screen.getByTestId('field-weight-pad');
    const before = Array.from(pad.children).map((e) => e.className);
    rerender(<FieldWeightPad {...base({ blocked: true })} />);
    const why = screen.getByTestId('field-weight-blocked');
    expect(why.parentElement?.classList.contains('kk')).toBe(true);
    expect(Array.from(pad.children).map((e) => e.className)).toEqual(before);
  });
});

describe('全画面の電卓（full）', () => {
  it('電卓の並び（7 8 9 が上）・「.5」が無い・総重量は「＋」で足せる', () => {
    const onKey = vi.fn();
    render(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, plus: true, onKey })} />);
    expect(screen.getByTestId('field-weight-pad').dataset.full).toBe('1');
    expect(keyLabels().slice(0, 3)).toEqual(['7', '8', '9']);
    expect(keyLabels()).not.toContain('.5');
    fireEvent.click(screen.getByRole('button', { name: 'key plus' }));
    fireEvent.click(screen.getByRole('button', { name: 'key .' }));
    expect(onKey.mock.calls.map((c) => c[0])).toEqual(['+', '.']);
  });
  it('「＋」が無い欄でも枡の数は同じ（111: 欄を替えても鍵が動かない）', () => {
    const { rerender } = render(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, plus: true })} />);
    const withPlus = keyLabels().length;
    rerender(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, plus: false })} />);
    expect(keyLabels().length).toBe(withPlus);
    expect(screen.queryByRole('button', { name: 'key plus' })).toBeNull();
  });
  it('足している途中は「120 + 85 + 60」と合計 265 を見せる・「＋」が無ければ途中の行は空（行は在る）', () => {
    const { rerender } = render(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, plus: true, value: '120+85+60' })} />);
    expect(screen.getByTestId('field-weight-pad-process').textContent).toBe('120 + 85 + 60');
    expect(screen.getByTestId('field-weight-pad-value').textContent).toBe('265');
    rerender(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, plus: true, value: '120' })} />);
    expect(screen.getByTestId('field-weight-pad-process').textContent?.trim()).toBe('');
    expect(screen.getByTestId('field-weight-pad-value').textContent).toBe('120');
  });
  it('取消は onCancel だけ（書かない）・「決定」は onDone', () => {
    const onCancel = vi.fn(); const onDone = vi.fn();
    render(<FieldWeightPad {...base({ full: { onCancel }, onDone })} />);
    fireEvent.click(screen.getByTestId('field-weight-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(onDone).toHaveBeenCalledTimes(1);
  });
  it('「決定→次の品目」「決定して送信」は渡した時だけ出る', () => {
    const { rerender } = render(<FieldWeightPad {...base({ full: { onCancel: vi.fn() } })} />);
    expect(screen.queryByTestId('field-weight-decide-next')).toBeNull();
    expect(screen.queryByTestId('field-weight-decide-send')).toBeNull();
    const onDecideNext = vi.fn();
    rerender(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, onDecideNext })} />);
    fireEvent.click(screen.getByTestId('field-weight-decide-next'));
    expect(onDecideNext).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('field-weight-decide-next').textContent).toBe(FIELD_WEIGHT_PAD_COPY.ja.decideNext);
  });
  it('車番が空（sendEnabled=false）の「決定して送信」は灰で押しても送らない・釦の中に「車番を入れると送れます」', () => {
    const onDecideSend = vi.fn();
    const { rerender } = render(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, onDecideSend })} />);
    const send = screen.getByTestId('field-weight-decide-send') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(within(send).getByTestId('field-weight-send-note').textContent).toBe(copy.sendNeedsPlate);
    fireEvent.click(send);
    expect(onDecideSend).not.toHaveBeenCalled();
    rerender(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, onDecideSend, sendEnabled: true })} />);
    const on = screen.getByTestId('field-weight-decide-send') as HTMLButtonElement;
    expect(on.disabled).toBe(false);
    expect(within(on).getByTestId('field-weight-send-note').textContent?.trim()).toBe('');
    fireEvent.click(on);
    expect(onDecideSend).toHaveBeenCalledTimes(1);
  });
  it('内場が行を消した時は「新しい行に入れる／捨てる」だけ（次の品目・送信は押せない）', () => {
    render(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, onDecideNext: vi.fn(), onDecideSend: vi.fn(), sendEnabled: true, gone: { onNewRow: vi.fn(), onDiscard: vi.fn() } })} />);
    expect(screen.getByTestId('field-weight-gone-new')).toBeTruthy();
    expect((screen.getByTestId('field-weight-decide-next') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('field-weight-decide-send') as HTMLButtonElement).disabled).toBe(true);
  });
  it('理由の行は blocked でなくても在る（隠すだけ・111）', () => {
    const { rerender } = render(<FieldWeightPad {...base({ full: { onCancel: vi.fn() } })} />);
    expect(screen.getByTestId('field-weight-blocked').hidden).toBe(true);
    rerender(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, blocked: true })} />);
    expect(screen.getByTestId('field-weight-blocked').hidden).toBe(false);
  });
  it('新しい文言は四語とも揃っている', () => {
    for (const lang of ['ja', 'zh', 'en', 'vi'] as const) {
      const c = FIELD_WEIGHT_PAD_COPY[lang];
      for (const v of Object.values(c)) expect(v.length).toBeGreaterThan(0);
    }
    render(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, lang: 'en' })} />);
    expect(screen.getByTestId('field-weight-cancel').textContent).toBe(FIELD_WEIGHT_PAD_COPY.en.cancel);
  });
});

// 裁定 278〔仮番〕・D v2 場面 11: 全画面で明細が隠れても、どの車の何行目の何かを頭の 1 行で見失わない
describe('全画面の頭に車番', () => {
  it('頭の 1 行目は「9997 ・ 1 行目　雑線」・欄は小字・車番が無ければ今までどおり', () => {
    const { rerender } = render(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, title: '1 行目　雑線', sub: '総重量', vehicle: '9997' })} />);
    expect(screen.getByTestId('field-weight-pad-title').textContent).toBe('9997 ・ 1 行目　雑線');
    expect(screen.getByTestId('field-weight-pad-sub').textContent).toBe('総重量');
    rerender(<FieldWeightPad {...base({ full: { onCancel: vi.fn() }, title: '1 行目　雑線', sub: '総重量' })} />);
    expect(screen.getByTestId('field-weight-pad-title').textContent).toBe('1 行目　雑線');
  });
  it('車番が付いても頭の子の並びは同じ（行を足さない・裁定 111）', () => {
    const props = base({ full: { onCancel: vi.fn() }, title: '1 行目　雑線', sub: '総重量' });
    const { rerender } = render(<FieldWeightPad {...props} />);
    const shape = () => Array.from(screen.getByTestId('field-weight-pad').querySelector('.fwp-hd')!.querySelectorAll('*')).map((e) => `${e.tagName}.${e.className}`);
    const before = shape();
    rerender(<FieldWeightPad {...props} vehicle="車番 未入力" />);
    expect(shape()).toEqual(before);
  });
});

describe('浮き鍵盤の頭にも車番（全画面と同じ padHeading・変異 K2）', () => {
  it('車番があれば「9997 ・ 1 行目　総重量」・無ければ今までどおり', () => {
    const { rerender } = render(<FieldWeightPad {...base({ vehicle: '9997' })} />);
    const label = () => screen.getByTestId('field-weight-pad').querySelector('.lb > span')!.textContent;
    expect(label()).toBe('9997 ・ 1 行目　総重量');
    rerender(<FieldWeightPad {...base()} />);
    expect(label()).toBe('1 行目　総重量');
  });
});
