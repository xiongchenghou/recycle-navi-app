// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import StrandedIntakePanel from './StrandedIntakePanel';
import { idDocumentIntakeApi, type StrandedIntake } from '../../api/idDocuments';

/**
 * 宙に浮いた写しの拾い直し。
 *
 * <p>本番実測（2026-09-18）の形をそのまま使う: 19 件 / 拾える 6 / 押し切れる 3 /
 * 宛先なし 10。<b>この 19 という母数が画面に出ること自体が要件</b> ——
 * 拾える 6 件だけ出すと、残りが消えたのか対象外なのか誰にも判らない。</p>
 */
vi.mock('../../api/idDocuments', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  idDocumentIntakeApi: {
    listStranded: vi.fn(),
    handOverStranded: vi.fn(),
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function productionShape(): StrandedIntake[] {
  const rows: StrandedIntake[] = [];
  for (let i = 0; i < 6; i++) {
    rows.push({
      intakeId: 100 + i, plateNo: String(1000 + i), canHandOver: true, canForce: false, sharedWithOtherCustomers: false,
      customerName: `田中 ${i}`, docType: '運転免許証', ocrStatus: 'DONE',
      sessionStatus: 'COMPLETED', createdAt: '2026-09-17T21:25:00',
    });
  }
  for (let i = 0; i < 3; i++) {
    rows.push({
      intakeId: 200 + i, plateNo: String(2000 + i), canHandOver: false, canForce: true, sharedWithOtherCustomers: false,
      reason: 'SESSION_CANCELLED', customerName: `鈴木 ${i}`, ocrStatus: 'DONE',
      sessionStatus: 'CANCELLED', createdAt: '2026-09-18T14:27:00',
    });
  }
  for (let i = 0; i < 10; i++) {
    rows.push({
      intakeId: 300 + i, plateNo: String(3000 + i), canHandOver: false, canForce: false, sharedWithOtherCustomers: false,
      reason: 'NO_CUSTOMER', ocrStatus: 'DONE', createdAt: '2026-09-18T19:46:00',
    });
  }
  return rows;
}

const api = vi.mocked(idDocumentIntakeApi);

beforeEach(() => {
  vi.clearAllMocks();
  api.listStranded.mockResolvedValue({ data: productionShape() } as never);
  api.handOverStranded.mockResolvedValue({ data: [] } as never);
});
afterEach(cleanup);

describe('宙に浮いた写しの拾い直し（画面）', () => {
  it('🔴 19 件ぜんぶ出る —— 拾えない 13 件を一覧から消さない', async () => {
    render(<StrandedIntakePanel />);
    await waitFor(() => expect(screen.getByTestId('stranded-row-100')).toBeTruthy());
    // 母数を先に: 行が 19 本
    const rows = screen.getAllByTestId(/^stranded-row-/);
    expect(rows).toHaveLength(19);
    // 拾えない物には理由が出ている（黙って空欄にしない）。
    // ⚠️ 文言そのものを固定しない —— 画面の言語は大王が切り替えられる。
    //    要件は「空欄でない」ことと「後端の生コードを出していない」こと
    for (const id of [200, 300]) {
      const shown = screen.getByTestId(`stranded-reason-${id}`).textContent ?? '';
      expect(shown.trim(), `intake ${id} の理由が空`).not.toBe('');
      expect(shown, `intake ${id} に生コードが出ている`).not.toMatch(/^(NO_CUSTOMER|SESSION_)/);
      expect(shown, `intake ${id} に鍵がそのまま出ている`).not.toContain('counterDevice.');
    }
  });

  it('🔴 既定で選ばれるのは拾える 6 件だけ（押し切れる 3 件は選ばない）', async () => {
    render(<StrandedIntakePanel />);
    await waitFor(() => expect(screen.getByTestId('stranded-check-100')).toBeTruthy());
    const checked = screen.getAllByTestId(/^stranded-check-/)
      .filter((el) => (el as HTMLInputElement).checked);
    expect(checked).toHaveLength(6);
    // 押し切れる行のチェックは押せない（理由書を書く道しか無い）
    expect((screen.getByTestId('stranded-check-200') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId('stranded-check-300') as HTMLInputElement).disabled).toBe(true);
  });

  it('🔴 「それでも拾う」は取消の行にだけ出る', async () => {
    render(<StrandedIntakePanel />);
    await waitFor(() => expect(screen.getByTestId('stranded-force-200')).toBeTruthy());
    expect(screen.getAllByTestId(/^stranded-force-\d+$/)).toHaveLength(3);
    // 宛先が無い行には出口を出さない（理由書では宛先は生えない）
    expect(screen.queryByTestId('stranded-force-300')).toBeNull();
  });

  it('普通の「渡す」は選んだ 6 件だけを送る（理由書は付けない）', async () => {
    render(<StrandedIntakePanel />);
    await waitFor(() => expect(screen.getByTestId('stranded-submit')).toBeTruthy());
    fireEvent.click(screen.getByTestId('stranded-submit'));
    await waitFor(() => expect(api.handOverStranded).toHaveBeenCalled());
    const [ids, reason] = api.handOverStranded.mock.calls[0];
    expect(ids).toHaveLength(6);
    expect(reason).toBeUndefined();
  });

  it('🔴 理由書が短いあいだは押し切れない', async () => {
    render(<StrandedIntakePanel />);
    await waitFor(() => expect(screen.getByTestId('stranded-force-200')).toBeTruthy());
    fireEvent.click(screen.getByTestId('stranded-force-200'));
    const submit = () => screen.getByTestId('stranded-force-submit') as HTMLButtonElement;
    expect(submit().disabled).toBe(true);

    fireEvent.change(screen.getByTestId('stranded-force-reason'), { target: { value: '取消ミス' } });
    expect(submit().disabled).toBe(true);

    fireEvent.change(screen.getByTestId('stranded-force-reason'), {
      target: { value: '接客条を誤って取り消したが、現金は支払い済み' },
    });
    expect(submit().disabled).toBe(false);

    fireEvent.click(submit());
    await waitFor(() => expect(api.handOverStranded).toHaveBeenCalled());
    const [ids, reason] = api.handOverStranded.mock.calls[0];
    expect(ids).toEqual([200]);
    expect(reason).toContain('現金は支払い済み');
  });

  it('押し切りの入力欄は、開くまで DOM に無い（隠すのではなく出さない）', async () => {
    render(<StrandedIntakePanel />);
    await waitFor(() => expect(screen.getByTestId('stranded-force-200')).toBeTruthy());
    expect(screen.queryByTestId('stranded-force-form')).toBeNull();
    fireEvent.click(screen.getByTestId('stranded-force-200'));
    expect(screen.getByTestId('stranded-force-form')).toBeTruthy();
  });

  it('1 件も無い日は、そう言う（空の表を出さない）', async () => {
    api.listStranded.mockResolvedValue({ data: [] } as never);
    render(<StrandedIntakePanel />);
    await waitFor(() => expect(screen.getByTestId('stranded-empty')).toBeTruthy());
    expect(screen.queryByTestId('stranded-submit')).toBeNull();
  });
});
