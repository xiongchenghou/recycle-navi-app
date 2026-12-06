package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CatalogSigner;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("CatalogPublisher: 空正文 HMAC の signed GET")
class CatalogPublisherSignedGetTest {
    private HttpServer server;

    @AfterEach
    void stop() {
        if (server != null) server.stop(0);
    }

    @Test
    @DisplayName("GET は本文 0 byte を署名し、既存の署名ヘッダと安全門を再利用する")
    void signsEmptyBodyGet() throws Exception {
        AtomicReference<String> method = new AtomicReference<>();
        AtomicReference<byte[]> body = new AtomicReference<>();
        AtomicReference<String> signature = new AtomicReference<>();
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/status", exchange -> {
            method.set(exchange.getRequestMethod());
            body.set(exchange.getRequestBody().readAllBytes());
            signature.set(exchange.getRequestHeaders().getFirst("X-Jinwa-Signature"));
            byte[] response = "{}".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        server.start();

        String secret = "test-only-secret-that-is-at-least-32-characters";
        CatalogPublisher publisher = new CatalogPublisher(true,
                "http://127.0.0.1:" + server.getAddress().getPort(), "key-1", secret,
                "127.0.0.1,localhost", 5);

        CatalogPublisher.PublisherResponse response = publisher.get("/status", "event-1", 1234L);

        assertThat(response.status()).isEqualTo(200);
        assertThat(method.get()).isEqualTo("GET");
        assertThat(body.get()).isEmpty();
        assertThat(signature.get()).isEqualTo(CatalogSigner.sign(
                secret, "event-1", 1234L, "key-1", new byte[0]));
    }
}
