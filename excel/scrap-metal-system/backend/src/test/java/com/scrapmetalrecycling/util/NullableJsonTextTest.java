package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("凍結 JSON の文字列と NULL ありの値の比較（車号の無い受付・2026-10-10 P0）")
class NullableJsonTextTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @Test @DisplayName("🔴 put(key, null) で凍結した値は SQL の NULL・空文字と一致する（以前は \"null\" と比べて永久に不一致）")
    void frozenNullMatchesSqlNullAndBlank() {
        ObjectNode frozen = JSON.createObjectNode().put("plateNo", (String) null);
        assertThat(NullableJsonText.same(frozen.path("plateNo"), null)).isTrue();
        assertThat(NullableJsonText.same(frozen.path("plateNo"), "")).isTrue();
        assertThat(NullableJsonText.same(frozen.path("missing"), null)).isTrue();
        assertThat(NullableJsonText.textOrNull(frozen.path("plateNo"))).isNull();
    }

    @Test @DisplayName("在る値は完全一致だけ（無い⇔在る・違う番号は不一致・文字列 \"null\" は車号 null ではない）")
    void presentValuesMustMatchExactly() {
        ObjectNode frozen = JSON.createObjectNode().put("plateNo", "8888").put("blank", "");
        assertThat(NullableJsonText.same(frozen.path("plateNo"), "8888")).isTrue();
        assertThat(NullableJsonText.same(frozen.path("plateNo"), "8889")).isFalse();
        assertThat(NullableJsonText.same(frozen.path("plateNo"), null)).isFalse();
        assertThat(NullableJsonText.same(frozen.path("blank"), "8888")).isFalse();
        assertThat(NullableJsonText.same(JSON.createObjectNode().putNull("p").path("p"), "null")).isFalse();
    }
}
