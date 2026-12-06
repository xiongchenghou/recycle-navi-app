/**
 * 操作員が PC で受付を取り消したとき、どの釦から取り消したかを cancel_reason に残す（/evolve v1 D1・大王 11-02 Q1）。
 * 店員に理由を選ばせない —— 押した釦そのものが来源。統計の「なぜやり直したか」はこの語で数える。
 * 🔴 後端 CounterUxEventRepository.restartStats の CASE が同じ語を完全一致で拾う。語を変えるなら両端同時に。
 */
export const COUNTER_CANCEL_SOURCE = {
  /** 受付条（帯）の「キャンセル」→ 確認の「キャンセル」 */
  strip: 'PC_CANCEL_STRIP',
  /** 開単の客区（三つ釦）の「取消」→ 浮層の確認 */
  zone: 'PC_CANCEL_ZONE',
} as const;

export type CounterCancelSource = (typeof COUNTER_CANCEL_SOURCE)[keyof typeof COUNTER_CANCEL_SOURCE];
