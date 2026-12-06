package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CounterIdentityBinder;
import com.scrapmetalrecycling.service.CounterIdentityService;
import com.scrapmetalrecycling.service.CorporateContactRecorder;
import com.scrapmetalrecycling.service.CounterSessionService;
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
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 受付 → 伝票 → 写しの引き渡し（便6）を<b>実 PostgreSQL</b> で通す。
 *
 * <h2>mock では意味が無い 3 点</h2>
 * <ol>
 *   <li>🔴 <b>V102 の型変更</b> —— {@code counter_sessions.intake_id} は V93 で UUID と
 *       宣言されていて、預かりの id（BIGSERIAL）を<b>一度も入れられなかった</b>。
 *       型が直っているかは実際に書いてみるまで分からない</li>
 *   <li>{@code attachSlip} が伝票から顧客を引く<b>副問い合わせ</b>（列名・NULL の扱い）</li>
 *   <li>「顧客と預かりが揃っている便だけ返す」の {@code IS NOT NULL} 2 つ</li>
 * </ol>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("カウンター: 預かった写しを取引のお客様へ渡す（便6・実 DB）")
class CounterIdDocumentHandoverIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("counter_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private CounterSessionService sessions;
    private UUID deviceId;
    private UUID sessionId;
    private long customerId;
    private long slipId;
    private long intakeId;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void setup() {
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM customer_id_document_intake");
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("DELETE FROM slips");
        jdbc.update("DELETE FROM customers");

        LocalDateTime now = LocalDateTime.now();
        customerId = jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, name, created_at, updated_at) "
                        + "VALUES ('東京','8888','架空 太郎',?,?) RETURNING id", Long.class, now, now);
        slipId = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, "
                        + " operator_name, total_net_weight, total_amount, tax_amount, slip_type, status, "
                        + " payment_method, created_at) "
                        + "VALUES (90101, ?, ?, '架空 太郎', '8888', '受付 花子', 10, 1000, 91, "
                        + " 'PURCHASE','SAVED','CASH', ?) RETURNING id",
                Long.class, LocalDateTime.of(2026, 1, 10, 14, 30), customerId, now);

        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, "
                        + " code_lookup, status, issued_at, issued_by) "
                        + "VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now);

        intakeId = jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake (plate_no, side, mime, byte_size, sha256, "
                        + " image_bytes, source, ocr_status, created_at) "
                        + "VALUES ('8888','FRONT','image/jpeg',3,'abc',decode('000102','hex'),"
                        + " 'COUNTER','DONE', ?) RETURNING id", Long.class, now);

        sessions = new CounterSessionService(jdbc, new CorporateContactRecorder(jdbc), new CounterIdentityBinder(jdbc, new CounterIdentityService(jdbc)), 10, 40);
    }

    /** 受け取り済み（collected）の受付を 1 件作る。顧客は<b>まだ入れない</b>（初めての客の形）。 */
    private void liveCollectedSession(boolean withIntake) {
        sessionId = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, plate_no, "
                        + " intake_id, step, status, submitted_json, submitted_at, collected_at, "
                        + " created_at, updated_at, expires_at) "
                        + "VALUES (?,?,?,?,?,?, 'DONE','COMPLETED', '{}', ?, ?, ?, ?, ?)",
                sessionId, deviceId, 3L, "架空 操作員", "8888",
                withIntake ? intakeId : null,
                now, now, now, now, now.plusHours(1));
    }

    /* 大王 2026-09-26 10:5x 承認（草稿 A）: PC の受付条に「このとき iPad で読んだ証件の表」の小図を出す。
       PC が受け取る受付の行に、読ませた預かりの id が載っていないと、どの画像を出せばよいか分からない。 */
    @Test
    @DisplayName("🔴 PC が読む受付の行に、この受付で読ませた預かりの id が載る（受付条の証明書小図の手掛かり）")
    void theSessionRowCarriesTheIntakeId() {
        liveCollectedSession(true);
        assertThat(sessions.find(sessionId)).get()
                .extracting(CounterSessionService.SessionRow::intakeId).isEqualTo(intakeId);

        liveCollectedSession(false);
        assertThat(sessions.find(sessionId)).get()
                .extracting(CounterSessionService.SessionRow::intakeId).as("読ませていない受付は null").isNull();
    }

    @Test
    @DisplayName("🔴 V102: 預かり id（BIGINT）が受付の列へ実際に入る")
    void theIntakeIdActuallyFitsInTheColumn() {
        liveCollectedSession(true);

        Long stored = jdbc.queryForObject(
                "SELECT intake_id FROM counter_sessions WHERE id = ?", Long.class, sessionId);

        assertThat(stored)
                .as("V93 は UUID で宣言していたので、直っていなければここで落ちる")
                .isEqualTo(intakeId);
    }

    @Test
    @DisplayName("🔴 伝票を結ぶと、顧客も伝票から引いて確定する（初めての客はここで初めて決まる）")
    void attachingTheSlipSettlesTheCustomer() {
        liveCollectedSession(true);
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id = ?",
                Long.class, sessionId)).as("受付を始めた時点では顧客は居ない").isNull();

        sessions.attachSlip(sessionId, slipId);

        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id = ?",
                Long.class, sessionId)).isEqualTo(customerId);
    }

    @Test
    @DisplayName("顧客と預かりが揃ったら、引き渡しの材料が出る")
    void theHandoverIsOfferedOnceBothAreKnown() {
        liveCollectedSession(true);
        sessions.attachSlip(sessionId, slipId);

        Optional<CounterSessionService.IdDocumentHandover> h = sessions.idDocumentHandover(sessionId);

        assertThat(h).isPresent();
        assertThat(h.get().customerId()).isEqualTo(customerId);
        assertThat(h.get().intakeId()).isEqualTo(intakeId);
        assertThat(h.get().operatorName()).isEqualTo("架空 操作員");
    }

    @Test
    @DisplayName("🔴 写しを預かっていない便では何も出ない（存在しない行を触らせない）")
    void nothingIsOfferedWithoutAnIntake() {
        liveCollectedSession(false);
        sessions.attachSlip(sessionId, slipId);

        assertThat(sessions.idDocumentHandover(sessionId)).isEmpty();
    }

    @Test
    @DisplayName("🔴 伝票を結ぶ前は顧客が居ない —— 行は出るが customerId は空（渡してはいけないと判る形）")
    void beforeTheSlipIsAttachedTheCustomerIsMissingButTheCaseIsVisible() {
        /*
         * 2026-09-19 に契約を変えた。以前ここは <b>空の Optional</b> を返しており、
         * 呼び出し側からは「移す写しがそもそも無い＝正常」と<b>見分けが付かなかった</b>。
         * そのせいで本番に預かりが 27 件たまっても画面は一言も言わなかった。
         *
         * いまは<b>預かりが在るか</b>だけで引き当て、顧客の有無は呼び出し側が
         * `NO_CUSTOMER` として名乗る。渡さないという結論は変えていない ——
         * 見えるようにしただけ（`degrade-silently-is-a-lie-on-screen`）。
         */
        liveCollectedSession(true);

        Optional<CounterSessionService.IdDocumentHandover> h = sessions.idDocumentHandover(sessionId);

        assertThat(h).isPresent();
        assertThat(h.get().customerId())
                .as("伝票を結ぶまで顧客は決まらない（attachSlip が伝票から写す）")
                .isNull();
        assertThat(h.get().intakeId()).isEqualTo(intakeId);
    }

    /* ════════════════ V106: 目的地の CHECK（2026-09-18） ════════════════ */

    /**
     * 🔴 <b>本番で 4 回の受付が 4 回とも落ちていた箇所。</b>
     *
     * <p>V102 は出発地（{@code customer_id_document_intake}）にだけ 'COUNTER' を足し、
     * 目的地（{@code customer_id_documents}）を忘れていた。移す処理は source を
     * そのまま書き写すので、カウンター由来の写しは<b>必ず</b> CHECK に当たる。</p>
     *
     * <p>⚠️ <b>この欠陥は文字列を読む守衛では絶対に捕まらない</b> —— SQL も Java も
     * 完全に正しく、DB の制約だけが食い違っていた（`sql-guard-tests-never-execute-sql`）。
     * だから実 PostgreSQL に<b>実際に書いてみる</b>。V106 を外すとここが赤くなる。</p>
     */
    @Test
    @DisplayName("🔴 V106: カウンター由来（COUNTER）の写しが、お客様の写しへ実際に入る")
    void aCounterSourcedDocumentFitsInTheDestinationTable() {
        LocalDateTime now = LocalDateTime.now();

        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, "
                        + " image_bytes, source, ocr_status, created_at) "
                        + "VALUES (?, 'FRONT', 'image/jpeg', 3, 'abc', decode('000102','hex'), "
                        + " 'COUNTER', 'DONE', ?)", customerId, now);

        assertThat(jdbc.queryForObject(
                "SELECT source FROM customer_id_documents WHERE customer_id = ?", String.class, customerId))
                .as("V106 が無いと ck_customer_id_documents_source に当たって落ちる")
                .isEqualTo("COUNTER");
    }

    /**
     * ⚠️ 既存の 2 値を<b>落としていない</b>ことも見る。CHECK は差し替えなので、
     * 書き写しを 1 つ忘れると「事務所の複合機から来た写しが入らない」という
     * <b>より広い故障</b>になる（V76 の PAPER_ONLY を V77 が落としかけた形）。
     */
    @Test
    @DisplayName("V106 は既存の SCANNER / UPLOAD を 1 つも落としていない")
    void theOlderSourcesStillFit() {
        LocalDateTime now = LocalDateTime.now();

        for (String source : new String[] { "SCANNER", "UPLOAD" }) {
            jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, "
                            + " image_bytes, source, ocr_status, created_at) "
                            + "VALUES (?, ?, 'image/jpeg', 3, ?, decode('000102','hex'), ?, 'DONE', ?)",
                    customerId, source.equals("SCANNER") ? "FRONT" : "BACK", "sha-" + source, source, now);
        }

        assertThat(jdbc.queryForList(
                "SELECT source FROM customer_id_documents WHERE customer_id = ? ORDER BY source",
                String.class, customerId))
                .containsExactly("SCANNER", "UPLOAD");
    }

    /**
     * 陰性対照 —— 知らない値は<b>今でも弾かれる</b>。これが通ると
     * 「CHECK を緩めすぎて何でも入る」状態になっていて、上の 2 本は緑のまま嘘をつく。
     */
    @Test
    @DisplayName("知らない出どころは今でも弾かれる（CHECK を緩めすぎていない）")
    void anUnknownSourceIsStillRejected() {
        LocalDateTime now = LocalDateTime.now();

        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, "
                                + " image_bytes, source, ocr_status, created_at) "
                                + "VALUES (?, 'FRONT', 'image/jpeg', 3, 'zzz', decode('000102','hex'), "
                                + " 'TOTALLY_MADE_UP', 'DONE', ?)", customerId, now))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    /* ════════ 1.3 独審 HOLD（0feb・2026-09-25）: 証件で確かめた人を、別の顧客の伝票へ結ばない ════════ */

    /**
     * 🔴 <b>HOLD の本体。</b>証件の氏名＋証件住所で A に一意に当たった受付（{@code identity_resolution} が ONE）の
     * タブで、操作員が同名の B を選んで保存した。以前の attachSlip は「伝票側を優先」で受付の客を B へ書き換え、
     * 続く署名の結び付け・写しの引き渡しが B へ行く —— 写しは {@code ON CONFLICT (customer_id, side)} で
     * <b>B が持っていた本人の写しを A の写しで上書きする</b>。同名なので氏名の食い違い表示も鳴らない。
     */
    @Test
    @DisplayName("🔴 証明書で A と確かめた受付は、同名の B の伝票へ結ばない（受付の客も伝票も動かさない）")
    void aDocumentVerifiedVisitIsNotLinkedToAnotherCustomersSlip() {
        liveCollectedSession(true);
        long namesake = customer("架空 太郎", "1234");          // 同名の別人 B
        long slipOfNamesake = slipOf(namesake, 90102);
        verifiedByDocument(customerId, customerId);                // 証件で A（setup の customerId）に一意

        assertThatThrownBy(() -> sessions.attachSlip(sessionId, slipOfNamesake))
                .isInstanceOf(CounterSessionService.CounterIdentityMismatchException.class);

        assertThat(sessionCustomer()).as("受付の客は証明書で確かめた A のまま").isEqualTo(customerId);
        assertThat(sessionSlip()).as("B の伝票は結ばない").isNull();
    }

    @Test
    @DisplayName("陽性対照: 証明書で確かめた本人の伝票なら、これまでどおり結ぶ")
    void theVerifiedCustomersOwnSlipStillLinks() {
        liveCollectedSession(true);
        verifiedByDocument(customerId, customerId);

        sessions.attachSlip(sessionId, slipId);

        assertThat(sessionSlip()).isEqualTo(slipId);
        assertThat(sessionCustomer()).isEqualTo(customerId);
    }

    @Test
    @DisplayName("証明書の裏付けが無い受付（操作員が先に選んで送った）は、これまでどおり伝票の顧客へ移る")
    void anOperatorChoiceWithoutDocumentProofStillFollowsTheSlip() {
        liveCollectedSession(true);
        long firstChoice = customer("架空 花子", "5555");
        // 先に選んで送った受付では引き当てが走らない（identity_resolution は NULL のまま）
        jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", firstChoice, sessionId);

        sessions.attachSlip(sessionId, slipId);

        assertThat(sessionCustomer()).as("操作員が選び直した伝票の顧客が勝つ").isEqualTo(customerId);
        assertThat(sessionSlip()).isEqualTo(slipId);
    }

    @Test
    @DisplayName("NOT_FOUND・AMBIGUOUS は別人の証拠にしない（伝票の顧客で決まる）")
    void unmatchedOrAmbiguousDocumentsDoNotBlock() {
        for (String resolution : new String[] {
                "{\"outcome\":\"NOT_FOUND\",\"candidates\":[],\"hints\":[],\"reason\":\"証明書の氏名と住所に一致する控えが無い\"}",
                "{\"outcome\":\"AMBIGUOUS\",\"candidates\":[1,2],\"hints\":[],\"reason\":\"証明書の氏名と住所に複数の控えがある\"}" }) {
            // 各判定は別取引。別受付への証拠差替えの検査とは混ぜない。
            setup();
            liveCollectedSession(true);
            jdbc.update("UPDATE counter_sessions SET identity_resolution = ? WHERE id = ?", resolution, sessionId);

            sessions.attachSlip(sessionId, slipId);

            assertThat(sessionCustomer()).as(resolution).isEqualTo(customerId);
            assertThat(sessionSlip()).as(resolution).isEqualTo(slipId);
        }
    }

    @Test
    @DisplayName("顧客統合で受付の客が統合先へ移った後も、統合先の伝票は結べる（JSON の id は旧いまま）")
    void aMergeThatMovedTheVisitStillLinks() {
        liveCollectedSession(true);
        long mergedAway = customer("架空 太郎", "7777");        // 統合された旧い控え
        // 統合は counter_sessions.customer_id を統合先へ移すが、identity_resolution の JSON は書き換えない
        verifiedByDocument(mergedAway, customerId);

        sessions.attachSlip(sessionId, slipId);

        assertThat(sessionSlip()).isEqualTo(slipId);
        assertThat(sessionCustomer()).isEqualTo(customerId);
    }

    private long customer(String name, String plate) {
        LocalDateTime now = LocalDateTime.now();
        return jdbc.queryForObject("INSERT INTO customers (region, plate_no, name, created_at, updated_at) "
                + "VALUES ('東京', ?, ?, ?, ?) RETURNING id", Long.class, plate, name, now, now);
    }

    private long slipOf(long customer, int slipNo) {
        return jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, "
                        + " operator_name, total_net_weight, total_amount, tax_amount, slip_type, status, "
                        + " payment_method, created_at) "
                        + "SELECT ?, ?, id, name, plate_no, '受付 花子', 10, 1000, 91, 'PURCHASE', 'SAVED', 'CASH', ? "
                        + "FROM customers WHERE id = ? RETURNING id",
                Long.class, slipNo, LocalDateTime.of(2026, 1, 10, 15, 0), LocalDateTime.now(), customer);
    }

    /** 本番の binder が書く形そのまま（{@code CounterIdentityBinder.toJson}）。受付の客は別に渡す（統合の再現用） */
    private void verifiedByDocument(long resolvedCustomer, long sessionCustomer) {
        jdbc.update("UPDATE counter_sessions SET customer_id = ?, identity_resolution = ? WHERE id = ?",
                sessionCustomer,
                "{\"outcome\":\"ONE\",\"customerId\":" + resolvedCustomer
                        + ",\"candidates\":[],\"hints\":[],\"reason\":\"証明書の氏名と住所が一致\"}",
                sessionId);
    }

    private Long sessionCustomer() {
        return jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id = ?", Long.class, sessionId);
    }

    private Long sessionSlip() {
        return jdbc.queryForObject("SELECT slip_id FROM counter_sessions WHERE id = ?", Long.class, sessionId);
    }
}
