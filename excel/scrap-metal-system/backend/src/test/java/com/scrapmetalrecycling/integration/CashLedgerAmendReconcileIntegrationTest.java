package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.CashCodedException;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CashAuditLogMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.CashLedgerAmendService;
import com.scrapmetalrecycling.service.CashReconcileService;

import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 現金日結 新口径（大王 2026-10-08）を実 DB で固定する:
 * 初期資金は手填（面額×枚数・DB の CHECK で合計と一致）／式＝初期資金＋補充−実付額（買掛現金は入れない）／
 * 旧式で結算済みの日は旧式のまま／結算はサーバが権威的に再計算（409・400 の code）／跨画面で数字が割れない。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 出納帳の金額修正と突合（実 DB）")
class CashLedgerAmendReconcileIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired CashManagementService cash;
    @Autowired CashLedgerAmendService amend;
    @Autowired CashReconcileService reconcile;
    @Autowired com.scrapmetalrecycling.service.CashChangeTimelineService timeline;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired javax.sql.DataSource dataSource;
    @Autowired org.springframework.transaction.PlatformTransactionManager transactionManager;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    private static final AtomicInteger DAY_SEQ = new AtomicInteger(0);

    private static LocalDate freshDay() {
        return LocalDate.now().minusDays(400 + 3 * DAY_SEQ.incrementAndGet());
    }

    private Customer customer() {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("修正突合" + n);
        c.setPlateNo(String.format("%04d", 6000 + n));
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** 合計 amount 円の現金仕入を保存・印刷（出納帳へは入れない）し、伝票日を {@code day} へ移す */
    private SlipDTO printedSlipOn(LocalDate day, int amount) {
        Customer c = customer();
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("修正鉄");
        item.setGrossWeight(new BigDecimal(amount));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(BigDecimal.ONE);
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now().toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("修正テスト");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        SlipDTO s = slipService.create(req);
        slipService.markAsPrinted(s.getId(), "CASH");
        jdbc.update("UPDATE slips SET transaction_date = ? WHERE id = ?", day.atTime(10, 0), s.getId());
        return s;
    }

    /** 印刷＋出納帳へ記入。記入日は {@code day}（伝票日と同じ） */
    private SlipDTO ledgerSlipOn(LocalDate day, int amount) {
        SlipDTO s = printedSlipOn(day, amount);
        slipService.confirmLedgerEntry(s.getSlipNo());
        jdbc.update("UPDATE cash_ledger_entries SET entry_date = ? WHERE slip_id = ?", day, s.getId());
        return s;
    }

    private long ledgerId(SlipDTO s) {
        return jdbc.queryForObject("SELECT id FROM cash_ledger_entries WHERE slip_id = ?", Long.class, s.getId());
    }

    // ------------------------------------------------------------------ 金額修正

    @Test
    @DisplayName("伝票の行は出納帳で金額を直せない（大王 2026-10-16 晩）: SLIP_ROW_FIX_AT_SLIP で止まり、金額・version・履歴・日結は動かない")
    void slipRowAmountIsNotEditable() {
        LocalDate day = freshDay();
        SlipDTO slip = ledgerSlipOn(day, 60_000);
        long id = ledgerId(slip);
        assertThatThrownBy(() -> amend.amend(id, new BigDecimal("55000"), "計量のやり直し", 0, "操作員甲"))
                .isInstanceOfSatisfying(CashCodedException.class, e -> {
                    assertThat(e.getCode()).isEqualTo("SLIP_ROW_FIX_AT_SLIP");
                    assertThat(e.getStatus().value()).isEqualTo(400);
                });
        assertThat(jdbc.queryForObject("SELECT amount FROM cash_ledger_entries WHERE id = ?", BigDecimal.class, id))
                .isEqualByComparingTo("60000");
        assertThat(jdbc.queryForObject("SELECT version FROM cash_ledger_entries WHERE id = ?", Integer.class, id)).isZero();
        assertThat(amend.changes(id)).isEmpty();
        Map<String, Object> summary = cash.getDailySummary(day);
        assertThat((BigDecimal) summary.get("purchaseSpent")).as("③＝伝票合計（第 3 版）").isEqualByComparingTo("60000");
        assertThat(summary.get("capabilities")).isEqualTo(Map.of("ledgerAmend", false, "ledgerChecked", true));
    }

    @Test
    @DisplayName("入力の検査は従来どおり先に効く: 理由なし・負・小数・長すぎは 400／現金以外は NOT_CASH")
    void amendInputRejections() {
        LocalDate day = freshDay();
        SlipDTO slip = ledgerSlipOn(day, 60_000);
        long id = ledgerId(slip);
        assertThatThrownBy(() -> amend.amend(id, new BigDecimal("57000"), "  ", 0, "乙")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> amend.amend(id, new BigDecimal("-1"), "負", 0, "乙")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> amend.amend(id, new BigDecimal("57000.5"), "小数", 0, "乙")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> amend.amend(id, new BigDecimal("57000"), "あ".repeat(201), 0, "乙")).isInstanceOf(IllegalArgumentException.class);
        SlipDTO other = ledgerSlipOn(day, 10_000);
        jdbc.update("UPDATE cash_ledger_entries SET payment_method = 'TRANSFER' WHERE slip_id = ?", other.getId());
        assertThatThrownBy(() -> amend.amend(ledgerId(other), new BigDecimal("9000"), "振込", 0, "乙"))
                .isInstanceOfSatisfying(CashCodedException.class, e -> assertThat(e.getCode()).isEqualTo("NOT_CASH"));
    }

    // ------------------------------------------------------------------ 確認済み

    @Test
    @DisplayName("確認済み: 付けると人・時刻が残り突合の行に出る／外すと消える／金額・version・日結は動かない／無い行は 404")
    void checkedMarkIsOnlyAMark() {
        LocalDate day = freshDay();
        SlipDTO slip = ledgerSlipOn(day, 60_000);
        long id = ledgerId(slip);
        BigDecimal spentBefore = (BigDecimal) cash.getDailySummary(day).get("purchaseSpent");

        Map<String, Object> on = reconcile.setChecked(id, true, "操作員甲");
        assertThat(on.get("checked")).isEqualTo(true);
        assertThat(on.get("checkedBy")).isEqualTo("操作員甲");
        Map<String, Object> row = list(reconcile.reconcile(day), "ledgerRows").get(0);
        assertThat(row.get("checked")).isEqualTo(true);
        assertThat(row.get("checkedBy")).isEqualTo("操作員甲");
        assertThat((String) row.get("checkedAt")).startsWith(LocalDate.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE).toString());
        assertThat(jdbc.queryForObject("SELECT version FROM cash_ledger_entries WHERE id = ?", Integer.class, id)).isZero();
        assertThat((BigDecimal) cash.getDailySummary(day).get("purchaseSpent")).isEqualByComparingTo(spentBefore);

        reconcile.setChecked(id, false, "操作員乙");
        Map<String, Object> off = list(reconcile.reconcile(day), "ledgerRows").get(0);
        assertThat(off.get("checked")).isEqualTo(false);
        assertThat(off.get("checkedBy")).isNull();
        assertThat(off.get("checkedAt")).isNull();

        assertThatThrownBy(() -> reconcile.setChecked(-1L, true, "甲"))
                .isInstanceOfSatisfying(CashCodedException.class, e -> assertThat(e.getCode()).isEqualTo("LEDGER_NOT_FOUND"));
    }

    @Test
    @DisplayName("突合の行は画面の検索・並べ替えの材料を持つ: 記入時刻・担当・品目・フリガナ・伝票合計（漏記の伝票行は印刷時刻・品目）")
    void reconcileRowsCarrySearchFields() {
        LocalDate day = freshDay();
        SlipDTO in = ledgerSlipOn(day, 60_000);
        SlipDTO out = printedSlipOn(day, 20_000);
        jdbc.update("UPDATE customers SET name_kana = 'シュウセイトツゴウ' WHERE id = (SELECT customer_id FROM slips WHERE id = ?)", in.getId());
        Map<String, Object> r = reconcile.reconcile(day);
        Map<String, Object> l = list(r, "ledgerRows").get(0);
        assertThat(l.get("items")).isEqualTo("修正鉄");
        assertThat(l.get("customerKana")).isEqualTo("シュウセイトツゴウ");
        assertThat(l.get("confirmedAt")).isNotNull();
        assertThat((BigDecimal) l.get("slipAmount")).isEqualByComparingTo("60000");
        Map<String, Object> m = list(r, "slipRows").stream().filter(x -> out.getSlipNo().equals(x.get("slipNo"))).findFirst().orElseThrow();
        assertThat(m.get("items")).isEqualTo("修正鉄");
        assertThat(m.get("printedAt")).isNotNull();
        assertThat(m.get("ledgerId")).isNull();
    }

    @Test
    @DisplayName("日結に入らない行（販売伝票の出納帳の行・手書きの経費）は outsideRows に灰色用として出る。ledgerRows・突合・現金合計には入らない")
    void outsideRowsListSaleAndExpenseButNeverCount() {
        LocalDate day = freshDay();
        SlipDTO buy = ledgerSlipOn(day, 30_000);
        SlipDTO sale = ledgerSlipOn(day, 2_500);
        jdbc.update("UPDATE slips SET slip_type = 'SALE' WHERE id = ?", sale.getId());
        jdbc.update("INSERT INTO cash_expenses(expense_date, expense_time, category_name, amount, description, operator_name) "
                + "VALUES (?, ?, '事務用品', 1200, 'コピー用紙', '佐藤')", day, day.atTime(13, 50));

        Map<String, Object> r = reconcile.reconcile(day);
        assertThat(slipNos(list(r, "ledgerRows"))).containsExactly(buy.getSlipNo());
        @SuppressWarnings("unchecked")
        Map<String, Object> side = (Map<String, Object>) r.get("ledgerSide");
        assertThat((BigDecimal) side.get("cashAmount")).as("販売・経費は現金合計に入らない").isEqualByComparingTo("30000");

        List<Map<String, Object>> out = list(r, "outsideRows");
        assertThat(out).hasSize(2);
        Map<String, Object> s = out.get(0);
        assertThat(s.get("kind")).isEqualTo("SALE");
        assertThat(s.get("slipNo")).isEqualTo(sale.getSlipNo());
        assertThat((BigDecimal) s.get("amount")).isEqualByComparingTo("2500");
        assertThat(s.get("paymentMethod")).isEqualTo("CASH");
        Map<String, Object> e = out.get(1);
        assertThat(e.get("kind")).isEqualTo("EXPENSE");
        assertThat(e.get("customerName")).isEqualTo("事務用品");
        assertThat(e.get("items")).isEqualTo("コピー用紙");
        assertThat((BigDecimal) e.get("amount")).isEqualByComparingTo("1200");
        assertThat(e.get("at")).isEqualTo(day.atTime(13, 50).toString());
        assertThat(list(reconcile.reconcile(day.minusDays(1)), "outsideRows")).as("別の日には出ない").isEmpty();
        jdbc.update("UPDATE slips SET is_test = TRUE WHERE id = ?", sale.getId());
        assertThat(list(reconcile.reconcile(day), "outsideRows")).as("テストの販売伝票は出さない（経費だけ残る）")
                .extracting(x -> x.get("kind")).containsExactly("EXPENSE");
    }

    private long expenseOn(LocalDate day, int amount) {
        return jdbc.queryForObject("INSERT INTO cash_expenses(expense_date, expense_time, category_name, amount, description, operator_name) "
                + "VALUES (?, ?, '事務用品', ?, 'コピー用紙', '佐藤') RETURNING id", Long.class, day, day.atTime(13, 50), amount);
    }

    private Map<String, Object> expenseRow(LocalDate day, long id) {
        return list(reconcile.reconcile(day), "outsideRows").stream()
                .filter(x -> "EXPENSE".equals(x.get("kind")) && ((Number) x.get("expenseId")).longValue() == id)
                .findFirst().orElse(null);
    }

    @Test
    @DisplayName("第 4 批: 手書き経費の金額を直す —— 理由必須・金額だけ変わる（日付・科目・摘要は不変）・履歴に前後と理由・差額に効かない")
    void amendExpenseAmountWithReasonAndHistory() {
        LocalDate day = freshDay();
        ledgerSlipOn(day, 30_000);
        long id = expenseOn(day, 1200);

        assertThatThrownBy(() -> cash.amendExpenseAmount(id, new BigDecimal("1000"), "  ", "山田"))
                .hasMessageContaining("理由");
        assertThatThrownBy(() -> cash.amendExpenseAmount(id, BigDecimal.ZERO, "打ち間違い", "山田"))
                .hasMessageContaining("1 円以上");
        assertThatThrownBy(() -> cash.amendExpenseAmount(id, new BigDecimal("10.5"), "打ち間違い", "山田"))
                .hasMessageContaining("整数");
        assertThat(jdbc.queryForObject("SELECT amount FROM cash_expenses WHERE id = ?", BigDecimal.class, id))
                .as("拒否された入力では何も変わらない").isEqualByComparingTo("1200");

        cash.amendExpenseAmount(id, new BigDecimal("1000"), "領収書を見直し\n打ち間違い", "山田");
        Map<String, Object> e = jdbc.queryForMap("SELECT amount, expense_date, category_name, description FROM cash_expenses WHERE id = ?", id);
        assertThat((BigDecimal) e.get("amount")).isEqualByComparingTo("1000");
        assertThat(e.get("category_name")).isEqualTo("事務用品");
        assertThat(e.get("description")).isEqualTo("コピー用紙");
        assertThat(((java.sql.Date) e.get("expense_date")).toLocalDate()).isEqualTo(day);

        cash.amendExpenseAmount(id, new BigDecimal("1000"), "同じ金額", "山田");   // 変わらなければ何も書かない
        Map<String, Object> row = expenseRow(day, id);
        assertThat((BigDecimal) row.get("amount")).isEqualByComparingTo("1000");
        assertThat(row.get("locked")).isEqualTo(false);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> history = (List<Map<String, Object>>) row.get("history");
        assertThat(history).hasSize(1);
        assertThat((BigDecimal) history.get(0).get("beforeAmount")).isEqualByComparingTo("1200");
        assertThat((BigDecimal) history.get(0).get("amount")).isEqualByComparingTo("1000");
        assertThat(history.get(0).get("reason")).isEqualTo("領収書を見直し 打ち間違い");
        assertThat(history.get(0).get("by")).isEqualTo("山田");
        @SuppressWarnings("unchecked")
        Map<String, Object> side = (Map<String, Object>) reconcile.reconcile(day).get("ledgerSide");
        assertThat((BigDecimal) side.get("cashAmount")).as("経費は日結の式に入らない").isEqualByComparingTo("30000");
    }

    @Test
    @DisplayName("第 4 批: 手書き経費を取り消す —— 理由必須・表から消え、監査 DELETE に理由が残る。二度目は 404")
    void cancelExpenseWithReason() {
        LocalDate day = freshDay();
        long id = expenseOn(day, 800);
        assertThatThrownBy(() -> cash.cancelExpense(id, null, "山田")).hasMessageContaining("理由");
        assertThat(expenseRow(day, id)).as("理由が無ければ消えない").isNotNull();

        cash.cancelExpense(id, "二重に書いた", "山田");
        assertThat(expenseRow(day, id)).isNull();
        assertThat(jdbc.queryForObject("SELECT detail FROM cash_audit_log WHERE entity_type = 'EXPENSE' AND action = 'DELETE' AND entity_id = ?",
                String.class, id)).endsWith("reason=二重に書いた");
        assertThatThrownBy(() -> cash.cancelExpense(id, "もう一度", "山田"))
                .isInstanceOf(CashCodedException.class).hasMessageContaining("見つかりません");
    }

    @Test
    @DisplayName("第 4 批 × ⑥: 経費を直す・取り消すと、書いた監査が「今日の変更」に前→後・理由つきで出る（往復）")
    @SuppressWarnings("unchecked")
    void expenseAmendAndCancelShowUpInTheDayTimeline() {
        LocalDate day = freshDay();
        long edited = expenseOn(day, 1200);
        long removed = expenseOn(day, 800);
        cash.amendExpenseAmount(edited, new BigDecimal("1000"), "打ち間違い", "山田");
        cash.cancelExpense(removed, "二重に書いた", "山田");

        List<Map<String, Object>> items = (List<Map<String, Object>>) timeline.timeline(day).get("items");
        Map<String, Object> edit = items.stream().filter(i -> "EXPENSE_EDIT".equals(i.get("kind"))).findFirst().orElseThrow();
        assertThat((BigDecimal) edit.get("before")).isEqualByComparingTo("1200");
        assertThat((BigDecimal) edit.get("after")).isEqualByComparingTo("1000");
        assertThat(edit.get("reason")).isEqualTo("打ち間違い");
        assertThat(edit.get("expectedDelta")).as("経費は v2 式に入らない").isNull();
        Map<String, Object> del = items.stream().filter(i -> "EXPENSE_DELETE".equals(i.get("kind"))).findFirst().orElseThrow();
        assertThat(del.get("removal")).isEqualTo(true);
        assertThat((BigDecimal) del.get("before")).isEqualByComparingTo("800");
        assertThat(del.get("reason")).isEqualTo("二重に書いた");
    }

    @Test
    @DisplayName("第 4 批: 読んだ後に別の端末が金額を直していたら、取り消しは 409 で消さない（直した内容と監査を守る）")
    void cancelExpenseRefusesWhenChangedConcurrently() {
        LocalDate day = freshDay();
        long id = expenseOn(day, 800);
        Object target = org.springframework.test.util.AopTestUtils.getTargetObject(cash);
        com.scrapmetalrecycling.mapper.CashExpenseMapper real =
                (com.scrapmetalrecycling.mapper.CashExpenseMapper) org.springframework.test.util.ReflectionTestUtils.getField(target, "expenseMapper");
        com.scrapmetalrecycling.entity.CashExpense stale = real.selectById(id);   // この端末が読んだ時点の中身
        jdbc.update("UPDATE cash_expenses SET amount = 900 WHERE id = ?", id);     // 別の端末が直した
        com.scrapmetalrecycling.mapper.CashExpenseMapper racing = org.mockito.Mockito.mock(
                com.scrapmetalrecycling.mapper.CashExpenseMapper.class, org.mockito.AdditionalAnswers.delegatesTo(real));
        org.mockito.Mockito.doReturn(stale).when(racing).selectById(id);
        org.springframework.test.util.ReflectionTestUtils.setField(target, "expenseMapper", racing);
        try {
            assertThatThrownBy(() -> cash.cancelExpense(id, "二重に書いた", "山田"))
                    .isInstanceOf(CashCodedException.class).hasMessageContaining("別の画面で変更");
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(target, "expenseMapper", real);
        }
        assertThat(jdbc.queryForObject("SELECT amount FROM cash_expenses WHERE id = ?", BigDecimal.class, id))
                .as("直した 900 円の行は残る").isEqualByComparingTo("900");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_audit_log WHERE entity_type = 'EXPENSE' AND action = 'DELETE' AND entity_id = ?",
                Integer.class, id)).isZero();
    }

    @Test
    @DisplayName("第 4 批: 現金支払の事実がある経費は locked。金額を直す・取り消すは 409 で何も変わらない")
    void cashPaidExpenseIsLocked() {
        LocalDate day = freshDay();
        long id = expenseOn(day, 3000);
        long operatorId = jdbc.queryForObject("INSERT INTO operators(name, login_code, role, active) "
                + "VALUES ('経費テスト', ?, 'OPERATOR', TRUE) RETURNING id", Long.class, "exp-lock-" + id);
        new org.springframework.transaction.support.TransactionTemplate(transactionManager).executeWithoutResult(st -> {
            long eventId = jdbc.queryForObject("INSERT INTO cash_events(event_type, business_date, amount, source_type, source_id, "
                    + "idempotency_key, actor_operator_id) VALUES ('PETTY_EXPENSE_PAID_OUT', ?, 3000, 'CASH_EXPENSE', ?, ?, ?) RETURNING id",
                    Long.class, day, Long.toString(id), "exp-lock-" + id, operatorId);
            jdbc.update("INSERT INTO cash_postings(event_id, account_code, signed_amount, affects_operating_expected) "
                    + "VALUES (?, 'PETTY_CASH', -3000, TRUE)", eventId);
        });
        assertThat(expenseRow(day, id).get("locked")).isEqualTo(true);
        assertThatThrownBy(() -> cash.amendExpenseAmount(id, new BigDecimal("2000"), "打ち間違い", "山田"))
                .hasMessageContaining("現金支払済み");
        assertThatThrownBy(() -> cash.cancelExpense(id, "打ち間違い", "山田"))
                .hasMessageContaining("現金支払済み");
        assertThat(jdbc.queryForObject("SELECT amount FROM cash_expenses WHERE id = ?", BigDecimal.class, id))
                .isEqualByComparingTo("3000");
        assertThat(expenseRow(day, id)).isNotNull();
    }

    // ------------------------------------------------------------------ 突合

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> list(Map<String, Object> body, String key) {
        return (List<Map<String, Object>>) body.get(key);
    }

    private static List<Object> slipNos(List<Map<String, Object>> rows) {
        return rows.stream().map(r -> r.get("slipNo")).toList();
    }

    @Test
    @DisplayName("突合: 一致・漏記(missing)・金額不符(mismatch)・直した行(edited)・別日記入(crossDay)・作廃なのに記入(extra)を分ける。印紙の差は不符に数えない")
    void reconcileClassifies() {
        LocalDate day = freshDay();
        SlipDTO ok = ledgerSlipOn(day, 60_000);                 // 一致（印紙 200 は説明するだけ）
        SlipDTO missing = printedSlipOn(day, 20_000);           // 印刷したが記入なし
        SlipDTO edited = ledgerSlipOn(day, 30_000);
        // 10-16 以前に出納帳で直した行（今は直せないが、帳簿には残っている）
        jdbc.update("UPDATE cash_ledger_entries SET amount = 28000, version = 1, amount_edited_at = now(), amount_edited_by = '甲' WHERE slip_id = ?", edited.getId());
        SlipDTO mismatch = ledgerSlipOn(day, 10_000);
        jdbc.update("UPDATE cash_ledger_entries SET amount = 9000 WHERE slip_id = ?", mismatch.getId()); // 直した記録なしに食い違う
        SlipDTO later = ledgerSlipOn(day, 5_000);               // 伝票日は day・記入は翌日
        jdbc.update("UPDATE cash_ledger_entries SET entry_date = ? WHERE slip_id = ?", day.plusDays(1), later.getId());
        SlipDTO voided = ledgerSlipOn(day, 15_000);
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", voided.getId());

        Map<String, Object> r = reconcile.reconcile(day);
        assertThat(slipNos(list(r, "missing"))).containsExactly(missing.getSlipNo());
        assertThat(slipNos(list(r, "mismatch"))).containsExactly(mismatch.getSlipNo());
        assertThat(slipNos(list(r, "edited"))).containsExactly(edited.getSlipNo());
        assertThat(slipNos(list(r, "extra"))).containsExactly(voided.getSlipNo());
        assertThat(slipNos(list(r, "crossDay"))).containsExactly(later.getSlipNo());
        // 一致した行はどの異常にも入らない
        for (String k : List.of("missing", "mismatch", "edited", "extra", "crossDay")) {
            assertThat(slipNos(list(r, k))).doesNotContain(ok.getSlipNo());
        }
        // 母数: 伝票側は VOID を除く day の伝票 5 枚（ok, missing, edited, mismatch, later）
        @SuppressWarnings("unchecked")
        Map<String, Object> slipSide = (Map<String, Object>) r.get("slipSide");
        assertThat(slipSide.get("count")).isEqualTo(5);
        // 帳側は記入日が day の行（ok, edited, mismatch, voided。later は翌日）
        @SuppressWarnings("unchecked")
        Map<String, Object> ledgerSide = (Map<String, Object>) r.get("ledgerSide");
        assertThat(ledgerSide.get("count")).isEqualTo(4);
        assertThat(list(r, "ledgerRows")).hasSize(4);
        // 印紙: ok(60,000)・edited(30,000→28,000 は束合計 30,000 で対象外)… 対象は ok だけ
        assertThat((BigDecimal) r.get("stampDeductionTotal")).isEqualByComparingTo("200");
        assertThat((String) r.get("stampNote")).contains("200").contains("印紙");
        Map<String, Object> okSlipRow = list(r, "slipRows").stream()
                .filter(x -> ok.getSlipNo().equals(x.get("slipNo"))).findFirst().orElseThrow();
        assertThat((BigDecimal) okSlipRow.get("paidAmount")).isEqualByComparingTo("59800");
        assertThat((BigDecimal) okSlipRow.get("slipAmount")).isEqualByComparingTo("60000");
    }

    @Test
    @DisplayName("突合の印紙は束の 1 枚目だけ: 4 万＋4 万の束は 1 枚目の行に ¥200、続きは 0（合計も 1 回）")
    void reconcileStampOnBundleHeadOnly() {
        LocalDate day = freshDay();
        SlipDTO head = ledgerSlipOn(day, 40_000);
        SlipDTO tail = ledgerSlipOn(day, 40_000);
        jdbc.update("UPDATE slips SET continuation_of_slip_id = ? WHERE id = ?", head.getId(), tail.getId());
        Map<String, Object> r = reconcile.reconcile(day);
        Map<String, Object> h = list(r, "slipRows").stream().filter(x -> head.getSlipNo().equals(x.get("slipNo"))).findFirst().orElseThrow();
        Map<String, Object> t = list(r, "slipRows").stream().filter(x -> tail.getSlipNo().equals(x.get("slipNo"))).findFirst().orElseThrow();
        assertThat((BigDecimal) h.get("stampDeduction")).isEqualByComparingTo("200");
        assertThat((BigDecimal) t.get("stampDeduction")).isEqualByComparingTo("0");
        assertThat((BigDecimal) r.get("stampDeductionTotal")).isEqualByComparingTo("200");
    }
    // ------------------------------------------------------------------ 第 7 批: 別の日へ移す

    private static final AtomicInteger MOVE_SEQ = new AtomicInteger(0);

    /** 移せる範囲（今日〜31 日前）の中で、テストごとに重ならない日を 2 つ（元・先）取る */
    private static LocalDate[] movePair() {
        int k = MOVE_SEQ.getAndIncrement();
        LocalDate today = com.scrapmetalrecycling.util.JstBusinessDate.today();
        return new LocalDate[] {today.minusDays(1 + 2L * k), today.minusDays(2 + 2L * k)};
    }

    private BigDecimal spent(LocalDate day) {
        return (BigDecimal) cash.getDailySummary(day).get("purchaseSpent");
    }

    @Test
    @DisplayName("第 7 批: 続きの束はまとめて移る —— 伝票日・金額は不変、両日の ③（第 3 版は伝票合計）が入れ替わり、両日に監査と「今日の変更」が出る")
    @SuppressWarnings("unchecked")
    void moveLedgerBundleTogether() {
        LocalDate[] d = movePair();
        LocalDate from = d[0];
        LocalDate to = d[1];
        SlipDTO head = ledgerSlipOn(from, 40_000);
        SlipDTO tail = ledgerSlipOn(from, 40_000);
        jdbc.update("UPDATE slips SET continuation_of_slip_id = ? WHERE id = ?", head.getId(), tail.getId());
        SlipDTO stays = ledgerSlipOn(from, 10_000);
        assertThat(spent(from)).as("80,000 ＋ 10,000（第 3 版は伝票合計）").isEqualByComparingTo("90000");
        BigDecimal toBefore = spent(to);

        Map<String, Object> res = cash.moveLedgerEntry(ledgerId(tail), to, "前日に払っていた", "操作員甲");
        assertThat((List<Long>) res.get("ledgerIds")).containsExactlyInAnyOrder(ledgerId(head), ledgerId(tail));
        assertThat((BigDecimal) res.get("amount")).isEqualByComparingTo("80000");
        assertThat((BigDecimal) res.get("fromDelta")).as("第 3 版の日は伝票合計で動く").isEqualByComparingTo("80000");
        assertThat((BigDecimal) res.get("toDelta")).isEqualByComparingTo("-80000");

        assertThat(jdbc.queryForObject("SELECT entry_date FROM cash_ledger_entries WHERE id = ?", LocalDate.class, ledgerId(head))).isEqualTo(to);
        assertThat(jdbc.queryForObject("SELECT entry_date FROM cash_ledger_entries WHERE id = ?", LocalDate.class, ledgerId(stays))).isEqualTo(from);
        assertThat(jdbc.queryForObject("SELECT amount FROM cash_ledger_entries WHERE id = ?", BigDecimal.class, ledgerId(tail)))
                .isEqualByComparingTo("40000");
        assertThat(jdbc.queryForObject("SELECT transaction_date::date FROM slips WHERE id = ?", LocalDate.class, head.getId()))
                .as("伝票の日付は変えない").isEqualTo(from);
        assertThat(spent(from)).isEqualByComparingTo("10000");
        assertThat(spent(to)).isEqualByComparingTo(toBefore.add(new BigDecimal("80000")));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_audit_log WHERE entity_type = 'LEDGER' AND action = 'MOVE' AND entity_id = ?",
                Integer.class, ledgerId(tail))).isEqualTo(2);
        Map<String, Object> out = ((List<Map<String, Object>>) timeline.timeline(from).get("items")).stream()
                .filter(i -> "LEDGER_MOVE_OUT".equals(i.get("kind"))).findFirst().orElseThrow();
        assertThat(out.get("otherDate")).isEqualTo(to.toString());
        assertThat((BigDecimal) out.get("expectedDelta")).isEqualByComparingTo("80000");
        assertThat(out.get("reason")).isEqualTo("前日に払っていた");
        assertThat((String) out.get("slipNo")).contains(String.valueOf(head.getSlipNo())).contains(String.valueOf(tail.getSlipNo()));
        Map<String, Object> in = ((List<Map<String, Object>>) timeline.timeline(to).get("items")).stream()
                .filter(i -> "LEDGER_MOVE_IN".equals(i.get("kind"))).findFirst().orElseThrow();
        assertThat(in.get("otherDate")).isEqualTo(from.toString());
        assertThat((BigDecimal) in.get("expectedDelta")).isEqualByComparingTo("-80000");
    }

    @Test
    @DisplayName("第 7 批: 移す先の検査（同じ日・未来・32 日前・理由なしは 400）／現金以外は 409／無い行は 404。拒否では何も動かない")
    void moveLedgerRejections() {
        LocalDate[] d = movePair();
        LocalDate from = d[0];
        LocalDate today = com.scrapmetalrecycling.util.JstBusinessDate.today();
        SlipDTO slip = ledgerSlipOn(from, 20_000);
        long id = ledgerId(slip);
        assertThatThrownBy(() -> cash.moveLedgerEntry(id, from, "理由", "甲")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> cash.moveLedgerEntry(id, today.plusDays(1), "理由", "甲")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> cash.moveLedgerEntry(id, today.minusDays(32), "理由", "甲")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> cash.moveLedgerEntry(id, d[1], "  ", "甲")).isInstanceOf(IllegalArgumentException.class);
        jdbc.update("UPDATE cash_ledger_entries SET payment_method = 'TRANSFER' WHERE id = ?", id);
        assertThatThrownBy(() -> cash.moveLedgerEntry(id, d[1], "理由", "甲"))
                .isInstanceOfSatisfying(CashCodedException.class, e -> assertThat(e.getCode()).isEqualTo("LEDGER_NOT_CASH_PURCHASE"));
        assertThatThrownBy(() -> cash.moveLedgerEntry(-1L, d[1], "理由", "甲"))
                .isInstanceOfSatisfying(CashCodedException.class, e -> assertThat(e.getCode()).isEqualTo("LEDGER_NOT_FOUND"));
        assertThat(jdbc.queryForObject("SELECT entry_date FROM cash_ledger_entries WHERE id = ?", LocalDate.class, id)).isEqualTo(from);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_audit_log WHERE action = 'MOVE' AND entity_id = ?", Integer.class, id)).isZero();
    }

    @Test
    @DisplayName("第 7 批: 精算済みの日へ移すと、その日の「結算後に変更」に LEDGER_MOVE が出る（保存済みの差額は動かさない）")
    @SuppressWarnings("unchecked")
    void moveIntoSettledDayShowsAsPostCloseChange() {
        LocalDate[] d = movePair();
        SlipDTO slip = ledgerSlipOn(d[0], 30_000);
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at) "
                + "VALUES (?, 500000, 500000, 0, 'テスト', now() - interval '1 hour')", d[1]);
        cash.moveLedgerEntry(ledgerId(slip), d[1], "日付の間違い", "甲");
        Map<String, Object> post = (Map<String, Object>) cash.getDailySummary(d[1]).get("postCloseChanges");
        assertThat(post).isNotNull();
        assertThat((List<Map<String, Object>>) post.get("items")).extracting(i -> i.get("kind")).contains("LEDGER_MOVE");
        assertThat(jdbc.queryForObject("SELECT difference FROM daily_cash_counts WHERE count_date = ?", BigDecimal.class, d[1]))
                .isEqualByComparingTo("0");
    }

    @Test
    @DisplayName("第 7 批: 手書き経費を別の日へ —— 日付だけ変わり、両日の「今日の変更」に出る（残高の動きは言わない）")
    @SuppressWarnings("unchecked")
    void moveExpenseToAnotherDay() {
        LocalDate[] d = movePair();
        long id = expenseOn(d[0], 1200);
        assertThatThrownBy(() -> cash.moveExpense(id, d[1], null, "山田")).hasMessageContaining("理由");
        cash.moveExpense(id, d[1], "日付の間違い", "山田");
        assertThat(expenseRow(d[0], id)).isNull();
        assertThat((BigDecimal) expenseRow(d[1], id).get("amount")).isEqualByComparingTo("1200");
        Map<String, Object> out = ((List<Map<String, Object>>) timeline.timeline(d[0]).get("items")).stream()
                .filter(i -> "EXPENSE_MOVE_OUT".equals(i.get("kind"))).findFirst().orElseThrow();
        assertThat(out.get("label")).isEqualTo("事務用品");
        assertThat(out.get("otherDate")).isEqualTo(d[1].toString());
        assertThat(out.get("expectedDelta")).isNull();
        assertThat(((List<Map<String, Object>>) timeline.timeline(d[1]).get("items")))
                .extracting(i -> i.get("kind")).contains("EXPENSE_MOVE_IN");
    }
    /** 別の接続で日の鍵を握り、呼び出しが「行を読んだ後・鍵を待っている」ところで {@code sql} を実行してから放す */
    private Throwable whileHoldingDayLock(LocalDate day, String sql, long rowId, Runnable call) throws Exception {
        try (java.sql.Connection holder = dataSource.getConnection()) {
            holder.setAutoCommit(false);
            try (var st = holder.prepareStatement("SELECT pg_advisory_xact_lock(hashtext(?))")) {
                st.setString(1, CashManagementService.dayLockKey(day));
                st.execute();
            }
            var pool = java.util.concurrent.Executors.newSingleThreadExecutor();
            try {
                var f = pool.submit(call);
                long until = System.currentTimeMillis() + 10_000;
                while (jdbc.queryForObject("SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted", Integer.class) == 0) {
                    assertThat(System.currentTimeMillis()).as("呼び出しが日の鍵で待つ").isLessThan(until);
                    Thread.sleep(20);
                }
                try (var st = holder.prepareStatement(sql)) {
                    st.setLong(1, rowId);
                    st.executeUpdate();
                }
                holder.commit();
                try {
                    f.get(10, java.util.concurrent.TimeUnit.SECONDS);
                    return null;
                } catch (java.util.concurrent.ExecutionException e) {
                    return e.getCause();
                }
            } finally {
                pool.shutdownNow();
            }
        }
    }

    @Test
    @DisplayName("第 7 批: 鍵を待つ間に別端末が先に移した行は 409 LEDGER_CHANGED（監査も書かない）")
    void moveLedgerLosesRaceWithConflict() throws Exception {
        LocalDate[] d = movePair();
        SlipDTO slip = ledgerSlipOn(d[0], 20_000);
        long id = ledgerId(slip);
        LocalDate elsewhere = d[1].minusDays(1);
        Throwable t = whileHoldingDayLock(d[0],
                "UPDATE cash_ledger_entries SET entry_date = DATE '" + elsewhere + "' WHERE id = ?", id,
                () -> cash.moveLedgerEntry(id, d[1], "日付の間違い", "甲"));
        assertThat(t).isInstanceOfSatisfying(CashCodedException.class, e -> {
            assertThat(e.getCode()).isEqualTo("LEDGER_CHANGED");
            assertThat(e.getStatus().value()).isEqualTo(409);
        });
        assertThat(jdbc.queryForObject("SELECT entry_date FROM cash_ledger_entries WHERE id = ?", LocalDate.class, id)).isEqualTo(elsewhere);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_audit_log WHERE action = 'MOVE' AND entity_id = ?", Integer.class, id)).isZero();
    }

    @Test
    @DisplayName("第 7 批: 鍵を待つ間に別端末が金額を直した経費は 409 EXPENSE_CHANGED（日付は動かない）")
    void moveExpenseLosesRaceWithConflict() throws Exception {
        LocalDate[] d = movePair();
        long id = expenseOn(d[0], 1200);
        Throwable t = whileHoldingDayLock(d[0], "UPDATE cash_expenses SET amount = 1000 WHERE id = ?", id,
                () -> cash.moveExpense(id, d[1], "日付の間違い", "山田"));
        assertThat(t).isInstanceOfSatisfying(CashCodedException.class, e -> assertThat(e.getCode()).isEqualTo("EXPENSE_CHANGED"));
        assertThat(jdbc.queryForObject("SELECT expense_date FROM cash_expenses WHERE id = ?", LocalDate.class, id)).isEqualTo(d[0]);
    }

    @Test
    @DisplayName("第 7 批: 現金支払の事実がある経費は別の日へ移せない（409・日付も監査も動かない）")
    void cashPaidExpenseCannotMove() {
        LocalDate[] d = movePair();
        long id = expenseOn(d[0], 3000);
        long operatorId = jdbc.queryForObject("INSERT INTO operators(name, login_code, role, active) "
                + "VALUES ('経費テスト', ?, 'OPERATOR', TRUE) RETURNING id", Long.class, "exp-move-" + id);
        new org.springframework.transaction.support.TransactionTemplate(transactionManager).executeWithoutResult(st -> {
            long eventId = jdbc.queryForObject("INSERT INTO cash_events(event_type, business_date, amount, source_type, source_id, "
                    + "idempotency_key, actor_operator_id) VALUES ('PETTY_EXPENSE_PAID_OUT', ?, 3000, 'CASH_EXPENSE', ?, ?, ?) RETURNING id",
                    Long.class, d[0], Long.toString(id), "exp-move-" + id, operatorId);
            jdbc.update("INSERT INTO cash_postings(event_id, account_code, signed_amount, affects_operating_expected) "
                    + "VALUES (?, 'PETTY_CASH', -3000, TRUE)", eventId);
        });
        assertThatThrownBy(() -> cash.moveExpense(id, d[1], "日付の間違い", "山田"))
                .isInstanceOfSatisfying(com.scrapmetalrecycling.service.CashControlException.class, e -> {
                    assertThat(e.code()).isEqualTo("CASH_EXPENSE_CASH_FACT_IMMUTABLE");
                    assertThat(e.status().value()).isEqualTo(409);
                });
        assertThat(jdbc.queryForObject("SELECT expense_date FROM cash_expenses WHERE id = ?", LocalDate.class, id)).isEqualTo(d[0]);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_audit_log WHERE entity_type = 'EXPENSE' AND action = 'MOVE' AND entity_id = ?",
                Integer.class, id)).isZero();
    }
}
