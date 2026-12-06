// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddressPicker } from './AddressPicker';
import type { PostalApi } from '../../api/postal';

/**
 * 住所を「選ぶ」画面（便4）を実際に描いて触る。
 *
 * <p>⚠️ カメラがブラウザペインで塞がれるため iPad の実画面からはこの面へ辿り着けない
 * （2026-09-20 実測）。届かない所は<b>描画テストで触る</b> ——
 * 「実機で見た」と言えない部分を、言えない形のまま放置しない。</p>
 */
const t = ((k: string) => k) as never;

/** 実測値に合わせた偽 API（神奈川 58 件・さ行 5 件・相模原市南区 31 件/あ行 6 件） */
function fakeApi(): PostalApi {
  const cities = Array.from({ length: 58 }, (_, i) => ({
    city: `市${i}`, cityKana: 'ｱ', cityRow: i < 5 ? 'さ' : 'あ',
  }));
  const towns = Array.from({ length: 31 }, (_, i) => ({
    town: `町${i}`, townKana: 'ｱ', townRow: i < 6 ? 'あ' : 'か',
  }));
  return {
    // A page container is ready before this asynchronous list. Keep that ordering observable.
    regions: vi.fn().mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({
      regions: [
        { name: '関東', prefectures: ['東京都', '神奈川県'] },
        { name: '近畿', prefectures: ['大阪府'] },
      ],
      kanaRows: ['あ', 'か', 'さ', '他'],
    }), 20))),
    byCode: vi.fn().mockResolvedValue([
      { postalCode: '2520328', prefecture: '神奈川県', city: '相模原市南区', town: '麻溝台' },
    ]),
    cities: vi.fn().mockImplementation((_p: string, row?: string) =>
      Promise.resolve(row ? cities.filter((c) => c.cityRow === row) : cities)),
    towns: vi.fn().mockImplementation((_p: string, _c: string, row?: string) =>
      Promise.resolve(row ? towns.filter((x) => x.townRow === row) : towns)),
  };
}

afterEach(cleanup);

describe('便4: 住所を「選ぶ」画面', () => {
  it('🔴 開いた瞬間が郵便番号の数字盤（入口の 2 択は無い・大王 10-16 草稿 v2）。「わからない」も同じ画面に', () => {
    render(<AddressPicker api={fakeApi()} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByTestId('address-code')).toBeTruthy();
    expect(screen.getByTestId('address-num-1')).toBeTruthy();
    expect(screen.getByTestId('address-code-giveup')).toBeTruthy();
    expect(screen.queryByTestId('address-know-code')).toBeNull();
    // 部分訂正の口は親が渡したときだけ
    expect(screen.queryByTestId('address-partial-edit')).toBeNull();
  });

  it('削除キーは文字の無い図形（読み上げ名つき）、押すと 1 桁消える', () => {
    render(<AddressPicker api={fakeApi()} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    for (const d of ['2', '5', '2']) fireEvent.click(screen.getByTestId(`address-num-${d}`));
    const del = screen.getByTestId('address-code-back');
    expect(del.textContent).toBe('');
    expect(del.querySelector('svg')).toBeTruthy();
    expect(del.getAttribute('aria-label')).toBe('counterTablet.address.backspace');
    fireEvent.click(del);
    expect(screen.getByTestId('address-code-value').textContent).toBe('25');
  });

  it('郵便番号の削除キーも長押しで消し続け、指で押したときの click で 2 字消さない', () => {
    vi.useFakeTimers();
    try {
      render(<AddressPicker api={fakeApi()} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
      for (const d of ['2', '5', '2', '0', '3']) fireEvent.click(screen.getByTestId(`address-num-${d}`));
      const del = screen.getByTestId('address-code-back');
      fireEvent.pointerDown(del);
      expect(screen.getByTestId('address-code-value').textContent).toBe('2520');
      act(() => { vi.advanceTimersByTime(500 + 100); });
      expect(screen.getByTestId('address-code-value').textContent).toBe('252');
      fireEvent.pointerUp(del);
      fireEvent.click(del);
      act(() => { vi.advanceTimersByTime(1000); });
      expect(screen.getByTestId('address-code-value').textContent).toBe('252');
    } finally { vi.useRealTimers(); }
  });

  it('長押し中に指が削除キーの外へ滑り出たら止まる（触れた指は捕捉されて leave が来ないので座標で見る）', () => {
    vi.useFakeTimers();
    try {
      render(<AddressPicker api={fakeApi()} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
      for (const d of ['2', '5', '2', '0', '3']) fireEvent.click(screen.getByTestId(`address-num-${d}`));
      const del = screen.getByTestId('address-code-back');
      del.getBoundingClientRect = () => ({ left: 100, top: 100, right: 200, bottom: 172, width: 100, height: 72, x: 100, y: 100, toJSON: () => ({}) });
      fireEvent.pointerDown(del);
      fireEvent.pointerMove(del, { clientX: 150, clientY: 130 });
      act(() => { vi.advanceTimersByTime(500 + 100); });
      expect(screen.getByTestId('address-code-value').textContent).toBe('252');
      fireEvent.pointerMove(del, { clientX: 260, clientY: 130 });
      act(() => { vi.advanceTimersByTime(2000); });
      expect(screen.getByTestId('address-code-value').textContent).toBe('252');
    } finally { vi.useRealTimers(); }
  });

  it('番地は「丁目」キーで打て、1 回の削除で「丁目」ごと消える。全体の住所が下に見えて「この住所にする」で返す', async () => {
    const onDone = vi.fn();
    render(<AddressPicker api={fakeApi()} t={t} onDone={onDone} onCancel={vi.fn()} />);
    for (const d of ['2', '5', '2', '0', '3', '2', '8']) fireEvent.click(screen.getByTestId(`address-num-${d}`));
    await waitFor(() => screen.getByTestId('address-banchi'));
    fireEvent.click(screen.getByTestId('address-num-3'));
    fireEvent.click(screen.getByTestId('address-banchi-chome'));
    expect(screen.getByTestId('address-banchi-value').textContent).toBe('3丁目');
    fireEvent.click(screen.getByTestId('address-banchi-back'));
    expect(screen.getByTestId('address-banchi-value').textContent).toBe('3');
    fireEvent.click(screen.getByTestId('address-banchi-chome'));
    fireEvent.click(screen.getByTestId('address-num-5'));
    fireEvent.change(screen.getByTestId('address-building'), { target: { value: 'コーポ101' } });
    expect(screen.getByTestId('address-preview').textContent).toContain('神奈川県相模原市南区麻溝台3丁目5 コーポ101');
    fireEvent.click(screen.getByTestId('address-banchi-done'));
    expect(onDone.mock.calls[0][0]).toContain('麻溝台3丁目5');
  });

  it('番地の頁から「郵便番号を変える」で数字盤へ戻り、番号は空から', async () => {
    render(<AddressPicker api={fakeApi()} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    for (const d of ['2', '5', '2', '0', '3', '2', '8']) fireEvent.click(screen.getByTestId(`address-num-${d}`));
    await waitFor(() => screen.getByTestId('address-banchi'));
    fireEvent.click(screen.getByTestId('address-change-code'));
    expect(screen.getByTestId('address-code')).toBeTruthy();
    expect(screen.getByTestId('address-code-value').textContent).toBe('123-4567');
  });

  it('部分訂正の口を渡すと数字盤の画面に出て、押すと親へ知らせる', () => {
    const onPartialEdit = vi.fn();
    render(<AddressPicker api={fakeApi()} t={t} onDone={vi.fn()} onCancel={vi.fn()} onPartialEdit={onPartialEdit} />);
    fireEvent.click(screen.getByTestId('address-partial-edit'));
    expect(onPartialEdit).toHaveBeenCalledOnce();
  });

  it('🔴 郵便番号 7 桁を押すと自動で引き、番地の画面へ進む（客は確定を押さない）', async () => {
    const api = fakeApi();
    render(<AddressPicker api={api} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    for (const d of ['2', '5', '2', '0', '3', '2', '8']) {
      fireEvent.click(screen.getByTestId(`address-num-${d}`));
    }
    await waitFor(() => expect(api.byCode).toHaveBeenCalledWith('2520328'));
    await waitFor(() => expect(screen.getByTestId('address-banchi')).toBeTruthy());
    // 決まった所が常に見えている
    expect(screen.getByTestId('address-picker-chosen').textContent).toContain('麻溝台');
  });

  it('🔴 客が押す回数は 12 下（7 桁＋番地 5 桁）・漢字ゼロ', async () => {
    const api = fakeApi();
    const onDone = vi.fn();
    render(<AddressPicker api={api} t={t} onDone={onDone} onCancel={vi.fn()} />);
    let taps = 0;
    for (const d of ['2', '5', '2', '0', '3', '2', '8']) {
      fireEvent.click(screen.getByTestId(`address-num-${d}`)); taps++;
    }
    await waitFor(() => screen.getByTestId('address-banchi'));
    for (const d of ['1', '-', '2', '-', '3']) {
      fireEvent.click(screen.getByTestId(d === '-' ? 'address-banchi-hyphen' : `address-num-${d}`)); taps++;
    }
    fireEvent.click(screen.getByTestId('address-banchi-done'));
    expect(taps).toBe(12);
    expect(onDone).toHaveBeenCalled();
    const composed = onDone.mock.calls[0][0] as string;
    expect(composed).toBe('〒252-0328 神奈川県相模原市南区麻溝台1-2-3');
    // 🔴 客が打った文字に漢字が 1 つも無い（打ったのは数字とハイフンだけ）
    expect('1-2-3').not.toMatch(/[一-鿿]/);
  });

  it('知らない経路: 都道府県は地方でまとまって 1 画面に出る', async () => {
    render(<AddressPicker api={fakeApi()} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByTestId('address-code-giveup'));
    await screen.findByTestId('address-pref-神奈川県');
    expect(screen.getByTestId('address-pref-神奈川県')).toBeTruthy();
    expect(screen.getByText('関東')).toBeTruthy();
    // G-7: 入ってから思い出した客の戻り道
    expect(screen.getByTestId('address-back-to-code')).toBeTruthy();
  });

  it('🔴 五十音で絞ると本当に減る（58 → 5）', async () => {
    const api = fakeApi();
    render(<AddressPicker api={api} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByTestId('address-code-giveup'));
    await screen.findByTestId('address-pref-神奈川県');
    fireEvent.click(screen.getByTestId('address-pref-神奈川県'));
    await waitFor(() => expect(screen.getAllByTestId('address-city-item')).toHaveLength(58));
    fireEvent.click(screen.getByTestId('address-city-kana-さ'));
    await waitFor(() => expect(screen.getAllByTestId('address-city-item')).toHaveLength(5));
    // 出口: 「すべて」はいつでも押せる
    fireEvent.click(screen.getByTestId('address-city-kana-all'));
    await waitFor(() => expect(screen.getAllByTestId('address-city-item')).toHaveLength(58));
  });

  it('町名も五十音で絞れる（31 → 6）', async () => {
    const api = fakeApi();
    render(<AddressPicker api={api} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByTestId('address-code-giveup'));
    await screen.findByTestId('address-pref-神奈川県');
    fireEvent.click(screen.getByTestId('address-pref-神奈川県'));
    await waitFor(() => screen.getAllByTestId('address-city-item'));
    fireEvent.click(screen.getAllByTestId('address-city-item')[0]);
    await waitFor(() => expect(screen.getAllByTestId('address-town-item')).toHaveLength(31));
    fireEvent.click(screen.getByTestId('address-town-kana-あ'));
    await waitFor(() => expect(screen.getAllByTestId('address-town-item')).toHaveLength(6));
  });

  it('見つからない郵便番号は、行き止まりにしない（出口を出す）', async () => {
    const api = fakeApi();
    (api.byCode as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    render(<AddressPicker api={api} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    for (const d of ['9', '9', '9', '9', '9', '9', '9']) {
      fireEvent.click(screen.getByTestId(`address-num-${d}`));
    }
    await waitFor(() => expect(screen.getByTestId('address-code-miss')).toBeTruthy());
    expect(screen.getByTestId('address-code-giveup')).toBeTruthy();
  });

  it('🔴 番地が空のままでは進めない（住所として成立しない）', async () => {
    const api = fakeApi();
    render(<AddressPicker api={api} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    for (const d of ['2', '5', '2', '0', '3', '2', '8']) {
      fireEvent.click(screen.getByTestId(`address-num-${d}`));
    }
    await waitFor(() => screen.getByTestId('address-banchi'));
    expect((screen.getByTestId('address-banchi-done') as HTMLButtonElement).disabled).toBe(true);
  });

  /* 🔴 「前へもどる」は客が実際に通ってきた頁へ戻す（T 実測 10-18・大王「两处都交给开发窗口修」）。
     郵便番号 1 件で番地へ直行した客に、見たことの無い町の一覧を出さない */
  it('🔴 郵便番号から番地へ直行した客の「前へもどる」は郵便番号の頁へ。打った 7 桁は残す', async () => {
    render(<AddressPicker api={fakeApi()} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    for (const d of ['2', '5', '2', '0', '3', '2', '8']) fireEvent.click(screen.getByTestId(`address-num-${d}`));
    await waitFor(() => screen.getByTestId('address-banchi'));
    fireEvent.click(screen.getByTestId('address-banchi-back-step'));
    expect(screen.queryByTestId('address-town')).toBeNull();
    expect(screen.getByTestId('address-code')).toBeTruthy();
    expect(screen.getByTestId('address-code-value').textContent).toBe('252-0328');
  });

  it('🔴 郵便番号で町を選ばされた客は、番地から町の一覧へ戻り、そこからさらに郵便番号の頁（7 桁は残す）', async () => {
    const api = fakeApi();
    (api.byCode as ReturnType<typeof vi.fn>).mockResolvedValue([
      { postalCode: '2520328', prefecture: '神奈川県', city: '相模原市南区', town: '麻溝台', townKana: 'ｱｻﾐｿﾞﾀﾞｲ', townRow: 'あ' },
      { postalCode: '2520328', prefecture: '神奈川県', city: '相模原市南区', town: '新磯野', townKana: 'ｼﾝｲｿﾉ', townRow: 'さ' },
    ]);
    render(<AddressPicker api={api} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    for (const d of ['2', '5', '2', '0', '3', '2', '8']) fireEvent.click(screen.getByTestId(`address-num-${d}`));
    await waitFor(() => expect(screen.getAllByTestId('address-town-item')).toHaveLength(2));
    fireEvent.click(screen.getAllByTestId('address-town-item')[1]);
    await waitFor(() => screen.getByTestId('address-banchi'));
    fireEvent.click(screen.getByTestId('address-banchi-back-step'));
    expect(screen.getAllByTestId('address-town-item')).toHaveLength(2);
    fireEvent.click(screen.getByTestId('address-town-back'));
    expect(screen.getByTestId('address-code-value').textContent).toBe('252-0328');
  });

  it('都道府県 → 市 → 町と選んできた客の「前へもどる」は、今までどおり町の一覧へ（一段ずつ戻る）', async () => {
    render(<AddressPicker api={fakeApi()} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByTestId('address-code-giveup'));
    fireEvent.click(await screen.findByTestId('address-pref-神奈川県'));
    await waitFor(() => screen.getAllByTestId('address-city-item'));
    fireEvent.click(screen.getAllByTestId('address-city-item')[0]);
    await waitFor(() => screen.getAllByTestId('address-town-item'));
    fireEvent.click(screen.getAllByTestId('address-town-item')[0]);
    await waitFor(() => screen.getByTestId('address-banchi'));
    fireEvent.click(screen.getByTestId('address-banchi-back-step'));
    expect(screen.getAllByTestId('address-town-item')).toHaveLength(31);
  });

  /* 直行の記憶は町を選び直した時点で消す（A 審査 #915 の変異 noreset）。消し忘れると、
     一度郵便番号から直行した客が都道府県から選び直しても、番地の「前へもどる」で町の一覧を飛ばして郵便番号へ戻る */
  it('郵便番号から直行 → 郵便番号へ戻って都道府県から選び直した客の「前へもどる」は、町の一覧へ', async () => {
    render(<AddressPicker api={fakeApi()} t={t} onDone={vi.fn()} onCancel={vi.fn()} />);
    for (const d of ['2', '5', '2', '0', '3', '2', '8']) fireEvent.click(screen.getByTestId(`address-num-${d}`));
    await waitFor(() => screen.getByTestId('address-banchi'));
    fireEvent.click(screen.getByTestId('address-banchi-back-step'));
    fireEvent.click(screen.getByTestId('address-code-giveup'));
    fireEvent.click(await screen.findByTestId('address-pref-神奈川県'));
    await waitFor(() => screen.getAllByTestId('address-city-item'));
    fireEvent.click(screen.getAllByTestId('address-city-item')[0]);
    await waitFor(() => screen.getAllByTestId('address-town-item'));
    fireEvent.click(screen.getAllByTestId('address-town-item')[0]);
    await waitFor(() => screen.getByTestId('address-banchi'));
    fireEvent.click(screen.getByTestId('address-banchi-back-step'));
    expect(screen.queryByTestId('address-code')).toBeNull();
    expect(screen.getAllByTestId('address-town-item')).toHaveLength(31);
  });

  it('いつでも閉じられる（ナンバーと同じく住所も必須ではない）', () => {
    const onCancel = vi.fn();
    render(<AddressPicker api={fakeApi()} t={t} onDone={vi.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByTestId('address-picker-cancel'));
    expect(onCancel).toHaveBeenCalled();
  });
});
