// @vitest-environment jsdom
//
// 走っている読み取りの帯（第 2 便 2-B・下半段）。
//
// 🔴 ここで守りたいのは 2 つ:
//   ① **どの状態でも人が行き止まりにならない**（中止 / ファイルを選ぶ / 閉じる のどれかが必ず在る）
//   ② **宛先を名乗る** —— 顧客が入れ替わっても、この便が誰のものかは動かない
//
// ⚠️ 既定ロケールは中文なので、日本語で断言する前に切り替える。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';

const api = {
  getOcr: vi.fn(),
  applyOcr: vi.fn(),
  markOcrReviewed: vi.fn(),
};

vi.mock('../../api/idDocuments', () => ({
  idDocumentApi: new Proxy({}, {
    get: (_t, k: string) => (...a: unknown[]) =>
      (api as Record<string, (...x: unknown[]) => unknown>)[k]?.(...a),
  }),
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(),
  }),
}));

import IdScanBanner from './IdScanBanner';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { IdScanEntry } from '../../stores/useIdScanStore';
import type { ScanJobMode } from '../../api/idDocuments';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  for (const fn of Object.values(api)) fn.mockReset();
  api.markOcrReviewed.mockResolvedValue({ data: undefined });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function entry(over: Partial<IdScanEntry> = {}): IdScanEntry {
  return {
    jobId: 11,
    tabId: 'tab-1',
    customerId: 7,
    customerName: '架空 太郎',
    plateNo: '1234',
    side: 'FRONT',
    mode: 'SCAN_AND_COPY',
    startedAt: Date.now(),
    job: null,
    phase: 'running',
    acknowledged: false,
    ...over,
  };
}

function mount(e: IdScanEntry, attachPrompt?: { who: string; onAttach: () => void; onReject: () => void }) {
  const onCancel = vi.fn();
  const onDismiss = vi.fn();
  const onPickFile = vi.fn();
  const onApplied = vi.fn();
  render(
    <IdScanBanner
      entry={e}
      current={{}}
      onCancel={onCancel}
      onDismiss={onDismiss}
      onPickFile={onPickFile}
      onApplied={onApplied}
      attachPrompt={attachPrompt ?? null}
    />
  );
  return { onCancel, onDismiss, onPickFile, onApplied };
}

async function click(el: HTMLElement) {
  await act(async () => { fireEvent.click(el); });
}

const doneJob = (mode: ScanJobMode) => ({ id: 11, status: 'DONE' as const, mode });

describe('🔴 宛先を名乗る（大王の裁定「条留着、写明这一便是给○○的」）', () => {
  it('押した時点の顧客名を出す', () => {
    mount(entry());
    expect(screen.getByTestId('id-scan-banner-who').textContent).toContain('架空 太郎');
  });

  it('顧客が決まっていない便は車号で名乗る', () => {
    mount(entry({ customerId: null, customerName: null, plateNo: '5678' }));
    expect(screen.getByTestId('id-scan-banner-who').textContent).toContain('5678');
  });
});

describe('🔴 行き止まりを作らない', () => {
  it('走っている間は中止できる（依頼が立つ前も）', async () => {
    const { onCancel } = mount(entry({ phase: 'starting' }));
    await click(screen.getByText('中止'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it.each(['failed', 'timeout', 'offline'] as const)(
    '%s では「ファイルを選ぶ」が出る（その日の唯一の逃げ道）',
    async (phase) => {
      const { onPickFile } = mount(entry({ phase }));
      await click(screen.getByText('ファイルを選ぶ'));
      expect(onPickFile).toHaveBeenCalledTimes(1);
    }
  );

  it('終わった便は畳める', async () => {
    const { onDismiss } = mount(entry({ phase: 'done', job: doneJob('SCAN_AND_COPY') }));
    await click(screen.getByText('閉じる'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('走っている間は畳めない（走っている便を画面から消さない）', () => {
    mount(entry({ phase: 'running' }));
    expect(screen.queryByText('閉じる')).toBeNull();
  });

  it('失敗の理由は現場の言葉で出す（生のコードだけにしない）', () => {
    mount(entry({ phase: 'failed', error: 'card_not_found: 0 dark pixels' }));
    expect(screen.getByText('原稿台に証明書が見つかりませんでした。載せてから、もう一度お試しください。')).toBeTruthy();
  });
});

describe('読み取り結果の確認は帯の下でその場に開く（弾窓にしない）', () => {
  it('画像を残す便では確認へ進める', async () => {
    api.getOcr.mockResolvedValue({
      data: { ocrStatus: 'DONE', fields: { name: '架空 花子' } },
    });
    mount(entry({ phase: 'done', job: doneJob('SCAN_AND_COPY') }));
    await click(screen.getByText('読み取った内容を確認'));
    await waitFor(() => expect(screen.getByTestId('ocr-apply-panel')).toBeTruthy());
    expect(screen.getByText('架空 花子')).toBeTruthy();
  });

  /**
   * 🔴 紙だけの便には読み取り結果が存在しない（画像をどこにも保存していない）。
   * 釦を出すと、押しても永久に空の面が開く。
   */
  it('紙だけの便では確認の釦が出ない', () => {
    mount(entry({ phase: 'done', mode: 'COPY_ONLY', job: doneJob('COPY_ONLY') }));
    expect(screen.queryByText('読み取った内容を確認')).toBeNull();
    expect(screen.getByText('コピーを 1 枚出しました。画像は保存していません')).toBeTruthy();
  });

  it('「残さない」は 1 件も送らないが、確認の印は押す', async () => {
    api.getOcr.mockResolvedValue({
      data: { ocrStatus: 'DONE', fields: { name: '架空 花子' } },
    });
    mount(entry({ phase: 'done', job: doneJob('SCAN_AND_COPY') }));
    await click(screen.getByText('読み取った内容を確認'));
    await waitFor(() => expect(screen.getByTestId('ocr-apply-panel')).toBeTruthy());

    await click(screen.getByRole('button', { name: '確認済み・変更不要' }));
    await waitFor(() => expect(api.markOcrReviewed).toHaveBeenCalledTimes(1));
    expect(api.applyOcr).not.toHaveBeenCalled();
    expect(screen.getByTestId('id-scan-banner-note')).toBeTruthy();
  });
});

/* ══════════════════════════════════════════════════════════════════
   預かりを顧客へ紐付ける確認（大王の裁定 2026-09-05）
   ══════════════════════════════════════════════════════════════════ */

describe('🔴 既存のお客様への紐付けは帯の一行で確かめる（弾窓にしない）', () => {
  const prompt = () => ({ who: '架空 太郎', onAttach: vi.fn(), onReject: vi.fn() });

  it('宛先の名前を出して聞く', () => {
    const p = prompt();
    mount(entry({ customerId: null, phase: 'done', intakeId: 55, job: doneJob('SCAN_AND_COPY') }), p);
    expect(screen.getByTestId('id-scan-attach-prompt').textContent).toContain('架空 太郎');
  });

  it('「はい」で登録、「別の人」で預かりに残す', async () => {
    const p = prompt();
    mount(entry({ customerId: null, phase: 'done', intakeId: 55, job: doneJob('SCAN_AND_COPY') }), p);
    await click(screen.getByText('はい'));
    expect(p.onAttach).toHaveBeenCalledTimes(1);

    cleanup();
    const q = prompt();
    mount(entry({ customerId: null, phase: 'done', intakeId: 55, job: doneJob('SCAN_AND_COPY') }), q);
    await click(screen.getByText('別の人'));
    expect(q.onReject).toHaveBeenCalledTimes(1);
  });

  it('聞く必要が無い便には出さない', () => {
    mount(entry({ phase: 'done', job: doneJob('SCAN_AND_COPY') }));
    expect(screen.queryByTestId('id-scan-attach-prompt')).toBeNull();
  });
});
