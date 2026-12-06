import { describe, it, expect } from 'vitest';
import {
  SYNC_HEALTH_MAX_RANGE_DAYS,
  SYNC_HEALTH_MIN_DATE,
  SYNC_HEALTH_STATUS_LABELS,
  SYNC_HEALTH_STATUS_TONES,
  DEFAULT_STALE_WARN_MINUTES,
  DEFAULT_STALE_ALERT_MINUTES,
  statusLabel,
  statusTone,
  gapKindLabel,
  gapKindTone,
  RECOVERY_MAX_ITEMS,
  canRecoverGap,
  formatSlipNo,
  formatStaleness,
  formatHeartbeat,
  validateRecoveryForm,
  resolveStaleThresholds,
  resolveGapCardState,
  resolveGapOverflow,
  resolveScanRange,
  defaultRange,
  clampRange,
  validateRange,
  sameRange,
  shouldApplyRangeResponse,
  toDateStr,
  resolveChannelCopy,
} from './syncHealth';

/** 当日・営業時間内（しきい値は後端未指定＝既定 30/60） */
const TODAY_OPEN = { inBusinessHours: true, isToday: true };
/** 当日・営業時間外 */
const TODAY_CLOSED = { inBusinessHours: false, isToday: true };
/** 過去日（営業時間内かどうかに関わらず参考値扱い） */
const PAST = { inBusinessHours: true, isToday: false };

// ========== ステータス ==========

describe('statusLabel / statusTone — ステータス表示', () => {
  it('OK / WARN / ALERT の日本語ラベル', () => {
    expect(statusLabel('OK')).toBe('OK');
    expect(statusLabel('WARN')).toBe('注意');
    expect(statusLabel('ALERT')).toBe('要確認');
  });

  it('色調は 緑 / 琥珀 / 赤', () => {
    expect(statusTone('OK')).toBe('green');
    expect(statusTone('WARN')).toBe('amber');
    expect(statusTone('ALERT')).toBe('red');
  });

  it('未取得（null / undefined）はラベル — 、色調 muted', () => {
    expect(statusLabel(null)).toBe('—');
    expect(statusLabel(undefined)).toBe('—');
    expect(statusTone(null)).toBe('muted');
    expect(statusTone(undefined)).toBe('muted');
  });

  it('マップは 3 ステータスすべてを網羅する', () => {
    expect(Object.keys(SYNC_HEALTH_STATUS_LABELS).sort()).toEqual(['ALERT', 'OK', 'WARN']);
    expect(Object.keys(SYNC_HEALTH_STATUS_TONES).sort()).toEqual(['ALERT', 'OK', 'WARN']);
  });
});

// ========== 欠番の種別 ==========

describe('gapKindLabel / gapKindTone — 欠番の種別', () => {
  it('MISSING は「未着」で赤（Excel から届いていない疑い）', () => {
    expect(gapKindLabel('MISSING')).toBe('未着');
    expect(gapKindTone('MISSING')).toBe('red');
  });

  it('RECYCLED_OR_MISSING は「再利用済みの可能性」で琥珀（断定しない）', () => {
    expect(gapKindLabel('RECYCLED_OR_MISSING')).toBe('再利用済みの可能性');
    expect(gapKindTone('RECYCLED_OR_MISSING')).toBe('amber');
  });

  it('null は — / muted', () => {
    expect(gapKindLabel(null)).toBe('—');
    expect(gapKindTone(null)).toBe('muted');
  });
});

describe('formatSlipNo — 伝票番号表示', () => {
  it('JW- を前置する', () => {
    expect(formatSlipNo(38851)).toBe('JW-38851');
  });
});

// ========== 同期の新しさ ==========

describe('formatStaleness — 地板起点のラグは WARN 段で色を上げない', () => {
  // 後端 computeStatus は lagBaselineIsFloor のとき WARN 段を飛ばす。
  // 前端が同じ数字から独立に色を決めているので、ここに同じ闸が無いと
  // 「ピルは緑・カードは琥珀」という 1 画面 2 状態が生まれる（このファイルが繰り返し戒めている矛盾）。
  const base = { inBusinessHours: true, isToday: true, warnMinutes: 30, alertMinutes: 60 };

  it('月曜の朝 08:35 に Web で1枚 — 35分でも琥珀にしない', () => {
    expect(formatStaleness(35, { ...base, judgedMinutes: 35, lagBaselineIsFloor: true }).tone)
      .toBe('green');
  });

  it('地板起点でも 60分を超えたら赤にする（消音にはしない）', () => {
    expect(formatStaleness(75, { ...base, judgedMinutes: 75, lagBaselineIsFloor: true }).tone)
      .toBe('red');
  });

  it('実績起点なら従来どおり 35分で琥珀', () => {
    expect(formatStaleness(35, { ...base, judgedMinutes: 35, lagBaselineIsFloor: false }).tone)
      .toBe('amber');
    // 後端が古くてフラグを返さない場合も従来どおり
    expect(formatStaleness(35, { ...base, judgedMinutes: 35 }).tone).toBe('amber');
  });
});

describe('formatStaleness — 営業時間外は決して警報にしない', () => {
  it('営業時間外は経過が長くても muted', () => {
    expect(formatStaleness(0, TODAY_CLOSED).tone).toBe('muted');
    expect(formatStaleness(45, TODAY_CLOSED).tone).toBe('muted');
    expect(formatStaleness(600, TODAY_CLOSED).tone).toBe('muted');
    expect(formatStaleness(5000, TODAY_CLOSED).tone).toBe('muted');
  });

  it('営業時間外でも経過時間の文言自体は表示する', () => {
    expect(formatStaleness(45, TODAY_CLOSED).text).toBe('45分前');
  });
});

describe('formatStaleness — 同期記録なしは赤にしない（後端も status から除外している）', () => {
  it('営業時間内でも muted（ピルが OK なのにカードが赤、を作らない）', () => {
    expect(formatStaleness(null, TODAY_OPEN)).toEqual({
      text: '同期記録なし',
      tone: 'muted',
      reference: false,
    });
    expect(formatStaleness(undefined, TODAY_OPEN).tone).toBe('muted');
  });

  it('営業時間外も muted', () => {
    expect(formatStaleness(null, TODAY_CLOSED).tone).toBe('muted');
  });

  it('過去日の同期記録なしは参考値', () => {
    expect(formatStaleness(null, PAST)).toEqual({
      text: '同期記録なし',
      tone: 'muted',
      reference: true,
    });
  });
});

describe('formatStaleness — 過去日は参考値（状態ピルと矛盾させない）', () => {
  it('過去日は営業時間内でも決して警報色にしない', () => {
    expect(formatStaleness(31, PAST).tone).toBe('muted');
    expect(formatStaleness(61, PAST).tone).toBe('muted');
    expect(formatStaleness(5000, PAST).tone).toBe('muted');
  });

  it('過去日は reference=true、当日は false', () => {
    expect(formatStaleness(10, PAST).reference).toBe(true);
    expect(formatStaleness(10, TODAY_OPEN).reference).toBe(false);
    expect(formatStaleness(10, TODAY_CLOSED).reference).toBe(false);
  });

  it('過去日でも経過時間の文言自体は表示する', () => {
    expect(formatStaleness(95, PAST).text).toBe('1時間35分前');
  });
});

describe('formatStaleness — 当日・営業時間内の既定しきい値（30 / 60 分）', () => {
  it('30 分以下は緑', () => {
    expect(formatStaleness(0, TODAY_OPEN).tone).toBe('green');
    expect(formatStaleness(10, TODAY_OPEN).tone).toBe('green');
    expect(formatStaleness(30, TODAY_OPEN).tone).toBe('green');
  });

  it('30 分超〜60 分は琥珀', () => {
    expect(formatStaleness(31, TODAY_OPEN).tone).toBe('amber');
    expect(formatStaleness(60, TODAY_OPEN).tone).toBe('amber');
  });

  it('60 分超は赤', () => {
    expect(formatStaleness(61, TODAY_OPEN).tone).toBe('red');
    expect(formatStaleness(180, TODAY_OPEN).tone).toBe('red');
  });
});

describe('formatStaleness — しきい値は後端の設定値を使う', () => {
  const withThresholds = { ...TODAY_OPEN, warnMinutes: 5, alertMinutes: 15 };

  it('後端が返したしきい値で色が切り替わる', () => {
    expect(formatStaleness(5, withThresholds).tone).toBe('green');
    expect(formatStaleness(6, withThresholds).tone).toBe('amber');
    expect(formatStaleness(15, withThresholds).tone).toBe('amber');
    expect(formatStaleness(16, withThresholds).tone).toBe('red');
  });

  it('後端が返さなければ既定 30 / 60 に落ちる', () => {
    expect(formatStaleness(31, { ...TODAY_OPEN, warnMinutes: null, alertMinutes: undefined }).tone).toBe(
      'amber'
    );
    expect(formatStaleness(61, { ...TODAY_OPEN, warnMinutes: null, alertMinutes: undefined }).tone).toBe(
      'red'
    );
  });

  it('しきい値が大きくなれば以前は赤だった値も緑になる', () => {
    expect(formatStaleness(61, TODAY_OPEN).tone).toBe('red');
    expect(formatStaleness(61, { ...TODAY_OPEN, warnMinutes: 120, alertMinutes: 240 }).tone).toBe(
      'green'
    );
  });
});

describe('formatStaleness — 色は後端がしきい値を当てている値（同期ラグ）で決める', () => {
  it('表示は経過時間、色は同期ラグ（ピルと食い違わせない）', () => {
    // 最終同期から 300 分経っているが、当日の伝票も 295 分前で止まっている → ラグは 5 分
    const s = formatStaleness(300, { ...TODAY_OPEN, judgedMinutes: 5 });
    expect(s.text).toBe('5時間前');
    expect(s.tone).toBe('green');
  });

  it('経過が短くてもラグが大きければ警報になる', () => {
    expect(formatStaleness(10, { ...TODAY_OPEN, judgedMinutes: 90 }).tone).toBe('red');
    expect(formatStaleness(10, { ...TODAY_OPEN, judgedMinutes: 45 }).tone).toBe('amber');
  });

  it('後端がラグを返さない（旧デプロイ）なら経過時間で判定する', () => {
    expect(formatStaleness(90, { ...TODAY_OPEN, judgedMinutes: null }).tone).toBe('red');
    expect(formatStaleness(90, TODAY_OPEN).tone).toBe('red');
  });

  it('ラグがあっても過去日・営業時間外は警報にしない', () => {
    expect(formatStaleness(10, { ...PAST, judgedMinutes: 999 }).tone).toBe('muted');
    expect(formatStaleness(10, { ...TODAY_CLOSED, judgedMinutes: 999 }).tone).toBe('muted');
  });

  it('ラグ 0 は「同期は追いついている」= 緑', () => {
    expect(formatStaleness(600, { ...TODAY_OPEN, judgedMinutes: 0 }).tone).toBe('green');
  });
});

describe('resolveStaleThresholds — 後端の設定値 / 既定値', () => {
  it('後端の値をそのまま使う', () => {
    expect(resolveStaleThresholds(15, 45)).toEqual({ warn: 15, alert: 45 });
  });

  it('未指定は既定 30 / 60', () => {
    expect(resolveStaleThresholds(undefined, undefined)).toEqual({
      warn: DEFAULT_STALE_WARN_MINUTES,
      alert: DEFAULT_STALE_ALERT_MINUTES,
    });
    expect(resolveStaleThresholds(null, null)).toEqual({ warn: 30, alert: 60 });
  });

  it('片方だけ届いた場合はもう片方だけ既定に落ちる', () => {
    expect(resolveStaleThresholds(15, null)).toEqual({ warn: 15, alert: 60 });
    expect(resolveStaleThresholds(null, 45)).toEqual({ warn: 30, alert: 45 });
  });

  it('壊れた値（負・NaN・非数）は既定に落ちる', () => {
    expect(resolveStaleThresholds(-1, NaN)).toEqual({ warn: 30, alert: 60 });
    expect(resolveStaleThresholds('20' as unknown as number, undefined).warn).toBe(30);
  });

  it('0 は有効なしきい値として扱う（即座に注意にしたい設定）', () => {
    expect(resolveStaleThresholds(0, 0)).toEqual({ warn: 0, alert: 0 });
  });
});

describe('formatStaleness — 文言の整形', () => {
  it('60 分未満は 分前', () => {
    expect(formatStaleness(0, TODAY_OPEN).text).toBe('0分前');
    expect(formatStaleness(59, TODAY_OPEN).text).toBe('59分前');
  });

  it('60 分以上は 時間（端数の分も表示）', () => {
    expect(formatStaleness(60, TODAY_OPEN).text).toBe('1時間前');
    expect(formatStaleness(95, TODAY_OPEN).text).toBe('1時間35分前');
  });

  it('24 時間以上は 日前', () => {
    expect(formatStaleness(1440, TODAY_OPEN).text).toBe('1日前');
    expect(formatStaleness(3000, TODAY_OPEN).text).toBe('2日前');
  });

  it('負値は 0 に丸める（時計ずれで未来時刻が来ても壊れない）', () => {
    expect(formatStaleness(-5, TODAY_OPEN)).toEqual({
      text: '0分前',
      tone: 'green',
      reference: false,
    });
  });

  it('小数は切り捨てる', () => {
    expect(formatStaleness(30.9, TODAY_OPEN).text).toBe('30分前');
    expect(formatStaleness(30.9, TODAY_OPEN).tone).toBe('green');
  });
});

// ========== 欠番カードの状態 ==========

describe('resolveGapCardState — 走査スキップ時に緑の太鼓判を出さない', () => {
  it('欠番なしは緑で「兆候なし」', () => {
    const s = resolveGapCardState(0, false);
    expect(s.state).toBe('clear');
    expect(s.tone).toBe('green');
    expect(s.message).toContain('取りこぼしの兆候はありません');
    expect(s.hint).toBeNull();
  });

  it('欠番ありでも赤にしない — 毎日出るものを赤くすると赤が読まれなくなる', () => {
    // 本番実測: 14営業日中12日で欠番が出ており、60件すべて実害ゼロだった（2026-08-14 裁定）。
    const s = resolveGapCardState(3, false);
    expect(s.state).toBe('gaps');
    expect(s.tone).toBe('muted');
    // 打ち損じなら放置してよいこと、まとまって空いた時だけ見ること、を伝える
    expect(s.message).toContain('打ち損じ');
    expect(s.message).toContain('連番でまとまって');
  });

  it('scanSkipped=true は琥珀。「兆候なし」とは決して言わない', () => {
    const s = resolveGapCardState(0, true);
    expect(s.state).toBe('skipped');
    expect(s.tone).toBe('amber');
    expect(s.message).toBe('番号範囲が広すぎるため確認をスキップしました');
    expect(s.message).not.toContain('兆候はありません');
    expect(s.hint).toContain('取引日の入力ミス');
  });

  it('scanSkipped は欠番件数より優先する（後端は何も見ていない）', () => {
    expect(resolveGapCardState(9, true).state).toBe('skipped');
    expect(resolveGapCardState(9, true).tone).toBe('amber');
  });

  it('後端が scanSkipped を返さない（旧デプロイ）なら従来どおり', () => {
    expect(resolveGapCardState(0, undefined).state).toBe('clear');
    expect(resolveGapCardState(2, null).state).toBe('gaps');
  });

  it('伝票0件の日に緑の太鼓判を出さない（番号が無いので確認しようが無い）', () => {
    const s = resolveGapCardState(0, false, { hasSlips: false });
    expect(s.state).toBe('no-slips');
    expect(s.tone).toBe('muted');
    expect(s.message).not.toContain('兆候はありません');
    expect(s.message).not.toContain('連番');
    expect(s.hint).toBeNull();
  });

  it('営業日なのに0件なら琥珀。次に見る場所（Excel の PC）まで書く', () => {
    const s = resolveGapCardState(0, false, { hasSlips: false, zeroSlipBusinessDay: true });
    expect(s.state).toBe('no-slips');
    expect(s.tone).toBe('amber');
    expect(s.hint).toContain('Excel');
    expect(s.hint).toContain('PC');
  });

  it('伝票がある日は従来どおり緑（0件判定を巻き添えにしない）', () => {
    expect(resolveGapCardState(0, false, { hasSlips: true }).state).toBe('clear');
    expect(resolveGapCardState(0, false, { hasSlips: true }).tone).toBe('green');
  });

  it('第3引数を渡さない旧呼び出しは挙動が変わらない', () => {
    expect(resolveGapCardState(0, false).state).toBe('clear');
    expect(resolveGapCardState(0, false).tone).toBe('green');
  });
});

// ========== 欠番チップの溢れ ==========

describe('resolveGapOverflow — 「他 N件」は gapCount から数える', () => {
  it('チップに収まるなら何も出さない', () => {
    const o = resolveGapOverflow(5, 5, 40);
    expect(o).toEqual({ shownCount: 5, hiddenCount: 0, truncated: false, label: null });
  });

  it('チップ上限を超えた分だけ「他 N件」', () => {
    const o = resolveGapOverflow(50, 50, 40);
    expect(o.shownCount).toBe(40);
    expect(o.hiddenCount).toBe(10);
    expect(o.truncated).toBe(false);
    expect(o.label).toBe('他 10件');
  });

  it('後端が配列を打ち切っている場合、gaps.length ではなく gapCount から数える', () => {
    // 後端の上限 500 件で打ち切られ、総数は 1200
    const o = resolveGapOverflow(1200, 500, 40);
    expect(o.shownCount).toBe(40);
    expect(o.hiddenCount).toBe(1160); // 500-40=460 ではない
    expect(o.truncated).toBe(true);
    expect(o.label).toBe('他 1160件（先頭 500 件のみ表示）');
  });

  it('打ち切りかつモバイル（チップ12件）でも総数から数える', () => {
    const o = resolveGapOverflow(1200, 500, 12);
    expect(o.shownCount).toBe(12);
    expect(o.hiddenCount).toBe(1188);
    expect(o.label).toContain('先頭 500 件のみ表示');
  });

  it('ちょうど上限（打ち切りなし）', () => {
    const o = resolveGapOverflow(500, 500, 40);
    expect(o.truncated).toBe(false);
    expect(o.label).toBe('他 460件');
  });

  it('欠番 0 件', () => {
    expect(resolveGapOverflow(0, 0, 40)).toEqual({
      shownCount: 0,
      hiddenCount: 0,
      truncated: false,
      label: null,
    });
  });

  it('壊れた入力でも負数や NaN を表示しない', () => {
    expect(resolveGapOverflow(-3, -1, 40).hiddenCount).toBe(0);
    expect(resolveGapOverflow(NaN, NaN, 40).label).toBeNull();
  });

  it('gapCount が配列より小さい矛盾でも大きい方を信じる（表示が負にならない）', () => {
    const o = resolveGapOverflow(2, 10, 4);
    expect(o.shownCount).toBe(4);
    expect(o.hiddenCount).toBe(6);
  });
});

// ========== 確認範囲 ==========

describe('resolveScanRange — 実際に走査した窓を出す', () => {
  it('走査窓（前日の続きから）を確認範囲として出す', () => {
    const r = resolveScanRange({
      scanFrom: 38800,
      scanTo: 38860,
      slipNoMin: 38810,
      slipNoMax: 38860,
    });
    expect(r.text).toBe('確認範囲 JW-38800 〜 JW-38860');
  });

  it('当日自身の範囲は走査窓と違うときだけ補足として出す', () => {
    const r = resolveScanRange({
      scanFrom: 38800,
      scanTo: 38860,
      slipNoMin: 38810,
      slipNoMax: 38860,
    });
    expect(r.dayText).toBe('当日の番号 JW-38810 〜 JW-38860');
  });

  it('走査窓と当日範囲が一致するなら補足は出さない', () => {
    const r = resolveScanRange({
      scanFrom: 38810,
      scanTo: 38860,
      slipNoMin: 38810,
      slipNoMax: 38860,
    });
    expect(r.dayText).toBeNull();
  });

  it('伝票が1枚も無い日でも走査窓があればそれを出す（日跨ぎの取りこぼし検知）', () => {
    const r = resolveScanRange({ scanFrom: 38861, scanTo: 38870 });
    expect(r.text).toBe('確認範囲 JW-38861 〜 JW-38870');
    expect(r.dayText).toBeNull();
  });

  it('旧後端（走査窓なし）は当日範囲にフォールバックする', () => {
    const r = resolveScanRange({ slipNoMin: 38810, slipNoMax: 38860 });
    expect(r.text).toBe('確認範囲 JW-38810 〜 JW-38860');
    expect(r.dayText).toBeNull();
  });

  it('どちらも無ければ伝票なしの説明', () => {
    expect(resolveScanRange({}).text).toBe('この日の伝票はまだありません');
    expect(resolveScanRange({ slipNoMin: null, slipNoMax: null }).text).toBe(
      'この日の伝票はまだありません'
    );
  });

  it('片側だけの走査窓は信用せず当日範囲に落ちる', () => {
    expect(resolveScanRange({ scanFrom: 38800, slipNoMin: 38810, slipNoMax: 38860 }).text).toBe(
      '確認範囲 JW-38810 〜 JW-38860'
    );
  });
});

// ========== 期間 ==========

describe('toDateStr — ローカル日付の文字列化', () => {
  it('ゼロ埋めした YYYY-MM-DD', () => {
    expect(toDateStr(new Date(2026, 6, 5))).toBe('2026-07-05');
    expect(toDateStr(new Date(2026, 0, 31))).toBe('2026-01-31');
  });
});

describe('defaultRange — 既定は当日を含む直近 14 日', () => {
  it('to は当日、from は 13 日前', () => {
    expect(defaultRange(new Date(2026, 6, 30))).toEqual({ from: '2026-07-17', to: '2026-07-30' });
  });

  it('月をまたぐ', () => {
    expect(defaultRange(new Date(2026, 6, 5))).toEqual({ from: '2026-06-22', to: '2026-07-05' });
  });

  it('年をまたぐ', () => {
    expect(defaultRange(new Date(2026, 0, 3))).toEqual({ from: '2025-12-21', to: '2026-01-03' });
  });

  it('既定期間は後端の上限に収まる', () => {
    const { from, to } = defaultRange(new Date(2026, 6, 30));
    expect(clampRange(from, to).clamped).toBe(false);
  });
});

describe('clampRange — 62 日の上限を前端で守る', () => {
  it('上限内はそのまま（clamped=false）', () => {
    expect(clampRange('2026-07-01', '2026-07-30')).toEqual({
      from: '2026-07-01',
      to: '2026-07-30',
      clamped: false,
    });
  });

  it('ちょうど 62 日（両端含む）は通す', () => {
    // 2026-05-31 〜 2026-07-31 = 62 日
    const r = clampRange('2026-05-31', '2026-07-31');
    expect(r.clamped).toBe(false);
    expect(r.from).toBe('2026-05-31');
  });

  it('63 日は from をずらして 62 日にする（to は動かさない）', () => {
    const r = clampRange('2026-05-30', '2026-07-31');
    expect(r.clamped).toBe(true);
    expect(r.to).toBe('2026-07-31');
    expect(r.from).toBe('2026-05-31');
  });

  it('大きく超える指定も 62 日に収まる', () => {
    const r = clampRange('2020-01-01', '2026-07-31');
    expect(r.clamped).toBe(true);
    const days =
      (Date.parse(`${r.to}T00:00:00Z`) - Date.parse(`${r.from}T00:00:00Z`)) / 86400000 + 1;
    expect(days).toBe(SYNC_HEALTH_MAX_RANGE_DAYS);
  });

  it('同日指定は 1 日として通す', () => {
    expect(clampRange('2026-07-30', '2026-07-30')).toEqual({
      from: '2026-07-30',
      to: '2026-07-30',
      clamped: false,
    });
  });

  it('from > to は 1 日に潰す（無意味なリクエストを投げない）', () => {
    expect(clampRange('2026-08-10', '2026-07-30')).toEqual({
      from: '2026-07-30',
      to: '2026-07-30',
      clamped: true,
    });
  });

  it('日付として読めない入力はそのまま返す（clamped=false）', () => {
    expect(clampRange('', '2026-07-30')).toEqual({ from: '', to: '2026-07-30', clamped: false });
    expect(clampRange('2026-7-1', '2026-07-30').clamped).toBe(false);
    expect(clampRange('2026-02-30', '2026-07-30').clamped).toBe(false);
  });

  it('うるう日をまたいでも日数計算がずれない', () => {
    // 2024-01-01 〜 2024-03-02 = 62 日（2024-02-29 を含む）
    expect(clampRange('2024-01-01', '2024-03-02').clamped).toBe(false);
    expect(clampRange('2023-12-31', '2024-03-02')).toEqual({
      from: '2024-01-01',
      to: '2024-03-02',
      clamped: true,
    });
  });
});

// ========== 期間入力の検証 ==========

describe('validateRange — 読めない入力ではリクエストを投げない', () => {
  const TODAY = '2026-07-30';

  it('両端そろった正しい入力は valid', () => {
    const v = validateRange('2026-07-01', '2026-07-30', TODAY);
    expect(v.valid).toBe(true);
    expect(v.range).toEqual({ from: '2026-07-01', to: '2026-07-30' });
    expect(v.clamped).toBe(false);
    expect(v.hint).toBeNull();
  });

  it('空文字（クリア）は invalid — 400 を招く空リクエストを止める', () => {
    const v = validateRange('', '2026-07-30', TODAY);
    expect(v.valid).toBe(false);
    expect(v.range).toBeNull();
    expect(v.hint).toContain('開始日と終了日');
  });

  it('入力途中（桁が足りない）は invalid', () => {
    expect(validateRange('2026-0', '2026-07-30', TODAY).valid).toBe(false);
    expect(validateRange('2026-07-01', '20', TODAY).valid).toBe(false);
    expect(validateRange('2026-7-1', '2026-07-30', TODAY).valid).toBe(false);
  });

  it('暦として存在しない日は invalid', () => {
    expect(validateRange('2026-02-30', '2026-07-30', TODAY).valid).toBe(false);
    expect(validateRange('2026-13-01', '2026-07-30', TODAY).valid).toBe(false);
  });

  it('常識的な窓の外（古すぎ・未来）は invalid', () => {
    expect(validateRange('1999-12-31', '2026-07-30', TODAY).valid).toBe(false);
    expect(validateRange('2026-07-01', '2026-08-01', TODAY).valid).toBe(false);
    expect(validateRange('1999-12-31', '2026-07-30', TODAY).hint).toContain(SYNC_HEALTH_MIN_DATE);
  });

  it('下限ちょうど・当日ちょうどは通す', () => {
    expect(validateRange(SYNC_HEALTH_MIN_DATE, SYNC_HEALTH_MIN_DATE, TODAY).valid).toBe(true);
    expect(validateRange(TODAY, TODAY, TODAY).valid).toBe(true);
  });

  it('上限日を渡さなければ未来日チェックはしない', () => {
    expect(validateRange('2030-01-01', '2030-01-10').valid).toBe(true);
  });

  it('62 日超はクランプして valid（ヒント付き）', () => {
    const v = validateRange('2026-01-01', '2026-07-30', TODAY);
    expect(v.valid).toBe(true);
    expect(v.clamped).toBe(true);
    expect(v.range?.to).toBe('2026-07-30');
    expect(v.hint).toContain(String(SYNC_HEALTH_MAX_RANGE_DAYS));
    const days =
      (Date.parse(`${v.range!.to}T00:00:00Z`) - Date.parse(`${v.range!.from}T00:00:00Z`)) / 86400000 +
      1;
    expect(days).toBe(SYNC_HEALTH_MAX_RANGE_DAYS);
  });

  it('開始 > 終了 は 1 日に潰して valid（ヒント付き）', () => {
    const v = validateRange('2026-07-20', '2026-07-10', TODAY);
    expect(v.valid).toBe(true);
    expect(v.clamped).toBe(true);
    expect(v.range).toEqual({ from: '2026-07-10', to: '2026-07-10' });
    expect(v.hint).toContain('2026-07-10');
  });

  it('既定期間はそのまま valid（起動直後にヒントを出さない）', () => {
    const d = defaultRange(new Date(2026, 6, 30));
    const v = validateRange(d.from, d.to, TODAY);
    expect(v.valid).toBe(true);
    expect(v.clamped).toBe(false);
    expect(v.hint).toBeNull();
  });
});

// ========== 推移レスポンスの採否 ==========

describe('sameRange — 値で比較する', () => {
  it('値が同じなら参照が違っても true', () => {
    expect(sameRange({ from: 'a', to: 'b' }, { from: 'a', to: 'b' })).toBe(true);
  });

  it('片方でも違えば false', () => {
    expect(sameRange({ from: 'a', to: 'b' }, { from: 'a', to: 'c' })).toBe(false);
    expect(sameRange({ from: 'a', to: 'b' }, { from: 'x', to: 'b' })).toBe(false);
  });

  it('null / undefined は false', () => {
    expect(sameRange(null, { from: 'a', to: 'b' })).toBe(false);
    expect(sameRange({ from: 'a', to: 'b' }, undefined)).toBe(false);
    expect(sameRange(null, null)).toBe(false);
  });
});

describe('shouldApplyRangeResponse — 再計算のリフレッシュが新しい期間を潰さない', () => {
  const A = { from: '2026-07-01', to: '2026-07-14' };
  const B = { from: '2026-06-01', to: '2026-06-30' };

  it('エポックが最新かつ期間一致なら採用', () => {
    expect(shouldApplyRangeResponse(A, { ...A }, true)).toBe(true);
  });

  it('期間が変わっていたら（エポックが最新でも）破棄', () => {
    // 再計算のリフレッシュはエポックを進めないため、期間一致で守る必要がある
    expect(shouldApplyRangeResponse(A, B, true)).toBe(false);
  });

  it('エポックが古ければ期間が一致していても破棄', () => {
    expect(shouldApplyRangeResponse(A, { ...A }, false)).toBe(false);
  });

  it('期間もエポックも違えば破棄', () => {
    expect(shouldApplyRangeResponse(A, B, false)).toBe(false);
  });
});

// ========== VBA の最終アクセス（ハートビート） ==========

describe('formatHeartbeat — 補助信号の表示', () => {
  it('記録が無ければ null（行そのものを出さない）', () => {
    expect(formatHeartbeat(null, null)).toBeNull();
    expect(formatHeartbeat(undefined, 12)).toBeNull();
    expect(formatHeartbeat('', 12)).toBeNull();
  });

  it('分をそのまま「最終アクセス: N分前」に整形する', () => {
    expect(formatHeartbeat('2026-07-31T09:00:00', 12)?.text).toBe('最終アクセス: 12分前');
    expect(formatHeartbeat('2026-07-31T09:00:00', 0)?.text).toBe('最終アクセス: 0分前');
  });

  it('60分以上は時間、24時間以上は日でまとめる（同期の新しさと同じ整形）', () => {
    expect(formatHeartbeat('2026-07-31T09:00:00', 60)?.text).toBe('最終アクセス: 1時間前');
    expect(formatHeartbeat('2026-07-31T09:00:00', 95)?.text).toBe('最終アクセス: 1時間35分前');
    expect(formatHeartbeat('2026-07-31T09:00:00', 60 * 24 * 3)?.text).toBe('最終アクセス: 3日前');
  });

  it('負の分は 0 に丸める（時計ずれで「-3分前」と出さない）', () => {
    expect(formatHeartbeat('2026-07-31T09:00:00', -3)?.text).toBe('最終アクセス: 0分前');
  });

  it('時刻はあるが経過分が無い場合も行は出す（値だけ落とす）', () => {
    const hb = formatHeartbeat('2026-07-31T09:00:00', null);
    expect(hb).not.toBeNull();
    expect(hb?.text).toBe('最終アクセス： 記録あり（経過時間は不明）');
  });

  it('「定期的な鼓動ではない」「判定には使わない」という後端の但し書きを必ず添える', () => {
    const hb = formatHeartbeat('2026-07-31T09:00:00', 5);
    // 新しくても同期が動いている保証にならない、と明示していること
    expect(hb?.note).toContain('保証');
    // 後端が基準から外した事実まで書くこと。ここを落とすと現場が
    // 「最終アクセスが新しい＝同期は生きている」と読んでしまう
    expect(hb?.note).toContain('判定には使いません');
    expect(hb?.note.length).toBeGreaterThan(20);
  });
});

// ========== 欠番の補完可否 ==========

describe('canRecoverGap — 補完してよい欠番だけを通す', () => {
  it('MISSING のみ補完できる', () => {
    expect(canRecoverGap('MISSING')).toEqual({ allowed: true, reason: null });
  });

  it('RECYCLED_OR_MISSING は不可（再利用予定の番号を先回りして埋めない）', () => {
    const r = canRecoverGap('RECYCLED_OR_MISSING');
    expect(r.allowed).toBe(false);
    // 後端 409 と同じ理由（再利用・衝突）を tooltip に出せること
    expect(r.reason).toContain('再利用');
    expect(r.reason).toContain('衝突');
  });

  it('種別不明（null / undefined / 未知の値）は不可', () => {
    expect(canRecoverGap(null).allowed).toBe(false);
    expect(canRecoverGap(undefined).allowed).toBe(false);
    // @ts-expect-error 後端が新しい種別を足した場合も安全側に倒す
    expect(canRecoverGap('SOMETHING_NEW').allowed).toBe(false);
  });

  it('不可の場合は必ず理由がある（説明なしの無効化ボタンを作らない）', () => {
    for (const kind of ['RECYCLED_OR_MISSING', null, undefined] as const) {
      const r = canRecoverGap(kind);
      expect(r.allowed).toBe(false);
      expect(r.reason).toBeTruthy();
    }
  });
});

// ========== 補完入力フォームの検証 ==========

const TODAY = '2026-07-31';

/** 妥当な入力の雛形 */
function validForm(over: Partial<Parameters<typeof validateRecoveryForm>[0]> = {}) {
  return {
    transactionDate: '2026-07-30',
    customerName: '山田商店',
    items: [{ productName: '鉄くず', weight: '1200.5', unitPrice: '25' }],
    ...over,
  };
}

describe('validateRecoveryForm — 取引日', () => {
  it('妥当な入力は通る', () => {
    const v = validateRecoveryForm(validForm(), TODAY);
    expect(v.valid).toBe(true);
    expect(v.errors.transactionDate).toBeNull();
    expect(v.filledRows).toEqual([0]);
  });

  it('未入力は不可 — 本日で登録される事故を先に止める', () => {
    const v = validateRecoveryForm(validForm({ transactionDate: '' }), TODAY);
    expect(v.valid).toBe(false);
    // なぜ必須なのかを文言に含める（税務CSV・日次集計がずれる）
    expect(v.errors.transactionDate).toContain('税務CSV');
  });

  it('日付として読めない途中入力も不可', () => {
    expect(validateRecoveryForm(validForm({ transactionDate: '2026-0' }), TODAY).valid).toBe(false);
    expect(validateRecoveryForm(validForm({ transactionDate: '2026-02-30' }), TODAY).valid).toBe(false);
  });

  it('未来日は不可', () => {
    const v = validateRecoveryForm(validForm({ transactionDate: '2026-08-01' }), TODAY);
    expect(v.valid).toBe(false);
    expect(v.errors.transactionDate).toContain(TODAY);
  });

  it('本日ちょうどは可（当日分の取りこぼしも補完できる）', () => {
    expect(validateRecoveryForm(validForm({ transactionDate: TODAY }), TODAY).valid).toBe(true);
  });

  it('下限より前は不可', () => {
    const v = validateRecoveryForm(validForm({ transactionDate: '1999-12-31' }), TODAY);
    expect(v.valid).toBe(false);
    expect(v.errors.transactionDate).toContain(SYNC_HEALTH_MIN_DATE);
  });

  it('today 省略時は未来日チェックをしない', () => {
    expect(validateRecoveryForm(validForm({ transactionDate: '2099-01-01' })).valid).toBe(true);
  });
});

describe('validateRecoveryForm — 顧客名', () => {
  it('空・空白のみは不可', () => {
    expect(validateRecoveryForm(validForm({ customerName: '' }), TODAY).errors.customerName)
      .toBeTruthy();
    expect(validateRecoveryForm(validForm({ customerName: '   ' }), TODAY).valid).toBe(false);
  });
});

describe('validateRecoveryForm — 明細', () => {
  it('品名の入った行が1行も無ければ不可', () => {
    const v = validateRecoveryForm(
      validForm({ items: [{ productName: '', weight: '', unitPrice: '' }] }),
      TODAY
    );
    expect(v.valid).toBe(false);
    expect(v.errors.items).toBeTruthy();
    expect(v.filledRows).toEqual([]);
  });

  it('品名が入っている行だけを送信対象として拾う', () => {
    const v = validateRecoveryForm(
      validForm({
        items: [
          { productName: '鉄くず', weight: '100', unitPrice: '25' },
          { productName: '', weight: '', unitPrice: '' },
          { productName: '銅', weight: '10', unitPrice: '900' },
        ],
      }),
      TODAY
    );
    expect(v.valid).toBe(true);
    expect(v.filledRows).toEqual([0, 2]);
  });

  it('重量・単価だけの行は不可（黙って捨てると1行少ない伝票になる）', () => {
    const v = validateRecoveryForm(
      validForm({
        items: [
          { productName: '鉄くず', weight: '100', unitPrice: '25' },
          { productName: '', weight: '50', unitPrice: '30' },
        ],
      }),
      TODAY
    );
    expect(v.valid).toBe(false);
    expect(v.errors.items).toContain('2行目');
  });

  it('重量・単価が未入力／数値でなければ不可', () => {
    expect(
      validateRecoveryForm(
        validForm({ items: [{ productName: '鉄くず', weight: '', unitPrice: '25' }] }),
        TODAY
      ).valid
    ).toBe(false);
    expect(
      validateRecoveryForm(
        validForm({ items: [{ productName: '鉄くず', weight: '100', unitPrice: '' }] }),
        TODAY
      ).valid
    ).toBe(false);
    expect(
      validateRecoveryForm(
        validForm({ items: [{ productName: '鉄くず', weight: '1.2.3', unitPrice: '25' }] }),
        TODAY
      ).valid
    ).toBe(false);
  });

  it('0 は有効な値（無償引取の行を弾かない）', () => {
    const v = validateRecoveryForm(
      validForm({ items: [{ productName: '鉄くず', weight: '0', unitPrice: '0' }] }),
      TODAY
    );
    expect(v.valid).toBe(true);
  });

  it('負の重量・単価は不可', () => {
    expect(
      validateRecoveryForm(
        validForm({ items: [{ productName: '鉄くず', weight: '-1', unitPrice: '25' }] }),
        TODAY
      ).valid
    ).toBe(false);
    expect(
      validateRecoveryForm(
        validForm({ items: [{ productName: '鉄くず', weight: '10', unitPrice: '-25' }] }),
        TODAY
      ).errors.items
    ).toContain('負');
  });

  it(`品名の入った行が ${RECOVERY_MAX_ITEMS} を超えたら不可（後端 @Size(max=7) と同じ）`, () => {
    const items = Array.from({ length: RECOVERY_MAX_ITEMS + 1 }, () => ({
      productName: '鉄くず',
      weight: '10',
      unitPrice: '25',
    }));
    const v = validateRecoveryForm(validForm({ items }), TODAY);
    expect(v.valid).toBe(false);
    expect(v.errors.items).toContain(String(RECOVERY_MAX_ITEMS));
  });

  it(`ちょうど ${RECOVERY_MAX_ITEMS} 行は可`, () => {
    const items = Array.from({ length: RECOVERY_MAX_ITEMS }, () => ({
      productName: '鉄くず',
      weight: '10',
      unitPrice: '25',
    }));
    expect(validateRecoveryForm(validForm({ items }), TODAY).valid).toBe(true);
  });

  it('前後の空白は許容する（trim して判定）', () => {
    const v = validateRecoveryForm(
      validForm({
        customerName: '  山田商店  ',
        items: [{ productName: ' 鉄くず ', weight: ' 100 ', unitPrice: ' 25 ' }],
      }),
      TODAY
    );
    expect(v.valid).toBe(true);
  });
});

describe('validateRecoveryForm — 複数エラー', () => {
  it('項目ごとに独立して報告する（1つ直すたびに次が出る、を避ける）', () => {
    const v = validateRecoveryForm(
      { transactionDate: '', customerName: '', items: [] },
      TODAY
    );
    expect(v.valid).toBe(false);
    expect(v.errors.transactionDate).toBeTruthy();
    expect(v.errors.customerName).toBeTruthy();
    expect(v.errors.items).toBeTruthy();
  });
});

describe('resolveChannelCopy — Excel 健全性信号の測定有無で文言を切り替える', () => {
  it('連携ありのときは従来の文言・VBA 由来の表示を出してよい', () => {
    const c = resolveChannelCopy(false);
    expect(c.showVbaSignals).toBe(true);
    expect(c.notice).toBeNull();
    expect(c.intro).toBeNull(); // 画面は既存 JSX の文面をそのまま出す
    expect(c.headerNote).toContain('Excel');
  });

  it('未定義（旧後端・未デプロイ）は「連携あり」に倒す — 勝手に Excel が無いと言い切らない', () => {
    expect(resolveChannelCopy(undefined).showVbaSignals).toBe(true);
    expect(resolveChannelCopy(null).showVbaSignals).toBe(true);
  });

  it('信号を測定しない時は VBA 由来の数値を出さず、明示の説明を返す', () => {
    const c = resolveChannelCopy(true);
    expect(c.showVbaSignals).toBe(false);
    expect(c.notice).toContain('健全性信号は測定していません');
    expect(c.notice).toContain('欠番');
    expect(c.headerNote).not.toContain('Excel');
  });

  it('信号を測定しない時も Excel 緊急時書込みを廃止したとは言わない', () => {
    const c = resolveChannelCopy(true);
    expect(c.intro).not.toBeNull();
    expect(c.intro as string).not.toContain('自動送信');
    expect(c.intro as string).toContain('緊急時書込み自体は引き続き受け付けます');
    expect(c.bannerBody).not.toContain('Excel');
  });
});
