package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 振込先を法定台帳へ記録する（BOARD #42・V127・施行規則 10 条・大王 2026-09-27 問答卡）。実 DB。
 *
 * <p>支払（振込）を登録 → 配分した伝票の台帳に「銀行 支店 種別 口座番号 名義」が入る。取り消すと外れて、
 * 前の値が追記に残る（施行規則 8 条 3 項・V119 のトリガー）。同じ客の 2 回目は前回の振込先を返す。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=transfer-account-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
class TransferAccountIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("transfer_account").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired SlipLegalLedgerService ledger;

    private static final String ACCOUNT = "架空銀行 厚木支店 普通 1234567 ゾクキ タロウ";

    private long[] slipWithPayable(String customerName, long amount) {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        long customerId = jdbc.queryForObject("INSERT INTO customers(name) VALUES (?) RETURNING id", Long.class, customerName);
        long slipId = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (nextval('slip_no_seq'),?::date,?,?, '担当',1,?,0,'PURCHASE','LEDGER_CONFIRMED','TRANSFER',0) RETURNING id",
                Long.class, today, customerId, customerName, amount);
        long payableId = jdbc.queryForObject("INSERT INTO purchase_payables(slip_id,customer_id,customer_name,"
                        + "due_date,amount,paid_amount,status) VALUES (?,?,?,?,?,0,'UNPAID') RETURNING id",
                Long.class, slipId, customerId, customerName, today, amount);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "担当");
        return new long[]{customerId, slipId, payableId};
    }

    private String pay(long customerId, long payableId, long amount, String number, String holder) throws Exception {
        String body = """
                {"customerId": %d, "method": "TRANSFER", "amount": %d,
                 "bankName": "架空銀行", "bankBranch": "厚木支店", "accountType": "普通",
                 "accountNumber": "%s", "accountHolder": "%s",
                 "allocations": [{"payableId": %d, "amount": %d}]}
                """.formatted(customerId, amount, number, holder, payableId, amount);
        return mvc.perform(post("/payables/payments").requestAttr("operatorName", "経理 担当")
                        .requestAttr("role", "ADMIN").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
    }

    private String ledgerAccount(long slipId) {
        return jdbc.queryForObject("SELECT transfer_account FROM slip_legal_ledger WHERE slip_id = ?", String.class, slipId);
    }

    private List<Map<String, Object>> changes(long slipId) {
        return jdbc.queryForList("SELECT c.changed_by, c.changes::text AS changes FROM slip_legal_ledger_changes c "
                + " JOIN slip_legal_ledger l ON l.id = c.ledger_id WHERE l.slip_id = ? ORDER BY c.id", slipId);
    }

    @Test
    @DisplayName("🔴 振込で払うと台帳に振込先（全桁）が入り、取り消すと外れて前の値が追記に残る")
    void transferIsRecordedOnTheLedgerAndVoidLeavesHistory() throws Exception {
        long[] ids = slipWithPayable("架空 振込太郎", 80_000);
        assertThat(ledgerAccount(ids[1])).as("母数: 台帳の行が在り、払う前は空").isNull();

        String res = pay(ids[0], ids[2], 80_000, "1234567", "ゾクキ タロウ");
        long paymentId = Long.parseLong(res.replaceAll("(?s).*\"id\"\\s*:\\s*(\\d+).*", "$1"));
        assertThat(ledgerAccount(ids[1])).isEqualTo(ACCOUNT);
        assertThat(changes(ids[1])).as("空が埋まっただけ（未払 → 支払）は記録の完成なので追記しない").isEmpty();

        // 伝票を保存し直しても（台帳の upsert）振込先は消えない —— 支払記録から毎回作り直す
        ledger.upsertFor(ids[1], SlipLegalLedgerService.Origin.WEB, "担当");
        assertThat(ledgerAccount(ids[1])).isEqualTo(ACCOUNT);

        mvc.perform(post("/payables/payments/" + paymentId + "/void").requestAttr("operatorName", "経理 担当")
                .requestAttr("role", "ADMIN")).andExpect(status().isOk());
        assertThat(ledgerAccount(ids[1])).as("取り消した振込は台帳から外れる").isNull();
        List<Map<String, Object>> c = changes(ids[1]);
        assertThat(c).as("前の振込先は追記に残る（施行規則 8 条 3 項）").hasSize(1);
        assertThat(c.get(0).get("changes").toString()).contains("transfer_account").contains("1234567");
        assertThat(c.get(0).get("changed_by")).isEqualTo("経理 担当");
    }

    @Test
    @DisplayName("🔴 V127 でトリガー関数を書き直しても、V119 からの欄（例: 品目・支払方法）の追記は残る")
    void oldColumnsStillLeaveHistoryAfterTheTriggerIsReplaced() {
        long[] ids = slipWithPayable("架空 旧欄", 3_000);
        String before = jdbc.queryForObject("SELECT item_summary FROM slip_legal_ledger WHERE slip_id = ?", String.class, ids[1]);
        jdbc.update("UPDATE slip_legal_ledger SET item_summary = '差し替え', payment_method = 'CASH' WHERE slip_id = ?", ids[1]);
        List<Map<String, Object>> c = changes(ids[1]);
        assertThat(c).as("1 回の UPDATE で 1 行").hasSize(1);
        assertThat(c.get(0).get("changes").toString()).contains("payment_method").contains("TRANSFER");
        if (before != null) assertThat(c.get(0).get("changes").toString()).contains("item_summary");
    }

    @Test
    @DisplayName("同じ客の 2 回目は前回の振込先を返す（無ければ 204）")
    void lastTransferAccountIsTheLatestActiveOne() throws Exception {
        long[] ids = slipWithPayable("架空 二回目", 10_000);
        mvc.perform(get("/payables/customers/" + ids[0] + "/last-transfer-account")).andExpect(status().isNoContent());
        pay(ids[0], ids[2], 4_000, "1111111", "ニカイメ イチ");
        pay(ids[0], ids[2], 6_000, "2222222", "ニカイメ ニ");
        mvc.perform(get("/payables/customers/" + ids[0] + "/last-transfer-account"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accountNumber").value("2222222"))
                .andExpect(jsonPath("$.accountHolder").value("ニカイメ ニ"))
                .andExpect(jsonPath("$.bankBranch").value("厚木支店"))
                .andExpect(jsonPath("$.accountType").value("普通"));
        // 2 回に分けて払った伝票の台帳は、最新の振込先
        assertThat(ledgerAccount(ids[1])).isEqualTo("架空銀行 厚木支店 普通 2222222 ニカイメ ニ");
    }

    @Test
    @DisplayName("🔴 振込は振込先の 5 欄が必須（欠けたら 400・何も書かない）")
    void transferWithoutAccountIsRefused() throws Exception {
        long[] ids = slipWithPayable("架空 欠け", 5_000);
        mvc.perform(post("/payables/payments").requestAttr("operatorName", "経理 担当").requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON).content("""
                                {"customerId": %d, "method": "TRANSFER", "amount": 5000, "bankName": "架空銀行",
                                 "bankBranch": "厚木支店", "accountType": "普通", "accountNumber": "12-34", "accountHolder": "カケ"}
                                """.formatted(ids[0])))
                .andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payments WHERE customer_id = ?",
                Integer.class, ids[0])).isZero();
    }
}
