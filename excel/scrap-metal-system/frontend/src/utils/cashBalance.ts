import type { DailyCashSummary } from '../types';
import { hasNoCarryBaseline } from './cashBalanceStrip';

/**
 * 「今、金庫にいくらあるはずか」の見せ方。
 *
 * 理論残高 = 前日繰越 + 入金 − 現金伝票支払 − 費用 − 買掛金現金支払
 *
 * この式は、**繰越と入金が記録されていて初めて意味を持つ**。
 * どちらも 0 の日は「支払った分だけマイナス」になり、画面で一番大きい数字が
 * 毎日ウソをつくことになる（本番 2026-06-07 の実データで ¥-5,566,809）。
 *
 * 現場が実際に困るのはそこで、金額そのものより先に
 * 「この数字は当てにならない、朝の入金を入れろ」と言わせたい。
 * 判定をここに閉じて、画面から算術と条件分岐を追い出す。
 */

export type BalanceState =
  /** 繰越も入金もあり、理論残高がそのまま意味を持つ */
  | 'ok'
  /** 元手が未記録。理論残高は出さず、入金を促す */
  | 'no-funding'
  /** 元手はあるが引かれ過ぎてマイナス。実際に足りていないか、記録漏れ */
  | 'negative'
  /** 期間表示。繰越を含まないので「残高」を名乗らせない */
  | 'range';

export interface BalanceView {
  state: BalanceState;
  /** カードの見出し */
  label: string;
  /** 金額を出すか。false なら message だけ出す */
  showAmount: boolean;
  amount: number;
  /** 金額の下（または代わり）に出す一言 */
  message: string | null;
  /** 'purple' = 平常 / 'amber' = 要対応 / 'red' = 異常 */
  tone: 'purple' | 'amber' | 'red';
}

/** 符号は ¥ の外に出す（¥-1,000 ではなく -¥1,000。金額として読める形に） */
const yen = (n: number) => {
  const v = Math.round(n);
  return `${v < 0 ? '-' : ''}¥${Math.abs(v).toLocaleString('ja-JP')}`;
};

/** 元手（前日繰越 + その日の入金）。これが 0 なら理論残高は意味を持たない */
export function fundingTotal(s: Pick<DailyCashSummary, 'openingBalance' | 'totalDeposits'>): number {
  return (s.openingBalance ?? 0) + (s.totalDeposits ?? 0);
}

export function buildBalanceView(summary: DailyCashSummary, isRangeMode: boolean): BalanceView {
  const amount = summary.expectedRemaining ?? 0;

  if (isRangeMode) {
    // P2-16: 期間集計に繰越は入らない。日次と同じ「残高」を名乗ると意味の違う数字が同じ顔で並ぶ
    return {
      state: 'range',
      label: '期間純増減',
      showAmount: true,
      amount,
      message: '繰越を含まない（期間内の 入金−支払−費用）',
      tone: amount >= 0 ? 'purple' : 'red',
    };
  }

  if (fundingTotal(summary) === 0) {
    // 繰越も入金も無い日は、この数字は残高ではなく「その日の出入りの差」でしかない。
    //
    // 数字を隠すのは間違い: 生産の daily_cash_counts は 0 行なので、隠す設計だと
    // 最初の点鈔をするまで毎日ずっと空欄になり、しかも本物の現金不足まで塗り潰す。
    // 直すべきは値ではなく**名前**。残高と呼ぶのをやめれば、−¥5,566,809 は
    // ウソではなく「今日は 5,566,809 円ぶん現金が出ていった」という正しい事実になる。
    // （期間表示で「期間純増減」と名乗り直しているのと同じ考え方）
    return {
      state: 'no-funding',
      label: '本日の現金の動き',
      showAmount: true,
      amount,
      message: '繰越・入金が未記録のため「残高」は出せません。点鈔すると翌日から残高になります',
      tone: 'amber',
    };
  }

  if (amount < 0) {
    // 元手はあるのにマイナス。現金が本当に足りないか、入金の記録漏れ
    return {
      state: 'negative',
      label: '残高',
      showAmount: true,
      amount,
      message: `元手 ${yen(fundingTotal(summary))} を超えて出ています。入金の記録漏れを確認してください`,
      tone: 'red',
    };
  }

  return {
    state: 'ok',
    label: '残高',
    showAmount: true,
    amount,
    message: null,
    tone: 'purple',
  };
}

/**
 * その日が締まっているか。点鈔は毎日必須（オーナー確認）なので、
 * 締まっていないことは画面上で常に見えていなければならない。
 */
export interface CloseState {
  closed: boolean;
  label: string;
  tone: 'emerald' | 'amber';
  /** 締め済みなら実測との差額 */
  difference: number | null;
}

export function buildCloseState(summary: DailyCashSummary | null): CloseState {
  const c = summary?.cashCount;
  if (!c) {
    return { closed: false, label: '未締め', tone: 'amber', difference: null };
  }
  // 繰越の基準が無い日（＝初回の点鈔）は、理論残高が「その日の出入りの差」でしかないので
  // 実測との差を「差額」と呼べない。本番の daily_cash_counts は0行なので最初の1日は必ずここ。
  // 差額を出すと数百万の偽アラームになる（帯は正しく「—」を出すのに、
  // ここが数字を出すと同じ画面で矛盾する）
  if (hasNoCarryBaseline(summary)) {
    return {
      closed: true,
      label: '締め済み（本日が繰越の基準）',
      tone: 'emerald',
      difference: null,
    };
  }
  const diff = (c.countedTotal ?? 0) - (c.expectedTotal ?? 0);
  return {
    closed: true,
    label: diff === 0 ? '締め済み（差額なし）' : `締め済み（差額 ${diff > 0 ? '+' : ''}${yen(diff)}）`,
    tone: 'emerald',
    difference: diff,
  };
}

/**
 * 夕の「差額（実数 − 理論）」欄に何を出すか。
 *
 * <p>画面を開いた直後は、まだ一枚も数えていないので実測は 0 である。
 * それをそのまま引き算すると 差額 = −理論残高 になり、数え始める前から
 * 「差額があります」と赤が出る。本番の理論残高は数百万〜千万円規模なので、
 * 毎日必ず巨大な赤が先に出ることになり、**本物の差額を見分けられなくなる**。
 * 「まだ数えていない」と「数えたら 0 だった」は別の状態として扱う。</p>
 *
 * 判定の優先順位（上から順に、より強い理由で差額を伏せる）:
 *   1. 期間表示   — 期間合計の理論と単日の金種は突き合わせられない
 *   2. 繰越の基準なし — 初回の点鈔。比べる相手がいない
 *   3. 未計数     — まだ数えていない
 *   4. 一致 / 不一致
 */
export type CountDiffState = 'range' | 'no-baseline' | 'not-counted' | 'match' | 'over' | 'short';

export interface CountDiffView {
  state: CountDiffState;
  /** 金額を出すか。false なら「—」と message だけ */
  showDifference: boolean;
  difference: number | null;
  /** 見出しの下に出す一言 */
  message: string | null;
  tone: 'neutral' | 'green' | 'amber' | 'red';
}

export function buildCountDiffView(args: {
  /** 期間表示中（単日でない） */
  isRangeMode: boolean;
  /** 繰越の基準が無い日（初回の点鈔） */
  hasNoBaseline: boolean;
  /** 金種グリッドの実測合計 */
  countedTotal: number;
  /** 理論残高 */
  expectedRemaining: number;
}): CountDiffView {
  if (args.isRangeMode) {
    return {
      state: 'range',
      showDifference: false,
      difference: null,
      message: '期間の合計と単日の金種は突き合わせられません。単日表示に戻すと差額が出ます。',
      tone: 'neutral',
    };
  }
  if (args.hasNoBaseline) {
    return {
      state: 'no-baseline',
      showDifference: false,
      difference: null,
      message: '本日が最初の点鈔です。この実測が明日からの繰越の基準になります。',
      tone: 'neutral',
    };
  }
  if (args.countedTotal === 0) {
    // ここが今まで抜けていた。数える前に −理論残高 を赤で出していた
    return {
      state: 'not-counted',
      showDifference: false,
      difference: null,
      message: '金種を入力すると、理論残高との差額が出ます。',
      tone: 'neutral',
    };
  }
  const difference = args.countedTotal - args.expectedRemaining;
  if (difference === 0) {
    return {
      state: 'match',
      showDifference: true,
      difference,
      message: '差額なし',
      tone: 'green',
    };
  }
  if (difference > 0) {
    // 多い方は「記録し忘れた補充」の可能性が高い（鞄から金種を足して、記録を忘れた分）。
    // 大王の運用では補充の記録忘れが実際に起きる — 差額の符号がそれを教えてくれるので、
    // 赤の同色で「差額があります」とだけ言うのをやめ、当日中に1クリックで拾えるようにする
    return {
      state: 'over',
      showDifference: true,
      difference,
      message: '記録し忘れた補充の可能性があります',
      tone: 'amber',
    };
  }
  return {
    state: 'short',
    showDifference: true,
    difference,
    message: '現金の不足、または記録漏れです。今日の伝票と出入りを確認してください',
    tone: 'red',
  };
}
