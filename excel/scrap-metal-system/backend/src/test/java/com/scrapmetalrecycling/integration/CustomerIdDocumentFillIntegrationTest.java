package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.*;
import com.scrapmetalrecycling.service.CustomerIdDocumentFillService.*;
import com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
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
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

/**
 * E「証件補全老档」（大王 2026-10-10・A 審 §6）— 実 DB。守りたいこと: ①客の同意が無ければ 400 で 1 列も書かない
 * ②空欄は補全・食い違う欄は<b>勾選した欄だけ</b>書く（直した値も可・審計に「編集あり」）③マイナンバーカードは番号を写さない
 * ④旧名は必ず別名に残り、1 項目ずつ customer_events に旧→新（証件番号は伏せ字）⑤証件の行（id_*）は一字も変わらない
 * ⑥法人・テスト・乐观ロック不一致は断る。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("E 証明書補全老档（実 DB）")
class CustomerIdDocumentFillIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("id_fill_test").withUsername("test").withPassword("test");

    private static final CurrentActor ACTOR = new CurrentActor(3L, "kakuu", "架空 操作員", "OPERATOR", Set.of());
    private static SqlSessionFactory factory;
    private SqlSession session;
    private JdbcTemplate jdbc;
    private CustomerIdDocumentFillService fill;
    private long customerId;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("id-fill", new JdbcTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(CustomerMapper.class);
        configuration.addMapper(CustomerFormerIdentityMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void fixture() {
        session = factory.openSession(false);
        jdbc = new JdbcTemplate(new SingleConnectionDataSource(session.getConnection(), true));
        CustomerService customers = new CustomerService(session.getMapper(CustomerMapper.class), mock(SlipMapper.class),
                session.getMapper(CustomerFormerIdentityMapper.class), new CustomerHistoryMapper(jdbc, "archive_20260901"), jdbc);
        CustomerIdDocumentAuditService audit = new CustomerIdDocumentAuditService(jdbc);
        CustomerIdDocumentService idDocuments = new CustomerIdDocumentService(jdbc, audit, mock(IdDocumentOcrService.class), customers);
        CounterIdAutoTranscribeService postal = new CounterIdAutoTranscribeService(jdbc, idDocuments, customers, audit);
        fill = new CustomerIdDocumentFillService(idDocuments, customers, postal, audit);
        // 老档: 名前だけ・住所と生年月日と証件番号は空。郵便番号と電話は入っている（住所を替えたら郵便番号は引き直す／空にする）
        LocalDateTime now = LocalDateTime.now();
        customerId = jdbc.queryForObject("INSERT INTO customers (plate_no, name, phone, postal_code, created_at, updated_at) "
                + "VALUES ('4343', '架空', '045-000-1111', '252-0000', ?, ?) RETURNING id", Long.class, now, now);
        doc("FRONT", "架空 太郎", null, LocalDate.of(1980, 1, 2), "123456789012", "運転免許証");
        doc("BACK", null, "神奈川県架空市1-2-3", null, null, "運転免許証");
    }

    @AfterEach
    void rollback() {
        session.rollback(true);
        session.close();
    }

    private void doc(String side, String name, String address, LocalDate birth, String docNo, String type) {
        jdbc.update("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, image_bytes, source, "
                        + " id_name, id_address, id_birth_date, doc_no, doc_type, created_at, ocr_status) VALUES (?, ?, 'image/png', 1, "
                        + " repeat(?, 64), ?, 'COUNTER', ?, ?, ?, ?, ?, ?, 'DONE')",
                customerId, side, side.equals("FRONT") ? "1" : "2", new byte[]{1}, name, address, birth, docNo, type, LocalDateTime.now());
    }

    private Map<String, Object> master() {
        return jdbc.queryForMap("SELECT name, address, birth_date, id_document_no, phone, postal_code FROM customers WHERE id = ?", customerId);
    }

    private FillRequest req(TextTake name, TextTake address, DateTake birth, TextTake docNo, boolean consent) {
        Map<String, Object> m = master();
        return new FillRequest((String) m.get("name"), (String) m.get("address"),
                m.get("birth_date") == null ? null : ((java.sql.Date) m.get("birth_date")).toLocalDate(),
                (String) m.get("id_document_no"), name, address, birth, docNo, consent);
    }

    private static final TextTake NO = new TextTake(false, null);

    @Test
    @DisplayName("空欄は証明書の読みで補全され、電話は触らず・住所を替えたら郵便番号は引き直し（一意に当たらなければ空）・証明書の行は不変")
    void blankFieldsAreFilledAndTheIdRowStaysTheSame() {
        List<Map<String, Object>> docsBefore = jdbc.queryForList("SELECT side, id_name, id_address, id_birth_date, doc_no FROM customer_id_documents WHERE customer_id = ? ORDER BY side", customerId);

        fill.fill(customerId, req(NO, new TextTake(true, null), new DateTake(true, null), new TextTake(true, null), true), ACTOR);

        Map<String, Object> m = master();
        assertThat(m.get("address")).isEqualTo("神奈川県架空市1-2-3");
        assertThat(m.get("birth_date").toString()).isEqualTo("1980-01-02");
        assertThat(m.get("id_document_no")).isEqualTo("123456789012");
        assertThat(m.get("name")).isEqualTo("架空");                       // 採らなかった欄は動かない
        assertThat(m.get("phone")).isEqualTo("045-000-1111");              // 電話は触らない
        assertThat(m.get("postal_code")).isNull();                          // この住所は郵便番号表に無い → 空（古い郵便番号を残さない）
        assertThat(jdbc.queryForList("SELECT side, id_name, id_address, id_birth_date, doc_no FROM customer_id_documents WHERE customer_id = ? ORDER BY side", customerId))
                .isEqualTo(docsBefore);
        // 1 項目ずつ旧→新。証件番号は伏せ字
        List<String> events = jdbc.queryForList("SELECT event_content FROM customer_events WHERE customer_id = ? AND event_type = 'CONTACT_INFO_CHANGE' ORDER BY id", String.class, customerId);
        assertThat(events).hasSize(3);
        assertThat(events).allSatisfy(e -> assertThat(e).contains("\"source\":\"ID_FILL\""));
        assertThat(String.join("|", events)).contains("\"field\":\"address\"").contains("\"field\":\"birthDate\"").contains("\"field\":\"idDocumentNo\"")
                .doesNotContain("123456789012");
        assertThat(jdbc.queryForObject("SELECT detail FROM customer_id_document_audit WHERE customer_id = ? AND action = 'TRANSCRIBE'", String.class, customerId))
                .contains("客の同意確認済").contains("住所").doesNotContain("編集あり");
    }

    @Test
    @DisplayName("食い違う欄は勾選した欄だけ書く（未勾選は動かない）。氏名を替えたら旧名が別名に残る")
    void onlyTickedDifferingFieldsAreWrittenAndTheOldNameIsKept() {
        jdbc.update("UPDATE customers SET address = '東京都旧住所1-1', birth_date = DATE '1999-09-09' WHERE id = ?", customerId);
        session.clearCache();

        fill.fill(customerId, req(new TextTake(true, null), NO, new DateTake(false, null), NO, true), ACTOR);

        Map<String, Object> m = master();
        assertThat(m.get("name")).isEqualTo("架空 太郎");
        assertThat(m.get("address")).isEqualTo("東京都旧住所1-1");                 // 食い違うが勾選していない → そのまま
        assertThat(m.get("birth_date").toString()).isEqualTo("1999-09-09");
        assertThat(jdbc.queryForList("SELECT former_name FROM customer_former_identities WHERE customer_id = ?", String.class, customerId))
                .contains("架空");
    }

    @Test
    @DisplayName("勾選して直した値（override）が使われ、審計に「編集あり」が残る")
    void anEditedValueIsUsedAndMarked() {
        fill.fill(customerId, req(NO, new TextTake(true, "神奈川県架空市9-9-9"), new DateTake(false, null), NO, true), ACTOR);

        assertThat(master().get("address")).isEqualTo("神奈川県架空市9-9-9");
        assertThat(jdbc.queryForObject("SELECT detail FROM customer_id_document_audit WHERE customer_id = ? AND action = 'TRANSCRIBE'", String.class, customerId))
                .contains("編集あり");
    }

    @Test
    @DisplayName("🔴 客の同意が無ければ 400 CONSENT_REQUIRED で 1 列も書かない")
    void noConsentNoWrite() {
        Map<String, Object> before = master();
        assertThatThrownBy(() -> fill.fill(customerId, req(new TextTake(true, null), new TextTake(true, null), new DateTake(true, null), NO, false), ACTOR))
                .isInstanceOf(IdDocumentException.class).hasMessageContaining("同意");
        assertThat(master()).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_events WHERE customer_id = ?", Integer.class, customerId)).isZero();
    }

    @Test
    @DisplayName("🔴 マイナンバーカードは番号を写さない（他の欄は補全できる・preview も BLOCKED）")
    void myNumberCardNeverWritesTheNumber() {
        jdbc.update("UPDATE customer_id_documents SET doc_type = 'マイナンバーカード' WHERE customer_id = ?", customerId);

        assertThat(fill.preview(customerId)).anySatisfy(f -> {
            assertThat(f.field()).isEqualTo("idDocumentNo");
            assertThat(f.state()).isEqualTo(State.BLOCKED_MY_NUMBER);
            assertThat(f.fromDocument()).isNull();
        });
        assertThatThrownBy(() -> fill.fill(customerId, req(NO, NO, new DateTake(false, null), new TextTake(true, null), true), ACTOR))
                .isInstanceOf(IdDocumentException.class).hasMessageContaining("個人番号");
        assertThat(master().get("id_document_no")).isNull();
        fill.fill(customerId, req(NO, new TextTake(true, null), new DateTake(false, null), NO, true), ACTOR);   // 他の欄は通る
        assertThat(master().get("address")).isEqualTo("神奈川県架空市1-2-3");
    }

    @Test
    @DisplayName("法人・テストのお客様・開いた後に主档が変わっていたら断る")
    void corporateTestAndStaleAreRefused() {
        FillRequest ok = req(NO, new TextTake(true, null), new DateTake(false, null), NO, true);
        FillRequest stale = new FillRequest("別の名前", null, null, null, NO, new TextTake(true, null), new DateTake(false, null), NO, true);
        assertThatThrownBy(() -> fill.fill(customerId, stale, ACTOR)).isInstanceOf(IdDocumentException.class).hasMessageContaining("他で更新");

        jdbc.update("UPDATE customers SET is_test = TRUE WHERE id = ?", customerId);
        session.clearCache();
        assertThatThrownBy(() -> fill.fill(customerId, ok, ACTOR)).isInstanceOf(IdDocumentException.class);
        jdbc.update("UPDATE customers SET is_test = FALSE, customer_kind = 'CORPORATE' WHERE id = ?", customerId);
        session.clearCache();
        assertThatThrownBy(() -> fill.fill(customerId, ok, ACTOR)).isInstanceOf(IdDocumentException.class).hasMessageContaining("法人");
        assertThat(master().get("address")).isNull();
    }

    @Test
    @DisplayName("🔴 面板を開いた後に証明書番号（customers.id_document_no）を誰かが直していたら 409 相当で断り、1 欄も書かない")
    void aChangedDocNoSinceOpeningRefusesTheWholeFill() {
        FillRequest opened = req(NO, new TextTake(true, null), new DateTake(true, null), new TextTake(true, null), true);   // 開いた時点: 証件番号は空
        jdbc.update("UPDATE customers SET id_document_no = '999999999999' WHERE id = ?", customerId);       // 別の人が先に直した
        session.clearCache();
        assertThatThrownBy(() -> fill.fill(customerId, opened, ACTOR)).isInstanceOf(IdDocumentException.class).hasMessageContaining("他で更新");
        Map<String, Object> m = master();
        assertThat(m.get("id_document_no")).as("他人の値のまま").isEqualTo("999999999999");
        assertThat(m.get("address")).as("他の欄も 1 つも書かない").isNull();
        assertThat(m.get("birth_date")).isNull();
    }
}
