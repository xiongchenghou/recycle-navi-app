// @vitest-environment jsdom
//
// 外場の大秤（草稿 C1znM8WAsu8pdJUTd8685A・11-07 草稿 5VzsJeSzRY3JqpDN3tJqqi）。偽ポート＋読み値を押し込める偽の秤の口。
// 🔴 裁定変更（大王 11-07 問答卡）: 札を押すと鍵盤を開かず格へ直接書く。旧「押すと鍵盤へ入るだけ・書くのは「決定」」は 217 の更正であって、断言を緩めたのではない。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { openDedField } from './fieldRows.testHelper';
import type { ScaleBoth, ScaleOne } from '../api/scale';
import type { FieldScaleClient } from './realFieldScale';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const off: ScaleOne = { enabled: false, connected: false, value: null, stable: false, seq: null, taken: false, ageMs: null, step: null };
const truck = (value: number, o: Partial<ScaleOne> = {}): ScaleOne =>
  ({ enabled: true, connected: true, value, stable: true, seq: value, taken: false, ageMs: 100, step: 10, ...o });

const flush = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });

/** wait() は push() されるまで待つ。読み値を画面へ届ける口 */
function withFeed(first: ScaleOne) {
  const port = createFakeFieldPort('input');
  let n = 1;
  let release: ((b: ScaleBoth) => void) | null = null;
  const both = (t: ScaleOne): ScaleBoth => ({ token: `b:${n++}`, small: off, truck: t });
  const scale: FieldScaleClient = {
    first: vi.fn(async () => both(first)),
    wait: vi.fn(() => new Promise<ScaleBoth>((res) => { release = res; })),
    take: vi.fn(async (_s, seq) => ({ ok: true, code: 'OK', value: seq, seq })),
    discard: vi.fn(async () => ({ ok: true, released: true })),
  };
  const push = async (t: ScaleOne) => {
    await act(async () => { release?.(both(t)); for (let i = 0; i < 4; i += 1) await Promise.resolve(); });
    await flush();
  };
  return { port: Object.assign(port, { scale }), scale, push };
}
const card = () => screen.getByTestId('field-truck-card') as HTMLButtonElement;
const pad = () => within(screen.getByTestId('field-weight-pad'));
const noPad = () => expect(screen.queryByTestId('field-weight-pad')).toBeNull();
const padValue = () => screen.getByTestId('field-weight-pad-value').textContent;
const lastRow = () => { const all = screen.getAllByTestId('field-row'); return all[all.length - 1]; };
// 紙のメモ版（大王 11-12「挪进键盘」）: 行の重さの格は 1 つ（総重量を見せる）。皮重・ダスト・重量引は鍵盤の「引く」の札
const cell = (_f: 'gross', row = lastRow()) => row.querySelector('input[data-wcell]') as HTMLInputElement;
/** 行の右下の「引 −X kg」（何も引かなければ null） */
const note = (row = lastRow()) => row.querySelector('[data-testid="field-ded-note"]')?.textContent ?? null;
const undoBtn = () => screen.getByTestId('field-undo-btn');
const chip = () => screen.getAllByTestId('field-tab-chip')[0].textContent;
const pressCard = async () => { fireEvent.click(card()); await flush(); };
const decide = async () => { fireEvent.click(screen.getByTestId('field-weight-done')); await flush(); };
const openBlankGross = async () => {
  fireEvent.click(screen.getAllByTestId('field-blank-gross')[0]);
  await flush();
};

async function start(first: ScaleOne, lang: 'ja' | 'zh' = 'ja') {
  const feed = withFeed(first);
  render(<FieldPage port={feed.port} initialLang={lang} />);
  await screen.findByDisplayValue('120.0');
  await flush();
  return feed;
}

describe('開関 OFF', () => {
  it('札を出さない。皮重待ちにもならない。行の重さの格は総重量だけ', async () => {
    await start(off);
    expect(screen.queryByTestId('field-truck-card')).toBeNull();
    expect(screen.queryByTestId('field-copy-up')).toBeNull();
    expect(chip()).toBe('入力中');
    expect(screen.queryByTestId('field-truck-next-tare')).toBeNull();
    for (const r of screen.getAllByTestId('field-row')) expect(r.querySelectorAll('input[data-wcell]')).toHaveLength(1);
  });
});

describe('読み値の札', () => {
  it('常に出ていて行き先を言う。車が居なければ押せない', async () => {
    const { push } = await start(truck(0));
    expect(card().textContent).toContain('トラック待ち');
    expect(card().disabled).toBe(true);
    await push(truck(5620));
    expect(card().textContent).toContain('5,620');
    expect(card().textContent).toMatch(/→ \d+ 行目/);
    expect(card().textContent).toContain('押すと入る');
    expect(card().disabled).toBe(false);
  });
  it('🔴 押すと鍵盤を開かず、札に書いてある格へ直接書く（裁定変更 11-07）', async () => {
    const { scale } = await start(truck(5620));
    await pressCard();
    expect(scale.take).toHaveBeenCalledTimes(1);
    noPad();
    expect(cell('gross').value).toBe('5620.0');
    expect(screen.getByTestId('field-gross-source').textContent).toBe('⚖');
    expect(chip()).toBe('皮重待ち 5,620');
    expect(undoBtn()).toBeTruthy();
  });
  it('🔴 返事を待つ間に鍵盤を開いたら書かない・読み値を返す', async () => {
    const { scale } = await start(truck(5620));
    let answer: (v: { ok: boolean; code: string; value: number; seq: number }) => void = () => {};
    vi.mocked(scale.take).mockImplementationOnce(() => new Promise((res) => { answer = res; }));
    fireEvent.click(card());
    await flush();
    fireEvent.click(screen.getAllByTestId('field-row')[0].querySelector('[data-testid="field-cell-gross"]') as HTMLElement);
    await act(async () => { answer({ ok: true, code: 'OK', value: 5620, seq: 5620 }); await Promise.resolve(); });
    await flush();
    expect(screen.getByTestId('field-weight-pad')).toBeTruthy();
    expect(screen.getAllByTestId('field-row')).toHaveLength(3);
    expect(scale.discard).toHaveBeenCalledWith('truck', 5620);
  });
  it('🔴 同じ読み値は 2 回入らない（後端の返事を待たず札は緑で押せない）', async () => {
    const { scale } = await start(truck(5620));
    await pressCard();
    expect(card().disabled).toBe(true);
    expect(card().className).toContain('taken');
    fireEvent.click(card());
    await flush();
    expect(scale.take).toHaveBeenCalledTimes(1);
  });
  it('線が切れたら押せない。数を見せない', async () => {
    await start(truck(0, { connected: false, value: null }));
    expect(card().textContent).toContain('手で入力');
    expect(card().disabled).toBe(true);
  });
  it('🔴 取り入れに失敗: 札は赤「入りませんでした」・格は変わらない・読み値は使っていない・もう一度押せる', async () => {
    const { scale } = await start(truck(5620));
    vi.mocked(scale.take).mockResolvedValueOnce({ ok: false, code: 'TAKEN', value: null, seq: 5620 });
    await pressCard();
    expect(card().className).toContain('fail');
    expect(card().textContent).toContain('入りませんでした');
    expect(card().disabled).toBe(false);
    expect(screen.queryByDisplayValue('5620.0')).toBeNull();
    expect(scale.discard).not.toHaveBeenCalled();
    await pressCard();
    expect(screen.getByDisplayValue('5620.0')).toBeTruthy();
    expect(card().className).not.toContain('fail');
  });
  it('🔴 書いてある行へ書けなかった: 札は赤・格は元のまま・読み値を返す', async () => {
    const { port, scale } = await start(truck(5620));
    const first = screen.getAllByTestId('field-row')[0];
    fireEvent.click(cell('gross', first));
    await flush();
    vi.spyOn(port, 'saveRow').mockRejectedValueOnce(new Error('offline'));
    await pressCard();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(card().className).toContain('fail');
    expect(scale.discard).toHaveBeenCalledWith('truck', 5620);
    expect(cell('gross', screen.getAllByTestId('field-row')[0]).value).toBe('120.0');
  });
});

describe('総重量 → 皮重', () => {
  it('🔴 総重量の次の読み値は同じ行の皮重へ。青枠はその皮重の格', async () => {
    const { push, scale } = await start(truck(5620));
    await pressCard();
    expect(chip()).toBe('皮重待ち 5,620');
    expect(screen.getByTestId('field-truck-next-tare')).toBeTruthy();

    await push(truck(0));
    await push(truck(2180));
    expect(card().textContent).toContain('皮重');
    await pressCard();
    noPad();
    expect(vi.mocked(scale.take).mock.calls[1][2]).toMatchObject({ targetField: 'tare' });
    expect(note()).toBe('引 −2,180.0 kg'); // 皮重は行の右下に小さく
    expect(chip()).toBe('入力中');
    expect(screen.queryByTestId('field-truck-next-tare')).toBeNull();
    openDedField(lastRow(), 'tare'); // 秤で入れた印（⚖）は鍵盤の「引く」の皮重の札に出る
    expect(screen.getByTestId('field-pad-ded-tare').textContent).toContain('⚖');
  });
  it('紙のメモ版: 皮重待ちの間は、その行の重さの格だけが青く光る（総重量の数は見えたまま）', async () => {
    await start(truck(5620));
    await pressCard();
    const next = screen.getByTestId('field-truck-next-tare') as HTMLInputElement;
    expect(next.value).toBe('5620.0');
    expect(next.closest('.fm-bx')!.classList.contains('nx')).toBe(true);
    expect(document.querySelectorAll('.fm-table .nx')).toHaveLength(1);
    // 行番号の札も皮重待ちの行だけが点く（変異 N7: tareNextKey を外しても誰も赤くならなかった）
    expect(next.closest('tr')!.querySelector('.fm-rno')!.classList.contains('on')).toBe(true);
    expect(document.querySelectorAll('.fm-table .fm-rno.on')).toHaveLength(1);
  });
  it('手打ちの総重量は皮重待ちにしない', async () => {
    await start(truck(0));
    await openBlankGross();
    fireEvent.click(pad().getByLabelText('key 5'));
    await decide();
    expect(chip()).toBe('入力中');
    expect(screen.queryByTestId('field-truck-next-tare')).toBeNull();
  });
  it('皮重待ちの枠を押すと皮重の鍵盤。行き先はその格のまま', async () => {
    const { push } = await start(truck(5620));
    await pressCard();
    fireEvent.click(screen.getByTestId('field-truck-next-tare'));
    await flush();
    expect(screen.getByTestId('field-pad-tab-ded').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('field-pad-ded-tare').getAttribute('aria-pressed')).toBe('true');
    await push(truck(2180));
    expect(card().textContent).toContain('皮重');
  });
});

describe('揺れている時に押す＝予約', () => {
  it('空の新規札で予約している間は「車番を入れる」も光らない（光るのは予約の橙だけ・変異 N10）', async () => {
    const feed = withFeed(truck(3210, { stable: false }));
    for (const t of await feed.port.openTabs()) await feed.port.discard(t);
    render(<FieldPage port={feed.port} initialLang="ja" />);
    const veh = await screen.findByTestId('field-blank-vehicle');
    await flush();
    expect(veh.classList.contains('nx')).toBe(true);
    await pressCard();
    expect(document.querySelector('.fm-bx.res')).not.toBeNull();
    expect(screen.getByTestId('field-blank-vehicle').classList.contains('nx')).toBe(false);
  });
  it('🔴 鍵盤は開かない。目標の格は橙・札は秒読み。安定したら直接書く。後端へは安定してから', async () => {
    const { push, scale } = await start(truck(3210, { stable: false }));
    expect(card().textContent).toContain('揺れ中');
    await pressCard();
    noPad();
    expect(scale.take).not.toHaveBeenCalled();
    expect(card().className).toContain('reserved');
    expect(card().textContent).toMatch(/安定待ち… \d+ 秒/);
    expect(document.querySelector('.fm-bx.res')).not.toBeNull();
    await push(truck(5620));
    expect(scale.take).toHaveBeenCalledTimes(1);
    noPad();
    expect(screen.getByDisplayValue('5620.0')).toBeTruthy();
  });
  it('🔴 もう一度押すと取消', async () => {
    const { push, scale } = await start(truck(3210, { stable: false }));
    await pressCard();
    expect(card().disabled).toBe(false);
    await pressCard();
    expect(card().className).not.toContain('reserved');
    await push(truck(5620));
    expect(scale.take).not.toHaveBeenCalled();
  });
  it('別の格を押せば取消', async () => {
    const { push, scale } = await start(truck(3210, { stable: false }));
    await pressCard();
    fireEvent.click(screen.getByDisplayValue('120.0'));
    await flush();
    await push(truck(5620));
    expect(scale.take).not.toHaveBeenCalled();
  });
  it('鍵盤が開いたまま札を押しても予約。安定したらその格へ書いて閉じる', async () => {
    const { push, scale } = await start(truck(0));
    await openBlankGross();
    await push(truck(3210, { stable: false }));
    await pressCard();
    expect(scale.take).not.toHaveBeenCalled();
    expect(pad().getByTestId('field-take-truck').textContent).toContain('安定待ち');
    await push(truck(5620));
    expect(scale.take).toHaveBeenCalledTimes(1);
    noPad();
    expect(screen.getByDisplayValue('5620.0')).toBeTruthy();
  });
  it('鍵盤の ↓ でも予約できる（揺れを「手で入力」と言わない）', async () => {
    const { push, scale } = await start(truck(0));
    await push(truck(3210, { stable: false }));
    await openBlankGross();
    const take = pad().getByTestId('field-take-truck') as HTMLButtonElement;
    expect(take.textContent).toContain('揺れ中');
    expect(take.textContent).toContain('3,210');
    fireEvent.click(take);
    await flush();
    expect(pad().getByTestId('field-take-truck').textContent).toContain('安定待ち');
    await push(truck(5620));
    expect(scale.take).toHaveBeenCalledTimes(1);
  });
  it('秤が 0 に戻れば予約は消える', async () => {
    const { push, scale } = await start(truck(3210, { stable: false }));
    await pressCard();
    await push(truck(0));
    await push(truck(5620));
    expect(scale.take).not.toHaveBeenCalled();
  });
  it('数字を打てば予約は消える（打った数を秤で上書きしない）', async () => {
    const { push, scale } = await start(truck(0));
    await openBlankGross();
    await push(truck(3210, { stable: false }));
    await pressCard();
    fireEvent.click(pad().getByLabelText('key 7'));
    await flush();
    await push(truck(5620));
    expect(scale.take).not.toHaveBeenCalled();
    expect(padValue()).toContain('7');
  });
  it('🔴 20 秒で消え、札に言う', async () => {
    const { push, scale } = await start(truck(3210, { stable: false }));
    await pressCard();
    // 押した後で測る（押す前に測ると、押す処理に 2ms 掛かっただけで 20 秒に届かず赤くなる）
    const spy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 20_001);
    await push(truck(3300, { stable: false }));
    expect(card().className).not.toContain('reserved');
    expect(card().textContent).toContain('もう一度押す');
    await push(truck(5620));
    spy.mockRestore();
    expect(scale.take).not.toHaveBeenCalled();
  });
});

describe('鍵盤が開いている時に札を押す', () => {
  it('🔴 総重量の鍵盤: 打った字は捨てて読み値を書き、鍵盤を閉じる', async () => {
    const { scale } = await start(truck(5620));
    await openBlankGross();
    fireEvent.click(pad().getByLabelText('key 7'));
    await flush();
    await pressCard();
    noPad();
    expect(scale.take).toHaveBeenCalledTimes(1);
    expect(screen.getByDisplayValue('5620.0')).toBeTruthy();
    expect(chip()).toBe('皮重待ち 5,620');
  });
  it('🔴 鍵盤の「↓ 大秤」も同じ（読み値の入れ方を 2 通りにしない）', async () => {
    await start(truck(5620));
    await openBlankGross();
    fireEvent.click(pad().getByTestId('field-take-truck'));
    await flush();
    noPad();
    expect(screen.getByDisplayValue('5620.0')).toBeTruthy();
  });
  it('🔴 取り入れに失敗なら鍵盤も打った字も残る', async () => {
    const { scale } = await start(truck(5620));
    await openBlankGross();
    fireEvent.click(pad().getByLabelText('key 7'));
    await flush();
    vi.mocked(scale.take).mockResolvedValueOnce({ ok: false, code: 'TAKEN', value: null, seq: 5620 });
    await pressCard();
    expect(padValue()).toContain('7');
    expect(card().className).toContain('fail');
  });
  const openDust = async (row = screen.getAllByTestId('field-row')[0]) => {
    openDedField(row, 'dust');
    await flush();
  };
  it('🔴 ダストで打っていない: 取消と同じに閉じて、札の行き先へ書く', async () => {
    await start(truck(5620));
    await openDust();
    expect(card().disabled).toBe(false);
    await pressCard();
    noPad();
    expect(screen.getByDisplayValue('5620.0')).toBeTruthy();
  });
  it('🔴 ダストで打った: 書かない。札は灰で押せず「決定」すれば戻る', async () => {
    const { scale } = await start(truck(5620));
    await openDust();
    fireEvent.click(pad().getByLabelText('key 5'));
    await flush();
    expect(card().disabled).toBe(true);
    expect(card().textContent).toContain('打っている格を決定');
    fireEvent.click(card());
    await flush();
    expect(scale.take).not.toHaveBeenCalled();
    expect(padValue()).toContain('5');
    await decide();
    expect(card().disabled).toBe(false);
  });
});

describe('読み値を返す', () => {
  it('🔴 元に戻す: 値を戻す・読み値を返す・札はまた押せる', async () => {
    const { scale } = await start(truck(5620));
    await pressCard();
    expect(card().disabled).toBe(true);
    fireEvent.click(undoBtn());
    await flush();
    expect(scale.discard).toHaveBeenCalledWith('truck', 5620);
    expect(screen.queryByDisplayValue('5620.0')).toBeNull();
    expect(chip()).toBe('入力中');
    expect(card().disabled).toBe(false);
  });
  it('書いてある行を元に戻す: 前の値へ書き直す', async () => {
    const { port, scale } = await start(truck(5620));
    fireEvent.click(cell('gross', screen.getAllByTestId('field-row')[0]));
    await flush();
    await pressCard();
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    expect(screen.getByDisplayValue('5620.0')).toBeTruthy();
    const save = vi.spyOn(port, 'saveRow');
    fireEvent.click(undoBtn());
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.getByDisplayValue('120.0')).toBeTruthy();
    expect(scale.discard).toHaveBeenCalledWith('truck', 5620);
  });
  it('決定した総重量を手で打ち直した→返す', async () => {
    const { scale, push } = await start(truck(5620));
    await pressCard();
    fireEvent.click(screen.getByDisplayValue('5620.0')); // 皮重待ちの格: 開くのは皮重。総重量の札へ替えて打ち直す
    await flush();
    fireEvent.click(screen.getByTestId('field-pad-tab-gross'));
    fireEvent.click(pad().getByLabelText('key 7'));
    await decide();
    expect(scale.discard).toHaveBeenCalledWith('truck', 5620);
    expect(chip()).toBe('入力中');
    expect(screen.queryByTestId('field-gross-source')).toBeNull();
    // 🔴 返した読み値は札からまた押せる（後端が taken:false と言っても本地の「入れた」で止めない）
    await push(truck(5620));
    expect(card().disabled).toBe(false);
  });
  it('小秤の「↓」は今のまま: 鍵盤へ入るだけで、書くのは「決定」', async () => {
    const feed = withFeed(truck(5620));
    const both = { token: 's', small: truck(12, { step: 1 }), truck: truck(5620) } as ScaleBoth;
    feed.scale.first = vi.fn(async () => both);
    render(<FieldPage port={feed.port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    await openBlankGross();
    fireEvent.click(pad().getByTestId('field-take-small'));
    await flush();
    expect(padValue()).toContain('12');
    expect(screen.getByTestId('field-weight-pad')).toBeTruthy();
  });
});

describe('書いてある総重量・皮重の × ', () => {
  const grossX = (value: string) => within(screen.getByDisplayValue(value).closest('td')!).getByTestId('field-gross-x');
  const settle = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
  /** 書いてある行の総重量を秤で打ち直し、書き終わるまで待つ（書いた行だけが port.removeRow を通る） */
  const savedRowFromScale = async () => {
    const feed = await start(truck(5620));
    fireEvent.click(screen.getByDisplayValue('120.0'));
    await flush();
    await pressCard();
    await settle(150);
    return feed;
  };
  it('🔴 消せなかったら読み値を返さない・皮重待ちのまま（同じ読み値を 2 行へ入れない）', async () => {
    const { port, scale } = await savedRowFromScale();
    expect(chip()).toBe('皮重待ち 5,620');
    const removeRow = vi.spyOn(port, 'removeRow').mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(grossX('5620.0'));
    await settle(150);
    expect(removeRow).toHaveBeenCalledTimes(1);
    expect(scale.discard).not.toHaveBeenCalled();
    expect(chip()).toBe('皮重待ち 5,620');
    expect(screen.getByDisplayValue('5620.0')).toBeTruthy();
  });
  it('消せたら読み値を返す', async () => {
    const { port, scale, push } = await savedRowFromScale();
    const removeRow = vi.spyOn(port, 'removeRow');
    fireEvent.click(grossX('5620.0'));
    await settle(150);
    expect(removeRow).toHaveBeenCalledTimes(1);
    expect(scale.discard).toHaveBeenCalledWith('truck', 5620);
    expect(chip()).toBe('入力中');
    // 🔴 返した読み値は札からまた押せる
    await push(truck(5620));
    expect(card().disabled).toBe(false);
  });
  // 紙のメモ版で行の皮重の格（と皮重の ×）は無くなった。秤で入れた皮重を消すのは鍵盤の「引く」→皮重→クリア→決定
  it('🔴 秤で入れた皮重を鍵盤でクリアして決定: 空・読み値を返す・札はまた押せる', async () => {
    const { push, scale } = await start(truck(5620));
    await pressCard();
    await push(truck(0));
    await push(truck(2180));
    await pressCard();
    expect(note()).toBe('引 −2,180.0 kg');
    openDedField(lastRow(), 'tare');
    fireEvent.click(pad().getByText('クリア'));
    await decide();
    expect(scale.discard).toHaveBeenCalledWith('truck', 2180);
    expect(note()).toBeNull();
    await push(truck(2180));
    expect(card().disabled).toBe(false);
  });
});

describe('「内場が変更」の札（裁定 278〔仮番〕・#1646 Codex P2）', () => {
  it('🔴 秤で入れた皮重を鍵盤でクリアして決定する道でも、その行の重さの札を外す', async () => {
    const feed = withFeed(truck(5620));
    const ack = vi.fn(() => []);
    feed.port.ackOfficeChanged = ack;
    const save = feed.port.saveRow.bind(feed.port);
    // 内場がこの行の重さを直した後の姿（port が札を覚えている）を返す
    feed.port.saveRow = async (t, r) => { const x = await save(t, r); return { ...x, officeMarkedCells: x.rows.filter((y) => y.readingId).map((y) => `${y.key}:gross`) }; };
    render(<FieldPage port={feed.port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    await flush();
    fireEvent.click(screen.getByDisplayValue('120.0')); // 書いてある 1 行目（読取 id あり）の総重量を秤で
    await flush();
    const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    await pressCard();
    await settle();
    await feed.push(truck(0));
    await feed.push(truck(2180));
    await pressCard();
    await settle();
    const row = screen.getAllByTestId('field-row')[0];
    expect(within(row).getByTestId('field-office-mark')).toBeTruthy();
    ack.mockClear();
    openDedField(row, 'tare');
    fireEvent.click(pad().getByText('クリア'));
    await decide();
    await settle();
    expect(feed.scale.discard).toHaveBeenCalledWith('truck', 2180); // 皮重を消す道を通った
    expect(ack).toHaveBeenCalledWith(expect.any(String), expect.any(String), ['gross', 'tare', 'dust', 'deduction']);
  });
});

describe('上の皮重と同じ', () => {
  it('🔴 次の行の総重量へ複写。読み値は使わない。次の読み値はその行の皮重へ', async () => {
    const { push, scale } = await start(truck(5620));
    await pressCard();
    await push(truck(2180));
    await pressCard();
    const takes = vi.mocked(scale.take).mock.calls.length;

    await openBlankGross();
    const copy = screen.getByTestId('field-copy-up');
    expect(copy.textContent).toContain('2,180');
    fireEvent.click(copy);
    await flush();
    expect(padValue()).toContain('2180');
    await decide();
    expect(vi.mocked(scale.take).mock.calls.length).toBe(takes);
    expect(chip()).toBe('皮重待ち 2,180');
  });
  it('🔴 複写した総重量へそのまま大秤の「↓」: 総重量は読み値で上書きされ「複」の印は消える（A #1613 追い R2）', async () => {
    const { push } = await start(truck(5620));
    await pressCard();
    await push(truck(2180));
    await pressCard();

    await openBlankGross();
    fireEvent.click(screen.getByTestId('field-copy-up'));
    await flush();
    expect(padValue()).toContain('2180');
    await push(truck(6100));
    fireEvent.click(pad().getByTestId('field-take-truck'));
    await flush();
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    const row = screen.getAllByTestId('field-row').find((r) => (r.querySelector('input[data-wcell]') as HTMLInputElement | null)?.value === '6100.0');
    expect(row).toBeTruthy();
    expect(row!.querySelector('[data-testid="field-gross-source"]')?.textContent).toBe('⚖');
  });
  it('中文の画面: 複写した総重量の小札は「复」（日本語の「複」を写死にしない・A #1639 意見）', async () => {
    const { push } = await start(truck(5620), 'zh');
    await pressCard();
    await push(truck(2180));
    await pressCard();

    await openBlankGross();
    fireEvent.click(screen.getByTestId('field-copy-up'));
    await flush();
    await decide();
    const row = screen.getAllByTestId('field-row').find((r) => (r.querySelector('input[data-wcell]') as HTMLInputElement | null)?.value === '2180.0');
    expect(row).toBeTruthy();
    expect(row!.querySelector('[data-testid="field-gross-source"]')?.textContent).toBe('复');
  });
  it('🔴 複写した総重量のまま「引く」→皮重で大秤の「↓」: 総重量の「複」の印は残る（A #1609 追い ③・閉じずに大秤で書いて閉じる道）', async () => {
    const { push } = await start(truck(5620));
    await pressCard();
    await push(truck(2180));
    await pressCard();

    await openBlankGross();
    fireEvent.click(screen.getByTestId('field-copy-up'));
    await flush();
    fireEvent.click(screen.getByTestId('field-pad-tab-ded'));
    await push(truck(900));
    fireEvent.click(pad().getByTestId('field-take-truck'));
    await flush();
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    const row = screen.getAllByTestId('field-row').find((r) => (r.querySelector('input[data-wcell]') as HTMLInputElement | null)?.value === '2180.0');
    expect(row).toBeTruthy();
    expect(row!.querySelector('[data-testid="field-gross-source"]')?.textContent).toBe('複');
    expect(row!.querySelector('[data-testid="field-ded-note"]')?.textContent).toBe('引 −900.0 kg');
  });
});
