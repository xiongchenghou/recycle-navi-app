package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.CounterContactCorrectionService;
import com.scrapmetalrecycling.service.CounterIdAutoTranscribeService;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.service.IdDocumentOcrService;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

/**
 * 🔴 証件で一意に確かめたお客様の氏名・住所・生年月日を、伝票の保存で<b>自動に</b>証件の内容へ揃える
 * （大王 2026-09-27 00:4x・裁定表 #352）—— 実 DB で主档の列・旧名・監査を読み戻す。
 *
 * <p>守りたいこと: ① 揃えるのは 3 項目だけ（電話・郵便番号は<b>消さない</b>）② 氏名・住所は客が iPad で確かめた値、
 * 生年月日は証件の読み ③ 別人・法人・同じ値のときは 1 列も書かない ④ 旧名は別名に残り、監査に伝票番号と前後が残る。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("証明書から自動転記（実 DB）")
class CounterIdAutoTranscribeIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("auto_transcribe_test").withUsername("test").withPassword("test");

    private static final CurrentActor ACTOR = new CurrentActor(3L, "kakuu", "架空 操作員", "OPERATOR", Set.of());
    private static final LocalDate ID_BIRTH = LocalDate.of(1980, 1, 1);

    private static SqlSessionFactory factory;
    private SqlSession session;
    private JdbcTemplate jdbc;
    private CounterIdAutoTranscribeService service;
    private CounterContactCorrectionService correction;
    private CustomerIdDocumentService idDocuments;
    private CustomerService customers;
    private CustomerIdDocumentAuditService auditService;
    private long customerId;
    private UUID deviceId;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("auto-transcribe", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void fixture() throws Exception {
        session = factory.openSession(false);
        jdbc = new JdbcTemplate(new SingleConnectionDataSource(session.getConnection(), true));
        customers = new CustomerService(session.getMapper(CustomerMapper.class), mock(SlipMapper.class),
                session.getMapper(CustomerFormerIdentityMapper.class),
                new CustomerHistoryMapper(jdbc, "archive_20260901"), jdbc);
        CustomerIdDocumentAuditService audit = new CustomerIdDocumentAuditService(jdbc);
        auditService = audit;
        idDocuments = new CustomerIdDocumentService(jdbc, audit, mock(IdDocumentOcrService.class), customers);
        service = new CounterIdAutoTranscribeService(jdbc, idDocuments, customers, audit);
        correction = new CounterContactCorrectionService(jdbc, customers);

        LocalDateTime now = LocalDateTime.now();
        customerId = jdbc.queryForObject("INSERT INTO customers (plate_no, name, address, birth_date, phone, postal_code, "
                        + " created_at, updated_at) VALUES ('4343', '架空 太朗', '神奈川県架空市1-2-3', ?, '045-000-1111', "
                        + " '252-0000', ?, ?) RETURNING id",
                Long.class, LocalDate.of(1980, 1, 2), now, now);
        // 写しが渡った後の証件の行（生年月日はここから読む）
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, "
                        + " id_name, id_address, id_birth_date, created_at, ocr_status) VALUES (?, 'FRONT', 'image/png', 1, "
                        + " repeat('7', 64), ?, 'COUNTER', '架空 太郎（OCR）', 'OCR の住所', ?, ?, 'DONE')",
                customerId, new byte[]{1}, ID_BIRTH, now);
        deviceId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, kind, code_salt, code_hash, code_lookup, status, "
                        + " issued_at, issued_by) VALUES (?,'受付①','PRIMARY', ?, ?, ?, 'ACTIVE', ?, '架空 管理者')",
                deviceId, "s".repeat(32), "h".repeat(64),
                UUID.randomUUID().toString().replace("-", "") + "0".repeat(32), now);
    }

    /**
     * 🔴 10-12 護欄（大王 Q1）の後: 自動で揃うのは「主档名が証件名の前方・生年月日に矛盾なし・同じ車号同じ姓が 1 件」の便だけ。
     * 夹具の「架空 太朗・1980-01-02」は証件「架空 太郎・1980-01-01」と食い違うので、自動で揃う便を試すときはここで姓だけ・生年月日なしにする。
     */
    private void compatibleMaster() {
        jdbc.update("UPDATE customers SET name = '架空', birth_date = NULL WHERE id = ?", customerId);
    }

    @AfterEach
    void rollback() {
        session.rollback(true);
        session.close();
    }

    @Test
    @DisplayName("🔴 同じ人なら 3 項目を揃える: 氏名・住所は客が確かめた値、生年月日は証明書の読み。電話・郵便番号は消さない")
    void transcribesTheThreeFieldsAndKeepsTheRest() {
        compatibleMaster();
        UUID visit = visit(one(customerId), personal("架空 太郎", "神奈川県架空市中央区4-5-6"));
        long slip = slip(100123, customerId);

        List<CounterIdAutoTranscribeService.Change> changes = service.transcribe(visit, slip, ACTOR);

        assertThat(changes).extracting("field").containsExactly("name", "address", "birthDate");
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT name, address, birth_date, phone, postal_code FROM customers WHERE id = ?", customerId);
        assertThat(row.get("name")).isEqualTo("架空 太郎");                    // OCR の生の読みではない
        assertThat(row.get("address")).isEqualTo("神奈川県架空市中央区4-5-6"); // 同上
        assertThat(row.get("birth_date").toString()).isEqualTo("1980-01-01");
        assertThat(row.get("phone")).isEqualTo("045-000-1111");                // 🔴 profileFieldsUpdate の 5 列目
        // 郵便番号は新しい住所から引き直す（大王 2026-09-27 01:4x）。この住所は郵便番号表に無いので空になる
        assertThat(row.get("postal_code")).isNull();
        // 旧名は別名に残る（Excel 同期の第四段照合が旧名で当たる）
        assertThat(jdbc.queryForList("SELECT former_name FROM customer_former_identities WHERE customer_id = ?",
                String.class, customerId)).contains("架空");
        String detail = jdbc.queryForObject("SELECT detail FROM customer_id_document_audit "
                + "WHERE customer_id = ? AND action = 'TRANSCRIBE'", String.class, customerId);
        assertThat(detail).contains("証明書から自動転記").contains("100123").contains("架空→架空 太郎");
    }

    @Test
    @DisplayName("🔴 テストの回の受付は書かない —— 大王が自宅で本物の客の証明書に一意に当たっても主档は変わらない（BOARD #66・1.3 と約束）")
    void nothingForATestShiftSession() {
        UUID visit = visit(one(customerId), personal("架空 太郎", "神奈川県架空市中央区4-5-6"));
        jdbc.update("UPDATE counter_sessions SET test_mode = TRUE WHERE id = ?", visit);

        assertThat(service.transcribe(visit, slip(100128, customerId), ACTOR)).isEmpty();
        assertUnchanged();
    }

    @Test
    @DisplayName("伝票の顧客が証明書の人と違えば 1 列も書かない（G6 の領分）")
    void nothingWhenTheSlipCustomerIsSomeoneElse() {
        LocalDateTime now = LocalDateTime.now();
        long other = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES ('4343', '架空 次郎', ?, ?) RETURNING id", Long.class, now, now);
        UUID visit = visit(one(customerId), personal("架空 太郎", "神奈川県架空市中央区4-5-6"));

        assertThat(service.transcribe(visit, slip(100124, other), ACTOR)).isEmpty();
        assertUnchanged();
    }

    @Test
    @DisplayName("🔴 操作員が手で選んだ受付は、証明書が同じ人を指しても書かない（09-27 裁定「手選びへ広げない」・④ で手選びにも引き当てを記録するようになった）")
    void nothingForAHandPickedVisit() {
        String picked = one(customerId).replaceFirst("\\}$", ",\"pickedCustomerId\":" + customerId + "}");
        UUID visit = visit(picked, personal("架空 太郎", "神奈川県架空市中央区4-5-6"));

        assertThat(service.transcribe(visit, slip(100129, customerId), ACTOR)).isEmpty();
        assertUnchanged();
    }

    @Test
    @DisplayName("証明書で一意に確かめていない受付（ONE 以外）は書かない")
    void nothingWithoutAUniqueMatch() {
        UUID visit = visit("{\"outcome\":\"AMBIGUOUS\",\"candidates\":[]}", personal("架空 太郎", "別の住所"));

        assertThat(service.transcribe(visit, slip(100125, customerId), ACTOR)).isEmpty();
        assertUnchanged();
    }

    @Test
    @DisplayName("法人の受付は書かない（会社名・所在地は証明書の外）")
    void nothingForACorporateVisit() {
        UUID visit = visit(one(customerId),
                "{\"declared\":{\"party\":\"CORPORATE\",\"company\":{\"name\":\"架空商事\",\"address\":\"東京\"}}}");

        assertThat(service.transcribe(visit, slip(100126, customerId), ACTOR)).isEmpty();
        assertUnchanged();
    }

    @Test
    @DisplayName("全部同じなら何も書かず、監査も残さない")
    void nothingWhenAlreadyTheSame() {
        jdbc.update("UPDATE customers SET name = '架空 太郎', address = '神奈川県架空市中央区4-5-6', birth_date = ? "
                + "WHERE id = ?", ID_BIRTH, customerId);
        UUID visit = visit(one(customerId), personal("架空　太郎", "神奈川県架空市中央区4-5-6"));

        assertThat(service.transcribe(visit, slip(100127, customerId), ACTOR)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE customer_id = ?",
                Integer.class, customerId)).isZero();
    }

    @Test
    @DisplayName("🔴 在留カードの「未定（届出後裏面に記載）」で、登録済みの住所と郵便番号を上書きしない")
    void undeterminedAddressNeverOverwritesTheRealOne() {
        UUID visit = visit(one(customerId), personal("架空 太郎", "未定（届出後裏面に記載）"));
        Map<String, Object> before = jdbc.queryForMap("SELECT address, postal_code FROM customers WHERE id = ?", customerId);

        compatibleMaster();
        service.transcribe(visit, slip(100133, customerId), ACTOR);
        jdbc.update("UPDATE customer_id_documents SET id_address = '未定（届出後裏面に記載）' WHERE customer_id = ?", customerId);
        idDocuments.transcribeAsDeclared(customerId, false, true, true, ACTOR);

        Map<String, Object> after = jdbc.queryForMap("SELECT name, address, postal_code FROM customers WHERE id = ?", customerId);
        assertThat(after.get("name")).as("氏名は揃える").isEqualTo("架空 太郎");
        assertThat(after.get("address")).isEqualTo(before.get("address")).isNotNull();
        assertThat(after.get("postal_code")).isEqualTo(before.get("postal_code"));
    }

    /* 郵便番号: 新しい住所から V112 の表で引き直す（大王 2026-09-27 01:4x「按新住址自动查邮编，唯一命中就填，查不到或多个就清空」） */
    @Test
    @DisplayName("🔴 住所を替えたら、郵便番号は新しい住所の町から 1 つに決まればそれを入れる（長い町名を優先）")
    void postalCodeFollowsTheNewAddress() {
        postal("2520239", "神奈川県", "相模原市中央区", "中央");
        postal("2520236", "神奈川県", "相模原市中央区", "富士見");
        UUID visit = visit(one(customerId), personal("架空 太郎", "神奈川県相模原市中央区中央4-5-6"));

        compatibleMaster();
        service.transcribe(visit, slip(100130, customerId), ACTOR);

        assertThat(jdbc.queryForObject("SELECT postal_code FROM customers WHERE id = ?", String.class, customerId))
                .isEqualTo("2520239");
    }

    @Test
    @DisplayName("同じ町に郵便番号が複数あって決まらなければ空にする（古い番号は残さない）")
    void ambiguousPostalCodeIsCleared() {
        postal("2520239", "神奈川県", "相模原市中央区", "中央");
        postal("2520299", "神奈川県", "相模原市中央区", "中央");
        UUID visit = visit(one(customerId), personal("架空 太郎", "神奈川県相模原市中央区中央4-5-6"));

        compatibleMaster();
        service.transcribe(visit, slip(100131, customerId), ACTOR);

        assertThat(jdbc.queryForObject("SELECT postal_code FROM customers WHERE id = ?", String.class, customerId)).isNull();
    }

    @Test
    @DisplayName("住所が同じなら郵便番号には触らない（氏名だけ替わる便）")
    void postalCodeUntouchedWhenAddressUnchanged() {
        jdbc.update("UPDATE customers SET address = '神奈川県架空市中央区4-5-6', birth_date = ? WHERE id = ?", ID_BIRTH, customerId);
        UUID visit = visit(one(customerId), personal("架空 太郎", "神奈川県架空市中央区4-5-6"));

        compatibleMaster();
        service.transcribe(visit, slip(100132, customerId), ACTOR);

        assertThat(jdbc.queryForObject("SELECT postal_code FROM customers WHERE id = ?", String.class, customerId))
                .isEqualTo("252-0000");
    }

    @Test
    @DisplayName("町域が空の行（市区町村だけ）には当てない —— 表に無い町なら空にする")
    void cityOnlyRowDoesNotMatch() {
        postal("2520200", "神奈川県", "相模原市中央区", "");
        UUID visit = visit(one(customerId), personal("架空 太郎", "神奈川県相模原市中央区架空町4-5-6"));

        compatibleMaster();
        service.transcribe(visit, slip(100133, customerId), ACTOR);

        assertThat(jdbc.queryForObject("SELECT postal_code FROM customers WHERE id = ?", String.class, customerId)).isNull();
    }

    @Test
    @DisplayName("町名が前方で重なるときは長く一致した町の番号を取る（相生 と 相生一丁目）")
    void longestTownWins() {
        postal("2520235", "神奈川県", "相模原市中央区", "相生");
        postal("2520299", "神奈川県", "相模原市中央区", "相生一丁目");
        UUID visit = visit(one(customerId), personal("架空 太郎", "神奈川県相模原市中央区相生一丁目4-5"));

        compatibleMaster();
        service.transcribe(visit, slip(100134, customerId), ACTOR);

        assertThat(jdbc.queryForObject("SELECT postal_code FROM customers WHERE id = ?", String.class, customerId))
                .isEqualTo("2520299");
    }

    // ── 本人確認の自動認定（大王 2026-09-27 12:5x 問答卡・草稿 L）──────────────────────────────

    @Test
    @DisplayName("🔴 証明書で一意に認めた客が確認・署名した便は、本人確認を自動で済ませる（確認者「証明書で自動確認」・監査に伝票番号）")
    void confirmsIdentityForAUniqueSignedVisit() {
        UUID visit = signed(visit(one(customerId), personal("架空 太郎", "神奈川県架空市1-2-3")));
        long slip = slip(100140, customerId);

        assertThat(service.confirmIdentity(visit, slip, documentId(), ACTOR)).isTrue();

        Map<String, Object> doc = jdbc.queryForMap(
                "SELECT ocr_reviewed_at, ocr_reviewed_by FROM customer_id_documents WHERE id = ?", documentId());
        assertThat(doc.get("ocr_reviewed_at")).isNotNull();
        assertThat(doc.get("ocr_reviewed_by")).isEqualTo(CounterIdAutoTranscribeService.AUTO_CONFIRMED_BY);
        assertThat(CounterIdAutoTranscribeService.AUTO_CONFIRMED_BY).isEqualTo("証明書で自動確認");
        String detail = jdbc.queryForObject("SELECT detail FROM customer_id_document_audit "
                + "WHERE customer_id = ? AND action = 'REVIEW'", String.class, customerId);
        assertThat(detail).contains("証明書で自動確認").contains("100140");
    }

    @Test
    @DisplayName("🔴 署名していない・手で選んだ・別人・一意でない便は自動で済ませない（人が見る）")
    void leavesIdentityOpenWhenAnythingIsOff() {
        long slip = slip(100141, customerId);
        UUID unsigned = visit(one(customerId), personal("架空 太郎", "神奈川県架空市1-2-3"));
        assertThat(service.confirmIdentity(unsigned, slip, documentId(), ACTOR)).isFalse();

        UUID picked = signed(visit(pickedOne(customerId), personal("架空 太郎", "神奈川県架空市1-2-3")));
        assertThat(service.confirmIdentity(picked, slip, documentId(), ACTOR)).isFalse();

        // 証件は写しの持ち主を指しているが、伝票は別の客のもの（G6 の領分）
        long other = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES ('4344', '架空 次郎', now(), now()) RETURNING id", Long.class);
        UUID someoneElse = signed(visit(one(customerId), personal("架空 太郎", "神奈川県架空市1-2-3")));
        assertThat(service.confirmIdentity(someoneElse, slip(100143, other), documentId(), ACTOR)).isFalse();

        UUID ambiguous = signed(visit("{\"outcome\":\"AMBIGUOUS\",\"candidates\":[1,2],\"hints\":[],\"reason\":\"\"}",
                personal("架空 太郎", "神奈川県架空市1-2-3")));
        assertThat(service.confirmIdentity(ambiguous, slip, documentId(), ACTOR)).isFalse();

        assertThat(jdbc.queryForObject("SELECT ocr_reviewed_at IS NULL FROM customer_id_documents WHERE id = ?",
                Boolean.class, documentId())).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE action = 'REVIEW'",
                Integer.class)).isZero();
    }

    @Test
    @DisplayName("🔴 テストの回の受付は自動で済ませない —— 本物の客に渡った写しをテストの便で「確認済み」にしない（自動転記と同じ・A の査読 #398）")
    void leavesIdentityOpenForATestShiftSession() {
        UUID visit = signed(visit(one(customerId), personal("架空 太郎", "神奈川県架空市1-2-3")));
        jdbc.update("UPDATE counter_sessions SET test_mode = true WHERE id = ?", visit);

        assertThat(service.confirmIdentity(visit, slip(100144, customerId), documentId(), ACTOR)).isFalse();
        assertThat(jdbc.queryForObject("SELECT ocr_reviewed_at IS NULL FROM customer_id_documents WHERE id = ?",
                Boolean.class, documentId())).isTrue();
    }

    @Test
    @DisplayName("読み取りが済んでいない写し・人が既に確認した写しには触らない（最初の確認の時刻と人を保つ）")
    void keepsAnEarlierReviewAndSkipsUnreadCopies() {
        UUID visit = signed(visit(one(customerId), personal("架空 太郎", "神奈川県架空市1-2-3")));
        long slip = slip(100142, customerId);
        jdbc.update("UPDATE customer_id_documents SET ocr_status = 'PENDING' WHERE id = ?", documentId());
        assertThat(service.confirmIdentity(visit, slip, documentId(), ACTOR)).isFalse();

        LocalDateTime earlier = LocalDateTime.of(2026, 9, 27, 9, 0);
        jdbc.update("UPDATE customer_id_documents SET ocr_status = 'DONE', ocr_reviewed_at = ?, ocr_reviewed_by = '架空 店員' "
                + "WHERE id = ?", earlier, documentId());
        assertThat(service.confirmIdentity(visit, slip, documentId(), ACTOR)).isFalse();
        assertThat(jdbc.queryForObject("SELECT ocr_reviewed_by FROM customer_id_documents WHERE id = ?",
                String.class, documentId())).isEqualTo("架空 店員");
    }

    private long documentId() {
        return jdbc.queryForObject("SELECT id FROM customer_id_documents WHERE customer_id = ? AND side = 'FRONT'",
                Long.class, customerId);
    }

    private UUID signed(UUID visit) {
        jdbc.update("UPDATE counter_sessions SET signed_at = ? WHERE id = ?", LocalDateTime.now(), visit);
        return visit;
    }

    private static String pickedOne(long id) {
        return "{\"outcome\":\"ONE\",\"customerId\":" + id + ",\"pickedCustomerId\":" + id
                + ",\"candidates\":[],\"hints\":[],\"reason\":\"一致\"}";
    }

    // ── 申告の電話・職業を主档へ（大王 2026-09-27 Q-20260927-12・BOARD #95）───────────────────────
    //    本番: 新客 7371 の初回で主档に電話・職業が入らず、同日 2 回目の iPad に出なかった。書き戻しが前端の
    //    「受け取る」の順序頼みだったため。伝票と受付が結び付く attach-slip で後端が必ず書く

    @Test
    @DisplayName("🔴 新客の初回: 伝票と受付が結び付いたら申告の電話・職業が主档に入り、同日 2 回目の iPad 回填に出る")
    void aNewCustomersDeclaredPhoneAndOccupationReachTheMasterOnTheFirstVisit() {
        long fresh = newCustomer();
        UUID visit = firstVisit("{\"declared\":{\"party\":\"PERSONAL\",\"name\":\"架空 新客\","
                + "\"phone\":\"090-1234-5678\",\"occupation\":\"会社員\"}}", false);

        assertThat(service.fillDeclaredContact(visit, slip(100150, fresh), ACTOR)).containsExactlyInAnyOrder("phone", "occupation");

        Map<String, Object> row = jdbc.queryForMap("SELECT phone, occupation FROM customers WHERE id = ?", fresh);
        assertThat(row.get("phone")).isEqualTo("090-1234-5678");
        assertThat(row.get("occupation")).isEqualTo("会社員");
        // 同日 2 回目: PC が挂けた客の回填（#376）は主档を読む —— ここに出れば iPad に出る
        var profile = new com.scrapmetalrecycling.service.CounterIdentityService(jdbc)
                .attachedProfile(null, fresh, null, false).orElseThrow();
        assertThat(profile.phone()).isEqualTo("090-1234-5678");
        assertThat(profile.occupation()).isEqualTo("会社員");
    }

    @Test
    @DisplayName("主档の規則のまま: 電話は空欄だけ埋める（既存の番号は残す）・職業は客が答えた値へ")
    void keepsAnExistingPhoneButTakesTheNewOccupation() {
        UUID visit = firstVisit("{\"declared\":{\"party\":\"PERSONAL\",\"phone\":\"090-9999-0000\","
                + "\"occupation\":\"自営業\"}}", false);

        assertThat(service.fillDeclaredContact(visit, slip(100151, customerId), ACTOR)).containsExactly("occupation");

        Map<String, Object> row = jdbc.queryForMap("SELECT phone, occupation FROM customers WHERE id = ?", customerId);
        assertThat(row.get("phone")).isEqualTo("045-000-1111");
        assertThat(row.get("occupation")).isEqualTo("自営業");
    }

    @Test
    @DisplayName("テストの回・法人の申告・証明書が別の人を指す受付は書かない（投げもしない）")
    void writesNothingForTestCorporateOrAnotherPerson() {
        long fresh = newCustomer();
        UUID test = firstVisit("{\"declared\":{\"party\":\"PERSONAL\",\"phone\":\"090-1111-2222\",\"occupation\":\"会社員\"}}", true);
        assertThat(service.fillDeclaredContact(test, slip(100152, fresh), ACTOR)).isEmpty();

        // 法人の申告にも担当者の電話・職業が載り得る —— それを会社の主档へ入れない
        UUID corporate = firstVisit("{\"declared\":{\"party\":\"CORPORATE\",\"phone\":\"090-3333-4444\",\"occupation\":\"会社員\",\"company\":{\"phone\":\"03-0000-0000\"}}}", false);
        assertThat(service.fillDeclaredContact(corporate, slip(100153, fresh), ACTOR)).isEmpty();

        UUID other = firstVisit("{\"declared\":{\"party\":\"PERSONAL\",\"phone\":\"090-1111-2222\",\"occupation\":\"会社員\"}}", false);
        jdbc.update("UPDATE counter_sessions SET identity_resolution = ? WHERE id = ?", one(customerId), other);
        assertThat(service.fillDeclaredContact(other, slip(100154, fresh), ACTOR)).isEmpty();

        Map<String, Object> row = jdbc.queryForMap("SELECT phone, occupation FROM customers WHERE id = ?", fresh);
        assertThat(row.get("phone")).isNull();
        assertThat(row.get("occupation")).isNull();
    }

    @Test
    @DisplayName("🔴 職業は両側入力の正本（PC で操作員が入れた・直した値）を優先する —— 台帳と主档を揃える（#388・A の査読 #404）")
    void theSyncedOccupationWinsOverTheDeclaredOne() {
        long fresh = newCustomer();
        UUID visit = firstVisit("{\"declared\":{\"party\":\"PERSONAL\",\"occupation\":\"会社員\"}}", false);
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?",
                "{\"occupation\":\"自営業\",\"plateSync\":{\"rev\":2,\"by\":\"OPERATOR\",\"who\":{\"occupation\":\"OPERATOR\"}}}", visit);

        assertThat(service.fillDeclaredContact(visit, slip(100155, fresh), ACTOR)).containsExactly("occupation");
        assertThat(jdbc.queryForObject("SELECT occupation FROM customers WHERE id = ?", String.class, fresh)).isEqualTo("自営業");
    }

    @Test
    @DisplayName("客が職業を答えず、操作員が PC で入れただけの便でも主档へ入る")
    void anOccupationEnteredOnlyOnThePcReachesTheMaster() {
        long fresh = newCustomer();
        UUID visit = firstVisit("{\"declared\":{\"party\":\"PERSONAL\"}}", false);
        jdbc.update("UPDATE counter_sessions SET display_json = ? WHERE id = ?",
                "{\"occupation\":\"公務員\",\"plateSync\":{\"rev\":1,\"by\":\"OPERATOR\",\"who\":{\"occupation\":\"OPERATOR\"}}}", visit);

        assertThat(service.fillDeclaredContact(visit, slip(100156, fresh), ACTOR)).containsExactly("occupation");
        assertThat(jdbc.queryForObject("SELECT occupation FROM customers WHERE id = ?", String.class, fresh)).isEqualTo("公務員");
    }

    @Test
    @DisplayName("🔴 証明書で別人と確かめた受付は、書き込みを<b>試みもしない</b>（中で投げさせると本番の取引が rollback-only になる・A の査読 #404）")
    void anotherPersonIsRefusedBeforeTheWriteIsAttempted() {
        long fresh = newCustomer();
        UUID other = firstVisit("{\"declared\":{\"party\":\"PERSONAL\",\"phone\":\"090-1111-2222\",\"occupation\":\"会社員\"}}", false);
        jdbc.update("UPDATE counter_sessions SET identity_resolution = ? WHERE id = ?", one(customerId), other);
        CustomerService watched = org.mockito.Mockito.spy(customers);
        CounterIdAutoTranscribeService guarded = new CounterIdAutoTranscribeService(jdbc, idDocuments, watched, auditService);

        assertThat(guarded.fillDeclaredContact(other, slip(100157, fresh), ACTOR)).isEmpty();
        org.mockito.Mockito.verify(watched, org.mockito.Mockito.never()).fillDeclaredFields(
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any());
    }

    private long newCustomer() {
        return jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES ('7371', '架空 新客', now(), now()) RETURNING id", Long.class);
    }

    /** 初回の受付: 証件では誰にも当たらず（新客）、客が確認・署名して送信済み・受け取り済み */
    private UUID firstVisit(String submittedJson, boolean testMode) {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED' WHERE device_id = ? AND status IN ('PENDING','IN_PROGRESS')",
                deviceId);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, plate_no, "
                        + " identity_resolution, step, status, submitted_json, submitted_at, signed_at, collected_at, test_mode, "
                        + " created_at, updated_at, expires_at) "
                        + "VALUES (?,?,3,'架空 操作員','7371',?,'DONE','COMPLETED',?,?,?,?,?,?,?,?)",
                id, deviceId, "{\"outcome\":\"NONE\",\"candidates\":[],\"hints\":[],\"reason\":\"\"}",
                submittedJson, now, now, now, testMode, now, now, now.plusHours(1));
        return id;
    }

    private void postal(String code, String prefecture, String city, String town) {
        jdbc.update("INSERT INTO postal_addresses (postal_code, prefecture, city, town) VALUES (?, ?, ?, ?)",
                code, prefecture, city, town);
    }

    /* 既存の「申告として転記」（操作員が押す）も同じ 5 列の罠を踏んでいた —— 2026-09-27 に同じ便で直した */
    @Test
    @DisplayName("🔴 申告として転記（住所・生年月日）でも電話・郵便番号は消えない")
    void transcribeAsDeclaredKeepsPhoneAndPostalCode() {
        idDocuments.transcribeAsDeclared(customerId, false, true, true, ACTOR);

        Map<String, Object> row = jdbc.queryForMap("SELECT phone, postal_code, address FROM customers WHERE id = ?", customerId);
        assertThat(row.get("address")).isEqualTo("OCR の住所");
        assertThat(row.get("phone")).isEqualTo("045-000-1111");
        assertThat(row.get("postal_code")).isEqualTo("252-0000");
    }

    private void assertUnchanged() {
        Map<String, Object> row = jdbc.queryForMap("SELECT name, address, birth_date FROM customers WHERE id = ?", customerId);
        assertThat(row.get("name")).isEqualTo("架空 太朗");
        assertThat(row.get("address")).isEqualTo("神奈川県架空市1-2-3");
        assertThat(row.get("birth_date").toString()).isEqualTo("1980-01-02");
    }

    private static String one(long id) {
        return "{\"outcome\":\"ONE\",\"customerId\":" + id + ",\"candidates\":[],\"hints\":[],\"reason\":\"一致\"}";
    }

    private static String personal(String name, String address) {
        return "{\"declared\":{\"party\":\"PERSONAL\",\"name\":\"" + name + "\",\"address\":\"" + address + "\"}}";
    }

    // ===== 以前のお客様を証件で補う（大王 2026-09-29 問答卡）=====

    /** Excel 時代の老客: 車号＋姓だけ・住所も生年月日も無い。写しは渡した後の状態を作る（handedOver=true 相当） */
    private long legacyCustomer(String name, LocalDate birth) {
        LocalDateTime now = LocalDateTime.now();
        long id = jdbc.queryForObject("INSERT INTO customers (plate_no, name, birth_date, created_at, updated_at) "
                // 車号は夹具の客（4343・架空 太朗）と分ける —— 同じ車号・同じ姓が 2 件だと護欄③で自動では揃えない（10-12）
                + "VALUES ('4344', ?, ?, ?, ?) RETURNING id", Long.class, name, birth, now, now);
        assertThat(service.slipCustomerHadIdDocument(slip(100200 + (int) (id % 700), id))).isFalse();
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, "
                        + " id_name, id_address, id_birth_date, created_at, ocr_status) VALUES (?, 'FRONT', 'image/png', 1, "
                        + " repeat('8', 64), ?, 'COUNTER', '架空 太郎', '証明書の住所', ?, ?, 'DONE')",
                id, new byte[]{1}, ID_BIRTH, now);
        return id;
    }

    private static String notFound(String extra) {
        return "{\"outcome\":\"NOT_FOUND\",\"candidates\":[]," + extra + ",\"reason\":\"x\"}";
    }

    @Test
    @DisplayName("🔴 手で選んだ老客（姓だけ・証明書未登録）に証明書の全名が前方一致 → 全名・住所・生年月日へ補う。旧名は別名、監査は「以前のお客様を証明書で補完」")
    void handPickedLegacyCustomerIsUpgraded() {
        long legacy = legacyCustomer("架空", null);
        UUID visit = visit(notFound("\"hints\":[],\"pickedCustomerId\":" + legacy), personal("架空 太郎", "神奈川県架空市中央区4-5-6"));

        var changes = service.transcribe(visit, slip(100140, legacy), ACTOR, false);

        assertThat(changes).extracting("field").containsExactly("name", "address", "birthDate");
        Map<String, Object> row = jdbc.queryForMap("SELECT name, address, birth_date FROM customers WHERE id = ?", legacy);
        assertThat(row.get("name")).isEqualTo("架空 太郎");
        assertThat(row.get("address")).isEqualTo("神奈川県架空市中央区4-5-6");
        assertThat(row.get("birth_date").toString()).isEqualTo("1980-01-01");
        assertThat(jdbc.queryForList("SELECT former_name FROM customer_former_identities WHERE customer_id = ?",
                String.class, legacy)).contains("架空");
        assertThat(jdbc.queryForObject("SELECT detail FROM customer_id_document_audit WHERE customer_id = ? AND action = 'TRANSCRIBE'",
                String.class, legacy)).contains("以前のお客様を証明書で補完").contains("100140");
    }

    @Test
    @DisplayName("🔴 PC に並べた以前のお客様（hints）から操作員が押した人も補う")
    void hintPickedLegacyCustomerIsUpgraded() {
        long legacy = legacyCustomer("架空", null);
        UUID visit = visit(notFound("\"hints\":[" + legacy + "]"), personal("架空 太郎", "神奈川県架空市中央区4-5-6"));

        assertThat(service.transcribe(visit, slip(100141, legacy), ACTOR, false)).isNotEmpty();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, legacy)).isEqualTo("架空 太郎");
    }

    @Test
    @DisplayName("陰性対照: 写しを渡す前から証明書を持っていた顧客・前方一致しない氏名・生年月日が違う・並べていない人は補わない")
    void legacyUpgradeGuards() {
        long hadDoc = legacyCustomer("架空", null);
        UUID v1 = visit(notFound("\"hints\":[" + hadDoc + "]"), personal("架空 太郎", "住所"));
        assertThat(service.transcribe(v1, slip(100142, hadDoc), ACTOR, true)).isEmpty();

        long kobayashi = legacyCustomer("林", null);   // 「林」と「小林 太郎」は同じ人にしない
        UUID v2 = visit(notFound("\"hints\":[" + kobayashi + "]"), personal("小林 太郎", "住所"));
        assertThat(service.transcribe(v2, slip(100143, kobayashi), ACTOR, false)).isEmpty();

        long otherBirth = legacyCustomer("架空", LocalDate.of(1950, 5, 5));
        UUID v3 = visit(notFound("\"hints\":[" + otherBirth + "]"), personal("架空 太郎", "住所"));
        assertThat(service.transcribe(v3, slip(100144, otherBirth), ACTOR, false)).isEmpty();

        long notListed = legacyCustomer("架空", null);
        UUID v4 = visit(notFound("\"hints\":[]"), personal("架空 太郎", "住所"));
        assertThat(service.transcribe(v4, slip(100145, notListed), ACTOR, false)).isEmpty();

        assertThat(jdbc.queryForList("SELECT name FROM customers WHERE id IN (?,?,?,?)", String.class,
                hadDoc, kobayashi, otherBirth, notListed)).containsExactlyInAnyOrder("架空", "林", "架空", "架空");
    }

    @Test
    @DisplayName("証明書を持っている顧客の伝票は「持っていた」と答える（渡す前に控える材料）")
    void slipCustomerHadIdDocumentReadsTheFrontCopy() {
        assertThat(service.slipCustomerHadIdDocument(slip(100146, customerId))).isTrue();
    }

    private UUID visit(String resolution, String submittedJson) {
        UUID id = UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("UPDATE counter_sessions SET status = 'CANCELLED' WHERE device_id = ? AND status IN ('PENDING','IN_PROGRESS')",
                deviceId);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, plate_no, customer_id, "
                        + " identity_resolution, step, status, submitted_json, submitted_at, collected_at, "
                        + " created_at, updated_at, expires_at) "
                        + "VALUES (?,?,3,'架空 操作員','4343',?,?,'DONE','COMPLETED',?,?,?,?,?,?)",
                id, deviceId, customerId, resolution, submittedJson, now, now, now, now, now.plusHours(1));
        return id;
    }

    private long slip(int slipNo, long customer) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,customer_id,customer_name,status,slip_type,total_amount,"
                        + "tax_amount,total_net_weight,transaction_date) VALUES (?,?,'架空',?,?,?,0,?,?) RETURNING id",
                Long.class, slipNo, customer, "SAVED", "PURCHASE", new BigDecimal("1000"), new BigDecimal("10"),
                LocalDate.now());
    }
    @Test void choosingIndividualAfterScanKeepsAutomaticTranscriptionEligible() throws Exception {
        UUID visit=visit(null,personal("架空 太郎","確認した連絡住所"));
        String ocr="{\"name\":\"架空 太郎\",\"address\":\"OCR の住所\",\"birthDate\":\"1980-01-01\",\"docNo\":\"123456789012\",\"docType\":\"DRIVERS_LICENSE\"}";
        jdbc.update("UPDATE customer_id_documents SET id_name='架空 太郎',doc_no='123456789012',doc_type='DRIVERS_LICENSE' WHERE customer_id=?",customerId);
        long intake=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) VALUES ('FRONT','image/png',1,repeat('7',64),?,'UPLOAD','DONE',?,?) RETURNING id",Long.class,new byte[]{1},ocr,LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET status='IN_PROGRESS',step='PROFILE',customer_id=NULL,display_json='{\"pcCustomerId\":null}',intake_id=?,collected_at=NULL,submitted_at=NULL WHERE id=?",intake,visit);
        var registration=new com.scrapmetalrecycling.service.CounterPartyRegistrationService(jdbc);
        registration.select(visit,deviceId,new com.scrapmetalrecycling.service.CounterPartyRegistrationService.Selection("INDIVIDUAL",null,null,null,null));
        var declared=new com.fasterxml.jackson.databind.ObjectMapper().readTree("{\"name\":\"架空 太郎\",\"address\":\"確認した連絡住所\",\"phone\":\"000-0000-0055\",\"occupation\":\"自営業\"}");
        registration.confirm(visit,deviceId,declared);
        var binder=new com.scrapmetalrecycling.service.CounterIdentityBinder(jdbc,new com.scrapmetalrecycling.service.CounterIdentityService(jdbc));
        binder.bindIfPossible(visit);
        String resolution=jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",String.class,visit);
        assertThat(resolution).contains("ONE").doesNotContain("pickedCustomerId");
        assertThat(jdbc.queryForObject("SELECT customer_id FROM counter_sessions WHERE id=?",Long.class,visit)).isEqualTo(customerId);
        jdbc.update("UPDATE counter_sessions SET status='COMPLETED',signed_at=?,submitted_at=? WHERE id=?",LocalDateTime.now(),LocalDateTime.now(),visit);
        var sessions=new com.scrapmetalrecycling.service.CounterSessionService(jdbc,new com.scrapmetalrecycling.service.CorporateContactRecorder(jdbc),binder,10,40);
        sessions.collect(visit);
        assertThat(jdbc.queryForObject("SELECT identity_resolution FROM counter_sessions WHERE id=?",String.class,visit)).doesNotContain("pickedCustomerId");
        compatibleMaster();
        assertThat(service.transcribe(visit,slip(100199,customerId),ACTOR)).extracting("field").contains("name","address","birthDate");
        assertThat(jdbc.queryForObject("SELECT address FROM customers WHERE id=?",String.class,customerId)).isEqualTo("確認した連絡住所");
    }


    // ───────── Q-20261008-01（A 審 4)）: 「車号＋姓」で機械認定した客（basis=PLATE_SURNAME）の補完は、姓→全名と空欄埋めだけ ─────────
    private static String plateSurnameOne(long id) {
        return "{\"outcome\":\"ONE\",\"customerId\":" + id + ",\"candidates\":[],\"hints\":[],\"reason\":\"車号と証明書の姓で一意に一致しました\","
                + "\"documentResolution\":{\"state\":\"EXISTING\",\"basis\":\"PLATE_SURNAME\"}}";
    }

    @Test
    @DisplayName("🔴 PLATE_SURNAME: 主档の住所が非空なら、証明書（申告）の住所が違っても住所は変わらない／空なら埋める")
    void plateSurnameKeepsFilledAddress() {
        long slip = slip(100201, customerId);
        UUID visit = visit(plateSurnameOne(customerId), personal("架空 太朗", "神奈川県別の市9-9-9"));
        service.transcribe(visit, slip, ACTOR);
        assertThat(jdbc.queryForObject("SELECT address FROM customers WHERE id = ?", String.class, customerId))
                .isEqualTo("神奈川県架空市1-2-3");

        jdbc.update("UPDATE customers SET address = NULL WHERE id = ?", customerId);
        session.clearCache();   // jdbc で直接書いた値を MyBatis の一次キャッシュが隠さないように
        service.transcribe(visit, slip, ACTOR);
        assertThat(jdbc.queryForObject("SELECT address FROM customers WHERE id = ?", String.class, customerId))
                .isEqualTo("神奈川県別の市9-9-9");
    }

    @Test
    @DisplayName("🔴 PLATE_SURNAME: 主档の生年月日が非空で証明書と違えば変えない／空なら埋める")
    void plateSurnameKeepsFilledBirthDate() {
        long slip = slip(100202, customerId);
        UUID visit = visit(plateSurnameOne(customerId), personal("架空 太朗", "神奈川県架空市1-2-3"));
        service.transcribe(visit, slip, ACTOR);
        assertThat(jdbc.queryForObject("SELECT birth_date FROM customers WHERE id = ?", java.sql.Date.class, customerId).toString())
                .isEqualTo("1980-01-02");   // 証件は 1980-01-01

        jdbc.update("UPDATE customers SET birth_date = NULL WHERE id = ?", customerId);
        session.clearCache();
        service.transcribe(visit, slip, ACTOR);
        assertThat(jdbc.queryForObject("SELECT birth_date FROM customers WHERE id = ?", java.sql.Date.class, customerId).toString())
                .isEqualTo("1980-01-01");
    }

    @Test
    @DisplayName("🔴 PLATE_SURNAME: 主档「林」＋証明書「林田 太郎」は名前を広げない／「林」＋「林 太郎」は広げる")
    void plateSurnameDoesNotExpandADifferentSurname() {
        jdbc.update("UPDATE customers SET name = '林' WHERE id = ?", customerId);
        long slip = slip(100203, customerId);
        service.transcribe(visit(plateSurnameOne(customerId), personal("林田 太郎", "神奈川県架空市1-2-3")), slip, ACTOR);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, customerId)).isEqualTo("林");

        session.clearCache();
        service.transcribe(visit(plateSurnameOne(customerId), personal("林 太郎", "神奈川県架空市1-2-3")), slip, ACTOR);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, customerId)).isEqualTo("林 太郎");
    }

    // ===== 客户资料弹窗の訂正（大王 2026-10-08 晩・⑦）=====

    private static final String ORIGINAL_NAME = "架空 太朗";
    private static final String ORIGINAL_ADDRESS = "神奈川県架空市1-2-3";
    private static final String ORIGINAL_PHONE = "045-000-1111";

    private CounterContactCorrectionService.Request req(String name, String address, String phone) {
        return new CounterContactCorrectionService.Request(ORIGINAL_NAME, ORIGINAL_ADDRESS, ORIGINAL_PHONE, name, address, phone);
    }

    private Map<String, Object> sessionRow(UUID id) {
        return jdbc.queryForMap("SELECT * FROM counter_sessions WHERE id = ?", id);
    }

    @Test
    @DisplayName("🔴 署名後でも訂正でき、主档・旧名・留痕・訂正層が書かれ、客が署名した申告（submitted_json）と台帳の根拠は 1 字も変わらない")
    void correctionAfterSigningWritesMasterAndOverlayButNotTheSignedDeclaration() {
        UUID visit = visit(one(customerId), personal("架空 太朗", "神奈川県架空市1-2-3"));
        jdbc.update("UPDATE counter_sessions SET signed_at = now() WHERE id = ?", visit);
        String signedBefore = (String) sessionRow(visit).get("submitted_json");

        var result = correction.apply(visit, req("架空 太郎", "神奈川県架空市9-9-9", "090-1111-2222"), ACTOR);

        Map<String, Object> master = jdbc.queryForMap("SELECT name, address, phone, birth_date FROM customers WHERE id = ?", customerId);
        assertThat(master.get("name")).isEqualTo("架空 太郎");
        assertThat(master.get("address")).isEqualTo("神奈川県架空市9-9-9");
        assertThat(master.get("phone")).isEqualTo("090-1111-2222");
        assertThat(master.get("birth_date").toString()).isEqualTo("1980-01-02");   // 生年月日・証件の行には触れない
        assertThat(jdbc.queryForObject("SELECT id_name FROM customer_id_documents WHERE customer_id = ?", String.class, customerId))
                .isEqualTo("架空 太郎（OCR）");
        // 客が署名した申告は不変
        assertThat(sessionRow(visit).get("submitted_json")).isEqualTo(signedBefore);
        // 訂正層（誰が・いつ・どの項目）
        var layer = result.correction();
        assertThat(layer.path("fields").path("name").asText()).isEqualTo("架空 太郎");
        assertThat(layer.path("fields").path("phone").asText()).isEqualTo("090-1111-2222");
        assertThat(layer.path("operatorName").asText()).isEqualTo("架空 操作員");
        assertThat(layer.path("history").get(0).path("fields").size()).isEqualTo(3);
        assertThat((String) sessionRow(visit).get("display_json")).contains("operatorCorrection");
        // 旧名は別名に残り、項目ごとに旧→新の留痕（誰が）
        assertThat(jdbc.queryForList("SELECT former_name FROM customer_former_identities WHERE customer_id = ?",
                String.class, customerId)).contains(ORIGINAL_NAME);
        var events = jdbc.queryForList("SELECT event_content, operator_name FROM customer_events WHERE customer_id = ? "
                + "AND event_type = 'CONTACT_INFO_CHANGE' ORDER BY id", customerId);
        assertThat(events).hasSize(3);
        assertThat(events.get(0).get("event_content").toString()).contains("\"field\":\"name\"").contains(ORIGINAL_NAME).contains("架空 太郎");
        assertThat(events).allSatisfy(e -> assertThat(e.get("event_content").toString()).contains("\"source\":\"COUNTER_CONTACT\""));
        assertThat(events).allSatisfy(e -> assertThat(e.get("operator_name")).isEqualTo("架空 操作員"));
    }

    // ===== OCR 平板 v3.2 T3a ⑥「顧客マスタに登録する」: 客が書いた住所を、主档に住所が無い個人へだけ明示で登録 =====

    @Test
    @DisplayName("⑥ 主档に住所が無い個人へ、客が書いた住所を押した保存で登録する（留痕あり・署名した申告は不変）")
    void registeringTheCustomerWrittenAddressFillsAnEmptyMasterAddress() {
        jdbc.update("UPDATE customers SET address = NULL WHERE id = ?", customerId);
        UUID visit = visit(one(customerId), personal(ORIGINAL_NAME, "神奈川県客記入市5-5-5"));
        String signedBefore = (String) sessionRow(visit).get("submitted_json");
        correction.registerDeclaredAddress(visit, ACTOR);
        assertThat(jdbc.queryForObject("SELECT address FROM customers WHERE id = ?", String.class, customerId)).isEqualTo("神奈川県客記入市5-5-5");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_events WHERE customer_id = ? AND event_type = 'CONTACT_INFO_CHANGE'", Integer.class, customerId)).isPositive();
        assertThat(sessionRow(visit).get("submitted_json")).isEqualTo(signedBefore);
    }

    @Test
    @DisplayName("⑥ 主档に住所が既にある・申告の住所が空・テストの回・法人・他の操作員は登録しない（主档は不変）")
    void registeringTheAddressIsRefusedWhenItWouldOverwriteOrIsNotAnIndividual() {
        UUID filled = visit(one(customerId), personal(ORIGINAL_NAME, "神奈川県客記入市5-5-5"));
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.registerDeclaredAddress(filled, ACTOR)).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT address FROM customers WHERE id = ?", String.class, customerId)).isEqualTo(ORIGINAL_ADDRESS);
        jdbc.update("UPDATE customers SET address = NULL WHERE id = ?", customerId);
        session.clearCache();
        UUID blank = visit(one(customerId), personal(ORIGINAL_NAME, ""));
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.registerDeclaredAddress(blank, ACTOR)).isInstanceOf(IllegalStateException.class);
        UUID test = visit(one(customerId), personal(ORIGINAL_NAME, "神奈川県客記入市5-5-5"));
        jdbc.update("UPDATE counter_sessions SET test_mode = TRUE WHERE id = ?", test);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.registerDeclaredAddress(test, ACTOR)).isInstanceOf(IllegalStateException.class);
        UUID other = visit(one(customerId), personal(ORIGINAL_NAME, "神奈川県客記入市5-5-5"));
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.registerDeclaredAddress(other,
                new CurrentActor(9L, "other", "別担当", "OPERATOR", Set.of()))).isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        jdbc.update("UPDATE customers SET customer_kind = 'CORPORATE' WHERE id = ?", customerId);
        session.clearCache();
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.registerDeclaredAddress(other, ACTOR)).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT address FROM customers WHERE id = ?", String.class, customerId)).isNull();
    }

    @Test
    @DisplayName("🔴 VBA 同期が旧名で送ってきても同じ客に当たる（旧名が customer_former_identities に残る＝重複客を作らない）")
    void oldNameStillResolvesToTheSameCustomerAfterARename() {
        UUID visit = visit(one(customerId), personal("架空 太朗", "神奈川県架空市1-2-3"));
        correction.apply(visit, req("架空 太郎", null, null), ACTOR);

        List<Long> hit = session.getMapper(CustomerMapper.class)
                .findLiveCustomerIdsByFormerIdentity(List.of(ORIGINAL_NAME), "");
        assertThat(hit).containsExactly(customerId);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers WHERE name = ?", Integer.class, ORIGINAL_NAME)).isZero();
    }

    @Test
    @DisplayName("10 分以内に続けて改名しても、旧名は毎回残る（人が押した保存は畳み込まない）")
    void twoQuickRenamesKeepBothFormerNames() {
        UUID visit = visit(one(customerId), personal("架空 太朗", "神奈川県架空市1-2-3"));
        correction.apply(visit, req("架空 太郎", null, null), ACTOR);
        correction.apply(visit, new CounterContactCorrectionService.Request("架空 太郎", ORIGINAL_ADDRESS, ORIGINAL_PHONE, "架空 次郎", null, null), ACTOR);

        assertThat(jdbc.queryForList("SELECT former_name FROM customer_former_identities WHERE customer_id = ?",
                String.class, customerId)).containsExactlyInAnyOrder(ORIGINAL_NAME, "架空 太郎");
    }

    @Test
    @DisplayName("開いた時点の主档と今が違えば 409 相当（IllegalStateException）で、何も書かない")
    void staleExpectedValuesAreRefused() {
        UUID visit = visit(one(customerId), personal("架空 太朗", "神奈川県架空市1-2-3"));
        var stale = new CounterContactCorrectionService.Request("別の名前", ORIGINAL_ADDRESS, ORIGINAL_PHONE, "架空 太郎", null, null);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.apply(visit, stale, ACTOR))
                .isInstanceOf(IllegalStateException.class);
        assertUnchanged();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_events WHERE event_type = 'CONTACT_INFO_CHANGE'", Integer.class)).isZero();
        assertThat((String) sessionRow(visit).get("display_json")).isNull();
    }

    @Test
    @DisplayName("法人・テストの回・他の操作員・終了した受付・空の値・権限なしは書かない")
    void refusals() {
        UUID visit = visit(one(customerId), personal("架空 太朗", "神奈川県架空市1-2-3"));
        var good = req("架空 太郎", null, null);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.apply(visit, good,
                new CurrentActor(9L, "other", "別担当", "OPERATOR", Set.of()))).isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.apply(visit, good,
                new CurrentActor(3L, "kakuu", "閲覧者", "VIEWER", Set.of()))).isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.apply(visit, req("  ", null, null), ACTOR))
                .isInstanceOf(IllegalArgumentException.class);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.apply(visit, req(null, null, "abc"), ACTOR))
                .isInstanceOf(IllegalArgumentException.class);
        jdbc.update("UPDATE counter_sessions SET test_mode = TRUE WHERE id = ?", visit);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.apply(visit, good, ACTOR)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET test_mode = FALSE, status = 'CANCELLED' WHERE id = ?", visit);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.apply(visit, good, ACTOR)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET status = 'COMPLETED' WHERE id = ?", visit);
        jdbc.update("UPDATE customers SET customer_kind = 'CORPORATE' WHERE id = ?", customerId);
        session.clearCache();   // jdbc で直に書いたので MyBatis の一次キャッシュを捨てる
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> correction.apply(visit, good, ACTOR)).isInstanceOf(IllegalStateException.class);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, customerId)).isEqualTo(ORIGINAL_NAME);
    }

    @Test
    @DisplayName("🔴 訂正の後に伝票を保存しても、証明書の自動転記が客の旧い確認値で主档を巻き戻さない（訂正層優先）")
    void autoTranscribeDoesNotRevertACorrection() {
        UUID visit = visit(one(customerId), personal("架空 旧名", "客が確かめた旧い住所"));
        long slip = slip(100901, customerId);
        correction.apply(visit, req("架空 訂正名", "神奈川県訂正市1-1-1", null), ACTOR);

        service.transcribe(visit, slip, ACTOR);

        Map<String, Object> master = jdbc.queryForMap("SELECT name, address FROM customers WHERE id = ?", customerId);
        assertThat(master.get("name")).isEqualTo("架空 訂正名");
        assertThat(master.get("address")).isEqualTo("神奈川県訂正市1-1-1");
    }

    @Test
    @DisplayName("弹窗の初期表示: 客の申告・訂正層・主档の今の値を返す（申告に訂正層は重ねない）")
    void viewReturnsDeclaredCorrectionAndMaster() {
        UUID visit = visit(one(customerId), personal("架空 太朗", "神奈川県架空市1-2-3"));
        correction.apply(visit, req("架空 太郎", null, null), ACTOR);

        var view = correction.view(visit, ACTOR);
        assertThat(view.customerId()).isEqualTo(customerId);
        assertThat(view.declared().path("name").asText()).isEqualTo("架空 太朗");
        assertThat(view.correction().path("fields").path("name").asText()).isEqualTo("架空 太郎");
        assertThat(view.master().getName()).isEqualTo("架空 太郎");
    }

    @Test
    @DisplayName("🔴 書く直前の錠の下で受付の客が替わっていたら、訂正層を書かずに止める（A 審 P2）")
    void refusesWhenTheSessionCustomerChangedWhileWriting() {
        UUID visit = visit(one(customerId), personal("架空 太朗", "神奈川県架空市1-2-3"));
        long other = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) VALUES ('9999','架空 別人', now(), now()) RETURNING id", Long.class);
        CustomerService spy = org.mockito.Mockito.spy(customers);
        org.mockito.Mockito.doAnswer(inv -> {
            Object r = inv.callRealMethod();
            jdbc.update("UPDATE counter_sessions SET customer_id = ? WHERE id = ?", other, visit);   // 更新している間に別人へ
            return r;
        }).when(spy).updateContactInfo(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.anyBoolean(), org.mockito.ArgumentMatchers.any());   // 受付の弹窗も開単の「✎ 修正」も来源つきの口を通る
        var guarded = new CounterContactCorrectionService(jdbc, spy);

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> guarded.apply(visit, req("架空 太郎", null, null), ACTOR))
                .isInstanceOf(IllegalStateException.class);
        assertThat((String) sessionRow(visit).get("display_json")).isNull();   // 訂正層は書かれていない
    }

    // ===== 10-12 護欄（大王 2026-10-10 裁定・Q1「是，不再默默改」）＋「証件に合わせる」 =====

    private List<String> eventSources(long customer) {
        return jdbc.queryForList("SELECT event_content FROM customer_events WHERE customer_id = ? AND event_type = 'CONTACT_INFO_CHANGE' ORDER BY id",
                String.class, customer);
    }

    private Map<String, Object> master() {
        return jdbc.queryForMap("SELECT name, address, birth_date FROM customers WHERE id = ?", customerId);
    }

    @Test
    @DisplayName("🔴 ① 証件で一意に認めた客でも、主档名が証件名の前方でなければ（結婚で姓が変わった等）自動では変えない・履歴 1 行・PC へ並べる中身")
    void nameMismatchIsHeldEvenForAVerifiedCustomer() {
        jdbc.update("UPDATE customers SET name = '山田 花子', birth_date = NULL WHERE id = ?", customerId);
        UUID visit = visit(one(customerId), personal("佐藤 花子", "神奈川県架空市中央区4-5-6"));

        var result = service.transcribeWithGuard(visit, slip(100300, customerId), ACTOR, true);

        assertThat(result.changes()).isEmpty();
        assertThat(result.held().reason()).isEqualTo("NAME_MISMATCH");
        assertThat(result.held().current().name()).isEqualTo("山田 花子");
        assertThat(result.held().document().name()).isEqualTo("佐藤 花子");
        assertThat(result.held().document().birthDate()).isEqualTo("1980-01-01");
        assertThat(master().get("name")).isEqualTo("山田 花子");
        assertThat(master().get("address")).isEqualTo("神奈川県架空市1-2-3");
        assertThat(eventSources(customerId)).singleElement().asString()
                .contains("\"source\":\"ID_FILL_SKIPPED\"").contains("\"reason\":\"NAME_MISMATCH\"").doesNotContain("doc");
        // 同じ受付をもう一度保存しても履歴は増えない（A 審 P2-3）
        service.transcribeWithGuard(visit, slip(100301, customerId), ACTOR, true);
        assertThat(eventSources(customerId)).hasSize(1);
    }

    @Test
    @DisplayName("🔴 ② 主档にも証件にも生年月日があり違う → 自動では変えない（片方が空なら矛盾でない）")
    void birthConflictIsHeld() {
        jdbc.update("UPDATE customers SET name = '架空' WHERE id = ?", customerId);   // 生年月日 1980-01-02（証件 1980-01-01）
        var result = service.transcribeWithGuard(visit(one(customerId), personal("架空 太郎", "神奈川県架空市中央区4-5-6")),
                slip(100302, customerId), ACTOR, true);
        assertThat(result.held().reason()).isEqualTo("BIRTH_CONFLICT");
        assertThat(master().get("birth_date").toString()).isEqualTo("1980-01-02");
        assertThat(master().get("name")).isEqualTo("架空");
    }

    @Test
    @DisplayName("🔴 ③ 同じ車号・同じ姓で証明書の写しを持つ現役の登録が 2 件以上 → 自動では変えない・候補カードは最大 3 件＋ほか N 件（統合済み・テスト・法人・写しなしは数えない）")
    void samePlateSurnameIsHeldWithCandidates() {
        compatibleMaster();
        for (String n : new String[]{"架空 次郎", "架空", "架空 三郎", "架空 四郎"}) copy(sibling("4343", n, ""), "FRONT", false);
        sibling("4343", "架空 五郎", "");                                           // 写しなし
        copy(sibling("4343", "架空 試験", ", is_test = TRUE"), "FRONT", false);
        copy(sibling("4343", "架空 商事", ", customer_kind = 'CORPORATE'"), "FRONT", false);
        copy(sibling("4343", "架空 統合", ", merged_into_customer_id = " + customerId + ", merged_at = now()"), "FRONT", false);
        copy(sibling("4343", "別姓 太郎", ""), "FRONT", false);

        var result = service.transcribeWithGuard(visit(one(customerId), personal("架空 太郎", "神奈川県架空市中央区4-5-6")),
                slip(100303, customerId), ACTOR, true);

        assertThat(result.held().reason()).isEqualTo("SAME_PLATE_SURNAME");
        assertThat(result.held().candidates()).hasSize(3);
        assertThat(result.held().candidates().getFirst().customerId()).isEqualTo(customerId);   // 今の客が先頭
        assertThat(result.held().moreCandidates()).isEqualTo(2);                                 // 5 件（本人＋4）−3
        assertThat(master().get("name")).isEqualTo("架空");
    }

    @Test
    @DisplayName("🔴 ③ 大王 11-04: 証明書の画像が無い登録は候補でない（裁定 109）—— 写しなし・裏だけ・テストの写しだけが同じ車号同じ姓にいても、カードを出さず自動で揃える")
    void siblingsWithoutAnIdImageDoNotHold() {
        compatibleMaster();
        sibling("4343", "架空 次郎", "");
        copy(sibling("4343", "架空 裏面", ""), "BACK", false);
        copy(sibling("4343", "架空 試写", ""), "FRONT", true);

        var result = service.transcribeWithGuard(visit(one(customerId), personal("架空 太郎", "神奈川県架空市中央区4-5-6")),
                slip(100305, customerId), ACTOR, true);

        assertThat(result.held()).isNull();
        assertThat(result.changes()).extracting("field").containsExactly("name", "address", "birthDate");
        assertThat(master().get("name")).isEqualTo("架空 太郎");
    }

    @Test
    @DisplayName("🔴 ③ 手で選んだ写しなしの老客: 写しのある別の登録が 1 件なら補う（候補は 1 件だけ）／2 件以上なら止める。今の客は先頭・「証明書なし」・件数に入れない（大王 11-04 第 1 条）")
    void legacyCustomerWithoutAnImageIsShownButNotCounted() {
        long legacy = legacyCustomer("架空", null);
        long first = sibling("4344", "架空 次郎", "");
        copy(first, "FRONT", false);
        jdbc.update("UPDATE customers SET birth_date = '1958-03-02' WHERE id = ?", first);
        long second = sibling("4344", "架空 三郎", "");
        copy(second, "FRONT", false);
        long third = sibling("4344", "架空 四郎", "");
        copy(third, "FRONT", false);
        UUID visit = visit(notFound("\"hints\":[],\"pickedCustomerId\":" + legacy), personal("架空 太郎", "住所"));

        var held = service.transcribeWithGuard(visit, slip(100306, legacy), ACTOR, false);

        assertThat(held.held().reason()).isEqualTo("SAME_PLATE_SURNAME");
        assertThat(held.held().candidates()).hasSize(3);
        assertThat(held.held().candidates().getFirst().customerId()).isEqualTo(legacy);
        assertThat(held.held().candidates().getFirst().hasIdImage()).isFalse();
        assertThat(held.held().candidates().subList(1, 3)).allSatisfy(c -> assertThat(c.hasIdImage()).isTrue());
        assertThat(held.held().candidates()).filteredOn(c -> c.customerId() == first).singleElement()
                .satisfies(c -> assertThat(c.birthDate()).isEqualTo("1958-03-02"));
        assertThat(held.held().moreCandidates()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, legacy)).isEqualTo("架空");

        jdbc.update("DELETE FROM customer_id_documents WHERE customer_id IN (?, ?)", second, third);
        var upgraded = service.transcribeWithGuard(visit, slip(100307, legacy), ACTOR, false);
        assertThat(upgraded.held()).isNull();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, legacy)).isEqualTo("架空 太郎");
    }

    @Test
    @DisplayName("🔴 手で選んだ老客: 「林」と「林田 太郎」は同じ人にしない（カード）・生年月日が違えばカード／主档に生年月日があり証明書で読めなければカードも書き込みもなし／主档名が空なら埋める")
    void legacyRouteJudgements() {
        long hayashi = legacyCustomer("林", null);
        var name = service.transcribeWithGuard(visit(notFound("\"hints\":[],\"pickedCustomerId\":" + hayashi), personal("林田 太郎", "住所")),
                slip(100308, hayashi), ACTOR, false);
        assertThat(name.held().reason()).isEqualTo("NAME_MISMATCH");
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, hayashi)).isEqualTo("林");

        long differs = legacyCustomer("架空", LocalDate.of(1950, 5, 5));
        var birth = service.transcribeWithGuard(visit(notFound("\"hints\":[],\"pickedCustomerId\":" + differs), personal("架空 太郎", "住所")),
                slip(100309, differs), ACTOR, false);
        assertThat(birth.held().reason()).isEqualTo("BIRTH_CONFLICT");
        jdbc.update("UPDATE customers SET merged_into_customer_id = ?, merged_at = now() WHERE id = ?", customerId, differs);

        long unread = legacyCustomer("架空", LocalDate.of(1950, 5, 5));
        jdbc.update("UPDATE customer_id_documents SET id_birth_date = NULL WHERE customer_id = ?", unread);
        var noBirth = service.transcribeWithGuard(visit(notFound("\"hints\":[],\"pickedCustomerId\":" + unread), personal("架空 太郎", "住所")),
                slip(100310, unread), ACTOR, false);
        assertThat(noBirth.held()).isNull();
        assertThat(noBirth.changes()).isEmpty();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, unread)).isEqualTo("架空");
        jdbc.update("UPDATE customers SET merged_into_customer_id = ?, merged_at = now() WHERE id = ?", customerId, unread);

        long blank = legacyCustomer("", null);
        var filled = service.transcribeWithGuard(visit(notFound("\"hints\":[],\"pickedCustomerId\":" + blank), personal("架空 太郎", "住所")),
                slip(100312, blank), ACTOR, false);
        assertThat(filled.held()).isNull();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, blank)).isEqualTo("架空 太郎");
    }

    @Test
    @DisplayName("③ 今の客が今回渡す前から写しを持っていれば 1 件に数える（写しのある同じ姓が 1 件いれば 2 件）")
    void currentCustomerCountsWhenItHadACopyBefore() {
        compatibleMaster();
        copy(sibling("4343", "架空 次郎", ""), "FRONT", false);

        var result = service.transcribeWithGuard(visit(one(customerId), personal("架空 太郎", "神奈川県架空市中央区4-5-6")),
                slip(100311, customerId), ACTOR, true);

        assertThat(result.held().reason()).isEqualTo("SAME_PLATE_SURNAME");
        assertThat(result.held().candidates().getFirst().hasIdImage()).isTrue();
    }

    @Test
    @DisplayName("🔴「今の登録のまま」: 主档は変えず履歴 1 行。同じ受付を保存し直しても二度と出さない（押す前は毎回出る）・別の受付ではまた出る。再送は幂等")
    void keepSilencesTheSameVisitOnly() {
        jdbc.update("UPDATE customers SET name = '山田 花子', birth_date = NULL WHERE id = ?", customerId);
        UUID visit = visit(one(customerId), personal("佐藤 花子", "神奈川県架空市中央区4-5-6"));
        long slipId = boundSlip(visit, 100313);

        var first = service.transcribeWithGuard(visit, slipId, ACTOR, true);
        assertThat(first.held().documentReadAt()).isNotNull();
        assertThat(service.transcribeWithGuard(visit, slipId, ACTOR, true).held()).isNotNull();      // 押す前は保存し直すたびに出る

        service.keep(visit, slipId, customerId, ACTOR);
        service.keep(visit, slipId, customerId, ACTOR);

        var again = service.transcribeWithGuard(visit, slipId, ACTOR, true);
        assertThat(again.held()).isNull();
        assertThat(again.changes()).isEmpty();
        assertThat(master().get("name")).isEqualTo("山田 花子");
        assertThat(eventSources(customerId)).filteredOn(e -> e.contains("ID_FILL_KEPT")).singleElement().asString()
                .contains("山田 花子").contains("佐藤 花子").doesNotContain("doc");

        UUID next = visit(one(customerId), personal("佐藤 花子", "神奈川県架空市中央区4-5-6"));
        assertThat(service.transcribeWithGuard(next, slip(100314, customerId), ACTOR, true).held()).isNotNull();
    }

    @Test
    @DisplayName("🔴「今の登録のまま」の前提が外れたら書かずに断る: 束に無い伝票・伝票のお客様違い・他の操作員・テストの回")
    void keepChecksPrerequisites() {
        jdbc.update("UPDATE customers SET name = '山田 花子', birth_date = NULL WHERE id = ?", customerId);
        UUID visit = visit(one(customerId), personal("佐藤 花子", "住所"));
        long bound = boundSlip(visit, 100315);

        assertThatThrownBy(() -> service.keep(visit, slip(100316, customerId), customerId, ACTOR)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> service.keep(visit, bound, customerId + 1, ACTOR)).isInstanceOf(IllegalStateException.class);
        var other = new CurrentActor(99L, "other", "別の操作員", "OPERATOR", Set.of());
        assertThatThrownBy(() -> service.keep(visit, bound, customerId, other)).isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        jdbc.update("UPDATE counter_sessions SET test_mode = TRUE WHERE id = ?", visit);
        assertThatThrownBy(() -> service.keep(visit, bound, customerId, ACTOR)).isInstanceOf(IllegalStateException.class);
        assertThat(eventSources(customerId)).noneMatch(e -> e.contains("ID_FILL_KEPT"));
    }

    @Test
    @DisplayName("🔴 カードの操作は ADMIN／OPERATOR だけ: 受付を始めた本人でも外場の係は 403（主档も履歴も変わらない）")
    void heldActionsRefuseOtherRoles() {
        jdbc.update("UPDATE customers SET name = '山田 花子', birth_date = NULL WHERE id = ?", customerId);
        UUID visit = visit(one(customerId), personal("佐藤 花子", "神奈川県架空市中央区4-5-6"));
        long slip = boundSlip(visit, 100334);
        var field = new CurrentActor(ACTOR.operatorId(), "field", "外場の係", "FIELD_OPERATOR", Set.of());

        assertThatThrownBy(() -> service.apply(visit, slip, customerId, snap("山田 花子", "神奈川県架空市1-2-3", null),
                snap("佐藤 花子", "神奈川県架空市中央区4-5-6", "1980-01-01"), field))
                .isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        assertThatThrownBy(() -> service.keep(visit, slip, customerId, field))
                .isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        assertThat(master().get("name")).isEqualTo("山田 花子");
        assertThat(eventSources(customerId)).isEmpty();
    }

    @Test
    @DisplayName("🔴「証件に合わせる」は法人の登録を変えない（会社の所在地は証件の外）: ほかの前提が揃っていても 409")
    void applyRefusesACorporateMaster() {
        jdbc.update("UPDATE customers SET name = '山田 花子', birth_date = NULL, customer_kind = 'CORPORATE' WHERE id = ?", customerId);
        UUID visit = visit(one(customerId), personal("佐藤 花子", "神奈川県架空市中央区4-5-6"));
        long slip = boundSlip(visit, 100335);

        assertThatThrownBy(() -> service.apply(visit, slip, customerId, snap("山田 花子", "神奈川県架空市1-2-3", null),
                snap("佐藤 花子", "神奈川県架空市中央区4-5-6", "1980-01-01"), ACTOR))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("法人");
        assertThat(master().get("name")).isEqualTo("山田 花子");
        assertThat(eventSources(customerId)).isEmpty();
    }

    /** 別の受付の証件がこの客の写しを置き換えた（{@code CustomerIdDocumentIntakeService.attach} の結果）。この受付の預かりは元の画像のまま */
    private void anotherVisitReplacedTheCopy(LocalDate laterBirth) {
        jdbc.update("UPDATE customer_id_documents SET sha256 = repeat('8', 64), id_birth_date = ? WHERE customer_id = ?", laterBirth, customerId);
    }

    @Test
    @DisplayName("🔴 カードの後で別の受付の証件が写しを置き換えても、生年月日はこの受付の証件のまま（申告 1＋証件 2 を混ぜない・Codex #1311）")
    void laterDocumentFromAnotherVisitDoesNotChangeTheBirth() {
        jdbc.update("UPDATE customers SET name = '山田 花子', birth_date = NULL WHERE id = ?", customerId);
        UUID visit = visit(one(customerId), personal("佐藤 花子", "神奈川県架空市中央区4-5-6"));
        long slip = boundSlip(visit, 100330);
        jdbc.update("UPDATE customer_id_document_intake SET ocr_json = ? WHERE id = (SELECT intake_id FROM counter_sessions WHERE id = ?)",
                "{\"birthDate\":\"1980-01-01\"}", visit);
        anotherVisitReplacedTheCopy(LocalDate.of(1999, 9, 9));

        var held = service.transcribeWithGuard(visit, slip, ACTOR, true).held();
        assertThat(held.document().birthDate()).isEqualTo("1980-01-01");   // 保存し直しのカードもこの受付の証件
        String intakeBirth = "UPDATE customer_id_document_intake SET id_birth_date = ? WHERE id = (SELECT intake_id FROM counter_sessions WHERE id = ?)";
        jdbc.update(intakeBirth, LocalDate.of(1980, 1, 3), visit);   // 列が在れば OCR の読みより先（attach と同じ順）
        assertThat(service.transcribeWithGuard(visit, slip, ACTOR, true).held().document().birthDate()).isEqualTo("1980-01-03");
        jdbc.update(intakeBirth, null, visit);

        service.keep(visit, slip, customerId, ACTOR);   // 履歴の「今回の証明書」もこの受付の証件
        assertThat(eventSources(customerId)).filteredOn(e -> e.contains("ID_FILL_KEPT")).singleElement().asString()
                .contains("1980-01-01").doesNotContain("1999-09-09");

        service.apply(visit, slip, customerId, snap("山田 花子", "神奈川県架空市1-2-3", null), held.document(), ACTOR);
        assertThat(master().get("birth_date").toString()).isEqualTo("1980-01-01");
    }

    @Test
    @DisplayName("🔴 同じ画像の写しなら今までどおり写しから読む（人の訂正・読み遅れを捨てない）。預かりにも写しにも無ければ書かない")
    void sameImageStillReadsTheCopyAndUnreadBirthWritesNothing() {
        jdbc.update("UPDATE customers SET name = '山田 花子', birth_date = NULL WHERE id = ?", customerId);
        UUID visit = visit(one(customerId), personal("佐藤 花子", "神奈川県架空市中央区4-5-6"));
        long slip = boundSlip(visit, 100331);
        assertThat(service.transcribeWithGuard(visit, slip, ACTOR, true).held().document().birthDate()).isEqualTo("1980-01-01");

        anotherVisitReplacedTheCopy(LocalDate.of(1999, 9, 9));   // 預かりは生年月日を読めていない
        var unread = snap("佐藤 花子", "神奈川県架空市中央区4-5-6", null);
        service.apply(visit, slip, customerId, snap("山田 花子", "神奈川県架空市1-2-3", null), unread, ACTOR);
        assertThat(master().get("birth_date")).isNull();
        assertThat(master().get("name")).isEqualTo("佐藤 花子");
    }

    @Test
    @DisplayName("🔴 カードに出した証件側と違う内容は書かない（押す間の訂正・送り忘れ）。主档は変わらず履歴も増えない")
    void applyRefusesContentTheOperatorDidNotSee() {
        jdbc.update("UPDATE customers SET name = '山田 花子', birth_date = NULL WHERE id = ?", customerId);
        UUID visit = visit(one(customerId), personal("佐藤 花子", "神奈川県架空市中央区4-5-6"));
        long slip = boundSlip(visit, 100333);
        var expected = snap("山田 花子", "神奈川県架空市1-2-3", null);

        for (var seen : java.util.Arrays.asList(null, snap("佐藤 花", "神奈川県架空市中央区4-5-6", "1980-01-01"),
                snap("佐藤 花子", "別の住所", "1980-01-01"), snap("佐藤 花子", "神奈川県架空市中央区4-5-6", "1999-09-09")))
            assertThatThrownBy(() -> service.apply(visit, slip, customerId, expected, seen, ACTOR)).isInstanceOf(IllegalStateException.class);
        assertThat(master().get("name")).isEqualTo("山田 花子");
        assertThat(eventSources(customerId)).isEmpty();
    }

    /** {@code FOR UPDATE} の順を控える JdbcTemplate（同じ接続） */
    private List<String> lockOrderDuring(java.util.function.Consumer<CounterIdAutoTranscribeService> action) {
        List<String> locks = new java.util.ArrayList<>();
        JdbcTemplate spying = new JdbcTemplate(jdbc.getDataSource()) {
            @Override public List<Map<String, Object>> queryForList(String sql, Object... args) {
                if (sql.contains("FOR UPDATE")) locks.add(sql.contains("FROM customers") ? "customer" : sql.contains("FROM slips") ? "slip" : sql.contains("counter_sessions") ? "session" : sql);
                return super.queryForList(sql, args);
            }
        };
        action.accept(new CounterIdAutoTranscribeService(spying, idDocuments, customers, new CustomerIdDocumentAuditService(spying)));
        return locks;
    }

    @Test
    @DisplayName("🔴 カードの操作も錠は 顧客 → 伝票 → 受付（attachSlip と同じ。逆だと保存と同時に押したとき死鎖・Codex #1311）")
    void heldActionsLockCustomerThenSlipThenSession() {
        jdbc.update("UPDATE customers SET name = '山田 花子', birth_date = NULL WHERE id = ?", customerId);
        UUID visit = visit(one(customerId), personal("佐藤 花子", "神奈川県架空市中央区4-5-6"));
        long slip = boundSlip(visit, 100332);

        assertThat(lockOrderDuring(s -> s.keep(visit, slip, customerId, ACTOR))).containsExactly("customer", "slip", "session");
        assertThat(lockOrderDuring(s -> s.apply(visit, slip, customerId, snap("山田 花子", "神奈川県架空市1-2-3", null),
                snap("佐藤 花子", "神奈川県架空市中央区4-5-6", "1980-01-01"), ACTOR)))
                .containsExactly("customer", "slip", "session");
    }

    /** 同じ車号の別の登録（写しなし）。{@code extra} は追加の列（", is_test = TRUE" など） */
    private long sibling(String plate, String name, String extra) {
        LocalDateTime now = LocalDateTime.now();
        long id = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) VALUES (?, ?, ?, ?) RETURNING id",
                Long.class, plate, name, now, now);
        if (!extra.isEmpty()) jdbc.update("UPDATE customers SET " + extra.substring(2) + " WHERE id = ?", id);
        return id;
    }

    private void copy(long customer, String side, boolean test) {
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, is_test, "
                        + " created_at, ocr_status) VALUES (?, ?, 'image/png', 1, repeat('9', 64), ?, 'COUNTER', ?, ?, 'DONE')",
                customer, side, new byte[]{1}, test, LocalDateTime.now());
    }

    @Test
    @DisplayName("🔴 正常（前方一致・矛盾なし・1 件）は今までどおり自動で揃え、項目ごとの履歴（ID_FILL_AUTO）を残す")
    void normalCaseStillTranscribesAndRecordsHistory() {
        compatibleMaster();
        var result = service.transcribeWithGuard(visit(one(customerId), personal("架空 太郎", "神奈川県架空市中央区4-5-6")),
                slip(100304, customerId), ACTOR, true);
        assertThat(result.held()).isNull();
        assertThat(result.changes()).extracting("field").containsExactly("name", "address", "birthDate");
        assertThat(eventSources(customerId)).hasSize(3).allSatisfy(e -> assertThat(e).contains("\"source\":\"ID_FILL_AUTO\""));
    }

    /** 「証件に合わせる」の前提: 受付の束に伝票・今回の証件がこの客へ渡った */
    private long boundSlip(UUID visit, int slipNo) {
        long slip = slip(slipNo, customerId);
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) VALUES (?, ?, 1, ?)", visit, slip, LocalDateTime.now());
        long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,created_at,"
                + "attached_customer_id,attached_at) VALUES ('FRONT','image/png',1,repeat('7',64),?,'UPLOAD','DONE',?,?,?) RETURNING id",
                Long.class, new byte[]{1}, LocalDateTime.now(), customerId, LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET intake_id = ? WHERE id = ?", intake, visit);
        return slip;
    }

    private static CounterIdAutoTranscribeService.Snapshot snap(String name, String address, String birth) {
        return new CounterIdAutoTranscribeService.Snapshot(name, address, birth);
    }

    @Test
    @DisplayName("🔴「証件に合わせる」: 護欄は掛けずに揃える（来源 ID_FILL）。同じ要求の再送は何もしない（幂等）")
    void applyWritesWithoutTheGuardAndIsIdempotent() {
        jdbc.update("UPDATE customers SET name = '山田 花子', birth_date = NULL WHERE id = ?", customerId);
        UUID visit = visit(one(customerId), personal("佐藤 花子", "神奈川県架空市中央区4-5-6"));
        long slip = boundSlip(visit, 100310);
        var expected = snap("山田 花子", "神奈川県架空市1-2-3", null);
        var card = snap("佐藤 花子", "神奈川県架空市中央区4-5-6", "1980-01-01");

        var changes = service.apply(visit, slip, customerId, expected, card, ACTOR);

        assertThat(changes).extracting("field").containsExactly("name", "address", "birthDate");
        assertThat(master().get("name")).isEqualTo("佐藤 花子");
        assertThat(eventSources(customerId)).hasSize(3).allSatisfy(e -> assertThat(e).contains("\"source\":\"ID_FILL\""));
        assertThat(service.apply(visit, slip, customerId, expected, card, ACTOR)).isEmpty();
        assertThat(eventSources(customerId)).hasSize(3);
    }

    @Test
    @DisplayName("🔴「証件に合わせる」の前提が外れたら書かずに断る: 楽観錠・伝票のお客様違い・別の客へ渡った証件・束に無い伝票・テストの回・権限")
    void applyRefusesWhenAPreconditionFails() {
        jdbc.update("UPDATE customers SET name = '山田 花子', birth_date = NULL WHERE id = ?", customerId);
        UUID visit = visit(one(customerId), personal("佐藤 花子", "神奈川県架空市中央区4-5-6"));
        long slip = boundSlip(visit, 100320);
        var expected = snap("山田 花子", "神奈川県架空市1-2-3", null);
        var card = snap("佐藤 花子", "神奈川県架空市中央区4-5-6", "1980-01-01");

        // 楽観錠: 押す間に誰かが登録を直していた
        assertThatThrownBy(() -> service.apply(visit, slip, customerId, snap("山田 花", "神奈川県架空市1-2-3", null), card, ACTOR))
                .isInstanceOf(IllegalStateException.class);
        // 伝票のお客様が要求と違う（今回の証件も楽観錠も要求の客 X に合わせてある —— 伝票の検査だけが断る）
        long other = jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) VALUES ('9001', '別人', ?, ?) RETURNING id",
                Long.class, LocalDateTime.now(), LocalDateTime.now());
        String intakeOf = "UPDATE customer_id_document_intake SET attached_customer_id = ?, attached_at = ? WHERE id = (SELECT intake_id FROM counter_sessions WHERE id = ?)";
        jdbc.update(intakeOf, other, LocalDateTime.now(), visit);
        assertThatThrownBy(() -> service.apply(visit, slip, other, snap("別人", null, null), card, ACTOR)).isInstanceOf(IllegalStateException.class);
        jdbc.update(intakeOf, customerId, LocalDateTime.now(), visit);
        // 束に無い伝票
        long loose = slip(100321, customerId);
        assertThatThrownBy(() -> service.apply(visit, loose, customerId, expected, card, ACTOR)).isInstanceOf(IllegalStateException.class);
        // 権限: 受付を始めた担当者でも ADMIN でもない
        assertThatThrownBy(() -> service.apply(visit, slip, customerId, expected, card,
                new CurrentActor(99L, "other", "別の担当", "OPERATOR", Set.of())))
                .isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        assertThatThrownBy(() -> service.apply(visit, slip, customerId, expected, card, null))
                .isInstanceOf(com.scrapmetalrecycling.config.ForbiddenOperationException.class);
        // テストの回（ほかの前提は揃えたまま）
        jdbc.update("UPDATE counter_sessions SET test_mode = TRUE WHERE id = ?", visit);
        assertThatThrownBy(() -> service.apply(visit, slip, customerId, expected, card, ACTOR)).isInstanceOf(IllegalStateException.class);
        jdbc.update("UPDATE counter_sessions SET test_mode = FALSE WHERE id = ?", visit);
        // 今回の証件がこの客へ渡っていない（旧い預かり）
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id = NULL, attached_at = NULL "
                + "WHERE id = (SELECT intake_id FROM counter_sessions WHERE id = ?)", visit);
        assertThatThrownBy(() -> service.apply(visit, slip, customerId, expected, card, ACTOR)).isInstanceOf(IllegalStateException.class);
        assertThat(master().get("name")).isEqualTo("山田 花子");
        assertThat(eventSources(customerId)).isEmpty();
        // ADMIN は受付を始めた担当者でなくても押せる
        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id = ?, attached_at = ? "
                + "WHERE id = (SELECT intake_id FROM counter_sessions WHERE id = ?)", customerId, LocalDateTime.now(), visit);
        assertThat(service.apply(visit, slip, customerId, expected, card, new CurrentActor(98L, "admin", "管理者", "ADMIN", Set.of()))).isNotEmpty();
    }
}
