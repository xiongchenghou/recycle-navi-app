package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CashControlRequests;
import com.scrapmetalrecycling.dto.CashControlViews;
import com.scrapmetalrecycling.dto.CashClosingViews;
import com.scrapmetalrecycling.dto.CashDenominationQuantities;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.entity.OperatorCapability;
import com.scrapmetalrecycling.mapper.CashControlRepository;
import com.scrapmetalrecycling.mapper.CashClosingRepository;
import jakarta.servlet.http.HttpServletRequest;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers(disabledWithoutDocker = true)
class CashControlServicePostgresIntegrationTest {

    private static final AtomicInteger DATABASE_SEQUENCE = new AtomicInteger();
    private static final Clock FIXED_CLOCK = Clock.fixed(
            Instant.parse("2026-08-28T03:00:00Z"), ZoneOffset.UTC);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:15-alpine")
            .withDatabaseName("cash_control_api").withUsername("postgres").withPassword("postgres");

    @Test
    void eventDetailProjectsReturnContextForEveryLegalPayoutType() throws Exception {
        Fixture fixture = fixture("return_projection_legal_types");
        long actorId = fixture.actor().operatorId();
        fixture.jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code IN ('PURCHASE_DRAWER','PETTY_CASH')", actorId);

        List<String[]> cases = List.of(
                new String[]{"CASH_ORDER_PAID_OUT", "PURCHASE_DRAWER"},
                new String[]{"PETTY_EXPENSE_PAID_OUT", "PETTY_CASH"},
                new String[]{"PAYABLE_CASH_PAID_OUT", "SAFE_RESERVE"});
        for (int index = 0; index < cases.size(); index++) {
            String eventType = cases.get(index)[0];
            String accountCode = cases.get(index)[1];
            long amount = 10_000L + index;
            String key = "return-projection-payout-" + index;
            long eventId = fixture.payoutEvent(eventType, accountCode, amount, key);

            CashControlViews.CashReturnContext context = fixture.tx(() ->
                    fixture.service.eventDetail(eventId, null).cashReturn());

            assertThat(context.payoutEventId()).isEqualTo(eventId);
            assertThat(context.accountCode()).isEqualTo(accountCode);
            assertThat(context.confirmationAmount()).isEqualTo(amount);
            assertThat(context.returnEventId()).isNull();
            assertThat(context.allowedActions()).containsExactly(
                    CashClosingViews.AllowedAction.RETURN_CASH_PAYOUT);
            assertThat(context.blockingReason()).isNull();
        }
    }

    @Test
    void eventDetailShowsExistingReturnButNeverOffersASecondReturn() throws Exception {
        Fixture fixture = fixture("return_projection_returned");
        fixture.setCustodian("PURCHASE_DRAWER", fixture.actor().operatorId());
        long payoutId = fixture.payoutEvent(
                "CASH_ORDER_PAID_OUT", "PURCHASE_DRAWER", 42_000, "returned-payout");
        long returnId = fixture.returnEvent(
                "CASH_ORDER_RETURN_IN", "PURCHASE_DRAWER", payoutId, 42_000, "returned-return");

        CashControlViews.CashReturnContext context = fixture.tx(() ->
                fixture.service.eventDetail(payoutId, null).cashReturn());

        assertThat(context.payoutEventId()).isEqualTo(payoutId);
        assertThat(context.confirmationAmount()).isEqualTo(42_000);
        assertThat(context.returnEventId()).isEqualTo(returnId);
        assertThat(context.allowedActions()).isEmpty();
        assertThat(context.blockingReason()).contains("既に返還済み");
    }

    @Test
    void eventDetailReturnActionTracksCustodyPeriodAndSafeCapability() throws Exception {
        Fixture fixture = fixture("return_projection_guards");
        long purchasePayout = fixture.payoutEvent(
                "CASH_ORDER_PAID_OUT", "PURCHASE_DRAWER", 8_000, "guard-purchase");

        CashControlViews.CashReturnContext noCustodian = fixture.tx(() ->
                fixture.service.eventDetail(purchasePayout, null).cashReturn());
        assertThat(noCustodian.allowedActions()).isEmpty();
        assertThat(noCustodian.blockingReason()).contains("現金箱管理者本人");

        fixture.setCustodian("PURCHASE_DRAWER", fixture.actor().operatorId());
        assertThat(fixture.tx(() -> fixture.service.eventDetail(purchasePayout, null)
                .cashReturn().allowedActions())).containsExactly(
                CashClosingViews.AllowedAction.RETURN_CASH_PAYOUT);

        PendingHandover handover = fixture.pendingHandover(
                "PURCHASE_DRAWER", "return-projection-pending");
        CashControlViews.CashReturnContext pending = fixture.tx(() ->
                fixture.service.eventDetail(purchasePayout, null).cashReturn());
        assertThat(pending.allowedActions()).isEmpty();
        assertThat(pending.blockingReason()).contains("引継ぎ完了後");

        fixture.tx(() -> fixture.service.cancelCustody(handover.handoverId(),
                "return-projection-cancel", reasonAction("投影の期間状態を確認するため"), null));
        fixture.jdbc.update("UPDATE cash_control_periods SET state='VARIANCE_PENDING' "
                + "WHERE account_code='PURCHASE_DRAWER' AND state='OPEN'");
        CashControlViews.CashReturnContext closedPeriod = fixture.tx(() ->
                fixture.service.eventDetail(purchasePayout, null).cashReturn());
        assertThat(closedPeriod.allowedActions()).isEmpty();
        assertThat(closedPeriod.blockingReason()).contains("書き込み可能な管理期間");

        long safePayout = fixture.payoutEvent(
                "PAYABLE_CASH_PAID_OUT", "SAFE_RESERVE", 12_000, "guard-safe");
        long ordinary = fixture.addOperator("ordinary", "一般担当", "OPERATOR");
        fixture.useActor(ordinary, "ordinary", "一般担当", false);
        CashControlViews.CashReturnContext noCapability = fixture.tx(() ->
                fixture.service.eventDetail(safePayout, null).cashReturn());
        assertThat(noCapability.allowedActions()).isEmpty();
        assertThat(noCapability.blockingReason()).contains(OperatorCapability.CASH_FUND_MANAGE);
    }

    @Test
    void transferIsAtomicNineLineAndDatabaseSafeIdempotent() throws Exception {
        Fixture fixture = fixture("transfer");
        CashControlRequests.Transfer command = transfer("PETTY_CASH", 2);

        CashControlViews.TransferResult first = fixture.tx(() ->
                fixture.service.transfer("same-transfer", command, null));
        CashControlService nextDayService = new CashControlService(new CashControlRepository(fixture.jdbc),
                fixture.actors, fixture.pins, Clock.fixed(Instant.parse("2026-08-29T03:00:00Z"), ZoneOffset.UTC));
        CashControlViews.TransferResult replay = fixture.tx(() ->
                nextDayService.transfer("same-transfer", command, null));

        assertThat(replay).isEqualTo(first);
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_transfers", Integer.class)).isOne();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class)).isOne();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class)).isEqualTo(2);
        assertThat(fixture.jdbc.queryForObject("SELECT sum(signed_amount) FROM cash_postings", Long.class)).isZero();
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_event_denomination_lines", Integer.class)).isEqualTo(9);
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Integer.class)).isOne();
        assertThat(fixture.jdbc.queryForMap("SELECT "
                        + "max(last_event_seq) FILTER (WHERE account_code='SAFE_RESERVE') AS safe_seq,"
                        + "max(last_event_seq) FILTER (WHERE account_code='PETTY_CASH') AS petty_seq,"
                        + "max(last_event_seq) FILTER (WHERE account_code='PURCHASE_DRAWER') AS purchase_seq "
                        + "FROM cash_account_states"))
                .containsEntry("safe_seq", 1L).containsEntry("petty_seq", 1L)
                .containsEntry("purchase_seq", 0L);
        CashControlViews.EventDetail detail = fixture.tx(() -> fixture.service.eventDetail(first.eventId(), null));
        assertThat(detail.postings()).hasSize(2);
        assertThat(detail.cashReturn()).isNull();
        assertThat(detail.denominations()).hasSize(9).containsEntry("yen10000", 2);
        assertThat(detail.approvals()).singleElement().satisfies(approval ->
                assertThat(approval.actionType()).isEqualTo("FUND_MANAGEMENT"));

        assertThatThrownBy(() -> fixture.tx(() ->
                fixture.service.transfer("same-transfer", transfer("PETTY_CASH", 3), null)))
                .isInstanceOf(CashControlException.class)
                .extracting(error -> ((CashControlException) error).code())
                .isEqualTo("IDEMPOTENCY_PAYLOAD_CONFLICT");
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_transfers", Integer.class)).isOne();
    }

    @Test
    void newTransferRejectsYesterdayOpenDrawerPeriodWithoutWritingAnything() throws Exception {
        Fixture fixture = fixture("stale_drawer_period");
        CashControlService nextDay = new CashControlService(new CashControlRepository(fixture.jdbc),
                fixture.actors, fixture.pins,
                Clock.fixed(Instant.parse("2026-08-29T03:00:00Z"), ZoneOffset.UTC));

        assertThatThrownBy(() -> fixture.tx(() ->
                nextDay.transfer("next-day-new-key", transfer("PURCHASE_DRAWER", 1), null)))
                .isInstanceOfSatisfying(CashControlException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("CASH_PERIOD_NOT_WRITABLE");
                });
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_transfers", Integer.class)).isZero();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class)).isZero();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class)).isZero();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Integer.class)).isZero();
        assertThat(fixture.jdbc.queryForObject(
                "SELECT sum(last_event_seq) FROM cash_account_states", Long.class)).isZero();
        assertThat(fixture.jdbc.queryForObject(
                "SELECT sum(version) FROM cash_account_states", Long.class)).isZero();
    }

    @Test
    void newExternalCashRejectsPreviousMonthOpenSafePeriodWithoutWritingAnything() throws Exception {
        Fixture fixture = fixture("stale_safe_period");
        CashControlService nextMonth = new CashControlService(new CashControlRepository(fixture.jdbc),
                fixture.actors, fixture.pins,
                Clock.fixed(Instant.parse("2026-09-01T03:00:00Z"), ZoneOffset.UTC));
        CashControlRequests.ExternalCash command = external("OUT", "wallet-september-001", 1);

        assertThatThrownBy(() -> fixture.tx(() ->
                nextMonth.externalCash("next-month-new-key", command, null)))
                .isInstanceOfSatisfying(CashControlException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("CASH_PERIOD_NOT_WRITABLE");
                });
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class)).isZero();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class)).isZero();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_event_denomination_lines", Integer.class))
                .isZero();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Integer.class)).isZero();
        assertThat(fixture.jdbc.queryForObject(
                "SELECT sum(last_event_seq) FROM cash_account_states", Long.class)).isZero();
        assertThat(fixture.jdbc.queryForObject(
                "SELECT sum(version) FROM cash_account_states", Long.class)).isZero();
    }

    @Test
    void transferUsesOneServerInstantForOccurredAtAndJstBusinessDate() throws Exception {
        Fixture fixture = fixture("single_server_instant");
        SequencedClock clock = new SequencedClock(List.of(
                Instant.parse("2026-08-28T14:59:59Z"),
                Instant.parse("2026-08-28T15:00:01Z")));
        CashControlService service = new CashControlService(new CashControlRepository(fixture.jdbc),
                fixture.actors, fixture.pins, clock);

        CashControlViews.TransferResult result = fixture.tx(() ->
                service.transfer("single-instant-key", transfer("PETTY_CASH", 1), null));

        assertThat(result.businessDate()).isEqualTo(
                result.occurredAt().atZoneSameInstant(ZoneId.of("Asia/Tokyo")).toLocalDate());
        assertThat(clock.callCount()).isOne();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_transfers", Integer.class)).isOne();
    }

    @Test
    void concurrentDuplicateTransferCommitsExactlyOnce() throws Exception {
        Fixture fixture = fixture("concurrent");
        CashControlRequests.Transfer command = transfer("PURCHASE_DRAWER", 1);
        var pool = Executors.newFixedThreadPool(2);
        try {
            Callable<CashControlViews.TransferResult> call = () -> fixture.tx(() ->
                    fixture.service.transfer("concurrent-transfer", command, null));
            var first = pool.submit(call);
            var second = pool.submit(call);
            assertThat(first.get(30, TimeUnit.SECONDS)).isEqualTo(second.get(30, TimeUnit.SECONDS));
        } finally {
            pool.shutdownNow();
        }
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_transfers", Integer.class)).isOne();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class)).isEqualTo(2);
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_event_denomination_lines", Integer.class))
                .isEqualTo(9);
    }

    @Test
    void concurrentFirstRealTransfersLazyCreateOneOperationalPeriodPerAccountAndReplayCreatesNone()
            throws Exception {
        Fixture fixture = fixture("lazy_first_transfer");
        fixture.prepareAlignedBaselinesOnly();
        var pool = Executors.newFixedThreadPool(2);
        try {
            var first = pool.submit(() -> fixture.tx(() -> fixture.service.transfer(
                    "lazy-first-a", transfer("PETTY_CASH", 1), null)));
            var second = pool.submit(() -> fixture.tx(() -> fixture.service.transfer(
                    "lazy-first-b", transfer("PETTY_CASH", 1), null)));
            assertThat(first.get(30, TimeUnit.SECONDS).eventId())
                    .isNotEqualTo(second.get(30, TimeUnit.SECONDS).eventId());
        } finally {
            pool.shutdownNow();
        }

        assertThat(fixture.jdbc.queryForList("SELECT account_code,period_start,period_end,cadence,state,"
                        + "opened_from_close_version_id FROM cash_control_periods WHERE state='OPEN' "
                        + "ORDER BY account_code"))
                .hasSize(2)
                .allSatisfy(row -> assertThat(row.get("opened_from_close_version_id")).isNotNull());
        assertThat(fixture.jdbc.queryForMap("SELECT period_start,period_end,cadence FROM "
                        + "cash_control_periods WHERE account_code='SAFE_RESERVE' AND state='OPEN'"))
                .containsEntry("period_start", java.sql.Date.valueOf("2026-08-01"))
                .containsEntry("period_end", java.sql.Date.valueOf("2026-08-31"))
                .containsEntry("cadence", "MONTHLY");
        assertThat(fixture.jdbc.queryForMap("SELECT period_start,period_end,cadence FROM "
                        + "cash_control_periods WHERE account_code='PETTY_CASH' AND state='OPEN'"))
                .containsEntry("period_start", java.sql.Date.valueOf("2026-08-28"))
                .containsEntry("period_end", java.sql.Date.valueOf("2026-08-28"))
                .containsEntry("cadence", "DAILY");
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_transfers", Integer.class))
                .isEqualTo(2);

        CashControlViews.TransferResult first = fixture.tx(() -> fixture.service.transfer(
                "lazy-replay", transfer("PETTY_CASH", 1), null));
        fixture.jdbc.update("DELETE FROM cash_control_periods WHERE state='OPEN'");
        int beforeReplay = fixture.jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class);
        CashControlService nextMonth = new CashControlService(new CashControlRepository(fixture.jdbc),
                fixture.actors, fixture.pins,
                Clock.fixed(Instant.parse("2026-09-01T03:00:00Z"), ZoneOffset.UTC));

        assertThat(fixture.tx(() -> nextMonth.transfer(
                "lazy-replay", transfer("PETTY_CASH", 1), null))).isEqualTo(first);
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class))
                .isEqualTo(beforeReplay);
    }

    @Test
    void missingPeriodWithEarlierSafePostingFailsClosedInsteadOfRecreatingTheMonthlyPeriod()
            throws Exception {
        Fixture fixture = fixture("missing_period_existing_activity");
        fixture.prepareAlignedBaselinesOnly();
        fixture.tx(() -> fixture.service.transfer(
                "existing-august-activity", transfer("PETTY_CASH", 1), null));
        assertThat(fixture.jdbc.queryForObject(
                "SELECT business_date FROM cash_events", LocalDate.class))
                .isEqualTo(LocalDate.of(2026, 8, 28));
        fixture.jdbc.update("DELETE FROM cash_control_periods WHERE state='OPEN'");
        int periodsBefore = fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_control_periods", Integer.class);
        int transfersBefore = fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_transfers", Integer.class);
        int eventsBefore = fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_events", Integer.class);
        int postingsBefore = fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_postings", Integer.class);
        CashControlService nextDay = new CashControlService(new CashControlRepository(fixture.jdbc),
                fixture.actors, fixture.pins,
                Clock.fixed(Instant.parse("2026-08-29T03:00:00Z"), ZoneOffset.UTC));

        assertThatThrownBy(() -> fixture.tx(() -> nextDay.transfer(
                "must-not-recreate-period", transfer("PETTY_CASH", 1), null)))
                .isInstanceOfSatisfying(CashControlException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("CASH_PERIOD_NOT_WRITABLE");
                });
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_control_periods", Integer.class)).isEqualTo(periodsBefore);
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_transfers", Integer.class)).isEqualTo(transfersBefore);
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_events", Integer.class)).isEqualTo(eventsBefore);
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_postings", Integer.class)).isEqualTo(postingsBefore);
    }

    @Test
    void externalCashPersistsOnlyPositiveLinesAndWrongPinWritesNothing() throws Exception {
        Fixture fixture = fixture("external");
        CashControlRequests.ExternalCash command = new CashControlRequests.ExternalCash();
        command.setDirection("IN");
        command.setSource("BANK");
        command.setExternalReference("bank-slip-001");
        command.setReason("銀行から現金を補充");
        command.setPin("1234");
        command.setDenominations(vector(1));

        CashControlViews.ExternalCashResult result = fixture.tx(() ->
                fixture.service.externalCash("external-1", command, null));
        assertThat(fixture.tx(() -> fixture.service.externalCash("external-1", command, null))).isEqualTo(result);
        assertThat(result.amount()).isEqualTo(10_000);
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_event_denomination_lines WHERE quantity>0", Integer.class)).isOne();
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_event_denomination_lines WHERE quantity=0", Integer.class)).isZero();

        command.setExternalReference("bank-slip-002");
        command.setPin("bad");
        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.externalCash("external-2", command, null)))
                .isInstanceOf(CashControlException.class)
                .extracting(error -> ((CashControlException) error).code()).isEqualTo("CASH_PIN_INVALID");
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class)).isOne();
    }

    @Test
    void externalCashOutIsNegativeReplaySafeAndNamespacedByCommandAndActor() throws Exception {
        Fixture fixture = fixture("external_out");
        CashControlRequests.ExternalCash command = external("OUT", "wallet-out-001", 2);

        CashControlViews.ExternalCashResult first = fixture.tx(() ->
                fixture.service.externalCash("shared-raw-key", command, null));
        assertThat(fixture.tx(() ->
                fixture.service.externalCash("shared-raw-key", command, null))).isEqualTo(first);
        assertThat(first.eventType()).isEqualTo("SAFE_EXTERNAL_OUT");
        assertThat(fixture.jdbc.queryForObject("SELECT signed_amount FROM cash_postings WHERE event_id=?",
                Long.class, first.eventId())).isEqualTo(-20_000L);
        assertThat(fixture.jdbc.queryForObject("SELECT affects_operating_expected FROM cash_postings "
                + "WHERE event_id=?", Boolean.class, first.eventId())).isTrue();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_event_denomination_lines "
                + "WHERE event_id=? AND quantity>0", Integer.class, first.eventId())).isOne();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals "
                + "WHERE aggregate_type='CASH_EVENT' AND aggregate_id=?", Integer.class,
                Long.toString(first.eventId()))).isOne();

        CashControlViews.TransferResult transfer = fixture.tx(() -> fixture.service.transfer(
                "shared-raw-key", transfer("PETTY_CASH", 1), null));
        assertThat(transfer.eventId()).isNotEqualTo(first.eventId());

        command.setExternalReference("wallet-out-different");
        assertThatThrownBy(() -> fixture.tx(() ->
                fixture.service.externalCash("shared-raw-key", command, null)))
                .isInstanceOfSatisfying(CashControlException.class, error ->
                        assertThat(error.code()).isEqualTo("IDEMPOTENCY_PAYLOAD_CONFLICT"));

        command.setExternalReference("wallet-out-001");
        long otherActor = fixture.addOperator("other-fund", "別資金担当", "OPERATOR");
        fixture.useActor(otherActor, "other-fund", "別資金担当", true);
        assertThatThrownBy(() -> fixture.tx(() ->
                fixture.service.externalCash("shared-raw-key", command, null)))
                .isInstanceOfSatisfying(CashControlException.class, error ->
                        assertThat(error.code()).isEqualTo("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class)).isEqualTo(2);
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Integer.class))
                .isEqualTo(2);
    }

    @Test
    void pendingCustodyBlocksPostingAndOnlyIncomingCanConfirm() throws Exception {
        Fixture fixture = fixture("custody");
        long incomingId = fixture.addOperator("incoming", "引継先", "OPERATOR");
        long thirdId = fixture.addOperator("third", "第三者", "OPERATOR");
        fixture.jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", fixture.actor().operatorId());
        CashControlRequests.CustodyInitiate initiate = new CashControlRequests.CustodyInitiate();
        initiate.setIncomingOperatorId(incomingId);
        initiate.setReason("交代");

        CashControlViews.CustodyResult pending = fixture.tx(() -> fixture.service.initiateCustody(
                "PURCHASE_DRAWER", "handover-init", initiate, null));
        assertThat(pending.state()).isEqualTo("PENDING");

        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.transfer(
                "blocked-transfer", transfer("PURCHASE_DRAWER", 1), null)))
                .isInstanceOf(CashControlException.class)
                .extracting(error -> ((CashControlException) error).code()).isEqualTo("CUSTODY_HANDOVER_PENDING");
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_transfers", Integer.class)).isZero();

        fixture.useActor(thirdId, "third", "第三者", false);
        CashControlRequests.PinAction confirm = new CashControlRequests.PinAction();
        confirm.setPin("1234");
        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.confirmCustody(
                pending.handoverId(), "third-confirm", confirm, null)))
                .isInstanceOf(CashControlException.class)
                .extracting(error -> ((CashControlException) error).code()).isEqualTo("CUSTODY_INCOMING_REQUIRED");

        fixture.useActor(incomingId, "incoming", "引継先", false);
        CashControlViews.CustodyResult confirmed = fixture.tx(() -> fixture.service.confirmCustody(
                pending.handoverId(), "incoming-confirm", confirm, null));
        assertThat(fixture.tx(() -> fixture.service.confirmCustody(
                pending.handoverId(), "incoming-confirm", confirm, null))).isEqualTo(confirmed);
        assertThat(confirmed.state()).isEqualTo("CONFIRMED");
        assertThat(fixture.jdbc.queryForObject("SELECT current_custodian_operator_id FROM cash_account_states "
                + "WHERE account_code='PURCHASE_DRAWER'", Long.class)).isEqualTo(incomingId);
        assertThat(fixture.jdbc.queryForObject("SELECT pending_custody_handover_id IS NULL "
                + "FROM cash_account_states WHERE account_code='PURCHASE_DRAWER'", Boolean.class)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"COUNTING", "VARIANCE_PENDING"})
    void newInitiateCustodyRejectsClosingPeriodWithoutAnyBusinessWrite(String closingState) throws Exception {
        Fixture fixture = fixture("custody_init_" + closingState.toLowerCase());
        long outgoingId = fixture.actor().operatorId();
        long incomingId = fixture.addOperator("init-" + closingState, "引継先", "OPERATOR");
        fixture.setCustodian("PURCHASE_DRAWER", outgoingId);
        fixture.enterClosingState("PURCHASE_DRAWER", closingState, "init-" + closingState);
        CashControlRequests.CustodyInitiate command = custodyInitiate(incomingId, "閉鎖中は開始しない");
        LockOrderRepository repository = new LockOrderRepository(fixture.jdbc);
        CashControlService service = fixture.service(repository);
        String before = fixture.completeCashSnapshot();

        assertThatThrownBy(() -> fixture.tx(() -> service.initiateCustody(
                "PURCHASE_DRAWER", "blocked-init-" + closingState, command, null)))
                .isInstanceOfSatisfying(CashControlException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("CASH_CUSTODY_PERIOD_LOCKED");
                });

        assertThat(repository.lockOrder()).containsExactly("account", "period");
        assertThat(fixture.completeCashSnapshot()).isEqualTo(before);
    }

    @ParameterizedTest
    @ValueSource(strings = {"COUNTING", "VARIANCE_PENDING"})
    void newConfirmCustodyRejectsClosingPeriodWithoutAnyBusinessWrite(String closingState) throws Exception {
        Fixture fixture = fixture("custody_confirm_" + closingState.toLowerCase());
        PendingHandover pending = fixture.pendingHandover(
                "PURCHASE_DRAWER", "confirm-" + closingState);
        fixture.enterClosingState("PURCHASE_DRAWER", closingState, "confirm-" + closingState);
        fixture.useActor(pending.incomingId(), "confirm-" + closingState, "引継先", false);
        LockOrderRepository repository = new LockOrderRepository(fixture.jdbc);
        CashControlService service = fixture.service(repository);
        String before = fixture.completeCashSnapshot();

        assertThatThrownBy(() -> fixture.tx(() -> service.confirmCustody(
                pending.handoverId(), "blocked-confirm-" + closingState, pinAction(), null)))
                .isInstanceOfSatisfying(CashControlException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("CASH_CUSTODY_PERIOD_LOCKED");
                });

        assertThat(repository.lockOrder()).containsExactly("account", "period");
        assertThat(fixture.completeCashSnapshot()).isEqualTo(before);
    }

    @ParameterizedTest
    @ValueSource(strings = {"COUNTING", "VARIANCE_PENDING"})
    void newEmergencyTakeoverRejectsClosingPeriodWithoutAnyBusinessWrite(String closingState) throws Exception {
        Fixture fixture = fixture("custody_emergency_" + closingState.toLowerCase());
        PendingHandover pending = fixture.pendingHandover(
                "PETTY_CASH", "emergency-" + closingState);
        fixture.enterClosingState("PETTY_CASH", closingState, "emergency-" + closingState);
        long adminId = fixture.addOperator("admin-" + closingState, "緊急管理者", "ADMIN");
        fixture.useActor(adminId, "admin-" + closingState, "緊急管理者", "ADMIN", false);
        LockOrderRepository repository = new LockOrderRepository(fixture.jdbc);
        CashControlService service = fixture.service(repository);
        String before = fixture.completeCashSnapshot();

        assertThatThrownBy(() -> fixture.tx(() -> service.emergencyTakeover(
                pending.handoverId(), "blocked-emergency-" + closingState,
                emergencyAction("閉鎖中の緊急引継ぎは禁止"), null)))
                .isInstanceOfSatisfying(CashControlException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("CASH_CUSTODY_PERIOD_LOCKED");
                });

        assertThat(repository.lockOrder()).containsExactly("account", "period");
        assertThat(fixture.completeCashSnapshot()).isEqualTo(before);
    }

    @Test
    void initiateReplayAndPayloadConflictPrecedeClosingPeriodGuard() throws Exception {
        Fixture fixture = fixture("custody_init_replay_precedence");
        long outgoingId = fixture.actor().operatorId();
        long firstIncoming = fixture.addOperator("init-replay-first", "第一引継先", "OPERATOR");
        long changedIncoming = fixture.addOperator("init-replay-changed", "変更引継先", "OPERATOR");
        fixture.setCustodian("PURCHASE_DRAWER", outgoingId);
        CashControlRequests.CustodyInitiate original = custodyInitiate(firstIncoming, "交代理由");
        CashControlViews.CustodyResult first = fixture.tx(() -> fixture.service.initiateCustody(
                "PURCHASE_DRAWER", "init-replay-key", original, null));
        fixture.enterClosingState("PURCHASE_DRAWER", "COUNTING", "init-replay-counting");

        assertThat(fixture.tx(() -> fixture.service.initiateCustody(
                "PURCHASE_DRAWER", "init-replay-key", original, null))).isEqualTo(first);
        CashControlRequests.CustodyInitiate changed = custodyInitiate(changedIncoming, "交代理由");
        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.initiateCustody(
                "PURCHASE_DRAWER", "init-replay-key", changed, null)))
                .isInstanceOfSatisfying(CashControlException.class, error ->
                        assertThat(error.code()).isEqualTo("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_custody_handovers", Integer.class)).isOne();
    }

    @Test
    void confirmReplayAndPayloadConflictPrecedeClosingPeriodGuard() throws Exception {
        Fixture fixture = fixture("custody_confirm_replay_precedence");
        PendingPair pending = fixture.pendingPair("confirm-precedence");
        fixture.useActor(pending.incomingId(), "confirm-precedence-incoming", "引継先", false);
        CashControlViews.CustodyResult first = fixture.tx(() -> fixture.service.confirmCustody(
                pending.purchaseHandoverId(), "confirm-precedence-key", pinAction(), null));
        fixture.enterClosingState("PURCHASE_DRAWER", "VARIANCE_PENDING", "confirm-precedence-purchase");
        fixture.enterClosingState("PETTY_CASH", "VARIANCE_PENDING", "confirm-precedence-petty");

        assertThat(fixture.tx(() -> fixture.service.confirmCustody(
                pending.purchaseHandoverId(), "confirm-precedence-key", pinAction(), null))).isEqualTo(first);
        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.confirmCustody(
                pending.pettyHandoverId(), "confirm-precedence-key", pinAction(), null)))
                .isInstanceOfSatisfying(CashControlException.class, error ->
                        assertThat(error.code()).isEqualTo("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_custody_handover_actions", Integer.class)).isOne();
    }

    @Test
    void emergencyReplayAndPayloadConflictPrecedeClosingPeriodGuardWithoutFundCapability() throws Exception {
        Fixture fixture = fixture("custody_emergency_replay_precedence");
        PendingHandover pending = fixture.pendingHandover("PETTY_CASH", "emergency-precedence");
        long adminId = fixture.addOperator("emergency-precedence-admin", "緊急管理者", "ADMIN");
        fixture.useActor(adminId, "emergency-precedence-admin", "緊急管理者", "ADMIN", false);
        CashControlRequests.EmergencyTakeover original = emergencyAction("緊急交代理由");
        CashControlViews.CustodyResult first = fixture.tx(() -> fixture.service.emergencyTakeover(
                pending.handoverId(), "emergency-precedence-key", original, null));
        fixture.enterClosingState("PETTY_CASH", "COUNTING", "emergency-precedence-counting");

        assertThat(fixture.tx(() -> fixture.service.emergencyTakeover(
                pending.handoverId(), "emergency-precedence-key", original, null))).isEqualTo(first);
        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.emergencyTakeover(
                pending.handoverId(), "emergency-precedence-key",
                emergencyAction("変更された緊急理由"), null)))
                .isInstanceOfSatisfying(CashControlException.class, error ->
                        assertThat(error.code()).isEqualTo("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_custody_handover_actions", Integer.class)).isOne();
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_action_approvals", Integer.class)).isOne();
    }

    @ParameterizedTest
    @ValueSource(strings = {"OPEN", "REOPENED"})
    void openAndReopenedHandoverPreservePeopleTimesAndClosingFacts(String periodState) throws Exception {
        Fixture fixture = fixture("custody_happy_" + periodState.toLowerCase());
        fixture.prepareCustodyPeriod("PURCHASE_DRAWER", periodState,
                "happy-" + periodState.toLowerCase());
        long outgoingId = fixture.actor().operatorId();
        long incomingId = fixture.addOperator("happy-" + periodState, "引継先", "OPERATOR");
        fixture.setCustodian("PURCHASE_DRAWER", outgoingId);
        String closingFactsBefore = fixture.closingFactsSnapshot();

        CashControlViews.CustodyResult pending = fixture.tx(() -> fixture.service.initiateCustody(
                "PURCHASE_DRAWER", "happy-init-" + periodState,
                custodyInitiate(incomingId, "通常交代"), null));
        fixture.useActor(incomingId, "happy-" + periodState, "引継先", false);
        CashControlViews.CustodyResult confirmed = fixture.tx(() -> fixture.service.confirmCustody(
                pending.handoverId(), "happy-confirm-" + periodState, pinAction(), null));

        assertThat(pending.outgoing().operatorId()).isEqualTo(outgoingId);
        assertThat(pending.incoming().operatorId()).isEqualTo(incomingId);
        assertThat(pending.currentCustodian().operatorId()).isEqualTo(outgoingId);
        assertThat(confirmed.outgoing().operatorId()).isEqualTo(outgoingId);
        assertThat(confirmed.incoming().operatorId()).isEqualTo(incomingId);
        assertThat(confirmed.currentCustodian().operatorId()).isEqualTo(incomingId);
        assertThat(confirmed.initiatedAt()).isEqualTo(pending.initiatedAt());
        assertThat(confirmed.actedAt()).isNotNull();
        assertThat(fixture.jdbc.queryForMap("SELECT outgoing_operator_id,"
                        + "proposed_incoming_operator_id FROM cash_custody_handovers WHERE id=?",
                pending.handoverId()))
                .containsEntry("outgoing_operator_id", outgoingId)
                .containsEntry("proposed_incoming_operator_id", incomingId);
        assertThat(fixture.jdbc.queryForObject("SELECT initiated_at FROM cash_custody_handovers "
                        + "WHERE id=?", java.time.OffsetDateTime.class, pending.handoverId()))
                .isEqualTo(pending.initiatedAt());
        assertThat(fixture.jdbc.queryForMap("SELECT actor_operator_id FROM "
                        + "cash_custody_handover_actions WHERE handover_id=?", pending.handoverId()))
                .containsEntry("actor_operator_id", incomingId);
        assertThat(fixture.jdbc.queryForObject("SELECT acted_at FROM cash_custody_handover_actions "
                        + "WHERE handover_id=?", java.time.OffsetDateTime.class, pending.handoverId()))
                .isEqualTo(confirmed.actedAt());
        assertThat(fixture.closingFactsSnapshot()).isEqualTo(closingFactsBefore);
    }

    @Test
    void custodyWithoutActivePeriodPreservesExistingContractAndCreatesNoPeriod() throws Exception {
        Fixture fixture = fixture("custody_no_period");
        fixture.removeActivePeriod("PETTY_CASH");
        int periodsBefore = fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_control_periods", Integer.class);
        long outgoingId = fixture.actor().operatorId();
        long incomingId = fixture.addOperator("no-period-incoming", "引継先", "OPERATOR");
        fixture.setCustodian("PETTY_CASH", outgoingId);
        CashControlViews.CustodyResult pending = fixture.tx(() -> fixture.service.initiateCustody(
                "PETTY_CASH", "no-period-init", custodyInitiate(incomingId, null), null));
        fixture.useActor(incomingId, "no-period-incoming", "引継先", false);

        assertThat(fixture.tx(() -> fixture.service.confirmCustody(
                pending.handoverId(), "no-period-confirm", pinAction(), null)).state())
                .isEqualTo("CONFIRMED");
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_control_periods", Integer.class)).isEqualTo(periodsBefore);
    }

    @Test
    void cancelStillSucceedsAndReplaysWhilePeriodIsClosing() throws Exception {
        Fixture fixture = fixture("custody_cancel_closing_regression");
        PendingHandover pending = fixture.pendingHandover("PURCHASE_DRAWER", "cancel-closing");
        fixture.enterClosingState("PURCHASE_DRAWER", "COUNTING", "cancel-closing-count");
        String closingFactsBefore = fixture.closingFactsSnapshot();
        CashControlRequests.ReasonAction command = reasonAction("点検中の未完了ポインタを取り消す");

        CashControlViews.CustodyResult cancelled = fixture.tx(() -> fixture.service.cancelCustody(
                pending.handoverId(), "cancel-closing-key", command, null));
        assertThat(fixture.tx(() -> fixture.service.cancelCustody(
                pending.handoverId(), "cancel-closing-key", command, null))).isEqualTo(cancelled);
        assertThat(cancelled.state()).isEqualTo("CANCELLED");
        assertThat(cancelled.currentCustodian().operatorId()).isEqualTo(pending.outgoingId());
        assertThat(fixture.closingFactsSnapshot()).isEqualTo(closingFactsBefore);
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_custody_handover_actions", Integer.class)).isOne();
    }

    @Test
    void concurrentDuplicateConfirmReturnsTheOriginalAction() throws Exception {
        Fixture fixture = fixture("confirm_same_payload");
        PendingPair pending = fixture.pendingPair("confirm-same");
        fixture.useActor(pending.incomingId(), "confirm-same-incoming", "引継先", false);
        CashControlRequests.PinAction command = pinAction();

        List<RaceOutcome<CashControlViews.CustodyResult>> outcomes = race(
                () -> fixture.tx(() -> fixture.service.confirmCustody(
                        pending.purchaseHandoverId(), "confirm-same-key", command, null)),
                () -> fixture.tx(() -> fixture.service.confirmCustody(
                        pending.purchaseHandoverId(), "confirm-same-key", command, null)));

        assertSameSuccessfulResult(outcomes);
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_custody_handover_actions", Integer.class)).isOne();
    }

    @Test
    void concurrentCrossDrawerConfirmUsesStablePayloadConflict() throws Exception {
        Fixture fixture = fixture("confirm_different_payload");
        PendingPair pending = fixture.pendingPair("confirm-different");
        fixture.useActor(pending.incomingId(), "confirm-different-incoming", "引継先", false);
        CashControlRequests.PinAction command = pinAction();
        CashControlService racingService = fixture.actionRaceService();

        List<RaceOutcome<CashControlViews.CustodyResult>> outcomes = race(
                () -> fixture.tx(() -> racingService.confirmCustody(
                        pending.purchaseHandoverId(), "confirm-cross-drawer-key", command, null)),
                () -> fixture.tx(() -> racingService.confirmCustody(
                        pending.pettyHandoverId(), "confirm-cross-drawer-key", command, null)));

        assertOneSuccessOnePayloadConflict(outcomes);
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_custody_handover_actions", Integer.class)).isOne();
    }

    @Test
    void concurrentDuplicateCancelReturnsTheOriginalAction() throws Exception {
        Fixture fixture = fixture("cancel_same_payload");
        PendingPair pending = fixture.pendingPair("cancel-same");
        CashControlRequests.ReasonAction command = reasonAction("同じ取消理由");

        List<RaceOutcome<CashControlViews.CustodyResult>> outcomes = race(
                () -> fixture.tx(() -> fixture.service.cancelCustody(
                        pending.purchaseHandoverId(), "cancel-same-key", command, null)),
                () -> fixture.tx(() -> fixture.service.cancelCustody(
                        pending.purchaseHandoverId(), "cancel-same-key", command, null)));

        assertSameSuccessfulResult(outcomes);
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_custody_handover_actions", Integer.class)).isOne();
    }

    @Test
    void concurrentCrossDrawerCancelUsesStablePayloadConflict() throws Exception {
        Fixture fixture = fixture("cancel_different_payload");
        PendingPair pending = fixture.pendingPair("cancel-different");
        CashControlRequests.ReasonAction command = reasonAction("同じ raw key の誤用");
        CashControlService racingService = fixture.actionRaceService();

        List<RaceOutcome<CashControlViews.CustodyResult>> outcomes = race(
                () -> fixture.tx(() -> racingService.cancelCustody(
                        pending.purchaseHandoverId(), "cancel-cross-drawer-key", command, null)),
                () -> fixture.tx(() -> racingService.cancelCustody(
                        pending.pettyHandoverId(), "cancel-cross-drawer-key", command, null)));

        assertOneSuccessOnePayloadConflict(outcomes);
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_custody_handover_actions", Integer.class)).isOne();
    }

    @Test
    void cancelRequiresOutgoingReasonAndEndsThePendingHandoverWithReplay() throws Exception {
        Fixture fixture = fixture("cancel_contract");
        PendingPair pending = fixture.pendingPair("cancel-contract");
        long outgoingId = fixture.actor().operatorId();
        long thirdId = fixture.addOperator("cancel-third", "第三者", "OPERATOR");
        CashControlRequests.ReasonAction command = reasonAction("夜間の交代予定を取り消すため");

        fixture.useActor(thirdId, "cancel-third", "第三者", false);
        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.cancelCustody(
                pending.purchaseHandoverId(), "cancel-contract-key", command, null)))
                .isInstanceOfSatisfying(CashControlException.class, error ->
                        assertThat(error.code()).isEqualTo("CUSTODY_OUTGOING_REQUIRED"));
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_custody_handover_actions", Integer.class)).isZero();

        fixture.useActor(outgoingId, "fund", "資金担当", true);
        CashControlRequests.ReasonAction blank = reasonAction("  ");
        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.cancelCustody(
                pending.purchaseHandoverId(), "cancel-blank-key", blank, null)))
                .isInstanceOfSatisfying(CashControlException.class, error ->
                        assertThat(error.code()).isEqualTo("CASH_REASON_REQUIRED"));

        CashControlViews.CustodyResult cancelled = fixture.tx(() -> fixture.service.cancelCustody(
                pending.purchaseHandoverId(), "cancel-contract-key", command, null));
        assertThat(fixture.tx(() -> fixture.service.cancelCustody(
                pending.purchaseHandoverId(), "cancel-contract-key", command, null))).isEqualTo(cancelled);
        assertThat(cancelled.state()).isEqualTo("CANCELLED");
        assertThat(cancelled.reason()).isEqualTo("夜間の交代予定を取り消すため");
        assertThat(cancelled.currentCustodian().operatorId()).isEqualTo(outgoingId);
        assertThat(fixture.jdbc.queryForMap("SELECT current_custodian_operator_id,"
                        + "pending_custody_handover_id IS NULL AS pending_cleared "
                        + "FROM cash_account_states WHERE account_code='PURCHASE_DRAWER'"))
                .containsEntry("current_custodian_operator_id", outgoingId)
                .containsEntry("pending_cleared", true);
        assertThat(fixture.jdbc.queryForMap("SELECT action_type,actor_operator_id,reason "
                        + "FROM cash_custody_handover_actions"))
                .containsEntry("action_type", "CANCELLED")
                .containsEntry("actor_operator_id", outgoingId)
                .containsEntry("reason", "夜間の交代予定を取り消すため");
    }

    @Test
    void concurrentDuplicateEmergencyReturnsTheOriginalActionAndApproval() throws Exception {
        Fixture fixture = fixture("emergency_same_payload");
        PendingPair pending = fixture.pendingPair("emergency-same");
        long adminId = fixture.addOperator("emergency-same-admin", "緊急管理者", "ADMIN");
        fixture.useActor(adminId, "emergency-same-admin", "緊急管理者", "ADMIN", false);
        CashControlRequests.EmergencyTakeover command = emergencyAction("同じ緊急理由");

        List<RaceOutcome<CashControlViews.CustodyResult>> outcomes = race(
                () -> fixture.tx(() -> fixture.service.emergencyTakeover(
                        pending.purchaseHandoverId(), "emergency-same-key", command, null)),
                () -> fixture.tx(() -> fixture.service.emergencyTakeover(
                        pending.purchaseHandoverId(), "emergency-same-key", command, null)));

        assertSameSuccessfulResult(outcomes);
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_custody_handover_actions", Integer.class)).isOne();
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_action_approvals", Integer.class)).isOne();
    }

    @Test
    void concurrentCrossDrawerEmergencyUsesStablePayloadConflictWithoutLeakingApproval() throws Exception {
        Fixture fixture = fixture("emergency_different_payload");
        PendingPair pending = fixture.pendingPair("emergency-different");
        long adminId = fixture.addOperator("emergency-different-admin", "緊急管理者", "ADMIN");
        fixture.useActor(adminId, "emergency-different-admin", "緊急管理者", "ADMIN", false);
        CashControlRequests.EmergencyTakeover command = emergencyAction("同じ raw key の緊急誤用");
        CashControlService racingService = fixture.actionRaceService();

        List<RaceOutcome<CashControlViews.CustodyResult>> outcomes = race(
                () -> fixture.tx(() -> racingService.emergencyTakeover(
                        pending.purchaseHandoverId(), "emergency-cross-drawer-key", command, null)),
                () -> fixture.tx(() -> racingService.emergencyTakeover(
                        pending.pettyHandoverId(), "emergency-cross-drawer-key", command, null)));

        assertOneSuccessOnePayloadConflict(outcomes);
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_custody_handover_actions", Integer.class)).isOne();
        assertThat(fixture.jdbc.queryForObject(
                "SELECT count(*) FROM cash_action_approvals", Integer.class)).isOne();
    }

    @Test
    void overviewDoesNotInventAvailableBalanceBeforeBaseline() throws Exception {
        Fixture fixture = fixture("overview");
        fixture.tx(() -> fixture.service.transfer("pre-baseline", transfer("PETTY_CASH", 1), null));

        CashControlViews.Overview overview = fixture.tx(() -> fixture.service.overview(null));
        assertThat(overview.accounts()).hasSize(3).allSatisfy(account -> {
            assertThat(account.availableBalance()).isNull();
            assertThat(account.readiness()).isEqualTo("UNINITIALIZED");
        });
        assertThat(overview.accounts().stream().filter(a -> a.accountCode().equals("PETTY_CASH"))
                .findFirst().orElseThrow().diagnosticPostingCount()).isEqualTo(1);
    }

    @Test
    void overviewUsesLatestCloseOpeningPlusLaterOperatingPostings() throws Exception {
        Fixture fixture = fixture("overview_formula", true);
        fixture.tx(() -> fixture.service.transfer("after-baseline", transfer("PETTY_CASH", 1), null));

        CashControlViews.AccountOverview petty = fixture.tx(() -> fixture.service.overview(null)).accounts()
                .stream().filter(account -> account.accountCode().equals("PETTY_CASH"))
                .findFirst().orElseThrow();
        assertThat(petty.readiness()).isEqualTo("READY");
        assertThat(petty.availableBalance()).isEqualTo(11_000L);
        assertThat(petty.controlledTotal()).isEqualTo(11_000L);
    }

    @Test
    void countingRedactsOldOverviewWorkspaceManagerAndDirectEventShortcut() throws Exception {
        Fixture fixture = fixture("blind_read", true);
        long unrelatedEventId = fixture.payoutEvent(
                "CASH_ORDER_PAID_OUT", "PURCHASE_DRAWER", 555, "blind-unrelated-event");
        long eventId = fixture.startPettyCountingWithVisibleBalance("blind-read");
        CashClosingQueryService queries = new CashClosingQueryService(
                new CashClosingRepository(fixture.jdbc), new CashControlRepository(fixture.jdbc),
                fixture.actors, FIXED_CLOCK);

        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.overview(null)))
                .isInstanceOfSatisfying(CashControlException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("CASH_COUNT_IN_PROGRESS_REDACTED");
                });

        CashClosingViews.Workspace workspace = fixture.tx(() -> queries.workspace(null));
        assertThat(workspace.accounts()).allSatisfy(account -> {
            assertThat(account.availableBalance()).isNull();
            assertThat(account.restrictedBalance()).isNull();
            assertThat(account.controlledTotal()).isNull();
        });
        assertThat(workspace.companyControlledCashTotal()).isNull();
        assertThat(workspace.controlledTotalRedacted()).isTrue();

        long adminId = fixture.addOperator("blind-admin", "盲点検管理者", "ADMIN");
        fixture.useActor(adminId, "blind-admin", "盲点検管理者", "ADMIN", false);
        CashClosingViews.ManagerOverview manager = fixture.tx(() -> queries.managerOverview(null));
        assertThat(manager.workspace().accounts()).allSatisfy(account ->
                assertThat(account.availableBalance()).isNull());
        assertThat(manager.recentEvents()).filteredOn(event ->
                event.eventId() == eventId || event.eventId() == unrelatedEventId)
                .isNotEmpty().allSatisfy(event -> assertThat(event.signedAmount()).isNull());

        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.eventDetail(eventId, null)))
                .isInstanceOfSatisfying(CashControlException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("CASH_COUNT_IN_PROGRESS_REDACTED");
                });
        assertThatThrownBy(() -> fixture.tx(() ->
                fixture.service.eventDetail(unrelatedEventId, null)))
                .isInstanceOfSatisfying(CashControlException.class, error ->
                        assertThat(error.code()).isEqualTo("CASH_COUNT_IN_PROGRESS_REDACTED"));
    }

    @Test
    void unterminatedCountSessionStateDriftStillRedactsOldOverviewAndDirectEventShortcut()
            throws Exception {
        Fixture fixture = fixture("blind_state_drift_old_api", true);
        long eventId = fixture.startPettyCountingWithVisibleBalance("blind-state-drift-old-api");
        fixture.jdbc.update("UPDATE cash_control_periods SET state='OPEN' "
                + "WHERE account_code='PETTY_CASH' AND state='COUNTING'");

        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.overview(null)))
                .isInstanceOfSatisfying(CashControlException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("CASH_COUNT_IN_PROGRESS_REDACTED");
                });

        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.eventDetail(eventId, null)))
                .isInstanceOfSatisfying(CashControlException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("CASH_COUNT_IN_PROGRESS_REDACTED");
                });
    }

    @Test
    void managerOverviewProjectsRealVarianceEnvelopeAndEventFacts() throws Exception {
        Fixture fixture = overviewFixture("manager_facts");
        OveragePlan overage = fixture.preparePurchaseOverage("manager-facts");
        long envelopeId = fixture.sealPurchaseOverage(overage, "manager-facts");
        CashClosingQueryService queries = new CashClosingQueryService(
                new CashClosingRepository(fixture.jdbc), new CashControlRepository(fixture.jdbc),
                fixture.actors, FIXED_CLOCK);
        long adminId = fixture.addOperator("manager-facts-admin", "管理一覧責任者", "ADMIN");
        fixture.useActor(adminId, "manager-facts-admin", "管理一覧責任者", "ADMIN", false);

        CashClosingViews.ManagerOverview manager = fixture.tx(() -> queries.managerOverview(null));

        CashClosingViews.AccountTask purchase = manager.workspace().accounts().stream()
                .filter(account -> account.accountCode().equals("PURCHASE_DRAWER")).findFirst().orElseThrow();
        assertThat(purchase.variance()).satisfies(variance -> {
            assertThat(variance.varianceCaseId()).isPositive();
            assertThat(variance.kind()).isEqualTo("OVERAGE");
            assertThat(variance.state()).isEqualTo("TEMP_SETTLED");
        });
        assertThat(manager.varianceQueue()).singleElement().satisfies(variance -> {
            assertThat(variance.varianceCaseId()).isPositive();
            assertThat(variance.kind()).isEqualTo("OVERAGE");
            assertThat(variance.state()).isEqualTo("TEMP_SETTLED");
        });

        assertThat(manager.anomalies()).anySatisfy(anomaly -> {
            assertThat(anomaly.code()).isEqualTo("VARIANCE_TEMP_SETTLED");
            assertThat(anomaly.severity()).isEqualTo("WARNING");
            assertThat(anomaly.accountCode()).isEqualTo("PURCHASE_DRAWER");
            assertThat(anomaly.detectedAt()).isNotNull();
        });
        assertThat(manager.envelopes()).anySatisfy(envelope -> {
            com.fasterxml.jackson.databind.JsonNode json =
                    new com.fasterxml.jackson.databind.ObjectMapper().findAndRegisterModules()
                            .valueToTree(envelope);
            assertThat(envelope.envelopeId()).isEqualTo(envelopeId);
            assertThat(envelope.sealNo()).isEqualTo("SEAL-manager-facts");
            assertThat(envelope.amount()).isEqualTo(100L);
            assertThat(envelope.currentState()).isEqualTo("SEALED");
            assertThat(envelope.sealedAt()).isNotNull();
            assertThat(json.path("varianceCaseId").asLong()).isPositive();
            assertThat(json.path("sealedBy").path("operatorId").asLong()).isPositive();
            assertThat(json.path("sealedBy").path("name").asText()).isNotBlank();
            assertThat(json.path("receivedBy").path("operatorId").asLong()).isPositive();
            assertThat(json.path("receivedBy").path("name").asText()).isNotBlank();
        });
        assertThat(manager.recentEvents()).anySatisfy(event -> {
            assertThat(event.eventType()).isEqualTo("OVERAGE_SEAL");
            assertThat(event.accountCode()).isEqualTo("PURCHASE_DRAWER");
            assertThat(event.signedAmount()).isEqualTo(-100L);
        });
    }

    @Test
    void managerVarianceQueueKeepsSameAccountCasesAndExposesCrossAccountCapOrdering()
            throws Exception {
        Fixture fixture = overviewFixture("manager_variance_cap");
        OveragePlan purchaseOverage = fixture.preparePurchaseOverage("manager-cap-purchase");
        List<Long> safeCases = fixture.createSafeOpenVariances(100, "manager-cap-safe");
        fixture.sealPurchaseOverage(purchaseOverage, "manager-cap-purchase");
        long purchaseCaseId = fixture.jdbc.queryForObject("SELECT id FROM cash_variance_cases "
                + "WHERE account_code='PURCHASE_DRAWER'", Long.class);
        CashClosingQueryService queries = new CashClosingQueryService(
                new CashClosingRepository(fixture.jdbc), new CashControlRepository(fixture.jdbc),
                fixture.actors, FIXED_CLOCK);
        long adminId = fixture.addOperator("manager-cap-admin", "一覧管理者", "ADMIN");
        fixture.useActor(adminId, "manager-cap-admin", "一覧管理者", "ADMIN", false);

        CashClosingViews.ManagerOverview manager = fixture.tx(() -> queries.managerOverview(null));
        com.fasterxml.jackson.databind.JsonNode json = new com.fasterxml.jackson.databind.ObjectMapper()
                .findAndRegisterModules().valueToTree(manager);

        assertThat(manager.varianceQueue()).hasSize(100);
        assertThat(manager.varianceQueue()).extracting(CashClosingViews.VarianceCaseSummary::varianceCaseId)
                .containsExactlyElementsOf(safeCases);
        assertThat(manager.varianceQueue()).allSatisfy(item -> {
            assertThat(item.kind()).isEqualTo("OVERAGE");
            assertThat(item.state()).isEqualTo("OPEN");
        });
        assertThat(json.path("varianceQueueTruncated").asBoolean()).isTrue();

        CashClosingViews.AccountTask purchase = manager.workspace().accounts().stream()
                .filter(account -> account.accountCode().equals("PURCHASE_DRAWER"))
                .findFirst().orElseThrow();
        CashClosingViews.AccountTask safe = manager.workspace().accounts().stream()
                .filter(account -> account.accountCode().equals("SAFE_RESERVE"))
                .findFirst().orElseThrow();
        assertThat(purchase.variance().varianceCaseId()).isEqualTo(purchaseCaseId);
        assertThat(safe.variance().varianceCaseId()).isEqualTo(safeCases.getFirst());
    }

    @Test
    void overviewNeverMixesSealCommitAcrossRestrictedTotalAndPeriodState() throws Exception {
        Fixture fixture = overviewFixture("overview_seal_snapshot");
        OveragePlan overage = fixture.preparePurchaseOverage("overview-seal");
        BarrierOverviewRepository repository = new BarrierOverviewRepository(fixture.jdbc);
        CashControlService snapshotService = new CashControlService(repository, fixture.actors,
                fixture.pins, FIXED_CLOCK);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var response = pool.submit(() -> fixture.tx(() -> snapshotService.overview(null)));
            repository.awaitReadBoundary();
            var writer = pool.submit(() -> fixture.sealPurchaseOverage(overage, "overview-seal"));
            try {
                assertThatThrownBy(() -> writer.get(250, TimeUnit.MILLISECONDS))
                        .isInstanceOf(java.util.concurrent.TimeoutException.class);
            } finally {
                repository.allowReadCompletion();
            }

            CashControlViews.Overview overview = response.get(30, TimeUnit.SECONDS);
            assertThat(writer.get(30, TimeUnit.SECONDS)).isPositive();
            CashControlViews.AccountOverview purchase = account(overview, "PURCHASE_DRAWER");
            CashControlViews.AccountOverview safe = account(overview, "SAFE_RESERVE");
            assertThat(overview.sealedRestrictedTotal()).isZero();
            assertThat(purchase.currentPeriod().state()).isEqualTo("VARIANCE_PENDING");
            assertThat(safe.restrictedBalance()).isZero();
            assertThat(safe.controlledTotal()).isEqualTo(
                    safe.availableBalance() + safe.restrictedBalance());
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void overviewNeverDoubleCountsEnvelopeReleasedDuringRead() throws Exception {
        Fixture fixture = overviewFixture("overview_release_snapshot");
        OveragePlan overage = fixture.preparePurchaseOverage("overview-release-seal");
        long envelopeId = fixture.sealPurchaseOverage(overage, "overview-release-seal");
        BarrierOverviewRepository repository = new BarrierOverviewRepository(fixture.jdbc);
        CashControlService snapshotService = new CashControlService(repository, fixture.actors,
                fixture.pins, FIXED_CLOCK);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var response = pool.submit(() -> fixture.tx(() -> snapshotService.overview(null)));
            repository.awaitReadBoundary();
            var writer = pool.submit(() -> {
                fixture.releaseEnvelope(envelopeId, "overview-release");
                return true;
            });
            try {
                assertThatThrownBy(() -> writer.get(250, TimeUnit.MILLISECONDS))
                        .isInstanceOf(java.util.concurrent.TimeoutException.class);
            } finally {
                repository.allowReadCompletion();
            }

            CashControlViews.Overview overview = response.get(30, TimeUnit.SECONDS);
            assertThat(writer.get(30, TimeUnit.SECONDS)).isTrue();
            CashControlViews.AccountOverview safe = account(overview, "SAFE_RESERVE");
            assertThat(overview.sealedRestrictedTotal()).isEqualTo(100L);
            assertThat(safe.availableBalance()).isEqualTo(1_000L);
            assertThat(safe.controlledTotal()).isEqualTo(1_100L);
            assertThat(overview.safeControlledTotal()).isEqualTo(1_100L);

            CashControlViews.Overview stableAfterRelease = fixture.tx(() -> fixture.service.overview(null));
            assertThat(stableAfterRelease.sealedRestrictedTotal()).isZero();
            assertThat(account(stableAfterRelease, "SAFE_RESERVE").restrictedBalance()).isZero();
            assertThat(account(stableAfterRelease, "SAFE_RESERVE").availableBalance()).isEqualTo(1_100L);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void failureAfterRootAndPostingsRollsBackEveryFinancialRow() throws Exception {
        Fixture fixture = fixture("rollback");
        CashControlRepository failingRepository = new CashControlRepository(fixture.jdbc) {
            @Override
            public void insertDenominationLine(long eventId, int denomination, int quantity) {
                throw new IllegalStateException("injected denomination failure");
            }
        };
        CashControlService failing = new CashControlService(failingRepository, fixture.actors,
                fixture.pins, FIXED_CLOCK);

        assertThatThrownBy(() -> fixture.tx(() ->
                failing.transfer("rollback-transfer", transfer("PETTY_CASH", 1), null)))
                .hasMessageContaining("injected denomination failure");
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_transfers", Integer.class)).isZero();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class)).isZero();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class)).isZero();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_event_denomination_lines", Integer.class))
                .isZero();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Integer.class)).isZero();
        assertThat(fixture.jdbc.queryForObject(
                "SELECT sum(last_event_seq) FROM cash_account_states", Long.class)).isZero();
        assertThat(fixture.jdbc.queryForObject(
                "SELECT sum(version) FROM cash_account_states", Long.class)).isZero();
    }

    @Test
    void emergencyTakeoverWritesApprovalForExactHandover() throws Exception {
        Fixture fixture = fixture("emergency");
        long incomingId = fixture.addOperator("incoming-emergency", "引継先", "OPERATOR");
        long adminId = fixture.addOperator("admin-emergency", "緊急管理者", "ADMIN");
        fixture.jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PETTY_CASH'", fixture.actor().operatorId());
        CashControlRequests.CustodyInitiate initiate = new CashControlRequests.CustodyInitiate();
        initiate.setIncomingOperatorId(incomingId);
        CashControlViews.CustodyResult pending = fixture.tx(() -> fixture.service.initiateCustody(
                "PETTY_CASH", "emergency-init", initiate, null));

        fixture.useActor(adminId, "admin-emergency", "緊急管理者", "ADMIN", false);
        CashControlRequests.EmergencyTakeover emergency = new CashControlRequests.EmergencyTakeover();
        emergency.setPin("1234");
        emergency.setReason("担当者が退社し翌朝の支払を継続するため");
        CashControlViews.CustodyResult result = fixture.tx(() -> fixture.service.emergencyTakeover(
                pending.handoverId(), "emergency-action", emergency, null));
        assertThat(fixture.tx(() -> fixture.service.emergencyTakeover(
                pending.handoverId(), "emergency-action", emergency, null))).isEqualTo(result);

        assertThat(result.state()).isEqualTo("EMERGENCY_TAKEOVER");
        assertThat(fixture.jdbc.queryForMap("SELECT action_type,aggregate_type,aggregate_id,decision,"
                        + "actor_operator_id,approver_operator_id FROM cash_action_approvals")).containsEntry(
                        "action_type", "EMERGENCY_CUSTODY_TAKEOVER")
                .containsEntry("aggregate_type", "CASH_CUSTODY_HANDOVER")
                .containsEntry("aggregate_id", pending.handoverId().toString())
                .containsEntry("decision", "APPROVED")
                .containsEntry("actor_operator_id", adminId)
                .containsEntry("approver_operator_id", adminId);
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_action_approvals", Integer.class)).isOne();
    }

    @Test
    void adminWithoutFundCapabilityIsDeniedBeforeAnyLedgerWrite() throws Exception {
        Fixture fixture = fixture("admin_no_capability");
        long adminId = fixture.addOperator("admin-no-fund", "権限未付与管理者", "ADMIN");
        fixture.useActor(adminId, "admin-no-fund", "権限未付与管理者", "ADMIN", false);

        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.transfer(
                "admin-denied", transfer("PETTY_CASH", 1), null)))
                .isInstanceOf(CashControlException.class)
                .extracting(error -> ((CashControlException) error).code())
                .isEqualTo("CASH_FUND_MANAGE_REQUIRED");
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class)).isZero();
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_transfers", Integer.class)).isZero();
    }

    @Test
    void custodyRequiresTask4InitializationAndNeverTargetsSafe() throws Exception {
        Fixture fixture = fixture("custody_bootstrap");
        long incomingId = fixture.addOperator("bootstrap-incoming", "引継先", "OPERATOR");
        CashControlRequests.CustodyInitiate command = new CashControlRequests.CustodyInitiate();
        command.setIncomingOperatorId(incomingId);

        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.initiateCustody(
                "PURCHASE_DRAWER", "bootstrap-missing", command, null)))
                .isInstanceOf(CashControlException.class)
                .extracting(error -> ((CashControlException) error).code()).isEqualTo("CUSTODY_NOT_INITIALIZED");
        assertThatThrownBy(() -> fixture.tx(() -> fixture.service.initiateCustody(
                "SAFE_RESERVE", "safe-not-custody", command, null)))
                .isInstanceOf(CashControlException.class)
                .extracting(error -> ((CashControlException) error).status())
                .isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        assertThat(fixture.jdbc.queryForObject("SELECT count(*) FROM cash_custody_handovers", Integer.class)).isZero();
    }

    private Fixture fixture(String prefix) throws SQLException {
        return fixture(prefix, false);
    }

    private Fixture fixture(String prefix, boolean pettyBaseline) throws SQLException {
        return fixture(prefix, pettyBaseline, false);
    }

    private Fixture overviewFixture(String prefix) throws SQLException {
        return fixture(prefix, false, true);
    }

    private Fixture fixture(String prefix, boolean pettyBaseline, boolean overviewBaselines) throws SQLException {
        String database = prefix + "_" + DATABASE_SEQUENCE.incrementAndGet();
        SimpleDriverDataSource admin = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        new JdbcTemplate(admin).execute("CREATE DATABASE " + database);
        String url = POSTGRES.getJdbcUrl().replace("/cash_control_api", "/" + database);
        DataSource dataSource = new SimpleDriverDataSource(new org.postgresql.Driver(), url,
                POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(dataSource).locations("classpath:db/migration").load().migrate();
        return new Fixture(dataSource, pettyBaseline, overviewBaselines);
    }

    private static CashControlViews.AccountOverview account(CashControlViews.Overview overview, String accountCode) {
        return overview.accounts().stream().filter(account -> account.accountCode().equals(accountCode))
                .findFirst().orElseThrow();
    }

    private static CashControlRequests.Transfer transfer(String account, int yen10000) {
        CashControlRequests.Transfer result = new CashControlRequests.Transfer();
        result.setToAccount(account);
        result.setPin("1234");
        result.setReason("テスト補充");
        result.setDenominations(vector(yen10000));
        return result;
    }

    private static CashDenominationQuantities vector(int yen10000) {
        return new CashDenominationQuantities(yen10000, 0, 0, 0, 0, 0, 0, 0, 0);
    }

    private static CashControlRequests.ExternalCash external(String direction, String reference, int yen10000) {
        CashControlRequests.ExternalCash result = new CashControlRequests.ExternalCash();
        result.setDirection(direction);
        result.setSource("OTHER_WALLET");
        result.setExternalReference(reference);
        result.setReason("外部現金のテスト");
        result.setPin("1234");
        result.setDenominations(vector(yen10000));
        return result;
    }

    private static CashControlRequests.PinAction pinAction() {
        CashControlRequests.PinAction result = new CashControlRequests.PinAction();
        result.setPin("1234");
        return result;
    }

    private static CashControlRequests.CustodyInitiate custodyInitiate(long incomingId, String reason) {
        CashControlRequests.CustodyInitiate result = new CashControlRequests.CustodyInitiate();
        result.setIncomingOperatorId(incomingId);
        result.setReason(reason);
        return result;
    }

    private static CashControlRequests.ReasonAction reasonAction(String reason) {
        CashControlRequests.ReasonAction result = new CashControlRequests.ReasonAction();
        result.setReason(reason);
        return result;
    }

    private static CashControlRequests.EmergencyTakeover emergencyAction(String reason) {
        CashControlRequests.EmergencyTakeover result = new CashControlRequests.EmergencyTakeover();
        result.setPin("1234");
        result.setReason(reason);
        return result;
    }

    private static <T> List<RaceOutcome<T>> race(Callable<T> first, Callable<T> second) throws Exception {
        CountDownLatch start = new CountDownLatch(1);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var firstFuture = pool.submit(() -> capture(start, first));
            var secondFuture = pool.submit(() -> capture(start, second));
            start.countDown();
            return List.of(firstFuture.get(30, TimeUnit.SECONDS),
                    secondFuture.get(30, TimeUnit.SECONDS));
        } finally {
            pool.shutdownNow();
        }
    }

    private static <T> RaceOutcome<T> capture(CountDownLatch start, Callable<T> call) {
        try {
            if (!start.await(10, TimeUnit.SECONDS)) {
                return new RaceOutcome<>(null, new AssertionError("race did not start"));
            }
            return new RaceOutcome<>(call.call(), null);
        } catch (Throwable error) {
            return new RaceOutcome<>(null, error);
        }
    }

    private static <T> void assertSameSuccessfulResult(List<RaceOutcome<T>> outcomes) {
        assertThat(outcomes).allSatisfy(outcome -> assertThat(outcome.error()).isNull());
        assertThat(outcomes.get(0).result()).isEqualTo(outcomes.get(1).result());
    }

    private static <T> void assertOneSuccessOnePayloadConflict(List<RaceOutcome<T>> outcomes) {
        assertThat(outcomes.stream().filter(outcome -> outcome.error() == null).toList()).hasSize(1);
        assertThat(outcomes.stream().map(RaceOutcome::error).filter(java.util.Objects::nonNull).toList())
                .singleElement().isInstanceOfSatisfying(CashControlException.class, error -> {
                    assertThat(error.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.code()).isEqualTo("IDEMPOTENCY_PAYLOAD_CONFLICT");
                });
    }

    private static final class SequencedClock extends Clock {
        private final List<Instant> instants;
        private final AtomicInteger index;
        private final ZoneId zone;

        private SequencedClock(List<Instant> instants) {
            this(instants, new AtomicInteger(), ZoneOffset.UTC);
        }

        private SequencedClock(List<Instant> instants, AtomicInteger index, ZoneId zone) {
            this.instants = List.copyOf(instants);
            this.index = index;
            this.zone = zone;
        }

        @Override
        public ZoneId getZone() {
            return zone;
        }

        @Override
        public Clock withZone(ZoneId requestedZone) {
            return new SequencedClock(instants, index, requestedZone);
        }

        @Override
        public Instant instant() {
            int current = index.getAndIncrement();
            return instants.get(Math.min(current, instants.size() - 1));
        }

        private int callCount() {
            return index.get();
        }
    }

    private static final class BarrierOverviewRepository extends CashControlRepository {
        private final CountDownLatch singleQueryStarted = new CountDownLatch(1);
        private final CountDownLatch writerCommitted = new CountDownLatch(1);

        private BarrierOverviewRepository(JdbcTemplate jdbc) {
            super(jdbc);
        }

        @Override
        public List<OverviewRow> overviewRows() {
            singleQueryStarted.countDown();
            await(writerCommitted);
            return super.overviewRows();
        }

        private void awaitReadBoundary() throws InterruptedException {
            if (!singleQueryStarted.await(10, TimeUnit.SECONDS)) {
                throw new AssertionError("overview did not reach the database read boundary");
            }
        }

        private void allowReadCompletion() {
            writerCommitted.countDown();
        }

        private static void await(CountDownLatch latch) {
            try {
                if (!latch.await(20, TimeUnit.SECONDS)) {
                    throw new AssertionError("writer did not commit while overview was paused");
                }
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new AssertionError("overview barrier was interrupted", interrupted);
            }
        }
    }

    private static final class ConcurrentActionRepository extends CashControlRepository {
        private final CountDownLatch initialReads = new CountDownLatch(2);
        private final AtomicInteger readCount = new AtomicInteger();

        private ConcurrentActionRepository(JdbcTemplate jdbc) {
            super(jdbc);
        }

        @Override
        public Optional<HandoverActionRow> findHandoverActionByIdempotencyKey(String key) {
            Optional<HandoverActionRow> result = super.findHandoverActionByIdempotencyKey(key);
            if (readCount.incrementAndGet() <= 2) {
                initialReads.countDown();
                try {
                    if (!initialReads.await(10, TimeUnit.SECONDS)) {
                        throw new AssertionError("both action commands did not read the empty key");
                    }
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new AssertionError("action race was interrupted", interrupted);
                }
            }
            return result;
        }
    }

    private static final class LockOrderRepository extends CashControlRepository {
        private final List<String> calls = new ArrayList<>();

        private LockOrderRepository(JdbcTemplate jdbc) {
            super(jdbc);
        }

        @Override
        public List<AccountState> lockAccountStates(List<String> accountCodes) {
            calls.add("account");
            return super.lockAccountStates(accountCodes);
        }

        @Override
        public List<PeriodState> lockActivePeriods(List<String> accountCodes) {
            calls.add("period");
            return super.lockActivePeriods(accountCodes);
        }

        private List<String> lockOrder() {
            return List.copyOf(calls);
        }
    }

    private record OveragePlan(long periodId, String sessionId, long selectedAttemptId) { }

    private record PendingPair(java.util.UUID purchaseHandoverId, java.util.UUID pettyHandoverId,
                               long incomingId) { }

    private record PendingHandover(java.util.UUID handoverId, long outgoingId, long incomingId) { }

    private record RaceOutcome<T>(T result, Throwable error) { }

    private static final class Fixture {
        private final JdbcTemplate jdbc;
        private final TransactionTemplate transaction;
        private final AtomicReference<CurrentActor> current = new AtomicReference<>();
        private final CurrentActorService actors;
        private final CashActionPinVerifier pins;
        private final CashControlService service;

        private Fixture(DataSource dataSource, boolean pettyBaseline, boolean overviewBaselines) {
            jdbc = new JdbcTemplate(dataSource);
            transaction = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
            long actorId = addOperator("fund", "資金担当", "OPERATOR");
            useActor(actorId, "fund", "資金担当", true);
            if (overviewBaselines) {
                long safeClose = createBaseline(actorId, "SAFE_RESERVE",
                        java.time.LocalDate.of(2026, 7, 1), java.time.LocalDate.of(2026, 7, 31),
                        "MONTHLY", "overview-safe-baseline");
                long purchaseClose = createBaseline(actorId, "PURCHASE_DRAWER",
                        java.time.LocalDate.of(2026, 8, 27), java.time.LocalDate.of(2026, 8, 27),
                        "DAILY", "overview-purchase-baseline");
                jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state,"
                                + "opened_from_close_version_id) VALUES "
                                + "('SAFE_RESERVE',DATE '2026-08-01',DATE '2026-08-31','MONTHLY','OPEN',?),"
                                + "('PURCHASE_DRAWER',DATE '2026-08-28',DATE '2026-08-28','DAILY',"
                                + "'VARIANCE_PENDING',?)",
                        safeClose, purchaseClose);
            } else {
                jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) VALUES "
                        + "('SAFE_RESERVE',DATE '2026-08-01',DATE '2026-08-31','MONTHLY','OPEN'),"
                        + "('PURCHASE_DRAWER',DATE '2026-08-28',DATE '2026-08-28','DAILY','OPEN')");
            }
            if (pettyBaseline) {
                long closeId = createBaseline(actorId, "PETTY_CASH",
                        java.time.LocalDate.of(2026, 8, 27), java.time.LocalDate.of(2026, 8, 27),
                        "DAILY", "overview-petty-baseline");
                jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state,"
                                + "opened_from_close_version_id) VALUES "
                                + "('PETTY_CASH',DATE '2026-08-28',DATE '2026-08-28','DAILY','OPEN',?)",
                        closeId);
            } else {
                jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('PETTY_CASH',DATE '2026-08-28',DATE '2026-08-28','DAILY','OPEN')");
            }
            actors = new CurrentActorService(null, null) {
                @Override public Optional<CurrentActor> resolve(HttpServletRequest request) {
                    return Optional.ofNullable(current.get());
                }
            };
            pins = new CashActionPinVerifier(null, null) {
                @Override public void verify(CurrentActor actor, String pin) {
                    if (!"1234".equals(pin)) {
                        throw new CashControlException(HttpStatus.UNAUTHORIZED,
                                "CASH_PIN_INVALID", "PIN が正しくありません");
                    }
                }
            };
            service = new CashControlService(new CashControlRepository(jdbc), actors, pins, FIXED_CLOCK);
        }

        private long createBaseline(long actorId, String accountCode, java.time.LocalDate start,
                                    java.time.LocalDate end, String cadence, String keyPrefix) {
            long periodId = jdbc.queryForObject("INSERT INTO cash_control_periods "
                    + "(account_code,period_start,period_end,cadence,state) VALUES "
                    + "(?,?,?,?,'BASELINE_REQUIRED') RETURNING id", Long.class,
                    accountCode, start, end, cadence);
            String sessionId = java.util.UUID.randomUUID().toString();
            Long attemptId = transaction.execute(status -> {
                jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,frozen_expected_total,"
                                + "period_version_at_open,opened_by_operator_id,idempotency_key) "
                                + "VALUES (?::uuid,?,0,NULL,0,?,?)",
                        sessionId, periodId, actorId, keyPrefix + "-session");
                long first = insertAttempt(sessionId, 1, 1_000, actorId, keyPrefix + "-attempt-1");
                insertAttempt(sessionId, 2, 1_000, actorId, keyPrefix + "-attempt-2");
                jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,"
                                + "actor_operator_id,reason,idempotency_key) "
                                + "VALUES (?::uuid,'COMPLETED',?,?,'matching baseline counts',?)",
                        sessionId, first, actorId, keyPrefix + "-complete");
                return first;
            });
            return transaction.execute(status -> {
                long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
                if (accountCode.equals("SAFE_RESERVE")) {
                    Long custodySeq = jdbc.queryForObject(
                            "SELECT frozen_custody_seq FROM cash_count_sessions WHERE id=?::uuid",
                            Long.class, sessionId);
                    jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,"
                                    + "state,opening_total,frozen_event_seq,final_event_seq,frozen_custody_seq,"
                                    + "initial_actual_total,settlement_total,final_actual_total,next_opening_total,"
                                    + "loose_cash_total,sealed_verified_total,counted_by_operator_id,"
                                    + "closed_by_operator_id,idempotency_key) VALUES "
                                    + "(?,?,1,?::uuid,?,'BASELINE_CLOSED',0,0,0,?,1000,0,1000,1000,1000,0,?,?,?)",
                            closeId, periodId, sessionId, attemptId, custodySeq, actorId, actorId,
                            keyPrefix + "-close");
                } else {
                    jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,"
                                    + "state,opening_total,frozen_event_seq,final_event_seq,initial_actual_total,"
                                    + "settlement_total,final_actual_total,next_opening_total,counted_by_operator_id,"
                                    + "closed_by_operator_id,idempotency_key) VALUES "
                                    + "(?,?,1,?::uuid,?,'BASELINE_CLOSED',0,0,0,1000,0,1000,1000,?,?,?)",
                            closeId, periodId, sessionId, attemptId, actorId, actorId, keyPrefix + "-close");
                }
                jdbc.update("UPDATE cash_control_periods SET state='BASELINE_CLOSED',active_close_version_id=? "
                        + "WHERE id=?", closeId, periodId);
                return closeId;
            });
        }

        private void prepareAlignedBaselinesOnly() {
            jdbc.execute("TRUNCATE TABLE cash_control_periods CASCADE");
            long actorId = actor().operatorId();
            java.time.LocalDate monthEnd = java.time.LocalDate.of(2026, 7, 31);
            createBaseline(actorId, "SAFE_RESERVE", monthEnd.withDayOfMonth(1), monthEnd,
                    "MONTHLY", "lazy-safe-baseline");
            createBaseline(actorId, "PURCHASE_DRAWER", monthEnd, monthEnd,
                    "DAILY", "lazy-purchase-baseline");
            createBaseline(actorId, "PETTY_CASH", monthEnd, monthEnd,
                    "DAILY", "lazy-petty-baseline");
        }

        private long insertAttempt(String sessionId, int attemptNo, long countedTotal,
                                   long actorId, String key) {
            long attemptId = jdbc.queryForObject("INSERT INTO cash_count_attempts "
                    + "(session_id,attempt_no,counted_total,counted_by_operator_id,idempotency_key) "
                    + "VALUES (?::uuid,?,?,?,?) RETURNING id", Long.class,
                    sessionId, attemptNo, countedTotal, actorId, key);
            long remainder = countedTotal;
            for (int denomination : new int[]{10_000, 5_000, 1_000, 500, 100, 50, 10, 5, 1}) {
                jdbc.update("INSERT INTO cash_count_denomination_lines(attempt_id,denomination_value,quantity) "
                                + "VALUES (?,?,?)", attemptId, denomination, remainder / denomination);
                remainder %= denomination;
            }
            return attemptId;
        }

        private long startPettyCountingWithVisibleBalance(String keyPrefix) {
            return transaction.execute(status -> {
                long actorId = actor().operatorId();
                long eventId = jdbc.queryForObject("INSERT INTO cash_events(event_type,business_date,amount,"
                                + "source_type,source_id,idempotency_key,actor_operator_id,reason) VALUES "
                                + "('PETTY_EXPENSE_RETURN_IN',DATE '2026-08-28',100,'CASH_PAYOUT_EVENT','999',"
                                + "?,?, 'blind read fixture') RETURNING id",
                        Long.class, keyPrefix + "-event", actorId);
                jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                                + "affects_operating_expected) VALUES (?,'PETTY_CASH',100,TRUE)", eventId);
                long periodId = jdbc.queryForObject("SELECT id FROM cash_control_periods WHERE "
                        + "account_code='PETTY_CASH' AND state='OPEN'", Long.class);
                long periodVersion = jdbc.queryForObject(
                        "SELECT version FROM cash_control_periods WHERE id=?", Long.class, periodId);
                long frozenSeq = jdbc.queryForObject("SELECT last_event_seq FROM cash_account_states "
                        + "WHERE account_code='PETTY_CASH'", Long.class);
                jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                                + "frozen_expected_total,period_version_at_open,opened_by_operator_id,"
                                + "idempotency_key) VALUES (?::uuid,?,?,?,?,?,?)",
                        java.util.UUID.randomUUID().toString(), periodId, frozenSeq, 1_100,
                        periodVersion, actorId, keyPrefix + "-session");
                jdbc.update("UPDATE cash_control_periods SET state='COUNTING',version=version+1 WHERE id=?",
                        periodId);
                return eventId;
            });
        }

        private OveragePlan preparePurchaseOverage(String keyPrefix) {
            long periodId = jdbc.queryForObject("SELECT id FROM cash_control_periods "
                    + "WHERE account_code='PURCHASE_DRAWER' AND state='VARIANCE_PENDING'", Long.class);
            String sessionId = java.util.UUID.randomUUID().toString();
            long selectedAttempt = transaction.execute(status -> {
                long version = jdbc.queryForObject(
                        "SELECT version FROM cash_control_periods WHERE id=?", Long.class, periodId);
                long frozenSeq = jdbc.queryForObject("SELECT last_event_seq FROM cash_account_states "
                        + "WHERE account_code='PURCHASE_DRAWER'", Long.class);
                jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,frozen_expected_total,"
                                + "period_version_at_open,opened_by_operator_id,idempotency_key) "
                                + "VALUES (?::uuid,?,?,1000,?,?,?)",
                        sessionId, periodId, frozenSeq, version, actor().operatorId(), keyPrefix + "-session");
                long first = insertAttempt(sessionId, 1, 1_100, actor().operatorId(), keyPrefix + "-attempt-1");
                insertAttempt(sessionId, 2, 1_100, actor().operatorId(), keyPrefix + "-attempt-2");
                jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,selected_attempt_id,"
                                + "actor_operator_id,reason,idempotency_key) VALUES "
                                + "(?::uuid,'COMPLETED',?,?,'matching overage counts',?)",
                        sessionId, first, actor().operatorId(), keyPrefix + "-complete");
                return first;
            });
            return new OveragePlan(periodId, sessionId, selectedAttempt);
        }

        private long sealPurchaseOverage(OveragePlan plan, String keyPrefix) {
            return transaction.execute(status -> {
                long actorId = actor().operatorId();
                long finalEventSeq = jdbc.queryForObject("SELECT last_event_seq+1 FROM cash_account_states "
                        + "WHERE account_code='PURCHASE_DRAWER'", Long.class);
                long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
                long caseId = jdbc.queryForObject("SELECT nextval('cash_variance_cases_id_seq')", Long.class);
                long envelopeId = jdbc.queryForObject(
                        "SELECT nextval('restricted_cash_envelopes_id_seq')", Long.class);
                long eventId = jdbc.queryForObject("SELECT nextval('cash_events_id_seq')", Long.class);
                long actionId = jdbc.queryForObject(
                        "SELECT nextval('cash_variance_case_actions_id_seq')", Long.class);
                jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,selected_attempt_id,"
                                + "state,opening_total,frozen_event_seq,final_event_seq,frozen_expected_total,"
                                + "initial_actual_total,original_variance,settlement_total,final_actual_total,"
                                + "final_difference,next_opening_total,counted_by_operator_id,closed_by_operator_id,"
                                + "idempotency_key) VALUES (?,?,1,?::uuid,?,'CLOSED_VARIANCE_SETTLED',1000,0,?,"
                                + "1000,1100,100,100,1000,0,1000,?,?,?)",
                        closeId, plan.periodId(), plan.sessionId(), plan.selectedAttemptId(), finalEventSeq,
                        actorId, actorId, keyPrefix + "-close");
                jdbc.update("INSERT INTO cash_variance_cases(id,account_code,period_id,close_version_id,kind,"
                                + "original_expected,initial_actual,original_variance) VALUES "
                                + "(?,'PURCHASE_DRAWER',?,?,'OVERAGE',1000,1100,100)",
                        caseId, plan.periodId(), closeId);
                jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,decision,"
                                + "actor_operator_id,approver_operator_id,reason,idempotency_key) VALUES "
                                + "('VARIANCE_SETTLEMENT','CASH_VARIANCE_CASE',?,'APPROVED',?,?,"
                                + "'temporary overage custody',?)",
                        Long.toString(caseId), actorId, actorId, keyPrefix + "-approval");
                long approvalId = jdbc.queryForObject(
                        "SELECT id FROM cash_action_approvals WHERE idempotency_key=?",
                        Long.class, keyPrefix + "-approval");
                jdbc.update("INSERT INTO cash_variance_case_actions(id,variance_case_id,action_type,approval_id,"
                                + "actor_operator_id,reason,idempotency_key) VALUES "
                                + "(?,?,'TEMP_SETTLED',?,?,'temporary overage custody',?)",
                        actionId, caseId, approvalId, actorId, keyPrefix + "-temporary-action");
                jdbc.update("INSERT INTO restricted_cash_envelopes(id,seal_no,variance_case_id,amount,"
                                + "sealed_by_operator_id,received_by_operator_id,seal_event_id) "
                                + "VALUES (?,?,?,100,?,?,?)",
                        envelopeId, "SEAL-" + keyPrefix, caseId, actorId, actorId, eventId);
                jdbc.update("INSERT INTO cash_events(id,event_type,business_date,amount,source_type,source_id,"
                                + "variance_case_id,envelope_id,idempotency_key,actor_operator_id) VALUES "
                                + "(?,'OVERAGE_SEAL',DATE '2026-08-28',100,'VARIANCE',?,?,?,?,?)",
                        eventId, keyPrefix, caseId, envelopeId, keyPrefix + "-event", actorId);
                jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                                + "affects_operating_expected) VALUES (?,'PURCHASE_DRAWER',-100,FALSE)", eventId);
                jdbc.update("INSERT INTO cash_variance_settlements(variance_case_id,settlement_type,amount,event_id,"
                                + "case_action_id,envelope_id,cash_handler_operator_id,approved_by_operator_id,"
                                + "reason,idempotency_key) VALUES "
                                + "(?,'OVERAGE_SEALED',100,?,?,?,?,?,'temporary overage custody',?)",
                        caseId, eventId, actionId, envelopeId, actorId, actorId, keyPrefix + "-settlement");
                jdbc.update("UPDATE cash_control_periods SET state='CLOSED_VARIANCE_SETTLED',"
                        + "active_close_version_id=? WHERE id=?", closeId, plan.periodId());
                return envelopeId;
            });
        }

        private List<Long> createSafeOpenVariances(int count, String keyPrefix) {
            List<Long> result = new java.util.ArrayList<>();
            java.time.OffsetDateTime firstCreated = java.time.OffsetDateTime.parse(
                    "2020-01-01T00:00:00Z");
            for (int index = 0; index < count; index++) {
                int current = index;
                result.add(transaction.execute(status -> {
                    long actorId = actor().operatorId();
                    java.time.YearMonth month = java.time.YearMonth.of(2010, 1).plusMonths(current);
                    long periodId = jdbc.queryForObject("INSERT INTO cash_control_periods(account_code,"
                                    + "period_start,period_end,cadence,state) VALUES "
                                    + "('SAFE_RESERVE',?,?,'MONTHLY','CLOSED_WITH_OPEN_VARIANCE') RETURNING id",
                            Long.class, month.atDay(1), month.atEndOfMonth());
                    String sessionId = java.util.UUID.randomUUID().toString();
                    jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                                    + "frozen_expected_total,period_version_at_open,opened_by_operator_id,"
                                    + "idempotency_key) VALUES (?::uuid,?,0,1000,0,?,?)",
                            sessionId, periodId, actorId, keyPrefix + "-session-" + current);
                    insertAttempt(sessionId, 1, 1_100, actorId,
                            keyPrefix + "-attempt-first-" + current);
                    long selected = insertAttempt(sessionId, 2, 1_100, actorId,
                            keyPrefix + "-attempt-second-" + current);
                    jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,"
                                    + "selected_attempt_id,actor_operator_id,reason,idempotency_key) VALUES "
                                    + "(?::uuid,'COMPLETED',?,?,'safe variance selected',?)",
                            sessionId, selected, actorId, keyPrefix + "-complete-" + current);
                    long closeId = jdbc.queryForObject(
                            "SELECT nextval('cash_close_versions_id_seq')", Long.class);
                    Long custodySeq = jdbc.queryForObject("SELECT frozen_custody_seq "
                            + "FROM cash_count_sessions WHERE id=?::uuid", Long.class, sessionId);
                    jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                                    + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                                    + "frozen_custody_seq,frozen_expected_total,initial_actual_total,"
                                    + "original_variance,settlement_total,final_actual_total,final_difference,"
                                    + "next_opening_total,loose_cash_total,sealed_verified_total,"
                                    + "counted_by_operator_id,closed_by_operator_id,approved_by_operator_id,"
                                    + "idempotency_key) VALUES (?,?,1,?::uuid,?,'CLOSED_WITH_OPEN_VARIANCE',"
                                    + "1000,0,0,?,1000,1100,100,0,1100,100,1100,1100,0,?,?,?,?)",
                            closeId, periodId, sessionId, selected, custodySeq,
                            actorId, actorId, actorId, keyPrefix + "-close-" + current);
                    long caseId = jdbc.queryForObject("INSERT INTO cash_variance_cases(account_code,"
                                    + "period_id,close_version_id,kind,original_expected,initial_actual,"
                                    + "original_variance,next_review_at,created_at) VALUES "
                                    + "('SAFE_RESERVE',?,?,'OVERAGE',1000,1100,100,"
                                    + "TIMESTAMPTZ '2030-01-01 00:00:00Z',?) RETURNING id",
                            Long.class, periodId, closeId,
                            firstCreated.plusDays(current == 1 ? 0 : current));
                    jdbc.update("UPDATE cash_control_periods SET active_close_version_id=? WHERE id=?",
                            closeId, periodId);
                    return caseId;
                }));
            }
            return result;
        }

        private void releaseEnvelope(long envelopeId, String keyPrefix) {
            transaction.executeWithoutResult(status -> {
                long actorId = actor().operatorId();
                jdbc.update("INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,"
                                + "envelope_id,idempotency_key,actor_operator_id) VALUES "
                                + "('SEALED_RELEASE_TO_SAFE_IN',DATE '2026-08-28',100,'ENVELOPE',?,?,?,?)",
                        keyPrefix, envelopeId, keyPrefix + "-event", actorId);
                long eventId = jdbc.queryForObject(
                        "SELECT id FROM cash_events WHERE idempotency_key=?", Long.class, keyPrefix + "-event");
                jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                                + "affects_operating_expected) VALUES (?,'SAFE_RESERVE',100,TRUE)", eventId);
                jdbc.update("INSERT INTO restricted_cash_envelope_actions(envelope_id,action_type,amount,event_id,"
                                + "actor_operator_id,approved_by_operator_id,reason,idempotency_key) VALUES "
                                + "(?,'RELEASED_TO_AVAILABLE',100,?,?,?,'release verified envelope',?)",
                        envelopeId, eventId, actorId, actorId, keyPrefix + "-action");
            });
        }

        private long addOperator(String login, String name, String role) {
            return jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) "
                    + "VALUES (?,?,?,TRUE) RETURNING id", Long.class, name, login, role);
        }

        private CashControlService service(CashControlRepository repository) {
            return new CashControlService(repository, actors, pins, FIXED_CLOCK);
        }

        private void setCustodian(String accountCode, long operatorId) {
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code=?", operatorId, accountCode);
        }

        private long payoutEvent(String eventType, String accountCode, long amount, String key) {
            long actorId = actor().operatorId();
            return tx(() -> {
                long eventId = jdbc.queryForObject("INSERT INTO cash_events "
                                + "(event_type,business_date,amount,source_type,source_id,idempotency_key,"
                                + "actor_operator_id) VALUES (?,DATE '2026-08-28',?,'TEST_PAYOUT',?,?,?) RETURNING id",
                        Long.class, eventType, amount, key, key, actorId);
                jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                        + "affects_operating_expected) VALUES (?,?,?,TRUE)", eventId, accountCode, -amount);
                return eventId;
            });
        }

        private long returnEvent(String eventType, String accountCode, long payoutEventId,
                                 long amount, String key) {
            long actorId = actor().operatorId();
            return tx(() -> {
                long eventId = jdbc.queryForObject("INSERT INTO cash_events "
                                + "(event_type,business_date,amount,source_type,source_id,idempotency_key,"
                                + "actor_operator_id) VALUES (?,DATE '2026-08-28',?,'CASH_PAYOUT_EVENT',?,?,?) "
                                + "RETURNING id",
                        Long.class, eventType, amount, Long.toString(payoutEventId), key, actorId);
                jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                        + "affects_operating_expected) VALUES (?,?,?,TRUE)", eventId, accountCode, amount);
                return eventId;
            });
        }

        private PendingHandover pendingHandover(String accountCode, String keyPrefix) {
            long outgoingId = actor().operatorId();
            long incomingId = addOperator(keyPrefix + "-incoming", "引継先", "OPERATOR");
            setCustodian(accountCode, outgoingId);
            CashControlViews.CustodyResult pending = tx(() -> service.initiateCustody(
                    accountCode, keyPrefix + "-init", custodyInitiate(incomingId, "引継ぎテスト"), null));
            return new PendingHandover(pending.handoverId(), outgoingId, incomingId);
        }

        private void enterClosingState(String accountCode, String closingState, String keyPrefix) {
            if (!closingState.equals("COUNTING") && !closingState.equals("VARIANCE_PENDING")) {
                throw new IllegalArgumentException("Unsupported closing state: " + closingState);
            }
            transaction.executeWithoutResult(status -> {
                long periodId = jdbc.queryForObject("SELECT id FROM cash_control_periods "
                        + "WHERE account_code=? AND state IN ('OPEN','REOPENED')", Long.class, accountCode);
                long version = jdbc.queryForObject(
                        "SELECT version FROM cash_control_periods WHERE id=?", Long.class, periodId);
                long frozenSeq = jdbc.queryForObject("SELECT last_event_seq FROM cash_account_states "
                        + "WHERE account_code=?", Long.class, accountCode);
                String sessionId = java.util.UUID.randomUUID().toString();
                jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                                + "frozen_expected_total,period_version_at_open,opened_by_operator_id,"
                                + "idempotency_key) VALUES (?::uuid,?,?,?,?,?,?)",
                        sessionId, periodId, frozenSeq, 1_000, version, actor().operatorId(),
                        keyPrefix + "-session");
                if (closingState.equals("VARIANCE_PENDING")) {
                    long first = insertAttempt(sessionId, 1, 1_100, actor().operatorId(),
                            keyPrefix + "-attempt-1");
                    insertAttempt(sessionId, 2, 1_100, actor().operatorId(),
                            keyPrefix + "-attempt-2");
                    jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,"
                                    + "selected_attempt_id,actor_operator_id,reason,idempotency_key) VALUES "
                                    + "(?::uuid,'COMPLETED',?,?,'matching variance counts',?)",
                            sessionId, first, actor().operatorId(), keyPrefix + "-complete");
                }
                jdbc.update("UPDATE cash_control_periods SET state=?,version=version+1,updated_at=now() "
                        + "WHERE id=?", closingState, periodId);
            });
        }

        private void prepareCustodyPeriod(String accountCode, String state, String keyPrefix) {
            if (state.equals("OPEN")) return;
            if (!state.equals("REOPENED")) {
                throw new IllegalArgumentException("Unsupported custody period state: " + state);
            }
            removeActivePeriod(accountCode);
            long closeId = createBaseline(actor().operatorId(), accountCode,
                    java.time.LocalDate.of(2026, 8, 27), java.time.LocalDate.of(2026, 8, 27),
                    "DAILY", keyPrefix + "-baseline");
            jdbc.update("UPDATE cash_control_periods SET state='REOPENED',version=version+1,"
                            + "updated_at=now() WHERE active_close_version_id=?",
                    closeId);
        }

        private void removeActivePeriod(String accountCode) {
            jdbc.update("DELETE FROM cash_control_periods WHERE account_code=? "
                    + "AND state IN ('BASELINE_REQUIRED','OPEN','COUNTING','VARIANCE_PENDING','REOPENED')",
                    accountCode);
        }

        private String completeCashSnapshot() {
            return snapshot("cash_account_states", "cash_restricted_custody_state",
                    "cash_control_periods", "cash_custody_handovers",
                    "cash_custody_handover_actions", "cash_action_approvals", "cash_transfers",
                    "cash_events", "cash_postings", "cash_event_denomination_lines",
                    "cash_count_sessions", "cash_count_attempts", "cash_count_denomination_lines",
                    "cash_count_session_actions", "cash_close_versions", "cash_variance_cases",
                    "cash_variance_case_actions", "cash_variance_settlements",
                    "restricted_cash_envelopes", "restricted_cash_envelope_actions",
                    "cash_close_envelope_verifications");
        }

        private String closingFactsSnapshot() {
            return snapshot("cash_control_periods", "cash_restricted_custody_state", "cash_transfers",
                    "cash_events", "cash_postings", "cash_event_denomination_lines",
                    "cash_count_sessions", "cash_count_attempts", "cash_count_denomination_lines",
                    "cash_count_session_actions", "cash_close_versions", "cash_variance_cases",
                    "cash_variance_case_actions", "cash_variance_settlements",
                    "restricted_cash_envelopes", "restricted_cash_envelope_actions",
                    "cash_close_envelope_verifications");
        }

        private String snapshot(String... tableNames) {
            StringBuilder result = new StringBuilder();
            for (String tableName : tableNames) {
                Integer count = jdbc.queryForObject("SELECT count(*) FROM " + tableName, Integer.class);
                String rows = jdbc.queryForObject("SELECT COALESCE(jsonb_agg(to_jsonb(row_value) "
                        + "ORDER BY to_jsonb(row_value)::text),'[]'::jsonb)::text FROM "
                        + tableName + " row_value", String.class);
                result.append(tableName).append(':').append(count).append(':').append(rows).append('\n');
            }
            return result.toString();
        }

        private PendingPair pendingPair(String keyPrefix) {
            long outgoingId = actor().operatorId();
            long incomingId = addOperator(keyPrefix + "-incoming", "引継先", "OPERATOR");
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code IN ('PURCHASE_DRAWER','PETTY_CASH')", outgoingId);
            CashControlRequests.CustodyInitiate command = new CashControlRequests.CustodyInitiate();
            command.setIncomingOperatorId(incomingId);
            command.setReason("並行引継ぎテスト");
            CashControlViews.CustodyResult purchase = tx(() -> service.initiateCustody(
                    "PURCHASE_DRAWER", keyPrefix + "-purchase-init", command, null));
            CashControlViews.CustodyResult petty = tx(() -> service.initiateCustody(
                    "PETTY_CASH", keyPrefix + "-petty-init", command, null));
            return new PendingPair(purchase.handoverId(), petty.handoverId(), incomingId);
        }

        private CashControlService actionRaceService() {
            return new CashControlService(new ConcurrentActionRepository(jdbc), actors, pins, FIXED_CLOCK);
        }

        private void useActor(long id, String login, String name, boolean fundManager) {
            useActor(id, login, name, "OPERATOR", fundManager);
        }

        private void useActor(long id, String login, String name, String role, boolean fundManager) {
            current.set(new CurrentActor(id, login, name, role, fundManager
                    ? Set.of(OperatorCapability.CASH_FUND_MANAGE) : Set.of()));
        }

        private CurrentActor actor() { return current.get(); }

        private <T> T tx(Callable<T> work) {
            return transaction.execute(status -> {
                try {
                    return work.call();
                } catch (RuntimeException runtime) {
                    throw runtime;
                } catch (Exception checked) {
                    throw new IllegalStateException(checked);
                }
            });
        }
    }
}
