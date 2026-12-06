// @vitest-environment jsdom
//
// 顧客詳細の「特徴メモ」の点選チップ（大王裁定 2026-08-16「補上」）。
//
// なぜ要るか: 車号を打っても客を特定できない。一日 60〜100 単、客は 1 万人超。
// 写真が一番強いが撮るのに手が要るので、まず**打たずに足せる一言**を用意する。
//
// ここで見るのは「チップを押したら本当に保存が飛ぶか」。純関数側（featureChips.test.ts）は
// 文字列の足し引きしか見ておらず、**画面に描かれていなくても全部通る** —
// 実際、同じ日に「表示コードを一行も書いていないのに型検査もテストも全部緑」を踏んでいる。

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

import CustomerDetailModal from './CustomerDetailModal';
import { toast } from 'sonner';

// この画面は本物のブラウザ API をいくつか前提にしている。jsdom に無いものだけ、
// 「何も起きない」実装で埋める（このテストが見たい部分には触らない）。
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
  // 車牌編集が手機かどうかを matchMedia で購読する（手機は 4 格へ畳む）。
  // jsdom には無いので **PC 相当（matches:false）** を返す — このテストが見たいのは
  // チップであって畳み方ではないため、従来どおりの並びを通す。
  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
});

function detail(features: string) {
  return {
    data: {
      id: 42,
      name: '佐藤',
      plateNo: '8884',
      region: '相模',
      plateRegion: '相模',
      plateClass: '300',
      plateKana: 'く',
      features,
      photo: null,
      totalTransactions: 12,
      totalAmount: 340000,
    },
  };
}

beforeEach(() => {
  updateMock.mockReset();
  updateMock.mockResolvedValue({ data: {} });
  getDetailMock.mockReset();
  vi.mocked(toast.error).mockClear();
});
afterEach(cleanup);

/** クリックと、それが起こす state 更新を React に流し込む。 */
async function click(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
  });
}

async function open(features = '') {
  getDetailMock.mockResolvedValue(detail(features));
  // この2本は Escape を見ないので帳簿へは積まない（積むのは宿主の仕事）。
  // トークンだけ渡す — 積まれていない層は「最前面」にならないので Escape では閉じない
  render(<CustomerDetailModal customerId={42} onClose={() => {}} layerToken="test:customer" />);
  // 詳細が届くまで待つ（届く前はチップも描かれない）。
  // 待つ相手はどのテストも features に入れない語にする — 特徴メモの表示欄も
  // role="button" なので、features と同じ語で待つと 2 件見つかって落ちる。
  await screen.findByRole('button', { name: '平ボディ' });
}

/**
 * チップを名前で引く。特徴メモの**表示欄も** role="button" なので、
 * features がチップと同じ語のときに名前だけで引くと 2 件当たる。
 * チップだけが aria-pressed を持つので、そこで見分ける。
 */
function chip(label: string): HTMLElement {
  const hits = screen
    .getAllByRole('button', { name: label })
    .filter((el) => el.hasAttribute('aria-pressed'));
  expect(hits, `チップが 1 個であること: ${label}`).toHaveLength(1);
  return hits[0];
}

function pressed(label: string): string | null {
  return chip(label).getAttribute('aria-pressed');
}

describe('特徴の点選チップ', () => {
  it('色と車型のチップが画面に在る', async () => {
    await open();
    for (const label of ['白', '黒', '青', '赤', '緑', '銀']) {
      expect(chip(label), label).toBeTruthy();
    }
    for (const label of ['軽トラ', 'バン', '平ボディ', 'ダンプ', '2t', '4t']) {
      expect(chip(label), label).toBeTruthy();
    }
  });

  it('押すと保存が飛ぶ（デバウンスを待たずに即時）', async () => {
    await open();
    await click(chip('ダンプ'));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock).toHaveBeenCalledWith(42, { features: 'ダンプ' });
  });

  it('2 つ押すと両方が入る', async () => {
    await open();
    await click(chip('白'));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    await click(chip('ダンプ'));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(2));
    expect(updateMock.mock.calls[1]).toEqual([42, { features: '白・ダンプ' }]);
  });

  it('既に入っている語は押下状態で出る', async () => {
    await open('白・ダンプ');
    expect(pressed('白')).toBe('true');
    expect(pressed('黒')).toBe('false');
  });

  it('もう一度押すと外れる', async () => {
    await open('白・ダンプ');
    await click(chip('白'));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock).toHaveBeenCalledWith(42, { features: 'ダンプ' });
  });

  it('手打ちの言葉は点選しても消えない', async () => {
    // 本番に実在する値（2026-08-16 実測）。点選の語彙に無い日本語・中国語が入っている
    await open('白色翻斗车');
    await click(chip('2t'));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock).toHaveBeenCalledWith(42, { features: '白色翻斗车・2t' });
  });

  it('保存に失敗したら画面を元へ戻す（成功したように見せない）', async () => {
    await open('ダンプ');
    updateMock.mockRejectedValueOnce(new Error('boom'));
    await click(chip('白'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await waitFor(() => expect(pressed('白')).toBe('false'));
    expect(pressed('ダンプ')).toBe('true');
  });

  it('255 を超える追加は保存を飛ばさず、その旨を出す', async () => {
    await open('あ'.repeat(255));
    await click(chip('白'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(updateMock).not.toHaveBeenCalled();
  });
});
