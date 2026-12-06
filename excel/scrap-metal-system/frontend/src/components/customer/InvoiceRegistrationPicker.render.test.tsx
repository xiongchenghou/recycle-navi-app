// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act, within } from '@testing-library/react';
import { useState } from 'react';
import InvoiceRegistrationPicker from './InvoiceRegistrationPicker';
import InvoiceRegistrationBadge from './InvoiceRegistrationBadge';
import { ntaApi } from '../../api/nta';
import type { CompanySearchItem, CompanySearchResult, LegalFormType, RegistrationStatus } from '../../api/nta';
import { useLayoutStore } from '../../stores/useLayoutStore';
import '../ui/selectFieldTesting';
import { selectMenuValues } from '../ui/selectMenuTesting';

/**
 * 登録番号しらべ 全画面（大王 2026-10-16 草稿 v7 承認）の配線試験。
 *
 * <p>2 つの絶対条件（国税庁の利用規約違反＝アプリケーションID停止のリスクに直結）は v7 でも残す:
 * ①検索は Enter/ボタンのみで、1 文字ごとには絶対に発火しない ②IME 変換確定の Enter で検索しない。
 * 加えて v7 の約束: 会社を決めるのは名前の本体＋場所（種類は最後の同点だけ）・場所の釦（県→市→区）と
 * 登録済みだけ・頁送りは国税庁へ聞き直さない・客の名前を替えるのは既定で勾なし・客の言い張る番号は手入力で記録できる（Q-07）。
 * 10-23 大王「写清楚＋不印假号」: 法人番号の行のうち未登録・失効・閉鎖は使う釦を出さず、理由を書く。</p>
 */

vi.mock('../../api/nta', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/nta')>();
  return {
    ...actual,
    ntaApi: { ...actual.ntaApi, companySearch: vi.fn(), getRegistrations: vi.fn() },
  };
});

const companySearch = vi.mocked(ntaApi.companySearch);
const getRegistrations = vi.mocked(ntaApi.getRegistrations);

const LEGAL_FORMS: LegalFormType[] = [
  { key: 'KK', full: '株式会社', abbrevs: ['(株)', '㈱'], category: 'COMPANY' },
  { key: 'YK', full: '有限会社', abbrevs: ['(有)', '㈲'], category: 'COMPANY' },
  { key: 'GD', full: '合同会社', abbrevs: ['(同)'], category: 'COMPANY' },
  { key: 'KYODO', full: '協同組合', abbrevs: ['(協)'], category: 'UNION' },
];

function item(no: string, name: string, overrides: Partial<CompanySearchItem> = {}): CompanySearchItem {
  return {
    corporateNumber: no, registrationNumber: `T${no}`, name, oldName: null, furigana: null,
    prefectureName: '愛知県', cityName: '大府市', streetNumber: '1-1', postCode: null, closed: false,
    type: 'KK', position: 'PRE', core: 'ソレイユ', match: 'EXACT', regionMatch: false, registration: null,
    ...overrides,
  };
}

function result(items: CompanySearchItem[], overrides: Partial<CompanySearchResult> = {}): CompanySearchResult {
  return {
    query: { raw: '株式会社ソレイユ', type: 'KK', position: 'PRE', core: 'ソレイユ', number: null },
    items, totalCount: items.length, truncated: false, known: [], legalForms: LEGAL_FORMS, ...overrides,
  };
}

function regStatus(number: string, overrides: Partial<RegistrationStatus> = {}): RegistrationStatus {
  return {
    registrationNumber: number, registered: true, name: '株式会社ソレイユ', address: '愛知県大府市1-1', kind: '2',
    kindLabel: '法人', registrationDate: '2023-10-01', disposalDate: null, expireDate: null, process: '01',
    processLabel: null, latest: true, ...overrides,
  };
}

/** 照会は聞かれた番号を全部「登録済」で返す（個々の試験で上書き） */
function registeredForAll() {
  getRegistrations.mockImplementation((async (numbers: string[]) =>
    ({ data: { results: numbers.map((n) => regStatus(n)), lastUpdateDate: '2026-10-01' } })) as never);
}

/** 5506 号車の並び（後端が並べた順）: 完全一致 → 前後違い → 種類違い → 含む */
const QUORE = [
  item('3180001100480', '株式会社ソレイユ'),
  item('1000000000002', 'ソレイユ株式会社', { position: 'POST', match: 'POSITION_DIFF', prefectureName: '東京都', cityName: '港区' }),
  item('1000000000001', '合同会社ソレイユ', { type: 'GD', match: 'TYPE_DIFF', prefectureName: '沖縄県', cityName: '那覇市' }),
  item('1000000000003', '株式会社ソレイユ設計', { core: 'ソレイユ設計', match: 'PARTIAL', prefectureName: '大阪府', cityName: '大阪市' }),
];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

const DISCLAIMER_CORPORATE_NUMBER =
  'このサービスは、国税庁法人番号システムWeb-API機能を利用して取得した情報をもとに作成しているが、サービスの内容は国税庁によって保証されたものではない';
const DISCLAIMER_QUALIFIED_INVOICE =
  'このサービスは、適格請求書発行事業者公表システムWeb-API機能を利用して取得した情報をもとに作成しているが、サービスの内容は国税庁によって保証されたものではない';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  companySearch.mockReset();
  getRegistrations.mockReset();
  companySearch.mockResolvedValue({ data: result([]) } as never);
  registeredForAll();
});

afterEach(() => cleanup());

function mount(props: Partial<React.ComponentProps<typeof InvoiceRegistrationPicker>> = {}) {
  const onPick = vi.fn();
  const onClose = vi.fn();
  render(<InvoiceRegistrationPicker initialName="株式会社ソレイユ" onPick={onPick} onClose={onClose} {...props} />);
  return { onPick, onClose };
}

async function mountWith(items: CompanySearchItem[], props: Partial<React.ComponentProps<typeof InvoiceRegistrationPicker>> = {},
  overrides: Partial<CompanySearchResult> = {}) {
  companySearch.mockResolvedValue({ data: result(items, overrides) } as never);
  const r = mount(props);
  await waitFor(() => expect(screen.getAllByTestId('nta-row').length).toBeGreaterThan(0));
  return r;
}

const rows = () => screen.getAllByTestId('nta-row');
const rowNames = () => screen.getAllByTestId('nta-row-name').map((e) => e.textContent);
const placeChips = () => screen.queryAllByTestId('nta-place-option').map((e) => e.textContent);

describe('検索 —— 打ったまま・開いた直後に 1 回・打つたびには引かない', () => {
  it('検索欄は顧客名を打ったまま（株式会社を外さない）。開いた直後に 1 回だけ、閉鎖・旧名称込みで引く', async () => {
    mount();
    expect(screen.getByDisplayValue('株式会社ソレイユ')).toBeTruthy();
    await waitFor(() => expect(companySearch).toHaveBeenCalledTimes(1));
    expect(companySearch).toHaveBeenCalledWith(expect.objectContaining({ q: '株式会社ソレイユ', closed: true, history: true }));
  });

  it('🔴 文字を打っただけでは検索しない（1 文字ごとの検索は規約違反）', async () => {
    mount();
    await waitFor(() => expect(companySearch).toHaveBeenCalledTimes(1));
    const input = screen.getByDisplayValue('株式会社ソレイユ');
    for (const v of ['株式会社ソレイユ設', '株式会社ソレイユ設計', '株式会社ソレイユ設計所']) fireEvent.change(input, { target: { value: v } });
    await new Promise((r) => setTimeout(r, 50));
    expect(companySearch).toHaveBeenCalledTimes(1);
  });

  it('IME 変換確定の Enter では検索しない。通常の Enter・ボタンでは検索する', async () => {
    mount();
    await waitFor(() => expect(companySearch).toHaveBeenCalledTimes(1));
    const input = screen.getByDisplayValue('株式会社ソレイユ');
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(companySearch).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(companySearch).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId('nta-search'));
    await waitFor(() => expect(companySearch).toHaveBeenCalledTimes(3));
  });

  it('開いた直後の案内: 開単のお名前で自動でしらべた・種類は外して本体でしらべている', async () => {
    await mountWith(QUORE);
    const hint = screen.getByTestId('nta-hint').textContent ?? '';
    expect(hint).toContain('開単のお名前で自動でしらべました');
    expect(hint).toContain('「株式会社」は種類なので外して「ソレイユ」でしらべています');
  });

  it('遅れて届いた古い応答は新しい表示を上書きしない', async () => {
    const first = deferred<{ data: CompanySearchResult }>();
    const second = deferred<{ data: CompanySearchResult }>();
    companySearch.mockReturnValueOnce(first.promise as never).mockReturnValueOnce(second.promise as never);
    mount();
    // 引いている間ボタンは押せない。Enter は通る（打ち直して Enter したとき）
    fireEvent.keyDown(screen.getByDisplayValue('株式会社ソレイユ'), { key: 'Enter' });
    expect(companySearch).toHaveBeenCalledTimes(2);
    await act(async () => { second.resolve({ data: result([item('2000000000001', '株式会社新しい')]) }); });
    await act(async () => { first.resolve({ data: result([item('2000000000002', '株式会社古い')]) }); });
    expect(rowNames()).toEqual(['株式会社新しい']);
  });
});

describe('一覧 v7 —— 名前の本体＋場所で並べる（種類は最後の同点だけ）', () => {
  it('🔴 客が「株式会社」と言っても、客の市の「ソレイユ株式会社（後株）」が先頭。沖縄の合同会社は後ろ。含むは最後', async () => {
    await mountWith([
      item('1000000000001', '合同会社ソレイユ', { type: 'GD', match: 'TYPE_DIFF', prefectureName: '沖縄県', cityName: '那覇市' }),
      item('1000000000003', '株式会社ソレイユ設計', { core: 'ソレイユ設計', match: 'PARTIAL', cityName: '大府市' }),
      item('1000000000002', 'ソレイユ株式会社', { position: 'POST', match: 'POSITION_DIFF', cityName: '大府市' }),
      item('3180001100480', '株式会社ソレイユ', { prefectureName: '東京都', cityName: '港区' }),
    ], { homeAddress: '愛知県大府市共和町1-1' });
    expect(rowNames()).toEqual(['ソレイユ株式会社', '株式会社ソレイユ', '合同会社ソレイユ', '株式会社ソレイユ設計']);
    expect(screen.getAllByTestId('nta-match').map((e) => e.textContent)).toEqual(['名前を含む']);
    expect(screen.getByTestId('nta-summary').textContent).toContain('国税庁で「ソレイユ」4 件（同じ会社名 3 件）');
    expect(screen.getByTestId('nta-summary').textContent).toContain('お客さまの住所に近い順');
  });

  it('閉鎖も旧名称も出す。閉鎖は最後で使う釦なし・「閉鎖されています」と書く、旧名称は札で見せる', async () => {
    await mountWith([
      item('4000000000002', '株式会社ソレイユ', { closed: true }),
      item('4000000000001', '株式会社ソレイユ'),
      item('4000000000003', '株式会社サンライズ', { oldName: '株式会社ソレイユ', match: 'OLD_NAME', core: 'サンライズ' }),
    ]);
    expect(rows()).toHaveLength(3);
    expect(rowNames()).toEqual(['株式会社ソレイユ', '株式会社サンライズ', '株式会社ソレイユ']);
    expect(screen.getByText('旧名称で一致')).toBeTruthy();
    expect(within(rows()[2]).queryByTestId('nta-use')).toBeNull();
    expect(within(rows()[2]).getByTestId('nta-row-note').getAttribute('title')).toContain('この法人は閉鎖されています');
    expect(within(rows()[2]).getByTestId('nta-row-note').textContent).toBe('閉鎖・使えません');
  });
});

describe('場所でしぼる v7 —— 5 件をこえたときだけ・県→市→区・国税庁へ聞き直さない', () => {
  const at = (no: string, pref: string, city: string, extra: Partial<CompanySearchItem> = {}) =>
    item(no, '株式会社ソレイユ', { prefectureName: pref, cityName: city, ...extra });
  const MINATO = [
    at('6000000000001', '愛知県', '名古屋市南区'), at('6000000000002', '愛知県', '名古屋市南区'),
    at('6000000000003', '愛知県', '名古屋市港区'), at('6000000000004', '愛知県', '大府市'),
    at('6000000000005', '岐阜県', '岐阜市'), at('6000000000006', '岐阜県', '岐阜市'),
    at('6000000000007', '岐阜県', '岐阜市'), at('6000000000008', '沖縄県', '那覇市'),
  ];

  it('5 件以内は釦を出さない（一覧だけ）', async () => {
    await mountWith(MINATO.slice(0, 5));
    expect(screen.queryByTestId('nta-place-strip')).toBeNull();
  });

  it('🔴 県の釦は件数つき・客の県が緑で先頭。県→市→区と出て、区で 2 件に。国税庁へは聞き直さない', async () => {
    await mountWith(MINATO, { homeAddress: '愛知県名古屋市南区〇〇町1' });
    expect(placeChips()).toEqual(['愛知県4', '岐阜県3', '沖縄県1']);
    expect(screen.getAllByTestId('nta-place-option')[0].hasAttribute('data-home')).toBe(true);
    fireEvent.click(screen.getAllByTestId('nta-place-option')[0]);
    expect(placeChips()).toEqual(['名古屋市3', '大府市1']);
    expect(rows()).toHaveLength(4);
    fireEvent.click(screen.getAllByTestId('nta-place-option')[0]);
    expect(placeChips()).toEqual(['南区2', '港区1']);
    fireEvent.click(screen.getAllByTestId('nta-place-option')[0]);
    expect(rows()).toHaveLength(2);
    expect(screen.getAllByTestId('nta-place-set').map((e) => e.textContent?.replace('✕', ''))).toEqual(['愛知県', '名古屋市', '南区']);
    expect(screen.getByTestId('nta-summary').textContent).toContain('→ しぼって 2 件');
    expect(companySearch).toHaveBeenCalledTimes(1);
  });

  it('次の段が 1 つだけなら自動で選ぶ（岐阜県 → 岐阜市）。蓝の ✕ でその段から外せる・ぜんぶ外す', async () => {
    await mountWith(MINATO);
    fireEvent.click(screen.getByRole('button', { name: /^岐阜県/ }));
    expect(screen.getAllByTestId('nta-place-set').map((e) => e.textContent?.replace('✕', ''))).toEqual(['岐阜県', '岐阜市']);
    expect(rows()).toHaveLength(3);
    fireEvent.click(screen.getAllByTestId('nta-place-set')[1]);
    expect(screen.getAllByTestId('nta-place-set')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('nta-place-clear'));
    expect(screen.queryAllByTestId('nta-place-set')).toHaveLength(0);
    expect(rows()).toHaveLength(8);
  });

  it('県が 8 つをこえたら残りは「ほか N か所」へ', async () => {
    const prefs = ['北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県', '茨城県', '栃木県', '群馬県'];
    await mountWith(prefs.map((p, i) => at(String(7000000000000 + i), p, '〇〇市')));
    expect(placeChips()).toHaveLength(8);
    fireEvent.click(screen.getByTestId('nta-place-more'));
    expect(placeChips()).toHaveLength(10);
  });

  it('「登録済みだけ」は未登録を外す。場所で 0 件になったら、ほかに何件あるかと「住所のしぼりを外す」', async () => {
    getRegistrations.mockImplementation((async (numbers: string[]) => ({ data: { results: numbers.map((n) =>
      regStatus(n, { registered: n !== 'T6000000000008' })) } })) as never);
    await mountWith(MINATO);
    await waitFor(() => expect(screen.getByTestId('nta-unregistered-text')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /^沖縄県/ }));
    expect(rows()).toHaveLength(1);
    fireEvent.click(screen.getByTestId('nta-reg-only'));
    const empty = screen.getByTestId('nta-empty-place');
    expect(empty.textContent).toContain('この住所には 0 件です');
    expect(empty.textContent).toContain('「ソレイユ」が 8 件あります');
    fireEvent.click(within(empty).getByRole('button', { name: '住所のしぼりを外す' }));
    expect(rows()).toHaveLength(8);
    expect((screen.getByTestId('nta-reg-only') as HTMLInputElement).checked).toBe(false);
  });

  it('国税庁から取り切れなかったときだけ、選んだ県で 1 回しらべ直せる（県コードを渡す）', async () => {
    await mountWith(MINATO, {}, { truncated: true, totalCount: 2500 });
    expect(screen.queryByTestId('nta-truncated-retry')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^岐阜県/ }));
    fireEvent.click(screen.getByTestId('nta-truncated-retry'));
    await waitFor(() => expect(companySearch).toHaveBeenLastCalledWith(expect.objectContaining({ prefecture: '21' })));
    // 県でしらべ直した後は、まだ取り切れなくても重ねて呼ばせない（A 2026-10-16：条件を外しても緑だった）
    // しらべ直すと場所は空に戻る。返事がまた打ち切りでも、同じ県を選び直してボタンが出てはいけない
    await waitFor(() => expect(screen.getAllByTestId('nta-row').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: /^岐阜県/ }));
    expect(screen.getAllByTestId('nta-place-set')[0].textContent).toContain('岐阜県');
    expect(screen.queryByTestId('nta-truncated-retry')).toBeNull();
    expect(screen.queryByTestId('nta-truncated-pref')).toBeNull();
  });

  it('取り切れなかった結果に目当ての県が無くても、47 都道府県から選んでしらべ直せる（お客さまの県が先頭・打たせない）', async () => {
    await mountWith(MINATO, { homeAddress: '愛知県名古屋市南区〇〇町1' }, { truncated: true, totalCount: 2500 });
    const sel = screen.getByTestId('nta-truncated-pref');
    const opts = selectMenuValues(sel).filter(Boolean);
    expect(opts).toHaveLength(47);
    expect(opts[0]).toBe('23');
    fireEvent.change(sel, { target: { value: '47' } });
    await waitFor(() => expect(companySearch).toHaveBeenLastCalledWith(expect.objectContaining({ prefecture: '47' })));
  });

  it('取り切れたときは県の選び直しを出さない', async () => {
    await mountWith(MINATO);
    expect(screen.queryByTestId('nta-truncated-pref')).toBeNull();
  });
});

describe('種類でしぼる（大王 10-17: 前株・後株・前有・後有・前合・後合）—— 押すまで何も落とさない', () => {
  const k = (no: string, type: string | null, position: 'PRE' | 'POST' | null, pref = '神奈川県', city = '横浜市中区') =>
    item(no, 'デモ商事', { type, position, prefectureName: pref, cityName: city });
  const MIX = [
    k('7000000000001', 'KK', 'PRE'), k('7000000000002', 'KK', 'PRE', '神奈川県', '平塚市'), k('7000000000003', 'KK', 'POST'),
    k('7000000000004', 'YK', 'PRE'), k('7000000000005', 'YK', 'PRE', '東京都', '港区'), k('7000000000006', 'GD', 'POST'),
    k('7000000000007', null, null, '東京都', '港区'),
  ];
  const kindChips = () => screen.queryAllByTestId('nta-kind-option').map((e) => e.textContent?.replace('✕', ''));

  it('🔴 釦は件数つき・客の言った種類が緑で先頭。押すまで 7 件全部出る', async () => {
    await mountWith(MIX, {}, { query: { raw: 'デモ商事株式会社', type: 'KK', position: 'POST', core: 'デモ商事', number: null } });
    expect(kindChips()).toEqual(['後株1', '前株2', '前有2', '後合1', '種類なし1']);
    expect(screen.getAllByTestId('nta-kind-option')[0].hasAttribute('data-said')).toBe(true);
    expect(rows()).toHaveLength(7);
  });

  it('前株と後株の両方を押せる（客が「株」とだけ言ったとき）。場所の件数は種類で絞った後・もう一度押すと外れる', async () => {
    await mountWith(MIX);
    fireEvent.click(screen.getByRole('button', { name: /^前株/ }));
    expect(rows()).toHaveLength(2);
    expect(placeChips()).toEqual(['神奈川県2']);
    fireEvent.click(screen.getByRole('button', { name: /^後株/ }));
    expect(rows()).toHaveLength(3);
    expect(screen.getByTestId('nta-summary').textContent).toContain('→ しぼって 3 件');
    fireEvent.click(screen.getByRole('button', { name: /^前株/ }));
    expect(rows()).toHaveLength(1);
    fireEvent.click(screen.getByTestId('nta-kind-clear'));
    expect(rows()).toHaveLength(7);
    expect(companySearch).toHaveBeenCalledTimes(1);
  });

  it('種類の件数は場所で絞った後（東京都を押すと 前有1・種類なし1 だけ）', async () => {
    await mountWith(MIX);
    fireEvent.click(screen.getByRole('button', { name: /^東京都/ }));
    expect(kindChips()).toEqual(['前有1', '種類なし1']);
  });

  it('🔴 押した種類が場所で消えても釦は 0 件で残り、外せる（Codex #887 P2）', async () => {
    await mountWith(MIX);
    fireEvent.click(screen.getByRole('button', { name: /^前株/ }));
    fireEvent.click(screen.getByRole('button', { name: /^前有/ }));
    fireEvent.click(screen.getByRole('button', { name: /^東京都/ }));
    expect(kindChips()).toEqual(['前株0', '前有1', '種類なし1']); // 既定の照会は前株（said が先頭）
    fireEvent.click(screen.getByRole('button', { name: /^前有/ }));
    expect(screen.queryAllByTestId('nta-row')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /^前株/ }));
    expect(rows()).toHaveLength(2);
  });

  it('5 件以内・種類が 1 つだけのときは釦を出さない', async () => {
    await mountWith(MIX.slice(0, 5));
    expect(screen.queryByTestId('nta-kind-strip')).toBeNull();
    cleanup();
    await mountWith([0, 1, 2, 3, 4, 5].map((i) => k(`800000000000${i}`, 'KK', 'PRE')));
    expect(screen.queryByTestId('nta-kind-strip')).toBeNull();
  });
});

describe('頁送り・インボイス照会 —— 表示中の頁だけ 10 件ずつ・番号ごとに覚える', () => {
  const many = Array.from({ length: 25 }, (_, i) => item(String(5000000000000 + i), `株式会社ソレイユ${i}`, { core: `ソレイユ${i}`, match: 'PARTIAL' }));

  it('1 頁 12 行で固定。25 件なら 3 頁（12・12・1）', async () => {
    await mountWith(many);
    expect(rows()).toHaveLength(12);
    fireEvent.click(within(screen.getByTestId('nta-pager')).getByRole('button', { name: '3' }));
    expect(rows()).toHaveLength(1);
  });

  it('頁を移ると開いていた確認カードは閉じる（戻ってきても開いたまま残らない・#864 A P3）', async () => {
    await mountWith(many);
    fireEvent.click(screen.getAllByTestId('nta-use')[0]);
    expect(screen.getByTestId('nta-confirm')).toBeTruthy();
    const pager = () => within(screen.getByTestId('nta-pager'));
    fireEvent.click(pager().getByRole('button', { name: '2' }));
    expect(screen.queryByTestId('nta-confirm')).toBeNull();
    fireEvent.click(pager().getByRole('button', { name: '1' }));
    expect(screen.queryByTestId('nta-confirm')).toBeNull();
  });

  it('🔴 1 頁目の 12 件を 10＋2 件で照会。2 頁目も 10＋2。1 頁目へ戻っても引き直さない', async () => {
    await mountWith(many);
    await waitFor(() => expect(getRegistrations).toHaveBeenCalledTimes(2));
    expect(getRegistrations.mock.calls.map((c) => (c[0] as string[]).length)).toEqual([10, 2]);
    fireEvent.click(within(screen.getByTestId('nta-pager')).getByRole('button', { name: '2' }));
    await waitFor(() => expect(getRegistrations).toHaveBeenCalledTimes(4));
    fireEvent.click(within(screen.getByTestId('nta-pager')).getByRole('button', { name: '1' }));
    await new Promise((r) => setTimeout(r, 30));
    expect(getRegistrations).toHaveBeenCalledTimes(4);
  });

  it('照会が失敗しても行は使える（札が「未照会」になるだけ）', async () => {
    getRegistrations.mockRejectedValue(new Error('429'));
    const { onPick } = await mountWith([item('3180001100480', '株式会社ソレイユ')]);
    await waitFor(() => expect(screen.getByText('インボイス未照会')).toBeTruthy());
    fireEvent.click(screen.getByTestId('nta-use'));
    fireEvent.click(screen.getByTestId('nta-confirm-ok'));
    expect(onPick).toHaveBeenCalledWith('T3180001100480', expect.objectContaining({ source: 'nta' }));
  });
});

describe('確認カード —— 押すと何が起きるか見せてから記録', () => {
  it('🔴 「この番号を使う」→ 確認カード →「これで記録」で 1 回だけ onPick。客の名前を替えるのは既定で勾なし', async () => {
    const { onPick } = await mountWith([item('3180001100480', '株式会社ソレイユ', { name: '株式会社ソレイユ' })], { initialName: '(株)ソレイユ' });
    await waitFor(() => expect(within(rows()[0]).getByText(/登録済/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'この番号を使う' }));
    expect(onPick).not.toHaveBeenCalled();
    const card = screen.getByTestId('nta-confirm');
    expect(card.textContent).toContain('T3180001100480');
    expect((screen.getByTestId('nta-apply-name') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByTestId('nta-confirm-ok'));
    expect(onPick).toHaveBeenCalledTimes(1);
    const [number, meta] = onPick.mock.calls[0];
    expect(number).toBe('T3180001100480');
    expect(meta.officialName).toBeUndefined();
    expect(meta.verification.invoiceRegistrationStatus).toBe('VERIFIED_REGISTERED');
  });

  it('勾を付けたときだけ正式名を渡す', async () => {
    const { onPick } = await mountWith([item('3180001100480', '株式会社ソレイユ')], { initialName: 'ソレイユ' });
    fireEvent.click(screen.getByTestId('nta-use'));
    fireEvent.click(screen.getByTestId('nta-apply-name'));
    fireEvent.click(screen.getByTestId('nta-confirm-ok'));
    expect(onPick.mock.calls[0][1].officialName).toBe('株式会社ソレイユ');
  });

  it('住所が空の客は本店所在地を既定で入れる・住所がある客は入れない・住所を渡さない呼び出し側では行が出ない', async () => {
    const empty = await mountWith([item('3180001100480', '株式会社ソレイユ')], { currentAddress: '' });
    fireEvent.click(screen.getByTestId('nta-use'));
    expect((screen.getByTestId('nta-apply-address') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByTestId('nta-confirm-ok'));
    expect(empty.onPick.mock.calls[0][1].address).toBe('愛知県大府市1-1');
    cleanup();

    const filled = await mountWith([item('3180001100480', '株式会社ソレイユ')], { currentAddress: '名古屋市南区' });
    fireEvent.click(screen.getByTestId('nta-use'));
    expect((screen.getByTestId('nta-apply-address') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByTestId('nta-confirm-ok'));
    expect(filled.onPick.mock.calls[0][1].address).toBeUndefined();
    cleanup();

    await mountWith([item('3180001100480', '株式会社ソレイユ')]);
    fireEvent.click(screen.getByTestId('nta-use'));
    expect(screen.queryByTestId('nta-apply-address')).toBeNull();
  });

  it('🔴 法人番号はあるがインボイス未登録（VAXAL の形・10-23 大王「不印假号」）: 使う釦を出さず理由を書く。Enter でも確認カードを開かない', async () => {
    getRegistrations.mockImplementation((async (numbers: string[]) =>
      ({ data: { results: numbers.map((n) => regStatus(n, { registered: false })), lastUpdateDate: '' } })) as never);
    const { onPick } = await mountWith([item('2020001162686', '株式会社ＶＡＸＡＬ')], { initialName: '株式会社ＶＡＸＡＬ' });
    await waitFor(() => expect(screen.getByTestId('nta-unregistered-text')).toBeTruthy());
    expect(screen.queryByTestId('nta-use')).toBeNull();
    expect(screen.queryByRole('button', { name: '未登録のまま使う' })).toBeNull();
    expect(screen.getByTestId('nta-row-note').getAttribute('title'))
      .toContain('法人番号はありますが、インボイス（適格請求書）の登録はありません');
    expect(screen.getByTestId('nta-row-note').textContent).toBe('伝票に使えません');
    fireEvent.keyDown(screen.getByTestId('nta-rows'), { key: 'Enter' });
    expect(screen.queryByTestId('nta-confirm')).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
  });

  it('失効・取消の行も使う釦を出さない', async () => {
    getRegistrations.mockImplementation((async (numbers: string[]) =>
      ({ data: { results: numbers.map((n) => regStatus(n, { registered: false, process: '03', expireDate: '2025-03-31' })), lastUpdateDate: '' } })) as never);
    await mountWith([item('3180001100480', '株式会社ソレイユ')]);
    await waitFor(() => expect(screen.getByTestId('nta-row-note').getAttribute('title')).toContain('失効・取消'));
    expect(screen.queryByTestId('nta-use')).toBeNull();
  });

  it('照会が返る前（登録状況が不明）は「この番号を使う」で確認カードを開ける（未確認で記録）', async () => {
    getRegistrations.mockImplementation((() => new Promise(() => {})) as never);
    const { onPick } = await mountWith([item('3180001100480', '株式会社ソレイユ')]);
    fireEvent.click(screen.getByTestId('nta-use'));
    fireEvent.click(screen.getByTestId('nta-confirm-ok'));
    expect(onPick.mock.calls[0][1].verification.invoiceRegistrationStatus).toBe('UNVERIFIED');
  });

  it('確認カードが開いている間の Escape はカードだけを閉じる（全画面は閉じない）', async () => {
    const { onClose } = await mountWith([item('3180001100480', '株式会社ソレイユ')]);
    fireEvent.click(screen.getByTestId('nta-use'));
    fireEvent.keyDown(screen.getByTestId('nta-confirm-ok'), { key: 'Escape' });
    expect(screen.queryByTestId('nta-confirm')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('↓ で行を選び、Enter で確認カード', async () => {
    await mountWith(QUORE);
    const list = screen.getByTestId('nta-rows');
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(rows()[1].getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(list, { key: 'Enter' });
    expect(within(rows()[1]).getByTestId('nta-confirm')).toBeTruthy();
  });
});

describe('当店のお客様が使っている番号・番号で引く・見つからない', () => {
  it('緑の帯の「この番号を使う」は 1 回で記録（照会を 1 件だけ引いて状態を付ける）', async () => {
    companySearch.mockResolvedValue({ data: result(QUORE, { known: [
      { registrationNumber: 'T3180001100480', name: '(株)ソレイユ', address: '愛知県大府市', customers: 3, lastVerifiedAt: '2026-10-13T10:00:00' },
    ] }) } as never);
    const { onPick } = mount();
    const banner = await screen.findByTestId('nta-known');
    expect(banner.textContent).toContain('当店 3 人が使用');
    getRegistrations.mockClear();
    fireEvent.click(within(banner).getByRole('button', { name: 'この番号を使う' }));
    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
    expect(onPick.mock.calls[0][0]).toBe('T3180001100480');
  });

  it('番号で引いて国税庁に無ければ、その番号をそのまま記録できる（Q-07）', async () => {
    companySearch.mockResolvedValue({ data: result([], { query: { raw: 'T9999999999999', number: 'T9999999999999' } }) } as never);
    getRegistrations.mockResolvedValue({ data: { results: [], lastUpdateDate: '' } } as never);
    const { onPick } = mount({ initialName: 'T9999999999999' });
    fireEvent.click(await screen.findByRole('button', { name: /T9999999999999 を記録/ }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('T9999999999999', expect.objectContaining({ source: 'manual' })));
  });

  it('🔴 手入力の番号が国税庁に無い（Q-07）: 記録はする・状態は VERIFIED_NOT_FOUND・「伝票には印刷しません」と書いてある', async () => {
    getRegistrations.mockImplementation((async (numbers: string[]) =>
      ({ data: { results: numbers.map((n) => regStatus(n, { registered: false })), lastUpdateDate: '' } })) as never);
    const { onPick } = mount({ initialName: 'ミナト商店' });
    await screen.findByTestId('nta-not-found');
    expect(screen.getByText(/お客様の申告として記録できます.*伝票には印刷しません/)).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: '番号を直接入力' }), { target: { value: 'T2020001162686' } });
    fireEvent.click(screen.getByRole('button', { name: 'そのまま記録' }));
    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
    expect(onPick.mock.calls[0][0]).toBe('T2020001162686');
    expect(onPick.mock.calls[0][1].verification.invoiceRegistrationStatus).toBe('VERIFIED_NOT_FOUND');
  });

  it('名前で 0 件なら個人事業主の案内。手入力の番号は確認なしで 1 回で記録', async () => {
    const { onPick } = mount({ initialName: 'ミナト商店' });
    expect(await screen.findByTestId('nta-not-found')).toBeTruthy();
    expect(screen.getByTestId('nta-not-found').textContent).toContain('個人事業主');
    fireEvent.change(screen.getByRole('textbox', { name: '番号を直接入力' }), { target: { value: 'T9234567890123' } });
    fireEvent.click(screen.getByRole('button', { name: 'そのまま記録' }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('T9234567890123', expect.objectContaining({ source: 'manual' })));
  });

  it('壊れた 200 でも白画面にしない（案内を出し、手入力は使える）', async () => {
    companySearch.mockResolvedValue({ data: { nope: true } } as never);
    mount();
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('textbox', { name: '番号を直接入力' })).toBeTruthy();
  });
});

describe('v7 の確認カード・游標', () => {
  it('確認カードに本店所在地を出す。名前の本体が同じで種類だけ違えば「会社名は同じ・種類の書き方だけ違います」', async () => {
    await mountWith([item('3180001100480', 'ソレイユ株式会社', { position: 'POST' })], { initialName: '(株)ソレイユ' });
    fireEvent.click(screen.getByTestId('nta-use'));
    expect(screen.getByTestId('nta-confirm-place').textContent).toContain('愛知県大府市1-1');
    expect(screen.getByTestId('nta-confirm-same-core').textContent).toContain('会社名は同じ・種類の書き方だけ違います');
    expect((screen.getByTestId('nta-apply-name') as HTMLInputElement).checked).toBe(false);
  });

  it('本体が違えば「名前がお客様と違います」（同じとは言わない）', async () => {
    await mountWith([item('1000000000003', '株式会社ソレイユ設計', { core: 'ソレイユ設計', match: 'PARTIAL' })]);
    fireEvent.click(screen.getByTestId('nta-use'));
    expect(screen.queryByTestId('nta-confirm-same-core')).toBeNull();
    expect(screen.getByTestId('nta-confirm').textContent).toContain('名前がお客様と違います');
  });

  it('1 件だけなら「この番号を使う」に游標（Enter 2 回で記録）', async () => {
    await mountWith([item('3180001100480', '株式会社ソレイユ')]);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('nta-use')));
  });

  it('🔴 国税庁に無ければ T 番号の欄を黄色にして游標を置く', async () => {
    mount({ initialName: 'ミナト商店' });
    await screen.findByTestId('nta-not-found');
    expect(screen.getByTestId('nta-manual').hasAttribute('data-hot')).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '番号を直接入力' })));
  });
});

describe('旧番号の掃除・番号を消す・免責文', () => {
  it('旧番号の掃除は既定オフ。✓を付けたときだけ cleanedName が渡る', async () => {
    const { onPick } = await mountWith([item('3180001100480', '株式会社ソレイユ')], { initialName: '株式会社ソレイユ T3180001100480' });
    const strip = screen.getByRole('checkbox', { name: /旧番号を外して/ }) as HTMLInputElement;
    expect(strip.checked).toBe(false);
    fireEvent.click(strip);
    fireEvent.click(screen.getByTestId('nta-use'));
    fireEvent.click(screen.getByTestId('nta-confirm-ok'));
    expect(onPick.mock.calls[0][1].cleanedName).toBe('株式会社ソレイユ');
  });

  it('今の番号があり onClear を渡したときだけ「番号を消す」', () => {
    const onClear = vi.fn();
    mount({ currentValue: 'T1', onClear });
    fireEvent.click(screen.getByTestId('nta-clear'));
    expect(onClear).toHaveBeenCalledTimes(1);
    cleanup();
    mount({ onClear });
    expect(screen.queryByTestId('nta-clear')).toBeNull();
  });

  it('国税庁の免責文 2 つは日本語のまま（中文表示でも）', () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    mount();
    expect(screen.getByText(DISCLAIMER_CORPORATE_NUMBER)).toBeTruthy();
    expect(screen.getByText(DISCLAIMER_QUALIFIED_INVOICE)).toBeTruthy();
  });
});

describe('visible dismissal and return to the actual registration trigger', () => {
  it.each(['Escape', 'close button', 'backdrop'] as const)('%s returns focus without adopting a number', async (route) => {
    const onPick = vi.fn();
    function Harness() {
      const [open, setOpen] = useState(false);
      return <>
        <InvoiceRegistrationBadge state={{ kind: 'none' }} onClick={() => setOpen(true)} />
        {open && <InvoiceRegistrationPicker initialName="株式会社テスト商事" onPick={onPick} onClose={() => setOpen(false)} />}
      </>;
    }
    const { container } = render(<Harness />);
    const trigger = screen.getByRole('button');
    fireEvent.click(trigger);
    const search = screen.getByDisplayValue('株式会社テスト商事');
    search.focus();
    expect(screen.getAllByRole('button', { name: '閉じる' })).toHaveLength(1);
    await act(async () => {
      if (route === 'Escape') fireEvent.keyDown(search, { key: 'Escape' });
      else if (route === 'close button') fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
      else fireEvent.click(container.querySelector('.system-modal__backdrop')!);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe('PR #864 審査の指摘', () => {
  const OLD_ONLY = () => [item('3180001100480', null as unknown as string, {
    oldName: '株式会社旧ソレイユ', streetNumber: '旧所在地 9-9', match: 'OLD_NAME',
  })];

  it('🔴 旧名称でしか当たらなかった行は、照会で返った現行の名前・住所を写す（旧商号・旧所在地を写さない）', async () => {
    getRegistrations.mockImplementation((async (numbers: string[]) => ({ data: { results: numbers.map((n) =>
      regStatus(n, { name: '株式会社ソレイユ新', address: '愛知県大府市2-2' })) } })) as never);
    const { onPick } = await mountWith(OLD_ONLY(), { currentAddress: '', initialName: '株式会社旧ソレイユ' });
    await waitFor(() => expect(getRegistrations).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('nta-use').textContent).toBe('この番号を使う'));
    fireEvent.click(screen.getByTestId('nta-use'));
    fireEvent.click(screen.getByTestId('nta-apply-name'));
    fireEvent.click(screen.getByTestId('nta-confirm-ok'));
    expect(onPick.mock.calls[0][1].officialName).toBe('株式会社ソレイユ新');
    expect(onPick.mock.calls[0][1].address).toBe('愛知県大府市2-2');
  });

  it('旧名称の行で照会が失敗したら、名前・住所は写さない（番号だけ記録できる）', async () => {
    getRegistrations.mockRejectedValue(new Error('down'));
    const { onPick } = await mountWith(OLD_ONLY(), { currentAddress: '' });
    await waitFor(() => expect(getRegistrations).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('nta-use'));
    expect(screen.queryByTestId('nta-apply-address')).toBeNull();
    expect(screen.queryByTestId('nta-apply-name')).toBeNull();
    fireEvent.click(screen.getByTestId('nta-confirm-ok'));
    expect(onPick.mock.calls[0][1].address).toBeUndefined();
    expect(onPick.mock.calls[0][1].officialName).toBeUndefined();
  });

  it('「›」で頁を移ると游標も新しい頁の先頭へ移る（前の頁の見えない行を Enter で開かない）', async () => {
    const many = Array.from({ length: 14 }, (_, i) => item(String(3000000000000 + i), `株式会社ソレイユ${i}`, { match: 'PARTIAL', core: `ソレイユ${i}` }));
    await mountWith(many);
    fireEvent.click(screen.getByText('›'));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0].getAttribute('aria-current')).toBe('true');
  });
});

describe('検査用数字（裁定 158〔仮番〕）', () => {
  it('🔴 形は合っても検査用数字が違う番号は記録させず、打ち間違いを案内する（10-30 T2810… → T2801…）', async () => {
    const { onPick } = mount({ initialName: 'ミナト商店' });
    await screen.findByTestId('nta-not-found');
    fireEvent.change(screen.getByRole('textbox', { name: '番号を直接入力' }), { target: { value: 'T2801754663577' } });
    expect(screen.getByTestId('nta-manual-check-digit').textContent).toContain('検査用数字');
    expect((screen.getByRole('button', { name: 'そのまま記録' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: '番号を直接入力' }), { target: { value: 'T2810754663577' } });
    expect(screen.queryByTestId('nta-manual-check-digit')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'そのまま記録' }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('T2810754663577', expect.objectContaining({ source: 'manual' })));
  });
});
