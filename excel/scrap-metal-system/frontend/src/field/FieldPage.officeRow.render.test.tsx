// @vitest-environment jsdom
//
// 内場（PC）が作った行は外場で行ごと消さない（2.0 11-12 裁決①・isOfficeRow＝読取が `pc-` で始まる）:
// 行末の ✕ は同じ場所に灰色で在り、押すと「内場の行は PC で削除してください」と黒い通知（浮き層・裁定 111）。
// 品名の層の「この行を消す」・⋯ の「明細をクリア」も同じ判断を通る。重量・品名を直すのは今までどおり。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import { FIELD_COPY } from './fieldCopy';
import { clearTargets } from './fieldUndo';
import type { FieldRow } from './fieldModel';
import type { FieldPortEvent } from './fieldPort';
import fieldCss from './field.css?raw';

const sounds = vi.hoisted(() => ({ played: [] as string[] }));
vi.mock('./fieldSound', async (orig) => ({
  ...(await orig<typeof import('./fieldSound')>()),
  playFieldSound: (kind: string) => { sounds.played.push(kind); return 'played'; },
}));
beforeEach(() => { sounds.played = []; });
afterEach(cleanup);

const MSG = '内場の行は PC で削除してください';
const rows = () => screen.getAllByTestId('field-row');
const x = (i: number) => rows()[i].querySelector('[data-testid="field-row-x"]') as HTMLButtonElement;
const toast = () => screen.queryByTestId('field-toast');

/** 先頭から n 行を内場（PC）の行にした来場で開く */
async function start(officeRows: number) {
  const port = createFakeFieldPort('input');
  const open = port.openTabs.bind(port);
  port.openTabs = async () => (await open()).map((t) => ({ ...t, rows: t.rows.map((r, i) => (i < officeRows ? { ...r, readingId: `pc-${r.key}` } : r)) }));
  const removeRow = vi.spyOn(port, 'removeRow');
  render(<FieldPage port={port} initialLang="ja" />);
  await screen.findByDisplayValue('120.0');
  return { port, removeRow };
}

describe('内場の行の ✕（外場では消さない）', () => {
  it('🔴 ✕ は同じ場所に在って灰色の印が付き、押すと確認へ進まず「内場の行は PC で削除してください」・消さない・警告の音', async () => {
    const { removeRow } = await start(1);
    expect(rows()).toHaveLength(3);
    // 3 行とも ✕ は在る（内場の行だけ抜くと列が空く）
    expect(rows().map((_, i) => !!x(i))).toEqual([true, true, true]);
    expect(x(0).classList.contains('office')).toBe(true);
    expect(x(0).getAttribute('aria-disabled')).toBe('true');
    expect(x(0).getAttribute('aria-label')).toBe(MSG);
    expect(x(1).classList.contains('office')).toBe(false);
    expect(x(1).getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(x(0));
    expect(screen.queryByTestId('field-row-ask')).toBeNull();
    expect(toast()!.textContent).toBe(MSG);
    expect(toast()!.getAttribute('data-no-jump')).toBe('float');
    expect(sounds.played.filter((k) => k === 'warn')).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 120));
    expect(removeRow).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(3);
  });

  it('外場の行の ✕ は今までどおり確認 →「消す」で消える（対照）', async () => {
    const { removeRow } = await start(1);
    fireEvent.click(x(1));
    expect(toast()).toBeNull();
    fireEvent.click(screen.getByTestId('field-row-ask-yes'));
    await waitFor(() => expect(removeRow).toHaveBeenCalledTimes(1));
    expect(removeRow.mock.calls[0][1].productId).toBe('2');
  });

  it('🔴 品名の層の「この行を消す」も同じ: 灰色・押すと通知だけ・層は開いたまま・消さない', async () => {
    const { removeRow } = await start(1);
    fireEvent.click(rows()[0].querySelector('button')!);
    const sheet = await screen.findByTestId('field-product-sheet');
    const btn = within(sheet).getByTestId('field-pick-remove');
    expect(btn.textContent).toBe('この行を消す');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(btn);
    expect(toast()!.textContent).toBe(MSG);
    expect(within(sheet).queryByText('この行を消しますか？')).toBeNull();
    expect(screen.getByTestId('field-product-sheet')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 120));
    expect(removeRow).not.toHaveBeenCalled();
  });

  it('外場の行の品名の層では今までどおり「この行を消しますか？」へ進む（対照）', async () => {
    await start(1);
    fireEvent.click(rows()[1].querySelector('button')!);
    const sheet = await screen.findByTestId('field-product-sheet');
    const btn = within(sheet).getByTestId('field-pick-remove');
    expect(btn.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(btn);
    expect(within(sheet).getByText('この行を消しますか？')).toBeTruthy();
    expect(toast()).toBeNull();
  });

  it('🔴 ⋯「明細をクリア」は内場の行を残し、外場の行だけ消して、残した事を通知する', async () => {
    const { removeRow } = await start(1);
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-clear-items'));
    await waitFor(() => expect(removeRow).toHaveBeenCalledTimes(2));
    expect(removeRow.mock.calls.map((c) => c[1].productId)).toEqual(['2', '3']);
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.getByDisplayValue('120.0')).toBeTruthy();
    expect(toast()!.textContent).toBe(MSG);
  });

  it('🔴 全部が内場の行なら「明細をクリア」は押せない（押せて何も起きない釦にしない）', async () => {
    await start(3);
    fireEvent.click(screen.getByTestId('field-menu'));
    expect((screen.getByTestId('field-clear-items') as HTMLButtonElement).disabled).toBe(true);
  });

  it('🔴 確認「この行を消しますか」が出ている間に内場の行へ替わったら、「消す」を押しても消さない（入口でなく消す所で止める）', async () => {
    const port = createFakeFieldPort('input');
    let push: ((e: FieldPortEvent) => void) | null = null;
    const sub = port.subscribe.bind(port);
    port.subscribe = (l, o) => { push = l; return sub(l, o); };
    const removeRow = vi.spyOn(port, 'removeRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(x(1));
    expect(screen.getByTestId('field-row-ask')).toBeTruthy();
    // 内場がこの行を PC で書き直した（読取が pc- に替わる）
    const tabs = (await port.openTabs()).map((t) => ({ ...t, rows: t.rows.map((r, i) => (i === 1 ? { ...r, readingId: `pc-${r.key}` } : r)) }));
    act(() => push!({ kind: 'tabs', tabs }));
    fireEvent.click(screen.getByTestId('field-row-ask-yes'));
    expect(toast()!.textContent).toBe(MSG);
    await new Promise((r) => setTimeout(r, 120));
    expect(removeRow).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(3);
  });

  it('内場の行でも重量は今までどおり直せる（消せないだけ）', async () => {
    await start(1);
    const gross = rows()[0].querySelector('input[data-wcell]') as HTMLInputElement;
    fireEvent.pointerDown(gross);
    fireEvent.click(gross);
    expect(screen.getByTestId('field-weight-pad')).toBeTruthy();
  });
});

describe('内場の行: 純関数・文言・CSS', () => {
  const row = (key: string, readingId: string | null): FieldRow => ({ key, readingId, lineId: null, productId: '1', productName: 'x', gross: '1', tare: '0', dustRate: '0', deduction: '0' } as FieldRow);

  it('clearTargets は内場の行を除く', () => {
    const list = [row('a', 'pc-1'), row('b', 'u-2'), row('c', null)];
    expect(clearTargets(list, () => true).map((r) => r.key)).toEqual(['b', 'c']);
  });

  it('四語とも文言が在り、日本語は 2.0 の指定どおり', () => {
    expect(FIELD_COPY.ja.officeRowOnPc).toBe(MSG);
    const all = (['ja', 'zh', 'en', 'vi'] as const).map((l) => FIELD_COPY[l].officeRowOnPc);
    expect(all.every((s) => typeof s === 'string' && s.length > 5)).toBe(true);
    expect(new Set(all).size).toBe(4);
  });

  it('灰色の ✕ は寸法を変えず色だけ（CSS）', () => {
    const css = fieldCss.replace(/\s+/g, '');
    expect(css).toContain('.fm-tabletd.fm-xbutton.office{border-color:#d2d2d7;background:#f5f5f7;color:#8e8e93}');
    expect(css).toContain('.fm-sheet.fm-btn.office{color:#8e8e93}');
  });
});
