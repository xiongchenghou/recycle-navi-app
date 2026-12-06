package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 署名後に直したかの判定（A 審査 ② ④・2026-10-14）。DB を使わない純粋な比較だけ */
@DisplayName("署名後の申告: 内容が同じか・認人に効く変更か")
class CounterSignatureRevisionTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @Test
    @DisplayName("時刻の印（とばした時刻・...At）とサーバの印だけが違うなら同じ内容")
    void timeStampsAndServerMarksAreNotContent() throws Exception {
        var signed = JSON.readTree("{\"name\":\"合成 太郎\",\"phone\":\"\",\"skipped\":{\"phone\":\"2026-10-14T23:20:00\"},\"skipReleasedBy\":\"A\"}");
        var again = JSON.readTree("{\"name\":\"合成 太郎\",\"phone\":\"\",\"skipped\":{\"phone\":\"2026-10-14T23:25:00\"},\"confirmedAt\":\"x\",\"contactPending\":[\"phone\"]}");
        assertThat(CounterSignatureRevision.sameContent(signed, again)).isTrue();
    }

    @Test
    @DisplayName("電話・住所・入れ子の担当者が 1 文字でも違えば別の内容")
    void anyFieldChangeIsDifferentContent() throws Exception {
        var signed = JSON.readTree("{\"name\":\"合成 太郎\",\"phone\":\"000-0000-0011\",\"corporate\":{\"contact\":{\"phone\":\"1\"}}}");
        assertThat(CounterSignatureRevision.sameContent(signed,
                JSON.readTree("{\"name\":\"合成 太郎\",\"phone\":\"000-0000-0012\",\"corporate\":{\"contact\":{\"phone\":\"1\"}}}"))).isFalse();
        assertThat(CounterSignatureRevision.sameContent(signed,
                JSON.readTree("{\"name\":\"合成 太郎\",\"phone\":\"000-0000-0011\",\"corporate\":{\"contact\":{\"phone\":\"2\"}}}"))).isFalse();
    }

    @Test
    @DisplayName("認人に効くのは氏名・生年月日だけ。空白・異体字の違いは同じ人")
    void identityChangesOnlyOnNameOrBirthDate() throws Exception {
        var signed = JSON.readTree("{\"name\":\"渡辺 太郎\",\"phone\":\"1\",\"birthDate\":\"1990-01-02\"}");
        assertThat(CounterSignatureRevision.identityChanged(signed, JSON.readTree("{\"name\":\"渡邉　太郎\",\"phone\":\"2\",\"birthDate\":\"1990-01-02\"}"))).isFalse();
        assertThat(CounterSignatureRevision.identityChanged(signed, JSON.readTree("{\"name\":\"渡辺 次郎\",\"phone\":\"1\",\"birthDate\":\"1990-01-02\"}"))).isTrue();
        assertThat(CounterSignatureRevision.identityChanged(signed, JSON.readTree("{\"name\":\"渡辺 太郎\",\"phone\":\"1\",\"birthDate\":\"1990-01-03\"}"))).isTrue();
        // 法人の担当者は contact の下
        var corporate = JSON.readTree("{\"contact\":{\"name\":\"合成 花子\",\"birthDate\":\"1980-05-05\"}}");
        assertThat(CounterSignatureRevision.identityChanged(corporate, JSON.readTree("{\"contact\":{\"name\":\"合成 花子\",\"birthDate\":\"1980-05-06\"}}"))).isTrue();
    }
}
