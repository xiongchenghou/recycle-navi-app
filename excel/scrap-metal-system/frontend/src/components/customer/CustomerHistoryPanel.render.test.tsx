// @vitest-environment jsdom
//
// ⚠️ プラグマで**この 1 本だけ**を jsdom にする（このリポジトリの作法）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import { useCustomerHistoryPanelStore, initialCustomerHistoryPanelState } from '../../stores/useCustomerHistoryPanelStore';
import { pushLayer, popLayer, resetLayerStack } from '../../utils/layerStack';
import { defaultViewState, saveViewState } from '../../utils/customerHistoryView';
import type { CustomerHistoryResponse } from '../../types';

const api = { getHistory: vi.fn() };
vi.mock('../../api/customers', () => ({
  customerApi: new Proxy({}, { get: (_t, key) => (...args: unknown[]) => api[key as keyof typeof api](...args) }),
}));

import CustomerHistoryPanel from './CustomerHistoryPanel';

function response(over: Partial<CustomerHistoryResponse> = {}): CustomerHistoryResponse {
  return {
    customer: { id: 7, name: '架空 太郎', plateNo: '1234', plateRegion: '足立', plateClass: '100', plateKana: 'あ' },
    summary: { settledCount: 2, archivedCount: 1, amount: 3000, netWeight: 150 },
    slips: [
      {
        key: 'A:11', source: 'ARCHIVE', id: 11, slipNo: 49001, transactionDate: '2025-04-01',
        slipType: 'PURCHASE', status: 'LEDGER_CONFIRMED', paymentMethod: 'CASH',
        totalAmount: 1000, totalNetWeight: 100,
        items: [{ lineNo: 1, productName: '鉄くず', category: '鉄', netWeight: 100, unit: 'kg', unitPrice: 10, amount: 1000 }],
      },
      {
        key: 'P:22', source: 'PUBLIC', id: 22, slipNo: 90002, transactionDate: '2026-09-01',
        slipType: 'PURCHASE', status: 'PRINTED', paymentMethod: 'CASH',
        totalAmount: 2000, totalNetWeight: 50,
        items: [{ lineNo: 1, productName: '銅線', netWeight: 50, unit: 'kg', unitPrice: 40, amount: 2000 }],
      },
      {
        key: 'P:23', source: 'PUBLIC', id: 23, slipNo: 90003, transactionDate: '2026-09-05',
        slipType: 'PURCHASE', status: 'VOID', paymentMethod: 'CASH',
        totalAmount: 999999, totalNetWeight: 9,
        items: [{ lineNo: 1, productName: 'アルミ', netWeight: 9, unit: 'kg', unitPrice: 1, amount: 999999 }],
      },
    ],
    truncated: false,
    ...over,
  };
}

const extras: HTMLElement[] = [];
function outsideButton(): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = '外の釦';
  document.body.appendChild(b);
  extras.push(b);
  return b;
}

async function openFor(customerId: number) {
  await act(async () => {
    useCustomerHistoryPanelStore.getState().openFor(customerId);
  });
  return screen.findByTestId('customer-history-panel');
}

beforeEach(() => {
  // jsdom（この構成）には localStorage が無い。既存の描画テストと同じ流儀で差し込む
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, String(value)); },
    removeItem: (key: string) => { storage.delete(key); },
    clear: () => { storage.clear(); },
  });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  resetLayerStack();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useCustomerHistoryPanelStore.setState(initialCustomerHistoryPanelState());
  api.getHistory.mockReset();
  api.getHistory.mockResolvedValue({ data: response() });
});

afterEach(() => {
  cleanup();
  extras.splice(0).forEach(el => el.remove());
});

/* ══════════════════ 出す・出さない ══════════════════ */

describe('顧客履歴パネル — 出しかた', () => {
  it('閉じている間は何も描かない', () => {
    render(<CustomerHistoryPanel />);
    expect(screen.queryByTestId('customer-history-panel')).toBeNull();
    expect(api.getHistory).not.toHaveBeenCalled();
  });

  it('body へ portal する（画面本体の流れに入らない）', async () => {
    const { container } = render(<CustomerHistoryPanel />);
    const panel = await openFor(7);
    // jsdom はレイアウトを計算しないので scrollHeight では何も確かめられない。
    // 代わりに「流内に居ないこと」と「fixed であること」を直接見る。
    expect(container.querySelector('[data-testid="customer-history-panel"]')).toBeNull();
    expect(panel.parentElement).not.toBe(container);
    expect(panel.style.position).toBe('fixed');
    expect(panel.style.zIndex).toBe('45');
  });

  it('モーダルではない（入力を塞がない）', async () => {
    render(<CustomerHistoryPanel />);
    const panel = await openFor(7);
    expect(panel.getAttribute('aria-modal')).toBeNull();
    expect(panel.getAttribute('role')).toBe('complementary');
    expect(panel.getAttribute('aria-label')).toContain('架空 太郎');
  });

  it('開いても焦点を奪わない（打ちかけの伝票から手が離れない）', async () => {
    const outside = outsideButton();
    outside.focus();
    render(<CustomerHistoryPanel />);
    await openFor(7);
    expect(document.activeElement).toBe(outside);
  });
});

/* ══════════════════ 中身 ══════════════════ */

describe('顧客履歴パネル — 中身', () => {
  it('取得は includeVoid つきで 1 回', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    await waitFor(() => expect(api.getHistory).toHaveBeenCalledWith(7, { includeVoid: true, cap: 2000 }));
    expect(api.getHistory).toHaveBeenCalledTimes(1);
  });

  it('作廃は既定で出ず、合計にも入らない', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    await screen.findByTestId('history-row-A:11');

    expect(screen.queryByTestId('history-row-P:23')).toBeNull();
    // 通算は 2 回・¥3,000（作廃の ¥999,999 を含まない）
    expect(screen.getByTestId('customer-history-count').textContent).toContain('2');
    expect(screen.getByTestId('customer-history-amount').textContent).toContain('¥3,000');
  });

  it('「作廃を表示」を入れると出る。灰色＋取り消し線で、合計は変わらない', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    await screen.findByTestId('history-row-A:11');

    fireEvent.click(screen.getByTestId('customer-history-show-void'));
    const row = await screen.findByTestId('history-row-P:23');
    expect(row.className).toContain('line-through');
    expect(screen.getByTestId('customer-history-amount').textContent).toContain('¥3,000');

    fireEvent.click(screen.getByTestId('customer-history-show-void'));
    await waitFor(() => expect(screen.queryByTestId('history-row-P:23')).toBeNull());
  });

  it('移行前の伝票には「移行前」の小札が付く', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    const row = await screen.findByTestId('history-row-A:11');
    expect(row.textContent).toContain('移行前');
    expect(screen.getByTestId('history-row-P:22').textContent).not.toContain('移行前');
  });

  it('行を押すと明細が開く。もう一度押すと閉じる', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    const row = await screen.findByTestId('history-row-A:11');
    expect(screen.queryByTestId('history-detail-A:11')).toBeNull();

    fireEvent.click(row);
    const detail = await screen.findByTestId('history-detail-A:11');
    expect(detail.textContent).toContain('鉄くず');
    expect(detail.textContent).toContain('100');

    fireEvent.click(row);
    await waitFor(() => expect(screen.queryByTestId('history-detail-A:11')).toBeNull());
  });

  it('現行の伝票だけ「取引履歴で開く」を持つ（移行前はあちらに居ない）', async () => {
    const opened = vi.fn();
    vi.stubGlobal('open', opened);
    render(<CustomerHistoryPanel />);
    await openFor(7);
    await screen.findByTestId('history-row-A:11');

    expect(screen.queryByTestId('history-open-A:11')).toBeNull();
    fireEvent.click(screen.getByTestId('history-open-P:22'));
    expect(opened).toHaveBeenCalledWith('/history?q=90002', '_blank');
  });

  it('品目別へ切り替えるとランキングが出る', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    await screen.findByTestId('history-row-A:11');

    fireEvent.click(screen.getByTestId('customer-history-view-products'));
    const rank = await screen.findByTestId('customer-history-rank');
    expect(rank.textContent).toContain('銅線');
    expect(rank.textContent).toContain('鉄くず');
    // 作廃のアルミはランキングにも入らない
    expect(rank.textContent).not.toContain('アルミ');
  });

  it('読み込み失敗は文言と「再試行」を出し、押すと取り直す', async () => {
    api.getHistory.mockRejectedValueOnce(new Error('boom'));
    render(<CustomerHistoryPanel />);
    await openFor(7);

    const retry = await screen.findByTestId('customer-history-retry');
    expect(screen.getByTestId('customer-history-error')).toBeTruthy();

    api.getHistory.mockResolvedValue({ data: response() });
    fireEvent.click(retry);
    await screen.findByTestId('history-row-A:11');
    expect(api.getHistory).toHaveBeenCalledTimes(2);
  });

  it('上限で切られたら「全部ではない」と言う', async () => {
    api.getHistory.mockResolvedValue({ data: response({ truncated: true }) });
    render(<CustomerHistoryPanel />);
    await openFor(7);
    expect(await screen.findByTestId('customer-history-truncated')).toBeTruthy();
  });

  it('行数が多いときは見えているぶんだけ描く', async () => {
    const many = Array.from({ length: 900 }, (_, i) => ({
      key: `P:${i}`, source: 'PUBLIC' as const, id: i, slipNo: 90000 + i,
      transactionDate: '2026-09-01', slipType: 'PURCHASE' as const, status: 'PRINTED',
      totalAmount: 100, totalNetWeight: 1,
      items: [{ lineNo: 1, productName: '鉄くず', netWeight: 1, unit: 'kg', unitPrice: 100, amount: 100 }],
    }));
    api.getHistory.mockResolvedValue({ data: response({ slips: many }) });
    render(<CustomerHistoryPanel />);
    await openFor(7);
    // 既定は日付の新しい順（同日なら伝票番号の大きい順）なので先頭は P:899
    await screen.findByTestId('history-row-P:899');

    const rendered = document.querySelectorAll('[data-testid^="history-row-"]').length;
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThan(200);
    // いちばん遠い行は描かれていない（= 本当に窓で切っている）
    expect(screen.queryByTestId('history-row-P:0')).toBeNull();
  });
});

/* ══════════════════ 畳む・閉じる・Escape ══════════════════ */

describe('顧客履歴パネル — 畳むと閉じる', () => {
  it('畳むと小札になり、押すと戻る', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);

    fireEvent.click(screen.getByTestId('customer-history-collapse'));
    const tab = await screen.findByTestId('customer-history-collapsed');
    expect(tab.textContent).toContain('架空 太郎');
    expect(screen.queryByTestId('customer-history-panel')).toBeNull();

    fireEvent.click(tab);
    expect(await screen.findByTestId('customer-history-panel')).toBeTruthy();
  });

  it('× で閉じると、焦点は開く前に居た場所へ返る', async () => {
    const outside = outsideButton();
    outside.focus();
    render(<CustomerHistoryPanel />);
    await openFor(7);

    const close = screen.getByTestId('customer-history-close');
    close.focus();
    fireEvent.click(close);

    await waitFor(() => expect(screen.queryByTestId('customer-history-panel')).toBeNull());
    expect(document.activeElement).toBe(outside);
  });

  it('Escape は「焦点がパネルの中」にあるときだけ閉じる', async () => {
    const outside = outsideButton();
    render(<CustomerHistoryPanel />);
    await openFor(7);

    // ① 焦点が外 → 閉じない（伝票入力中の Escape を奪わない）
    outside.focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('customer-history-panel')).toBeTruthy();

    // ② 焦点が中 → **閉じる**（大王裁定 2026-09-18: 外押しと同じ結果にする）
    screen.getByTestId('customer-history-close').focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('customer-history-panel')).toBeNull());
    // 小札も残らない —— 畳むのではなく消える
    expect(screen.queryByTestId('customer-history-collapsed')).toBeNull();
    expect(useCustomerHistoryPanelStore.getState().open).toBe(false);
  });

  it('IME の変換中の Escape では閉じない', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    screen.getByTestId('customer-history-close').focus();

    fireEvent.keyDown(document, { key: 'Escape', isComposing: true });
    expect(screen.getByTestId('customer-history-panel')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape', keyCode: 229 });
    expect(screen.getByTestId('customer-history-panel')).toBeTruthy();
  });

  it('自分より手前に層があるときの Escape は奥へ突き抜けない', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    screen.getByTestId('customer-history-close').focus();

    pushLayer('something-on-top');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('customer-history-panel')).toBeTruthy();

    popLayer('something-on-top');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('customer-history-panel')).toBeNull());
  });
});

/* ══════════════════ 外を押したら閉じる（大王裁定 2026-09-18） ══════════════════ */

describe('顧客履歴パネル — 外を押したら閉じる', () => {
  it('パネルの外を押すと閉じる（小札も残らない）', async () => {
    const outside = outsideButton();
    render(<CustomerHistoryPanel />);
    await openFor(7);

    fireEvent.mouseDown(outside);

    await waitFor(() => expect(screen.queryByTestId('customer-history-panel')).toBeNull());
    expect(screen.queryByTestId('customer-history-collapsed')).toBeNull();
    expect(useCustomerHistoryPanelStore.getState().open).toBe(false);
  });

  it('パネルの中を押しても閉じない（表を読んでいる最中に消えない）', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);

    fireEvent.mouseDown(screen.getByTestId('customer-history-drag'));
    expect(screen.getByTestId('customer-history-panel')).toBeTruthy();

    fireEvent.mouseDown(screen.getByTestId('customer-history-close'));
    expect(screen.getByTestId('customer-history-panel')).toBeTruthy();
  });

  // 印が無いと「外押しが閉じる → 釦の toggle が開き直す」で<b>押しても閉じない釦</b>になる
  it('引き金の印が付いた釦を押しても、外押しでは閉じない', async () => {
    const trigger = outsideButton();
    trigger.setAttribute('data-customer-history-trigger', '');
    render(<CustomerHistoryPanel />);
    await openFor(7);

    fireEvent.mouseDown(trigger);
    expect(screen.getByTestId('customer-history-panel')).toBeTruthy();
  });

  it('印の付いた釦の中の字を押しても効く（押されるのは子要素のことが多い）', async () => {
    const trigger = outsideButton();
    trigger.setAttribute('data-customer-history-trigger', '');
    const label = document.createElement('span');
    label.textContent = '45 回';
    trigger.appendChild(label);
    render(<CustomerHistoryPanel />);
    await openFor(7);

    fireEvent.mouseDown(label);
    expect(screen.getByTestId('customer-history-panel')).toBeTruthy();
  });

  // 自分の手前に層があるなら、そこは「外」ではなく別の画面の中
  it('自分より手前に層があるときは外押しで閉じない', async () => {
    const outside = outsideButton();
    render(<CustomerHistoryPanel />);
    await openFor(7);

    pushLayer('something-on-top');
    fireEvent.mouseDown(outside);
    expect(screen.getByTestId('customer-history-panel')).toBeTruthy();

    popLayer('something-on-top');
    fireEvent.mouseDown(outside);
    await waitFor(() => expect(screen.queryByTestId('customer-history-panel')).toBeNull());
  });

  // 小札は場所を譲り終えた姿。押し進める操作の邪魔をしていないので消さない
  it('畳んである小札は外を押しても消えない', async () => {
    const outside = outsideButton();
    render(<CustomerHistoryPanel />);
    await openFor(7);
    fireEvent.click(screen.getByTestId('customer-history-collapse'));
    await screen.findByTestId('customer-history-collapsed');

    fireEvent.mouseDown(outside);
    expect(screen.getByTestId('customer-history-collapsed')).toBeTruthy();
  });
});

/* ══════════════════ 客の入れ替え ══════════════════ */

describe('顧客履歴パネル — 客が変わる', () => {
  it('客を切り替えると取り直し、その客の憶えていた見かたで開く', async () => {
    const remembered = defaultViewState();
    remembered.view = 'products';
    saveViewState(9, remembered);

    render(<CustomerHistoryPanel />);
    await openFor(7);
    await screen.findByTestId('history-row-A:11');
    expect(screen.queryByTestId('customer-history-rank')).toBeNull();

    api.getHistory.mockResolvedValue({ data: response({ customer: { id: 9, name: '別の 客' } }) });
    await openFor(9);

    await waitFor(() => expect(api.getHistory).toHaveBeenLastCalledWith(9, { includeVoid: true, cap: 2000 }));
    expect(await screen.findByTestId('customer-history-rank')).toBeTruthy();
  });

  it('タブの客と違うときだけ「このタブの顧客に合わせる」が出て、押すと乗り換える', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    await screen.findByTestId('history-row-A:11');
    expect(screen.queryByTestId('customer-history-match-tab')).toBeNull();

    act(() => {
      useSlipTabStore.setState((s) => ({
        tabs: s.tabs.map((t, i) => (i === 0 ? { ...t, customerId: 9 } : t)),
        activeTabId: s.tabs[0].id,
      }));
    });

    const match = await screen.findByTestId('customer-history-match-tab');
    api.getHistory.mockResolvedValue({ data: response({ customer: { id: 9, name: '別の 客' } }) });
    fireEvent.click(match);

    await waitFor(() => expect(api.getHistory).toHaveBeenLastCalledWith(9, { includeVoid: true, cap: 2000 }));
    expect(useCustomerHistoryPanelStore.getState().customerId).toBe(9);
  });

  it('絞り込みで空になっても「条件を消す」で戻れる（記憶は次に開いた時も効くため）', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    await screen.findByTestId('history-row-A:11');
    expect(screen.queryByTestId('customer-history-clear')).toBeNull();

    fireEvent.change(screen.getByTestId('customer-history-keyword'), { target: { value: '在りえない語' } });
    expect(await screen.findByTestId('customer-history-empty')).toBeTruthy();

    fireEvent.click(screen.getByTestId('customer-history-clear'));
    expect(await screen.findByTestId('history-row-A:11')).toBeTruthy();
    expect(screen.queryByTestId('customer-history-clear')).toBeNull();
  });

  it('絞り込みを変えるとその客の記憶として残る', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    await screen.findByTestId('history-row-A:11');

    fireEvent.click(screen.getByTestId('customer-history-show-void'));
    await waitFor(() => {
      const raw = localStorage.getItem('customer-history-view:v1:7');
      expect(raw).not.toBeNull();
      expect(JSON.parse(raw!).filters.showVoid).toBe(true);
    });
  });
});

/* ══════════════════ 一覧を 2 行式へ（大王裁定 2026-09-18・改法 2） ══════════════════ */

describe('顧客履歴パネル — 単価を一覧に出す', () => {
  it('品目ごとの単価が、展開しなくても読める', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);

    // 鉄くず ¥10/kg・銅線 ¥40 は明細を開かずに見えている
    const row = await screen.findByTestId('history-row-A:11');
    expect(row.textContent).toContain('鉄くず');
    expect(row.textContent).toContain('¥10');
    expect(screen.getByTestId('history-row-P:22').textContent).toContain('¥40');
    // 明細はまだ開いていない
    expect(screen.queryByTestId('history-detail-A:11')).toBeNull();
  });

  it('単価の札は明細の行ごとに出る', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    await screen.findByTestId('history-row-A:11');
    expect(screen.getByTestId('history-chip-A:11-1')).toBeTruthy();
  });

  // 空の 2 行目は「壊れている」に見える。単価を持たない伝票では品名だけ出す
  it('単価が無い伝票でも 2 行目は空にならない', async () => {
    api.getHistory.mockResolvedValueOnce({
      data: response({
        slips: [{
          key: 'P:77', source: 'PUBLIC', id: 77, slipNo: 90077, transactionDate: '2026-09-02',
          slipType: 'PURCHASE', status: 'PRINTED', paymentMethod: 'CASH',
          totalAmount: 500, totalNetWeight: 5,
          items: [{ lineNo: 1, productName: '旧表記の品目', netWeight: 5, amount: 500 }],
        }],
      }),
    });
    render(<CustomerHistoryPanel />);
    await openFor(8);

    const row = await screen.findByTestId('history-row-P:77');
    expect(row.textContent).toContain('旧表記の品目');
    expect(screen.queryByTestId('history-chip-P:77-1')).toBeNull();
  });

  it('並び替えは見出しではなく専用の帯から', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    await screen.findByTestId('history-row-A:11');

    const bar = screen.getByTestId('history-sortbar');
    expect(bar).toBeTruthy();
    const amount = screen.getByTestId('history-sort-amount');
    expect(amount.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(amount);
    await waitFor(() => expect(screen.getByTestId('history-sort-amount').getAttribute('aria-pressed')).toBe('true'));
  });

  // 中文・英語の画面に生の列挙値が混ざると「一画面は一言語」の裁定に反する
  it('展開した明細に、状態の生の値を出さない', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    fireEvent.click(await screen.findByTestId('history-row-P:22'));

    const detail = await screen.findByTestId('history-detail-P:22');
    expect(detail.textContent).not.toContain('LEDGER_CONFIRMED');
    expect(detail.textContent).not.toContain('PRINTED');
    expect(detail.textContent).toContain('印刷済');
  });

  it('展開した明細に金額の列が出る（以前は幅を相続して視野の外だった）', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    fireEvent.click(await screen.findByTestId('history-row-P:22'));

    const detail = await screen.findByTestId('history-detail-P:22');
    expect(detail.textContent).toContain('¥2,000');
    expect(detail.textContent).toContain('単価');
    expect(detail.textContent).toContain('金額');
  });
});

/* ══════════════════ 画面いっぱいに広げる（大王要望 2026-09-18） ══════════════════ */

describe('顧客履歴パネル — 広げて戻す', () => {
  it('⤢ で画面いっぱいになり、もう一度押すと元の大きさへ戻る', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);

    const panel = screen.getByTestId('customer-history-panel');
    const before = panel.style.width;
    expect(before).not.toBe('');

    fireEvent.click(screen.getByTestId('customer-history-maximize'));
    await waitFor(() => {
      const p = screen.getByTestId('customer-history-panel');
      // 画面いっぱいのときは幅ではなく inset で描く
      expect(p.style.width).toBe('');
      expect(p.style.inset).not.toBe('');
    });
    expect(screen.getByTestId('customer-history-maximize').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByTestId('customer-history-maximize'));
    await waitFor(() => expect(screen.getByTestId('customer-history-panel').style.width).toBe(before));
  });

  // 戻り先を憶えていないと、畳んだあとに元の位置へ帰れない
  it('広げている間も、憶えている大きさは書き換わらない', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    const before = screen.getByTestId('customer-history-panel').style.height;

    fireEvent.click(screen.getByTestId('customer-history-maximize'));
    await waitFor(() => expect(screen.getByTestId('customer-history-panel').style.height).toBe(''));
    fireEvent.click(screen.getByTestId('customer-history-maximize'));

    await waitFor(() => expect(screen.getByTestId('customer-history-panel').style.height).toBe(before));
  });

  // 大きさを決めているのは窓のほうなので、摘みが在ると嘘になる
  it('広げている間は右下の摘みを出さない', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    expect(screen.getByTestId('customer-history-resize')).toBeTruthy();

    fireEvent.click(screen.getByTestId('customer-history-maximize'));
    await waitFor(() => expect(screen.queryByTestId('customer-history-resize')).toBeNull());
  });

  // 朝いちばんに開いた伝票へ全画面の履歴が乗っているのは事故に見える
  it('閉じると広げた状態も解ける（次に開くときは元の大きさ）', async () => {
    render(<CustomerHistoryPanel />);
    await openFor(7);
    const before = screen.getByTestId('customer-history-panel').style.width;

    fireEvent.click(screen.getByTestId('customer-history-maximize'));
    await waitFor(() => expect(screen.getByTestId('customer-history-panel').style.width).toBe(''));

    fireEvent.click(screen.getByTestId('customer-history-close'));
    await waitFor(() => expect(screen.queryByTestId('customer-history-panel')).toBeNull());

    await openFor(7);
    expect(screen.getByTestId('customer-history-panel').style.width).toBe(before);
  });
});
