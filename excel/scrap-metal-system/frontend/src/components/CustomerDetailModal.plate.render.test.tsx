// @vitest-environment jsdom
//
// 顧客詳細の車牌（大王 2026-10-25 客户页改版 ④⑥・草稿 C）。
//
// 平時は款 2 の車牌の面だけ（選ぶ板は出さない）。「編集」を押すと同じ大きさの 4 格
// （地域 / 分類 / かな / 番号）になり、押した 1 つだけを下に開く（手機・PC 共通）。
// 選んだ値は下書きに入るだけで、送るのは「保存」の 1 回。
//
// 由来: 2026-08-16 方向 B（手機は畳む）。当時は PC で 3 つとも常に開いていたが、
// 只読が既定になったので PC も畳んだ形へ揃えた。
//
// ⚠️ jsdom はピクセルを測らない。ここで見るのは**何が描かれ、何が描かれないか**。

import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act, within } from '@testing-library/react';

const getDetailMock = vi.fn();
const updateMock = vi.fn();

vi.mock('../api/customers', () => ({
  customerApi: {
    getDetail: (...a: unknown[]) => getDetailMock(...a),
    update: (...a: unknown[]) => updateMock(...a),
    getTransactions: () => Promise.resolve({ data: { list: [], total: 0 } }),
    updatePhoto: () => Promise.resolve({ data: {} }),
  },
}));
vi.mock('../api/slips', () => ({ slipApi: { getById: () => Promise.resolve({ data: {} }) } }));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('../stores/useSlipTabStore', () => ({
  useSlipTabStore: Object.assign(() => vi.fn(), { getState: () => ({ addTabFromSlipCopy: vi.fn() }) }),
}));

import CustomerDetailModal from './CustomerDetailModal';
import { useLayoutStore } from '../stores/useLayoutStore';

/** matchMedia を差し替えて「手機かどうか」を切り替える。useIsMobile はこれを購読する。 */
let mobile = false;
beforeAll(() => {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {} unobserve() {} disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  // 地域を選ぶと「最近使った地域」を localStorage へ書く。jsdom には無いので用意する。
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, String(v)),
        removeItem: (k: string) => void store.delete(k),
        clear: () => store.clear(),
        key: (i: number) => [...store.keys()][i] ?? null,
        get length() { return store.size; },
      },
    });
  }
  window.matchMedia = ((query: string) => ({
    // useIsMobile は `(max-width: 767px)` を購読する
    matches: mobile && query.includes('max-width'),
    media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
});

function detail(over: Record<string, unknown> = {}) {
  return {
    data: {
      id: 42, name: 'アリル', plateNo: '8897',
      region: '横浜', plateRegion: '横浜', plateClass: '100', plateKana: 'え',
      features: '', photo: null, totalTransactions: 0, totalAmount: 0,
      ...over,
    },
  };
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  updateMock.mockReset();
  updateMock.mockResolvedValue({ data: {} });
  getDetailMock.mockReset();
});
afterEach(cleanup);

async function open(isMobile: boolean, over: Record<string, unknown> = {}) {
  mobile = isMobile;
  // useIsMobile の初期値は innerWidth を読む。matchMedia だけ差し替えると
  // 初回描画が PC 形になり、effect が直すまでの時間差でテストが揺れる。
  // 実機ではそもそも innerWidth が小さいので、こちらが実態に近い。
  Object.defineProperty(window, 'innerWidth', {
    configurable: true, value: isMobile ? 375 : 1280,
  });
  getDetailMock.mockResolvedValue(detail(over));
  // この2本は Escape を見ないので帳簿へは積まない（積むのは宿主の仕事）。
  // トークンだけ渡す — 積まれていない層は「最前面」にならないので Escape では閉じない
  render(<CustomerDetailModal customerId={42} onClose={() => {}} layerToken="test:customer" />);
  await screen.findByText('特徴メモ');
}

async function click(el: HTMLElement) {
  await act(async () => { fireEvent.click(el); });
}

async function startEdit() {
  await click(screen.getByTestId('customer-edit'));
}

/** 4 格のうち押せる 3 つ（地域・分類・かな）を見出しで引く（aria-label は「地域 横浜」の形）。 */
function cell(label: string): HTMLElement {
  const hits = screen.getAllByRole('button').filter(
    (b) => (b.getAttribute('aria-label') || '').startsWith(label)
  );
  expect(hits, `4 格の「${label}」が 1 つ`).toHaveLength(1);
  return hits[0];
}

describe('平時（只読）', () => {
  for (const isMobile of [true, false]) {
    it(`${isMobile ? '手機' : 'PC'}: 車牌の面だけで、4 格も選ぶ板も出ない`, async () => {
      await open(isMobile);
      expect(screen.getByTestId('customer-profile-card').textContent).toContain('横浜');
      expect(screen.queryByTestId('plate-edit-grid')).toBeNull();
      expect(screen.queryByText('湘南')).toBeNull();
      expect(screen.queryByPlaceholderText('1234')).toBeNull();
    });
  }
});

describe('「編集」: 4 格', () => {
  it('4 格（地域・分類・かな・番号）が出て、入っている値を名乗る', async () => {
    await open(true);
    await startEdit();
    expect(cell('地域').getAttribute('aria-label')).toBe('地域 横浜');
    expect(cell('分類').getAttribute('aria-label')).toBe('分類 100');
    expect(cell('かな').getAttribute('aria-label')).toBe('かな え');
    expect((screen.getByPlaceholderText('1234') as HTMLInputElement).value).toBe('8897');
  });

  it('空の項目は「未入力」と名乗り、点線の例示を出す', async () => {
    // 本番でいちばん多い形 — 8,932 人中ナンバー詳細が在るのは 85 人(1%)
    await open(true, { region: '', plateRegion: '', plateClass: '', plateKana: '' });
    await startEdit();
    expect(cell('地域').getAttribute('aria-label')).toBe('地域 未入力');
    expect(cell('地域').textContent).toContain('地名');
  });

  it('選択肢は 1 つも開いていない（PC でも畳む）', async () => {
    await open(false);
    await startEdit();
    expect(screen.queryByTestId('plate-edit-picker')).toBeNull();
    expect(screen.queryByText('湘南')).toBeNull();
    expect(screen.queryByText('分類番号')).toBeNull();
  });

  it('番号は全角も半角へ・数字だけ・4 桁まで', async () => {
    await open(false);
    await startEdit();
    const input = screen.getByPlaceholderText('1234') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { value: '１２a３４５' } }); });
    expect(input.value).toBe('1234');
  });
});

describe('「編集」: 格を押すと車牌詳細の大きい窓（裁定 233）', () => {
  const modal = () => screen.queryByTestId('plate-detail-modal');
  it('押した格の欄へ焦点が入る。もとの格は押下状態', async () => {
    await open(true);
    await startEdit();
    await click(cell('かな'));
    await waitFor(() => expect(modal()).toBeTruthy());
    await waitFor(() => expect(document.activeElement).toBe(within(modal()!).getByLabelText('かな')));
    expect(cell('かな').getAttribute('aria-pressed')).toBe('true');
  });

  it('🔴 Esc は大きい窓だけ閉じ、顧客の窓の編集は残る', async () => {
    await open(true);
    await startEdit();
    await click(cell('地域'));
    await waitFor(() => expect(modal()).toBeTruthy());
    await click(within(modal()!).getByText('湘南'));
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: 'Escape' }); });
    expect(modal()).toBeNull();
    expect(screen.getByTestId('customer-edit-save')).toBeTruthy();
    expect(cell('地域').getAttribute('aria-label')).toBe('地域 横浜');
  });

  it('取消は何も入れない', async () => {
    await open(true);
    await startEdit();
    await click(cell('地域'));
    await waitFor(() => expect(modal()).toBeTruthy());
    await click(within(modal()!).getByText('湘南'));
    await click(screen.getByTestId('plate-detail-modal-cancel'));
    expect(modal()).toBeNull();
    expect(cell('地域').getAttribute('aria-label')).toBe('地域 横浜');
  });

  it('「完了」で格に入るだけ。送るのは欄の「保存」の 1 回（地名は 2 列そろえる）', async () => {
    await open(true);
    await startEdit();
    await click(cell('地域'));
    await waitFor(() => expect(modal()).toBeTruthy());
    await click(within(modal()!).getByText('湘南'));
    await click(screen.getByTestId('plate-detail-modal-save'));
    await waitFor(() => expect(modal()).toBeNull());
    expect(cell('地域').getAttribute('aria-label')).toBe('地域 湘南');
    expect(updateMock).not.toHaveBeenCalled();
    await click(screen.getByTestId('customer-edit-save'));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock.mock.calls[0][1]).toEqual({ region: '湘南', plateRegion: '湘南' });
  });
});
