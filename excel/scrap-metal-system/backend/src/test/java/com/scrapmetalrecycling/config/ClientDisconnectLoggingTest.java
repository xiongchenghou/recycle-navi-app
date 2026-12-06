package com.scrapmetalrecycling.config;

import org.apache.catalina.connector.ClientAbortException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;

import java.io.IOException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 客が先に接続を切った（証件画像の読み込み中に頁を離れた等）のはサーバーの不具合ではない。
 *
 * <p>2026-11-05 の本番実測: 10 日で ERROR 2117 件のうち 2115 件がこれで、堆栈が 19 万行、
 * アプリのログの約 85% を占めていた（nginx の 499 と数が合う）。本物の 500 が埋もれる。</p>
 *
 * <p>handler を直接呼ぶと「どの handler へ振られるか」を確かめられないので MockMvc を通す。</p>
 */
@DisplayName("客の切断は ERROR にしない")
@ExtendWith(OutputCaptureExtension.class)
class ClientDisconnectLoggingTest {

    @RestController
    static class Boom {
        @GetMapping("/not-usable")
        void notUsable() throws IOException {
            throw new AsyncRequestNotUsableException("ServletOutputStream failed to write: java.io.IOException: Broken pipe");
        }

        @GetMapping("/client-abort")
        void clientAbort() throws IOException {
            throw new ClientAbortException(new IOException("Broken pipe"));
        }

        @GetMapping("/real-io")
        void realIo() throws IOException {
            // 同じ IOException でも、外部接続の切断など本物の失敗は 500 のまま
            throw new IOException("Connection reset");
        }
    }

    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new Boom())
            .setControllerAdvice(new GlobalExceptionHandler()).build();

    @Test
    @DisplayName("応答の書き込み失敗（Broken pipe）は ERROR を出さず、本文も書かない")
    void notUsableIsQuiet(CapturedOutput output) throws Exception {
        mvc.perform(get("/not-usable")).andExpect(content().string(""));
        assertThat(output).doesNotContain("未処理例外").doesNotContain("ERROR");
    }

    @Test
    @DisplayName("ClientAbortException が直接来ても同じ")
    void clientAbortIsQuiet(CapturedOutput output) throws Exception {
        mvc.perform(get("/client-abort")).andExpect(content().string(""));
        assertThat(output).doesNotContain("未処理例外").doesNotContain("ERROR");
    }

    @Test
    @DisplayName("本物の IOException は今までどおり 500＋ERROR（文言で見分けて隠さない）")
    void realIoStillFails(CapturedOutput output) throws Exception {
        mvc.perform(get("/real-io")).andExpect(status().isInternalServerError());
        assertThat(output).contains("未処理例外");
    }
}
