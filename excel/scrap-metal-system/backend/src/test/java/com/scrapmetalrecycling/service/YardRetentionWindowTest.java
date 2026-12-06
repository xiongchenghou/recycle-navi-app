package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 来車の写真を残す期限の並び（裁定 319）。注釈だけでは守れないので数字で固定する。 */
@DisplayName("来車の写真の期限: 読む途中の原図を先に潰さない")
class YardRetentionWindowTest {

    @Test
    @DisplayName("原図を縮略図へ替えるのは、読まずに閉じる時間切れより後")
    void originalsOutliveTheStaleWindow() {
        assertThat(YardVehicleReadService.KEEP_UNREAD_MINUTES)
                .as("短いと、まだ読める PENDING の原図を掃除が先に縮略図へ潰す（読みは SKIPPED になる）")
                .isGreaterThan(YardVehicleReadService.STALE_AFTER_MINUTES);
    }

    @Test
    @DisplayName("小図・縮略図は 7 日（裁定 319）")
    void thumbsAreKeptSevenDays() {
        assertThat(YardVehicleReadService.KEEP_PLATE_DAYS).isEqualTo(7);
    }
}
