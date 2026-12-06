import { describe, it, expect, vi } from 'vitest';
import { historyPrintPostAttachFailures, historyPrintSignatureNotice, notifyHistoryPrintSent, postAttachToastId, presentPostAttachFailures, retryPostAttachAll } from './historyPrintSignature';

/** 履歴の印刷前に署名を結んだ結果の一行（裁定 252〔仮番〕・大王 2026-11-10「A」）。 */
describe('historyPrintSignatureNotice', () => {
  it('結べたら成功の一行', () => {
    expect(historyPrintSignatureNotice({ linked: true, reason: 'LINKED', count: 1, slipIds: [9] }))
      .toEqual({ kind: 'success', key: 'history.printSignature.linked' });
  });

  it('0 件は「署名が見つかりませんでした」', () => {
    expect(historyPrintSignatureNotice({ linked: false, reason: 'NO_CANDIDATE', count: 0 }))
      .toEqual({ kind: 'info', key: 'history.printSignature.none' });
  });

  it('2 件以上は件数つきで「伝票入力で処理」', () => {
    expect(historyPrintSignatureNotice({ linked: false, reason: 'AMBIGUOUS', count: 3 }))
      .toEqual({ kind: 'warning', key: 'history.printSignature.ambiguous', params: { count: 3 } });
  });

  it('件数が欠けた AMBIGUOUS は 2 と言う（0 回・NaN 回と出さない）', () => {
    expect(historyPrintSignatureNotice({ linked: false, reason: 'AMBIGUOUS' }))
      .toMatchObject({ params: { count: 2 } });
    expect(historyPrintSignatureNotice({ linked: false, reason: 'AMBIGUOUS', count: 0 }))
      .toMatchObject({ params: { count: 2 } });
  });

  it('対象外・断られたときは「自動で結べませんでした」', () => {
    for (const reason of ['EXCLUDED', 'REFUSED']) {
      expect(historyPrintSignatureNotice({ linked: false, reason }))
        .toEqual({ kind: 'warning', key: 'history.printSignature.manual' });
    }
  });

  it('🔴 対象外の伝票・呼び出し失敗では黙る（毎回の印刷で警告を出さない）', () => {
    for (const reason of ['SALE', 'VOIDED', 'FORCED_PRINT', 'ALREADY_LINKED', 'NO_SLIP', 'SOMETHING_NEW', null, undefined]) {
      expect(historyPrintSignatureNotice({ linked: false, reason })).toBeNull();
    }
    expect(historyPrintSignatureNotice(null)).toBeNull();
    expect(historyPrintSignatureNotice(undefined)).toBeNull();
  });
});

describe('notifyHistoryPrintSent（履歴から刷ったら iPad の明細を 30 秒で閉じる・裁定 253〔仮番〕）', () => {
  it('刷った束の全枚へ 1 回ずつ知らせる（重複・不正な番号は飛ばす）', () => {
    const mark = vi.fn((_id: number) => Promise.resolve());
    notifyHistoryPrintSent([101, 102, 101, 0, -3, 1.5], mark);
    expect(mark.mock.calls.map(c => c[0])).toEqual([101, 102]);
  });

  it('🔴 失敗しても投げない（印刷を止めない）', async () => {
    const rejected = vi.fn((_id: number) => Promise.reject(new Error("offline")));
    const thrown = vi.fn((_id: number): Promise<void> => { throw new Error("sync"); });
    expect(() => notifyHistoryPrintSent([7], rejected)).not.toThrow();
    expect(() => notifyHistoryPrintSent([7, 8], thrown)).not.toThrow();
    expect(thrown).toHaveBeenCalledTimes(2);
    await Promise.resolve();
  });
});

/** 結べた後の後始末（写し・主档・台帳）が落ちた枚（監査 08-swallow P1）。 */
describe('historyPrintPostAttachFailures', () => {
  it('後端が返した落ちた枚を、重複と不正な値を除いて返す', () => {
    expect(historyPrintPostAttachFailures({ linked: true, postAttachFailed: [901, 900, 901, 0, -1, 1.5] }))
      .toEqual([901, 900]);
  });

  it('結べていない・欄が無い（古い後端）・呼び出し失敗は空', () => {
    expect(historyPrintPostAttachFailures({ linked: false, postAttachFailed: [900] })).toEqual([]);
    expect(historyPrintPostAttachFailures({ linked: true })).toEqual([]);
    expect(historyPrintPostAttachFailures({ linked: true, postAttachFailed: null })).toEqual([]);
    expect(historyPrintPostAttachFailures(null)).toEqual([]);
  });
});

describe('retryPostAttachAll', () => {
  it('ok にならなかった枚だけ残す（通信断で投げた枚も残す）', async () => {
    const call = vi.fn(async (id: number) => {
      if (id === 1) return { ok: true };
      if (id === 2) return { ok: false, reason: 'FAILED' };
      throw new Error('net');
    });
    expect(await retryPostAttachAll([1, 2, 3], call)).toEqual([2, 3]);
    expect(call).toHaveBeenCalledTimes(3);
  });

  it('返事が null（古い後端）も残す —— 直ったと言わない', async () => {
    expect(await retryPostAttachAll([5], async () => null)).toEqual([5]);
  });

  it('全部 ok なら空', async () => {
    expect(await retryPostAttachAll([1, 2], async () => ({ ok: true }))).toEqual([]);
  });
});

describe('presentPostAttachFailures', () => {
  const t = (k: string) => k;
  function toaster() {
    return { warning: vi.fn(), success: vi.fn() };
  }

  it('落ちた枚が無ければ何も出さない', () => {
    const toast = toaster();
    presentPostAttachFailures([], { toast, t, retry: vi.fn() });
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('🔴 消えない一行＋「再試行」（同じ伝票の一行は 1 つだけ）', () => {
    const toast = toaster();
    presentPostAttachFailures([901, 900], { toast, t, retry: vi.fn() });
    const [message, options] = toast.warning.mock.calls[0];
    expect(message).toBe('history.printSignature.postAttachFailed');
    expect(options.duration).toBe(Number.POSITIVE_INFINITY);
    expect(options.id).toBe(postAttachToastId([900, 901]));
    expect(options.action.label).toBe('history.printSignature.retry');
  });

  it('再試行で全部直れば同じ一行を成功へ差し替える', async () => {
    const toast = toaster();
    const retry = vi.fn(async () => ({ ok: true }));
    presentPostAttachFailures([900], { toast, t, retry });
    toast.warning.mock.calls[0][1].action.onClick();
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(toast.success.mock.calls[0]).toEqual(['history.printSignature.retryDone', { id: postAttachToastId([900]) }]);
    expect(retry).toHaveBeenCalledWith(900);
  });

  it('まだ落ちた枚が残れば、残りだけで言い直す', async () => {
    const toast = toaster();
    const retry = vi.fn(async (id: number) => ({ ok: id === 900 }));
    presentPostAttachFailures([900, 901], { toast, t, retry });
    toast.warning.mock.calls[0][1].action.onClick();
    await vi.waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(2));
    expect(toast.warning.mock.calls[1][1].id).toBe(postAttachToastId([901]));
    expect(toast.success).not.toHaveBeenCalled();
  });
});
