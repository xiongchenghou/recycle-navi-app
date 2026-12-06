package com.scrapmetalrecycling.integration;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDate;
import java.util.UUID;

/** Test-only builder for a real, aligned three-account terminal baseline. */
final class CashClosingPostgresFixtures {

    private CashClosingPostgresFixtures() { }

    static void completedBaselineOnly(JdbcTemplate jdbc, PlatformTransactionManager manager,
                                      long actorId, LocalDate baselineDate, String prefix) {
        jdbc.execute("TRUNCATE TABLE cash_control_periods CASCADE");
        createClose(jdbc, manager, "SAFE_RESERVE", baselineDate.withDayOfMonth(1),
                baselineDate, "MONTHLY", actorId, prefix + "-safe");
        createClose(jdbc, manager, "PURCHASE_DRAWER", baselineDate, baselineDate,
                "DAILY", actorId, prefix + "-purchase");
        createClose(jdbc, manager, "PETTY_CASH", baselineDate, baselineDate,
                "DAILY", actorId, prefix + "-petty");
    }

    private static void createClose(JdbcTemplate jdbc, PlatformTransactionManager manager,
                                    String account, LocalDate start, LocalDate end,
                                    String cadence, long actorId, String prefix) {
        new TransactionTemplate(manager).executeWithoutResult(status -> {
            long periodId = jdbc.queryForObject("INSERT INTO cash_control_periods(account_code,"
                            + "period_start,period_end,cadence,state) VALUES (?,?,?,?,'BASELINE_REQUIRED') "
                            + "RETURNING id",
                    Long.class, account, start, end, cadence);
            UUID sessionId = UUID.randomUUID();
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                            + "frozen_expected_total,frozen_custody_seq,period_version_at_open,"
                            + "opened_by_operator_id,idempotency_key) VALUES (?,?,0,NULL,?,0,?,?)",
                    sessionId, periodId, account.equals("SAFE_RESERVE") ? 0L : null,
                    actorId, prefix + "-session");
            long first = attempt(jdbc, sessionId, 1, actorId, prefix + "-attempt-1");
            attempt(jdbc, sessionId, 2, actorId, prefix + "-attempt-2");
            jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,"
                            + "selected_attempt_id,actor_operator_id,reason,idempotency_key) "
                            + "VALUES (?,'COMPLETED',?,?,'matching baseline vectors',?)",
                    sessionId, first, actorId, prefix + "-completed");
            long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            if (account.equals("SAFE_RESERVE")) {
                jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                                + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                                + "frozen_custody_seq,initial_actual_total,settlement_total,final_actual_total,"
                                + "next_opening_total,loose_cash_total,sealed_verified_total,"
                                + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                                + "(?,?,1,?,?,'BASELINE_CLOSED',0,0,0,0,1000,0,1000,1000,1000,0,?,?,?)",
                        closeId, periodId, sessionId, first, actorId, actorId, prefix + "-close");
            } else {
                jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                                + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                                + "initial_actual_total,settlement_total,final_actual_total,next_opening_total,"
                                + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                                + "(?,?,1,?,?,'BASELINE_CLOSED',0,0,0,1000,0,1000,1000,?,?,?)",
                        closeId, periodId, sessionId, first, actorId, actorId, prefix + "-close");
            }
            jdbc.update("UPDATE cash_control_periods SET state='BASELINE_CLOSED',"
                    + "active_close_version_id=? WHERE id=?", closeId, periodId);
        });
    }

    private static long attempt(JdbcTemplate jdbc, UUID sessionId, int number,
                                long actorId, String key) {
        long id = jdbc.queryForObject("INSERT INTO cash_count_attempts(session_id,attempt_no,"
                        + "counted_total,counted_by_operator_id,idempotency_key) VALUES (?, ?,1000,?,?) "
                        + "RETURNING id",
                Long.class, sessionId, number, actorId, key);
        for (int denomination : new int[]{10_000, 5_000, 1_000, 500, 100, 50, 10, 5, 1}) {
            jdbc.update("INSERT INTO cash_count_denomination_lines(attempt_id,denomination_value,quantity) "
                            + "VALUES (?,?,?)",
                    id, denomination, denomination == 1_000 ? 1 : 0);
        }
        return id;
    }
}
