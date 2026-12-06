// @vitest-environment jsdom
//
// 外場の重量鍵盤の秤の「↓」（2.5 方案 v1・D 草稿 v9・大王 10-24）。偽ポート＋偽の秤の口。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { openDedField } from './fieldRows.testHelper';
import type { ScaleBoth, ScaleOne } from '../api/scale';
import type { FieldScaleClient } from './realFieldScale';
import type { FieldPort, FieldPortEvent } from './fieldPort';

afterEach(cleanup);

const off: ScaleOne = { enabled: false, connected: false, value: null, stable: false, seq: null, taken: false, ageMs: null, step: null };
const live = (o: Partial<ScaleOne> = {}): ScaleOne =>
  ({ enabled: true, connected: true, value: 128.3, stable: true, seq: 5, taken: false, ageMs: 100, step: 0.5, ...o });

function withScale(small: ScaleOne, truck: ScaleOne = off) {
  const port = createFakeFieldPort('input');
  const both: ScaleBoth = { token: 'b:1', small, truck };
  const scale: FieldScaleClient = {
    first: vi.fn(async () => both),
    wait: vi.fn(() => new Promise<ScaleBoth>(() => {})),
    take: vi.fn(async () => ({ ok: true, code: 'OK', value: 128, seq: 5 })),
    discard: vi.fn(async () => ({ ok: true, released: true })),
  };
  return { port: Object.assign(port, { scale }), scale };
}
const pad = () => within(screen.getByTestId('field-weight-pad'));
const firstRowInputs = () => Array.from(screen.getAllByTestId('field-row')[0].querySelectorAll('input[data-wcell]')) as HTMLInputElement[];
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('秤の開関 OFF・秤の口が無い：鍵盤は今までどおり', () => {
  it('口が無ければ「↓」を出さない', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    fireEvent.click(await screen.findByDisplayValue('120.0'));
    expect(pad().queryByTestId('field-take-small')).toBeNull();
    expect(pad().queryByTestId('field-take-truck')).toBeNull();
  });
  it('両方 OFF なら出さない', async () => {
    const { port } = withScale(off, off);
    render(<FieldPage port={port} initialLang="ja" />);
    const gross = await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(gross);
    expect(pad().queryByTestId('field-take-small')).toBeNull();
  });
});

describe('秤の開関 ON', () => {
  it('総重量の鍵盤に「↓ 小秤 128」（切り下げた数）。押すと表示へ入るだけで、書くのは「決定」', async () => {
    const { port, scale } = withScale(live());
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    const gross = (await screen.findByDisplayValue('120.0')) as HTMLInputElement;
    await flush();
    fireEvent.click(gross);
    const take = pad().getByTestId('field-take-small');
    expect(take.textContent).toContain('小秤');
    expect(take.textContent).toContain('128');
    expect(take.textContent).not.toContain('128.3');
    fireEvent.click(take);
    await flush();
    expect(scale.take).toHaveBeenCalledWith('small', 5, expect.objectContaining({ targetRow: 0, targetField: 'gross' }));
    expect(pad().getByTestId('field-weight-pad-value').textContent).toBe('128');
    expect(saveRow).not.toHaveBeenCalled();
    fireEvent.click(pad().getByTestId('field-weight-done'));
    await flush();
    expect(saveRow).toHaveBeenCalledTimes(1);
    expect(saveRow.mock.calls[0][1].gross).toBe('128');
    expect(scale.discard).not.toHaveBeenCalled();
  });

  it('「↓」で入れた後に外を押せば取消（開く前の値へ戻る）', async () => {
    const { port, scale } = withScale(live());
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(firstRowInputs()[0]);
    fireEvent.click(pad().getByTestId('field-take-small'));
    await flush();
    expect(firstRowInputs()[0].value).toBe('128');
    expect(scale.discard).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(firstRowInputs()[0].value).toBe('120.0');
    // 取消＝欄に入らなかった取り入れ。後端へ捨てたと返す（総司令 10-25：点外面取消也算丢弃）
    expect(scale.discard).toHaveBeenCalledTimes(1);
    expect(scale.discard).toHaveBeenCalledWith('small', 5);
  });

  it('「↓」の後に数字を打てば、欄に入るのは打った数 —— 取り入れは捨てたと返し、「決定」でもう一度返さない', async () => {
    const { port, scale } = withScale(live());
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(firstRowInputs()[0]);
    fireEvent.click(pad().getByTestId('field-take-small'));
    await flush();
    fireEvent.click(pad().getByLabelText('key 9'));
    expect(scale.discard).toHaveBeenCalledTimes(1);
    expect(scale.discard).toHaveBeenCalledWith('small', 5);
    fireEvent.click(pad().getByTestId('field-weight-done'));
    await flush();
    expect(saveRow.mock.calls[0][1].gross).toBe('9');
    expect(scale.discard).toHaveBeenCalledTimes(1);
  });

  it('「↓」を使わずに外を押した取消では返さない', async () => {
    const { port, scale } = withScale(live());
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(firstRowInputs()[0]);
    fireEvent.pointerDown(document.body);
    expect(scale.discard).not.toHaveBeenCalled();
  });

  it('断られたら値はそのまま、枡に一言', async () => {
    const { port, scale } = withScale(live());
    vi.mocked(scale.take).mockResolvedValue({ ok: false, code: 'MOVED', value: null, seq: 5 });
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(firstRowInputs()[0]);
    fireEvent.click(pad().getByTestId('field-take-small'));
    await flush();
    expect(pad().getByTestId('field-weight-pad-value').textContent).toBe('120');
    expect(pad().getByTestId('field-take-small').textContent).toContain('入りません');
  });

  it('揺れている間は「手で入力」で押せない・後端へ聞かない', async () => {
    const { port, scale } = withScale(live({ stable: false }));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(firstRowInputs()[0]);
    const take = pad().getByTestId('field-take-small') as HTMLButtonElement;
    expect(take.textContent).toContain('手で入力');
    expect(take.disabled).toBe(true);
    fireEvent.click(take);
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
  });

  it('皮重は大秤だけ・ダストには出さない', async () => {
    const { port } = withScale(live(), live({ value: 4567, step: 10, seq: 9 }));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    // 皮重・ダスト・重量引は 3 つ（裁定 230〔仮番〕）。紙のメモ版（11-12）で重さの鍵盤の「引く」の 3 枚へ
    openDedField(screen.getAllByTestId('field-row')[0], 'tare');
    expect(pad().queryByTestId('field-take-small')).toBeNull();
    expect(pad().getByTestId('field-take-truck').textContent).toContain('4,560');
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    openDedField(screen.getAllByTestId('field-row')[1], 'dust');
    expect(screen.getByTestId('field-dust-pct')).toBeTruthy();
    expect(pad().queryByTestId('field-take-truck')).toBeNull();
  });

  // 「調整」の中の切り替えが無くなった（裁定 230〔仮番〕）ので、切り替えを挟む 2 例は消した。大秤の「↓」は鍵盤で開いた格へ直接書いて閉じる
  it('🔴 皮重の鍵盤で大秤の「↓」＝「決定」なしで書いて閉じる。打ち直せばその取り入れは捨てたと返す', async () => {
    const { port, scale } = withScale(off, live({ value: 4567, step: 10, seq: 9 }));
    vi.mocked(scale.take).mockResolvedValue({ ok: true, code: 'OK', value: 4560, seq: 9 });
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    const tare = () => openDedField(screen.getAllByTestId('field-row')[0], 'tare');
    tare();
    fireEvent.click(pad().getByTestId('field-take-truck'));
    await flush();
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(saveRow.mock.calls[0][1]).toMatchObject({ tare: '4560' });
    expect(scale.discard).not.toHaveBeenCalled();
    tare();
    fireEvent.click(pad().getByLabelText('key 7'));
    fireEvent.click(pad().getByTestId('field-weight-done'));
    await flush();
    expect(scale.discard).toHaveBeenCalledTimes(1);
    expect(scale.discard).toHaveBeenCalledWith('truck', 9);
  });
});

describe('返事を待つ間に鍵盤を閉じた・別の行へ移ったら入れない（A 査読 #1076）', () => {
  function deferredTake(scale: FieldScaleClient) {
    let resolve: (v: Awaited<ReturnType<FieldScaleClient['take']>>) => void = () => {};
    vi.mocked(scale.take).mockImplementation(() => new Promise((r) => { resolve = r; }));
    return (value: number) => resolve({ ok: true, code: 'OK', value, seq: 5 });
  }
  const rowGross = (i: number) => screen.getAllByTestId('field-row')[i].querySelector('input[data-wcell]') as HTMLInputElement;

  it('鍵盤を閉じた後に返事が来ても、欄は開く前の値のまま', async () => {
    const { port, scale } = withScale(live());
    const answer = deferredTake(scale);
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(firstRowInputs()[0]);
    fireEvent.click(pad().getByTestId('field-take-small'));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    answer(128);
    await flush();
    expect(firstRowInputs()[0].value).toBe('120.0');
    expect(scale.discard).toHaveBeenCalledWith('small', 5);
  });

  it('別の行の総重量へ移った後に返事が来ても、どちらの行にも入れない', async () => {
    const { port, scale } = withScale(live());
    const answer = deferredTake(scale);
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(rowGross(0));
    fireEvent.click(pad().getByTestId('field-take-small'));
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    fireEvent.click(rowGross(1));
    const second = rowGross(1).value;
    const before = pad().getByTestId('field-weight-pad-value').textContent;
    answer(128);
    await flush();
    expect(rowGross(0).value).toBe('120.0');
    expect(rowGross(1).value).toBe(second);
    expect(pad().getByTestId('field-weight-pad-value').textContent).toBe(before);
    expect(scale.discard).toHaveBeenCalledTimes(1);
    expect(scale.discard).toHaveBeenCalledWith('small', 5);
  });

  it('断られた返事なら閉じた後でも捨てたとは返さない（取り入れの記録が無い）', async () => {
    const { port, scale } = withScale(live());
    let resolve: (v: Awaited<ReturnType<FieldScaleClient['take']>>) => void = () => {};
    vi.mocked(scale.take).mockImplementation(() => new Promise((r) => { resolve = r; }));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(firstRowInputs()[0]);
    fireEvent.click(pad().getByTestId('field-take-small'));
    fireEvent.pointerDown(document.body);
    resolve({ ok: false, code: 'MOVED', value: null, seq: 5 });
    await flush();
    expect(scale.discard).not.toHaveBeenCalled();
  });

  it('捨てたの返しが落ちても画面は何も変えない（営業を止めない）', async () => {
    const { port, scale } = withScale(live());
    const answer = deferredTake(scale);
    vi.mocked(scale.discard!).mockRejectedValue(new Error('down'));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(firstRowInputs()[0]);
    fireEvent.click(pad().getByTestId('field-take-small'));
    fireEvent.pointerDown(document.body);
    answer(128);
    await flush();
    expect(firstRowInputs()[0].value).toBe('120.0');
    expect(scale.discard).toHaveBeenCalledTimes(1);
  });

describe('「↓」で入れた数が書かれずに消えた（A 10-25：残りの道）', () => {
  /** 偽ポートの購読へ後から事件・切断を流す口 */
  function hooks(port: FieldPort) {
    let l: ((e: FieldPortEvent) => void) | null = null;
    let o: ((on: boolean) => void) | null = null;
    const orig = port.subscribe.bind(port);
    port.subscribe = (listener, onOnline) => { l = listener; o = onOnline; return orig(listener, onOnline); };
    return { emit: (e: FieldPortEvent) => act(() => l!(e)), online: (on: boolean) => act(() => o!(on)) };
  }
  async function takenSmall(port: FieldPort) {
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(firstRowInputs()[0]);
    fireEvent.click(pad().getByTestId('field-take-small'));
    await flush();
    expect(firstRowInputs()[0].value).toBe('128');
  }

  it('もう一方の秤で入れ直した —— 前の取り入れだけ捨てたと返す', async () => {
    const { port, scale } = withScale(live(), live({ value: 2400, seq: 9, step: 10 }));
    vi.mocked(scale.take).mockImplementation(async (source) =>
      (source === 'truck' ? { ok: true, code: 'OK', value: 2400, seq: 9 } : { ok: true, code: 'OK', value: 128, seq: 5 }));
    await takenSmall(port);
    fireEvent.click(pad().getByTestId('field-take-truck'));
    await flush();
    // 大秤は直接書いて閉じる（裁定 230〔仮番〕で「決定」が要らなくなった）。前の小秤の取り入れだけ返す
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(firstRowInputs()[0].value).toBe('2400.0');
    expect(scale.discard).toHaveBeenCalledTimes(1);
    expect(scale.discard).toHaveBeenCalledWith('small', 5);
  });

  it('内場が掴んで鍵盤が強制で閉じた —— 捨てたと返す', async () => {
    const { port, scale } = withScale(live());
    const h = hooks(port);
    await takenSmall(port);
    const tabs = await port.openTabs();
    h.emit({ kind: 'tabs', tabs: tabs.map((t, i) => (i === 0 ? { ...t, status: 'lock' as const } : t)) });
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(scale.discard).toHaveBeenCalledTimes(1);
    expect(scale.discard).toHaveBeenCalledWith('small', 5);
  });

  it('内場の管理者が来場を消した —— 捨てたと返す（返さないと読数が取り直せない）', async () => {
    const { port, scale } = withScale(live());
    const h = hooks(port);
    await takenSmall(port);
    h.emit({ kind: 'deleted', workId: 'w1234', vehicleNo: '1234' });
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(scale.discard).toHaveBeenCalledTimes(1);
    expect(scale.discard).toHaveBeenCalledWith('small', 5);
  });

  it('切断では返さない（届かない・外場は手を止める）。つながり直しても後から返さない', async () => {
    const { port, scale } = withScale(live());
    const h = hooks(port);
    await takenSmall(port);
    h.online(false);
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    h.online(true);
    await flush();
    expect(scale.discard).not.toHaveBeenCalled();
  });
});
});

describe('取り入れは欄ごと（A #1609 追い ①・鍵盤の中で総重量⇄引くを替えられる）', () => {
  it('🔴 総重量へ「↓」→「引く」→ダストを打って「決定」: 総重量の取り入れは捨てずに 128 を書く', async () => {
    const { port, scale } = withScale(live());
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(firstRowInputs()[0]);
    fireEvent.click(pad().getByTestId('field-take-small'));
    await flush();
    fireEvent.click(pad().getByTestId('field-pad-tab-ded'));
    fireEvent.click(pad().getByTestId('field-pad-ded-dust'));
    fireEvent.click(pad().getByLabelText('key 3'));
    // 打ったのはダストの欄 —— 総重量の取り入れはまだ書かれる物なので返さない
    expect(scale.discard).not.toHaveBeenCalled();
    fireEvent.click(pad().getByTestId('field-weight-done'));
    await flush();
    expect(saveRow).toHaveBeenCalledTimes(1);
    expect(saveRow.mock.calls[0][1].gross).toBe('128');
    expect(scale.discard).not.toHaveBeenCalled();
  });
  it('🔴 総重量へ小秤の「↓」→「引く」→皮重へ大秤の「↓」（書いて閉じる）: 総重量 128・皮重 2180 を書き、どちらも捨てない', async () => {
    const { port, scale } = withScale(live(), live({ value: 2180, seq: 9, step: 10 }));
    vi.mocked(scale.take).mockImplementation(async (source) =>
      (source === 'truck' ? { ok: true, code: 'OK', value: 2180, seq: 9 } : { ok: true, code: 'OK', value: 128, seq: 5 }));
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(firstRowInputs()[0]);
    fireEvent.click(pad().getByTestId('field-take-small'));
    await flush();
    fireEvent.click(pad().getByTestId('field-pad-tab-ded'));
    fireEvent.click(pad().getByTestId('field-take-truck'));
    await flush();
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(saveRow).toHaveBeenCalledTimes(1);
    expect(saveRow.mock.calls[0][1]).toMatchObject({ gross: '128', tare: '2180' });
    expect(scale.discard).not.toHaveBeenCalled();
  });
});
