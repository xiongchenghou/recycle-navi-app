package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;

import java.time.LocalDateTime;

/**
 * 特典の新版が出ている受付を、いつ閉じてよいか（純関数・{@code display_json.perkChoice} だけを読む）。
 *
 * <p>🔴 大王 2026-12-09「没选完不自动关」: 客が選ぶ（「今日は結構です」を含む）まで、印刷の 30 秒も「印刷成功」も iPad を閉じない。
 * 選んだ後は「印刷の締切」と「選んだ時＋30 秒」の遅い方 —— iPad 側の {@code perkNewAutoCloseDeadline} と同じ規則。
 * 旧版（{@code newMode=false}）・特典の出ない受付はここに当たらず、今までどおり閉じる。</p>
 *
 * <p>待つ間も {@code auto_close_at} は刻む（{@link #MAX_MINUTES} 分先）。刻んであれば次のお客様は今までどおりすぐ通り、
 * iPad が電波の外で何も言って来なくても後端がその時刻に閉じる（確認済みの受付は無操作の期限切れの対象外で、
 * ほかに当日中に閉じる掃除が無い）。普通は iPad が 2 分の無操作で先に閉じる。</p>
 */
public final class CounterPerkHold {

    private CounterPerkHold() {}

    /** 選ぶのを待つ上限（分） */
    public static final int MAX_MINUTES = 10;

    /** 客が最後に押した時刻の鍵（同じ物の押し直しでも進む。PC の札の時刻 {@code at} は動かさない） */
    public static final String CHOSEN_AT = "chosenAt";

    /** 新版の全面が出ていて、客はまだ選んでいない */
    public static boolean waiting(JsonNode perkChoice) {
        return isNew(perkChoice) && "NONE".equals(perkChoice.path("choice").asText());
    }

    /** 刷った・再表示した時に刻む締切。選ぶのを待っている間は上限まで延ばす */
    public static LocalDateTime deadline(JsonNode perkChoice, LocalDateTime now) {
        return waiting(perkChoice) ? now.plusMinutes(MAX_MINUTES) : CounterIpadAutoClose.deadline(now);
    }

    /** 「印刷成功」で今すぐ閉じてはいけないなら、閉じてよくなる時刻。閉じてよければ null（＝今までどおり） */
    public static LocalDateTime keepOpenUntil(JsonNode perkChoice, LocalDateTime now) {
        if (waiting(perkChoice)) return deadline(perkChoice, now);
        if (!isNew(perkChoice) || !perkChoice.hasNonNull(CHOSEN_AT)) return null;
        try {
            LocalDateTime until = CounterIpadAutoClose.deadline(LocalDateTime.parse(perkChoice.path(CHOSEN_AT).asText()));
            return until.isAfter(now) ? until : null;
        } catch (java.time.format.DateTimeParseException broken) {
            return null;
        }
    }

    private static boolean isNew(JsonNode perkChoice) {
        return perkChoice != null && perkChoice.path("newMode").asBoolean(false);
    }
}
