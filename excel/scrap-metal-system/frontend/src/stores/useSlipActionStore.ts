import { create, type StateCreator } from 'zustand';
import { persist, type PersistOptions } from 'zustand/middleware';

export interface SlipActionFlags {
  doPrint: boolean;
  doEmail: boolean;
  doLine: boolean;
  doSlack: boolean;
  /** 買い: 出納帳へ記入 */
  doLedger: boolean;
  /** 売り: 売鉄記録へ記入（V48）。買いの doLedger と対で、同時には出ない */
  doSaleRecord: boolean;
}

interface SlipActionState extends SlipActionFlags {
  toggle: (key: keyof SlipActionFlags) => void;
  setAll: (flags: Partial<SlipActionFlags>) => void;
  reset: () => void;
}

const DEFAULTS: SlipActionFlags = {
  doPrint: true,
  // 伝票ごとのメールは既定で送らない（大王 2026-10-18 問答卡: メールは日報・週報・月報だけ、
  // 伝票ごとは Slack のカード）。チェックを入れればその 1 枚だけ今まで通り送れる。
  doEmail: false,
  doLine: true,
  doSlack: true,
  // 記入系は<b>既定 ON</b>（大王の裁定 2026-08-18）。何もしなければ今日までと同じ挙動で、
  // 切ったその 1 回だけ帳へ入らない。既定 OFF にすると「帳に載っていない伝票」が
  // 静かに溜まり、締めのたびに合わない額を探すことになる。
  doLedger: true,
  doSaleRecord: true,
};

export const createSlipActionSlice: StateCreator<SlipActionState> = (set) => ({
  ...DEFAULTS,
  toggle: (key) => set((s) => ({ [key]: !s[key] })),
  setAll: (flags) => set(flags),
  reset: () => set(DEFAULTS),
});

/** persist の設定。テストが同じ設定で再水和を確かめるので export する */
export const slipActionPersistOptions: PersistOptions<SlipActionState> = {
  name: 'slip-action-flags',
  // v1（10-18）: 端末に残った旧既定の doEmail=true を、次の実行を待たずに落とす
  version: 1,
  migrate: (persisted) => ({ ...(persisted as SlipActionState), doEmail: false }),
};

export const useSlipActionStore = create<SlipActionState>()(
  persist(createSlipActionSlice, slipActionPersistOptions)
);
