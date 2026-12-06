// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import TabBar from './TabBar';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { SlipTabState } from '../types';
import { DEFAULT_SHORTCUTS, ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { useHoverPopover } from '../hooks/useHoverPopover';

/**
 * 道具の胶囊（大王 2026-10-24 屏 A）: TabBar が 1 つだけ描き、選択中の伝票の交易条の置き場へ差し込む。
 * 伝票を切り替えても作り直さない（出納帳の札が API を呼び直さない・開いた面板が閉じない）。
 */
const emptyTab = useSlipTabStore.getState().tabs[0];
const tab = (id: string): SlipTabState => ({ ...emptyTab, id, plateNo: id === 'a' ? '1234' : '5678', customerName: id });
const tabs = [tab('a'), tab('b')];
let mounts = 0;
function LedgerProbe() {
  useEffect(() => { mounts++; }, []);
  return <button type="button" data-testid="ledger-probe">出納帳</button>;
}
/** 現金補充の札と同じ形（ショートカットの合図で開いて入力へ焦点・外側の押下で閉じる）。本物は API を呼ぶので形だけ写す */
function RefillProbe() {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onShortcut = (e: Event) => {
      if ((e as CustomEvent).detail === 'cashRefill') { setOpen(true); setTimeout(() => inputRef.current?.focus(), 0); }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !inputRef.current?.contains(target)) setOpen(false);
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    document.addEventListener('keydown', onKey); document.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
      document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown);
    };
  }, []);
  // 本物と同じく、開いた面板は body へ出す（画面の真ん中・大王 2026-11-23）
  return <div ref={rootRef}><button type="button" className="cash-refill-chip__face" aria-expanded={open}
    onClick={() => { setOpen(true); setTimeout(() => inputRef.current?.focus(), 0); }}>現金補充</button>
    {open && createPortal(<input ref={inputRef} data-testid="refill-input" />, document.body)}</div>;
}
/** 出納帳の札と同じ開閉（useHoverPopover・焦点で開く）。本物は API を呼ぶので形だけ写す */
function HoverLedgerProbe() {
  const { rootProps, faceProps } = useHoverPopover();
  return <div {...rootProps}><button type="button" data-testid="daily-ledger-chip" {...faceProps}>出納帳</button></div>;
}
function Forms({ slots }: { slots: string[] }) {
  return <>{slots.map(id => (
    <div key={id} data-order-tab-id={id} className="contents">
      <div data-testid={`strip-${id}`}><div data-slot="order-tools" /></div>
    </div>
  ))}</>;
}
function Page({ activeTabId, slots = ['a', 'b'], ...rest }: Partial<ComponentProps<typeof TabBar>> & { slots?: string[] }) {
  return <>
    <TabBar tabs={tabs} tabOrder={tabs.map(x => x.id)} activeTabId={activeTabId ?? 'a'}
      onSelectTab={vi.fn()} onAddTab={vi.fn()} onCloseTab={vi.fn()} onCloseOthers={vi.fn()} onCloseAll={vi.fn()}
      onReorder={vi.fn()} onCopyTab={vi.fn()} onRefreshTab={vi.fn()} onOpenDrafts={vi.fn()} onOpenHistory={vi.fn()}
      ledgerChip={<LedgerProbe />} {...rest} />
    <Forms slots={slots} />
  </>;
}
const capsule = () => document.querySelector<HTMLElement>('.order-tools-capsule')!;

beforeEach(() => {
  mounts = 0;
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear(),
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('道具の胶囊は選択中の伝票の交易条へ 1 つだけ', () => {
  it('選択中の伝票の置き場に入り、中身は 1 組だけ（伝票の数だけ描かない）', () => {
    render(<Page />);
    expect(capsule().dataset.docked).toBe('true');
    expect(screen.getByTestId('strip-a').contains(capsule())).toBe(true);
    expect(screen.getAllByTestId('ledger-probe')).toHaveLength(1);
    expect(document.querySelectorAll('.order-tools-capsule')).toHaveLength(1);
  });

  it('順は 出納帳 → すべての伝票 → 下書き一覧 → 入力の記録（標籤の行には残らない）', () => {
    render(<Page />);
    const order = [...screen.getByTestId('order-tools-panel').children].map(el =>
      el.getAttribute('data-testid') ?? (el.classList.contains('order-tabs-open') ? 'all'
        : el.classList.contains('order-tools-menu__sep') ? 'sep' : el.getAttribute('aria-label')));
    // 最下に区切りと「ショートカットを設定…」（大王 2026-10-26 裁定③）。その上に表示の 3 行（品目明細の見出しから移した・方案 A・大王 11-07）
    expect(order).toEqual(['ledger-probe', 'all', '下書き一覧', '入力の記録', 'sep', 'slip-view-prefs', 'sep', 'order-shortcut-settings-open']);
    expect(screen.getByTestId('order-tools-inline').childElementCount).toBe(0);
  });

  it('伝票を切り替えると置き場だけ移り、中身は作り直さない', () => {
    const { rerender } = render(<Page />);
    rerender(<Page activeTabId="b" />);
    expect(screen.getByTestId('strip-b').contains(capsule())).toBe(true);
    expect(screen.getByTestId('strip-a').contains(capsule())).toBe(false);
    expect(mounts).toBe(1);
  });

  it('置き場が無い（手機・読み込み中）ときは標籤の行に並び、置き場が出た瞬間に移る', async () => {
    function Late() {
      const [ready, setReady] = useState(false);
      return <><button type="button" onClick={() => setReady(true)}>ready</button>
        <Page slots={ready ? ['a'] : []} /></>;
    }
    render(<Late />);
    expect(capsule().dataset.docked).toBe('false');
    expect(screen.getByTestId('order-tools-inline').contains(capsule())).toBe(true);
    await act(async () => { fireEvent.click(screen.getByText('ready')); });
    expect(capsule().dataset.docked).toBe('true');
    expect(screen.getByTestId('strip-a').contains(capsule())).toBe(true);
  });

  it('伝票の画面が後から置き場を出しても（TabBar が描き直されなくても）移る', async () => {
    function Shell() {
      return <div data-order-tab-id="a" className="contents"><div data-testid="strip-a" /></div>;
    }
    render(<><TabBar tabs={tabs} tabOrder={tabs.map(x => x.id)} activeTabId="a"
      onSelectTab={vi.fn()} onAddTab={vi.fn()} onCloseTab={vi.fn()} onCloseOthers={vi.fn()} onCloseAll={vi.fn()}
      onReorder={vi.fn()} onCopyTab={vi.fn()} onRefreshTab={vi.fn()} ledgerChip={<LedgerProbe />} /><Shell /></>);
    expect(capsule().dataset.docked).toBe('false');
    const slot = document.createElement('div');
    slot.dataset.slot = 'order-tools';
    await act(async () => { screen.getByTestId('strip-a').appendChild(slot); await Promise.resolve(); });
    expect(capsule().dataset.docked).toBe('true');
    expect(slot.contains(capsule())).toBe(true);
  });
});

describe('道具は「☰」1 つに畳む（大王 2026-10-25）', () => {
  const trigger = () => screen.getByTestId('order-tools-menu');
  const panel = () => screen.getByTestId('order-tools-panel');

  it('押すと開き、もう一度押すと閉じる・Esc と外側の押下でも閉じる', () => {
    render(<Page />);
    expect(panel().dataset.open).toBe('false');
    fireEvent.click(trigger());
    expect(panel().dataset.open).toBe('true');
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(trigger());
    expect(panel().dataset.open).toBe('false');
    fireEvent.click(trigger());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(panel().dataset.open).toBe('false');
    fireEvent.click(trigger());
    fireEvent.mouseDown(document.body);
    expect(panel().dataset.open).toBe('false');
  });

  it('項目を押すとその機能が動き、メニューは閉じる（出納帳の札は作り直さない）', () => {
    const onOpenDrafts = vi.fn();
    render(<Page onOpenDrafts={onOpenDrafts} />);
    fireEvent.click(trigger());
    fireEvent.mouseDown(screen.getByLabelText('下書き一覧'));
    expect(panel().dataset.open).toBe('true');
    fireEvent.click(screen.getByLabelText('下書き一覧'));
    expect(onOpenDrafts).toHaveBeenCalledTimes(1);
    expect(panel().dataset.open).toBe('false');
    expect(mounts).toBe(1);
  });
});

describe('現金補充は画面の真ん中に浮かべ、☰ の一覧とは別に開く（大王 2026-11-23 問答卡「屏幕居中浮框」・A 審 #1095）', () => {
  it('☰ が閉じたまま F4 で開いても、面板は body に在って焦点が入る。☰ は閉じたまま', async () => {
    render(<Page ledgerChip={<><LedgerProbe /><RefillProbe /></>} />);
    const panel = screen.getByTestId('order-tools-panel');
    expect(panel.dataset.open).toBe('false');
    fireEvent.keyDown(document, { key: 'F4' });
    await act(async () => { await new Promise(r => setTimeout(r, 10)); });
    const input = screen.getByTestId('refill-input');
    expect(panel.contains(input)).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(panel.dataset.open).toBe('false');
    // ☰ を押すと現金補充は閉じ、☰ の一覧が開く
    await act(async () => {
      fireEvent.mouseDown(screen.getByTestId('order-tools-menu'));
      fireEvent.click(screen.getByTestId('order-tools-menu'));
      await Promise.resolve();
    });
    expect(screen.queryByTestId('refill-input')).toBeNull();
    expect(panel.dataset.open).toBe('true');
  });

  it('☰ の中の「現金補充」を押したら ☰ を閉じる（一覧が浮き面板の横に残って注文を覆わない）', async () => {
    render(<Page ledgerChip={<><LedgerProbe /><RefillProbe /></>} />);
    const panel = screen.getByTestId('order-tools-panel');
    fireEvent.click(screen.getByTestId('order-tools-menu'));
    expect(panel.dataset.open).toBe('true');
    await act(async () => {
      const face = panel.querySelector<HTMLButtonElement>('.cash-refill-chip__face')!;
      fireEvent.mouseDown(face);
      fireEvent.click(face);
      await new Promise(r => setTimeout(r, 10));
    });
    expect(document.activeElement).toBe(screen.getByTestId('refill-input'));
    expect(panel.dataset.open).toBe('false');
  });
});

describe('出納帳のショートカットは出納帳そのものの開閉を見る（Codex 審 #1145）', () => {
  it('☰ だけ開いているときに押すと ☰ を閉じずに出納帳を開き、出納帳が開いていればもう一度で閉じる', async () => {
    useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS, dailyLedger: 'Alt+L' }, loadedFor: null });
    try {
      render(<Page ledgerChip={<HoverLedgerProbe />} />);
      const panel = screen.getByTestId('order-tools-panel');
      const chip = screen.getByTestId('daily-ledger-chip');
      fireEvent.click(screen.getByTestId('order-tools-menu'));
      expect(panel.dataset.open).toBe('true');
      expect(chip.getAttribute('aria-expanded')).toBe('false');
      act(() => { fireEvent.keyDown(document.body, { key: 'l', code: 'KeyL', altKey: true }); });
      await act(async () => { await new Promise(r => setTimeout(r, 10)); });
      expect(panel.dataset.open).toBe('true');
      expect(chip.getAttribute('aria-expanded')).toBe('true');
      act(() => { fireEvent.keyDown(document.body, { key: 'l', code: 'KeyL', altKey: true }); });
      await act(async () => { await new Promise(r => setTimeout(r, 250)); });
      expect(panel.dataset.open).toBe('false');
    } finally {
      useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS } });
    }
  });
});

describe('OCR・外場の格は ☰ の一覧のいちばん上（大王 2026-11-07 問答卡・220 の「☰ の左」を覆す）', () => {
  let cellMounts = 0;
  function CellProbe() {
    useEffect(() => { cellMounts++; }, []);
    return <span data-testid="row-notice">OCR</span>;
  }
  beforeEach(() => { cellMounts = 0; });

  it('☰ の一覧のいちばん上に入り、交易条の表にも標籤の行にも無い', () => {
    render(<Page rowNotice={<CellProbe />} />);
    const panel = screen.getByTestId('order-tools-panel');
    expect(panel.firstElementChild).toBe(screen.getByTestId('order-tools-status'));
    expect(screen.getByTestId('order-tools-status').contains(screen.getByTestId('row-notice'))).toBe(true);
    expect(screen.getByTestId('row-notice').closest('.entry-tabbar')).toBeNull();
    expect(screen.getAllByTestId('row-notice')).toHaveLength(1);
  });

  it('伝票を切り替えても格は作り直さない（開いた浮き層と 5 秒の緑を失わない）', () => {
    const { rerender } = render(<Page rowNotice={<CellProbe />} />);
    rerender(<Page activeTabId="b" rowNotice={<CellProbe />} />);
    expect(screen.getByTestId('strip-b').contains(screen.getByTestId('row-notice'))).toBe(true);
    expect(cellMounts).toBe(1);
  });

  it('格が無い頁では一覧に格の行も区切りも足さない', () => {
    render(<Page />);
    expect(screen.queryByTestId('order-tools-status')).toBeNull();
  });

  it('点は知らせがあるときだけ ☰ の角に灯る（黄＝問題・青＝営業前）。読み上げにも足す', () => {
    const { rerender } = render(<Page rowNotice={<CellProbe />} />);
    expect(screen.queryByTestId('order-tools-menu-dot')).toBeNull();
    expect(screen.getByTestId('order-tools-menu').getAttribute('aria-label')).toBe('メニュー');
    rerender(<Page rowNotice={<CellProbe />} menuAlert="warn" />);
    expect(screen.getByTestId('order-tools-menu-dot').dataset.tone).toBe('warn');
    expect(screen.getByTestId('order-tools-menu').getAttribute('aria-label')).toContain('OCR・外場に問題があります');
    rerender(<Page rowNotice={<CellProbe />} menuAlert="pre" />);
    expect(screen.getByTestId('order-tools-menu-dot').dataset.tone).toBe('pre');
  });

  it('格の浮き層（body に描かれる）の中を押しても ☰ は閉じない・外を押せば閉じる', () => {
    render(<><Page rowNotice={<CellProbe />} /><div className="order-status-pop" data-testid="pop"><button type="button">x</button></div>
      <button type="button" data-testid="outside">o</button></>);
    fireEvent.click(screen.getByTestId('order-tools-menu'));
    expect(screen.getByTestId('order-tools-panel').dataset.open).toBe('true');
    fireEvent.mouseDown(screen.getByText('x'));
    expect(screen.getByTestId('order-tools-panel').dataset.open).toBe('true');
    fireEvent.mouseDown(screen.getByTestId('outside'));
    expect(screen.getByTestId('order-tools-panel').dataset.open).toBe('false');
  });
});
