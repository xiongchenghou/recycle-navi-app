package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.ZoneId;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("ログインの記録の純関数: IP を伏せる・Slack の文・今日の 4:00（V222〔仮番〕）")
class OperatorLoginEventPureTest {

    @Test
    @DisplayName("IP は真ん中を伏せる（v4 は最初と最後だけ・v6 は頭と尻だけ・読めなければ xx）")
    void maskIp() {
        assertThat(OperatorLoginEventService.maskIp("192.168.10.25")).isEqualTo("192.xx.xx.25");
        assertThat(OperatorLoginEventService.maskIp("2001:db8:85a3::8a2e:370:7334")).isEqualTo("2001:…:7334");
        assertThat(OperatorLoginEventService.maskIp("unknown")).isEqualTo("xx");
        assertThat(OperatorLoginEventService.maskIp(null)).isNull();
        assertThat(OperatorLoginEventService.maskIp("")).isNull();
    }

    @Test
    @DisplayName("初めての端末の Slack: 名前（役割）・JST の時刻・端末・出口。IP は書かない")
    void newDeviceMessage() {
        String m = OperatorLoginEventService.newDeviceMessage("合成 一郎", "操作員",
                OffsetDateTime.of(2026, 11, 21, 1, 5, 0, 0, ZoneOffset.UTC), "Chrome・Windows",
                "https://example.test/settings/operators");
        assertThat(m).startsWith("初めての端末でログインしました\n合成 一郎（操作員）\n");
        assertThat(m).contains("10:05");  // UTC 01:05 = JST 10:05
        assertThat(m).contains("Chrome・Windows").contains("すべての端末をログアウト")
                .endsWith("操作員管理を開く: https://example.test/settings/operators");
        assertThat(OperatorLoginEventService.newDeviceMessage(null, "管理者",
                OffsetDateTime.now(), null, "x")).contains("（名前なし）（管理者）").contains("ブラウザ不明");
    }

    @Test
    @DisplayName("役割の呼び名")
    void roleLabel() {
        assertThat(OperatorLoginEventService.roleLabel("ADMIN")).isEqualTo("管理者");
        assertThat(OperatorLoginEventService.roleLabel("OPERATOR")).isEqualTo("操作員");
        assertThat(OperatorLoginEventService.roleLabel("FIELD_OPERATOR")).isEqualTo("旧・外場");
    }

    @Test
    @DisplayName("「今日」は 4:00 から（トークンが一斉に切れる時刻）・4:00 前は昨日の 4:00")
    void todayCutoff() {
        ZoneId jst = ZoneId.of("Asia/Tokyo");
        assertThat(OperatorRecordsQueryService.todayCutoff(ZonedDateTime.of(2026, 11, 21, 10, 0, 0, 0, jst)))
                .isEqualTo(OffsetDateTime.of(2026, 11, 21, 4, 0, 0, 0, ZoneOffset.ofHours(9)));
        assertThat(OperatorRecordsQueryService.todayCutoff(ZonedDateTime.of(2026, 11, 21, 3, 59, 0, 0, jst)))
                .isEqualTo(OffsetDateTime.of(2026, 11, 20, 4, 0, 0, 0, ZoneOffset.ofHours(9)));
        assertThat(OperatorRecordsQueryService.todayCutoff(ZonedDateTime.of(2026, 11, 21, 4, 0, 0, 0, jst)))
                .isEqualTo(OffsetDateTime.of(2026, 11, 21, 4, 0, 0, 0, ZoneOffset.ofHours(9)));
    }
}
