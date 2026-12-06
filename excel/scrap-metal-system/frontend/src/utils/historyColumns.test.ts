import { describe, it, expect } from 'vitest';
import {
  viewportTier, visibleColumnIds, togglableColumns, splitPinnedOrder,
  parseColumnPrefs, EMPTY_COLUMN_PREFS, pinnedLeftOffsets, moveColumn, SELECT_COLUMN_PX,
  HISTORY_COLUMNS, SLIP_NO_COLUMN_PX, ID_DOCUMENT_COLUMN_PX, TIER_2_MIN_WIDTH,
  type HistoryColumnDef,
} from './historyColumns';

const defs: HistoryColumnDef[] = [
  { id: 'slipNo', labelKey: 'history.column.number', width: '', align: 'left', tier: 1, pinned: 'left', fixedWidthPx: 76 },
  { id: 'customerName', labelKey: 'history.column.customer', width: '', align: 'left', tier: 1, pinned: 'left' },
  { id: 'plateNo', labelKey: 'history.column.plate', width: 'w-20', align: 'left', tier: 1 },
  { id: 'transactionDate', labelKey: 'history.column.dateTime', width: 'w-28', align: 'left', tier: 1 },
  { id: 'totalAmount', labelKey: 'history.column.total', width: 'w-28', align: 'right', tier: 1 },
  { id: 'status', labelKey: 'history.column.status', width: 'w-20', align: 'center', tier: 1 },
  { id: 'slipType', labelKey: 'history.column.type', width: 'w-20', align: 'center', tier: 1 },
  { id: 'photos', labelKey: 'history.column.images', width: 'w-16', align: 'center', tier: 2 },
  { id: 'operatorName', labelKey: 'history.column.operator', width: 'w-24', align: 'left', tier: 3 },
  { id: 'customerCategory', labelKey: 'history.column.customerCategory', width: 'w-20', align: 'center', tier: 4 },
  { id: 'actions', labelKey: 'history.column.actions', width: 'w-24', align: 'center', tier: 1, pinned: 'right' },
];

describe('取引履歴の列 — 幅に合わせて出す列を減らす', () => {
  describe('段階の境目（1440 画面の実測から決めた）', () => {
    it.each([
      [1814, 3],  // 1920 の画面で実測した器の幅
      [1334, 3],  // 1440 の画面 ← 旧実装ではここで 216px が画面の外だった
      [1174, 2],  // 1280 の画面 ← 証件列（64px）を足しても段階 2 に残す（画像列を消さない）
      [1168, 1],  // 証件列を足した後、画像列まで入る下限は 1104 + 64 = 1168px（計算）。境目 1172 の手前
      [1110, 1],  // 伝票No が常に出るようになり、画像列まで入るのは 1104px から（2026-10-10 実測）
      [1015, 1],  // 段階 1 の列がちょうど収まる幅（実測の合計）
      [680, 1],
    ])('使える幅 %i px は段階 %i', (w, tier) => {
      expect(viewportTier(w)).toBe(tier);
    });
  });

  it('いちばん狭いときでも段階 1 の列は全部出る', () => {
    const ids = visibleColumnIds(defs, 1);
    expect([...ids].sort()).toEqual(
      ['actions', 'customerName', 'plateNo', 'slipNo', 'slipType', 'status', 'totalAmount', 'transactionDate'].sort(),
    );
    expect(ids.has('photos')).toBe(false);
  });

  it('🔴 取引区分はどの幅でも出す — 毎日「買いか売りか」を見分ける列', () => {
    for (const tier of [1, 2, 3] as const) {
      expect(visibleColumnIds(defs, tier).has('slipType')).toBe(true);
    }
  });

  it('段階 2 で「画像」が出る — これが見えなかったのが今回の発端', () => {
    expect(visibleColumnIds(defs, 2).has('photos')).toBe(true);
    expect(visibleColumnIds(defs, 2).has('operatorName')).toBe(false);
  });

  it('1920 の幅では入力者まで出る', () => {
    expect(visibleColumnIds(defs, 3).has('operatorName')).toBe(true);
  });

  it('🔴 伝票No はどの幅でも出る（2026-10-10 大王「交易履历页面怎么没有订单番号啊」— 段階 3 でしか出していなかった）', () => {
    for (const tier of [1, 2, 3] as const) {
      expect(visibleColumnIds(defs, tier).has('slipNo')).toBe(true);
    }
    // 閉じる設定が残っていても出す
    expect(visibleColumnIds(defs, 1, { show: [], hide: ['slipNo'] }).has('slipNo')).toBe(true);
  });

  it('顧客区分は段階 4 なので、どの幅でも既定では出ない（顧客セルに畳んだため）', () => {
    for (const tier of [1, 2, 3] as const) {
      expect(visibleColumnIds(defs, tier).has('customerCategory')).toBe(false);
    }
  });

  it('手で開けば、幅が足りなくても出す（税務の突き合わせで要る日がある）', () => {
    expect(visibleColumnIds(defs, 1, { show: ['customerCategory', 'photos'], hide: [] }).has('customerCategory')).toBe(true);
    expect(visibleColumnIds(defs, 1, { show: ['photos'], hide: [] }).has('photos')).toBe(true);
  });

  it('手で閉じれば、幅が足りていても出さない', () => {
    expect(visibleColumnIds(defs, 3, { show: [], hide: ['operatorName'] }).has('operatorName')).toBe(false);
  });

  it('🔴 伝票No・顧客・操作は閉じさせない — 閉じたらどの取引か分からず、行から何もできなくなる', () => {
    const ids = visibleColumnIds(defs, 1, { show: [], hide: ['customerName', 'actions', 'slipNo'] });
    expect(ids.has('customerName')).toBe(true);
    expect(ids.has('actions')).toBe(true);
    expect(ids.has('slipNo')).toBe(true);
  });

  it('段階 1 の列も人が閉じられる（2026-10-10 大王「可自定义显示列」）', () => {
    const ids = visibleColumnIds(defs, 3, { show: [], hide: ['totalAmount', 'plateNo', 'slipType'] });
    expect(ids.has('totalAmount')).toBe(false);
    expect(ids.has('plateNo')).toBe(false);
    expect(ids.has('slipType')).toBe(false);
    expect(ids.has('transactionDate')).toBe(true);   // 閉じていない列はそのまま
  });

  it('「列」の窓に出す候補は、貼り付けた列（伝票No・顧客・操作）以外の全部', () => {
    expect(togglableColumns(defs).map((d) => d.id)).toEqual(
      ['plateNo', 'transactionDate', 'totalAmount', 'status', 'slipType', 'photos', 'operatorName', 'customerCategory'],
    );
  });

  it('知らない id は無視する（消えた列の設定が残っていても壊れない）', () => {
    expect(visibleColumnIds(defs, 1, { show: ['customerSeq'], hide: ['nope'] }).has('customerSeq')).toBe(false);
  });

  describe('保存値の読み', () => {
    it('壊れた値は指定なしに倒す', () => {
      expect(parseColumnPrefs(null)).toEqual(EMPTY_COLUMN_PREFS);
      expect(parseColumnPrefs('{}')).toEqual(EMPTY_COLUMN_PREFS);
      expect(parseColumnPrefs({ show: 'x', hide: [1, 'ok'] })).toEqual({ show: [], hide: ['ok'] });
    });
  });

  describe('並び順は真ん中の列にだけ効く', () => {
    it('端に貼り付けた列は並べ替えの対象から外れる', () => {
      const { left, middle, right } = splitPinnedOrder(null, defs);
      expect(left).toEqual(['slipNo', 'customerName']);
      expect(right).toEqual(['actions']);
      expect(middle).not.toContain('customerName');
      expect(middle).not.toContain('actions');
    });

    it('🔴 古い th-column-order をそのまま持ち込んでも並びが壊れない', () => {
      // 旧保存値には customerName / actions / いまは無い customerSeq が混ざっている
      const saved = ['status', 'customerSeq', 'customerName', 'slipNo', 'totalAmount', 'actions', 'plateNo'];
      const { middle } = splitPinnedOrder(saved, defs);
      expect(middle).not.toContain('customerSeq');   // 消えた列は捨てる
      expect(middle).not.toContain('customerName');  // 端へ移った列も捨てる
      expect(middle).not.toContain('slipNo');        // 2026-10-10 に左端へ移った伝票No も同じ
      expect(middle.indexOf('status')).toBeLessThan(middle.indexOf('totalAmount'));
      expect(middle.indexOf('totalAmount')).toBeLessThan(middle.indexOf('plateNo'));
      // 新しい列（保存値に無いもの）も落ちない
      expect(middle).toContain('photos');
      expect(middle).toContain('slipType');
    });
  });

  describe('左に貼り付けた列の位置', () => {
    it('伝票No は選択列のすぐ右、顧客は伝票No の右（固定幅ぶん）', () => {
      const offsets = pinnedLeftOffsets(defs);
      expect(offsets.get('slipNo')).toBe(SELECT_COLUMN_PX);
      expect(offsets.get('customerName')).toBe(SELECT_COLUMN_PX + 76);
      expect(offsets.has('plateNo')).toBe(false);
    });

    it('🔴 右隣がある貼り付け列に固定幅が無ければ投げる（横スクロールで 2 本が重なるのを書けなくする）', () => {
      const broken: HistoryColumnDef[] = defs.map((d) => (d.id === 'slipNo' ? { ...d, fixedWidthPx: undefined } : d));
      expect(() => pinnedLeftOffsets(broken)).toThrow(/slipNo/);
    });
  });

  describe('「列」の窓の ↑↓', () => {
    const order = ['plateNo', 'transactionDate', 'totalAmount'];
    it('1 つ前／後ろへ動かす', () => {
      expect(moveColumn(order, 'totalAmount', -1)).toEqual(['plateNo', 'totalAmount', 'transactionDate']);
      expect(moveColumn(order, 'plateNo', 1)).toEqual(['transactionDate', 'plateNo', 'totalAmount']);
    });
    it('端や知らない id では同じ配列を返す（保存しない目印）', () => {
      expect(moveColumn(order, 'plateNo', -1)).toBe(order);
      expect(moveColumn(order, 'totalAmount', 1)).toBe(order);
      expect(moveColumn(order, 'nope', 1)).toBe(order);
    });
  });

  describe('🔴 実物の列定義（HISTORY_COLUMNS）— ページはこれを読むだけ', () => {
    it('伝票No がいちばん左の貼り付け列、その右が証明書、その右が顧客（大王 2026-10-10「应该是把番号放在最左边」・草稿 v8 の並び）', () => {
      const left = HISTORY_COLUMNS.filter((c) => c.pinned === 'left').map((c) => c.id);
      expect(left).toEqual(['slipNo', 'idDocument', 'customerName']);
    });

    it('🔴 証明書列はどの幅でも、閉じる設定が残っていても出る（大王 2026-10-10「这要命啊」）', () => {
      for (const tier of [1, 2, 3] as const) {
        expect(visibleColumnIds(HISTORY_COLUMNS, tier, { show: [], hide: ['idDocument'] }).has('idDocument')).toBe(true);
      }
      const def = HISTORY_COLUMNS.find((c) => c.id === 'idDocument');
      expect(def?.fixedWidthPx).toBe(ID_DOCUMENT_COLUMN_PX);
      expect(def?.labelKey).toBe('history.header.idDocument');
    });

    it('伝票No はどの幅でも、閉じる設定が残っていても出る', () => {
      for (const tier of [1, 2, 3] as const) {
        expect(visibleColumnIds(HISTORY_COLUMNS, tier, { show: [], hide: ['slipNo'] }).has('slipNo')).toBe(true);
      }
    });

    it('貼り付け列の位置が計算でき、証明書は伝票No の固定幅ぶん右、顧客はさらに証明書の固定幅ぶん右', () => {
      const offsets = pinnedLeftOffsets(HISTORY_COLUMNS);
      expect(offsets.get('slipNo')).toBe(SELECT_COLUMN_PX);
      expect(offsets.get('idDocument')).toBe(SELECT_COLUMN_PX + SLIP_NO_COLUMN_PX);
      expect(offsets.get('customerName')).toBe(SELECT_COLUMN_PX + SLIP_NO_COLUMN_PX + ID_DOCUMENT_COLUMN_PX);
    });

    it('🔴 1280 の画面（器 1174）は段階 2 のまま —— 証明書列を足しても画像列を畳まない', () => {
      // 下限 = 2026-10-10 実測 1104px ＋ 証件 64px。境目はその上、器 1174 以下
      expect(TIER_2_MIN_WIDTH).toBeGreaterThanOrEqual(1104 + ID_DOCUMENT_COLUMN_PX);
      expect(TIER_2_MIN_WIDTH).toBeLessThanOrEqual(1174);
    });

    it('「列」の窓には伝票No・証明書・顧客・操作が出ず、残りは全部出る', () => {
      const ids = togglableColumns(HISTORY_COLUMNS).map((c) => c.id);
      expect(ids).not.toContain('slipNo');
      expect(ids).not.toContain('idDocument');
      expect(ids).not.toContain('customerName');
      expect(ids).not.toContain('actions');
      expect(ids).toEqual(expect.arrayContaining(['plateNo', 'transactionDate', 'totalAmount', 'status', 'slipType', 'photos', 'operatorName']));
    });
  });
});
