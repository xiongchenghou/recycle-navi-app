package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

class GoogleVisionHandwritingTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @Test void handwritingUsesJapaneseAndEnglishWhileDocumentHintsStayUnchanged() throws Exception {
        var hand = JSON.readTree(GoogleVisionIdDocumentOcrClient.handwritingRequestBody(new byte[]{1, 2})).path("requests").get(0);
        assertThat(hand.path("features").get(0).path("type").asText()).isEqualTo("DOCUMENT_TEXT_DETECTION");
        assertThat(hand.path("imageContext").path("languageHints").toString()).isEqualTo("[\"ja\",\"en\"]");
        var doc = JSON.readTree(GoogleVisionIdDocumentOcrClient.requestBody(new byte[]{1, 2})).path("requests").get(0);
        assertThat(doc.path("imageContext").path("languageHints").toString()).isEqualTo("[\"ja\"]");
    }

    @Test void parsedFullNameKeepsMixedScriptsWithoutDocumentFieldInference() {
        assertThat(GoogleVisionIdDocumentOcrClient.parseHandwrittenName("{\"responses\":[{\"fullTextAnnotation\":{\"text\":\"  山田\\nJOHN　スミス\\n\"}}]}"))
                .contains("山田 JOHN スミス");
        for (String invalid : new String[]{"bad json", "{}", "{\"responses\":[{\"error\":{\"code\":503}}]}",
                "{\"responses\":[{\"fullTextAnnotation\":{\"text\":\"  \\n\"}}]}",
                "{\"responses\":[{\"fullTextAnnotation\":{\"text\":\"" + "A".repeat(101) + "\"}}]}"}) {
            assertThat(GoogleVisionIdDocumentOcrClient.parseHandwrittenName(invalid)).isEmpty();
        }
    }

    @Test void sendsOnlyInkImageAndMakesOneCallOnFailure() throws Exception {
        var calls = new AtomicInteger(); var sent = new AtomicReference<String>();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/annotate", exchange -> {
            calls.incrementAndGet(); sent.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            exchange.sendResponseHeaders(503, -1); exchange.close();
        });
        server.start();
        try {
            var client = new GoogleVisionIdDocumentOcrClient("synthetic-test-key", "http://127.0.0.1:" + server.getAddress().getPort() + "/annotate", 2);
            assertThat(client.extractHandwrittenName(new byte[]{1, 2})).isEmpty();
            assertThat(calls.get()).isEqualTo(1);
            assertThat(JSON.readTree(sent.get()).path("requests").get(0).path("image").path("content").asText()).isEqualTo("AQI=");
            assertThat(sent.get()).doesNotContain("sessionId", "customer", "synthetic-test-key");
        } finally { server.stop(0); }
    }
}
