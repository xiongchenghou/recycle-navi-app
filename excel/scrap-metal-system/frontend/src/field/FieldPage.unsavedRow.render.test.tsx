// @vitest-environment jsdom
//
// 書けなかった行（8606 2026-10-25: ブレーカー 5.5kg・銅B 0.5kg が画面にだけ残り、送信が通って 3 行で印刷された）。
// 書けなかった行は赤く「未保存」と出し、送信はその行を先に書き直す。一行でも書けなければ送らない（送れたと見せない）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { catsBox, openDedField } from './fieldRows.testHelper';
import { localFieldDraftRows } from './fieldDraftRows';
import type { FieldPort } from './fieldPort';

afterEach(cleanup);

const pad = () => within(screen.getByTestId('field-weight-pad'));
const key = (k: string) => fireEvent.click(pad().getByLabelText(`key ${k}`));
const tap = (el: Element) => { fireEvent.pointerDown(el); fireEvent.click(el); };

/** 端末の置き場（localStorage の代わり）。中身を直接見る */
function memoryDrafts() {
  const m = new Map<string, string>();
  const drafts = localFieldDraftRows({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) });
  const stored = () => [...m.values()].join('');
  return { drafts, stored };
}

/** 通信の切れ・つながりを外から起こせるポート */
function withOnline(port: FieldPort = createFakeFieldPort('input')) {
  let setOnline: (o: boolean) => void = () => undefined;
  const sub = port.subscribe.bind(port);
  port.subscribe = (l, o) => { setOnline = o; return sub(l, o); };
  return { port, setOnline: (o: boolean) => act(() => setOnline(o)) };
}

async function typeRowThatFailsToSave(opts: { drafts?: ReturnType<typeof memoryDrafts>['drafts'] } = {}) {
  const { port, setOnline } = withOnline();
  port.attemptOf = () => 'R-tried';
  const saveRow = vi.spyOn(port, 'saveRow');
  const send = vi.spyOn(port, 'send');
  render(<FieldPage port={port} initialLang="ja" drafts={opts.drafts} />);
  await screen.findByDisplayValue('120.0');
  saveRow.mockRejectedValueOnce(new Error('FIELD_READING_SNAPSHOT_FAILED'));
  tap(screen.getAllByTestId('field-blank-gross')[0]);
  key('5'); key('.'); key('5');
  fireEvent.click(screen.getByTestId('field-weight-done'));
  const rs = screen.getAllByTestId('field-row');
  fireEvent.click(rs[rs.length - 1].querySelector('button.pn')!);
  fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
  await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
  return { port, saveRow, send, setOnline };
}

describe('🔴 後端へ書けなかった行は一目で分かり、送信で黙って抜けない', () => {
  it('書けなかった行は赤く「未保存」—— 行の 2 行目の場所に出す（行の高さは変えない）', async () => {
    await typeRowThatFailsToSave();
    const mark = await screen.findByTestId('field-row-unsaved');
    expect(mark.textContent).toBe('未保存（送信で保存し直します）');
    expect(mark.closest('tr')!.className).toContain('unsaved');
  });

  it('送信はまず書き直す。また書けなければ送らずに言い、赤も残す', async () => {
    const { saveRow, send } = await typeRowThatFailsToSave();
    await screen.findByTestId('field-row-unsaved');
    saveRow.mockRejectedValueOnce(new Error('FIELD_READING_SNAPSHOT_FAILED'));
    fireEvent.click(screen.getByTestId('field-send'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(2));
    expect(saveRow.mock.calls[1][1]).toMatchObject({ productName: 'アルミ缶', gross: '5.5', readingId: null });
    await screen.findByText('保存できていない行（赤）があります。通信を確かめて、もう一度「送信」を押してください');
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByTestId('field-row-unsaved')).toBeTruthy();
  });

  it('書き直せたら赤が消え、そのまま送る', async () => {
    const { saveRow, send } = await typeRowThatFailsToSave();
    await screen.findByTestId('field-row-unsaved');
    fireEvent.click(screen.getByTestId('field-send'));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(saveRow).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('field-row-unsaved')).toBeNull();
  });
});

describe('🔴 書けなかった行は切れても・再読み込みでも消えない。つながったら書き直し、書けたら端末からも消す（A 10-25）', () => {
  it('切れたら灰色で残す（赤は出さない）。つながったらすぐ書き直し、書けたら赤も消える', async () => {
    const { saveRow, setOnline } = await typeRowThatFailsToSave();
    await screen.findByTestId('field-row-unsaved');
    saveRow.mockRejectedValueOnce(new Error('FIELD_READING_SNAPSHOT_FAILED'));
    setOnline(false);
    const kept = screen.getByDisplayValue('5.5') as HTMLInputElement;
    expect(kept.disabled).toBe(true);
    expect(screen.queryByTestId('field-row-unsaved')).toBeNull(); // 切れている間は灰色（赤＝つながっていて書けなかった）
    expect(kept.closest('tr')!.className).toBe('');
    setOnline(true);
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(2)); // つながったら書き直す（書けなければ赤に戻る）
    expect(saveRow.mock.calls[1][1]).toMatchObject({ productName: 'アルミ缶', gross: '5.5', readingId: null, attempt: 'R-tried' });
    await screen.findByTestId('field-row-unsaved');
    setOnline(false); setOnline(true);
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByTestId('field-row-unsaved')).toBeNull());
    expect(screen.queryByDisplayValue('5.5')).not.toBeNull(); // 後端の行として残る（消えたのは画面だけの行）
  });

  it('書けなかった行は端末に覚え、書けたら覚えからも消す。画面を作り直しても書けた行をもう一度書かない', async () => {
    const { drafts, stored } = memoryDrafts();
    const { saveRow, send } = await typeRowThatFailsToSave({ drafts });
    await screen.findByTestId('field-row-unsaved');
    // 覚えは effect が書くので、印が出た直後にはまだ無いことがある（負荷時に 426ms で赤くなった）
    await waitFor(() => expect(stored()).toContain('"attempt":"R-tried"'));
    expect(stored()).toContain('"productId":"3"');
    fireEvent.click(screen.getByTestId('field-send'));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(stored()).toBe(''));
    // 作り直した画面が読むのはこの覚え。空なので書けた行をもう一度書かない（作り直した画面が覚えた行を書き直すのは次の試験）
    expect(drafts.load(Date.now())).toEqual({});
    expect(saveRow).toHaveBeenCalledTimes(2);
  });

  it('作り直した画面は覚えた行を赤で出してすぐ書き直す（試した読取を添える）', async () => {
    const { drafts } = memoryDrafts();
    drafts.save({ w1234: [{ key: 'n:9', readingId: null, lineId: null, productId: '3', productName: 'アルミ缶', gross: '5.5', tare: '0', dustRate: '0', deduction: '0', attempt: 'R-old' }] }, Date.now());
    const port = createFakeFieldPort('input');
    const saveRow = vi.spyOn(port, 'saveRow').mockRejectedValueOnce(new Error('FIELD_READING_SNAPSHOT_FAILED'));
    render(<FieldPage port={port} initialLang="ja" drafts={drafts} />);
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(1));
    expect(saveRow.mock.calls[0][1]).toMatchObject({ productId: '3', gross: '5.5', readingId: null, attempt: 'R-old' });
    const mark = await screen.findByTestId('field-row-unsaved');
    expect((mark.closest('tr')!.querySelector('input') as HTMLInputElement).value).toBe('5.5');
  });

  it('覚えた行が試した読取を後端が記録していたら、その後端の行は重ねて出さない（同じ重量を 2 行に見せない）', async () => {
    const { drafts } = memoryDrafts();
    drafts.save({ w1234: [{ key: 'n:9', readingId: null, lineId: null, productId: '1', productName: '込銅（上）', gross: '120', tare: '0', dustRate: '0', deduction: '0', attempt: 'a' }] }, Date.now());
    const port = createFakeFieldPort('input');
    vi.spyOn(port, 'saveRow').mockImplementation(() => new Promise(() => undefined)); // 書いている最中のまま
    render(<FieldPage port={port} initialLang="ja" drafts={drafts} />);
    await screen.findByDisplayValue('860.0');
    expect(screen.getAllByDisplayValue(/^120(\.0)?$/)).toHaveLength(1);
  });

  it('別の行が書けてその読取を引き継いだら、書けなかった行の「試した読取」は外す（他人の重量へ結ばない・#1104）', async () => {
    const { drafts, stored } = memoryDrafts();
    const { saveRow } = await typeRowThatFailsToSave({ drafts });
    await screen.findByTestId('field-row-unsaved');
    await waitFor(() => expect(stored()).toContain('"attempt":"R-tried"'));
    tap(screen.getAllByTestId('field-blank-gross')[0]);
    key('7');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    const rs = screen.getAllByTestId('field-row');
    fireEvent.click(rs[rs.length - 1].querySelector('button.pn')!);
    fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    await waitFor(() => expect(saveRow).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(stored()).not.toContain('R-tried'));
    expect(stored()).toContain('"gross":"5.5"'); // 書けなかった行そのものは残る
  });
});

describe('🔴 書けなかった行を後端が別の道で記録したら、送信を押さなくても赤を消す（#1115）', () => {
  /** 後端の画面の知らせ（輪詢・書き直しの後の読み直し）を外から起こす */
  async function pushBackRow(port: FieldPort, listen: () => ((e: { kind: 'tabs'; tabs: Awaited<ReturnType<FieldPort['openTabs']>> }) => void), row: Partial<import('./fieldModel').FieldRow>) {
    const tabs = await port.openTabs();
    const next = tabs.map((t, i) => (i === 0 ? { ...t, rows: [...t.rows, {
      key: 'R-tried', readingId: 'R-tried', lineId: 'L-tried', productId: '3', productName: 'アルミ缶', gross: '5.5', tare: '0', dustRate: '0', deduction: '0', ...row,
    }] } : t));
    act(() => listen()({ kind: 'tabs', tabs: next }));
  }

  it('試した読取が同じ値で記録されて届いたら、赤も画面だけの行も消え、重ねて出さず、書き直さない', async () => {
    let listener: Parameters<FieldPort['subscribe']>[0] = () => undefined;
    const port = createFakeFieldPort('input');
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { listener = l; return sub(l, o); };
    port.attemptOf = () => 'R-tried';
    const { drafts, stored } = memoryDrafts();
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" drafts={drafts} />);
    await screen.findByDisplayValue('120.0');
    saveRow.mockRejectedValueOnce(new Error('FIELD_READING_SNAPSHOT_FAILED'));
    tap(screen.getAllByTestId('field-blank-gross')[0]);
    key('5'); key('.'); key('5');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    const rs = screen.getAllByTestId('field-row');
    fireEvent.click(rs[rs.length - 1].querySelector('button.pn')!);
    fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    await screen.findByTestId('field-row-unsaved');
    await waitFor(() => expect(stored()).toContain('"attempt":"R-tried"'));
    await pushBackRow(port, () => listener, {});
    await waitFor(() => expect(screen.queryByTestId('field-row-unsaved')).toBeNull());
    expect(screen.getAllByDisplayValue('5.5')).toHaveLength(1); // 後端の行 1 つだけ
    await waitFor(() => expect(stored()).toBe('')); // 端末の覚えからも消す（作り直した画面が書き直さない）
    expect(saveRow).toHaveBeenCalledTimes(1);
  });

  it('記録された値が画面の行と違えば（書けなかった後に直した）赤のまま残し、送信で直す', async () => {
    let listener: Parameters<FieldPort['subscribe']>[0] = () => undefined;
    const port = createFakeFieldPort('input');
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { listener = l; return sub(l, o); };
    port.attemptOf = () => 'R-tried';
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    saveRow.mockRejectedValueOnce(new Error('FIELD_READING_SNAPSHOT_FAILED'));
    tap(screen.getAllByTestId('field-blank-gross')[0]);
    key('5'); key('.'); key('5');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    const rs = screen.getAllByTestId('field-row');
    fireEvent.click(rs[rs.length - 1].querySelector('button.pn')!);
    fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    await screen.findByTestId('field-row-unsaved');
    await pushBackRow(port, () => listener, { gross: '4.0' });
    expect(screen.getByTestId('field-row-unsaved')).toBeTruthy();
    expect(screen.queryByDisplayValue('4.0')).toBeNull(); // 違う値の後端の行は重ねて出さない（従来どおり）
  });

  it('打っている行（鍵盤が開いている行）は、同じ値で記録されて届いても外さない', async () => {
    let listener: Parameters<FieldPort['subscribe']>[0] = () => undefined;
    const port = createFakeFieldPort('input');
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { listener = l; return sub(l, o); };
    port.attemptOf = () => 'R-tried';
    const saveRow = vi.spyOn(port, 'saveRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    saveRow.mockRejectedValueOnce(new Error('FIELD_READING_SNAPSHOT_FAILED'));
    tap(screen.getAllByTestId('field-blank-gross')[0]);
    key('5'); key('.'); key('5');
    fireEvent.click(screen.getByTestId('field-weight-done'));
    const rs = screen.getAllByTestId('field-row');
    fireEvent.click(rs[rs.length - 1].querySelector('button.pn')!);
    fireEvent.click(within(catsBox()).getByText('アルミ')); fireEvent.click(within(screen.getByTestId('field-pick-list')).getByText('アルミ缶'));
    await screen.findByTestId('field-row-unsaved');
    const failed = screen.getByTestId('field-row-unsaved').closest('[data-testid="field-row"]')!;
    openDedField(failed, 'tare'); // 皮重を打ち始める（紙のメモ版: 重さ→「引く」）
    expect(screen.getByTestId('field-weight-done')).toBeTruthy();
    await pushBackRow(port, () => listener, {});
    expect(screen.getByTestId('field-row-unsaved')).toBeTruthy();
    expect(screen.getByTestId('field-weight-done')).toBeTruthy(); // 鍵盤も閉じない
  });
});
