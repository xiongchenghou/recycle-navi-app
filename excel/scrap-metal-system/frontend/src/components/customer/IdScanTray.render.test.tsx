// @vitest-environment jsdom
//
// 走っている便を並べる盆。**古い便を締め出さない**のが要点。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';

vi.mock('../../api/idDocuments', () => ({ idDocumentApi: {} }));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }),
}));

import IdScanTray from './IdScanTray';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { IdScanEntry } from '../../stores/useIdScanStore';

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(() => cleanup());

function entry(jobId: number, name: string): IdScanEntry {
  return {
    jobId,
    tabId: 'tab-1',
    customerId: 7,
    customerName: name,
    side: 'FRONT',
    mode: 'SCAN_AND_COPY',
    startedAt: Date.now(),
    job: null,
    phase: 'running',
    acknowledged: false,
  };
}

function mount(entries: IdScanEntry[]) {
  render(
    <IdScanTray
      entries={entries}
      current={{}}
      onCancel={vi.fn()}
      onDismiss={vi.fn()}
      onPickFile={vi.fn()}
      onApplied={vi.fn()}
    />
  );
}

describe('IdScanTray', () => {
  /**
   * 🔴 2 便目が 1 便目を隠すと、<b>1 便目の中止が押せなくなる</b> ——
   * 機械は読み続けているのに止める手段が画面から消える。
   */
  it('走っている便を全部並べる（新しい便が古い便を隠さない）', () => {
    mount([entry(12, '二人目'), entry(11, '一人目')]);
    expect(screen.getAllByTestId('id-scan-banner')).toHaveLength(2);
    expect(screen.getAllByText('中止')).toHaveLength(2);
  });

  /**
   * 🔴 <b>説明の行は 1 つも常駐させない</b>（大王の指摘 2 巡目）。
   *
   * <p>1 巡目は「原稿台へ置け」を常駐させていて、機械が居ない日に嘘になった。
   * 2 巡目でそれを「複合機が繋がっていません」へ差し替えたら、今度は
   * <b>見出しと入力の間に行が挟まって顧客名の枠だけ下がった</b>
   * （大王「为什么把姓名往下移，不好看」）。<b>説明は小札そのものが名乗る</b>。</p>
   */
  it('走っている便が無ければ 1 行も描かない（顧客名の枠を下げない）', () => {
    mount([]);
    expect(screen.queryByTestId('id-scan-tray')).toBeNull();
    expect(screen.queryByTestId('id-scan-place-first')).toBeNull();
    expect(screen.queryByTestId('id-scan-notice-offline')).toBeNull();
  });

  it('走っている便が在るときも、説明の行は足さない', () => {
    mount([entry(11, '一人目')]);
    expect(screen.getAllByTestId('id-scan-banner')).toHaveLength(1);
    expect(screen.queryByTestId('id-scan-place-first')).toBeNull();
    expect(screen.queryByTestId('id-scan-notice-offline')).toBeNull();
  });


});
