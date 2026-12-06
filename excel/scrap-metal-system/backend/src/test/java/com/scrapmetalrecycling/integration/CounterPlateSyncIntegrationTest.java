package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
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
import java.time.LocalDateTime;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 車牌は PC でも iPad でも入れられる（大王 2026-09-27 09:3x「要方便两边录入」）。実 DB で確かめる。
 *
 * <p>正本は受付の {@code display_json} の 3 鍵。両側とも<b>自分が打った格だけ</b>を送り、
 * サーバが受け取った順に上書きする（最後の一回が勝つ）。どちらが最後に書いたかは {@code plateSync} に残す。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
class CounterPlateSyncIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("plate_sync_test").withUsername("test").withPassword("test");

    private static final ObjectMapper JSON = new ObjectMapper();
    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private UUID deviceId;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, code_lookup, status, "
                        + "issued_at, issued_by) VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
    }

    @Test
    @DisplayName("PC が打った格だけが変わり、明細などほかの鍵は残る。誰が最後に書いたかも残る")
    void 操作員の車牌だけを差し替える() throws Exception {
        UUID s = liveSession("{\"plateNo\":\"1234\",\"items\":[{\"name\":\"上銅\"}],\"plateRegion\":\"横浜\"}");

        sessions.updatePlate(s, null, Map.of("plateRegion", "品川", "plateClass", "300"));

        JsonNode d = display(s);
        assertThat(d.path("plateRegion").asText()).isEqualTo("品川");
        assertThat(d.path("plateClass").asText()).isEqualTo("300");
        assertThat(d.path("plateNo").asText()).isEqualTo("1234");
        assertThat(d.path("items").size()).as("明細は動かさない").isEqualTo(1);
        assertThat(d.path("plateSync").path("by").asText()).isEqualTo("OPERATOR");
        assertThat(d.path("plateSync").path("rev").asInt()).isEqualTo(1);
    }

    @Test
    @DisplayName("客が iPad で打った格: 端末が違えば書けない。書けたら最後の一回として残り、無操作の期限も延びる")
    void 客の車牌は自分の端末からだけ() throws Exception {
        UUID s = liveSession("{\"plateNo\":\"1234\"}");
        jdbc.update("UPDATE counter_sessions SET expires_at = ? WHERE id = ?", LocalDateTime.now().plusSeconds(30), s);

        assertThatThrownBy(() -> sessions.updatePlate(s, UUID.randomUUID(), Map.of("plateKana", "あ")))
                .isInstanceOf(ResourceNotFoundException.class);

        sessions.updatePlate(s, null, Map.of("plateKana", "い"));
        sessions.updatePlate(s, deviceId, Map.of("plateKana", "あ"));

        sessions.updatePlate(s, null, Map.of("plateRegion", "品川"));
        JsonNode d = display(s);
        assertThat(d.path("plateSync").path("who").path("plateKana").asText())
                .as("格ごとに最後に書いた側を残す（別の格を相手が書いても消えない）").isEqualTo("CUSTOMER");
        assertThat(d.path("plateSync").path("who").path("plateRegion").asText()).isEqualTo("OPERATOR");
        sessions.updatePlate(s, deviceId, Map.of("plateKana", "う"));
        d = display(s);
        assertThat(d.path("plateKana").asText()).as("最後の一回が勝つ").isEqualTo("う");
        assertThat(d.path("plateSync").path("by").asText()).isEqualTo("CUSTOMER");
        assertThat(d.path("plateSync").path("rev").asInt()).isEqualTo(4);
        assertThat(jdbc.queryForObject("SELECT expires_at FROM counter_sessions WHERE id = ?", LocalDateTime.class, s))
                .as("客の操作で期限が延びる").isAfter(LocalDateTime.now().plusMinutes(1));
    }

    @Test
    @DisplayName("値が変わらない送信では版を進めない（両側が同じ値を送り返しても揺れない）")
    void 同じ値なら版を進めない() throws Exception {
        UUID s = liveSession("{}");
        sessions.updatePlate(s, null, Map.of("plateRegion", "品川"));
        sessions.updatePlate(s, deviceId, Map.of("plateRegion", "品川"));

        JsonNode d = display(s);
        assertThat(d.path("plateSync").path("rev").asInt()).isEqualTo(1);
        assertThat(d.path("plateSync").path("by").asText()).as("先に書いた側のまま").isEqualTo("OPERATOR");
    }

    @Test
    @DisplayName("🔴 明細を送る（全体の差し替え）は、車牌の正本を古い値で上書きしない")
    void 明細の送信で車牌を巻き戻さない() throws Exception {
        UUID s = liveSession("{\"plateRegion\":\"横浜\"}");
        sessions.updatePlate(s, deviceId, Map.of("plateRegion", "品川"));

        // PC はまだ客の「品川」を取り込む前に、古い「横浜」を積んで明細を送った
        sessions.updateDisplay(s, "{\"plateRegion\":\"横浜\",\"items\":[{\"name\":\"込銅\"}]}");

        JsonNode d = display(s);
        assertThat(d.path("plateRegion").asText()).isEqualTo("品川");
        assertThat(d.path("items").size()).isEqualTo(1);
        assertThat(d.path("plateSync").path("by").asText()).isEqualTo("CUSTOMER");
    }

    @Test
    @DisplayName("車牌の窓を一度も使っていない受付では、明細の送信が今までどおり車牌も運ぶ（旧い PC と互換）")
    void 車牌の窓を使っていなければ今までどおり() throws Exception {
        UUID s = liveSession("{\"plateRegion\":\"横浜\"}");
        sessions.updateDisplay(s, "{\"plateRegion\":\"品川\"}");
        assertThat(display(s).path("plateRegion").asText()).isEqualTo("品川");
    }

    @Test
    @DisplayName("空にした格は鍵ごと消す。車牌以外の鍵は送っても書けない。形の違う値は断る")
    void 形と範囲を守る() throws Exception {
        UUID s = liveSession("{\"plateRegion\":\"品川\",\"total\":\"¥1,000\"}");

        sessions.updatePlate(s, null, Map.of("plateRegion", "", "total", "¥0"));

        JsonNode d = display(s);
        assertThat(d.has("plateRegion")).as("空は消す").isFalse();
        assertThat(d.path("total").asText()).as("車牌以外は書けない").isEqualTo("¥1,000");
        assertThatThrownBy(() -> sessions.updatePlate(s, null, Map.of("plateClass", "ABCD")))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("PC の受付条は車牌の正本・版・最後に書いた側だけを読める（明細など display の他の鍵は渡さない）")
    void PCは車牌の正本を読める() {
        UUID s = liveSession("{\"items\":[{\"name\":\"上銅\"}],\"plateRegion\":\"横浜\"}");
        assertThat(sessions.find(s).orElseThrow().plate()).as("窓を使っていなければ無い").isNull();

        sessions.updatePlate(s, deviceId, Map.of("plateClass", "330"));

        var plate = sessions.find(s).orElseThrow().plate();
        assertThat(plate.region()).isEqualTo("横浜");
        assertThat(plate.plateClass()).isEqualTo("330");
        assertThat(plate.kana()).isNull();
        assertThat(plate.rev()).isEqualTo(1);
        assertThat(plate.by()).isEqualTo("CUSTOMER");
        assertThat(plate.who()).containsEntry("plateClass", "CUSTOMER").doesNotContainKey("plateRegion");
        assertThat(sessions.findLiveByTab("tab-1")).extracting(r -> r.plate().plateClass()).containsExactly("330");
    }

    @Test
    @DisplayName("🔴 職業も同じ窓で両側から書ける（大王 2026-09-27・草稿 K）。40 字まで・格ごとの書き手も残る・PC が読める")
    void 職業も両側から書ける() throws Exception {
        UUID s = liveSession("{}");
        sessions.updatePlate(s, null, Map.of("occupation", "会社員"));
        sessions.updatePlate(s, deviceId, Map.of("occupation", "自営業"));

        JsonNode d = display(s);
        assertThat(d.path("occupation").asText()).isEqualTo("自営業");
        assertThat(d.path("plateSync").path("who").path("occupation").asText()).isEqualTo("CUSTOMER");
        var plate = sessions.find(s).orElseThrow().plate();
        assertThat(plate.occupation()).isEqualTo("自営業");
        assertThat(plate.who()).containsEntry("occupation", "CUSTOMER");
        assertThatThrownBy(() -> sessions.updatePlate(s, null, Map.of("occupation", "あ".repeat(41))))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("🔴 両側で書いた職業は、PC が職業を含まない全体（明細を送る）を送っても消えない —— display にも台帳の読みにも残る")
    void 明細を送っても職業は残る() throws Exception {
        UUID s = liveSession("{}");
        sessions.updatePlate(s, null, Map.of("occupation", "会社員"));
        sessions.updateDisplay(s, "{\"items\":[{\"name\":\"込銅\"}]}");

        JsonNode d = display(s);
        assertThat(d.path("items").get(0).path("name").asText()).isEqualTo("込銅");
        assertThat(d.path("occupation").asText()).isEqualTo("会社員");
        assertThat(d.path("plateSync").path("who").path("occupation").asText()).isEqualTo("OPERATOR");
        assertThat(SlipLegalLedgerService.syncedOccupation(d.toString())).isEqualTo("会社員");
    }

    @Test
    @DisplayName("終わった受付には書けない")
    void 終わった受付には書けない() {
        UUID s = liveSession("{}");
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED' WHERE id = ?", s);
        assertThatThrownBy(() -> sessions.updatePlate(s, null, Map.of("plateRegion", "品川")))
                .isInstanceOf(ResourceNotFoundException.class);
    }

    // ── 再読込で「受け取った・まだ伝票に結び付いていない」受付を見失わない（0 の決定 2026-09-27・#389 の後）──

    private UUID collected(String tab, java.time.LocalDateTime collectedAt) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, pc_tab_key, plate_no, step, status,
                   submitted_json, signed_at, submitted_at, collected_at, created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', ?, '4444', 'DONE', 'COMPLETED', '{}', ?, ?, ?, ?, ?, ?)
                """, id, deviceId, tab, collectedAt, collectedAt, collectedAt, collectedAt, collectedAt,
                collectedAt.plusMinutes(3));
        return id;
    }

    @Test
    @DisplayName("🔴 受け取ったがまだ伝票に結び付いていない受付は、タブの受付一覧に残る（再読込しても保存で結べる）")
    void 受け取り済みで未結び付けの受付は残る() {
        java.time.LocalDateTime now = java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));
        UUID s = collected("tab-9", now.minusMinutes(2));
        assertThat(sessions.findLiveByTab("tab-9")).extracting(r -> r.id()).containsExactly(s);
        assertThat(sessions.findLiveByTab("different-tab")).isEmpty();
    }

    @Test
    @DisplayName("伝票に結び付いた受付・古い（12 時間より前に受け取った）受付は残さない（捨てられた受付が毎回戻らない）")
    void 結び付いた受付と古い受付は残さない() {
        java.time.LocalDateTime now = java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));
        UUID attached = collected("tab-9", now.minusMinutes(2));
        long slip = jdbc.queryForObject("INSERT INTO slips(slip_no, customer_name, status, slip_type, total_amount, tax_amount, "
                + "total_net_weight, transaction_date) VALUES (900900, '架空', 'SAVED', 'PURCHASE', 1000, 0, 10, CURRENT_DATE) RETURNING id", Long.class);
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) VALUES (?, ?, 1, ?)", attached, slip, now);
        collected("tab-9", now.minusHours(13));
        assertThat(sessions.findLiveByTab("tab-9")).isEmpty();
    }

    @Test
    @DisplayName("保存済み伝票はlive復元せず専用回执だけ読める。別伝票・旧確認へは戻らない")
    void 保存済み伝票の回执は同じ伝票の最新受付だけ() {
        java.time.LocalDateTime now = java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));
        UUID old = collected("receipt-tab", now.minusMinutes(2));
        long slip = jdbc.queryForObject("INSERT INTO slips(slip_no, customer_name, status, slip_type, total_amount, tax_amount, "
                + "total_net_weight, transaction_date) VALUES (900901, '架空', 'SAVED', 'PURCHASE', 1000, 0, 10, CURRENT_DATE) RETURNING id", Long.class);
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) VALUES (?, ?, 1, ?)", old, slip, now);
        jdbc.update("UPDATE counter_sessions SET details_confirmed_at = ?, display_json = ? WHERE id = ?", now,
                "{\"detailsSync\":{\"rev\":\"r1\",\"total\":1000,\"confirmedRev\":\"r1\",\"confirmedTotal\":1000}}", old);
        assertThat(sessions.findLiveByTab("receipt-tab")).isEmpty();
        CounterSessionService.DetailsReceipt receipt = sessions.findDetailsReceipt(slip).orElseThrow();
        assertThat(receipt.slipId()).isEqualTo(slip);
        assertThat(receipt.id()).isEqualTo(old);
        assertThat(receipt.detailsConfirmedAt()).isNotNull();
        assertThat(receipt.details().confirmedRev()).isEqualTo("r1");
        assertThat(receipt.details().confirmedTotal()).isEqualTo(1000L);
        assertThat(sessions.findDetailsReceipt(-1L)).isEmpty();
        assertThat(sessions.findDetailsReceipt(slip + 999999)).isEmpty();

        // 新しい関連受付が未確認なら、古い確認を選び直さない。旧slip_id経路も互換で読む。
        UUID newer = collected("receipt-tab", now);
        jdbc.update("UPDATE counter_sessions SET slip_id = ?, status = 'IN_PROGRESS' WHERE id = ?", slip, newer);
        CounterSessionService.DetailsReceipt latest = sessions.findDetailsReceipt(slip).orElseThrow();
        assertThat(latest.id()).isEqualTo(newer);
        assertThat(latest.status()).isEqualTo("IN_PROGRESS");
        assertThat(latest.detailsConfirmedAt()).isNull();
    }

    @Test
    @DisplayName("🔴 伝票を消した（新規・リセット）ら、受け取ったが結び付いていない受付をタブから放す —— 次の客の伝票へ結ばない（記録は残す）")
    void 伝票を消したら受け取り済みの受付をタブから放す() {
        java.time.LocalDateTime now = java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));
        UUID s = collected("tab-9", now.minusMinutes(1));

        assertThat(sessions.releaseFromTab(s)).isTrue();

        assertThat(sessions.findLiveByTab("tab-9")).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_sessions WHERE id = ?", Integer.class, s)).isEqualTo(1);
    }

    @Test
    @DisplayName("まだ客が触っている受付・既に伝票に結び付いた受付は放さない")
    void 進行中と結び付いた受付は放さない() {
        UUID live = liveSession("{}");
        assertThat(sessions.releaseFromTab(live)).isFalse();
        assertThat(sessions.findLiveByTab("tab-1")).extracting(r -> r.id()).contains(live);
    }

    @Test
    @DisplayName("復元した法人受付は所属と今回の人を照合して担当者へ戻す。IDなし・他社・別人は会社枠へ落とさない")
    void 法人復元の証件は担当者だけへ() {
        long company = jdbc.queryForObject("INSERT INTO customers(name, customer_kind) VALUES ('架空回収会社', 'CORPORATE') RETURNING id", Long.class);
        long other = jdbc.queryForObject("INSERT INTO customers(name, customer_kind) VALUES ('架空別会社', 'CORPORATE') RETURNING id", Long.class);
        long contact = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id, name, birth_date, created_at, updated_at) VALUES (?, '架空担当', '1990-01-02', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING id", Long.class, company);
        long foreign = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id, name, created_at, updated_at) VALUES (?, '架空担当', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING id", Long.class, other);
        UUID id = collected("corp-restore", LocalDateTime.now());
        String declared = "{\"declared\":{\"party\":\"CORPORATE\",\"contact\":{\"id\":" + contact
                + ",\"name\":\"架空担当\",\"birthDate\":\"1990-01-02\"}}}";
        jdbc.update("UPDATE counter_sessions SET customer_id = ?, submitted_json = ? WHERE id = ?", company, declared, id);
        assertThat(sessions.resolveHandoverContact(id, null)).isEqualTo(contact);
        assertThat(sessions.resolveHandoverContact(id, contact)).isEqualTo(contact);
        long sameNameOtherContact = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id, name, birth_date, created_at, updated_at) VALUES (?, '架空担当', '1990-01-02', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING id", Long.class, company);
        String legacyDeclared = "{\"declared\":{\"contact\":{\"name\":\"架空担当\",\"birthDate\":\"1990-01-02\"}}}";
        String persistedDisplay = "{\"partyKind\":\"CORPORATE\",\"contact\":{\"id\":" + contact + "}}";
        jdbc.update("UPDATE counter_sessions SET submitted_json = ?, display_json = ? WHERE id = ?", legacyDeclared, persistedDisplay, id);
        assertThat(sessions.resolveHandoverContact(id, null)).isEqualTo(contact);
        assertThatThrownBy(() -> sessions.resolveHandoverContact(id, sameNameOtherContact)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET submitted_json = ?, display_json = '{}' WHERE id = ?", declared, id);
        assertThatThrownBy(() -> sessions.resolveHandoverContact(id, foreign)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET submitted_json = ?, display_json = ? WHERE id = ?", legacyDeclared, "{\"partyKind\":\"CORPORATE\"}", id);
        assertThatThrownBy(() -> sessions.resolveHandoverContact(id, foreign)).as("要求だけのIDでも他社へは結ばない").isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET submitted_json = ? WHERE id = ?", declared, id);
        jdbc.update("UPDATE customer_contacts SET birth_date = '1991-01-02' WHERE id = ?", contact);
        assertThatThrownBy(() -> sessions.resolveHandoverContact(id, null)).as("両方にある生年月日は一致させる").isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE customer_contacts SET birth_date = NULL WHERE id = ?", contact);
        assertThat(sessions.resolveHandoverContact(id, null)).as("生年月日がない時は検証済みと偽らず既知のIDと氏名で戻す").isEqualTo(contact);
        jdbc.update("UPDATE customer_contacts SET name = '架空別担当' WHERE id = ?", contact);
        assertThatThrownBy(() -> sessions.resolveHandoverContact(id, null)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET submitted_json = ? WHERE id = ?",
                "{\"declared\":{\"party\":\"CORPORATE\",\"contact\":{\"name\":\"架空初回\"}}}", id);
        assertThatThrownBy(() -> sessions.resolveHandoverContact(id, null)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET submitted_json = '{}', display_json = '{}' WHERE id = ?", id);
        assertThat(sessions.resolveHandoverContact(id, null)).as("法人来店者ではない従来の受付は変えない").isNull();
    }

    @Test
    @DisplayName("🔴 車号を打つ前に送った受付は、PC が後から送った車号で列を埋める。入っている車号は書き換えない（2026-10-13 本田様 1559）")
    void 車号なしで送った受付は後から届いた車号で埋まる() throws Exception {
        UUID blank = liveSession("{\"items\":[]}");
        jdbc.update("UPDATE counter_sessions SET plate_no=NULL WHERE id=?", blank);
        sessions.updateDisplay(blank, "{\"plateNo\":\"1559\",\"items\":[{\"name\":\"上銅\"}]}");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?", String.class, blank)).isEqualTo("1559");
        assertThat(display(blank).path("plateNo").asText()).isEqualTo("1559");
        // 2 度目以降に違う車号が届いても、最初に決まった車号は動かさない
        sessions.updateDisplay(blank, "{\"plateNo\":\"8888\"}");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?", String.class, blank)).isEqualTo("1559");

        jdbc.update("DELETE FROM counter_sessions");   // 1 端末に生きた受付は 1 件
        UUID empty = liveSession("{}");
        jdbc.update("UPDATE counter_sessions SET plate_no='' WHERE id=?", empty);
        sessions.updateDisplay(empty, "{\"plateNo\":\" 42 \"}");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?", String.class, empty)).isEqualTo("42");

        jdbc.update("DELETE FROM counter_sessions");   // 1 端末に生きた受付は 1 件
        UUID set = liveSession("{}");   // 作った時から 1234
        sessions.updateDisplay(set, "{\"plateNo\":\"9999\"}");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?", String.class, set)).isEqualTo("1234");

        jdbc.update("DELETE FROM counter_sessions");   // 1 端末に生きた受付は 1 件
        UUID zero = liveSession("{}");
        jdbc.update("UPDATE counter_sessions SET plate_no=NULL WHERE id=?", zero);
        sessions.updateDisplay(zero, "{\"plateNo\":\"0\"}");   // "0" は車号なし（A 審 P3）—— 書かない
        assertThat(jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?", String.class, zero)).isNull();
        sessions.updateDisplay(zero, "{\"plateNo\":\"1559\"}");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?", String.class, zero)).isEqualTo("1559");
        jdbc.update("UPDATE counter_sessions SET plate_no='0' WHERE id=?", zero);   // 列が "0" で作られていても空として埋める
        sessions.updateDisplay(zero, "{\"plateNo\":\"77\"}");
        assertThat(jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?", String.class, zero)).isEqualTo("77");

        jdbc.update("DELETE FROM counter_sessions");
        UUID none = liveSession("{}");
        jdbc.update("UPDATE counter_sessions SET plate_no=NULL WHERE id=?", none);
        sessions.updateDisplay(none, "{\"items\":[]}");   // 車号の無い明細送信は何も埋めない
        assertThat(jdbc.queryForObject("SELECT plate_no FROM counter_sessions WHERE id=?", String.class, none)).isNull();
    }

    private JsonNode display(UUID s) throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?",
                String.class, s));
    }

    private UUID liveSession(String displayJson) {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("""
                INSERT INTO counter_sessions
                  (id, device_id, operator_id, operator_name, pc_tab_key, plate_no, step, status, display_json,
                   created_at, updated_at, expires_at)
                VALUES (?, ?, 1, '架空 操作員', 'tab-1', '1234', 'PROFILE', 'IN_PROGRESS', ?, ?, ?, ?)
                """, id, deviceId, displayJson, now, now, now.plusMinutes(10));
        return id;
    }
    @Test void latestCollectedReceiptIsRestoredButUncollectedOrderingIsUnchanged() {
        LocalDateTime now=LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));
        UUID older=collected("tab-1",now.minusMinutes(20));
        UUID newer=collected("tab-1",now.minusMinutes(1));
        jdbc.update("UPDATE counter_sessions SET created_at=? WHERE id=?",now.minusHours(2),older);
        jdbc.update("UPDATE counter_sessions SET created_at=? WHERE id=?",now.minusHours(1),newer);
        assertThat(sessions.findLiveByTab("tab-1")).extracting(r->r.id()).containsExactly(newer,older);
        UUID live=liveSession("{}");
        assertThat(sessions.findLiveByTab("tab-1")).extracting(r->r.id()).containsExactly(live,newer,older);
        assertThat(sessions.findLiveByTab("tab-1")).extracting(r->r.id()).containsExactly(live,newer,older);
    }

}
