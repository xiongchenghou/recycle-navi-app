package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CustomerMergeDTO.MergeResultDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CustomerMergeService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 法人の統合で<b>担当者（司机）の証件写しが担当者と一緒に移る</b>ことを実 DB で固定する（2026-10-30 本番実測）。
 *
 * <p>V109 で一意制約は「本人の写し (customer_id, side)」と「担当者の写し (customer_id, contact_id, side)」の
 * 2 本に分かれたのに、統合の付け替えは V74 の古い形（customer_id, side だけ）でぶつかりを判定していた。
 * 統合先に<b>誰かの</b>表面が 1 枚でも在ると、統合元の担当者の写しは全部「ぶつかった」扱いで統合元に残る。
 * 担当者だけが統合先へ移り、写しは統合済みで開けない側に取り残される —— 受付は統合先の写しで司机を認めるので
 * その人を見つけられず、同じ人の担当者をもう 1 人作る（本番の車号 38 の会社で 3 組の重複になった）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 担当者の証件写しは担当者と一緒に移る（実 DB）")
class CustomerMergeContactDocumentIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired CustomerMergeService mergeService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private Customer company(String name, String plateNo) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(plateNo);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    private long contact(long customerId, String name) {
        return jdbc.queryForObject("INSERT INTO customer_contacts (customer_id, name, created_at, updated_at) "
                + "VALUES (?, ?, now(), now()) RETURNING id", Long.class, customerId, name);
    }

    private long document(long customerId, Long contactId, String side) {
        return jdbc.queryForObject("INSERT INTO customer_id_documents (customer_id, contact_id, side, mime, byte_size, "
                + "sha256, image_bytes, source, created_at) VALUES (?, ?, ?, 'image/jpeg', 1, ?, '\\x00'::bytea, 'UPLOAD', now()) "
                + "RETURNING id", Long.class, customerId, contactId, side, "0".repeat(64));
    }

    private static final java.time.LocalDate BIRTH = java.time.LocalDate.of(1980, 4, 5);
    private static final String DOC_NO = "123456789012";

    /** 同じ人の免許証の表面（生年月日・番号つき）—— 受付の認人に使われる形 */
    private long license(long customerId, long contactId, String name) {
        long id = document(customerId, contactId, "FRONT");
        jdbc.update("UPDATE customer_id_documents SET id_name = ?, id_birth_date = ?, doc_no = ?, doc_type = '運転免許証', "
                + "ocr_status = 'DONE' WHERE id = ?", name, BIRTH, DOC_NO, id);
        return id;
    }

    private long ownerOf(long documentId) {
        return jdbc.queryForObject("SELECT customer_id FROM customer_id_documents WHERE id = ?", Long.class, documentId);
    }

    @Test
    @DisplayName("統合先に別の司机の表面が在っても、統合元の司机の表面・裏面は統合先へ移る")
    void contactDocumentsFollowTheContactEvenWhenTheTargetHasAnotherFront() {
        Customer target = company("統合先CM商事", "9381");
        Customer source = company("統合元CM商事", "9381");
        long targetDriver = contact(target.getId(), "先CM 太郎");
        long targetFront = document(target.getId(), targetDriver, "FRONT");
        long sourceDriver = contact(source.getId(), "元CM 次郎");
        long sourceFront = document(source.getId(), sourceDriver, "FRONT");
        long sourceBack = document(source.getId(), sourceDriver, "BACK");

        MergeResultDTO result = mergeService.merge(target.getId(), source.getId(), "CMテスト", "テスト係員");

        assertThat(ownerOf(sourceFront)).as("担当者の写しは担当者と一緒に統合先へ").isEqualTo(target.getId());
        assertThat(ownerOf(sourceBack)).isEqualTo(target.getId());
        assertThat(ownerOf(targetFront)).isEqualTo(target.getId());
        assertThat(jdbc.queryForObject("SELECT customer_id FROM customer_contacts WHERE id = ?", Long.class, sourceDriver))
                .isEqualTo(target.getId());
        assertThat(result.getMovedCounts()).containsEntry("customer_id_documents", 2)
                .containsEntry("customer_id_documents_left_on_source", 0);
    }

    @Test
    @DisplayName("本人の写し: 統合先に担当者の表面しか無ければ、統合元の本人の表面は移る（本人同士だけがぶつかる）")
    void personalDocumentCollidesOnlyWithAPersonalDocument() {
        Customer target = company("統合先CM二", "9382");
        Customer source = company("統合元CM二", "9382");
        long targetDriver = contact(target.getId(), "先CM 三郎");
        document(target.getId(), targetDriver, "FRONT");
        long sourceOwnFront = document(source.getId(), null, "FRONT");

        mergeService.merge(target.getId(), source.getId(), "CMテスト", "テスト係員");

        assertThat(ownerOf(sourceOwnFront)).isEqualTo(target.getId());
    }

    @Test
    @DisplayName("本人の表面が両方に在るときは今まで通り統合元に残し、件数を出す")
    void twoPersonalFrontsStillStayOnTheSource() {
        Customer target = company("統合先CM三", "9383");
        Customer source = company("統合元CM三", "9383");
        document(target.getId(), null, "FRONT");
        long sourceOwnFront = document(source.getId(), null, "FRONT");

        MergeResultDTO result = mergeService.merge(target.getId(), source.getId(), "CMテスト", "テスト係員");

        assertThat(ownerOf(sourceOwnFront)).isEqualTo(source.getId());
        assertThat(result.getMovedCounts()).containsEntry("customer_id_documents_left_on_source", 1);
    }
}
