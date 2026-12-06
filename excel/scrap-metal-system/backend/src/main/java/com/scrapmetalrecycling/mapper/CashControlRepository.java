package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.dto.CashControlViews;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/** Explicit SQL boundary for the three-account append-only cash ledger. */
@Repository
public class CashControlRepository {

    private final JdbcTemplate jdbc;

    /**
     * One fail-closed SQL definition for blind counting. The session fact remains authoritative
     * even if a corrupt or interrupted transition leaves the period state as OPEN.
     */
    private static String blindCountPredicate(String periodAlias) {
        return """
                (%1$s.state='COUNTING' OR EXISTS (
                    SELECT 1
                    FROM cash_count_sessions blind_session
                    WHERE blind_session.period_id=%1$s.id
                      AND NOT EXISTS (
                          SELECT 1
                          FROM cash_count_session_actions blind_terminal
                          WHERE blind_terminal.session_id=blind_session.id
                      )
                ))
                """.formatted(periodAlias);
    }

    public CashControlRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record AccountState(String accountCode, long lastEventSeq, long version,
                               Long currentCustodianOperatorId, UUID pendingHandoverId) { }

    public record PeriodState(long id, String accountCode, LocalDate start, LocalDate end,
                              String state, long version) { }

    public record TerminalClose(long closeVersionId, LocalDate periodEnd) { }

    public record OperatorRow(long id, String loginCode, String name, String role, boolean active) {
        public CashControlViews.OperatorView view() {
            return new CashControlViews.OperatorView(id, loginCode, name);
        }
    }

    public record TransferRow(UUID id, String fromAccount, String toAccount, long amount,
                              LocalDate businessDate, OffsetDateTime occurredAt,
                              long actorOperatorId, String idempotencyKey, long eventId,
                              String reason) { }

    public record EventRow(long id, String eventType, LocalDate businessDate,
                           OffsetDateTime occurredAt, long amount, String sourceType,
                           String sourceId, long sourceVersion, UUID transferId, Long varianceCaseId,
                           Long envelopeId, Long reversalOfEventId, long actorOperatorId,
                           String reason, String actorLoginCode, String actorName) { }

    public record CashReturnReadState(Long returnEventId, Long currentCustodianOperatorId,
                                      UUID pendingHandoverId, String periodState,
                                      LocalDate periodStart, LocalDate periodEnd,
                                      LocalDate operationalHorizon,
                                      boolean hasPostingInCurrentRange,
                                      LocalDate latestTerminalPeriodEnd) { }

    public record HandoverRow(UUID id, String accountCode, long outgoingOperatorId,
                              long incomingOperatorId, OffsetDateTime initiatedAt,
                              String reason, String idempotencyKey) { }

    public record HandoverActionRow(long id, UUID handoverId, String actionType,
                                    long actorOperatorId, Long approvalId, String reason,
                                    OffsetDateTime actedAt, String idempotencyKey) { }

    public record OverviewRow(String accountCode, String displayName, String cadence,
                              Long currentCustodianId, String custodianLogin, String custodianName,
                              UUID pendingHandoverId, Long outgoingId, String outgoingLogin,
                              String outgoingName, Long incomingId, String incomingLogin,
                              String incomingName, OffsetDateTime handoverInitiatedAt,
                              Long availableBalance, long diagnosticPostingCount,
                              Long lastEventId, String lastEventType, Long lastAccountSeq,
                              Long lastSignedAmount, LocalDate lastBusinessDate,
                              OffsetDateTime lastOccurredAt, Long periodId,
                              LocalDate periodStart, LocalDate periodEnd, String periodState,
                              Long activeCloseVersionId, Integer closeRevision,
                              String closeState, OffsetDateTime closedAt,
                              long varianceCount, long shortageTotal, long overageTotal,
                              long sealedRestrictedTotal, boolean baselineEstablished,
                              boolean hasBusinessDatePosting) { }

    public List<AccountState> lockAccountStates(List<String> accountCodes) {
        if (accountCodes.isEmpty()) return List.of();
        String placeholders = String.join(",", java.util.Collections.nCopies(accountCodes.size(), "?"));
        return jdbc.query("SELECT account_code, last_event_seq, version, current_custodian_operator_id, "
                        + "pending_custody_handover_id FROM cash_account_states "
                        + "WHERE account_code IN (" + placeholders + ") ORDER BY account_code FOR UPDATE",
                (rs, row) -> new AccountState(rs.getString(1), rs.getLong(2), rs.getLong(3),
                        (Long) rs.getObject(4), rs.getObject(5, UUID.class)), accountCodes.toArray());
    }

    public List<PeriodState> lockActivePeriods(List<String> accountCodes) {
        if (accountCodes.isEmpty()) return List.of();
        String placeholders = String.join(",", java.util.Collections.nCopies(accountCodes.size(), "?"));
        return jdbc.query("SELECT id, account_code, period_start, period_end, state, version "
                        + "FROM cash_control_periods WHERE account_code IN (" + placeholders + ") "
                        + "AND state IN ('BASELINE_REQUIRED','OPEN','COUNTING','VARIANCE_PENDING','REOPENED') "
                        + "ORDER BY account_code, period_start FOR UPDATE",
                (rs, row) -> new PeriodState(rs.getLong(1), rs.getString(2),
                        rs.getObject(3, LocalDate.class), rs.getObject(4, LocalDate.class),
                        rs.getString(5), rs.getLong(6)), accountCodes.toArray());
    }

    /** Cutover latch checked only while the three cash-account mutex rows are held. */
    public boolean hasCashControlStarted() {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM cash_control_periods)", Boolean.class));
    }

    /**
     * A running-balance read for {@code throughDate} is unsafe when an unterminated blind count
     * started on or before that date.  This deliberately also blocks the following month/day:
     * its opening balance can otherwise reveal the still-hidden prior period total.
     */
    public boolean hasBlindCountAffectingBalanceThrough(LocalDate throughDate) {
        String sql = """
                SELECT EXISTS (
                    SELECT 1
                    FROM cash_control_periods period
                    WHERE period.period_start<=?
                      AND %s
                )
                """.formatted(blindCountPredicate("period"));
        return Boolean.TRUE.equals(jdbc.queryForObject(sql, Boolean.class, throughDate));
    }

    public boolean hasBlindCountAffectingBalanceThrough(String accountCode,
                                                         LocalDate throughDate) {
        String sql = """
                SELECT EXISTS (
                    SELECT 1
                    FROM cash_control_periods period
                    WHERE period.account_code=?
                      AND period.period_start<=?
                      AND %s
                )
                """.formatted(blindCountPredicate("period"));
        return Boolean.TRUE.equals(jdbc.queryForObject(
                sql, Boolean.class, accountCode, throughDate));
    }

    public boolean hasAnyBlindCountInProgress() {
        String sql = """
                SELECT EXISTS (
                    SELECT 1
                    FROM cash_control_periods period
                    WHERE %s
                )
                """.formatted(blindCountPredicate("period"));
        return Boolean.TRUE.equals(jdbc.queryForObject(sql, Boolean.class));
    }

    public LocalDate findOperationalHorizon() {
        return jdbc.queryForObject("""
                WITH baseline AS (
                  SELECT p.account_code, min(p.period_end) AS period_end
                  FROM cash_control_periods p
                  JOIN cash_close_versions cv ON cv.id=p.active_close_version_id
                  WHERE cv.state='BASELINE_CLOSED'
                  GROUP BY p.account_code
                )
                SELECT CASE WHEN count(*)=3 AND min(period_end)=max(period_end)
                            THEN min(period_end)+1 ELSE NULL END
                FROM baseline
                """, LocalDate.class);
    }

    public Optional<TerminalClose> findLatestTerminalClose(String accountCode) {
        return jdbc.query("""
                SELECT close.id,period.period_end
                FROM cash_control_periods period
                JOIN cash_close_versions close ON close.id=period.active_close_version_id
                WHERE period.account_code=?
                  AND period.state IN ('BASELINE_CLOSED','CLOSED_OK',
                       'CLOSED_VARIANCE_SETTLED','CLOSED_WITH_OPEN_VARIANCE')
                  AND close.state=period.state
                ORDER BY period.period_end DESC,close.revision DESC,close.id DESC
                LIMIT 1
                """, (rs, row) -> new TerminalClose(rs.getLong(1),
                rs.getObject(2, LocalDate.class)), accountCode).stream().findFirst();
    }

    public long insertOperationalPeriod(String accountCode, LocalDate start, LocalDate end,
                                        String cadence, long openedFromCloseVersionId) {
        return jdbc.queryForObject("""
                INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state,
                                                 opened_from_close_version_id)
                VALUES (?,?,?,?,'OPEN',?)
                RETURNING id
                """, Long.class, accountCode, start, end, cadence, openedFromCloseVersionId);
    }

    public boolean hasPostingInRange(String accountCode, LocalDate start, LocalDate end) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (
                  SELECT 1
                  FROM cash_postings posting
                  JOIN cash_events event ON event.id=posting.event_id
                  WHERE posting.account_code=?
                    AND posting.signed_amount<>0
                    AND event.business_date BETWEEN ? AND ?
                )
                """, Boolean.class, accountCode, start, end));
    }

    public Optional<OperatorRow> findActiveOperator(long id) {
        return findOperator("SELECT id, login_code, name, role, active FROM operators WHERE id=? AND active=TRUE", id);
    }

    public Optional<OperatorRow> findOperator(long id) {
        return findOperator("SELECT id, login_code, name, role, active FROM operators WHERE id=?", id);
    }

    private Optional<OperatorRow> findOperator(String sql, long id) {
        return jdbc.query(sql,
                (rs, row) -> new OperatorRow(rs.getLong(1), rs.getString(2), rs.getString(3),
                        rs.getString(4), rs.getBoolean(5)), id).stream().findFirst();
    }

    public boolean insertTransfer(UUID id, String from, String to, long amount, LocalDate businessDate,
                                  OffsetDateTime occurredAt, long actorId, String idempotencyKey) {
        return !jdbc.query("INSERT INTO cash_transfers "
                        + "(id,from_account,to_account,amount,business_date,occurred_at,actor_operator_id,idempotency_key) "
                        + "VALUES (?::uuid,?,?,?,?,?,?,?) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id",
                (rs, row) -> rs.getObject(1, UUID.class), id.toString(), from, to, amount,
                businessDate, occurredAt, actorId, idempotencyKey).isEmpty();
    }

    public Optional<TransferRow> findTransferByIdempotencyKey(String key) {
        return jdbc.query("SELECT t.id,t.from_account,t.to_account,t.amount,t.business_date,t.occurred_at,"
                        + "t.actor_operator_id,t.idempotency_key,e.id AS event_id,e.reason "
                        + "FROM cash_transfers t LEFT JOIN cash_events e ON e.transfer_id=t.id "
                        + "WHERE t.idempotency_key=?",
                (rs, row) -> new TransferRow(rs.getObject(1, UUID.class), rs.getString(2),
                        rs.getString(3), exactLong(rs.getBigDecimal(4)), rs.getObject(5, LocalDate.class),
                        rs.getObject(6, OffsetDateTime.class), rs.getLong(7), rs.getString(8),
                        rs.getLong(9), rs.getString(10)), key).stream().findFirst();
    }

    public long insertEvent(String eventType, LocalDate businessDate, OffsetDateTime occurredAt,
                            long amount, String sourceType, String sourceId, UUID transferId,
                            String idempotencyKey, long actorId, String reason) {
        return jdbc.queryForObject("INSERT INTO cash_events "
                        + "(event_type,business_date,occurred_at,amount,source_type,source_id,source_version,"
                        + "transfer_id,idempotency_key,actor_operator_id,reason) "
                        + "VALUES (?,?,?,?,?,?,1,?::uuid,?,?,?) RETURNING id", Long.class,
                eventType, businessDate, occurredAt, amount, sourceType, sourceId,
                transferId == null ? null : transferId.toString(), idempotencyKey, actorId, reason);
    }

    /** External cash uses its event as the idempotency root, so all unique conflicts return no row. */
    public Optional<Long> insertExternalEvent(String eventType, LocalDate businessDate,
                                              OffsetDateTime occurredAt, long amount,
                                              String sourceType, String sourceId,
                                              String idempotencyKey, long actorId, String reason) {
        return jdbc.query("INSERT INTO cash_events "
                        + "(event_type,business_date,occurred_at,amount,source_type,source_id,source_version,"
                        + "idempotency_key,actor_operator_id,reason) VALUES (?,?,?,?,?,?,1,?,?,?) "
                        + "ON CONFLICT DO NOTHING RETURNING id",
                (rs, row) -> rs.getLong(1), eventType, businessDate, occurredAt, amount,
                sourceType, sourceId, idempotencyKey, actorId, reason).stream().findFirst();
    }

    /**
     * Claims a business cash effect without aborting the transaction on either unique barrier.
     * Callers may reread a winner before business mutation; after mutation they must fail so the
     * outer transaction rolls back instead of committing an orphaned business fact.
     */
    public Optional<Long> insertBusinessEvent(String eventType, LocalDate businessDate,
                                              OffsetDateTime occurredAt, long amount,
                                              String sourceType, String sourceId,
                                              String idempotencyKey, long actorId, String reason) {
        return insertExternalEvent(eventType, businessDate, occurredAt, amount,
                sourceType, sourceId, idempotencyKey, actorId, reason);
    }

    public Optional<EventRow> findEventByIdempotencyKey(String key) {
        return findEvent("WHERE e.idempotency_key=?", key).stream().findFirst();
    }

    public Optional<EventRow> findExternalBySource(String eventType, String sourceType, String sourceId) {
        return findEvent("WHERE e.event_type=? AND e.source_type=? AND e.source_id=? AND e.source_version=1",
                eventType, sourceType, sourceId).stream().findFirst();
    }

    public Optional<EventRow> findBusinessEventBySource(String eventType, String sourceType, String sourceId) {
        return findExternalBySource(eventType, sourceType, sourceId);
    }

    public Optional<EventRow> findEventById(long id) {
        return findEvent("WHERE e.id=?", id).stream().findFirst();
    }

    /** One bounded read for the advisory payout-return context; the POST command remains authoritative. */
    public Optional<CashReturnReadState> cashReturnReadState(
            String accountCode, String returnEventType, long payoutEventId,
            LocalDate rangeStart, LocalDate rangeEnd) {
        return jdbc.query("""
                WITH baseline AS (
                  SELECT p.account_code, min(p.period_end) AS period_end
                  FROM cash_control_periods p
                  JOIN cash_close_versions cv ON cv.id=p.active_close_version_id
                  WHERE cv.state='BASELINE_CLOSED'
                  GROUP BY p.account_code
                ), horizon AS (
                  SELECT CASE WHEN count(*)=3 AND min(period_end)=max(period_end)
                              THEN min(period_end)+1 ELSE NULL END AS business_date
                  FROM baseline
                )
                SELECT returned.id,state.current_custodian_operator_id,
                       state.pending_custody_handover_id,period.state,
                       period.period_start,period.period_end,horizon.business_date,
                       EXISTS (
                         SELECT 1 FROM cash_postings posting
                         JOIN cash_events event ON event.id=posting.event_id
                         WHERE posting.account_code=state.account_code
                           AND posting.signed_amount<>0
                           AND event.business_date BETWEEN ? AND ?
                       ),terminal.period_end
                FROM cash_account_states state
                CROSS JOIN horizon
                LEFT JOIN LATERAL (
                  SELECT p.period_start,p.period_end,p.state
                  FROM cash_control_periods p
                  WHERE p.account_code=state.account_code
                    AND p.state IN ('BASELINE_REQUIRED','OPEN','COUNTING',
                                    'VARIANCE_PENDING','REOPENED')
                  ORDER BY p.period_start DESC,p.id DESC LIMIT 1
                ) period ON TRUE
                LEFT JOIN LATERAL (
                  SELECT event.id FROM cash_events event
                  WHERE event.event_type=? AND event.source_type='CASH_PAYOUT_EVENT'
                    AND event.source_id=? AND event.source_version=1
                  ORDER BY event.id DESC LIMIT 1
                ) returned ON TRUE
                LEFT JOIN LATERAL (
                  SELECT p.period_end
                  FROM cash_control_periods p
                  JOIN cash_close_versions cv ON cv.id=p.active_close_version_id
                  WHERE p.account_code=state.account_code
                    AND p.state IN ('BASELINE_CLOSED','CLOSED_OK',
                         'CLOSED_VARIANCE_SETTLED','CLOSED_WITH_OPEN_VARIANCE')
                    AND cv.state=p.state
                  ORDER BY p.period_end DESC,cv.revision DESC,cv.id DESC LIMIT 1
                ) terminal ON TRUE
                WHERE state.account_code=?
                """, (rs, row) -> new CashReturnReadState(
                        (Long) rs.getObject(1), (Long) rs.getObject(2),
                        rs.getObject(3, UUID.class), rs.getString(4),
                        rs.getObject(5, LocalDate.class), rs.getObject(6, LocalDate.class),
                        rs.getObject(7, LocalDate.class), rs.getBoolean(8),
                        rs.getObject(9, LocalDate.class)),
                rangeStart, rangeEnd, returnEventType, Long.toString(payoutEventId),
                accountCode).stream().findFirst();
    }

    private List<EventRow> findEvent(String where, Object... args) {
        return jdbc.query("SELECT e.id,e.event_type,e.business_date,e.occurred_at,e.amount,e.source_type,"
                        + "e.source_id,e.source_version,e.transfer_id,e.variance_case_id,e.envelope_id,"
                        + "e.reversal_of_event_id,"
                        + "e.actor_operator_id,e.reason,o.login_code,o.name "
                        + "FROM cash_events e JOIN operators o ON o.id=e.actor_operator_id " + where,
                (rs, row) -> new EventRow(rs.getLong(1), rs.getString(2),
                        rs.getObject(3, LocalDate.class), rs.getObject(4, OffsetDateTime.class),
                        exactLong(rs.getBigDecimal(5)), rs.getString(6), rs.getString(7),
                        rs.getLong(8), rs.getObject(9, UUID.class), (Long) rs.getObject(10),
                        (Long) rs.getObject(11), (Long) rs.getObject(12), rs.getLong(13),
                        rs.getString(14), rs.getString(15), rs.getString(16)), args);
    }

    public void insertPosting(long eventId, String accountCode, long signedAmount,
                              boolean affectsOperatingExpected) {
        jdbc.update("INSERT INTO cash_postings "
                        + "(event_id,account_code,account_seq,signed_amount,affects_operating_expected) "
                        + "VALUES (?,?,1,?,?)", eventId, accountCode, signedAmount,
                affectsOperatingExpected);
    }

    public void insertDenominationLine(long eventId, int denomination, int quantity) {
        jdbc.update("INSERT INTO cash_event_denomination_lines "
                        + "(event_id,denomination_value,quantity) VALUES (?,?,?)",
                eventId, denomination, quantity);
    }

    public long insertApproval(String actionType, String aggregateType, String aggregateId,
                               long actorId, long approverId, String reason, String key) {
        return jdbc.queryForObject("INSERT INTO cash_action_approvals "
                        + "(action_type,aggregate_type,aggregate_id,decision,actor_operator_id,"
                        + "approver_operator_id,reason,idempotency_key) "
                        + "VALUES (?,?,?,'APPROVED',?,?,?,?) RETURNING id", Long.class,
                actionType, aggregateType, aggregateId, actorId, approverId, reason, key);
    }

    public Map<Integer, Integer> denominationVector(long eventId) {
        LinkedHashMap<Integer, Integer> result = emptyVector();
        jdbc.query("SELECT denomination_value, quantity FROM cash_event_denomination_lines "
                        + "WHERE event_id=? ORDER BY denomination_value DESC",
                (org.springframework.jdbc.core.RowCallbackHandler)
                        rs -> result.put(rs.getInt(1), rs.getInt(2)), eventId);
        return result;
    }

    public List<CashControlViews.PostingView> postings(long eventId) {
        return jdbc.query("SELECT account_code,account_seq,signed_amount,affects_operating_expected "
                        + "FROM cash_postings WHERE event_id=? ORDER BY account_code",
                (rs, row) -> new CashControlViews.PostingView(rs.getString(1), rs.getLong(2),
                        exactLong(rs.getBigDecimal(3)), rs.getBoolean(4)), eventId);
    }

    public boolean insertHandover(UUID id, String accountCode, long outgoingId, long incomingId,
                                  String reason, String key) {
        return !jdbc.query("INSERT INTO cash_custody_handovers "
                        + "(id,account_code,outgoing_operator_id,proposed_incoming_operator_id,reason,idempotency_key) "
                        + "VALUES (?::uuid,?,?,?,?,?) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id",
                (rs, row) -> rs.getObject(1, UUID.class), id.toString(), accountCode,
                outgoingId, incomingId, reason, key).isEmpty();
    }

    public Optional<HandoverRow> findHandoverById(UUID id) {
        return findHandover("WHERE id=?::uuid", id.toString());
    }

    public Optional<HandoverRow> findHandoverByIdempotencyKey(String key) {
        return findHandover("WHERE idempotency_key=?", key);
    }

    private Optional<HandoverRow> findHandover(String where, Object arg) {
        return jdbc.query("SELECT id,account_code,outgoing_operator_id,proposed_incoming_operator_id,"
                        + "initiated_at,reason,idempotency_key FROM cash_custody_handovers " + where,
                (rs, row) -> new HandoverRow(rs.getObject(1, UUID.class), rs.getString(2),
                        rs.getLong(3), rs.getLong(4), rs.getObject(5, OffsetDateTime.class),
                        rs.getString(6), rs.getString(7)), arg).stream().findFirst();
    }

    public void setPendingHandover(String accountCode, UUID handoverId) {
        jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=?::uuid,"
                        + "version=version+1,updated_at=now() WHERE account_code=?",
                handoverId.toString(), accountCode);
    }

    public Optional<HandoverActionRow> findHandoverAction(UUID handoverId) {
        return findHandoverAction("WHERE handover_id=?::uuid", handoverId.toString());
    }

    public Optional<HandoverActionRow> findHandoverActionByIdempotencyKey(String key) {
        return findHandoverAction("WHERE idempotency_key=?", key);
    }

    private Optional<HandoverActionRow> findHandoverAction(String where, Object arg) {
        return jdbc.query("SELECT id,handover_id,action_type,actor_operator_id,approval_id,reason,"
                        + "acted_at,idempotency_key FROM cash_custody_handover_actions " + where,
                (rs, row) -> new HandoverActionRow(rs.getLong(1), rs.getObject(2, UUID.class),
                        rs.getString(3), rs.getLong(4), (Long) rs.getObject(5), rs.getString(6),
                        rs.getObject(7, OffsetDateTime.class), rs.getString(8)), arg)
                .stream().findFirst();
    }

    public Optional<HandoverActionRow> insertHandoverAction(UUID handoverId, String actionType,
                                                             long actorId, Long approvalId,
                                                             String reason, String key) {
        return jdbc.query("INSERT INTO cash_custody_handover_actions "
                        + "(handover_id,action_type,actor_operator_id,approval_id,reason,idempotency_key) "
                        + "VALUES (?::uuid,?,?,?,?,?) ON CONFLICT DO NOTHING "
                        + "RETURNING id,handover_id,action_type,actor_operator_id,approval_id,reason,acted_at,idempotency_key",
                (rs, row) -> new HandoverActionRow(rs.getLong(1), rs.getObject(2, UUID.class),
                        rs.getString(3), rs.getLong(4), (Long) rs.getObject(5), rs.getString(6),
                        rs.getObject(7, OffsetDateTime.class), rs.getString(8)), handoverId.toString(),
                actionType, actorId, approvalId, reason, key).stream().findFirst();
    }

    public void completeHandover(String accountCode, long currentCustodianId) {
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=?,"
                        + "pending_custody_handover_id=NULL,version=version+1,updated_at=now() "
                        + "WHERE account_code=?", currentCustodianId, accountCode);
    }

    public List<OverviewRow> overviewRows() {
        return overviewRows(null);
    }

    /**
     * Workspace-scoped overview. An unfinished period remains current across midnight; only an
     * unrelated historical terminal period is suppressed for a different business date.
     */
    public List<OverviewRow> overviewRows(LocalDate businessDate) {
        String sql = """
                WITH read_context AS (
                    SELECT CAST(? AS date) AS business_date
                ), restricted_total AS (
                    SELECT COALESCE(sum(amount),0) AS total
                    FROM restricted_cash_envelope_current_state
                    WHERE current_state='SEALED'
                )
                SELECT a.account_code,a.display_name,a.close_cadence,
                       s.current_custodian_operator_id,cu.login_code,cu.name,
                       s.pending_custody_handover_id,h.outgoing_operator_id,oo.login_code,oo.name,
                       h.proposed_incoming_operator_id,io.login_code,io.name,h.initiated_at,
                       CASE WHEN current_period.blind_count_in_progress THEN NULL
                            WHEN base.final_event_seq IS NULL THEN NULL
                            ELSE (base.next_opening_total + COALESCE(later.total,0)) END AS available_balance,
                       (SELECT count(*) FROM cash_postings diagnostic WHERE diagnostic.account_code=a.account_code),
                       last_event.event_id,last_event.event_type,last_event.account_seq,
                       CASE WHEN current_period.blind_count_in_progress OR EXISTS (
                           SELECT 1
                           FROM cash_postings touched
                           JOIN cash_control_periods counting_period
                             ON counting_period.account_code=touched.account_code
                           WHERE touched.event_id=last_event.event_id
                             AND %s
                       ) THEN NULL ELSE last_event.signed_amount END,
                       last_event.business_date,last_event.occurred_at,
                       current_period.id,current_period.period_start,current_period.period_end,current_period.state,
                       current_period.active_close_version_id,current_period.close_revision,current_period.close_state,
                       current_period.closed_at,
                       COALESCE(variance.case_count,0),COALESCE(variance.shortage_total,0),
                       COALESCE(variance.overage_total,0),restricted_total.total,
                       EXISTS (
                           SELECT 1
                           FROM cash_control_periods baseline_period
                           JOIN cash_close_versions baseline_close
                             ON baseline_close.id=baseline_period.active_close_version_id
                           WHERE baseline_period.account_code=a.account_code
                             AND baseline_close.state='BASELINE_CLOSED'
                       ) AS baseline_established,
                       EXISTS (
                           SELECT 1
                           FROM cash_postings business_posting
                           JOIN cash_events business_event ON business_event.id=business_posting.event_id
                           WHERE business_posting.account_code=a.account_code
                             AND read_context.business_date IS NOT NULL
                             AND business_event.business_date=read_context.business_date
                       ) AS has_business_date_posting
                FROM cash_accounts a
                JOIN cash_account_states s ON s.account_code=a.account_code
                CROSS JOIN restricted_total
                CROSS JOIN read_context
                LEFT JOIN operators cu ON cu.id=s.current_custodian_operator_id
                LEFT JOIN cash_custody_handovers h ON h.id=s.pending_custody_handover_id
                LEFT JOIN operators oo ON oo.id=h.outgoing_operator_id
                LEFT JOIN operators io ON io.id=h.proposed_incoming_operator_id
                LEFT JOIN LATERAL (
                    SELECT cv.next_opening_total,cv.final_event_seq
                    FROM cash_control_periods p JOIN cash_close_versions cv ON cv.id=p.active_close_version_id
                    WHERE p.account_code=a.account_code
                    ORDER BY p.period_end DESC,cv.revision DESC LIMIT 1
                ) base ON TRUE
                LEFT JOIN LATERAL (
                    SELECT sum(p.signed_amount) AS total FROM cash_postings p
                    WHERE p.account_code=a.account_code AND p.account_seq>base.final_event_seq
                      AND p.affects_operating_expected=TRUE
                ) later ON base.final_event_seq IS NOT NULL
                LEFT JOIN LATERAL (
                    SELECT e.id AS event_id,e.event_type,p.account_seq,p.signed_amount,
                           e.business_date,e.occurred_at
                    FROM cash_postings p JOIN cash_events e ON e.id=p.event_id
                    WHERE p.account_code=a.account_code ORDER BY p.account_seq DESC LIMIT 1
                ) last_event ON TRUE
                LEFT JOIN LATERAL (
                    SELECT p.id,p.period_start,p.period_end,p.state,p.active_close_version_id,
                           cv.revision AS close_revision,cv.state AS close_state,cv.closed_at,
                           %s AS blind_count_in_progress
                    FROM cash_control_periods p LEFT JOIN cash_close_versions cv ON cv.id=p.active_close_version_id
                    WHERE p.account_code=a.account_code
                      AND (read_context.business_date IS NULL
                           OR p.state IN ('BASELINE_REQUIRED','OPEN','COUNTING',
                                          'VARIANCE_PENDING','REOPENED')
                           OR read_context.business_date BETWEEN p.period_start AND p.period_end)
                    ORDER BY p.period_end DESC,p.id DESC LIMIT 1
                ) current_period ON TRUE
                LEFT JOIN LATERAL (
                    SELECT count(*) AS case_count,
                           COALESCE(sum(abs(original_variance)) FILTER (WHERE kind='SHORTAGE'),0) AS shortage_total,
                           COALESCE(sum(original_variance) FILTER (WHERE kind='OVERAGE'),0) AS overage_total
                    FROM cash_variance_case_current_state v
                    WHERE v.account_code=a.account_code AND v.current_state<>'RESOLVED'
                ) variance ON TRUE
                WHERE a.active=TRUE
                ORDER BY CASE a.account_code
                           WHEN 'SAFE_RESERVE' THEN 1
                           WHEN 'PURCHASE_DRAWER' THEN 2
                           WHEN 'PETTY_CASH' THEN 3
                           ELSE 4
                         END,
                         a.account_code
                """.formatted(blindCountPredicate("counting_period"), blindCountPredicate("p"));
        return jdbc.query(sql, (rs, row) -> new OverviewRow(
                rs.getString(1), rs.getString(2), rs.getString(3), (Long) rs.getObject(4),
                rs.getString(5), rs.getString(6), rs.getObject(7, UUID.class),
                (Long) rs.getObject(8), rs.getString(9), rs.getString(10),
                (Long) rs.getObject(11), rs.getString(12), rs.getString(13),
                rs.getObject(14, OffsetDateTime.class), nullableExactLong(rs.getBigDecimal(15)),
                rs.getLong(16), (Long) rs.getObject(17), rs.getString(18),
                (Long) rs.getObject(19), nullableExactLong(rs.getBigDecimal(20)),
                rs.getObject(21, LocalDate.class), rs.getObject(22, OffsetDateTime.class),
                (Long) rs.getObject(23), rs.getObject(24, LocalDate.class),
                rs.getObject(25, LocalDate.class), rs.getString(26), (Long) rs.getObject(27),
                (Integer) rs.getObject(28), rs.getString(29), rs.getObject(30, OffsetDateTime.class),
                rs.getLong(31), exactLong(rs.getBigDecimal(32)), exactLong(rs.getBigDecimal(33)),
                exactLong(rs.getBigDecimal(34)), rs.getBoolean(35), rs.getBoolean(36)), businessDate);
    }

    public List<CashControlViews.ApprovalView> approvalsForEvent(EventRow event) {
        List<Object> args = new ArrayList<>();
        String predicate = "(a.aggregate_type='CASH_EVENT' AND a.aggregate_id=?)";
        args.add(Long.toString(event.id()));
        if (event.transferId() != null) {
            predicate += " OR (a.aggregate_type='CASH_TRANSFER' AND a.aggregate_id=?)";
            args.add(event.transferId().toString());
        }
        return jdbc.query("SELECT a.id,a.action_type,a.decision,o.id,o.login_code,o.name,a.reason,a.decided_at "
                        + "FROM cash_action_approvals a JOIN operators o ON o.id=a.approver_operator_id "
                        + "WHERE " + predicate + " ORDER BY a.id",
                (rs, row) -> new CashControlViews.ApprovalView(rs.getLong(1), rs.getString(2),
                        rs.getString(3), new CashControlViews.OperatorView(rs.getLong(4),
                        rs.getString(5), rs.getString(6)), rs.getString(7),
                        rs.getObject(8, OffsetDateTime.class)), args.toArray());
    }

    public CashControlViews.TransferView transferView(UUID transferId) {
        if (transferId == null) return null;
        return jdbc.query("SELECT id,from_account,to_account,amount,business_date,occurred_at "
                        + "FROM cash_transfers WHERE id=?::uuid",
                (rs, row) -> new CashControlViews.TransferView(rs.getObject(1, UUID.class),
                        rs.getString(2), rs.getString(3), exactLong(rs.getBigDecimal(4)),
                        rs.getObject(5, LocalDate.class), rs.getObject(6, OffsetDateTime.class)),
                transferId.toString()).stream().findFirst().orElse(null);
    }

    public CashControlViews.VarianceView varianceView(Long varianceCaseId) {
        if (varianceCaseId == null) return null;
        return jdbc.query("SELECT id,account_code,kind,original_expected,initial_actual,original_variance,"
                        + "current_state,cause_code,next_review_at FROM cash_variance_case_current_state WHERE id=?",
                (rs, row) -> new CashControlViews.VarianceView(rs.getLong(1), rs.getString(2),
                        rs.getString(3), exactLong(rs.getBigDecimal(4)), exactLong(rs.getBigDecimal(5)),
                        exactLong(rs.getBigDecimal(6)), rs.getString(7), rs.getString(8),
                        rs.getObject(9, OffsetDateTime.class)), varianceCaseId)
                .stream().findFirst().orElse(null);
    }

    public CashControlViews.EnvelopeView envelopeView(Long envelopeId) {
        if (envelopeId == null) return null;
        return jdbc.query("SELECT id,seal_no,amount,current_state,sealed_at,transitioned_at "
                        + "FROM restricted_cash_envelope_current_state WHERE id=?",
                (rs, row) -> new CashControlViews.EnvelopeView(rs.getLong(1), rs.getString(2),
                        exactLong(rs.getBigDecimal(3)), rs.getString(4),
                        rs.getObject(5, OffsetDateTime.class), rs.getObject(6, OffsetDateTime.class)), envelopeId)
                .stream().findFirst().orElse(null);
    }

    private static LinkedHashMap<Integer, Integer> emptyVector() {
        LinkedHashMap<Integer, Integer> result = new LinkedHashMap<>();
        for (int value : new int[]{10_000, 5_000, 1_000, 500, 100, 50, 10, 5, 1}) {
            result.put(value, 0);
        }
        return result;
    }

    private static long exactLong(BigDecimal value) {
        return value == null ? 0L : value.longValueExact();
    }

    private static Long nullableExactLong(BigDecimal value) {
        return value == null ? null : value.longValueExact();
    }
}
