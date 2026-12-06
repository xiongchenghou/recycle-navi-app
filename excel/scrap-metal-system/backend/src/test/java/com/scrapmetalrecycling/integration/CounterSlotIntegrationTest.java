package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.Connection;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 🔴 明細待ちスロット（大王 2026-10-28・v8）—— 実 DB で抽選・錠・札・来店記録を読み戻す。
 *
 * <p>守りたいこと: ① 分档は抽く瞬間の PC 草稿の合計・抽いた後は合計を受けない ② 1 来場 1 回（再送は同じ結果）
 * ③ 別の端末・販売の受付では抽けない ④ 札は今日の当たりだけ・「渡した」で消える ⑤ 来店記録は今年・この来場を除く・作廃／テスト／販売を除く・新客は null。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("明細待ちスロット（実 DB）")
class CounterSlotIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("counter_slot_test").withUsername("test").withPassword("test");
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private static DataSource source;
    private Connection connection;
    private JdbcTemplate jdbc;
    private CounterSlotService slots;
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
        CounterSessionService sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc),
                new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
        slots = new CounterSlotService(jdbc, sessions);
        device = device();
        visit = visitOn(device, "PURCHASE", null);
    }

    @AfterEach
    void rollback() throws Exception {
        connection.rollback();
        connection.close();
    }

    private UUID device() {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                id, "s".repeat(32), "h".repeat(64), UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), LocalDateTime.now());
        return id;
    }

    private UUID visitOn(UUID dev, String mode, Long customerId) {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_sessions(id,device_id,operator_id,operator_name,pc_tab_key,plate_no,customer_id,step,status,display_json,"
                        + "submitted_at,submitted_json,created_at,updated_at,expires_at) VALUES (?,?,1,'架空担当','tab-1','9902',?,'DONE','COMPLETED',?,?,'{}',?,?,?)",
                id, dev, customerId, "{\"mode\":\"" + mode + "\"}", now, now, now, now.plusHours(2));
        return id;
    }

    private long customer(String name) {
        return jdbc.queryForObject("INSERT INTO customers (name, customer_kind) VALUES (?, 'INDIVIDUAL') RETURNING id", Long.class, name);
    }

    private long slip(long customerId, LocalDateTime at, String status, boolean test, String type, String kg) {
        long no = jdbc.queryForObject("SELECT COALESCE(MAX(slip_no), 900000) + 1 FROM slips", Long.class);
        long id = jdbc.queryForObject("INSERT INTO slips (slip_no, customer_id, transaction_date, total_amount, status, is_test, slip_type) "
                + "VALUES (?, ?, ?, 0, ?, ?, ?) RETURNING id", Long.class, no, customerId, at, status, test, type);
        jdbc.update("INSERT INTO slip_items (slip_id, product_name, net_weight, amount) VALUES (?, '鉄くず', ?, 0)", id, new BigDecimal(kg));
        return id;
    }

    @Test
    @DisplayName("控除行で合計が負になったら 0 として受け、前の高い合計で抽かない")
    void negativeDraftTotalFallsToUnder5k() {
        assertThat(slots.putDraftTotal(visit, "tab-1", 18_600, "架空担当")).isTrue();
        assertThat(slots.putDraftTotal(visit, "tab-1", -2_000, "架空担当")).isTrue();
        slots.rollWith(() -> 99);
        assertThat(slots.draw(visit, device).tier()).isEqualTo("UNDER_5K");
    }

    @Test
    @DisplayName("分档は抽く瞬間の草稿合計・抽いた後は合計を受けず結果も変えない・再送は同じ結果")
    void tierComesFromDraftTotalAndLocksOnDraw() {
        assertThat(slots.putDraftTotal(visit, "tab-1", 4_000, "架空担当")).isTrue();
        assertThat(slots.putDraftTotal(visit, "tab-1", 18_600, "架空担当")).isTrue();
        assertThatThrownBy(() -> slots.putDraftTotal(visit, "tab-2", 1, "別タブ")).isInstanceOf(IllegalStateException.class);
        slots.rollWith(() -> 9);   // 可乐 10% の内
        var first = slots.draw(visit, device);
        assertThat(first.tier()).isEqualTo("MID");
        assertThat(first.result()).isEqualTo("COLA");

        assertThat(slots.putDraftTotal(visit, "tab-1", 200_000, "架空担当")).as("抽いた後は受けない").isFalse();
        slots.rollWith(() -> 99);
        var again = slots.draw(visit, device);
        assertThat(again.drawId()).isEqualTo(first.drawId());
        assertThat(again.tier()).isEqualTo("MID");
        assertThat(again.result()).isEqualTo("COLA");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_slot_draws WHERE session_id = ?", Integer.class, visit)).isEqualTo(1);
    }

    @Test
    @DisplayName("草稿が届いていなくても、送った明細があればその合計で抽く・草稿があれば草稿が先")
    void detailsTotalFillsMissingDraft() {
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?",
                "{\"mode\":\"PURCHASE\",\"items\":[{}],\"total\":\"¥128,000\"}", visit);
        slots.rollWith(() -> 99);
        assertThat(slots.draw(visit, device).tier()).isEqualTo("OVER_100K");

        UUID drafted = visitOn(device, "PURCHASE", null);
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?",
                "{\"mode\":\"PURCHASE\",\"items\":[{}],\"total\":\"¥128,000\"}", drafted);
        slots.putDraftTotal(drafted, "tab-1", 3_000, "架空担当");
        assertThat(slots.draw(drafted, device).tier()).isEqualTo("UNDER_5K");
    }

    @Test
    @DisplayName("合計が来ていなければ 5 千以下・普通は 5 千以下だけ・10 万以上も抽く（可乐だけ）")
    void noTotalMeansUnderAndHighTierStillDraws() {
        slots.rollWith(() -> 5);   // 可乐 3 の外・普通 7 の内
        var low = slots.draw(visit, device);
        assertThat(low.tier()).isEqualTo("UNDER_5K");
        assertThat(low.result()).isEqualTo("NORMAL");

        UUID big = visitOn(device, "PURCHASE", null);
        slots.putDraftTotal(big, "tab-1", 128_000, "架空担当");
        var high = slots.draw(big, device);
        assertThat(high.tier()).isEqualTo("OVER_100K");
        assertThat(high.result()).as("5 は可乐 10 の内").isEqualTo("COLA");
    }

    @Test
    @DisplayName("enabled(): 開関だけを答える（PC の今日の受付に載る）・設定の画面と同じ値")
    void enabledFollowsTheSwitch() {
        slots.change(new CounterSlotService.SettingsIn(false, null, null), "admin");
        assertThat(slots.enabled()).isFalse();
        assertThat(slots.settings().enabled()).isFalse();
        slots.change(new CounterSlotService.SettingsIn(true, null, null), "admin");
        assertThat(slots.enabled()).isTrue();
    }

    @Test
    @DisplayName("status: 抽かずに出すかだけ答える・閉／販売は出さない・抽いた後は閉にしても出す・別の端末は断る")
    void statusTellsWhetherToShowWithoutDrawing() {
        assertThat(slots.status(visit, device)).isEqualTo(new CounterSlotService.StatusOut(true, false, null));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_slot_draws", Integer.class)).as("聞くだけで抽かない").isZero();

        UUID sale = visitOn(device, "SALE", null);
        assertThat(slots.status(sale, device).show()).as("販売は骨架のまま").isFalse();
        assertThatThrownBy(() -> slots.status(visit, device())).isInstanceOf(RuntimeException.class);

        slots.change(new CounterSlotService.SettingsIn(false, null, null), "admin");
        assertThat(slots.status(visit, device).show()).as("閉なら出さない").isFalse();

        slots.change(new CounterSlotService.SettingsIn(true, null, null), "admin");
        slots.rollWith(() -> 99);
        slots.draw(visit, device);
        slots.change(new CounterSlotService.SettingsIn(false, null, null), "admin");
        assertThat(slots.status(visit, device)).isEqualTo(new CounterSlotService.StatusOut(true, true, null));
    }

    @Test
    @DisplayName("閉なら記録せず OFF・別の端末と販売の受付は断る")
    void offAndForeignOrSaleSessionsAreRefused() {
        slots.change(new CounterSlotService.SettingsIn(false, null, null), "admin");
        var off = slots.draw(visit, device);
        assertThat(off.tier()).isEqualTo("OFF");
        assertThat(off.drawId()).isNull();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_slot_draws", Integer.class)).isZero();

        slots.change(new CounterSlotService.SettingsIn(true, null, null), "admin");
        UUID other = device();
        assertThatThrownBy(() -> slots.draw(visit, other)).isInstanceOf(RuntimeException.class);
        UUID sale = visitOn(device, "SALE", null);
        assertThatThrownBy(() -> slots.draw(sale, device)).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> slots.change(new CounterSlotService.SettingsIn(null, null, List.of(new CounterSlotService.Band(0, 95, 10))), "admin"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("金額の段: 管理者の表で率が決まり、抽いた段の起点と率を写す・tier は声の区分のまま")
    void bandsSetTheRateAndAreSnapshotted() {
        var saved = slots.change(new CounterSlotService.SettingsIn(null, null, List.of(
                new CounterSlotService.Band(100_000, 0, 30),
                new CounterSlotService.Band(0, 7, 3),
                new CounterSlotService.Band(30_000, 0, 20),
                new CounterSlotService.Band(5_000, 0, 10))), "admin");
        assertThat(saved.bands()).extracting(CounterSlotService.Band::fromYen).as("昇順に並べて残す")
                .containsExactly(0L, 5_000L, 30_000L, 100_000L);
        assertThat(slots.settings()).isEqualTo(saved);
        assertThat(slots.change(new CounterSlotService.SettingsIn(null, null, saved.bands()), "admin"))
                .as("同じ表をもう一度保存しても主キーで落ちない（古い段を消してから入れる）").isEqualTo(saved);
        assertThat(slots.change(new CounterSlotService.SettingsIn(null, null,
                List.of(new CounterSlotService.Band(0, 7, 3))), "admin").bands())
                .as("段を減らして保存すると消えた段は残らない").hasSize(1);
        assertThat(slots.settings().bands()).hasSize(1);
        slots.change(new CounterSlotService.SettingsIn(null, null, saved.bands()), "admin");

        slots.putDraftTotal(visit, "tab-1", 70_000, "架空担当");
        slots.rollWith(() -> 15);   // 20% の内・10% の外
        var mid = slots.draw(visit, device);
        assertThat(mid.tier()).isEqualTo("MID");
        assertThat(mid.result()).isEqualTo("COLA");
        assertThat(jdbc.queryForMap("SELECT band_from_yen, normal_rate_pct, cola_rate_pct FROM counter_slot_draws WHERE session_id = ?", visit))
                .containsEntry("band_from_yen", 30_000L).containsEntry("normal_rate_pct", 0).containsEntry("cola_rate_pct", 20);

        UUID big = visitOn(device, "PURCHASE", null);
        slots.putDraftTotal(big, "tab-1", 100_000, "架空担当");
        slots.rollWith(() -> 29);
        assertThat(slots.draw(big, device).result()).as("10 万ちょうどは 10 万の段").isEqualTo("COLA");

        slots.change(new CounterSlotService.SettingsIn(false, 400, null), "admin");
        assertThat(slots.settings().bands()).as("段を送らなければ変えない").hasSize(4);
        assertThat(slots.settings().kgPerTruck()).isEqualTo(400);
        assertThatThrownBy(() -> slots.change(new CounterSlotService.SettingsIn(null, null,
                List.of(new CounterSlotService.Band(0, 7, 3), new CounterSlotService.Band(5_000, 5, 10))), "admin"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(slots.settings().bands()).as("断った変更は何も残さない").hasSize(4);
    }

    @Test
    @DisplayName("札: 今日の当たりだけ・外れは出ない・「渡した」で消え 2 回目は最初の記録を残す")
    void pendingListsTodaysWinsUntilHanded() {
        slots.rollWith(() -> 50);
        slots.draw(visit, device);   // 外れ
        UUID win = visitOn(device, "PURCHASE", null);
        slots.rollWith(() -> 0);
        long drawId = slots.draw(win, device).drawId();
        assertThat(slots.pending()).extracting(CounterSlotService.PendingCue::drawId).containsExactly(drawId);

        assertThat(slots.handed(drawId, "架空担当").handedBy()).isEqualTo("架空担当");
        assertThat(slots.handed(drawId, "別の人").handedBy()).as("最初の記録を残す").isEqualTo("架空担当");
        assertThat(slots.pending()).isEmpty();
        long miss = slots.sessionDraw(visit).drawId();
        assertThatThrownBy(() -> slots.handed(miss, "架空担当")).isInstanceOf(IllegalStateException.class);

        jdbc.update("UPDATE counter_slot_draws SET handed_at = NULL, handed_by = NULL, business_date = ? WHERE id = ?",
                LocalDate.now(JST).minusDays(1), drawId);
        assertThat(slots.pending()).as("昨日の分は出さない").isEmpty();
    }

    @Test
    @DisplayName("来店記録: 今年の別の日＋今日・この来場と作廃／テスト／販売／去年を除く・新客と法人は null")
    void visitRecordCountsThisYearExcludingThisVisit() {
        long sato = customer("架空 佐藤");
        LocalDateTime today = LocalDate.now(JST).atTime(10, 0);
        LocalDateTime yearStart = LocalDate.now(JST).withDayOfYear(1).atTime(9, 0);
        UUID mine = visitOn(device, "PURCHASE", sato);

        // 档案はあるが伝票はこの来場の 1 枚だけ → 新客扱いで null
        long thisVisit = slip(sato, today, "PRINTED", false, "PURCHASE", "999.0");
        jdbc.update("UPDATE counter_sessions SET slip_id = ? WHERE id = ?", thisVisit, mine);
        assertThat(slots.draw(mine, device).visitRecord()).isNull();

        UUID next = visitOn(device, "PURCHASE", sato);
        slip(sato, yearStart, "PRINTED", false, "PURCHASE", "300.0");            // 今年 1 日目
        slip(sato, yearStart.plusHours(2), "PRINTED", false, "PURCHASE", "50.0"); // 同じ日（日は 1 つ）
        slip(sato, yearStart.minusDays(3), "PRINTED", false, "PURCHASE", "5000.0"); // 去年
        slip(sato, yearStart.plusDays(1), "VOID", false, "PURCHASE", "700.0");     // 作廃
        slip(sato, yearStart.plusDays(2), "PRINTED", true, "PURCHASE", "700.0");   // テスト
        slip(sato, yearStart.plusDays(3), "PRINTED", false, "SALE", "700.0");      // 販売
        var record = slots.draw(next, device).visitRecord();
        assertThat(record).isNotNull();
        // 今年の別の日: yearStart の 1 日（今日が 1/1 なら今日の前の来場はない → 今日に重なるので +1 だけ）＋ この来場の今日
        boolean jan1 = LocalDate.now(JST).getDayOfYear() == 1;
        assertThat(record.visitCount()).isEqualTo(jan1 ? 1 : 2);
        // 正味は今年のもの＋前の来場（mine の 999.0 は別の来場なので入る）
        assertThat(record.totalNetKg()).isEqualByComparingTo(new BigDecimal("1349.0"));
        assertThat(record.truckCount()).isEqualByComparingTo(new BigDecimal("3.8"));
        assertThat(record.badges()).isEmpty();

        long corp = jdbc.queryForObject("INSERT INTO customers (name, customer_kind) VALUES ('架空 商事', 'CORPORATE') RETURNING id", Long.class);
        slip(corp, yearStart, "PRINTED", false, "PURCHASE", "100.0");
        assertThat(slots.draw(visitOn(device, "PURCHASE", corp), device).visitRecord()).as("法人は出さない").isNull();
    }

    @Test
    @DisplayName("status: 来店記録も返す（機械と同時に描く）・閉なら読まない・SQL が落ちても機械は出す（裁定 150）")
    void statusCarriesVisitRecordAndSurvivesItsFailure() throws Exception {
        long sato = customer("架空 佐藤");
        slip(sato, LocalDate.now(JST).withDayOfYear(1).atTime(9, 0), "PRINTED", false, "PURCHASE", "700.0");
        UUID mine = visitOn(device, "PURCHASE", sato);

        var record = slots.status(mine, device).visitRecord();
        assertThat(record).isNotNull();
        assertThat(record.totalNetKg()).isEqualByComparingTo(new BigDecimal("700.0"));
        assertThat(record.truckCount()).isEqualByComparingTo(new BigDecimal("2.0"));

        // 本物の SQL の失敗。DDL も取引の中なので savepoint へ戻せば表は元に戻る
        java.sql.Savepoint before = connection.setSavepoint();
        jdbc.execute("ALTER TABLE counter_session_slips RENAME TO counter_session_slips_gone");
        var out = slots.status(mine, device);
        connection.rollback(before);
        assertThat(out.show()).as("来店記録が読めなくても機械は出す").isTrue();
        assertThat(out.visitRecord()).isNull();

        // 🔴 本番で取引を張ると、握った後の commit が aborted で落ちて機械ごと消える（この試験の接続では再現しない）
        assertThat(CounterSlotService.class.getMethod("status", UUID.class, UUID.class)
                .isAnnotationPresent(org.springframework.transaction.annotation.Transactional.class))
                .as("status は取引を張らない").isFalse();

        slots.change(new CounterSlotService.SettingsIn(false, null, null), "admin");
        assertThat(slots.status(mine, device).visitRecord()).as("機械を出さないなら読まない").isNull();
    }
}
