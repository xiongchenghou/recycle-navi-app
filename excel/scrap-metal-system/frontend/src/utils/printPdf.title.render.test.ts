// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { printPdfBlob } from './printPdf';
import { PrintWindowError } from './printWindowError';

/**
 * 印刷ダイアログの「PDFとして保存」既定ファイル名は document.title から作られる
 * （iframe に PDF の /Title を埋め込むだけでは効かなかった — 大王の実機報告 2026-08-24）。
 * ここでは実際のブラウザ印刷は動かせないので、load / print / afterprint を模擬し、
 * Promise の成功・失敗と document.title / iframe / URL の復元を固定する。
 */
describe('printPdfBlob — 印刷起動・失敗・一時資源の復元', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // jsdom は createObjectURL を実装していない
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.clearAllTimers();
    document.querySelectorAll('iframe').forEach((iframe) => iframe.remove());
    document.title = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('title を渡すと印刷起動中は document.title が差し替わる', async () => {
    document.title = '金属スクラップリサイクル管理システム';

    const promise = printPdfBlob(new Blob(['dummy'], { type: 'application/pdf' }), '買い伝票_90034_20260824');

    const iframe = document.querySelector('iframe');
    expect(iframe).not.toBeNull();
    vi.spyOn(iframe!.contentWindow!, 'print').mockImplementation(() => {});
    // jsdom は blob: の onload を発火しないので手動で叩く
    iframe?.dispatchEvent(new Event('load'));

    expect(document.title).toBe('買い伝票_90034_20260824');

    await vi.advanceTimersByTimeAsync(60000);
    await promise;

    expect(document.title).toBe('金属スクラップリサイクル管理システム');
  });

  it('title を渡さなければ document.title に触らない', async () => {
    document.title = '金属スクラップリサイクル管理システム';

    const promise = printPdfBlob(new Blob(['dummy'], { type: 'application/pdf' }));
    const iframe = document.querySelector('iframe');
    vi.spyOn(iframe!.contentWindow!, 'print').mockImplementation(() => {});
    iframe?.dispatchEvent(new Event('load'));

    expect(document.title).toBe('金属スクラップリサイクル管理システム');

    await vi.advanceTimersByTimeAsync(60000);
    await promise;

    expect(document.title).toBe('金属スクラップリサイクル管理システム');
  });

  it('PDF が読み込まれなければ 30 秒で失敗し、タイトルと一時資源を戻す', async () => {
    document.title = '元の画面';
    const outcome = printPdfBlob(new Blob(['dummy']), '伝票').then(
      () => 'resolved',
      (error: unknown) => error,
    );
    const iframe = document.querySelector('iframe')!;
    const print = vi.spyOn(iframe.contentWindow!, 'print').mockImplementation(() => {});

    await vi.advanceTimersByTimeAsync(30000);

    expect(document.querySelector('iframe')).toBeNull();
    expect(document.title).toBe('元の画面');
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:mock-url');
    expect(print).not.toHaveBeenCalled();
    expect(await outcome).toEqual(new PrintWindowError('loadTimeout')); // 文は従来どおり（印刷用PDFの読み込みが…）・開単は kind で言い分ける
    expect(vi.getTimerCount()).toBe(0);
  });

  it('iframe の読込エラーを成功扱いせず、遅れて load が来ても印刷しない', async () => {
    document.title = '元の画面';
    const outcome = printPdfBlob(new Blob(['dummy']), '伝票').then(
      () => 'resolved',
      (error: unknown) => error,
    );
    const iframe = document.querySelector('iframe')!;
    const print = vi.spyOn(iframe.contentWindow!, 'print').mockImplementation(() => {});
    iframe.dispatchEvent(new Event('error'));

    expect(document.querySelector('iframe')).toBeNull();
    expect(document.title).toBe('元の画面');
    expect(await outcome).toEqual(new PrintWindowError('loadFailed')); // 文は従来どおり（印刷用PDFを読み込めま…）・開単は kind で言い分ける
    iframe.dispatchEvent(new Event('load'));
    expect(print).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('print が投げたエラーを呼び出し元へ返し、タイトルと一時資源を戻す', async () => {
    document.title = '元の画面';
    const error = new Error('print unavailable');
    const outcome = printPdfBlob(new Blob(['dummy']), '伝票').then(
      () => 'resolved',
      (reason: unknown) => reason,
    );
    const iframe = document.querySelector('iframe')!;
    vi.spyOn(iframe.contentWindow!, 'print').mockImplementation(() => { throw error; });
    iframe.dispatchEvent(new Event('load'));

    expect(await outcome).toBe(error);
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.title).toBe('元の画面');
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('afterprint が無くても従来どおり 3 秒で戻り、60 秒まで PDF を保持する', async () => {
    document.title = '元の画面';
    const resolved = vi.fn();
    const promise = printPdfBlob(new Blob(['dummy']), '伝票').then(resolved);
    const iframe = document.querySelector('iframe')!;
    const print = vi.spyOn(iframe.contentWindow!, 'print').mockImplementation(() => {});
    iframe.dispatchEvent(new Event('load'));

    await vi.advanceTimersByTimeAsync(2999);
    expect(resolved).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await promise;
    expect(resolved).toHaveBeenCalledTimes(1);
    expect(print).toHaveBeenCalledTimes(1);
    expect(document.querySelector('iframe')).toBe(iframe);
    expect(document.title).toBe('伝票');
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(57000);
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.title).toBe('元の画面');
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('afterprint で即座に戻り、重複イベントでも後片付けは一度だけ', async () => {
    document.title = '元の画面';
    const promise = printPdfBlob(new Blob(['dummy']), '伝票');
    const iframe = document.querySelector('iframe')!;
    const printWindow = iframe.contentWindow!;
    vi.spyOn(printWindow, 'print').mockImplementation(() => {});
    iframe.dispatchEvent(new Event('load'));
    printWindow.dispatchEvent(new Event('afterprint'));
    await promise;

    printWindow.dispatchEvent(new Event('afterprint'));
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.title).toBe('元の画面');
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('load 後は読込期限を解除し、長い print 呼び出しを読込失敗にしない', async () => {
    document.title = '元の画面';
    const promise = printPdfBlob(new Blob(['dummy']), '伝票');
    const iframe = document.querySelector('iframe')!;
    const printWindow = iframe.contentWindow!;
    vi.spyOn(printWindow, 'print').mockImplementation(() => {
      // OS の印刷画面が print() をブロックする状況を、仮想時計で表す。
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(31000);
      expect(document.querySelector('iframe')).toBe(iframe);
      expect(document.title).toBe('伝票');
      expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    });
    iframe.dispatchEvent(new Event('load'));
    printWindow.dispatchEvent(new Event('afterprint'));
    await expect(promise).resolves.toBeUndefined();
    expect(document.title).toBe('元の画面');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('print 呼び出し中に afterprint が発火しても余分なタイマーを残さない', async () => {
    const promise = printPdfBlob(new Blob(['dummy']), '伝票');
    const iframe = document.querySelector('iframe')!;
    const printWindow = iframe.contentWindow!;
    vi.spyOn(printWindow, 'print').mockImplementation(() => {
      printWindow.dispatchEvent(new Event('afterprint'));
    });
    iframe.dispatchEvent(new Event('load'));
    await promise;
    expect(document.querySelector('iframe')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('印刷先 window が無ければ成功扱いせず、資源を戻す', async () => {
    document.title = '元の画面';
    const promise = printPdfBlob(new Blob(['dummy']), '伝票');
    const outcome = promise.catch((error: unknown) => error);
    const iframe = document.querySelector('iframe')!;
    vi.spyOn(iframe, 'contentWindow', 'get').mockReturnValue(null);
    iframe.dispatchEvent(new Event('load'));

    expect(await outcome).toEqual(new PrintWindowError('windowBlocked')); // 文は従来どおり（印刷画面を開けませんでし…）・開単は kind で言い分ける
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.title).toBe('元の画面');
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('PDF window へのアクセスが拒まれても失敗を返し、片付けを完了する', async () => {
    document.title = '元の画面';
    const outcome = printPdfBlob(new Blob(['dummy']), '伝票').catch((error: unknown) => error);
    const iframe = document.querySelector('iframe')!;
    const error = new Error('PDF window access denied');
    vi.spyOn(iframe.contentWindow!, 'addEventListener').mockImplementation(() => { throw error; });
    vi.spyOn(iframe.contentWindow!, 'removeEventListener').mockImplementation(() => { throw error; });
    iframe.dispatchEvent(new Event('load'));

    expect(await outcome).toBe(error);
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.title).toBe('元の画面');
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
