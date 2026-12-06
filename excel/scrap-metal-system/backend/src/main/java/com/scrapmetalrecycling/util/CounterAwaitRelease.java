package com.scrapmetalrecycling.util;

import java.time.LocalDateTime;

/**
 * 客が明細を確認した後（受付は COMPLETED）、iPad を待機へ戻してよいか（Q-17・大王 2026-09-26
 * 「明细页面直到 pc 点击了记入出纳账就返回待机」・草稿 E を 0 経由で確定）。
 *
 * <p>🔴 以前は客が「確認」を押した瞬間に iPad が「ありがとうございました」→ 8 秒で待機へ戻り、
 * 操作員が印刷・支払い・記入をしている間、客は明細を見られなかった。いまは明細を出したまま待つ。</p>
 *
 * <ul>
 *   <li>合図: 買い＝「出納帳へ記入」（{@code ledger_confirmed_at}）、売り＝印刷（{@code printed_at}。売りは出納帳に入らない）、
 *       後日払いの買い＝印刷（出納帳へは払った日に入る・2026-09-27）</li>
 *   <li>兜底: 最後の動作（客の確認・操作員の「受け取る」・印刷）から、受付の無操作タイムアウト N 分（V121 と同じ値）</li>
 *   <li>次のお客様がこの iPad へ送られたら、待たずに譲る</li>
 * </ul>
 */
public final class CounterAwaitRelease {

    private CounterAwaitRelease() {}

    public enum Outcome { AWAITING, SETTLED, TIMED_OUT, NEXT_CUSTOMER }

    /**
     * @param slipType     結び付いた伝票の区分（未結び付けなら null）
     * @param slipStatus   同じく状態
     * @param printedAt    伝票の印刷時刻
     * @param ledgerConfirmedAt 出納帳へ記入した時刻（買い）
     * @param lastActionAt 受付側の最後の動作（客の確認・「受け取る」）。印刷は {@code printedAt} から足す
     * @param idleMinutes  受付の無操作タイムアウト（分）
     * @param nextCustomerWaiting この iPad に次の受付が来ているか
     */
    public record Input(String slipType, String slipStatus, LocalDateTime printedAt, LocalDateTime ledgerConfirmedAt,
                        LocalDateTime lastActionAt, int idleMinutes, boolean nextCustomerWaiting, String paymentMethod) {
        /** 支払方法を知らない呼び元（後日払いでない扱い） */
        public Input(String slipType, String slipStatus, LocalDateTime printedAt, LocalDateTime ledgerConfirmedAt,
                     LocalDateTime lastActionAt, int idleMinutes, boolean nextCustomerWaiting) {
            this(slipType, slipStatus, printedAt, ledgerConfirmedAt, lastActionAt, idleMinutes, nextCustomerWaiting, null);
        }
    }

    /**
     * 印刷が合図になるか: 売り（出納帳に入らない）と、後日払いの買い（出納帳へは何日か後、お客様が伝票を持って来た日に入る
     * —— 大王 2026-09-27。記入を待つと iPad が無操作タイムアウトまで明細の頁に残る）。
     * {@code CounterSessionService.settled} の SQL も同じ口径。
     */
    public static boolean releasedByPrinting(String slipType, String paymentMethod) {
        return "SALE".equals(slipType) || PayLaterRule.isPayLater(paymentMethod);
    }

    public static Outcome decide(Input in, LocalDateTime now) {
        if (in.nextCustomerWaiting()) return Outcome.NEXT_CUSTOMER;
        if ("VOID".equals(in.slipStatus())) return Outcome.SETTLED;
        if (releasedByPrinting(in.slipType(), in.paymentMethod()) ? in.printedAt() != null : in.ledgerConfirmedAt() != null) {
            return Outcome.SETTLED;
        }
        LocalDateTime last = latest(in.lastActionAt(), in.printedAt());
        if (last == null) return Outcome.TIMED_OUT;
        return now.isBefore(last.plusMinutes(in.idleMinutes())) ? Outcome.AWAITING : Outcome.TIMED_OUT;
    }

    private static LocalDateTime latest(LocalDateTime a, LocalDateTime b) {
        if (a == null) return b;
        if (b == null) return a;
        return a.isAfter(b) ? a : b;
    }
}
