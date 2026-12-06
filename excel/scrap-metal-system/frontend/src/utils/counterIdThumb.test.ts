import { describe, it, expect } from 'vitest';
import { counterIdThumb } from './counterStrip';
import type { CounterSession } from '../api/counter';

/**
 * 受付条の証件小図（大王 2026-09-26 10:5x 承認・草稿 A「只看正面就行」）。
 * 出すのは客が署名してから（受け取った後も）、伝票が凍結した写しへ引き継ぐまで —— 操作員が目の前の客と見比べる。
 */
const base = { id: 's-1', status: 'IN_PROGRESS' } as CounterSession;

describe('counterIdThumb —— いつ小図を出すか', () => {
  it('署名が届いて受け取る前: 読ませた証明書の表を出す', () => {
    expect(counterIdThumb({ ...base, signedAt: '2026-09-26T10:30:00', intakeId: 42 }, 's-1'))
      .toEqual({ kind: 'IMAGE', intakeId: 42 });
  });

  it('客が送信し終えた（COMPLETED）で受け取る前も出す', () => {
    expect(counterIdThumb({ ...base, status: 'COMPLETED', intakeId: 42 }, 's-1'))
      .toEqual({ kind: 'IMAGE', intakeId: 42 });
  });

  it('証明書を読ませていない（申告と署名だけ）なら「証明書なし」', () => {
    expect(counterIdThumb({ ...base, signedAt: '2026-09-26T10:30:00', intakeId: null }, 's-1'))
      .toEqual({ kind: 'NONE' });
  });

  /* 🔴 Q-20260927-14（大王 2026-09-27）: #389 の自動受け取りで「受け取る前」の窓がほぼ 0 になり、
     客が確認し終えて自動で受け取った直後・伝票を保存する前（操作員がいちばん真人と見比べたい時）に小図が消えていた。
     受け取った後も、伝票が凍結した写し（保存後）へ引き継ぐまで受付の写しを出し続ける */
  it('🔴 受け取った後（自動受け取り）も出す —— 保存前に消えない', () => {
    expect(counterIdThumb({ ...base, status: 'COMPLETED', intakeId: 42,
      signedAt: '2026-09-26T10:30:00', collectedAt: '2026-09-26T10:31:00' }, 's-1'))
      .toEqual({ kind: 'IMAGE', intakeId: 42 });
    expect(counterIdThumb({ ...base, status: 'COMPLETED', intakeId: null, collectedAt: '2026-09-26T10:31:00' }, 's-1'))
      .toEqual({ kind: 'NONE' });
  });

  it('🔴 受付が別の伝票に結び付いていれば出さない（「新規」の後の前の客・A の査読 #416）／同じ伝票なら出す', () => {
    const done = { ...base, status: 'COMPLETED', intakeId: 42, collectedAt: '2026-09-26T10:31:00', slipId: 77 } as CounterSession;
    expect(counterIdThumb(done, 's-1', null)).toBeNull();
    expect(counterIdThumb(done, 's-1', 78)).toBeNull();
    expect(counterIdThumb(done, 's-1', 77)).toEqual({ kind: 'IMAGE', intakeId: 42 });
  });

  it('署名前・取消・期限切れは出さない', () => {
    expect(counterIdThumb({ ...base, intakeId: 42 }, 's-1')).toBeNull();
    expect(counterIdThumb({ ...base, status: 'CANCELLED', signedAt: '2026-09-26T10:30:00', intakeId: 42 }, 's-1')).toBeNull();
    expect(counterIdThumb({ ...base, status: 'EXPIRED', signedAt: '2026-09-26T10:30:00', intakeId: 42 }, 's-1')).toBeNull();
    expect(counterIdThumb(null, 's-1')).toBeNull();
  });

  /* 🔴 2026-09-26 浏覧器実測で踏んだ: 受付条は sessionId が替わっても前の受付の行を持ったまま、次の行が届くまで
     描き続ける（SlipForm は key を付けていないので同じ実例が使い回される）。その間の小図は前の客の証件だった。 */
  it('🔴 手元の行が別の受付のもの（受付が替わった直後）なら出さない', () => {
    expect(counterIdThumb({ ...base, signedAt: '2026-09-26T10:30:00', intakeId: 42 }, 's-2')).toBeNull();
  });
});
