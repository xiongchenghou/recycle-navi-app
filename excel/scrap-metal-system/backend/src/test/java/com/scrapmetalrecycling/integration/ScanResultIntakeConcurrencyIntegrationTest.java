package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import com.scrapmetalrecycling.service.CustomerIdScanJobService;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 合成画像のみ。実PostgreSQLの同一依頼ロックで同時再送の二重保存を検証する。 */
@Testcontainers(disabledWithoutDocker = true)
class ScanResultIntakeConcurrencyIntegrationTest {
    @Container
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("scan_result_retry_test").withUsername("test").withPassword("test");

    @Test
    void simultaneousResultsSaveOnlyOneIntakeAndReturnTheSamePointer() throws Exception {
        var dataSource = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        var jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("CREATE TABLE customer_id_scan_jobs (id BIGINT PRIMARY KEY, customer_id BIGINT, "
                + "plate_no TEXT, intake_id BIGINT, side TEXT, status TEXT, print_copy BOOLEAN, "
                + "store_image BOOLEAN, document_id BIGINT, requested_by_operator_id BIGINT, "
                + "requested_by_login_code TEXT, requested_by_name TEXT, updated_at TIMESTAMP)");
        jdbc.update("INSERT INTO customer_id_scan_jobs (id,plate_no,side,status,store_image) "
                + "VALUES (42,'0789','FRONT','SCANNING',TRUE)");
        var intake = mock(CustomerIdDocumentIntakeService.class);
        var documents = mock(CustomerIdDocumentService.class);
        var service = new CustomerIdScanJobService(jdbc, mock(CustomerIdDocumentAuditService.class),
                documents, intake, 30, 180, false);
        var transactions = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        var firstSaveEntered = new CountDownLatch(1);
        var allowFirstCommit = new CountDownLatch(1);
        var saves = new AtomicInteger();
        when(intake.save(eq("0789"), eq("FRONT"), eq("image/jpeg"), eq("AAAA"),
                isNull(), eq(CustomerIdDocumentService.SOURCE_SCANNER), any(), eq(42L))).thenAnswer(invocation -> {
            int number = saves.incrementAndGet();
            if (number == 1) {
                firstSaveEntered.countDown();
                assertThat(allowFirstCommit.await(10, TimeUnit.SECONDS)).isTrue();
            }
            return 88L + number - 1;
        });

        try (var workers = Executors.newFixedThreadPool(2)) {
            var first = workers.submit(() -> transactions.execute(status -> service.complete(42L, "image/jpeg", "AAAA")));
            try {
                assertThat(firstSaveEntered.await(5, TimeUnit.SECONDS)).isTrue();
                var second = workers.submit(() -> transactions.execute(status -> {
                    jdbc.execute("SET LOCAL application_name = 'scan_retry_second'");
                    return service.complete(42L, "image/jpeg", "AAAA");
                }));
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                boolean blockedOnRow = false;
                while (System.nanoTime() < deadline) {
                    blockedOnRow = Boolean.TRUE.equals(jdbc.queryForObject(
                            "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() "
                                    + "AND application_name='scan_retry_second' AND wait_event_type='Lock')", Boolean.class));
                    if (blockedOnRow || second.isDone()) break;
                    Thread.sleep(20);
                }
                assertThat(blockedOnRow).as("二つ目の受領は最初の依頼行ロックを待つ").isTrue();
                assertThat(saves.get()).isEqualTo(1);
                allowFirstCommit.countDown();
                assertThat(first.get(5, TimeUnit.SECONDS).documentId()).isEqualTo(88L);
                var retried = second.get(5, TimeUnit.SECONDS);
                assertThat(retried.documentId()).isEqualTo(88L);
                assertThat(retried.intake()).isTrue();
                assertThat(retried.late()).isFalse();
                assertThat(jdbc.queryForObject("SELECT intake_id FROM customer_id_scan_jobs WHERE id=42", Long.class))
                        .isEqualTo(88L);
                assertThat(saves.get()).isEqualTo(1);
                verifyNoInteractions(documents);
            } finally {
                allowFirstCommit.countDown();
            }
        }
    }
}
