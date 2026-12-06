// @vitest-environment jsdom
// 閲覧は両ロール、削除は ADMIN。監査付き画像 GET は明示操作1回だけ。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';

const api = {
  getSideImage: vi.fn(),
  deleteSide: vi.fn(),
};

vi.mock('../../api/idDocuments', () => ({
  idDocumentApi: {
    getSideImage: (...a: unknown[]) => api.getSideImage(...a),
    deleteSide: (...a: unknown[]) => api.deleteSide(...a),
  },
  scannerAgentApi: { status: vi.fn() },
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

import IdDocumentPanel from './IdDocumentPanel';
import { useAuthStore } from '../../stores/useAuthStore';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { toast } from 'sonner';

const CUSTOMER_ID = 7;

/** 架空の控え。実在の番号・氏名は 1 つも書かない */
const STATUS = {
  copied: true,
  copiedAt: '2026-09-01T10:00:00',
  sides: [
    {
      side: 'FRONT' as const,
      hasImage: true,
      docNoMasked: '********1234',
      expiresOn: '2030-05-06',
      ocrStatus: 'DONE' as const,
      createdAt: '2026-09-01T10:00:00',
      createdByName: '架空 担当',
      test: false as boolean,
    },
  ],
};

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN' });
  api.getSideImage.mockReset();
  api.deleteSide.mockReset();
  api.getSideImage.mockResolvedValue({ data: { mime: 'image/jpeg', imageBase64: 'QUJD' } });
  api.deleteSide.mockResolvedValue({ data: undefined });
  vi.mocked(toast.error).mockClear();
});

afterEach(cleanup);

function renderPanel(
  props: { allowImageView?: boolean; readOnly?: boolean; status?: typeof STATUS & { docType?: string } } = {}
) {
  const onChanged = vi.fn();
  render(
    <IdDocumentPanel
      customerId={CUSTOMER_ID}
      status={STATUS}
      onChanged={onChanged}
      {...props}
    />
  );
  return { onChanged };
}

async function click(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
  });
}

describe('画像の門', () => {
  it('OPERATOR は画像を閲覧できるが削除はできない', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    renderPanel({ allowImageView: true });
    expect(screen.queryByText('画像を削除')).toBeNull();
    await click(screen.getByText('画像を表示'));
    expect((await screen.findByAltText('表面')).getAttribute('src')).toBe('data:image/jpeg;base64,QUJD');
    expect(api.getSideImage).toHaveBeenCalledExactlyOnceWith(CUSTOMER_ID, 'FRONT');
    expect(api.deleteSide).not.toHaveBeenCalled();
  });

  it('🔴 ADMIN でも、呼び出し側が許可していなければ出さない', () => {
    renderPanel({ allowImageView: false });
    expect(screen.queryByText('画像を表示')).toBeNull();
    expect(screen.getByText('この画面では画像を表示できません。')).toBeTruthy();
  });

  it('既定は「許可しない」（prop を書き忘れた画面で漏れない）', () => {
    renderPanel();
    expect(screen.queryByText('画像を表示')).toBeNull();
  });

  /* BOARD #43・A 審査 #331: 開単頁の「証件を見る」は ADMIN でも見るだけ */
  it('🔴 readOnly の窓は ADMIN でも削除・登録を出さない（見るのは出来る）', () => {
    renderPanel({ allowImageView: true, readOnly: true });
    expect(screen.getByText('画像を表示')).toBeTruthy();
    expect(screen.queryByText('画像を削除')).toBeNull();
    expect(screen.queryByText('本人確認の控えを登録')).toBeNull();
  });

  it('陽性対照: readOnly でなければ ADMIN には削除が出る。登録の入口は（弾窓ごと）無い', () => {
    renderPanel({ allowImageView: true });
    expect(screen.getByText('画像を削除')).toBeTruthy();
    expect(screen.queryByText('本人確認の控えを登録')).toBeNull();   // 裏面は画像が無い・弾窓は 2026-10-06 に削除
  });

  it('二重の門を通ったときだけ入口が出る', () => {
    renderPanel({ allowImageView: true });
    expect(screen.getByText('画像を表示')).toBeTruthy();
    expect(screen.getByText('表示した記録が残ります')).toBeTruthy();
  });
});

describe('画像の取得は 1 回だけ（取得のたびに監査が 1 行増える）', () => {
  it('応答待ちの連打でも監査付き GET は一回だけ', async () => {
    let finish!: (value: unknown) => void;
    api.getSideImage.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    renderPanel({ allowImageView: true });
    const button = screen.getByText('画像を表示');
    fireEvent.click(button); fireEvent.click(button);
    expect(api.getSideImage).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ data: { mime: 'image/jpeg', imageBase64: 'QUJD' } }); });
    expect(screen.getByAltText('表面')).toBeTruthy();
  });

  it('押すと取りに行き、出たあとは取り直さない', async () => {
    renderPanel({ allowImageView: true });
    await click(screen.getByText('画像を表示'));

    await waitFor(() => expect(api.getSideImage).toHaveBeenCalledTimes(1));
    expect(api.getSideImage).toHaveBeenCalledWith(CUSTOMER_ID, 'FRONT');

    const img = await screen.findByAltText('表面');
    expect(img.getAttribute('src')).toBe('data:image/jpeg;base64,QUJD');
    // 画像が出たあとは釦そのものが消えるので、二度押しの経路が無い
    expect(screen.queryByText('画像を表示')).toBeNull();
    expect(api.getSideImage).toHaveBeenCalledTimes(1);
  });

  it('403 でも画面は壊れない（権限は JWT の 24h スナップショットとズレうる）', async () => {
    api.getSideImage.mockRejectedValue({
      isAxiosError: true,
      response: { status: 403, data: { message: 'この操作を行う権限がありません' } },
    });
    renderPanel({ allowImageView: true });
    await click(screen.getByText('画像を表示'));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.queryByAltText('表面')).toBeNull();
    // 押し直せる状態に戻っている（固まらない）
    expect(screen.getByText('画像を表示')).toBeTruthy();
  });
});

describe('削除は確認を挟む', () => {
  it('確認してから消し、呼び出し側へ知らせる', async () => {
    const { onChanged } = renderPanel({ allowImageView: true });
    await click(screen.getByText('画像を削除'));

    expect(screen.getByText('この画像を削除します。元に戻せません。よろしいですか？')).toBeTruthy();
    expect(api.deleteSide).not.toHaveBeenCalled();

    const confirmButtons = screen.getAllByRole('button', { name: '画像を削除' });
    await click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => expect(api.deleteSide).toHaveBeenCalledWith(CUSTOMER_ID, 'FRONT'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });
});

describe('控えの中身', () => {
  it('証明書番号は伏せたまま、有効期限と登録者を出す', () => {
    renderPanel({ allowImageView: true });
    expect(screen.getByText('********1234')).toBeTruthy();
    expect(screen.getByText('2030/05/06')).toBeTruthy();
    expect(screen.getByText('架空 担当 が 2026/09/01 に登録')).toBeTruthy();
  });

  it('🔴 画像が無い面にも「登録」の入口は出さない（大王 2026-10-06・弾窓ごと拿掉）', () => {
    renderPanel({ allowImageView: true });
    // 裏面は sides に居ない（画像なし）。以前はここに「本人確認の控えを登録」釦が出ていた
    expect(screen.getByText('裏面')).toBeTruthy();
    expect(screen.queryByText('本人確認の控えを登録')).toBeNull();
  });
});

/* ══════════ テストの受付の写し（2026-10-16） ══════════ */

describe('テストの受付で預かった写しは見分けがつく', () => {
  it('is_test の写しには「テスト用の写し」の印が出る', () => {
    renderPanel({ status: { ...STATUS, sides: [{ ...STATUS.sides[0], test: true }] } });
    expect(screen.getByTestId('id-doc-test-copy').textContent).toBe('テスト用の写し（台帳に載りません）');
  });

  it('本物の写しには印を出さない', () => {
    renderPanel({ status: STATUS });
    expect(screen.queryByTestId('id-doc-test-copy')).toBeNull();
  });
});

/* ══════════ 証件の種別（2026-09-04 の監査 D 組） ══════════ */

describe('何で本人確認したかを画面に出す', () => {
  it('種別が在れば表示する', () => {
    renderPanel({ status: { ...STATUS, docType: '運転免許証' } });
    expect(screen.getByTestId('id-doc-type').textContent).toContain('運転免許証');
  });

  it('種別が無ければ何も出さない（空の「種類:」を置かない）', () => {
    renderPanel({ status: STATUS });
    expect(screen.queryByTestId('id-doc-type')).toBeNull();
  });

  it('日付の表示は消えていない（種別を足した巻き添えの対照）', () => {
    renderPanel({ status: { ...STATUS, docType: '在留カード' } });
    expect(document.body.textContent).toContain('2026');
  });
});
