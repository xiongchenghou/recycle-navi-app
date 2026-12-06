package com.scrapmetalrecycling.mapper;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/** Read/query facts unique to the cash-closing workspace. */
@Repository
public class CashClosingRepository {

    public record BaselineApprovalRow(long id, String aggregateId,
                                      long actorOperatorId, String reason,
                                      String idempotencyKey) { }

    public record OutstandingOrderRow(long slipId, int slipVersion, int slipNo,
                                      LocalDate transactionDate, Long customerId,
                                      String customerName, String fullPlate,
                                      String paymentMethod, String status, long amount,
                                      Long payoutEventId) { }

    public record OrderCloseBarrier(long periodId, String accountCode, LocalDate periodStart,
                                    LocalDate periodEnd, String state) { }

    public record OutstandingOrderState(long slipId, LocalDate transactionDate,
                                        String slipType, String paymentMethod, String status,
                                        BigDecimal totalAmount, boolean outstanding) { }

    public record ManagerAnomalyRow(String code, String severity, String accountCode,
                                    OffsetDateTime detectedAt) { }

    public record ManagerEnvelopeRow(long envelopeId, long varianceCaseId, String sealNo,
                                     long amount, String currentState,
                                     long sealedById, String sealedByLogin, String sealedByName,
                                     long receivedById, String receivedByLogin, String receivedByName,
                                     OffsetDateTime sealedAt) { }

    public record ManagerEventRow(long eventId, String eventType, String accountCode,
                                  Long signedAmount, OffsetDateTime occurredAt) { }

    public record VarianceCaseRow(String accountCode, long varianceCaseId, String kind,
                                  String state) { }

    /**
     * @param spotSettled 実査として確定済み（V72）。締めないので closeVersionId は NULL のままだが、
     *                    この点検はもう終わっている —— 見分けないと「承認待ち」から永久に出られない
     */
    public record ActiveSessionRow(UUID sessionId, int attemptCount,
                                   long openedByOperatorId, String terminalActionType,
                                   Long selectedAttemptId, Long closeVersionId,
                                   boolean spotSettled) { }

    public record PeriodDetails(long id, String accountCode, LocalDate start, LocalDate end,
                                String state, long version, Long activeCloseVersionId,
                                Long openedFromCloseVersionId) { }

    public record SessionRow(UUID id, long periodId, String accountCode, long frozenEventSeq,
                             Long frozenExpectedTotal, Long frozenCustodySeq,
                             long periodVersionAtOpen, long openedByOperatorId,
                             OffsetDateTime openedAt, String idempotencyKey) { }

    public record AttemptRow(long id, UUID sessionId, int attemptNo, long countedTotal,
                             long countedByOperatorId, OffsetDateTime countedAt,
                             String idempotencyKey) { }

    public record SessionActionRow(long id, UUID sessionId, String actionType,
                                   Long selectedAttemptId, Long approvalId,
                                   long actorOperatorId, String reason,
                                   OffsetDateTime actedAt, String idempotencyKey) { }

    public record OpeningSource(long openingTotal, long sourceEventSeq,
                                Long previousCloseVersionId, int nextRevision,
                                String activeCloseState) { }

    public record CloseRow(long id, long periodId, int revision, UUID countSessionId,
                           long selectedAttemptId, String state, Long frozenExpectedTotal,
                           long initialActualTotal, OffsetDateTime closedAt) { }

    public record VarianceLocator(UUID sessionId, long periodId, String accountCode,
                                  long selectedAttemptId, Long expectedTotal,
                                  long actualTotal) { }

    public record RestrictedCustodyRow(long lastCustodySeq) { }

    public record AccountControlSnapshot(String accountCode, long lastEventSeq,
                                         Long currentCustodianOperatorId,
                                         String currentCustodianLogin,
                                         String currentCustodianName,
                                         UUID pendingHandoverId) { }

    public record TerminalCloseRow(long closeVersionId, LocalDate periodEnd) { }

    public enum DailyClosePrerequisite { TERMINAL, NO_CLOSE_REQUIRED, INCOMPLETE }

    public record SafeFinalizeLocator(UUID sessionId, long periodId, String accountCode) { }

    public record EligibleEnvelope(long envelopeId, String sealNo, long amount) { }

    public record SafeCloseReplay(long closeVersionId, long periodId, UUID sessionId,
                                  long selectedAttemptId, String state, long closedByOperatorId,
                                  Long approvedByOperatorId, String idempotencyKey) { }

    public record EnvelopeVerification(long envelopeId, String sealNo, long verifiedAmount,
                                       long verifiedByOperatorId) { }

    public record SafeVarianceCase(long id, String kind, long originalExpected,
                                   long initialActual, long originalVariance,
                                   OffsetDateTime nextReviewAt) { }

    public record VarianceSettlementReplay(long id, String idempotencyKey,
                                           long varianceCaseId, String accountCode,
                                           String kind, long closeVersionId,
                                           UUID sessionId, long selectedAttemptId,
                                           String settlementType, long amount,
                                           long eventId, Long envelopeId,
                                           Long providerOperatorId, String providerName,
                                           long handlerOperatorId, long approvedByOperatorId,
                                           String reason, String sealNo) { }

    public record ReopenLocator(long closeVersionId, long periodId, String accountCode) { }

    public record ReopenTarget(long closeVersionId, long periodId, String accountCode,
                               LocalDate periodStart, LocalDate periodEnd, String periodState,
                               long periodVersion, Long activeCloseVersionId, int revision,
                               String closeState, long finalEventSeq, boolean latestRevision) { }

    public record ReopenApproval(long id, String actionType, String aggregateType,
                                 String aggregateId, String decision, long actorOperatorId,
                                 long approverOperatorId, String reason, String idempotencyKey) { }

    private final JdbcTemplate jdbc;

    private static final String OPERATIONAL_HORIZON_CTES = """
            WITH baseline AS (
              SELECT p.account_code, min(p.period_end) AS period_end
              FROM cash_control_periods p
              JOIN cash_close_versions cv ON cv.id=p.active_close_version_id
              WHERE cv.state='BASELINE_CLOSED'
              GROUP BY p.account_code
            ), horizon AS (
              SELECT CASE WHEN count(*)=3 AND min(period_end)=max(period_end)
                          THEN min(period_end)+1 ELSE NULL END AS first_day
              FROM baseline
            )
            """;

    /** One SQL truth shared by workspace list/count and Slip mutation transitions. */
    private static final String OUTSTANDING_ORDER_PREDICATE = "\n" + """
            horizon.first_day IS NOT NULL
              AND s.transaction_date::date>=horizon.first_day
              AND s.slip_type='PURCHASE'
              AND s.payment_method='CASH'
              AND s.status<>'VOID'
              AND COALESCE(s.is_test, FALSE) = FALSE
              AND s.total_amount>0
              AND NOT EXISTS (
                SELECT 1 FROM cash_events e
                WHERE e.event_type='CASH_ORDER_PAID_OUT'
                  AND e.source_type='CASH_ORDER'
                  AND e.source_id=s.id::text
                  AND e.source_version=1)
            """;

    public CashClosingRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** First operational day exists only after all three baseline closes are real and aligned. */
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

    /** Exact Task 3 obligation after the real three-account baseline horizon. */
    public List<OutstandingOrderRow> outstandingOrders(LocalDate businessDate) {
        return jdbc.query(OPERATIONAL_HORIZON_CTES + """
                SELECT s.id,s.version,s.slip_no,s.transaction_date::date,s.customer_id,
                       s.customer_name,
                       btrim(concat_ws(' ',
                         COALESCE(NULLIF(btrim(s.plate_region),''),NULLIF(btrim(s.region),'')),
                         NULLIF(btrim(s.plate_class),''),NULLIF(btrim(s.plate_kana),''),
                         NULLIF(btrim(s.plate_no),''))) AS full_plate,
                       s.payment_method,s.status,s.total_amount,NULL::bigint AS payout_event_id
                FROM slips s
                CROSS JOIN horizon
                WHERE s.transaction_date::date=?
                  AND """ + OUTSTANDING_ORDER_PREDICATE + """
                ORDER BY s.transaction_date,s.id
                LIMIT 100
                """, (rs, row) -> new OutstandingOrderRow(rs.getLong(1), rs.getInt(2),
                rs.getInt(3), rs.getObject(4, LocalDate.class), (Long) rs.getObject(5),
                rs.getString(6), rs.getString(7), rs.getString(8), rs.getString(9),
                rs.getBigDecimal(10).longValueExact(), (Long) rs.getObject(11)), businessDate);
    }

    /** Count separately from the capped workspace rows so a 409 can be actionable without leaking rows. */
    public long outstandingOrderCount(LocalDate businessDate) {
        return jdbc.queryForObject(OPERATIONAL_HORIZON_CTES + """
                SELECT count(*) FROM slips s CROSS JOIN horizon
                WHERE s.transaction_date::date=?
                  AND """ + OUTSTANDING_ORDER_PREDICATE, Long.class, businessDate);
    }

    /** Global outstanding-order mutex. This row is seeded by V60 and is never created here. */
    public void lockOutstandingOrderMutationGuard() {
        jdbc.queryForObject("""
                SELECT account_code FROM cash_account_states
                WHERE account_code='PURCHASE_DRAWER'
                FOR UPDATE
                """, String.class);
    }

    /** Reread the mutable locator only after the PURCHASE account mutex is held. */
    public LocalDate findOutstandingOrderDate(long slipId) {
        return jdbc.queryForObject("SELECT transaction_date::date FROM slips WHERE id=?",
                LocalDate.class, slipId);
    }

    /** Lock every existing drawer/safe close barrier covering an affected date, terminal included. */
    public List<OrderCloseBarrier> lockExistingOrderCloseBarriers(Set<LocalDate> affectedDates) {
        if (affectedDates == null || affectedDates.isEmpty()) return List.of();
        List<LocalDate> dates = affectedDates.stream().filter(Objects::nonNull).sorted().toList();
        if (dates.isEmpty()) return List.of();
        String values = String.join(",", java.util.Collections.nCopies(dates.size(), "(?::date)"));
        return jdbc.query("""
                        WITH affected_date(d) AS (VALUES %s)
                        SELECT p.id,p.account_code,p.period_start,p.period_end,p.state
                        FROM cash_control_periods p
                        WHERE ((p.account_code='PURCHASE_DRAWER' AND p.cadence='DAILY')
                            OR (p.account_code='SAFE_RESERVE' AND p.cadence='MONTHLY'))
                          AND EXISTS (SELECT 1 FROM affected_date d
                                      WHERE d.d BETWEEN p.period_start AND p.period_end)
                        ORDER BY p.account_code,p.period_start,p.id
                        FOR UPDATE
                        """.formatted(values),
                (rs, row) -> new OrderCloseBarrier(rs.getLong(1), rs.getString(2),
                        rs.getObject(3, LocalDate.class), rs.getObject(4, LocalDate.class),
                        rs.getString(5)),
                dates.toArray());
    }

    /** Lock and reread the canonical mutable facts after account and period locks. */
    public OutstandingOrderState lockOutstandingOrderState(long slipId) {
        return jdbc.queryForObject(OPERATIONAL_HORIZON_CTES + """
                        SELECT s.id,s.transaction_date::date,s.slip_type,s.payment_method,s.status,
                               s.total_amount,(
                        """ + OUTSTANDING_ORDER_PREDICATE + """
                               ) AS outstanding
                        FROM slips s CROSS JOIN horizon
                        WHERE s.id=?
                        FOR UPDATE OF s
                        """,
                (rs, row) -> new OutstandingOrderState(rs.getLong(1),
                        rs.getObject(2, LocalDate.class), rs.getString(3), rs.getString(4),
                        rs.getString(5), rs.getBigDecimal(6), rs.getBoolean(7)), slipId);
    }

    /** Evaluate a proposed row with the same canonical SQL truth, including source_version=1 payout. */
    public boolean isOutstandingOrderProjection(Long slipId, LocalDate transactionDate,
                                                String slipType, String paymentMethod,
                                                String status, BigDecimal totalAmount) {
        return Boolean.TRUE.equals(jdbc.queryForObject(OPERATIONAL_HORIZON_CTES + """
                , s AS (
                  SELECT ?::bigint AS id,?::date AS transaction_date,?::text AS slip_type,
                         ?::text AS payment_method,?::text AS status,?::numeric AS total_amount,
                         -- テストの印は伝票の行から（V123・新しい伝票は FALSE）。述語が s.is_test を読む
                         COALESCE((SELECT sl.is_test FROM slips sl WHERE sl.id=?::bigint),FALSE) AS is_test
                )
                SELECT EXISTS (SELECT 1 FROM s CROSS JOIN horizon WHERE
                """ + OUTSTANDING_ORDER_PREDICATE + ")", Boolean.class,
                slipId, transactionDate, slipType, paymentMethod, status, totalAmount, slipId));
    }

    public boolean hasCashActivity(String accountCode, LocalDate businessDate) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (
                  SELECT 1 FROM cash_postings posting
                  JOIN cash_events event ON event.id=posting.event_id
                  WHERE posting.account_code=? AND event.business_date=?
                )
                """, Boolean.class, accountCode, businessDate));
    }

    public Optional<BaselineApprovalRow> findBaselineApprovalByKey(String key) {
        return jdbc.query("""
                SELECT id,aggregate_id,actor_operator_id,reason,idempotency_key
                FROM cash_action_approvals
                WHERE idempotency_key=?
                """, (rs, row) -> new BaselineApprovalRow(rs.getLong(1), rs.getString(2),
                rs.getLong(3), rs.getString(4), rs.getString(5)), key).stream().findFirst();
    }

    /** V60 fact rows only; seeded account/state singletons are intentionally excluded. */
    public long countAnyCashFacts() {
        return jdbc.queryForObject("""
                SELECT
                  (SELECT count(*) FROM cash_control_periods)
                + (SELECT count(*) FROM cash_count_sessions)
                + (SELECT count(*) FROM cash_count_attempts)
                + (SELECT count(*) FROM cash_count_session_actions)
                + (SELECT count(*) FROM cash_close_versions)
                + (SELECT count(*) FROM cash_variance_cases)
                + (SELECT count(*) FROM cash_variance_case_actions)
                + (SELECT count(*) FROM cash_variance_settlements)
                + (SELECT count(*) FROM restricted_cash_envelopes)
                + (SELECT count(*) FROM restricted_cash_envelope_actions)
                + (SELECT count(*) FROM cash_events)
                + (SELECT count(*) FROM cash_postings)
                + (SELECT count(*) FROM cash_transfers)
                + (SELECT count(*) FROM cash_custody_handovers)
                + (SELECT count(*) FROM cash_custody_handover_actions)
                + (SELECT count(*) FROM cash_action_approvals)
                """, Long.class);
    }

    public long insertBaselinePeriod(String accountCode, LocalDate start, LocalDate end,
                                     String cadence) {
        return jdbc.queryForObject("""
                INSERT INTO cash_control_periods
                  (account_code,period_start,period_end,cadence,state)
                VALUES (?,?,?,?,'BASELINE_REQUIRED')
                RETURNING id
                """, Long.class, accountCode, start, end, cadence);
    }

    public long insertBaselineApproval(String aggregateId, long actorId,
                                       String reason, String key) {
        return jdbc.queryForObject("""
                INSERT INTO cash_action_approvals
                  (action_type,aggregate_type,aggregate_id,decision,actor_operator_id,
                   approver_operator_id,reason,idempotency_key)
                VALUES ('FUND_MANAGEMENT','CASH_CUTOVER_BASELINE',?,'APPROVED',?,?,?,?)
                RETURNING id
                """, Long.class, aggregateId, actorId, actorId, reason, key);
    }

    public int setInitialCustodians(long purchaseOperatorId, long pettyOperatorId) {
        return jdbc.update("""
                UPDATE cash_account_states
                SET current_custodian_operator_id=CASE account_code
                      WHEN 'PURCHASE_DRAWER' THEN ?
                      WHEN 'PETTY_CASH' THEN ?
                    END,
                    version=version+1,
                    updated_at=now()
                WHERE account_code IN ('PURCHASE_DRAWER','PETTY_CASH')
                  AND current_custodian_operator_id IS NULL
                  AND pending_custody_handover_id IS NULL
                """, purchaseOperatorId, pettyOperatorId);
    }

    public Optional<CashControlRepository.OperatorRow> findActiveOperator(long operatorId) {
        return jdbc.query("""
                SELECT id,login_code,name,role,active
                FROM operators
                WHERE id=? AND active=TRUE
                """, (rs, row) -> new CashControlRepository.OperatorRow(rs.getLong(1),
                rs.getString(2), rs.getString(3), rs.getString(4), rs.getBoolean(5)),
                operatorId).stream().findFirst();
    }

    public List<ManagerAnomalyRow> managerAnomalies() {
        return jdbc.query("""
                SELECT code,severity,account_code,detected_at
                FROM (
                  SELECT 'VARIANCE_' || v.current_state AS code,
                         CASE WHEN v.current_state='OPEN' THEN 'CRITICAL' ELSE 'WARNING' END AS severity,
                         v.account_code,v.created_at AS detected_at
                  FROM cash_variance_case_current_state v
                  WHERE v.current_state<>'RESOLVED'
                  UNION ALL
                  SELECT 'CUSTODY_PENDING','WARNING',s.account_code,h.initiated_at
                  FROM cash_account_states s
                  JOIN cash_custody_handovers h ON h.id=s.pending_custody_handover_id
                ) facts
                ORDER BY CASE severity WHEN 'CRITICAL' THEN 0 WHEN 'WARNING' THEN 1 ELSE 2 END,
                         detected_at ASC,account_code,code
                LIMIT 100
                """, (rs, row) -> new ManagerAnomalyRow(rs.getString(1), rs.getString(2),
                rs.getString(3), rs.getObject(4, OffsetDateTime.class)));
    }

    /** One bounded queue read for the workspace; avoids per-account variance lookups. */
    public List<VarianceCaseRow> currentVarianceCases() {
        return jdbc.query("""
                SELECT account_code,id,kind,current_state
                FROM cash_variance_case_current_state
                WHERE current_state<>'RESOLVED'
                ORDER BY CASE current_state WHEN 'OPEN' THEN 0 ELSE 1 END, created_at ASC,id ASC
                LIMIT 101
                """, (rs, row) -> new VarianceCaseRow(rs.getString(1), rs.getLong(2),
                rs.getString(3), rs.getString(4)));
    }

    /** Highest-priority unresolved case per account for the three account cards. */
    public List<VarianceCaseRow> currentVarianceCasesByAccount() {
        return jdbc.query("""
                SELECT account_code,id,kind,current_state FROM (
                  SELECT account_code,id,kind,current_state,
                         row_number() OVER (PARTITION BY account_code ORDER BY
                           CASE current_state WHEN 'OPEN' THEN 0 ELSE 1 END, created_at ASC,id ASC) AS position
                  FROM cash_variance_case_current_state WHERE current_state<>'RESOLVED'
                ) ranked WHERE position=1
                """, (rs, row) -> new VarianceCaseRow(rs.getString(1), rs.getLong(2),
                rs.getString(3), rs.getString(4)));
    }

    public List<ManagerEnvelopeRow> managerEnvelopes() {
        return jdbc.query("""
                SELECT envelope.id,envelope.variance_case_id,envelope.seal_no,envelope.amount,
                       envelope.current_state,
                       sealed.id,sealed.login_code,sealed.name,
                       received.id,received.login_code,received.name,envelope.sealed_at
                FROM restricted_cash_envelope_current_state envelope
                JOIN operators sealed ON sealed.id=envelope.sealed_by_operator_id
                JOIN operators received ON received.id=envelope.received_by_operator_id
                ORDER BY envelope.sealed_at DESC,envelope.id DESC
                LIMIT 100
                """, (rs, row) -> new ManagerEnvelopeRow(rs.getLong(1), rs.getLong(2),
                rs.getString(3), rs.getBigDecimal(4).longValueExact(), rs.getString(5),
                rs.getLong(6), rs.getString(7), rs.getString(8),
                rs.getLong(9), rs.getString(10), rs.getString(11),
                rs.getObject(12, OffsetDateTime.class)));
    }

    public List<ManagerEventRow> managerEvents() {
        return jdbc.query("""
                SELECT e.id,e.event_type,p.account_code,
                       CASE WHEN EXISTS (
                           SELECT 1
                           FROM cash_postings touched
                           JOIN cash_control_periods period
                             ON period.account_code=touched.account_code
                           WHERE touched.event_id=e.id
                             AND (
                               period.state='COUNTING'
                               OR EXISTS (
                                 SELECT 1
                                 FROM cash_count_sessions session
                                 WHERE session.period_id=period.id
                                   AND NOT EXISTS (
                                     SELECT 1 FROM cash_count_session_actions terminal
                                     WHERE terminal.session_id=session.id
                                   )
                               )
                             )
                       ) THEN NULL ELSE p.signed_amount END AS signed_amount,
                       e.occurred_at
                FROM cash_events e
                JOIN cash_postings p ON p.event_id=e.id
                ORDER BY e.occurred_at DESC,e.id DESC,p.account_code
                LIMIT 100
                """, (rs, row) -> new ManagerEventRow(rs.getLong(1), rs.getString(2),
                rs.getString(3), rs.getBigDecimal(4) == null ? null
                : rs.getBigDecimal(4).longValueExact(), rs.getObject(5, OffsetDateTime.class)));
    }

    /** Latest session projection including terminal selection and close without join multiplication. */
    public Optional<ActiveSessionRow> findOpenSessionForPeriod(long periodId) {
        return jdbc.query("""
                SELECT s.id,
                       (SELECT count(*)::int FROM cash_count_attempts a WHERE a.session_id=s.id),
                       s.opened_by_operator_id,terminal.action_type,
                       terminal.selected_attempt_id,close.id,
                       EXISTS (SELECT 1 FROM cash_spot_counts sc WHERE sc.session_id=s.id)
                FROM cash_count_sessions s
                LEFT JOIN cash_count_session_actions terminal ON terminal.session_id=s.id
                LEFT JOIN LATERAL (
                  SELECT id FROM cash_close_versions close
                  WHERE close.count_session_id=s.id
                  ORDER BY close.revision DESC,close.id DESC LIMIT 1
                ) close ON TRUE
                WHERE s.period_id=?
                ORDER BY s.opened_at DESC,s.id DESC
                LIMIT 1
                """, (rs, row) -> new ActiveSessionRow(rs.getObject(1, UUID.class),
                rs.getInt(2), rs.getLong(3), rs.getString(4),
                (Long) rs.getObject(5), (Long) rs.getObject(6), rs.getBoolean(7)), periodId)
                .stream().findFirst();
    }

    public Optional<PeriodDetails> lockPeriodById(long periodId) {
        return jdbc.query("""
                SELECT id,account_code,period_start,period_end,state,version,
                       active_close_version_id,opened_from_close_version_id
                FROM cash_control_periods WHERE id=? FOR UPDATE
                """, (rs, row) -> periodDetails(rs), periodId).stream().findFirst();
    }

    public Optional<PeriodDetails> findPeriodById(long periodId) {
        return jdbc.query("""
                SELECT id,account_code,period_start,period_end,state,version,
                       active_close_version_id,opened_from_close_version_id
                FROM cash_control_periods WHERE id=?
                """, (rs, row) -> periodDetails(rs), periodId).stream().findFirst();
    }

    /** Read-only identity locator used before taking the global account -> period locks. */
    public Optional<ReopenLocator> findReopenLocator(long closeVersionId) {
        return jdbc.query("""
                SELECT close.id,close.period_id,period.account_code
                FROM cash_close_versions close
                JOIN cash_control_periods period ON period.id=close.period_id
                WHERE close.id=?
                """, (rs, row) -> new ReopenLocator(rs.getLong(1), rs.getLong(2),
                rs.getString(3)), closeVersionId).stream().findFirst();
    }

    /** Re-read only after the target period is locked. */
    public Optional<ReopenTarget> findReopenTarget(long closeVersionId) {
        return jdbc.query("""
                SELECT close.id,period.id,period.account_code,period.period_start,
                       period.period_end,period.state,period.version,
                       period.active_close_version_id,close.revision,close.state,
                       close.final_event_seq,
                       NOT EXISTS (SELECT 1 FROM cash_close_versions later
                                   WHERE later.period_id=period.id
                                     AND later.revision>close.revision) AS latest_revision
                FROM cash_close_versions close
                JOIN cash_control_periods period ON period.id=close.period_id
                WHERE close.id=?
                """, (rs, row) -> new ReopenTarget(rs.getLong(1), rs.getLong(2),
                rs.getString(3), rs.getObject(4, LocalDate.class),
                rs.getObject(5, LocalDate.class), rs.getString(6), rs.getLong(7),
                (Long) rs.getObject(8), rs.getInt(9), rs.getString(10),
                rs.getLong(11), rs.getBoolean(12)), closeVersionId).stream().findFirst();
    }

    public Optional<ReopenApproval> lockReopenApprovalByKey(String key) {
        return jdbc.query("""
                SELECT id,action_type,aggregate_type,aggregate_id,decision,
                       actor_operator_id,approver_operator_id,reason,idempotency_key
                FROM cash_action_approvals WHERE idempotency_key=? FOR UPDATE
                """, (rs, row) -> reopenApproval(rs), key).stream().findFirst();
    }

    public Optional<ReopenApproval> findReopenApprovalByKey(String key) {
        return jdbc.query("""
                SELECT id,action_type,aggregate_type,aggregate_id,decision,
                       actor_operator_id,approver_operator_id,reason,idempotency_key
                FROM cash_action_approvals WHERE idempotency_key=?
                """, (rs, row) -> reopenApproval(rs), key).stream().findFirst();
    }

    public boolean hasUnterminatedCountSession(long periodId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (
                  SELECT 1 FROM cash_count_sessions session
                  WHERE session.period_id=?
                    AND NOT EXISTS (
                      SELECT 1 FROM cash_count_session_actions terminal
                      WHERE terminal.session_id=session.id))
                """, Boolean.class, periodId));
    }

    public Optional<Long> tryInsertReopenApproval(long closeVersionId, long adminOperatorId,
                                                  String reason, String key) {
        return jdbc.query("""
                INSERT INTO cash_action_approvals
                  (action_type,aggregate_type,aggregate_id,decision,actor_operator_id,
                   approver_operator_id,reason,idempotency_key)
                VALUES ('REOPEN','CASH_CLOSE_VERSION',?,'APPROVED',?,?,?,?)
                ON CONFLICT (idempotency_key) DO NOTHING RETURNING id
                """, (rs, row) -> rs.getLong(1), Long.toString(closeVersionId),
                adminOperatorId, adminOperatorId, reason, key).stream().findFirst();
    }

    /** New-request-only cutoff facts. The exact replay path must run before this query. */
    public boolean reopenCutoffsSatisfied(ReopenTarget target) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT
                  NOT EXISTS (
                    SELECT 1 FROM cash_control_periods later
                    WHERE later.account_code=? AND later.period_start>?
                  )
                  AND NOT EXISTS (
                    SELECT 1 FROM cash_control_periods dependent
                    WHERE dependent.opened_from_close_version_id=?
                  )
                  AND NOT EXISTS (
                    SELECT 1 FROM cash_count_sessions session
                    WHERE session.period_id=?
                      AND NOT EXISTS (SELECT 1 FROM cash_count_session_actions terminal
                                      WHERE terminal.session_id=session.id)
                  )
                  AND EXISTS (
                    SELECT 1
                    FROM cash_close_versions close
                    JOIN cash_control_periods period ON period.id=close.period_id
                    JOIN cash_count_sessions session ON session.id=close.count_session_id
                    JOIN cash_count_attempts attempt
                      ON attempt.id=close.selected_attempt_id
                     AND attempt.session_id=session.id
                    JOIN cash_count_session_actions terminal
                      ON terminal.session_id=session.id
                     AND terminal.action_type IN ('COMPLETED','ADJUDICATED')
                     AND terminal.selected_attempt_id=attempt.id
                    WHERE close.id=? AND close.period_id=?
                      AND session.period_id=close.period_id
                      AND session.frozen_event_seq=close.frozen_event_seq
                      AND session.frozen_expected_total IS NOT DISTINCT FROM close.frozen_expected_total
                      AND session.frozen_custody_seq IS NOT DISTINCT FROM close.frozen_custody_seq
                      AND attempt.counted_total=close.initial_actual_total
                      AND (SELECT count(*) FROM cash_count_denomination_lines line
                           WHERE line.attempt_id=attempt.id)=9
                      AND (SELECT COALESCE(sum(line_amount),0)
                           FROM cash_count_denomination_lines line
                           WHERE line.attempt_id=attempt.id)=attempt.counted_total
                      AND (
                        (period.account_code<>'SAFE_RESERVE'
                         AND close.frozen_custody_seq IS NULL
                         AND close.loose_cash_total IS NULL
                         AND close.sealed_verified_total IS NULL
                         AND NOT EXISTS (SELECT 1 FROM cash_close_envelope_verifications verification
                                         WHERE verification.close_version_id=close.id))
                        OR
                        (period.account_code='SAFE_RESERVE'
                         AND close.approved_by_operator_id IS NOT NULL
                         AND close.approved_by_operator_id=close.closed_by_operator_id
                         AND close.frozen_custody_seq IS NOT NULL
                         AND close.frozen_custody_seq=session.frozen_custody_seq
                         AND close.sealed_verified_total=(
                           SELECT COALESCE(sum(verification.verified_amount),0)
                           FROM cash_close_envelope_verifications verification
                           WHERE verification.close_version_id=close.id)
                         AND NOT EXISTS (
                           SELECT 1 FROM restricted_cash_envelopes envelope
                           WHERE envelope.seal_custody_seq<=close.frozen_custody_seq
                             AND NOT EXISTS (
                               SELECT 1 FROM restricted_cash_envelope_actions release
                               WHERE release.envelope_id=envelope.id
                                 AND release.custody_seq<=close.frozen_custody_seq)
                             AND NOT EXISTS (
                               SELECT 1 FROM cash_close_envelope_verifications verification
                               WHERE verification.close_version_id=close.id
                                 AND verification.envelope_id=envelope.id
                                 AND verification.verified_amount=envelope.amount
                                 AND verification.verified_by_operator_id
                                     =close.approved_by_operator_id))
                         AND NOT EXISTS (
                           SELECT 1 FROM cash_close_envelope_verifications verification
                           JOIN restricted_cash_envelopes envelope
                             ON envelope.id=verification.envelope_id
                           WHERE verification.close_version_id=close.id
                             AND (verification.verified_amount<>envelope.amount
                               OR verification.verified_by_operator_id
                                  IS DISTINCT FROM close.approved_by_operator_id
                               OR envelope.seal_custody_seq>close.frozen_custody_seq
                               OR EXISTS (
                                 SELECT 1 FROM restricted_cash_envelope_actions release
                                 WHERE release.envelope_id=envelope.id
                                   AND release.custody_seq<=close.frozen_custody_seq))))
                      )
                      AND (
                        (close.state IN ('BASELINE_CLOSED','CLOSED_OK')
                         AND close.final_event_seq=close.frozen_event_seq
                         AND NOT EXISTS (SELECT 1 FROM cash_variance_cases variance_case
                                         WHERE variance_case.close_version_id=close.id))
                        OR
                        (close.state='CLOSED_VARIANCE_SETTLED'
                         AND close.final_event_seq=close.frozen_event_seq+1
                         AND (SELECT count(*) FROM cash_variance_cases variance_case
                              JOIN cash_variance_case_actions temporary
                                ON temporary.variance_case_id=variance_case.id
                               AND temporary.action_type='TEMP_SETTLED'
                              JOIN cash_action_approvals approval
                                ON approval.id=temporary.approval_id
                               AND approval.action_type='VARIANCE_SETTLEMENT'
                               AND approval.aggregate_type='CASH_VARIANCE_CASE'
                               AND approval.aggregate_id=variance_case.id::text
                               AND approval.decision='APPROVED'
                               AND approval.actor_operator_id=temporary.actor_operator_id
                               AND approval.approver_operator_id=temporary.actor_operator_id
                               AND approval.reason=temporary.reason
                              JOIN cash_variance_settlements settlement
                                ON settlement.variance_case_id=variance_case.id
                               AND settlement.case_action_id=temporary.id
                               AND settlement.approved_by_operator_id
                                   =approval.approver_operator_id
                               AND settlement.cash_handler_operator_id
                                   =session.opened_by_operator_id
                               AND settlement.reason=temporary.reason
                              JOIN cash_events event ON event.id=settlement.event_id
                               AND event.variance_case_id=variance_case.id
                               AND event.source_type='VARIANCE'
                               AND event.source_id=variance_case.id::text
                               AND event.source_version=1
                               AND event.business_date=period.period_end
                               AND event.envelope_id IS NOT DISTINCT FROM settlement.envelope_id
                               AND event.amount=settlement.amount
                               AND event.actor_operator_id=temporary.actor_operator_id
                               AND event.reason=temporary.reason
                              JOIN cash_postings posting ON posting.event_id=event.id
                               AND posting.account_code=variance_case.account_code
                               AND posting.account_seq=close.final_event_seq
                               AND NOT posting.affects_operating_expected
                              WHERE variance_case.close_version_id=close.id
                                AND close.closed_by_operator_id=temporary.actor_operator_id
                                AND close.approved_by_operator_id=approval.approver_operator_id
                                AND settlement.amount=abs(variance_case.original_variance)
                                AND settlement.cash_handler_operator_id IS NOT NULL
                                AND (SELECT COALESCE(sum(line_amount),0)
                                     FROM cash_event_denomination_lines denomination
                                     WHERE denomination.event_id=event.id)=settlement.amount
                                AND NOT EXISTS (
                                  SELECT 1 FROM cash_event_denomination_lines denomination
                                  WHERE denomination.event_id=event.id
                                    AND denomination.quantity<=0)
                                AND (
                                  (variance_case.kind='SHORTAGE'
                                   AND settlement.settlement_type='SHORTAGE_TOPUP'
                                   AND settlement.envelope_id IS NULL
                                   AND event.event_type='SHORTAGE_TOPUP_IN'
                                   AND posting.signed_amount=settlement.amount
                                   AND ((settlement.funds_provider_operator_id IS NOT NULL)
                                     <> (COALESCE(length(btrim(settlement.funds_provider_name)),0)>0)))
                                  OR
                                  (variance_case.kind='OVERAGE'
                                   AND settlement.settlement_type='OVERAGE_SEALED'
                                   AND event.event_type='OVERAGE_SEAL'
                                   AND posting.signed_amount=-settlement.amount
                                   AND settlement.funds_provider_operator_id IS NULL
                                   AND COALESCE(length(btrim(settlement.funds_provider_name)),0)=0
                                   AND EXISTS (
                                     SELECT 1 FROM restricted_cash_envelopes envelope
                                     WHERE envelope.id=settlement.envelope_id
                                       AND envelope.variance_case_id=variance_case.id
                                       AND envelope.amount=settlement.amount
                                       AND envelope.seal_event_id=event.id
                                       AND envelope.sealed_by_operator_id
                                           =settlement.cash_handler_operator_id
                                       AND envelope.received_by_operator_id
                                           =settlement.approved_by_operator_id))))=1)
                        OR
                        (close.state='CLOSED_WITH_OPEN_VARIANCE'
                         AND close.final_event_seq=close.frozen_event_seq
                         AND (SELECT count(*) FROM cash_variance_cases variance_case
                              WHERE variance_case.close_version_id=close.id
                                AND variance_case.account_code='SAFE_RESERVE'
                                AND variance_case.status='OPEN')=1
                         AND NOT EXISTS (
                           SELECT 1 FROM cash_variance_case_actions action
                           JOIN cash_variance_cases variance_case
                             ON variance_case.id=action.variance_case_id
                           WHERE variance_case.close_version_id=close.id))
                      )
                  )
                """, Boolean.class, target.accountCode(), target.periodStart(),
                target.closeVersionId(), target.periodId(), target.closeVersionId(),
                target.periodId()));
    }

    /** Snapshot-only workspace guidance; POST repeats this under account -> period locks. */
    public boolean reopenEligibleForRead(long closeVersionId, LocalDate businessDate,
                                         long accountLastEventSeq) {
        Optional<ReopenTarget> found = findReopenTarget(closeVersionId);
        if (found.isEmpty()) return false;
        ReopenTarget target = found.get();
        boolean terminalState = Set.of("BASELINE_CLOSED", "CLOSED_OK",
                        "CLOSED_VARIANCE_SETTLED", "CLOSED_WITH_OPEN_VARIANCE")
                .contains(target.closeState());
        return terminalState
                && Objects.equals(target.activeCloseVersionId(), target.closeVersionId())
                && target.latestRevision()
                && target.periodState().equals(target.closeState())
                && !businessDate.isBefore(target.periodStart())
                && !businessDate.isAfter(target.periodEnd())
                && accountLastEventSeq == target.finalEventSeq()
                && reopenCutoffsSatisfied(target);
    }

    /** Locks the active, target-date, and immediately preceding terminal periods in global order. */
    public List<PeriodDetails> lockSafeRelatedPeriods(LocalDate targetDate) {
        LocalDate monthStart = targetDate.withDayOfMonth(1);
        return jdbc.query("""
                SELECT id,account_code,period_start,period_end,state,version,
                       active_close_version_id,opened_from_close_version_id
                FROM cash_control_periods period
                WHERE account_code IN ('PETTY_CASH','PURCHASE_DRAWER','SAFE_RESERVE')
                  AND (
                   state IN ('BASELINE_REQUIRED','OPEN','COUNTING','VARIANCE_PENDING','REOPENED')
                   OR period_start IN (?,?) OR id IN (
                     SELECT prior.id FROM (
                       SELECT DISTINCT ON (account_code) id
                       FROM cash_control_periods
                       WHERE account_code IN ('PETTY_CASH','PURCHASE_DRAWER','SAFE_RESERVE')
                         AND period_end<?
                         AND state IN ('BASELINE_CLOSED','CLOSED_OK',
                           'CLOSED_VARIANCE_SETTLED','CLOSED_WITH_OPEN_VARIANCE')
                       ORDER BY account_code,period_end DESC,id DESC
                     ) prior)
                  )
                ORDER BY account_code,period_start,id
                FOR UPDATE
                """, (rs, row) -> periodDetails(rs), monthStart, targetDate, monthStart);
    }

    public Optional<TerminalCloseRow> latestTerminalCloseBefore(String accountCode,
                                                                LocalDate periodStart) {
        return jdbc.query("""
                SELECT close.id,period.period_end
                FROM cash_control_periods period
                JOIN cash_close_versions close ON close.id=period.active_close_version_id
                WHERE period.account_code=? AND period.period_end<?
                  AND period.state IN ('BASELINE_CLOSED','CLOSED_OK',
                    'CLOSED_VARIANCE_SETTLED','CLOSED_WITH_OPEN_VARIANCE')
                  AND close.state=period.state
                ORDER BY period.period_end DESC,close.revision DESC,close.id DESC LIMIT 1
                """, (rs, row) -> new TerminalCloseRow(rs.getLong(1),
                rs.getObject(2, LocalDate.class)), accountCode, periodStart).stream().findFirst();
    }

    public long insertOperationalSafePeriod(LocalDate start, LocalDate end,
                                            long openedFromCloseVersionId) {
        return jdbc.queryForObject("""
                INSERT INTO cash_control_periods
                  (account_code,period_start,period_end,cadence,state,opened_from_close_version_id)
                VALUES ('SAFE_RESERVE',?,?,'MONTHLY','OPEN',?) RETURNING id
                """, Long.class, start, end, openedFromCloseVersionId);
    }

    public boolean hasPostingInRange(String accountCode, LocalDate start, LocalDate end) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (
                  SELECT 1 FROM cash_postings posting
                  JOIN cash_events event ON event.id=posting.event_id
                  WHERE posting.account_code=? AND event.business_date BETWEEN ? AND ?)
                """, Boolean.class, accountCode, start, end));
    }

    public DailyClosePrerequisite dailyClosePrerequisite(String accountCode,
                                                         LocalDate targetDate) {
        LocalDate monthStart = targetDate.withDayOfMonth(1);
        Boolean incompleteInMonth = jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM cash_control_periods
                  WHERE account_code=? AND period_start BETWEEN ? AND ?
                    AND state IN ('BASELINE_REQUIRED','OPEN','COUNTING',
                                  'VARIANCE_PENDING','REOPENED'))
                """, Boolean.class, accountCode, monthStart, targetDate);
        if (Boolean.TRUE.equals(incompleteInMonth)) return DailyClosePrerequisite.INCOMPLETE;
        if ("PURCHASE_DRAWER".equals(accountCode) && outstandingOrderCount(targetDate) > 0) {
            return DailyClosePrerequisite.INCOMPLETE;
        }

        Integer targetPeriods = jdbc.queryForObject("""
                SELECT count(*) FROM cash_control_periods
                WHERE account_code=? AND period_start=? AND period_end=?
                """, Integer.class, accountCode, targetDate, targetDate);
        if (targetPeriods != null && targetPeriods > 0) {
            Boolean exactTerminal = jdbc.queryForObject("""
                    SELECT EXISTS (
                      SELECT 1
                      FROM cash_control_periods period
                      JOIN cash_close_versions close ON close.id=period.active_close_version_id
                      JOIN cash_count_sessions session ON session.id=close.count_session_id
                      JOIN cash_count_session_actions terminal
                        ON terminal.session_id=session.id
                       AND terminal.action_type IN ('COMPLETED','ADJUDICATED')
                       AND terminal.selected_attempt_id=close.selected_attempt_id
                      JOIN cash_count_attempts attempt
                        ON attempt.id=close.selected_attempt_id AND attempt.session_id=session.id
                      WHERE period.account_code=? AND period.period_start=? AND period.period_end=?
                        AND period.cadence='DAILY'
                        AND period.state IN ('BASELINE_CLOSED','CLOSED_OK','CLOSED_VARIANCE_SETTLED')
                        AND close.period_id=period.id AND close.state=period.state
                        AND NOT EXISTS (SELECT 1 FROM cash_close_versions later
                          WHERE later.period_id=period.id AND later.revision>close.revision)
                        AND (period.state<>'CLOSED_VARIANCE_SETTLED' OR EXISTS (
                          SELECT 1 FROM cash_variance_cases variance_case
                          JOIN cash_variance_settlements settlement
                            ON settlement.variance_case_id=variance_case.id
                          JOIN cash_variance_case_actions temporary
                            ON temporary.id=settlement.case_action_id
                           AND temporary.variance_case_id=variance_case.id
                           AND temporary.action_type='TEMP_SETTLED'
                          LEFT JOIN restricted_cash_envelopes envelope
                            ON envelope.id=settlement.envelope_id
                          WHERE variance_case.close_version_id=close.id
                            AND settlement.amount=abs(variance_case.original_variance)
                            AND ((variance_case.kind='SHORTAGE' AND settlement.envelope_id IS NULL)
                              OR (variance_case.kind='OVERAGE' AND envelope.id IS NOT NULL
                                  AND envelope.variance_case_id=variance_case.id))))
                    )
                    """, Boolean.class, accountCode, targetDate, targetDate);
            return Boolean.TRUE.equals(exactTerminal)
                    ? DailyClosePrerequisite.TERMINAL : DailyClosePrerequisite.INCOMPLETE;
        }

        if (hasPostingInRange(accountCode, targetDate, targetDate)) {
            return DailyClosePrerequisite.INCOMPLETE;
        }
        return DailyClosePrerequisite.NO_CLOSE_REQUIRED;
    }

    public boolean safeDrawerPrerequisitesSatisfied(LocalDate targetDate) {
        return dailyClosePrerequisite("PETTY_CASH", targetDate)
                != DailyClosePrerequisite.INCOMPLETE
                && dailyClosePrerequisite("PURCHASE_DRAWER", targetDate)
                != DailyClosePrerequisite.INCOMPLETE;
    }

    public boolean hasPendingDrawerCustody() {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM cash_account_states
                  WHERE account_code IN ('PETTY_CASH','PURCHASE_DRAWER')
                    AND pending_custody_handover_id IS NOT NULL)
                """, Boolean.class));
    }

    public Long findCurrentCustodian(String accountCode) {
        return jdbc.queryForObject("SELECT current_custodian_operator_id "
                + "FROM cash_account_states WHERE account_code=?", Long.class, accountCode);
    }

    public Optional<AccountControlSnapshot> findAccountControlSnapshot(String accountCode) {
        return jdbc.query("""
                SELECT state.account_code,state.last_event_seq,
                       state.current_custodian_operator_id,operator.login_code,operator.name,
                       state.pending_custody_handover_id
                FROM cash_account_states state
                LEFT JOIN operators operator
                  ON operator.id=state.current_custodian_operator_id
                WHERE state.account_code=?
                """, (rs, row) -> new AccountControlSnapshot(rs.getString(1), rs.getLong(2),
                (Long) rs.getObject(3), rs.getString(4), rs.getString(5),
                rs.getObject(6, UUID.class)), accountCode).stream().findFirst();
    }

    public Optional<SessionRow> findSession(UUID sessionId) {
        return findSession("WHERE session.id=?", sessionId).stream().findFirst();
    }

    public Optional<SessionRow> findSessionByKey(String key) {
        return findSession("WHERE session.idempotency_key=?", key).stream().findFirst();
    }

    public Optional<SessionRow> lockSession(UUID sessionId) {
        return jdbc.query("""
                SELECT session.id,session.period_id,period.account_code,session.frozen_event_seq,
                       session.frozen_expected_total,session.frozen_custody_seq,
                       session.period_version_at_open,session.opened_by_operator_id,
                       session.opened_at,session.idempotency_key
                FROM cash_count_sessions session
                JOIN cash_control_periods period ON period.id=session.period_id
                WHERE session.id=? FOR UPDATE OF session
                """, (rs, row) -> sessionRow(rs), sessionId).stream().findFirst();
    }

    /** Immutable locator only; settlement locks and rereads every mutable fact afterwards. */
    public Optional<VarianceLocator> findVarianceLocator(UUID sessionId) {
        return jdbc.query("""
                SELECT session.id,session.period_id,period.account_code,
                       action.selected_attempt_id,session.frozen_expected_total,attempt.counted_total
                FROM cash_count_sessions session
                JOIN cash_control_periods period ON period.id=session.period_id
                JOIN cash_count_session_actions action ON action.session_id=session.id
                  AND action.action_type IN ('COMPLETED','ADJUDICATED')
                JOIN cash_count_attempts attempt ON attempt.id=action.selected_attempt_id
                  AND attempt.session_id=session.id
                WHERE session.id=?
                """, (rs, row) -> {
            BigDecimal expected = rs.getBigDecimal(5);
            return new VarianceLocator(rs.getObject(1, UUID.class), rs.getLong(2),
                    rs.getString(3), rs.getLong(4),
                    expected == null ? null : expected.longValueExact(),
                    rs.getBigDecimal(6).longValueExact());
        }, sessionId).stream().findFirst();
    }

    /** Read-only locator used only after actor, DTO, key, and PIN validation. */
    public Optional<SafeFinalizeLocator> findSafeFinalizeLocator(UUID sessionId) {
        return jdbc.query("""
                SELECT session.id,session.period_id,period.account_code
                FROM cash_count_sessions session
                JOIN cash_control_periods period ON period.id=session.period_id
                WHERE session.id=?
                """, (rs, row) -> new SafeFinalizeLocator(rs.getObject(1, UUID.class),
                rs.getLong(2), rs.getString(3)), sessionId).stream().findFirst();
    }

    public RestrictedCustodyRow lockRestrictedCustody() {
        return jdbc.queryForObject("SELECT last_custody_seq FROM cash_restricted_custody_state "
                + "WHERE singleton_id=TRUE FOR UPDATE",
                (rs, row) -> new RestrictedCustodyRow(rs.getLong(1)));
    }

    public RestrictedCustodyRow findRestrictedCustody() {
        return jdbc.queryForObject("SELECT last_custody_seq FROM cash_restricted_custody_state "
                + "WHERE singleton_id=TRUE",
                (rs, row) -> new RestrictedCustodyRow(rs.getLong(1)));
    }

    public boolean isSafeCountInProgress() {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT COALESCE((
                  SELECT period.state='COUNTING'
                  FROM cash_control_periods period
                  WHERE period.account_code='SAFE_RESERVE'
                    AND period.state IN ('BASELINE_REQUIRED','OPEN','COUNTING',
                                         'VARIANCE_PENDING','REOPENED')
                  ORDER BY period.period_start DESC,period.id DESC
                  LIMIT 1),FALSE)
                """, Boolean.class));
    }

    public List<EligibleEnvelope> eligibleEnvelopes(long frozenCustodySeq) {
        return jdbc.query("""
                SELECT envelope.id,envelope.seal_no,envelope.amount
                FROM restricted_cash_envelopes envelope
                WHERE envelope.seal_custody_seq<=?
                  AND NOT EXISTS (
                    SELECT 1 FROM restricted_cash_envelope_actions release
                    WHERE release.envelope_id=envelope.id AND release.custody_seq<=?)
                ORDER BY envelope.id
                """, (rs, row) -> new EligibleEnvelope(rs.getLong(1), rs.getString(2),
                rs.getBigDecimal(3).longValueExact()), frozenCustodySeq, frozenCustodySeq);
    }

    public Optional<SafeCloseReplay> findSafeCloseByHeaderPrefix(String prefix) {
        return jdbc.query("""
                SELECT id,period_id,count_session_id,selected_attempt_id,state,
                       closed_by_operator_id,approved_by_operator_id,idempotency_key
                FROM cash_close_versions
                WHERE idempotency_key LIKE ?
                ORDER BY id DESC LIMIT 1
                """, (rs, row) -> new SafeCloseReplay(rs.getLong(1), rs.getLong(2),
                rs.getObject(3, UUID.class), rs.getLong(4), rs.getString(5),
                rs.getLong(6), (Long) rs.getObject(7), rs.getString(8)), prefix + "%")
                .stream().findFirst();
    }

    public List<EnvelopeVerification> closeEnvelopeVerifications(long closeVersionId) {
        return jdbc.query("""
                SELECT verification.envelope_id,envelope.seal_no,
                       verification.verified_amount,verification.verified_by_operator_id
                FROM cash_close_envelope_verifications verification
                JOIN restricted_cash_envelopes envelope ON envelope.id=verification.envelope_id
                WHERE verification.close_version_id=? ORDER BY verification.envelope_id
                """, (rs, row) -> new EnvelopeVerification(rs.getLong(1), rs.getString(2),
                rs.getBigDecimal(3).longValueExact(), rs.getLong(4)), closeVersionId);
    }

    public Optional<SafeVarianceCase> safeVarianceCase(long closeVersionId) {
        return jdbc.query("""
                SELECT id,kind,original_expected,initial_actual,original_variance,next_review_at
                FROM cash_variance_cases WHERE close_version_id=?
                """, (rs, row) -> new SafeVarianceCase(rs.getLong(1), rs.getString(2),
                rs.getBigDecimal(3).longValueExact(), rs.getBigDecimal(4).longValueExact(),
                rs.getBigDecimal(5).longValueExact(), rs.getObject(6, OffsetDateTime.class)),
                closeVersionId).stream().findFirst();
    }

    public Optional<VarianceSettlementReplay> findVarianceSettlementByKey(String key) {
        return jdbc.query("""
                SELECT settlement.id,settlement.idempotency_key,variance.id,
                       variance.account_code,variance.kind,close.id,close.count_session_id,
                       close.selected_attempt_id,settlement.settlement_type,settlement.amount,
                       settlement.event_id,settlement.envelope_id,
                       settlement.funds_provider_operator_id,settlement.funds_provider_name,
                       settlement.cash_handler_operator_id,settlement.approved_by_operator_id,
                       settlement.reason,envelope.seal_no
                FROM cash_variance_settlements settlement
                JOIN cash_variance_cases variance ON variance.id=settlement.variance_case_id
                JOIN cash_close_versions close ON close.id=variance.close_version_id
                LEFT JOIN restricted_cash_envelopes envelope ON envelope.id=settlement.envelope_id
                WHERE settlement.idempotency_key=?
                """, (rs, row) -> new VarianceSettlementReplay(rs.getLong(1), rs.getString(2),
                rs.getLong(3), rs.getString(4), rs.getString(5), rs.getLong(6),
                rs.getObject(7, UUID.class), rs.getLong(8), rs.getString(9),
                rs.getBigDecimal(10).longValueExact(), rs.getLong(11),
                (Long) rs.getObject(12), (Long) rs.getObject(13), rs.getString(14),
                rs.getLong(15), rs.getLong(16), rs.getString(17), rs.getString(18)), key)
                .stream().findFirst();
    }

    public Map<Integer, Integer> eventVector(long eventId) {
        LinkedHashMap<Integer, Integer> result = new LinkedHashMap<>();
        for (int denomination : List.of(10000, 5000, 1000, 500, 100, 50, 10, 5, 1)) {
            result.put(denomination, 0);
        }
        jdbc.query("""
                SELECT denomination_value,quantity
                FROM cash_event_denomination_lines
                WHERE event_id=? ORDER BY denomination_value DESC
                """, rs -> {
            result.put(rs.getInt(1), rs.getInt(2));
        }, eventId);
        return result;
    }

    public Optional<UUID> tryInsertSession(long periodId, long frozenEventSeq, Long frozenExpectedTotal,
                                           long periodVersionAtOpen, long openedByOperatorId, String key) {
        return jdbc.query("""
                INSERT INTO cash_count_sessions
                  (period_id,frozen_event_seq,frozen_expected_total,period_version_at_open,
                   opened_by_operator_id,idempotency_key)
                VALUES (?,?,?,?,?,?)
                ON CONFLICT (idempotency_key) DO NOTHING
                RETURNING id
                """, (rs, row) -> rs.getObject(1, UUID.class), periodId, frozenEventSeq,
                frozenExpectedTotal, periodVersionAtOpen, openedByOperatorId, key)
                .stream().findFirst();
    }

    public int transitionPeriod(long periodId, long expectedVersion, String expectedState,
                                String nextState, Long activeCloseVersionId) {
        return jdbc.update("""
                UPDATE cash_control_periods
                SET state=?,version=version+1,active_close_version_id=?,updated_at=now()
                WHERE id=? AND version=? AND state=?
                """, nextState, activeCloseVersionId, periodId, expectedVersion, expectedState);
    }

    public Optional<AttemptRow> findAttemptByKey(String key) {
        return jdbc.query("""
                SELECT id,session_id,attempt_no,counted_total,counted_by_operator_id,
                       counted_at,idempotency_key
                FROM cash_count_attempts WHERE idempotency_key=?
                """, (rs, row) -> attemptRow(rs), key).stream().findFirst();
    }

    public List<AttemptRow> attempts(UUID sessionId) {
        return jdbc.query("""
                SELECT id,session_id,attempt_no,counted_total,counted_by_operator_id,
                       counted_at,idempotency_key
                FROM cash_count_attempts WHERE session_id=? ORDER BY attempt_no
                """, (rs, row) -> attemptRow(rs), sessionId);
    }

    public Optional<Long> tryInsertAttempt(UUID sessionId, int attemptNo, long countedTotal,
                                           long actorOperatorId, String key) {
        return jdbc.query("""
                INSERT INTO cash_count_attempts
                  (session_id,attempt_no,counted_total,counted_by_operator_id,idempotency_key)
                VALUES (?,?,?,?,?)
                ON CONFLICT (idempotency_key) DO NOTHING
                RETURNING id
                """, (rs, row) -> rs.getLong(1), sessionId, attemptNo, countedTotal,
                actorOperatorId, key).stream().findFirst();
    }

    public void insertCountLine(long attemptId, int denominationValue, int quantity) {
        jdbc.update("""
                INSERT INTO cash_count_denomination_lines
                  (attempt_id,denomination_value,quantity)
                VALUES (?,?,?)
                """, attemptId, denominationValue, quantity);
    }

    public Map<Integer, Integer> countVector(long attemptId) {
        LinkedHashMap<Integer, Integer> result = new LinkedHashMap<>();
        jdbc.query("""
                SELECT denomination_value,quantity
                FROM cash_count_denomination_lines
                WHERE attempt_id=? ORDER BY denomination_value DESC
                """, rs -> {
                    result.put(rs.getInt(1), rs.getInt(2));
                }, attemptId);
        return result;
    }

    public Optional<SessionActionRow> findSessionAction(UUID sessionId) {
        return findSessionAction("WHERE session_id=?", sessionId).stream().findFirst();
    }

    public Optional<SessionActionRow> findSessionActionByKey(String key) {
        return findSessionAction("WHERE idempotency_key=?", key).stream().findFirst();
    }

    public Optional<Long> tryInsertSessionAction(UUID sessionId, String actionType,
                                                 Long selectedAttemptId, Long approvalId,
                                                 long actorOperatorId, String reason, String key) {
        return jdbc.query("""
                INSERT INTO cash_count_session_actions
                  (session_id,action_type,selected_attempt_id,approval_id,
                   actor_operator_id,reason,idempotency_key)
                VALUES (?,?,?,?,?,?,?)
                ON CONFLICT (idempotency_key) DO NOTHING
                RETURNING id
                """, (rs, row) -> rs.getLong(1), sessionId, actionType, selectedAttemptId,
                approvalId, actorOperatorId, reason, key).stream().findFirst();
    }

    public OpeningSource openingAndSourceSeq(long periodId) {
        return jdbc.queryForObject("""
                SELECT
                  CASE WHEN period.state='REOPENED' AND active.id IS NOT NULL
                       THEN active.opening_total
                       ELSE COALESCE(source.next_opening_total,0) END AS opening_total,
                  COALESCE(source.final_event_seq,0) AS source_event_seq,
                  active.id AS previous_close_version_id,
                  COALESCE(active.revision,0)+1 AS next_revision,
                  active.state AS active_close_state
                FROM cash_control_periods period
                LEFT JOIN cash_close_versions source ON source.id=period.opened_from_close_version_id
                LEFT JOIN cash_close_versions active ON active.id=period.active_close_version_id
                WHERE period.id=?
                """, (rs, row) -> new OpeningSource(rs.getBigDecimal(1).longValueExact(),
                rs.getLong(2), (Long) rs.getObject(3), rs.getInt(4), rs.getString(5)), periodId);
    }

    public long sumOperatingPostings(String accountCode, long afterSeq, long throughSeq) {
        return jdbc.queryForObject("""
                SELECT COALESCE(sum(signed_amount),0)
                FROM cash_postings
                WHERE account_code=? AND account_seq>? AND account_seq<=?
                  AND affects_operating_expected=TRUE
                """, java.math.BigDecimal.class, accountCode, afterSeq, throughSeq).longValueExact();
    }

    public boolean bothBaselineDrawersClosed(LocalDate businessDate) {
        Integer count = jdbc.queryForObject("""
                SELECT count(*)
                FROM cash_control_periods
                WHERE account_code IN ('PURCHASE_DRAWER','PETTY_CASH')
                  AND period_start=? AND period_end=?
                  AND state='BASELINE_CLOSED'
                  AND active_close_version_id IS NOT NULL
                """, Integer.class, businessDate, businessDate);
        return count != null && count == 2;
    }

    public long insertClose(long periodId, int revision, Long previousCloseVersionId,
                            UUID sessionId, long selectedAttemptId, String state,
                            long openingTotal, long frozenEventSeq, Long frozenCustodySeq,
                            Long frozenExpectedTotal, long initialActualTotal,
                            Long originalVariance, long finalActualTotal, Long finalDifference,
                            long nextOpeningTotal, Long looseCashTotal, Long sealedVerifiedTotal,
                            long countedByOperatorId, long closedByOperatorId, String key) {
        return jdbc.queryForObject("""
                INSERT INTO cash_close_versions
                  (period_id,revision,previous_close_version_id,count_session_id,
                   selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,
                   frozen_custody_seq,frozen_expected_total,initial_actual_total,
                   original_variance,settlement_total,final_actual_total,final_difference,
                   next_opening_total,loose_cash_total,sealed_verified_total,
                   counted_by_operator_id,closed_by_operator_id,idempotency_key)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?) RETURNING id
                """, Long.class, periodId, revision, previousCloseVersionId, sessionId,
                selectedAttemptId, state, openingTotal, frozenEventSeq, frozenEventSeq,
                frozenCustodySeq, frozenExpectedTotal, initialActualTotal, originalVariance,
                finalActualTotal, finalDifference, nextOpeningTotal, looseCashTotal,
                sealedVerifiedTotal, countedByOperatorId, closedByOperatorId, key);
    }

    public long insertSafeClose(long id, long periodId, int revision,
                                Long previousCloseVersionId, UUID sessionId,
                                long selectedAttemptId, String state, long openingTotal,
                                long frozenEventSeq, long frozenCustodySeq,
                                Long frozenExpectedTotal, long actualTotal, Long variance,
                                long sealedVerifiedTotal, long countedByOperatorId,
                                long adminOperatorId, String key) {
        return jdbc.queryForObject("""
                INSERT INTO cash_close_versions
                  (id,period_id,revision,previous_close_version_id,count_session_id,
                   selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,
                   frozen_custody_seq,frozen_expected_total,initial_actual_total,
                   original_variance,settlement_total,final_actual_total,final_difference,
                   next_opening_total,loose_cash_total,sealed_verified_total,
                   counted_by_operator_id,closed_by_operator_id,approved_by_operator_id,
                   idempotency_key)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?) RETURNING id
                """, Long.class, id, periodId, revision, previousCloseVersionId, sessionId,
                selectedAttemptId, state, openingTotal, frozenEventSeq, frozenEventSeq,
                frozenCustodySeq, frozenExpectedTotal, actualTotal, variance, actualTotal,
                variance, actualTotal, actualTotal, sealedVerifiedTotal,
                countedByOperatorId, adminOperatorId, adminOperatorId, key);
    }

    public long insertSafeVarianceCase(long closeVersionId, String kind, long expectedTotal,
                                       long actualTotal, long variance,
                                       OffsetDateTime nextReviewAt) {
        return jdbc.queryForObject("""
                INSERT INTO cash_variance_cases
                  (account_code,period_id,close_version_id,kind,original_expected,
                   initial_actual,original_variance,status,cause_code,next_review_at)
                SELECT 'SAFE_RESERVE',period_id,?,?,?, ?,?,'OPEN',NULL,?
                FROM cash_close_versions WHERE id=? RETURNING id
                """, Long.class, closeVersionId, kind, expectedTotal, actualTotal, variance,
                nextReviewAt, closeVersionId);
    }

    /**
     * 金庫の実査（V72）。<b>close_version は作らない</b> —— 期間を閉じずに帳簿を実際へ合わせる記録。
     *
     * <p>差異があるときだけ {@code adjustmentEventId} が要る（DB の
     * {@code ck_spot_adjustment_presence} が「差異なしなのに調整」「差異ありなのに無調整」を弾く）。
     * {@code createdAt} は呼び出し側が JST を明示して渡す —— この表に DB DEFAULT は無い
     * （RDS の now() は UTC で 9 時間ずれるため）。</p>
     */
    public long insertSpotCount(String accountCode, long periodId, UUID sessionId,
                                LocalDate businessDate, long expectedTotal, long countedTotal,
                                long variance, Long adjustmentEventId, String reason,
                                long countedByOperatorId, long approvedByOperatorId,
                                OffsetDateTime createdAt) {
        return jdbc.queryForObject("""
                INSERT INTO cash_spot_counts
                  (account_code,period_id,session_id,business_date,expected_total,counted_total,
                   variance,adjustment_event_id,reason,counted_by_operator_id,
                   approved_by_operator_id,created_at)
                VALUES (?,?,?::uuid,?,?,?,?,?,?,?,?,?) RETURNING id
                """, Long.class, accountCode, periodId, sessionId.toString(), businessDate,
                expectedTotal, countedTotal, variance, adjustmentEventId, reason,
                countedByOperatorId, approvedByOperatorId, createdAt);
    }

    /**
     * 実査の帳簿調整イベント（V72）。source は点検セッション自身。
     * variance_case / envelope は持たない —— それらは close にぶら下がる系列で、実査は締めない。
     */
    public long insertSpotAdjustEvent(String eventType, LocalDate businessDate,
                                      OffsetDateTime occurredAt, long amount, UUID sessionId,
                                      long actorOperatorId, String reason, String key) {
        return jdbc.queryForObject("""
                INSERT INTO cash_events
                  (event_type,business_date,occurred_at,amount,source_type,source_id,
                   source_version,idempotency_key,actor_operator_id,reason)
                VALUES (?,?,?,?,'CASH_SPOT_COUNT',?,1,?,?,?) RETURNING id
                """, Long.class, eventType, businessDate, occurredAt, amount,
                sessionId.toString(), key, actorOperatorId, reason);
    }

    /**
     * 実査調整の記帳。<b>affects_operating_expected=TRUE</b> —— 次に数えるときの
     * 帳簿額（{@link #sumOperatingPostings}）へ effectively 効かせるための調整だから。
     * 差異精算（{@link #insertVariancePosting}）が FALSE なのは、あれが締めの中で
     * 別途清算される金だからで、実査とは意味が違う。
     */
    public long insertSpotAdjustPosting(long eventId, String accountCode, long accountSeq,
                                        long signedAmount) {
        return jdbc.queryForObject("""
                INSERT INTO cash_postings
                  (event_id,account_code,account_seq,signed_amount,affects_operating_expected)
                VALUES (?,?,?,?,TRUE) RETURNING account_seq
                """, Long.class, eventId, accountCode, accountSeq, signedAmount);
    }

    /** 同じ点検セッションから実査を二度確定させない（冪等の再生用） */
    public Optional<Long> findSpotCountBySession(UUID sessionId) {
        return jdbc.query("SELECT id FROM cash_spot_counts WHERE session_id=?::uuid",
                (rs, row) -> rs.getLong(1), sessionId.toString()).stream().findFirst();
    }

    public void insertEnvelopeVerification(long closeVersionId, EligibleEnvelope envelope,
                                           long adminOperatorId) {
        jdbc.update("""
                INSERT INTO cash_close_envelope_verifications
                  (close_version_id,envelope_id,verified_amount,verified_by_operator_id)
                VALUES (?,?,?,?)
                """, closeVersionId, envelope.envelopeId(), envelope.amount(), adminOperatorId);
    }

    public long nextCloseId() {
        return jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
    }

    public long nextVarianceCaseId() {
        return jdbc.queryForObject("SELECT nextval('cash_variance_cases_id_seq')", Long.class);
    }

    public long nextVarianceCaseActionId() {
        return jdbc.queryForObject("SELECT nextval('cash_variance_case_actions_id_seq')", Long.class);
    }

    public long nextCashEventId() {
        return jdbc.queryForObject("SELECT nextval('cash_events_id_seq')", Long.class);
    }

    public long nextRestrictedEnvelopeId() {
        return jdbc.queryForObject("SELECT nextval('restricted_cash_envelopes_id_seq')", Long.class);
    }

    public Optional<Long> tryInsertSettledClose(long id, long periodId, int revision,
                                                Long previousCloseVersionId, UUID sessionId,
                                                long selectedAttemptId, long openingTotal,
                                                long frozenEventSeq, long finalEventSeq,
                                                Long frozenCustodySeq, long expectedTotal,
                                                long initialActualTotal, long originalVariance,
                                                long settlementTotal, long countedByOperatorId,
                                                long adminOperatorId, String key) {
        return jdbc.query("""
                INSERT INTO cash_close_versions
                  (id,period_id,revision,previous_close_version_id,count_session_id,
                   selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,
                   frozen_custody_seq,frozen_expected_total,initial_actual_total,
                   original_variance,settlement_total,final_actual_total,final_difference,
                   next_opening_total,loose_cash_total,sealed_verified_total,
                   counted_by_operator_id,closed_by_operator_id,approved_by_operator_id,
                   idempotency_key)
                VALUES (?,?,?,?,?,?,'CLOSED_VARIANCE_SETTLED',?,?,?,?,?,?,?,?,?,0,?,NULL,NULL,?,?,?,?)
                ON CONFLICT (idempotency_key) DO NOTHING RETURNING id
                """, (rs, row) -> rs.getLong(1), id, periodId, revision,
                previousCloseVersionId, sessionId,
                selectedAttemptId, openingTotal, frozenEventSeq, finalEventSeq,
                frozenCustodySeq, expectedTotal, initialActualTotal, originalVariance,
                settlementTotal, expectedTotal, expectedTotal, countedByOperatorId,
                adminOperatorId, adminOperatorId, key).stream().findFirst();
    }

    public void insertVarianceCase(long id, String accountCode, long periodId,
                                   long closeVersionId, String kind, long expectedTotal,
                                   long actualTotal, long variance) {
        jdbc.update("""
                INSERT INTO cash_variance_cases
                  (id,account_code,period_id,close_version_id,kind,original_expected,
                   initial_actual,original_variance,status,cause_code,next_review_at)
                VALUES (?,?,?,?,?,?,?,?,'OPEN',NULL,NULL)
                """, id, accountCode, periodId, closeVersionId, kind,
                expectedTotal, actualTotal, variance);
    }

    public long insertVarianceApproval(long varianceCaseId, long adminOperatorId,
                                       String reason, String key) {
        return jdbc.queryForObject("""
                INSERT INTO cash_action_approvals
                  (action_type,aggregate_type,aggregate_id,decision,actor_operator_id,
                   approver_operator_id,reason,idempotency_key)
                VALUES ('VARIANCE_SETTLEMENT','CASH_VARIANCE_CASE',?,'APPROVED',?,?,?,?)
                RETURNING id
                """, Long.class, Long.toString(varianceCaseId), adminOperatorId,
                adminOperatorId, reason, key);
    }

    public void insertTemporarySettlementAction(long id, long varianceCaseId,
                                                long approvalId, long adminOperatorId,
                                                String reason, String key) {
        jdbc.update("""
                INSERT INTO cash_variance_case_actions
                  (id,variance_case_id,action_type,approval_id,liability_decision,
                   liable_operator_id,resolution_code,actor_operator_id,reason,idempotency_key)
                VALUES (?,?,'TEMP_SETTLED',?,NULL,NULL,NULL,?,?,?)
                """, id, varianceCaseId, approvalId, adminOperatorId, reason, key);
    }

    public Optional<Long> tryInsertRestrictedEnvelope(long id, String sealNo,
                                                      long varianceCaseId, long amount,
                                                      long handlerOperatorId,
                                                      long adminOperatorId, long sealEventId,
                                                      long custodySeq) {
        return jdbc.query("""
                INSERT INTO restricted_cash_envelopes
                  (id,seal_no,variance_case_id,amount,storage_account,state,
                   sealed_by_operator_id,received_by_operator_id,seal_event_id,
                   seal_custody_seq)
                VALUES (?,?,?,?,'SAFE_RESERVE','SEALED',?,?,?,?)
                ON CONFLICT DO NOTHING RETURNING id
                """, (rs, row) -> rs.getLong(1), id, sealNo, varianceCaseId, amount,
                handlerOperatorId, adminOperatorId, sealEventId, custodySeq).stream().findFirst();
    }

    public void insertVarianceEvent(long id, String eventType, LocalDate businessDate,
                                    OffsetDateTime occurredAt, long amount,
                                    long varianceCaseId, Long envelopeId,
                                    long adminOperatorId, String reason, String key) {
        jdbc.update("""
                INSERT INTO cash_events
                  (id,event_type,business_date,occurred_at,amount,source_type,source_id,
                   source_version,variance_case_id,envelope_id,idempotency_key,
                   actor_operator_id,reason)
                VALUES (?,?,?,?,?,'VARIANCE',?,1,?,?,?,?,?)
                """, id, eventType, businessDate, occurredAt, amount,
                Long.toString(varianceCaseId), varianceCaseId, envelopeId,
                key, adminOperatorId, reason);
    }

    public long insertVariancePosting(long eventId, String accountCode, long accountSeq,
                                      long signedAmount) {
        return jdbc.queryForObject("""
                INSERT INTO cash_postings
                  (event_id,account_code,account_seq,signed_amount,affects_operating_expected)
                VALUES (?,?,?,?,FALSE) RETURNING account_seq
                """, Long.class, eventId, accountCode, accountSeq, signedAmount);
    }

    public void insertEventDenominationLine(long eventId, int denomination,
                                            int quantity) {
        jdbc.update("""
                INSERT INTO cash_event_denomination_lines
                  (event_id,denomination_value,quantity) VALUES (?,?,?)
                """, eventId, denomination, quantity);
    }

    public Optional<Long> tryInsertVarianceSettlement(long varianceCaseId, String settlementType,
                                                      long amount, long eventId, long caseActionId,
                                                      Long envelopeId, Long providerOperatorId,
                                                      String providerName, long handlerOperatorId,
                                                      long adminOperatorId, String reason,
                                                      String key) {
        return jdbc.query("""
                INSERT INTO cash_variance_settlements
                  (variance_case_id,settlement_type,amount,event_id,case_action_id,
                   envelope_id,funds_provider_operator_id,funds_provider_name,
                   cash_handler_operator_id,approved_by_operator_id,reason,idempotency_key)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT (idempotency_key) DO NOTHING RETURNING id
                """, (rs, row) -> rs.getLong(1), varianceCaseId, settlementType, amount, eventId,
                caseActionId, envelopeId, providerOperatorId, providerName,
                handlerOperatorId, adminOperatorId, reason, key).stream().findFirst();
    }

    public Optional<CloseRow> findCloseBySession(UUID sessionId) {
        return jdbc.query("""
                SELECT id,period_id,revision,count_session_id,selected_attempt_id,state,
                       frozen_expected_total,initial_actual_total,closed_at
                FROM cash_close_versions WHERE count_session_id=?
                ORDER BY revision DESC LIMIT 1
                """, (rs, row) -> new CloseRow(rs.getLong(1), rs.getLong(2), rs.getInt(3),
                rs.getObject(4, UUID.class), rs.getLong(5), rs.getString(6),
                rs.getBigDecimal(7) == null ? null : rs.getBigDecimal(7).longValueExact(),
                rs.getBigDecimal(8).longValueExact(), rs.getObject(9, OffsetDateTime.class)),
                sessionId).stream().findFirst();
    }

    public Optional<Long> tryInsertManualAdjudicationApproval(UUID sessionId,
                                                               long actorOperatorId,
                                                               String reason, String key) {
        return jdbc.query("""
                INSERT INTO cash_action_approvals
                  (action_type,aggregate_type,aggregate_id,decision,actor_operator_id,
                   approver_operator_id,reason,idempotency_key)
                VALUES ('MANUAL_COUNT_ADJUDICATION','CASH_COUNT_SESSION',?,'APPROVED',?,?,?,?)
                ON CONFLICT (idempotency_key) DO NOTHING
                RETURNING id
                """, (rs, row) -> rs.getLong(1), sessionId.toString(), actorOperatorId,
                actorOperatorId, reason, key).stream().findFirst();
    }

    private List<SessionRow> findSession(String where, Object argument) {
        return jdbc.query("""
                SELECT session.id,session.period_id,period.account_code,session.frozen_event_seq,
                       session.frozen_expected_total,session.frozen_custody_seq,
                       session.period_version_at_open,session.opened_by_operator_id,
                       session.opened_at,session.idempotency_key
                FROM cash_count_sessions session
                JOIN cash_control_periods period ON period.id=session.period_id
                """ + where, (rs, row) -> sessionRow(rs), argument);
    }

    private List<SessionActionRow> findSessionAction(String where, Object argument) {
        return jdbc.query("""
                SELECT id,session_id,action_type,selected_attempt_id,approval_id,
                       actor_operator_id,reason,acted_at,idempotency_key
                FROM cash_count_session_actions
                """ + where, (rs, row) -> new SessionActionRow(rs.getLong(1),
                rs.getObject(2, UUID.class), rs.getString(3), (Long) rs.getObject(4),
                (Long) rs.getObject(5), rs.getLong(6), rs.getString(7),
                rs.getObject(8, OffsetDateTime.class), rs.getString(9)), argument);
    }

    private ReopenApproval reopenApproval(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new ReopenApproval(rs.getLong(1), rs.getString(2), rs.getString(3),
                rs.getString(4), rs.getString(5), rs.getLong(6), rs.getLong(7),
                rs.getString(8), rs.getString(9));
    }

    private PeriodDetails periodDetails(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new PeriodDetails(rs.getLong(1), rs.getString(2),
                rs.getObject(3, LocalDate.class), rs.getObject(4, LocalDate.class),
                rs.getString(5), rs.getLong(6), (Long) rs.getObject(7),
                (Long) rs.getObject(8));
    }

    private SessionRow sessionRow(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new SessionRow(rs.getObject(1, UUID.class), rs.getLong(2), rs.getString(3),
                rs.getLong(4), rs.getBigDecimal(5) == null ? null
                : rs.getBigDecimal(5).longValueExact(), (Long) rs.getObject(6),
                rs.getLong(7), rs.getLong(8), rs.getObject(9, OffsetDateTime.class),
                rs.getString(10));
    }

    private AttemptRow attemptRow(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new AttemptRow(rs.getLong(1), rs.getObject(2, UUID.class), rs.getInt(3),
                rs.getBigDecimal(4).longValueExact(), rs.getLong(5),
                rs.getObject(6, OffsetDateTime.class), rs.getString(7));
    }
}
