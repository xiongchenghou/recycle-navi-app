// @vitest-environment jsdom
//
// v2 車の段（裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq）：5 つの固定格 車番｜車両詳細｜お客様｜大秤｜＋ゴミ。
// 格は状態で出たり消えたりしない（裁定 111）—— 差し戻しの帯は大秤の格に入り、客の格は残る。
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort } from './fakeFieldPort';
import type { FakeScenario } from './fakeFieldPort';

const mem = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
});
afterEach(() => { cleanup(); mem.clear(); });

const cells = () => [...document.querySelectorAll('.fm-veh > [data-vcell]')].map((c) => c.getAttribute('data-vcell'));

async function open(scenario: FakeScenario | 'empty') {
  const port = createFakeFieldPort(scenario === 'empty' ? 'input' : scenario);
  // 'empty' ＝見本の来場を全部消した端末（来場 0・空の新規札だけ）
  if (scenario === 'empty') for (const t of await port.openTabs()) await port.discard(t);
  render(<FieldPage port={port} initialLang="ja" />);
  await screen.findAllByTestId(scenario === 'empty' ? 'field-blank-vehicle' : 'field-tab');
}

describe('v2 車の段の 5 格', () => {
  it('🔴 どの状態でも 5 格が同じ順で在る（大秤が無い店でも格は空けて残す）', async () => {
    await open('input');
    expect(cells()).toEqual(['no', 'plate', 'cust', 'scale', 'gomi']);
    // 母数: この見本は大秤の開関が OFF —— 札は無いが格は在る
    expect(screen.queryByTestId('field-truck-card')).toBeNull();
    expect(document.querySelector('[data-vcell="scale"]')).toBeTruthy();
  });

  it('🔴 空の新規札は「車番を入れる」と書く（0 は本物の車番なので 0000 を見せない・249）', async () => {
    await open('empty');
    const b = screen.getByTestId('field-blank-vehicle');
    expect(b.textContent).toBe('車番を入れる');
    expect(document.querySelector('.fm-veh')!.textContent).not.toContain('0000');
    expect(cells()).toEqual(['no', 'plate', 'cust', 'scale', 'gomi']);
  });

  it('🔴 差し戻しの間: 帯は大秤の格に入り、客の格は消えない', async () => {
    await open('back');
    expect(cells()).toEqual(['no', 'plate', 'cust', 'scale', 'gomi']);
    const scale = document.querySelector('[data-vcell="scale"]')!;
    expect(scale.querySelector('.fm-alert')!.textContent).toContain('内場から戻ってきました');
    expect(screen.getByTestId('field-customer')).toBeTruthy();
  });

  it('見出しに絵を付けない（字だけ 18px・D v2）', async () => {
    await open('input');
    expect(document.querySelectorAll('.fm-veh .fm-lab svg')).toHaveLength(0);
  });

  it('🔴 通信が切れたら赤い帯に「⚠ オフライン」＋説明（帯は車の段の上に浮く）', async () => {
    await open('off');
    const band = document.querySelector('.fm-offband')!;
    expect(band.querySelector('b')!.textContent).toBe('⚠ オフライン');
    expect(screen.getByTestId('field-status-line').textContent).toContain('通信が切れています');
  });
});

describe('車番の ✕ を出す時（A #1663 の残り意見）', () => {
  it('🔴 車番のある来場で押せる時だけ ✕ が在る', async () => {
    await open('input');
    expect(screen.queryByTestId('field-vehicle-clear')).toBeTruthy();
  });

  it('🔴 空の新規札（車番なし）には ✕ を出さない', async () => {
    await open('empty');
    expect(screen.queryByTestId('field-vehicle-clear')).toBeNull();
  });

  it('🔴 通信が切れている間（押せない）は ✕ を出さない', async () => {
    await open('off');
    expect(screen.queryByTestId('field-vehicle-clear')).toBeNull();
  });

  it('🔴 車番をあとにした来場（車番が空・黄の札）にも ✕ を出さない（消す車番が無い・A #1666 の残り意見）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" initialSheet="numpad" />);
    fireEvent.click(await screen.findByTestId('field-plate-later'));
    fireEvent.click(await screen.findByTestId('field-plate-skip'));
    await screen.findByTestId('field-plate-not-yet');
    expect(screen.queryByTestId('field-vehicle-clear')).toBeNull();
    // 母数: 車番のある他の札へ移れば ✕ は出る
    fireEvent.click(screen.getAllByTestId('field-tab')[0]);
    await screen.findByTestId('field-vehicle-clear');
  });
});
