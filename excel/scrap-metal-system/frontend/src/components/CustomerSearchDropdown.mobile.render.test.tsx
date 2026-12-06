// @vitest-environment jsdom
//
// 開単の候補一覧が**手機で画面外へ出る**件（大王が実機で撮影、2026-08-16）。
//
// 症状: 候補一覧が画面の外まで伸び、ページ全体を右へドラッグできた。引きずると
// 「¥718,487 / 4回 / 最終 6月18日」が画面外から出てくる。原因は本体の幅が
// インライン style の px 直書き（既定 720・localStorage 復元・リサイズ下限 480）で、
// 手機の利用可能幅 約 319px に対して約 400px はみ出していたこと。
//
// ⚠️ **jsdom はピクセルを測れない**（Tailwind の CSS を読まず getBoundingClientRect は全部 0）。
// だからここで見るのは「責任を持つ要素に、責任を持つクラス対が付いているか」だけ。
// **「はみ出さない」の証明は実ブラウザでしかできない** — そちらと役割を分ける。

import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import CustomerSearchDropdown from './CustomerSearchDropdown';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { Customer } from '../types';

beforeAll(() => {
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
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (typeof window.matchMedia === 'undefined') {
    window.matchMedia = ((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
});

// 表示言語を日本語に固定する。既定は中文（大王の指示 2026-09-01）なので、明示しないと
// このファイルの日本語の断言が全部落ちる。文言の断言を消さずに残すための一行で、
// ついでに「日本語を選べば三言語化の前とまったく同じ画面が出る」ことの実測にもなっている。
// 手本: components/cash/LedgerStatsPanel.render.test.tsx
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});

afterEach(cleanup);

function customer(over: Partial<Customer> = {}): Customer {
  return {
    // ふりがなは付けない — FuriganaText がルビへ分解して getByText が引けなくなる。
    // ここで見たいのはクラスであってルビではない。
    id: 1, region: '', plateNo: '78', name: '近持',
    plateRegion: '相模', plateClass: '300', plateKana: 'く', features: '',
    totalTransactions: 4, totalAmount: 718487, lastTransactionAt: '2026-06-18T09:00:00',
    ...over,
  } as Customer;
}

function renderList(extra: Partial<React.ComponentProps<typeof CustomerSearchDropdown>> = {}) {
  return render(
    <CustomerSearchDropdown
      results={[customer()]}
      onSelect={vi.fn()}
      visible
      loading={false}
      {...(extra as object)}
    />
  );
}

/** 候補一覧の外枠（スクローラの親）を取る。 */
function shell(container: HTMLElement): HTMLElement {
  const scroller = container.querySelector('.customer-dropdown-scroll');
  expect(scroller, 'スクローラが見つからない').toBeTruthy();
  return scroller!.parentElement as HTMLElement;
}

describe('前提: 候補一覧が実際に描画されている', () => {
  it('客が 1 人出ていて、外枠を掴めている', () => {
    const { container } = renderList();
    expect(screen.getByText('近持')).toBeTruthy();
    expect(shell(container)).toBeTruthy();
  });
});

describe('手機で画面外へ出ない（大王 2026-08-16 の報告）', () => {
  // これが**本丸**。max-w-full が消えると 720px の箱がそのまま出て、
  // ページごと右へドラッグできる状態に戻る。
  it('外枠が max-w-full と md:max-w-none を両方持つ', () => {
    const { container } = renderList();
    const cls = shell(container).className;
    expect(cls).toContain('max-w-full');
    expect(cls).toContain('md:max-w-none');
  });

  // 幅そのものを消して「直した」ことにされると PC が壊れる。
  // インライン幅が残っていることを tripwire として押さえる。
  it('承認済みPC幅1040pxが残り、手機だけCSSで制約する', () => {
    const { container } = renderList();
    expect(shell(container).style.width).toBe('1040px');
  });

  it('内側スクローラが手機で横に動かない', () => {
    const { container } = renderList();
    const cls = (container.querySelector('.customer-dropdown-scroll') as HTMLElement).className;
    expect(cls).toContain('overflow-x-hidden');
    expect(cls).toContain('md:overflow-x-auto');
  });

  // 検索中は毎回ここを通る。忘れると「打った瞬間だけ横に伸びる」形で残る。
  it('ローディング表示にも同じ拘束が付いている', () => {
    const { container } = render(
      <CustomerSearchDropdown results={[]} visible loading onSelect={vi.fn()} />
    );
    const box = container.querySelector('.customer-search-status') as HTMLElement;
    expect(box, 'ローディング表示が見つからない').toBeTruthy();
    expect(box.className).toContain('max-w-full');
    expect(box.className).toContain('md:max-w-none');
  });
});

describe('手機では判別に使えない情報を出さない（大王裁定 2026-08-16）', () => {
  // 金額・回数・最終取引日は目の前のトラックを見ても確かめられない。
  // 隠すのは「見せない」ためではなく、名前と車牌に幅を回すため。
  it('取引実績のまとまりが hidden md:block', () => {
    renderList();
    const stats = screen.getByText('¥718,487').parentElement as HTMLElement;
    expect(stats.className).toContain('hidden');
    expect(stats.className).toContain('md:block');
  });

  // 行そのものが「この客を選ぶ」ボタンなので、狭い画面での露出は誤爆になる。
  it('編集・削除ボタンのまとまりが hidden md:flex', () => {
    renderList();
    const del = screen.getByTitle('顧客を削除');
    const group = del.parentElement as HTMLElement;
    expect(group.className).toContain('hidden');
    expect(group.className).toContain('md:flex');
  });

  it('名前と車牌は手機でも残る（回収した幅を回す先）', () => {
    renderList();
    expect(screen.getByText('近持')).toBeTruthy();
    expect(screen.getByText('相模')).toBeTruthy();
  });
});

describe('名前が長くても車牌を潰さない', () => {
  it('名前行が折り返せる（車牌カードは shrink-0 のまま）', () => {
    renderList({ results: [customer({ name: '株式会社サンライズメタルリサイクル' })] });
    const nameSpan = screen.getByText('株式会社サンライズメタルリサイクル');
    const row = nameSpan.parentElement?.parentElement as HTMLElement;
    expect(row.closest('.customer-candidate-identity')).toBeTruthy();
    expect(nameSpan.closest('.customer-candidate-row')).toBeTruthy();
  });

  it('名前が縮める側になる（min-w-0 が無いと単独で溢れる）', () => {
    renderList();
    const holder = screen.getByText('近持').parentElement as HTMLElement;
    expect(holder.className).toContain('min-w-0');
    expect(holder.className).toContain('md:min-w-[auto]');
  });
});

describe('リサイズ用のつまみが手機でタップを食わない', () => {
  // 素の jsdom では scrollHeight が 0 なので overflow 判定が偽のままで**描画されない**。
  // レイアウトを一時的に偽装して 4 つとも出させ、個数で押さえる。
  const patched: string[] = [];
  const patch = (prop: string, value: number) => {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
    patched.push(prop);
  };

  it('4 つのつまみがすべて hidden md:block', () => {
    patch('scrollHeight', 1000);
    patch('scrollWidth', 1000);
    patch('clientHeight', 100);
    patch('clientWidth', 100);
    try {
      const { container } = renderList();
      const handles = [...container.querySelectorAll('[class*="cursor-ns-resize"], [class*="cursor-ew-resize"], [class*="cursor-nwse-resize"], [class*="opacity-30"]')];
      expect(handles.length, 'つまみが 4 つ描画されていること（前提）').toBe(4);
      for (const h of handles) {
        expect(h.className, h.className).toContain('hidden md:block');
      }
    } finally {
      for (const p of patched) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[p];
      patched.length = 0;
    }
  });
});
