package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.ExcelSyncService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 変更行の掃除（{@link ExcelSyncService#purgeChangesBefore}）を本番の 10 倍の量で測る（手元の容器だけ）。
 * CI では走らない: {@code mvn test -Dtest=ExcelSyncPurgeBenchTest -Dexcel.purge.bench=true}
 *
 * <p>量の見積もり: 伝票 50〜90 枚/日 × 変更 5〜10 回 + 顧客・商品 ≒ 1,500 行/日。
 * ここでは 1 日 15,000 行（10 倍）× 60 日 = 90 万行を置き、
 * ① 毎朝の掃除（30 日保持・1 日分を消す）と ② 掃除が 30 日止まっていた後の一括（30 日分＝45 万行）を測る。</p>
 */
@EnabledIfSystemProperty(named = "excel.purge.bench", matches = "true")
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
        "app.id-document.scan-jobs.sweep.enabled=false", "app.sync-health.vba-enabled=false",
        "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
        "app.backup.enabled=false", "app.receivable-reminder.enabled=false",
        "app.public-price.scheduler.enabled=false", "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false", "app.excel-sync.purge.enabled=false"
})
class ExcelSyncPurgeBenchTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.migrated("postgres:15-alpine");
    static final int PER_DAY = 15_000, DAYS = 60;

    @DynamicPropertySource static void database(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", PG::getJdbcUrl); r.add("spring.datasource.username", PG::getUsername);
        r.add("spring.datasource.password", PG::getPassword);
        r.add("app.auth.jwt-secret", () -> UUID.randomUUID() + UUID.randomUUID().toString());
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired ExcelSyncService excel;

    @Test void 本番の10倍の量で掃除の時間を測る() {
        LocalDateTime today = LocalDateTime.now().withHour(3).withMinute(40).withSecond(0).withNano(0);
        LocalDateTime start = today.minusDays(DAYS);
        jdbc.update("DELETE FROM sync_changes");
        long t0 = System.nanoTime();
        // 1 取引 5 行・時刻は 60 日に均して並べる（xid と changed_at が同じ向きに増える＝本物と同じ）
        jdbc.update("INSERT INTO sync_changes (entity, entity_id, slip_no, version, op, source, xid, changed_at) "
                + "SELECT 'SLIP', g, g, 1, 'UPDATE', 'WEB', (1 + g / 5)::text::xid8, "
                + "?::timestamp + (g * (86400.0 / ?)) * interval '1 second' "
                + "FROM generate_series(1, ?) g", start, PER_DAY, PER_DAY * DAYS);
        jdbc.execute("ANALYZE sync_changes");
        long loadMs = (System.nanoTime() - t0) / 1_000_000;
        int total = jdbc.queryForObject("SELECT count(*) FROM sync_changes", Integer.class);
        assertThat(total).isEqualTo(PER_DAY * DAYS);

        // ② 30 日止まっていた後の一括: 30 日より前（＝60〜30 日前）を消す
        long t1 = System.nanoTime();
        int bulk = excel.purgeChangesBefore(today.minusDays(30));
        long bulkMs = (System.nanoTime() - t1) / 1_000_000;

        // ① 次の朝の掃除: 1 日進めて 1 日分だけ消す
        long t2 = System.nanoTime();
        int daily = excel.purgeChangesBefore(today.minusDays(29));
        long dailyMs = (System.nanoTime() - t2) / 1_000_000;

        // 掃除の後でも 1 頁の読みが速いこと（残り 29 日分の真ん中から）
        String maxXid = jdbc.queryForObject("SELECT (max(xid)::text::bigint / 2 + min(xid)::text::bigint / 2)::text "
                + "FROM sync_changes", String.class);
        long t3 = System.nanoTime();
        var page = excel.changesSince(maxXid + ".0");
        long pageMs = (System.nanoTime() - t3) / 1_000_000;

        System.out.printf("PURGE-BENCH rows=%d load=%dms bulk30d deleted=%d %dms daily deleted=%d %dms "
                        + "remaining=%d page(size=%d) %dms%n",
                total, loadMs, bulk, bulkMs, daily, dailyMs,
                jdbc.queryForObject("SELECT count(*) FROM sync_changes", Integer.class), page.changes().size(), pageMs);

        assertThat(bulk).isBetween(PER_DAY * 29, PER_DAY * 31);
        assertThat(daily).isBetween(PER_DAY - 10, PER_DAY + 10);
        assertThat(page.changes()).isNotEmpty();
        assertThat(page.resetRequired()).isFalse();
    }
}
