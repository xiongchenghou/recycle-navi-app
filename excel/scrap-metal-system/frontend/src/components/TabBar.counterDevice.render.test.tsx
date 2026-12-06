// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import TabBar from './TabBar';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import type { SlipTabState } from '../types';
import { translate } from '../i18n';

/**
 * 🔴 <b>どのタブが iPad を握っているか、一目で判る</b>（大王 2026-09-20）。
 *
 * <p>大王の原話:「我可能我光看标签我就不知道是哪个标签现在之内利用这个摄像头、
 * 利用这个客户 OCR 系统……如果说真多标签的话，启动哪个标签在用我真不知道」</p>
 *
 * <p>受付は PC 1 台につき同時に 1 件しか走らないので、印は<b>最大 1 枚</b>にしか付かない。
 * タブバーは常に一行（裁定 2026-09-16）なので、幅を食う札ではなく小さな印にしてある。</p>
 */
const emptyTab = useSlipTabStore.getState().tabs[0];
const HOLDS = translate('zh-CN', 'counterStrip.holdsDevice');

function tab(id: string, plateNo: string): SlipTabState {
  return { ...emptyTab, id, plateNo, customerName: `客${id}` };
}

function props() {
  return {
    tabs: [tab('a', '1234'), tab('b', '5678')],
    tabOrder: ['a', 'b'], activeTabId: 'a',
    onSelectTab: vi.fn(), onAddTab: vi.fn(), onCloseTab: vi.fn(),
    onCloseOthers: vi.fn(), onCloseAll: vi.fn(), onReorder: vi.fn(),
    onCopyTab: vi.fn(), onRefreshTab: vi.fn(), onOpenDrafts: vi.fn(), onOpenHistory: vi.fn(),
  };
}

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear(),
  });
  useLayoutStore.setState({ locale: 'zh-CN', theme: 'light', resolvedTheme: 'light' });
  useCounterDeviceStore.setState({ state: null });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); useCounterDeviceStore.setState({ state: null }); });

describe('どのタブが iPad を握っているか', () => {
  it('占めているタブにだけ印が付く', () => {
    useCounterDeviceStore.setState({ state: { readiness: 'READY',
      live: { pcTabKey: 'b', plateNo: '5678', operatorName: '真', since: null } } });

    render(<TabBar {...props()} />);

    const marks = screen.getAllByTitle(HOLDS);
    expect(marks).toHaveLength(1);
    // 🔴 印が付いているのが「b」であること —— 1 枚に付いてさえいれば緑、では守れない
    expect(marks[0]!.closest('[data-tab-id]')?.getAttribute('data-tab-id')).toBe('b');
  });

  /** 陰性対照: 誰も使っていなければ、どのタブにも印は無い */
  it('空いていれば、どのタブにも印は付かない', () => {
    useCounterDeviceStore.setState({ state: { readiness: 'READY' } });

    render(<TabBar {...props()} />);

    expect(screen.queryAllByTitle(HOLDS)).toHaveLength(0);
  });

  /**
   * 🔴 別の PC が握っている受付の印を、こちらのタブに付けない。
   * `pcTabKey` が手元に無い id のときは、どのタブも自分のものだと名乗らない。
   */
  it('別の PC から起こされた受付では、こちらのどのタブにも印は付かない', () => {
    useCounterDeviceStore.setState({ state: { readiness: 'READY',
      live: { pcTabKey: 'tab-他PC', plateNo: '9999', operatorName: '花子', since: null } } });

    render(<TabBar {...props()} />);

    expect(screen.queryAllByTitle(HOLDS)).toHaveLength(0);
  });
});

/**
 * 🔴 iPad の客の様子の角標（OCR iPad 流程改版 第②便・草稿 52HLVbtLd7ojozowwZKt12）。
 * 赤い四角＝要去帮・橙の丸＝停太久・緑のチェック＝客已确认。印の外寸 16px のまま重ねる（裁定 111）。
 */
describe('iPad の客の様子の角標', () => {
  const badgeOf = (tabId: string) =>
    document.querySelector(`[data-tab-id="${tabId}"] [data-testid="tab-counter-badge"]`);

  it.each([
    ['RED', 'SCAN_FAIL', 'red', 'counterBadge.scanFail'],
    ['ORANGE', 'STALL_PROFILE', 'orange', 'counterBadge.stall.profile'],
    ['GREEN', 'CONFIRMED', 'green', 'counterBadge.confirmed'],
  ] as const)('%s／%s は握っているタブの印に %s の角標と理由の一言', (tone, reason, cls, key) => {
    useCounterDeviceStore.setState({ state: { readiness: 'READY',
      live: { pcTabKey: 'b', plateNo: '5678', operatorName: '真', since: null },
      tabBadge: { pcTabKey: 'b', tone, reason, seconds: 95 } } });

    render(<TabBar {...props()} />);

    expect(badgeOf('b')?.className).toContain(`entry-tab__counter-badge--${cls}`);
    expect(badgeOf('a')).toBeNull();
    const mark = document.querySelector('[data-tab-id="b"] .entry-tab__counter-device')!;
    expect(mark.getAttribute('title')).toBe(translate('zh-CN', key, { n: 95 }));
    // 🔴 角標は印の中に重ねる —— 印の外へ足して幅を変えない（裁定 111）
    expect(mark.contains(badgeOf('b'))).toBe(true);
    expect(mark.querySelector('svg')?.getAttribute('class')).toBe('w-4 h-4');
  });

  /** 客が確認した後は iPad を握っていない（live が無い）—— それでも角標の付いた 1 枚に印を出す */
  it('iPad を握っていなくても、角標が指す 1 枚には印と角標が出る', () => {
    useCounterDeviceStore.setState({ state: { readiness: 'READY',
      tabBadge: { pcTabKey: 'a', tone: 'GREEN', reason: 'CONFIRMED', seconds: 3 } } });

    render(<TabBar {...props()} />);

    expect(badgeOf('a')?.className).toContain('--green');
    expect(document.querySelectorAll('.entry-tab__counter-device')).toHaveLength(1);
  });

  /** 陰性対照: 知らない理由・手元に無いタブには出さない（印も名乗らない） */
  it('知らない理由や別の PC のタブには何も出さない', () => {
    useCounterDeviceStore.setState({ state: { readiness: 'READY',
      tabBadge: { pcTabKey: 'tab-他PC', tone: 'RED', reason: 'WAIT_STAFF', seconds: 1 } } });
    const { unmount } = render(<TabBar {...props()} />);
    expect(document.querySelectorAll('[data-testid="tab-counter-badge"]')).toHaveLength(0);
    unmount();

    useCounterDeviceStore.setState({ state: { readiness: 'READY',
      tabBadge: { pcTabKey: 'a', tone: 'RED', reason: 'SOMETHING_NEW', seconds: 1 } } });
    render(<TabBar {...props()} />);
    expect(document.querySelectorAll('[data-testid="tab-counter-badge"]')).toHaveLength(0);
    expect(document.querySelectorAll('.entry-tab__counter-device')).toHaveLength(0);
  });
});
