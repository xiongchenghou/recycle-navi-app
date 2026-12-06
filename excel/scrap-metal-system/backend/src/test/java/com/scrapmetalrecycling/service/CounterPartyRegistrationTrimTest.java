package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 確定の「同じ内容か」は平板（JS の trim）と同じ空白で比べる（#855 A P3）。
 * Java の {@code trim()} は全角空白「　」を落とさないので、平板が「署名はそのまま」と言った確定を、後端は別人として署名を無効にしていた。
 */
@DisplayName("確定の空白は平板と同じ口径（全角空白も落とす）")
class CounterPartyRegistrationTrimTest {

    private static final ObjectMapper JSON = new ObjectMapper();

    private static ObjectNode declared(String name, String address, String phone) {
        ObjectNode d = JSON.createObjectNode();
        d.put("name", name);
        d.put("address", address);
        d.put("phone", phone);
        return d;
    }

    @Test
    @DisplayName("🔴 末尾・先頭の全角空白だけが違う申告は同じ本人になる（＝署名を無効にしない）")
    void fullWidthEdgeSpacesDoNotChangeThePerson() {
        var plain = CounterPartyRegistrationService.confirmedPerson(declared("合成 太郎", "合成県合成市1-2", "000-0000-0000"), "INDIVIDUAL");
        var padded = CounterPartyRegistrationService.confirmedPerson(declared("　合成 太郎　", "合成県合成市1-2　", "　000-0000-0000"), "INDIVIDUAL");
        assertThat(padded).isEqualTo(plain);
        assertThat(padded.path("name").asText()).isEqualTo("合成 太郎");   // 中の空白は残す
    }

    @Test
    @DisplayName("JS の trim と同じ集合（NBSP・BOM・全角）を落とし、それ以外は触らない")
    void matchesJavaScriptTrim() {
        assertThat(CounterPartyRegistrationService.trimLikeJs(" ﻿　 a　b \t\n")).isEqualTo("a　b");
        assertThat(CounterPartyRegistrationService.trimLikeJs(null)).isEmpty();
        assertThat(CounterPartyRegistrationService.trimLikeJs("​x")).isEqualTo("​x");   // ゼロ幅空白は JS も落とさない
    }

    @Test
    @DisplayName("全角空白だけの欄は空として扱う（揃っているか・とばした印の判定も平板と同じ）")
    void fullWidthOnlyFieldIsEmpty() {
        ObjectNode d = declared("合成 太郎", "合成県合成市1-2", "　");
        assertThat(CounterPartyRegistrationService.personComplete(d)).isFalse();
        d.putObject("skipped").put("phone", "2026-10-15T10:00:00");
        assertThat(CounterPartyRegistrationService.skipped(d, "phone")).isTrue();
        assertThat(CounterPartyRegistrationService.personComplete(d)).isTrue();
    }
}
