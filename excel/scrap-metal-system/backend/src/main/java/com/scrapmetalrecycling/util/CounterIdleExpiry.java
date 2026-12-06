package com.scrapmetalrecycling.util;

import java.time.LocalDateTime;

/**
 * 受付の無操作タイムアウト（純関数・V121）。
 *
 * <p>大王 2026-09-26 00:2x 問答卡（仓库根 CLAUDE.md 裁定表）: 「10分钟太久了，默认3分钟，后台可调节」
 * ＋「没人碰 3 分钟才过期」。<b>客の操作（証件を読ませる・申告を保存する・段を進める）のたびに</b>
 * 期限を「いま＋分」へ延ばす。<b>ポーリングでは延ばさない</b>（置きっぱなしの iPad が受付を生かし続けない）。</p>
 */
public final class CounterIdleExpiry {

    private CounterIdleExpiry() {
    }

    public static final int DEFAULT_MINUTES = 3;
    public static final int MIN_MINUTES = 1;
    public static final int MAX_MINUTES = 60;

    /** 設定値から実際に使う分。無い・範囲外なら既定（DB の CHECK があるので通常は来ない） */
    public static int minutes(Integer configured) {
        if (configured == null || configured < MIN_MINUTES || configured > MAX_MINUTES) return DEFAULT_MINUTES;
        return configured;
    }

    /**
     * 球が PC 側に在る間（客は署名を終え、操作員が称重して明細を送るのを待っている）の期限の上限。
     *
     * <p>🔴 大王の本意は「客が書くのが遅くても切らない・放っておいたら切る」（A の査読・0 の決定 2026-09-26: 方案 1）。
     * 称重が遅いのは客のせいではないので、この間は無操作と数えない。ただし置き去りの受付が永久に残らないよう
     * 上限は置く（12 時間 —— 営業日を跨がない長さ）。PC が明細を送った瞬間から {@link #next} で数え直す。</p>
     */
    public static final int AWAITING_PC_HOURS = 12;

    public static LocalDateTime awaitingPc(LocalDateTime now) {
        return now.plusHours(AWAITING_PC_HOURS);
    }

    /**
     * 明細（display_json の items）が<b>もう届いているか</b>。届いていれば DETAILS に入った時点で球は客にある。
     * 読めない JSON は「届いていない」（PC 側で待つ）へ倒す —— 客を急かして受付を捨てるより安全。
     */
    public static boolean displayHasItems(String displayJson) {
        if (displayJson == null || displayJson.isBlank()) return false;
        try {
            com.fasterxml.jackson.databind.JsonNode items =
                    new com.fasterxml.jackson.databind.ObjectMapper().readTree(displayJson).path("items");
            return items.isArray() && !items.isEmpty();
        } catch (Exception e) {
            return false;
        }
    }

    /** 操作のたびの新しい期限 */
    public static LocalDateTime next(LocalDateTime now, int minutes) {
        return now.plusMinutes(minutes);
    }

    /** 画面から保存する値。1〜60 以外は断る（400） */
    public static int validated(Integer requested) {
        if (requested == null || requested < MIN_MINUTES || requested > MAX_MINUTES) {
            throw new IllegalArgumentException(
                    "受付の無操作タイムアウトは " + MIN_MINUTES + "〜" + MAX_MINUTES + " 分で指定してください");
        }
        return requested;
    }
}
