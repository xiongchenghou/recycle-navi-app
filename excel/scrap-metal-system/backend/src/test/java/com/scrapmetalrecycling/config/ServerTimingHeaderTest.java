package com.scrapmetalrecycling.config;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 無感監視 第 4 歩: サーバーの処理 ms を {@code X-Server-Ms} で返し、別オリジンの前端が読めること。
 * <ul>
 *   <li>JSON・byte[]（PDF の形）の両方に頭が付き、本文は 1 字も変わらない</li>
 *   <li>濾過器を通らなかった要求には付けない（嘘の 0 を返さない）</li>
 *   <li>CORS の exposedHeaders に載っている（載っていないとブラウザが頭を隠し、前端は読めない）</li>
 * </ul>
 */
class ServerTimingHeaderTest {

    @RestController
    static class Probe {
        @GetMapping("/probe/json")
        Map<String, Object> json() { return Map.of("ok", true); }

        @GetMapping("/probe/pdf")
        ResponseEntity<byte[]> pdf() {
            return ResponseEntity.ok().contentType(MediaType.APPLICATION_PDF).body(new byte[]{'%', 'P', 'D', 'F'});
        }

        @GetMapping("/probe/slow")
        Map<String, Object> slow() throws InterruptedException {
            Thread.sleep(30);
            return Map.of("ok", true);
        }
    }

    private static MockMvc mvc(boolean withFilter) {
        var b = MockMvcBuilders.standaloneSetup(new Probe()).setControllerAdvice(new ServerTimingAdvice());
        if (withFilter) b.addFilters(new ServerTimingFilter());
        return b.build();
    }

    private static long serverMs(MvcResult r) {
        String v = r.getResponse().getHeader(ServerTimingFilter.HEADER);
        assertThat(v).as("X-Server-Ms が付いている").isNotNull().matches("\\d+");
        return Long.parseLong(v);
    }

    @Test
    void jsonResponseCarriesServerMsAndBodyUnchanged() throws Exception {
        MvcResult r = mvc(true).perform(get("/probe/json")).andExpect(status().isOk())
                .andExpect(content().json("{\"ok\":true}")).andReturn();
        assertThat(serverMs(r)).isGreaterThanOrEqualTo(0);
    }

    @Test
    void binaryResponseCarriesServerMsAndBodyUnchanged() throws Exception {
        MvcResult r = mvc(true).perform(get("/probe/pdf")).andExpect(status().isOk()).andReturn();
        assertThat(r.getResponse().getContentAsByteArray()).containsExactly('%', 'P', 'D', 'F');
        assertThat(serverMs(r)).isGreaterThanOrEqualTo(0);
    }

    @Test
    void serverMsMeasuresTheHandlerTime() throws Exception {
        MvcResult r = mvc(true).perform(get("/probe/slow")).andReturn();
        assertThat(serverMs(r)).isGreaterThanOrEqualTo(25);
    }

    @Test
    void noFilterMeansNoHeaderRatherThanAFakeZero() throws Exception {
        MvcResult r = mvc(false).perform(get("/probe/json")).andExpect(status().isOk()).andReturn();
        assertThat(r.getResponse().getHeader(ServerTimingFilter.HEADER)).isNull();
    }

    static class ExposedRegistry extends CorsRegistry {
        Map<String, CorsConfiguration> configs() { return getCorsConfigurations(); }
    }

    @Test
    void corsExposesServerMsSoTheBrowserCanReadIt() {
        CorsConfig cfg = new CorsConfig(null, null);
        ReflectionTestUtils.setField(cfg, "corsOrigins", "http://localhost:*");
        ExposedRegistry reg = new ExposedRegistry();
        cfg.addCorsMappings(reg);
        CorsConfiguration c = reg.configs().get("/**");
        assertThat(c.getExposedHeaders()).contains("X-Server-Ms");
        // 既存の頭は 1 つも落とさない（印刷・本人確認が読んでいる）
        assertThat(c.getExposedHeaders()).contains("Authorization", "Content-Disposition", "X-Slip-Group-Ids",
                "X-PDF-Source", "X-PDF-Snapshot-Version", "X-Honnin-Count", "X-Honnin-Skipped");
    }

    @Test
    void headerNameMatchesTheFrontEnd() throws Exception {
        // 前端 api/requestId.ts の SERVER_MS_HEADER と同じ字（片方だけ改名すると黙って読めなくなる）
        Path path = Paths.get("../frontend/src/api/requestId.ts");
        if (!Files.exists(path)) path = Paths.get("backend").resolve("../frontend/src/api/requestId.ts");
        assertThat(Files.exists(path)).as("前端の requestId.ts が見つからない").isTrue();
        String src = Files.readString(path);
        assertThat(src).contains("SERVER_MS_HEADER = '" + ServerTimingFilter.HEADER + "'");
    }
}
