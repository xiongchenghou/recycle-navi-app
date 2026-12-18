package com.scrapmetalrecycling.service;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.scrapmetalrecycling.service.YardPlateReader.RawPlate;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 来場カメラのナンバー読み取り（Claude API）。<b>本物の API は呼ばない</b> —— 手元に偽の口を立て、
 * 何を送り・何を読み戻し・ログに何を書くかだけを確かめる。
 */
@DisplayName("AnthropicYardPlateReader: 送る物・読み戻し・拒否・失敗・ログ（本物の API は呼ばない）")
class AnthropicYardPlateReaderTest {

    /** 架空のナンバー。ログに出てはいけない文字の見本 */
    private static final String SERIAL = "98-76";
    private static final byte[] IMAGE = "架空の画像".getBytes(StandardCharsets.UTF_8);

    private HttpServer server;
    private final AtomicInteger calls = new AtomicInteger();
    private final AtomicReference<String> lastBody = new AtomicReference<>();
    private volatile int status = 200;
    private volatile String reply = "";
    private ListAppender<ILoggingEvent> logs;
    private Logger logger;

    @BeforeEach
    void setUp() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            calls.incrementAndGet();
            lastBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] out = reply.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, out.length);
            exchange.getResponseBody().write(out);
            exchange.close();
        });
        server.start();
        logger = (Logger) LoggerFactory.getLogger(AnthropicYardPlateReader.class);
        logs = new ListAppender<>();
        logs.start();
        logger.addAppender(logs);
    }

    @AfterEach
    void tearDown() {
        logger.detachAppender(logs);
        server.stop(0);
    }

    private AnthropicYardPlateReader reader(String apiKey) {
        return reader(apiKey, "claude-haiku-5-5");
    }

    private AnthropicYardPlateReader reader(String apiKey, String model) {
        return new AnthropicYardPlateReader(apiKey, model, Duration.ofSeconds(5),
                "http://127.0.0.1:" + server.getAddress().getPort());
    }

    private static String message(String stopReason, String text) {
        String quoted = text.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n");
        return """
                {"id":"msg_test","type":"message","role":"assistant","model":"claude-haiku-5-5",
                 "content":[{"type":"text","text":"%s"}],
                 "stop_reason":"%s","stop_sequence":null,
                 "usage":{"input_tokens":1200,"output_tokens":60}}
                """.formatted(quoted, stopReason);
    }

    private static final String CLEAR = """
            {"plateVisibility":"clear","region":"湘南","classNo":"330","kana":"す","serial":"%s",
             "notes":null,"boxLeft":0.10,"boxTop":0.50,"boxRight":0.20,"boxBottom":0.55}
            """.formatted(SERIAL);

    private List<String> logLines() {
        List<String> out = new CopyOnWriteArrayList<>();
        logs.list.forEach(e -> out.add(e.getFormattedMessage()));
        return out;
    }

    @Test
    @DisplayName("鍵が無ければ呼ばない・画像が空でも呼ばない")
    void noCallWithoutKeyOrImage() {
        assertThat(reader("").isConfigured()).isFalse();
        assertThat(reader(" ").read(IMAGE, "image/jpeg")).isEmpty();
        assertThat(reader("test-key").read(new byte[0], "image/jpeg")).isEmpty();
        assertThat(reader("test-key").read(null, "image/jpeg")).isEmpty();
        assertThat(calls).hasValue(0);
    }

    @Test
    @DisplayName("Sonnet 5.5 は disabled を拒むので between_tools で考えさせない・他のモデルは disabled のまま")
    void thinkingOffDependsOnModel() {
        reply = message("end_turn", CLEAR);

        assertThat(reader("test-key", "claude-sonnet-5-5").read(IMAGE, "image/jpeg")).isPresent();
        assertThat(lastBody.get()).contains("\"claude-sonnet-5-5\"")
                .containsPattern("\"thinking\"\\s*:\\s*\\{\\s*\"type\"\\s*:\\s*\"between_tools\"")
                .doesNotContain("\"disabled\"");

        assertThat(reader("test-key", "claude-haiku-5-5").read(IMAGE, "image/jpeg")).isPresent();
        assertThat(lastBody.get()).containsPattern("\"thinking\"\\s*:\\s*\\{\\s*\"type\"\\s*:\\s*\"disabled\"")
                .doesNotContain("between_tools");
        assertThat(AnthropicYardPlateReader.thinkingOffIsBetweenTools("claude-opus-5-5")).isFalse();
        assertThat(AnthropicYardPlateReader.thinkingOffIsBetweenTools(null)).isFalse();
    }

    @Test
    @DisplayName("V234: 渡されたモデルで読む（Sonnet なら考えさせ方も Sonnet 用）・空なら設定ファイルの既定")
    void explicitModelOverridesTheDefault() {
        reply = message("end_turn", CLEAR);
        AnthropicYardPlateReader haikuByDefault = reader("test-key", "claude-haiku-5-5");

        assertThat(haikuByDefault.read(IMAGE, "image/jpeg", "claude-sonnet-5-5")).isPresent();
        assertThat(lastBody.get()).contains("\"claude-sonnet-5-5\"").contains("between_tools")
                .doesNotContain("claude-haiku-5-5");
        assertThat(logLines()).anyMatch(l -> l.contains("model=claude-sonnet-5-5"));

        assertThat(haikuByDefault.read(IMAGE, "image/jpeg", " ")).isPresent();
        assertThat(lastBody.get()).contains("\"claude-haiku-5-5\"").doesNotContain("between_tools");
    }

    @Test
    @DisplayName("読めた応答を四要素と枠に読み戻す・送るのは画像と指示文だけ・モデル名はそのまま")
    void parsesStructuredAnswer() {
        reply = message("end_turn", CLEAR);

        Optional<RawPlate> plate = reader("test-key").read(IMAGE, "image/jpeg");

        assertThat(plate).isPresent();
        RawPlate p = plate.orElseThrow();
        assertThat(p.plateVisibility()).isEqualTo("clear");
        assertThat(p.region()).isEqualTo("湘南");
        assertThat(p.classNo()).isEqualTo("330");
        assertThat(p.kana()).isEqualTo("す");
        assertThat(p.serial()).isEqualTo(SERIAL);
        assertThat(p.boxLeft()).isEqualTo(0.10);
        assertThat(p.boxBottom()).isEqualTo(0.55);
        assertThat(calls).hasValue(1);

        String body = lastBody.get();
        assertThat(body).contains("\"claude-haiku-5-5\"")
                .contains(java.util.Base64.getEncoder().encodeToString(IMAGE))
                .contains("image/jpeg")
                .contains("推測して埋めないでください")
                // 字を写すだけなので考えさせない（考える分が 500 トークンの枠を食うと JSON が切れる）
                .containsPattern("\"thinking\"\\s*:\\s*\\{\\s*\"type\"\\s*:\\s*\"disabled\"");
        // 構造化出力の型に、人物の項目は 1 つも無い（V80 の約束）
        assertThat(body).contains("plateVisibility").contains("serial")
                .doesNotContainIgnoringCase("person").doesNotContainIgnoringCase("driver")
                .doesNotContainIgnoringCase("face");
    }

    @Test
    @DisplayName("ログにモデル名と欠けた欄の名前を書く・読めた字は書かない（大王 2026-12-04 画質かモデルかを比べる）")
    void logsModelAndMissingCellNamesOnly() {
        reply = message("end_turn", """
                {"plateVisibility":"partial","region":null,"classNo":"330","kana":"","serial":"%s",
                 "notes":null,"boxLeft":0.10,"boxTop":0.50,"boxRight":0.20,"boxBottom":0.55,"vehicleType":"truck"}
                """.formatted(SERIAL));

        assertThat(reader("test-key").read(IMAGE, "image/jpeg")).isPresent();

        String line = logLines().stream().filter(l -> l.startsWith("yard plate read elapsedMs=")).findFirst().orElseThrow();
        assertThat(line).contains("visibility=partial").contains("vehicle=truck").contains("model=claude-haiku-5-5")
                .contains("missing=region,kana")
                .doesNotContain(SERIAL).doesNotContain("330");
    }

    @Test
    @DisplayName("四要素が全部あれば missing=none")
    void missingCellsNoneWhenComplete() {
        assertThat(AnthropicYardPlateReader.missingCells(
                RawPlate.withoutBox("clear", "湘南", "330", "す", SERIAL, null))).isEqualTo("none");
        assertThat(AnthropicYardPlateReader.missingCells(
                RawPlate.withoutBox("none", null, " ", null, "", null))).isEqualTo("region,classNo,kana,serial");
    }

    @Test
    @DisplayName("PNG は PNG として送る")
    void pngMediaType() {
        reply = message("end_turn", CLEAR);
        reader("test-key").read(IMAGE, "image/png");
        assertThat(lastBody.get()).contains("image/png");
    }

    @Test
    @DisplayName("モデルが拒否したら空（読めなかった扱いにはしない）")
    void refusalIsEmpty() {
        reply = message("refusal", "{}");
        assertThat(reader("test-key").read(IMAGE, "image/jpeg")).isEmpty();
    }

    @Test
    @DisplayName("読めた時のログに、ナンバーの文字を 1 つも書かない（所要時間・トークン数・見え方だけ）")
    void successLogHasNoPlate() {
        reply = message("end_turn", CLEAR);
        reader("test-key").read(IMAGE, "image/jpeg");

        List<String> lines = logLines();
        assertThat(lines).anySatisfy(l -> assertThat(l).contains("inputTokens=1200").contains("visibility=clear"));
        assertThat(String.join("\n", lines)).doesNotContain(SERIAL).doesNotContain("湘南").doesNotContain("330");
    }

    @Test
    @DisplayName("応答が壊れていれば空・ログに応答の断片を残さない")
    void brokenAnswerIsEmptyAndNotLogged() {
        reply = message("end_turn", "読めた: " + SERIAL + " 湘南");

        assertThat(reader("test-key").read(IMAGE, "image/jpeg")).isEmpty();
        assertThat(String.join("\n", logLines())).doesNotContain(SERIAL).doesNotContain("湘南");
        assertThat(logLines()).anySatisfy(l -> assertThat(l).contains("yard plate read failed"));
    }

    @Test
    @DisplayName("相手が 500 を返しても投げずに空")
    void serverErrorIsEmpty() {
        status = 500;
        reply = "{\"type\":\"error\",\"error\":{\"type\":\"api_error\",\"message\":\"" + SERIAL + "\"}}";

        assertThat(reader("test-key").read(IMAGE, "image/jpeg")).isEmpty();
        assertThat(String.join("\n", logLines())).doesNotContain(SERIAL);
    }
}
