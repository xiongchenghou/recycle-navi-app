// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { usePendingWeighStore } from '../../stores/usePendingWeighStore';
import { emptySlipFormItem } from '../../types';
import type { SlipDraft, SlipFormItem, SlipTabState } from '../../types';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock('../../api/slipDrafts', () => ({ slipDraftApi: { pending: vi.fn(async () => ({ data: [] })) } }));

import SecondWeighWaitButton from './SecondWeighWaitButton';
import PendingPlateNotice from './PendingPlateNotice';
import PendingWeighChip from '../PendingWeighChip';
import DraftMovedOverlay from './DraftMovedOverlay';

/**
 * 「⏸ 第2回待ち」の画面部品（V179・D 草稿 v1）。
 * 釦の押せる条件と回数／知らせ: 1 件は Enter で続ける・2 件以上は選ばせる・違う客と入力中を一行で言う／
 * 待合算の札: 0 件でも同じ枠を取る（裁定 111・出入りで隣を動かさない）。
 */

function items(...rows: Partial<SlipFormItem>[]): SlipFormItem[] {
  const base = Array.from({ length: 7 }, () => emptySlipFormItem());
  rows.forEach((r, i) => { base[i] = { ...base[i], ...r }; });
  return base;
}
const tab = (patch: Partial<SlipTabState> = {}) => ({ id: 't1', plateNo: '1234', items: items(), savedSlipId: null, ...patch } as SlipTabState);
const row = (patch: Partial<SlipDraft>) => ({
  id: 1, plateNo: '1234', itemCount: 2, totalAmount: 40470, version: 0, pendingRound: 2,
  pendingAt: '2026-10-24T10:32:00', pendingByName: '田中', ...patch,
} as unknown as SlipDraft);

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); usePendingWeighStore.setState({ rows: [], loaded: true }); });
afterEach(cleanup);

describe('「⏸ 第N回待ち」釦', () => {
  const btn = () => screen.getByTestId('btn-second-weigh') as HTMLButtonElement;
  it('品名と金額のある行が無ければ灰色で、理由を言う', () => {
    render(<SecondWeighWaitButton tab={tab({ items: items({ productName: '鉄', grossWeight: '120' }) })} />);
    expect(btn().disabled).toBe(true);
    expect(btn().title).toContain('品名と金額');
    expect(btn().textContent).toBe('⏸ 第2回待ち');
  });
  it('2 回目を量った伝票は「第3回待ち」', () => {
    render(<SecondWeighWaitButton tab={tab({ weighRound: 2, items: items({ productName: '鉄', amount: '4200', weighRound: 1 }, { productName: '銅', amount: '900' }) })} />);
    expect(btn().disabled).toBe(false);
    expect(btn().textContent).toBe('⏸ 第3回待ち');
  });
  it('🔴 2 回目に何も量っていなければ「第2回待ち」のまま（押し直しで番号を飛ばさない・大王 2026-12-05）', () => {
    render(<SecondWeighWaitButton tab={tab({ weighRound: 2, items: items({ productName: '鉄', amount: '4200', weighRound: 1 }, { productName: '銅' }) })} />);
    expect(btn().disabled).toBe(false);
    expect(btn().textContent).toBe('⏸ 第2回待ち');
  });
  it('車号が無くても押せるが、自動では知らせられないと言う', () => {
    render(<SecondWeighWaitButton tab={tab({ plateNo: '', items: items({ productName: '鉄', amount: '4200' }) })} />);
    expect(btn().disabled).toBe(false);
    expect(btn().title).toContain('車号が無いと');
  });
});

describe('車号の知らせ', () => {
  it('1 件は「続けて入れる（Enter）」で続け、押すと続ける', () => {
    const onContinue = vi.fn();
    render(<PendingPlateNotice matches={[row({})]} busy={false} onContinue={onContinue} onSeparate={vi.fn()} />);
    expect(screen.getByTestId('pending-plate-notice').textContent).toContain('1 回目');
    fireEvent.click(screen.getByTestId('pending-plate-continue'));
    expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
  });
  it('2 件以上は一つずつ選ばせ、まとめて続ける釦は出さない', () => {
    render(<PendingPlateNotice matches={[row({ id: 1 }), row({ id: 2 })]} busy={false} onContinue={vi.fn()} onSeparate={vi.fn()} />);
    expect(screen.queryByTestId('pending-plate-continue')).toBeNull();
    expect(screen.getAllByText('これに続けて入れる')).toHaveLength(2);
  });
  it('違うお客様・別の人が入力中なら一行添える', () => {
    render(<PendingPlateNotice matches={[row({ customerName: '鈴木', resumedAt: '2026-10-24T11:00:00', resumedByName: '佐藤' })]}
      customerName="田中商店" busy={false} onContinue={vi.fn()} onSeparate={vi.fn()} />);
    const text = screen.getByTestId('pending-plate-notice').textContent ?? '';
    expect(text).toContain('選んだお客様と違います：鈴木');
    expect(text).toContain('佐藤 が入力中です');
  });
  it('3 回目以降の待ちは「1〜2 回目があります」', () => {
    render(<PendingPlateNotice matches={[row({ pendingRound: 3 })]} busy={false} onContinue={vi.fn()} onSeparate={vi.fn()} />);
    expect(screen.getByTestId('pending-plate-notice').textContent).toContain('1〜2 回目');
  });
});

describe('「⏸ 待合算 N」の札', () => {
  it('🔴 0 件でも消さずに灰色で出す・同じ寸法（大王 2026-12-05「关了以后去哪里找」・裁定 111）', () => {
    render(<PendingWeighChip />);
    const chip = screen.getByTestId('pending-weigh-chip');
    expect(chip.style.visibility).not.toBe('hidden');
    expect(chip.getAttribute('aria-hidden')).toBeNull();
    expect(chip.textContent).toBe('⏸ 待合算 0');
    expect(chip.className).toContain('w-[13.5rem]');
    expect(chip.className).toContain('text-content-tertiary');
  });
  it('待ちがあれば件数を出す（続けて入れている物は数えない）', () => {
    usePendingWeighStore.setState({ rows: [row({ id: 1, pendingAt: '2099-01-01T09:00:00' }), row({ id: 2, resumedAt: '2099-01-01T10:00:00' })] });
    render(<PendingWeighChip />);
    const chip = screen.getByTestId('pending-weigh-chip');
    expect(chip.textContent).toBe('⏸ 待合算 1');
    expect(chip.className).toContain('border-amber-500');
  });
  it('一覧に客名と来た回数（待っている間は待ちの回 − 1・続けている最中は待ちの回）', () => {
    usePendingWeighStore.setState({ rows: [
      row({ id: 1, customerName: '佐藤', pendingRound: 4, pendingAt: '2099-01-01T09:00:00' }),
      row({ id: 2, customerName: null, pendingRound: 2, resumedAt: '2099-01-01T10:00:00' }),
    ] });
    render(<PendingWeighChip />);
    fireEvent.click(screen.getByTestId('pending-weigh-chip'));
    const rows = screen.getAllByTestId('pending-weigh-row');
    expect(rows[0].textContent).toContain('佐藤');
    expect(screen.getAllByTestId('pending-weigh-visits').map(c => c.textContent)).toEqual(['3 回', '2 回']);
    expect(rows[1].textContent).toContain('（未入力）');
  });
});

describe('読み取り専用の被せ物（総司令 10-24 ②）', () => {
  it('別の PC で伝票になったら、誰が・いつ・何番を言い、「このタブを閉じる」で出られる', () => {
    const onClose = vi.fn();
    render(<DraftMovedOverlay mark={{ finalized: { byName: '塚田', at: '2026-10-24T11:05:00', slipNo: 100321 } }} onClose={onClose} />);
    const text = screen.getByTestId('draft-moved-overlay').textContent ?? '';
    expect(text).toContain('No.100321');
    expect(text).toContain('塚田 が 10/24 11:05 に伝票にしました');
    fireEvent.click(screen.getByRole('button'));
    expect(onClose).toHaveBeenCalled();
  });
  it('別の PC が続けて入れているときは、その人の名前', () => {
    render(<DraftMovedOverlay mark={{ holderName: '佐藤' }} onClose={vi.fn()} />);
    expect(screen.getByTestId('draft-moved-overlay').textContent).toContain('佐藤');
  });
});
