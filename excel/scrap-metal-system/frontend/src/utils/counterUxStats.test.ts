import { describe, it, expect } from 'vitest';
import {
  uxRestartTable, uxRestartStepLabel, uxRestartSourceLabel,
  UX_CONTROL_LABEL,
  UX_FEW_SAMPLES,
  uxAddDays,
  uxCompareRows,
  uxCompareWindows,
  uxControlRows,
  uxDropRows,
  uxDwellRows,
  uxFillDays,
  uxPageCode,
  uxPageLabel,
  uxPageName,
  uxPhaseTable,
  uxPreviousRange,
  uxRangePreset,
  uxReleaseMarks,
  uxSummary,
  uxTrendSegments,
  uxTrendValue,
  uxVersionLabel,
  type UxPageStat,
  type UxPhaseStat,
  type UxStats,
  uxReviewTable,
} from './counterUxStats';
import { UX_PAGES, uxControlName } from './counterUxVocabulary';

const page = (p: Partial<UxPageStat> & { page: string }): UxPageStat => ({
  enters: 0, sessions: 0, dwellSamples: 0, timeouts: 0, cancels: 0, ...p,
});

const stats = (s: Partial<UxStats> = {}): UxStats => ({
  from: '2026-10-05', to: '2026-10-18', includeTest: false, pages: [], controls: [], daily: [], weekly: [],
  total: { sessions: 0, completed: 0, dropped: 0 }, ...s,
});

describe('OCR 利用統計の判断（看板）', () => {
  it('滞在: 画面の順・遅い順。サンプル少は最慢の判定から外し、遅い順では後ろへ', () => {
    const pages = [
      page({ page: 'p16', medianMs: 11_000, p90Ms: 29_000, dwellSamples: 40 }),
      page({ page: 'p09', medianMs: 13_000, p90Ms: 36_000, dwellSamples: 40 }),
      page({ page: 'p14', medianMs: 21_000, p90Ms: 40_000, dwellSamples: 3 }),
      page({ page: 'idle', medianMs: 900_000, p90Ms: 900_000, dwellSamples: 99 }),
    ];
    const flow = uxDwellRows(pages, 'flow');
    expect(flow.map(r => r.page)).toEqual(['p09', 'p14', 'p16']);   // 待機は客の時間ではないので出さない
    expect(flow.find(r => r.worst)?.page).toBe('p09');                // p14 は 21 秒でも 3 件しかない
    expect(flow.find(r => r.page === 'p14')?.few).toBe(true);
    expect(flow[0].p90Pct).toBe(90);                                 // 尺は最大 P90（40 秒）
    expect(uxDwellRows(pages, 'slow').map(r => r.page)).toEqual(['p09', 'p16', 'p14']);
  });

  it('離脱: 入った受付のうち時間切れ＋係員の取消。完了の頁と受付の無い頁は出さない', () => {
    const rows = uxDropRows([
      page({ page: 'p09', sessions: 200, timeouts: 6, cancels: 2 }),
      page({ page: 'p18', sessions: 190 }),
      page({ page: 'idle', sessions: 0 }),
      page({ page: 'p14', sessions: 3, cancels: 1 }),
    ]);
    expect(rows.map(r => r.page)).toEqual(['p09', 'p14']);
    expect(rows[0]).toMatchObject({ ratePct: 4, timeoutPct: 3, cancelPct: 1, few: false });
    expect(rows[1].few).toBe(true);
  });

  it('控件: 押した＝TAP＋戻る＋呼出、止められた 50 以上は赤、画面で絞れる', () => {
    const controls = [
      { page: 'p09', control: 'phone', taps: 0, backs: 0, calls: 0, edits: 30, blocks: 60 },
      { page: 'p03', control: 'scan-no-id', taps: 0, backs: 0, calls: 12, edits: 0, blocks: 0 },
      { page: 'p11_phone', control: 'phone-back', taps: 0, backs: 7, calls: 0, edits: 0, blocks: 0 },
    ];
    const all = uxControlRows(controls, '', 100);
    expect(all[0]).toMatchObject({ control: 'phone', label: '電話番号', hot: true, blocks: 60 });
    expect(all.find(r => r.control === 'scan-no-id')).toMatchObject({ taps: 12, perSession: 0.12 });
    expect(all.find(r => r.control === 'phone-back')?.taps).toBe(7);
    expect(uxControlRows(controls, 'p03', 100).map(r => r.control)).toEqual(['scan-no-id']);
    expect(uxControlRows(controls, '', 0)[0].perSession).toBeNull();   // 母数 0 で割らない
  });

  it('要約: 完了・期間全体の中央値・離脱率・呼出と証明書なしを前の期間と比べる', () => {
    const cur = stats({
      total: { sessions: 100, completed: 90, dropped: 7, medianTotalMs: 49_000 },
      controls: [
        { page: 'p03', control: 'scan-no-id', taps: 0, backs: 0, calls: 12, edits: 0, blocks: 0 },
        { page: 's1', control: 'sale-ask-staff', taps: 0, backs: 0, calls: 7, edits: 0, blocks: 0 },
      ],
    });
    const prev = stats({ total: { sessions: 80, completed: 75, dropped: 4, medianTotalMs: 55_000 } });
    const s = uxSummary(cur, prev);
    expect(s).toMatchObject({ completed: 90, completedDeltaPct: 20, medianSec: 49, medianDeltaSec: -6,
      dropPct: 7, dropDeltaPt: 2, calls: 19, noId: 12, staffCalls: 7 });
    const empty = uxSummary(stats(), null);
    expect(empty).toMatchObject({ completed: 0, medianSec: null, dropPct: null, completedDeltaPct: null });
  });

  it('日別: 記録の無い日（定休日）は 0 ではなく空白', () => {
    const days = uxFillDays('2026-10-10', '2026-10-13', [
      { bucket: '2026-10-10', sessions: 10, completed: 9, dropped: 1, medianTotalMs: 50_000 },
      { bucket: '2026-10-13', sessions: 4, completed: 4, dropped: 0, medianTotalMs: 40_000 },
    ]);
    expect(days.map(d => d.date)).toEqual(['2026-10-10', '2026-10-11', '2026-10-12', '2026-10-13']);
    const v = days.map(d => uxTrendValue(d.point, 'done'));
    expect(v).toEqual([9, null, null, 4]);
    expect(uxTrendValue(days[0].point, 'leave')).toBe(10);
    expect(uxTrendValue(days[0].point, 'med')).toBe(50);
    expect(uxTrendSegments(v)).toEqual([[0], [3]]);
    expect(uxTrendSegments([1, 2, null, 3, 4, 5])).toEqual([[0, 1], [3, 4, 5]]);
  });

  it('期間: 直近 N 日は今日を含む・前の期間は同じ長さで直前・月をまたぐ', () => {
    expect(uxRangePreset(14, '2026-10-18')).toEqual({ from: '2026-10-05', to: '2026-10-18' });
    expect(uxPreviousRange('2026-10-05', '2026-10-18')).toEqual({ from: '2026-09-21', to: '2026-10-04' });
    expect(uxAddDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('版: 名前は日付・時刻・commit、本番更新の縦線は期間内の版だけ（dev／unknown は除く）', () => {
    expect(uxVersionLabel('b2026-10-18.0235.gc60b00b')).toBe('10/18 02:35（c60b00b）');
    expect(uxVersionLabel('unknown')).toBe('unknown');
    const marks = uxReleaseMarks([
      { appVersion: 'b2026-10-16.1520.g9c41a2f', firstSeen: '2026-10-16T15:20:00', lastSeen: '2026-10-18T10:00:00', sessions: 9 },
      { appVersion: 'dev', firstSeen: '2026-10-12T09:00:00', lastSeen: '2026-10-12T09:00:00', sessions: 1 },
      { appVersion: 'b2026-09-01.0900.gaaaaaaa', firstSeen: '2026-09-01 09:00:00', lastSeen: '2026-09-02 09:00:00', sessions: 3 },
    ], '2026-10-05', '2026-10-18');
    expect(marks).toEqual([{ date: '2026-10-16', label: '10/16 15:20（9c41a2f）' }]);
  });

  it('前後比較: 窓は更新日の前 N 日と当日から N 日・遅くなった（+1 秒／+0.2pt）を赤、サンプル少は判定しない', () => {
    expect(uxCompareWindows('2026-10-16T15:20:00', 7)).toEqual({
      before: { from: '2026-10-09', to: '2026-10-15' }, after: { from: '2026-10-16', to: '2026-10-22' } });
    const before = stats({ pages: [
      page({ page: 'p16', medianMs: 7_000, dwellSamples: 50, sessions: 50, timeouts: 0 }),
      page({ page: 'p09', medianMs: 14_000, dwellSamples: 50, sessions: 100, timeouts: 5 }),
      page({ page: 'p14', medianMs: 18_000, dwellSamples: UX_FEW_SAMPLES - 1, sessions: 4, cancels: 1 }),
    ] });
    const after = stats({ pages: [
      page({ page: 'p16', medianMs: 11_000, dwellSamples: 50, sessions: 50 }),
      page({ page: 'p09', medianMs: 13_500, dwellSamples: 50, sessions: 100, timeouts: 5, cancels: 0 }),
      page({ page: 'p14', medianMs: 40_000, dwellSamples: 30, sessions: 4, cancels: 2 }),
    ] });
    const rows = uxCompareRows(before, after);
    expect(rows.map(r => r.page)).toEqual(['p09', 'p14', 'p16']);
    expect(rows.find(r => r.page === 'p16')).toMatchObject({ deltaSec: 4, bad: true });
    expect(rows.find(r => r.page === 'p09')).toMatchObject({ deltaSec: -0.5, deltaPt: 0, bad: false });
    expect(rows.find(r => r.page === 'p14')).toMatchObject({ few: true, bad: false });
  });
});

describe('uxRestartTable（D1 なぜやり直したか）', () => {
  it('来源ごとに 1 行・頁は流れ順の列・知らない頁は「その他」列・多い順', () => {
    const tb = uxRestartTable([
      { source: 'PC_CANCEL_STRIP', step: 'PROFILE', sessions: 5 },
      { source: 'PC_CANCEL_STRIP', step: 'IDENTITY', sessions: 1 },
      { source: 'UNKNOWN', step: 'PROFILE', sessions: 2 },
      { source: 'EXPIRED', step: 'WEIRD', sessions: 3 },
      { source: 'NOT_ME', step: 'PROFILE', sessions: 0 },
    ]);
    expect(tb.rows.map(r => r.source)).toEqual(['PC_CANCEL_STRIP', 'EXPIRED', 'UNKNOWN']);
    expect(tb.rows[0].byStep).toEqual([1, 5, 0, 0, 0]);
    expect(tb.rows[1].byStep).toEqual([0, 0, 0, 0, 3]);
    expect(tb.stepTotals).toEqual([1, 7, 0, 0, 3]);
    expect(tb.total).toBe(11);
    expect(tb.knownPct).toBe(81.8);
    expect(tb.rows[0].label).toBe('PC 受付帯の「キャンセル」');
  });

  it('🔴 裁定 181：同じ伝票の送り直しは「取消」と別の行・11 月以前の空は「記録なし」と読める', () => {
    const tb = uxRestartTable([
      { source: 'RESEND', step: 'PROFILE', sessions: 3 },
      { source: 'PC_CANCEL_ZONE', step: 'PROFILE', sessions: 2 },
      { source: 'UNKNOWN', step: 'IDENTITY', sessions: 1 },
    ]);
    expect(tb.rows.map(r => r.label)).toEqual(['同じ伝票で送り直し', 'PC 開単の「取消」', '記録なし（11 月以前）']);
    expect(tb.knownPct).toBe(83.3);
  });

  it('列は受付の流れ順：署名が明細より先（§7.2d-2）', () => {
    const tb = uxRestartTable([
      { source: 'NOT_ME', step: 'SIGNATURE', sessions: 2 },
      { source: 'NOT_ME', step: 'DETAILS', sessions: 1 },
    ]);
    expect(tb.rows[0].byStep).toEqual([0, 0, 2, 1, 0]);
  });

  it('記録なし・旧い後端（restarts 無し）は空で、割合は null（0% と言わない）', () => {
    expect(uxRestartTable(undefined)).toEqual({ rows: [], stepTotals: [0, 0, 0, 0, 0], total: 0, knownPct: null });
    expect(uxRestartTable([])).toEqual({ rows: [], stepTotals: [0, 0, 0, 0, 0], total: 0, knownPct: null });
  });

  it('知らない来源の語はそのまま出す（後端が先に語を足しても空欄にしない）', () => {
    expect(uxRestartTable([{ source: 'NEW_THING', step: 'DETAILS', sessions: 1 }]).rows[0].label).toBe('NEW_THING');
    expect(uxRestartStepLabel('SIGNATURE')).toBe('署名');
    expect(uxRestartSourceLabel('EXPIRED')).toBe('放置で期限切れ');
  });
});

describe('④b-2: 口コミのお願いの表', () => {
  it('新しい日が上・見せた＝大きい＋小さい・期間の計', () => {
    const t = uxReviewTable([
      { day: '2026-11-14', fullShown: 2, smallShown: 3, smallTaps: 1, bigClosed: 1 },
      { day: '2026-11-15', fullShown: 1, smallShown: 0, smallTaps: 0, bigClosed: 0 },
    ]);
    expect(t.rows.map(r => r.day)).toEqual(['2026-11-15', '2026-11-14']);
    expect(t.rows[1].shown).toBe(5);
    expect(t.total).toEqual({ fullShown: 3, smallShown: 3, smallTaps: 1, bigClosed: 1, shown: 6 });
  });
  it('旧い後端（無い）は空', () => {
    expect(uxReviewTable(undefined)).toEqual({ rows: [], total: { fullShown: 0, smallShown: 0, smallTaps: 0, bigClosed: 0, shown: 0 } });
  });
});

describe('大王 12-21: 係員の都合と客の都合を混ぜない', () => {
  const phase = (p: Partial<UxPhaseStat> & { visit: UxPhaseStat['visit'] }): UxPhaseStat => ({
    sessions: 0, waitSamples: 0, ...p,
  });
  const phases = [
    phase({ visit: 'ALL', sessions: 80, toOkMedianMs: 31_000, toOkP90Ms: 120_000, readMedianMs: 3_100, readP90Ms: 9_000, waitMedianMs: 34_300, waitP90Ms: 89_800, waitSamples: 78 }),
    phase({ visit: 'FIRST', sessions: 12, toOkMedianMs: 95_000, toOkP90Ms: 200_000, readMedianMs: 5_000, readP90Ms: 12_000, waitMedianMs: 36_000, waitP90Ms: 91_000, waitSamples: 12 }),
    phase({ visit: 'RETURN', sessions: 68, toOkMedianMs: 28_000, toOkP90Ms: 80_000, readMedianMs: 3_000, readP90Ms: 8_000, waitMedianMs: 34_000, waitP90Ms: 88_000, waitSamples: 66 }),
  ];
  const p17 = page({ page: 'p17', sessions: 82, medianMs: 38_300, p90Ms: 95_000, dwellSamples: 81 });
  const p18 = page({ page: 'p18', sessions: 80, medianMs: 8_000, p90Ms: 9_000, dwellSamples: 80 });

  it('🔴 滞在: 明細の頁を「見て押すまで」と「確認後の待ち」の 2 行に分ける（待ちが客の迷いに見えない）', () => {
    const rows = uxDwellRows([p18, p17], 'flow', phases);
    expect(rows.map(r => r.page)).toEqual(['p17', 'p17_after', 'p18']);
    expect(rows[0]).toMatchObject({ label: '明細の確認', medianMs: 3_100, p90Ms: 9_000, samples: 80, worst: false });
    expect(rows[1]).toMatchObject({ code: 'P17', label: '確認後の待ち', medianMs: 34_300, samples: 78, worst: true });
    // 旧い後端（phases 無し）・確認した受付が無い期間は今までどおり 1 行
    expect(uxDwellRows([p18, p17], 'flow').map(r => r.medianMs)).toEqual([38_300, 8_000]);
    expect(uxDwellRows([p18, p17], 'flow', []).map(r => r.medianMs)).toEqual([38_300, 8_000]);
    // まだ 1 枚も印刷していなければ待ちの行は出さない（0 秒と読ませない）
    const none = [{ ...phases[0], waitSamples: 0, waitMedianMs: null, waitP90Ms: null }];
    expect(uxDwellRows([p18, p17], 'flow', none).map(r => r.page)).toEqual(['p17', 'p18']);
  });

  it('🔴 離脱: 率は客の側（時間切れ・私ではありません）だけ。係員の送り直し・取消は別の数', () => {
    const [r] = uxDropRows([page({ page: 'p09', sessions: 200, timeouts: 2, cancels: 14, resends: 11, notMe: 1 })]);
    expect(r).toMatchObject({ split: true, ratePct: 1.5, timeoutPct: 1, notMePct: 0.5, staffPct: 6.5,
      timeouts: 2, notMe: 1, resends: 11, staffCancels: 2 });
    const [old] = uxDropRows([page({ page: 'p09', sessions: 200, timeouts: 2, cancels: 14 })]);
    expect(old).toMatchObject({ split: false, ratePct: 8, cancelPct: 7, staffPct: 0 });
  });

  it('🔴 要約・推移・前後比較の離脱も同じ数え方（係員の送り直しが増えても赤くしない）', () => {
    const t = { sessions: 100, completed: 88, dropped: 12, customerDropped: 2, resent: 9 };
    const s = uxSummary(stats({ total: t }), stats({ total: { ...t, customerDropped: 3 } }));
    expect(s).toMatchObject({ dropPct: 2, prevDropPct: 3, dropDeltaPt: -1, resent: 9, staffCancelled: 1 });
    expect(uxSummary(stats({ total: { sessions: 100, completed: 88, dropped: 12 } }), null))
      .toMatchObject({ dropPct: 12, resent: null, staffCancelled: null });
    expect(uxTrendValue(t, 'leave')).toBe(2);
    const b = stats({ phases, pages: [p17, page({ page: 'p09', medianMs: 9_000, dwellSamples: 50, sessions: 100, timeouts: 1, cancels: 0, resends: 0, notMe: 0 })] });
    const a = stats({ phases: [{ ...phases[0], waitMedianMs: 20_300 }],
      pages: [p17, page({ page: 'p09', medianMs: 9_000, dwellSamples: 50, sessions: 100, timeouts: 1, cancels: 20, resends: 20, notMe: 0 })] });
    const rows = uxCompareRows(b, a);
    expect(rows.find(r => r.page === 'p09')).toMatchObject({ beforeDropPct: 1, afterDropPct: 1, deltaPt: 0, bad: false });
    expect(rows.find(r => r.page === 'p17')).toMatchObject({ beforeSec: 3.1, afterSec: 3.1 });
    expect(rows.find(r => r.page === 'p17_after')).toMatchObject({ deltaSec: -14, beforeDropPct: null, deltaPt: null, bad: false });
    const none = stats({ phases: [{ ...phases[0], waitSamples: 0, waitMedianMs: null, waitP90Ms: null }], pages: [p17] });
    expect(uxCompareRows(none, none).map(r => r.page)).toEqual(['p17']);   // 待ちが 1 件も無ければ空の行を足さない
  });

  it('初めての客と来たことのある客を 3 つの時間で並べる。片方が無ければその欄だけ空', () => {
    const t = uxPhaseTable(phases);
    expect(t).toMatchObject({ first: 12, back: 68, firstFew: true, backFew: false });
    expect(t?.rows.map(r => [r.label, r.first?.medianMs, r.back?.medianMs])).toEqual([
      ['受付開始から確認まで', 95_000, 28_000], ['明細の確認', 5_000, 3_000], ['確認後の待ち', 36_000, 34_000]]);
    expect(uxPhaseTable([phases[0], phases[2]])?.rows[0]).toMatchObject({ first: null, back: { medianMs: 28_000 } });
    expect(uxPhaseTable(undefined)).toBeNull();
    expect(uxPhaseTable([])).toBeNull();
  });

  it('🔴 平板が送る頁の名前は全部、日本語の名前を持つ（内部の名前を看板に出さない）', () => {
    expect(UX_PAGES.length).toBeGreaterThan(25);
    for (const p of UX_PAGES) expect(uxPageLabel(p), p).not.toBe(p);
    expect(uxPageName('p15_company')).toBe('P15 会社名の確認');
    expect(uxPageName('step_profile')).toBe('切替（確認）');
    expect(uxPageCode('p11_phone')).toBe('P11');
    expect(uxPageName('unseen_page')).toBe('unseen_page');   // 名前の無い頁は隠さない（足し忘れに気づける）
  });

  it('控件の名前は平板の語彙に在る物だけ（打ち間違いは名前が出ないまま気付けない）・よく押される物は番号で出さない', () => {
    const named = Object.keys(UX_CONTROL_LABEL);
    expect(named.length).toBeGreaterThan(80);
    // stand-video-again は 11 月の版だけに在った釦（記録は残っているので名前は残す）
    expect(named.filter(c => uxControlName(c) !== c)).toEqual(['stand-video-again']);
    // 本番 60 日で 100 回を超えた控件（2026-12-21 実測）
    const busy = ['phone-key', 'sign-submit', 'details-ok', 'profile-ok', 'review-small-shown', 'scan-read', 'phone',
      'row-phone-edit', 'phone-open-empty', 'company-yes', 'phone-done', 'perk-item', 'review-full-shown',
      'phone-key-back', 'price-notify-shown', 'sale-ok', 'drink-big-box'];
    expect(busy.filter(c => !UX_CONTROL_LABEL[c])).toEqual([]);
  });
});
