package com.scrapmetalrecycling.integration;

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
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 法定台帳の行組み立て（便4）を<b>実 PostgreSQL</b> で確かめる。
 *
 * <p>mock では意味が無い試験。INSERT に 27 個の placeholder が並ぶので、
 * 列名・順序・型の食い違いは<b>実際に流すまで分からない</b>
 * （{@code sql-guard-tests-never-execute-sql}）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("法定台帳: 伝票 1 枚から 1 行を組み立てる")
class SlipLegalLedgerIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("ledger_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private SlipLegalLedgerService service;
    private long customerId;
    private long slipId;

    /** 証件セットにだけ入れる値。台帳へ 1 文字でも漏れたら試験が落ちる */
    private static final String ID_ONLY_NAME = "証明書ノミニ在ル氏名ZZQ";
    private static final String ID_ONLY_ADDRESS = "証明書ノミニ在ル住所ZZQ";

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
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("DELETE FROM customer_contacts");
        jdbc.update("DELETE FROM customers");

        LocalDateTime now = LocalDateTime.now();
        customerId = jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, plate_region, plate_class, plate_kana, "
                        + " name, address, customer_kind, created_at, updated_at) "
                        + "VALUES ('東京','8888','東京','300','ら','申告 太郎','東京都港区1-2-3','INDIVIDUAL',?,?) "
                        + "RETURNING id", Long.class, now, now);

        jdbc.update("INSERT INTO customer_contacts (customer_id, name, phone, is_primary, created_at, updated_at) "
                + "VALUES (?,?,?,TRUE,?,?)", customerId, "申告 太郎", "090-1111-2222", now, now);

        // 証件セット: 氏名・住所は台帳へ出てはいけない。生年月日と期限だけが 3 欄に使われる
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, doc_type, mime, byte_size, sha256, "
                        + " image_bytes, source, ocr_status, expires_on, id_name, id_address, id_birth_date, created_at) "
                        + "VALUES (?,'FRONT','運転免許証','image/jpeg',10,'x',decode('00','hex'),'UPLOAD','DONE',?,?,?,?,?)",
                customerId, LocalDate.of(2030, 3, 15), ID_ONLY_NAME, ID_ONLY_ADDRESS,
                LocalDate.of(1990, 6, 1), now);

        // 取引日 2026-01-10。誕生日 1990-06-01 なので当日の年齢は 35（今日の年齢ではない）
        slipId = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, region, "
                        + " plate_region, plate_class, plate_kana, operator_name, total_net_weight, total_amount, "
                        + " tax_amount, slip_type, status, payment_method, created_at) "
                        + "VALUES (90001, ?, ?, '申告 太郎', '8888', '東京','東京','300','ら','受付 花子', "
                        + " 120.5, 47000, 4273, 'PURCHASE', 'SAVED', 'CASH', ?) RETURNING id",
                Long.class, LocalDateTime.of(2026, 1, 10, 14, 30), customerId, now);

        jdbc.update("INSERT INTO slip_items (slip_id, line_no, product_name, category, net_weight, unit_price, amount) "
                + "VALUES (?,1,'鉄くず','鉄類',100.0,50,5000)", slipId);
        jdbc.update("INSERT INTO slip_items (slip_id, line_no, product_name, category, net_weight, unit_price, amount) "
                + "VALUES (?,2,'ピカ線','線類',20.5,2048,42000)", slipId);

        service = new SlipLegalLedgerService(jdbc);
    }

    // ── BOARD #32（0 の決定 2026-09-27 15:1x）: 法人は担当者ごとに写しを持つ。台帳は「この伝票の相手方」の写しだけ ──

    /** 伝票の客を法人に替え、運転手 2 人（A・B）の写しを置く。個人の写し（setup のもの）は消す */
    private long[] corporateWithTwoDrivers() {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("UPDATE customers SET name = '株式会社 架空金属', customer_kind = 'CORPORATE' WHERE id = ?", customerId);
        long a = jdbc.queryForObject("INSERT INTO customer_contacts (customer_id, name, is_primary, created_at, updated_at) "
                + "VALUES (?, '運転 一郎', FALSE, ?, ?) RETURNING id", Long.class, customerId, now, now);
        long b = jdbc.queryForObject("INSERT INTO customer_contacts (customer_id, name, is_primary, created_at, updated_at) "
                + "VALUES (?, '運転 二郎', FALSE, ?, ?) RETURNING id", Long.class, customerId, now, now);
        driverDoc(a, "運転免許証", LocalDate.of(2031, 1, 1), LocalDate.of(1970, 1, 1), now);
        driverDoc(b, "在留カード", LocalDate.of(2029, 9, 9), LocalDate.of(1990, 6, 1), now);
        return new long[]{a, b};
    }

    private void driverDoc(long contactId, String docType, LocalDate expires, LocalDate birth, LocalDateTime now) {
        jdbc.update("INSERT INTO customer_id_documents (customer_id, contact_id, side, doc_type, mime, byte_size, sha256, "
                        + " image_bytes, source, ocr_status, expires_on, id_birth_date, id_address, created_at) "
                        + "VALUES (?,?,'FRONT',?,'image/jpeg',1,?,decode('00','hex'),'COUNTER','DONE',?,?,?,?)",
                customerId, contactId, docType, "sha-" + contactId, expires, birth, "運転手" + contactId + "の住所", now);
    }

    @Test
    @DisplayName("🔴 法人で誰の伝票か分からず、2 人以上の担当者が写しを持つ → 証明書由来の欄（種別・期限・年齢）は空（別の運転手の値で埋めない）")
    void corporateSlipWithUnknownDriverLeavesIdFieldsBlank() {
        corporateWithTwoDrivers();
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("id_doc_type")).isNull();
        assertThat(r.get("id_doc_expires_on")).isNull();
        assertThat(r.get("counterparty_age")).isNull();
    }

    @Test
    @DisplayName("🔴 法人でも受付に担当者が載っていれば、その人の写しで種別・期限・年齢を埋める")
    void corporateSlipUsesTheDriverOnTheCounterSession() {
        long[] drivers = corporateWithTwoDrivers();
        counterSession(null, null, true, true);
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE slip_id = ?",
                "{\"partyKind\":\"CORPORATE\",\"contact\":{\"id\":" + drivers[1] + ",\"name\":\"運転 二郎\"}}", slipId);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("id_doc_type")).isEqualTo("在留カード");
        assertThat(r.get("id_doc_expires_on").toString()).isEqualTo("2029-09-09");
        assertThat(r.get("counterparty_age")).isEqualTo(35);   // 1990-06-01 生・取引日 2026-01-10
    }

    @Test
    @DisplayName("法人で来店担当者が不明なら、唯一の写しも別人の可能性があるので使わない")
    void corporateWithASingleDriverDoesNotBorrowAnotherPersonsDocument() {
        corporateWithTwoDrivers();
        jdbc.update("DELETE FROM customer_id_documents WHERE doc_type = '運転免許証'");
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        assertThat(row().get("id_doc_type")).isNull();
        assertThat(row().get("id_doc_expires_on")).isNull();
        assertThat(row().get("counterparty_age")).isNull();
    }

    private Map<String, Object> row() {
        return jdbc.queryForMap("SELECT * FROM slip_legal_ledger WHERE slip_id = ?", slipId);
    }

    @Test
    @DisplayName("27 個の placeholder が実際に通り、読み戻せる")
    void writesAndReadsBack() {
        assertThat(service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB)).isTrue();

        Map<String, Object> r = row();
        assertThat(r.get("slip_no")).isEqualTo(90001);
        assertThat(r.get("origin")).isEqualTo("WEB");
        assertThat(((java.sql.Date) r.get("transacted_on")).toLocalDate()).isEqualTo(LocalDate.of(2026, 1, 10));
        assertThat(((Number) r.get("total_amount")).longValue()).isEqualTo(47000L);
        assertThat(r.get("counterparty_name")).isEqualTo("申告 太郎");
        assertThat(r.get("counterparty_address")).isEqualTo("東京都港区1-2-3");
        assertThat(r.get("counterparty_phone")).isEqualTo("090-1111-2222");
        assertThat(r.get("plate_region")).isEqualTo("東京");
        assertThat(r.get("plate_no")).isEqualTo("8888");
        assertThat(r.get("id_doc_type")).isEqualTo("運転免許証");
        assertThat((String) r.get("item_summary")).contains("鉄くず").contains("ピカ線");
    }

    @Test
    @DisplayName("証明書の氏名は台帳に載らない・受付の無い便は主档の住所が在ればそれを使う（裁定 C-0 / G4b・住所は 09-27 に開いた）")
    void idDocumentSetNeverReachesTheLedger() {
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        // 陽性対照: 証件セットは確かに DB に在る（試験が空振りでないことの証明）
        assertThat(jdbc.queryForObject("SELECT id_name FROM customer_id_documents WHERE customer_id = ?",
                String.class, customerId)).isEqualTo(ID_ONLY_NAME);

        // 本体: 台帳の行を 1 本の文字列に畳んでも、証件だけに在る値は出てこない
        String whole = row().values().stream().map(String::valueOf).collect(Collectors.joining(" | "));
        assertThat(whole).doesNotContain(ID_ONLY_NAME);
        assertThat(whole).doesNotContain(ID_ONLY_ADDRESS);
        assertThat(whole).doesNotContain("1990-06-01");
    }

    @Test
    @DisplayName("年齢は取引当日で凍結する（今日の年齢ではない・裁定 22）")
    void ageIsFrozenAtTransactionDate() {
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(((Number) row().get("counterparty_age")).intValue()).isEqualTo(35);
    }

    @Test
    @DisplayName("読み違いの生年月日で年齢が範囲外になっても、行を落とさず年齢だけ空にする（未来の日付）")
    void aBirthDateInTheFutureLeavesTheAgeBlankButKeepsTheRow() {
        jdbc.update("UPDATE customer_id_documents SET id_birth_date = ? WHERE customer_id = ?",
                LocalDate.of(2090, 1, 1), customerId);

        assertThat(service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB)).isTrue();

        assertThat(row().get("counterparty_age")).as("年齢は作らない").isNull();
    }

    @Test
    @DisplayName("読み違いの生年月日で年齢が範囲外になっても、行を落とさず年齢だけ空にする（130 歳超）")
    void anImpossiblyOldBirthDateLeavesTheAgeBlankButKeepsTheRow() {
        jdbc.update("UPDATE customer_id_documents SET id_birth_date = ? WHERE customer_id = ?",
                LocalDate.of(1800, 1, 1), customerId);

        assertThat(service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB)).isTrue();

        assertThat(row().get("counterparty_age")).as("年齢は作らない").isNull();
    }

    @Test
    @DisplayName("陰性対照: ちょうど 130 歳は範囲内なので年齢を残す")
    void exactlyOneHundredThirtyStaysInTheRow() {
        jdbc.update("UPDATE customer_id_documents SET id_birth_date = ? WHERE customer_id = ?",
                LocalDate.of(1896, 1, 10), customerId);

        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        assertThat(((Number) row().get("counterparty_age")).intValue()).isEqualTo(130);
    }

    @Test
    @DisplayName("銅の門: 線類が 1 行在るので該当（鉄が大半でも）")
    void copperDetected() {
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("copper_line")).isEqualTo(true);
    }

    @Test
    @DisplayName("🔴 真鍮・砲金は新しい行では銅側（10-06 の分類統合で落ちていた）")
    void brassLabelCountsForNewRows() {
        jdbc.update("UPDATE slip_items SET category = '鉄類' WHERE slip_id = ?", slipId);
        jdbc.update("UPDATE slip_items SET category = '真鍮・砲金' WHERE slip_id = ? AND line_no = 1", slipId);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("copper_line")).isEqualTo(true);
    }

    @Test
    @DisplayName("🔴 只修今后: 品目の同じ再保存では凍結した判定を変えない・品目か重量が変わったら書き直す")
    void writtenCopperLineStaysUntilTheItemsChange() {
        jdbc.update("UPDATE slip_items SET category = '鉄類' WHERE slip_id = ?", slipId);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("copper_line")).isEqualTo(false);

        // 分類の名前だけが後から銅側になった歴史の行（2026-10 の 94 枚の形）
        jdbc.update("UPDATE slip_items SET category = '真鍮・砲金' WHERE slip_id = ?", slipId);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("copper_line")).as("品目が同じなら前の値のまま").isEqualTo(false);

        jdbc.update("UPDATE slip_items SET net_weight = net_weight + 1 WHERE slip_id = ?", slipId);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("copper_line")).as("重量が変わったら今の判定").isEqualTo(true);
    }

    @Test
    @DisplayName("🔴 品目の控えが 300 字で切れる伝票は比べられないので凍結しない（末尾の品目が銅に変わっても拾う）")
    void truncatedSummaryNeverFreezesTheCopperLine() {
        String longName = "長".repeat(100);
        jdbc.update("UPDATE slip_items SET product_name = ?, category = '鉄類' WHERE slip_id = ?", longName, slipId);
        for (int no = 3; no <= 4; no++) {
            jdbc.update("INSERT INTO slip_items (slip_id, line_no, product_name, category, net_weight, unit_price, amount) "
                    + "VALUES (?,?,?,'鉄類',10.0,100,1000)", slipId, no, longName);
        }
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("copper_line")).isEqualTo(false);

        jdbc.update("UPDATE slip_items SET category = '真鍮・砲金', net_weight = net_weight + 1 WHERE slip_id = ? AND line_no = 4", slipId);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("copper_line")).as("切れた先の変化も今の判定").isEqualTo(true);
    }

    @Test
    @DisplayName("陰性対照: 銅側の明細が無ければ該当しない")
    void copperNotDetectedWhenAbsent() {
        jdbc.update("DELETE FROM slip_items WHERE slip_id = ? AND category = '線類'", slipId);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("copper_line")).isEqualTo(false);
    }

    @Test
    @DisplayName("期限は VALID（2030 年まで有効な証明書）")
    void expiryState() {
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("id_doc_expiry_state")).isEqualTo("VALID");
    }

    @Test
    @DisplayName("職業の実値が無ければ空のまま入る —— 埋まったように見せない")
    void occupationIsHonestlyEmpty() {
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_occupation")).isNull();
    }

    // ───────── カウンターの申告（便6 段6）─────────

    @Test void occupationFreeRefreshKeepsOnlyTheSamePersonsFrozenOccupation() {
        counterSession("解体業","35",true,true);service.upsertFor(slipId,SlipLegalLedgerService.Origin.WEB);
        jdbc.update("UPDATE counter_sessions SET submitted_json='{\"declared\":{}}'");
        service.upsertFor(slipId,SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_occupation")).isEqualTo("解体業");
        long other=jdbc.queryForObject("INSERT INTO customers(name,customer_kind) VALUES ('別人','INDIVIDUAL') RETURNING id",Long.class);
        jdbc.update("UPDATE slips SET customer_id=?,customer_name='別人' WHERE id=?",other,slipId);
        service.upsertFor(slipId,SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_occupation")).isNull();
    }
    @Test void aLaterMasterChangeDoesNotReplaceTheSamePersonsFrozenOccupation() {
        counterSession("解体業","35",true,true);service.upsertFor(slipId,SlipLegalLedgerService.Origin.WEB);
        jdbc.update("UPDATE counter_sessions SET submitted_json='{\"declared\":{}}'");
        jdbc.update("UPDATE customers SET occupation='後日の主档' WHERE id=?",customerId);
        service.upsertFor(slipId,SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_occupation")).isEqualTo("解体業");
    }
    @Test void theSameDocumentedCorporateDriverKeepsOccupationButAnotherDriverDoesNot() {
        jdbc.update("UPDATE customers SET customer_kind='CORPORATE' WHERE id=?",customerId);
        long firstIntake=intakeReading("合成住所A");
        jdbc.update("UPDATE customer_id_document_intake SET doc_no='000000000111',id_birth_date='1980-01-01' WHERE id=?",firstIntake);
        counterSession(null,"35",true,true,firstIntake);
        jdbc.update("UPDATE counter_sessions SET submitted_json='{\"declared\":{\"contact\":{\"occupation\":\"運転手\"}}}'");
        service.upsertFor(slipId,SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_occupation")).isEqualTo("運転手");
        jdbc.update("UPDATE counter_sessions SET submitted_json='{\"declared\":{}}'");
        service.upsertFor(slipId,SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_occupation")).isEqualTo("運転手");
        long nextIntake=intakeReading("合成住所B");
        jdbc.update("UPDATE customer_id_document_intake SET doc_no='000000000111',id_birth_date='1980-01-01' WHERE id=?",nextIntake);
        jdbc.update("UPDATE counter_sessions SET intake_id=?",nextIntake);
        service.upsertFor(slipId,SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_occupation")).isEqualTo("運転手");
        jdbc.update("UPDATE customer_id_document_intake SET doc_no='000000000222',id_birth_date='1990-02-02' WHERE id=?",nextIntake);
        service.upsertFor(slipId,SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_occupation")).isNull();
    }
    @Test void corporateVisitorNeverInheritsCompanyOrOldPersonalSyncedOccupation() {
        jdbc.update("UPDATE customers SET customer_kind='CORPORATE',occupation='会社の旧値' WHERE id=?",customerId);
        counterSession(null,"35",true,true);syncedOccupation("旧個人の職業","PC");
        service.upsertFor(slipId,SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_occupation")).isNull();
    }

    @Test void existingPersonalOccupationSurvivesAnOccupationFreeReception() {
        jdbc.update("UPDATE customers SET occupation='建設業' WHERE id=?",customerId);
        counterSession(null,"35",true,true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_occupation")).isEqualTo("建設業");
    }

    /**
     * この伝票に結び付いた「送信済みの受付」を 1 件置く。
     *
     * @param idDocument 証件の中身を読めた便なら非 null（{@code submitted_json} に載る）
     * @param signed     面前で署名を書かせたか
     */
    private void counterSession(String occupation, String age, boolean idDocument, boolean signed) {
        counterSession(occupation, age, idDocument, signed, null);
    }

    private void counterSession(String occupation, String age, boolean idDocument, boolean signed, Long intakeId) {
        LocalDateTime now = LocalDateTime.now();
        java.util.UUID deviceId = java.util.UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup,"
                        + " issued_at, issued_by) VALUES (?,?,?,?,?,?,'検査')",
                // code_lookup は UNIQUE。端末ごとに違う値を入れる（固定値だと 2 件目で落ちる）
                deviceId, "検査用 iPad", "0".repeat(32), "0".repeat(64),
                (deviceId.toString().replace("-", "") + "0".repeat(32)), now);
        String json = "{\"identityConfirmed\":true"
                + (idDocument ? ",\"idDocument\":{\"name\":\"" + ID_ONLY_NAME + "\"}" : "")
                + ",\"declared\":{\"name\":\"申告 太郎\",\"address\":\"東京都港区1-2-3\""
                + (occupation == null ? "" : ",\"occupation\":\"" + occupation + "\"")
                + (age == null ? "" : ",\"age\":\"" + age + "\"")
                + "}}";
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, slip_id,"
                        + " step, status, submitted_json, submitted_at, signed_at, collected_at,"
                        + " intake_id, created_at, updated_at, expires_at)"
                        + " VALUES (?,?,1,'受付 花子',?, 'DONE','COMPLETED',?,?,?,?,?,?,?,?)",
                java.util.UUID.randomUUID(), deviceId, slipId, json, now,
                signed ? now : null, now, intakeId, now, now, now.plusHours(1));
        // 本物の結び付け（attachSlip）は受付 ↔ 伝票の表にも 1 行書く（V124）。読み手はそちらを引く
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                + "SELECT id, slip_id, 1, created_at FROM counter_sessions WHERE slip_id IS NOT NULL "
                + "ON CONFLICT DO NOTHING");
    }

    /**
     * 申告の住所・電話を指定して受付を 1 件置く。
     *
     * <p>⚠️ <b>主档と違う値を渡すこと。</b>固定データを主档と同じにすると、
     * 「申告のほうを採ったか」を見る断言が<b>反証不能</b>になる
     * （`fixture-equal-to-fallback-kills-assertion`）。</p>
     */
    private void counterSessionDeclaring(String address, String phone, boolean idDocument) {
        counterSessionDeclaring(address, phone, idDocument, null);
    }

    /** この便で預かった証件（表）。住所は読み（ocr_json）にだけ在る —— 預かりの列は顧客へ渡すまで空 */
    private long intakeReading(String address) {
        return jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no, side, doc_type, mime, byte_size,"
                        + " sha256, image_bytes, source, ocr_status, ocr_json, created_at)"
                        + " VALUES ('8888','FRONT','運転免許証','image/jpeg',1,?,decode('00','hex'),'COUNTER','DONE',"
                        + " CAST(? AS text),?) RETURNING id",
                Long.class, "i".repeat(64), "{\"address\":\"" + address + "\"}", LocalDateTime.now());
    }

    private void counterSessionDeclaring(String address, String phone, boolean idDocument, Long intakeId) {
        LocalDateTime now = LocalDateTime.now();
        java.util.UUID deviceId = java.util.UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup,"
                        + " issued_at, issued_by) VALUES (?,?,?,?,?,?,'検査')",
                deviceId, "検査用 iPad", "0".repeat(32), "0".repeat(64),
                (deviceId.toString().replace("-", "") + "0".repeat(32)), now);
        String json = "{\"identityConfirmed\":true"
                + (idDocument ? ",\"idDocument\":{\"name\":\"" + ID_ONLY_NAME + "\"}" : "")
                + ",\"declared\":{\"name\":\"申告 太郎\",\"occupation\":\"解体業\",\"age\":\"45\""
                + (address == null ? "" : ",\"address\":\"" + address + "\"")
                + (phone == null ? "" : ",\"phone\":\"" + phone + "\"")
                + "}}";
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, slip_id,"
                        + " step, status, submitted_json, submitted_at, signed_at, collected_at,"
                        + " intake_id, created_at, updated_at, expires_at)"
                        + " VALUES (?,?,1,'受付 花子',?, 'DONE','COMPLETED',?,?,?,?,?,?,?,?)",
                java.util.UUID.randomUUID(), deviceId, slipId, json, now, now, now, intakeId, now, now, now.plusHours(1));
        // 本物の結び付け（attachSlip）は受付 ↔ 伝票の表にも 1 行書く（V124）。読み手はそちらを引く
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                + "SELECT id, slip_id, 1, created_at FROM counter_sessions WHERE slip_id IS NOT NULL "
                + "ON CONFLICT DO NOTHING");
    }

    @Test
    @DisplayName("🔴 第④種: 客が申告した住所・電話が台帳へ載る（法が要求する記録）")
    void theFourthMethodRecordsTheDeclaredAddressAndPhone() {
        // 主档は「東京都港区1-2-3」/「090-1111-2222」。申告はそれと別の値
        counterSessionDeclaring("神奈川県横浜市鶴見区9-9-9", "045-999-8888", /* idDocument */ false);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("antique_check_method")).isEqualTo("DECLARATION_AND_SIGNATURE");
        assertThat(r.get("counterparty_address")).isEqualTo("神奈川県横浜市鶴見区9-9-9");
        assertThat(r.get("counterparty_phone")).isEqualTo("045-999-8888");
    }

    @Test
    @DisplayName("🔴 証明書を読めた便は、客が確かめた証明書の住所を台帳へ載せる（大王 2026-09-27 10:4x・主档より勝つ）")
    void idReadVisitRecordsTheConfirmedIdAddress() {
        // 主档は「東京都港区1-2-3」。証件を読めた便で客が確かめた住所はそれと別の値
        counterSessionDeclaring(ID_ONLY_ADDRESS, "045-999-8888", /* idDocument */ true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("antique_check_method")).isEqualTo("ID_PRESENTED");
        assertThat(r.get("counterparty_address")).isEqualTo(ID_ONLY_ADDRESS);
        assertThat(r.get("counterparty_phone")).isEqualTo("045-999-8888");
        // 氏名は従来どおり証件から載せない（台帳の氏名は伝票の相手方名）
        String whole = row().values().stream().map(String::valueOf).collect(Collectors.joining(" | "));
        assertThat(whole).doesNotContain(ID_ONLY_NAME);
    }

    @Test
    @DisplayName("🔴 証明書を読めた便で申告の住所が空なら、この便で預かった証明書の読みを載せる")
    void idReadVisitFallsBackToTheIntakeReading() {
        counterSessionDeclaring(null, null, /* idDocument */ true, intakeReading("大阪府大阪市北区7-7-7"));
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_address")).isEqualTo("大阪府大阪市北区7-7-7");
    }

    @Test
    @DisplayName("🔴 受付を通らない便で主档の住所が空なら、この客の手元の証明書（表）の住所を載せる")
    void masterBlankFallsBackToTheStoredIdAddress() {
        jdbc.update("UPDATE customers SET address = NULL WHERE id = ?", customerId);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_address")).isEqualTo(ID_ONLY_ADDRESS);
    }

    @Test
    @DisplayName("🔴 法人は主档の住所（本店所在地）—— 来店した担当者の申告住所では置き換えない")
    void corporateKeepsTheHeadOffice() {
        jdbc.update("UPDATE customers SET customer_kind = 'CORPORATE' WHERE id = ?", customerId);
        counterSessionDeclaring("担当者ノ自宅住所", null, /* idDocument */ true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        Map<String, Object> r = row();
        assertThat(r.get("counterparty_kind")).isEqualTo("CORPORATE");
        assertThat(r.get("counterparty_address")).isEqualTo("東京都港区1-2-3");
    }

    @Test
    @DisplayName("🔴 区分が未設定でも社名から法人と判る客は法人として扱う（CustomerCategoryResolver）")
    void corporateByNameWhenKindIsUnset() {
        jdbc.update("UPDATE customers SET customer_kind = NULL, name = '株式会社 架空金属' WHERE id = ?", customerId);
        counterSessionDeclaring("担当者ノ自宅住所", null, /* idDocument */ true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        Map<String, Object> r = row();
        assertThat(r.get("counterparty_kind")).isEqualTo("CORPORATE");
        assertThat(r.get("counterparty_address")).isEqualTo("東京都港区1-2-3");
    }

    @Test
    @DisplayName("🔴 期限切れの証明書＋受付の署名: 台帳の書き出しで古物は確認済（④）・金属盗は要対応（大王 2026-09-27 11:2x）")
    void expiredIdWithSignatureReadsThroughTheExport() {
        jdbc.update("UPDATE customer_id_documents SET expires_on = ? WHERE customer_id = ?", LocalDate.of(2020, 1, 1), customerId);
        counterSessionDeclaring("神奈川県架空市1-1-1", null, /* idDocument */ true);   // signed_at が入る受付
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("id_doc_expiry_state")).isEqualTo("EXPIRED");

        String csv = new String(new com.scrapmetalrecycling.service.LegalLedgerExportService(jdbc)
                .csv(new com.scrapmetalrecycling.service.LegalLedgerPdfService.Criteria(null, null, null, null, null, null, null)),
                java.nio.charset.StandardCharsets.UTF_8);
        assertThat(csv).contains("証明書期限外・申告＋署名（④）");      // 署名は受付から引いている（台帳の行には無い）
        assertThat(csv).contains("証明書の期限切れ（無効）");            // 銅（ピカ線）の側は各自で要対応
    }

    @Test
    @DisplayName("🔴 住所の補完: 空欄だけを埋め・他の欄は動かさず・追記を 1 行残し・2 回目は何もしない")
    void addressBackfillFillsOnlyTheBlankAndLeavesATrail() {
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        // 09-26 の本番と同じ形: 行は在るが住所が空。その後に主档の氏名が直った（凍結した行へ流れてはいけない）
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_address = NULL WHERE slip_id = ?", slipId);
        jdbc.update("UPDATE customers SET name = '後から直した 氏名' WHERE id = ?", customerId);
        counterSessionDeclaring("静岡県架空市1-1-1", null, /* idDocument */ true);
        int changesBefore = jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger_changes", Integer.class);

        var preview = service.backfillBlankAddresses(false);
        assertThat(preview.blankRows()).isEqualTo(1);
        assertThat(preview.fillable()).isEqualTo(1);
        assertThat(preview.slipNos()).containsExactly(90001);
        assertThat(row().get("counterparty_address")).as("数えるだけでは書かない").isNull();

        var done = service.backfillBlankAddresses(true);
        assertThat(done.fillable()).isEqualTo(1);
        Map<String, Object> r = row();
        assertThat(r.get("counterparty_address")).isEqualTo("静岡県架空市1-1-1");
        assertThat(r.get("counterparty_name")).as("住所以外は凍結のまま").isEqualTo("申告 太郎");
        Map<String, Object> trail = jdbc.queryForMap(
                "SELECT changed_by, changes::text AS changes FROM slip_legal_ledger_changes ORDER BY id DESC LIMIT 1");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger_changes", Integer.class))
                .isEqualTo(changesBefore + 1);
        assertThat(trail.get("changed_by")).isEqualTo(SlipLegalLedgerService.ADDRESS_BACKFILL_ACTOR);
        assertThat((String) trail.get("changes")).contains("counterparty_address").contains("静岡県架空市1-1-1");

        var again = service.backfillBlankAddresses(true);
        assertThat(again.blankRows()).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger_changes", Integer.class))
                .isEqualTo(changesBefore + 1);
    }

    @Test
    @DisplayName("住所の補完はテストの伝票を数えない")
    void addressBackfillSkipsTestSlips() {
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_address = NULL WHERE slip_id = ?", slipId);
        jdbc.update("UPDATE slips SET is_test = TRUE WHERE id = ?", slipId);
        assertThat(service.backfillBlankAddresses(true).blankRows()).isZero();
        assertThat(row().get("counterparty_address")).isNull();
    }

    /**
     * 🔴 2026-09-20、大王の実機で踏んだ（伝票 100022・大王本人）。
     *
     * <p>住所と電話を<b>同じ条件</b>で括っていたため、証件を出した客の電話が
     * 台帳から丸ごと落ちていた（客は iPad で打ったのに CSV の電話欄は空）。
     * 電話は証件に載らないので門は要らない。</p>
     */
    @Test
    @DisplayName("🔴 証明書を出した便でも、客が打った電話は台帳へ載る（電話は証明書に無い）")
    void declaredPhoneIsRecordedEvenWhenTheIdWasRead() {
        // 主档の連絡先を消しておく（この客はまだ電話を登録していない＝実機と同じ形）
        jdbc.update("DELETE FROM customer_contacts WHERE customer_id = ?", customerId);
        counterSessionDeclaring(ID_ONLY_ADDRESS, "090-1234-5678", /* idDocument */ true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("antique_check_method")).isEqualTo("ID_PRESENTED");
        assertThat(r.get("counterparty_phone")).isEqualTo("090-1234-5678");
        // 住所も客が確かめた値が載る（2026-09-27 10:4x 以降。それまでは主档のままだった）
        assertThat(r.get("counterparty_address")).isEqualTo(ID_ONLY_ADDRESS);
    }

    @Test
    @DisplayName("🔴 主档に電話が在っても、その日その人が言った番号が勝つ（台帳は取引ごとの凍結）")
    void declaredPhoneWinsOverTheMaster() {
        // 固定データは主档（090-1111-2222）と<b>違う</b>値（同じにすると断言が反証不能）
        counterSessionDeclaring(null, "090-9999-0000", /* idDocument */ true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_phone")).isEqualTo("090-9999-0000");
    }

    @Test
    @DisplayName("申告が空なら主档が残る（空で上書きして記録を消さない）")
    void blankDeclarationDoesNotEraseTheMaster() {
        counterSessionDeclaring(null, null, /* idDocument */ false);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("counterparty_address")).isEqualTo("東京都港区1-2-3");
        assertThat(r.get("counterparty_phone")).isEqualTo("090-1111-2222");
    }

    @Test
    @DisplayName("🔴 第④種: 客が申告した職業と年齢が台帳へ載り、確認方法は「申告および署名」")
    void theFourthMethodIsRecordedFromTheDeclaration() {
        counterSession("会社員", "48", false, true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("counterparty_occupation")).isEqualTo("会社員");
        assertThat(r.get("antique_check_method")).isEqualTo("DECLARATION_AND_SIGNATURE");
        // 提示は受けていないので提示日は空のまま（在る写しを「本日提示」にしない）
        assertThat(r.get("id_doc_presented_on")).isNull();
    }

    @Test
    @DisplayName("🔴 職業は PC でも入れられる（大王 2026-09-27「两边录入」）: 客が答えていなくても、操作員が入れた職業が台帳に載る")
    void occupationEnteredOnThePcReachesTheLedger() {
        counterSession(null, "48", false, true);
        syncedOccupation("自営業", "OPERATOR");
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        assertThat(row().get("counterparty_occupation")).isEqualTo("自営業");
    }

    @Test
    @DisplayName("🔴 職業は最後に書いた側が勝つ: 客が「会社員」と答えた後に操作員が「自営業」へ直したら台帳は「自営業」")
    void theLastWrittenOccupationWins() {
        counterSession("会社員", "48", false, true);
        syncedOccupation("自営業", "OPERATOR");
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        assertThat(row().get("counterparty_occupation")).isEqualTo("自営業");
    }

    @Test
    @DisplayName("🔴 display に職業が在っても、両側入力の窓で誰も書いていなければ（who に無い）台帳は客の申告を使う")
    void occupationWithoutAWriterDoesNotOverrideTheDeclaration() {
        counterSession("会社員", "48", false, true);
        // 車牌の格だけを両側入力で書いた受付。職業は PC の全体送信に乗ってきただけで、正本ではない
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE slip_id = ?",
                "{\"occupation\":\"自営業\",\"plateRegion\":\"品川\","
                        + "\"plateSync\":{\"rev\":1,\"by\":\"OPERATOR\",\"who\":{\"plateRegion\":\"OPERATOR\"}}}", slipId);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        assertThat(row().get("counterparty_occupation")).isEqualTo("会社員");
    }

    /** 両側入力の正本（display_json の occupation と書き手）を、この伝票の受付に置く */
    private void syncedOccupation(String occupation, String by) {
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE slip_id = ?",
                "{\"occupation\":\"" + occupation + "\",\"plateSync\":{\"rev\":1,\"by\":\"" + by
                        + "\",\"who\":{\"occupation\":\"" + by + "\"}}}", slipId);
    }

    @Test
    @DisplayName("🔴 証明書を読めた便は「証明書提示」。職業は聞いていないので空（裁定 27）")
    void presentedIdIsRecordedAsSuch() {
        counterSession(null, null, true, true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("antique_check_method")).isEqualTo("ID_PRESENTED");
        assertThat(r.get("counterparty_occupation")).isNull();
        assertThat(r.get("id_doc_presented_on")).isNotNull();
    }

    @Test
    @DisplayName("🔴 iPad が忘れても「提示を受けた」は消えない —— 預かりが在れば証明書提示（2026-09-19 本番事故）")
    void presentedIsDecidedByTheIntakeNotByWhatTheTabletSaid() {
        /*
         * 本番で実際に起きた形（2026-09-19 実測）:
         * 客は運転免許証を台に置き、読み取りも成功した。ところが iPad の画面を
         * 再読込（あるいは中断から復帰）すると、読み取り結果は<b>端末の記憶ごと消える</b>。
         * その状態で客が進むと、送られて来る申告に idDocument が入らない ——
         * 以前はそれだけを見ていたので、台帳に「未提示・申告および署名」と刷られた。
         * 出したのに出していないと書く＝<b>虚偽記載</b>。
         *
         * だから判定は<b>消えない事実</b>（この受付に預かりが結び付いているか）で行う。
         */
        counterSession(null, null, /* idDocument（iPad の申告） */ false, true, /* intake_id */ 4242L);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("antique_check_method")).isEqualTo("ID_PRESENTED");
        assertThat(r.get("id_doc_presented_on")).isNotNull();
    }

    @Test
    @DisplayName("🔴 前回の写しを再利用した受付（大王 2026-09-29）は「本日提示」にしない —— 申告＋署名・提示日は空")
    void reusedStoredCopyIsNotRecordedAsPresentedToday() {
        long reused = intakeReading("東京都港区1-2-3");
        jdbc.update("UPDATE customer_id_document_intake SET attached_by_name = ? WHERE id = ?",
                com.scrapmetalrecycling.service.CounterSessionService.REUSED_FRONT_MARK, reused);
        // iPad は読み取り済みの画面から始まるので idDocument を送ってくる —— それでも提示に数えない
        counterSession(null, "45", /* idDocument */ true, /* signed */ true, reused);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("antique_check_method")).isEqualTo("DECLARATION_AND_SIGNATURE");
        assertThat(r.get("id_doc_presented_on")).as("写しが手元に在るだけの日を提示日にしない").isNull();
    }

    @Test
    @DisplayName("預かりが無く申告も無い便は、従来どおり「申告および署名」（この修正で緩めていない）")
    void withoutIntakeAndWithoutDeclarationItStaysTheFourthMethod() {
        // 陰性対照。上の変更が「何でも提示扱い」になっていないことを見る
        counterSession(null, null, false, true, null);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        assertThat(row().get("antique_check_method")).isEqualTo("DECLARATION_AND_SIGNATURE");
    }

    @Test
    @DisplayName("🔴 年齢は証明書が優先。読めた便では客の申告値を使わない（裁定 22）")
    void theAgeFromTheIdDocumentWinsOverTheDeclaration() {
        counterSession("会社員", "99", true, true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        // 誕生日 1990-06-01・取引日 2026-01-10 → 35。申告の 99 ではない
        assertThat(row().get("counterparty_age")).isEqualTo(35);
    }

    @Test
    @DisplayName("証明書の生年月日が読み違いで範囲外なら、申告の年齢へ譲る")
    void anOutOfRangeDocumentAgeFallsBackToTheDeclaration() {
        jdbc.update("UPDATE customer_id_documents SET id_birth_date = ? WHERE customer_id = ?",
                LocalDate.of(2090, 1, 1), customerId);
        counterSession("会社員", "48", true, true);

        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        assertThat(row().get("counterparty_age")).isEqualTo(48);
    }

    @Test
    @DisplayName("署名が無ければ第④種を名乗らない（申告だけでは法を満たさない）")
    void withoutASignatureTheFourthMethodIsNotClaimed() {
        counterSession("会社員", "48", false, false);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("antique_check_method")).isNull();
    }

    @Test
    @DisplayName("🔴 銅 × 証明書を読めない × 写しが在る → 「既往の写しによる確認」。提示とは書かない")
    void copperWithoutPresentationFallsBackToThePriorCopy() {
        counterSession("会社員", "48", false, true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        // setup の明細に「ピカ線（線類）」が在るので銅に該当する
        assertThat(row().get("copper_line")).isEqualTo(true);
        assertThat(row().get("theft_law_check")).isEqualTo("PRIOR_COPY_NO_PRESENTATION_TODAY");
    }

    @Test
    @DisplayName("🔴 銅 × 写しも無い → 「未了」。買ったことは隠さない（大王裁定 2026-09-17）")
    void copperWithNoCopyAtAllIsRecordedAsNotCompleted() {
        jdbc.update("DELETE FROM customer_id_documents");
        counterSession("会社員", "48", false, true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("theft_law_check")).isEqualTo("NOT_COMPLETED");
    }

    /**
     * 🔴 この検査が無いと、直前の「銅でない便は対象外」という守りが<b>飾り</b>になる
     * （変異で確かめた: 条件から {@code !copper} を外しても他の 22 例は全部緑のままだった）。
     * 固定データの明細に必ずピカ線が入っているせいで、<b>銅でない側が一度も通らない</b>。
     */
    @Test
    @DisplayName("🔴 受付を通っても、銅を含まない便の本人確認欄は NULL（金属盗対策法の対象外）")
    void aNonCopperSlipLeavesTheTheftLawColumnNullEvenWithASession() {
        jdbc.update("DELETE FROM slip_items WHERE slip_id = ? AND category = '線類'", slipId);
        counterSession("会社員", "48", false, true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("copper_line")).isEqualTo(false);
        assertThat(r.get("theft_law_check")).isNull();
        // 古物営業法のほうは銅と関係なく埋まる（2 欄に割った意味がここに出る）
        assertThat(r.get("antique_check_method")).isEqualTo("DECLARATION_AND_SIGNATURE");
    }

    @Test
    @DisplayName("🔴 陰性対照: 受付を通らなかった便は両方 NULL。記録が無いのに「未了」と書かない")
    void slipsWithoutACounterSessionKeepBothColumnsNull() {
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.EXCEL);

        Map<String, Object> r = row();
        assertThat(r.get("antique_check_method")).isNull();
        // 銅に該当していても、何が起きたかの記録が無いので「未了」とは書かない
        assertThat(r.get("copper_line")).isEqualTo(true);
        assertThat(r.get("theft_law_check")).isNull();
    }

    @Test
    @DisplayName("「48歳」と打たれても数字だけ拾う。範囲外（CHECK 違反）は捨てて行は残す")
    void theDeclaredAgeIsCleanedBeforeItReachesTheColumn() {
        jdbc.update("DELETE FROM customer_id_documents");   // 証件からの年齢を消して申告だけにする
        counterSession("会社員", "48歳", false, true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_age")).isEqualTo(48);

        jdbc.update("DELETE FROM counter_sessions");
        counterSession("会社員", "999", false, true);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("counterparty_age")).isNull();
    }

    @Test
    @DisplayName("2 回呼んでも行は 1 本（伝票を直したら台帳も追随する）")
    void upsertDoesNotDuplicate() {
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        jdbc.update("UPDATE slips SET total_amount = 99000 WHERE id = ?", slipId);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.EXCEL);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger", Integer.class)).isEqualTo(1);
        assertThat(((Number) row().get("total_amount")).longValue()).isEqualTo(99000L);
        assertThat(row().get("origin")).isEqualTo("EXCEL");
    }

    @Test
    @DisplayName("伝票が無ければ行を作らず false（台帳の失敗で伝票を巻き添えにしない）")
    void missingSlipIsNotAnException() {
        assertThat(service.upsertFor(999_999L, SlipLegalLedgerService.Origin.WEB)).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger", Integer.class)).isZero();
    }

    // ─────────────────────────────────────────────────────────────
    // 存量の回填（本番と同じ規模で 1 度流して読み戻す）
    // ─────────────────────────────────────────────────────────────

    @Test
    @DisplayName("本番規模（900 枚）で回填が通り、母数が 0 になる")
    void backfillAtProductionScale() {
        // setup の 1 枚に加えて 899 枚 = 本番の実測枚数（2026-09-16 時点 899 枚）
        LocalDateTime now = LocalDateTime.now();
        for (int i = 0; i < 899; i++) {
            long id = jdbc.queryForObject(
                    "INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, region, "
                            + " operator_name, total_net_weight, total_amount, tax_amount, slip_type, status, "
                            + " payment_method, created_at) "
                            + "VALUES (?, ?, ?, '申告 太郎', '8888', '東京', '受付 花子', 10.0, 1000, 90, "
                            + " 'PURCHASE', 'SAVED', 'CASH', ?) RETURNING id",
                    Long.class, 91000 + i, LocalDateTime.of(2026, 2, 1, 9, 0), customerId, now);
            // 3 枚に 1 枚を銅側にして、回填後に件数で確かめられるようにする
            jdbc.update("INSERT INTO slip_items (slip_id, line_no, product_name, category, net_weight, unit_price, amount) "
                    + "VALUES (?,1,?,?,10.0,100,1000)", id,
                    i % 3 == 0 ? "ピカ線" : "鉄くず", i % 3 == 0 ? "線類" : "鉄類");
        }

        assertThat(service.pendingCount()).as("回填前の母数").isEqualTo(900);

        int done = service.backfillMissing(2000);

        assertThat(done).isEqualTo(900);
        assertThat(service.pendingCount()).as("回填後は 0 枚").isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger", Integer.class)).isEqualTo(900);

        // 銅の件数を読み戻す: 899 枚のうち i%3==0 が 300 枚 + setup の 1 枚（線類あり）
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger WHERE copper_line", Integer.class))
                .as("銅該当の枚数").isEqualTo(301);
    }

    @Test
    @DisplayName("回填は既に在る行を触らない（稼働中に書かれた行を古い計算で上書きしない）")
    void backfillDoesNotOverwriteExistingRows() {
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("origin")).isEqualTo("WEB");

        int done = service.backfillMissing(2000);

        assertThat(done).as("載せる物がもう無い").isZero();
        assertThat(row().get("origin")).as("WEB のまま。EXCEL で塗り替えられていない").isEqualTo("WEB");
    }

    @Test
    @DisplayName("回填は 1 枚が失敗しても次の枚へ進む（先頭の 1 枚で全部を止めない）")
    void backfillSkipsAFailingSlipAndCarriesOn() {
        LocalDateTime now = LocalDateTime.now();
        long next = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, operator_name, "
                        + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at) "
                        + "VALUES (92001, ?, ?, '申告 太郎', '8888', '受付 花子', 10, 1000, 91, 'PURCHASE', 'SAVED', 'CASH', ?) "
                        + "RETURNING id",
                Long.class, LocalDateTime.of(2026, 2, 1, 9, 0), customerId, now);
        long failing = slipId;
        SlipLegalLedgerService failsOnFirst = new SlipLegalLedgerService(jdbc) {
            @Override
            public boolean upsertFor(long id, Origin origin) {
                if (id == failing) throw new IllegalStateException("この 1 枚だけ書けない");
                return super.upsertFor(id, origin);
            }
        };

        int done = failsOnFirst.backfillMissing(2000);

        assertThat(done).as("書けた枚数だけ数える").isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger WHERE slip_id = ?", Integer.class, next))
                .as("後ろの枚は載っている").isEqualTo(1);
        assertThat(failsOnFirst.pendingCount()).as("書けなかった枚は未記帳のまま残る").isEqualTo(1);
    }

    @Test
    @DisplayName("回填は実際の入口（事務の代理）でも、SQL で落ちた 1 枚だけ外して前後の枚を残す")
    void backfillThroughTheTransactionalProxyKeepsTheOtherSlipsWhenOneFailsInSql() {
        LocalDateTime now = LocalDateTime.now();
        for (int slipNo : new int[] {92001, 92002}) {
            jdbc.update("INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, operator_name, "
                            + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at) "
                            + "VALUES (?, ?, ?, '申告 太郎', '8888', '受付 花子', 10, 1000, 91, 'PURCHASE', 'SAVED', 'CASH', ?)",
                    slipNo, LocalDateTime.of(2026, 2, 1, 9, 0), customerId, now);
        }
        org.springframework.jdbc.datasource.DataSourceTransactionManager tx =
                new org.springframework.jdbc.datasource.DataSourceTransactionManager(jdbc.getDataSource());
        service.setTransactionManager(tx);
        org.springframework.aop.framework.ProxyFactory proxy = new org.springframework.aop.framework.ProxyFactory(service);
        proxy.setProxyTargetClass(true);
        proxy.addAdvice(new org.springframework.transaction.interceptor.TransactionInterceptor(
                (org.springframework.transaction.TransactionManager) tx,
                new org.springframework.transaction.annotation.AnnotationTransactionAttributeSource()));
        SlipLegalLedgerService viaProxy = (SlipLegalLedgerService) proxy.getProxy();

        // 真ん中の 1 枚だけ DB の制約で落とす（例外の差し込みでは PostgreSQL の取引は壊れない）
        jdbc.execute("ALTER TABLE slip_legal_ledger ADD CONSTRAINT ck_test_reject_one CHECK (slip_no <> 92001) NOT VALID");
        int done;
        try {
            done = viaProxy.backfillMissing(2000);
        } finally {
            jdbc.execute("ALTER TABLE slip_legal_ledger DROP CONSTRAINT ck_test_reject_one");
        }

        assertThat(done).as("本当に残った枚数だけ数える").isEqualTo(2);
        assertThat(jdbc.queryForList("SELECT slip_no FROM slip_legal_ledger ORDER BY slip_no", Integer.class))
                .as("落ちた枚の前後は巻き戻らない").containsExactly(90001, 92002);
        assertThat(service.pendingCount()).as("落ちた枚は未記帳のまま残る").isEqualTo(1);
    }

    // ─────────────────────────────────────────────────────────────
    // 合規の欠け（物差し）
    // ─────────────────────────────────────────────────────────────

    /** 台帳へ 1 行を直に置く小道具。欠けの数え方だけを見たいので伝票は作らない */
    private void ledgerRow(int slipNo, LocalDate on, long amount, boolean copper, String expiryState) {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO slip_legal_ledger (slip_no, origin, transacted_on, total_amount, "
                        + " copper_line, id_doc_expiry_state, counterparty_name, created_at, updated_at) "
                        + "VALUES (?,?,?,?,?,?,?,?,?)",
                slipNo, "EXCEL", on, amount, copper, expiryState, "架空 太郎", now, now);
    }

    @Test
    @DisplayName("欠けの内訳は伝票の状態で分かれ、合計は欠けの件数と一致する（数字を減らさない）")
    void complianceGapBreaksDownByTheStateOfTheSlip() {
        LocalDate today = LocalDate.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE);
        LocalDateTime now = LocalDateTime.now();
        int no = 97100;
        for (String[] kind : new String[][]{{"PRINTED", "PURCHASE"}, {"PRINTED", "PURCHASE"}, {"PRINTED", "SALE"}, {"SAVED", "PURCHASE"}, {"VOID", "PURCHASE"}, {null, null}}) {
            Long slipId = kind[0] == null ? null : jdbc.queryForObject(
                    "INSERT INTO slips (slip_no, transaction_date, total_amount, status, slip_type, created_at) VALUES (?,?,?,?,?,?) RETURNING id",
                    Long.class, no, today, 50_000, kind[0], kind[1], now);
            jdbc.update("INSERT INTO slip_legal_ledger (slip_id, slip_no, origin, transacted_on, transacted_at, total_amount,"
                            + " copper_line, id_doc_expiry_state, created_at, updated_at) VALUES (?,?,'WEB',?,?,50000,true,'NONE',?,?)",
                    slipId, no, today, now, now, now);
            no++;
        }
        var g = service.complianceGap(today);
        // 大王 11-06 問答卡: 販売の行は銅・1 万円以上とも欠けにも母数にも数えない。行は台帳に残る
        assertThat(g.total()).isEqualTo(6);
        assertThat(g.highValueTotal()).isEqualTo(5);
        assertThat(g.highValueMissingId()).isEqualTo(5);
        assertThat(g.copperTotal()).isEqualTo(5);
        assertThat(g.copperMissingId()).isEqualTo(5);
        var b = g.highValueMissingBreakdown();
        assertThat(java.util.List.of(b.purchase(), b.sale(), b.saved(), b.voided(), b.deleted())).containsExactly(2, 0, 1, 1, 1);
        assertThat(g.copperMissingBreakdown()).isEqualTo(b);
    }

    @Test
    @DisplayName("大王 11-06: 販売の行は作廃でも銅・1 万円以上の欠けに入らず、年齢の欠けにも入らない（買取は入る）")
    void saleRowsStayOutOfTheAntiqueGaps() {
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        LocalDate today = LocalDate.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE);
        LocalDateTime now = LocalDateTime.now();
        int no = 97200;
        for (String[] kind : new String[][]{{"PRINTED", "PURCHASE"}, {"PRINTED", "SALE"}, {"VOID", "SALE"}}) {
            Long slipId = jdbc.queryForObject(
                    "INSERT INTO slips (slip_no, transaction_date, total_amount, status, slip_type, created_at) VALUES (?,?,?,?,?,?) RETURNING id",
                    Long.class, no, today, 50_000, kind[0], kind[1], now);
            jdbc.update("INSERT INTO slip_legal_ledger (slip_id, slip_no, origin, transacted_on, transacted_at, total_amount,"
                            + " copper_line, antique_check_method, id_doc_expiry_state, created_at, updated_at)"
                            + " VALUES (?,?,'WEB',?,?,50000,true,'DECLARATION_AND_SIGNATURE','NONE',?,?)",
                    slipId, no, today, now, now, now);
            no++;
        }
        var g = service.complianceGap(today);
        assertThat(g.total()).as("行は全部残る").isEqualTo(3);
        assertThat(g.highValueTotal()).isEqualTo(1);
        assertThat(g.highValueMissingId()).isEqualTo(1);
        assertThat(g.copperTotal()).isEqualTo(1);
        assertThat(g.copperMissingId()).isEqualTo(1);
        assertThat(g.missingAge()).as("年齢の欠けは買取の 1 行だけ").isEqualTo(1);
    }

    @Test
    @DisplayName("欠けの数え方: 銅と 1 万円以上を別々に数える")
    void complianceGapCounts() {
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        LocalDate today = LocalDate.of(2026, 9, 16);

        ledgerRow(1, today.minusDays(3), 5_000,  true,  "NONE");    // 銅・写し無し → 銅の欠け
        ledgerRow(2, today.minusDays(3), 5_000,  true,  "VALID");   // 銅・写し有り → 欠けではない
        ledgerRow(3, today.minusDays(2), 47_000, false, "NONE");    // 1万円以上・写し無し → 高額の欠け
        ledgerRow(4, today.minusDays(2), 47_000, true,  "NONE");    // 両方に該当
        ledgerRow(5, today.minusDays(1), 900,    false, "NONE");    // 銅でも高額でもない → どちらにも入らない

        var g = service.complianceGap(today);

        assertThat(g.total()).as("窓の中の母数").isEqualTo(5);
        assertThat(g.copperTotal()).isEqualTo(3);
        assertThat(g.copperMissingId()).as("銅で写しが無い").isEqualTo(2);
        assertThat(g.highValueTotal()).isEqualTo(2);
        assertThat(g.highValueMissingId()).as("1万円以上で写しが無い").isEqualTo(2);
    }

    @Test
    @DisplayName("v3.2 T2b②: 年齢の欠け —— 1 万円以上・個人・有効な証明書なしで年齢が無い（台帳が「要対応」になる形）")
    void complianceGapCountsMissingAgeOnlyWhereTheDeclarationNeedsIt() {
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        LocalDate today = LocalDate.of(2026, 10, 10);
        ledgerRow(31, today.minusDays(1), 50_000, false, "NONE");     // 個人・証件なし・年齢なし → 欠け
        ledgerRow(32, today.minusDays(1), 50_000, false, "EXPIRED");  // 期限切れ・年齢なし → 欠け（④の申告に年齢が要る）
        ledgerRow(33, today.minusDays(1), 50_000, false, "VALID");    // 有効な証件 → 年齢は要らない
        ledgerRow(34, today.minusDays(1), 50_000, false, "NONE");     // 年齢あり → 欠けではない
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_age=48 WHERE slip_no=34");
        ledgerRow(35, today.minusDays(1), 50_000, false, "NONE");     // 法人 → 年齢を聞かない
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_kind='CORPORATE' WHERE slip_no=35");
        ledgerRow(36, today.minusDays(1), 5_000, false, "NONE");      // 1 万円未満 → 対象外
        // 申告＋面前署名の便だけが年齢で確認済になる（④）。署名を付けた行で数える
        jdbc.update("UPDATE slip_legal_ledger SET antique_check_method='DECLARATION_AND_SIGNATURE' WHERE slip_no IN (31,32,34,35,36)");
        var g = service.complianceGap(today);
        assertThat(g.total()).isEqualTo(6);
        assertThat(g.missingAge()).as("年齢の欠け").isEqualTo(2);
    }

    @Test
    @DisplayName("#725 A 審 P2: 年齢の欠けは台帳の判定（LedgerLawJudgment.antiqueLaw）と同じ形 —— 年齢を入れれば確認済になる行だけ")
    void complianceGapMissingAgeFollowsTheLedgerJudgmentItself() {
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        LocalDate today = LocalDate.of(2026, 10, 10);
        // 台帳の区分は INDIVIDUAL / CORPORATE の 2 値（V101 ck_sll_kind）。個人事業主は INDIVIDUAL で載る → 法人以外は全部数える
        ledgerRow(41, today.minusDays(1), 50_000, false, "NONE");       // 個人（個人事業主もここ）・申告＋署名・年齢なし → 数える
        jdbc.update("UPDATE slip_legal_ledger SET antique_check_method='DECLARATION_AND_SIGNATURE' WHERE slip_no=41");
        ledgerRow(42, today.minusDays(1), 50_000, false, "NONE");       // 旧写し再利用＋署名のみ → 判定は年齢を見ない → 数えない
        jdbc.update("UPDATE slip_legal_ledger SET antique_check_method='REUSED_FRONT_SIGNATURE_ONLY' WHERE slip_no=42");
        ledgerRow(43, today.minusDays(1), 50_000, false, "NONE");       // PC 当日確認 → 判定は年齢を見ない → 数えない
        jdbc.update("UPDATE slip_legal_ledger SET antique_check_method='PC_VISIT_VERIFIED' WHERE slip_no=43");
        ledgerRow(44, today.minusDays(1), 3_000, false, "NONE");        // 1 万円未満でも電線等は対象 → 数える
        jdbc.update("UPDATE slip_legal_ledger SET item_summary='電線 10kg', antique_check_method='DECLARATION_AND_SIGNATURE' WHERE slip_no=44");
        ledgerRow(45, today.minusDays(1), 3_000, false, "NONE");        // 1 万円未満・電線でない → 対象外
        jdbc.update("UPDATE slip_legal_ledger SET antique_check_method='DECLARATION_AND_SIGNATURE' WHERE slip_no=45");
        var g = service.complianceGap(today);
        assertThat(g.missingAge()).as("申告＋署名の個人と電線等だけ").isEqualTo(2);
    }

    @Test
    @DisplayName("期限切れ・読取不能は「欠け」に数えない（別の問題として別に数える）")
    void expiredAndUnreadableAreNotCountedAsMissing() {
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        LocalDate today = LocalDate.of(2026, 9, 16);

        ledgerRow(11, today.minusDays(1), 50_000, true, "EXPIRED");
        ledgerRow(12, today.minusDays(1), 50_000, true, "UNKNOWN");

        var g = service.complianceGap(today);

        // 写しは在る（撮ってある）ので「記録が無い」には数えない
        assertThat(g.copperMissingId()).as("期限切れも読取不能も『写しが無い』ではない").isZero();
        assertThat(g.highValueMissingId()).isZero();
        // でも見えなくはしない —— 別の数として出す
        assertThat(g.expiredId()).isEqualTo(1);
        assertThat(g.unreadableExpiry()).isEqualTo(1);
    }

    @Test
    @DisplayName("窓は直近 12 か月。13 か月前は数えない（境界の前後を両方置く）")
    void twelveMonthWindow() {
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        LocalDate today = LocalDate.of(2026, 9, 16);

        ledgerRow(21, today.minusMonths(11), 50_000, true, "NONE");   // 窓の中
        ledgerRow(22, today.minusMonths(13), 50_000, true, "NONE");   // 窓の外

        var g = service.complianceGap(today);
        assertThat(g.total()).isEqualTo(1);
        assertThat(g.copperMissingId()).isEqualTo(1);
    }

    @Test
    @DisplayName("職業は『0 件』ではなく『そもそも集めていない』と言える（列が無い印）")
    void occupationIsNotJustZero() {
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        ledgerRow(31, LocalDate.of(2026, 9, 15), 50_000, true, "NONE");

        var g = service.complianceGap(LocalDate.of(2026, 9, 16));
        assertThat(g.withOccupation()).isZero();
        assertThat(g.occupationColumnExists())
                .as("0 件と『集めていない』を画面で言い分けるための印").isFalse();
    }
    @Test void inferredCorporateWithoutVisitorCannotBorrowSoleDocumentOwner() {
        corporateWithTwoDrivers();
        jdbc.update("DELETE FROM customer_id_documents WHERE doc_type = '運転免許証'");
        jdbc.update("UPDATE customers SET customer_kind=NULL WHERE id=?",customerId);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        assertThat(row().get("id_doc_type")).isNull();
        assertThat(row().get("counterparty_age")).isNull();
    }

    // ── 法人の電話（大王 2026-11-27 問答卡「两个都印」「公司电话保持选填」・伝票 104175 で「未取得」と刷られた）──

    /** 法人の受付を 1 件置く。表示に担当者（contactId）を載せ、申告は渡した JSON の declared（null なら電話の無い申告＝署名のみの便） */
    private void corporateSession(long contactId, String declaredJson) {
        LocalDateTime now = LocalDateTime.now();
        java.util.UUID deviceId = java.util.UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup,"
                        + " issued_at, issued_by) VALUES (?,?,?,?,?,?,'検査')",
                deviceId, "検査用 iPad", "0".repeat(32), "0".repeat(64),
                (deviceId.toString().replace("-", "") + "0".repeat(32)), now);
        // 申告なしの便（旧写し再利用・署名のみ）も完了した受付は submitted_json を持つ（V93 の CHECK）—— 電話の無い申告で表す
        String json = "{\"identityConfirmed\":true,\"declared\":"
                + (declaredJson == null ? "{\"party\":\"CORPORATE\"}" : declaredJson) + "}";
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, slip_id,"
                        + " step, status, submitted_json, submitted_at, signed_at, collected_at,"
                        + " display_json, created_at, updated_at, expires_at)"
                        + " VALUES (?,?,1,'受付 花子',?, 'DONE','COMPLETED',?,?,?,?,?,?,?,?)",
                java.util.UUID.randomUUID(), deviceId, slipId, json, now, now, now,
                "{\"partyKind\":\"CORPORATE\",\"contact\":{\"id\":" + contactId + "}}", now, now, now.plusHours(1));
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) "
                + "SELECT id, slip_id, 1, created_at FROM counter_sessions WHERE slip_id IS NOT NULL "
                + "ON CONFLICT DO NOTHING");
    }

    /** 法人の顧客にする。setup の主担当（申告 太郎・090-1111-2222）は<b>別人</b>として残し、来店の運転手を 1 人足す */
    private long corporateWithDriverPhone(String driverPhone, String companyPhone) {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("UPDATE customers SET name = '株式会社 架空金属', customer_kind = 'CORPORATE', phone = ? WHERE id = ?",
                companyPhone, customerId);
        return jdbc.queryForObject("INSERT INTO customer_contacts (customer_id, name, phone, is_primary, created_at, updated_at) "
                + "VALUES (?, '運転 三郎', ?, FALSE, ?, ?) RETURNING id", Long.class, customerId, driverPhone, now, now);
    }

    @Test
    @DisplayName("🔴 法人: iPad の申告の担当者電話（contact.phone）と会社電話（company.phone）が両方とも台帳へ載る")
    void corporateDeclarationRecordsTheDriverAndTheCompanyPhones() {
        long driver = corporateWithDriverPhone("080-0000-0001", "046-000-0001");
        corporateSession(driver, "{\"party\":\"CORPORATE\",\"company\":{\"name\":\"株式会社 架空金属\",\"phone\":\"046-777-7777\"},"
                + "\"contact\":{\"id\":" + driver + ",\"name\":\"運転 三郎\",\"phone\":\"090-7777-7777\"}}");
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("counterparty_kind")).isEqualTo("CORPORATE");
        assertThat(r.get("counterparty_phone")).isEqualTo("090-7777-7777");
        assertThat(r.get("counterparty_company_phone")).isEqualTo("046-777-7777");
    }

    @Test
    @DisplayName("🔴 法人で申告が無い便（旧写し再利用・署名のみ）: 来た担当者の電話と会社主档の電話。主担当（別人）の電話は使わない")
    void corporateWithoutDeclarationUsesTheVisitingDriverAndTheCompanyMaster() {
        long driver = corporateWithDriverPhone("080-0000-0002", "046-000-0002");
        corporateSession(driver, null);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("counterparty_phone")).isEqualTo("080-0000-0002");
        assertThat(r.get("counterparty_company_phone")).isEqualTo("046-000-0002");
    }

    @Test
    @DisplayName("法人で来た担当者が分からなければ、主担当（別人かもしれない）の電話で埋めない。会社電話は載る")
    void corporateWithUnknownDriverDoesNotBorrowThePrimaryContactsPhone() {
        corporateWithDriverPhone("080-0000-0003", "046-000-0003");
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("counterparty_phone")).isNull();
        assertThat(r.get("counterparty_company_phone")).isEqualTo("046-000-0003");
    }

    @Test
    @DisplayName("会社電話を受付で空へ訂正した便は空のまま（裁定 10-02「空への訂正も保持」・主档へ戻さない）")
    void anExplicitlyEmptiedCompanyPhoneStaysEmpty() {
        long driver = corporateWithDriverPhone("080-0000-0004", "046-000-0004");
        corporateSession(driver, "{\"party\":\"CORPORATE\",\"company\":{\"name\":\"株式会社 架空金属\",\"phone\":\"\"},"
                + "\"contact\":{\"id\":" + driver + ",\"phone\":\"090-4444-4444\"}}");
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("counterparty_phone")).isEqualTo("090-4444-4444");
        assertThat(r.get("counterparty_company_phone")).isNull();
    }

    @Test
    @DisplayName("個人: 連絡先の行が無くても、顧客主档の電話（V111・iPad が書く）が台帳へ載る。会社電話の欄は空")
    void individualFallsBackToTheCustomerMasterPhone() {
        jdbc.update("DELETE FROM customer_contacts WHERE customer_id = ?", customerId);
        jdbc.update("UPDATE customers SET phone = '090-5555-5555' WHERE id = ?", customerId);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);

        Map<String, Object> r = row();
        assertThat(r.get("counterparty_phone")).isEqualTo("090-5555-5555");
        assertThat(r.get("counterparty_company_phone")).isNull();
    }

    @Test
    @DisplayName("🔴 旧い法人の行の補完: 空の電話欄だけ埋め、埋まっている欄・個人の行は触らない。数えるだけなら書かない")
    void corporatePhoneBackfillFillsOnlyBlanks() {
        long driver = corporateWithDriverPhone("080-0000-0006", "046-000-0006");
        corporateSession(driver, null);
        service.upsertFor(slipId, SlipLegalLedgerService.Origin.WEB);
        // 修正前に作られた行を再現: 2 つとも空
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_phone = NULL, counterparty_company_phone = NULL WHERE slip_id = ?", slipId);

        var preview = service.backfillCorporatePhones(false);
        assertThat(preview.fillable()).isEqualTo(1);
        assertThat(preview.applied()).isFalse();
        assertThat(row().get("counterparty_phone")).as("数えるだけでは書かない").isNull();

        var done = service.backfillCorporatePhones(true);
        assertThat(done.slipNos()).containsExactly(90001);
        Map<String, Object> r = row();
        assertThat(r.get("counterparty_phone")).isEqualTo("080-0000-0006");
        assertThat(r.get("counterparty_company_phone")).isEqualTo("046-000-0006");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger_changes WHERE changed_by = ?",
                Integer.class, SlipLegalLedgerService.PHONE_BACKFILL_ACTOR)).isEqualTo(1);

        // 2 回目は何もしない（埋まった欄は書き換えない）
        assertThat(service.backfillCorporatePhones(true).fillable()).isZero();
    }

}
