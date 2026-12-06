package com.scrapmetalrecycling.migration;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationVersion;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.MountableFile;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers(disabledWithoutDocker = true)
@DisplayName("V60: 三口座現金台帳 schema と移行契約（実 PostgreSQL）")
class V60CashClosingMigrationIntegrationTest {

    private static final AtomicInteger DATABASE_SEQUENCE = new AtomicInteger();

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            new PostgreSQLContainer<>("postgres:15-alpine")
                    .withDatabaseName("cashv60")
                    .withUsername("postgres")
                    .withPassword("postgres");

    private DataSource newDatabase(String prefix) throws SQLException {
        String database = prefix + "_" + DATABASE_SEQUENCE.incrementAndGet();
        SimpleDriverDataSource admin = new SimpleDriverDataSource(
                new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        new JdbcTemplate(admin).execute("CREATE DATABASE " + database);
        String url = POSTGRES.getJdbcUrl().replace("/cashv60", "/" + database);
        return new SimpleDriverDataSource(new org.postgresql.Driver(), url,
                POSTGRES.getUsername(), POSTGRES.getPassword());
    }

    private Flyway flyway(DataSource dataSource, String target) {
        var config = Flyway.configure().dataSource(dataSource)
                .locations("classpath:db/migration", "classpath:db/migration-v60");
        // Keep this class focused on the V60 cutover even when the repository
        // also contains later production migrations (V63–V68).
        if (target == null) target = "60";
        if (target != null) {
            config.target(MigrationVersion.fromVersion(target));
        }
        return config.load();
    }

    private List<Map<String, Object>> taxHistory(JdbcTemplate jdbc) {
        return jdbc.queryForList(
                "SELECT installed_rank,version,description,type,script,checksum,success "
                        + "FROM flyway_schema_history WHERE version::int IN (58,59) "
                        + "ORDER BY installed_rank");
    }

    @Test
    @DisplayName("clean-room は V60 に到達し、三口座だけと全 Task 1 table を作る")
    void cleanRoomCreatesThreeAccountSchema() throws SQLException {
        DataSource dataSource = newDatabase("cash_clean");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);

        assertThat(jdbc.queryForObject(
                "SELECT max(version::int) FROM flyway_schema_history WHERE success", Integer.class))
                .isEqualTo(60);
        assertThat(jdbc.queryForList(
                "SELECT account_code FROM cash_accounts ORDER BY account_code", String.class))
                .containsExactly("PETTY_CASH", "PURCHASE_DRAWER", "SAFE_RESERVE");

        List<String> expectedTables = List.of(
                "cash_accounts", "cash_account_states", "cash_events", "cash_postings",
                "cash_event_denomination_lines", "cash_transfers", "cash_control_periods",
                "cash_custody_handovers", "cash_custody_handover_actions",
                "cash_count_sessions", "cash_count_session_actions", "cash_count_attempts",
                "cash_count_denomination_lines", "cash_close_versions", "cash_variance_cases",
                "cash_variance_case_actions", "cash_variance_settlements",
                "restricted_cash_envelopes", "restricted_cash_envelope_actions", "cash_action_approvals",
                "cash_legacy_close_snapshots", "cash_legacy_total_repairs", "cash_schema_migration_audit");
        assertThat(jdbc.queryForList(
                "SELECT table_name FROM information_schema.tables "
                        + "WHERE table_schema='public' AND table_name LIKE 'cash_%' "
                        + "OR table_schema='public' AND table_name LIKE 'restricted_cash_%'",
                String.class)).containsAll(expectedTables);

        assertThat(columnExists(jdbc, "daily_cash_counts", "yen_2000")).isFalse();
        assertThat(columnExists(jdbc, "cash_deposits", "yen_2000")).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class)).isZero();
    }

    @Test
    @DisplayName("V57 legacy 行は ¥2000 明細を捨てても四総額と NULL 意味を保ち、event に回填しない")
    void upgradePreservesLegacyTotalsAndDoesNotBackfillEvents() throws SQLException {
        DataSource dataSource = newDatabase("cash_upgrade");
        flyway(dataSource, "57").migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);

        jdbc.update("INSERT INTO daily_cash_counts "
                        + "(count_date,yen_10000,yen_2000,counted_total,opening_balance,expected_total,difference,closed_by) "
                        + "VALUES (DATE '2026-08-27',7,3,777777,111111,666666,111111,'legacy-a')");
        jdbc.update("INSERT INTO daily_cash_counts "
                        + "(count_date,yen_2000,counted_total,opening_balance,expected_total,difference,closed_by) "
                        + "VALUES (DATE '2026-08-28',2,4000,777777,NULL,NULL,'legacy-b')");
        jdbc.update("INSERT INTO cash_deposits "
                        + "(deposit_date,amount,deposit_type,yen_2000) "
                        + "VALUES (DATE '2026-08-28',4000,'OPENING',2)");

        flyway(dataSource, null).migrate();

        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id,count_date,counted_total,opening_balance,expected_total,difference "
                        + "FROM daily_cash_counts ORDER BY count_date");
        List<Map<String, Object>> snapshots = jdbc.queryForList(
                "SELECT legacy_daily_cash_count_id AS id,count_date,counted_total,opening_balance,"
                        + "expected_total,difference FROM cash_legacy_close_snapshots ORDER BY count_date");
        assertThat(snapshots).containsExactlyElementsOf(rows);
        assertThat(snapshots.get(1).get("expected_total")).isNull();
        assertThat(snapshots.get(1).get("difference")).isNull();
        assertThat(columnExists(jdbc, "daily_cash_counts", "yen_2000")).isFalse();
        assertThat(columnExists(jdbc, "cash_deposits", "yen_2000")).isFalse();
        assertThat(jdbc.queryForObject("SELECT amount FROM cash_deposits", BigDecimal.class))
                .isEqualByComparingTo("4000");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class)).isZero();
        assertThat(jdbc.queryForObject(
                "SELECT legacy_row_count FROM cash_schema_migration_audit WHERE migration_version=60",
                Integer.class)).isEqualTo(2);
    }

    @Test
    @DisplayName("損傷 V57 の counted_total NULL は原値 NULL を監査してから十面額合計を一度だけ補修する")
    void damagedLegacyNullTotalIsAuditedBeforeMaterialization() throws SQLException {
        DataSource dataSource = newDatabase("cash_legacy_null_repair");
        flyway(dataSource, "59").migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("ALTER TABLE daily_cash_counts ALTER COLUMN counted_total DROP NOT NULL");
        jdbc.update("INSERT INTO daily_cash_counts(count_date,yen_10000,yen_2000,yen_1000,counted_total,"
                        + "opening_balance,expected_total,difference,closed_by) VALUES "
                        + "(DATE '2026-08-28',1,1,1,NULL,9000,11000,2000,'damaged-v57')");

        flyway(dataSource, null).migrate();

        Map<String, Object> repair = jdbc.queryForMap(
                "SELECT original_counted_total,materialized_counted_total,repair_reason "
                        + "FROM cash_legacy_total_repairs");
        assertThat(repair.get("original_counted_total")).isNull();
        assertThat((BigDecimal) repair.get("materialized_counted_total")).isEqualByComparingTo("13000");
        assertThat(repair.get("repair_reason"))
                .isEqualTo("V57_COUNTED_TOTAL_NULL_MATERIALIZED_FROM_TEN_DENOMINATIONS");
        assertThat(jdbc.queryForObject("SELECT counted_total FROM daily_cash_counts", BigDecimal.class))
                .isEqualByComparingTo("13000");
        assertThat(jdbc.queryForObject("SELECT counted_total FROM cash_legacy_close_snapshots", BigDecimal.class))
                .isEqualByComparingTo("13000");
    }

    @Test
    @DisplayName("V60 invariant failure は全 DDL/audit/repair を rollback し、原因除去後に再実行できる")
    void v60InvariantFailureRollsBackCompletelyAndCanRetry() throws SQLException {
        DataSource database = newDatabase("cash_v60_rollback_retry");
        try (Connection migrationConnection = database.getConnection()) {
            DataSource migrationSession = new SingleConnectionDataSource(migrationConnection, true);
            flyway(migrationSession, "59").migrate();
            JdbcTemplate jdbc = new JdbcTemplate(migrationSession);
            jdbc.update("INSERT INTO notification_settings(email_enabled,email_to,tax_report_email_to) "
                            + "VALUES (TRUE,?,?)",
                    "rollback-alerts@jinwa.example", "rollback-accountant@jinwa.example");
            jdbc.update("INSERT INTO monthly_tax_reports(year_month,version,status,generated_at,operator_name,"
                            + "source_snapshot_hash,reviewed_at,reviewed_by,reviewed_zip_sha256) "
                            + "VALUES ('2026-08',4,'GENERATED',TIMESTAMP '2026-08-28 18:30:00','rollback-tax',"
                            + "repeat('c',64),TIMESTAMP '2026-08-28 19:30:00','rollback-reviewer',repeat('d',64))");
            jdbc.execute("ALTER TABLE daily_cash_counts ALTER COLUMN counted_total DROP NOT NULL");
            jdbc.update("INSERT INTO daily_cash_counts(count_date,yen_2000,counted_total,opening_balance,"
                            + "expected_total,difference,closed_by) VALUES "
                            + "(DATE '2026-08-28',2,NULL,4000,4000,0,'rollback-v57')");
            List<String> notificationBefore = jdbc.queryForList(
                    "SELECT to_jsonb(n)::text FROM notification_settings n ORDER BY id", String.class);
            List<String> taxReportsBefore = jdbc.queryForList(
                    "SELECT to_jsonb(r)::text FROM monthly_tax_reports r ORDER BY id", String.class);
            List<Map<String, Object>> taxHistoryBefore = taxHistory(jdbc);
            jdbc.execute("CREATE FUNCTION v60_test_corrupt_total() RETURNS trigger AS $$ "
                    + "BEGIN NEW.opening_balance=NEW.opening_balance+1; RETURN NEW; END $$ LANGUAGE plpgsql");
            jdbc.execute("CREATE TRIGGER trg_v60_test_corrupt_total "
                    + "BEFORE UPDATE OF counted_total ON daily_cash_counts "
                    + "FOR EACH ROW EXECUTE FUNCTION v60_test_corrupt_total()");

            assertThatThrownBy(() -> flyway(migrationSession, null).migrate())
                    .hasStackTraceContaining("V60 aborted: legacy opening/expected/counted/difference totals changed");
            assertThat(jdbc.queryForObject(
                    "SELECT max(version::int) FROM flyway_schema_history WHERE success", Integer.class)).isEqualTo(59);
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM flyway_schema_history WHERE version='60'", Integer.class)).isZero();
            assertThat(taxHistory(jdbc)).containsExactlyElementsOf(taxHistoryBefore);
            assertThat(columnExists(jdbc, "notification_settings", "tax_report_email_to")).isTrue();
            assertThat(columnExists(jdbc, "monthly_tax_reports", "reviewed_by")).isTrue();
            assertThat(jdbc.queryForList(
                    "SELECT to_jsonb(n)::text FROM notification_settings n ORDER BY id", String.class))
                    .containsExactlyElementsOf(notificationBefore);
            assertThat(jdbc.queryForList(
                    "SELECT to_jsonb(r)::text FROM monthly_tax_reports r ORDER BY id", String.class))
                    .containsExactlyElementsOf(taxReportsBefore);
            assertThat(columnExists(jdbc, "daily_cash_counts", "yen_2000")).isTrue();
            assertThat(columnExists(jdbc, "cash_deposits", "yen_2000")).isTrue();
            assertThat(tableExists(jdbc, "cash_legacy_total_repairs")).isFalse();
            assertThat(tableExists(jdbc, "cash_schema_migration_audit")).isFalse();
            assertThat(tableExists(jdbc, "cash_accounts")).isFalse();
            assertThat(tableExists(jdbc, "cash_events")).isFalse();
            assertThat(tableExists(jdbc, "cash_postings")).isFalse();
            assertThat(tableExists(jdbc, "v60_legacy_cash_originals")).isFalse();
            assertThat(tableExists(jdbc, "v60_legacy_cash_totals")).isFalse();

            jdbc.execute("DROP TRIGGER trg_v60_test_corrupt_total ON daily_cash_counts");
            jdbc.execute("DROP FUNCTION v60_test_corrupt_total()");
            assertThat(flyway(migrationSession, null).migrate().migrationsExecuted).isOne();

            assertThat(jdbc.queryForObject(
                    "SELECT max(version::int) FROM flyway_schema_history WHERE success", Integer.class)).isEqualTo(60);
            assertThat(taxHistory(jdbc)).containsExactlyElementsOf(taxHistoryBefore);
            assertThat(jdbc.queryForList(
                    "SELECT to_jsonb(n)::text FROM notification_settings n ORDER BY id", String.class))
                    .containsExactlyElementsOf(notificationBefore);
            assertThat(jdbc.queryForList(
                    "SELECT to_jsonb(r)::text FROM monthly_tax_reports r ORDER BY id", String.class))
                    .containsExactlyElementsOf(taxReportsBefore);
            assertThat(jdbc.queryForObject(
                    "SELECT original_counted_total IS NULL FROM cash_legacy_total_repairs", Boolean.class)).isTrue();
            assertThat(columnExists(jdbc, "daily_cash_counts", "yen_2000")).isFalse();
            assertThat(columnExists(jdbc, "cash_deposits", "yen_2000")).isFalse();
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM cash_schema_migration_audit WHERE migration_version=60",
                    Integer.class)).isOne();
            assertThat(jdbc.queryForObject(
                    "SELECT count(*) FROM flyway_schema_history WHERE NOT success", Integer.class)).isZero();
            flyway(migrationSession, null).validate();
        }
    }

    @Test
    @DisplayName("TEMP residue observer は同一 session の pg_temp relation を検出する")
    void tempResidueObserverSeesCurrentSessionRelation() throws SQLException {
        DataSource dataSource = newDatabase("cash_v60_temp_observer");
        try (Connection connection = dataSource.getConnection()) {
            JdbcTemplate sessionJdbc = jdbcFor(connection);
            sessionJdbc.execute("CREATE TEMP TABLE v60_legacy_cash_originals(marker integer)");

            assertThat(tableExists(sessionJdbc, "v60_legacy_cash_originals")).isTrue();
        }
    }

    @Test
    @DisplayName("15 財務不変条件を CHECK/UNIQUE/FK/constraint trigger で拒否する")
    void databaseRejectsViolationsOfFinancialInvariants() throws SQLException {
        DataSource dataSource = newDatabase("cash_constraints");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('V60試験者','v60-test','ADMIN',TRUE)");
        Long actorId = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='v60-test'", Long.class);

        // 1. 三口座以外を増やせない。
        assertRejected(() -> jdbc.update(
                "INSERT INTO cash_accounts(account_code,display_name,close_cadence) VALUES ('ENVELOPE','袋','DAILY')"));
        // 2. event type は白名簿。
        assertRejected(() -> jdbc.update(
                "INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,idempotency_key,actor_operator_id) "
                        + "VALUES ('BALANCING_ADJUSTMENT',CURRENT_DATE,1,'TEST','bad-type','bad-type',?)", actorId));

        long bankEvent = insertSinglePostingEvent(tx, jdbc, actorId,
                "BANK_TO_SAFE_IN", "bank-1", "idem-bank-1", "SAFE_RESERVE", 1000, true);
        // 3. idempotency key は全 event で一意。
        assertRejected(() -> insertSinglePostingEvent(tx, jdbc, actorId,
                "BANK_TO_SAFE_IN", "bank-2", "idem-bank-1", "SAFE_RESERVE", 1000, true));
        // 4. 業務 source/version/type は原始 event で一意。
        assertRejected(() -> insertSinglePostingEvent(tx, jdbc, actorId,
                "BANK_TO_SAFE_IN", "bank-1", "idem-bank-2", "SAFE_RESERVE", 1000, true));
        // 5. posting は符号付き非ゼロ。
        assertRejected(() -> jdbc.update(
                "INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) "
                        + "VALUES (?,'SAFE_RESERVE',0,TRUE)", bankEvent));
        // 6. event/account/direction の組合せを崩せない。
        assertRejected(() -> insertSinglePostingEvent(tx, jdbc, actorId,
                "PAYABLE_CASH_PAID_OUT", "payable-wrong", "idem-payable-wrong",
                "PURCHASE_DRAWER", -500, true));
        // 7. 内部調拨は同額・反対符号の二 posting が揃わないと commit できない。
        assertRejected(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_transfers(id,from_account,to_account,amount,business_date,actor_operator_id,idempotency_key) "
                    + "VALUES ('00000000-0000-0000-0000-000000000701','SAFE_RESERVE','PURCHASE_DRAWER',1000,CURRENT_DATE,?,'transfer-half')", actorId);
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,transfer_id,idempotency_key,actor_operator_id) "
                    + "VALUES ('INTERNAL_TRANSFER',CURRENT_DATE,1000,'TRANSFER','half',"
                    + "'00000000-0000-0000-0000-000000000701','event-transfer-half',?)", actorId);
            Long eventId = jdbc.queryForObject("SELECT id FROM cash_events WHERE idempotency_key='event-transfer-half'", Long.class);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) "
                    + "VALUES (?,'SAFE_RESERVE',-1000,TRUE)", eventId);
            for (int denomination : List.of(10000, 5000, 1000, 500, 100, 50, 10, 5, 1)) {
                jdbc.update("INSERT INTO cash_event_denomination_lines(event_id,denomination_value,quantity) VALUES (?,?,?)",
                        eventId, denomination, denomination == 1000 ? 1 : 0);
            }
        }));
        tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_transfers(id,from_account,to_account,amount,business_date,actor_operator_id,idempotency_key) "
                    + "VALUES ('00000000-0000-0000-0000-000000000702','SAFE_RESERVE','PURCHASE_DRAWER',1000,CURRENT_DATE,?,'transfer-once')", actorId);
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,transfer_id,idempotency_key,actor_operator_id) "
                    + "VALUES ('INTERNAL_TRANSFER',CURRENT_DATE,1000,'TRANSFER','once',"
                    + "'00000000-0000-0000-0000-000000000702','event-transfer-once',?)", actorId);
            Long eventId = jdbc.queryForObject(
                    "SELECT id FROM cash_events WHERE idempotency_key='event-transfer-once'", Long.class);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) VALUES "
                    + "(?,'SAFE_RESERVE',-1000,TRUE),(?,'PURCHASE_DRAWER',1000,TRUE)", eventId, eventId);
            for (int denomination : List.of(10000, 5000, 1000, 500, 100, 50, 10, 5, 1)) {
                jdbc.update("INSERT INTO cash_event_denomination_lines(event_id,denomination_value,quantity) VALUES (?,?,?)",
                        eventId, denomination, denomination == 1000 ? 1 : 0);
            }
        });
        // 同じ transfer を後の transaction でもう一度入帳できてはならない。
        assertRejected(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,transfer_id,idempotency_key,actor_operator_id) "
                    + "VALUES ('INTERNAL_TRANSFER',CURRENT_DATE,1000,'TRANSFER','duplicate',"
                    + "'00000000-0000-0000-0000-000000000702','event-transfer-duplicate',?)", actorId);
            Long eventId = jdbc.queryForObject(
                    "SELECT id FROM cash_events WHERE idempotency_key='event-transfer-duplicate'", Long.class);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) VALUES "
                    + "(?,'SAFE_RESERVE',-1000,TRUE),(?,'PURCHASE_DRAWER',1000,TRUE)", eventId, eventId);
            jdbc.update("INSERT INTO cash_event_denomination_lines(event_id,denomination_value,quantity) VALUES (?,1000,1)", eventId);
        }));
        // 8. 新 ledger に ¥2000 は入らない。
        assertRejected(() -> jdbc.update(
                "INSERT INTO cash_event_denomination_lines(event_id,denomination_value,quantity) VALUES (?,2000,1)", bankEvent));
        // 9. denomination line は正枚数だけ。
        assertRejected(() -> jdbc.update(
                "INSERT INTO cash_event_denomination_lines(event_id,denomination_value,quantity) VALUES (?,1000,0)", bankEvent));

        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-08-28',DATE '2026-08-28','DAILY','OPEN')");
        // 10. 一口座に active period は一つだけ。
        assertRejected(() -> jdbc.update(
                "INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('PURCHASE_DRAWER',DATE '2026-08-29',DATE '2026-08-29','DAILY','COUNTING')"));
        // 11. SAFE は月次、drawer/petty は日次だけ。
        assertRejected(() -> jdbc.update(
                "INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('SAFE_RESERVE',DATE '2026-08-28',DATE '2026-08-28','DAILY','OPEN')"));
        // 12. custody は自分から自分へ渡せず、action type も白名簿。
        assertRejected(() -> jdbc.update(
                "INSERT INTO cash_custody_handovers(account_code,outgoing_operator_id,proposed_incoming_operator_id,idempotency_key) "
                        + "VALUES ('PURCHASE_DRAWER',?,?, 'custody-self')", actorId, actorId));

        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long frozenSeq = jdbc.queryForObject(
                "SELECT last_event_seq FROM cash_account_states WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long baselineAttemptId = insertCountEvidence(tx, jdbc, actorId, periodId,
                "00000000-0000-0000-0000-000000000733", "invariant-baseline", 100, frozenSeq, null, true);
        tx.executeWithoutResult(status -> {
            Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,state,"
                            + "opening_total,frozen_event_seq,final_event_seq,initial_actual_total,settlement_total,"
                            + "final_actual_total,next_opening_total,counted_by_operator_id,closed_by_operator_id,idempotency_key) "
                            + "VALUES (?,?,1,'00000000-0000-0000-0000-000000000733',?,'BASELINE_CLOSED',0,?,?,100,0,100,100,?,?,"
                            + "'close-baseline')",
                    closeId, periodId, baselineAttemptId, frozenSeq, frozenSeq, actorId, actorId);
            jdbc.update("UPDATE cash_control_periods SET state='BASELINE_CLOSED',active_close_version_id=? WHERE id=?",
                    closeId, periodId);
        });
        // 13. close revision は一意で、金額式を満たさない close は拒否。
        assertRejected(() -> jdbc.update(
                "INSERT INTO cash_close_versions(period_id,revision,state,opening_total,initial_actual_total,"
                        + "settlement_total,final_actual_total,next_opening_total,counted_by_operator_id,closed_by_operator_id,idempotency_key) "
                        + "VALUES (?,1,'BASELINE_CLOSED',0,200,0,200,200,?,?,'close-duplicate')",
                periodId, actorId, actorId));
        assertRejected(() -> jdbc.update(
                "INSERT INTO cash_close_versions(period_id,revision,state,opening_total,frozen_expected_total,"
                        + "initial_actual_total,original_variance,settlement_total,final_actual_total,final_difference,"
                        + "next_opening_total,counted_by_operator_id,closed_by_operator_id,idempotency_key) "
                        + "VALUES (?,2,'CLOSED_OK',100,100,90,-10,0,90,-10,90,?,?,'close-bad-formula')",
                periodId, actorId, actorId));
        // 14. close/event/attempt/approval の財務 facts は UPDATE/DELETE できない。
        assertRejected(() -> jdbc.update("UPDATE cash_events SET amount=2000 WHERE id=?", bankEvent));
        assertRejected(() -> jdbc.update("DELETE FROM cash_close_versions WHERE period_id=?", periodId));
        // 15. approval/status/envelope は白名簿で、restricted envelope は第四口座ではない。
        assertRejected(() -> jdbc.update(
                "INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,actor_operator_id,"
                        + "approver_operator_id,reason,idempotency_key) VALUES ('AUTO_BALANCE','CLOSE','1','APPROVED',?,?,"
                        + "'forbidden','approval-bad')", actorId, actorId));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_accounts", Integer.class)).isEqualTo(3);
    }

    @Test
    @DisplayName("盲盤 attempt は明示 0 を含む九金種ちょうどを要求し、空白と負数を拒否する")
    void blindCountRequiresExactlyNineExplicitDenominations() throws SQLException {
        DataSource dataSource = newDatabase("cash_blind_count");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('盲盤試験者','blind-test','ADMIN',TRUE)");
        Long actorId = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='blind-test'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-08-28',DATE '2026-08-28','DAILY','COUNTING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,period_version_at_open,"
                        + "opened_by_operator_id,idempotency_key) VALUES "
                        + "('00000000-0000-0000-0000-000000000801',?,0,0,?,'blind-session')",
                periodId, actorId);

        tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_count_attempts(session_id,attempt_no,counted_total,"
                            + "counted_by_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000801',1,10000,?,'blind-attempt-1')",
                    actorId);
            Long attemptId = jdbc.queryForObject(
                    "SELECT id FROM cash_count_attempts WHERE idempotency_key='blind-attempt-1'", Long.class);
            int[] values = {10000, 5000, 1000, 500, 100, 50, 10, 5, 1};
            for (int value : values) {
                jdbc.update("INSERT INTO cash_count_denomination_lines(attempt_id,denomination_value,quantity) "
                        + "VALUES (?,?,?)", attemptId, value, value == 10000 ? 1 : 0);
            }
        });

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM cash_count_denomination_lines", Integer.class)).isEqualTo(9);
        assertRejected(() -> jdbc.update(
                "INSERT INTO cash_count_denomination_lines(attempt_id,denomination_value,quantity) "
                        + "SELECT id,1000,-1 FROM cash_count_attempts WHERE idempotency_key='blind-attempt-1'"));

        assertRejected(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_count_attempts(session_id,attempt_no,counted_total,"
                            + "counted_by_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000801',2,10000,?,'blind-attempt-2')",
                    actorId);
            Long attemptId = jdbc.queryForObject(
                    "SELECT id FROM cash_count_attempts WHERE idempotency_key='blind-attempt-2'", Long.class);
            int[] onlyEight = {10000, 5000, 1000, 500, 100, 50, 10, 5};
            for (int value : onlyEight) {
                jdbc.update("INSERT INTO cash_count_denomination_lines(attempt_id,denomination_value,quantity) "
                        + "VALUES (?,?,?)", attemptId, value, value == 10000 ? 1 : 0);
            }
        }));

        assertRejected(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_count_attempts(session_id,attempt_no,counted_total,"
                            + "counted_by_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000801',3,9999,?,'blind-attempt-3')",
                    actorId);
            Long attemptId = jdbc.queryForObject(
                    "SELECT id FROM cash_count_attempts WHERE idempotency_key='blind-attempt-3'", Long.class);
            int[] values = {10000, 5000, 1000, 500, 100, 50, 10, 5, 1};
            for (int value : values) {
                jdbc.update("INSERT INTO cash_count_denomination_lines(attempt_id,denomination_value,quantity) "
                        + "VALUES (?,?,?)", attemptId, value, value == 10000 ? 1 : 0);
            }
        }));
    }

    @Test
    @DisplayName("BASELINE close も同 period の session/attempt と frozen/final seq を必須にする")
    void baselineCloseRequiresCountEvidenceAndFrozenSequences() throws SQLException {
        DataSource dataSource = newDatabase("cash_baseline_evidence");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('基準額試験者','baseline-evidence','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='baseline-evidence'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-08-28',DATE '2026-08-28','DAILY','BASELINE_REQUIRED')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> jdbc.update(
                "INSERT INTO cash_close_versions(period_id,revision,state,opening_total,initial_actual_total,"
                        + "settlement_total,final_actual_total,next_opening_total,counted_by_operator_id,"
                        + "closed_by_operator_id,idempotency_key) "
                        + "VALUES (?,1,'BASELINE_CLOSED',0,1000,0,1000,1000,?,?,'baseline-without-count')",
                periodId, actor, actor)), "count_session_id");
    }

    @Test
    @DisplayName("count session root は core field の UPDATE/DELETE を拒否する")
    void countSessionRootIsImmutable() throws SQLException {
        DataSource dataSource = newDatabase("cash_session_immutable");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('盤点証拠試験者','session-immutable','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='session-immutable'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',DATE '2026-08-28',DATE '2026-08-28','DAILY','COUNTING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);
        jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,period_version_at_open,"
                        + "opened_by_operator_id,idempotency_key) VALUES "
                        + "('00000000-0000-0000-0000-000000000731',?,0,0,?,'immutable-session')",
                periodId, actor);

        assertRejectedWithMessage(() -> jdbc.update(
                "UPDATE cash_count_sessions SET status='COMPLETED' WHERE id='00000000-0000-0000-0000-000000000731'"),
                "append-only");
        assertRejectedWithMessage(() -> jdbc.update(
                "DELETE FROM cash_count_sessions WHERE id='00000000-0000-0000-0000-000000000731'"),
                "append-only");
    }

    @Test
    @DisplayName("terminal action 済み session は OPEN 扱いされず、同 period で次 session を開始できる")
    void terminalCountSessionAllowsAReplacementOpenSession() throws SQLException {
        DataSource dataSource = newDatabase("cash_session_reopen");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('再盤点試験者','session-reopen','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='session-reopen'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',DATE '2026-08-28',DATE '2026-08-28','DAILY','COUNTING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);
        tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,period_version_at_open,"
                            + "opened_by_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000734',?,0,0,?,'reopen-session-1')",
                    periodId, actor);
            jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,actor_operator_id,reason,idempotency_key) "
                            + "VALUES ('00000000-0000-0000-0000-000000000734','CANCELLED',?,'recount','reopen-cancel-1')",
                    actor);
        });

        jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,period_version_at_open,"
                        + "opened_by_operator_id,idempotency_key) VALUES "
                        + "('00000000-0000-0000-0000-000000000735',?,0,0,?,'reopen-session-2')",
                periodId, actor);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM cash_count_session_current_state WHERE period_id=? AND current_state='OPEN'",
                Integer.class, periodId)).isOne();
    }

    @Test
    @DisplayName("session terminal action は別 session の attempt を selected にできない")
    void countSessionActionRejectsAttemptFromAnotherSession() throws SQLException {
        DataSource dataSource = newDatabase("cash_session_cross_attempt");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('盤点帰属試験者','session-cross-attempt','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='session-cross-attempt'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',DATE '2026-08-28',DATE '2026-08-28','DAILY','COUNTING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,period_version_at_open,"
                            + "opened_by_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000739',?,0,0,?,'cross-session-1'),"
                            + "('00000000-0000-0000-0000-000000000740',?,0,0,?,'cross-session-2')",
                    periodId, actor, periodId, actor);
            jdbc.update("INSERT INTO cash_count_attempts(session_id,attempt_no,counted_total,"
                            + "counted_by_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000740',1,1000,?,'cross-attempt')",
                    actor);
            Long attemptId = jdbc.queryForObject(
                    "SELECT id FROM cash_count_attempts WHERE idempotency_key='cross-attempt'", Long.class);
            for (int denomination : List.of(10000, 5000, 1000, 500, 100, 50, 10, 5, 1)) {
                jdbc.update("INSERT INTO cash_count_denomination_lines(attempt_id,denomination_value,quantity) VALUES (?,?,?)",
                        attemptId, denomination, denomination == 1000 ? 1 : 0);
            }
            jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,"
                            + "actor_operator_id,reason,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000739','COMPLETED',?,?,'cross-session attempt',"
                            + "'cross-terminal')",
                    attemptId, actor);
        }), "same session");
    }

    @Test
    @DisplayName("ADJUDICATED session action は理由と同 session 向け承認を必須にする")
    void adjudicatedCountSessionRequiresReasonAndMatchingApproval() throws SQLException {
        DataSource dataSource = newDatabase("cash_session_adjudication");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('手動選択試験者','session-adjudication','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='session-adjudication'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',DATE '2026-08-28',DATE '2026-08-28','DAILY','COUNTING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);
        Long attemptId = insertCountEvidence(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000745", "adjudicated-count", 1000, 0, false);
        tx.executeWithoutResult(status -> {
            long secondAttemptId = insertCountAttempt(jdbc, actor,
                    "00000000-0000-0000-0000-000000000745", 2, 500,
                    null, "adjudicated-count-attempt-2");
            long thirdAttemptId = insertCountAttempt(jdbc, actor,
                    "00000000-0000-0000-0000-000000000745", 3, 100,
                    null, "adjudicated-count-attempt-3");
            insertNineCountLines(jdbc, secondAttemptId, 500);
            insertNineCountLines(jdbc, thirdAttemptId, 100);
        });
        jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                        + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                        + "('MANUAL_COUNT_ADJUDICATION','CASH_COUNT_SESSION',"
                        + "'00000000-0000-0000-0000-000000000745','APPROVED',?,?,"
                        + "'manual selection approved','adjudication-approval-good'),"
                        + "('MANUAL_COUNT_ADJUDICATION','CASH_COUNT_SESSION',"
                        + "'00000000-0000-0000-0000-000000000746','APPROVED',?,?,"
                        + "'wrong session approval','adjudication-approval-wrong')",
                actor, actor, actor, actor);
        Long goodApproval = jdbc.queryForObject(
                "SELECT id FROM cash_action_approvals WHERE idempotency_key='adjudication-approval-good'", Long.class);
        Long wrongApproval = jdbc.queryForObject(
                "SELECT id FROM cash_action_approvals WHERE idempotency_key='adjudication-approval-wrong'", Long.class);

        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,approval_id,"
                        + "actor_operator_id,reason,idempotency_key) VALUES "
                        + "('00000000-0000-0000-0000-000000000745','ADJUDICATED',?,?,?,?, 'adj-null')",
                attemptId, goodApproval, actor, null), "ck_cash_count_session_action_selection");
        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,approval_id,"
                        + "actor_operator_id,reason,idempotency_key) VALUES "
                        + "('00000000-0000-0000-0000-000000000745','ADJUDICATED',?,?,?,'   ','adj-blank')",
                attemptId, goodApproval, actor), "ck_cash_count_session_action_selection");
        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> jdbc.update(
                "INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,approval_id,"
                        + "actor_operator_id,reason,idempotency_key) VALUES "
                        + "('00000000-0000-0000-0000-000000000745','ADJUDICATED',?,?,?,'manual choice','adj-wrong')",
                attemptId, wrongApproval, actor)), "approved manual-count approval");

        tx.executeWithoutResult(status -> jdbc.update(
                "INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,approval_id,"
                        + "actor_operator_id,reason,idempotency_key) VALUES "
                        + "('00000000-0000-0000-0000-000000000745','ADJUDICATED',?,?,?,'manual choice','adj-good')",
                attemptId, goodApproval, actor));
        assertThat(jdbc.queryForObject(
                "SELECT current_state FROM cash_count_session_current_state "
                        + "WHERE id='00000000-0000-0000-0000-000000000745'", String.class))
                .isEqualTo("ADJUDICATED");
    }

    @Test
    @DisplayName("count CANCELLED action は NULL/空白でない監査理由を必須にする")
    void cancelledCountSessionRequiresNonblankReason() throws SQLException {
        DataSource dataSource = newDatabase("cash_count_cancel_reason");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('盤点取消理由','count-cancel-reason','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='count-cancel-reason'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',DATE '2026-10-01',DATE '2026-10-01','DAILY','COUNTING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);
        jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,period_version_at_open,"
                        + "opened_by_operator_id,idempotency_key) VALUES "
                        + "('00000000-0000-0000-0000-000000000801',?,0,0,?,'cancel-reason-session')",
                periodId, actor);

        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_count_session_actions(session_id,action_type,actor_operator_id,reason,idempotency_key) "
                        + "VALUES ('00000000-0000-0000-0000-000000000801','CANCELLED',?,NULL,'cancel-null')",
                actor), "ck_cash_count_session_action_selection");
        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_count_session_actions(session_id,action_type,actor_operator_id,reason,idempotency_key) "
                        + "VALUES ('00000000-0000-0000-0000-000000000801','CANCELLED',?,'   ','cancel-blank')",
                actor), "ck_cash_count_session_action_selection");
        tx.executeWithoutResult(status -> jdbc.update(
                "INSERT INTO cash_count_session_actions(session_id,action_type,actor_operator_id,reason,idempotency_key) "
                        + "VALUES ('00000000-0000-0000-0000-000000000801','CANCELLED',?,'operator requested recount',"
                        + "'cancel-valid')",
                actor));
    }

    @Test
    @DisplayName("close は selected attempt を指定した terminal count action がなければ commit できない")
    void closeRequiresTerminalCountActionSelectingItsAttempt() throws SQLException {
        DataSource dataSource = newDatabase("cash_close_terminal_count");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('盤点終端試験者','close-terminal-count','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='close-terminal-count'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-08-28',DATE '2026-08-28','DAILY','COUNTING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long attemptId = insertCountEvidence(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000736", "unterminated-count", 1000, 0, false);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> jdbc.update(
                "INSERT INTO cash_close_versions(period_id,revision,count_session_id,selected_attempt_id,state,opening_total,"
                        + "frozen_event_seq,final_event_seq,initial_actual_total,settlement_total,final_actual_total,"
                        + "next_opening_total,counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                        + "(?,1,'00000000-0000-0000-0000-000000000736',?,'BASELINE_CLOSED',0,0,0,1000,0,1000,1000,?,?,"
                        + "'unterminated-close')",
                periodId, attemptId, actor, actor)), "terminal count action");
    }

    @Test
    @DisplayName("drawer の settled variance close は exact case だけでなく exact settlement も必須にする")
    void dailySettledVarianceCloseRequiresExactSettlement() throws SQLException {
        DataSource dataSource = newDatabase("cash_close_settlement");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('差額決済試験者','close-settlement','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='close-settlement'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-08-28',DATE '2026-08-28','DAILY','VARIANCE_PENDING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long attemptId = insertCountEvidence(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000737", "settlement-count", 900, 0, 1000L, true);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,state,"
                            + "opening_total,frozen_event_seq,final_event_seq,frozen_expected_total,initial_actual_total,"
                            + "original_variance,settlement_total,final_actual_total,final_difference,next_opening_total,"
                            + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                            + "(?,?,1,'00000000-0000-0000-0000-000000000737',?,'CLOSED_VARIANCE_SETTLED',1000,0,0,"
                            + "1000,900,-100,100,1000,0,1000,?,?,'settled-without-settlement')",
                    closeId, periodId, attemptId, actor, actor);
            jdbc.update("INSERT INTO cash_variance_cases(account_code,period_id,close_version_id,kind,original_expected,"
                            + "initial_actual,original_variance) "
                            + "VALUES ('PURCHASE_DRAWER',?,?,'SHORTAGE',1000,900,-100)",
                    periodId, closeId);
            jdbc.update("UPDATE cash_control_periods SET state='CLOSED_VARIANCE_SETTLED',active_close_version_id=? WHERE id=?",
                    closeId, periodId);
        }), "exact settlement and TEMP_SETTLED");
    }

    @Test
    @DisplayName("SAFE close は available loose を A0/next opening とし、sealed は controlled total にだけ足す")
    void safeCloseKeepsRestrictedSealedCashOutOfSpendableOpening() throws SQLException {
        DataSource dataSource = newDatabase("cash_safe_close_semantics");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('SAFE締試験者','safe-close','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='safe-close'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('SAFE_RESERVE',DATE '2026-08-01',DATE '2026-08-31','MONTHLY','BASELINE_REQUIRED')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='SAFE_RESERVE'", Long.class);
        Long attemptId = insertCountEvidence(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000738", "safe-close-count", 1000, 0, null, true);
        Long custodyHorizon = jdbc.queryForObject(
                "SELECT frozen_custody_seq FROM cash_count_sessions WHERE id="
                        + "'00000000-0000-0000-0000-000000000738'", Long.class);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> jdbc.update(
                "INSERT INTO cash_close_versions(period_id,revision,count_session_id,selected_attempt_id,state,opening_total,"
                        + "frozen_event_seq,final_event_seq,frozen_custody_seq,initial_actual_total,settlement_total,final_actual_total,"
                        + "next_opening_total,loose_cash_total,sealed_verified_total,counted_by_operator_id,"
                        + "closed_by_operator_id,idempotency_key) VALUES "
                        + "(?,1,'00000000-0000-0000-0000-000000000738',?,'BASELINE_CLOSED',0,0,0,?,1000,0,1000,1000,"
                        + "1500,0,?,?,'safe-close-adds-sealed')",
                periodId, attemptId, custodyHorizon, actor, actor)), "available loose cash");

        tx.executeWithoutResult(status -> {
            Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,state,opening_total,"
                            + "frozen_event_seq,final_event_seq,frozen_custody_seq,initial_actual_total,settlement_total,final_actual_total,"
                            + "next_opening_total,loose_cash_total,sealed_verified_total,counted_by_operator_id,"
                            + "closed_by_operator_id,idempotency_key) VALUES "
                            + "(?,?,1,'00000000-0000-0000-0000-000000000738',?,'BASELINE_CLOSED',0,0,0,?,1000,0,1000,1000,"
                            + "1000,0,?,?,'safe-close-exact')",
                    closeId, periodId, attemptId, custodyHorizon, actor, actor);
            jdbc.update("UPDATE cash_control_periods SET state='BASELINE_CLOSED',active_close_version_id=? WHERE id=?",
                    closeId, periodId);
        });
        Map<String, Object> close = jdbc.queryForMap(
                "SELECT initial_actual_total,next_opening_total,loose_cash_total,sealed_verified_total,"
                        + "loose_cash_total+sealed_verified_total AS controlled_total "
                        + "FROM cash_close_versions WHERE idempotency_key='safe-close-exact'");
        assertThat((BigDecimal) close.get("initial_actual_total")).isEqualByComparingTo("1000");
        assertThat((BigDecimal) close.get("next_opening_total")).isEqualByComparingTo("1000");
        assertThat((BigDecimal) close.get("controlled_total")).isEqualByComparingTo("1000");
    }

    @Test
    @DisplayName("CLOSED_OK は NULL variance facts を SQL UNKNOWN ですり抜けさせない")
    void closedOkRejectsNullVarianceFacts() throws SQLException {
        DataSource dataSource = newDatabase("cash_close_null_variance");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('NULL差額締試験','close-null-variance','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='close-null-variance'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-10-04',DATE '2026-10-04','DAILY','COUNTING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long attemptId = insertCountEvidence(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000808", "close-null-variance", 1000, 0, 1000L, true);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,state,"
                            + "opening_total,frozen_event_seq,final_event_seq,frozen_expected_total,initial_actual_total,"
                            + "original_variance,settlement_total,final_actual_total,final_difference,next_opening_total,"
                            + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                            + "(?,?,1,'00000000-0000-0000-0000-000000000808',?,'CLOSED_OK',1000,0,0,1000,1000,"
                            + "NULL,0,1000,NULL,1000,?,?,'close-null-variance-close')",
                    closeId, periodId, attemptId, actor, actor);
            jdbc.update("UPDATE cash_control_periods SET state='CLOSED_OK',active_close_version_id=? WHERE id=?",
                    closeId, periodId);
        }), "ck_cash_close_final_difference");
    }

    @Test
    @DisplayName("period identity は immutable、計画済み state/pointer/version/updated_at だけ更新できる")
    void cashControlPeriodProtectsIdentityFields() throws SQLException {
        DataSource dataSource = newDatabase("cash_period_identity");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('期間ID試験','period-identity','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='period-identity'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-10-10',DATE '2026-10-10','DAILY','COUNTING')");
        Long sourcePeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long attemptId = insertCountEvidence(tx, jdbc, actor, sourcePeriod,
                "00000000-0000-0000-0000-000000000809", "period-identity", 1000, 0, null, true);

        Long sourceClose = tx.execute(status -> {
            Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,state,"
                            + "opening_total,frozen_event_seq,final_event_seq,initial_actual_total,settlement_total,"
                            + "final_actual_total,next_opening_total,counted_by_operator_id,closed_by_operator_id,"
                            + "idempotency_key) VALUES "
                            + "(?,?,1,'00000000-0000-0000-0000-000000000809',?,'BASELINE_CLOSED',0,0,0,1000,0,"
                            + "1000,1000,?,?,'period-identity-close')",
                    closeId, sourcePeriod, attemptId, actor, actor);
            jdbc.update("UPDATE cash_control_periods SET state='BASELINE_CLOSED',active_close_version_id=?,"
                            + "version=version+1,updated_at=now()+interval '1 second' WHERE id=?",
                    closeId, sourcePeriod);
            return closeId;
        });
        assertThat(jdbc.queryForObject(
                "SELECT version FROM cash_control_periods WHERE id=?", Long.class, sourcePeriod)).isEqualTo(1L);

        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state,"
                        + "opened_from_close_version_id) VALUES "
                        + "('PURCHASE_DRAWER',DATE '2026-10-11',DATE '2026-10-11','DAILY','COUNTING',?)",
                sourceClose);
        Long dependentPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE period_start=DATE '2026-10-11'", Long.class);

        assertRejectedWithMessage(() -> jdbc.update(
                "UPDATE cash_control_periods SET account_code='PETTY_CASH' WHERE id=?", sourcePeriod),
                "period identity fields are immutable");
        assertRejectedWithMessage(() -> jdbc.update(
                "UPDATE cash_control_periods SET period_start=DATE '2026-10-09',period_end=DATE '2026-10-09' WHERE id=?",
                sourcePeriod), "period identity fields are immutable");
        assertRejectedWithMessage(() -> jdbc.update(
                "UPDATE cash_control_periods SET cadence='MONTHLY' WHERE id=?", sourcePeriod),
                "period identity fields are immutable");
        assertRejectedWithMessage(() -> jdbc.update(
                "UPDATE cash_control_periods SET opened_from_close_version_id=NULL WHERE id=?", dependentPeriod),
                "period identity fields are immutable");
        assertRejectedWithMessage(() -> jdbc.update(
                "UPDATE cash_control_periods SET created_at=created_at+interval '1 second' WHERE id=?", sourcePeriod),
                "period identity fields are immutable");
    }

    @Test
    @DisplayName("period の active close は同 period、opened-from close は同口座の過去 period に限る")
    void periodClosePointersCannotCrossPeriodOrAccount() throws SQLException {
        DataSource dataSource = newDatabase("cash_period_close_pointers");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('期間参照試験者','period-close-pointers','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='period-close-pointers'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) VALUES "
                + "('PURCHASE_DRAWER',DATE '2026-08-27',DATE '2026-08-27','DAILY','COUNTING'),"
                + "('PETTY_CASH',DATE '2026-08-27',DATE '2026-08-27','DAILY','COUNTING')");
        Long previousPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER' "
                        + "AND period_start=DATE '2026-08-27'", Long.class);
        Long otherAccountPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);

        long previousClose = insertBaselineClose(tx, jdbc, actor, previousPeriod,
                "00000000-0000-0000-0000-000000000741", "pointer-previous");
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state,"
                        + "opened_from_close_version_id) VALUES "
                        + "('PURCHASE_DRAWER',DATE '2026-08-28',DATE '2026-08-28','DAILY','COUNTING',?)",
                previousClose);
        Long currentPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER' "
                        + "AND period_start=DATE '2026-08-28'", Long.class);
        long currentClose = insertBaselineClose(tx, jdbc, actor, currentPeriod,
                "00000000-0000-0000-0000-000000000742", "pointer-current");
        long otherAccountClose = insertBaselineClose(tx, jdbc, actor, otherAccountPeriod,
                "00000000-0000-0000-0000-000000000743", "pointer-other-account");

        tx.executeWithoutResult(status -> {
            jdbc.update("UPDATE cash_control_periods SET active_close_version_id=? WHERE id=?",
                    previousClose, previousPeriod);
            jdbc.update("UPDATE cash_control_periods SET active_close_version_id=? WHERE id=?",
                    currentClose, currentPeriod);
        });

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> jdbc.update(
                "UPDATE cash_control_periods SET active_close_version_id=? WHERE id=?",
                previousClose, currentPeriod)), "active latest close");
        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state,"
                        + "opened_from_close_version_id) VALUES "
                        + "('PURCHASE_DRAWER',DATE '2026-08-29',DATE '2026-08-29','DAILY','COUNTING',?)",
                otherAccountClose), "active latest terminal close of an earlier same-account period");

        Long revisedAttempt = insertCountEvidence(tx, jdbc, actor, previousPeriod,
                "00000000-0000-0000-0000-000000000774", "pointer-source-revision-count",
                1000, 0, null, true);
        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            Long revisedClose = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,previous_close_version_id,count_session_id,"
                            + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,initial_actual_total,"
                            + "settlement_total,final_actual_total,next_opening_total,counted_by_operator_id,"
                            + "closed_by_operator_id,idempotency_key) VALUES "
                            + "(?,?,2,?,'00000000-0000-0000-0000-000000000774',?,'BASELINE_CLOSED',1000,0,0,1000,0,"
                            + "1000,1000,?,?,'pointer-source-revision-close')",
                    revisedClose, previousPeriod, previousClose, revisedAttempt, actor, actor);
            jdbc.update("UPDATE cash_control_periods SET active_close_version_id=? WHERE id=?",
                    revisedClose, previousPeriod);
        }), "active latest terminal close of an earlier same-account period");
    }

    @Test
    @DisplayName("SAFE open variance は合成 settlement で解消できない")
    void safeOpenVarianceRejectsSyntheticSettlement() throws SQLException {
        DataSource dataSource = newDatabase("cash_safe_synthetic_settlement");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('SAFE差額試験者','safe-synthetic-settlement','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='safe-synthetic-settlement'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('SAFE_RESERVE',DATE '2026-08-01',DATE '2026-08-31','MONTHLY','VARIANCE_PENDING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='SAFE_RESERVE'", Long.class);
        Long caseId = insertSafeOpenVarianceCase(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000744", "safe-synthetic");
        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,variance_case_id,"
                            + "idempotency_key,actor_operator_id) VALUES "
                            + "('BANK_TO_SAFE_IN',DATE '2026-08-28',100,'TEST','bank-borrowed-case',?,?,?)",
                    caseId, "bank-borrowed-case", actor);
            Long eventId = jdbc.queryForObject(
                    "SELECT id FROM cash_events WHERE idempotency_key='bank-borrowed-case'", Long.class);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) "
                    + "VALUES (?,'SAFE_RESERVE',100,TRUE)", eventId);
        }), "ck_cash_event_variance_reference");
        long unrelatedEvent = insertSinglePostingEvent(tx, jdbc, actor,
                "BANK_TO_SAFE_IN", "safe-synthetic-bank", "safe-synthetic-bank",
                "SAFE_RESERVE", 100, true);

        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_variance_settlements(variance_case_id,settlement_type,amount,event_id,case_action_id,"
                        + "cash_handler_operator_id,approved_by_operator_id,reason,idempotency_key) "
                        + "VALUES (?,'SAFE_VARIANCE_RESOLUTION',1,?,0,?,?,'synthetic resolution','safe-synthetic')",
                caseId, unrelatedEvent, actor, actor), "ck_cash_variance_settlement_type");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                            + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                            + "('VARIANCE_SETTLEMENT','CASH_VARIANCE_CASE',?,'APPROVED',?,?,"
                            + "'SAFE cannot be temporarily settled','safe-temp-approval')",
                    caseId.toString(), actor, actor);
            Long approval = jdbc.queryForObject(
                    "SELECT id FROM cash_action_approvals WHERE idempotency_key='safe-temp-approval'", Long.class);
            jdbc.update("INSERT INTO cash_variance_case_actions(variance_case_id,action_type,approval_id,"
                            + "actor_operator_id,reason,idempotency_key) VALUES "
                            + "(?,'TEMP_SETTLED',?,?,'SAFE cannot be temporarily settled','safe-temp-action')",
                    caseId, approval, actor);
        }), "SAFE variance case cannot use TEMP_SETTLED");
        assertRejectedWithMessage(() -> insertProviderRefund(tx, jdbc, actor, caseId,
                "safe-provider-refund", 100), "daily SHORTAGE");
    }

    @Test
    @DisplayName("overage seal は exact case/amount/drawer OUT/envelope/settlement を一 transaction で記録する")
    void overageSealIsAtomicRestrictedCustodyWithoutSafePosting() throws SQLException {
        DataSource dataSource = newDatabase("cash_overage_seal");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('過剰封印試験者','overage-seal','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='overage-seal'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-08-28',DATE '2026-08-28','DAILY','VARIANCE_PENDING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long attemptId = insertCountEvidence(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000732", "overage-count", 1100, 0, 1000L, true);
        insertOverageSeal(tx, jdbc, actor, periodId, attemptId,
                "00000000-0000-0000-0000-000000000732", "overage-seal",
                "PURCHASE_DRAWER", 100, null);

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM cash_postings WHERE account_code='SAFE_RESERVE'", Integer.class)).isZero();
        assertThat(jdbc.queryForObject(
                "SELECT amount FROM restricted_cash_envelopes WHERE seal_no='SEAL-overage-seal'",
                BigDecimal.class)).isEqualByComparingTo("100");
        Long envelopeId = jdbc.queryForObject(
                "SELECT id FROM restricted_cash_envelopes WHERE seal_no='SEAL-overage-seal'", Long.class);
        Long caseId = jdbc.queryForObject(
                "SELECT variance_case_id FROM restricted_cash_envelopes WHERE id=?", Long.class, envelopeId);
        assertRejectedWithMessage(() -> jdbc.update(
                "UPDATE cash_variance_cases SET status='RESOLVED' WHERE id=?", caseId), "append-only");
        assertRejectedWithMessage(() -> jdbc.update(
                "DELETE FROM restricted_cash_envelopes WHERE id=?", envelopeId), "append-only");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,envelope_id,"
                            + "idempotency_key,actor_operator_id) VALUES "
                            + "('SEALED_RELEASE_TO_SAFE_IN',DATE '2026-08-28',100,'ENVELOPE','release-without-action',?,?,?)",
                    envelopeId, "event-release-without-action", actor);
            Long releaseEventId = jdbc.queryForObject(
                    "SELECT id FROM cash_events WHERE idempotency_key='event-release-without-action'", Long.class);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) "
                    + "VALUES (?,'SAFE_RESERVE',100,TRUE)", releaseEventId);
        }), "exact envelope action");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,envelope_id,"
                            + "idempotency_key,actor_operator_id) VALUES "
                            + "('SEALED_RELEASE_TO_SAFE_IN',DATE '2026-08-28',90,'ENVELOPE','release-wrong-amount',?,?,?)",
                    envelopeId, "event-release-wrong-amount", actor);
            Long releaseEventId = jdbc.queryForObject(
                    "SELECT id FROM cash_events WHERE idempotency_key='event-release-wrong-amount'", Long.class);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) "
                    + "VALUES (?,'SAFE_RESERVE',90,TRUE)", releaseEventId);
            jdbc.update("INSERT INTO restricted_cash_envelope_actions(envelope_id,action_type,amount,event_id,"
                            + "actor_operator_id,approved_by_operator_id,reason,idempotency_key) VALUES "
                            + "(?,'RELEASED_TO_AVAILABLE',90,?,?,?,'wrong amount','release-wrong-amount')",
                    envelopeId, releaseEventId, actor, actor);
        }), "exactly match envelope amount");

        tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,envelope_id,"
                            + "idempotency_key,actor_operator_id) VALUES "
                            + "('SEALED_RELEASE_TO_SAFE_IN',DATE '2026-08-28',100,'ENVELOPE','release-exact',?,?,?)",
                    envelopeId, "event-release-exact", actor);
            Long releaseEventId = jdbc.queryForObject(
                    "SELECT id FROM cash_events WHERE idempotency_key='event-release-exact'", Long.class);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) "
                    + "VALUES (?,'SAFE_RESERVE',100,TRUE)", releaseEventId);
            jdbc.update("INSERT INTO restricted_cash_envelope_actions(envelope_id,action_type,amount,event_id,"
                            + "actor_operator_id,approved_by_operator_id,reason,idempotency_key) VALUES "
                            + "(?,'RELEASED_TO_AVAILABLE',100,?,?,?,'release exact amount','release-exact')",
                    envelopeId, releaseEventId, actor, actor);
        });
        assertThat(jdbc.queryForObject(
                "SELECT current_state FROM restricted_cash_envelope_current_state WHERE id=?",
                String.class, envelopeId)).isEqualTo("RELEASED");
        assertThat(jdbc.queryForObject(
                "SELECT sum(signed_amount) FROM cash_postings WHERE account_code='SAFE_RESERVE'",
                BigDecimal.class)).isEqualByComparingTo("100");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,envelope_id,"
                            + "idempotency_key,actor_operator_id) VALUES "
                            + "('SEALED_RELEASE_TO_SAFE_IN',DATE '2026-08-28',100,'ENVELOPE','release-replay',?,?,?)",
                    envelopeId, "event-release-replay", actor);
            Long replayEventId = jdbc.queryForObject(
                    "SELECT id FROM cash_events WHERE idempotency_key='event-release-replay'", Long.class);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) "
                    + "VALUES (?,'SAFE_RESERVE',100,TRUE)", replayEventId);
            jdbc.update("INSERT INTO restricted_cash_envelope_actions(envelope_id,action_type,amount,event_id,"
                            + "actor_operator_id,approved_by_operator_id,reason,idempotency_key) VALUES "
                            + "(?,'RELEASED_TO_AVAILABLE',100,?,?,?,'different idempotency replay','release-replay')",
                    envelopeId, replayEventId, actor, actor);
        }), "uk_restricted_envelope_effective_action");
    }

    @Test
    @DisplayName("overage settlement は wrong account/amount/case を commit 時に拒否する")
    void overageSettlementRejectsWrongAccountAmountAndCase() throws SQLException {
        DataSource dataSource = newDatabase("cash_overage_wrong_links");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('多款誤参照試験者','overage-wrong-links','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='overage-wrong-links'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) VALUES "
                + "('PURCHASE_DRAWER',DATE '2026-08-28',DATE '2026-08-28','DAILY','VARIANCE_PENDING'),"
                + "('SAFE_RESERVE',DATE '2026-08-01',DATE '2026-08-31','MONTHLY','VARIANCE_PENDING')");
        Long drawerPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long safePeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='SAFE_RESERVE'", Long.class);
        Long drawerAttempt = insertCountEvidence(tx, jdbc, actor, drawerPeriod,
                "00000000-0000-0000-0000-000000000747", "wrong-overage-count", 1100, 0, 1000L, true);
        Long otherCase = insertSafeOpenVarianceCase(tx, jdbc, actor, safePeriod,
                "00000000-0000-0000-0000-000000000748", "wrong-overage-other-case");

        assertRejectedWithMessage(() -> insertOverageSeal(tx, jdbc, actor, drawerPeriod, drawerAttempt,
                "00000000-0000-0000-0000-000000000747", "wrong-account",
                "PETTY_CASH", 100, null), "exact");
        assertRejectedWithMessage(() -> insertOverageSeal(tx, jdbc, actor, drawerPeriod, drawerAttempt,
                "00000000-0000-0000-0000-000000000747", "wrong-amount",
                "PURCHASE_DRAWER", 99, null), "exact");
        assertRejectedWithMessage(() -> insertOverageSeal(tx, jdbc, actor, drawerPeriod, drawerAttempt,
                "00000000-0000-0000-0000-000000000747", "wrong-case",
                "PURCHASE_DRAWER", 100, otherCase), "exact");
    }

    @Test
    @DisplayName("SAFE の承認済み外部出金を負の operating posting として記録できる")
    void safeExternalCashOutIsAnExplicitEventType() throws SQLException {
        DataSource dataSource = newDatabase("cash_safe_external_out");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('外部出金試験者','safe-out','ADMIN',TRUE)");
        Long actorId = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='safe-out'", Long.class);

        long eventId = insertSinglePostingEvent(tx, jdbc, actorId,
                "SAFE_EXTERNAL_OUT", "bank-withdrawal-1", "idem-safe-out-1",
                "SAFE_RESERVE", -3000, true);

        assertThat(jdbc.queryForObject(
                "SELECT signed_amount FROM cash_postings WHERE event_id=?", BigDecimal.class, eventId))
                .isEqualByComparingTo("-3000");
    }

    @Test
    @DisplayName("atomic transfer は transfer と event の actor が一致しなければ commit できない")
    void transferRequiresSameActor() throws SQLException {
        DataSource dataSource = newDatabase("cash_transfer_actor");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('調拨者A','transfer-actor-a','ADMIN',TRUE),('調拨者B','transfer-actor-b','ADMIN',TRUE)");
        Long actorA = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='transfer-actor-a'", Long.class);
        Long actorB = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='transfer-actor-b'", Long.class);

        assertRejectedWithMessage(() -> insertTransfer(tx, jdbc,
                "00000000-0000-0000-0000-000000000721", "actor-mismatch",
                "SAFE_RESERVE", "PURCHASE_DRAWER", 16666,
                "2026-08-28", "2026-08-28", actorA, actorB, true), "actor");
    }

    @Test
    @DisplayName("atomic transfer は transfer と event の business date が一致しなければ commit できない")
    void transferRequiresSameBusinessDate() throws SQLException {
        DataSource dataSource = newDatabase("cash_transfer_same_date");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('調拨日試験者','transfer-date-match','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='transfer-date-match'", Long.class);

        assertRejectedWithMessage(() -> insertTransfer(tx, jdbc,
                "00000000-0000-0000-0000-000000000722", "date-mismatch",
                "SAFE_RESERVE", "PETTY_CASH", 16666,
                "2026-08-27", "2026-08-28", actor, actor, true), "business date");
    }

    @Test
    @DisplayName("atomic transfer は零枚も含む九面額を明示し、合計が amount と一致する")
    void transferRequiresAllNineDenominationsAndAllowsExplicitZero() throws SQLException {
        DataSource dataSource = newDatabase("cash_transfer_denominations");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('九面額試験者','transfer-nine','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='transfer-nine'", Long.class);

        insertTransfer(tx, jdbc, "00000000-0000-0000-0000-000000000723", "nine-explicit",
                "SAFE_RESERVE", "PURCHASE_DRAWER", 1000,
                "2026-08-28", "2026-08-28", actor, actor, true);

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM cash_event_denomination_lines l JOIN cash_events e ON e.id=l.event_id "
                        + "WHERE e.source_id='nine-explicit'", Integer.class)).isEqualTo(9);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM cash_event_denomination_lines l JOIN cash_events e ON e.id=l.event_id "
                        + "WHERE e.source_id='nine-explicit' AND l.quantity=0", Integer.class)).isEqualTo(8);
    }

    @Test
    @DisplayName("atomic transfer は九面額の一項でも欠ければ commit できない")
    void transferRejectsIncompleteDenominations() throws SQLException {
        DataSource dataSource = newDatabase("cash_transfer_incomplete");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('不足面額試験者','transfer-incomplete','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='transfer-incomplete'", Long.class);

        assertRejectedWithMessage(() -> insertTransfer(tx, jdbc,
                "00000000-0000-0000-0000-000000000724", "incomplete-denominations",
                "SAFE_RESERVE", "PURCHASE_DRAWER", 1000,
                "2026-08-28", "2026-08-28", actor, actor, false), "nine denomination");
    }

    @Test
    @DisplayName("custody handover は confirmed/cancelled/emergency の終端を一つしか持てない")
    void custodyHandoverHasOneMutuallyExclusiveTerminalOutcome() throws SQLException {
        DataSource dataSource = newDatabase("cash_custody_terminal");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('引渡者','custody-out','ADMIN',TRUE),('受取者','custody-in','ADMIN',TRUE)");
        Long outgoing = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='custody-out'", Long.class);
        Long incoming = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='custody-in'", Long.class);
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", outgoing);
        tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_custody_handovers(id,account_code,outgoing_operator_id,"
                            + "proposed_incoming_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000725','PURCHASE_DRAWER',?,?,?)",
                    outgoing, incoming, "custody-terminal");
            jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id="
                    + "'00000000-0000-0000-0000-000000000725' WHERE account_code='PURCHASE_DRAWER'");
            jdbc.update("INSERT INTO cash_custody_handover_actions(handover_id,action_type,actor_operator_id,idempotency_key) "
                            + "VALUES ('00000000-0000-0000-0000-000000000725','CONFIRMED',?,?)",
                    incoming, "custody-confirmed");
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=?,pending_custody_handover_id=NULL "
                    + "WHERE account_code='PURCHASE_DRAWER'", incoming);
        });

        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_custody_handover_actions(handover_id,action_type,actor_operator_id,reason,idempotency_key) "
                        + "VALUES ('00000000-0000-0000-0000-000000000725','CANCELLED',?,'second terminal',?)",
                outgoing, "custody-cancelled"), "uk_cash_custody_action");
    }

    @Test
    @DisplayName("atomic transfer の業務日は DB default で補わず server 入力を必須にする")
    void transferBusinessDateHasNoDatabaseDefault() throws SQLException {
        DataSource dataSource = newDatabase("cash_transfer_date");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES ('日付試験者','transfer-date','ADMIN',TRUE)");
        Long actorId = jdbc.queryForObject("SELECT id FROM operators WHERE login_code='transfer-date'", Long.class);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_transfers(id,from_account,to_account,amount,actor_operator_id,idempotency_key) "
                    + "VALUES ('00000000-0000-0000-0000-000000000711','SAFE_RESERVE','PURCHASE_DRAWER',1000,?,'transfer-no-date')", actorId);
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,transfer_id,idempotency_key,actor_operator_id) "
                    + "VALUES ('INTERNAL_TRANSFER',DATE '2026-08-28',1000,'TRANSFER','no-date',"
                    + "'00000000-0000-0000-0000-000000000711','event-transfer-no-date',?)", actorId);
            Long eventId = jdbc.queryForObject(
                    "SELECT id FROM cash_events WHERE idempotency_key='event-transfer-no-date'", Long.class);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) VALUES "
                    + "(?,'SAFE_RESERVE',-1000,TRUE),(?,'PURCHASE_DRAWER',1000,TRUE)", eventId, eventId);
            jdbc.update("INSERT INTO cash_event_denomination_lines(event_id,denomination_value,quantity) VALUES (?,1000,1)", eventId);
        }), "business_date");
    }

    @Test
    @DisplayName("SAFE close は実在する全 SEALED envelope を袋単位で検証しなければ commit できない")
    void safeCloseCannotInventRestrictedCashWithoutEnvelopeProof() throws SQLException {
        DataSource dataSource = newDatabase("cash_safe_close_envelope_proof");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('SAFE袋検証者','safe-envelope-proof','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='safe-envelope-proof'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('SAFE_RESERVE',DATE '2026-08-01',DATE '2026-08-31','MONTHLY','BASELINE_REQUIRED')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='SAFE_RESERVE'", Long.class);
        Long attemptId = insertCountEvidence(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000751", "safe-phantom-proof", 1000, 0, null, true);
        Long custodyHorizon = jdbc.queryForObject(
                "SELECT frozen_custody_seq FROM cash_count_sessions WHERE id="
                        + "'00000000-0000-0000-0000-000000000751'", Long.class);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> jdbc.update(
                "INSERT INTO cash_close_versions(period_id,revision,count_session_id,selected_attempt_id,state,"
                        + "opening_total,frozen_event_seq,final_event_seq,frozen_custody_seq,initial_actual_total,settlement_total,"
                        + "final_actual_total,next_opening_total,loose_cash_total,sealed_verified_total,"
                        + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                        + "(?,1,'00000000-0000-0000-0000-000000000751',?,'BASELINE_CLOSED',0,0,0,?,1000,0,1000,"
                        + "1000,1000,500,?,?,'safe-phantom-close')",
                periodId, attemptId, custodyHorizon, actor, actor)), "sealed total");
    }

    @Test
    @DisplayName("SAFE close は frozen custody horizon の exact multi-bag set を固定し、後日の release でも旧証拠を保つ")
    void safeCloseFreezesExactEnvelopeSetAndPreservesHistoricalProof() throws SQLException {
        DataSource dataSource = newDatabase("cash_safe_close_exact_bags");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('袋集合検証者','safe-bag-set','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='safe-bag-set'", Long.class);

        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) VALUES "
                + "('PURCHASE_DRAWER',DATE '2026-08-28',DATE '2026-08-28','DAILY','VARIANCE_PENDING'),"
                + "('PETTY_CASH',DATE '2026-08-28',DATE '2026-08-28','DAILY','VARIANCE_PENDING')");
        Long drawerPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long pettyPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);
        Long drawerAttempt = insertCountEvidence(tx, jdbc, actor, drawerPeriod,
                "00000000-0000-0000-0000-000000000761", "safe-bag-drawer-count",
                1100, 0, 1000L, true);
        Long pettyAttempt = insertCountEvidence(tx, jdbc, actor, pettyPeriod,
                "00000000-0000-0000-0000-000000000762", "safe-bag-petty-count",
                1100, 0, 1000L, true);
        insertOverageSeal(tx, jdbc, actor, drawerPeriod, drawerAttempt,
                "00000000-0000-0000-0000-000000000761", "safe-bag-drawer",
                "PURCHASE_DRAWER", 100, null);
        insertOverageSeal(tx, jdbc, actor, pettyPeriod, pettyAttempt,
                "00000000-0000-0000-0000-000000000762", "safe-bag-petty",
                "PETTY_CASH", 100, null);
        List<Long> envelopes = jdbc.queryForList(
                "SELECT id FROM restricted_cash_envelopes ORDER BY id", Long.class);
        assertThat(envelopes).hasSize(2);

        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('SAFE_RESERVE',DATE '2026-08-01',DATE '2026-08-31','MONTHLY','BASELINE_REQUIRED')");
        Long safePeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='SAFE_RESERVE'", Long.class);
        String session = "00000000-0000-0000-0000-000000000763";
        Long attempt = insertCountEvidence(tx, jdbc, actor, safePeriod, session,
                "safe-bag-close-count", 1000, 0, null, true);

        assertRejectedWithMessage(() -> insertSafeBaselineCloseWithProof(tx, jdbc, actor, safePeriod, attempt,
                session, "safe-bag-missing", 100, List.of(envelopes.get(0)), List.of(100L)),
                "exact eligible SEALED envelope set");
        assertRejectedWithMessage(() -> insertSafeBaselineCloseWithProof(tx, jdbc, actor, safePeriod, attempt,
                session, "safe-bag-wrong-amount", 199, envelopes, List.of(100L, 99L)),
                "wrong-amount bag");
        assertRejectedWithMessage(() -> insertSafeBaselineCloseWithProof(tx, jdbc, actor, safePeriod, attempt,
                session, "safe-bag-wrong-scalar", 199, envelopes, List.of(100L, 100L)),
                "sealed total");

        long safeClose = insertSafeBaselineCloseWithProof(tx, jdbc, actor, safePeriod, attempt,
                session, "safe-bag-exact", 200, envelopes, List.of(100L, 100L));
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM cash_close_envelope_verifications WHERE close_version_id=?",
                Integer.class, safeClose)).isEqualTo(2);
        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_close_envelope_verifications(close_version_id,envelope_id,verified_amount,"
                        + "verified_by_operator_id) VALUES (?,?,100,?)",
                safeClose, envelopes.get(0), actor), "uk_cash_close_envelope_verification");

        Long drawerClose = jdbc.queryForObject(
                "SELECT id FROM cash_close_versions WHERE idempotency_key='safe-bag-drawer-close'", Long.class);
        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_close_envelope_verifications(close_version_id,envelope_id,verified_amount,"
                        + "verified_by_operator_id) VALUES (?,?,100,?)",
                drawerClose, envelopes.get(0), actor), "Daily cash close");

        releaseEnvelope(tx, jdbc, actor, envelopes.get(0), 100, "safe-bag-release");
        assertThat(jdbc.queryForObject(
                "SELECT current_state FROM restricted_cash_envelope_current_state WHERE id=?",
                String.class, envelopes.get(0))).isEqualTo("RELEASED");
        assertThat(jdbc.queryForObject(
                "SELECT sum(verified_amount) FROM cash_close_envelope_verifications WHERE close_version_id=?",
                BigDecimal.class, safeClose)).isEqualByComparingTo("200");

        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('SAFE_RESERVE',DATE '2026-09-01',DATE '2026-09-30','MONTHLY','BASELINE_REQUIRED')");
        Long nextSafePeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='SAFE_RESERVE' "
                        + "AND period_start=DATE '2026-09-01'", Long.class);
        String nextSession = "00000000-0000-0000-0000-000000000764";
        Long nextAttempt = insertCountEvidence(tx, jdbc, actor, nextSafePeriod, nextSession,
                "safe-bag-next-count", 1000, 1, null, true);
        assertRejectedWithMessage(() -> insertSafeBaselineCloseWithProof(tx, jdbc, actor, nextSafePeriod,
                nextAttempt, nextSession, "safe-bag-released", 100,
                List.of(envelopes.get(0)), List.of(100L)), "ineligible");
    }

    @Test
    @DisplayName("盲盤は前二回の面額 vector が違えば二回だけで COMPLETED にできない")
    void blindCountCannotCompleteAfterTwoDifferentVectors() throws SQLException {
        DataSource dataSource = newDatabase("cash_blind_two_different");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('盲盤二回差異','blind-two-different','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='blind-two-different'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-08-29',DATE '2026-08-29','DAILY','COUNTING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,period_version_at_open,"
                            + "opened_by_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000752',?,0,0,?,'blind-different-session')",
                    periodId, actor);
            long first = insertCountAttempt(jdbc, actor,
                    "00000000-0000-0000-0000-000000000752", 1, 1000,
                    "caller-vector-a", "blind-different-attempt-1");
            long second = insertCountAttempt(jdbc, actor,
                    "00000000-0000-0000-0000-000000000752", 2, 500,
                    "caller-vector-b", "blind-different-attempt-2");
            insertNineCountLines(jdbc, first, 1000);
            insertNineCountLines(jdbc, second, 500);
            jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,"
                            + "actor_operator_id,reason,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000752','COMPLETED',?,?,'incorrect early selection',"
                            + "'blind-different-completed')",
                    first, actor);
        }), "third attempt");
    }

    @Test
    @DisplayName("盲盤 policy は E 一致・二回一致・第三回一致を受理し、gap/nonmatching/adjudication bypass を拒否する")
    void blindCountPolicyUsesDatabaseNineDenominationVectors() throws SQLException {
        DataSource dataSource = newDatabase("cash_blind_policy_matrix");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('盲盤矩陣','blind-policy-matrix','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='blind-policy-matrix'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-08-31',DATE '2026-08-31','DAILY','COUNTING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);

        insertCountEvidence(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000765", "blind-one-e-match",
                1000, 0, 1000L, true);
        insertCountEvidence(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000766", "blind-two-vector-match",
                900, 0, 1000L, true);
        tx.executeWithoutResult(status -> {
            String session = "00000000-0000-0000-0000-000000000767";
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,frozen_expected_total,"
                            + "period_version_at_open,opened_by_operator_id,idempotency_key) VALUES "
                            + "(?::uuid,?,0,1000,0,?,'blind-third-match-session')",
                    session, periodId, actor);
            long first = insertCountAttempt(jdbc, actor, session, 1, 900, null, "blind-third-match-1");
            long second = insertCountAttempt(jdbc, actor, session, 2, 800, null, "blind-third-match-2");
            long third = insertCountAttempt(jdbc, actor, session, 3, 900, null, "blind-third-match-3");
            insertNineCountLines(jdbc, first, 900);
            insertNineCountLines(jdbc, second, 800);
            insertNineCountLines(jdbc, third, 900);
            jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,"
                            + "actor_operator_id,reason,idempotency_key) VALUES "
                            + "(?::uuid,'COMPLETED',?,?,'third matches first','blind-third-match-completed')",
                    session, third, actor);
        });

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            String session = "00000000-0000-0000-0000-000000000768";
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,frozen_expected_total,"
                            + "period_version_at_open,opened_by_operator_id,idempotency_key) VALUES "
                            + "(?::uuid,?,0,1000,0,?,'blind-gap-session')", session, periodId, actor);
            long third = insertCountAttempt(jdbc, actor, session, 3, 1000, null, "blind-gap-attempt-3");
            insertNineCountLines(jdbc, third, 1000);
        }), "contiguous attempt numbers from 1");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            String session = "00000000-0000-0000-0000-000000000769";
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,frozen_expected_total,"
                            + "period_version_at_open,opened_by_operator_id,idempotency_key) VALUES "
                            + "(?::uuid,?,0,1000,0,?,'blind-nonmatching-session')", session, periodId, actor);
            long first = insertCountAttempt(jdbc, actor, session, 1, 900, null, "blind-nonmatching-1");
            long second = insertCountAttempt(jdbc, actor, session, 2, 800, null, "blind-nonmatching-2");
            long third = insertCountAttempt(jdbc, actor, session, 3, 900, null, "blind-nonmatching-3");
            insertNineCountLines(jdbc, first, 900);
            insertNineCountLines(jdbc, second, 800);
            insertNineCountLines(jdbc, third, 900);
            jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,"
                            + "actor_operator_id,reason,idempotency_key) VALUES "
                            + "(?::uuid,'COMPLETED',?,?,'select nonmatching vector','blind-nonmatching-completed')",
                    session, second, actor);
        }), "database-matching denomination vector");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            String session = "00000000-0000-0000-0000-000000000770";
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,frozen_expected_total,"
                            + "period_version_at_open,opened_by_operator_id,idempotency_key) VALUES "
                            + "(?::uuid,?,0,1000,0,?,'blind-adjud-match-session')", session, periodId, actor);
            long first = insertCountAttempt(jdbc, actor, session, 1, 900, null, "blind-adjud-match-1");
            long second = insertCountAttempt(jdbc, actor, session, 2, 800, null, "blind-adjud-match-2");
            long third = insertCountAttempt(jdbc, actor, session, 3, 900, null, "blind-adjud-match-3");
            insertNineCountLines(jdbc, first, 900);
            insertNineCountLines(jdbc, second, 800);
            insertNineCountLines(jdbc, third, 900);
            jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                            + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                            + "('MANUAL_COUNT_ADJUDICATION','CASH_COUNT_SESSION',?,'APPROVED',?,?,"
                            + "'not actually all different','blind-adjud-match-approval')",
                    session, actor, actor);
            Long approval = jdbc.queryForObject(
                    "SELECT id FROM cash_action_approvals WHERE idempotency_key='blind-adjud-match-approval'", Long.class);
            jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,approval_id,"
                            + "actor_operator_id,reason,idempotency_key) VALUES "
                            + "(?::uuid,'ADJUDICATED',?,?,?,'invalid matching-pair adjudication','blind-adjud-match-action')",
                    session, first, approval, actor);
        }), "pairwise-distinct denomination vectors");
    }

    @Test
    @DisplayName("count attempt の status と vector hash は caller が決定できない")
    void countAttemptRootRejectsCallerLifecycleAndVectorIdentity() throws SQLException {
        DataSource dataSource = newDatabase("cash_attempt_initial_only");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('attempt初期値','attempt-initial-only','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='attempt-initial-only'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',DATE '2026-08-29',DATE '2026-08-29','DAILY','COUNTING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);
        jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,period_version_at_open,"
                        + "opened_by_operator_id,idempotency_key) VALUES "
                        + "('00000000-0000-0000-0000-000000000753',?,0,0,?,'attempt-initial-session')",
                periodId, actor);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_count_attempts(session_id,attempt_no,status,counted_total,"
                            + "counted_by_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000753',1,'REJECTED',1000,?,"
                            + "'attempt-forged-status')",
                    actor);
            Long attemptId = jdbc.queryForObject(
                    "SELECT id FROM cash_count_attempts WHERE idempotency_key='attempt-forged-status'", Long.class);
            insertNineCountLines(jdbc, attemptId, 1000);
        }), "ck_cash_count_attempt_initial_only");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_count_attempts(session_id,attempt_no,status,counted_total,"
                            + "counted_by_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000753',1,'SUPERSEDED',1000,?,"
                            + "'attempt-forged-superseded')",
                    actor);
            Long attemptId = jdbc.queryForObject(
                    "SELECT id FROM cash_count_attempts WHERE idempotency_key='attempt-forged-superseded'", Long.class);
            insertNineCountLines(jdbc, attemptId, 1000);
        }), "ck_cash_count_attempt_initial_only");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_count_attempts(session_id,attempt_no,counted_total,"
                            + "denomination_vector_hash,counted_by_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000753',1,1000,'caller-forged',?,"
                            + "'attempt-forged-hash')",
                    actor);
            Long attemptId = jdbc.queryForObject(
                    "SELECT id FROM cash_count_attempts WHERE idempotency_key='attempt-forged-hash'", Long.class);
            insertNineCountLines(jdbc, attemptId, 1000);
        }), "hash_server_derived");
    }

    @Test
    @DisplayName("daily settled close は exact TEMP_SETTLED action なしでは commit できない")
    void dailySettledCloseRequiresTypedTemporarySettlementAction() throws SQLException {
        DataSource dataSource = newDatabase("cash_close_temp_action");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('一時処理証拠','temp-action-proof','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='temp-action-proof'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-08-29',DATE '2026-08-29','DAILY','VARIANCE_PENDING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long attemptId = insertCountEvidence(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000754", "temp-action-count", 1100, 0, 1000L, true);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,state,"
                            + "opening_total,frozen_event_seq,final_event_seq,frozen_expected_total,initial_actual_total,"
                            + "original_variance,settlement_total,final_actual_total,final_difference,next_opening_total,"
                            + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                            + "(?,?,1,'00000000-0000-0000-0000-000000000754',?,'CLOSED_VARIANCE_SETTLED',1000,0,0,"
                            + "1000,1100,100,100,1000,0,1000,?,?,'temp-action-missing-close')",
                    closeId, periodId, attemptId, actor, actor);
            jdbc.update("INSERT INTO cash_variance_cases(account_code,period_id,close_version_id,kind,original_expected,"
                            + "initial_actual,original_variance) VALUES "
                            + "('PURCHASE_DRAWER',?,?,'OVERAGE',1000,1100,100)",
                    periodId, closeId);
            jdbc.update("UPDATE cash_control_periods SET state='CLOSED_VARIANCE_SETTLED',active_close_version_id=? WHERE id=?",
                    closeId, periodId);
        }), "TEMP_SETTLED");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            Long caseId = jdbc.queryForObject("SELECT nextval('cash_variance_cases_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,state,"
                            + "opening_total,frozen_event_seq,final_event_seq,frozen_expected_total,initial_actual_total,"
                            + "original_variance,settlement_total,final_actual_total,final_difference,next_opening_total,"
                            + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                            + "(?,?,1,'00000000-0000-0000-0000-000000000754',?,'CLOSED_VARIANCE_SETTLED',1000,0,0,"
                            + "1000,1100,100,100,1000,0,1000,?,?,'temp-action-without-settlement-close')",
                    closeId, periodId, attemptId, actor, actor);
            jdbc.update("INSERT INTO cash_variance_cases(id,account_code,period_id,close_version_id,kind,"
                            + "original_expected,initial_actual,original_variance) VALUES "
                            + "(?,'PURCHASE_DRAWER',?,?,'OVERAGE',1000,1100,100)",
                    caseId, periodId, closeId);
            jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                            + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                            + "('VARIANCE_SETTLEMENT','CASH_VARIANCE_CASE',?,'APPROVED',?,?,"
                            + "'missing owned settlement','temp-action-without-settlement-approval')",
                    caseId.toString(), actor, actor);
            Long approval = jdbc.queryForObject(
                    "SELECT id FROM cash_action_approvals WHERE idempotency_key='temp-action-without-settlement-approval'",
                    Long.class);
            jdbc.update("INSERT INTO cash_variance_case_actions(variance_case_id,action_type,approval_id,"
                            + "actor_operator_id,reason,idempotency_key) VALUES "
                            + "(?,'TEMP_SETTLED',?,?,'missing owned settlement','temp-action-without-settlement-action')",
                    caseId, approval, actor);
            jdbc.update("UPDATE cash_control_periods SET state='CLOSED_VARIANCE_SETTLED',active_close_version_id=? WHERE id=?",
                    closeId, periodId);
        }), "TEMP_SETTLED");
    }

    @Test
    @DisplayName("LIABILITY_DECIDED は NULL decision を三値論理ですり抜けさせない")
    void liabilityDecisionCannotBeNull() throws SQLException {
        DataSource dataSource = newDatabase("cash_liability_null");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('責任判断NULL試験','liability-null','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='liability-null'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-10-02',DATE '2026-10-02','DAILY','VARIANCE_PENDING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long caseId = insertShortageTopup(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000802", "liability-null");
        jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                        + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                        + "('VARIANCE_LIABILITY','CASH_VARIANCE_CASE',?,'APPROVED',?,?,"
                        + "'liability decision reviewed','liability-null-decision-approval')",
                caseId.toString(), actor, actor);
        Long approval = jdbc.queryForObject(
                "SELECT id FROM cash_action_approvals WHERE idempotency_key='liability-null-decision-approval'", Long.class);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> jdbc.update(
                "INSERT INTO cash_variance_case_actions(variance_case_id,action_type,approval_id,liability_decision,"
                        + "actor_operator_id,reason,idempotency_key) VALUES "
                        + "(?,'LIABILITY_DECIDED',?,NULL,?,'liability decision reviewed','liability-null-action')",
                caseId, approval, actor)), "ck_cash_variance_case_action_evidence");
    }

    @Test
    @DisplayName("RESOLVED は NULL resolution code を三値論理ですり抜けさせない")
    void resolutionCodeCannotBeNull() throws SQLException {
        DataSource dataSource = newDatabase("cash_resolution_null");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('解決コードNULL試験','resolution-null','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='resolution-null'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',DATE '2026-10-02',DATE '2026-10-02','DAILY','VARIANCE_PENDING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);
        Long caseId = insertShortageTopup(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000803", "resolution-null");
        jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                        + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                        + "('VARIANCE_RESOLUTION','CASH_VARIANCE_CASE',?,'APPROVED',?,?,"
                        + "'resolution reviewed','resolution-null-action-approval')",
                caseId.toString(), actor, actor);
        Long approval = jdbc.queryForObject(
                "SELECT id FROM cash_action_approvals WHERE idempotency_key='resolution-null-action-approval'", Long.class);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> jdbc.update(
                "INSERT INTO cash_variance_case_actions(variance_case_id,action_type,approval_id,resolution_code,"
                        + "actor_operator_id,reason,idempotency_key) VALUES "
                        + "(?,'RESOLVED',?,NULL,?,'resolution reviewed','resolution-null-action')",
                caseId, approval, actor)), "ck_cash_variance_case_action_evidence");
    }

    @Test
    @DisplayName("top-up/refund provider は NULL/空白を拒否し operator または名称を受理する")
    void providerIdentityIsTwoValuedAndSupportsOperatorOrName() throws SQLException {
        DataSource dataSource = newDatabase("cash_provider_identity");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('資金提供者形式試験','provider-identity','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='provider-identity'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) VALUES "
                + "('PURCHASE_DRAWER',DATE '2026-10-03',DATE '2026-10-03','DAILY','VARIANCE_PENDING'),"
                + "('PETTY_CASH',DATE '2026-10-03',DATE '2026-10-03','DAILY','VARIANCE_PENDING')");
        Long drawerPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long pettyPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);

        assertRejectedWithMessage(() -> insertShortageTopup(tx, jdbc, actor, drawerPeriod,
                "00000000-0000-0000-0000-000000000804", "provider-null", null, null),
                "ck_cash_variance_settlement_provider");
        assertRejectedWithMessage(() -> insertShortageTopup(tx, jdbc, actor, drawerPeriod,
                "00000000-0000-0000-0000-000000000805", "provider-blank", null, "   "),
                "ck_cash_variance_settlement_provider");

        Long operatorCase = insertShortageTopup(tx, jdbc, actor, drawerPeriod,
                "00000000-0000-0000-0000-000000000806", "provider-operator", actor, null);
        Long nameCase = insertShortageTopup(tx, jdbc, actor, pettyPeriod,
                "00000000-0000-0000-0000-000000000807", "provider-name", null, "External Cash Provider");
        insertProviderRefund(tx, jdbc, actor, nameCase, "provider-name-refund", 100,
                true, null, "External Cash Provider");
        assertThat(jdbc.queryForObject(
                "SELECT funds_provider_operator_id FROM cash_variance_settlements "
                        + "WHERE variance_case_id=? AND settlement_type='SHORTAGE_TOPUP'",
                Long.class, operatorCase)).isEqualTo(actor);
        assertThat(jdbc.queryForObject(
                "SELECT funds_provider_name FROM cash_variance_settlements "
                        + "WHERE variance_case_id=? AND settlement_type='PROVIDER_REFUND'",
                String.class, nameCase)).isEqualTo("External Cash Provider");
    }

    @Test
    @DisplayName("cash approval の理由は NULL/空白を拒否し監査可能な文言を受理する")
    void actionApprovalRequiresNonblankReason() throws SQLException {
        DataSource dataSource = newDatabase("cash_approval_reason");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('承認理由試験','approval-reason','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='approval-reason'", Long.class);

        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                        + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                        + "('FUND_MANAGEMENT','TEST','approval-null','APPROVED',?,?,NULL,'approval-null')",
                actor, actor), "reason");
        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                        + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                        + "('FUND_MANAGEMENT','TEST','approval-blank','APPROVED',? ,?,'   ','approval-blank')",
                actor, actor), "ck_cash_action_approval_reason");
        jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                        + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                        + "('FUND_MANAGEMENT','TEST','approval-valid','APPROVED',?,?,"
                        + "'dual control reviewed','approval-valid')",
                actor, actor);
    }

    @Test
    @DisplayName("PROVIDER_REFUND は OVERAGE case に紐付けられない")
    void providerRefundRejectsOverageCase() throws SQLException {
        DataSource dataSource = newDatabase("cash_refund_overage");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('返金反例','refund-overage','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='refund-overage'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-08-30',DATE '2026-08-30','DAILY','VARIANCE_PENDING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long attemptId = insertCountEvidence(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000755", "refund-overage-count", 1100, 0, 1000L, true);
        insertOverageSeal(tx, jdbc, actor, periodId, attemptId,
                "00000000-0000-0000-0000-000000000755", "refund-overage-seal",
                "PURCHASE_DRAWER", 100, null);
        Long caseId = jdbc.queryForObject(
                "SELECT id FROM cash_variance_cases WHERE account_code='PURCHASE_DRAWER'", Long.class);

        assertRejectedWithMessage(() -> insertProviderRefund(tx, jdbc, actor, caseId,
                "refund-overage-invalid", 100), "daily SHORTAGE");

        tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                            + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                            + "('VARIANCE_LIABILITY','CASH_VARIANCE_CASE',?,'APPROVED',?,?,"
                            + "'operator accepted liability','refund-overage-decided-approval')",
                    caseId.toString(), actor, actor);
            Long approval = jdbc.queryForObject(
                    "SELECT id FROM cash_action_approvals WHERE idempotency_key='refund-overage-decided-approval'",
                    Long.class);
            jdbc.update("INSERT INTO cash_variance_case_actions(variance_case_id,action_type,approval_id,"
                            + "liability_decision,liable_operator_id,actor_operator_id,reason,idempotency_key) VALUES "
                            + "(?,'LIABILITY_DECIDED',?,'DECIDED',?,?,"
                            + "'operator accepted liability','refund-overage-decided-action')",
                    caseId, approval, actor, actor);
        });
        Map<String, Object> decided = jdbc.queryForMap(
                "SELECT liability_decision,decided_liable_operator_id,liability_decided_by_operator_id "
                        + "FROM cash_variance_case_current_state WHERE id=?", caseId);
        assertThat(decided.get("liability_decision")).isEqualTo("DECIDED");
        assertThat(((Number) decided.get("decided_liable_operator_id")).longValue()).isEqualTo(actor);
        assertThat(((Number) decided.get("liability_decided_by_operator_id")).longValue()).isEqualTo(actor);
    }

    @Test
    @DisplayName("PROVIDER_REFUND は daily shortage の同一 provider/amount/NOT_LIABLE resolution だけを一度受理する")
    void providerRefundRequiresExactTopupProviderAndResolvedLiability() throws SQLException {
        DataSource dataSource = newDatabase("cash_provider_refund_matrix");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('立替提供者','refund-provider','ADMIN',TRUE),"
                + "('別提供者','refund-wrong-provider','ADMIN',TRUE)");
        Long provider = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='refund-provider'", Long.class);
        Long wrongProvider = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='refund-wrong-provider'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PURCHASE_DRAWER',DATE '2026-09-01',DATE '2026-09-01','DAILY','VARIANCE_PENDING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long caseId = insertShortageTopup(tx, jdbc, provider, periodId,
                "00000000-0000-0000-0000-000000000771", "refund-valid-topup");

        assertThat(jdbc.queryForObject(
                "SELECT current_state FROM cash_variance_case_current_state WHERE id=?",
                String.class, caseId)).isEqualTo("TEMP_SETTLED");
        assertRejectedWithMessage(() -> insertProviderRefund(tx, jdbc, provider, caseId,
                "refund-unresolved-liability", 100, false), "NOT_LIABLE evidence");
        assertRejectedWithMessage(() -> insertProviderRefund(tx, jdbc, provider, caseId,
                "refund-wrong-amount", 99), "earlier exact top-up");
        assertRejectedWithMessage(() -> insertProviderRefund(tx, jdbc, wrongProvider, caseId,
                "refund-wrong-provider", 100), "same provider");

        insertProviderRefund(tx, jdbc, provider, caseId, "refund-valid", 100);
        Map<String, Object> resolved = jdbc.queryForMap(
                "SELECT current_state,liability_decision,resolution_code "
                        + "FROM cash_variance_case_current_state WHERE id=?", caseId);
        assertThat(resolved.get("current_state")).isEqualTo("RESOLVED");
        assertThat(resolved.get("liability_decision")).isEqualTo("NOT_LIABLE");
        assertThat(resolved.get("resolution_code")).isEqualTo("PROVIDER_REFUNDED");
        assertThat(jdbc.queryForObject(
                "SELECT sum(signed_amount) FROM cash_postings WHERE account_code='SAFE_RESERVE'",
                BigDecimal.class)).isEqualByComparingTo("-100");

        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,variance_case_id,"
                        + "idempotency_key,actor_operator_id) VALUES "
                        + "('VARIANCE_PROVIDER_REFUND_OUT',DATE '2026-09-01',100,'VARIANCE_REFUND',"
                        + "'refund-duplicate',?,'refund-duplicate-event',?)",
                caseId, provider), "uk_cash_provider_refund_business_action");
        Long actionId = jdbc.queryForObject(
                "SELECT id FROM cash_variance_case_actions WHERE variance_case_id=? AND action_type='RESOLVED'",
                Long.class, caseId);
        assertRejectedWithMessage(() -> jdbc.update(
                "UPDATE cash_variance_case_actions SET resolution_code='ALTERED' WHERE id=?", actionId),
                "append-only");
    }

    @Test
    @DisplayName("latest close revision は同 transaction で period active pointer を更新しなければならない")
    void laterCloseRevisionCannotLeaveActivePointerStale() throws SQLException {
        DataSource dataSource = newDatabase("cash_close_pointer_stale");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('改訂指針','revision-pointer','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='revision-pointer'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',DATE '2026-08-30',DATE '2026-08-30','DAILY','COUNTING')");
        Long periodId = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);
        Long firstClose = insertBaselineClose(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000756", "pointer-revision-one");
        jdbc.update("UPDATE cash_control_periods SET state='BASELINE_CLOSED',active_close_version_id=? WHERE id=?",
                firstClose, periodId);
        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> jdbc.update(
                "UPDATE cash_control_periods SET active_close_version_id=NULL WHERE id=?", periodId)),
                "must atomically maintain its active latest close");
        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> jdbc.update(
                "UPDATE cash_control_periods SET state='CLOSED_OK' WHERE id=?", periodId)),
                "must atomically maintain its active latest close");
        Long secondAttempt = insertCountEvidence(tx, jdbc, actor, periodId,
                "00000000-0000-0000-0000-000000000757", "pointer-revision-two-count", 1000, 0, null, true);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> jdbc.update(
                "INSERT INTO cash_close_versions(period_id,revision,previous_close_version_id,count_session_id,"
                        + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,initial_actual_total,"
                        + "settlement_total,final_actual_total,next_opening_total,counted_by_operator_id,"
                        + "closed_by_operator_id,idempotency_key) VALUES "
                        + "(?,2,?,'00000000-0000-0000-0000-000000000757',?,'BASELINE_CLOSED',1000,0,0,1000,0,"
                        + "1000,1000,?,?,'pointer-revision-two-close')",
                periodId, firstClose, secondAttempt, actor, actor)), "active latest close");

        tx.executeWithoutResult(status -> {
            Long secondClose = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,previous_close_version_id,count_session_id,"
                            + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,initial_actual_total,"
                            + "settlement_total,final_actual_total,next_opening_total,counted_by_operator_id,"
                            + "closed_by_operator_id,idempotency_key) VALUES "
                            + "(?,?,2,?,'00000000-0000-0000-0000-000000000757',?,'BASELINE_CLOSED',1000,0,0,1000,0,"
                            + "1000,1000,?,?,'pointer-revision-two-atomic')",
                    secondClose, periodId, firstClose, secondAttempt, actor, actor);
            jdbc.update("UPDATE cash_control_periods SET active_close_version_id=? WHERE id=?", secondClose, periodId);
        });
        assertThat(jdbc.queryForObject(
                "SELECT revision FROM cash_close_versions WHERE id=(SELECT active_close_version_id "
                        + "FROM cash_control_periods WHERE id=?)", Integer.class, periodId)).isEqualTo(2);
    }

    @Test
    @DisplayName("terminal action と later attempt は session row lock で両開始順とも直列化する")
    void countTerminalAndAttemptUseTheSameSessionLockInBothOrders() throws Exception {
        DataSource dataSource = newDatabase("cash_count_concurrency");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('盤点並行試験','count-concurrency','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='count-concurrency'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) VALUES "
                + "('PETTY_CASH',DATE '2026-10-20',DATE '2026-10-20','DAILY','COUNTING'),"
                + "('PURCHASE_DRAWER',DATE '2026-10-20',DATE '2026-10-20','DAILY','COUNTING')");
        Long terminalFirstPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);
        Long attemptFirstPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long terminalFirstAttempt = insertCountEvidence(tx, jdbc, actor, terminalFirstPeriod,
                "00000000-0000-0000-0000-000000000810", "terminal-first", 1000, 0, 1000L, false);
        Long attemptFirstAttempt = insertCountEvidence(tx, jdbc, actor, attemptFirstPeriod,
                "00000000-0000-0000-0000-000000000811", "attempt-first", 1000, 0, 1000L, false);

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try (Connection terminalConnection = dataSource.getConnection();
             Connection laterAttemptConnection = dataSource.getConnection()) {
            configureConcurrentTransaction(terminalConnection);
            configureConcurrentTransaction(laterAttemptConnection);
            JdbcTemplate terminalJdbc = jdbcFor(terminalConnection);
            JdbcTemplate laterAttemptJdbc = jdbcFor(laterAttemptConnection);
            int terminalPid = backendPid(terminalJdbc);
            int laterAttemptPid = backendPid(laterAttemptJdbc);
            terminalJdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,"
                            + "actor_operator_id,reason,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000810','COMPLETED',?,?,'expected matched',"
                            + "'terminal-first-action')",
                    terminalFirstAttempt, actor);

            CountDownLatch started = new CountDownLatch(1);
            Future<Boolean> laterAttemptCommitted = executor.submit(() -> {
                started.countDown();
                try {
                    long attemptId = insertCountAttempt(laterAttemptJdbc, actor,
                            "00000000-0000-0000-0000-000000000810", 2, 500,
                            null, "terminal-first-later-attempt");
                    insertNineCountLines(laterAttemptJdbc, attemptId, 500);
                    laterAttemptJdbc.execute("SET CONSTRAINTS ALL IMMEDIATE");
                    laterAttemptConnection.commit();
                    return true;
                } catch (RuntimeException | SQLException expected) {
                    laterAttemptConnection.rollback();
                    return false;
                }
            });
            assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
            assertBlockedBy(dataSource, laterAttemptPid, terminalPid);
            terminalConnection.commit();
            assertThat(laterAttemptCommitted.get(10, TimeUnit.SECONDS)).isFalse();
        } finally {
            executor.shutdownNow();
        }
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM cash_count_attempts WHERE session_id="
                        + "'00000000-0000-0000-0000-000000000810'", Integer.class)).isOne();
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM cash_count_session_actions WHERE session_id="
                        + "'00000000-0000-0000-0000-000000000810'", Integer.class)).isOne();

        ExecutorService reverseExecutor = Executors.newSingleThreadExecutor();
        try (Connection attemptConnection = dataSource.getConnection();
             Connection terminalConnection = dataSource.getConnection()) {
            configureConcurrentTransaction(attemptConnection);
            configureConcurrentTransaction(terminalConnection);
            JdbcTemplate attemptJdbc = jdbcFor(attemptConnection);
            JdbcTemplate terminalJdbc = jdbcFor(terminalConnection);
            int attemptPid = backendPid(attemptJdbc);
            int terminalPid = backendPid(terminalJdbc);
            long secondAttempt = insertCountAttempt(attemptJdbc, actor,
                    "00000000-0000-0000-0000-000000000811", 2, 500,
                    null, "attempt-first-second-attempt");
            insertNineCountLines(attemptJdbc, secondAttempt, 500);

            CountDownLatch started = new CountDownLatch(1);
            Future<Boolean> terminalCommitted = reverseExecutor.submit(() -> {
                started.countDown();
                try {
                    terminalJdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,"
                                    + "actor_operator_id,reason,idempotency_key) VALUES "
                                    + "('00000000-0000-0000-0000-000000000811','COMPLETED',?,?,'stale expected match',"
                                    + "'attempt-first-terminal')",
                            attemptFirstAttempt, actor);
                    terminalJdbc.execute("SET CONSTRAINTS ALL IMMEDIATE");
                    terminalConnection.commit();
                    return true;
                } catch (RuntimeException | SQLException expected) {
                    terminalConnection.rollback();
                    return false;
                }
            });
            assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
            assertBlockedBy(dataSource, terminalPid, attemptPid);
            attemptConnection.commit();
            assertThat(terminalCommitted.get(10, TimeUnit.SECONDS)).isFalse();
        } finally {
            reverseExecutor.shutdownNow();
        }
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM cash_count_attempts WHERE session_id="
                        + "'00000000-0000-0000-0000-000000000811'", Integer.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM cash_count_session_actions WHERE session_id="
                        + "'00000000-0000-0000-0000-000000000811'", Integer.class)).isZero();
    }

    @Test
    @DisplayName("close revision と opened-from dependent は source period lock で両開始順とも直列化する")
    void closeRevisionAndDependentPeriodUseTheSameSourceLockInBothOrders() throws Exception {
        DataSource dataSource = newDatabase("cash_pointer_concurrency");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('期間並行試験','period-concurrency','ADMIN',TRUE)");
        Long actor = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='period-concurrency'", Long.class);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) VALUES "
                + "('PURCHASE_DRAWER',DATE '2026-10-21',DATE '2026-10-21','DAILY','COUNTING'),"
                + "('PETTY_CASH',DATE '2026-10-21',DATE '2026-10-21','DAILY','COUNTING')");
        Long revisionFirstPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'", Long.class);
        Long dependentFirstPeriod = jdbc.queryForObject(
                "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH'", Long.class);
        long revisionFirstClose = insertBaselineClose(tx, jdbc, actor, revisionFirstPeriod,
                "00000000-0000-0000-0000-000000000812", "revision-first-r1");
        long dependentFirstClose = insertBaselineClose(tx, jdbc, actor, dependentFirstPeriod,
                "00000000-0000-0000-0000-000000000813", "dependent-first-r1");
        long revisionFirstAttempt = insertCountEvidence(tx, jdbc, actor, revisionFirstPeriod,
                "00000000-0000-0000-0000-000000000814", "revision-first-r2", 1000, 0, null, true);
        long dependentFirstAttempt = insertCountEvidence(tx, jdbc, actor, dependentFirstPeriod,
                "00000000-0000-0000-0000-000000000815", "dependent-first-r2", 1000, 0, null, true);

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try (Connection revisionConnection = dataSource.getConnection();
             Connection dependentConnection = dataSource.getConnection()) {
            configureConcurrentTransaction(revisionConnection);
            configureConcurrentTransaction(dependentConnection);
            JdbcTemplate revisionJdbc = jdbcFor(revisionConnection);
            JdbcTemplate dependentJdbc = jdbcFor(dependentConnection);
            int revisionPid = backendPid(revisionJdbc);
            int dependentPid = backendPid(dependentJdbc);
            insertSecondBaselineRevision(revisionJdbc, revisionFirstPeriod, revisionFirstClose,
                    "00000000-0000-0000-0000-000000000814", revisionFirstAttempt,
                    actor, "revision-first-r2-close");

            CountDownLatch started = new CountDownLatch(1);
            Future<Boolean> dependentCommitted = executor.submit(() -> {
                started.countDown();
                try {
                    dependentJdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,"
                                    + "state,opened_from_close_version_id) VALUES "
                                    + "('PURCHASE_DRAWER',DATE '2026-10-22',DATE '2026-10-22','DAILY','COUNTING',?)",
                            revisionFirstClose);
                    dependentJdbc.execute("SET CONSTRAINTS ALL IMMEDIATE");
                    dependentConnection.commit();
                    return true;
                } catch (RuntimeException | SQLException expected) {
                    dependentConnection.rollback();
                    return false;
                }
            });
            assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
            assertBlockedBy(dataSource, dependentPid, revisionPid);
            revisionConnection.commit();
            assertThat(dependentCommitted.get(10, TimeUnit.SECONDS)).isFalse();
        } finally {
            executor.shutdownNow();
        }
        assertThat(jdbc.queryForObject(
                "SELECT revision FROM cash_close_versions WHERE id=(SELECT active_close_version_id "
                        + "FROM cash_control_periods WHERE id=?)", Integer.class, revisionFirstPeriod)).isEqualTo(2);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER' "
                        + "AND period_start=DATE '2026-10-22'", Integer.class)).isZero();

        ExecutorService reverseExecutor = Executors.newSingleThreadExecutor();
        try (Connection dependentConnection = dataSource.getConnection();
             Connection revisionConnection = dataSource.getConnection()) {
            configureConcurrentTransaction(dependentConnection);
            configureConcurrentTransaction(revisionConnection);
            JdbcTemplate dependentJdbc = jdbcFor(dependentConnection);
            JdbcTemplate revisionJdbc = jdbcFor(revisionConnection);
            int dependentPid = backendPid(dependentJdbc);
            int revisionPid = backendPid(revisionJdbc);
            dependentJdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state,"
                            + "opened_from_close_version_id) VALUES "
                            + "('PETTY_CASH',DATE '2026-10-22',DATE '2026-10-22','DAILY','COUNTING',?)",
                    dependentFirstClose);

            CountDownLatch started = new CountDownLatch(1);
            Future<Boolean> revisionCommitted = reverseExecutor.submit(() -> {
                started.countDown();
                try {
                    insertSecondBaselineRevision(revisionJdbc, dependentFirstPeriod, dependentFirstClose,
                            "00000000-0000-0000-0000-000000000815", dependentFirstAttempt,
                            actor, "dependent-first-r2-close");
                    revisionJdbc.execute("SET CONSTRAINTS ALL IMMEDIATE");
                    revisionConnection.commit();
                    return true;
                } catch (RuntimeException | SQLException expected) {
                    revisionConnection.rollback();
                    return false;
                }
            });
            assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
            assertBlockedBy(dataSource, revisionPid, dependentPid);
            dependentConnection.commit();
            assertThat(revisionCommitted.get(10, TimeUnit.SECONDS)).isFalse();
        } finally {
            reverseExecutor.shutdownNow();
        }
        assertThat(jdbc.queryForObject(
                "SELECT revision FROM cash_close_versions WHERE id=(SELECT active_close_version_id "
                        + "FROM cash_control_periods WHERE id=?)", Integer.class, dependentFirstPeriod)).isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM cash_control_periods dependent "
                        + "JOIN cash_close_versions source ON source.id=dependent.opened_from_close_version_id "
                        + "JOIN cash_control_periods source_period ON source_period.id=source.period_id "
                        + "WHERE dependent.account_code='PETTY_CASH' "
                        + "AND dependent.period_start=DATE '2026-10-22' "
                        + "AND source_period.active_close_version_id=source.id", Integer.class)).isOne();
    }

    @Test
    @DisplayName("PostgreSQL autocommit runner で V59 から V60 script を実行できる")
    void v60ScriptExecutesWithPostgresStatementAutocommit() throws SQLException {
        DataSource dataSource = newDatabase("cash_v60_autocommit");
        flyway(dataSource, "59").migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        String database = jdbc.queryForObject("SELECT current_database()", String.class);
        String containerScript = "/tmp/v60-autocommit-" + database + ".sql";
        POSTGRES.copyFileToContainer(
                MountableFile.forClasspathResource("db/migration-v60/V60__three_account_cash_closing.sql"),
                containerScript);
        org.testcontainers.containers.Container.ExecResult result;
        try {
            result = POSTGRES.execInContainer(
                    "psql", "-v", "ON_ERROR_STOP=1", "-U", POSTGRES.getUsername(),
                    "-d", database, "-f", containerScript);
        } catch (Exception exception) {
            throw new IllegalStateException(exception);
        }
        assertThat(result.getExitCode()).as(result.getStderr()).isZero();
        assertThat(tableExists(jdbc, "cash_close_versions")).isTrue();
        assertThat(columnExists(jdbc, "daily_cash_counts", "yen_2000")).isFalse();
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM pg_tables WHERE tablename IN "
                        + "('v60_legacy_cash_originals','v60_legacy_cash_totals')", Integer.class)).isZero();
    }

    @Test
    @DisplayName("custody CONFIRMED は proposed incoming 本人以外を actor にできない")
    void custodyConfirmationRejectsThirdPartyActor() throws SQLException {
        DataSource dataSource = newDatabase("cash_custody_actor");
        flyway(dataSource, null).migrate();
        JdbcTemplate jdbc = new JdbcTemplate(dataSource);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        jdbc.update("INSERT INTO operators (name,login_code,role,active) VALUES "
                + "('引渡本人','custody-actor-out','ADMIN',TRUE),"
                + "('受取本人','custody-actor-in','ADMIN',TRUE),"
                + "('第三者','custody-actor-third','ADMIN',TRUE)");
        Long outgoing = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='custody-actor-out'", Long.class);
        Long incoming = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='custody-actor-in'", Long.class);
        Long third = jdbc.queryForObject(
                "SELECT id FROM operators WHERE login_code='custody-actor-third'", Long.class);

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code='PURCHASE_DRAWER'", outgoing);
            jdbc.update("INSERT INTO cash_custody_handovers(id,account_code,outgoing_operator_id,"
                            + "proposed_incoming_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000758','PURCHASE_DRAWER',?,?,'custody-third-root')",
                    outgoing, incoming);
            jdbc.update("INSERT INTO cash_custody_handover_actions(handover_id,action_type,actor_operator_id,"
                            + "idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000758','CONFIRMED',?,'custody-third-confirm')",
                    third);
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=?,"
                    + "pending_custody_handover_id=NULL WHERE account_code='PURCHASE_DRAWER'", third);
        }), "proposed incoming operator");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code='PURCHASE_DRAWER'", outgoing);
            jdbc.update("INSERT INTO cash_custody_handovers(id,account_code,outgoing_operator_id,"
                            + "proposed_incoming_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000775','PURCHASE_DRAWER',?,?,'custody-outgoing-root')",
                    outgoing, incoming);
            jdbc.update("INSERT INTO cash_custody_handover_actions(handover_id,action_type,actor_operator_id,"
                            + "idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000775','CONFIRMED',?,'custody-outgoing-confirm')",
                    outgoing);
            jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=NULL "
                    + "WHERE account_code='PURCHASE_DRAWER'");
        }), "proposed incoming operator");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code='PURCHASE_DRAWER'", outgoing);
            jdbc.update("INSERT INTO cash_custody_handovers(id,account_code,outgoing_operator_id,"
                            + "proposed_incoming_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000776','PURCHASE_DRAWER',?,?,'custody-cancel-root')",
                    outgoing, incoming);
            jdbc.update("INSERT INTO cash_custody_handover_actions(handover_id,action_type,actor_operator_id,reason,"
                            + "idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000776','CANCELLED',?,'incoming cannot cancel',"
                            + "'custody-cancel-incoming')",
                    incoming);
            jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=NULL "
                    + "WHERE account_code='PURCHASE_DRAWER'");
        }), "outgoing operator");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code='PURCHASE_DRAWER'", outgoing);
            jdbc.update("INSERT INTO cash_custody_handovers(id,account_code,outgoing_operator_id,"
                            + "proposed_incoming_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000777','PURCHASE_DRAWER',?,?,'custody-emergency-root')",
                    outgoing, incoming);
            jdbc.update("INSERT INTO cash_custody_handover_actions(handover_id,action_type,actor_operator_id,approval_id,"
                            + "reason,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000777','EMERGENCY_TAKEOVER',?,0,"
                            + "'emergency without approval','custody-emergency-no-approval')",
                    third);
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=?,"
                    + "pending_custody_handover_id=NULL WHERE account_code='PURCHASE_DRAWER'", third);
        }), "exact approved action approval");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code='PURCHASE_DRAWER'", outgoing);
            jdbc.update("INSERT INTO cash_custody_handovers(id,account_code,outgoing_operator_id,"
                            + "proposed_incoming_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000816','PURCHASE_DRAWER',?,?,'custody-cancel-null-root')",
                    outgoing, incoming);
            jdbc.update("INSERT INTO cash_custody_handover_actions(handover_id,action_type,actor_operator_id,reason,"
                            + "idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000816','CANCELLED',?,NULL,'custody-cancel-null')",
                    outgoing);
            jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=NULL "
                    + "WHERE account_code='PURCHASE_DRAWER'");
        }), "ck_cash_custody_action_evidence");

        assertRejectedWithMessage(() -> tx.executeWithoutResult(status -> {
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code='PURCHASE_DRAWER'", outgoing);
            jdbc.update("INSERT INTO cash_custody_handovers(id,account_code,outgoing_operator_id,"
                            + "proposed_incoming_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000817','PURCHASE_DRAWER',?,?,'custody-emergency-null-root')",
                    outgoing, incoming);
            jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                            + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                            + "('EMERGENCY_CUSTODY_TAKEOVER','CASH_CUSTODY_HANDOVER',"
                            + "'00000000-0000-0000-0000-000000000817','APPROVED',?,?,"
                            + "'emergency takeover reviewed','custody-emergency-null-approval')",
                    third, outgoing);
            Long approval = jdbc.queryForObject(
                    "SELECT id FROM cash_action_approvals WHERE idempotency_key='custody-emergency-null-approval'",
                    Long.class);
            jdbc.update("INSERT INTO cash_custody_handover_actions(handover_id,action_type,actor_operator_id,approval_id,"
                            + "reason,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000817','EMERGENCY_TAKEOVER',?,?,NULL,"
                            + "'custody-emergency-null')",
                    third, approval);
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=?,"
                    + "pending_custody_handover_id=NULL WHERE account_code='PURCHASE_DRAWER'", third);
        }), "ck_cash_custody_action_evidence");

        tx.executeWithoutResult(status -> {
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code='PURCHASE_DRAWER'", outgoing);
            jdbc.update("INSERT INTO cash_custody_handovers(id,account_code,outgoing_operator_id,"
                            + "proposed_incoming_operator_id,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000818','PURCHASE_DRAWER',?,?,'custody-emergency-valid-root')",
                    outgoing, incoming);
            jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                            + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                            + "('EMERGENCY_CUSTODY_TAKEOVER','CASH_CUSTODY_HANDOVER',"
                            + "'00000000-0000-0000-0000-000000000818','APPROVED',?,?,"
                            + "'manager approved emergency custody takeover','custody-emergency-valid-approval')",
                    third, outgoing);
            Long approval = jdbc.queryForObject(
                    "SELECT id FROM cash_action_approvals WHERE idempotency_key='custody-emergency-valid-approval'",
                    Long.class);
            jdbc.update("INSERT INTO cash_custody_handover_actions(handover_id,action_type,actor_operator_id,approval_id,"
                            + "reason,idempotency_key) VALUES "
                            + "('00000000-0000-0000-0000-000000000818','EMERGENCY_TAKEOVER',?,?,"
                            + "'outgoing unavailable; manager-approved takeover','custody-emergency-valid-action')",
                    third, approval);
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=?,"
                    + "pending_custody_handover_id=NULL WHERE account_code='PURCHASE_DRAWER'", third);
        });
        assertThat(jdbc.queryForObject(
                "SELECT action_type FROM cash_custody_handover_actions WHERE handover_id="
                        + "'00000000-0000-0000-0000-000000000818'", String.class))
                .isEqualTo("EMERGENCY_TAKEOVER");
        assertThat(jdbc.queryForObject(
                "SELECT current_custodian_operator_id FROM cash_account_states "
                        + "WHERE account_code='PURCHASE_DRAWER'", Long.class)).isEqualTo(third);
        assertThat(jdbc.queryForObject(
                "SELECT pending_custody_handover_id IS NULL FROM cash_account_states "
                        + "WHERE account_code='PURCHASE_DRAWER'", Boolean.class)).isTrue();
        assertRejectedWithMessage(() -> jdbc.update(
                "INSERT INTO cash_custody_handover_actions(handover_id,action_type,actor_operator_id,reason,"
                        + "idempotency_key) VALUES "
                        + "('00000000-0000-0000-0000-000000000818','CANCELLED',?,'second terminal',"
                        + "'custody-emergency-second-terminal')",
                outgoing), "uk_cash_custody_action");
    }

    private long insertCountAttempt(JdbcTemplate jdbc, Long actor, String sessionId, int attemptNo,
                                    long countedTotal, String callerHash, String idempotencyKey) {
        jdbc.update("INSERT INTO cash_count_attempts(session_id,attempt_no,counted_total,"
                        + "counted_by_operator_id,idempotency_key) VALUES (?::uuid,?,?,?,?)",
                sessionId, attemptNo, countedTotal, actor, idempotencyKey);
        return jdbc.queryForObject(
                "SELECT id FROM cash_count_attempts WHERE idempotency_key=?", Long.class, idempotencyKey);
    }

    private void insertNineCountLines(JdbcTemplate jdbc, long attemptId, long countedTotal) {
        long remainder = countedTotal;
        for (int denomination : List.of(10000, 5000, 1000, 500, 100, 50, 10, 5, 1)) {
            int quantity = (int) (remainder / denomination);
            remainder %= denomination;
            jdbc.update("INSERT INTO cash_count_denomination_lines(attempt_id,denomination_value,quantity) VALUES (?,?,?)",
                    attemptId, denomination, quantity);
        }
    }

    private void insertProviderRefund(TransactionTemplate tx, JdbcTemplate jdbc, Long actor, Long caseId,
                                      String keyPrefix, long amount) {
        insertProviderRefund(tx, jdbc, actor, caseId, keyPrefix, amount, true, actor, null);
    }

    private void insertProviderRefund(TransactionTemplate tx, JdbcTemplate jdbc, Long actor, Long caseId,
                                      String keyPrefix, long amount, boolean includeLiabilityDecision) {
        insertProviderRefund(tx, jdbc, actor, caseId, keyPrefix, amount,
                includeLiabilityDecision, actor, null);
    }

    private void insertProviderRefund(TransactionTemplate tx, JdbcTemplate jdbc, Long actor, Long caseId,
                                      String keyPrefix, long amount, boolean includeLiabilityDecision,
                                      Long providerOperator, String providerName) {
        tx.executeWithoutResult(status -> {
            if (includeLiabilityDecision) {
                jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                                + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                                + "('VARIANCE_LIABILITY','CASH_VARIANCE_CASE',?,'APPROVED',?,?,"
                                + "'provider not liable',?)",
                        caseId.toString(), actor, actor, keyPrefix + "-liability-approval");
                Long liabilityApprovalId = jdbc.queryForObject(
                        "SELECT id FROM cash_action_approvals WHERE idempotency_key=?", Long.class,
                        keyPrefix + "-liability-approval");
                jdbc.update("INSERT INTO cash_variance_case_actions(variance_case_id,action_type,approval_id,"
                                + "liability_decision,actor_operator_id,reason,idempotency_key) VALUES "
                                + "(?,'LIABILITY_DECIDED',?,'NOT_LIABLE',?,'provider not liable',?)",
                        caseId, liabilityApprovalId, actor, keyPrefix + "-liability-action");
            }
            jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                            + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                            + "('VARIANCE_RESOLUTION','CASH_VARIANCE_CASE',?,'APPROVED',?,?,"
                            + "'provider refund resolution',?)",
                    caseId.toString(), actor, actor, keyPrefix + "-resolution-approval");
            Long resolutionApprovalId = jdbc.queryForObject(
                    "SELECT id FROM cash_action_approvals WHERE idempotency_key=?", Long.class,
                    keyPrefix + "-resolution-approval");
            Long resolutionActionId = jdbc.queryForObject(
                    "SELECT nextval('cash_variance_case_actions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_variance_case_actions(id,variance_case_id,action_type,approval_id,"
                            + "resolution_code,actor_operator_id,reason,idempotency_key) VALUES "
                            + "(?,?,'RESOLVED',?,'PROVIDER_REFUNDED',?,'provider refund resolution',?)",
                    resolutionActionId, caseId, resolutionApprovalId, actor, keyPrefix + "-resolution-action");
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,variance_case_id,"
                            + "idempotency_key,actor_operator_id) VALUES "
                            + "('VARIANCE_PROVIDER_REFUND_OUT',DATE '2026-08-30',?,'VARIANCE_REFUND',?,?,?,?)",
                    amount, keyPrefix, caseId, keyPrefix + "-event", actor);
            Long eventId = jdbc.queryForObject(
                    "SELECT id FROM cash_events WHERE idempotency_key=?", Long.class, keyPrefix + "-event");
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) "
                            + "VALUES (?,'SAFE_RESERVE',?,TRUE)",
                    eventId, -amount);
            jdbc.update("INSERT INTO cash_variance_settlements(variance_case_id,settlement_type,amount,event_id,case_action_id,"
                            + "funds_provider_operator_id,funds_provider_name,cash_handler_operator_id,"
                            + "approved_by_operator_id,reason,idempotency_key) "
                            + "VALUES (?,'PROVIDER_REFUND',?,?,?,?,?,?,?,'invalid provider refund',?)",
                    caseId, amount, eventId, resolutionActionId, providerOperator, providerName,
                    actor, actor, keyPrefix + "-settlement");
        });
    }

    private long insertShortageTopup(TransactionTemplate tx, JdbcTemplate jdbc, Long actor, Long periodId,
                                     String sessionId, String keyPrefix) {
        return insertShortageTopup(tx, jdbc, actor, periodId, sessionId, keyPrefix, actor, null);
    }

    private long insertShortageTopup(TransactionTemplate tx, JdbcTemplate jdbc, Long actor, Long periodId,
                                     String sessionId, String keyPrefix,
                                     Long providerOperator, String providerName) {
        long attemptId = insertCountEvidence(tx, jdbc, actor, periodId, sessionId,
                keyPrefix + "-count", 900, 0, 1000L, true);
        return tx.execute(status -> {
            String account = jdbc.queryForObject(
                    "SELECT account_code FROM cash_control_periods WHERE id=?", String.class, periodId);
            Long finalEventSeq = jdbc.queryForObject(
                    "SELECT last_event_seq+1 FROM cash_account_states WHERE account_code=?", Long.class, account);
            Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            Long caseId = jdbc.queryForObject("SELECT nextval('cash_variance_cases_id_seq')", Long.class);
            Long actionId = jdbc.queryForObject("SELECT nextval('cash_variance_case_actions_id_seq')", Long.class);
            Long eventId = jdbc.queryForObject("SELECT nextval('cash_events_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,state,"
                            + "opening_total,frozen_event_seq,final_event_seq,frozen_expected_total,initial_actual_total,"
                            + "original_variance,settlement_total,final_actual_total,final_difference,next_opening_total,"
                            + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                            + "(?,?,1,?::uuid,?,'CLOSED_VARIANCE_SETTLED',1000,0,?,1000,900,-100,100,1000,0,1000,?,?,?)",
                    closeId, periodId, sessionId, attemptId, finalEventSeq, actor, actor, keyPrefix + "-close");
            jdbc.update("INSERT INTO cash_variance_cases(id,account_code,period_id,close_version_id,kind,"
                            + "original_expected,initial_actual,original_variance) VALUES "
                            + "(?,?,?,?,'SHORTAGE',1000,900,-100)",
                    caseId, account, periodId, closeId);
            jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                            + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                            + "('VARIANCE_SETTLEMENT','CASH_VARIANCE_CASE',?,'APPROVED',?,?,"
                            + "'temporary shortage top-up',?)",
                    caseId.toString(), actor, actor, keyPrefix + "-approval");
            Long approvalId = jdbc.queryForObject(
                    "SELECT id FROM cash_action_approvals WHERE idempotency_key=?", Long.class, keyPrefix + "-approval");
            jdbc.update("INSERT INTO cash_variance_case_actions(id,variance_case_id,action_type,approval_id,"
                            + "actor_operator_id,reason,idempotency_key) VALUES "
                            + "(?,?,'TEMP_SETTLED',?,?,'temporary shortage top-up',?)",
                    actionId, caseId, approvalId, actor, keyPrefix + "-temporary-action");
            jdbc.update("INSERT INTO cash_events(id,event_type,business_date,amount,source_type,source_id,variance_case_id,"
                            + "idempotency_key,actor_operator_id) VALUES "
                            + "(?,'SHORTAGE_TOPUP_IN',DATE '2026-08-28',100,'VARIANCE',?,?,?,?)",
                    eventId, keyPrefix, caseId, keyPrefix + "-event", actor);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) "
                            + "VALUES (?,?,100,FALSE)", eventId, account);
            jdbc.update("INSERT INTO cash_variance_settlements(variance_case_id,settlement_type,amount,event_id,case_action_id,"
                            + "funds_provider_operator_id,funds_provider_name,cash_handler_operator_id,"
                            + "approved_by_operator_id,reason,idempotency_key) "
                            + "VALUES (?,'SHORTAGE_TOPUP',100,?,?,?,?,?,?,'temporary provider top-up',?)",
                    caseId, eventId, actionId, providerOperator, providerName, actor, actor,
                    keyPrefix + "-settlement");
            jdbc.update("UPDATE cash_control_periods SET state='CLOSED_VARIANCE_SETTLED',active_close_version_id=? WHERE id=?",
                    closeId, periodId);
            return caseId;
        });
    }

    private long insertSinglePostingEvent(TransactionTemplate tx, JdbcTemplate jdbc, Long actorId,
                                          String eventType, String sourceId, String idempotencyKey,
                                          String accountCode, long signedAmount,
                                          boolean affectsOperatingExpected) {
        return tx.execute(status -> {
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,source_version,"
                            + "idempotency_key,actor_operator_id) VALUES (?,CURRENT_DATE,?,'TEST',?,1,?,?)",
                    eventType, Math.abs(signedAmount), sourceId, idempotencyKey, actorId);
            Long eventId = jdbc.queryForObject(
                    "SELECT id FROM cash_events WHERE idempotency_key=?", Long.class, idempotencyKey);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) "
                            + "VALUES (?,?,?,?)",
                    eventId, accountCode, signedAmount, affectsOperatingExpected);
            return eventId;
        });
    }

    private void insertTransfer(TransactionTemplate tx, JdbcTemplate jdbc,
                                String transferId, String sourceId,
                                String fromAccount, String toAccount, long amount,
                                String transferBusinessDate, String eventBusinessDate,
                                Long transferActor, Long eventActor, boolean allNineDenominations) {
        tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_transfers(id,from_account,to_account,amount,business_date,"
                            + "actor_operator_id,idempotency_key) VALUES (?::uuid,?,?,?,?::date,?,?)",
                    transferId, fromAccount, toAccount, amount, transferBusinessDate,
                    transferActor, "transfer-" + sourceId);
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,transfer_id,"
                            + "idempotency_key,actor_operator_id) VALUES ('INTERNAL_TRANSFER',?::date,?,'TRANSFER',?,?::uuid,?,?)",
                    eventBusinessDate, amount, sourceId, transferId, "event-" + sourceId, eventActor);
            Long eventId = jdbc.queryForObject(
                    "SELECT id FROM cash_events WHERE idempotency_key=?", Long.class, "event-" + sourceId);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) VALUES "
                            + "(?,?,?,TRUE),(?,?,?,TRUE)",
                    eventId, fromAccount, -amount, eventId, toAccount, amount);
            if (allNineDenominations) {
                for (int denomination : List.of(10000, 5000, 1000, 500, 100, 50, 10, 5, 1)) {
                    int quantity = amount == 16666 || denomination == 1000 ? 1 : 0;
                    jdbc.update("INSERT INTO cash_event_denomination_lines(event_id,denomination_value,quantity) VALUES (?,?,?)",
                            eventId, denomination, quantity);
                }
            } else {
                jdbc.update("INSERT INTO cash_event_denomination_lines(event_id,denomination_value,quantity) VALUES (?,1000,1)",
                        eventId);
            }
        });
    }

    private long insertCountEvidence(TransactionTemplate tx, JdbcTemplate jdbc, Long actor, Long periodId,
                                     String sessionId, String keyPrefix,
                                     long countedTotal, long frozenEventSeq) {
        return insertCountEvidence(tx, jdbc, actor, periodId, sessionId, keyPrefix,
                countedTotal, frozenEventSeq, true);
    }

    private long insertCountEvidence(TransactionTemplate tx, JdbcTemplate jdbc, Long actor, Long periodId,
                                     String sessionId, String keyPrefix,
                                     long countedTotal, long frozenEventSeq,
                                     boolean addTerminalAction) {
        return insertCountEvidence(tx, jdbc, actor, periodId, sessionId, keyPrefix,
                countedTotal, frozenEventSeq, countedTotal, addTerminalAction);
    }

    private long insertCountEvidence(TransactionTemplate tx, JdbcTemplate jdbc, Long actor, Long periodId,
                                     String sessionId, String keyPrefix,
                                     long countedTotal, long frozenEventSeq, Long frozenExpectedTotal,
                                     boolean addTerminalAction) {
        return tx.execute(status -> {
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,frozen_expected_total,"
                            + "period_version_at_open,opened_by_operator_id,idempotency_key) VALUES (?::uuid,?,?,?,?,?,?)",
                    sessionId, periodId, frozenEventSeq, frozenExpectedTotal, 0, actor, keyPrefix + "-session");
            jdbc.update("INSERT INTO cash_count_attempts(session_id,attempt_no,counted_total,"
                            + "counted_by_operator_id,idempotency_key) VALUES (?::uuid,1,?,?,?)",
                    sessionId, countedTotal, actor, keyPrefix + "-attempt");
            Long attemptId = jdbc.queryForObject(
                    "SELECT id FROM cash_count_attempts WHERE idempotency_key=?", Long.class, keyPrefix + "-attempt");
            insertNineCountLines(jdbc, attemptId, countedTotal);
            if (addTerminalAction && (frozenExpectedTotal == null || frozenExpectedTotal != countedTotal)) {
                jdbc.update("INSERT INTO cash_count_attempts(session_id,attempt_no,counted_total,"
                                + "counted_by_operator_id,idempotency_key) VALUES (?::uuid,2,?,?,?)",
                        sessionId, countedTotal, actor, keyPrefix + "-attempt-2");
                Long secondAttemptId = jdbc.queryForObject(
                        "SELECT id FROM cash_count_attempts WHERE idempotency_key=?", Long.class,
                        keyPrefix + "-attempt-2");
                insertNineCountLines(jdbc, secondAttemptId, countedTotal);
            }
            if (addTerminalAction) {
                jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,"
                                + "actor_operator_id,reason,idempotency_key) "
                                + "VALUES (?::uuid,'COMPLETED',?,?,'count selected',?)",
                        sessionId, attemptId, actor, keyPrefix + "-completed");
            }
            return attemptId;
        });
    }

    private long insertBaselineClose(TransactionTemplate tx, JdbcTemplate jdbc, Long actor, Long periodId,
                                     String sessionId, String keyPrefix) {
        long attemptId = insertCountEvidence(tx, jdbc, actor, periodId, sessionId,
                keyPrefix + "-count", 1000, 0, null, true);
        return tx.execute(status -> {
            Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,state,"
                            + "opening_total,frozen_event_seq,final_event_seq,initial_actual_total,settlement_total,"
                            + "final_actual_total,next_opening_total,counted_by_operator_id,closed_by_operator_id,idempotency_key) "
                            + "VALUES (?,?,1,?::uuid,?,'BASELINE_CLOSED',0,0,0,1000,0,1000,1000,?,?,?)",
                    closeId, periodId, sessionId, attemptId, actor, actor, keyPrefix + "-close");
            jdbc.update("UPDATE cash_control_periods SET state='BASELINE_CLOSED',active_close_version_id=? WHERE id=?",
                    closeId, periodId);
            return closeId;
        });
    }

    private long insertSafeOpenVarianceCase(TransactionTemplate tx, JdbcTemplate jdbc, Long actor, Long periodId,
                                            String sessionId, String keyPrefix) {
        long attemptId = insertCountEvidence(tx, jdbc, actor, periodId, sessionId,
                keyPrefix + "-count", 900, 0, 1000L, true);
        Long custodyHorizon = jdbc.queryForObject(
                "SELECT frozen_custody_seq FROM cash_count_sessions WHERE id=?::uuid", Long.class, sessionId);
        return tx.execute(status -> {
            Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,state,"
                            + "opening_total,frozen_event_seq,final_event_seq,frozen_custody_seq,frozen_expected_total,initial_actual_total,"
                            + "original_variance,settlement_total,final_actual_total,final_difference,next_opening_total,"
                            + "loose_cash_total,sealed_verified_total,counted_by_operator_id,closed_by_operator_id,idempotency_key) "
                            + "VALUES (?,?,1,?::uuid,?,'CLOSED_WITH_OPEN_VARIANCE',1000,0,0,?,1000,900,-100,0,900,-100,"
                            + "900,900,0,?,?,?)",
                    closeId, periodId, sessionId, attemptId, custodyHorizon, actor, actor, keyPrefix + "-close");
            jdbc.update("INSERT INTO cash_variance_cases(account_code,period_id,close_version_id,kind,original_expected,"
                            + "initial_actual,original_variance,next_review_at) "
                            + "VALUES ('SAFE_RESERVE',?,?,'SHORTAGE',1000,900,-100,now()+interval '1 day')",
                    periodId, closeId);
            jdbc.update("UPDATE cash_control_periods SET state='CLOSED_WITH_OPEN_VARIANCE',active_close_version_id=? WHERE id=?",
                    closeId, periodId);
            return jdbc.queryForObject(
                    "SELECT id FROM cash_variance_cases WHERE close_version_id=?", Long.class, closeId);
        });
    }

    private void insertOverageSeal(TransactionTemplate tx, JdbcTemplate jdbc, Long actor, Long periodId,
                                   Long attemptId, String sessionId, String keyPrefix,
                                   String postingAccount, long settlementAmount, Long eventCaseOverride) {
        tx.executeWithoutResult(status -> {
            String caseAccount = jdbc.queryForObject(
                    "SELECT account_code FROM cash_control_periods WHERE id=?", String.class, periodId);
            Long finalEventSeq = jdbc.queryForObject(
                    "SELECT last_event_seq+1 FROM cash_account_states WHERE account_code=?", Long.class, caseAccount);
            Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            Long caseId = jdbc.queryForObject("SELECT nextval('cash_variance_cases_id_seq')", Long.class);
            Long envelopeId = jdbc.queryForObject("SELECT nextval('restricted_cash_envelopes_id_seq')", Long.class);
            Long eventId = jdbc.queryForObject("SELECT nextval('cash_events_id_seq')", Long.class);
            Long temporaryActionId = jdbc.queryForObject(
                    "SELECT nextval('cash_variance_case_actions_id_seq')", Long.class);
            Long eventCaseId = eventCaseOverride == null ? caseId : eventCaseOverride;
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,state,"
                            + "opening_total,frozen_event_seq,final_event_seq,frozen_expected_total,initial_actual_total,"
                            + "original_variance,settlement_total,final_actual_total,final_difference,next_opening_total,"
                            + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                            + "(?,?,1,?::uuid,?,'CLOSED_VARIANCE_SETTLED',1000,0,?,1000,1100,100,100,1000,0,1000,?,?,?)",
                    closeId, periodId, sessionId, attemptId, finalEventSeq, actor, actor, keyPrefix + "-close");
            jdbc.update("INSERT INTO cash_variance_cases(id,account_code,period_id,close_version_id,kind,"
                            + "original_expected,initial_actual,original_variance) "
                            + "VALUES (?,?,?,?,'OVERAGE',1000,1100,100)",
                    caseId, caseAccount, periodId, closeId);
            jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                            + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                            + "('VARIANCE_SETTLEMENT','CASH_VARIANCE_CASE',?,'APPROVED',?,?,"
                            + "'temporary overage custody',?)",
                    caseId.toString(), actor, actor, keyPrefix + "-approval");
            Long approvalId = jdbc.queryForObject(
                    "SELECT id FROM cash_action_approvals WHERE idempotency_key=?", Long.class,
                    keyPrefix + "-approval");
            jdbc.update("INSERT INTO cash_variance_case_actions(id,variance_case_id,action_type,approval_id,"
                            + "actor_operator_id,reason,idempotency_key) VALUES "
                            + "(?,?,'TEMP_SETTLED',?,?,'temporary overage custody',?)",
                    temporaryActionId, caseId, approvalId, actor, keyPrefix + "-temporary-action");
            jdbc.update("INSERT INTO restricted_cash_envelopes(id,seal_no,variance_case_id,amount,"
                            + "sealed_by_operator_id,received_by_operator_id,seal_event_id) VALUES (?,?,?,?,?,?,?)",
                    envelopeId, "SEAL-" + keyPrefix, caseId, 100, actor, actor, eventId);
            jdbc.update("INSERT INTO cash_events(id,event_type,business_date,amount,source_type,source_id,variance_case_id,"
                            + "envelope_id,idempotency_key,actor_operator_id) VALUES "
                            + "(?,'OVERAGE_SEAL',DATE '2026-08-28',100,'VARIANCE',?,?,?,?,?)",
                    eventId, keyPrefix, eventCaseId, envelopeId, keyPrefix + "-event", actor);
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) "
                    + "VALUES (?,?,-100,FALSE)", eventId, postingAccount);
            jdbc.update("INSERT INTO cash_variance_settlements(variance_case_id,settlement_type,amount,event_id,case_action_id,envelope_id,"
                            + "cash_handler_operator_id,approved_by_operator_id,reason,idempotency_key) "
                            + "VALUES (?,'OVERAGE_SEALED',?,?,?,?,?,?,'invalid overage link',?)",
                    caseId, settlementAmount, eventId, temporaryActionId, envelopeId, actor, actor,
                    keyPrefix + "-settlement");
            jdbc.update("UPDATE cash_control_periods SET state='CLOSED_VARIANCE_SETTLED',active_close_version_id=? WHERE id=?",
                    closeId, periodId);
        });
    }

    private long insertSafeBaselineCloseWithProof(TransactionTemplate tx, JdbcTemplate jdbc, Long actor,
                                                  Long periodId, Long attemptId, String sessionId,
                                                  String keyPrefix, long sealedTotal,
                                                  List<Long> envelopeIds, List<Long> verifiedAmounts) {
        return tx.execute(status -> {
            Long custodyHorizon = jdbc.queryForObject(
                    "SELECT frozen_custody_seq FROM cash_count_sessions WHERE id=?::uuid", Long.class, sessionId);
            Long frozenEventSeq = jdbc.queryForObject(
                    "SELECT frozen_event_seq FROM cash_count_sessions WHERE id=?::uuid", Long.class, sessionId);
            Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,state,"
                            + "opening_total,frozen_event_seq,final_event_seq,frozen_custody_seq,initial_actual_total,"
                            + "settlement_total,final_actual_total,next_opening_total,loose_cash_total,sealed_verified_total,"
                            + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                            + "(?,?,1,?::uuid,?,'BASELINE_CLOSED',0,?,?,?,1000,0,1000,1000,1000,?,?,?,?)",
                    closeId, periodId, sessionId, attemptId, frozenEventSeq, frozenEventSeq,
                    custodyHorizon, sealedTotal,
                    actor, actor, keyPrefix + "-close");
            for (int index = 0; index < envelopeIds.size(); index++) {
                jdbc.update("INSERT INTO cash_close_envelope_verifications(close_version_id,envelope_id,verified_amount,"
                                + "verified_by_operator_id) VALUES (?,?,?,?)",
                        closeId, envelopeIds.get(index), verifiedAmounts.get(index), actor);
            }
            jdbc.update("UPDATE cash_control_periods SET state='BASELINE_CLOSED',active_close_version_id=? WHERE id=?",
                    closeId, periodId);
            return closeId;
        });
    }

    private void releaseEnvelope(TransactionTemplate tx, JdbcTemplate jdbc, Long actor, Long envelopeId,
                                 long amount, String keyPrefix) {
        tx.executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,envelope_id,"
                            + "idempotency_key,actor_operator_id) VALUES "
                            + "('SEALED_RELEASE_TO_SAFE_IN',DATE '2026-08-28',?,'ENVELOPE',?,?,?,?)",
                    amount, keyPrefix, envelopeId, keyPrefix + "-event", actor);
            Long eventId = jdbc.queryForObject(
                    "SELECT id FROM cash_events WHERE idempotency_key=?", Long.class, keyPrefix + "-event");
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,affects_operating_expected) "
                    + "VALUES (?,'SAFE_RESERVE',?,TRUE)", eventId, amount);
            jdbc.update("INSERT INTO restricted_cash_envelope_actions(envelope_id,action_type,amount,event_id,"
                            + "actor_operator_id,approved_by_operator_id,reason,idempotency_key) VALUES "
                            + "(?,'RELEASED_TO_AVAILABLE',?,?,?,?,'release verified envelope',?)",
                    envelopeId, amount, eventId, actor, actor, keyPrefix + "-action");
        });
    }

    private JdbcTemplate jdbcFor(Connection connection) {
        return new JdbcTemplate(new SingleConnectionDataSource(connection, true));
    }

    private void configureConcurrentTransaction(Connection connection) throws SQLException {
        connection.setAutoCommit(false);
        try (var statement = connection.createStatement()) {
            statement.execute("SET LOCAL lock_timeout='10s'");
            statement.execute("SET LOCAL statement_timeout='20s'");
        }
    }

    private int backendPid(JdbcTemplate jdbc) {
        return jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class);
    }

    private void assertBlockedBy(DataSource dataSource, int blockedPid, int blockerPid) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        try (Connection observerConnection = dataSource.getConnection()) {
            JdbcTemplate observer = jdbcFor(observerConnection);
            while (System.nanoTime() < deadline) {
                Boolean blocked = observer.queryForObject(
                        "SELECT ? = ANY(pg_blocking_pids(?))", Boolean.class, blockerPid, blockedPid);
                if (Boolean.TRUE.equals(blocked)) {
                    return;
                }
                TimeUnit.MILLISECONDS.sleep(25);
            }
        }
        throw new AssertionError("backend " + blockedPid + " was not blocked by backend " + blockerPid);
    }

    private long insertSecondBaselineRevision(JdbcTemplate jdbc, Long periodId, long previousCloseId,
                                              String sessionId, long attemptId, Long actor,
                                              String idempotencyKey) {
        Long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
        jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,previous_close_version_id,count_session_id,"
                        + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,initial_actual_total,"
                        + "settlement_total,final_actual_total,next_opening_total,counted_by_operator_id,"
                        + "closed_by_operator_id,idempotency_key) VALUES "
                        + "(?,?,2,?,?::uuid,?,'BASELINE_CLOSED',1000,0,0,1000,0,1000,1000,?,?,?)",
                closeId, periodId, previousCloseId, sessionId, attemptId, actor, actor, idempotencyKey);
        jdbc.update("UPDATE cash_control_periods SET active_close_version_id=? WHERE id=?", closeId, periodId);
        return closeId;
    }

    private boolean columnExists(JdbcTemplate jdbc, String table, String column) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM information_schema.columns "
                        + "WHERE table_schema='public' AND table_name=? AND column_name=?)",
                Boolean.class, table, column));
    }

    private boolean tableExists(JdbcTemplate jdbc, String table) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM pg_class relation "
                        + "JOIN pg_namespace namespace ON namespace.oid=relation.relnamespace "
                        + "WHERE relation.relname=? AND relation.relkind IN ('r','p') "
                        + "AND (namespace.nspname='public' OR namespace.oid=pg_my_temp_schema()))",
                Boolean.class, table));
    }

    private void assertRejected(Runnable action) {
        assertThatThrownBy(action::run).isInstanceOf(RuntimeException.class);
    }

    private void assertRejectedWithMessage(Runnable action, String expectedMessagePart) {
        assertThatThrownBy(action::run)
                .isInstanceOf(RuntimeException.class)
                .hasStackTraceContaining(expectedMessagePart);
    }
}
