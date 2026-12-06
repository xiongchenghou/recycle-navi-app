package com.scrapmetalrecycling.controller;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * poll の応答は <b>{@code job} キーを常に出す</b>（V74）。
 *
 * <p>{@code application.properties} は
 * {@code spring.jackson.default-property-inclusion=non_null} を設定している。
 * そのままだと {@code {"job": null}} が <b>{@code {}}</b> に化け、エージェント側からは
 * 「仕事が無い」と「応答の形が壊れた」が<b>見分けられなくなる</b>。
 * 常駐エージェントは 5 秒ごとにこれを叩くので、見分けられないことは静かな全損に直結する。</p>
 *
 * <p>ここは本番と同じ既定（NON_NULL）を明示的に組んだ ObjectMapper で確かめる ——
 * 既定のままの mapper で試すと「元々 null も出る」ので<b>何も検査していない</b>ことになる。</p>
 */
@DisplayName("scanner-agent poll: job キーは null でも消えない（V74）")
class ScannerAgentPollResponseTest {

    private static ObjectMapper productionLikeMapper() {
        return new ObjectMapper().setSerializationInclusion(JsonInclude.Include.NON_NULL);
    }

    @Test
    @DisplayName("仕事が無いときは {\"job\":null}（{} に化けない）")
    void nullJobKeepsTheKey() throws Exception {
        String json = productionLikeMapper()
                .writeValueAsString(new ScannerAgentController.PollResponse(null));
        assertThat(json).isEqualTo("{\"job\":null}");
    }

    @Test
    @DisplayName("その mapper が本当に NON_NULL で効いていること（恒真でない対照）")
    void theMapperReallyDropsNullsElsewhere() throws Exception {
        record Plain(String value) { }
        String json = productionLikeMapper().writeValueAsString(new Plain(null));
        assertThat(json).as("対照が {} にならないなら、上の検査は何も見ていない").isEqualTo("{}");
    }

    @Test
    @DisplayName("仕事が在るときは中身がそのまま出る")
    void jobIsSerializedWhenPresent() throws Exception {
        String json = productionLikeMapper().writeValueAsString(
                new ScannerAgentController.PollResponse(
                        new com.scrapmetalrecycling.service.CustomerIdScanJobService.ClaimedJob(
                                42L, 7L, "テスト商店", null, "FRONT", true,
                                com.scrapmetalrecycling.service.CustomerIdScanJobService
                                        .ScanJobMode.SCAN_AND_COPY)));
        assertThat(json)
                .contains("\"id\":42")
                .contains("\"customerId\":7")
                .contains("\"side\":\"FRONT\"")
                .contains("\"printCopy\":true");
    }

    /**
     * 🔴 <b>画像を上げてよいかは {@code mode} にしか書いていない（V76）。</b>
     *
     * <p>{@code printCopy} は「紙を出すか」しか言えないので、{@code COPY_ONLY}
     * （紙は出すが画像は残さない）は {@code printCopy:true} と<b>見分けがつかない</b>。
     * この鍵が応答から落ちると、代理は今までどおり画像を上げ、
     * <b>残さないと約束したものが旅をする</b>。</p>
     */
    @Test
    @DisplayName("mode が必ず載る（紙だけの便を printCopy だけでは見分けられない）")
    void theModeIsAlwaysOnTheWire() throws Exception {
        String json = productionLikeMapper().writeValueAsString(
                new ScannerAgentController.PollResponse(
                        new com.scrapmetalrecycling.service.CustomerIdScanJobService.ClaimedJob(
                                42L, 7L, "テスト商店", null, "FRONT", true,
                                com.scrapmetalrecycling.service.CustomerIdScanJobService
                                        .ScanJobMode.COPY_ONLY)));
        assertThat(json)
                .contains("\"mode\":\"COPY_ONLY\"")
                .as("古い代理のために printCopy も残す（消すと紙が出なくなる）")
                .contains("\"printCopy\":true");
    }
}
