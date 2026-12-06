import { describe, expect, it } from 'vitest';
import { translate, type TranslateParams, type TranslationKey } from '../i18n';
import {
  cashAllowedActionLabel,
  cashAccountPresentation,
  cashEventTypeLabel,
  cashNextTaskLabel,
  cashOrderStatusLabel,
  cashPeriodStateLabel,
  cashReadinessLabel,
  cashSeverityLabel,
  formatCashBusinessDate,
  formatCashYen,
} from './cashControlPresentation';

// 文言は locale へ移った。断言は日本語のまま守る（ja-JP の t を渡す — 既定作法）
const jaT = (key: TranslationKey, params?: TranslateParams) => translate('ja-JP', key, params);

describe('cashControlPresentation', () => {
  it('uses the approved three-account names and keeps only two physical boxes', () => {
    expect(cashAccountPresentation('SAFE_RESERVE', jaT)).toEqual({
      name: '金庫・予備現金',
      // V72 以降、金庫は月末を待たずに実査できる。「数える箱ではない」は嘘になった
      meaning: '帳簿の締めは月末・実査はいつでもできます',
      physicalBox: null,
    });
    expect(cashAccountPresentation('PURCHASE_DRAWER', jaT)).toEqual({
      name: '買取現金箱',
      meaning: '買取支払に使う現物箱A',
      physicalBox: '現物箱A',
    });
    expect(cashAccountPresentation('PETTY_CASH', jaT)).toEqual({
      name: '小口現金箱',
      meaning: '小口経費に使う現物箱B',
      physicalBox: '現物箱B',
    });
  });

  it('fails closed for an unknown account value', () => {
    expect(cashAccountPresentation('UNKNOWN' as never, jaT)).toEqual({
      name: '不明な現金口座',
      meaning: '更新しても直らない場合は管理者に連絡してください',
      physicalBox: null,
    });
  });

  it('formats server values without calculating new cash truth', () => {
    expect(formatCashYen(0)).toBe('¥0');
    expect(formatCashYen(-5000)).toBe('-¥5,000');
    expect(formatCashYen(undefined)).toBe('非表示');
    expect(formatCashBusinessDate('2026-08-31')).toBe('2026年8月31日');
  });

  it('uses a safe fallback for an unknown next-task enum', () => {
    expect(cashNextTaskLabel('START_COUNT', jaT)).toBe('点検を開始');
    expect(cashNextTaskLabel('UNKNOWN' as never, jaT)).toBe('状態を確認できません');
  });

  it('labels only the server-provided action and hides an unknown action', () => {
    expect(cashAllowedActionLabel('TRANSFER_FROM_SAFE', jaT)).toBe('金庫から現金箱へ移す');
    expect(cashAllowedActionLabel('UNKNOWN' as never, jaT)).toBeNull();
  });

  it('turns server state codes into operator-facing Japanese without guessing unknown values', () => {
    expect(cashReadinessLabel('READY', jaT)).toBe('操作可能');
    expect(cashPeriodStateLabel('CLOSED_VARIANCE_SETTLED', jaT)).toBe('締め済み（差額処理済み）');
    expect(cashSeverityLabel('WARNING', jaT)).toBe('注意');
    expect(cashEventTypeLabel('PETTY_EXPENSE_PAID_OUT', jaT)).toBe('小口経費を支払');
    expect(cashOrderStatusLabel('PRINTED', jaT)).toBe('印刷済み・手渡し待ち');
    expect(cashReadinessLabel('UNKNOWN', jaT)).toBe('状態を確認できません');
    expect(cashEventTypeLabel('UNKNOWN', jaT)).toBe('現金記録');
  });
});
