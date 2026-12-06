// @vitest-environment jsdom
//
// 外場で PC の便利機能（大王 11-01 問答卡・D 草稿 AMLUzjtuwgaHBu9hg1eVwr ①②⑦）の描画テスト（偽ポート）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import FieldPage from './FieldPage';
import { stripCarCount } from './fieldStrip.testHelper';
import { createFakeFieldPort } from './fakeFieldPort';

const mem = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
});
afterEach(() => { cleanup(); mem.clear(); });

describe('⑦ ⋯「同じ車でもう 1 枚」', () => {
  it('🔴 車番・車両詳細をそのまま空の来場を作り、そのタブへ移って「2 枚目」と出す', async () => {
    const port = createFakeFieldPort('input');
    const create = vi.spyOn(port, 'createWork');
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    const before = await screen.findAllByTestId('field-tab');
    const beforeCount = stripCarCount();
    const first = before.find((t) => t.classList.contains('on'))!;
    expect(first.textContent).toContain('1234');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-same-car-again'));
    await waitFor(() => expect(amend).toHaveBeenCalled());
    expect(create).toHaveBeenCalledWith('1234');
    expect(amend.mock.calls[0][1]).toEqual({ region: '姫路', plateClass: '400', kana: 'あ' });
    await waitFor(() => expect(stripCarCount()).toBe(beforeCount + 1));
    const onTab = () => screen.getAllByTestId('field-tab').find((t) => t.classList.contains('on'))!;
    await waitFor(() => expect(onTab().querySelector('[data-testid="field-tab-nth"]')?.textContent).toBe('2 枚目'));
    const on = onTab();
    expect(on).not.toBe(first);
    expect(first.querySelector('[data-testid="field-tab-nth"]')).toBeNull();
    expect(on.textContent).toContain('1234');
    // 新しい来場の明細は空
    expect(screen.queryAllByTestId('field-row')).toHaveLength(0);
  });

  it('車両詳細が空の車は車番だけ写す（空の車牌を書きに行かない）', async () => {
    const port = createFakeFieldPort('input');
    const open = port.openTabs.bind(port);
    port.openTabs = async () => (await open()).map((t, i) => (i === 0 ? { ...t, plate: { region: '', plateClass: '', kana: '' } } : t));
    const create = vi.spyOn(port, 'createWork');
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findAllByTestId('field-tab');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-same-car-again'));
    await waitFor(() => expect(create).toHaveBeenCalledWith('1234'));
    await new Promise((r) => setTimeout(r, 150));
    expect(amend).not.toHaveBeenCalled();
  });
});

describe('② 車両詳細の ×・車牌の面板の「クリア」', () => {
  it('🔴 × で地名・分類番号・かなを一度に空にして書く（確認なし）', async () => {
    const port = createFakeFieldPort('input');
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    fireEvent.click(await screen.findByTestId('field-plate-clear'));
    await waitFor(() => expect(amend).toHaveBeenCalled());
    expect(amend.mock.calls[0][1]).toEqual({ region: '', plateClass: '', kana: '' });
    await waitFor(() => expect(screen.queryByTestId('field-plate-clear')).toBeNull());
    // 「元に戻す」で前の車両詳細を書き直す（消した後の版のタブで書く）
    expect(screen.getByTestId('field-undo').textContent).toContain('姫路');
    fireEvent.click(screen.getByTestId('field-undo-btn'));
    await waitFor(() => expect(amend).toHaveBeenCalledTimes(2));
    expect(amend.mock.calls[1][0].plate).toEqual({ region: '', plateClass: '', kana: '' });
    expect(amend.mock.calls[1][1]).toEqual({ region: '姫路', plateClass: '400', kana: 'あ' });
    await screen.findByTestId('field-plate-clear');
  });

  it('車両詳細が空なら × は出さない', async () => {
    const port = createFakeFieldPort('input');
    const open = port.openTabs.bind(port);
    port.openTabs = async () => (await open()).map((t, i) => (i === 0 ? { ...t, plate: { region: '', plateClass: '', kana: '' } } : t));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findAllByTestId('field-tab');
    expect(screen.queryByTestId('field-plate-clear')).toBeNull();
  });

  it('🔴 面板の「クリア」は三つとも空にし、決定で空の車牌を書く', async () => {
    const port = createFakeFieldPort('input');
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    fireEvent.click(await screen.findByTestId('field-plate-btn'));
    const clear = await screen.findByTestId('field-plate-sheet-clear');
    expect((clear as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(clear);
    expect((clear as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText('決定'));
    await waitFor(() => expect(amend).toHaveBeenCalled());
    expect(amend.mock.calls[0][1]).toEqual({ region: '', plateClass: '', kana: '' });
  });
});

describe('① 車番の ×', () => {
  it('🔴 × で車番の鍵盤を開き「前は 1234」・キャンセルなら何も書かない', async () => {
    const port = createFakeFieldPort('input');
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    fireEvent.click(await screen.findByTestId('field-vehicle-clear'));
    expect(screen.getByTestId('field-numpad-was').textContent).toContain('1234');
    expect(screen.getByTestId('field-numpad-value').textContent?.trim()).toBe('');
    fireEvent.click(screen.getByText('キャンセル'));
    expect(screen.queryByTestId('field-numpad')).toBeNull();
    expect(amend).not.toHaveBeenCalled();
  });

  it('🔴 「前は N」は数字の枠の中：鍵盤の場所は新しい車と同じ（グリッドの子が 3 つだと鍵盤が下へ落ち、0 の段が決定の帯に隠れる）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    fireEvent.click(await screen.findByTestId('field-vehicle-clear'));
    const grid = screen.getByTestId('field-numpad').querySelector('.fm-vn')!;
    expect(Array.from(grid.children).map((c) => c.className)).toEqual(['big', 'fm-vkeys']);
    expect(screen.getByTestId('field-numpad-was').parentElement?.className).toBe('big');
  });

  it.each([
    ['ja', '車番を入れてください', '車番を入れてください（わからない時は『あとで』）'],
    ['zh', '请输入车号', '请输入车号（不知道时按「稍后再填」）'],
    ['en', 'Enter the vehicle No.', 'Enter the vehicle No. (not sure? tap "Later")'],
    ['vi', 'Hãy nhập số xe', 'Hãy nhập số xe (không biết thì bấm « Nhập số xe sau »)'],
  ] as const)('🔴 直す鍵盤には「あとで」の釦が無いので案内もしない・新しい車の鍵盤は今までどおり（%s）', async (lang, amend, fresh) => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang={lang} />);
    fireEvent.click(await screen.findByTestId('field-vehicle-clear'));
    expect(screen.queryByTestId('field-plate-later')).toBeNull();
    expect(screen.getByTestId('field-numpad').querySelector('.big > span')?.textContent).toBe(amend);
    cleanup();
    render(<FieldPage port={createFakeFieldPort('input')} initialLang={lang} initialSheet="numpad" />);
    await screen.findByTestId('field-plate-later');
    expect(screen.getByTestId('field-numpad').querySelector('.big > span')?.textContent).toBe(fresh);
  });

  it('🔴 新しい車番を決めたら車両詳細はそのまま車番だけ直し、「元に戻す」で前の車番へ', async () => {
    const port = createFakeFieldPort('input');
    port.plateCandidates = undefined;
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    fireEvent.click(await screen.findByTestId('field-vehicle-clear'));
    for (const k of ['5', '8']) fireEvent.click(screen.getByLabelText(k));
    fireEvent.click(screen.getByText('決定'));
    await waitFor(() => expect(amend).toHaveBeenCalledTimes(1));
    expect(amend.mock.calls[0][1]).toEqual({ region: '姫路', plateClass: '400', kana: 'あ' });
    expect(amend.mock.calls[0][2]).toBe('58');
    await waitFor(() => expect(screen.getByTestId('field-undo').textContent).toContain('1234'));
    fireEvent.click(screen.getByTestId('field-undo-btn'));
    await waitFor(() => expect(amend).toHaveBeenCalledTimes(2));
    expect(amend.mock.calls[1][0].vehicleNo).toBe('58');
    expect(amend.mock.calls[1][1]).toEqual({ region: '姫路', plateClass: '400', kana: 'あ' }); // 車番だけの修正なら車両詳細は今のまま
    expect(amend.mock.calls[1][2]).toBe('1234');
  });

  it('🔴 車番だけ直した後で車両詳細を直しても、「元に戻す」は車番だけ戻し後から直した車両詳細を消さない（#1333 U2）', async () => {
    const port = createFakeFieldPort('input');
    port.plateCandidates = undefined;
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    fireEvent.click(await screen.findByTestId('field-vehicle-clear'));
    for (const k of ['5', '8']) fireEvent.click(screen.getByLabelText(k));
    fireEvent.click(screen.getByText('決定'));
    await waitFor(() => expect(screen.getByTestId('field-undo').textContent).toContain('1234'));
    // 面板から車両詳細を直す（この経路は「元に戻す」を出し直さないので、車番の条が残る）
    fireEvent.click(screen.getByTestId('field-plate-btn'));
    fireEvent.click(await screen.findByTestId('field-plate-sheet-clear'));
    fireEvent.click(screen.getByText('決定'));
    await waitFor(() => expect(amend).toHaveBeenCalledTimes(2));
    expect(amend.mock.calls[1][1]).toEqual({ region: '', plateClass: '', kana: '' });
    await waitFor(() => expect(screen.queryByTestId('field-plate-clear')).toBeNull());
    fireEvent.click(screen.getByTestId('field-undo-btn'));
    await waitFor(() => expect(amend).toHaveBeenCalledTimes(3));
    expect(amend.mock.calls[2][1]).toEqual({ region: '', plateClass: '', kana: '' });
    expect(amend.mock.calls[2][2]).toBe('1234');
  });

  it('🔴 「元に戻す」が出た直後（描画の後始末より先）に押しても、直した後の来場から戻す（#1266 間歇赤・A 11-02）', async () => {
    const port = createFakeFieldPort('input');
    port.plateCandidates = undefined;
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    fireEvent.click(await screen.findByTestId('field-vehicle-clear'));
    for (const k of ['5', '8']) fireEvent.click(screen.getByLabelText(k));
    // 条が DOM に入ったその場（マイクロタスク）で押す＝人の手が一番早いときと同じ。waitFor の間合いに頼らない
    const clicked = new Promise<void>((resolve) => {
      const mo = new MutationObserver(() => {
        const btn = document.querySelector('[data-testid="field-undo-btn"]');
        if (!btn) return;
        mo.disconnect();
        (btn as HTMLButtonElement).click();
        resolve();
      });
      mo.observe(document.body, { childList: true, subtree: true });
    });
    fireEvent.click(screen.getByText('決定'));
    await clicked;
    await waitFor(() => expect(amend).toHaveBeenCalledTimes(2));
    expect(amend.mock.calls[1][0].vehicleNo).toBe('58');
    expect(amend.mock.calls[1][2]).toBe('1234');
  });

  it('同じ番号を決めたら書かない', async () => {
    const port = createFakeFieldPort('input');
    port.plateCandidates = undefined;
    const amend = vi.spyOn(port, 'amendPlate');
    render(<FieldPage port={port} initialLang="ja" />);
    fireEvent.click(await screen.findByTestId('field-vehicle-clear'));
    for (const k of ['1', '2', '3', '4']) fireEvent.click(screen.getByLabelText(k)); // 4 桁目で決まる（手袋版）
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.queryByTestId('field-numpad')).toBeNull();
    expect(amend).not.toHaveBeenCalled();
  });
});

describe('印刷で終わった来場の車番（総司令 11-01 条件 3）', () => {
  it('🔴 後端が WORK_NOT_EDITABLE で断ったら「印刷済みのため変更できません」と言う（コードを見せない）', async () => {
    const port = createFakeFieldPort('input');
    port.amendPlate = async () => { throw Object.assign(new Error('FIELD_WORK_NOT_EDITABLE'), { code: 'FIELD_WORK_NOT_EDITABLE' }); };
    render(<FieldPage port={port} initialLang="ja" />);
    fireEvent.click(await screen.findByTestId('field-plate-clear'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('印刷済みのため変更できません。内場へお伝えください');
  });
});
