package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** 熟練モード（V186）を実 DB で: 交接の印・回数・固定・一覧・聞いた頁の版・取引を壊さない */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {"app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production"})
@DisplayName("統合: OCR の熟練モード（実 DB）")
class CounterVoiceFamiliarIntegrationTest {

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

    @Autowired CounterVoiceFamiliarService service;
    @Autowired CounterSessionService sessions;
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager tx;

    private final ObjectMapper json = new ObjectMapper();
    private UUID device;
    private LocalDateTime now;

    @BeforeEach
    void setUp() {
        jdbc.update("DELETE FROM counter_voice_familiar_overrides");
        jdbc.update("DELETE FROM counter_voice_familiar_settings");
        jdbc.update("DELETE FROM counter_voice_page_seen");
        now = LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE);
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by) "
                        + "VALUES (?,'合成受付','PRIMARY',?, ?,?,'ACTIVE',?,'合成管理者')", device,
                "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now);
    }

    /**
     * 同じ名前（架空 熟客）で空いている車号。共有の容器は試験の間で客を消さないので、乱数だけだと
     * 同名・同車号が uk_customer_plate_full に撞く（CI で偶発・main でも）。撞いたら次の番号へ進める。
     * 範囲は 1000〜8999 のまま（9999 で探して出ないこと・1234 の受付の車号と別であることに頼る試験がある）
     */
    private String freePlate(int start) {
        for (int i = 0; i < 8000; i++) {
            String plate = String.valueOf(1000 + (start - 1000 + i) % 8000);
            Integer used = jdbc.queryForObject("SELECT count(*) FROM customers WHERE plate_no = ? AND name = '架空 熟客'", Integer.class, plate);
            if (used == null || used == 0) return plate;
        }
        throw new IllegalStateException("架空 熟客の車号 1000〜8999 が埋まった");
    }

    private long individual(boolean withFront) {
        long id = jdbc.queryForObject("INSERT INTO customers (region, plate_no, name, address, customer_kind, created_at, updated_at) "
                + "VALUES ('架空',?, '架空 熟客','架空県','INDIVIDUAL',?,?) RETURNING id", Long.class,
                freePlate(1000 + (int) (Math.random() * 8000)), now, now);
        if (withFront) {
            jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,created_at) "
                    + "VALUES (?,'FRONT','image/png',1,?,?,'COUNTER','DONE',CURRENT_TIMESTAMP)", id, "0".repeat(64), new byte[]{1});
        }
        return id;
    }

    private UUID session(Long customer, String status, String display, int daysAgo) {
        UUID id = UUID.randomUUID();
        LocalDateTime at = now.minusDays(daysAgo);
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,customer_id,step,status,display_json,created_at,updated_at,expires_at,submitted_at,submitted_json) "
                + "VALUES (?,?,1,'合成操作員',?,'1234',?,'PROFILE',?,?,?,?,?,?,?)", id, device, "tab-" + id, customer, status, display, at, at, at.plusHours(2),
                "COMPLETED".equals(status) ? at : null, "COMPLETED".equals(status) ? "{}" : null);
        return id;
    }

    private ObjectNode stamp(Long customer, String display) throws Exception {
        ObjectNode d = (ObjectNode) json.readTree(display);
        CounterVoiceFamiliarService.stamp(jdbc, d, customer);
        return d;
    }

    @Test
    @DisplayName("🔴 2 回自分で済ませた個人は 3 回目から黙る（大王 2026-11-06）・1 回なら言う・写しの無い個人と客なしは印を書かない")
    void individualCounting() throws Exception {
        long c = individual(true);
        session(c, "COMPLETED", "{}", 2);
        assertThat(stamp(c, "{}").path("voiceFamiliar").path("muted").asBoolean()).isFalse();
        session(c, "COMPLETED", "{}", 1);
        ObjectNode d = stamp(c, "{\"voiceFamiliar\":{\"muted\":false}}");
        assertThat(d.path("voiceFamiliar").path("muted").asBoolean()).isTrue();
        assertThat(d.path("voiceFamiliar").path("source").asText()).isEqualTo("AUTO");
        assertThat(d.path("voiceFamiliar").path("personKind").asText()).isEqualTo("CUSTOMER");

        long noDoc = individual(false);
        assertThat(stamp(noDoc, "{\"voiceFamiliar\":{\"muted\":true}}").has("voiceFamiliar")).isFalse();
        assertThat(stamp(null, "{}").has("voiceFamiliar")).isFalse();
    }

    private void longStay(UUID session, String page) {
        jdbc.update("INSERT INTO counter_ux_events(event_uid,device_id,session_id,event_type,page,dwell_ms,app_version,client_ts,occurred_at,received_at) "
                + "VALUES (?,?,?,'PAGE_LEAVE',?,?,'t',?,?,?)", UUID.randomUUID(), device, session, page, 600_000, 0L, now, now);
    }

    @Test
    @DisplayName("🔴 明細を待つ頁（p17）の長居は卡住に数えない・他の頁の長居は数える（大王 2026-11-06）")
    void waitingForDetailsIsNotStuck() throws Exception {
        long c = individual(true);
        session(c, "COMPLETED", "{}", 2);
        longStay(session(c, "COMPLETED", "{}", 1), "p17");
        assertThat(stamp(c, "{}").path("voiceFamiliar").path("muted").asBoolean()).isTrue();

        longStay(session(c, "COMPLETED", "{}", 0), "p09");
        assertThat(stamp(c, "{}").path("voiceFamiliar").path("muted").asBoolean()).isFalse(); // 陽性対照: 窓の口径は生きている
    }

    @Test
    @DisplayName("期間外・テスト回・代輸は数えない")
    void outsideWindowAndAssisted() throws Exception {
        long c = individual(true);
        session(c, "COMPLETED", "{}", 70);
        session(c, "COMPLETED", "{\"idExitRoute\":\"OPERATOR_INPUT\"}", 5);
        UUID test = session(c, "COMPLETED", "{}", 4);
        jdbc.update("UPDATE counter_sessions SET test_mode = TRUE WHERE id = ?", test);
        session(c, "COMPLETED", "{}", 3);
        session(c, "COMPLETED", "{}", 2);
        assertThat(service.person(c, null).visits()).isEqualTo(2);
    }

    @Test
    @DisplayName("法人の司機は担当者ごとに数える（同じ会社の別の司機と混ぜない）")
    void contactCounting() throws Exception {
        long company = jdbc.queryForObject("INSERT INTO customers (region, plate_no, name, customer_kind, created_at, updated_at) "
                + "VALUES ('架空','7777','架空商事','CORPORATE',?,?) RETURNING id", Long.class, now, now);
        long a = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,created_at,updated_at) VALUES (?,'司機 甲',?,?) RETURNING id", Long.class, company, now, now);
        long b = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,created_at,updated_at) VALUES (?,'司機 乙',?,?) RETURNING id", Long.class, company, now, now);
        for (int i = 1; i <= 3; i++) session(company, "COMPLETED", "{\"contact\":{\"id\":" + a + "}}", i);
        session(company, "COMPLETED", "{\"contact\":{\"id\":" + b + "}}", 1);
        assertThat(stamp(company, "{\"contact\":{\"id\":" + a + "}}").path("voiceFamiliar").path("muted").asBoolean()).isTrue();
        assertThat(stamp(company, "{\"contact\":{\"id\":" + b + "}}").path("voiceFamiliar").path("muted").asBoolean()).isFalse();
        assertThat(stamp(company, "{}").has("voiceFamiliar")).isFalse(); // 担当者なしの法人は人が決まらない
    }

    @Test
    @DisplayName("PC の喇叭で固定すると進行中の受付の display も変わる・一括 AUTO で外れる")
    void pcOverrideAndBulk() throws Exception {
        long c = individual(true);
        UUID live = session(c, "IN_PROGRESS", "{\"mode\":\"PURCHASE\"}", 0);
        var out = service.setPerson(new CounterVoiceFamiliarService.PersonIn(c, null, true), "op1");
        assertThat(out.muted()).isTrue();
        assertThat(out.mode()).isEqualTo("ALWAYS_MUTE");
        String display = jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, live);
        assertThat(json.readTree(display).path("voiceFamiliar").path("muted").asBoolean()).isTrue();
        assertThat(json.readTree(display).path("voiceFamiliar").path("source").asText()).isEqualTo("PC");
        assertThat(json.readTree(display).path("mode").asText()).isEqualTo("PURCHASE");

        var people = service.people("ALWAYS_MUTE", null, 0, 50);
        assertThat(people.items()).extracting(CounterVoiceFamiliarService.PeopleItem::personId).contains(c);

        service.bulk(new CounterVoiceFamiliarService.BulkIn(
                List.of(new CounterVoiceFamiliarService.PersonRef("CUSTOMER", c)), "AUTO"), "admin");
        assertThat(service.person(c, null).mode()).isEqualTo("AUTO");
        assertThat(service.person(c, null).muted()).isFalse();
    }

    @Test
    @DisplayName("機能を切ると印を書かない・門槛を変えられる")
    void settings() throws Exception {
        long c = individual(true);
        session(c, "COMPLETED", "{}", 1);
        service.changeSettings(new CounterVoiceFamiliarService.SettingsIn(null, null, 1, null), "admin");
        assertThat(stamp(c, "{}").path("voiceFamiliar").path("muted").asBoolean()).isTrue();
        service.changeSettings(new CounterVoiceFamiliarService.SettingsIn(false, null, null, null), "admin");
        assertThat(stamp(c, "{}").has("voiceFamiliar")).isFalse();
        assertThat(service.settings().minVisits()).isEqualTo(1);
        assertThat(service.settings().idleDays()).isEqualTo(90);
        service.changeSettings(new CounterVoiceFamiliarService.SettingsIn(true, null, null, 30), "admin");
        assertThat(service.settings().idleDays()).isEqualTo(30);
    }

    @Test
    @DisplayName("最後の来店から idle_days 日あいたら黙らない・一覧は受付で使った車号でも探せる")
    void idleDaysAndPlateSearch() throws Exception {
        long c = individual(true);
        for (int i = 31; i <= 33; i++) session(c, "COMPLETED", "{}", i);
        assertThat(stamp(c, "{}").path("voiceFamiliar").path("muted").asBoolean()).isTrue();
        service.changeSettings(new CounterVoiceFamiliarService.SettingsIn(true, null, null, 30), "admin");
        assertThat(stamp(c, "{}").path("voiceFamiliar").path("muted").asBoolean()).isFalse();

        var byPlate = service.people("ALL", "1234", 0, 50);
        assertThat(byPlate.items()).extracting(CounterVoiceFamiliarService.PeopleItem::personId).contains(c);
        assertThat(byPlate.items()).filteredOn(i -> i.personId() == c).first()
                .extracting(CounterVoiceFamiliarService.PeopleItem::plates).isEqualTo(List.of("1234"));
        assertThat(service.people("ALL", "9999", 0, 50).items())
                .extracting(CounterVoiceFamiliarService.PeopleItem::personId).doesNotContain(c);
    }

    @Test
    @DisplayName("交接後に iPad で人が替わったら、iPad への display から印を外し・聞いた頁も前の人の名で控えない（Codex #1209）")
    void personReplacedAfterHandoff() throws Exception {
        long a = individual(true);
        for (int i = 1; i <= 3; i++) session(a, "COMPLETED", "{}", i);
        String display = stamp(a, "{}").toString();
        assertThat(json.readTree(display).path("voiceFamiliar").path("muted").asBoolean()).isTrue();
        UUID live = session(a, "IN_PROGRESS", display, 0);
        assertThat(sessions.currentForDevice(device).orElseThrow().displayJson()).contains("voiceFamiliar");

        long b = individual(true);
        jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", b, live);
        assertThat(json.readTree(sessions.currentForDevice(device).orElseThrow().displayJson()).has("voiceFamiliar")).isFalse();
        service.pageSeen(device, new CounterVoiceFamiliarService.PageSeenIn(live, "p16", 5));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_voice_page_seen WHERE page = 'p16' AND guide_version = 5", Integer.class)).isZero();

        jdbc.update("UPDATE counter_sessions SET customer_id = NULL WHERE id = ?", live);
        assertThat(json.readTree(sessions.currentForDevice(device).orElseThrow().displayJson()).has("voiceFamiliar")).isFalse();
    }

    @Test
    @DisplayName("聞いた頁の版を控え、次の交接で guideSeen に載る（版は下がらない）・他端末の受付は 404")
    void pageSeen() throws Exception {
        long c = individual(true);
        String display = stamp(c, "{}").toString();
        UUID s = session(c, "IN_PROGRESS", display, 0);
        service.pageSeen(device, new CounterVoiceFamiliarService.PageSeenIn(s, "p16", 2));
        service.pageSeen(device, new CounterVoiceFamiliarService.PageSeenIn(s, "p16", 1));
        assertThat(stamp(c, "{}").path("voiceFamiliar").path("guideSeen").path("p16").asInt()).isEqualTo(2);
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                service.pageSeen(UUID.randomUUID(), new CounterVoiceFamiliarService.PageSeenIn(s, "p16", 3)))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
    }

    @Test
    @DisplayName("🔴 判定の SQL が落ちても交接の取引は生きている（保存点で巻き戻す）")
    void failureDoesNotPoisonTransaction() {
        long c = individual(true);
        Integer after = new TransactionTemplate(tx).execute(st -> {
            jdbc.execute("ALTER TABLE counter_voice_familiar_settings RENAME TO counter_voice_familiar_settings_gone");
            ObjectNode d = json.createObjectNode();
            CounterVoiceFamiliarService.stamp(jdbc, d, c);
            assertThat(d.has("voiceFamiliar")).isFalse();
            Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM customers WHERE id = ?", Integer.class, c);
            st.setRollbackOnly();
            return n;
        });
        assertThat(after).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_voice_familiar_settings", Integer.class)).isZero();
    }

    @Test
    @DisplayName("PC が明細を送り直しても voiceFamiliar はサーバの値が残る（PC の同名の鍵は捨てる）")
    void detailUpdateKeepsServerStamp() throws Exception {
        UUID live = session(null, "IN_PROGRESS",
                "{\"mode\":\"PURCHASE\",\"voiceFamiliar\":{\"muted\":true,\"source\":\"AUTO\",\"personKind\":\"CUSTOMER\",\"personId\":7}}", 0);
        sessions.updateDisplay(live, "{\"mode\":\"PURCHASE\",\"items\":[],\"voiceFamiliar\":{\"muted\":false,\"source\":\"PC\"}}");
        var shown = json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, live));
        assertThat(shown.path("voiceFamiliar").path("muted").asBoolean()).isTrue();
        assertThat(shown.path("voiceFamiliar").path("personId").asLong()).isEqualTo(7);
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED', cancel_reason = 'PC' WHERE id = ?", live); // 1 端末に生きた受付は 1 つ
        UUID plain = session(null, "IN_PROGRESS", "{\"mode\":\"PURCHASE\"}", 0);
        sessions.updateDisplay(plain, "{\"mode\":\"PURCHASE\",\"voiceFamiliar\":{\"muted\":true}}");
        assertThat(json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, plain))
                .has("voiceFamiliar")).isFalse();
    }

    // ================================================================ 認めない人の「今回だけ」（大王 2026-11-08 問答卡）

    private ObjectNode stampOnce(Long customer, String display) throws Exception {
        ObjectNode d = (ObjectNode) json.readTree(display);
        boolean once = CounterVoiceFamiliarService.takeOnce(d);
        CounterVoiceFamiliarService.stamp(jdbc, d, customer, once);
        return d;
    }

    @Test
    @DisplayName("🔴 認めない人・客なしで PC が今回だけ黙らせたら、受付に ONCE の印（全部黙る）。PC の合図の鍵は display に残さない")
    void onceForUnrecognized() throws Exception {
        long noDoc = individual(false);
        ObjectNode d = stampOnce(noDoc, "{\"voiceOnceMuted\":true}");
        assertThat(d.path("voiceFamiliar").path("muted").asBoolean()).isTrue();
        assertThat(d.path("voiceFamiliar").path("source").asText()).isEqualTo("ONCE");
        assertThat(d.has("voiceOnceMuted")).isFalse();
        assertThat(stampOnce(null, "{\"voiceOnceMuted\":true}").path("voiceFamiliar").path("source").asText()).isEqualTo("ONCE");
        // 合図が無い・真偽でない値は印を書かない（全部言う）
        assertThat(stampOnce(noDoc, "{}").has("voiceFamiliar")).isFalse();
        ObjectNode str = stampOnce(noDoc, "{\"voiceOnceMuted\":\"true\"}");
        assertThat(str.has("voiceFamiliar")).isFalse();
        assertThat(str.has("voiceOnceMuted")).isFalse();
    }

    @Test
    @DisplayName("🔴 証明書で認める人には ONCE を使わない（人の判定が勝つ）")
    void recognizedIgnoresOnce() throws Exception {
        long c = individual(true);
        ObjectNode d = stampOnce(c, "{\"voiceOnceMuted\":true}");
        assertThat(d.path("voiceFamiliar").path("source").asText()).isEqualTo("AUTO");
        assertThat(d.path("voiceFamiliar").path("muted").asBoolean()).isFalse();
        assertThat(d.has("voiceOnceMuted")).isFalse();
    }

    @Test
    @DisplayName("🔴 渡した後に PC の喇叭で今回だけ黙る⇄戻す。認める人の印・終わった受付は触らない。PC の送り直しでも ONCE は残る")
    void liveSessionOnceToggle() throws Exception {
        UUID live = session(null, "IN_PROGRESS", "{\"mode\":\"PURCHASE\"}", 0);
        var out = service.setSessionOnce(new CounterVoiceFamiliarService.SessionOnceIn(live, true));
        assertThat(out.muted()).isTrue();
        var shown = json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, live));
        assertThat(shown.path("voiceFamiliar").path("source").asText()).isEqualTo("ONCE");
        sessions.updateDisplay(live, "{\"mode\":\"PURCHASE\",\"items\":[],\"voiceOnceMuted\":false}");
        shown = json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, live));
        assertThat(shown.path("voiceFamiliar").path("muted").asBoolean()).isTrue();
        assertThat(shown.has("voiceOnceMuted")).isFalse();
        assertThat(service.setSessionOnce(new CounterVoiceFamiliarService.SessionOnceIn(live, false)).muted()).isFalse();
        assertThat(json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, live))
                .has("voiceFamiliar")).isFalse();
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED', cancel_reason = 'PC' WHERE id = ?", live);
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                service.setSessionOnce(new CounterVoiceFamiliarService.SessionOnceIn(live, true)))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);

        UUID person = session(null, "IN_PROGRESS",
                "{\"mode\":\"PURCHASE\",\"voiceFamiliar\":{\"muted\":false,\"source\":\"AUTO\",\"personKind\":\"CUSTOMER\",\"personId\":7}}", 0);
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                service.setSessionOnce(new CounterVoiceFamiliarService.SessionOnceIn(person, true)))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        assertThat(json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, person))
                .path("voiceFamiliar").path("personId").asLong()).isEqualTo(7);
    }

    @Test
    @DisplayName("🔴 今回だけ黙らせた後に証明書で人が決まれば、iPad へはその人の判定を渡す（開単の札とずらさない・#1469 A 意見②）")
    void onceThenRecognizedFollowsPerson() throws Exception {
        String once = "{\"mode\":\"PURCHASE\",\"voiceFamiliar\":{\"muted\":true,\"source\":\"ONCE\"}}";
        UUID live = session(null, "IN_PROGRESS", once, 0);
        assertThat(json.readTree(sessions.currentForDevice(device).orElseThrow().displayJson())
                .path("voiceFamiliar").path("source").asText()).isEqualTo("ONCE");
        // 写しの無い客（認めない人）に決まっても今回だけのまま
        long noDoc = individual(false);
        jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", noDoc, live);
        assertThat(json.readTree(sessions.currentForDevice(device).orElseThrow().displayJson())
                .path("voiceFamiliar").path("source").asText()).isEqualTo("ONCE");
        // 認める人に決まれば、その人の判定（初めての人なので放声）
        long c = individual(true);
        jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", c, live);
        var shown = json.readTree(sessions.currentForDevice(device).orElseThrow().displayJson());
        assertThat(shown.path("voiceFamiliar").path("source").asText()).isEqualTo("AUTO");
        assertThat(shown.path("voiceFamiliar").path("muted").asBoolean()).isFalse();
        assertThat(shown.path("voiceFamiliar").path("personId").asLong()).isEqualTo(c);
        // DB の受付は書き換えない（読む側で差し替えるだけ）
        assertThat(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, live)).contains("ONCE");
        // その人の判定で聞いた頁はその人の名で控える（DB が ONCE のままでも落とさない・Codex #1470 P2）
        service.pageSeen(device, new CounterVoiceFamiliarService.PageSeenIn(live, "p16", 3));
        assertThat(stamp(c, "{}").path("voiceFamiliar").path("guideSeen").path("p16").asInt()).isEqualTo(3);
        // 熟練モード OFF なら印ごと外す（全部言う）
        service.changeSettings(new CounterVoiceFamiliarService.SettingsIn(false, null, null, null), "合成管理者");
        assertThat(json.readTree(sessions.currentForDevice(device).orElseThrow().displayJson()).has("voiceFamiliar")).isFalse();
    }

    @Test
    @DisplayName("🔴 熟練モード OFF で人の印が無くても、認める人の受付には今回だけを書かない（409・#1469 A 意見③）")
    void sessionOnceRefusesRecognizedWithoutStamp() throws Exception {
        service.changeSettings(new CounterVoiceFamiliarService.SettingsIn(false, null, null, null), "合成管理者");
        long c = individual(true);
        UUID live = session(c, "IN_PROGRESS", "{\"mode\":\"PURCHASE\"}", 0);
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                service.setSessionOnce(new CounterVoiceFamiliarService.SessionOnceIn(live, true)))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class)
                .hasMessageContaining("409");
        assertThat(json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, live))
                .has("voiceFamiliar")).isFalse();
        // 認めない人（写しなし）の受付は今までどおり書ける（1 端末に生きた受付は 1 つなので先のを閉じる）
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED', cancel_reason = 'PC' WHERE id = ?", live);
        UUID other = session(individual(false), "IN_PROGRESS", "{\"mode\":\"PURCHASE\"}", 0);
        assertThat(service.setSessionOnce(new CounterVoiceFamiliarService.SessionOnceIn(other, true)).muted()).isTrue();
    }

    // ================================================================ iPad の札（客が自分で押す・大王 2026-11-24）

    private String mode(String kind, long id) {
        List<String> m = jdbc.queryForList("SELECT mode FROM counter_voice_familiar_overrides WHERE person_kind = ? AND person_id = ?", String.class, kind, id);
        return m.isEmpty() ? null : m.getFirst();
    }

    private com.fasterxml.jackson.databind.JsonNode displayOf(UUID session) throws Exception {
        return json.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, session));
    }

    @Test
    @DisplayName("🔴 iPad の札: 人が決まる客はその人へ固定（PC の札と同じ表）・押した受付はその場で全部黙る・押し直すと放声で固定")
    void customerToggleKnownPerson() throws Exception {
        long c = individual(true);
        UUID live = session(c, "IN_PROGRESS", "{\"mode\":\"PURCHASE\"}", 0);
        var out = service.customerToggle(device, new CounterVoiceFamiliarService.CustomerToggleIn(live, true));
        assertThat(out.muted()).isTrue();
        assertThat(out.remembered()).isTrue();
        assertThat(mode("CUSTOMER", c)).isEqualTo("ALWAYS_MUTE");
        assertThat(service.person(c, null).muted()).isTrue(); // PC の札も同じ向き
        var vf = displayOf(live).path("voiceFamiliar");
        assertThat(vf.path("muted").asBoolean()).isTrue();
        assertThat(vf.path("source").asText()).isEqualTo("PC"); // 刻意の固定＝声も効果音も全部黙る（裁定 225）
        assertThat(jdbc.queryForObject("SELECT updated_by FROM counter_voice_familiar_overrides WHERE person_kind='CUSTOMER' AND person_id=?",
                String.class, c)).isEqualTo("IPAD_CUSTOMER");

        assertThat(service.customerToggle(device, new CounterVoiceFamiliarService.CustomerToggleIn(live, false)).muted()).isFalse();
        assertThat(mode("CUSTOMER", c)).isEqualTo("ALWAYS_PLAY");
        assertThat(displayOf(live).path("voiceFamiliar").path("muted").asBoolean()).isFalse();
    }

    @Test
    @DisplayName("🔴 人が決まる前に押した向きは今回だけ → 証明書で人が決まったら iPad の取得でその人へ移る（大王 2026-11-24「记到这个人」）")
    void customerToggleBeforeIdentifiedIsAdopted() throws Exception {
        UUID live = session(null, "IN_PROGRESS", "{\"mode\":\"PURCHASE\"}", 0);
        var out = service.customerToggle(device, new CounterVoiceFamiliarService.CustomerToggleIn(live, true));
        assertThat(out.remembered()).isFalse();
        var vf = displayOf(live).path("voiceFamiliar");
        assertThat(vf.path("source").asText()).isEqualTo("ONCE");
        assertThat(vf.path("customerChoice").asBoolean()).isTrue();

        long c = individual(true);
        jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", c, live); // 証明書で決まった
        // 移す前の読みでも客の向きは守る（人の判定へ差し替えない）
        assertThat(json.readTree(CounterVoiceFamiliarService.forCurrentPerson(jdbc, displayOf(live).toString(), c))
                .path("voiceFamiliar").path("muted").asBoolean()).isTrue();
        assertThat(mode("CUSTOMER", c)).isNull();

        var claimed = sessions.currentForDevice(device).orElseThrow();
        assertThat(mode("CUSTOMER", c)).isEqualTo("ALWAYS_MUTE");
        var after = json.readTree(claimed.displayJson()).path("voiceFamiliar");
        assertThat(after.path("muted").asBoolean()).isTrue();
        assertThat(after.path("source").asText()).isEqualTo("PC");
        assertThat(after.has("customerChoice")).isFalse(); // 移したら印は消える＝PC が後で押した向きを上書きしない
        sessions.currentForDevice(device);
        jdbc.update("UPDATE counter_voice_familiar_overrides SET mode='ALWAYS_PLAY' WHERE person_kind='CUSTOMER' AND person_id=?", c);
        sessions.currentForDevice(device);
        assertThat(mode("CUSTOMER", c)).isEqualTo("ALWAYS_PLAY");
    }

    @Test
    @DisplayName("🔴 買取の明細確認後に PC を待つ受付（COMPLETED＋常駐中）でも押せて人へ記録・PC が閉じたら 404")
    void customerToggleWhileAwaitingPc() throws Exception {
        long c = individual(true);
        UUID awaiting = session(c, "COMPLETED", "{\"mode\":\"PURCHASE\"}", 0);
        CounterDetailConfirmations.recordPurchase(jdbc, awaiting, device, "rev-1", 1000L, now);
        var out = service.customerToggle(device, new CounterVoiceFamiliarService.CustomerToggleIn(awaiting, true));
        assertThat(out.remembered()).isTrue();
        assertThat(mode("CUSTOMER", c)).isEqualTo("ALWAYS_MUTE");
        assertThat(displayOf(awaiting).path("voiceFamiliar").path("muted").asBoolean()).isTrue(); // 確認画面の受付も同じ向きへ書き直す

        jdbc.update("UPDATE counter_detail_confirmations SET closed_at = ?, closed_reason = 'PC_CLOSED' WHERE session_id = ?", now, awaiting);
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                service.customerToggle(device, new CounterVoiceFamiliarService.CustomerToggleIn(awaiting, false)))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        assertThat(mode("CUSTOMER", c)).isEqualTo("ALWAYS_MUTE");
    }

    @Test
    @DisplayName("🔴 テストの受付は人へ書かない・他の端末の受付は 404・熟練モードを切ってあっても押した受付は押した向き")
    void customerToggleGuards() throws Exception {
        long c = individual(true);
        UUID test = session(c, "IN_PROGRESS", "{\"mode\":\"PURCHASE\"}", 0);
        jdbc.update("UPDATE counter_sessions SET test_mode = TRUE WHERE id = ?", test);
        assertThat(service.customerToggle(device, new CounterVoiceFamiliarService.CustomerToggleIn(test, true)).remembered()).isFalse();
        assertThat(mode("CUSTOMER", c)).isNull();
        assertThat(displayOf(test).path("voiceFamiliar").path("muted").asBoolean()).isTrue();
        assertThat(displayOf(test).path("voiceFamiliar").has("customerChoice")).isFalse();
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED', cancel_reason = 'PC' WHERE id = ?", test);

        UUID live = session(c, "IN_PROGRESS", "{\"mode\":\"PURCHASE\"}", 0);
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                service.customerToggle(UUID.randomUUID(), new CounterVoiceFamiliarService.CustomerToggleIn(live, true)))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        assertThat(mode("CUSTOMER", c)).isNull();

        jdbc.update("INSERT INTO counter_voice_familiar_settings(id, enabled, window_days, min_visits, idle_days, updated_at) VALUES (1, FALSE, 60, 2, 90, ?) "
                + "ON CONFLICT (id) DO UPDATE SET enabled = FALSE", now);
        assertThat(service.customerToggle(device, new CounterVoiceFamiliarService.CustomerToggleIn(live, true)).remembered()).isTrue();
        assertThat(displayOf(live).path("voiceFamiliar").path("muted").asBoolean()).isTrue();
    }
}
