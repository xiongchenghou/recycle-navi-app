// @vitest-environment jsdom
//
// 顧客詳細の「登録番号（インボイス）」の入口。
//
// なぜ要るか: 後端が不正な形を 400 で弾くようになったので、
// **打った字をそのまま投げる書き方は毎回エラートーストになる**。
// 正規化・検証を通ってから投げること、空はクリアとして通ること、
// picker が開いている間の Escape で背後のモーダルが閉じないことを、
// 純関数ではなく**実際に描いて**確かめる（字面の守衛では踏めない）。

import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';

const updateMock = vi.fn();
const getDetailMock = vi.fn();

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

// picker 本体は T5 のテストが見ている。ここで見たいのは**受け取り側**なので、
// 「番号を1つ返すだけ」の殻に差し替える。Escape を自分で処理しないのが要点 —
// 本物の Modal が Escape を握っていると、宿主側の守衛が要るかどうかを確かめられない。
vi.mock('./customer/InvoiceRegistrationPicker', () => ({
  default: ({
    onPick,
    onClose,
  }: {
    onPick: (n: string, meta: { source: 'manual'; status: unknown; cleanedName?: string }) => void;
    onClose: () => void;
  }) => (
    <div data-testid="picker-stub">
      <button
        type="button"
        onClick={() =>
          onPick('T2876543210987', {
            source: 'manual',
            status: { registered: 'yes', nameMismatch: false },
            cleanedName: '佐藤商店',
          })
        }
      >
        stub-pick-with-name
      </button>
      <button type="button" onClick={() => onPick('T2876543210987', { source: 'manual', status: {} })}>
        stub-pick-plain
      </button>
      <button type="button" onClick={onClose}>
        stub-close
      </button>
    </div>
  ),
}));

import CustomerDetailModal from './CustomerDetailModal';
import { toast } from 'sonner';
import { useLayer } from '../hooks/useLayer';
import { resetLayerStack } from '../utils/layerStack';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 宿主の代わりに<b>外枠を帳簿へ積む</b>殻。
 *
 * <p>本物の宿主（顧客管理・取引履歴・売掛金）と同じ形 ——「積むのは宿主、子は
 * トークンを受け取るだけ」。これが無いと顧客詳細は帳簿に居ないので
 * <b>最前面に決してならず</b>、Escape で閉じない（陽性対照が落ちる）。</p>
 */
function DetailHost({ onClose }: { onClose: () => void }) {
  useLayer('test:customer', true);
  return <CustomerDetailModal customerId={42} onClose={onClose} layerToken="test:customer" />;
}

beforeAll(() => {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
});

function detail(invoiceRegistration: string) {
  return {
    data: {
      id: 42,
      name: '佐藤商店（T9234567890123）',
      plateNo: '8884',
      region: '相模',
      plateRegion: '相模',
      plateClass: '300',
      plateKana: 'く',
      features: '',
      invoiceRegistration,
      photo: null,
      totalTransactions: 12,
      totalAmount: 340000,
    },
  };
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  resetLayerStack(); // 帳簿はモジュール級。ファイルを跨いで持ち越さない
  updateMock.mockReset();
  updateMock.mockResolvedValue({ data: {} });
  getDetailMock.mockReset();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
});
afterEach(cleanup);

async function click(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
  });
}

async function open(invoiceRegistration = '', onClose = () => {}) {
  getDetailMock.mockResolvedValue(detail(invoiceRegistration));
  render(<DetailHost onClose={onClose} />);
  await screen.findByTestId('customer-edit');
}

/** 「編集」（整块編集・客户页改版 ⑥）へ入り、登録番号の入力欄を返す */
async function startEditing(): Promise<HTMLInputElement> {
  await click(screen.getByTestId('customer-edit'));
  return screen.getByLabelText('登録番号') as HTMLInputElement;
}
const editing = () => screen.queryByTestId('customer-edit-save') !== null;

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    fireEvent.change(input, { target: { value } });
  });
}

async function pressEnter(input: HTMLInputElement) {
  await act(async () => {
    fireEvent.keyDown(input, { key: 'Enter' });
  });
}

describe('顧客詳細: 登録番号の保存は正規化・検証を通る', () => {
  it('全角で打って Enter すると半角の T+13桁 で保存される', async () => {
    await open('');
    const input = await startEditing();
    await type(input, 'Ｔ９２３４５６７８９０１２３');
    await pressEnter(input);
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock).toHaveBeenCalledWith(42, { invoiceRegistration: 'T9234567890123' });
  });

  it('14桁は投げずに赤字だけ出す（後端の 400 を踏まない）', async () => {
    await open('');
    const input = await startEditing();
    await type(input, 'T92345678901234');
    await pressEnter(input);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(updateMock).not.toHaveBeenCalled();
    // 編集状態のまま留まる（打った字が消えない）
    expect((screen.getByLabelText('登録番号') as HTMLInputElement).value).toBe('T92345678901234');
  });

  it('空にして Enter するとクリアとして空文字を送る', async () => {
    await open('T9234567890123');
    const input = await startEditing();
    await type(input, '');
    await pressEnter(input);
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock).toHaveBeenCalledWith(42, { invoiceRegistration: '' });
  });

  it('同じ値なら保存を飛ばさない（無用な API を打たない）', async () => {
    await open('T9234567890123');
    const input = await startEditing();
    await type(input, 'T9234567890123');
    await pressEnter(input);
    await waitFor(() => expect(editing()).toBe(false));
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('小文字の t・ハイフン入りも均して同じ値と見なし、送らない', async () => {
    await open('T1234567890123');
    const input = await startEditing();
    await type(input, 't1234-5678-90123');
    await pressEnter(input);
    await waitFor(() => expect(editing()).toBe(false));
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('編集中は「国税庁で探す」を押せない（picker は保存済みの主档へ直接書くため）', async () => {
    await open('');
    await startEditing();
    expect((screen.getByRole('button', { name: '国税庁で探す' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('顧客詳細: 国税庁の picker', () => {
  async function openPicker(invoiceRegistration = '', onClose = () => {}) {
    await open(invoiceRegistration, onClose);
    await click(screen.getByRole('button', { name: '国税庁で探す' }));
    await screen.findByTestId('picker-stub');
  }

  it('「国税庁で探す」で picker が開く', async () => {
    await openPicker();
    expect(screen.getByTestId('picker-stub')).toBeTruthy();
  });

  it('cleanedName が付いてくると顧客名も一緒に送る', async () => {
    await openPicker();
    await click(screen.getByRole('button', { name: 'stub-pick-with-name' }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock).toHaveBeenCalledWith(42, {
      invoiceRegistration: 'T2876543210987',
      name: '佐藤商店',
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });

  it('cleanedName が無ければ番号だけ送る', async () => {
    await openPicker();
    await click(screen.getByRole('button', { name: 'stub-pick-plain' }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock).toHaveBeenCalledWith(42, { invoiceRegistration: 'T2876543210987' });
  });

  it('picker が開いている間の Escape でモーダルは閉じない', async () => {
    const onClose = vi.fn();
    await openPicker('', onClose);
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('編集中の Escape（欄の外）は画面を閉じず、編集だけを抜ける（変更が無ければ確認なし）', async () => {
    const onClose = vi.fn();
    await open('', onClose);
    await startEditing();
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(editing()).toBe(false);
  });

  // 陽性対照 — 上の断言が「Escape が誰にも届いていないから通った」ではないことを示す。
  // picker を開いていなければ、同じ Escape で確かに閉じる。
  it('陽性対照: picker が開いていなければ Escape で閉じる', async () => {
    const onClose = vi.fn();
    await open('', onClose);
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
