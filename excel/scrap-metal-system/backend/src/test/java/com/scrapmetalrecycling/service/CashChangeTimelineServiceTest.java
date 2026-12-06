package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.CashAuditLog;
import com.scrapmetalrecycling.entity.CashDeposit;
import com.scrapmetalrecycling.entity.DailyCashCount;
import com.scrapmetalrecycling.mapper.CashAuditLogMapper;
import com.scrapmetalrecycling.mapper.CashDepositMapper;
import com.scrapmetalrecycling.mapper.DailyCashCountMapper;
import org.springframework.http.HttpStatus;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

/** 「今日の変更」の組み立て（純関数）。監査の detail の形ごとに、何を出し・あるべき残高をいくらと言うか */
class CashChangeTimelineServiceTest {

    private static final LocalDate D = LocalDate.of(2026, 10, 18);

    private static LocalDateTime t(int h, int m) {
        return D.atTime(h, m);
    }

    private static CashAuditLog audit(String type, String action, Long id, String amount, String detail, String by,
                                      LocalDateTime at) {
        return CashAuditLog.builder().entityType(type).action(action).entityId(id).entryDate(D)
                .amount(amount == null ? null : new BigDecimal(amount)).detail(detail).operatorName(by).createdAt(at).build();
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> items(Map<String, Object> res) {
        return (List<Map<String, Object>>) res.get("items");
    }

    private static BigDecimal bd(String s) {
        return new BigDecimal(s);
    }

    @Test
    void ledgerCancelAndSupplementCarryRecordedExpectedDelta() {
        var res = CashChangeTimelineService.assemble(List.of(
                audit("LEDGER", "CANCEL", 5L, "23600",
                        "slipId=9 slipNo=101402 method=CASH inventoryRowsRemoved=1 payable=none expectedDelta=23600 reason=二重に記入",
                        "佐藤", t(13, 5)),
                audit("LEDGER", "ADD", 6L, "23600", "slipId=9 slipNo=101402 method=CASH expectedDelta=-23600",
                        "佐藤", t(13, 7))), List.of(), null, 2);
        var list = items(res);
        assertThat(list).hasSize(2);
        assertThat(list.get(0)).containsEntry("kind", "LEDGER_CANCEL").containsEntry("removal", true)
                .containsEntry("slipNo", "101402").containsEntry("reason", "二重に記入")
                .containsEntry("expectedDelta", bd("23600"));
        assertThat(list.get(1)).containsEntry("kind", "LEDGER_ADD").containsEntry("removal", false)
                .containsEntry("expectedDelta", bd("-23600")).containsEntry("reason", null);
    }

    @Test
    void legacyLedgerCancelWithoutRecordedDeltaSaysNothingAboutBalance() {
        var res = CashChangeTimelineService.assemble(List.of(
                audit("LEDGER", "CANCEL", 5L, "10000",
                        "slipId=9 slipNo=1 method=CASH inventoryRowsRemoved=0 payable=none reason=古い取消", "a", t(9, 0))),
                List.of(), null, 2);
        assertThat(items(res).get(0)).containsEntry("expectedDelta", null).containsEntry("reason", "古い取消");
    }

    @Test
    void replenishAddEditDeleteMoveTheBalanceBySignedAmounts() {
        var res = CashChangeTimelineService.assemble(List.of(
                audit("DEPOSIT", "REPLENISH", 1L, "50000", "delta=[5, 0, 0, 0, 0, 0, 0, 0, 0]", "山田", t(10, 12)),
                audit("DEPOSIT", "UPDATE", 1L, "40000",
                        "replenish-edit before=[5, 0, 0, 0, 0, 0, 0, 0, 0] beforeAmount=50000 after=[4, 0, 0, 0, 0, 0, 0, 0, 0] reason=数え直し",
                        "田中", t(15, 48)),
                audit("DEPOSIT", "DELETE", 1L, "40000",
                        "type=ADDITIONAL time=2026-10-18T10:12 operator=山田 notes=現金補充 delta=[4, 0, 0, 0, 0, 0, 0, 0, 0] reason=誤り",
                        "山田", t(16, 0))),
                List.of(CashDeposit.builder().id(1L).depositType("ADDITIONAL").amount(bd("40000")).depositTime(t(10, 12)).build()),
                null, 2);
        var list = items(res);
        assertThat(list).extracting(m -> m.get("kind")).containsExactly("REPLENISH_ADD", "REPLENISH_EDIT", "REPLENISH_DELETE");
        assertThat(list).extracting(m -> m.get("expectedDelta")).containsExactly(bd("50000"), bd("-10000"), bd("-40000"));
        assertThat(list.get(1)).containsEntry("before", bd("50000")).containsEntry("after", bd("40000"))
                .containsEntry("reason", "数え直し");
    }

    @Test
    void expenseFundDepositsAndUnauditedLegacyAddsAreHandled() {
        var res = CashChangeTimelineService.assemble(List.of(
                audit("DEPOSIT", "DELETE", 2L, "3000", "type=EXPENSE_FUND time=x operator=a notes=小口", "a", t(11, 0))),
                List.of(CashDeposit.builder().id(3L).depositType("ADDITIONAL").amount(bd("20000"))
                                .operatorName("旧ページ").depositTime(t(9, 30)).build(),
                        CashDeposit.builder().id(4L).depositType("EXPENSE_FUND").amount(bd("5000")).depositTime(t(9, 40)).build()),
                null, 2);
        var list = items(res);
        assertThat(list).hasSize(1);
        assertThat(list.get(0)).containsEntry("kind", "REPLENISH_ADD").containsEntry("by", "旧ページ")
                .containsEntry("expectedDelta", bd("20000"));
    }

    @Test
    void openingDeltaUsesZeroBaseOnNewFormulaAndCarriedOnOld() {
        var set = audit("CASH_OPENING", "SET", 20261018L, "100000", "carried=80000", "山田", t(8, 30));
        assertThat(items(CashChangeTimelineService.assemble(List.of(set), List.of(), null, 2)).get(0))
                .containsEntry("expectedDelta", bd("100000")).containsEntry("before", null);
        assertThat(items(CashChangeTimelineService.assemble(List.of(set), List.of(), null, 1)).get(0))
                .containsEntry("expectedDelta", bd("20000")).containsEntry("before", bd("80000"));
        var clear = audit("CASH_OPENING", "DELETE", 20261018L, "100000", "before=100000 setBy=山田", "山田", t(9, 0));
        assertThat(items(CashChangeTimelineService.assemble(List.of(clear), List.of(), null, 2)).get(0))
                .containsEntry("kind", "OPENING_CLEAR").containsEntry("expectedDelta", bd("-100000"));
        assertThat(items(CashChangeTimelineService.assemble(List.of(clear), List.of(), null, 1)).get(0))
                .containsEntry("expectedDelta", null);
    }

    @Test
    void consecutiveOpeningEditsBySamePersonMergeIntoOne() {
        var res = CashChangeTimelineService.assemble(List.of(
                audit("CASH_OPENING", "SET", 1L, "100000", "carried=0", "山田", t(8, 30)),
                audit("CASH_OPENING", "UPDATE", 1L, "101000", "carried=0 before=100000", "山田", t(8, 31)),
                audit("CASH_OPENING", "UPDATE", 1L, "105000", "carried=0 before=101000", "山田", t(8, 33)),
                // 別の人・時間が空いたものはまとめない
                audit("CASH_OPENING", "UPDATE", 1L, "104000", "carried=0 before=105000", "佐藤", t(8, 34)),
                audit("CASH_OPENING", "UPDATE", 1L, "103000", "carried=0 before=104000", "佐藤", t(8, 50))),
                List.of(), null, 2);
        var list = items(res);
        assertThat(list).hasSize(3);
        assertThat(list.get(0)).containsEntry("kind", "OPENING_SET").containsEntry("after", bd("105000"))
                .containsEntry("expectedDelta", bd("105000")).containsEntry("at", t(8, 33).toString());
        assertThat(list.get(1)).containsEntry("before", bd("105000")).containsEntry("after", bd("104000"));
        assertThat(list.get(2)).containsEntry("expectedDelta", bd("-1000"));
    }

    @Test
    void expensesAreListedWithoutBalanceEffect() {
        var res = CashChangeTimelineService.assemble(List.of(
                audit("EXPENSE", "UPDATE", 7L, "5800", "expense-amend beforeAmount=4800 amount=5800 reason=見間違い", "佐藤", t(11, 30)),
                audit("EXPENSE", "UPDATE", 8L, "900",
                        "before: date=2026-10-18 receiptDate=null amount=800 category=交通費 description=駐車場 代", "a", t(11, 40)),
                audit("EXPENSE", "DELETE", 9L, "1000", "category=交通費 description=駐車場代 operator=山田 reason=会社カード",
                        "山田", t(18, 20))), List.of(), null, 2);
        var list = items(res);
        assertThat(list).extracting(m -> m.get("expectedDelta")).containsOnlyNulls();
        assertThat(list.get(0)).containsEntry("before", bd("4800")).containsEntry("after", bd("5800")).containsEntry("reason", "見間違い");
        assertThat(list.get(1)).containsEntry("before", bd("800")).containsEntry("label", "駐車場 代");
        assertThat(list.get(2)).containsEntry("removal", true).containsEntry("label", "駐車場代").containsEntry("reason", "会社カード");
    }

    @Test
    void settleAndResettleSplitBeforeAndAfterClose() {
        DailyCashCount count = new DailyCashCount();
        count.setClosedAt(t(18, 31));
        count.setClosedBy("山田");
        count.setDifference(bd("-1000"));
        var res = CashChangeTimelineService.assemble(List.of(
                audit("DEPOSIT", "REPLENISH", 1L, "50000", "delta=[5, 0, 0, 0, 0, 0, 0, 0, 0]", "山田", t(10, 12)),
                audit("DEPOSIT", "REPLENISH", 2L, "-2000", "delta=[0, 0, -2, 0, 0, 0, 0, 0, 0]", "山田", t(18, 26)),
                audit("CASH_COUNT", "UPDATE", 3L, "182420",
                        "before: countedTotal=183420 expectedTotal=183420 difference=0 closedBy=田中 closedAt=2026-10-18T17:55 notes=null"
                                + " formulaVersion=2 opening=1 midDeposits=1 purchaseSpent=1", "山田", t(18, 31))),
                List.of(CashDeposit.builder().id(1L).build(), CashDeposit.builder().id(2L).build()), count, 2);
        var list = items(res);
        assertThat(list).extracting(m -> m.get("kind"))
                .containsExactly("REPLENISH_ADD", "SETTLE", "REPLENISH_ADD", "RESETTLE");
        assertThat(list).extracting(m -> m.get("afterClose")).containsExactly(false, false, true, true);
        assertThat(list.get(1)).containsEntry("by", "田中").containsEntry("difference", bd("0"))
                .containsEntry("expectedDelta", null);
        assertThat(list.get(3)).containsEntry("difference", bd("-1000"));
        assertThat(res).containsEntry("closedAt", t(17, 55).toString()).containsEntry("afterCloseCount", 2);
    }

    @Test
    void settleWithoutResettleUsesTheCountRow() {
        DailyCashCount count = new DailyCashCount();
        count.setClosedAt(t(17, 55));
        count.setClosedBy("田中");
        count.setDifference(BigDecimal.ZERO);
        var res = CashChangeTimelineService.assemble(List.of(), List.of(), count, 2);
        assertThat(items(res)).singleElement().satisfies(m -> assertThat(m).containsEntry("kind", "SETTLE")
                .containsEntry("by", "田中").containsEntry("afterClose", false));
        assertThat(res).containsEntry("afterCloseCount", 0);
    }

    @Test
    void emptyDayHasNoItems() {
        var res = CashChangeTimelineService.assemble(null, null, null, 2);
        assertThat(items(res)).isEmpty();
        assertThat(res).containsEntry("closedAt", null);
    }

    @Test
    void depositMovedAwayIsARemovalOnTheOldDayAndAnAdditionOnTheNewDay() {
        var moved = audit("DEPOSIT", "UPDATE", 1L, "30000", "before: date=2026-10-18 amount=30000 type=ADDITIONAL notes=x",
                "旧", t(12, 0));
        moved.setEntryDate(D.plusDays(1));
        assertThat(items(CashChangeTimelineService.assemble(List.of(moved), List.of(), null, 2, D)).get(0))
                .containsEntry("removal", true).containsEntry("label", "2026-10-19")
                .containsEntry("before", bd("30000")).containsEntry("expectedDelta", bd("-30000"));
        assertThat(items(CashChangeTimelineService.assemble(List.of(moved), List.of(), null, 2, D.plusDays(1))).get(0))
                .containsEntry("removal", false).containsEntry("expectedDelta", bd("30000"));
    }

    @Test
    void expenseFundEditIsSkippedEvenAfterTheDepositRowIsDeleted() {
        // 10-18 からは訂正の記録自体に type がある
        var edit = audit("DEPOSIT", "UPDATE", 2L, "4000", "before: date=2026-10-18 amount=3000 type=EXPENSE_FUND notes=小口",
                "a", t(10, 0));
        assertThat(items(CashChangeTimelineService.assemble(List.of(edit), List.of(), null, 2, D))).isEmpty();
        // それより前の訂正（type なし）は、同じ入金の削除の記録の type で見分ける
        var oldEdit = audit("DEPOSIT", "UPDATE", 3L, "4000", "before: date=2026-10-18 amount=3000 notes=小口", "a", t(10, 0));
        var delete = audit("DEPOSIT", "DELETE", 3L, "4000", "type=EXPENSE_FUND time=x operator=a notes=小口", "a", t(11, 0));
        assertThat(items(CashChangeTimelineService.assemble(List.of(oldEdit, delete), List.of(), null, 2, D))).isEmpty();
    }

    @Test
    void depositEditAuditWrittenByCashManagementIsReadBackForItsType() {
        // 書く側（CashManagementService）が実際に作る before をそのまま読ませる。形がずれれば経費用の財布が残高の行に出る
        var row = CashDeposit.builder().id(4L).depositDate(D).amount(bd("3000")).depositType("EXPENSE_FUND").notes("小口").build();
        var edit = audit("DEPOSIT", "UPDATE", 4L, "4000", "before: " + CashManagementService.depositAuditBefore(row),
                "a", t(10, 0));
        assertThat(items(CashChangeTimelineService.assemble(List.of(edit), List.of(), null, 2, D))).isEmpty();
        // 対照: 補充の入金なら同じ形で行に出る
        row.setDepositType("ADDITIONAL");
        var replenish = audit("DEPOSIT", "UPDATE", 4L, "4000", "before: " + CashManagementService.depositAuditBefore(row),
                "a", t(10, 0));
        assertThat(items(CashChangeTimelineService.assemble(List.of(replenish), List.of(), null, 2, D))).hasSize(1);
    }

    @Test
    void ledgerMoveShowsOnBothDaysWithOtherDateAndRecordedDelta() {
        var res = CashChangeTimelineService.assemble(List.of(
                audit("LEDGER", "MOVE", 5L, "80000",
                        "move to=2026-10-17 slipNos=101402,101403 ledgerIds=5,6 expectedDelta=79800 reason=前日に払った", "佐藤", t(9, 0)),
                audit("LEDGER", "MOVE", 5L, "80000",
                        "move from=2026-10-19 slipNos=101402,101403 ledgerIds=5,6 expectedDelta=-79800 reason=前日に払った", "佐藤", t(9, 1))),
                List.of(), null, 2);
        var list = items(res);
        assertThat(list.get(0)).containsEntry("kind", "LEDGER_MOVE_OUT").containsEntry("otherDate", "2026-10-17")
                .containsEntry("slipNo", "101402,101403").containsEntry("expectedDelta", bd("79800"))
                .containsEntry("reason", "前日に払った").containsEntry("before", bd("80000")).containsEntry("removal", false);
        assertThat(list.get(1)).containsEntry("kind", "LEDGER_MOVE_IN").containsEntry("otherDate", "2026-10-19")
                .containsEntry("expectedDelta", bd("-79800")).containsEntry("after", bd("80000"));
    }

    @Test
    void expenseMoveCarriesCategoryButNoBalanceDelta() {
        var res = CashChangeTimelineService.assemble(List.of(
                audit("EXPENSE", "MOVE", 7L, "1200", "move to=2026-10-16 category=事務用品 reason=日付の間違い", "山田", t(10, 0)),
                audit("EXPENSE", "MOVE", 7L, "1200", "move from=2026-10-18 category=事務 用品 reason=日付の間違い", "山田", t(10, 0))),
                List.of(), null, 2);
        var list = items(res);
        assertThat(list.get(0)).containsEntry("kind", "EXPENSE_MOVE_OUT").containsEntry("label", "事務用品")
                .containsEntry("otherDate", "2026-10-16").containsEntry("expectedDelta", null).containsEntry("reason", "日付の間違い");
        assertThat(list.get(1)).containsEntry("kind", "EXPENSE_MOVE_IN").containsEntry("label", "事務 用品");
    }

    @Test
    void moveTargetRules() {
        LocalDate today = D;
        CashManagementService.requireMoveTarget(today, today.minusDays(1), today);
        CashManagementService.requireMoveTarget(today.minusDays(40), today.minusDays(31), today);   // 31 日前ちょうどは可・月を跨いでも可
        assertThatThrownBy(() -> CashManagementService.requireMoveTarget(today, null, today)).hasMessageContaining("選んで");
        assertThatThrownBy(() -> CashManagementService.requireMoveTarget(today, today, today)).hasMessageContaining("同じ日");
        assertThatThrownBy(() -> CashManagementService.requireMoveTarget(today.minusDays(1), today.plusDays(1), today)).hasMessageContaining("未来");
        assertThatThrownBy(() -> CashManagementService.requireMoveTarget(today, today.minusDays(32), today)).hasMessageContaining("31日より前");
    }

    @Test
    void timelineIsRefusedWhileABlindCountIsInProgress() {
        var audits = mock(CashAuditLogMapper.class);
        var deposits = mock(CashDepositMapper.class);
        var counts = mock(DailyCashCountMapper.class);
        var control = mock(CashControlService.class);
        doThrow(new CashControlException(HttpStatus.CONFLICT, "CASH_BLIND_COUNT_IN_PROGRESS", "盲点検中"))
                .when(control).requireLegacyAmountReadAllowed(any(), any());
        var service = new CashChangeTimelineService(audits, deposits, counts, control);
        assertThatThrownBy(() -> service.timeline(D))
                .isInstanceOfSatisfying(CashControlException.class, e -> {
                    assertThat(e.status()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(e.code()).isEqualTo("CASH_BLIND_COUNT_IN_PROGRESS");
                });
        verifyNoInteractions(audits, deposits, counts);   // 金額を一つも読まない
    }
}
