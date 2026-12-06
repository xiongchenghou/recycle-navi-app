// @vitest-environment jsdom
//
// 顧客区分（V77）の口。大王の裁定「**推定を既定にし、人が上書きできる**」。
//
// 🔴 この列は後端が完備しているのに<b>画面の口が無く、永久に NULL のまま</b>だった
// （2026-09-05 実測: 前端 0 ファイル / 後端 4 ファイル）。板の
// 「作った物に読み手が居ない」章の 6 本目。
//
// ⚠️ 既定ロケールは中文なので、日本語で断言する前に切り替える。

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';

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
// 推定は<b>後端の状態応答</b>から来る（前端は推定しない）
const idDocStatus = {
  customerCategory: undefined as string | undefined,
  customerCategoryBasis: undefined as string | undefined,
  customerCategoryCertain: undefined as boolean | undefined,
};
vi.mock('../api/idDocuments', () => ({
  idDocumentApi: {
    getStatus: () => Promise.resolve({ data: { copied: false, sides: [], ...idDocStatus } }),
    getOcr: () => Promise.resolve({ data: {} }),
  },
  scannerAgentApi: { status: () => Promise.resolve({ data: { online: false } }) },
}));
vi.mock('../api/invoices', () => ({ invoiceApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('../api/billingRules', () => ({ billingRuleApi: { getByCustomer: () => Promise.resolve({ data: [] }) } }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('../stores/useSlipTabStore', () => ({
  useSlipTabStore: Object.assign(() => vi.fn(), { getState: () => ({ addTabFromSlipCopy: vi.fn() }) }),
}));

import CustomerDetailModal from './CustomerDetailModal';
import { useLayoutStore } from '../stores/useLayoutStore';
import './ui/selectFieldTesting';

beforeAll(() => {
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};
  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
});

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  updateMock.mockReset();
  updateMock.mockResolvedValue({ data: {} });
  getDetailMock.mockReset();
});
afterEach(cleanup);

function detail(over: Record<string, unknown>) {
  return {
    data: {
      id: 42,
      name: '佐藤',
      plateNo: '8884',
      region: '相模',
      plateRegion: '相模',
      plateClass: '300',
      plateKana: 'く',
      features: '',
      photo: null,
      totalTransactions: 12,
      totalAmount: 340000,
      ...over,
    },
  };
}

async function open(
  over: Record<string, unknown> = {},
  inferred?: string,
  judged?: { basis?: string; certain?: boolean },
) {
  idDocStatus.customerCategory = inferred;
  idDocStatus.customerCategoryBasis = judged?.basis;
  idDocStatus.customerCategoryCertain = judged?.certain;
  getDetailMock.mockResolvedValue(detail(over));
  render(<CustomerDetailModal customerId={42} onClose={() => {}} layerToken="test:customer" />);
  await screen.findByTestId('customer-kind-field');
}

/** 平時は字だけ。選ぶ欄は「編集」（整块編集・客户页改版 ⑥）を押したときだけ出る */
function readValue() {
  return screen.getByTestId('customer-kind-value').textContent;
}
async function select(): Promise<HTMLSelectElement> {
  if (!screen.queryByTestId('customer-kind-select')) {
    await act(async () => { fireEvent.click(screen.getByTestId('customer-edit')); });
  }
  return screen.getByTestId('customer-kind-select') as HTMLSelectElement;
}
async function choose(value: string) {
  const el = await select();
  await act(async () => { fireEvent.change(el, { target: { value } }); });
  await act(async () => { fireEvent.click(screen.getByTestId('customer-edit-save')); });
}

describe('🔴 推定を既定にし、人が上書きできる', () => {
  it('後端が法人と推定していれば、そう見せる', async () => {
    await open({ name: '株式会社架空商店' }, 'CORPORATE');
    await waitFor(() =>
      expect(screen.getByTestId('customer-kind-inferred').textContent).toContain('法人'));
  });

  /**
   * 🔴 <b>推定値を選択肢へ焼き込まない。</b>焼き込むと、次に開いた人には
   * 「誰かが選んだ」ように見え、推定が外れているのか人の判断なのか分からなくなる。
   */
  it('推定は薄字で添えるだけ。選択肢は「推定に任せる」のまま', async () => {
    await open({ name: '株式会社架空商店' }, 'CORPORATE');
    expect(readValue()).toBe('推定に任せる');
    expect(screen.queryByTestId('customer-kind-select')).toBeNull();
    expect((await select()).value).toBe('');
  });

  /**
   * 🔴 gaps 所見 3 の罠 —— 屋号だけの法人を「個人」に倒すと、
   * 法人に赤い「本人確認 未取得」を出す側へ倒れる（§2.2 の裁定と逆）。
   */
  it('推定が来ていないときは「未指定」と正直に言う（個人に倒さない）', async () => {
    await open({ name: '西田工業' });
    expect(screen.getByTestId('customer-kind-unknown')).toBeTruthy();
    expect(screen.queryByTestId('customer-kind-inferred')).toBeNull();
  });

  it('人が選んだ値が入っていれば、それが選択肢に出る（推定の注記は出ない）', async () => {
    await open({ name: '株式会社架空商店', customerKind: 'INDIVIDUAL' }, 'CORPORATE');
    expect(readValue()).toBe('個人');
    expect((await select()).value).toBe('INDIVIDUAL');
    expect(screen.queryByTestId('customer-kind-inferred')).toBeNull();
  });
});

describe('🔴 保存は専用の意図フラグでだけ', () => {
  it('選んだだけでは送らず、「保存」で customerKindUpdate 付きで 1 回送る', async () => {
    await open({ name: '西田工業' });
    await act(async () => { fireEvent.change(await select(), { target: { value: 'CORPORATE' } }); });
    expect(updateMock).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByTestId('customer-edit-cancel')); });
    await act(async () => {
      const discard = screen.queryByRole('button', { name: '破棄して移動' });
      if (discard) fireEvent.click(discard);
    });
    expect(updateMock).not.toHaveBeenCalled();

    await choose('CORPORATE');

    await waitFor(() => expect(updateMock).toHaveBeenCalled());
    expect(updateMock.mock.calls[0][1]).toEqual({
      customerKindUpdate: true,
      customerKind: 'CORPORATE',
    });
  });

  /**
   * 🔴 混ぜると<b>証件を反映するたびに顧客区分が黙って消える</b>
   *（`profileFieldsUpdate` は 3 項目まとめて書く契約で、OCR の反映がそれを使う）。
   */
  it('本人情報 3 項目のフラグを一緒に送らない', async () => {
    await open({ name: '西田工業' });

    await choose('CORPORATE');

    await waitFor(() => expect(updateMock).toHaveBeenCalled());
    expect(updateMock.mock.calls[0][1]).not.toHaveProperty('profileFieldsUpdate');
    expect(updateMock.mock.calls[0][1]).not.toHaveProperty('address');
  });

  it('「推定に任せる」へ戻すと null を送る（人が付けた印を外す）', async () => {
    await open({ name: '西田工業', customerKind: 'CORPORATE' });

    await choose('');

    await waitFor(() => expect(updateMock).toHaveBeenCalled());
    expect(updateMock.mock.calls[0][1]).toEqual({
      customerKindUpdate: true,
      customerKind: null,
    });
  });

  it('同じ値を選び直しても送らない（無駄な書き込みをしない）', async () => {
    await open({ name: '西田工業', customerKind: 'CORPORATE' });

    await choose('CORPORATE');

    expect(updateMock).not.toHaveBeenCalled();
  });
});

/**
 * 🔴 <b>後端が返していたのに読み手が居なかった 2 欄</b>（2026-09-05・8 本目の断線）。
 *
 * <p>大王の裁定「推定を既定にし、<b>人が上書きできる</b>」を成り立たせるには、
 * 人が「上書きするかどうか」を決める材料が要る。`certain=false`（消去法）と
 * `certain=true`（社名に法人格の表記あり）は、人にとって意味がまるで違う。</p>
 */
describe('🔴 推定の根拠を人に見せる', () => {
  it('後端が書いた根拠をそのまま出す', async () => {
    await open({ name: '株式会社架空商店' }, 'CORPORATE', {
      basis: '社名に法人格の表記があります',
      certain: true,
    });
    await waitFor(() =>
      expect(screen.getByTestId('customer-kind-basis').textContent)
        .toContain('社名に法人格の表記があります'));
    // 断定できているときに「分かるなら選んで」と言わない（毎回言うと誰も読まなくなる）
    expect(screen.queryByTestId('customer-kind-guess')).toBeNull();
  });

  it('消去法のときは「分かるなら選んでください」を添える', async () => {
    await open({ name: '西田工業' }, 'INDIVIDUAL', {
      basis: '法人の表記も登録番号もないため、消去法での判定です',
      certain: false,
    });
    await waitFor(() => expect(screen.getByTestId('customer-kind-guess')).toBeTruthy());
    expect(screen.getByTestId('customer-kind-basis').textContent).toContain('消去法');
  });

  /**
   * 🔴 人が選んだ値の隣に機械の言い訳を添えない —— その文は人の選択の説明ではなく
   * <b>社名から機械が導いた別の結論</b>の説明なので、添えると嘘になる。
   */
  it('人が選んだ値には根拠を添えない', async () => {
    await open({ name: '西田工業', customerKind: 'CORPORATE' }, 'INDIVIDUAL', {
      basis: '法人の表記も登録番号もないため、消去法での判定です',
      certain: false,
    });
    await waitFor(() => expect(readValue()).toBe('法人'));
    expect(screen.queryByTestId('customer-kind-basis')).toBeNull();
    expect(screen.queryByTestId('customer-kind-guess')).toBeNull();
  });

  it('根拠が来ていなければ行を描かない（空の行を出さない）', async () => {
    await open({ name: '株式会社架空商店' }, 'CORPORATE');
    await waitFor(() => expect(screen.getByTestId('customer-kind-inferred')).toBeTruthy());
    expect(screen.queryByTestId('customer-kind-basis')).toBeNull();
    expect(screen.queryByTestId('customer-kind-guess')).toBeNull();
  });
});

describe('屋号（V192〔仮番〕）は明示の個人事業主だけ・整块編集で送る', () => {
  it('個人事業主でなければ屋号の行は出ない', async () => {
    await open({ name: '西田工業', customerKind: 'CORPORATE' });
    expect(screen.queryByText('屋号')).toBeNull();
  });

  it('個人事業主は屋号を見せ、直して保存すると tradeName だけ送る・空にすると空文字で外す', async () => {
    await open({ name: '西田', customerKind: 'SOLE_PROPRIETOR', tradeName: '大西商店' });
    expect(screen.getByText('大西商店')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByTestId('customer-edit')); });
    const input = screen.getByLabelText('屋号') as HTMLInputElement;
    expect(input.value).toBe('大西商店');
    await act(async () => { fireEvent.change(input, { target: { value: '' } }); });
    await act(async () => { fireEvent.click(screen.getByTestId('customer-edit-save')); });
    await waitFor(() => expect(updateMock).toHaveBeenCalled());
    expect(updateMock.mock.calls[0][1]).toEqual({ tradeName: '' });
  });

  it('登録番号を誰がいつ入れたかを番号の行に出す', async () => {
    await open({ name: '西田', customerKind: 'SOLE_PROPRIETOR', invoiceRegistration: 'T9234567890123',
      invoiceRegistrationEnteredAt: '2026-10-30T10:15:00', invoiceRegistrationEnteredBy: 'clerk1' });
    expect(screen.getByTestId('invoice-registration-entered').textContent).toContain('clerk1');
  });
});
