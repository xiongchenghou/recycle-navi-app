import { describe, expect, it } from 'vitest';
import {
  bulkQuickRange, dayLabel, excludedParts, fallbackFileName, fileDays, historyFilesTone, historyPeriod, historyScope, historyTime,
  isFreshRun, mainButton, mainTargets, newBatchId, parseCount, parseSkipped, previous, progress, progressPercent,
  rangeProblem, rowAction, tally,
  type BulkHistoryRow, type BulkPlan, type RowStates,
} from './honninBulk';

/** 架空の 10 月の 4 日ぶん。10/03 は休み（0 件）＝ファイルにならない */
const PLAN: BulkPlan = {
  from: '2026-10-01', to: '2026-10-04', total: 9, files: 3,
  days: [
    { date: '2026-10-01', count: 4, slipNoFrom: 90802, slipNoTo: 90805 },
    { date: '2026-10-02', count: 3, slipNoFrom: 90806, slipNoTo: 90808 },
    { date: '2026-10-03', count: 0 },
    { date: '2026-10-04', count: 2, slipNoFrom: 90809, slipNoTo: 90810 },
  ],
  excluded: { voided: 2, sale: 7, unprinted: 0, deleted: 0, notInLedger: 1 },
};

const HISTORY: BulkHistoryRow = {
  batchId: '11111111-2222-3333-4444-555555555555', startedAt: '2026-11-02T17:40:12', operatorName: '見本 花子',
  from: '2026-10-16', to: '2026-10-31', format: 'PDF', slips: 1012, filesDone: 14, files: 14, lastDay: '2026-10-31',
};

describe('本人確認書まとめ落とし: 期間', () => {
  it('空・片方だけは「まだ選んでいない」', () => {
    expect(rangeProblem('', '')).toBe('empty');
    expect(rangeProblem('2026-10-01', '')).toBe('empty');
    expect(rangeProblem(null, '2026-10-31')).toBe('empty');
    expect(rangeProblem('2026-02-31', '2026-03-01')).toBe('empty');
  });

  it('逆順は断る。366 日ちょうどは通し、367 日は断る（後端と同じ線）', () => {
    expect(rangeProblem('2026-10-31', '2026-10-01')).toBe('order');
    expect(rangeProblem('2026-10-01', '2026-10-01')).toBeNull();
    expect(rangeProblem('2025-10-01', '2026-10-01')).toBeNull(); // 366 日
    expect(rangeProblem('2025-10-01', '2026-10-02')).toBe('tooLong'); // 367 日
  });

  it('先月は 1 日〜末日・今月は 1 日〜今日（手元の暦。年またぎも）', () => {
    expect(bulkQuickRange('lastMonth', new Date(2026, 10, 18))).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(bulkQuickRange('thisMonth', new Date(2026, 10, 18))).toEqual({ from: '2026-11-01', to: '2026-11-18' });
    expect(bulkQuickRange('lastMonth', new Date(2027, 0, 5))).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    // 月の 1 日の深夜 0 時台でも前の日へ落ちない（toISOString を使うと UTC で 10/31 になる）
    expect(bulkQuickRange('thisMonth', new Date(2026, 10, 1, 0, 30))).toEqual({ from: '2026-11-01', to: '2026-11-01' });
  });
});

describe('本人確認書まとめ落とし: 表示の形', () => {
  it('日付は月/日と曜日（2026-10-01 は木）', () => {
    expect(dayLabel('2026-10-01')).toEqual({ md: '10/01', weekday: 4 });
    expect(dayLabel('こわれた')).toEqual({ md: 'こわれた', weekday: null });
  });

  it('記録の時刻・期間。今年でない期間は年を付ける', () => {
    expect(historyTime('2026-11-02T17:40:12')).toBe('11/02 17:40');
    expect(historyPeriod('2026-10-16', '2026-10-31', new Date(2026, 10, 18))).toBe('10/16〜10/31');
    expect(historyPeriod('2025-12-16', '2026-01-15', new Date(2026, 10, 18))).toBe('2025/12/16〜2026/01/15');
  });

  it('記録の「済 N/M」は揃っていれば ok、途中なら ng', () => {
    expect(historyFilesTone({ filesDone: 14, files: 14 })).toBe('ok');
    expect(historyFilesTone({ filesDone: 26, files: 27 })).toBe('ng');
  });

  it('含めない内訳は 1 件以上ある物だけ、決まった順で', () => {
    expect(excludedParts(PLAN.excluded)).toEqual([
      { kind: 'voided', count: 2 }, { kind: 'sale', count: 7 }, { kind: 'notInLedger', count: 1 },
    ]);
    expect(excludedParts(null)).toEqual([]);
  });
});

describe('本人確認書まとめ落とし: どの日を落とすか', () => {
  it('ファイルになるのは 1 件以上ある日だけ', () => {
    expect(fileDays(PLAN).map(d => d.date)).toEqual(['2026-10-01', '2026-10-02', '2026-10-04']);
    expect(fileDays(null)).toEqual([]);
  });

  it('🔴 主釦は済んでいない日だけ落とす（途中で止めた・1 日失敗したあと、済んだ日をもう一度落とさせない）', () => {
    expect(mainTargets(PLAN, {})).toEqual(['2026-10-01', '2026-10-02', '2026-10-04']);
    const rows: RowStates = { '2026-10-01': { status: 'done' }, '2026-10-02': { status: 'fail', error: 'x' } };
    expect(mainTargets(PLAN, rows)).toEqual(['2026-10-02', '2026-10-04']);
    expect(isFreshRun(PLAN, rows)).toBe(false);
  });

  it('全部済んだあとの主釦は、もう一度ひと通り（新しい回）', () => {
    const rows: RowStates = {
      '2026-10-01': { status: 'done' }, '2026-10-02': { status: 'done' }, '2026-10-04': { status: 'done' },
    };
    expect(mainTargets(PLAN, rows)).toEqual(['2026-10-01', '2026-10-02', '2026-10-04']);
    expect(isFreshRun(PLAN, rows)).toBe(true);
    expect(isFreshRun({ ...PLAN, days: [{ date: '2026-10-03', count: 0 }] }, {})).toBe(false);
  });

  it('数え方: 済・失敗はファイルになる日の中で数える', () => {
    const rows: RowStates = { '2026-10-01': { status: 'done' }, '2026-10-04': { status: 'fail' } };
    expect(tally(PLAN, rows)).toEqual({ files: 3, done: 1, failed: ['2026-10-04'] });
  });
});

describe('本人確認書まとめ落とし: 主釦', () => {
  it('期間がまだ・逆順・長すぎは押せず、理由を言う', () => {
    expect(mainButton({ problem: 'empty', plan: undefined, rows: {}, running: false }))
      .toMatchObject({ disabled: true, label: 'idle', why: 'pickRange' });
    expect(mainButton({ problem: 'order', plan: undefined, rows: {}, running: false }).why).toBe('order');
    expect(mainButton({ problem: 'tooLong', plan: undefined, rows: {}, running: false }).why).toBe('tooLong');
  });

  it('数えている間・読めなかったときは押せない（0 件と読めなかったを混ぜない）', () => {
    expect(mainButton({ problem: null, plan: 'loading', rows: {}, running: false }))
      .toMatchObject({ disabled: true, why: 'loading' });
    expect(mainButton({ problem: null, plan: 'failed', rows: {}, running: false }))
      .toMatchObject({ disabled: true, why: 'failed' });
  });

  it('落とす物が無い期間は押せない', () => {
    const none: BulkPlan = { ...PLAN, total: 0, files: 0, days: [{ date: '2026-10-03', count: 0 }] };
    expect(mainButton({ problem: null, plan: none, rows: {}, running: false }))
      .toMatchObject({ disabled: true, why: 'nothing' });
  });

  it('🔴 釦の数は「これから落とすファイル数」。途中からなら残りの数', () => {
    expect(mainButton({ problem: null, plan: PLAN, rows: {}, running: false }))
      .toEqual({ disabled: false, label: 'count', n: 3, total: 3, why: null });
    expect(mainButton({ problem: null, plan: PLAN, rows: { '2026-10-01': { status: 'done' } }, running: false }))
      .toMatchObject({ disabled: false, label: 'count', n: 2 });
  });

  it('全部済んだら「もう一度ぜんぶ」と名乗る（同じ釦で 3 本落とし直すことを黙ってやらない）', () => {
    const rows: RowStates = {
      '2026-10-01': { status: 'done' }, '2026-10-02': { status: 'done' }, '2026-10-04': { status: 'done' },
    };
    expect(mainButton({ problem: null, plan: PLAN, rows, running: false }))
      .toMatchObject({ disabled: false, label: 'again', n: 3 });
  });

  it('走っている間は押せず、済んだ数 / 全体を出す', () => {
    const rows: RowStates = { '2026-10-01': { status: 'done' }, '2026-10-02': { status: 'run' } };
    expect(mainButton({ problem: null, plan: PLAN, rows, running: true }))
      .toEqual({ disabled: true, label: 'running', n: 1, total: 3, why: null });
  });
});

describe('本人確認書まとめ落とし: 進み具合', () => {
  const base = { plan: PLAN as BulkPlan, running: false, current: null, stopping: false, durationsMs: [] as number[] };

  it('何も触っていなければ何も言わない', () => {
    expect(progress({ ...base, rows: {} })).toEqual({ kind: 'none' });
    expect(progress({ ...base, plan: 'loading', rows: {} })).toEqual({ kind: 'none' });
    expect(progressPercent(PLAN, {})).toBe(0);
  });

  it('🔴 「1 日分 約 N 秒」はこの画面で実際に掛かった時間の平均（決め打ちの数字を出さない）', () => {
    const rows: RowStates = { '2026-10-01': { status: 'done' }, '2026-10-02': { status: 'run' } };
    expect(progress({ ...base, rows, running: true, current: '2026-10-02', durationsMs: [] }))
      .toEqual({ kind: 'running', done: 1, files: 3, current: '2026-10-02', avgSeconds: null, stopping: false });
    expect(progress({ ...base, rows, running: true, current: '2026-10-02', durationsMs: [18_000, 23_000] }))
      .toMatchObject({ avgSeconds: 21 });
    expect(progress({ ...base, rows, running: true, current: '2026-10-02', durationsMs: [120] }))
      .toMatchObject({ avgSeconds: 1 });
  });

  it('止まったあと: 失敗が在ればそれを先に言う（どの行を押せば足りるか）', () => {
    const rows: RowStates = {
      '2026-10-01': { status: 'done' }, '2026-10-02': { status: 'fail' }, '2026-10-04': { status: 'done' },
    };
    expect(progress({ ...base, rows })).toEqual({ kind: 'failed', done: 2, files: 3, failed: ['2026-10-02'] });
    expect(progressPercent(PLAN, rows)).toBe(67);
  });

  it('全部済み・途中まで', () => {
    const all: RowStates = {
      '2026-10-01': { status: 'done' }, '2026-10-02': { status: 'done' }, '2026-10-04': { status: 'done' },
    };
    expect(progress({ ...base, rows: all })).toEqual({ kind: 'allDone', files: 3 });
    expect(progressPercent(PLAN, all)).toBe(100);
    expect(progress({ ...base, rows: { '2026-10-01': { status: 'done' } } }))
      .toEqual({ kind: 'partial', done: 1, files: 3 });
  });
});

describe('本人確認書まとめ落とし: 行の釦', () => {
  it('0 件の日は釦なし', () => {
    expect(rowAction(PLAN.days[2], {}, false)).toBeNull();
  });

  it('待ち＝この日だけ／済＝もう一度／失敗＝やり直す（赤）／作成中は押せない', () => {
    const d = PLAN.days[0];
    expect(rowAction(d, {}, false)).toEqual({ label: 'only', disabled: false, danger: false });
    expect(rowAction(d, { [d.date]: { status: 'done' } }, false)).toEqual({ label: 'again', disabled: false, danger: false });
    expect(rowAction(d, { [d.date]: { status: 'fail' } }, false)).toEqual({ label: 'retry', disabled: false, danger: true });
    expect(rowAction(d, { [d.date]: { status: 'run' } }, true)).toEqual({ label: 'running', disabled: true, danger: false });
  });

  it('🔴 走っている間は他の行も押せない（同時に 2 本は後端が断る）', () => {
    const d = PLAN.days[0];
    expect(rowAction(d, {}, true)?.disabled).toBe(true);
    expect(rowAction(d, { [d.date]: { status: 'done' } }, true)?.disabled).toBe(true);
    expect(rowAction(d, { [d.date]: { status: 'fail' } }, true)?.disabled).toBe(true);
  });
});

describe('本人確認書まとめ落とし: 前回', () => {
  it('記録の先頭 1 行から「どこまで・いつ・誰が」', () => {
    expect(previous([HISTORY])).toEqual({ kind: 'last', until: '10/31', at: '11/02', by: '見本 花子' });
  });

  it('🔴 0 件と「読めなかった」を混ぜない（読めないのに「まだ一度も」と言わない）', () => {
    expect(previous([])).toEqual({ kind: 'never' });
    expect(previous(null)).toEqual({ kind: 'unreadable' });
    expect(previous(undefined)).toEqual({ kind: 'loading' });
  });
});

describe('本人確認書まとめ落とし: 応答の読み方', () => {
  it('飛ばした伝票の番号。壊れた欠片は捨てる', () => {
    expect(parseSkipped('90802,90810')).toEqual([90802, 90810]);
    expect(parseSkipped(' 90802 , x, ,-3')).toEqual([90802]);
    expect(parseSkipped(undefined)).toEqual([]);
  });

  it('実際の枚数はヘッダから。読めなければ計画の件数', () => {
    expect(parseCount('72', 74)).toBe(72);
    expect(parseCount(undefined, 74)).toBe(74);
    expect(parseCount('abc', 74)).toBe(74);
  });

  it('後端が名前を言ってこなかったときの名前は後端と同じ形', () => {
    expect(fallbackFileName('2026-10-01', 74, 'PDF')).toBe('本人確認書_2026-10-01_74件.pdf');
    expect(fallbackFileName('2026-10-01', 74, 'ZIP')).toBe('本人確認書_2026-10-01_74件.zip');
  });

  it('batchId は後端が受ける UUID の形（36 文字・16 進とハイフン）で、毎回違う', () => {
    const a = newBatchId();
    expect(a).toMatch(/^[0-9a-fA-F-]{36}$/);
    expect(newBatchId()).not.toBe(a);
  });
});

describe('探して選ぶの回が記録に混ざる（2026-11-21）', () => {
  const SELECT = {
    batchId: 's1', startedAt: '2026-11-21T10:00:00', operatorName: '見本 花子', format: 'PDF',
    slips: 3, filesDone: 1, files: 1, kind: 'SELECT' as const,
  };
  it('「前回」は期間でまとめた回だけを見る（選んだ回には期間が無い）', () => {
    expect(previous([SELECT, HISTORY])).toEqual({ kind: 'last', until: '10/31', at: '11/02', by: '見本 花子' });
    expect(previous([SELECT])).toEqual({ kind: 'never' });
  });
  it('記録の期間欄: 選んだ回は null・期間の回は期間', () => {
    expect(historyScope(SELECT, new Date(2026, 10, 21))).toBeNull();
    expect(historyScope(HISTORY, new Date(2026, 10, 18))).toBe('10/16〜10/31');
  });
});
