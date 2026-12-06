// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { __resetCustomerPhotoCache } from '../utils/customerPhotoCache';
import { __clearHistoryIdThumbCacheForTest } from '../hooks/useHistoryIdThumbs';
import { resetLayerStack } from '../utils/layerStack';

/**
 * 取引履歴の「証件」列（2026-10-10 大王「伝票No の後ろに、この伝票で使った客の証件の絵」「这要命啊」）。
 * 一覧に列が出る・頁ごとに 1 回だけ小図を引く・押すと拡大（詳細は開かない）・Escape は拡大だけを閉じる。
 */

const searchPaged = vi.hoisted(() => vi.fn());
const idThumbs = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
const intakeImage = vi.hoisted(() => vi.fn());
const getSideImage = vi.hoisted(() => vi.fn());

vi.mock('../api/slips', () => ({
  slipApi: {
    searchPaged,
    idThumbs,
    getById,
    auditLogs: vi.fn().mockResolvedValue({ data: [] }),
    photoThumbs: vi.fn().mockResolvedValue({ data: [] }),
  },
}));
vi.mock('../api/idDocuments', () => ({
  idDocumentIntakeApi: { image: intakeImage },
  idDocumentApi: { getSideImage },
}));
vi.mock('../api/customers', () => ({
  customerApi: {
    photoThumbs: vi.fn().mockResolvedValue({ data: [] }),
    getDetail: vi.fn().mockRejectedValue(new Error('not needed')),
    getTransactions: vi.fn().mockResolvedValue({ data: { list: [], total: 0 } }),
  },
}));
vi.mock('../api/statistics', () => ({
  operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('summary unavailable')) },
}));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../components/slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));
import TransactionHistory from './TransactionHistory';

const base: Slip = {
  id: 1, slipNo: 90001, transactionDate: '2026-10-10T09:00:00+09:00',
  customerName: '田中商店', plateNo: '1234', region: '', operatorName: '担当', remarks: '',
  printedAt: null, ledgerConfirmedAt: null, totalNetWeight: 100, totalAmount: 30000,
  taxAmount: 2727, slipType: 'PURCHASE', status: 'PRINTED', paymentMethod: 'CASH', items: [],
  customerId: 7,
};

function listOf(...slips: Slip[]) {
  return { data: { list: slips, total: slips.length, totalPages: 1, page: 1, size: 20 } };
}

const ROWS: Slip[] = [
  { ...base, id: 1, slipNo: 90001, idEvidence: 'THIS_SLIP', idFrontIntakeId: 55, idEvidenceAt: '2026-10-10T09:00:00' },
  { ...base, id: 2, slipNo: 90002, customerName: '鈴木', idEvidence: 'NONE', idCheckMethod: 'DECLARATION_AND_SIGNATURE' },
  { ...base, id: 3, slipNo: 90003, customerName: '佐藤', idEvidence: 'ON_FILE' },
  // 材料が届いていない行（後端が古い等）—— 格は空
  { ...base, id: 4, slipNo: 90004, customerName: '山田' },
];

beforeEach(() => {
  vi.clearAllMocks();
  __resetCustomerPhotoCache();
  __clearHistoryIdThumbCacheForTest();
  resetLayerStack();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '担当' });
  useSlipSearchStore.getState().resetAll();
  searchPaged.mockResolvedValue(listOf(...ROWS));
  idThumbs.mockResolvedValue({
    data: [
      { slipId: 1, evidence: 'THIS_SLIP', source: 'INTAKE', intakeId: 55, thumbMime: 'image/jpeg', thumbBase64: 'VEhVTUIx' },
      { slipId: 3, evidence: 'ON_FILE', source: 'DOCUMENT', customerId: 7, thumbMime: 'image/jpeg', thumbBase64: 'VEhVTUIz' },
    ],
  });
  intakeImage.mockResolvedValue({ data: { mime: 'image/jpeg', imageBase64: 'T1JJRw==' } });
  getSideImage.mockResolvedValue({ data: { mime: 'image/jpeg', imageBase64: 'RE9D' } });
});
afterEach(cleanup);

async function renderPage() {
  render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
  await screen.findAllByText('田中商店');
}

describe('一覧に証明書の列が出る', () => {
  it('見出しは 伝票No → 証明書 → 顧客 の順（草稿 v8・大王「番号を最左に」）', async () => {
    await renderPage();
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent?.trim() ?? '');
    const no = headers.findIndex((h) => h.startsWith('No.'));
    expect(no).toBeGreaterThanOrEqual(0);
    expect(headers[no + 1]).toBe('証明書');
    expect(headers[no + 2]).toContain('顧客名');
  });

  it('材料のある 3 行だけ格を描き、材料の無い行は空（「なし」と描かない）', async () => {
    await renderPage();
    const cells = screen.getAllByTestId('history-id-cell');
    expect(cells.map((c) => c.getAttribute('data-id-evidence'))).toEqual(['THIS_SLIP', 'NONE', 'ON_FILE']);
    // 「なし」は NONE の 1 行ぶんだけ（材料の無い 4 行目は数に入らない）
    const nones = cells.filter((c) => within(c).queryByText('なし'));
    expect(nones).toHaveLength(1);
  });

  it('🔴 小図は頁ごとに 1 回だけ、小図の態の伝票だけを引く', async () => {
    await renderPage();
    await waitFor(() => expect(screen.getAllByTestId('history-id-thumb')).toHaveLength(2));
    expect(idThumbs).toHaveBeenCalledTimes(1);
    expect(idThumbs.mock.calls[0][0]).toEqual([1, 3]);
    const srcs = screen.getAllByTestId('history-id-thumb').map((i) => i.getAttribute('src'));
    expect(srcs).toEqual(['data:image/jpeg;base64,VEhVTUIx', 'data:image/jpeg;base64,VEhVTUIz']);
  });

  it('小図の取得が落ちても一覧は出る（格は空の枠・知らせない）', async () => {
    idThumbs.mockRejectedValue(new Error('500'));
    await renderPage();
    await waitFor(() => expect(screen.getAllByTestId('history-id-empty')).toHaveLength(2));
    expect(screen.getAllByText('田中商店').length).toBeGreaterThanOrEqual(1);
  });

  it('手機カードにも小札（文字は CSV と同じ）', async () => {
    await renderPage();
    const chips = screen.getAllByTestId('history-id-chip-text').map((c) => c.textContent);
    expect(screen.getAllByTestId('history-id-chip')).toHaveLength(3);
    expect(chips).toEqual(['この取引で確認', 'なし（申告・署名）', '控え']);
  });
});

describe('🔴 押すと拡大 —— 詳細は開かない・Escape は拡大だけを閉じる', () => {
  it('格を押すと拡大が開き、受付の証明書の原図を 1 枚引く。伝票の詳細は開かない', async () => {
    await renderPage();
    await waitFor(() => expect(screen.getAllByTestId('history-id-thumb')).toHaveLength(2));
    fireEvent.click(screen.getAllByTestId('history-id-cell')[0]);

    const dialog = await screen.findByRole('dialog', { name: '証明書の拡大（伝票 90001）' });
    expect(within(dialog).getByTestId('history-id-zoom-state').textContent).toBe('この取引で読んだ証明書');
    await waitFor(() => expect(within(dialog).getByTestId('history-id-zoom-image').getAttribute('src'))
      .toBe('data:image/jpeg;base64,T1JJRw=='));
    expect(intakeImage).toHaveBeenCalledTimes(1);
    expect(intakeImage.mock.calls[0][0]).toBe(55);
    // 裏は idBackViewable が無いので取りに行かない
    expect(getSideImage).not.toHaveBeenCalled();
    expect(within(dialog).getByTestId('history-id-zoom-back-note').textContent).toBe('裏面は「この客の証明書をすべて見る」から');
    // 詳細は開いていない
    expect(getById).not.toHaveBeenCalled();
  });

  it('控えの格は顧客の控え（表）を引く', async () => {
    await renderPage();
    await waitFor(() => expect(screen.getAllByTestId('history-id-thumb')).toHaveLength(2));
    fireEvent.click(screen.getAllByTestId('history-id-cell')[2]);
    await screen.findByRole('dialog', { name: '証明書の拡大（伝票 90003）' });
    await waitFor(() => expect(getSideImage).toHaveBeenCalledTimes(1));
    expect(getSideImage.mock.calls[0].slice(0, 3)).toEqual([7, 'FRONT', undefined]);
    expect(intakeImage).not.toHaveBeenCalled();
  });

  it('🔴 Escape は拡大だけを閉じる —— 一覧の選択は残る（層の帳簿に載っている）', async () => {
    await renderPage();
    const rowChecks = screen.getAllByRole('checkbox', { name: 'この伝票を選ぶ' });
    fireEvent.click(rowChecks[0]);
    expect((screen.getAllByRole('checkbox', { name: 'この伝票を選ぶ' })[0] as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getAllByTestId('history-id-cell')[0]);
    await screen.findByRole('dialog', { name: '証明書の拡大（伝票 90001）' });

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '証明書の拡大（伝票 90001）' })).toBeNull());
    // 選択はそのまま（拡大を閉じるつもりの Escape が一括選択まで外さない）
    expect((screen.getAllByRole('checkbox', { name: 'この伝票を選ぶ' })[0] as HTMLInputElement).checked).toBe(true);
    expect(getById).not.toHaveBeenCalled();

    // 陽性対照: 層が何も無いときの Escape は従来どおり選択を外す
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect((screen.getAllByRole('checkbox', { name: 'この伝票を選ぶ' })[0] as HTMLInputElement).checked).toBe(false));
  });

  it('「伝票を開く」で拡大を閉じて詳細へ', async () => {
    getById.mockResolvedValue({ data: ROWS[0] });
    await renderPage();
    fireEvent.click(screen.getAllByTestId('history-id-cell')[0]);
    const dialog = await screen.findByRole('dialog', { name: '証明書の拡大（伝票 90001）' });
    fireEvent.click(within(dialog).getByRole('button', { name: '伝票を開く' }));
    await waitFor(() => expect(getById).toHaveBeenCalledWith(1));
    expect(screen.queryByRole('dialog', { name: '証明書の拡大（伝票 90001）' })).toBeNull();
  });

  it('原図が取れなければ知らせて、再試行で取り直す（出口を残す）', async () => {
    intakeImage.mockRejectedValueOnce(new Error('503'));
    await renderPage();
    fireEvent.click(screen.getAllByTestId('history-id-cell')[0]);
    const dialog = await screen.findByRole('dialog', { name: '証明書の拡大（伝票 90001）' });
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('画像を取得できませんでした');
    fireEvent.click(within(alert).getByRole('button', { name: '再試行' }));
    await waitFor(() => expect(within(dialog).getByTestId('history-id-zoom-image').getAttribute('src'))
      .toBe('data:image/jpeg;base64,T1JJRw=='));
    expect(intakeImage).toHaveBeenCalledTimes(2);
  });

  it('小図の無い格（なし）は押しても何も開かない', async () => {
    await renderPage();
    fireEvent.click(screen.getAllByTestId('history-id-cell')[1]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getById).not.toHaveBeenCalled();
  });
});

describe('🔴 拡大の表は小図の応答（後端が選んだ表）だけから —— 一覧の材料から推さない', () => {
  it('後端が小図を返さなかった伝票（受付の預かりが裏だった等）は、原図を取りに行かず「すべて見る」へ案内する', async () => {
    // 1 番は THIS_SLIP で idFrontIntakeId=55 を持つが、小図の応答には居ない（後端が side≠FRONT で弾いた）
    idThumbs.mockResolvedValue({
      data: [{ slipId: 3, evidence: 'ON_FILE', source: 'DOCUMENT', customerId: 7, thumbMime: 'image/jpeg', thumbBase64: 'VEhVTUIz' }],
    });
    await renderPage();
    await waitFor(() => expect(screen.getAllByTestId('history-id-empty')).toHaveLength(1));
    fireEvent.click(screen.getAllByTestId('history-id-cell')[0]);

    const dialog = await screen.findByRole('dialog', { name: '証明書の拡大（伝票 90001）' });
    expect(within(dialog).getByTestId('history-id-zoom-unavailable').textContent)
      .toBe('この伝票の表の画像はここでは出せません。「この客の証明書をすべて見る」から');
    await act(async () => {});
    // 受付の口（表裏を見ない）へも、顧客の控えの口へも行かない。一覧の取得以外に小図も引き直さない
    expect(intakeImage).not.toHaveBeenCalled();
    expect(getSideImage).not.toHaveBeenCalled();
    expect(idThumbs).toHaveBeenCalledTimes(1);
    // 出口は残る
    expect(within(dialog).getByRole('button', { name: 'この客の証明書をすべて見る' })).toBeTruthy();
  });

  it('一覧の小図が届く前に開いたら、その 1 枚だけ引いて使い、後から一覧が届いても原図を引き直さない（監査 1 行）', async () => {
    let releaseList!: (v: unknown) => void;
    idThumbs
      .mockReturnValueOnce(new Promise((res) => { releaseList = res; }))
      .mockResolvedValueOnce({
        data: [{ slipId: 3, evidence: 'ON_FILE', source: 'DOCUMENT', customerId: 7, contactId: 4, thumbMime: 'image/jpeg', thumbBase64: 'T05F' }],
      });
    await renderPage();
    fireEvent.click(screen.getAllByTestId('history-id-cell')[2]);
    await screen.findByRole('dialog', { name: '証明書の拡大（伝票 90003）' });
    await waitFor(() => expect(getSideImage).toHaveBeenCalledTimes(1));
    expect(idThumbs).toHaveBeenCalledTimes(2);
    expect(idThumbs.mock.calls[1][0]).toEqual([3]);
    expect(getSideImage.mock.calls[0].slice(0, 3)).toEqual([7, 'FRONT', 4]);

    // 一覧の取得が遅れて届く（出どころが違って見える応答）—— 拡大は開いた時の取り先のまま
    await act(async () => {
      releaseList({ data: [{ slipId: 3, evidence: 'ON_FILE', source: 'DOCUMENT', customerId: 7, thumbMime: 'image/jpeg', thumbBase64: 'TElTVA==' }] });
    });
    await act(async () => {});
    expect(getSideImage).toHaveBeenCalledTimes(1);
  });
});

describe('🔴 手機（375 幅）: 小図は引かない・札を押した 1 枚だけ引く・鍵盤でも拡大', () => {
  const originalMatchMedia = window.matchMedia;
  beforeEach(() => {
    // 375 幅 —— 桌面の表（md 以上）は見えない
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('一覧を出しても小図を引かない（見ていない証明書を THUMB_VIEW に載せない）', async () => {
    await renderPage();
    await act(async () => {});
    expect(screen.getAllByTestId('history-id-chip')).toHaveLength(3);
    expect(idThumbs).not.toHaveBeenCalled();
  });

  it('札を押すと、その 1 枚の出どころだけを引いて拡大する', async () => {
    await renderPage();
    const chip = screen.getAllByTestId('history-id-chip')[0];
    fireEvent.click(chip);
    const dialog = await screen.findByRole('dialog', { name: '証明書の拡大（伝票 90001）' });
    await waitFor(() => expect(within(dialog).getByTestId('history-id-zoom-image').getAttribute('src'))
      .toBe('data:image/jpeg;base64,T1JJRw=='));
    expect(idThumbs).toHaveBeenCalledTimes(1);
    expect(idThumbs.mock.calls[0][0]).toEqual([1]);
    expect(intakeImage).toHaveBeenCalledTimes(1);
    expect(intakeImage.mock.calls[0][0]).toBe(55);
    expect(getById).not.toHaveBeenCalled();
  });

  it('札で Enter を押すと、カードの「詳細を開く」に横取りされない（釦の click が消えない）', async () => {
    await renderPage();
    const chip = screen.getAllByTestId('history-id-chip')[0];
    // fireEvent は既定動作が止められたら false を返す —— true ＝ 釦の click がそのまま起きる
    expect(fireEvent.keyDown(chip, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(chip, { key: ' ' })).toBe(true);
    await act(async () => {});
    expect(getById).not.toHaveBeenCalled();
  });

  it('陽性対照: カード自身で Enter を押せば詳細を開く', async () => {
    getById.mockResolvedValue({ data: ROWS[0] });
    await renderPage();
    const card = screen.getAllByTestId('history-id-chip')[0].closest('[role="button"][tabindex="0"]') as HTMLElement;
    expect(card).toBeTruthy();
    expect(fireEvent.keyDown(card, { key: 'Enter' })).toBe(false);
    await waitFor(() => expect(getById).toHaveBeenCalledWith(1));
  });
});
