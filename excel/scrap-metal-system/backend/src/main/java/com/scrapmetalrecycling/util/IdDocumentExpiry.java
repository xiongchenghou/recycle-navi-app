package com.scrapmetalrecycling.util;

import java.time.LocalDate;

/**
 * 証件の有効期限を三態で言う。台帳・PC 受付条・iPad の 3 か所が<b>この 1 つの値だけ</b>を読む。
 *
 * <h2>読めなかったときを EXPIRED にしない（裁定 21）</h2>
 * 期限が読み取れない写しは {@link State#UNKNOWN}。ここを EXPIRED に寄せると、
 * 繁忙日の操作員が反射的に「証件なし」を押し、<b>有効なカードを前にして虚偽の記録を書く</b>。
 * UNKNOWN は PC 側で橙字 + 日付の手入力欄を出すための値であって、失格の宣告ではない。
 *
 * <h2>期限当日は有効</h2>
 * {@code today.isAfter(expiresOn)} が真のときだけ EXPIRED。当日は VALID。
 *
 * <h2>🔴 今日をどこから取るか</h2>
 * 呼ぶ側が <b>{@code LocalDate.now(JstBusinessDate.ZONE)}</b> を渡すこと。
 * SQL の {@code CURRENT_DATE} は使わない —— 本番 RDS は UTC なので
 * JST の 00:00〜09:00 に<b>1 日古い日付</b>で判定してしまう
 * （この repo で実際に踏んでいる形。{@code db-default-timestamp-server-tz-trap}）。
 * 引数で受け取るのは、その間違いを型で防ぐためと、境界日を試験できるようにするため。
 */
public final class IdDocumentExpiry {

    public enum State {
        /** 期限内（当日を含む） */
        VALID,
        /** 期限が過ぎている */
        EXPIRED,
        /** 写しは在るが期限が読めていない。<b>失格ではない</b> */
        UNKNOWN,
        /** 写しそのものが無い */
        NONE
    }

    private IdDocumentExpiry() {}

    /**
     * @param expiresOn  写しから読めた有効期限。読めていなければ null
     * @param hasDocument 写し（画像）が在るか
     * @param todayJst   JST の今日。{@code LocalDate.now(JstBusinessDate.ZONE)}
     */
    public static State state(LocalDate expiresOn, boolean hasDocument, LocalDate todayJst) {
        if (!hasDocument) {
            return State.NONE;
        }
        if (expiresOn == null) {
            return State.UNKNOWN;
        }
        if (todayJst == null) {
            // 呼び出し側の事故。推測で VALID を返すと「期限切れを見逃した」ことになるので
            // 判定しなかったことを言う。
            return State.UNKNOWN;
        }
        return todayJst.isAfter(expiresOn) ? State.EXPIRED : State.VALID;
    }

    /**
     * 期限が生年月日以前か（ISO の日付どうし）。あり得ない日付なので、期限ではなく隣の生年月日を読んでいる。
     * <b>読めなかったのと同じ（UNKNOWN）に扱う</b> —— 有効な証件を「期限切れ」と記録しない。
     */
    public static boolean notAfterBirth(String expiresOn, String birthDate) {
        String iso = "\\d{4}-\\d{2}-\\d{2}";
        return expiresOn != null && birthDate != null && expiresOn.matches(iso) && birthDate.matches(iso)
                && expiresOn.compareTo(birthDate) <= 0;
    }

    /**
     * 銅を含む取引で本人確認が成立しないのはこの状態だけ（裁定 21 / 解釈運用基準 第7の3）。
     * <b>UNKNOWN では止めない</b> —— 読めていないだけで、期限切れと決まったわけではない。
     */
    public static boolean blocksCopperPurchase(State state) {
        return state == State.EXPIRED;
    }
}
