// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { MemoryRouter } from 'react-router-dom';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import type { CustomerSearchDropdownHandle } from './CustomerSearchDropdown';
import { idDocumentApi } from '../api/idDocuments';
import { customerApi } from '../api/customers';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCustomerHistoryPanelStore } from '../stores/useCustomerHistoryPanelStore';
import type { Customer } from '../types';

beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => { values.set(key, value); },
        removeItem: (key: string) => { values.delete(key); },
        clear: () => values.clear(),
      },
    });
  }
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia;
});

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 9 });
  vi.spyOn(customerApi, 'listContacts').mockResolvedValue({ data: [] } as never);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const base = { id: 1, name: '合成検証客', plateNo: '8888', region: '', features: '',
  phone: '000-0000-0000', plateRegion: '横浜', plateClass: '100', plateKana: 'あ',
  counterEvidence: { hasFrontImage: true, hasBackImage: false, phonePresent: true,
    reusableFrontLive: true, reusableFrontTest: true, requiresContact: false } } as Customer;
const payload = { data: { mime: 'image/png', imageBase64: 'AQ==' } } as Awaited<ReturnType<typeof idDocumentApi.getSideImage>>;
function show(customer: Customer = base) {
  const onSelect = vi.fn();
  // 「詳細」は顧客詳細（useNavigate を使う）を開くので Router の中で描く
  return { ...render(<MemoryRouter><CustomerSearchDropdown results={[customer]} onSelect={onSelect}
    visible loading={false} counterTestMode={false} /></MemoryRouter>), onSelect };
}

describe('承認済み候補一覧の証明書・電話・独立拡大', () => {
  it('候補の時点で実際のFRONTを読み、電話を直接表示する', async () => {
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    show();
    await waitFor(() => expect(get).toHaveBeenCalledWith(1, 'FRONT', undefined, expect.any(AbortSignal), true));
    const image = await screen.findByAltText('合成検証客の本人証明書');
    expect(screen.getByText('000-0000-0000')).toBeTruthy();
    fireEvent.load(image);
    expect(screen.getByText('そのまま確認できます')).toBeTruthy();
  });

  // 🔴 診断 11-14 UX-019: 1 文字打つごとに searchKey が進み、同じ客の小図の要求を取り消して取り直していた（取消 380 回）
  it('🔴 検索を打ち直しても、同じ客の小図の要求を取り消さず取り直さない。読めた小図は消えない', async () => {
    let resolve!: (value: typeof payload) => void;
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockImplementation(() => new Promise(r => { resolve = r; }));
    const props = { results: [base], onSelect: vi.fn(), visible: true, loading: false, counterTestMode: false, searchKey: 1 };
    const { rerender } = render(<MemoryRouter><CustomerSearchDropdown {...props} /></MemoryRouter>);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    const signal = get.mock.calls[0][3] as AbortSignal;
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} searchKey={2} /></MemoryRouter>);
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} searchKey={3} /></MemoryRouter>);
    expect(signal.aborted, '打ち直しで読み込み中の小図を取り消さない').toBe(false);
    await act(async () => { resolve(payload); });
    expect(await screen.findByAltText('合成検証客の本人証明書')).toBeTruthy();
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} searchKey={4} /></MemoryRouter>);
    expect(screen.getByAltText('合成検証客の本人証明書'), '読めた小図は打ち直しで消えない').toBeTruthy();
    expect(get).toHaveBeenCalledTimes(1);
  });

  // 🔴 本番 11-17 UX-019 再発: 255 回全部取消・成功 0。打つたびに useCustomerSearch が loading=true にし、
  // 一覧が「検索中」の面に替わって候補行ごと外れ、行の後始末が小図の要求を abort していた（#1677 の試験は loading=false 固定で見逃した）
  it('🔴 打つたびの「検索中」で候補行が一度外れても、小図の要求を取り消さず、結果が戻ったら同じ要求の小図を出す', async () => {
    let resolve!: (value: typeof payload) => void;
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockImplementation(() => new Promise(r => { resolve = r; }));
    const props = { results: [base], onSelect: vi.fn(), visible: true, counterTestMode: false };
    const { rerender } = render(<MemoryRouter><CustomerSearchDropdown {...props} loading={false} searchKey={1} /></MemoryRouter>);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    const signal = get.mock.calls[0][3] as AbortSignal;
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} loading searchKey={2} /></MemoryRouter>);
    expect(signal.aborted, '「検索中」で行が外れても読み込み中の小図を取り消さない').toBe(false);
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} loading={false} searchKey={2} /></MemoryRouter>);
    await act(async () => { resolve(payload); });
    expect(await screen.findByAltText('合成検証客の本人証明書')).toBeTruthy();
    expect(get, '戻った行は同じ要求を使い、取り直さない').toHaveBeenCalledTimes(1);
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} loading searchKey={3} /></MemoryRouter>);
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} loading={false} searchKey={3} /></MemoryRouter>);
    expect(screen.getByAltText('合成検証客の本人証明書'), '読めた小図は「検索中」を挟んでもすぐ出る').toBeTruthy();
    expect(get).toHaveBeenCalledTimes(1);
  });

  // 🔴 UX-019 の鍵（imageScope）から customer.updatedAt を落とすと、档案を直した客の小図が古いまま残る（A 審 #1677 M2）
  it('🔴 同じ客でも档案の更新（updatedAt）が進めば、小図を取り直す', async () => {
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    const before = { ...base, updatedAt: '2026-11-15T10:00:00' };
    const props = { onSelect: vi.fn(), visible: true, loading: false, counterTestMode: false, searchKey: 1 };
    const { rerender } = render(<MemoryRouter><CustomerSearchDropdown {...props} results={[before]} /></MemoryRouter>);
    expect(await screen.findByAltText('合成検証客の本人証明書')).toBeTruthy();
    expect(get).toHaveBeenCalledTimes(1);
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} results={[{ ...before, updatedAt: '2026-11-16T09:00:00' }]} /></MemoryRouter>);
    await waitFor(() => expect(get, '档案が更新されたら同じ客でも取り直す').toHaveBeenCalledTimes(2));
  });

  // 🔴 大王 2026-10-24 問答卡「点哪里都选客」（7445 の行で写しを押すと拡大が開き選べなかった・本番 14:18:30〜44）
  it('🔴 小図は押せば客を選ぶ（拡大の弹窗は開かない）。拡大は hover の間だけで、原図は取らない', async () => {
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    const { onSelect } = show();
    const image = await screen.findByAltText('合成検証客の本人証明書');
    fireEvent.load(image);
    fireEvent.mouseEnter(screen.getByTestId('candidate-id-thumb'));
    expect(screen.getByTestId('candidate-hover-preview')).toBeTruthy();
    fireEvent.pointerDown(image); fireEvent.mouseDown(image); fireEvent.click(image);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ id: 1 });
    expect(get.mock.calls.every(call => call[4] === true)).toBe(true);
  });

  it('電話の空欄には空行を作らず、確認時に電話を確認する状態を示す', async () => {
    vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    show({ ...base, phone: null, counterEvidence: { ...base.counterEvidence, phonePresent: false } });
    fireEvent.load(await screen.findByAltText('合成検証客の本人証明書'));
    expect(screen.getByText('確認時に電話を確認')).toBeTruthy();
    expect(document.querySelector('[data-candidate-phone]')).toBeNull();
  });

  it('403・画像破損を未存や免掃可能と偽らず、選客操作は残す', async () => {
    vi.spyOn(idDocumentApi, 'getSideImage').mockRejectedValue({ response: { status: 403 } });
    show();
    await screen.findByText('証明書画像を表示できません（未登録とは限りません）');
    expect(screen.queryByText('そのまま確認できます')).toBeNull();
    expect(screen.queryByText('証明書未保存')).toBeNull();
    // 行のどこを押しても選べる（素の「顧客を選択」釦は置かない・Q-20261008-05）
    expect(screen.queryByRole('button', { name: '顧客を選択' })).toBeNull();
    expect(screen.getByRole('button', { name: '合成検証客を選択' })).toBeTruthy();
  });

  it('会社の既定担当者を今回の司机と推測せず画像を読まない（法人は会社の段に写しを出さない・裁定 175）', async () => {
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    show({ ...base, corporate: true, primaryContactName: '既定担当者', primaryContactPhone: '000-0000-0001' });
    expect(await screen.findByTestId('candidate-driver-zero')).toBeTruthy();
    expect(get).not.toHaveBeenCalled();
    expect(screen.getByTestId('candidate-corp-badge')).toBeTruthy();
    expect(screen.queryByText('そのまま確認できます')).toBeNull();
    expect(screen.queryByText('000-0000-0001')).toBeNull();
  });

  it('普通の写真や紙のコピー済を証明書FRONT画像として表示しない', () => {
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    show({ ...base, idDocumentCopied: true, photo: 'data:image/png;base64,Ag==',
      counterEvidence: { hasFrontImage: false, hasBackImage: false, reusableFrontLive: false } });
    expect(get).not.toHaveBeenCalled();
    expect(screen.getByText('証明書未保存')).toBeTruthy();
    expect(screen.queryByAltText('合成検証客の本人証明書')).toBeNull();
  });
});

// 🔴 大王 11-20 問答卡「做」（UX-019 の続き）: 車号を 1 字ずつ打つ間に一瞬だけ出た客の小図まで取りに行き、
// 次の 1 字で取り消していた（11-19 本番: 取消 187 回のうち 136 回がこれ）。取りに行くたびに後端は閲覧監査（VIEW）を 1 行書く。
// 候補が約 250ms 落ち着いてから取る ＝ 一瞬だけ出た客は要求も監査も残さない。
describe('候補の小図は一覧が落ち着いてから取る（大王 2026-11-20）', () => {
  const other = (id: number, name: string) => ({ ...base, id, name }) as Customer;
  const props = { onSelect: vi.fn(), visible: true, counterTestMode: false };
  afterEach(() => { vi.useRealTimers(); });

  it('🔴 車号を続けて打つ間に一瞬だけ出た客の小図は取りに行かない。落ち着いた最後の客だけ 1 回取る', async () => {
    vi.useFakeTimers();
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    const { rerender } = render(<MemoryRouter><CustomerSearchDropdown {...props} results={[other(11, '途中客甲')]} loading={false} searchKey={1} /></MemoryRouter>);
    await act(async () => { vi.advanceTimersByTime(120); });
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} results={[other(11, '途中客甲')]} loading searchKey={2} /></MemoryRouter>);
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} results={[other(12, '途中客乙')]} loading={false} searchKey={2} /></MemoryRouter>);
    await act(async () => { vi.advanceTimersByTime(120); });
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} results={[other(12, '途中客乙')]} loading searchKey={3} /></MemoryRouter>);
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading={false} searchKey={3} /></MemoryRouter>);
    expect(get, '打っている途中の候補（甲・乙）は取りに行かない').not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(260); });
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(1, 'FRONT', undefined, expect.any(AbortSignal), true);
  });

  it('🔴 落ち着く前（約 250ms）は取らず、落ち着いたら取って小図を出す', async () => {
    vi.useFakeTimers();
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    render(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading={false} searchKey={1} /></MemoryRouter>);
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(get, '200ms ではまだ取らない').not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(60); });
    expect(get).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
    expect(await screen.findByAltText('合成検証客の本人証明書')).toBeTruthy();
  });

  it('🔴 落ち着く前に客を選んで一覧が閉じたら取りに行かない。取りに行った後に閉じたら取り消す', async () => {
    vi.useFakeTimers();
    let resolve!: (value: typeof payload) => void;
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockImplementation(() => new Promise(r => { resolve = r; }));
    const { rerender } = render(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading={false} searchKey={1} /></MemoryRouter>);
    await act(async () => { vi.advanceTimersByTime(100); });
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading={false} searchKey={1} visible={false} /></MemoryRouter>);
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(get, '落ち着く前に閉じた一覧の小図は取らない').not.toHaveBeenCalled();
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading={false} searchKey={1} /></MemoryRouter>);
    await act(async () => { vi.advanceTimersByTime(260); });
    expect(get).toHaveBeenCalledTimes(1);
    const signal = get.mock.calls[0][3] as AbortSignal;
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading={false} searchKey={1} visible={false} /></MemoryRouter>);
    expect(signal.aborted, '読み込み中に閉じたら取り消す').toBe(true);
    void resolve;
  });

  // #1775 A2 指摘 P3: 行が has() を見ずに毎回待つと、読み込み中に「検索中」を挟んだ行は要求が戻っても 250ms 小図が出ない
  it('🔴 読み込み中に「検索中」を挟んで付き直った行は待たずに要求へ乗る（要求が戻ればすぐ小図）', async () => {
    vi.useFakeTimers();
    let resolve!: (value: typeof payload) => void;
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockImplementation(() => new Promise(r => { resolve = r; }));
    const { rerender } = render(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading={false} searchKey={1} /></MemoryRouter>);
    await act(async () => { vi.advanceTimersByTime(260); });
    expect(get).toHaveBeenCalledTimes(1);
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading searchKey={2} /></MemoryRouter>);
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading={false} searchKey={2} /></MemoryRouter>);
    await act(async () => { resolve(payload); });
    expect(screen.queryByAltText('合成検証客の本人証明書'), '時計を進めなくても小図が出る').not.toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('🔴 読めなかった小図を付き直った行で取り直すときは、もう一度落ち着くのを待つ', async () => {
    vi.useFakeTimers();
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockRejectedValue(new Error('x'));
    const { rerender } = render(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading={false} searchKey={1} /></MemoryRouter>);
    await act(async () => { vi.advanceTimersByTime(260); });
    expect(get).toHaveBeenCalledTimes(1);
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading searchKey={2} /></MemoryRouter>);
    rerender(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading={false} searchKey={2} /></MemoryRouter>);
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(get, '読めなかった物はすぐには取り直さない').toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(60); });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('🔴 小図の枠は読み込みの前から同じ大きさで在る（遅れて出ても周りを動かさない・裁定 111）', async () => {
    vi.useFakeTimers();
    vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    const { container } = render(<MemoryRouter><CustomerSearchDropdown {...props} results={[base]} loading={false} searchKey={1} /></MemoryRouter>);
    const box = container.ownerDocument.querySelector('.customer-candidate-thumb');
    expect(box, '取りに行く前から枠が在る').toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(260); });
    vi.useRealTimers();
    await screen.findByAltText('合成検証客の本人証明書');
    expect(container.ownerDocument.querySelector('.customer-candidate-thumb'), '小図は同じ枠の中に入る').toBe(box);
  });
});

describe('車号で探したら、探した車号だけを見せる（大王 2026-11-04）', () => {
  it('🔴 档案 4298・探した 2026 の行は車牌に 2026 だけ。4298 はどこにも出ない', async () => {
    show({ ...base, plateNo: '4298', slipPlateNo: '2026', slipPlateLastUsedAt: '2026-11-04',
      slipPlateRegion: '湘南', slipPlateClass: '500', slipPlateKana: 'な' });
    const plate = await screen.findByTestId('candidate-plate');
    expect(plate.textContent).toContain('湘南');
    expect(plate.textContent).toContain('20-26');
    expect(plate.textContent).not.toContain('横浜');
    expect(document.body.textContent?.replace(/-/g, '')).not.toContain('4298');
  });

  it('🔴 合併前の档案の車号で当たった行（31 と 7317）: 車牌は 31。7317 と別の車の詳細は出さない', async () => {
    show({ ...base, plateNo: '7317', slipPlateNo: '31', matchedFormerIdentity: true, formerPlateNo: '31' });
    const plate = await screen.findByTestId('candidate-plate');
    expect(plate.textContent).toContain('31');
    expect(plate.textContent?.replace(/-/g, '')).not.toContain('7317');
    expect(plate.textContent).not.toContain('横浜');
  });

  it('🔴 0 で探して合併前の 0 で当たった行（東光金属 88-01）: 車牌は 0。8801 と別の車の詳細は出さない（大王 2026-11-06）', async () => {
    show({ ...base, plateNo: '8801', slipPlateNo: '0', matchedFormerIdentity: true, formerPlateNo: '0' });
    const plate = await screen.findByTestId('candidate-plate');
    expect(plate.textContent?.replace(/-/g, '')).not.toContain('8801');
    expect(plate.textContent).not.toContain('横浜');
  });

  it('陽性対照: 車号で探していない行は档案の車牌', async () => {
    show();
    const plate = await screen.findByTestId('candidate-plate');
    expect(plate.textContent?.replace(/-/g, '')).toContain('8888');
  });
});

describe('売り先の行は買取の証件案内を出さない（大王 2026-11-06 確認・裁定 46）', () => {
  const noDoc = { hasFrontImage: false, hasBackImage: false, phonePresent: true,
    reusableFrontLive: false, reusableFrontTest: false, requiresContact: false };
  function showWithContinue(customer: Customer) {
    return render(<MemoryRouter><CustomerSearchDropdown results={[customer]} onSelect={vi.fn()} onSelectAndContinue={vi.fn()}
      visible loading={false} counterTestMode={false} /></MemoryRouter>);
  }
  it.each([
    ['販売実績だけ（フラグ未設定）', { hasSales: true }],
    ['売り先フラグ', { isSalesPartner: true }],
  ])('🔴 %s: 「売」は出る・証件の読み取り案内と「未」は出ない', async (_label, flags) => {
    showWithContinue({ ...base, ...flags, idDocumentCopied: false, counterEvidence: noDoc } as Customer);
    await screen.findByTestId('candidate-plate');
    expect(screen.queryByTitle('売り先（販売の相手）')).not.toBeNull();
    expect(document.body.textContent).not.toContain('証明書を読み取り');
    expect(document.body.textContent).not.toContain('証明書未保存');
    expect(document.querySelector('.customer-candidate-select--scan')).toBeNull();
    expect(screen.queryByTitle('本人確認 未取得')).toBeNull();
  });
  it('陽性対照: 売り先でない個人は従来どおり読み取り案内と釦が出る', async () => {
    showWithContinue({ ...base, idDocumentCopied: false, counterEvidence: noDoc });
    await screen.findByTestId('candidate-plate');
    expect(screen.queryByTitle('売り先（販売の相手）')).toBeNull();
    expect(document.body.textContent).toContain('証明書を読み取り');
    expect(document.querySelector('.customer-candidate-select--scan')).not.toBeNull();
    expect(screen.queryByTitle('本人確認 未取得')).not.toBeNull();
  });
});

describe('法人は明示した担当者の保存資料だけを読む', () => {
  const driver = (id: number, name: string, phone: string | null) => ({ id, customerId: 1, name, phone,
    primary: id === 71, createdAt: '', updatedAt: '', counterEvidence: { hasFrontImage: true,
      hasBackImage: false, phonePresent: !!phone, frontMaterialLive: true, frontMaterialTest: true } });
  const cardIds = () => Array.from(screen.getByTestId('candidate-driver-strip').querySelectorAll('[data-last]'))
    .map(e => e.getAttribute('data-testid'));
  // hover の拡大は一覧の「保持」を取らない（焦点も動かさない）。検索・閲覧者・画像の失敗で消え、客は選ばれない
  it.each(['search', 'viewer', 'image-error'] as const)('hover の拡大は %s で消え、一覧を保持しない', async change => {
    vi.mocked(customerApi.listContacts).mockResolvedValue({ data: [driver(71, '合成司机A', null)] } as Awaited<ReturnType<typeof customerApi.listContacts>>);
    vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    const onEditingChange = vi.fn();
    const props = { results: [{ ...base, corporate: true }], onSelect: vi.fn(), visible: true,
      loading: false, counterTestMode: false, onEditingChange, searchKey: 1 };
    const { rerender } = render(<CustomerSearchDropdown {...props} />);
    const face = await screen.findByTestId('driver-face-71');
    fireEvent.mouseEnter(face);
    expect(screen.getByTestId('candidate-hover-preview')).toBeTruthy();
    expect(onEditingChange).not.toHaveBeenCalledWith(true);
    if (change === 'search') rerender(<CustomerSearchDropdown {...props} searchKey={2} />);
    else if (change === 'viewer') act(() => useAuthStore.setState({ operatorId: 10 }));
    else fireEvent.error(face.querySelector('img')!);
    expect(screen.queryByTestId('candidate-hover-preview')).toBeNull();
    if (change === 'image-error') expect(screen.getByTestId('driver-face-none-71'), '壊れた写しは「写しなし」の顔で名前だけで選べる').toBeTruthy();
    expect(props.onSelect).not.toHaveBeenCalled();
    expect(onEditingChange).not.toHaveBeenCalledWith(true);
  });

  it('主要担当者を自動選択せず、司機ごとの写しだけを読む。会社・司機の電話は候補に出さない', async () => {
    vi.mocked(customerApi.listContacts).mockResolvedValue({ data: [driver(71, '合成司机A', '000-0000-0071'), driver(72, '合成司机B', null)] } as Awaited<ReturnType<typeof customerApi.listContacts>>);
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    const { onSelect } = show({ ...base, corporate: true, primaryContactName: '合成司机A', primaryContactPhone: '会社默认电话' });
    await screen.findByTestId('driver-face-71');
    await screen.findByTestId('driver-face-72');
    // 大王 10-11「先看脸再选」: 司機の小図だけは選ぶ前に取る（各司機の写し・1 人 1 回）。会社の写しは取らない
    expect(get.mock.calls.length).toBeGreaterThan(0);
    expect(get.mock.calls.every(([customerId, side, contactId]) => customerId === 1 && side === 'FRONT' && [71, 72].includes(contactId as number))).toBe(true);
    expect(screen.getByTestId('candidate-driver-strip').querySelectorAll('[data-last="true"]'), '前回の司機が分からなければ印を付けない').toHaveLength(0);
    expect(screen.queryByText('000-0000-0071')).toBeNull();
    expect(screen.queryByText('会社默认电话')).toBeNull();
    expect(document.querySelector('[data-candidate-phone]')).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('司機は最近の順（大王 10-11「顺序反了」）。小図を押せば（続行の無い呼び出しでは）会社の行を選ぶ（10-24）', async () => {
    const older = { ...driver(71, '合成司机A', null), updatedAt: '2026-09-01T00:00:00' };
    const newer = { ...driver(72, '合成司机B', null), updatedAt: '2026-10-09T00:00:00' };
    vi.mocked(customerApi.listContacts).mockResolvedValue({ data: [older, newer] } as Awaited<ReturnType<typeof customerApi.listContacts>>);
    vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    const { onSelect } = show({ ...base, corporate: true });
    const first = await screen.findByTestId('driver-face-72');
    expect(cardIds()).toEqual(['candidate-driver-72', 'candidate-driver-71']);
    // 🔴 10-24「点哪里都选客」: 司機の小図を押せば選ぶ（拡大の弹窗は開かない）。拡大は hover の間だけ
    fireEvent.mouseEnter(first);
    expect(screen.getByTestId('candidate-hover-preview')).toBeTruthy();
    fireEvent.mouseLeave(first);
    expect(screen.queryByTestId('candidate-hover-preview')).toBeNull();
    fireEvent.mouseDown(first); fireEvent.click(first);
    expect(screen.queryByTestId('driver-face-zoom')).toBeNull();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ id: 1 });
  });

  it('🔴 「⋯」の札を開いて Escape を押すと札だけ畳み、候補の一覧は残す（もう一度で一覧を閉じる・#1264 Codex P2）', async () => {
    vi.mocked(customerApi.listContacts).mockResolvedValue({ data: [driver(71, '合成司机A', null)] } as Awaited<ReturnType<typeof customerApi.listContacts>>);
    vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    const onClose = vi.fn();
    render(<MemoryRouter><CustomerSearchDropdown results={[{ ...base, corporate: true }]} onSelect={vi.fn()}
      onClose={onClose} visible loading={false} counterTestMode={false} /></MemoryRouter>);
    fireEvent.click(await screen.findByTestId('candidate-driver-menu-71'));
    const menu = screen.getByTestId('candidate-driver-menu-list-71');
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByTestId('candidate-driver-menu-list-71'), '札は畳む').toBeNull();
    expect(onClose, '一覧は閉じない').not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('旧contacts无optional资格字段仍可列出，不以hasIdDocument冒充FRONT或免扫材料', async () => {
    vi.mocked(customerApi.listContacts).mockResolvedValue({ data: [{ ...driver(71, '合成旧司机', null), counterEvidence: undefined, hasIdDocument: true }] } as Awaited<ReturnType<typeof customerApi.listContacts>>);
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue(payload);
    show({ ...base, corporate: true });
    expect((await screen.findByTestId('candidate-driver-status-71')).textContent).toBe('証明書の読取が必要');
    expect(get).not.toHaveBeenCalled();
    expect(screen.getByTestId('driver-face-none-71')).toBeTruthy();
    expect(screen.queryByText('スキャン済み・そのまま署名')).toBeNull();
  });
});

describe('今回の車牌詳細で車号候補を絞る', () => {
  const matching = { ...base, id: 11, name: '相模の合成客', plateRegion: '相模', plateClass: '222', plateKana: 'あ' };
  const other = { ...base, id: 12, name: '湘南の合成客', plateRegion: '湘南', plateClass: '333', plateKana: 'い' };
  const details = { plateNo: '8888', plateRegion: '相模', plateClass: '222', plateKana: 'あ' };
  function candidates(plateFilter = details, results: Customer[] = [matching, other], selectedCustomerId?: number) {
    const onSelect = vi.fn();
    const props = { plateFilter, results, selectedCustomerId, onSelect, onNewCustomer: vi.fn(), visible: true, loading: false };
    return { ...render(<CustomerSearchDropdown {...props} />), onSelect };
  }

  it('同じ車号でも詳細が違う候補を外し、一人になっても自動選択しない', () => {
    const { onSelect } = candidates(details, [matching, other], other.id);
    expect(screen.getByText(matching.name)).toBeTruthy();
    expect(screen.queryByText(other.name)).toBeNull();
    expect(screen.getByText('絞込1件/2件')).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByText(matching.name));
    expect(onSelect).toHaveBeenCalledWith(matching);
  });

  it.each([
    ['地域', { plateRegion: '湘南' }],
    ['分類', { plateClass: '333' }],
    ['かな', { plateKana: 'い' }],
  ])('%sだけの確実な不一致も絞る', (_field, change) => {
    candidates(details, [matching, { ...matching, ...change, id: 12, name: other.name }]);
    expect(screen.queryByText(other.name)).toBeNull();
  });

  it('歴史資料の空欄・無効値や旧車号の別車詳細から不一致を推測しない', () => {
    const uncertain = [
      { ...other, id: 13, name: '詳細未記録', plateRegion: '', plateClass: '', plateKana: '' },
      { ...other, id: 14, name: '旧地域だけ', region: '湘南', plateRegion: undefined, plateClass: null, plateKana: null },
      { ...other, id: 15, name: '詳細未確定', plateRegion: '不明', plateClass: '3', plateKana: '?' },
      { ...other, id: 16, name: '旧車号検索の客', plateNo: '7777' },
    ] as Customer[];
    const { onSelect } = candidates(details, [matching, ...uncertain]);
    uncertain.forEach(c => expect(screen.getByText(c.name)).toBeTruthy());
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('空欄や入力途中は条件にせず、明示クリアで候補を戻す', () => {
    const initial = { plateNo: '8888', plateRegion: '', plateClass: '2', plateKana: '' };
    const { rerender, onSelect } = candidates(initial);
    expect(screen.getByText(other.name)).toBeTruthy();
    rerender(<CustomerSearchDropdown {...{ plateFilter: details }} results={[matching, other]} onSelect={onSelect} visible loading={false} />);
    expect(screen.queryByText(other.name)).toBeNull();
    rerender(<CustomerSearchDropdown {...{ plateFilter: { ...initial, plateClass: '' } }} results={[matching, other]} onSelect={onSelect} visible loading={false} />);
    expect(screen.getByText(other.name)).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('一致する候補が無いとき新規登録の出口を残す', () => {
    candidates(details, [other]);
    expect(screen.queryByText(other.name)).toBeNull();
    expect(screen.getByRole('button', { name: /新規顧客を登録/ })).toBeTruthy();
  });

  it('🔴 0号は車の照合に使わない＝車牌詳細で絞らず全員出す（大王 10-12「0号客人一个都查不出来」）', () => {
    // 車牌詳細が食い違っていても 0 号では落とさない（以前は 0 号だと候補が 1 人も出なかった）
    candidates({ ...details, plateNo: '0' }, [{ ...matching, plateNo: '0' }, { ...other, plateNo: '0', plateRegion: '横浜' }]);
    expect(screen.getByText(matching.name)).toBeTruthy();
    expect(screen.getByText(other.name)).toBeTruthy();
  });

  it('詳細変更後は古い高亮や空一覧の鍵盤選択を引き継がない', () => {
    const ref = createRef<CustomerSearchDropdownHandle>();
    const onSelect = vi.fn();
    const props = { ref, results: [matching, other], onSelect, visible: true, loading: false, selectedCustomerId: other.id };
    const { rerender } = render(<CustomerSearchDropdown {...props} {...{ plateFilter: { plateNo: '8888' } }} />);
    act(() => ref.current!.navigateDown());
    rerender(<CustomerSearchDropdown {...props} {...{ plateFilter: details }} />);
    act(() => ref.current!.selectHighlighted());
    expect(onSelect).not.toHaveBeenCalled();
    act(() => ref.current!.navigateDown());
    rerender(<CustomerSearchDropdown {...props} {...{ plateFilter: { ...details, plateRegion: '横浜' } }} />);
    act(() => ref.current!.selectHighlighted());
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('候補行の操作（Q-20261008-05）', () => {
  // AnchoredOverlay は寸法が 0 の錨を「画面外」とみなして閉じる。jsdom は全部 0 なので寸法を与える
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      { x: 0, y: 0, top: 0, left: 0, right: 1024, bottom: 768, width: 1024, height: 768, toJSON: () => ({}) } as DOMRect);
  });
  it('🔴 行のどこを押しても選ばれ、素の「顧客を選択」釦は無い', () => {
    const { onSelect } = show();
    expect(screen.queryByText('顧客を選択')).toBeNull();
    fireEvent.mouseDown(screen.getByText('合成検証客'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(screen.getByText('000-0000-0000'));
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('🔴 編集・削除の小釦は選ばない', () => {
    (Element.prototype as { scrollTo?: unknown }).scrollTo = vi.fn();
    const { onSelect } = show();
    const edit = document.querySelector('.customer-candidate-actions button[title="特徴・メモ・写真を編集"], .customer-candidate-actions button') as HTMLElement;
    fireEvent.mouseDown(edit); fireEvent.click(edit);
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('.customer-candidate-actions button'));
    buttons.forEach(b => { fireEvent.mouseDown(b); fireEvent.click(b); });
    expect(onSelect).not.toHaveBeenCalled();
  });

  // 🔴 大王 2026-10-24 問答卡「点哪里都选客」: 車牌の札・実績の数字も押せば選ぶ。車牌を直すのは「編集」の中、
  //    全履歴の窓は右の「履歴」釦（Q-20261008-05 の「車牌の小卡で弹窗」を覆す）
  it('🔴 車牌の札を押すと<b>その候補</b>を選び、車牌詳細の弹窗は開かない', () => {
    const other = { ...base, id: 2, name: '別の候補客', plateNo: '9999', plateRegion: '品川', plateClass: '300', plateKana: 'い' };
    const onSelect = vi.fn();
    render(<CustomerSearchDropdown results={[base, other]} onSelect={onSelect} visible loading={false} counterTestMode={false} />);
    fireEvent.mouseDown(screen.getAllByTestId('candidate-plate')[1]);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ id: 2 });
    expect(screen.queryAllByRole('group', { name: '車牌詳細' })).toHaveLength(0);
  });

  it('🔴 実績の数字を押すと選び、「履歴」釦は選ばずに全履歴の窓を出し入れする', () => {
    useCustomerHistoryPanelStore.setState({ customerId: null, open: false, collapsed: false });
    const { onSelect } = show({ ...base, totalTransactions: 3, totalAmount: 12345 });
    fireEvent.mouseDown(screen.getByText('¥12,345'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    const history = screen.getByTestId('candidate-open-history');
    fireEvent.mouseDown(history);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(useCustomerHistoryPanelStore.getState()).toMatchObject({ customerId: 1, open: true });
    fireEvent.mouseDown(history);
    expect(useCustomerHistoryPanelStore.getState().open).toBe(false);
  });

  it('取引の無い客には「履歴」釦を出さない', () => {
    show({ ...base, totalTransactions: 0, visitCount12m: 0 });
    expect(screen.queryByTestId('candidate-open-history')).toBeNull();
  });
});
