package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 署名を結んだ後に台帳を書き直せなかった行（行は在るが旧い）を数えて補う（監査 2026-11-13 08-swallow P1・総司令 11-13 案 A）。実 DB。
 *
 * <p>判定は「台帳の {@code updated_at} が、受付を結んだ {@code counter_session_slips.attached_at} より前」。
 * 補いは伝票の保存し直しと同じ upsert で、前の内容は V119 のトリガーが追記に残す。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=stale-after-sign-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
class LegalLedgerStaleAfterSignIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("stale_after_sign").withUsername("postgres").withPassword("postgres");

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

    private static final String ADDRESS = "架空県架空市本町1-2-3";
    private static final LocalDate TODAY = LocalDate.now(ZoneId.of("Asia/Tokyo"));

    @BeforeEach
    void clean() {
        jdbc.update("DELETE FROM counter_session_slips");
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
    }

    /** 台帳の行を作り、その行を「旧い住所・updated_at=written」の状態にして、attached に受付を結んだことにする */
    private long slip(String name, boolean test, LocalDateTime written, LocalDateTime attached) {
        long customerId = jdbc.queryForObject("INSERT INTO customers(name, address) VALUES (?, ?) RETURNING id",
                Long.class, name, ADDRESS);
        long slipId = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version,is_test) "
                        + "VALUES (nextval('slip_no_seq'),?::date,?,?, '担当',1,5000,0,'PURCHASE','PRINTED','CASH',0,?) RETURNING id",
                Long.class, TODAY, customerId, name, test);
        ledger.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB, "担当");
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_address = '旧い住所', updated_at = ? WHERE slip_id = ?",
                Timestamp.valueOf(written), slipId);
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("INSERT INTO counter_session_slips(session_id, slip_id, seq, attached_at) VALUES (?, ?, 1, ?)",
                UUID.randomUUID(), slipId, Timestamp.valueOf(attached));
        return slipId;
    }

    /**
     * 結び付けの時刻の基準（いまから 2 時間前・JST）。
     *
     * <p>🔴 <b>今日の 09:00 のような固定の時刻にしない</b>（2026-11-14 01:3x JST の全量で 2 例赤）。
     * 補いは台帳の {@code updated_at} を「いま」で書くので、結び付けが未来（00:00〜09:05 に流すと 09:05 は未来）だと
     * 書き直しても {@code updated_at < attached_at} のままで、旧い行が残って見える。本番の結び付けは
     * 必ず過去の時刻（{@code CounterSessionService} が JST のいまで書く）なので、試験も過去に置く。
     * 2 時間前なら、端点の窓（昨日から）にも 30 日の窓にも必ず入る。</p>
     */
    private static LocalDateTime signedEarlier() {
        return LocalDateTime.now(ZoneId.of("Asia/Tokyo")).minusHours(2).truncatedTo(java.time.temporal.ChronoUnit.MINUTES);
    }

    private int slipNo(long slipId) {
        return jdbc.queryForObject("SELECT slip_no FROM slips WHERE id = ?", Integer.class, slipId);
    }

    private String address(long slipId) {
        return jdbc.queryForObject("SELECT counterparty_address FROM slip_legal_ledger WHERE slip_id = ?", String.class, slipId);
    }

    @Test
    @DisplayName("🔴 結んだ後に書き直せなかった行だけ数え、補うと主档の内容で書き直し、前の内容と「誰が」を追記に残す")
    void countsOnlyStaleRowsAndRewritesThem() {
        LocalDateTime t = signedEarlier();
        long stale = slip("架空 旧台帳", false, t, t.plusMinutes(5));
        long fresh = slip("架空 済み", false, t.plusMinutes(10), t.plusMinutes(5));      // 結んだ後に書き直せている
        long old = slip("架空 窓の外", false, t.minusDays(40), t.minusDays(40).plusMinutes(5));
        long test = slip("架空 試験", true, t, t.plusMinutes(5));

        SlipLegalLedgerService.StaleAfterSign preview = ledger.staleAfterSign(TODAY.minusDays(30), false);
        assertThat(preview.count()).as("母数: 窓の中で旧いのは 1 行だけ（済み・窓の外・試験は当たらない）").isEqualTo(1);
        assertThat(preview.slipNos()).containsExactly(slipNo(stale));
        assertThat(preview.rows()).as("画面の一覧は番号と結んだ時刻だけ")
                .containsExactly(new SlipLegalLedgerService.StaleAfterSignRow(slipNo(stale), t.plusMinutes(5)));
        assertThat(address(stale)).as("数えるだけでは書かない").isEqualTo("旧い住所");

        SlipLegalLedgerService.StaleAfterSign done = ledger.staleAfterSign(TODAY.minusDays(30), true);
        assertThat(done.rewritten()).isEqualTo(1);
        assertThat(done.remaining()).isZero();
        assertThat(done.rows()).as("書き直した後の一覧は「まだ当たる行」＝空").isEmpty();
        assertThat(address(stale)).isEqualTo(ADDRESS);
        assertThat(jdbc.queryForList("SELECT c.changed_by FROM slip_legal_ledger_changes c "
                        + " JOIN slip_legal_ledger l ON l.id = c.ledger_id WHERE l.slip_id = ?", String.class, stale))
                .containsExactly(SlipLegalLedgerService.STALE_AFTER_SIGN_ACTOR);
        assertThat(List.of(address(fresh), address(old), address(test))).as("当たらない行は触らない")
                .containsOnly("旧い住所");
        assertThat(ledger.staleAfterSign(TODAY.minusDays(30), false).count()).as("2 回目は 0 件").isZero();
    }

    /** 販売の受付（display_json の mode=SALE）を作り、その伝票の結び付きをこの受付に付け替える */
    private void attachToSaleSession(long slipId) {
        UUID device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) "
                        + "VALUES (?,'架空端末','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'架空管理者')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32));
        UUID session = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                        + "created_at,updated_at,expires_at) VALUES (?,?,1,'架空担当','tab','8888','PROFILE','IN_PROGRESS',?,"
                        + "CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP + interval '3 minutes')",
                session, device, "{\"mode\":\"SALE\"}");
        jdbc.update("UPDATE counter_session_slips SET session_id = ? WHERE slip_id = ?", session, slipId);
    }

    @Test
    @DisplayName("🔴 販売の受付は結んだ後に台帳を書き直さない（attach-slip が何もしない）ので、旧いと数えない・補わない（A #1654 RETURN）")
    void saleSessionsAreNotStale() {
        LocalDateTime t = signedEarlier();
        long sale = slip("架空 販売", false, t, t.plusMinutes(5));
        attachToSaleSession(sale);
        long purchase = slip("架空 買取", false, t, t.plusMinutes(5));

        SlipLegalLedgerService.StaleAfterSign preview = ledger.staleAfterSign(TODAY.minusDays(30), false);
        assertThat(preview.slipNos()).as("買取の受付だけが当たる").containsExactly(slipNo(purchase));
        ledger.staleAfterSign(TODAY.minusDays(30), true);
        assertThat(address(sale)).as("販売の行を「署名後の書き直し」の名で書き換えない").isEqualTo("旧い住所");
        assertThat(address(purchase)).isEqualTo(ADDRESS);
    }

    @Test
    @DisplayName("受付の行が見つからない結び付きは、伝票の区分が販売なら数えない（受付の型が判らないときの倒し方）")
    void missingSessionFallsBackToSlipType() {
        LocalDateTime t = signedEarlier();
        long sale = slip("架空 受付なし販売", false, t, t.plusMinutes(5));
        jdbc.update("UPDATE slips SET slip_type = 'SALE' WHERE id = ?", sale);

        assertThat(ledger.staleAfterSign(TODAY.minusDays(30), false).count()).isZero();
    }

    @Test
    @DisplayName("補いで出どころ（EXCEL など）を書き換えない")
    void keepsTheRowsOrigin() {
        LocalDateTime t = signedEarlier();
        long stale = slip("架空 エクセル", false, t, t.plusMinutes(5));
        jdbc.update("UPDATE slip_legal_ledger SET origin = 'EXCEL', updated_at = ? WHERE slip_id = ?", Timestamp.valueOf(t), stale);

        ledger.staleAfterSign(TODAY.minusDays(30), true);

        assertThat(jdbc.queryForObject("SELECT origin FROM slip_legal_ledger WHERE slip_id = ?", String.class, stale))
                .isEqualTo("EXCEL");
        assertThat(address(stale)).isEqualTo(ADDRESS);
    }

    @Test
    @DisplayName("HTTP: 管理者は数えて補える・操作員は 403")
    void endpointsAreAdminOnly() throws Exception {
        LocalDateTime t = signedEarlier();
        long stale = slip("架空 口", false, t, t.plusMinutes(5));
        String from = TODAY.minusDays(1).toString();

        mvc.perform(get("/legal-ledger/stale-after-sign").param("from", from).requestAttr("role", "ADMIN"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.count").value(1))
                .andExpect(jsonPath("$.slipNos[0]").value(slipNo(stale)))
                .andExpect(jsonPath("$.rows[0].slipNo").value(slipNo(stale)))
                .andExpect(jsonPath("$.rows[0].attachedAt").value(org.hamcrest.Matchers.startsWith(t.plusMinutes(5).toLocalDate().toString())))
                .andExpect(jsonPath("$.rows[0].length()").value(2));  // 客の資料（名前・住所など）は返さない
        mvc.perform(post("/legal-ledger/refresh-stale-after-sign").param("from", from).requestAttr("role", "OPERATOR"))
                .andExpect(status().isForbidden());
        assertThat(address(stale)).isEqualTo("旧い住所");
        mvc.perform(post("/legal-ledger/refresh-stale-after-sign").param("from", from).requestAttr("role", "ADMIN"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.rewritten").value(1))
                .andExpect(jsonPath("$.remaining").value(0))
                .andExpect(jsonPath("$.rows.length()").value(0));
        mvc.perform(get("/legal-ledger/stale-after-sign").param("from", "2026/11/01").requestAttr("role", "ADMIN"))
                .andExpect(status().isBadRequest());
    }
}
