package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.sql.Connection;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

/**
 * 🔴 5 万以上の特典（大王 2026-10-25）—— 実 DB で品の管理と、客の選択の写し戻し・PC の札を読み戻す。
 *
 * <p>守りたいこと: ① 盆は開いた品だけ・並び順・6 つまで・全部飲み物かどうか ② 平板は自分の端末の、明細を確認し終えた買取の受付にだけ書ける
 * ③ 名前は DB から取る（平板の言う名前を信じない）④ PC の送り直しで消えない ⑤ 出納帳へ記入したら札が消える
 * ⑥ 時間切れが選んだ物を消さない ⑦ 名前が変わった時だけ声を作り直す・古い名前の声を使わない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("10 万以上の特典（実 DB・下限は後台）")
class CounterPerkIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("counter_perk_test").withUsername("test").withPassword("test");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String PNG = Base64.getEncoder().encodeToString(new byte[]{(byte) 0x89, 'P', 'N', 'G', 1, 2, 3});

    private static DataSource source;
    private Connection connection;
    private JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private PerkNameVoiceService voices;
    private CounterPerkService perks;
    private CounterPerkChoiceService choices;
    private long drinks, snacks;
    private UUID device, visit;

    @BeforeAll
    static void migrate() {
        source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
    }

    @BeforeEach
    void fixture() throws Exception {
        connection = source.getConnection();
        connection.setAutoCommit(false);
        jdbc = new JdbcTemplate(new SingleConnectionDataSource(connection, true));
        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        voices = mock(PerkNameVoiceService.class);
        perks = new CounterPerkService(jdbc, voices);
        choices = new CounterPerkChoiceService(jdbc, sessions, perks);
        drinks = jdbc.queryForObject("SELECT id FROM counter_perk_categories WHERE name_ja = '飲み物'", Long.class);
        snacks = jdbc.queryForObject("SELECT id FROM counter_perk_categories WHERE name_ja = 'お菓子'", Long.class);
        LocalDateTime now = LocalDateTime.now();
        device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                device, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now);
        visit = visitOn(device, "PURCHASE", now);
    }

    @AfterEach
    void rollback() throws Exception {
        connection.rollback();
        connection.close();
    }

    private UUID visitOn(UUID dev, String mode, LocalDateTime confirmedAt) {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,step,status,display_json,"
                        + "details_confirmed_at,submitted_at,submitted_json,created_at,updated_at,expires_at) "
                        + "VALUES (?,?,1,'架空担当','tab-1','9902','DONE','COMPLETED',?,?,?,'{}',?,?,?)",
                id, dev, "{\"mode\":\"" + mode + "\"}", confirmedAt, now, now, now, now.plusHours(2));
        return id;
    }

    private long perk(String name, long category, boolean enabled) {
        return perks.create(new CounterPerkService.PerkIn(category, name, null, enabled, PNG, "image/png"), "admin").id();
    }

    private JsonNode shown() throws Exception {
        return JSON.readTree(jdbc.queryForObject("SELECT display_json FROM counter_sessions WHERE id = ?", String.class, visit));
    }

    @Test
    @DisplayName("盆: 開いた品だけ・管理の並び順・6 つまで・全部飲み物なら allDrink・写真は data URL")
    void trayShowsEnabledItemsInOrderUpToSix() {
        List<Long> ids = new java.util.ArrayList<>();
        for (int i = 1; i <= 7; i++) ids.add(perk("飲料" + i, drinks, true));
        long off = perk("止めた品", drinks, false);
        // 逆順に並べ替える（止めた品も含めて全部）
        List<Long> order = new java.util.ArrayList<>(ids);
        java.util.Collections.reverse(order);
        order.add(off);
        perks.reorder(order, "admin");

        var tray = perks.tray();
        assertThat(tray.items()).extracting(CounterPerkService.TrayItem::nameJa)
                .containsExactly("飲料7", "飲料6", "飲料5", "飲料4", "飲料3", "飲料2");
        assertThat(tray.allDrink()).isTrue();
        assertThat(tray.openVideo()).as("V225 で既存の 1 行は看板娘 K").isEqualTo("K");
        assertThat(tray.specialMinYen()).as("V185 で既存の 1 行は 10 万円").isEqualTo(100_000);
        assertThat(tray.items().getFirst().photo()).startsWith("data:image/png;base64,");

        perks.setEnabled(ids.get(6), false, "operator");   // 飲料7 を止める → お菓子が入れば allDrink は false
        long rice = perk("おせんべい", snacks, true);           // 新しい品は末尾 → 先頭へ並べ替えて盆に入れる
        List<Long> withRice = new java.util.ArrayList<>(List.of(rice));
        perks.adminState().perks().stream().map(CounterPerkService.Perk::id).filter(id -> id != rice).forEach(withRice::add);
        perks.reorder(withRice, "admin");
        assertThat(perks.tray().items().getFirst().nameJa()).isEqualTo("おせんべい");
        assertThat(perks.tray().allDrink()).isFalse();
        // 並べ替えは全件そろわなければ断る（端末間の追い越しで品が消えない）
        assertThatThrownBy(() -> perks.reorder(ids.subList(0, 2), "admin")).isInstanceOf(IllegalStateException.class);
    }

    @Test
    @DisplayName("🔴 選んだ品は DB の名前で受付へ・PC の札に出る・送り直しは何もしない・PC の更新で消えない")
    void customerChoiceIsWrittenFromTheDatabaseAndShownToThePc() throws Exception {
        long tea = perk("お茶", drinks, true);
        AtomicInteger woken = new AtomicInteger();
        sessions.addWaiter(woken::incrementAndGet);

        choices.customerChoice(visit, device, String.valueOf(tea));

        JsonNode c = shown().path(CounterPerkChoiceService.KEY);
        assertThat(c.path("choice").asText()).isEqualTo("PERK");
        assertThat(c.path("perkId").asLong()).isEqualTo(tea);
        assertThat(c.path("nameJa").asText()).isEqualTo("お茶");
        assertThat(c.path("drink").asBoolean()).isTrue();
        assertThat(woken.get()).isPositive();
        assertThat(choices.cuesOn(device)).singleElement().satisfies(cue -> {
            assertThat(cue.nameJa()).isEqualTo("お茶");
            assertThat(cue.pcTabKey()).isEqualTo("tab-1");
            assertThat(cue.nameVoiceReady()).isFalse();
        });
        String at = c.path("at").asText();
        choices.customerChoice(visit, device, String.valueOf(tea));
        assertThat(shown().path(CounterPerkChoiceService.KEY).path("at").asText()).isEqualTo(at);

        // PC が表示を送り直しても選んだ物は残る・PC から偽れない
        jdbc.update("UPDATE counter_sessions SET status = 'IN_PROGRESS' WHERE id = ?", visit);
        sessions.updateDisplay(visit, "{\"mode\":\"PURCHASE\",\"perkChoice\":{\"choice\":\"OMAKASE\"}}");
        assertThat(shown().path(CounterPerkChoiceService.KEY).path("perkId").asLong()).isEqualTo(tea);
    }

    @Test
    @DisplayName("「変更」は上書きして札を出し直す・× は今の選択だけ閉じる・時間切れは選んだ物を消さない")
    void changeAckAndTimeout() throws Exception {
        long tea = perk("お茶", drinks, true);
        choices.customerChoice(visit, device, null);
        assertThat(choices.cuesOn(device)).singleElement().satisfies(cue -> assertThat(cue.choice()).isEqualTo("NONE"));
        choices.customerChoice(visit, device, String.valueOf(tea));
        choices.ack(visit, "tab-1");
        assertThat(choices.cuesOn(device)).isEmpty();
        choices.customerChoice(visit, device, null);              // 遅れて来た時間切れ
        assertThat(shown().path(CounterPerkChoiceService.KEY).path("choice").asText()).isEqualTo("PERK");
        choices.customerChoice(visit, device, "DECLINED");          // 変更
        assertThat(choices.cuesOn(device)).singleElement().satisfies(cue -> {
            assertThat(cue.choice()).isEqualTo("DECLINED");
            assertThat(cue.perkId()).isNull();
        });
        assertThatThrownBy(() -> choices.ack(visit, "tab-other")).isInstanceOf(IllegalStateException.class);
    }

    @Test
    @DisplayName("新版（V238）: PC の札は表示だけ（statusOnly）・NONE は「まだ選んでいます」・選び直しで中身が替わる・旧版は今まで通り")
    void statusOnlyCueInNewMode() throws Exception {
        long tea = perk("お茶", drinks, true);
        resident(visit);
        choices.customerChoice(visit, device, null);
        assertThat(choices.cuesOn(device)).singleElement().satisfies(cue -> assertThat(cue.statusOnly()).isFalse());
        // N3②: 出ている札の見た目は営業中に切り替えても変わらない（選び直しても）
        perks.setDisplayMode("NEW", "admin1");
        assertThat(choices.cuesOn(device)).singleElement().satisfies(cue -> assertThat(cue.statusOnly()).isFalse());
        choices.customerChoice(visit, device, String.valueOf(tea));
        assertThat(choices.cuesOn(device)).singleElement().satisfies(cue -> {
            assertThat(cue.statusOnly()).isFalse();
            assertThat(cue.perkId()).isEqualTo(tea);
        });
        // 新版になってから出た札は新版の見た目。旧版へ戻しても変わらない
        UUID second = visitOn(device, "PURCHASE", LocalDateTime.now());
        resident(second);
        choices.customerChoice(second, device, null);
        perks.setDisplayMode("CLASSIC", "admin1");
        assertThat(choices.cuesOn(device)).filteredOn(c -> c.sessionId().equals(second)).singleElement().satisfies(cue -> {
            assertThat(cue.statusOnly()).isTrue();
            assertThat(cue.choice()).isEqualTo("NONE");
        });
    }

    private void resident(UUID session) {
        jdbc.update("INSERT INTO counter_detail_confirmations (id, session_id, device_id, kind, confirmed_at, confirmed_rev, confirmed_total) "
                + "VALUES (?, ?, ?, 'PURCHASE', ?, ?, 1000)", UUID.randomUUID(), session, device, LocalDateTime.now(), "f".repeat(64));
    }

    @Test
    @DisplayName("🔴 新版の札（× なし）は iPad が閉じても残り、次の受付・出納帳への記入・出て 30 分の早い方で下りる（N3①・12-10 改め）。旧版は従来どおり")
    void newModeCueEndsOnNextVisitOrAfterThirtyMinutes() {
        perks.setDisplayMode("NEW", "admin1");
        resident(visit);
        choices.customerChoice(visit, device, "DECLINED");
        // iPad が待機へ戻った（常駐の確認が閉じた）だけでは下ろさない —— 店員がまだ見ていないかもしれない
        jdbc.update("UPDATE counter_detail_confirmations SET closed_at = ?, closed_reason = 'PC_CLOSED' WHERE session_id = ?", LocalDateTime.now(), visit);
        assertThat(choices.cuesOn(device)).hasSize(1);
        // 選び直しても 30 分は最初に出た時から（選び直しで延びない）
        jdbc.update("UPDATE counter_sessions SET display_json = replace(display_json, '\"since\":\"', '\"since\":\"2000-01-01T00:00:00\",\"x\":\"') WHERE id = ?", visit);
        assertThat(choices.cuesOn(device)).isEmpty();

        UUID b = visitOn(device, "PURCHASE", LocalDateTime.now());
        resident(b);
        choices.customerChoice(b, device, null);
        choices.customerChoice(b, device, "OMAKASE");
        assertThat(choices.cuesOn(device)).extracting(CounterPerkChoiceService.PerkChoiceCue::sessionId).containsExactly(b);
        // 次の受付が派単された → 下りる
        visitOn(device, "PURCHASE", null);
        jdbc.update("UPDATE counter_sessions SET created_at = created_at + interval '1 minute', status = 'IN_PROGRESS' "
                + "WHERE device_id = ? AND id NOT IN (?, ?)", device, visit, b);
        assertThat(choices.cuesOn(device)).isEmpty();

        // 旧版で出た札は 30 分を過ぎても × か記入まで残る（従来どおり）
        perks.setDisplayMode("CLASSIC", "admin1");
        UUID c = visitOn(device, "PURCHASE", LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET created_at = created_at + interval '2 minute' WHERE id = ?", c);
        choices.customerChoice(c, device, "OMAKASE");
        jdbc.update("UPDATE counter_sessions SET display_json = replace(display_json, '\"since\":\"', '\"since\":\"2000-01-01T00:00:00\",\"x\":\"') WHERE id = ?", c);
        assertThat(choices.cuesOn(device)).extracting(CounterPerkChoiceService.PerkChoiceCue::sessionId).containsExactly(c);
    }

    @Test
    @DisplayName("新版の札の 30 分は最初に出た時から数える（選び直しで since が変わらない）")
    void sinceIsKeptAcrossRechoice() throws Exception {
        perks.setDisplayMode("NEW", "admin1");
        choices.customerChoice(visit, device, null);
        String first = shown().path("perkChoice").path("since").asText();
        Thread.sleep(5);
        choices.customerChoice(visit, device, "DECLINED");
        assertThat(first).isNotBlank();
        assertThat(shown().path("perkChoice").path("since").asText()).isEqualTo(first);
    }

    @Test
    @DisplayName("🔴 2 分の無操作（UNCHOSEN）は選ぶ前だけ書ける・選んだ物を消さない・PC には UNCHOSEN（N2）")
    void unchosenOnlyBeforeAChoice() {
        perks.setDisplayMode("NEW", "admin1");
        resident(visit);
        choices.customerChoice(visit, device, null);
        choices.customerChoice(visit, device, "UNCHOSEN");
        assertThat(choices.cuesOn(device)).singleElement().satisfies(cue -> assertThat(cue.choice()).isEqualTo("UNCHOSEN"));
        // 後から届いた「まだ」（NONE）で戻らない
        choices.customerChoice(visit, device, null);
        assertThat(choices.cuesOn(device)).singleElement().satisfies(cue -> assertThat(cue.choice()).isEqualTo("UNCHOSEN"));

        UUID b = visitOn(device, "PURCHASE", LocalDateTime.now());
        resident(b);
        choices.customerChoice(b, device, "DECLINED");
        choices.customerChoice(b, device, "UNCHOSEN");
        assertThat(choices.cuesOn(device)).filteredOn(c -> c.sessionId().equals(b)).singleElement()
                .satisfies(cue -> assertThat(cue.choice()).isEqualTo("DECLINED"));
    }

    @Test
    @DisplayName("🔴 出納帳へ記入したら札は消え、もう書けない（続き伝票の束でも）")
    void ledgerConfirmationClosesTheCue() {
        choices.customerChoice(visit, device, "OMAKASE");
        long slip = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,operator_name,total_net_weight,"
                + "total_amount,tax_amount,slip_type,status,payment_method,version) VALUES (930001, now(),'架空客','架空担当',100,60000,5455,"
                + "'PURCHASE','PRINTED','CASH',0) RETURNING id", Long.class);
        jdbc.update("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (?,?,1,?)", visit, slip, LocalDateTime.now());
        assertThat(choices.cuesOn(device)).hasSize(1);
        jdbc.update("UPDATE slips SET ledger_confirmed_at = ? WHERE id = ?", LocalDateTime.now(), slip);
        assertThat(choices.cuesOn(device)).isEmpty();
        assertThatThrownBy(() -> choices.customerChoice(visit, device, "DECLINED")).isInstanceOf(IllegalStateException.class);
    }

    @Test
    @DisplayName("🔴 別の端末・明細の確認前・販売・止めた品・読めない値は断る")
    void refusesForeignOrPrematureWrites() {
        long tea = perk("お茶", drinks, true);
        long off = perk("止めた品", drinks, false);
        UUID other = UUID.randomUUID();
        assertThatThrownBy(() -> choices.customerChoice(visit, other, "OMAKASE")).isInstanceOf(RuntimeException.class);
        UUID early = visitOn(device, "PURCHASE", null);
        assertThatThrownBy(() -> choices.customerChoice(early, device, "OMAKASE")).isInstanceOf(IllegalStateException.class);
        UUID sale = visitOn(device, "SALE", LocalDateTime.now());
        assertThatThrownBy(() -> choices.customerChoice(sale, device, String.valueOf(tea))).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> choices.customerChoice(visit, device, String.valueOf(off))).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> choices.customerChoice(visit, device, "99999999")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> choices.customerChoice(visit, device, "お茶")).isInstanceOf(IllegalArgumentException.class);
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED' WHERE id = ?", visit);
        assertThatThrownBy(() -> choices.customerChoice(visit, device, "OMAKASE")).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    @DisplayName("名前の声: 名前が変わった時だけ作り直す・古い名前の声は出さない")
    void nameVoiceFollowsTheCurrentName() {
        long tea = perk("お茶", drinks, true);
        verify(voices).refreshAfterCommit(tea);
        assertThat(perks.findJaName(tea)).contains("お茶");
        assertThat(perks.findNameVoiceText(tea)).isEmpty();
        String oldPhrase = PerkNameVoiceService.phraseFor("お茶");
        perks.saveNameVoice(tea, new byte[]{1, 2, 3}, oldPhrase, PerkNameVoiceStore.Status.READY, null);
        assertThat(perks.readyVoice(tea)).isPresent();
        assertThat(perks.nameVoiceReady(tea)).isTrue();
        assertThat(perks.findNameVoiceText(tea)).contains(oldPhrase);

        org.mockito.Mockito.clearInvocations(voices);
        perks.update(tea, new CounterPerkService.PerkIn(drinks, "お茶", "Green tea", true, null, null), "admin");
        verify(voices, never()).refreshAfterCommit(tea);
        perks.update(tea, new CounterPerkService.PerkIn(drinks, "緑茶", null, true, null, null), "admin");
        verify(voices).refreshAfterCommit(tea);
        assertThat(perks.readyVoice(tea)).isEmpty();
        perks.saveNameVoice(tea, new byte[]{9}, oldPhrase, PerkNameVoiceStore.Status.READY, null);   // 遅れて届いた旧名の声は書かない
        assertThat(perks.readyVoice(tea)).isEmpty();

        // PENDING・FAILED は古い声と文を消す（作り直しの判断が「同じ文なら作らない」なので、文を残すと二度と作らない）
        perks.saveNameVoice(tea, new byte[]{1}, PerkNameVoiceService.phraseFor("緑茶"), PerkNameVoiceStore.Status.READY, null);
        assertThat(perks.nameVoiceReady(tea)).isTrue();
        perks.saveNameVoice(tea, null, null, PerkNameVoiceStore.Status.FAILED, "x".repeat(600));
        assertThat(perks.nameVoiceReady(tea)).isFalse();
        assertThat(perks.findNameVoiceText(tea)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT length(name_voice_error) FROM counter_perks WHERE id = ?", Integer.class, tea)).isEqualTo(500);
    }

    @Test
    @DisplayName("分類: 品が残っている分類は消せない・名前の重複は断る・動画は A/B/C/看板娘 K だけ")
    void categoriesAndVideo() {
        perk("お茶", drinks, true);
        assertThatThrownBy(() -> perks.deleteCategory(drinks)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> perks.createCategory(new CounterPerkService.CategoryIn(" 飲み物 ", null, true), "admin"))
                .isInstanceOf(IllegalStateException.class);
        var gift = perks.createCategory(new CounterPerkService.CategoryIn("タオル", "Towels", false), "admin");
        perks.deleteCategory(gift.id());
        assertThat(perks.setOpenVideo("c", "admin")).isEqualTo("C");
        assertThat(perks.setOpenVideo("k", "admin")).isEqualTo("K");
        assertThat(perks.tray().openVideo()).isEqualTo("K");
        assertThatThrownBy(() -> perks.setOpenVideo("D", "admin")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("🔴 特典の下限金額: 既定 10 万（V185）・ADMIN が変えると一覧と盆の両方へ出る・誰がいつ変えたか残る・5,000 未満と 1 億超は断る")
    void specialMinYen() {
        assertThat(perks.adminState().specialMinYen()).isEqualTo(100_000);
        assertThat(perks.setSpecialMinYen(80_000, "admin1")).isEqualTo(80_000);
        assertThat(perks.adminState().specialMinYen()).isEqualTo(80_000);
        assertThat(perks.tray().specialMinYen()).isEqualTo(80_000);
        var row = jdbc.queryForMap("SELECT updated_by, updated_at FROM counter_perk_settings WHERE id = 1");
        assertThat(row.get("updated_by")).isEqualTo("admin1");
        assertThat(row.get("updated_at")).isNotNull();
        assertThatThrownBy(() -> perks.setSpecialMinYen(4_999, "admin1")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> perks.setSpecialMinYen(100_000_001, "admin1")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> perks.setSpecialMinYen(null, "admin1")).isInstanceOf(IllegalArgumentException.class);
        assertThat(perks.adminState().specialMinYen()).as("断った値は書かない").isEqualTo(80_000);
    }

    @Test
    @DisplayName("🔴 盆で待つ秒数: 既定 10 秒（V226＝今の動きのまま）・ADMIN が変えると一覧と盆の両方へ出る・誰が変えたか残る・下拉の外の値は断る")
    void pickTimeoutSec() {
        assertThat(perks.adminState().pickTimeoutSec()).isEqualTo(10);
        assertThat(perks.tray().pickTimeoutSec()).isEqualTo(10);
        assertThat(perks.adminState().pickTimeoutChoices()).containsExactly(10, 15, 20, 30, 45, 60);
        assertThat(perks.setPickTimeoutSec(30, "admin1")).isEqualTo(30);
        assertThat(perks.adminState().pickTimeoutSec()).isEqualTo(30);
        assertThat(perks.tray().pickTimeoutSec()).isEqualTo(30);
        assertThat(jdbc.queryForObject("SELECT updated_by FROM counter_perk_settings WHERE id = 1", String.class)).isEqualTo("admin1");
        assertThatThrownBy(() -> perks.setPickTimeoutSec(12, "admin1")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> perks.setPickTimeoutSec(0, "admin1")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> perks.setPickTimeoutSec(null, "admin1")).isInstanceOf(IllegalArgumentException.class);
        assertThat(perks.adminState().pickTimeoutSec()).as("断った値は書かない").isEqualTo(30);
        assertThatThrownBy(() -> jdbc.update("UPDATE counter_perk_settings SET pick_timeout_sec = 121 WHERE id = 1"))
                .as("DB の CHECK も 5〜120 秒の外を止める").isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    @Test
    @DisplayName("🔴 特典の表示（V238）: 既定は旧版 CLASSIC（上線時は不変）・ADMIN が変えると一覧と盆の両方へ出る・小文字も受ける・3 つの外は断る・DB の CHECK も止める")
    void displayMode() {
        assertThat(perks.adminState().displayMode()).isEqualTo("CLASSIC");
        assertThat(perks.tray().displayMode()).isEqualTo("CLASSIC");
        assertThat(perks.setDisplayMode("new", "admin1")).isEqualTo("NEW");
        assertThat(perks.adminState().displayMode()).isEqualTo("NEW");
        assertThat(perks.tray().displayMode()).isEqualTo("NEW");
        assertThat(jdbc.queryForObject("SELECT updated_by FROM counter_perk_settings WHERE id = 1", String.class)).isEqualTo("admin1");
        assertThat(perks.setDisplayMode("OFF", "admin1")).isEqualTo("OFF");
        assertThat(perks.tray().displayMode()).isEqualTo("OFF");
        assertThatThrownBy(() -> perks.setDisplayMode("K", "admin1")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> perks.setDisplayMode(null, "admin1")).isInstanceOf(IllegalArgumentException.class);
        assertThat(perks.adminState().displayMode()).as("断った値は書かない").isEqualTo("OFF");
        assertThatThrownBy(() -> jdbc.update("UPDATE counter_perk_settings SET display_mode = 'X' WHERE id = 1"))
                .as("DB の CHECK も 3 つの外を止める").isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
}
