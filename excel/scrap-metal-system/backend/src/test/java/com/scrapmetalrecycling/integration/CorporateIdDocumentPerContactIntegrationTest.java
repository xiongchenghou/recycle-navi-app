package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.IdDocumentOcrService;
import com.scrapmetalrecycling.service.CustomerService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.BadSqlGrammarException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.Base64;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.controller.CustomerIdDocumentController;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.CustomerIdScanJobService;
import com.scrapmetalrecycling.service.CustomerIdDocumentIntakeService;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.mapper.CustomerFormerIdentityMapper;
import com.scrapmetalrecycling.mapper.CustomerHistoryMapper;

import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 便5: 法人は<b>担当者ごとに 1 組</b>の写しを持つ（V109）。実 PostgreSQL で通す。
 *
 * <h2>🔴 mock でも文字列守衛でも絶対に見えない 3 点</h2>
 * <ol>
 *   <li><b>部分索引 2 本</b>が意図どおり効くか —— NULL 同士は UNIQUE の中で等しくないので、
 *       1 本の索引では「個人客は 1 枚だけ」を守れない。割れているかは書いてみるまで分からない</li>
 *   <li><b>{@code ON CONFLICT} の宛先</b> —— V109 で旧 {@code uk_customer_id_documents_side} を
 *       落としたので、古い {@code ON CONFLICT (customer_id, side)} のままなら
 *       <b>実行時に必ず落ちる</b>。字面を読んでも気付けない（SQL は文法として正しい）</li>
 *   <li>{@code IS NOT DISTINCT FROM} —— {@code = ?} だと個人客の行（contact_id IS NULL）は
 *       永遠に引けず、冪等のはずの再送が毎回「無い」と答える</li>
 * </ol>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("便5: 写しは担当者ごと（実 DB）")
class CorporateIdDocumentPerContactIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("corp_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private long companyId;
    private long driverA;
    private long driverB;

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
    }

    @BeforeEach
    void setup() {
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("DELETE FROM customer_contacts");
        jdbc.update("DELETE FROM customers");
        LocalDateTime now = LocalDateTime.now();
        companyId = jdbc.queryForObject(
                "INSERT INTO customers (region, plate_no, name, customer_kind, created_at, updated_at) "
                        + "VALUES ('横浜','1234','株式会社 架空金属','CORPORATE',?,?) RETURNING id",
                Long.class, now, now);
        driverA = insertContact("運転 一郎", "ウンテン イチロウ", "1972-03-08");
        driverB = insertContact("運転 二郎", null, null);
    }

    private long insertContact(String name, String furigana, String birthDate) {
        LocalDateTime now = LocalDateTime.now();
        return jdbc.queryForObject(
                "INSERT INTO customer_contacts (customer_id, name, furigana, birth_date, is_primary, "
                        + " created_at, updated_at) VALUES (?, ?, ?, CAST(? AS date), FALSE, ?, ?) RETURNING id",
                Long.class, companyId, name, furigana, birthDate, now, now);
    }

    private void putDocument(Long contactId, String side, byte[] bytes) {
        jdbc.update("INSERT INTO customer_id_documents "
                        + "(customer_id, contact_id, side, mime, byte_size, sha256, image_bytes, source, "
                        + " ocr_status, created_at) "
                        + "VALUES (?, ?, ?, 'image/jpeg', ?, ?, ?, 'COUNTER', 'PENDING', ?) "
                        + (contactId == null
                            ? "ON CONFLICT (customer_id, side) WHERE contact_id IS NULL"
                            : "ON CONFLICT (customer_id, contact_id, side) WHERE contact_id IS NOT NULL")
                        + " DO UPDATE SET image_bytes = EXCLUDED.image_bytes, byte_size = EXCLUDED.byte_size",
                companyId, contactId, side, bytes.length, "sha-" + side + "-" + contactId, bytes,
                LocalDateTime.now());
    }

    @Test
    @DisplayName("🔴 一社に運転手 2 人。それぞれの表面が別々に残る（V109 の本体）")
    void eachContactKeepsOwnDocument() {
        putDocument(driverA, "FRONT", new byte[] { 1, 1, 1 });
        putDocument(driverB, "FRONT", new byte[] { 2, 2 });

        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT contact_id, byte_size FROM customer_id_documents "
                        + "WHERE customer_id = ? ORDER BY contact_id", companyId);
        assertThat(rows).hasSize(2);
        assertThat(rows.get(0).get("contact_id")).isEqualTo(driverA);
        assertThat(rows.get(0).get("byte_size")).isEqualTo(3);
        assertThat(rows.get(1).get("contact_id")).isEqualTo(driverB);
        assertThat(rows.get(1).get("byte_size")).isEqualTo(2);
    }

    @Test
    @DisplayName("同じ担当者の同じ面は上書き（写しを二重に持たない）")
    void sameContactSameSideIsUpserted() {
        putDocument(driverA, "FRONT", new byte[] { 1 });
        putDocument(driverA, "FRONT", new byte[] { 9, 9, 9, 9 });

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM customer_id_documents WHERE customer_id = ? AND contact_id = ?",
                Long.class, companyId, driverA)).isEqualTo(1L);
        assertThat(jdbc.queryForObject(
                "SELECT byte_size FROM customer_id_documents WHERE customer_id = ? AND contact_id = ?",
                Integer.class, companyId, driverA)).isEqualTo(4);
    }

    @Test
    @DisplayName("個人客（contact_id IS NULL）は従来どおり表裏 1 枚ずつ")
    void personalRowStillUniquePerSide() {
        putDocument(null, "FRONT", new byte[] { 5 });
        putDocument(null, "FRONT", new byte[] { 6, 6 });
        putDocument(null, "BACK", new byte[] { 7 });

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM customer_id_documents WHERE customer_id = ? AND contact_id IS NULL",
                Long.class, companyId)).isEqualTo(2L);
    }

    @Test
    @DisplayName("🔴 旧い ON CONFLICT (customer_id, side) は V109 後は落ちる —— 索引を割った証拠")
    void oldConflictTargetNoLongerExists() {
        assertThatThrownBy(() -> jdbc.update(
                "INSERT INTO customer_id_documents "
                        + "(customer_id, side, mime, byte_size, sha256, image_bytes, source, ocr_status, created_at) "
                        + "VALUES (?, 'FRONT', 'image/jpeg', 1, 'x', ?, 'COUNTER', 'PENDING', ?) "
                        + "ON CONFLICT (customer_id, side) DO NOTHING",
                companyId, new byte[] { 1 }, LocalDateTime.now()))
                /* ⚠️ Spring は PG の原文を包む —— 外側の message には理由が入らない。
                   ここを `hasMessageContaining` だけで書くと<b>落ちている事実まで見失う</b>
                   （実際この便で一度そうなった）。根本原因まで降りて確かめる。 */
                .isInstanceOf(BadSqlGrammarException.class)
                .rootCause()
                .hasMessageContaining("no unique or exclusion constraint");
    }

    @Test
    @DisplayName("担当者を消したら、その人の写しも消える（残すと誰の物か分からない紙が残る）")
    void deletingContactRemovesDocuments() {
        putDocument(driverA, "FRONT", new byte[] { 1 });
        jdbc.update("DELETE FROM customer_contacts WHERE id = ?", driverA);

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM customer_id_documents WHERE customer_id = ?",
                Long.class, companyId)).isEqualTo(0L);
    }

    // ── BOARD #32（1.2 が発見）: 証件セットの読みが担当者を分けていなかった ─────────────────────

    private CustomerIdDocumentService documents() {
        return new CustomerIdDocumentService(jdbc, new CustomerIdDocumentAuditService(jdbc),
                org.mockito.Mockito.mock(IdDocumentOcrService.class), org.mockito.Mockito.mock(CustomerService.class));
    }

    private void readValues(Long contactId, String side, String name, String address, String birth, String docNo) {
        jdbc.update("UPDATE customer_id_documents SET id_name = ?, id_address = ?, id_birth_date = CAST(? AS date), doc_no = ? "
                + "WHERE customer_id = ? AND side = ? AND contact_id IS NOT DISTINCT FROM ?",
                name, address, birth, docNo, companyId, side, contactId);
    }

    @Test
    @DisplayName("🔴 証明書セットは担当者ごとに読む: 運転手 A を指せば A の氏名・住所・生年月日・番号だけ（B の読みを混ぜない）")
    void idSetIsReadPerContact() {
        putDocument(driverA, "FRONT", new byte[] { 1 });
        readValues(driverA, "FRONT", "運転 一郎", "架空県A市1-1", "1972-03-08", "111111111111");
        putDocument(driverB, "FRONT", new byte[] { 2 });
        readValues(driverB, "FRONT", "運転 二郎", "架空県B市2-2", "1980-01-01", "222222222222");
        putDocument(driverB, "BACK", new byte[] { 3 });
        readValues(driverB, "BACK", null, "架空県B市の新住所", null, null);

        var a = documents().status(companyId, driverA);
        assertThat(a.documentName()).isEqualTo("運転 一郎");
        assertThat(a.address()).isEqualTo("架空県A市1-1");                // B の裏の新住所を掴まない
        assertThat(a.birthDate()).hasToString("1972-03-08");
        assertThat(a.idDocumentNo()).isEqualTo("111111111111");

        var b = documents().status(companyId, driverB);
        assertThat(b.documentName()).isEqualTo("運転 二郎");
        assertThat(b.address()).isEqualTo("架空県B市の新住所");            // 住所は裏（変更記載欄）優先のまま
    }

    @Test
    @DisplayName("🔴 担当者を指さない読み（会社そのもの）では、担当者の証明書の値を出さない")
    void companyLevelReadDoesNotBorrowADriversId() {
        putDocument(driverA, "FRONT", new byte[] { 1 });
        readValues(driverA, "FRONT", "運転 一郎", "架空県A市1-1", "1972-03-08", "111111111111");

        var company = documents().status(companyId, null);
        assertThat(company.documentName()).isNull();
        assertThat(company.address()).isNull();
        assertThat(company.birthDate()).isNull();
        assertThat(company.idDocumentNo()).isNull();
    }

    @Test
    @DisplayName("候補の証明書状態は指定した本人だけ。他の担当者の表裏を借りない")
    void documentSidesBelongToTheRequestedPerson() {
        putDocument(driverA, "FRONT", new byte[] {1});
        putDocument(driverB, "FRONT", new byte[] {2});
        putDocument(driverB, "BACK", new byte[] {3});
        assertThat(documents().status(companyId, driverA).sides())
                .extracting(CustomerIdDocumentService.SideStatus::side).containsExactly("FRONT");
        assertThat(documents().status(companyId, driverB).sides())
                .extracting(CustomerIdDocumentService.SideStatus::side).containsExactly("FRONT", "BACK");
        assertThat(documents().status(companyId).sides()).isEmpty();
    }

    @Test
    @DisplayName("担当者未指定の画像取得は顧客本人のみ。他人の表を返さない")
    void unscopedImageCannotReturnAContactDocument() {
        putDocument(driverA, "FRONT", new byte[] {1});
        CurrentActor actor = new CurrentActor(3L, "fixture", "架空係員", "OPERATOR", Set.of());
        assertThatThrownBy(() -> documents().image(companyId, "FRONT", actor))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
        putDocument(null, "FRONT", new byte[] {9});
        assertThat(documents().image(companyId, "FRONT", actor).imageBase64())
                .isEqualTo(Base64.getEncoder().encodeToString(new byte[] {9}));
    }

    @Test
    @DisplayName("画像APIは明示した担当者だけを返し、ブラウザキャッシュを許さない")
    void contactImageHttpContractIsScopedAndNotCached() throws Exception {
        putDocument(driverA, "FRONT", new byte[] {1});
        putDocument(driverB, "FRONT", new byte[] {2});
        var actors = mock(CurrentActorService.class);
        when(actors.requireActor(any())).thenReturn(
                new CurrentActor(3L, "fixture", "架空係員", "OPERATOR", Set.of()));
        var mvc = MockMvcBuilders.standaloneSetup(new CustomerIdDocumentController(documents(),
                mock(CustomerIdScanJobService.class), mock(CustomerIdDocumentIntakeService.class), actors))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
        mvc.perform(get("/customers/" + companyId + "/id-document/FRONT/image")
                        .param("contactId", String.valueOf(driverB)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.imageBase64").value("Ag=="))
                .andExpect(header().string("Cache-Control", "no-store"));
        assertThat(jdbc.queryForObject("SELECT document_id FROM customer_id_document_audit "
                        + "WHERE customer_id = ? AND action = 'VIEW' ORDER BY id DESC LIMIT 1",
                Long.class, companyId)).isEqualTo(jdbc.queryForObject(
                        "SELECT id FROM customer_id_documents WHERE contact_id = ? AND side = 'FRONT'",
                        Long.class, driverB));
    }

    @Test
    @DisplayName("他社の担当者番号は同社の証明書取得に使えない")
    void statusRejectsAContactFromAnotherCustomer() {
        Long other = jdbc.queryForObject("INSERT INTO customers (name, created_at, updated_at) "
                + "VALUES ('架空他社', ?, ?) RETURNING id", Long.class, LocalDateTime.now(), LocalDateTime.now());
        assertThatThrownBy(() -> documents().status(other, driverA))
                .isInstanceOf(CustomerIdDocumentService.IdDocumentException.class);
    }

    private com.fasterxml.jackson.databind.JsonNode candidate(String kind) {
        jdbc.update("UPDATE customers SET customer_kind = ? WHERE id = ?", kind, companyId);
        var mapper = mock(CustomerMapper.class);
        when(mapper.selectById(companyId)).thenReturn(Customer.builder().id(companyId)
                .name("架空客").customerKind(kind).build());
        var candidates = new CustomerService(mapper, mock(SlipMapper.class),
                mock(CustomerFormerIdentityMapper.class), mock(CustomerHistoryMapper.class), jdbc);
        return new ObjectMapper().valueToTree(candidates.getById(companyId));
    }

    private com.fasterxml.jackson.databind.JsonNode candidateEvidence(String kind) {
        return candidate(kind).path("counterEvidence");
    }

    @ParameterizedTest
    @ValueSource(strings = {"FRONT", "BACK"})
    void emptyBytesAreNotCandidateImagesEvenWithNonzeroRecordedSize(String side) {
        // Preserve the actual schema's positive declared size, then reproduce the
        // observed legacy row whose bytea is empty despite that metadata.
        putDocument(null, side, new byte[] {1});
        jdbc.update("UPDATE customer_id_documents SET image_bytes=?, byte_size=123, ocr_status='DONE', ocr_json='{}' WHERE customer_id=?",
                new byte[0], companyId);
        var empty = candidate("INDIVIDUAL");
        assertThat(empty.path("hasRelatedImages").asBoolean()).isFalse();
        assertThat(empty.path("counterEvidence").path("hasFrontImage").asBoolean()).isFalse();
        assertThat(empty.path("counterEvidence").path("hasBackImage").asBoolean()).isFalse();
        // This regression owns display facts only. Reuse eligibility is covered
        // by its separately reviewed material candidate in the combined branch.
        putDocument(null, side, new byte[] {1});
        var present = candidate("INDIVIDUAL");
        assertThat(present.path("hasRelatedImages").asBoolean()).isTrue();
        assertThat(present.path("counterEvidence").path(side.equals("FRONT") ? "hasFrontImage" : "hasBackImage").asBoolean()).isTrue();
    }

    @Test
    void referenceImagesRetainContactAndGenericPhotoMeaningWithoutPersonalEligibility() {
        putDocument(driverA, "FRONT", new byte[] {1});
        jdbc.update("UPDATE customer_id_documents SET image_bytes=? WHERE customer_id=? AND contact_id=?", new byte[0], companyId, driverA);
        assertThat(candidate("CORPORATE").path("hasRelatedImages").asBoolean()).isFalse();
        putDocument(driverB, "BACK", new byte[] {2});
        var company = candidate("CORPORATE");
        assertThat(company.path("hasRelatedImages").asBoolean()).isTrue();
        assertThat(company.path("counterEvidence").path("hasFrontImage").isNull()).isTrue();
        assertThat(company.path("counterEvidence").path("requiresContact").asBoolean()).isTrue();
        var personal = candidate("INDIVIDUAL");
        assertThat(personal.path("hasRelatedImages").asBoolean()).isTrue();
        assertThat(personal.path("counterEvidence").path("hasBackImage").asBoolean()).isFalse();
        jdbc.update("DELETE FROM customer_id_documents WHERE customer_id=?", companyId);
        jdbc.update("UPDATE customers SET photo='一般写真' WHERE id=?", companyId);
        var photo = candidate("INDIVIDUAL");
        assertThat(photo.path("hasRelatedImages").asBoolean()).isTrue();
        assertThat(photo.path("counterEvidence").path("hasFrontImage").asBoolean()).isFalse();
        assertThat(photo.path("counterEvidence").path("reusableFrontLive").asBoolean()).isFalse();
    }

    @Test
    @DisplayName("候補には本人画像・実際の受付再利用可否・電話の有無だけを返す")
    void candidateFactsDistinguishGenericPhotoPaperBackAndFront() {
        jdbc.update("UPDATE customers SET photo = '一般写真', id_document_copied_at = ?, phone = ' ' WHERE id = ?",
                LocalDateTime.now(), companyId);
        putDocument(driverA, "FRONT", new byte[] {1});
        var none = candidateEvidence("INDIVIDUAL");
        assertThat(none.path("hasFrontImage").asBoolean()).isFalse();
        assertThat(none.path("hasBackImage").asBoolean()).isFalse();
        assertThat(none.path("reusableFrontLive").isBoolean()).isTrue();
        assertThat(none.path("reusableFrontLive").asBoolean()).isFalse();
        assertThat(none.path("phonePresent").asBoolean()).isFalse();

        putDocument(null, "BACK", new byte[] {2});
        assertThat(candidateEvidence("INDIVIDUAL").path("hasBackImage").asBoolean()).isTrue();
        putDocument(null, "FRONT", new byte[] {3});
        var pending = candidateEvidence("INDIVIDUAL");
        assertThat(pending.path("hasFrontImage").asBoolean()).isTrue();
        assertThat(pending.path("reusableFrontLive").asBoolean()).isFalse();
        jdbc.update("UPDATE customer_id_documents SET ocr_status = 'DONE', ocr_json = '{}' "
                + "WHERE customer_id = ? AND contact_id IS NULL AND side = 'FRONT'", companyId);
        jdbc.update("UPDATE customers SET phone = '09012345678' WHERE id = ?", companyId);
        var ready = candidateEvidence("INDIVIDUAL");
        assertThat(ready.path("reusableFrontLive").asBoolean()).isTrue();
        assertThat(ready.path("reusableFrontTest").asBoolean()).isTrue();
        assertThat(ready.path("phonePresent").asBoolean()).isTrue();
        assertThat(ready.toString()).doesNotContain("imageBase64", "idDocumentNo", "birthDate");
        jdbc.update("UPDATE customer_id_documents SET is_test = TRUE WHERE customer_id = ? AND contact_id IS NULL", companyId);
        var testOnly = candidateEvidence("INDIVIDUAL");
        assertThat(testOnly.path("reusableFrontLive").asBoolean()).isFalse();
        assertThat(testOnly.path("reusableFrontTest").asBoolean()).isTrue();
        assertThat(candidateEvidence("CORPORATE").path("requiresContact").asBoolean()).isTrue();
    }

    @ParameterizedTest @CsvSource({"FRONT,false", "FRONT,true", "BACK,false", "BACK,true"})
    @DisplayName("個人候補の空 bytea は表裏の画像にも受付再利用資格にもならない")
    void emptyPersonalSidesAreNotImagesOrReusableFronts(String side, boolean testDocument) {
        putDocument(null, side, new byte[] {1});
        jdbc.update("UPDATE customer_id_documents SET image_bytes=?,ocr_status='DONE',ocr_json='{}',is_test=? "
                + "WHERE customer_id=? AND contact_id IS NULL AND side=?", new byte[0], testDocument, companyId, side);
        assertThat(jdbc.queryForObject("SELECT OCTET_LENGTH(image_bytes) FROM customer_id_documents "
                + "WHERE customer_id=? AND contact_id IS NULL AND side=?", Integer.class, companyId, side)).isZero();
        var evidence = candidateEvidence("INDIVIDUAL");
        assertThat(List.of(evidence.path("hasFrontImage").asBoolean(), evidence.path("hasBackImage").asBoolean(),
                evidence.path("reusableFrontLive").asBoolean(), evidence.path("reusableFrontTest").asBoolean()))
                .containsExactly(false, false, false, false);
        assertThat(evidence.path("requiresContact").asBoolean()).isFalse();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_documents WHERE customer_id=? AND contact_id IS NULL",
                Integer.class, companyId)).isEqualTo(1);
    }
}
