// @vitest-environment jsdom
//
// 「押せる・押せない」を class 文字列ではなく**描画結果**で確かめる 1 ファイル。
// jsdom を払う価値があるのは、この面板の判断が 3 つの入力（状態・ロール・枚数）の
// 掛け算で、純関数へ全部は出せないため:
//   ① 作廃済み → 追加も削除も出さない（閲覧はできる）
//   ② ADMIN でない → 削除だけ出さない（追加は出す = 現場が撮れる）
//   ③ 4 枚 → 追加だけ出さない
//   ④ 削除の後は必ず listPhotos を引き直す（楽観更新で嘘をつかない）
//
// ⚠️ jsdom は CSS を評価せず `md:` の断点も持たないので、
//    「指で押せるか」はここでは証明できない。それは
//    photoDeleteReachable.guard.test.ts と実ブラウザの仕事。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react';
import SlipPhotoPanel from './SlipPhotoPanel';
import type { SlipPhotoMeta } from '../../types';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { translate } from '../../i18n';

vi.mock('../../api/slips', () => ({
  slipApi: {
    listPhotos: vi.fn(),
    addPhoto: vi.fn(),
    deletePhoto: vi.fn(),
    getPhoto: vi.fn(),
  },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from 'sonner';
import { slipApi } from '../../api/slips';

const listPhotos = vi.mocked(slipApi.listPhotos);
const deletePhoto = vi.mocked(slipApi.deletePhoto);

function photo(position: number): SlipPhotoMeta {
  return {
    id: 100 + position,
    slipId: 1,
    position,
    mime: 'image/jpeg',
    byteSize: 300_000,
    thumbMime: 'image/jpeg',
    thumbBase64: 'QUJD',
    createdByName: '田中',
    createdAt: '2026-09-03T09:00:00',
  };
}

function stubPhotos(...positions: number[]) {
  listPhotos.mockResolvedValue({ data: positions.map(photo) } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  stubPhotos();
});
afterEach(() => cleanup());

describe('作廃済みの伝票', () => {
  it('写真があれば見せるが、追加も削除もさせない', async () => {
    stubPhotos(1);
    render(<SlipPhotoPanel slipId={1} slipStatus="VOID" operatorRole="ADMIN" />);

    await screen.findByText(/作廃済みのため変更できません/);
    expect(screen.getByAltText('写真1')).toBeTruthy();
    expect(screen.queryByText('追加')).toBeNull();
    expect(screen.queryByLabelText('写真1を削除')).toBeNull();
    // ファイル選択そのものが存在しないこと（隠れた入口も残さない）
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it('1 枚も無ければ区画ごと出さない（押せない空欄を置かない）', async () => {
    const { container } = render(<SlipPhotoPanel slipId={1} slipStatus="VOID" operatorRole="ADMIN" />);
    await waitFor(() => expect(listPhotos).toHaveBeenCalled());
    expect(container.innerHTML).toBe('');
  });
});

describe('ロールによる出し分け', () => {
  it('OPERATOR は撮れるが消せない（撮るのは現場の仕事・消すのは不可逆）', async () => {
    stubPhotos(1);
    render(<SlipPhotoPanel slipId={1} slipStatus="PRINTED" operatorRole="OPERATOR" />);

    await screen.findByAltText('写真1');
    expect(screen.getByText('追加')).toBeTruthy();
    expect(screen.queryByLabelText('写真1を削除')).toBeNull();
  });

  it('ADMIN は削除ボタンが出る', async () => {
    stubPhotos(1);
    render(<SlipPhotoPanel slipId={1} slipStatus="PRINTED" operatorRole="ADMIN" />);
    await screen.findByLabelText('写真1を削除');
  });
});

describe('枚数の上限', () => {
  it('4 枚に達したら追加ボタンが消え、理由を書く', async () => {
    stubPhotos(1, 2, 3, 4);
    render(<SlipPhotoPanel slipId={1} slipStatus="PRINTED" operatorRole="ADMIN" />);

    await screen.findByText(/上限です/);
    expect(screen.queryByText('追加')).toBeNull();
    expect(screen.getByText('写真（4/4）')).toBeTruthy();
  });

  it('3 枚なら追加できる', async () => {
    stubPhotos(1, 2, 3);
    render(<SlipPhotoPanel slipId={1} slipStatus="PRINTED" operatorRole="ADMIN" />);
    await screen.findByText('追加');
    expect(screen.getByText('写真（3/4）')).toBeTruthy();
  });
});

describe('削除は服务端を真実にする', () => {
  it('削除の後に必ず引き直す — 楽観更新だけにすると「消したのに残る」を隠す', async () => {
    stubPhotos(1);
    deletePhoto.mockResolvedValue({} as never);
    render(<SlipPhotoPanel slipId={1} slipStatus="PRINTED" operatorRole="ADMIN" />);

    const del = await screen.findByLabelText('写真1を削除');
    expect(listPhotos).toHaveBeenCalledTimes(1);

    // 消えた後の服务端の姿を先に用意する
    stubPhotos();
    fireEvent.click(del);

    await waitFor(() => expect(listPhotos).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByAltText('写真1')).toBeNull());
  });

  it('削除が失敗しても引き直す（画面だけ消えた状態を残さない）', async () => {
    stubPhotos(1);
    deletePhoto.mockRejectedValue(new Error('403'));
    render(<SlipPhotoPanel slipId={1} slipStatus="PRINTED" operatorRole="ADMIN" />);

    fireEvent.click(await screen.findByLabelText('写真1を削除'));

    await waitFor(() => expect(listPhotos).toHaveBeenCalledTimes(2));
    // 服务端にはまだ在るので、画面にも残っていること
    expect(await screen.findByAltText('写真1')).toBeTruthy();
  });
});

describe('枚数を親へ返す', () => {
  it('言語を切り替えても写真一覧を再取得しない', async () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    stubPhotos(1);
    render(<SlipPhotoPanel slipId={1} slipStatus="PRINTED" operatorRole="ADMIN" />);
    await screen.findByText('照片（1/4）');
    expect(listPhotos).toHaveBeenCalledTimes(1);

    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(await screen.findByText('Photos (1/4)')).toBeTruthy();
    expect(screen.getByAltText('Photo 1')).toBeTruthy();
    expect(listPhotos).toHaveBeenCalledTimes(1);
  });

  it('読み込み後に onCountChange が呼ばれる（一覧のバッジ・SlipForm の表示に使う）', async () => {
    stubPhotos(1, 2);
    const onCountChange = vi.fn();
    render(
      <SlipPhotoPanel slipId={1} slipStatus="PRINTED" operatorRole="ADMIN" onCountChange={onCountChange} />
    );
    await waitFor(() => expect(onCountChange).toHaveBeenCalledWith(2));
  });

  it('親が毎レンダで新しい関数を渡しても取得は 1 回きり（無限ループ防止）', async () => {
    stubPhotos(1);
    const { rerender } = render(
      <SlipPhotoPanel slipId={1} slipStatus="PRINTED" operatorRole="ADMIN" onCountChange={() => {}} />
    );
    await waitFor(() => expect(listPhotos).toHaveBeenCalledTimes(1));
    rerender(
      <SlipPhotoPanel slipId={1} slipStatus="PRINTED" operatorRole="ADMIN" onCountChange={() => {}} />
    );
    await waitFor(() => expect(listPhotos).toHaveBeenCalledTimes(1));
  });
});

describe('読み込みに失敗したとき', () => {
  it('伝票の表示を巻き添えにせず、再読み込みの出口を出す', async () => {
    listPhotos.mockRejectedValue(new Error('500'));
    render(<SlipPhotoPanel slipId={1} slipStatus="PRINTED" operatorRole="ADMIN" />);
    await screen.findByText(/写真を読み込めませんでした/);
    expect(screen.getByText('再読み込み')).toBeTruthy();
  });
});

describe('写真を準備できない理由は画面の言語で出る', () => {
  it.each([['zh-CN'], ['en-US'], ['ja-JP']] as const)('🔴 %s: 大きすぎる写真は「大きすぎる」と言う（汎用の文言へ落ちない）', async (locale) => {
    useLayoutStore.setState({ locale });
    vi.mocked(toast.error).mockClear();
    stubPhotos();
    const { container } = render(<SlipPhotoPanel slipId={1} slipStatus="COMPLETED" operatorRole="ADMIN" />);
    await waitFor(() => expect(listPhotos).toHaveBeenCalled());
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const big = new File(['x'], 'big.jpg', { type: 'image/jpeg' });
    Object.defineProperty(big, 'size', { value: 21 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [big] } });
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(translate(locale, 'slipPhoto.error.sourceTooLarge'));
    expect(translate(locale, 'slipPhoto.error.sourceTooLarge')).not.toBe(translate(locale, 'slipPhoto.error.prepare'));
  });
});
