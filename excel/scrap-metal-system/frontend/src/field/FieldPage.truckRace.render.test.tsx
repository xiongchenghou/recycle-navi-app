// @vitest-environment jsdom
//
// 外場の大秤（裁定 230〔仮番〕）: 読み値が 2 行へ入らない・送った来場へ書かないことの守り。
// 予約と送信／× の後の「元に戻す」／後端の返事を待つ間に画面が変わった時。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { pickStripCar, stripCarCount } from './fieldStrip.testHelper';
import { createFakeFieldPort } from './fakeFieldPort';
import { openDedField } from './fieldRows.testHelper';
import type { ScaleBoth, ScaleOne } from '../api/scale';
import type { FieldScaleClient } from './realFieldScale';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const off: ScaleOne = { enabled: false, connected: false, value: null, stable: false, seq: null, taken: false, ageMs: null, step: null };
const truck = (value: number, o: Partial<ScaleOne> = {}): ScaleOne =>
  ({ enabled: true, connected: true, value, stable: true, seq: value, taken: false, ageMs: 100, step: 10, ...o });
const flush = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });
const settle = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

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
async function start(first: ScaleOne) {
  const feed = withFeed(first);
  render(<FieldPage port={feed.port} initialLang="ja" />);
  await screen.findByDisplayValue('120.0');
  await flush();
  return feed;
}
const card = () => screen.getByTestId('field-truck-card') as HTMLButtonElement;
const pressCard = async () => { fireEvent.click(card()); await flush(); };
const noPad = () => expect(screen.queryByTestId('field-weight-pad')).toBeNull();
const chip = () => screen.getAllByTestId('field-tab-chip')[0].textContent;
const undo = async () => { fireEvent.click(screen.getByTestId('field-undo-btn')); await flush(); };
const grossX = (value: string) => within(screen.getByDisplayValue(value).closest('td')!).getByTestId('field-gross-x');
const lastRow = () => { const all = screen.getAllByTestId('field-row'); return all[all.length - 1]; };
/** 秤で入れた皮重 2180 が載っている行（紙のメモ版: 行の右下の「引 −2,180.0 kg」） */
const tareRow = () => screen.getAllByTestId('field-row').find((r) => r.querySelector('[data-testid="field-ded-note"]')?.textContent === '引 −2,180.0 kg') ?? null;
/** 紙のメモ版で行の皮重の × は無くなった。秤で入れた皮重を消すのは鍵盤の「引く」→皮重→クリア→決定 */
const clearScaleTare = async () => {
  const row = tareRow();
  if (!row) throw new Error('秤の皮重の行が無い');
  openDedField(row, 'tare');
  fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByText('クリア'));
  fireEvent.click(screen.getByTestId('field-weight-done'));
  await flush();
};
/** 皮重の札に秤の印（⚖）が付いているか（鍵盤を開いて見て閉じる＝取消・何も変えない） */
const tareHasScaleMark = (row: Element = tareRow() ?? lastRow()) => {
  openDedField(row, 'tare');
  const has = screen.getByTestId('field-pad-ded-tare').textContent?.includes('⚖') ?? false;
  fireEvent.pointerDown(screen.getByTestId('field-menu'));
  return has;
};
/** 次の take を止めて、答えを返す口を渡す */
const holdTake = (scale: FieldScaleClient) => {
  let answer: (v: { ok: boolean; code: string; value: number; seq: number }) => void = () => {};
  vi.mocked(scale.take).mockImplementationOnce(() => new Promise((res) => { answer = res; }));
  return (seq: number) => act(async () => { answer({ ok: true, code: 'OK', value: seq, seq }); for (let i = 0; i < 6; i += 1) await Promise.resolve(); });
};

describe('送信と予約', () => {
  it('🔴 予約中に送信すると予約は消える。後で安定しても送った来場へ書かない', async () => {
    const { push, scale } = await start(truck(3210, { stable: false }));
    await pressCard();
    expect(card().className).toContain('reserved');
    fireEvent.click(screen.getByTestId('field-send'));
    await settle(50);
    await push(truck(5620));
    expect(scale.take).not.toHaveBeenCalled();
    expect(screen.queryByDisplayValue('5620.0')).toBeNull();
  });
  it('🔴 札の返事を待つ間に送信したら書かない・読み値を返す', async () => {
    const { scale } = await start(truck(5620));
    const answer = holdTake(scale);
    fireEvent.click(card());
    await flush();
    fireEvent.click(screen.getByTestId('field-send'));
    await settle(50);
    await answer(5620);
    await flush();
    expect(screen.queryByDisplayValue('5620.0')).toBeNull();
    expect(scale.discard).toHaveBeenCalledWith('truck', 5620);
  });
});

describe('× の後の「元に戻す」（読み値 1 つを 2 行へ入れない）', () => {
  it('🔴 総重量: 読み値を取り直して戻す。札は押せない・皮重待ちに戻る', async () => {
    const { scale } = await start(truck(5620));
    await pressCard();
    fireEvent.click(grossX('5620.0'));
    await flush();
    expect(scale.discard).toHaveBeenCalledWith('truck', 5620);
    expect(card().disabled).toBe(false);
    await undo();
    expect(scale.take).toHaveBeenCalledTimes(2);
    expect(screen.getByDisplayValue('5620.0')).toBeTruthy();
    expect(screen.getByTestId('field-gross-source').textContent).toBe('⚖');
    expect(chip()).toBe('皮重待ち 5,620');
    expect(card().disabled).toBe(true);
    expect(document.body.textContent).not.toContain('値だけ戻しました');
  });
  it('🔴 総重量: もう取り直せない読み値（次へ進んだ）は値だけ戻す。⚖ は付けない', async () => {
    const { scale } = await start(truck(5620));
    await pressCard();
    fireEvent.click(grossX('5620.0'));
    await flush();
    vi.mocked(scale.take).mockResolvedValueOnce({ ok: false, code: 'STALE', value: null, seq: 7000 });
    await undo();
    expect(screen.getByDisplayValue('5620.0')).toBeTruthy();
    expect(screen.queryByTestId('field-gross-source')).toBeNull();
    expect(chip()).toBe('入力中');
    // 🔴 黙って値だけにしない（⚖ が無いだけでは気づけない）
    expect(document.body.textContent).toContain('値だけ戻しました');
  });
  it('🔴 書いてある行の総重量でも取り直す', async () => {
    const { scale } = await start(truck(5620));
    fireEvent.click(screen.getByDisplayValue('120.0'));
    await flush();
    await pressCard();
    await settle(150);
    fireEvent.click(grossX('5620.0'));
    await settle(150);
    expect(scale.discard).toHaveBeenCalledWith('truck', 5620);
    await undo();
    await settle(150);
    expect(scale.take).toHaveBeenCalledTimes(2);
    expect(screen.getByDisplayValue('5620.0')).toBeTruthy();
    expect(chip()).toBe('皮重待ち 5,620');
    expect(card().disabled).toBe(true);
  });
  it('🔴 皮重: 読み値を取り直して戻す。札は押せない', async () => {
    const { push, scale } = await start(truck(5620));
    await pressCard();
    await push(truck(0));
    await push(truck(2180));
    await pressCard();
    await clearScaleTare();
    expect(tareRow()).toBeNull();
    expect(card().disabled).toBe(false);
    await undo();
    expect(scale.take).toHaveBeenCalledTimes(3);
    expect(tareRow()).not.toBeNull();
    expect(card().disabled).toBe(true);
    expect(tareHasScaleMark()).toBe(true);
  });
  it('🔴 皮重: 取り直せなければ値だけ戻して言う', async () => {
    const { push, scale } = await start(truck(5620));
    await pressCard();
    await push(truck(0));
    await push(truck(2180));
    await pressCard();
    await clearScaleTare();
    vi.mocked(scale.take).mockRejectedValueOnce(new Error('offline'));
    await undo();
    expect(tareRow()).not.toBeNull();
    expect(document.body.textContent).toContain('値だけ戻しました');
    expect(tareHasScaleMark()).toBe(false);
  });
  /** 書いてある行（120.0）へ秤で総重量 5620・皮重 2180 を入れて、その皮重を鍵盤で消すところまで */
  const savedRowTareCleared = async (feed: ReturnType<typeof withFeed>) => {
    fireEvent.click(screen.getByDisplayValue('120.0'));
    await flush();
    await pressCard();
    await settle(200);
    await feed.push(truck(0));
    await feed.push(truck(2180));
    await pressCard();
    await settle(200);
    await clearScaleTare();
    await settle(200);
    expect(tareRow()).toBeNull();
  };
  it('🔴 皮重（書いてある行）: 取り直す間に送信したら戻さない・読み値を返す', async () => {
    const feed = await start(truck(5620));
    await savedRowTareCleared(feed);
    const save = vi.spyOn(feed.port, 'saveRow');
    const answer = holdTake(feed.scale);
    fireEvent.click(screen.getByTestId('field-undo-btn'));
    await flush();
    fireEvent.click(screen.getByTestId('field-send'));
    await settle(200);
    vi.mocked(feed.scale.discard!).mockClear();
    await answer(2180);
    await settle(200);
    expect(tareRow()).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(feed.scale.discard).toHaveBeenCalledWith('truck', 2180);
  });
  it('🔴 総重量（書いてある行）: 取り直す間に送信したら戻さない・読み値を返す', async () => {
    const feed = await start(truck(5620));
    fireEvent.click(screen.getByDisplayValue('120.0'));
    await flush();
    await pressCard();
    await settle(200);
    fireEvent.click(grossX('5620.0'));
    await settle(200);
    const answer = holdTake(feed.scale);
    fireEvent.click(screen.getByTestId('field-undo-btn'));
    await flush();
    fireEvent.click(screen.getByTestId('field-send'));
    await settle(200);
    vi.mocked(feed.scale.discard!).mockClear();
    await answer(5620);
    await settle(200);
    expect(screen.queryByDisplayValue('5620.0')).toBeNull();
    expect(feed.scale.discard).toHaveBeenCalledWith('truck', 5620);
  });
  it('🔴 送信が断られたら（品名なし）元に戻すは生きている', async () => {
    const { push, scale } = await start(truck(5620));
    await pressCard();
    await push(truck(0));
    await push(truck(2180));
    await pressCard();
    await clearScaleTare();
    const answer = holdTake(scale);
    fireEvent.click(screen.getByTestId('field-undo-btn'));
    await flush();
    fireEvent.click(screen.getByTestId('field-send'));
    await flush();
    await answer(2180);
    expect(tareRow()).not.toBeNull();
    expect(tareHasScaleMark()).toBe(true);
  });
  it('🔴 皮重（書いてある行）: 取り直せたが戻す保存に失敗したら読み値を返す・札はまた押せる', async () => {
    const feed = await start(truck(5620));
    await savedRowTareCleared(feed);
    await feed.push(truck(0));
    await feed.push(truck(2180));
    vi.spyOn(feed.port, 'saveRow').mockRejectedValueOnce(new Error('offline'));
    vi.mocked(feed.scale.discard!).mockClear();
    await undo();
    await settle(200);
    expect(feed.scale.discard).toHaveBeenCalledWith('truck', 2180);
    expect(tareRow()).toBeNull();
    expect(card().disabled).toBe(false);
  });
  it('🔴 皮重（書いてある行）: 鍵盤でクリアして「決定して送信」・皮重を消す保存に失敗したら送らない（Codex #1609 P1）', async () => {
    const feed = await start(truck(5620));
    fireEvent.click(screen.getByDisplayValue('120.0'));
    await flush();
    await pressCard();
    await settle(200);
    await feed.push(truck(0));
    await feed.push(truck(2180));
    await pressCard();
    await settle(200);
    const row = tareRow();
    expect(row).not.toBeNull();
    vi.spyOn(feed.port, 'saveRow').mockRejectedValueOnce(new Error('offline'));
    const sent = vi.spyOn(feed.port, 'send');
    openDedField(row!, 'tare');
    fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByText('クリア'));
    fireEvent.click(screen.getByTestId('field-weight-decide-send'));
    await settle(400);
    expect(sent).not.toHaveBeenCalled();
    expect(tareRow()).not.toBeNull();
  });
  it('🔴 皮重（書いてある行）: 鍵盤でクリアして「決定して送信」・保存できたら皮重 0 で送る', async () => {
    const feed = await start(truck(5620));
    fireEvent.click(screen.getByDisplayValue('120.0'));
    await flush();
    await pressCard();
    await settle(200);
    await feed.push(truck(0));
    await feed.push(truck(2180));
    await pressCard();
    await settle(200);
    const sent = vi.spyOn(feed.port, 'send');
    openDedField(tareRow()!, 'tare');
    fireEvent.click(within(screen.getByTestId('field-weight-pad')).getByText('クリア'));
    fireEvent.click(screen.getByTestId('field-weight-decide-send'));
    await settle(400);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(tareRow()).toBeNull();
  });
  it('🔴 手で打った総重量の × は秤を呼ばない', async () => {
    const { scale } = await start(truck(5620));
    const x = grossX('120.0');
    fireEvent.click(x);
    await settle(150);
    await undo();
    await settle(50);
    expect(scale.take).not.toHaveBeenCalled();
    expect(scale.discard).not.toHaveBeenCalled();
  });
});

describe('後端の返事を待つ間に画面が変わった', () => {
  it('🔴 同じ札を 2 回押しても take は 1 回', async () => {
    const { scale } = await start(truck(5620));
    const answer = holdTake(scale);
    fireEvent.click(card());
    await flush();
    fireEvent.click(card());
    await flush();
    expect(scale.take).toHaveBeenCalledTimes(1);
    await answer(5620);
    expect(screen.getAllByDisplayValue('5620.0')).toHaveLength(1);
  });
  it('🔴 タブを替えたら書かない・読み値を返す', async () => {
    const { port, scale } = await start(truck(5620));
    const before = (await port.openTabs()).length;
    await act(async () => { await port.createWork('77'); });
    await settle(50);
    expect(stripCarCount()).toBe(before + 1);
    const answer = holdTake(scale);
    fireEvent.click(card());
    await flush();
    pickStripCar('77');
    await flush();
    await answer(5620);
    expect(screen.queryByDisplayValue('5620.0')).toBeNull();
    expect(scale.discard).toHaveBeenCalledWith('truck', 5620);
  });
  it('🔴 行き先の行が消えたら書かない・読み値を返す', async () => {
    const { push, scale } = await start(truck(5620));
    await pressCard(); // 新しい行の総重量。次の行き先は同じ行の皮重
    await push(truck(0));
    await push(truck(2180));
    const answer = holdTake(scale);
    fireEvent.click(card());
    await flush();
    const row = screen.getByDisplayValue('5620.0').closest('tr')!;
    fireEvent.click(within(row).getByTestId('field-row-x'));
    await flush();
    fireEvent.click(screen.getByTestId('field-row-ask-yes'));
    await settle(50);
    await answer(2180);
    expect(tareRow()).toBeNull(); // 紙のメモ版: 皮重は行の「引 −X kg」
    expect(scale.discard).toHaveBeenCalledWith('truck', 2180);
  });
  it('🔴 鍵盤から押して待つ間に鍵盤を閉じたら書かない・読み値を返す', async () => {
    const { scale } = await start(truck(5620));
    fireEvent.click(screen.getByDisplayValue('120.0')); // 行が残る格で開く（行ごと消えると別の守りで止まる）
    await flush();
    const answer = holdTake(scale);
    fireEvent.click(card());
    await flush();
    fireEvent.click(screen.getByTestId('field-weight-done'));
    await flush();
    noPad();
    await answer(5620);
    expect(screen.queryByDisplayValue('5620.0')).toBeNull();
    expect(scale.discard).toHaveBeenCalledWith('truck', 5620);
  });
  it('🔴 秤の値を別の読み値で書き直すと、前の読み値を返す', async () => {
    const { push, scale } = await start(truck(5620));
    await pressCard();
    await push(truck(0));
    await push(truck(6000));
    fireEvent.click(screen.getByDisplayValue('5620.0')); // 皮重待ちの格: 開くのは皮重。総重量の札へ替える
    await flush();
    fireEvent.click(screen.getByTestId('field-pad-tab-gross'));
    await pressCard();
    noPad();
    expect(screen.getByDisplayValue('6000.0')).toBeTruthy();
    expect(scale.discard).toHaveBeenCalledWith('truck', 5620);
    expect(chip()).toBe('皮重待ち 6,000');
  });
});
