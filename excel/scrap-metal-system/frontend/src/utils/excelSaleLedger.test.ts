import { describe, expect, it } from 'vitest';
import type { ExcelGroupView, ExcelRowView } from '../api/excelSaleLedger';
import { excelChipOf, excelGhostGroups, excelGhostOpensReview, excelUnknownBuyerDates, excelGroupIndex, excelReceivedText, excelReviewItems, excelSlotState, excelWeightDiff } from './excelSaleLedger';

const row = (over: Partial<ExcelRowView> = {}): ExcelRowView => ({ workbookId: 'wb', clientId: 'c1', version: 1, state: 'ACTIVE', ...over });
const grp = (over: Partial<ExcelGroupView> = {}): ExcelGroupView => ({
  date: '2026-12-01', companyName: '架空金属', companyKey: 'k1', buyerId: 7, status: 'MATCHED',
  needs: [], excelOnly: [], systemOnly: [], rows: [row()], slipIds: [1], ...over,
});

describe('excelChipOf', () => {
  it('起点より前は before・届いていなければ none', () => {
    expect(excelChipOf(grp(), '2026-10-31', '2026-11-01')).toBe('before');
    expect(excelChipOf(undefined, '2026-12-01', '2026-11-01')).toBe('none');
    // 同じ日に買主の分からない Excel の組が在れば「未着」とは言わない（それがこの伝票の行かもしれない）
    expect(excelChipOf(undefined, '2026-12-01', '2026-11-01', new Set(['2026-12-01']))).toBe('waiting');
    expect(excelChipOf(undefined, '2026-12-02', '2026-11-01', new Set(['2026-12-01']))).toBe('none');
  });
  it('人が選ぶものは錠や設定済みより先に言う', () => {
    expect(excelChipOf(grp({ needs: ['BUYER_UNKNOWN'], blockedReason: 'BUYER_UNKNOWN' }), '2026-12-01', undefined)).toBe('buyer');
    expect(excelChipOf(grp({ needs: ['REVIEW'], appliedKind: 'APPLIED' }), '2026-12-01', undefined)).toBe('review');
    expect(excelChipOf(grp({ needs: ['SUSPECT_DELETED'], status: 'SUSPECT' }), '2026-12-01', undefined)).toBe('review');
    expect(excelChipOf(grp({ needs: ['DUPLICATE'] }), '2026-12-01', undefined)).toBe('review');
    expect(excelChipOf(grp({ needs: ['HAND_DIFF'], blockedReason: 'HAND_DIFF' }), '2026-12-01', undefined)).toBe('manual');
  });
  it('手入力を残すと選んだ組は kept（自動へ戻さない）', () => {
    expect(excelChipOf(grp({ appliedKind: 'KEEP_MANUAL', blockedReason: 'KEPT_MANUAL' }), '2026-12-01', undefined)).toBe('kept');
  });
  it('設定しなかった理由を札へ', () => {
    const cases: [string, string][] = [['NO_SLIP', 'noslip'], ['PRODUCT_MISMATCH', 'product'], ['SAME_PRODUCT_ROWS', 'product'], ['SPLIT_LINES', 'product'],
      ['UNREADABLE', 'unknown'], ['PAID_LOCKED', 'paid'], ['CHECKED_LOCKED', 'locked'], ['OTHER_LOCKED', 'locked']];
    for (const [reason, chip] of cases) expect(excelChipOf(grp({ blockedReason: reason, status: 'WEIGHT_DIFF' }), '2026-12-01', undefined)).toBe(chip);
  });
  it('自動で設定した組は auto・元から同じは ok', () => {
    expect(excelChipOf(grp({ appliedKind: 'APPLIED' }), '2026-12-01', undefined)).toBe('auto');
    expect(excelChipOf(grp({ appliedKind: 'ALREADY_EQUAL' }), '2026-12-01', undefined)).toBe('ok');
  });
});

describe('excelSlotState', () => {
  const screen = (at?: string) => ({ groups: [], pendingCopies: [], reviewCount: 0, lastReceived: at ? { at } : null });
  it('読めない・一度も無い・今日・まだ', () => {
    expect(excelSlotState(null, true, false, '2026-12-08')).toBe('loading');
    expect(excelSlotState(null, false, true, '2026-12-08')).toBe('fail');
    expect(excelSlotState(screen(), false, false, '2026-12-08')).toBe('never');
    expect(excelSlotState(screen('2026-12-08T09:15:00'), false, false, '2026-12-08')).toBe('today');
    expect(excelSlotState(screen('2026-12-07T17:40:00'), false, false, '2026-12-08')).toBe('notYet');
  });
  it('読み直しに失敗したら前の値を「今日」と言わない', () => {
    expect(excelSlotState(screen('2026-12-08T09:15:00'), false, true, '2026-12-08')).toBe('fail');
  });
  it('受信時刻の字', () => {
    expect(excelReceivedText('2026-12-08T09:15:30', '2026-12-08')).toBe('09:15');
    expect(excelReceivedText('2026-12-07T17:40:00', '2026-12-08')).toBe('12/07 17:40');
  });
});

describe('組の引き方・幽霊行', () => {
  it('買主が分かる組だけ (日, 買主) で引ける', () => {
    const idx = excelGroupIndex([grp(), grp({ buyerId: null, companyKey: 'k2' })]);
    expect([...idx.keys()]).toEqual(['2026-12-01|7']);
  });
  it('伝票の組に無いものだけ幽霊行・新しい日が先', () => {
    const ghosts = excelGhostGroups([
      grp(),
      grp({ date: '2026-12-02', buyerId: null, companyKey: 'k2', companyName: '未知商事' }),
      grp({ date: '2026-12-03', buyerId: 9, status: 'NO_SLIP' }),
    ], new Set(['2026-12-01|7']));
    expect(ghosts.map(g => g.date)).toEqual(['2026-12-03', '2026-12-02']);
  });
});

describe('excelReviewItems', () => {
  it('分からない会社名は日をまたいで 1 件・区分ごとに出す', () => {
    const items = excelReviewItems([
      grp({ date: '2026-12-02', buyerId: null, needs: ['BUYER_UNKNOWN'] }),
      grp({ date: '2026-12-01', buyerId: null, needs: ['BUYER_UNKNOWN'] }),
      grp({ date: '2026-12-03', needs: ['REVIEW', 'SUSPECT_DELETED'], rows: [row({ pendingReason: 'CONTENT_MISMATCH' }), row({ clientId: 'c2', state: 'SUSPECT_DELETED' })] }),
      grp({ date: '2026-12-04', needs: ['HAND_DIFF'] }),
    ]);
    expect(items.map(i => i.kind)).toEqual(['buyer', 'review', 'deleted', 'manual']);
    expect(items[0].group.date).toBe('2026-12-01');
    expect(items[1].rows.map(r => r.clientId)).toEqual(['c1']);
    expect(items[2].rows.map(r => r.clientId)).toEqual(['c2']);
  });
  it('2 つの本に同じ行は「中身が変わった行」（この内容で正しい）へ混ぜず、別の区分で出す', () => {
    const items = excelReviewItems([grp({ needs: ['DUPLICATE'], rows: [row({ duplicate: true }), row({ workbookId: 'wb2', clientId: 'c9', duplicate: true })] })]);
    expect(items.map(i => i.kind)).toEqual(['duplicate']);
    expect(items[0].rows.map(r => r.clientId)).toEqual(['c1', 'c9']);
  });
  it('買主が分からない組の手入力差は出さない（先に買主を結ぶ）', () => {
    expect(excelReviewItems([grp({ buyerId: null, needs: ['HAND_DIFF'] })])).toEqual([]);
  });
});

it('重さの差は小数 1 桁・分からなければ null', () => {
  expect(excelWeightDiff(grp({ excelNetTotal: 2150, slipNetTotal: 2140.04 }))).toBe(10);
  expect(excelWeightDiff(grp({ excelNetTotal: null, slipNetTotal: 1 }))).toBeNull();
});

describe('excelUnknownBuyerDates', () => {
  it('買主の分からない組の日だけを集める', () => {
    const gs = [grp({ date: '2026-12-01', buyerId: null }), grp({ date: '2026-12-02', buyerId: 7 })];
    expect([...excelUnknownBuyerDates(gs)]).toEqual(['2026-12-01']);
  });
});

describe('excelGhostOpensReview', () => {
  it('要確認の窓に出る物が在る組だけ押せる（伝票なしは押しても何も無いので押せない）', () => {
    expect(excelGhostOpensReview(grp({ status: 'NO_SLIP', slipIds: [], needs: [] }))).toBe(false);
    expect(excelGhostOpensReview(grp({ buyerId: null, needs: ['BUYER_UNKNOWN'] }))).toBe(true);
    // needs が立っていても窓に出る行が無ければ押せない（窓と同じ判定を使う）
    expect(excelGhostOpensReview(grp({ needs: ['REVIEW'], rows: [row()] }))).toBe(false);
  });
});
