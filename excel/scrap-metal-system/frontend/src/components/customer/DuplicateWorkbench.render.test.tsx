// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { DuplicateExecuteResult, DuplicateGroup, DuplicateMember, DuplicatePlan } from '../../api/duplicateCustomers';

const api = { plan: vi.fn(), execute: vi.fn() };
vi.mock('../../api/duplicateCustomers', () => ({
  duplicateCustomerApi: {
    plan: (...a: unknown[]) => api.plan(...a),
    execute: (...a: unknown[]) => api.execute(...a),
  },
}));

import DuplicateWorkbench from './DuplicateWorkbench';

function member(id: number, over: Partial<DuplicateMember> = {}): DuplicateMember {
  return {
    id, name: `客${id}`, nameKana: null, plateNo: '1234', plateRegion: null, plateClass: null, plateKana: null,
    phone: null, address: null, invoiceRegistration: null, customerKind: 'INDIVIDUAL', birthDate: null,
    liveSlips: 2, lastTransactionDate: '2026-10-01', idDocuments: 0, contacts: 0, createdAt: null,
    defaultPaymentMethod: 'CASH', closingDay: null, paymentDay: null, prepaidBalance: 0, openPayables: 0, ...over,
  };
}
function group(key: string, a: number, b: number, over: Partial<DuplicateGroup> = {}, ma: Partial<DuplicateMember> = {}, mb: Partial<DuplicateMember> = {}): DuplicateGroup {
  return {
    groupKey: key, kind: 'SAME_INVOICE', confidence: 'HIGH', reason: 'ZZZ-RAW-SERVER-TEXT', defaultTargetId: a,
    members: [member(a, ma), member(b, mb)], documentsStayingBehind: 0, ...over,
  };
}
function plan(groups: DuplicateGroup[]): DuplicatePlan {
  return { groups, readOnly: [{ kind: 'PLATE_SURNAME', reason: '家族かも', members: [member(90), member(91)] }], scannedCustomers: 1234 };
}

beforeEach(() => { api.plan.mockReset(); api.execute.mockReset(); });
afterEach(() => cleanup());

async function renderLoaded(p: DuplicatePlan, props: React.ComponentProps<typeof DuplicateWorkbench> = {}) {
  api.plan.mockResolvedValue({ data: p });
  render(<DuplicateWorkbench {...props} />);
  await waitFor(() => expect(screen.getByTestId('dup-workbench')).toBeTruthy());
}

describe('DuplicateWorkbench', () => {
  it('読み込み中→一覧。確度：高の枠は押せて、要確認の枠は灰色（押せない）', async () => {
    api.plan.mockReturnValue(new Promise(() => {}));
    render(<DuplicateWorkbench />);
    expect(screen.getByTestId('dup-loading')).toBeTruthy();
    cleanup();
    await renderLoaded(plan([group('h', 1, 2), group('m', 3, 4, { confidence: 'MANUAL' })]));
    const rows = screen.getAllByTestId('dup-row');
    expect(rows).toHaveLength(2);
    expect((within(rows[0]).getByRole('checkbox') as HTMLInputElement).disabled).toBe(false);
    expect((within(rows[1]).getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
  });

  it('「確度の高い組をすべて選ぶ」は要確認を含めない。要確認は詳細の「この組を選ぶ」から選べる', async () => {
    await renderLoaded(plan([group('h', 1, 2), group('m', 3, 4, { confidence: 'MANUAL' })]));
    fireEvent.click(screen.getByText(/所有把握高|確度の高い組をすべて|Select all high/));
    expect(screen.getByTestId('dup-selected-count').textContent).toMatch(/1/);
    fireEvent.click(screen.getAllByTestId('dup-row')[1]);
    fireEvent.click(screen.getByTestId('dup-pick-group'));
    expect(screen.getByTestId('dup-selected-count').textContent).toMatch(/2/);
  });

  it('両方に値があって違う項目だけ「こちらを使う」が出る。勾選は承認に picks として載る', async () => {
    api.execute.mockResolvedValue({ data: { batchId: 1, backupSuffix: 'x', requested: 1, merged: 1, skipped: 0, failed: 0, results: [] } as DuplicateExecuteResult });
    await renderLoaded(plan([group('g', 1, 2, {}, { phone: '090' }, { phone: '080', address: '東京' })]));
    expect(screen.getByTestId('dup-row-phone').getAttribute('data-kind')).toBe('conflict');
    expect(screen.getByTestId('dup-row-address').getAttribute('data-kind')).toBe('fill');
    expect(screen.queryByTestId('dup-use-address-2')).toBeNull();
    fireEvent.click(screen.getByTestId('dup-pick-group'));
    fireEvent.click(screen.getByTestId('dup-use-phone-2'));
    fireEvent.click(screen.getByTestId('dup-open-confirm'));
    expect(screen.getByTestId('dup-confirm')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByTestId('dup-confirm-run')); });
    expect(api.execute).toHaveBeenCalledWith([{ groupKey: 'g', targetId: 1, picks: { phone: 2 } }]);
  });

  it('「こちらを残す」で残す档案を換えると、勾選した「使う」は消える', async () => {
    await renderLoaded(plan([group('g', 1, 2, {}, { phone: '090' }, { phone: '080' })]));
    fireEvent.click(screen.getByTestId('dup-pick-group'));
    fireEvent.click(screen.getByTestId('dup-use-phone-2'));
    expect((screen.getByTestId('dup-use-phone-2') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getAllByRole('button').find((b) => /改留这一份|こちらを残す|Keep this one/.test(b.textContent ?? ''))!);
    expect((screen.getByTestId('dup-use-phone-1') as HTMLInputElement).checked).toBe(false);
  });

  it('結果は 要確認・失敗・見送り を上に出し、見送り/失敗には「もう一度確認する」、成功には出さない', async () => {
    const res: DuplicateExecuteResult = {
      batchId: 1, backupSuffix: '20261010', requested: 4, merged: 1, skipped: 1, failed: 1,
      results: [
        { groupKey: 'a', kind: 'SAME_INVOICE', targetId: 1, sourceIds: [2], merged: true, note: 'ok', outcome: 'MERGED', readback: { name: '客1', activeMembers: 1, slipsAfter: 4, slipsExpected: 4, sourcesNotMerged: [], documentsOnTarget: 0, documentsLeftOnSources: 0, formerIdentities: 1, ok: true } },
        { groupKey: 'b', kind: 'SAME_INVOICE', targetId: 3, sourceIds: [4], merged: false, note: 'drift', outcome: 'SKIPPED', readback: null },
        { groupKey: 'c', kind: 'SAME_INVOICE', targetId: 5, sourceIds: [6], merged: false, note: 'boom', outcome: 'FAILED', readback: null },
        { groupKey: 'd', kind: 'SAME_INVOICE', targetId: 7, sourceIds: [8], merged: true, note: 'dev', outcome: 'NEEDS_REVIEW', readback: { name: 'm', activeMembers: 1, slipsAfter: 3, slipsExpected: 4, sourcesNotMerged: [], documentsOnTarget: 0, documentsLeftOnSources: 0, formerIdentities: 1, ok: false } },
      ],
    };
    api.execute.mockResolvedValue({ data: res });
    const onOpenCustomer = vi.fn();
    await renderLoaded(plan([group('a', 1, 2), group('b', 3, 4), group('c', 5, 6), group('d', 7, 8)]), { onOpenCustomer });
    fireEvent.click(screen.getByText(/所有把握高|確度の高い組をすべて|Select all high/));
    fireEvent.click(screen.getByTestId('dup-open-confirm'));
    await act(async () => { fireEvent.click(screen.getByTestId('dup-confirm-run')); });
    const table = screen.getByTestId('dup-result-table');
    const order = Array.from(table.querySelectorAll('tbody tr')).map((r) => r.getAttribute('data-outcome'));
    expect(order).toEqual(['NEEDS_REVIEW', 'FAILED', 'SKIPPED', 'MERGED']);
    const recheck = /重新确认|もう一度確認する|Check again/;
    const rowOf = (o: string) => table.querySelector(`tr[data-outcome="${o}"]`) as HTMLElement;
    expect(within(rowOf('SKIPPED')).queryAllByRole('button').some((b) => recheck.test(b.textContent ?? ''))).toBe(true);
    expect(within(rowOf('FAILED')).queryAllByRole('button').some((b) => recheck.test(b.textContent ?? ''))).toBe(true);
    expect(within(rowOf('MERGED')).queryAllByRole('button')).toHaveLength(0);
    // 要確認の行には「この顧客を開く」だけ（もう一度確認するは出さない）。失敗の行はサーバーの生文言（boom）を見せず、人が読む文にする
    expect(within(rowOf('NEEDS_REVIEW')).queryAllByRole('button').some((b) => recheck.test(b.textContent ?? ''))).toBe(false);
    fireEvent.click(within(rowOf('NEEDS_REVIEW')).getByTestId('dup-open-customer'));
    expect(onOpenCustomer).toHaveBeenCalledWith(7);
    expect(rowOf('FAILED').textContent).not.toContain('boom');
    expect(rowOf('MERGED').textContent).not.toContain('合併した');
    // 名前は 予定 → 実際（食い違いだけ赤で両方出す）
    expect(within(rowOf('NEEDS_REVIEW')).getByTestId('dup-result-name').textContent).toContain('→');
    expect(within(rowOf('MERGED')).getByTestId('dup-result-name').textContent).not.toContain('→');
  });

  it('実行が通信エラーで終わったら「結果不明」を出し、確認框に留まる（盲目に再実行させない文言）', async () => {
    api.execute.mockRejectedValue(new Error('Network Error'));
    await renderLoaded(plan([group('h', 1, 2)]));
    fireEvent.click(screen.getByText(/所有把握高|確度の高い組をすべて|Select all high/));
    fireEvent.click(screen.getByTestId('dup-open-confirm'));
    await act(async () => { fireEvent.click(screen.getByTestId('dup-confirm-run')); });
    expect(screen.getByTestId('dup-confirm').textContent).toMatch(/没能确认统合结果|統合の結果を確認できませんでした|could not be confirmed/);
    expect(screen.queryByTestId('dup-result')).toBeNull();
    // 結果不明のあとは実行ボタンが無く、読み直しだけ（盲目に再実行させない）
    expect(screen.queryByTestId('dup-confirm-run')).toBeNull();
    api.plan.mockClear();
    await act(async () => { fireEvent.click(screen.getByTestId('dup-confirm-reload')); });
    expect(api.plan).toHaveBeenCalledTimes(1);
    expect(api.execute).toHaveBeenCalledTimes(1);
  });

  it('読み込み失敗は再読み込みを出し、重複なしは空の案内を出す', async () => {
    api.plan.mockRejectedValue(new Error('x'));
    render(<DuplicateWorkbench />);
    await waitFor(() => expect(screen.getByTestId('dup-error')).toBeTruthy());
    cleanup();
    api.plan.mockResolvedValue({ data: { groups: [], readOnly: [], scannedCustomers: 10 } });
    render(<DuplicateWorkbench />);
    await waitFor(() => expect(screen.getByTestId('dup-empty')).toBeTruthy());
  });

  it('一覧: 統合元に残る証明書は独立した小さい札で出し（説明文に埋めない）、理由は画面の言語で組み立てる（サーバーの生文言は出さない）', async () => {
    await renderLoaded(plan([group('docs', 1, 2, { documentsStayingBehind: 2 }), group('none', 3, 4)]));
    const rows = screen.getAllByTestId('dup-row');
    expect(within(rows[0]).getByTestId('dup-docs-tag').textContent).toMatch(/2/);
    expect(within(rows[1]).queryByTestId('dup-docs-tag')).toBeNull();
    expect(screen.getByTestId('dup-workbench').textContent).not.toContain('ZZZ-RAW-SERVER-TEXT');
  });

  it('確認框の初期フォーカスは「キャンセル」（赤い統合ボタンではない）', async () => {
    await renderLoaded(plan([group('h', 1, 2)]));
    fireEvent.click(screen.getByText(/所有把握高|確度の高い組をすべて|Select all high/));
    fireEvent.click(screen.getByTestId('dup-open-confirm'));
    const active = document.activeElement as HTMLElement;
    expect(active.tagName).toBe('BUTTON');
    expect((active.textContent ?? '').trim()).toMatch(/^(取消|キャンセル|Cancel)$/);
    expect(active).not.toBe(screen.getByTestId('dup-confirm-run'));
  });
});
