package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「車牌詳細 一括クリア」が伝票の控え（plate_region / plate_class / plate_kana）へ
 * 本当に届くのかを、実 PostgreSQL に書いて読み直して確かめる。
 *
 * <p>ここが押さえているのは <b>前端が空文字を送らなければならない理由</b> そのもの。
 * MyBatis Plus の既定更新戦略（{@code FieldStrategy.NOT_NULL}）は null のフィールドを
 * UPDATE の SET 句から落とすので、項目ごと消えた JSON（＝後端では null）は
 * <b>黙って旧値を残す</b>。画面は消えたように見え、再読込で戻ってくる。
 *
 * <p>だから API の契約は 2 本立てで、どちらも守られていないと成立しない:
 * <ul>
 *   <li>空文字 = 「消せ」→ 列が本当に空になる</li>
 *   <li>null = 「知らない」→ 既存値を維持する（VBA・旧クライアント互換）</li>
 * </ul>
 *
 * <p>⚠️ 読み直しは列を SELECT 句に必ず並べること。並べないとキーごと存在せず、
 * 「空である」という断言が空転する。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production")
class SlipPlateDetailClearingPostgresIntegrationTest {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", POSTGRES::getUsername);
        r.add("spring.datasource.password", POSTGRES::getPassword);
        r.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired com.scrapmetalrecycling.service.SlipService slipService;
    @Autowired JdbcTemplate jdbc;

    private CreateSlipRequest.CreateSlipRequestBuilder base(String region, String cls, String kana) {
        return CreateSlipRequest.builder()
                .transactionDate(LocalDate.now(ZoneId.of("Asia/Tokyo")).toString())
                .customerName("車牌クリア試験顧客")
                .operatorName("車牌クリア試験者")
                .plateNo("3300")
                .region("")
                .plateRegion(region).plateClass(cls).plateKana(kana)
                .slipType("PURCHASE").paymentMethod("CASH")
                .items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                        .productName("鉄").grossWeight(new BigDecimal("100"))
                        .emptyWeight(BigDecimal.ZERO).dustRate(BigDecimal.ZERO)
                        .weightDeduction(BigDecimal.ZERO).unitPrice(new BigDecimal("30"))
                        .build()));
    }

    /** 列名を必ず SELECT 句へ並べる（並べないとキーが無く、断言が空転する）。 */
    private Map<String, Object> plateOf(long id) {
        return jdbc.queryForMap(
                "SELECT plate_region, plate_class, plate_kana FROM slips WHERE id=?", id);
    }

    @Test
    @DisplayName("空文字を送ると plate_region/plate_class/plate_kana は実際に空になる")
    void emptyStringsActuallyClearThePlateColumnsInTheDatabase() {
        SlipDTO created = slipService.create(base("横浜", "330", "あ").build());

        // 陽性対照: 消す前に3列が確かに埋まっている（埋まっていなければ以下の断言は空転する）
        Map<String, Object> before = plateOf(created.getId());
        assertThat(before.get("plate_region")).isEqualTo("横浜");
        assertThat(before.get("plate_class")).isEqualTo("330");
        assertThat(before.get("plate_kana")).isEqualTo("あ");

        slipService.update(created.getId(), base("", "", "").version(created.getVersion()).build());

        Map<String, Object> after = plateOf(created.getId());
        assertThat(after.get("plate_region"))
                .as("空文字で消したのに plate_region が残っている").isEqualTo("");
        assertThat(after.get("plate_class"))
                .as("空文字で消したのに plate_class が残っている").isEqualTo("");
        assertThat(after.get("plate_kana"))
                .as("空文字で消したのに plate_kana が残っている").isEqualTo("");
    }

    @Test
    @DisplayName("null は「知らない」であって「消せ」ではない — 既存値を維持する")
    void nullLeavesThePlateColumnsUntouched() {
        SlipDTO created = slipService.create(base("横浜", "330", "あ").build());

        slipService.update(created.getId(),
                base(null, null, null).version(created.getVersion()).build());

        Map<String, Object> after = plateOf(created.getId());
        assertThat(after.get("plate_region"))
                .as("null は無指定。既存値を維持する（前端が '' を送らねばならない理由）")
                .isEqualTo("横浜");
        assertThat(after.get("plate_class")).isEqualTo("330");
        assertThat(after.get("plate_kana")).isEqualTo("あ");
    }
}
