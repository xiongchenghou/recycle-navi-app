package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.SlipService;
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

import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「取り消し」は列を NULL に戻す操作であって、状態文字列を書き換えるだけの操作ではない。
 *
 * <p>MyBatis Plus の既定更新戦略（{@code FieldStrategy.NOT_NULL}）は null のフィールドを
 * UPDATE の SET 句から落とす。だから {@code setXxx(null); updateById(slip);} は<b>黙って
 * 何もしない</b> — 例外も出ず、影響行数も 1 なので、呼び出し側からは成功に見える。
 *
 * <p>この形は本番で 3 回踏んでいる（{@code ledger_confirmed_at} 42 件 / {@code sale_confirmed_at} /
 * {@code cancelled_at} 1 件）。単体テストでは Mapper がモックなので<b>原理的に見えない</b> —
 * 実 PostgreSQL に書いて読み直すことでしか反証できないので、ここは実 DB のテストで釘を打つ。
 *
 * <p>⚠️ 読み直しは列を SELECT 句に必ず並べること。並べないとキーごと存在せず、
 * 「NULL である」という断言が空転する。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production")
class SlipStateNullClearingPostgresIntegrationTest {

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

    @Autowired SlipService slipService;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger SEQ = new AtomicInteger(0);

    private long insertSlip(String status) {
        int slipNo = 740000 + SEQ.incrementAndGet();
        LocalDate day = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        return jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,"
                        + "payment_method,version) VALUES (?,?::date + time '11:00',"
                        + "'NULL消し試験顧客','NULL消し試験者',1,1000,0,'PURCHASE',?,'CASH',0) RETURNING id",
                Long.class, slipNo, day, status);
    }

    private Timestamp printedAt(long id) {
        return jdbc.queryForObject("SELECT printed_at FROM slips WHERE id=?", Timestamp.class, id);
    }

    private String status(long id) {
        return jdbc.queryForObject("SELECT status FROM slips WHERE id=?", String.class, id);
    }

    @Test
    @DisplayName("印刷取消は slips.printed_at を実際に NULL へ戻す（status だけ戻して時刻が残らない）")
    void cancelPrintClearsPrintedAtInTheDatabase() {
        long id = insertSlip("SAVED");

        slipService.markAsPrinted(id, null);
        // 陽性対照: この時点では確かに時刻が入っている（入っていなければ以下の断言は空転する）
        assertThat(printedAt(id)).as("印刷直後の printed_at").isNotNull();
        assertThat(status(id)).isEqualTo("PRINTED");

        slipService.cancelPrint(id);

        assertThat(status(id)).isEqualTo("SAVED");
        assertThat(printedAt(id))
                .as("印刷取消したのに printed_at が残っている（NOT_NULL 戦略が SET 句から落とした）")
                .isNull();
    }

    @Test
    @DisplayName("作廃復元は cancelled_at/cancelled_by/cancel_reason/previous_status を実際に NULL へ戻す")
    void restoreClearsCancellationColumnsInTheDatabase() {
        long id = insertSlip("PRINTED");
        jdbc.update("UPDATE slips SET printed_at = now() WHERE id=?", id);

        assertThat(slipService.batchVoid(List.of(id), "NULL消し試験の作廃", "NULL消し試験者")).isEqualTo(1);

        // 陽性対照: 作廃で4列が確かに埋まっている
        var voided = jdbc.queryForMap("SELECT status, previous_status, cancelled_at, cancelled_by, "
                + "cancel_reason FROM slips WHERE id=?", id);
        assertThat(voided.get("status")).isEqualTo("VOID");
        assertThat(voided.get("previous_status")).isEqualTo("PRINTED");
        assertThat(voided.get("cancelled_at")).as("作廃時の cancelled_at").isNotNull();
        assertThat(voided.get("cancelled_by")).isEqualTo("NULL消し試験者");
        assertThat(voided.get("cancel_reason")).isEqualTo("NULL消し試験の作廃");

        slipService.restore(id);

        var restored = jdbc.queryForMap("SELECT status, previous_status, cancelled_at, cancelled_by, "
                + "cancel_reason FROM slips WHERE id=?", id);
        assertThat(restored.get("status")).isEqualTo("PRINTED");
        assertThat(restored.get("previous_status"))
                .as("復元したのに previous_status が残っている").isNull();
        assertThat(restored.get("cancelled_at"))
                .as("復元したのに cancelled_at が残っている＝生きている伝票が作廃痕跡を抱える").isNull();
        assertThat(restored.get("cancelled_by"))
                .as("復元したのに cancelled_by が残っている").isNull();
        assertThat(restored.get("cancel_reason"))
                .as("復元したのに cancel_reason が残っている").isNull();
    }
}
