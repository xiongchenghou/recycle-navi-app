package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CashClosingViews;
import com.scrapmetalrecycling.dto.CashControlViews;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.mapper.CashControlRepository;
import com.scrapmetalrecycling.entity.OperatorCapability;
import jakarta.servlet.http.HttpServletRequest;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.lang.reflect.Constructor;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers(disabledWithoutDocker = true)
class CashClosingReadPostgresIntegrationTest {

    private static final AtomicInteger DATABASE_SEQUENCE = new AtomicInteger();
    private static final Clock FIXED_CLOCK = Clock.fixed(
            Instant.parse("2026-08-31T03:00:00Z"), ZoneOffset.UTC);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:15.18-alpine")
            .withDatabaseName("cash_closing_reads").withUsername("postgres").withPassword("postgres");

    @Test
    void preBaselineWorkspaceIsServerDatedThreeAccountAndStrictlyZeroWrite() throws Exception {
        Fixture fixture = fixture("prebaseline");
        fixture.insertSlip(800999, LocalDate.of(2026, 8, 31),
                "PURCHASE", "PRINTED", "CASH", 999);
        TableCounts before = fixture.counts();

        CashClosingViews.Workspace workspace = queryService(fixture).workspace(null);

        assertThat(workspace.serverBusinessDate()).isEqualTo(LocalDate.of(2026, 8, 31));
        assertThat(workspace.operationalHorizon()).isNull();
        assertThat(workspace.primaryTask()).satisfies(task -> {
            assertThat(task.type()).isEqualTo(CashClosingViews.NextTask.UNINITIALIZED);
            assertThat(task.target().kind())
                    .isEqualTo(CashClosingViews.PrimaryTaskTargetKind.WORKSPACE);
            assertThat(task.urgency()).isEqualTo(CashClosingViews.TaskUrgency.BLOCKING);
            assertThat(task.primaryAction()).isNull();
            assertThat(task.blockingReason()).isNotBlank();
        });
        assertThat(workspace.accounts()).extracting(CashClosingViews.AccountTask::accountCode)
                .containsExactly("SAFE_RESERVE", "PURCHASE_DRAWER", "PETTY_CASH");
        assertThat(workspace.accounts()).allSatisfy(account -> {
            assertThat(account.currentPeriod()).isNull();
            assertThat(account.nextTask()).isEqualTo(CashClosingViews.NextTask.UNINITIALIZED);
            assertThat(account.availableBalance()).isNull();
            assertThat(account.controlledTotal()).isNull();
        });
        assertThat(workspace.canManageFunds()).isFalse();
        assertThat(workspace.outstandingCashOrders()).isEmpty();
        assertThat(workspace.globalAllowedActions()).doesNotContain(
                CashClosingViews.AllowedAction.START_BASELINE,
                CashClosingViews.AllowedAction.RECORD_EXTERNAL_CASH_IN,
                CashClosingViews.AllowedAction.TRANSFER_FROM_SAFE);
        assertThat(fixture.counts()).isEqualTo(before);

        fixture.useActor(fixture.operatorId, "closing-admin", "管理者", "ADMIN",
                Set.of(OperatorCapability.CASH_FUND_MANAGE));
        CashClosingViews.Workspace authorized = queryService(fixture).workspace(null);
        assertThat(authorized.primaryTask().type())
                .isEqualTo(CashClosingViews.NextTask.UNINITIALIZED);
        assertThat(authorized.primaryTask().primaryAction())
                .isEqualTo(CashClosingViews.AllowedAction.START_BASELINE);
        assertThat(authorized.primaryTask().blockingReason()).isNull();
        assertThat(authorized.globalAllowedActions()).containsExactly(
                CashClosingViews.AllowedAction.START_BASELINE);
        assertThat(fixture.counts()).isEqualTo(before);
    }

    @Test
    void baselineActionRequiresDisabledVbaAndFreshCashDomain() throws Exception {
        // 🔴 月末日は条件ではない（2026-09-01 大王の裁定）。月中でも初期設定を始められる —
        // 旧実装は本番投入日が月末でないだけで、そこから月末まで一切始められなかった
        Fixture midMonth = fixture("baseline_mid_month");
        midMonth.useActor(midMonth.operatorId, "closing-admin", "管理者", "ADMIN",
                Set.of(OperatorCapability.CASH_FUND_MANAGE));
        Clock normalDay = Clock.fixed(Instant.parse("2026-08-30T03:00:00Z"), ZoneOffset.UTC);
        CashClosingViews.Workspace midMonthWorkspace = queryService(midMonth, normalDay).workspace(null);
        assertThat(midMonthWorkspace.globalAllowedActions())
                .contains(CashClosingViews.AllowedAction.START_BASELINE);
        assertThat(midMonthWorkspace.primaryTask().primaryAction())
                .isEqualTo(CashClosingViews.AllowedAction.START_BASELINE);

        Fixture vbaEnabled = fixture("baseline_vba_enabled");
        vbaEnabled.useActor(vbaEnabled.operatorId, "closing-admin", "管理者", "ADMIN",
                Set.of(OperatorCapability.CASH_FUND_MANAGE));
        CashClosingQueryService vbaService = queryService(vbaEnabled);
        java.lang.reflect.Field vbaFlag = CashClosingQueryService.class
                .getDeclaredField("vbaWritesEnabled");
        vbaFlag.setAccessible(true);
        vbaFlag.setBoolean(vbaService, true);
        assertThat(vbaService.workspace(null).globalAllowedActions()).isEmpty();
        assertThat(vbaService.workspace(null).primaryTask().primaryAction()).isNull();

        Fixture partial = fixture("baseline_partial");
        partial.insertBaselineRequired("PURCHASE_DRAWER");
        partial.useActor(partial.operatorId, "closing-admin", "管理者", "ADMIN",
                Set.of(OperatorCapability.CASH_FUND_MANAGE));
        CashClosingViews.Workspace partialWorkspace = queryService(partial).workspace(null);
        assertThat(partialWorkspace.globalAllowedActions()).isEmpty();
        assertThat(partialWorkspace.primaryTask().primaryAction())
                .isEqualTo(CashClosingViews.AllowedAction.START_COUNT);
    }

    @Test
    void globalAndTargetActionsMirrorWritableAccountsAndKeepJsonOrder() throws Exception {
        Fixture fixture = fixture("writable_action_projection");
        fixture.establishBaselineAndCurrentPeriods();
        fixture.useActor(fixture.operatorId, "closing-admin", "管理者", "ADMIN",
                Set.of(OperatorCapability.CASH_FUND_MANAGE));

        CashClosingViews.Workspace open = queryService(fixture).workspace(null);
        List<CashClosingViews.AllowedAction> expectedGlobal = List.of(
                CashClosingViews.AllowedAction.RECORD_EXTERNAL_CASH_IN,
                CashClosingViews.AllowedAction.RECORD_EXTERNAL_CASH_OUT,
                CashClosingViews.AllowedAction.TRANSFER_FROM_SAFE,
                CashClosingViews.AllowedAction.RECORD_PAYABLE_CASH,
                CashClosingViews.AllowedAction.RECORD_PETTY_EXPENSE);
        assertThat(open.globalAllowedActions()).containsExactlyElementsOf(expectedGlobal);
        JsonNode globalJson = new ObjectMapper().findAndRegisterModules()
                .valueToTree(open).path("globalAllowedActions");
        assertThat(java.util.stream.StreamSupport.stream(globalJson.spliterator(), false)
                .map(JsonNode::asText).toList())
                .containsExactlyElementsOf(expectedGlobal.stream().map(Enum::name).toList());
        assertThat(account(open, "SAFE_RESERVE").allowedActions()).contains(
                CashClosingViews.AllowedAction.RECORD_EXTERNAL_CASH_IN,
                CashClosingViews.AllowedAction.RECORD_EXTERNAL_CASH_OUT,
                CashClosingViews.AllowedAction.RECORD_PAYABLE_CASH);
        assertThat(account(open, "PURCHASE_DRAWER").allowedActions())
                .contains(CashClosingViews.AllowedAction.TRANSFER_FROM_SAFE);
        assertThat(account(open, "PETTY_CASH").allowedActions()).contains(
                CashClosingViews.AllowedAction.TRANSFER_FROM_SAFE,
                CashClosingViews.AllowedAction.RECORD_PETTY_EXPENSE);

        long incoming = fixture.insertOperator("projection-incoming", "OPERATOR");
        fixture.insertPendingCustody("PURCHASE_DRAWER", fixture.operatorId, incoming);
        CashClosingViews.Workspace onePending = queryService(fixture).workspace(null);
        assertThat(onePending.globalAllowedActions())
                .contains(CashClosingViews.AllowedAction.TRANSFER_FROM_SAFE);
        assertThat(account(onePending, "PURCHASE_DRAWER").allowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.TRANSFER_FROM_SAFE);
        assertThat(account(onePending, "PETTY_CASH").allowedActions())
                .contains(CashClosingViews.AllowedAction.TRANSFER_FROM_SAFE);

        long pettyIncoming = fixture.insertOperator("projection-petty-incoming", "OPERATOR");
        fixture.insertPendingCustody("PETTY_CASH", fixture.operatorId, pettyIncoming);
        CashClosingViews.Workspace bothPending = queryService(fixture).workspace(null);
        assertThat(bothPending.globalAllowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.TRANSFER_FROM_SAFE,
                        CashClosingViews.AllowedAction.RECORD_PETTY_EXPENSE);
    }

    @Test
    void createdBaselinePeriodsRemainActionableBeforeTheOperationalHorizonExists() throws Exception {
        Fixture fixture = fixture("baseline_actionable");
        fixture.insertBaselineRequired("PURCHASE_DRAWER");

        CashClosingViews.AccountTask purchase = account(queryService(fixture).workspace(null),
                "PURCHASE_DRAWER");

        assertThat(purchase.nextTask()).isEqualTo(CashClosingViews.NextTask.BASELINE_COUNT_REQUIRED);
        assertThat(purchase.allowedActions()).containsExactly(CashClosingViews.AllowedAction.START_COUNT);
    }

    @Test
    void baselinePrimaryTaskUsesPurchaseThenPettyThenSafeRegardlessOfAccountSortOrder()
            throws Exception {
        Fixture allRequired = fixture("baseline_stage_all");
        allRequired.insertBaselineRequired("PURCHASE_DRAWER");
        allRequired.insertBaselineRequired("PETTY_CASH");
        allRequired.insertBaselineRequired("SAFE_RESERVE");
        assertPrimaryAccount(queryService(allRequired).workspace(null),
                CashClosingViews.NextTask.BASELINE_COUNT_REQUIRED, "PURCHASE_DRAWER");

        Fixture purchaseComplete = fixture("baseline_stage_petty");
        purchaseComplete.createBaseline("PURCHASE_DRAWER", LocalDate.of(2026, 7, 31),
                LocalDate.of(2026, 7, 31), "DAILY", "stage-purchase");
        purchaseComplete.insertBaselineRequired("PETTY_CASH");
        purchaseComplete.insertBaselineRequired("SAFE_RESERVE");
        assertPrimaryAccount(queryService(purchaseComplete).workspace(null),
                CashClosingViews.NextTask.BASELINE_COUNT_REQUIRED, "PETTY_CASH");

        Fixture drawersComplete = fixture("baseline_stage_safe");
        drawersComplete.createBaseline("PURCHASE_DRAWER", LocalDate.of(2026, 7, 31),
                LocalDate.of(2026, 7, 31), "DAILY", "stage-safe-purchase");
        drawersComplete.createBaseline("PETTY_CASH", LocalDate.of(2026, 7, 31),
                LocalDate.of(2026, 7, 31), "DAILY", "stage-safe-petty");
        drawersComplete.insertBaselineRequired("SAFE_RESERVE");
        assertPrimaryAccount(queryService(drawersComplete).workspace(null),
                CashClosingViews.NextTask.BASELINE_COUNT_REQUIRED, "SAFE_RESERVE");
    }

    @Test
    void noActivityDailyAccountsAreTruthfulZeroWriteAndDoNotReuseHistoricalPeriods()
            throws Exception {
        Fixture fixture = fixture("truthful_no_work");
        fixture.establishBaselinesOnly();
        TableCounts before = fixture.counts();
        Clock normalDay = Clock.fixed(Instant.parse("2026-08-30T03:00:00Z"), ZoneOffset.UTC);

        CashClosingViews.Workspace workspace = queryService(fixture, normalDay).workspace(null);

        assertThat(account(workspace, "PURCHASE_DRAWER").currentPeriod()).isNull();
        assertThat(account(workspace, "PURCHASE_DRAWER").nextTask())
                .isEqualTo(CashClosingViews.NextTask.NO_CLOSE_REQUIRED);
        assertThat(account(workspace, "PETTY_CASH").currentPeriod()).isNull();
        assertThat(account(workspace, "PETTY_CASH").nextTask())
                .isEqualTo(CashClosingViews.NextTask.NO_CLOSE_REQUIRED);
        assertThat(account(workspace, "SAFE_RESERVE").currentPeriod()).isNull();
        assertThat(account(workspace, "SAFE_RESERVE").nextTask())
                .isEqualTo(CashClosingViews.NextTask.READY);
        assertThat(workspace.primaryTask().type())
                .isEqualTo(CashClosingViews.NextTask.NO_CLOSE_REQUIRED);
        assertThat(workspace.primaryTask().target().kind())
                .isEqualTo(CashClosingViews.PrimaryTaskTargetKind.WORKSPACE);
        assertThat(fixture.counts()).isEqualTo(before);
    }

    @Test
    void monthEndSafeTaskWaitsUntilBothTruthfulNoCloseDrawersAreSatisfied() throws Exception {
        Fixture fixture = fixture("month_end_safe");
        fixture.establishBaselinesOnly();

        CashClosingViews.Workspace workspace = queryService(fixture).workspace(null);

        assertThat(account(workspace, "PURCHASE_DRAWER").nextTask())
                .isEqualTo(CashClosingViews.NextTask.NO_CLOSE_REQUIRED);
        assertThat(account(workspace, "PETTY_CASH").nextTask())
                .isEqualTo(CashClosingViews.NextTask.NO_CLOSE_REQUIRED);
        assertPrimaryAccount(workspace, CashClosingViews.NextTask.START_COUNT, "SAFE_RESERVE");
    }

    @Test
    void monthEndOpenSafePeriodBecomesPrimaryAfterBothDrawersClose() throws Exception {
        Fixture fixture = fixture("month_end_open_safe");
        fixture.establishBaselineAndCurrentPeriods();
        fixture.closeCurrentPeriod("PURCHASE_DRAWER");
        fixture.closeCurrentPeriod("PETTY_CASH");

        CashClosingViews.Workspace workspace = queryService(fixture).workspace(null);

        assertPrimaryAccount(workspace, CashClosingViews.NextTask.START_COUNT, "SAFE_RESERVE");
        assertThat(account(workspace, "SAFE_RESERVE").allowedActions())
                .contains(CashClosingViews.AllowedAction.START_COUNT);
    }

    /**
     * 月中の金庫実査（V72）。大王の裁定 2026-09-01「我盘点以后就要立刻输入新现金数」。
     *
     * <p>固定するのは 3 つ:
     * ① 月中でも金庫を数え始められる（ボタンが在る）
     * ② それは「今日やること」ではない —— nextTask は READY のまま。毎朝
     *    「金庫を数えてください」と出したら誤報になる
     * ③ ボタンが出るのは<b>確定まで到達できる人</b>だけ。数え始めると期間が COUNTING に
     *    なって金庫の収付が止まるので、確定できない人には出さない</p>
     */
    @Test
    void midMonthSafeCountIsOfferedToFundManagersWithoutBecomingTodaysTask() throws Exception {
        LocalDate ordinaryDate = LocalDate.of(2026, 8, 30);
        Clock ordinaryClock = Clock.fixed(Instant.parse("2026-08-30T03:00:00Z"), ZoneOffset.UTC);

        Fixture fundManager = fixture("mid_month_spot_allowed");
        fundManager.establishBaselineAndCurrentPeriods(ordinaryDate);
        fundManager.useActor(fundManager.operatorId, "closing-admin", "管理者", "ADMIN",
                Set.of(OperatorCapability.CASH_FUND_MANAGE));
        CashClosingViews.Workspace allowed = queryService(fundManager, ordinaryClock).workspace(null);
        CashClosingViews.AccountTask safe = account(allowed, "SAFE_RESERVE");
        assertThat(safe.allowedActions()).contains(CashClosingViews.AllowedAction.START_COUNT);
        assertThat(safe.nextTask()).isEqualTo(CashClosingViews.NextTask.READY);
        // 「今日やること」は金庫を向かない（この日の主役は現物箱の日結）。
        // ⚠️ primaryAction だけ見ても足りない —— 現物箱の点検も同じ START_COUNT なので、
        // 誰に向けた指示かは target で見る
        assertThat(allowed.primaryTask().target().accountCode()).isNotEqualTo("SAFE_RESERVE");

        Fixture plainOperator = fixture("mid_month_spot_denied");
        plainOperator.establishBaselineAndCurrentPeriods(ordinaryDate);
        plainOperator.useActor(plainOperator.operatorId, "closing-operator", "担当", "OPERATOR",
                Set.of());
        assertThat(account(queryService(plainOperator, ordinaryClock).workspace(null),
                "SAFE_RESERVE").allowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.START_COUNT);

        Fixture adminWithoutCapability = fixture("mid_month_spot_no_capability");
        adminWithoutCapability.establishBaselineAndCurrentPeriods(ordinaryDate);
        adminWithoutCapability.useActor(adminWithoutCapability.operatorId,
                "closing-admin-plain", "管理者", "ADMIN", Set.of());
        assertThat(account(queryService(adminWithoutCapability, ordinaryClock).workspace(null),
                "SAFE_RESERVE").allowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.START_COUNT);
    }

    @Test
    void ordinaryDayTerminalDrawerCombinationsReportWorkspaceComplete() throws Exception {
        LocalDate ordinaryDate = LocalDate.of(2026, 8, 30);
        Clock ordinaryClock = Clock.fixed(Instant.parse("2026-08-30T03:00:00Z"), ZoneOffset.UTC);

        Fixture bothClosed = fixture("ordinary_both_closed");
        bothClosed.establishBaselineAndCurrentPeriods(ordinaryDate);
        bothClosed.closeCurrentPeriod("PURCHASE_DRAWER", ordinaryDate);
        bothClosed.closeCurrentPeriod("PETTY_CASH", ordinaryDate);
        CashClosingViews.Workspace closed = queryService(bothClosed, ordinaryClock).workspace(null);
        assertThat(closed.primaryTask().type()).isEqualTo(CashClosingViews.NextTask.CLOSED);
        assertThat(closed.primaryTask().target().kind())
                .isEqualTo(CashClosingViews.PrimaryTaskTargetKind.WORKSPACE);

        Fixture mixed = fixture("ordinary_mixed_complete");
        mixed.establishBaselineAndCurrentPeriods(ordinaryDate);
        mixed.closeCurrentPeriod("PURCHASE_DRAWER", ordinaryDate);
        mixed.jdbc.update("DELETE FROM cash_control_periods WHERE account_code='PETTY_CASH' "
                + "AND period_start=?", ordinaryDate);
        CashClosingViews.Workspace mixedWorkspace = queryService(mixed, ordinaryClock).workspace(null);
        assertThat(account(mixedWorkspace, "PURCHASE_DRAWER").nextTask())
                .isEqualTo(CashClosingViews.NextTask.CLOSED);
        assertThat(account(mixedWorkspace, "PETTY_CASH").nextTask())
                .isEqualTo(CashClosingViews.NextTask.NO_CLOSE_REQUIRED);
        assertThat(mixedWorkspace.primaryTask().type())
                .isEqualTo(CashClosingViews.NextTask.CLOSED);
    }

    @Test
    void outstandingOrderComesOnlyFromCurrentExactCashPurchaseWithoutPayoutFact() throws Exception {
        Fixture fixture = fixture("orders");
        fixture.establishBaselineAndCurrentPeriods();
        long outstandingId = fixture.insertSlip(801001, LocalDate.of(2026, 8, 31),
                "PURCHASE", "PRINTED", "CASH", 1_000);
        long customerId = fixture.jdbc.queryForObject("INSERT INTO customers(name) "
                + "VALUES ('読取テスト客') RETURNING id", Long.class);
        fixture.jdbc.update("UPDATE slips SET customer_id=?,customer_name='読取テスト客',"
                        + "plate_region='群馬',region='旧群馬',plate_class='500',plate_kana='あ',"
                        + "plate_no='12-34',version=7 WHERE id=?", customerId, outstandingId);
        fixture.insertSlip(801002, LocalDate.of(2026, 8, 31),
                "PURCHASE", "PRINTED", "TRANSFER", 2_000);
        fixture.insertSlip(801003, LocalDate.of(2026, 8, 31),
                "SALE", "PRINTED", "CASH", 3_000);
        fixture.insertSlip(801004, LocalDate.of(2026, 8, 30),
                "PURCHASE", "PRINTED", "CASH", 4_000);
        fixture.insertSlip(801005, LocalDate.of(2026, 8, 31),
                "PURCHASE", "VOID", "CASH", 5_000);

        CashClosingViews.Workspace beforePayout = queryService(fixture).workspace(null);

        assertThat(beforePayout.outstandingCashOrders()).singleElement().satisfies(order -> {
            JsonNode json = orderJson(order);
            assertThat(json.path("slipId").asLong()).isEqualTo(outstandingId);
            assertThat(json.path("slipVersion").asInt()).isEqualTo(7);
            assertThat(json.path("slipNo").asText()).isEqualTo("801001");
            assertThat(json.path("transactionDate").asText()).isEqualTo("2026-08-31");
            assertThat(json.path("customerId").asLong()).isEqualTo(customerId);
            assertThat(json.path("customerName").asText()).isEqualTo("読取テスト客");
            assertThat(json.path("fullPlate").asText()).isEqualTo("群馬 500 あ 12-34");
            assertThat(json.path("paymentMethod").asText()).isEqualTo("CASH");
            assertThat(json.path("status").asText()).isEqualTo("PRINTED");
            assertThat(json.path("amount").asLong()).isEqualTo(1_000L);
            // The workspace contract deliberately uses the same business-link name
            // as the row DTOs; clients must not need a workspace-only alias.
            assertThat(json.path("cashPayoutEventId").isNull()).isTrue();
            assertThat(json.has("payoutEventId")).isFalse();
            assertThat(json.path("allowedActions").get(0).asText())
                    .isEqualTo("HANDOVER_ORDER_CASH");
        });

        fixture.insertOrderPayout(outstandingId, 1_000);
        CashClosingViews.Workspace afterPayout = queryService(fixture).workspace(null);
        assertThat(afterPayout.outstandingCashOrders()).isEmpty();
    }

    @Test
    void outstandingOrderWorkspaceExposesZeroOneHundredAndTruncatedOneHundredOneBoundaries()
            throws Exception {
        Fixture fixture = fixture("order_bounds");
        fixture.establishBaselineAndCurrentPeriods();
        fixture.insertSlip(810000, LocalDate.of(2026, 7, 30),
                "PURCHASE", "PRINTED", "CASH", 999);

        CashClosingViews.Workspace zero = queryService(fixture).workspace(null);
        assertThat(zero.outstandingCashOrders()).isEmpty();
        assertThat(zero.outstandingCashOrderCount()).isZero();
        assertThat(zero.outstandingCashOrdersTruncated()).isFalse();

        long firstId = fixture.insertSlip(810001, LocalDate.of(2026, 8, 31),
                "PURCHASE", "PRINTED", "CASH", 1);
        CashClosingViews.Workspace one = queryService(fixture).workspace(null);
        assertThat(one.outstandingCashOrders()).extracting(
                CashClosingViews.OutstandingCashOrder::slipId).containsExactly(firstId);
        assertThat(one.outstandingCashOrderCount()).isEqualTo(1);
        assertThat(one.outstandingCashOrdersTruncated()).isFalse();

        for (int index = 2; index <= 100; index++) {
            fixture.insertSlip(810000 + index, LocalDate.of(2026, 8, 31),
                    "PURCHASE", "PRINTED", "CASH", index);
        }
        CashClosingViews.Workspace hundred = queryService(fixture).workspace(null);
        assertThat(hundred.outstandingCashOrders()).hasSize(100);
        assertThat(hundred.outstandingCashOrderCount()).isEqualTo(100);
        assertThat(hundred.outstandingCashOrdersTruncated()).isFalse();
        assertThat(hundred.primaryTask().target().slipId()).isEqualTo(firstId);

        fixture.insertSlip(810101, LocalDate.of(2026, 8, 31),
                "PURCHASE", "PRINTED", "CASH", 101);
        CashClosingViews.Workspace hundredOne = queryService(fixture).workspace(null);
        assertThat(hundredOne.outstandingCashOrders()).hasSize(100);
        assertThat(hundredOne.outstandingCashOrders()).extracting(
                CashClosingViews.OutstandingCashOrder::slipNo)
                .containsExactlyElementsOf(java.util.stream.IntStream.rangeClosed(810001, 810100)
                        .mapToObj(Integer::toString).toList());
        assertThat(hundredOne.outstandingCashOrderCount()).isEqualTo(101);
        assertThat(hundredOne.outstandingCashOrdersTruncated()).isTrue();
    }

    @Test
    void openSessionProjectsUuidAndExactBlindNextTaskByAttemptCount() throws Exception {
        Fixture fixture = fixture("active_session");
        fixture.establishBaselineAndCurrentPeriods();
        UUID sessionId = fixture.openPurchaseCountSession();

        assertActiveCount(queryService(fixture).workspace(null), sessionId, 0,
                CashClosingViews.NextTask.SUBMIT_COUNT);

        fixture.insertSessionAttempt(sessionId, 1, 900, "active-session-attempt-1");
        assertActiveCount(queryService(fixture).workspace(null), sessionId, 1,
                CashClosingViews.NextTask.RECOUNT_SECOND);

        fixture.insertSessionAttempt(sessionId, 2, 1_000, "active-session-attempt-2");
        assertActiveCount(queryService(fixture).workspace(null), sessionId, 2,
                CashClosingViews.NextTask.RECOUNT_THIRD);

        fixture.insertSessionAttempt(sessionId, 3, 1_100, "active-session-attempt-3");
        CashClosingViews.Workspace thirdAttempt = queryService(fixture).workspace(null);
        CashClosingViews.AccountTask purchase = account(thirdAttempt, "PURCHASE_DRAWER");
        assertThat(purchase.nextTask())
                .isEqualTo(CashClosingViews.NextTask.ADMIN_ADJUDICATION_REQUIRED);
        assertThat(purchase.activeCountSession()).satisfies(session -> {
            assertThat(session.sessionId()).isEqualTo(sessionId);
            assertThat(session.attemptCount()).isEqualTo(3);
            assertThat(session.nextTask())
                    .isEqualTo(CashClosingViews.NextTask.ADMIN_ADJUDICATION_REQUIRED);
            assertThat(session.allowedActions()).containsExactlyInAnyOrder(
                    CashClosingViews.AllowedAction.VIEW_COUNT_ADJUDICATION,
                    CashClosingViews.AllowedAction.ADJUDICATE_COUNT,
                    CashClosingViews.AllowedAction.CANCEL_COUNT);
        });
        assertThat(thirdAttempt.primaryTask()).satisfies(task -> {
            assertThat(task.type())
                    .isEqualTo(CashClosingViews.NextTask.ADMIN_ADJUDICATION_REQUIRED);
            assertThat(task.target().countSessionId()).isEqualTo(sessionId);
            assertThat(task.primaryAction())
                    .isEqualTo(CashClosingViews.AllowedAction.VIEW_COUNT_ADJUDICATION);
        });
        assertThat(new ObjectMapper().findAndRegisterModules().valueToTree(thirdAttempt).toString())
                .doesNotContain("expectedTotal", "actualTotal", "difference", "denominations");
    }

    @Test
    void openCountTogetherWithOutstandingPurchaseOrderFailsClosedAsBlocked() throws Exception {
        Fixture fixture = fixture("count_order_conflict");
        fixture.establishBaselineAndCurrentPeriods();
        UUID sessionId = fixture.openPurchaseCountSession();
        fixture.insertSlip(801777, LocalDate.of(2026, 8, 31),
                "PURCHASE", "PRINTED", "CASH", 777);

        CashClosingViews.Workspace workspace = queryService(fixture).workspace(null);
        CashClosingViews.AccountTask purchase = account(workspace, "PURCHASE_DRAWER");

        assertThat(workspace.accounts()).allSatisfy(account -> {
            assertThat(account.availableBalance()).isNull();
            assertThat(account.restrictedBalance()).isNull();
            assertThat(account.controlledTotal()).isNull();
        });
        assertThat(workspace.outstandingCashOrders()).singleElement().satisfies(order -> {
            assertThat(order.amount()).isNull();
            assertThat(order.allowedActions()).isEmpty();
        });
        assertThat(purchase.nextTask()).isEqualTo(CashClosingViews.NextTask.BLOCKED);
        assertThat(purchase.allowedActions()).isEmpty();
        assertThat(workspace.primaryTask()).satisfies(task -> {
            assertThat(task.type()).isEqualTo(CashClosingViews.NextTask.BLOCKED);
            assertThat(task.target().kind())
                    .isEqualTo(CashClosingViews.PrimaryTaskTargetKind.COUNT_SESSION);
            assertThat(task.target().countSessionId()).isEqualTo(sessionId);
            assertThat(task.primaryAction()).isNull();
            assertThat(task.blockingReason()).isNotBlank();
        });
    }

    @Test
    void workspaceWaitsForCountStartCommitAndThenRedactsEveryAmount() throws Exception {
        Fixture fixture = fixture("count_read_linearization");
        fixture.establishBaselineAndCurrentPeriods();
        CountDownLatch countingWritten = new CountDownLatch(1);
        CountDownLatch allowCountCommit = new CountDownLatch(1);
        CountDownLatch readerLockAttempted = new CountDownLatch(1);
        CashControlRepository readRepository = new CashControlRepository(fixture.jdbc) {
            @Override
            public List<AccountState> lockAccountStates(List<String> accountCodes) {
                readerLockAttempted.countDown();
                return super.lockAccountStates(accountCodes);
            }
        };
        CashClosingQueryService queries = new CashClosingQueryService(
                new com.scrapmetalrecycling.mapper.CashClosingRepository(fixture.jdbc),
                readRepository, fixture.actors, FIXED_CLOCK);
        var pool = Executors.newFixedThreadPool(2);
        try {
            var writer = pool.submit(() -> {
                fixture.transaction.executeWithoutResult(status -> {
                    long frozenSeq = fixture.jdbc.queryForObject(
                            "SELECT last_event_seq FROM cash_account_states "
                                    + "WHERE account_code='PETTY_CASH' FOR UPDATE",
                            Long.class);
                    long periodId = fixture.jdbc.queryForObject(
                            "SELECT id FROM cash_control_periods WHERE account_code='PETTY_CASH' "
                                    + "AND state='OPEN' FOR UPDATE",
                            Long.class);
                    long periodVersion = fixture.jdbc.queryForObject(
                            "SELECT version FROM cash_control_periods WHERE id=?",
                            Long.class, periodId);
                    fixture.jdbc.update("INSERT INTO cash_count_sessions(id,period_id,"
                                    + "frozen_event_seq,frozen_expected_total,period_version_at_open,"
                                    + "opened_by_operator_id,idempotency_key) VALUES (?,?,?,?,?,?,?)",
                            UUID.randomUUID(), periodId, frozenSeq, 1_000L, periodVersion,
                            fixture.operatorId, "count-read-linearization-session");
                    fixture.jdbc.update("UPDATE cash_control_periods SET state='COUNTING',"
                            + "version=version+1 WHERE id=?", periodId);
                    countingWritten.countDown();
                    try {
                        if (!allowCountCommit.await(10, TimeUnit.SECONDS)) {
                            throw new AssertionError("count transaction was not allowed to commit");
                        }
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        throw new AssertionError("count transaction was interrupted", interrupted);
                    }
                });
                return true;
            });
            assertThat(countingWritten.await(10, TimeUnit.SECONDS)).isTrue();

            var reader = pool.submit(() -> fixture.transaction.execute(
                    status -> queries.workspace(null)));
            assertThat(readerLockAttempted.await(10, TimeUnit.SECONDS)).isTrue();
            assertThatThrownBy(() -> reader.get(250, TimeUnit.MILLISECONDS))
                    .isInstanceOf(java.util.concurrent.TimeoutException.class);

            allowCountCommit.countDown();
            assertThat(writer.get(30, TimeUnit.SECONDS)).isTrue();
            CashClosingViews.Workspace workspace = reader.get(30, TimeUnit.SECONDS);
            assertThat(workspace.controlledTotalRedacted()).isTrue();
            assertThat(workspace.companyControlledCashTotal()).isNull();
            assertThat(workspace.accounts()).allSatisfy(account -> {
                assertThat(account.availableBalance()).isNull();
                assertThat(account.restrictedBalance()).isNull();
                assertThat(account.controlledTotal()).isNull();
            });
        } finally {
            allowCountCommit.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void countingOneLegRedactsEveryLegOfTheSameEventAcrossManagerAndLegacyOverview() throws Exception {
        Fixture fixture = fixture("whole_event_redaction");
        fixture.establishBaselineAndCurrentPeriods();
        long eventId = fixture.insertTwoAccountEvent();
        fixture.openPurchaseCountSession();

        CashClosingViews.ManagerOverview manager = queryService(fixture).managerOverview(null);
        assertThat(manager.recentEvents()).filteredOn(event -> event.eventId() == eventId)
                .hasSize(2).allSatisfy(event -> assertThat(event.signedAmount()).isNull());
        assertThatThrownBy(fixture::legacyOverview)
                .isInstanceOfSatisfying(CashControlException.class, error ->
                        assertThat(error.code()).isEqualTo("CASH_COUNT_IN_PROGRESS_REDACTED"));
    }

    @Test
    void unterminatedSessionStateDriftFailsClosedAndStillRedactsEveryTouchedLeg() throws Exception {
        Fixture fixture = fixture("blind_state_drift");
        fixture.establishBaselineAndCurrentPeriods();
        long eventId = fixture.insertTwoAccountEvent();
        UUID sessionId = fixture.openPurchaseCountSession();
        fixture.jdbc.update("UPDATE cash_control_periods SET state='OPEN' "
                + "WHERE account_code='PURCHASE_DRAWER' AND period_start=DATE '2026-08-31'");

        CashClosingViews.Workspace workspace = queryService(fixture).workspace(null);
        CashClosingViews.AccountTask purchase = account(workspace, "PURCHASE_DRAWER");
        assertThat(purchase.nextTask()).isEqualTo(CashClosingViews.NextTask.BLOCKED);
        assertThat(purchase.availableBalance()).isNull();
        assertThat(purchase.controlledTotal()).isNull();
        assertThat(workspace.companyControlledCashTotal()).isNull();
        assertThat(workspace.primaryTask().target().countSessionId()).isEqualTo(sessionId);

        CashClosingViews.ManagerOverview manager = queryService(fixture).managerOverview(null);
        assertThat(manager.recentEvents()).filteredOn(event -> event.eventId() == eventId)
                .hasSize(2).allSatisfy(event -> assertThat(event.signedAmount()).isNull());
    }

    /**
     * Break caught: filtering current periods by the new server business date used to drop an
     * unfinished prior-day COUNTING period at midnight, exposing its exact balance and reporting
     * READY even though the blind count still had no terminal action.
     */
    @Test
    void priorDayUnterminatedCountRemainsCurrentBlockedAndRedactedAfterMidnight()
            throws Exception {
        Fixture fixture = fixture("overnight_blind_count");
        fixture.establishBaselineAndCurrentPeriods();
        UUID sessionId = fixture.openPurchaseCountSession();
        Clock nextBusinessDay = Clock.fixed(
                Instant.parse("2026-09-01T03:00:00Z"), ZoneOffset.UTC);

        CashClosingViews.Workspace workspace = queryService(fixture, nextBusinessDay).workspace(null);
        CashClosingViews.AccountTask purchase = account(workspace, "PURCHASE_DRAWER");

        assertThat(workspace.serverBusinessDate()).isEqualTo(LocalDate.of(2026, 9, 1));
        assertThat(purchase.currentPeriod()).isNotNull().satisfies(period -> {
            assertThat(period.periodStart()).isEqualTo(LocalDate.of(2026, 8, 31));
            assertThat(period.state()).isEqualTo("COUNTING");
        });
        assertThat(purchase.nextTask()).isNotEqualTo(CashClosingViews.NextTask.READY);
        assertThat(purchase.activeCountSession()).satisfies(session ->
                assertThat(session.sessionId()).isEqualTo(sessionId));
        assertThat(purchase.availableBalance()).isNull();
        assertThat(purchase.controlledTotal()).isNull();
        assertThat(workspace.companyControlledCashTotal()).isNull();
        assertThat(workspace.controlledTotalRedacted()).isTrue();
    }

    @Test
    void currentExactCashOrderOwnsPurchaseNextTaskAndScopedHandoverAction() throws Exception {
        Fixture fixture = fixture("order_priority");
        fixture.establishBaselineAndCurrentPeriods();
        long slipId = fixture.insertSlip(801099, LocalDate.of(2026, 8, 31),
                "PURCHASE", "PRINTED", "CASH", 2_500);

        CashClosingViews.Workspace outstanding = queryService(fixture).workspace(null);
        assertThat(outstanding.globalAllowedActions())
                .contains(CashClosingViews.AllowedAction.RECORD_PETTY_EXPENSE)
                .doesNotContain(CashClosingViews.AllowedAction.RECORD_EXTERNAL_CASH_IN,
                        CashClosingViews.AllowedAction.RECORD_PAYABLE_CASH,
                        CashClosingViews.AllowedAction.TRANSFER_FROM_SAFE);
        CashClosingViews.AccountTask purchase = account(outstanding, "PURCHASE_DRAWER");
        assertThat(purchase.nextTask())
                .isEqualTo(CashClosingViews.NextTask.CASH_HANDOVER_OUTSTANDING);
        assertThat(purchase.allowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.START_COUNT);
        assertThat(outstanding.outstandingCashOrders()).singleElement().satisfies(order -> {
            assertThat(order.slipId()).isEqualTo(slipId);
            assertThat(order.allowedActions())
                    .containsExactly(CashClosingViews.AllowedAction.HANDOVER_ORDER_CASH);
        });
        assertThat(outstanding.primaryTask()).satisfies(task -> {
            assertThat(task.type())
                    .isEqualTo(CashClosingViews.NextTask.CASH_HANDOVER_OUTSTANDING);
            assertThat(task.target().kind())
                    .isEqualTo(CashClosingViews.PrimaryTaskTargetKind.CASH_ORDER);
            assertThat(task.target().slipId()).isEqualTo(slipId);
            assertThat(task.primaryAction())
                    .isEqualTo(CashClosingViews.AllowedAction.HANDOVER_ORDER_CASH);
        });

        long unrelatedId = fixture.insertOperator("order-unrelated", "OPERATOR");
        fixture.useActor(unrelatedId, "order-unrelated", "別担当", "OPERATOR");
        CashClosingViews.Workspace unrelated = queryService(fixture).workspace(null);
        assertThat(unrelated.primaryTask().type())
                .isEqualTo(CashClosingViews.NextTask.CASH_HANDOVER_OUTSTANDING);
        assertThat(unrelated.primaryTask().primaryAction()).isNull();
        assertThat(unrelated.primaryTask().blockingReason()).isNotBlank();

        fixture.useActor(fixture.operatorId, "closing-admin", "管理者", "ADMIN");
        fixture.insertOrderPayout(slipId, 2_500);
        CashClosingViews.Workspace handedOver = queryService(fixture).workspace(null);
        assertThat(handedOver.outstandingCashOrders()).isEmpty();
        assertThat(account(handedOver, "PURCHASE_DRAWER").nextTask())
                .isEqualTo(CashClosingViews.NextTask.START_COUNT);
    }

    @Test
    void workspaceReloadActionsAreScopedToCurrentDatabaseAdminAndDrawerCustody() throws Exception {
        Fixture fixture = fixture("reload_actions");
        fixture.establishBaselineAndCurrentPeriods();
        fixture.jdbc.update("UPDATE cash_control_periods SET state='VARIANCE_PENDING' "
                + "WHERE account_code='PURCHASE_DRAWER' AND period_start=DATE '2026-08-31'");
        fixture.completeCurrentSafeCount();

        CashClosingViews.Workspace admin = queryService(fixture).workspace(null);
        assertThat(admin.canManageFunds()).isFalse();
        assertThat(account(admin, "PURCHASE_DRAWER").allowedActions())
                .contains(CashClosingViews.AllowedAction.SETTLE_VARIANCE);
        CashClosingViews.AccountTask adminSafe = account(admin, "SAFE_RESERVE");
        assertThat(adminSafe.nextTask())
                .isEqualTo(CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED);
        assertThat(adminSafe.activeCountSession()).isNotNull();
        assertThat(adminSafe.allowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.APPROVE_SAFE_CLOSE);

        long operatorId = fixture.insertOperator("reload-operator", "OPERATOR");
        fixture.useActor(operatorId, "reload-operator", "一般担当", "OPERATOR");
        CashClosingViews.Workspace ordinary = queryService(fixture).workspace(null);
        assertThat(account(ordinary, "PURCHASE_DRAWER").allowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.SETTLE_VARIANCE);
        assertThat(account(ordinary, "SAFE_RESERVE").allowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.APPROVE_SAFE_CLOSE);

        fixture.useActor(fixture.operatorId, "closing-admin", "管理者", "ADMIN");
        fixture.jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=NULL "
                + "WHERE account_code='PURCHASE_DRAWER'");
        CashClosingViews.Workspace noCustodian = queryService(fixture).workspace(null);
        assertThat(account(noCustodian, "PURCHASE_DRAWER").allowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.SETTLE_VARIANCE);
    }

    @Test
    void pendingCustodyAllowedActionsMatchTheWritablePeriodPostAuthorizationMatrix()
            throws Exception {
        Fixture fixture = fixture("custody_actions_writable");
        fixture.establishBaselineAndCurrentPeriods();
        long outgoingId = fixture.insertOperator("custody-outgoing", "OPERATOR");
        long incomingId = fixture.insertOperator("custody-incoming", "OPERATOR");
        long unrelatedId = fixture.insertOperator("custody-unrelated", "OPERATOR");
        fixture.insertPendingCustody("PURCHASE_DRAWER", outgoingId, incomingId);
        fixture.insertSlip(801555, LocalDate.of(2026, 8, 31),
                "PURCHASE", "PRINTED", "CASH", 555);

        fixture.useActor(incomingId, "custody-incoming", "引継先", "OPERATOR");
        CashClosingViews.Workspace incoming = queryService(fixture).workspace(null);
        assertThat(account(incoming, "PURCHASE_DRAWER")
                .allowedActions()).containsExactly(
                        CashClosingViews.AllowedAction.CONFIRM_CUSTODY);
        assertThat(incoming.primaryTask()).satisfies(task -> {
            assertThat(task.type()).isEqualTo(CashClosingViews.NextTask.CUSTODY_PENDING);
            assertThat(task.target().kind())
                    .isEqualTo(CashClosingViews.PrimaryTaskTargetKind.CUSTODY_HANDOVER);
            assertThat(task.primaryAction())
                    .isEqualTo(CashClosingViews.AllowedAction.CONFIRM_CUSTODY);
        });

        fixture.useActor(outgoingId, "custody-outgoing", "引継元", "OPERATOR");
        assertThat(account(queryService(fixture).workspace(null), "PURCHASE_DRAWER")
                .allowedActions()).containsExactly(
                        CashClosingViews.AllowedAction.CANCEL_CUSTODY);

        fixture.useActor(unrelatedId, "custody-unrelated", "無関係担当", "OPERATOR");
        assertThat(account(queryService(fixture).workspace(null), "PURCHASE_DRAWER")
                .allowedActions()).isEmpty();

        fixture.useActor(fixture.operatorId, "closing-admin", "管理者", "ADMIN");
        assertThat(account(queryService(fixture).workspace(null), "PURCHASE_DRAWER")
                .allowedActions()).containsExactly(
                        CashClosingViews.AllowedAction.EMERGENCY_CUSTODY_TAKEOVER);
    }

    @Test
    void lockedCustodyPeriodKeepsOnlyTheOutgoingCancellationProjected() throws Exception {
        Fixture fixture = fixture("custody_actions_locked");
        fixture.establishBaselineAndCurrentPeriods();
        long outgoingId = fixture.insertOperator("locked-outgoing", "OPERATOR");
        long incomingId = fixture.insertOperator("locked-incoming", "OPERATOR");
        fixture.insertPendingCustody("PURCHASE_DRAWER", outgoingId, incomingId);
        fixture.openPurchaseCountSession();

        fixture.useActor(incomingId, "locked-incoming", "引継先", "OPERATOR");
        assertThat(account(queryService(fixture).workspace(null), "PURCHASE_DRAWER")
                .allowedActions()).doesNotContain(
                        CashClosingViews.AllowedAction.CONFIRM_CUSTODY);

        fixture.useActor(outgoingId, "locked-outgoing", "引継元", "OPERATOR");
        assertThat(account(queryService(fixture).workspace(null), "PURCHASE_DRAWER")
                .allowedActions()).containsExactly(
                        CashClosingViews.AllowedAction.CANCEL_CUSTODY);

        fixture.useActor(fixture.operatorId, "closing-admin", "管理者", "ADMIN");
        assertThat(account(queryService(fixture).workspace(null), "PURCHASE_DRAWER")
                .allowedActions()).doesNotContain(
                        CashClosingViews.AllowedAction.EMERGENCY_CUSTODY_TAKEOVER);
    }

    @Test
    void currentSafeTerminalCountSurvivesMoreThanOneHundredHistoricalTerminalPeriods()
            throws Exception {
        Fixture fixture = fixture("safe_terminal_history");
        fixture.establishBaselineHistoricalSafePeriodsAndCurrent(101);
        fixture.completeCurrentSafeCount();

        CashClosingViews.AccountTask safe = account(queryService(fixture).workspace(null),
                "SAFE_RESERVE");

        assertThat(safe.nextTask())
                .isEqualTo(CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED);
        assertThat(safe.activeCountSession()).isNotNull();
        assertThat(safe.allowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.APPROVE_SAFE_CLOSE);
    }

    @Test
    void terminalVarianceAndSafeApprovalPrimaryTargetsRetainTheirRawCountSessionIds()
            throws Exception {
        Fixture varianceFixture = fixture("variance_primary_session");
        varianceFixture.establishBaselineAndCurrentPeriods();
        UUID varianceSession = varianceFixture.completePurchaseCountForVariance();
        CashClosingViews.Workspace varianceWorkspace = queryService(varianceFixture).workspace(null);
        assertThat(account(varianceWorkspace, "PURCHASE_DRAWER").activeCountSession()).isNull();
        assertThat(varianceWorkspace.primaryTask()).satisfies(task -> {
            assertThat(task.type())
                    .isEqualTo(CashClosingViews.NextTask.VARIANCE_SETTLEMENT_REQUIRED);
            assertThat(task.target().kind())
                    .isEqualTo(CashClosingViews.PrimaryTaskTargetKind.COUNT_SESSION);
            assertThat(task.target().countSessionId()).isEqualTo(varianceSession);
            assertThat(task.primaryAction())
                    .isEqualTo(CashClosingViews.AllowedAction.SETTLE_VARIANCE);
        });

        Fixture safeFixture = fixture("safe_primary_session");
        safeFixture.establishBaselineAndCurrentPeriods();
        safeFixture.closeCurrentPeriod("PURCHASE_DRAWER");
        safeFixture.closeCurrentPeriod("PETTY_CASH");
        UUID safeSession = safeFixture.completeCurrentSafeCount();
        CashClosingViews.Workspace safeWorkspace = queryService(safeFixture).workspace(null);
        assertThat(account(safeWorkspace, "SAFE_RESERVE").activeCountSession()).isNotNull();
        assertThat(safeWorkspace.primaryTask()).satisfies(task -> {
            assertThat(task.type())
                    .isEqualTo(CashClosingViews.NextTask.SAFE_ADMIN_APPROVAL_REQUIRED);
            assertThat(task.target().kind())
                    .isEqualTo(CashClosingViews.PrimaryTaskTargetKind.COUNT_SESSION);
            assertThat(task.target().countSessionId()).isEqualTo(safeSession);
        });
    }

    @Test
    void reopenActionIsAccountScopedAdminOnlyAndDisappearsAfterReopen() throws Exception {
        Fixture fixture = fixture("reopen_actions");
        fixture.establishBaselineAndCurrentPeriods();
        long purchaseClose = fixture.closeCurrentPeriod("PURCHASE_DRAWER");
        long safeClose = fixture.closeCurrentPeriod("SAFE_RESERVE");

        CashClosingViews.Workspace admin = queryService(fixture).workspace(null);
        assertThat(admin.globalAllowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.REOPEN_CLOSE);
        assertThat(account(admin, "PURCHASE_DRAWER").allowedActions())
                .contains(CashClosingViews.AllowedAction.REOPEN_CLOSE);
        assertThat(account(admin, "SAFE_RESERVE").allowedActions())
                .contains(CashClosingViews.AllowedAction.REOPEN_CLOSE);

        long ordinaryId = fixture.insertOperator("reopen-ordinary", "OPERATOR");
        fixture.useActor(ordinaryId, "reopen-ordinary", "一般担当", "OPERATOR");
        CashClosingViews.Workspace ordinary = queryService(fixture).workspace(null);
        assertThat(account(ordinary, "PURCHASE_DRAWER").allowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.REOPEN_CLOSE);
        assertThat(account(ordinary, "SAFE_RESERVE").allowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.REOPEN_CLOSE);

        fixture.jdbc.update("UPDATE cash_control_periods SET state='REOPENED',version=version+1 "
                + "WHERE active_close_version_id IN (?,?)", purchaseClose, safeClose);
        fixture.jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", ordinaryId);
        fixture.useActor(fixture.operatorId, "closing-admin", "管理者", "ADMIN");
        CashClosingViews.Workspace reopenedNonCustodian = queryService(fixture).workspace(null);
        assertThat(account(reopenedNonCustodian, "PURCHASE_DRAWER").allowedActions())
                .doesNotContain(CashClosingViews.AllowedAction.START_COUNT)
                .doesNotContain(CashClosingViews.AllowedAction.REOPEN_CLOSE);
        assertThat(account(reopenedNonCustodian, "SAFE_RESERVE").allowedActions())
                .contains(CashClosingViews.AllowedAction.START_COUNT)
                .doesNotContain(CashClosingViews.AllowedAction.REOPEN_CLOSE);

        fixture.jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", fixture.operatorId);
        CashClosingViews.Workspace reopenedCustodian = queryService(fixture).workspace(null);
        assertThat(account(reopenedCustodian, "PURCHASE_DRAWER").allowedActions())
                .contains(CashClosingViews.AllowedAction.START_COUNT)
                .doesNotContain(CashClosingViews.AllowedAction.REOPEN_CLOSE);
    }

    @Test
    void reopenActionIsHiddenAfterLaterAccountEvent() throws Exception {
        Fixture fixture = fixture("reopen_action_later_event");
        fixture.establishBaselineAndCurrentPeriods();
        fixture.closeCurrentPeriod("PURCHASE_DRAWER");
        assertThat(account(queryService(fixture).workspace(null), "PURCHASE_DRAWER")
                .allowedActions()).contains(CashClosingViews.AllowedAction.REOPEN_CLOSE);

        fixture.insertLaterPosting("PURCHASE_DRAWER");

        assertThat(account(queryService(fixture).workspace(null), "PURCHASE_DRAWER")
                .allowedActions()).doesNotContain(CashClosingViews.AllowedAction.REOPEN_CLOSE);
    }

    @Test
    void reopenActionIsHiddenWhenClosedPeriodHasUnterminatedSession() throws Exception {
        Fixture fixture = fixture("reopen_action_open_session");
        fixture.establishBaselineAndCurrentPeriods();
        long closeId = fixture.closeCurrentPeriod("PURCHASE_DRAWER");
        assertThat(account(queryService(fixture).workspace(null), "PURCHASE_DRAWER")
                .allowedActions()).contains(CashClosingViews.AllowedAction.REOPEN_CLOSE);

        fixture.insertUnterminatedSession(closeId);

        assertThat(account(queryService(fixture).workspace(null), "PURCHASE_DRAWER")
                .allowedActions()).doesNotContain(CashClosingViews.AllowedAction.REOPEN_CLOSE);
    }

    @Test
    void reopenActionIsHiddenAfterSafeOpenVarianceWasResolved() throws Exception {
        Fixture fixture = fixture("reopen_action_resolved_safe");
        fixture.establishBaselineAndCurrentPeriods();
        long closeId = fixture.closeCurrentSafeWithOpenVariance();
        assertThat(account(queryService(fixture).workspace(null), "SAFE_RESERVE")
                .allowedActions()).contains(CashClosingViews.AllowedAction.REOPEN_CLOSE);

        fixture.resolveSafeVariance(closeId);

        assertThat(account(queryService(fixture).workspace(null), "SAFE_RESERVE")
                .allowedActions()).doesNotContain(CashClosingViews.AllowedAction.REOPEN_CLOSE);
    }

    private void assertActiveCount(CashClosingViews.Workspace workspace, UUID sessionId,
                                   int attempts, CashClosingViews.NextTask nextTask) {
        CashClosingViews.AccountTask purchase = account(workspace, "PURCHASE_DRAWER");
        assertThat(purchase.nextTask()).isEqualTo(nextTask);
        assertThat(purchase.activeCountSession()).satisfies(session -> {
            assertThat(session.sessionId()).isEqualTo(sessionId);
            assertThat(session.attemptCount()).isEqualTo(attempts);
            assertThat(session.nextTask()).isEqualTo(nextTask);
            assertThat(session.allowedActions()).contains(
                    CashClosingViews.AllowedAction.SUBMIT_COUNT,
                    CashClosingViews.AllowedAction.CANCEL_COUNT);
        });
        assertThat(workspace.primaryTask()).satisfies(task -> {
            assertThat(task.type()).isEqualTo(nextTask);
            assertThat(task.target().kind())
                    .isEqualTo(CashClosingViews.PrimaryTaskTargetKind.COUNT_SESSION);
            assertThat(task.target().countSessionId()).isEqualTo(sessionId);
        });
    }

    private void assertPrimaryAccount(CashClosingViews.Workspace workspace,
                                      CashClosingViews.NextTask type, String accountCode) {
        assertThat(workspace.primaryTask()).satisfies(task -> {
            assertThat(task.type()).isEqualTo(type);
            assertThat(task.target().kind())
                    .isEqualTo(CashClosingViews.PrimaryTaskTargetKind.ACCOUNT);
            assertThat(task.target().accountCode()).isEqualTo(accountCode);
        });
    }

    private CashClosingViews.AccountTask account(CashClosingViews.Workspace workspace,
                                                  String accountCode) {
        return workspace.accounts().stream()
                .filter(account -> account.accountCode().equals(accountCode))
                .findFirst().orElseThrow();
    }

    private JsonNode orderJson(CashClosingViews.OutstandingCashOrder order) {
        return new ObjectMapper().findAndRegisterModules()
                .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .valueToTree(order);
    }

    private CashClosingQueryService queryService(Fixture fixture) throws Exception {
        return queryService(fixture, FIXED_CLOCK);
    }

    private CashClosingQueryService queryService(Fixture fixture, Clock clock) throws Exception {
        Constructor<?> constructor = Arrays.stream(CashClosingQueryService.class.getDeclaredConstructors())
                .max(java.util.Comparator.comparingInt(Constructor::getParameterCount)).orElseThrow();
        constructor.setAccessible(true);
        Object[] arguments = Arrays.stream(constructor.getParameterTypes()).map(type -> {
            if (type.equals(CashControlRepository.class)) return new CashControlRepository(fixture.jdbc);
            if (type.equals(CurrentActorService.class)) return fixture.actors;
            if (type.equals(Clock.class)) return clock;
            if (type.getName().equals("com.scrapmetalrecycling.mapper.CashClosingRepository")) {
                try {
                    return type.getConstructor(JdbcTemplate.class).newInstance(fixture.jdbc);
                } catch (ReflectiveOperationException error) {
                    throw new AssertionError(error);
                }
            }
            throw new AssertionError("unknown query dependency " + type);
        }).toArray();
        return (CashClosingQueryService) constructor.newInstance(arguments);
    }

    private Fixture fixture(String prefix) throws Exception {
        String database = prefix + "_" + DATABASE_SEQUENCE.incrementAndGet();
        SimpleDriverDataSource admin = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        new JdbcTemplate(admin).execute("CREATE DATABASE " + database);
        String url = POSTGRES.getJdbcUrl().replace("/cash_closing_reads", "/" + database);
        DataSource dataSource = new SimpleDriverDataSource(new org.postgresql.Driver(), url,
                POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(dataSource).locations("classpath:db/migration").load().migrate();
        return new Fixture(dataSource);
    }

    private static final class Fixture {
        private final JdbcTemplate jdbc;
        private final CurrentActorService actors;
        private final long operatorId;
        private final TransactionTemplate transaction;
        private final AtomicReference<CurrentActor> currentActor = new AtomicReference<>();

        private Fixture(DataSource dataSource) {
            jdbc = new JdbcTemplate(dataSource);
            transaction = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
            operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) "
                    + "VALUES ('管理者','closing-admin','ADMIN',TRUE) RETURNING id", Long.class);
            useActor(operatorId, "closing-admin", "管理者", "ADMIN");
            actors = new CurrentActorService(null, null) {
                @Override public Optional<CurrentActor> resolve(HttpServletRequest request) {
                    return Optional.ofNullable(currentActor.get());
                }
            };
        }

        private long insertOperator(String login, String role) {
            return jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) "
                    + "VALUES ('一般担当',?,?,TRUE) RETURNING id", Long.class, login, role);
        }

        private void useActor(long id, String login, String name, String role) {
            useActor(id, login, name, role, Set.of());
        }

        private void useActor(long id, String login, String name, String role,
                              Set<String> capabilities) {
            currentActor.set(new CurrentActor(id, login, name, role, capabilities));
        }

        private long insertSlip(int slipNo, LocalDate date, String type, String status,
                                String paymentMethod, long amount) {
            return jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,"
                            + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,"
                            + "payment_method,version) VALUES (?,?::date + time '11:00','読取テスト客',"
                            + "'管理者',1,?,0,?,?,?,0) RETURNING id",
                    Long.class, slipNo, date, amount, type, status, paymentMethod);
        }

        private void insertOrderPayout(long slipId, long amount) {
            transaction.executeWithoutResult(status -> {
                long eventId = jdbc.queryForObject("INSERT INTO cash_events(event_type,business_date,amount,"
                            + "source_type,source_id,source_version,idempotency_key,actor_operator_id,reason) "
                            + "VALUES ('CASH_ORDER_PAID_OUT',DATE '2026-08-31',?,'CASH_ORDER',?,1,?,?,"
                            + "'physical handover') RETURNING id",
                        Long.class, amount, Long.toString(slipId), "order-payout-" + slipId, operatorId);
                jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                            + "affects_operating_expected) VALUES (?,'PURCHASE_DRAWER',?,TRUE)",
                        eventId, -amount);
            });
        }

        private void establishBaselineAndCurrentPeriods() {
            establishBaselineAndCurrentPeriods(LocalDate.of(2026, 8, 31));
        }

        private void establishBaselineAndCurrentPeriods(LocalDate businessDate) {
            long safeClose = createBaseline("SAFE_RESERVE", LocalDate.of(2026, 7, 1),
                    LocalDate.of(2026, 7, 31), "MONTHLY", "read-safe-baseline");
            long purchaseClose = createBaseline("PURCHASE_DRAWER", LocalDate.of(2026, 7, 31),
                    LocalDate.of(2026, 7, 31), "DAILY", "read-purchase-baseline");
            long pettyClose = createBaseline("PETTY_CASH", LocalDate.of(2026, 7, 31),
                    LocalDate.of(2026, 7, 31), "DAILY", "read-petty-baseline");
            jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,"
                            + "cadence,state,opened_from_close_version_id) VALUES "
                            + "('SAFE_RESERVE',?::date,?::date,'MONTHLY','OPEN',?),"
                            + "('PURCHASE_DRAWER',?::date,?::date,'DAILY','OPEN',?),"
                            + "('PETTY_CASH',?::date,?::date,'DAILY','OPEN',?)",
                    businessDate.withDayOfMonth(1), businessDate.withDayOfMonth(businessDate.lengthOfMonth()),
                    safeClose, businessDate, businessDate, purchaseClose,
                    businessDate, businessDate, pettyClose);
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code IN ('PURCHASE_DRAWER','PETTY_CASH')", operatorId);
        }

        private void establishBaselinesOnly() {
            createBaseline("SAFE_RESERVE", LocalDate.of(2026, 7, 1),
                    LocalDate.of(2026, 7, 31), "MONTHLY", "only-safe-baseline");
            createBaseline("PURCHASE_DRAWER", LocalDate.of(2026, 7, 31),
                    LocalDate.of(2026, 7, 31), "DAILY", "only-purchase-baseline");
            createBaseline("PETTY_CASH", LocalDate.of(2026, 7, 31),
                    LocalDate.of(2026, 7, 31), "DAILY", "only-petty-baseline");
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code IN ('PURCHASE_DRAWER','PETTY_CASH')", operatorId);
        }

        private UUID insertPendingCustody(String accountCode, long outgoingId, long incomingId) {
            UUID handoverId = UUID.randomUUID();
            transaction.executeWithoutResult(status -> {
                jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                        + "WHERE account_code=?", outgoingId, accountCode);
                jdbc.update("INSERT INTO cash_custody_handovers(id,account_code,outgoing_operator_id,"
                                + "proposed_incoming_operator_id,reason,idempotency_key) "
                                + "VALUES (?::uuid,?,?,?,'read projection test',?)",
                        handoverId.toString(), accountCode, outgoingId, incomingId,
                        "read-pending-custody-" + handoverId);
                jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=?::uuid "
                        + "WHERE account_code=?", handoverId.toString(), accountCode);
            });
            return handoverId;
        }

        private void establishBaselineHistoricalSafePeriodsAndCurrent(int historyCount) {
            LocalDate firstMonthEnd = LocalDate.of(2010, 1, 31);
            long safeClose = createBaseline("SAFE_RESERVE", firstMonthEnd.withDayOfMonth(1),
                    firstMonthEnd, "MONTHLY", "history-safe-baseline");
            long purchaseClose = createBaseline("PURCHASE_DRAWER", firstMonthEnd,
                    firstMonthEnd, "DAILY", "history-purchase-baseline");
            long pettyClose = createBaseline("PETTY_CASH", firstMonthEnd,
                    firstMonthEnd, "DAILY", "history-petty-baseline");
            for (int index = 0; index < historyCount; index++) {
                java.time.YearMonth month = java.time.YearMonth.of(2010, 2).plusMonths(index);
                createBaseline("SAFE_RESERVE", month.atDay(1), month.atEndOfMonth(), "MONTHLY",
                        "history-safe-" + index);
            }
            jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,"
                            + "cadence,state,opened_from_close_version_id) VALUES "
                            + "('SAFE_RESERVE',DATE '2026-08-01',DATE '2026-08-31','MONTHLY','OPEN',?),"
                            + "('PURCHASE_DRAWER',DATE '2026-08-31',DATE '2026-08-31','DAILY','OPEN',?),"
                            + "('PETTY_CASH',DATE '2026-08-31',DATE '2026-08-31','DAILY','OPEN',?)",
                    safeClose, purchaseClose, pettyClose);
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code IN ('PURCHASE_DRAWER','PETTY_CASH')", operatorId);
        }

        private UUID completeCurrentSafeCount() {
            return transaction.execute(status -> {
                long periodId = jdbc.queryForObject("SELECT id FROM cash_control_periods "
                        + "WHERE account_code='SAFE_RESERVE' AND period_start=DATE '2026-08-01'",
                        Long.class);
                UUID sessionId = UUID.randomUUID();
                jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                                + "frozen_expected_total,period_version_at_open,opened_by_operator_id,"
                                + "idempotency_key) VALUES (?,?,0,1000,0,?,?)",
                        sessionId, periodId, operatorId, "current-safe-session-" + sessionId);
                long selected = insertAttempt(sessionId, 1, 1_000,
                        "current-safe-attempt-" + sessionId);
                jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,"
                                + "selected_attempt_id,actor_operator_id,reason,idempotency_key) "
                                + "VALUES (?,'COMPLETED',?,?,'safe result selected',?)",
                        sessionId, selected, operatorId, "current-safe-complete-" + sessionId);
                jdbc.update("UPDATE cash_control_periods SET state='COUNTING',version=1 WHERE id=?",
                        periodId);
                return sessionId;
            });
        }

        private UUID completePurchaseCountForVariance() {
            UUID sessionId = openPurchaseCountSession();
            transaction.executeWithoutResult(status -> {
                long selected = insertAttempt(sessionId, 1, 900,
                        "variance-primary-attempt-" + sessionId);
                insertAttempt(sessionId, 2, 900,
                        "variance-primary-repeat-" + sessionId);
                jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,"
                                + "selected_attempt_id,actor_operator_id,reason,idempotency_key) "
                                + "VALUES (?,'COMPLETED',?,?,'variance selected',?)",
                        sessionId, selected, operatorId, "variance-primary-complete-" + sessionId);
                jdbc.update("UPDATE cash_control_periods SET state='VARIANCE_PENDING' "
                        + "WHERE account_code='PURCHASE_DRAWER' "
                        + "AND period_start=DATE '2026-08-31'");
            });
            return sessionId;
        }

        private long closeCurrentPeriod(String accountCode) {
            return closeCurrentPeriod(accountCode, LocalDate.of(2026, 8, 31));
        }

        private long closeCurrentPeriod(String accountCode, LocalDate businessDate) {
            return transaction.execute(status -> {
                long periodId = jdbc.queryForObject("SELECT id FROM cash_control_periods "
                        + "WHERE account_code=? AND period_end=?", Long.class,
                        accountCode, accountCode.equals("SAFE_RESERVE")
                                ? businessDate.withDayOfMonth(businessDate.lengthOfMonth()) : businessDate);
                UUID sessionId = UUID.randomUUID();
                Long frozenCustody = accountCode.equals("SAFE_RESERVE") ? 0L : null;
                jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                                + "frozen_expected_total,frozen_custody_seq,period_version_at_open,"
                                + "opened_by_operator_id,idempotency_key) VALUES (?,?,0,1000,?,0,?,?)",
                        sessionId, periodId, frozenCustody, operatorId,
                        "read-reopen-session-" + accountCode);
                long selected = insertAttempt(sessionId, 1, 1_000,
                        "read-reopen-attempt-" + accountCode);
                jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,"
                                + "selected_attempt_id,actor_operator_id,reason,idempotency_key) "
                                + "VALUES (?,'COMPLETED',?,?,'matching close',?)",
                        sessionId, selected, operatorId, "read-reopen-terminal-" + accountCode);
                long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')",
                        Long.class);
                if (accountCode.equals("SAFE_RESERVE")) {
                    jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                                    + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                                    + "frozen_custody_seq,frozen_expected_total,initial_actual_total,"
                                    + "original_variance,settlement_total,final_actual_total,final_difference,"
                                    + "next_opening_total,loose_cash_total,sealed_verified_total,"
                                    + "counted_by_operator_id,closed_by_operator_id,approved_by_operator_id,"
                                    + "idempotency_key) VALUES (?,?,1,?,?,'CLOSED_OK',1000,0,0,0,1000,1000,"
                                    + "0,0,1000,0,1000,1000,0,?,?,?,?)",
                            closeId, periodId, sessionId, selected, operatorId, operatorId,
                            operatorId, "read-reopen-close-" + accountCode);
                } else {
                    jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                                    + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                                    + "frozen_expected_total,initial_actual_total,original_variance,settlement_total,"
                                    + "final_actual_total,final_difference,next_opening_total,counted_by_operator_id,"
                                    + "closed_by_operator_id,idempotency_key) VALUES (?,?,1,?,?,'CLOSED_OK',"
                                    + "1000,0,0,1000,1000,0,0,1000,0,1000,?,?,?)",
                            closeId, periodId, sessionId, selected, operatorId, operatorId,
                            "read-reopen-close-" + accountCode);
                }
                jdbc.update("UPDATE cash_control_periods SET state='CLOSED_OK',version=1,"
                        + "active_close_version_id=? WHERE id=?", closeId, periodId);
                return closeId;
            });
        }

        private void insertBaselineRequired(String accountCode) {
            boolean safe = accountCode.equals("SAFE_RESERVE");
            jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                            + "VALUES (?,?::date,DATE '2026-07-31',?,'BASELINE_REQUIRED')",
                    accountCode, safe ? "2026-07-01" : "2026-07-31",
                    safe ? "MONTHLY" : "DAILY");
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                            + "WHERE account_code=?", operatorId, accountCode);
        }

        private UUID openPurchaseCountSession() {
            UUID sessionId = UUID.randomUUID();
            transaction.executeWithoutResult(status -> {
                long periodId = jdbc.queryForObject("SELECT id FROM cash_control_periods "
                                + "WHERE account_code='PURCHASE_DRAWER' AND period_start=DATE '2026-08-31'",
                        Long.class);
                jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                                + "frozen_expected_total,period_version_at_open,opened_by_operator_id,"
                                + "idempotency_key) VALUES (?, ?,0,1000,0,?,?)",
                        sessionId, periodId, operatorId, "read-active-session");
                jdbc.update("UPDATE cash_control_periods SET state='COUNTING',version=1 WHERE id=?",
                        periodId);
            });
            return sessionId;
        }

        private long insertTwoAccountEvent() {
            return transaction.execute(status -> {
                UUID transferId = UUID.randomUUID();
                jdbc.update("INSERT INTO cash_transfers(id,from_account,to_account,amount,business_date,"
                                + "actor_operator_id,idempotency_key) VALUES (?,'SAFE_RESERVE',"
                                + "'PURCHASE_DRAWER',100,DATE '2026-08-31',?,?)",
                        transferId, operatorId, "multi-leg-transfer");
                long eventId = jdbc.queryForObject("INSERT INTO cash_events(event_type,business_date,amount,"
                                + "source_type,source_id,source_version,transfer_id,idempotency_key,actor_operator_id,reason) "
                                + "VALUES ('INTERNAL_TRANSFER',DATE '2026-08-31',100,'CASH_TRANSFER',?,1,?,?,?,"
                                + "'whole event redaction') RETURNING id",
                        Long.class, transferId.toString(), transferId, "multi-leg-event", operatorId);
                jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                                + "affects_operating_expected) VALUES (?,'PURCHASE_DRAWER',100,TRUE),"
                                + "(?,'SAFE_RESERVE',-100,TRUE)", eventId, eventId);
                for (int denomination : new int[]{10_000, 5_000, 1_000, 500, 100, 50, 10, 5, 1}) {
                    jdbc.update("INSERT INTO cash_event_denomination_lines(event_id,denomination_value,quantity) "
                                    + "VALUES (?,?,?)", eventId, denomination,
                            denomination == 100 ? 1 : 0);
                }
                return eventId;
            });
        }

        private CashControlViews.Overview legacyOverview() {
            return new CashControlService(
                    new CashControlRepository(jdbc), actors, null, FIXED_CLOCK).overview(null);
        }

        private long insertSessionAttempt(UUID sessionId, int attemptNo, long total, String key) {
            return transaction.execute(status -> insertAttempt(sessionId, attemptNo, total, key));
        }

        private void insertLaterPosting(String accountCode) {
            transaction.executeWithoutResult(status -> {
                long eventId = jdbc.queryForObject("INSERT INTO cash_events(event_type,business_date,"
                                + "amount,source_type,source_id,source_version,idempotency_key,"
                                + "actor_operator_id,reason) VALUES ('CASH_ORDER_RETURN_IN',"
                                + "DATE '2026-08-31',1,'CASH_ORDER','read-later-event',1,?,?,"
                                + "'later event') RETURNING id",
                        Long.class, "read-reopen-later-event", operatorId);
                jdbc.update("INSERT INTO cash_postings(event_id,account_code,signed_amount,"
                                + "affects_operating_expected) VALUES (?,?,1,TRUE)",
                        eventId, accountCode);
            });
        }

        private void insertUnterminatedSession(long closeId) {
            long periodId = jdbc.queryForObject("SELECT period_id FROM cash_close_versions WHERE id=?",
                    Long.class, closeId);
            jdbc.update("INSERT INTO cash_count_sessions(period_id,frozen_event_seq,"
                            + "frozen_expected_total,period_version_at_open,opened_by_operator_id,"
                            + "idempotency_key) VALUES (?,0,1000,1,?,?)",
                    periodId, operatorId, "read-reopen-open-session");
        }

        private long closeCurrentSafeWithOpenVariance() {
            return transaction.execute(status -> {
                long periodId = jdbc.queryForObject("SELECT id FROM cash_control_periods "
                                + "WHERE account_code='SAFE_RESERVE' AND period_end=DATE '2026-08-31'",
                        Long.class);
                UUID sessionId = UUID.randomUUID();
                jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                                + "frozen_expected_total,frozen_custody_seq,period_version_at_open,"
                                + "opened_by_operator_id,idempotency_key) VALUES (?,?,0,1000,0,0,?,?)",
                        sessionId, periodId, operatorId, "read-resolved-safe-session");
                long selected = insertAttempt(sessionId, 1, 900,
                        "read-resolved-safe-attempt-1");
                insertAttempt(sessionId, 2, 900, "read-resolved-safe-attempt-2");
                jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,"
                                + "selected_attempt_id,actor_operator_id,reason,idempotency_key) "
                                + "VALUES (?,'COMPLETED',?,?,'matching variance counts',?)",
                        sessionId, selected, operatorId, "read-resolved-safe-terminal");
                long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')",
                        Long.class);
                jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                                + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                                + "frozen_custody_seq,frozen_expected_total,initial_actual_total,"
                                + "original_variance,settlement_total,final_actual_total,final_difference,"
                                + "next_opening_total,loose_cash_total,sealed_verified_total,"
                                + "counted_by_operator_id,closed_by_operator_id,approved_by_operator_id,"
                                + "idempotency_key) VALUES (?,?,1,?,?,'CLOSED_WITH_OPEN_VARIANCE',1000,"
                                + "0,0,0,1000,900,-100,0,900,-100,900,900,0,?,?,?,?)",
                        closeId, periodId, sessionId, selected, operatorId, operatorId, operatorId,
                        "read-resolved-safe-close");
                jdbc.update("INSERT INTO cash_variance_cases(account_code,period_id,close_version_id,"
                                + "kind,original_expected,initial_actual,original_variance,next_review_at) "
                                + "VALUES ('SAFE_RESERVE',?,?,'SHORTAGE',1000,900,-100,"
                                + "TIMESTAMPTZ '2026-09-10 00:00:00+00')",
                        periodId, closeId);
                jdbc.update("UPDATE cash_control_periods SET state='CLOSED_WITH_OPEN_VARIANCE',"
                        + "version=1,active_close_version_id=? WHERE id=?", closeId, periodId);
                return closeId;
            });
        }

        private void resolveSafeVariance(long closeId) {
            transaction.executeWithoutResult(status -> {
                long caseId = jdbc.queryForObject("SELECT id FROM cash_variance_cases "
                        + "WHERE close_version_id=?", Long.class, closeId);
                long approvalId = jdbc.queryForObject("INSERT INTO cash_action_approvals("
                                + "action_type,aggregate_type,aggregate_id,decision,actor_operator_id,"
                                + "approver_operator_id,reason,idempotency_key) VALUES "
                                + "('VARIANCE_RESOLUTION','CASH_VARIANCE_CASE',?,'APPROVED',?,?,"
                                + "'resolved after close',?) RETURNING id",
                        Long.class, Long.toString(caseId), operatorId, operatorId,
                        "read-resolved-safe-approval");
                jdbc.update("INSERT INTO cash_variance_case_actions(variance_case_id,action_type,"
                                + "approval_id,resolution_code,actor_operator_id,reason,idempotency_key) "
                                + "VALUES (?,'RESOLVED',?,'ADMIN_CONFIRMED',?,'resolved after close',?)",
                        caseId, approvalId, operatorId, "read-resolved-safe-action");
            });
        }

        private long createBaseline(String accountCode, LocalDate start, LocalDate end,
                                    String cadence, String key) {
            return transaction.execute(status -> {
                long periodId = jdbc.queryForObject("INSERT INTO cash_control_periods(account_code,"
                                + "period_start,period_end,cadence,state) VALUES (?,?,?,?,'BASELINE_REQUIRED') "
                                + "RETURNING id", Long.class, accountCode, start, end, cadence);
                UUID sessionId = UUID.randomUUID();
                jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                                + "frozen_expected_total,frozen_custody_seq,period_version_at_open,"
                                + "opened_by_operator_id,idempotency_key) VALUES (?,?,0,NULL,?,0,?,?)",
                        sessionId, periodId, accountCode.equals("SAFE_RESERVE") ? 0L : null,
                        operatorId, key + "-session");
                long selected = insertAttempt(sessionId, 1, 1_000, key + "-attempt-1");
                insertAttempt(sessionId, 2, 1_000, key + "-attempt-2");
                jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,"
                                + "selected_attempt_id,actor_operator_id,reason,idempotency_key) "
                                + "VALUES (?,'COMPLETED',?,?,'matching baseline counts',?)",
                        sessionId, selected, operatorId, key + "-complete");
                long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')",
                        Long.class);
                if (accountCode.equals("SAFE_RESERVE")) {
                    jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                                    + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                                    + "frozen_custody_seq,initial_actual_total,settlement_total,final_actual_total,"
                                    + "next_opening_total,loose_cash_total,sealed_verified_total,"
                                    + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                                    + "(?,?,1,?,?,'BASELINE_CLOSED',0,0,0,0,1000,0,1000,1000,1000,0,?,?,?)",
                            closeId, periodId, sessionId, selected, operatorId, operatorId,
                            key + "-close");
                } else {
                    jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                                    + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                                    + "initial_actual_total,settlement_total,final_actual_total,next_opening_total,"
                                    + "counted_by_operator_id,closed_by_operator_id,idempotency_key) VALUES "
                                    + "(?,?,1,?,?,'BASELINE_CLOSED',0,0,0,1000,0,1000,1000,?,?,?)",
                            closeId, periodId, sessionId, selected, operatorId, operatorId,
                            key + "-close");
                }
                jdbc.update("UPDATE cash_control_periods SET state='BASELINE_CLOSED',"
                        + "active_close_version_id=? WHERE id=?", closeId, periodId);
                return closeId;
            });
        }

        private long insertAttempt(UUID sessionId, int attemptNo, long total, String key) {
            long attemptId = jdbc.queryForObject("INSERT INTO cash_count_attempts(session_id,attempt_no,"
                            + "counted_total,counted_by_operator_id,idempotency_key) VALUES (?,?,?,?,?) "
                            + "RETURNING id", Long.class, sessionId, attemptNo, total, operatorId, key);
            long remainder = total;
            for (int denomination : new int[]{10_000, 5_000, 1_000, 500, 100, 50, 10, 5, 1}) {
                long quantity = remainder / denomination;
                jdbc.update("INSERT INTO cash_count_denomination_lines(attempt_id,"
                        + "denomination_value,quantity) VALUES (?,?,?)", attemptId, denomination, quantity);
                remainder %= denomination;
            }
            return attemptId;
        }

        private TableCounts counts() {
            return new TableCounts(
                    jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class),
                    jdbc.queryForObject("SELECT count(*) FROM cash_count_sessions", Integer.class),
                    jdbc.queryForObject("SELECT count(*) FROM cash_count_attempts", Integer.class),
                    jdbc.queryForObject("SELECT count(*) FROM cash_close_versions", Integer.class),
                    jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class),
                    jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class));
        }
    }

    private record TableCounts(int periods, int sessions, int attempts, int closes,
                               int events, int postings) { }
}
