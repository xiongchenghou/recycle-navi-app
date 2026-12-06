// @vitest-environment jsdom
//
// **確定済み（印刷済・記帳済・作廃）の伝票へは書き戻せない** — その一点だけを見る守衛。
//
// なぜ要るか: この判定は画面 (`InputHistoryDialog` の `activeLocked ? … : <button>`) に
// 直書きされており、**下の `restoreById` は錠を一切見ない**。つまり
// 「復元ボタンを描かない」ことだけが唯一の錠で、画面をいじれば黙って外れる。
// 本プロジェクトの作法⑦「判断を JSX に直書きしない」がまさにこの形を指しているので、
// 描画で押さえておく。
//
// ⚠️ 印刷済＝業界の大前提として**その場で現金を渡し終えた伝票**。書き戻せてしまうと
// 「支払い済みの伝票の中身が後から変わる」ことになるので、ここは金の話である。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import InputHistoryDialog from './InputHistoryDialog';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useSlipEditLogStore } from '../stores/useSlipEditLogStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { SlipEdit } from '../utils/slipEditLog';
import type { SlipStatus } from '../types';

afterEach(cleanup);

const TAB_ID = 'tab-under-test';

function edit(): SlipEdit {
  return {
    id: 1, startedAt: Date.parse('2026-08-16T10:00:00+09:00'),
    at: Date.parse('2026-08-16T10:00:30+09:00'),
    tabId: TAB_ID, generation: 0, label: '4649',
    plateNo: '4649', customerName: 'テスト客',
    kind: 'clear',
    changes: [
      { row: 0, field: 'unit', before: '本', after: '' },
      { row: 0, field: 'grossWeight', before: '2', after: '' },
    ],
    lostTotal: 120000,
  };
}

/** 記録を1件だけ持ち、活動タブを与えた状態でダイアログを開く */
function openWith(slipStatus: SlipStatus) {
  const base = useSlipTabStore.getState().tabs[0];
  useSlipTabStore.setState({
    tabs: [{ ...base, id: TAB_ID, slipStatus, generation: 0 } as typeof base],
    activeTabId: TAB_ID,
  });
  useSlipEditLogStore.setState({ edits: [edit()] });
  render(<InputHistoryDialog open onClose={vi.fn()} />);
  // 操作は行を開いたときだけ出る。**開かずに queryBy で null を見ると、
  // 錠が外れていても「無い」と読めてしまう** ので必ず開く
  fireEvent.click(screen.getByRole('button', { name: '品名なし' }));
}

beforeEach(() => {
  // 三言語化（2026-09-01）で「復元」も理由の一文も i18n から来る。既定ロケールは中文なので、
  // 表示言語を日本語へ固定して<b>文言の断言をそのまま残す</b>
  // （守衛を緩めない・手本: components/cash/LedgerStatsPanel.render.test.tsx）。
  useLayoutStore.setState({ locale: 'ja-JP' });
  useSlipEditLogStore.setState({ edits: [] });
});

describe('前提: 材料が届いている', () => {
  it('記録が1件描かれる（空リストを「合格」と誤読しない）', () => {
    openWith('INPUTTING');
    expect(screen.getAllByText('テスト客').length).toBeGreaterThan(0);
    expect(screen.getByText('2 本')).toBeTruthy();
  });
});

describe('確定済みの伝票へは書き戻せない', () => {
  it.each([
    ['PRINTED' as SlipStatus, '印刷済'],
    ['LEDGER_CONFIRMED' as SlipStatus, '記帳済'],
    ['VOID' as SlipStatus, '作廃'],
  ])('%s（%s）のタブでは復元ボタンが存在しない', (status) => {
    openWith(status);
    expect(screen.queryByRole('button', { name: /復元/ })).toBeNull();
    // 代わりに理由が出ていること（黙って消えるのが一番危ない）
    expect(screen.getByText(/確定済みなので書き戻せません/)).toBeTruthy();
  });

  it('入力中のタブでは復元ボタンが在る（守衛が全部を塞いでいないことの反証）', () => {
    openWith('INPUTTING');
    expect(screen.queryByRole('button', { name: /復元/ })).not.toBeNull();
    expect(screen.queryByText(/確定済みなので書き戻せません/)).toBeNull();
  });
});
