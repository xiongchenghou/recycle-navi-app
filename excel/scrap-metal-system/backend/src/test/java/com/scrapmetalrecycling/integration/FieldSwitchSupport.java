package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.service.AuthService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 外場の総開関 {@code app.field.enabled} の実 HTTP 試験に共通の道具（開・閉の 2 クラスが使う）。
 * 試験クラスごとにコンテナ・コンテキストが別になるので、状態は共有しない。
 */
abstract class FieldSwitchSupport {
    /** 外場の controller 8 つ。無効のときは bean ごと存在しない */
    static final List<Class<?>> FIELD_CONTROLLERS = List.of(
            com.scrapmetalrecycling.controller.FieldAgentController.class,
            com.scrapmetalrecycling.controller.FieldSharedWorkController.class,
            com.scrapmetalrecycling.controller.FieldOutcomeProxyController.class,
            com.scrapmetalrecycling.controller.FieldShiftController.class,
            com.scrapmetalrecycling.controller.StaffSharedWorkController.class,
            com.scrapmetalrecycling.controller.FieldPcTabController.class,
            com.scrapmetalrecycling.controller.FieldLaunchController.class,
            com.scrapmetalrecycling.controller.SharedWorkWaitController.class);

    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired AuthService auth;
    @Autowired ApplicationContext context;
    @LocalServerPort int port;
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    URI uri(String path) { return URI.create("http://127.0.0.1:" + port + "/api" + path); }

    /** 本物の職員ログイン（DB に操作員を作って /auth/login）。JWT の role は DB と一致 */
    String staffToken(String role) throws Exception {
        String code = "fs" + UUID.randomUUID().toString().replace("-", ""), password = UUID.randomUUID().toString();
        jdbc.queryForObject("INSERT INTO operators(name,login_code,password_hash,role,active,must_change_password) "
                + "VALUES ('合成操作員',?,?,?,true,false) RETURNING id", Long.class, code, auth.hashPassword(password), role);
        var r = http.send(HttpRequest.newBuilder(uri("/auth/login")).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.createObjectNode().put("loginCode", code)
                        .put("password", password).toString())).build(), HttpResponse.BodyHandlers.ofString());
        assertThat(r.statusCode()).isEqualTo(200);
        return json.readTree(r.body()).path("token").asText();
    }

    /** {@code bearer} / {@code fieldKey} は null なら付けない。本文があれば POST 的に JSON で送る */
    HttpResponse<String> send(String method, String path, String bearer, String fieldKey, String body) throws Exception {
        var b = HttpRequest.newBuilder(uri(path)).timeout(Duration.ofSeconds(30));
        if (bearer != null) b.header("Authorization", "Bearer " + bearer);
        if (fieldKey != null) b.header("X-Field-Key", fieldKey);
        if (body != null) b.header("Content-Type", "application/json");
        b.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
        return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    /** 形だけ正しい外場の鍵（照合は通らない） */
    static String syntheticFieldKey() { return "field1." + "A".repeat(43); }

    int fieldControllerBeans() {
        int n = 0;
        for (Class<?> c : FIELD_CONTROLLERS) n += context.getBeanNamesForType(c).length;
        return n;
    }
}
