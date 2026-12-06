// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, type AxiosResponse } from 'axios';
import SearchView from './SearchView';
import { lookupApi, type CorporationHit } from '../api/lookup';
import { setLocale } from '../i18n/useI18n';

vi.mock('../api/lookup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/lookup')>();
  return {
    ...actual,
    lookupApi: { ...actual.lookupApi, searchCorporations: vi.fn(), getRegistrations: vi.fn() },
  };
});

function hit(over: Partial<CorporationHit>): CorporationHit {
  return {
    corporateNumber: '3021001024127', registrationNumber: 'T3021001024127', name: '株式会社鈴木工業',
    furigana: 'カブシキガイシャスズキコウギョウ', kind: '301', kindLabel: '株式会社',
    prefectureName: '神奈川県', cityName: '平塚市', streetNumber: '田村５丁目１２番８号', postCode: '2540013',
    closed: false, closeDate: null, updateDate: '2026-08-01', ...over,
  };
}
const HITS = [
  hit({ corporateNumber: '1021003005719', registrationNumber: 'T1021003005719', name: '合同会社鈴木工業', kindLabel: '合同会社', cityName: '相模原市中央区', streetNumber: '星が丘３丁目１３番２３号' }),
  hit({}),
  hit({ corporateNumber: '1021003009645', registrationNumber: 'T1021003009645', name: '合同会社塩谷鈴木工業', kindLabel: '合同会社', cityName: '厚木市', streetNumber: '三田堰端２５５４－１' }),
];
const REGISTERED = {
  registrationNumber: 'T3021001024127', registered: true, name: '株式会社鈴木工業', address: '神奈川県平塚市田村５丁目１２番８号',
  kind: '2', kindLabel: '法人', registrationDate: '2023-10-01', disposalDate: null, expireDate: null, process: '01', processLabel: '新規', latest: true,
};

function httpError(status: number, data: unknown): AxiosError {
  return new AxiosError('x', 'ERR_BAD_REQUEST', undefined, undefined, { status, data } as AxiosResponse);
}

beforeEach(() => {
  setLocale('ja-JP');
  window.localStorage.clear();
  vi.mocked(lookupApi.searchCorporations).mockResolvedValue({ data: { hits: HITS, totalCount: 3, truncated: false, lastUpdateDate: '2026-09-01' } } as never);
  vi.mocked(lookupApi.getRegistrations).mockResolvedValue({
    data: {
      results: [
        { ...REGISTERED, registrationNumber: 'T1021003005719', registered: false, name: '合同会社鈴木工業' },
        REGISTERED,
        { ...REGISTERED, registrationNumber: 'T1021003009645', registered: false, name: '合同会社塩谷鈴木工業' },
      ],
      lastUpdateDate: '2026-09-01',
    },
  } as never);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const typeAndSearch = (text: string) => {
  fireEvent.change(screen.getByLabelText('会社名'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'しらべる' }));
};

describe('SearchView（1 行 = 即答）', () => {
  it('会社名 → 候補ぜんぶに登録状況の札が付く（押さない）。T 番号は「登録あり」だけ', async () => {
    render(<SearchView />);
    typeAndSearch('鈴木工業');

    expect(await screen.findByText('「鈴木工業」の候補 3件')).toBeTruthy();
    expect(lookupApi.searchCorporations).toHaveBeenCalledWith({ name: '鈴木工業', prefecture: '', mode: 'partial' });
    expect(screen.getByText(/平塚市田村５丁目/)).toBeTruthy();

    // 🔴 10 件まとめて 1 回。3 社でも通信は 1 回だけ
    await waitFor(() =>
      expect(lookupApi.getRegistrations).toHaveBeenCalledWith(['T1021003005719', 'T3021001024127', 'T1021003009645']),
    );
    expect(vi.mocked(lookupApi.getRegistrations).mock.calls).toHaveLength(1);

    expect(await screen.findByText('登録あり')).toBeTruthy();
    expect(screen.getAllByText('登録されていません')).toHaveLength(2);
    // 登録ありの 1 社だけ T 番号が出る。未登録の 2 社の T 番号は 1 文字も出さない
    expect(screen.getByText('T3021001024127')).toBeTruthy();
    expect(screen.queryByText('T1021003005719')).toBeNull();
    expect(screen.queryByText('T1021003009645')).toBeNull();
  });

  it('法人格と旧番号を外した検索語で投げる（「株式会社鈴木工業」→「鈴木工業」）', async () => {
    render(<SearchView />);
    typeAndSearch('株式会社鈴木工業');
    await waitFor(() => expect(lookupApi.searchCorporations).toHaveBeenCalledWith(expect.objectContaining({ name: '鈴木工業' })));
  });

  it('0 件は「見つからない」の面板。「都道府県も外して再検索」で地域なしで投げ直す', async () => {
    vi.mocked(lookupApi.searchCorporations).mockResolvedValue({ data: { hits: [], totalCount: 0, truncated: false, lastUpdateDate: '2026-09-01' } } as never);
    render(<SearchView />);
    typeAndSearch('たなか工業');

    expect(await screen.findByText('「たなか工業」の法人は見つかりませんでした')).toBeTruthy();
    expect(screen.getByText(/個人事業主（屋号）は名前では探せません/)).toBeTruthy();
    // 🔴 既定では地域を一切渡さない（打ち込みを強いないための裁定 2026-09-16）
    expect(lookupApi.searchCorporations).toHaveBeenLastCalledWith(expect.objectContaining({ prefecture: '' }));
  });

  it('既定の画面に地域の入力欄を出さない（手で打たせない）', () => {
    render(<SearchView />);
    expect(screen.queryByTestId('area-picker')).toBeNull();
    expect(screen.queryByPlaceholderText(/都道府県・市・区の名前/)).toBeNull();
  });

  it('出た候補の上に地域の釦が並び、押すとその地域だけになる（国税庁へは行かない）', async () => {
    vi.mocked(lookupApi.searchCorporations).mockResolvedValue({
      data: {
        hits: [
          hit({ corporateNumber: '7020001008645', registrationNumber: 'T7020001008645', name: '株式会社横浜銀行', cityName: '横浜市西区' }),
          hit({ corporateNumber: '9020001008640', registrationNumber: 'T9020001008640', name: '東京の別会社', prefectureName: '東京都', cityName: '大田区' }),
        ],
        totalCount: 2, truncated: false, lastUpdateDate: '2026-09-01',
      },
    } as never);
    render(<SearchView />);
    typeAndSearch('銀行');

    expect(await screen.findByTestId('result-area-filter')).toBeTruthy();
    expect(screen.getByText('株式会社横浜銀行')).toBeTruthy();
    expect(screen.getByText('東京の別会社')).toBeTruthy();

    const before = vi.mocked(lookupApi.searchCorporations).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: /神奈川県 1/ }));

    await waitFor(() => expect(screen.queryByText('東京の別会社')).toBeNull());
    expect(screen.getByText('株式会社横浜銀行')).toBeTruthy();
    // 手元で絞っただけ —— 国税庁へは 1 回も行っていない（配額を食わない）
    expect(vi.mocked(lookupApi.searchCorporations).mock.calls.length).toBe(before);
  });

  it('複数行を貼ったら、いまは 1 行目だけ調べて、そのことを言う', async () => {
    render(<SearchView />);
    typeAndSearch('鈴木工業\n仁和商事\n');
    expect(await screen.findByText(/2 行あります/)).toBeTruthy();
    expect(lookupApi.searchCorporations).toHaveBeenCalledTimes(1);
    expect(lookupApi.searchCorporations).toHaveBeenCalledWith(expect.objectContaining({ name: '鈴木工業' }));
  });

  it('「株式会社」だけ・空は国税庁へ投げない', () => {
    render(<SearchView />);
    typeAndSearch('株式会社');
    expect(screen.getByText(/会社名が入っていません/)).toBeTruthy();
    typeAndSearch('   ');
    expect(lookupApi.searchCorporations).not.toHaveBeenCalled();
  });

  it('関所（429）は「少し待っています」の顔で、赤くしない', async () => {
    vi.mocked(lookupApi.searchCorporations).mockRejectedValue(httpError(429, { code: 'NTA_LOCAL_RATE_LIMITED', hint: '1分' }));
    render(<SearchView />);
    typeAndSearch('鈴木工業');
    expect(await screen.findByText(/国税庁の決まりで少し待っています/)).toBeTruthy();
  });

  it('候補が多くて切れているときは市区町村でしぼる案内', async () => {
    vi.mocked(lookupApi.searchCorporations).mockResolvedValue({ data: { hits: HITS, totalCount: 120, truncated: true, lastUpdateDate: '2026-09-01' } } as never);
    render(<SearchView />);
    typeAndSearch('鈴木');
    expect(await screen.findByText(/表示しきれない候補があります/)).toBeTruthy();
  });

  it('番号で確認: T 番号を入れて照会 → 登録状況。名前が違えば注意', async () => {
    vi.mocked(lookupApi.getRegistrations).mockResolvedValue({ data: { results: [{ ...REGISTERED, name: '株式会社田中商店' }], lastUpdateDate: '2026-09-01' } } as never);
    render(<SearchView />);
    fireEvent.click(screen.getByRole('button', { name: '番号で確認 →' }));
    fireEvent.change(screen.getByLabelText('登録番号（T＋13桁）'), { target: { value: 'Ｔ３０２１００１０２４１２７' } });
    fireEvent.change(screen.getByLabelText('会社名（分かれば）'), { target: { value: '鈴木工業' } });
    fireEvent.click(screen.getByRole('button', { name: 'この番号を確認' }));

    await waitFor(() => expect(lookupApi.getRegistrations).toHaveBeenCalledWith(['T3021001024127']));
    expect(await screen.findByText('登録あり')).toBeTruthy();
    expect(screen.getByText(/別の会社の番号かもしれません/)).toBeTruthy();
  });

  it('番号で確認: 形が違えば投げずに文言', () => {
    render(<SearchView />);
    fireEvent.click(screen.getByRole('button', { name: '番号で確認 →' }));
    fireEvent.change(screen.getByLabelText('登録番号（T＋13桁）'), { target: { value: 'T123' } });
    fireEvent.click(screen.getByRole('button', { name: 'この番号を確認' }));
    expect(screen.getByText('「T」＋13桁の数字で入力してください')).toBeTruthy();
    expect(lookupApi.getRegistrations).not.toHaveBeenCalled();
  });
  /**
   * 🔴 2026-09-16 本番実測（`lane=LOOKUP operator=device:1` のログつき）:
   *   prefecture=14 → 5 件 ／ **prefecture=14100 → 0 件** ／ prefecture=14103 → 4 件。
   * 政令指定都市を選んだときに市のコードをそのまま渡すと、実在する会社が永久に「該当なし」になる。
   */
  /**
   * 🔴 2026-09-16 本番実測（`lane=LOOKUP operator=device:1` のログつき）:
   *   prefecture=14 → 5 件 ／ **prefecture=14100 → 0 件** ／ prefecture=14103 → 4 件。
   * 政令指定都市の市コードをそのまま渡すと、実在する会社が永久に「該当なし」になる。
   * 地域を選べるのは「候補が 50 件で切れたとき」だけなので、その経路で確かめる。
   */
  it('候補が切れたとき地域を選べる。政令市を選んでも県コードで聞き、手元で市名で絞る', async () => {
    window.localStorage.setItem('kaisha.recentAreas', JSON.stringify(['14100']));
    vi.mocked(lookupApi.searchCorporations).mockResolvedValue({
      data: {
        hits: [hit({ name: '厚木の別会社', cityName: '厚木市' })],
        totalCount: 120, truncated: true, lastUpdateDate: '2026-09-01',
      },
    } as never);
    render(<SearchView />);
    typeAndSearch('工業');

    // 切れたことを言う。場所は常に 1 行あり、押すと釦で選べる
    expect(await screen.findByText(/表示しきれない候補があります/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /えらぶ/ }));
    expect(screen.getByTestId('area-picker')).toBeTruthy();

    vi.mocked(lookupApi.searchCorporations).mockResolvedValue({
      data: {
        hits: [
          hit({ corporateNumber: '7020001008645', registrationNumber: 'T7020001008645', name: '株式会社横浜銀行', cityName: '横浜市西区' }),
          hit({ corporateNumber: '9020001008640', registrationNumber: 'T9020001008640', name: '厚木の別会社', cityName: '厚木市' }),
        ],
        totalCount: 2, truncated: false, lastUpdateDate: '2026-09-01',
      },
    } as never);
    fireEvent.click(screen.getByRole('button', { name: '横浜市' }));

    await waitFor(() =>
      expect(lookupApi.searchCorporations).toHaveBeenLastCalledWith(expect.objectContaining({ prefecture: '14' })),
    );
    expect(await screen.findByText('株式会社横浜銀行')).toBeTruthy();
    expect(screen.queryByText('厚木の別会社')).toBeNull();
  });

  it('政令市で絞ったのに県全体が 50 件で切れていたら、その旨を言う（黙って「該当なし」にしない）', async () => {
    window.localStorage.setItem('kaisha.recentAreas', JSON.stringify(['14100']));
    vi.mocked(lookupApi.searchCorporations).mockResolvedValue({
      data: { hits: [hit({ name: '厚木の別会社', cityName: '厚木市' })], totalCount: 120, truncated: true, lastUpdateDate: '2026-09-01' },
    } as never);
    render(<SearchView />);
    typeAndSearch('工業');

    fireEvent.click(await screen.findByRole('button', { name: /えらぶ/ }));
    fireEvent.click(screen.getByRole('button', { name: '横浜市' }));

    expect(await screen.findByText(/区を選ぶ/)).toBeTruthy();
  });

});
