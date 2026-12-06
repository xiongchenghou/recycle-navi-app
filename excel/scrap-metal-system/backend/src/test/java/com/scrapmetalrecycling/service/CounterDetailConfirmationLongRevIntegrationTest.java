package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.io.InputStream;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 2026-10-07 本番 P0（#594・巻き戻し）: 明細の確認が {@code value too long for type character varying(64)} で 500 になった。
 *
 * <p>原因: {@code counter_detail_confirmations.confirmed_rev} は VARCHAR(64) だが、rev は前端
 * {@code counterDetailsRevision()} の JSON（明細の中身ぜんぶ・何百〜千字・日本語を含む）。既存の試験は
 * "r1" のような短い rev だけで、実物の長さを一度も踏んでいなかった。</p>
 *
 * <p>ここは<b>前端の実関数が作った実物の rev</b>（{@code fixtures/counter-details-revisions.json}・
 * 前端の counterDetailsRevisionFixture.test.ts が「いまの出力と一字も違わない」ことを守る）で、
 * 買取の記録・販売の確認＋署名・同じ版の再送・版が変わった再確認・PC が閉じる、を実 PostgreSQL で通す。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("明細の確認: 実物の長い rev（実 DB・本番 P0 の再発防止）")
class CounterDetailConfirmationLongRevIntegrationTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static JdbcTemplate jdbc;
    private static CounterSessionService sessions;
    private static String purchaseRev, saleRev;
    private UUID device, session;

    private static final CurrentActor OWNER = new CurrentActor(1L, "owner", "担当", "OPERATOR", Set.of());

    @BeforeAll static void database() throws Exception {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 3, 40);
        try (InputStream in = CounterDetailConfirmationLongRevIntegrationTest.class
                .getResourceAsStream("/fixtures/counter-details-revisions.json")) {
            JsonNode fixture = JSON.readTree(in);
            purchaseRev = fixture.get("purchase").asText();
            saleRev = fixture.get("sale").asText();
        }
    }

    @BeforeEach void fixture() {
        jdbc.execute("TRUNCATE counter_sessions,counter_devices,slips CASCADE");
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) "
                        + "VALUES (?,'合成端末','PRIMARY',?,?,?,'ACTIVE',CURRENT_TIMESTAMP,'合成管理者')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32));
    }

    private UUID session(String display) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                        + "created_at,updated_at,expires_at) VALUES (?,?,1,'合成担当','tab','8888','DETAILS','IN_PROGRESS',?,"
                        + "CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+interval '3 minutes')", id, device, display);
        return id;
    }

    private static String saleDisplay(String rev, long total) throws Exception {
        ObjectNode sync = JSON.createObjectNode().put("rev", rev).put("total", total);
        return JSON.createObjectNode().put("mode", "SALE").set("detailsSync", sync).toString();
    }

    private static CounterDetailConfirmations.SaleSignature sig() {
        byte[] png = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n', 1, 2, 3};
        return CounterDetailConfirmations.decodeSignature(Base64.getEncoder().encodeToString(png), 700, 240, 30, 2);
    }

    private int rows(String where) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM counter_detail_confirmations WHERE " + where, Integer.class);
    }

    @Test @DisplayName("前提: 実物の rev は 64 文字を大きく超え、日本語を含む（短い rev の試験では踏めなかった長さ）")
    void fixturesAreReallyLong() {
        assertThat(purchaseRev.length()).isGreaterThan(500);
        assertThat(saleRev.length()).isGreaterThan(500);
        assertThat(purchaseRev).contains("銅くず").contains("¥");
    }

    @Test @DisplayName("買取: 実物の rev で確認が記録できる（本番で 500 になった INSERT）")
    void purchaseRecordsWithRealRev() {
        session = session("{\"mode\":\"PURCHASE\"}");
        CounterDetailConfirmations.recordPurchase(jdbc, session, device, purchaseRev, 1559138L, LocalDateTime.now());
        assertThat(rows("session_id = '" + session + "' AND kind = 'PURCHASE'")).isEqualTo(1);
        assertThat(CounterDetailConfirmations.active(jdbc, session)).isTrue();
        // DB には版そのものではなく 64 文字の指紋が入る
        assertThat(CounterDetailConfirmations.activeRev(jdbc, session)).contains(CounterDetailConfirmations.revFingerprint(purchaseRev));
        assertThat(CounterDetailConfirmations.activeRev(jdbc, session).orElseThrow()).hasSize(64);
    }

    @Test @DisplayName("買取: 同じ実物の rev の重ね打ちは行を増やさない／1 文字違う版は古い確認を捨てて新しい行になる")
    void purchaseSameRevIsIdempotentChangedRevReplaces() {
        session = session("{\"mode\":\"PURCHASE\"}");
        LocalDateTime now = LocalDateTime.now();
        CounterDetailConfirmations.recordPurchase(jdbc, session, device, purchaseRev, 1559138L, now);
        CounterDetailConfirmations.recordPurchase(jdbc, session, device, purchaseRev, 1559138L, now);
        assertThat(rows("session_id = '" + session + "'")).isEqualTo(1);

        String edited = purchaseRev.replace("1,559,138", "1,559,139");   // 合計が 1 円違うだけ
        assertThat(edited).isNotEqualTo(purchaseRev);
        CounterDetailConfirmations.recordPurchase(jdbc, session, device, edited, 1559139L, now);
        assertThat(rows("session_id = '" + session + "' AND invalidated_at IS NOT NULL")).isEqualTo(1);
        assertThat(rows("session_id = '" + session + "' AND closed_at IS NULL AND invalidated_at IS NULL")).isEqualTo(1);
        assertThat(CounterDetailConfirmations.activeRevIs(jdbc, session, edited)).isTrue();
        assertThat(CounterDetailConfirmations.activeRevIs(jdbc, session, purchaseRev)).isFalse();
    }

    @Test @DisplayName("販売: 実物の rev で 確認＋署名 → 同じ版の再確認 → PC が閉じる")
    void saleFullChainWithRealRev() throws Exception {
        session = session(saleDisplay(saleRev, 1715052L));
        sessions.confirmSaleDetails(session, device, saleRev, 1715052L, sig());
        assertThat(CounterDetailConfirmations.active(jdbc, session)).isTrue();
        assertThat(CounterDetailConfirmations.activeRevIs(jdbc, session, saleRev)).isTrue();

        sessions.confirmSaleDetails(session, device, saleRev, 1715052L, sig());   // 重ね打ち
        assertThat(rows("session_id = '" + session + "' AND kind = 'SALE'")).isEqualTo(1);

        sessions.closeIpadFromPc(session, OWNER);
        assertThat(CounterDetailConfirmations.active(jdbc, session)).isFalse();
        assertThat(CounterDetailConfirmations.closed(jdbc, session)).isTrue();
    }

    @Test @DisplayName("販売: 版が変わると確認は古くなり、新しい版で確認し直せる（実物の rev・有効な行は常に 1 つ）")
    void saleReconfirmWithRealRevs() throws Exception {
        session = session(saleDisplay(saleRev, 1715052L));
        sessions.confirmSaleDetails(session, device, saleRev, 1715052L, sig());

        String edited = saleRev.replace("1,715,052", "1,715,053");
        ObjectNode incoming = JSON.createObjectNode().put("mode", "SALE")
                .put("detailsRev", edited).put("detailsTotalYen", 1715053L);
        sessions.updateDisplay(session, incoming.toString());
        assertThat(rows("session_id = '" + session + "' AND invalidated_at IS NOT NULL")).isEqualTo(1);

        sessions.confirmSaleDetails(session, device, edited, 1715053L, sig());
        assertThat(rows("session_id = '" + session + "' AND closed_at IS NULL AND invalidated_at IS NULL")).isEqualTo(1);
        assertThat(CounterDetailConfirmations.activeRevIs(jdbc, session, edited)).isTrue();
        assertThat(CounterDetailConfirmations.activeRevIs(jdbc, session, saleRev)).isFalse();
    }

    @Test @DisplayName("常駐中に PC が同じ実物の rev を再送しても確認は有効のまま（指紋と比べている）")
    void residentResendOfSameRealRevKeepsConfirmation() throws Exception {
        session = session(saleDisplay(saleRev, 1715052L));
        sessions.confirmSaleDetails(session, device, saleRev, 1715052L, sig());
        ObjectNode same = JSON.createObjectNode().put("mode", "SALE")
                .put("detailsRev", saleRev).put("detailsTotalYen", 1715052L);
        sessions.updateDisplay(session, same.toString());
        assertThat(CounterDetailConfirmations.active(jdbc, session)).isTrue();
        assertThat(rows("session_id = '" + session + "' AND invalidated_at IS NOT NULL")).isZero();
    }

    @Test @DisplayName("列の幅の守り: confirmed_rev に書くのは指紋（64 文字）だけ。生の rev を渡す書き方は DB が拒む")
    void columnStillNarrowSoRawRevCannotSneakBack() {
        session = session("{\"mode\":\"PURCHASE\"}");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> jdbc.update(
                "INSERT INTO counter_detail_confirmations (id, session_id, device_id, kind, confirmed_at, confirmed_rev, confirmed_total) "
                        + "VALUES (?,?,?,?,?,?,?)", UUID.randomUUID(), session, device, "PURCHASE", LocalDateTime.now(), purchaseRev, 1L))
                .hasMessageContaining("character varying(64)");
    }
}
