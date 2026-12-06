// @vitest-environment jsdom
//
// 同時編集（2.0 11-09 ②③・設計 v3 §2・§5・§6）: 内場が同じ行にいても鍵盤を閉じない／開いている格を内場が変えたら字は変えず札だけ／
// 打っている行を内場が消したら「決定」の席を 2 つに分けて上に赤い帯／自分の格を内場が上書きしたら一度だけ短く鳴らす
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort, fakeTabsFor } from './fakeFieldPort';
import { FieldPortError, type FieldPortEvent } from './fieldPort';
import type { FieldTab } from './fieldModel';

// 手袋版 ④（Q4）: 内場が自分の格を変えた音は警告で消せない —— 到着の音の開閉（arrivalChime）ではなく fieldSound の officeChanged
const chime = vi.hoisted(() => ({ overwritten: 0 }));
vi.mock('./fieldSound', async (orig) => ({
  ...(await orig<typeof import('./fieldSound')>()),
  playFieldSound: (kind: string) => { if (kind === 'officeChanged') chime.overwritten++; return 'played'; },
}));

const mem = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
});
beforeEach(() => { chime.overwritten = 0; });
afterEach(() => { cleanup(); mem.clear(); });

const base = (): FieldTab => ({ ...fakeTabsFor('input')[0], createdOrder: '2026-10-24#000001' });

async function mount(presence?: (w: string, l: string, a: string) => void) {
  const port = createFakeFieldPort('input');
  if (presence) port.presence = presence;
  let fire: ((e: FieldPortEvent) => void) | null = null;
  const sub = port.subscribe;
  port.subscribe = (l, o) => { fire = l; return sub(l, o); };
  render(<FieldPage port={port} initialLang="ja" />);
  await screen.findAllByTestId('field-row');
  const tabs = (t: FieldTab) => act(() => { fire!({ kind: 'tabs', tabs: [t, ...fakeTabsFor('input').slice(1)] }); });
  return { tabs, port };
}
const openGross = (i: number) => fireEvent.focus(within(screen.getAllByTestId('field-row')[i]).getByTestId('field-cell-gross'));
const press = (k: string) => fireEvent.click(screen.getByLabelText(`key ${k}`));

describe('同時編集の外場画面', () => {
  it('内場が同じ行に入っても鍵盤は閉じない・行は灰色にしない（札だけ）', async () => {
    const { tabs } = await mount();
    openGross(0);
    press('9');
    const t = base();
    tabs({ ...t, officeBusyRowKeys: [t.rows[0].key] });
    expect(screen.getByTestId('field-weight-pad')).toBeTruthy();
    expect(screen.getByTestId('field-weight-pad-value').textContent).toBe('9');
    expect(screen.getAllByTestId('field-row')[0].className).not.toContain('busy');
    expect(within(screen.getAllByTestId('field-row')[0]).getByText('内場が入力中')).toBeTruthy();
  });

  it('開いている格を内場が変えた: 鍵盤の字はそのまま・値の欄に「内場が 150.0kg に変更」・「決定」は自分の値', async () => {
    const { tabs } = await mount();
    openGross(0);
    press('9');
    const t = base();
    tabs({ ...t, rows: [{ ...t.rows[0], gross: '150' }, ...t.rows.slice(1)] });
    expect(screen.getByTestId('field-weight-pad-value').textContent).toBe('9');
    expect(screen.getByTestId('field-weight-pad-office').textContent).toBe('内場が 150.0kg に変更');
    expect(screen.getByTestId('field-weight-done')).toBeTruthy();
  });

  it('打っている行を内場が消した: 鍵盤は残り「決定」が「新しい行に入れる／捨てる」になり、上に赤い帯。捨てると閉じる', async () => {
    const { tabs } = await mount();
    openGross(0);
    press('7');
    const t = base();
    tabs({ ...t, rows: t.rows.slice(1) });
    expect(screen.getByTestId('field-weight-pad')).toBeTruthy();
    expect(screen.queryByTestId('field-weight-done')).toBeNull();
    expect(screen.getByTestId('field-weight-gone-new').textContent).toBe('新しい行に入れる');
    expect(screen.getByTestId('field-pad-row-gone').textContent).toBe('内場がこの行を削除しました');
    expect(screen.getByTestId('field-weight-pad-value').textContent).toBe('7');
    expect((screen.getByLabelText('key 5') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('field-weight-gone-discard'));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(screen.queryByTestId('field-pad-row-gone')).toBeNull();
  });

  it('「新しい行に入れる」: 同じ品名の新しい行に打っていた総重量だけが入る', async () => {
    const { tabs } = await mount();
    const t = base();
    const name = t.rows[0].productName;
    openGross(0);
    press('7');
    press('7');
    tabs({ ...t, rows: t.rows.slice(1) });
    fireEvent.click(screen.getByTestId('field-weight-gone-new'));
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    const rows = await screen.findAllByTestId('field-row');
    const added = rows.find((r) => r.textContent?.includes(name) && (within(r).getByTestId('field-cell-gross') as HTMLInputElement).value.startsWith('77'));
    expect(added).toBeTruthy();
  });

  it('自分の格を内場が上書きした（officeOverwrote）: 一度だけ鳴らす・同じ番号では鳴らさない', async () => {
    const { tabs } = await mount();
    const t = base();
    const cell = `${t.rows[0].key}:gross`;
    tabs({ ...t, officeChangedCells: [cell], officeOverwrote: { seq: 1, cells: [cell] } });
    expect(chime.overwritten).toBe(1);
    tabs({ ...t, officeChangedCells: [cell], officeOverwrote: { seq: 1, cells: [cell] } });
    expect(chime.overwritten).toBe(1);
    tabs({ ...t, officeOverwrote: { seq: 2, cells: [cell] } });
    expect(chime.overwritten).toBe(2);
  });

  it('鍵盤を開いた行に「現場が触っている」札: 開くと enter、外を押して閉じると leave（借りは取らない）', async () => {
    const calls: string[] = [];
    await mount((w, l, a) => calls.push(`${w}/${l}/${a}`));
    const t = base();
    openGross(0);
    expect(calls).toEqual([`${t.workId}/${t.rows[0].lineId}/enter`]);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('field-weight-pad')).toBeNull();
    expect(calls).toEqual([`${t.workId}/${t.rows[0].lineId}/enter`, `${t.workId}/${t.rows[0].lineId}/leave`]);
  });
  // 大王 11-10 卡答 A: 後端の extras.byField で「誰が」を分ける。別の外場端末なら「外場が…／別の外場端末が…」
  it('別の外場端末が同じ行にいる: 札は「別端末が入力中」（内場の行はそのまま「内場が入力中」）', async () => {
    const { tabs } = await mount();
    const t = base();
    tabs({ ...t, officeBusyRowKeys: [t.rows[0].key, t.rows[1].key], byField: { written: [], busyLines: [t.rows[0].lineId!], deleted: [] } });
    expect(within(screen.getAllByTestId('field-row')[0]).getByText('別端末が入力中')).toBeTruthy();
    expect(within(screen.getAllByTestId('field-row')[1]).getByText('内場が入力中')).toBeTruthy();
  });

  it('別の外場端末が書いた格: 札は「別端末が変更」', async () => {
    const { tabs } = await mount();
    const t = base();
    tabs({ ...t, officeChangedCells: [`${t.rows[0].key}:gross`, `${t.rows[1].key}:gross`], byField: { written: [t.rows[0].readingId!], busyLines: [], deleted: [] } });
    expect(within(screen.getAllByTestId('field-row')[0]).getByText('別端末が変更')).toBeTruthy();
    expect(within(screen.getAllByTestId('field-row')[1]).getByText('内場が変更')).toBeTruthy();
  });

  it('開いている格を別の外場端末が変えた: 「別の外場端末が 150.0kg に変更」', async () => {
    const { tabs } = await mount();
    openGross(0);
    press('9');
    const t = base();
    tabs({ ...t, rows: [{ ...t.rows[0], gross: '150' }, ...t.rows.slice(1)], byField: { written: [t.rows[0].readingId!], busyLines: [], deleted: [] } });
    expect(screen.getByTestId('field-weight-pad-office').textContent).toBe('別の外場端末が 150.0kg に変更');
  });

  it('直しが続けてぶつかって止まった: 誰とかは port が読み直して付けた e.by で言う（画面の知っている作者は古い・#1494 Codex）', async () => {
    const port = createFakeFieldPort('input');
    vi.spyOn(port, 'saveRow').mockRejectedValueOnce(Object.assign(new FieldPortError('FIELD_READING_COEDIT_STOPPED', false), { by: 'field' }));
    render(<FieldPage port={port} initialLang="ja" />);
    const gross = (await screen.findByDisplayValue('120.0')) as HTMLInputElement;
    fireEvent.click(gross);
    for (const k of '13') press(k);
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(await screen.findByText('別の外場端末と同時に変更されました。もう一度入れてください')).toBeTruthy();
    expect(screen.queryByText('内場と同時に変更されました。もう一度入れてください')).toBeNull();
  });

  it('打っている行を別の外場端末が消した: 赤い帯は「別の外場端末がこの行を削除しました」', async () => {
    const { tabs } = await mount();
    openGross(0);
    press('7');
    const t = base();
    tabs({ ...t, rows: t.rows.slice(1), byField: { written: [], busyLines: [], deleted: [t.rows[0].readingId!] } });
    expect(screen.getByTestId('field-pad-row-gone').textContent).toBe('別の外場端末がこの行を削除しました');
  });
});

describe('「内場が変更」の札（裁定 278〔仮番〕・大王 11-13 卡答）: 外場がその格で「決定」するまで残す', () => {
  it('光る差分が無い読み直しでも、port が覚えている札（officeMarkedCells）は出し続ける', async () => {
    const { tabs } = await mount();
    const t = base();
    tabs({ ...t, officeChangedCells: [], officeMarkedCells: [`${t.rows[0].key}:gross`] });
    expect(within(screen.getAllByTestId('field-row')[0]).getByText('内場が変更')).toBeTruthy();
    expect(within(screen.getAllByTestId('field-row')[1]).queryByText('内場が変更')).toBeNull();
  });

  it('その行の重さで「決定」を押せば札が消え、port に外場の数で決めたと伝える（値を変えなくても）', async () => {
    const { tabs, port } = await mount();
    const ack = vi.fn(() => []);
    port.ackOfficeChanged = ack;
    const t = base();
    tabs({ ...t, officeMarkedCells: [`${t.rows[0].key}:gross`, `${t.rows[1].key}:gross`] });
    openGross(0);
    fireEvent.click(screen.getByTestId('field-weight-done'));
    expect(ack).toHaveBeenCalledWith(t.workId, t.rows[0].readingId, ['gross', 'tare', 'dust', 'deduction']);
    expect(within(screen.getAllByTestId('field-row')[0]).queryByText('内場が変更')).toBeNull();
    expect(within(screen.getAllByTestId('field-row')[1]).getByText('内場が変更')).toBeTruthy(); // 他の行は残る
  });

  it('品名の格にも札が出て、品名を選び直せば消える', async () => {
    const { tabs, port } = await mount();
    const ack = vi.fn(() => []);
    port.ackOfficeChanged = ack;
    const t = base();
    tabs({ ...t, officeMarkedCells: [`${t.rows[0].key}:product`] });
    const cell = screen.getAllByTestId('field-row')[0].querySelector('td')!;
    expect(within(cell).getByText('内場が変更')).toBeTruthy();
    fireEvent.click(cell.querySelector('button')!);
    const sheet = await screen.findByTestId('field-product-sheet');
    fireEvent.click(within(sheet).getByTestId('field-usual-all'));
    fireEvent.click(within(sheet).getAllByTestId('field-cat').find((c) => !c.hasAttribute('disabled'))!);
    fireEvent.click(within(sheet).getAllByTestId('field-pick-item')[0]);
    expect(ack).toHaveBeenCalledWith(t.workId, t.rows[0].readingId, ['product']);
    expect(within(screen.getAllByTestId('field-row')[0]).queryByText('内場が変更')).toBeNull();
  });
});
