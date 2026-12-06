package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.TaxReportDTO.ReviewResponse;
import com.scrapmetalrecycling.entity.NotificationSettings;
import com.scrapmetalrecycling.mapper.MonthlyTaxReportMapper;
import com.scrapmetalrecycling.service.NotificationService;
import com.scrapmetalrecycling.service.NotificationSettingsService;
import com.scrapmetalrecycling.service.TaxReportService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.LockSupport;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/** 税理士レビューの相互排他を実 PostgreSQL の別接続・別事務で証明する。 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 税理士レビューの advisory lock（実 DB）")
class TaxReportReviewConcurrencyIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired DataSource dataSource;
    @Autowired JdbcTemplate jdbc;
    @Autowired TaxReportService reports;
    @Autowired NotificationSettingsService notificationSettings;
    @Autowired MonthlyTaxReportMapper reportMapper;
    @Autowired PlatformTransactionManager transactionManager;
    @MockitoBean NotificationService notificationService;

    private static final int YEAR = 2099;
    private static final int MONTH = 1;
    private static final String YEAR_MONTH = "2099-01";

    @BeforeEach
    void reset() {
        jdbc.update("DELETE FROM purchase_payables WHERE slip_id IN "
                + "(SELECT id FROM slips WHERE operator_name = 'tax-report-lock-test')");
        jdbc.update("DELETE FROM slips WHERE operator_name = 'tax-report-lock-test'");
        jdbc.update("DELETE FROM daily_cash_counts WHERE count_date = DATE '2099-01-16'");
        jdbc.update("DELETE FROM cash_deposits WHERE operator_name = 'tax-report-lock-test'");
        jdbc.update("DELETE FROM cash_expenses WHERE operator_name = 'tax-report-lock-test'");
        jdbc.update("DELETE FROM monthly_tax_report_files WHERE report_id IN "
                + "(SELECT id FROM monthly_tax_reports WHERE year_month = ?)", YEAR_MONTH);
        jdbc.update("DELETE FROM monthly_tax_reports WHERE year_month = ?", YEAR_MONTH);
        clearInvocations(notificationService);
    }

    @Test
    @DisplayName("別接続の同一年月 advisory lock は先行事務の COMMIT まで取得できない")
    void advisoryLockSerializesTwoTransactions() throws Exception {
        ExecutorService pool = Executors.newSingleThreadExecutor();
        CountDownLatch attempted = new CountDownLatch(1);
        CountDownLatch acquired = new CountDownLatch(1);
        try (Connection first = dataSource.getConnection()) {
            first.setAutoCommit(false);
            advisoryLock(first, YEAR_MONTH);

            Future<?> second = pool.submit(() -> {
                try (Connection connection = dataSource.getConnection()) {
                    connection.setAutoCommit(false);
                    attempted.countDown();
                    advisoryLock(connection, YEAR_MONTH);
                    acquired.countDown();
                    connection.commit();
                } catch (Exception e) {
                    throw new IllegalStateException(e);
                }
            });

            assertThat(attempted.await(5, TimeUnit.SECONDS)).isTrue();
            assertThat(acquired.await(300, TimeUnit.MILLISECONDS))
                    .as("先行事務がロック保持中は後行接続が取得できない")
                    .isFalse();

            first.commit();
            assertThat(acquired.await(5, TimeUnit.SECONDS)).isTrue();
            second.get(5, TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    @DisplayName("期首残高ソース追加中の生成はCOMMIT後まで待ち、同じ残高をCSVと鮮度に固定する")
    void sourceInsertCannotCrossGenerationBoundary() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch depositInserted = new CountDownLatch(1);
        CountDownLatch allowWriterCommit = new CountDownLatch(1);
        CountDownLatch generationStarted = new CountDownLatch(1);
        try {
            Future<?> writer = pool.submit(() -> {
                try (Connection connection = dataSource.getConnection();
                     PreparedStatement insert = connection.prepareStatement(
                             "INSERT INTO cash_deposits "
                                     + "(deposit_date, deposit_time, amount, deposit_type, operator_name) "
                                     + "VALUES (DATE '2098-12-31', TIMESTAMP '2098-12-31 10:00:00', "
                                     + "1500, 'EXPENSE_FUND', 'tax-report-lock-test')")) {
                    connection.setAutoCommit(false);
                    insert.executeUpdate();
                    depositInserted.countDown();
                    await(allowWriterCommit);
                    connection.commit();
                } catch (Exception e) {
                    throw new IllegalStateException(e);
                }
            });
            assertThat(depositInserted.await(10, TimeUnit.SECONDS)).isTrue();

            Future<?> generation = pool.submit(() -> {
                generationStarted.countDown();
                reports.generate(YEAR, MONTH, false, null, "integration");
            });
            assertThat(generationStarted.await(5, TimeUnit.SECONDS)).isTrue();
            awaitBlockedRelationLock("cash_deposits", "ShareLock");
            assertThat(generation.isDone()).isFalse();

            allowWriterCommit.countDown();
            writer.get(20, TimeUnit.SECONDS);
            generation.get(20, TimeUnit.SECONDS);

            String expenseCsv = new String(
                    reports.getFile(YEAR, MONTH, "EXPENSE", 1).content(),
                    java.nio.charset.StandardCharsets.UTF_8);
            assertThat(expenseCsv.lines().toList().get(1))
                    .isEqualTo(",,,繰　越　,,,1500,,,,,,,,,");
            assertThat(reports.getStatus(YEAR, MONTH).isContentStale()).isFalse();
        } finally {
            allowWriterCommit.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    @DisplayName("実業務ソース追加中のレビュー確認はCOMMIT後まで待ち、stale 409で確認を保存しない")
    void sourceInsertCannotCrossConfirmationBoundary() throws Exception {
        reports.generate(YEAR, MONTH, false, null, "integration");
        ReviewResponse review = reports.getReview(YEAR, MONTH, 1);

        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch expenseInserted = new CountDownLatch(1);
        CountDownLatch allowWriterCommit = new CountDownLatch(1);
        CountDownLatch confirmationStarted = new CountDownLatch(1);
        try {
            Future<?> writer = pool.submit(() -> {
                try (Connection connection = dataSource.getConnection();
                     PreparedStatement insert = connection.prepareStatement(
                             "INSERT INTO cash_expenses "
                                     + "(expense_date, expense_time, category_name, amount, operator_name) "
                                     + "VALUES (DATE '2099-01-15', TIMESTAMP '2099-01-15 10:00:00', "
                                     + "'燃料費', 1200, 'tax-report-lock-test')")) {
                    connection.setAutoCommit(false);
                    insert.executeUpdate();
                    expenseInserted.countDown();
                    await(allowWriterCommit);
                    connection.commit();
                } catch (Exception e) {
                    throw new IllegalStateException(e);
                }
            });
            assertThat(expenseInserted.await(10, TimeUnit.SECONDS)).isTrue();

            Future<Throwable> confirmation = pool.submit(() -> {
                confirmationStarted.countDown();
                try {
                    reports.confirmReview(YEAR, MONTH, 1,
                            review.getAttachmentSha256(), "integration");
                    return null;
                } catch (Throwable failure) {
                    return failure;
                }
            });
            assertThat(confirmationStarted.await(5, TimeUnit.SECONDS)).isTrue();
            awaitBlockedRelationLock("cash_expenses", "ShareLock");
            assertThat(confirmation.isDone()).isFalse();

            allowWriterCommit.countDown();
            writer.get(20, TimeUnit.SECONDS);
            Throwable failure = confirmation.get(20, TimeUnit.SECONDS);

            assertThat(failure).isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("元データ");
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM monthly_tax_reports "
                            + "WHERE year_month = ? AND reviewed_at IS NOT NULL",
                    Integer.class, YEAR_MONTH)).isZero();
        } finally {
            allowWriterCommit.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    @DisplayName("ロック待ち中に再生成された旧版送信は409相当で終了しメールを送らない")
    void concurrentRegenerationRejectsOldReviewedSendWithoutMail() throws Exception {
        reports.generate(YEAR, MONTH, false, null, "integration");
        ReviewResponse review = reports.getReview(YEAR, MONTH, 1);
        reports.confirmReview(YEAR, MONTH, 1, review.getAttachmentSha256(), "integration");
        clearInvocations(notificationService);

        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch regenerationLocked = new CountDownLatch(1);
        CountDownLatch allowRegeneration = new CountDownLatch(1);
        CountDownLatch sendStarted = new CountDownLatch(1);
        TransactionTemplate transaction = new TransactionTemplate(transactionManager);
        try {
            Future<?> regeneration = pool.submit(() -> transaction.executeWithoutResult(status -> {
                reportMapper.lockYearMonth(YEAR_MONTH);
                regenerationLocked.countDown();
                await(allowRegeneration);
                reports.generate(YEAR, MONTH, false, null, "concurrent-regeneration");
            }));
            assertThat(regenerationLocked.await(10, TimeUnit.SECONDS)).isTrue();

            Future<Throwable> oldSend = pool.submit(() -> {
                sendStarted.countDown();
                try {
                    Map<String, Object> ignored = reports.sendMail(
                            YEAR, MONTH, 1, review.getAttachmentSha256(),
                            "owner@example.com", "integration");
                    return null;
                } catch (Throwable failure) {
                    return failure;
                }
            });
            assertThat(sendStarted.await(5, TimeUnit.SECONDS)).isTrue();
            awaitBlockedAdvisoryQuery();
            assertThat(oldSend.isDone()).isFalse();

            allowRegeneration.countDown();
            regeneration.get(20, TimeUnit.SECONDS);
            Throwable failure = oldSend.get(20, TimeUnit.SECONDS);

            assertThat(failure).isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("最新版");
            verify(notificationService, never()).sendEmailWithAttachment(
                    any(), any(), any(), any(), any());
            assertThat(jdbc.queryForObject(
                    "SELECT max(version) FROM monthly_tax_reports WHERE year_month = ?",
                    Integer.class, YEAR_MONTH)).isEqualTo(2);
        } finally {
            allowRegeneration.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    @DisplayName("実業務ソース追加中の送信は書き込みCOMMIT後まで待ち、stale 409でメールを送らない")
    void sourceInsertCannotCrossSendFreshnessBoundary() throws Exception {
        reports.generate(YEAR, MONTH, false, null, "integration");
        ReviewResponse review = reports.getReview(YEAR, MONTH, 1);
        reports.confirmReview(YEAR, MONTH, 1, review.getAttachmentSha256(), "integration");
        clearInvocations(notificationService);

        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch expenseInserted = new CountDownLatch(1);
        CountDownLatch allowWriterCommit = new CountDownLatch(1);
        CountDownLatch sendStarted = new CountDownLatch(1);
        try {
            Future<?> writer = pool.submit(() -> {
                try (Connection connection = dataSource.getConnection();
                     PreparedStatement insert = connection.prepareStatement(
                             "INSERT INTO cash_expenses "
                                     + "(expense_date, expense_time, category_name, amount, operator_name) "
                                     + "VALUES (DATE '2099-01-15', TIMESTAMP '2099-01-15 10:00:00', "
                                     + "'燃料費', 1200, 'tax-report-lock-test')")) {
                    connection.setAutoCommit(false);
                    insert.executeUpdate();
                    expenseInserted.countDown();
                    await(allowWriterCommit);
                    connection.commit();
                } catch (Exception e) {
                    throw new IllegalStateException(e);
                }
            });
            assertThat(expenseInserted.await(10, TimeUnit.SECONDS)).isTrue();

            Future<Throwable> send = pool.submit(() -> {
                sendStarted.countDown();
                try {
                    reports.sendMail(YEAR, MONTH, 1, review.getAttachmentSha256(),
                            "owner@example.com", "integration");
                    return null;
                } catch (Throwable failure) {
                    return failure;
                }
            });
            assertThat(sendStarted.await(5, TimeUnit.SECONDS)).isTrue();
            awaitBlockedRelationLock("cash_expenses", "ShareLock");
            assertThat(send.isDone()).isFalse();

            allowWriterCommit.countDown();
            writer.get(20, TimeUnit.SECONDS);
            Throwable failure = send.get(20, TimeUnit.SECONDS);

            assertThat(failure).isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("元データ");
            verify(notificationService, never()).sendEmailWithAttachment(
                    any(), any(), any(), any(), any());
        } finally {
            allowWriterCommit.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    @DisplayName("生成後の未払買掛追加中は確認がCOMMITを待ち、stale競合で確認も通知もしない")
    void payableChangeAfterGenerationRejectsConfirmationWithoutNotification() throws Exception {
        Long slipId = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_name, total_amount, "
                        + "status, slip_type, operator_name) "
                        + "VALUES (92099, TIMESTAMP '2099-01-15 10:00:00', '統合仕入先', 10000, "
                        + "'LEDGER_CONFIRMED', 'PURCHASE', 'tax-report-lock-test') RETURNING id",
                Long.class);
        reports.generate(YEAR, MONTH, false, null, "integration");
        ReviewResponse review = reports.getReview(YEAR, MONTH, 1);
        clearInvocations(notificationService);

        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch payableInserted = new CountDownLatch(1);
        CountDownLatch allowWriterCommit = new CountDownLatch(1);
        CountDownLatch confirmationStarted = new CountDownLatch(1);
        try {
            Future<?> writer = pool.submit(() -> {
                try (Connection connection = dataSource.getConnection();
                     PreparedStatement insert = connection.prepareStatement(
                             "INSERT INTO purchase_payables "
                                     + "(slip_id, customer_name, due_date, amount, paid_amount, status) "
                                     + "VALUES (?, '統合仕入先', DATE '2099-02-28', 10000, 0, 'UNPAID')")) {
                    connection.setAutoCommit(false);
                    insert.setLong(1, slipId);
                    insert.executeUpdate();
                    payableInserted.countDown();
                    await(allowWriterCommit);
                    connection.commit();
                } catch (Exception e) {
                    throw new IllegalStateException(e);
                }
            });
            assertThat(payableInserted.await(10, TimeUnit.SECONDS)).isTrue();

            Future<Throwable> confirmation = pool.submit(() -> {
                confirmationStarted.countDown();
                try {
                    reports.confirmReview(YEAR, MONTH, 1, review.getAttachmentSha256(), "integration");
                    return null;
                } catch (Throwable failure) {
                    return failure;
                }
            });
            assertThat(confirmationStarted.await(5, TimeUnit.SECONDS)).isTrue();
            awaitBlockedRelationLock("purchase_payables", "ShareLock");
            assertThat(confirmation.isDone()).isFalse();

            allowWriterCommit.countDown();
            writer.get(20, TimeUnit.SECONDS);
            assertThat(confirmation.get(20, TimeUnit.SECONDS))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("元データ");
            verify(notificationService, never()).sendEmailWithAttachment(
                    any(), any(), any(), any(), any());
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM monthly_tax_reports "
                            + "WHERE year_month = ? AND reviewed_at IS NOT NULL",
                    Integer.class, YEAR_MONTH)).isZero();
        } finally {
            allowWriterCommit.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    @DisplayName("生成後の日次締め追加中は送信がCOMMITを待ち、stale競合で通知もSENT記録もしない")
    void dailyCloseChangeAfterGenerationRejectsSendWithoutNotification() throws Exception {
        reports.generate(YEAR, MONTH, false, null, "integration");
        ReviewResponse review = reports.getReview(YEAR, MONTH, 1);
        reports.confirmReview(YEAR, MONTH, 1, review.getAttachmentSha256(), "integration");
        clearInvocations(notificationService);

        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch closeInserted = new CountDownLatch(1);
        CountDownLatch allowWriterCommit = new CountDownLatch(1);
        CountDownLatch sendStarted = new CountDownLatch(1);
        try {
            Future<?> writer = pool.submit(() -> {
                try (Connection connection = dataSource.getConnection();
                     PreparedStatement insert = connection.prepareStatement(
                             "INSERT INTO daily_cash_counts "
                                     + "(count_date, counted_total, opening_balance, closed_by, closed_at) "
                                     + "VALUES (DATE '2099-01-16', 5000, 4000, 'integration', "
                                     + "TIMESTAMP '2099-01-16 18:00:00')")) {
                    connection.setAutoCommit(false);
                    insert.executeUpdate();
                    closeInserted.countDown();
                    await(allowWriterCommit);
                    connection.commit();
                } catch (Exception e) {
                    throw new IllegalStateException(e);
                }
            });
            assertThat(closeInserted.await(10, TimeUnit.SECONDS)).isTrue();

            Future<Throwable> send = pool.submit(() -> {
                sendStarted.countDown();
                try {
                    reports.sendMail(YEAR, MONTH, 1, review.getAttachmentSha256(),
                            "owner@example.com", "integration");
                    return null;
                } catch (Throwable failure) {
                    return failure;
                }
            });
            assertThat(sendStarted.await(5, TimeUnit.SECONDS)).isTrue();
            awaitBlockedRelationLock("daily_cash_counts", "ShareLock");
            assertThat(send.isDone()).isFalse();

            allowWriterCommit.countDown();
            writer.get(20, TimeUnit.SECONDS);
            assertThat(send.get(20, TimeUnit.SECONDS))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("元データ");
            verify(notificationService, never()).sendEmailWithAttachment(
                    any(), any(), any(), any(), any());
            assertThat(jdbc.queryForObject(
                    "SELECT status FROM monthly_tax_reports WHERE year_month = ? AND version = 1",
                    String.class, YEAR_MONTH)).isEqualTo("GENERATED");
        } finally {
            allowWriterCommit.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    @DisplayName("送信境界はCSV・警告メタデータの全ソーステーブルを実DB上でShareLockする")
    void sourceGateLocksEveryCsvSourceTable() {
        TransactionTemplate transaction = new TransactionTemplate(transactionManager);

        transaction.executeWithoutResult(status -> {
            reportMapper.lockTaxReportSourceTables();

            List<String> locked = jdbc.queryForList(
                    "SELECT c.relname FROM pg_locks l "
                            + "JOIN pg_class c ON c.oid = l.relation "
                            + "WHERE l.pid = pg_backend_pid() AND l.granted "
                            + "AND l.mode = 'ShareLock' "
                            + "AND c.relname IN ('slips', 'slip_items', 'shipments', "
                            + "'shipment_items', 'customers', 'cash_deposits', 'cash_expenses', "
                            + "'daily_cash_counts', 'purchase_payables') "
                            + "ORDER BY c.relname",
                    String.class);

            assertThat(locked).containsExactly(
                    "cash_deposits", "cash_expenses", "customers", "daily_cash_counts",
                    "purchase_payables", "shipment_items", "shipments", "slip_items", "slips");
        });
    }

    @Test
    @DisplayName("古い一般通知画面の保存は、後から変更された税理士専用宛先を上書きしない")
    void staleGeneralSettingsSaveCannotOverwriteDedicatedRecipient() {
        jdbc.update("DELETE FROM notification_settings");
        jdbc.update("INSERT INTO notification_settings "
                + "(email_enabled, email_to, tax_report_email_to) VALUES (TRUE, ?, ?)",
                "general-old@example.com", "accountant-old@example.com");

        NotificationSettings staleGeneralPage = notificationSettings.get();
        notificationSettings.saveTaxReportRecipient("accountant-new@example.com");

        staleGeneralPage.setEmailTo("general-new@example.com");
        notificationSettings.save(staleGeneralPage);

        assertThat(jdbc.queryForMap(
                "SELECT email_to, tax_report_email_to FROM notification_settings LIMIT 1"))
                .containsEntry("email_to", "general-new@example.com")
                .containsEntry("tax_report_email_to", "accountant-new@example.com");
    }

    @Test
    @DisplayName("空表への一般設定と税理士宛先の同時初回保存は1行に統合される")
    void concurrentFirstGeneralAndRecipientSavesCreateOneSettingsRow() throws Exception {
        jdbc.update("DELETE FROM notification_settings");
        installSlowNotificationSettingsInsert();

        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        try {
            Future<?> generalSave = pool.submit(() -> {
                ready.countDown();
                await(start);
                notificationSettings.save(NotificationSettings.builder()
                        .emailEnabled(true)
                        .emailTo("general@example.com")
                        .build());
            });
            Future<?> recipientSave = pool.submit(() -> {
                ready.countDown();
                await(start);
                notificationSettings.saveTaxReportRecipient("accountant@example.com");
            });

            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            generalSave.get(20, TimeUnit.SECONDS);
            recipientSave.get(20, TimeUnit.SECONDS);

            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM notification_settings", Integer.class)).isOne();
            assertThat(jdbc.queryForMap(
                    "SELECT email_to, tax_report_email_to FROM notification_settings"))
                    .containsEntry("email_to", "general@example.com")
                    .containsEntry("tax_report_email_to", "accountant@example.com");
        } finally {
            start.countDown();
            pool.shutdownNow();
            removeSlowNotificationSettingsInsert();
        }
    }

    @Test
    @DisplayName("空表への税理士宛先の同時初回保存でも複数行を作らない")
    void concurrentFirstRecipientSavesCreateOneSettingsRow() throws Exception {
        jdbc.update("DELETE FROM notification_settings");
        installSlowNotificationSettingsInsert();

        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        try {
            Future<?> first = pool.submit(() -> {
                ready.countDown();
                await(start);
                notificationSettings.saveTaxReportRecipient("first@example.com");
            });
            Future<?> second = pool.submit(() -> {
                ready.countDown();
                await(start);
                notificationSettings.saveTaxReportRecipient("second@example.com");
            });

            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            first.get(20, TimeUnit.SECONDS);
            second.get(20, TimeUnit.SECONDS);

            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM notification_settings", Integer.class)).isOne();
            assertThat(jdbc.queryForObject(
                    "SELECT tax_report_email_to FROM notification_settings", String.class))
                    .isIn("first@example.com", "second@example.com");
        } finally {
            start.countDown();
            pool.shutdownNow();
            removeSlowNotificationSettingsInsert();
        }
    }

    @Test
    @DisplayName("正式送付のSMTP実行中は税理士専用宛先の変更をCOMMITさせない")
    void formalSendLocksRecipientUntilDeliveryDecisionCompletes() throws Exception {
        jdbc.update("DELETE FROM notification_settings");
        jdbc.update("INSERT INTO notification_settings "
                + "(email_enabled, email_to, tax_report_email_to) VALUES (TRUE, ?, ?)",
                "general@example.com", "accountant-old@example.com");
        reports.generate(YEAR, MONTH, false, null, "integration");
        ReviewResponse review = reports.getReview(YEAR, MONTH, 1);
        reports.confirmReview(YEAR, MONTH, 1, review.getAttachmentSha256(), "integration");
        var displayed = reports.mailDraft(YEAR, MONTH, 1, review.getAttachmentSha256());

        CountDownLatch smtpEntered = new CountDownLatch(1);
        CountDownLatch allowSmtpReturn = new CountDownLatch(1);
        doAnswer(invocation -> {
            smtpEntered.countDown();
            await(allowSmtpReturn);
            return null;
        }).when(notificationService).sendEmailWithAttachment(
                any(), any(), any(), any(), any());

        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<Map<String, Object>> send = pool.submit(() -> reports.sendMail(
                    YEAR, MONTH, 1, review.getAttachmentSha256(), null,
                    displayed.getDraftSha256(), "integration"));
            assertThat(smtpEntered.await(10, TimeUnit.SECONDS)).isTrue();

            Future<?> recipientUpdate = pool.submit(() -> {
                notificationSettings.saveTaxReportRecipient("accountant-new@example.com");
            });
            awaitBlockedNotificationSettingsLock();
            assertThat(recipientUpdate).isNotDone();

            allowSmtpReturn.countDown();
            assertThat(send.get(20, TimeUnit.SECONDS).get("to"))
                    .isEqualTo("accountant-old@example.com");
            recipientUpdate.get(20, TimeUnit.SECONDS);
            assertThat(jdbc.queryForObject(
                    "SELECT tax_report_email_to FROM notification_settings LIMIT 1", String.class))
                    .isEqualTo("accountant-new@example.com");
        } finally {
            allowSmtpReturn.countDown();
            pool.shutdownNow();
        }
    }

    private static void advisoryLock(Connection connection, String yearMonth) throws Exception {
        try (PreparedStatement statement = connection.prepareStatement(
                "SELECT pg_advisory_xact_lock(hashtext(?))")) {
            statement.setString(1, yearMonth);
            statement.execute();
        }
    }

    private void installSlowNotificationSettingsInsert() {
        jdbc.execute("CREATE OR REPLACE FUNCTION test_pause_notification_settings_insert() "
                + "RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN "
                + "PERFORM pg_sleep(0.3); RETURN NEW; END; $$");
        jdbc.execute("CREATE TRIGGER test_pause_notification_settings_insert "
                + "BEFORE INSERT ON notification_settings FOR EACH ROW "
                + "EXECUTE FUNCTION test_pause_notification_settings_insert()");
    }

    private void removeSlowNotificationSettingsInsert() {
        jdbc.execute("DROP TRIGGER IF EXISTS test_pause_notification_settings_insert "
                + "ON notification_settings");
        jdbc.execute("DROP FUNCTION IF EXISTS test_pause_notification_settings_insert()");
    }

    private static void await(CountDownLatch latch) {
        try {
            if (!latch.await(10, TimeUnit.SECONDS)) {
                throw new IllegalStateException("同期タイムアウト");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    private void awaitBlockedAdvisoryQuery() {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            Integer waiting = jdbc.queryForObject(
                    "SELECT count(*) FROM pg_stat_activity "
                            + "WHERE datname = current_database() AND wait_event = 'advisory' "
                            + "AND query LIKE '%pg_advisory_xact_lock%'",
                    Integer.class);
            if (waiting != null && waiting > 0) {
                return;
            }
            LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(25));
        }
        throw new AssertionError("旧版送信のDB事務が advisory lock 待ちに入りませんでした");
    }

    private void awaitBlockedRelationLock(String table, String mode) {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            Integer waiting = jdbc.queryForObject(
                    "SELECT count(*) FROM pg_locks l "
                            + "JOIN pg_class c ON c.oid = l.relation "
                            + "WHERE NOT l.granted AND c.relname = ? AND l.mode = ?",
                    Integer.class, table, mode);
            if (waiting != null && waiting > 0) {
                return;
            }
            LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(25));
        }
        throw new AssertionError(table + " への " + mode + " 待ちを確認できませんでした");
    }

    private void awaitBlockedNotificationSettingsLock() {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            Integer waiting = jdbc.queryForObject(
                    "SELECT count(*) FROM pg_stat_activity "
                            + "WHERE datname = current_database() AND wait_event_type = 'Lock' "
                            + "AND query ILIKE '%FROM notification_settings%' "
                            + "AND query ILIKE '%FOR UPDATE%'",
                    Integer.class);
            if (waiting != null && waiting > 0) {
                return;
            }
            LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(25));
        }
        throw new AssertionError("税理士宛先更新のDB事務が通知設定行ロック待ちに入りませんでした");
    }
}
