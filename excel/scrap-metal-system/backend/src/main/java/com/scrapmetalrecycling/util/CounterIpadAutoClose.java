package com.scrapmetalrecycling.util;

import java.time.Duration;
import java.time.LocalDateTime;

/**
 * 確認済みの明細を iPad から自動で閉じる・PC から「再表示」するかの判断（純関数）。
 *
 * <p>🔴 <b>大王 2026-11-10 問答卡</b>（裁定 253〔仮番〕・D 草稿 FrWUjRy5PBLEERgrViShpr）:
 * PC が印刷を<b>出した</b>時から 30 秒で iPad を歓迎画面へ戻す（印刷していなければ閉じない）。
 * 客がもう一度見たいときは PC の「再表示」で同じ明細を出し、それも 30 秒で閉じる。
 * PC が自分で「iPad を閉じる」を押した確認は再表示しない（大王「PC 这边也关掉的话，就没有必要再回显了」）。
 * 裁定 66／236 の「PC が閉じるまで自動で閉じない」を覆す。</p>
 */
public final class CounterIpadAutoClose {

    private CounterIpadAutoClose() {}

    /** 印刷を出してから閉じるまで（秒）。 */
    public static final int SECONDS = 30;

    /** 30 秒が過ぎて自動で閉じた */
    public static final String CLOSED_AUTO = "AUTO_PRINT";
    /** 操作員が「印刷成功」を押して閉じた（30 秒を待たない・2026-10-08 からの動き） */
    public static final String CLOSED_PRINTED = "PRINTED";

    /** 印刷を出した（再表示した）時刻から、閉じる時刻。 */
    public static LocalDateTime deadline(LocalDateTime now) {
        return now.plusSeconds(SECONDS);
    }

    /** 閉じる時刻が来たか。刻まれていなければ閉じない。 */
    public static boolean due(LocalDateTime autoCloseAt, LocalDateTime now) {
        return autoCloseAt != null && now != null && !now.isBefore(autoCloseAt);
    }

    /**
     * 閉じるまでの残り（ミリ秒）。画面の秒読みは端末の時計ではなくこの値から出す（時計のずれに強い）。
     * 刻まれていなければ null、過ぎていれば 0。
     */
    public static Long remainingMs(LocalDateTime autoCloseAt, LocalDateTime now) {
        if (autoCloseAt == null || now == null) return null;
        long ms = Duration.between(now, autoCloseAt).toMillis();
        return Math.max(0L, ms);
    }

    /** 印刷に伴って閉じた確認か（自動・印刷成功）。PC が手で閉じた・日終い・強制終了は含めない。 */
    public static boolean closedByPrinting(String closedReason) {
        return CLOSED_AUTO.equals(closedReason) || CLOSED_PRINTED.equals(closedReason);
    }

    /**
     * 「再表示」できるか。
     *
     * @param closedReason      最新の確認が閉じた理由（閉じていなければ null）
     * @param invalidated       その確認が古くなって捨てられたか
     * @param detailsUnchanged  いま PC が持っている明細が、客が確認した版と同じか（直した明細を「確認済み」として見せない）
     */
    public static boolean reshowable(String closedReason, boolean invalidated, boolean detailsUnchanged) {
        return closedByPrinting(closedReason) && !invalidated && detailsUnchanged;
    }
}
