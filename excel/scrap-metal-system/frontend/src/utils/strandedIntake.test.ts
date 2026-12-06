import { describe, it, expect } from 'vitest';
import type { StrandedIntake } from '../api/idDocuments';
import {
  FORCE_REASON_MIN_LENGTH,
  canSubmitForce,
  canSubmitHandOver,
  countStranded,
  defaultSelectedIds,
  forceReasonIsEnough,
  outcomeKey,
  strandedReasonKey,
  tallyOutcomes,
} from './strandedIntake';

/** 本番実測（2026-09-18）そのままの内訳: 19 件 / 拾える 6 / 押し切れる 3 / 宛先なし 10 */
function productionShape(): StrandedIntake[] {
  const rows: StrandedIntake[] = [];
  for (let i = 0; i < 6; i++) {
    rows.push({ intakeId: 100 + i, canHandOver: true, canForce: false, sharedWithOtherCustomers: false });
  }
  for (let i = 0; i < 3; i++) {
    rows.push({
      intakeId: 200 + i, canHandOver: false, canForce: true, sharedWithOtherCustomers: false, reason: 'SESSION_CANCELLED',
    });
  }
  for (let i = 0; i < 10; i++) {
    rows.push({ intakeId: 300 + i, canHandOver: false, canForce: false, sharedWithOtherCustomers: false, reason: 'NO_CUSTOMER' });
  }
  return rows;
}

describe('宙に浮いた写しの拾い直し', () => {
  it('🔴 拾えない物も母数に入れる（一覧から黙って消さない）', () => {
    const c = countStranded(productionShape());
    expect(c.total).toBe(19);
    expect(c.pickable).toBe(6);
    expect(c.forceable).toBe(3);
    expect(c.blocked).toBe(10);
    // 内訳の合計が母数と合う ——「6 件しか出ない」にならない
    expect(c.pickable + c.forceable + c.blocked).toBe(c.total);
  });

  it('🔴 既定で選ぶのは普通に渡せる物だけ（押し切りは 1 件ずつ意識してやる）', () => {
    const ids = defaultSelectedIds(productionShape());
    expect(ids).toHaveLength(6);
    expect(ids.every((id) => id >= 100 && id < 200)).toBe(true);
  });

  it('🔴 後端が返し得る理由コードは、全部 i18n の鍵に化ける（訳し漏れ＝空欄の画面）', () => {
    // 後端 StrandedIntake.whyNot が返し得るコードを列挙
    const fromBackend = [
      'ALREADY_ATTACHED', 'NO_CUSTOMER', 'NO_SESSION', 'OCR_NOT_DONE',
      'SESSION_CANCELLED', 'SESSION_EXPIRED', 'SESSION_SUSPENDED',
    ];
    for (const code of fromBackend) {
      expect(strandedReasonKey(code), code).toMatch(/^counterDevice\.stranded\.reason\./);
    }
    expect(strandedReasonKey(undefined)).toBeNull();
    // 知らないコード（後端の例外クラス名など）は null —— 呼び手がコードをそのまま出す
    expect(strandedReasonKey('DataIntegrityViolationException')).toBeNull();
  });

  it('理由書は空白で水増ししても通らない', () => {
    expect(forceReasonIsEnough(undefined)).toBe(false);
    expect(forceReasonIsEnough('')).toBe(false);
    expect(forceReasonIsEnough('取消ミス')).toBe(false);
    expect(forceReasonIsEnough(`短い${' '.repeat(40)}`)).toBe(false);
    expect(forceReasonIsEnough('接客条を誤って取り消したが現金は支払い済み')).toBe(true);
  });

  it('ボタンの可否', () => {
    expect(canSubmitHandOver([1, 2], false)).toBe(true);
    expect(canSubmitHandOver([], false)).toBe(false);
    expect(canSubmitHandOver([1], true)).toBe(false);
    expect(canSubmitForce('接客条を誤って取り消したが現金は支払い済み', false)).toBe(true);
    expect(canSubmitForce('短い', false)).toBe(false);
    expect(canSubmitForce('接客条を誤って取り消したが現金は支払い済み', true)).toBe(false);
  });

  it('🔴 押し切った成功は、普通の成功と区別して数えられる', () => {
    const t = tallyOutcomes([
      { intakeId: 1, ok: true },
      { intakeId: 2, ok: true, reason: 'FORCED' },
      { intakeId: 3, ok: false, reason: 'NO_CUSTOMER' },
    ]);
    expect(t.ok).toBe(2);
    expect(t.forced).toBe(1);
    expect(t.failed).toBe(1);
  });

  it('🔴 結果の鍵は、押し切った成功を普通の成功と混ぜない', () => {
    expect(outcomeKey({ intakeId: 1, ok: true })).toBe('counterDevice.stranded.outcome.ok');
    expect(outcomeKey({ intakeId: 2, ok: true, reason: 'FORCED' }))
      .toBe('counterDevice.stranded.outcome.forced');
    expect(outcomeKey({ intakeId: 3, ok: false, reason: 'NO_CUSTOMER' }))
      .toBe('counterDevice.stranded.outcome.failed');
  });

  it('理由書の最短長は 10（後端と同値・守衛は後端側にある）', () => {
    expect(FORCE_REASON_MIN_LENGTH).toBe(10);
  });
});

/**
 * 🔴 同じ証件が複数の客に跨る行（2026-09-19 の本番事故そのもの）。
 *
 * <p>本番: 預かり 28 件のうち 26 件が同一人物の証件で、9 人の客にぶら下がっていた。
 * 釦はそのうち 7 件を 6 人の実在客へ渡そうとしていた。</p>
 */
describe('同じ証明書が複数の客に跨る行', () => {
  function contaminated(): StrandedIntake[] {
    return [
      // 条件は全部満たしているが、同じ証件が他の客にも在る（本番の形）
      { intakeId: 1, canHandOver: true, canForce: false, sharedWithOtherCustomers: true },
      { intakeId: 2, canHandOver: true, canForce: false, sharedWithOtherCustomers: true },
      // これは綺麗な行
      { intakeId: 3, canHandOver: true, canForce: false, sharedWithOtherCustomers: false },
    ];
  }

  it('🔴 跨いでいる行は既定で選ばない（選ばれていたら押されていた）', () => {
    expect(defaultSelectedIds(contaminated())).toEqual([3]);
  });

  it('🔴 「拾える」の数からも外す（画面の数字が実態と食い違わない）', () => {
    const c = countStranded(contaminated());
    expect(c.pickable).toBe(1);
    expect(c.shared).toBe(2);
    expect(c.total).toBe(3);
  });

  it('後端が跨ぎを拒んだ理由も、読める言葉になる', () => {
    expect(strandedReasonKey('SHARED_DOCUMENT'))
      .toBe('counterDevice.stranded.reason.sharedDocument');
  });
});
