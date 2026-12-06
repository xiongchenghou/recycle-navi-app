// @vitest-environment jsdom
//
// 「使われていない身分証の写し」（第 2 便 2-B → 大王 2026-10-30 D 草稿 v1 → 2026-11-01 登録を外し、オーナーだけに出す）。
// **拾い直す場所**が無いと、受け付けた写しが誰の目にも触れないまま溜まり続ける。
// 並ぶのは後端 `/triage` が「人の手が要る」と振り分けた物だけで、行ごとに理由とすることを出す。
//
// ⚠️ 既定ロケールは中文なので、日本語で断言する前に切り替える。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';

const api = {
  triage: vi.fn(),
  remove: vi.fn(),
  removeAll: vi.fn(),
};

vi.mock('../../api/idDocuments', () => ({
  idDocumentIntakeApi: {
    triage: (...a: unknown[]) => api.triage(...a),
    remove: (...a: unknown[]) => api.remove(...a),
    removeAll: (...a: unknown[]) => api.removeAll(...a),
  },
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(),
  }),
}));

import IdDocumentIntakePanel from './IdDocumentIntakePanel';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';

const DAY = 86_400_000;

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  // 枠はオーナーにだけ出す（大王 11-01）。従業員の形は下の describe で別に見る
  useAuthStore.setState({ role: 'ADMIN' });
  for (const fn of Object.values(api)) fn.mockReset();
  api.remove.mockResolvedValue({ data: undefined });
  api.removeAll.mockResolvedValue({ data: { deleted: [], skipped: [] } });
});
afterEach(() => cleanup());

async function mount(items: Array<Record<string, unknown>>, automatic: Record<string, number> = {},
  onSettled?: () => void) {
  api.triage.mockResolvedValue({ data: { rows: items.map((i) => ({ reason: 'NO_SESSION', ...i })), automatic } });
  render(<IdDocumentIntakePanel onSettled={onSettled} />);
  await act(async () => { await Promise.resolve(); });
}

async function click(el: HTMLElement) {
  await act(async () => { fireEvent.click(el); });
}

const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString().slice(0, 19);

describe('🔴 人の手が要る写しだけを、理由とすることつきで並べる（大王 10-30・D 草稿 v1）', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 1000 + i, plateNo: String(i), createdAt: iso(i * 3600_000) }));

  it('題は「使われていない身分証の写し」・行は最初から並び、20 件ずつ増え、最後は釦が消える', async () => {
    await mount(many(45));
    expect(screen.getByText('使われていない身分証の写し')).toBeTruthy();
    expect(screen.getByTestId('id-doc-intake-summary').textContent).toBe('45 件');
    expect(screen.getByTestId('id-doc-intake-list').querySelectorAll(':scope > li')).toHaveLength(20);
    await click(screen.getByTestId('id-doc-intake-more'));
    expect(screen.getByTestId('id-doc-intake-list').querySelectorAll(':scope > li')).toHaveLength(40);
    await click(screen.getByTestId('id-doc-intake-more'));
    expect(screen.getByTestId('id-doc-intake-list').querySelectorAll(':scope > li')).toHaveLength(45);
    expect(screen.queryByTestId('id-doc-intake-more')).toBeNull();
  });

  it('行ごとに理由の札・なぜを出し、することは「要らなければ削除」1 つ（大王 11-01・登録は外した）', async () => {
    await mount([
      { id: 1, plateNo: '4721', reason: 'PLATE_NO_CUSTOMER' },
      { id: 2, plateNo: '1186', reason: 'OLD_COPY_NOT_KEPT', sessionCustomerName: '架空 太郎' },
    ]);
    const plate = screen.getByTestId('id-doc-intake-reason-1');
    expect(plate.getAttribute('data-reason')).toBe('PLATE_NO_CUSTOMER');
    expect(plate.textContent).toContain('車号が合わない');
    expect(plate.textContent).toContain('どの伝票にも使われていない写しです');
    const old = screen.getByTestId('id-doc-intake-reason-2');
    expect(old.textContent).toContain('前の写しあり');
    expect(old.textContent).toContain('架空 太郎 様');
  });

  it('知らない理由でも行は消さず「要確認」で出す', async () => {
    await mount([{ id: 3, plateNo: '1', reason: 'SOMETHING_NEW' }]);
    const r = screen.getByTestId('id-doc-intake-reason-3');
    expect(r.getAttribute('data-reason')).toBe('OTHER');
    expect(r.textContent).toContain('要確認');
  });

  it('機械が片付ける件数を右上に出す（受付中の写しは数えない）', async () => {
    await mount([{ id: 1, plateNo: '1' }], { AUTO_ATTACH: 2, RESCAN_DISCARD: 38, DORMANT: 20, IN_FLIGHT: 5 });
    expect(screen.getByTestId('id-doc-intake-automatic').textContent).toContain('60');
    expect(screen.getByTestId('id-doc-intake-foot').textContent).toContain('3 年');
  });

  it('🔴 0 件なら枠ごと出さない・それでも「返った」は 1 回知らせる（顧客管理が下を画けるように）', async () => {
    const onSettled = vi.fn();
    await mount([], { DORMANT: 20 }, onSettled);
    expect(screen.queryByTestId('id-doc-intake-panel')).toBeNull();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('🔴 読めなければ黙って消さず、この枠の場所に赤で出し、再読み込みで戻る（裁定 120）', async () => {
    const onSettled = vi.fn();
    api.triage.mockRejectedValueOnce(new Error('down'));
    render(<IdDocumentIntakePanel onSettled={onSettled} />);
    await act(async () => { await Promise.resolve(); });
    const failed = screen.getByTestId('id-doc-intake-load-failed');
    expect(failed.textContent).toContain('確認できませんでした');
    expect(onSettled).toHaveBeenCalledTimes(1);
    api.triage.mockResolvedValueOnce({ data: { rows: [{ id: 9, plateNo: '9', reason: 'NO_SESSION' }], automatic: {} } });
    await click(screen.getByRole('button', { name: '再確認' }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('id-doc-intake-load-failed')).toBeNull();
    expect(screen.getByTestId('id-doc-intake-row-9')).toBeTruthy();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });
});

describe('預かり一覧', () => {
  it('1 件も無い日は何も描かない（毎日「0 件」を見せない）', async () => {
    await mount([]);
    expect(screen.queryByTestId('id-doc-intake-panel')).toBeNull();
  });

  /**
   * 🔴 計画 §5.3「件数だけだと慣れる」。3 件が<b>3 か月置き去り</b>なのか
   * <b>今日の 3 件</b>なのかで意味が正反対。行ごとに何日前かを出す。
   */
  it('行ごとに「何日前か」を出す', async () => {
    await mount([
      { id: 1, plateNo: '1234', createdAt: iso(0) },
      { id: 2, plateNo: '5678', createdAt: iso(12 * DAY) },
    ]);
    expect(screen.getByTestId('id-doc-intake-row-2').textContent).toContain('12 日前');
  });

  it('🔴「お客様へ登録」は出さない（大王 11-01「反人类」）', async () => {
    await mount([{ id: 55, plateNo: '1234', createdAt: iso(DAY) }]);
    expect(screen.queryByText('お客様へ登録')).toBeNull();
    expect(screen.queryByTestId('id-doc-intake-attach-55')).toBeNull();
  });
});

describe('🔴 削除はオーナーだけ（裁定 §2.5）', () => {
  it('🔴 従業員には枠ごと出さない（消せない＝することが無い・大王 11-01）。それでも「返った」は知らせる', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    const onSettled = vi.fn();
    await mount([{ id: 55, plateNo: '1234', createdAt: iso(DAY) }], {}, onSettled);
    expect(screen.queryByTestId('id-doc-intake-panel')).toBeNull();
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('id-doc-intake-delete')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByTestId('id-doc-intake-select-all')).toBeNull();
    expect(screen.queryByTestId('id-doc-intake-bulk-delete')).toBeNull();
  });

  /**
   * 🔴 <b>一度押しただけでは消さない。</b>預かりの写しは消すと二度と戻らないのに、
   * 釦は一覧の中で指が滑る位置に並ぶ。
   */
  it('オーナーでも一度押しただけでは消えない（二段にする）', async () => {
    await mount([{ id: 55, plateNo: '1234', createdAt: iso(DAY) }]);

    await click(screen.getByTestId('id-doc-intake-delete'));
    expect(api.remove).not.toHaveBeenCalled();
    expect(screen.getByTestId('id-doc-intake-delete-ask')).toBeTruthy();

    await click(screen.getByTestId('id-doc-intake-delete-confirm'));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith(55));
  });

  it('やめれば何も起きない', async () => {
    await mount([{ id: 55, plateNo: '1234', createdAt: iso(DAY) }]);
    await click(screen.getByTestId('id-doc-intake-delete'));
    await click(screen.getByText('キャンセル'));
    expect(api.remove).not.toHaveBeenCalled();
    expect(screen.getByTestId('id-doc-intake-delete')).toBeTruthy();
  });

});


/**
 * 🔴 2026-09-19 の事故の形をここで止める。
 *
 * 本番でまとめて 27 件消したとき、<b>本物のお客様 1 件</b>が紛れていた。
 * 当時の一覧は車号と時刻しか出しておらず、確認も「件数」しか言わなかったので、
 * <b>中身を見ずに消す以外の選択肢が無かった</b>。
 *
 * だから見るのは 2 つ: ①一覧に<b>氏名</b>が出ること
 * ②まとめ削除の確認が<b>選んだ物を 1 件ずつ並べる</b>こと。
 */
describe('まとめて消す（大王 2026-09-19「为什么不能批量操作呢」）', () => {
  beforeEach(() => useAuthStore.setState({ role: 'ADMIN' }));
  const rows = [
    { id: 1, plateNo: '8888', createdAt: iso(2 * DAY), ocrName: '試験 太郎' },
    { id: 2, plateNo: '1234', createdAt: iso(1 * DAY), ocrName: '鏡 邦章' },
  ];

  it('一覧に読み取れた氏名が出る（誰の写しかが画面で判る）', async () => {
    await mount(rows);
    // ⚠️ この仓库に jest-dom は入っていない（toHaveTextContent は使えない）
    expect(screen.getByTestId('id-doc-intake-name-1').textContent).toContain('試験 太郎');
    expect(screen.getByTestId('id-doc-intake-name-2').textContent).toContain('鏡 邦章');
  });

  it('🔴 確認は選んだ物を 1 件ずつ並べる（件数だけで押させない）', async () => {
    await mount(rows);
    await click(screen.getByTestId('id-doc-intake-check-1'));
    await click(screen.getByTestId('id-doc-intake-check-2'));
    await click(screen.getByTestId('id-doc-intake-bulk-delete'));

    const confirm = screen.getByTestId('id-doc-intake-bulk-confirm');
    expect(confirm.textContent).toContain('試験 太郎');
    expect(confirm.textContent).toContain('鏡 邦章');
    expect(confirm.textContent).toContain('8888');
    expect(confirm.textContent).toContain('1234');
  });

  it('選んでいなければ、まとめ削除の釦は押せない（釦は置いたまま・出入りで隣を動かさない・裁定 111）', async () => {
    await mount(rows);
    expect((screen.getByTestId('id-doc-intake-bulk-delete') as HTMLButtonElement).disabled).toBe(true);
  });

  it('消したら一覧から消え、残せなかった分は画面が言う', async () => {
    api.removeAll.mockResolvedValue({
      data: { deleted: [1], skipped: [{ intakeId: 2, reason: 'INTAKE_ALREADY_ATTACHED' }] },
    });
    await mount(rows);
    await click(screen.getByTestId('id-doc-intake-select-all'));
    await click(screen.getByTestId('id-doc-intake-bulk-delete'));
    await click(screen.getByTestId('id-doc-intake-bulk-confirm-ok'));

    await waitFor(() => expect(screen.queryByTestId('id-doc-intake-name-1')).toBeNull());
    expect(screen.getByTestId('id-doc-intake-name-2').textContent).toContain('鏡 邦章');
    expect((screen.getByTestId('id-doc-intake-check-2') as HTMLInputElement).checked).toBe(true);
    expect(api.removeAll).toHaveBeenCalledWith([1, 2]);
  });
});


describe('一括選択と削除の回帰', () => {
  const rows = [
    { id: 101, plateNo: '1001', ocrName: '検証 一郎', createdAt: iso(DAY) },
    { id: 102, plateNo: '1002', ocrName: '検証 二郎', createdAt: iso(DAY) },
  ];
  beforeEach(() => useAuthStore.setState({ role: 'ADMIN' }));

  it('全選択・全解除は表示中の写しだけに作用し、全解除では削除しない', async () => {
    await mount(rows);
    await click(screen.getByTestId('id-doc-intake-select-all'));
    expect(screen.getAllByRole('checkbox').every((el) => (el as HTMLInputElement).checked)).toBe(true);
    await click(screen.getByTestId('id-doc-intake-clear-all'));
    expect(screen.getAllByRole('checkbox').every((el) => !(el as HTMLInputElement).checked)).toBe(true);
    expect((screen.getByTestId('id-doc-intake-bulk-delete') as HTMLButtonElement).disabled).toBe(true);
    expect(api.removeAll).not.toHaveBeenCalled();
  });

  it('削除釦で確認ダイアログが開き、取消では選択を保ったまま何も消さない', async () => {
    await mount(rows);
    await click(screen.getByTestId('id-doc-intake-select-all'));
    await click(screen.getByTestId('id-doc-intake-bulk-delete'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByTestId('id-doc-intake-bulk-confirm').textContent).toContain('検証 二郎');
    expect(api.removeAll).not.toHaveBeenCalled();
    await click(screen.getByText('やめる'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((screen.getByTestId('id-doc-intake-check-101') as HTMLInputElement).checked).toBe(true);
    expect(api.removeAll).not.toHaveBeenCalled();
  });

  it('単件削除後は古い選択を数えず、残っている写しだけを送信する', async () => {
    await mount(rows);
    await click(screen.getByTestId('id-doc-intake-select-all'));
    await click(screen.getAllByTestId('id-doc-intake-delete')[0]);
    await click(screen.getByTestId('id-doc-intake-delete-confirm'));
    expect(screen.getByTestId('id-doc-intake-bulk-delete').textContent).toContain('1');
    api.removeAll.mockResolvedValue({ data: { deleted: [102], skipped: [] } });
    await click(screen.getByTestId('id-doc-intake-bulk-delete'));
    expect(screen.getByTestId('id-doc-intake-bulk-confirm').textContent).not.toContain('検証 一郎');
    await click(screen.getByTestId('id-doc-intake-bulk-confirm-ok'));
    expect(api.removeAll).toHaveBeenCalledWith([102]);
    expect(screen.queryByTestId('id-doc-intake-panel')).toBeNull();
  });

  it('送信中の連打・選択変更・Escapeを止め、成功後に閉じる', async () => {
    let resolve!: (value: unknown) => void;
    api.removeAll.mockImplementation(() => new Promise((done) => { resolve = done; }));
    await mount(rows);
    await click(screen.getByTestId('id-doc-intake-select-all'));
    await click(screen.getByTestId('id-doc-intake-bulk-delete'));
    const confirm = screen.getByTestId('id-doc-intake-bulk-confirm-ok');
    await act(async () => { fireEvent.click(confirm); fireEvent.click(confirm); });
    expect(api.removeAll).toHaveBeenCalledTimes(1);
    expect(confirm.textContent).toContain('削除中');
    expect((screen.getByTestId('id-doc-intake-clear-all') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('id-doc-intake-check-101') as HTMLInputElement).disabled).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    await act(async () => resolve({ data: { deleted: [101, 102], skipped: [] } }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('id-doc-intake-panel')).toBeNull();
  });

  it('失敗は確認画面内に示し、選択を保持して同じ対象を再試行できる', async () => {
    api.removeAll.mockRejectedValueOnce(new Error('offline'));
    await mount(rows);
    await click(screen.getByTestId('id-doc-intake-check-102'));
    await click(screen.getByTestId('id-doc-intake-bulk-delete'));
    await click(screen.getByTestId('id-doc-intake-bulk-confirm-ok'));
    expect(screen.getByRole('alert').textContent).toBeTruthy();
    expect((screen.getByTestId('id-doc-intake-check-102') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('id-doc-intake-bulk-confirm-ok') as HTMLButtonElement).disabled).toBe(false);
    api.removeAll.mockResolvedValueOnce({ data: { deleted: [102], skipped: [] } });
    await click(screen.getByTestId('id-doc-intake-bulk-confirm-ok'));
    expect(api.removeAll.mock.calls).toEqual([[[102]], [[102]]]);
    expect(screen.queryByTestId('id-doc-intake-name-102')).toBeNull();
    expect(screen.getByTestId('id-doc-intake-name-101')).toBeTruthy();
  });
});
