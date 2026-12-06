import { describe, it, expect } from 'vitest';
import {
  maskIdDocument,
  formatDeleteBlockers,
  summarizeWorkStats,
  shouldOfferDeactivate,
  type DeleteBlocker,
  type WorkStatsRow,
} from './operatorProfile';

describe('maskIdDocument — 証明書番号は既定で伏せる', () => {
  it('末尾4桁だけ残す', () => {
    expect(maskIdDocument('AB1234567890')).toBe('●●●●7890');
  });

  it('4桁以下はすべて伏せる — 末尾4桁を残すと全部見えてしまう', () => {
    expect(maskIdDocument('1234')).toBe('●●●●');
    expect(maskIdDocument('12')).toBe('●●●●');
  });

  it('未入力は伏せ字ではなくダッシュ — 「入っているが見えない」と区別する', () => {
    expect(maskIdDocument(null)).toBe('—');
    expect(maskIdDocument(undefined)).toBe('—');
    expect(maskIdDocument('')).toBe('—');
    expect(maskIdDocument('   ')).toBe('—');
  });
});

describe('formatDeleteBlockers — なぜ消せないかを一文にする', () => {
  it('複数の理由を件数つきで並べる', () => {
    const blockers: DeleteBlocker[] = [
      { kind: 'SLIPS', label: '伝票', count: 1204 },
      { kind: 'CASH_AUDIT', label: '現金操作の監査記録', count: 88 },
    ];
    expect(formatDeleteBlockers(blockers))
      .toBe('伝票 1,204件・現金操作の監査記録 88件');
  });

  it('理由が無ければ空文字 — 「理由なし」と書かない', () => {
    expect(formatDeleteBlockers([])).toBe('');
  });

  it('件数は3桁区切り — 業主が桁を数えずに読めるように', () => {
    expect(formatDeleteBlockers([{ kind: 'SLIPS', label: '伝票', count: 1000000 }]))
      .toBe('伝票 1,000,000件');
  });
});

describe('summarizeWorkStats — 仕入と販売を混ぜない', () => {
  const rows: WorkStatsRow[] = [
    { slip_type: 'PURCHASE', slip_count: 1204, total_amount: 51860831, last_date: '2026-08-20' },
    { slip_type: 'SALE', slip_count: 33, total_amount: 8200000, last_date: '2026-08-18' },
  ];

  it('種別ごとに枚数と金額を取り出す', () => {
    const s = summarizeWorkStats(rows);
    expect(s.purchase.count).toBe(1204);
    expect(s.purchase.amount).toBe(51860831);
    expect(s.sale.count).toBe(33);
    expect(s.sale.amount).toBe(8200000);
  });

  it('直近の開単日は仕入と販売の新しいほう', () => {
    expect(summarizeWorkStats(rows).lastDate).toBe('2026-08-20');
  });

  it('後端が返す timestamp を日付だけに均す — 画面に ISO 文字列を出さない', () => {
    // 後端の last_date は MAX(transaction_date) = timestamp なので、
    // JDBC は "2026-08-22T00:00:00.000+09:00" の形で返す。
    // 素通しすると画面に「2026-08-22T00:00:00.000+09:00」と出る（実測で発見）。
    const s = summarizeWorkStats([
      { slip_type: 'PURCHASE', slip_count: 1, total_amount: 1,
        last_date: '2026-08-22T00:00:00.000+09:00' },
    ]);
    expect(s.lastDate).toBe('2026-08-22');
  });

  it('日付の新しさ比較は均したあとで行う — 表記が混ざっても順序が壊れない', () => {
    const s = summarizeWorkStats([
      { slip_type: 'PURCHASE', slip_count: 1, total_amount: 1, last_date: '2026-08-22T00:00:00.000+09:00' },
      { slip_type: 'SALE', slip_count: 1, total_amount: 1, last_date: '2026-09-01' },
    ]);
    expect(s.lastDate).toBe('2026-09-01');
  });

  it('実績が無ければゼロと null — 画面が undefined を踏まない', () => {
    const s = summarizeWorkStats([]);
    expect(s.purchase.count).toBe(0);
    expect(s.sale.count).toBe(0);
    expect(s.lastDate).toBeNull();
  });

  it('slip_type が欠けた行は仕入として数える — 後端の COALESCE と同じ扱い', () => {
    const s = summarizeWorkStats([
      { slip_type: null, slip_count: 5, total_amount: 100, last_date: '2026-01-01' },
    ]);
    expect(s.purchase.count).toBe(5);
  });

  it('文字列で返ってきた数値も足せる — JDBC の DECIMAL は文字列で来ることがある', () => {
    const s = summarizeWorkStats([
      { slip_type: 'PURCHASE', slip_count: '7' as unknown as number,
        total_amount: '1234' as unknown as number, last_date: '2026-01-01' },
    ]);
    expect(s.purchase.count).toBe(7);
    expect(s.purchase.amount).toBe(1234);
  });
});

describe('shouldOfferDeactivate — 削除を断ったなら、その場に出口を置く', () => {
  // 「削除できません、無効化してください」と言いながら、無効化する手段を
  // 画面に置いていなかった（利用者は面板を閉じ→一覧に戻り→行を探す必要があった）。
  // 大王が PIN 画面で同じ形を指摘した:「大不了我关掉不进入这些页面就得了呗」——
  // 拦截功能は「どう止めるか」だけでなく「止めたあとその人は何をするのか」まで作る。
  const base = { deletable: false, active: true, isSelf: false };

  it('痕跡があって消せない有効なアカウントには、その場で無効化させる', () => {
    expect(shouldOfferDeactivate(base)).toBe(true);
  });

  it('すでに無効なら出さない — もう終着点で、次に促す操作が無い', () => {
    expect(shouldOfferDeactivate({ ...base, active: false })).toBe(false);
  });

  it('自分自身には出さない — 後端が拒むので、押せるのに失敗する体験になる', () => {
    expect(shouldOfferDeactivate({ ...base, isSelf: true })).toBe(false);
  });

  it('削除できる相手には出さない — その場合は削除UIが本筋で、二つ並べると迷う', () => {
    expect(shouldOfferDeactivate({ ...base, deletable: true })).toBe(false);
  });

  it('欠けた値でも落ちない — 詳細の取得途中に描画されることがある', () => {
    expect(shouldOfferDeactivate(undefined)).toBe(false);
    expect(shouldOfferDeactivate({} as never)).toBe(false);
  });
});
