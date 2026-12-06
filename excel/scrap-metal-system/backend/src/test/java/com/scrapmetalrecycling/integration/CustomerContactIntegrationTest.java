package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerContactUpsertRequest;
import com.scrapmetalrecycling.service.CustomerContactService;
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
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers(disabledWithoutDocker = true)
class CustomerContactIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("contact_test").withUsername("test").withPassword("test");
    private static JdbcTemplate jdbc;
    private CustomerContactService service;
    private long customerId;
    private final CurrentActor actor = new CurrentActor(7L, "operator", "架空担当", "OPERATOR", Set.of());

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void setup() {
        jdbc.update("DELETE FROM customer_contact_audit");
        jdbc.update("DELETE FROM customer_contacts");
        jdbc.update("DELETE FROM customers");
        customerId = jdbc.queryForObject("INSERT INTO customers (region, plate_no, name, created_at, updated_at) "
                        + "VALUES ('', '9001', '架空会社', ?, ?) RETURNING id",
                Long.class, LocalDateTime.now(), LocalDateTime.now());
        service = new CustomerContactService(jdbc, new ObjectMapper().findAndRegisterModules());
    }

    @Test
    void keepsMultipleContactsButOnlyOnePrimaryAndAuditsChanges() {
        var first = service.create(customerId, new CustomerContactUpsertRequest("担当 一", "000-1111", null, null, true), actor);
        var second = service.create(customerId, new CustomerContactUpsertRequest("担当 二", "000-2222", null, null, true), actor);

        assertThat(service.list(customerId)).extracting(c -> c.name() + ":" + c.primary())
                .containsExactly("担当 二:true", "担当 一:false");

        service.update(customerId, first.id(), new CustomerContactUpsertRequest("担当 一 改", "000-3333", null, null, true), actor);
        service.delete(customerId, second.id(), actor);

        assertThat(service.list(customerId)).singleElement().satisfies(contact -> {
            assertThat(contact.name()).isEqualTo("担当 一 改");
            assertThat(contact.primary()).isTrue();
        });
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_contact_audit WHERE customer_id = ?",
                Integer.class, customerId)).isEqualTo(4);
        assertThat(jdbc.queryForObject("SELECT actor_name FROM customer_contact_audit ORDER BY id DESC LIMIT 1",
                String.class)).isEqualTo("架空担当");
    }

    /**
     * T11（Q-20261009-05 C）: 連絡先の画面は氏名・電話・主担当だけを送る。送られなかったフリガナ・生年月日は<b>今の値を保つ</b>
     * —— 以前は行ごと書いて NULL にしており、司機の電話を直すと生年月日が消え、司機の直接署名が DRIVER_BIRTH_UNVERIFIED で止まった。
     */
    @Test
    void updatingOnlyThePhoneKeepsTheBirthDateAndFurigana() {
        var driver = service.create(customerId, new CustomerContactUpsertRequest("担当 一", "000-1111", "タントウ イチ",
                java.time.LocalDate.of(1980, 1, 2), true), actor);

        var updated = service.update(customerId, driver.id(), new CustomerContactUpsertRequest("担当 一", "000-9999", null, null, true), actor);

        assertThat(updated.phone()).isEqualTo("000-9999");
        assertThat(updated.birthDate()).isEqualTo(java.time.LocalDate.of(1980, 1, 2));
        assertThat(updated.furigana()).isEqualTo("タントウ イチ");
        // 値を送れば従来どおり変わる（保つのは「送らなかった」項目だけ）
        var changed = service.update(customerId, driver.id(), new CustomerContactUpsertRequest("担当 一", "000-9999", "タントウ ハジメ",
                java.time.LocalDate.of(1981, 3, 4), true), actor);
        assertThat(changed.birthDate()).isEqualTo(java.time.LocalDate.of(1981, 3, 4));
        assertThat(changed.furigana()).isEqualTo("タントウ ハジメ");
    }

    @Test
    @DisplayName("司機管理で空にしたフリガナ・生年月日は、clear で名指ししたときだけ消える（送らないだけなら保つ）")
    void clearingFuriganaAndBirthDateNeedsExplicitClear() {
        var driver = service.create(customerId, new CustomerContactUpsertRequest("担当 一", "000-1111", "タントウ イチ",
                java.time.LocalDate.of(1980, 1, 2), false), actor);

        var onlyBirth = service.update(customerId, driver.id(),
                new CustomerContactUpsertRequest("担当 一", "000-1111", null, null, false), java.util.Set.of("birthDate"), actor);
        assertThat(onlyBirth.birthDate()).isNull();
        assertThat(onlyBirth.furigana()).as("名指ししていない項目は保つ").isEqualTo("タントウ イチ");

        var both = service.update(customerId, driver.id(),
                new CustomerContactUpsertRequest("担当 一", "000-1111", null, null, false), java.util.Set.of("furigana", "birthDate"), actor);
        assertThat(both.furigana()).isNull();

        // 値と clear が一緒に来たら値を書く（clear は「空で送った」の意味しか持たない）
        var refilled = service.update(customerId, driver.id(),
                new CustomerContactUpsertRequest("担当 一", "000-1111", "タントウ ハジメ", null, false), java.util.Set.of("furigana"), actor);
        assertThat(refilled.furigana()).isEqualTo("タントウ ハジメ");

        assertThatThrownBy(() -> service.update(customerId, driver.id(),
                new CustomerContactUpsertRequest("担当 一", null, null, null, false), java.util.Set.of("name"), actor))
                .as("消せるのはフリガナと生年月日だけ").isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void reportsDocumentPresenceForOnlyItsOwningContactAndCustomer() {
        var first = service.create(customerId, new CustomerContactUpsertRequest("担当 一", null, null, null, false), actor);
        var second = service.create(customerId, new CustomerContactUpsertRequest("担当 二", null, null, null, false), actor);
        assertThat(documentPresent(first)).isFalse();
        saveDocument(customerId, null, "FRONT"); // 会社の写しは担当者全員の証件ではない
        assertThat(service.list(customerId)).allSatisfy(c -> assertThat(documentPresent(c)).isFalse());
        saveDocument(customerId, first.id(), "FRONT");
        assertThat(service.list(customerId)).satisfiesExactly(
                c -> assertThat(documentPresent(c)).isTrue(),
                c -> assertThat(documentPresent(c)).isFalse());
        var updated = service.update(customerId, first.id(),
                new CustomerContactUpsertRequest("担当 一 改", null, null, null, false), actor);
        assertThat(documentPresent(updated)).isTrue();
        assertThat(updated.ocrDocumentId()).isNull(); // 名刺の出典は変更しない
        long otherCustomer = jdbc.queryForObject("INSERT INTO customers (region, plate_no, name, created_at, updated_at) "
                        + "VALUES ('', '9002', '別の架空会社', ?, ?) RETURNING id", Long.class,
                LocalDateTime.now(), LocalDateTime.now());
        saveDocument(otherCustomer, second.id(), "FRONT"); // 不整合な他社の紐付けを採用しない
        assertThat(documentPresent(service.list(customerId).get(1))).isFalse();
        jdbc.update("DELETE FROM customer_id_documents WHERE customer_id = ? AND contact_id = ?", customerId, first.id());
        assertThat(service.list(customerId)).allSatisfy(c -> assertThat(documentPresent(c)).isFalse());
    }

    private boolean documentPresent(Object contact) {
        return new ObjectMapper().findAndRegisterModules().valueToTree(contact).path("hasIdDocument").asBoolean();
    }

    private void saveDocument(long owner, Long contactId, String side) {
        jdbc.update("INSERT INTO customer_id_documents "
                        + "(customer_id, contact_id, side, doc_type, mime, byte_size, sha256, image_bytes, source, created_at) "
                        + "VALUES (?, ?, ?, '運転免許証', 'image/jpeg', 1, ?, ?, 'UPLOAD', ?)",
                owner, contactId, side, "0".repeat(64), new byte[]{1}, LocalDateTime.now());
    }

    @Test
    void confirmsBusinessCardIntoContactWithoutOverwritingCompanyName() {
        String ocr = """
                {"name":null,"address":null,"birthDate":null,"docNo":null,"expiresOn":null,
                 "docType":"名刺","isReadable":true,"notes":null,"companyName":"架空会社",
                 "contactName":"読取 担当","phone":"03-0000-0000"}
                """;
        jdbc.update("INSERT INTO customer_id_documents "
                        + "(customer_id, side, doc_type, mime, byte_size, sha256, image_bytes, source, "
                        + "ocr_status, ocr_json, created_at) VALUES (?, 'FRONT', '名刺', 'image/jpeg', 1, ?, ?, 'UPLOAD', 'DONE', ?, ?)",
                customerId, "0".repeat(64), new byte[]{1}, ocr, LocalDateTime.now());

        var contact = service.confirmBusinessCard(customerId, "FRONT",
                new CustomerContactUpsertRequest("読取 担当", "03-1111-2222", null, null, true), actor);

        assertThat(contact.name()).isEqualTo("読取 担当");
        assertThat(contact.phone()).isEqualTo("03-1111-2222");
        assertThat(contact.confirmedAt()).isNotNull();
        assertThat(contact.ocrDocumentId()).isNotNull();
        assertThat(documentPresent(contact)).isFalse();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, customerId))
                .isEqualTo("架空会社");
        assertThat(jdbc.queryForObject("SELECT ocr_source_text IS NOT NULL FROM customer_contacts WHERE id = ?",
                Boolean.class, contact.id())).isTrue();
        assertThat(jdbc.queryForObject("SELECT ocr_reviewed_at IS NOT NULL FROM customer_id_documents WHERE customer_id = ?",
                Boolean.class, customerId)).isTrue();
        assertThat(jdbc.queryForObject("SELECT action FROM customer_contact_audit ORDER BY id DESC LIMIT 1",
                String.class)).isEqualTo("OCR_CONFIRM");
    }
}
