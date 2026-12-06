import { describe, expect, it } from 'vitest';
import transactionHistorySrc from './TransactionHistory.tsx?raw';
import dialogSrc from '../components/SaleRecordConfirmDialog.tsx?raw';

/**
 * 取引履歴からの売鉄計上は 2026-09-01 から SaleRecordConfirmDialog 経由
 * （計上＝売掛金の発生なので確認を一枚挟む — 大王の裁定）。
 * 旧ガードは「一覧が直接 confirmSaleRecord を呼び status ごとに同期する」形を
 * 固定していたが、その責務はダイアログへ移った。ここでは新しい鎖を固定する:
 * 一覧はダイアログを開くだけ / 同期は onConfirmed / ダイアログは業務成功のときだけ呼ぶ。
 */
describe('取引履歴からの売鉄計上状態同期（ダイアログ経由）', () => {
  it('一覧側は confirmSaleRecord を直接呼ばない（確認ダイアログを必ず挟む）', () => {
    expect(transactionHistorySrc).not.toContain('slipApi.confirmSaleRecord');
    expect(transactionHistorySrc).toContain('setSaleConfirmSlip(slip)');
  });

  it('onConfirmed で開いている伝票タブも計上済みへ同期する', () => {
    const handler = transactionHistorySrc.indexOf('const handleSaleConfirmed');
    expect(handler).toBeGreaterThan(-1);
    expect(
      transactionHistorySrc.slice(handler, handler + 700),
    ).toContain("setSaleRecordStateForSlip(slip.id, 'confirmed')");
  });

  it('ダイアログは CREATED / ALREADY_CONFIRMED のときだけ onConfirmed を呼ぶ（200 でも業務失敗は計上済みにしない）', () => {
    // 判定は slipTabState.confirmsSaleRecordState に一本化されている
    const ok = dialogSrc.indexOf('confirmsSaleRecordState(status)');
    expect(ok).toBeGreaterThan(-1);
    const confirmedIdx = dialogSrc.indexOf('onConfirmed?.(', ok);
    const warnIdx = dialogSrc.indexOf('toast.warning', ok);
    // onConfirmed は成功ブロック内（業務失敗の toast.warning より手前）で 1 回だけ
    expect(confirmedIdx).toBeGreaterThan(ok);
    expect(confirmedIdx).toBeLessThan(warnIdx);
    // 失敗側（warning 以降 catch まで）では呼ばない
    const catchIdx = dialogSrc.indexOf('} catch', warnIdx);
    expect(dialogSrc.slice(warnIdx, catchIdx)).not.toContain('onConfirmed');
  });
});
