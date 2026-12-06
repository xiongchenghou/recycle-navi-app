package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.PhoneSearchAuditService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 電話で探した監査（裁定 210〔仮番〕）を実 HTTP 層と実 DB で。認証フィルタは切り、操作員は request 属性で渡す
 * （{@code PcTraceIntegrationTest} と同じ組み方）。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production"
})
@AutoConfigureMockMvc
@DisplayName("統合: 電話で探した監査（1 操作 1 行・番号を残さない・失敗で止めない・90 日）")
class PhoneSearchAuditIntegrationTest {

    private static final String PHONE = "09087654321";

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired PhoneSearchAuditService service;
    @Autowired PlatformTransactionManager tx;

    private long operatorId;

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM phone_search_audit");
        jdbc.update("DELETE FROM operators WHERE login_code = 'phone-audit-op'");
        operatorId = jdbc.queryForObject("INSERT INTO operators (name, login_code, role, active) "
                + "VALUES ('監査 太郎','phone-audit-op','OPERATOR',TRUE) RETURNING id", Long.class);
    }

    private MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder b) {
        return b.requestAttr("operatorId", operatorId).requestAttr("role", "OPERATOR");
    }

    private MockHttpServletRequestBuilder history(String page, String size) {
        return as(get("/slips/search").param("dateFrom", "2026-11-01").param("dateTo", "2026-11-06")
                .param("page", page).param("size", size));
    }

    private MockHttpServletRequestBuilder customers(String name, String page, String size) {
        return as(get("/customers/search").param("name", name).param("page", page).param("size", size));
    }

    private int rows() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM phone_search_audit", Integer.class);
    }

    @Test
    @DisplayName("取引履歴を電話で探すと 1 行: 誰・JST の時刻・画面。行のどこにも番号は無い（0 件でも記す）")
    void historyPhoneSearchWritesOneRowWithoutThePhone() throws Exception {
        mvc.perform(history("1", "20").param("phone", "090-8765-4321")).andExpect(status().isOk());

        assertThat(rows()).isEqualTo(1);
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM phone_search_audit");
        assertThat(row.keySet()).as("列を足すときは番号を持たないことを確かめ直す")
                .containsExactlyInAnyOrder("id", "operator_id", "operator_login_code", "screen", "searched_at");
        assertThat(row.get("operator_id")).isEqualTo(operatorId);
        assertThat(row.get("operator_login_code")).isEqualTo("phone-audit-op");
        assertThat(row.get("screen")).isEqualTo("HISTORY");
        assertThat(row.toString()).doesNotContain(PHONE).doesNotContain("4321");
        LocalDateTime at = ((java.sql.Timestamp) row.get("searched_at")).toLocalDateTime();
        assertThat(Duration.between(at, LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE)).abs())
                .as("JST の壁時計（DB の DEFAULT なら UTC で 9 時間ずれる）").isLessThan(Duration.ofMinutes(5));
    }

    @Test
    @DisplayName("取引履歴: 非電話・2 頁目・size=1・統計の帯は記さない")
    void historyOtherRequestsWriteNothing() throws Exception {
        mvc.perform(history("1", "20").param("customerName", "田中")).andExpect(status().isOk());
        mvc.perform(history("2", "20").param("phone", PHONE)).andExpect(status().isOk());
        mvc.perform(history("1", "1").param("phone", PHONE)).andExpect(status().isOk());
        mvc.perform(as(get("/slips/search/summary").param("dateFrom", "2026-11-01").param("dateTo", "2026-11-06")
                .param("phone", PHONE))).andExpect(status().isOk());
        assertThat(rows()).isZero();
    }

    @Test
    @DisplayName("取引履歴: 検索が 400（桁が足りない）なら記さない")
    void historyRejectedSearchWritesNothing() throws Exception {
        mvc.perform(history("1", "20").param("phone", "090")).andExpect(status().isBadRequest());
        assertThat(rows()).isZero();
    }

    @Test
    @DisplayName("顧客一覧を電話で探すと 1 行（画面は CUSTOMER_LIST・番号なし）")
    void customerListPhoneSearchWritesOneRow() throws Exception {
        mvc.perform(customers("090-8765-4321", "1", "20")).andExpect(status().isOk());

        assertThat(rows()).isEqualTo(1);
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM phone_search_audit");
        assertThat(row.get("screen")).isEqualTo("CUSTOMER_LIST");
        assertThat(row.get("operator_login_code")).isEqualTo("phone-audit-op");
        assertThat(row.toString()).doesNotContain(PHONE).doesNotContain("4321");
    }

    @Test
    @DisplayName("顧客一覧: 非電話・2 頁目・size=1・q の旧経路（開単の候補）は記さない")
    void customerListOtherRequestsWriteNothing() throws Exception {
        mvc.perform(customers("田中", "1", "20")).andExpect(status().isOk());
        mvc.perform(customers("T1234567890123", "1", "20")).andExpect(status().isOk());
        mvc.perform(customers(PHONE, "2", "20")).andExpect(status().isOk());
        mvc.perform(customers(PHONE, "1", "1")).andExpect(status().isOk());
        mvc.perform(as(get("/customers/search").param("q", PHONE).param("page", "0").param("size", "20")))
                .andExpect(status().isOk());
        assertThat(rows()).isZero();
    }

    @Test
    @DisplayName("🔴 監査の表が壊れていても、両方の検索は同じ結果を返す（営業を止めない）")
    void brokenAuditTableNeverBlocksSearch() throws Exception {
        jdbc.execute("ALTER TABLE phone_search_audit RENAME TO phone_search_audit_gone");
        try {
            mvc.perform(history("1", "20").param("phone", PHONE))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0));
            mvc.perform(customers(PHONE, "1", "20"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0));
        } finally {
            jdbc.execute("ALTER TABLE phone_search_audit_gone RENAME TO phone_search_audit");
        }
        assertThat(rows()).isZero();
    }

    @Test
    @DisplayName("読み取り専用の取引の中から呼ばれても、監査は取引の外で確定する（巻き戻らない・取引を壊さない）")
    void writeIsIndependentOfACallersReadOnlyTransaction() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setAttribute("operatorId", operatorId);
        TransactionTemplate readOnly = new TransactionTemplate(tx);
        readOnly.setReadOnly(true);

        readOnly.executeWithoutResult(status -> {
            service.recordHistorySearch(PHONE, 1, 20, request);
            status.setRollbackOnly();
        });

        assertThat(rows()).isEqualTo(1);
    }

    @Test
    @DisplayName("90 日を過ぎた行は消え、90 日以内の行は残る")
    void purgeKeepsNinetyDays() {
        // 秒へ丸める: Linux の時計はナノ秒まで返すが、PostgreSQL の TIMESTAMP はマイクロ秒で読み戻すので比べると割れる
        LocalDateTime now = LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE).truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        String insert = "INSERT INTO phone_search_audit (operator_id, screen, searched_at) VALUES (?, 'HISTORY', ?)";
        jdbc.update(insert, operatorId, java.sql.Timestamp.valueOf(now.minusDays(91)));
        jdbc.update(insert, operatorId, java.sql.Timestamp.valueOf(now.minusDays(89)));

        service.purgeExpired();

        List<java.sql.Timestamp> left = jdbc.queryForList("SELECT searched_at FROM phone_search_audit", java.sql.Timestamp.class);
        assertThat(left).containsExactly(java.sql.Timestamp.valueOf(now.minusDays(89)));
    }
}
