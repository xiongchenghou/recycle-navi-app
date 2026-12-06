package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.CustomerIdDocumentService;
import com.scrapmetalrecycling.service.CustomerProfileGapService;
import com.scrapmetalrecycling.service.CustomerProfileGapService.GapItem;
import com.scrapmetalrecycling.service.CustomerProfileGapService.GapView;
import com.scrapmetalrecycling.service.CustomerProfileGapService.Kind;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.service.IdDocumentOcrService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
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
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/** Real PostgreSQL/Flyway service integration, not an HTTP/authentication test.
 * Failed-item reads, per-side markReviewed updates and REVIEW audit inserts all
 * execute production service SQL on one connection. The unused OCR and customer
 * profile-update dependencies are mocked; no OCR, scheduler or external I/O runs.
 * Each fixture and review rolls back in this class's disposable PG15 database. */
@Testcontainers(disabledWithoutDocker = true)
class CustomerProfileGapSidesIntegrationTest {
    private static final LocalDateTime AT = LocalDateTime.of(2026, 9, 6, 10, 0);
    private static final CurrentActor ACTOR = new CurrentActor(77L, "gap-test", "面別確認担当", "OPERATOR", Set.of());
    private static final byte[] IMAGE = {(byte) 0xff, (byte) 0xd8, (byte) 0xff, 0};

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("customer_gap_sides_test").withUsername("test").withPassword("test");

    private static DataSource source;
    private Connection connection;
    private JdbcTemplate jdbc;
    private CustomerProfileGapService gaps;
    private CustomerIdDocumentService documents;

    @BeforeAll
    static void migrate() {
        source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
    }

    @BeforeEach
    void beginRollbackFixture() throws Exception {
        connection = source.getConnection();
        connection.setAutoCommit(false);
        jdbc = new JdbcTemplate(new SingleConnectionDataSource(connection, true));
        // Only the disposable container. Each test starts without another fixture's documents.
        jdbc.update("DELETE FROM customer_id_documents");
        gaps = new CustomerProfileGapService(jdbc);
        documents = new CustomerIdDocumentService(jdbc, new CustomerIdDocumentAuditService(jdbc),
                mock(IdDocumentOcrService.class), mock(CustomerService.class));
    }

    @AfterEach
    void rollback() throws Exception {
        if (connection != null) {
            try { connection.rollback(); }
            finally { connection.close(); }
        }
    }

    /** 大王 2026-10-08: 全項目一致なら画面が自動で核対する。確認時刻・操作員は従来どおり、監査の本文だけが違う */
    @Test
    void automaticReviewStampsTheSameMarkButTheAuditSaysItWasAutomatic() {
        long auto = customer("自動核対", AT);
        document(auto, "FRONT", "DONE", AT.minusDays(1), null);
        documents.markReviewed(auto, "FRONT", ACTOR, true);
        assertThat(reviewedAt(auto, "FRONT")).isNotNull();
        assertThat(jdbc.queryForObject("SELECT ocr_reviewed_by FROM customer_id_documents WHERE customer_id=? AND side='FRONT'",
                String.class, auto)).isEqualTo(ACTOR.name());
        assertThat(jdbc.queryForList("SELECT detail FROM customer_id_document_audit WHERE customer_id=? AND action='REVIEW'",
                String.class, auto)).containsExactly("自動核対（読み取りが現在の記録とすべて一致）");

        long manual = customer("手動核対", AT);
        document(manual, "FRONT", "DONE", AT.minusDays(1), null);
        documents.markReviewed(manual, "FRONT", ACTOR);
        assertThat(jdbc.queryForList("SELECT detail FROM customer_id_document_audit WHERE customer_id=? AND action='REVIEW'",
                String.class, manual)).containsExactly("変更不要と判断");
    }

    /**
     * Q-20261009-05 F9: 法人の司機の写しは<b>司機ごとに 1 行</b>。行は担当者を名指しし、確認はその司機の写しだけに効く。
     * 以前は会社で 1 行に畳まれ、確認を押すと担当者を言わずに会社の写しを探して 404・または全司機の同じ面に印が付いた。
     */
    @Test
    void eachDriverOfACompanyIsItsOwnRowAndReviewingOneLeavesTheOther() {
        long company = customer("合成運送（株）", AT);
        long a = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,created_at,updated_at) VALUES (?,'合成 一郎',?,?) RETURNING id",
                Long.class, company, AT, AT);
        long b = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id,name,created_at,updated_at) VALUES (?,'合成 二郎',?,?) RETURNING id",
                Long.class, company, AT, AT);
        for (long contact : new long[]{a, b})
            jdbc.update("INSERT INTO customer_id_documents(customer_id,contact_id,side,mime,byte_size,sha256,image_bytes,source,ocr_status,created_at) "
                    + "VALUES (?,?,'FRONT','image/jpeg',4,?,?,'COUNTER','DONE',?)", company, contact, "0".repeat(64), IMAGE, AT.minusDays(1));

        var view = gaps.list(CustomerProfileGapService.Kind.ID_DOCUMENT_UNREVIEWED);
        assertThat(view.unreviewedCount()).as("人数（会社 1 社でも司機 2 人）").isEqualTo(2);
        assertThat(view.items()).extracting(CustomerProfileGapService.GapItem::contactId).containsExactlyInAnyOrder(a, b);
        assertThat(view.items()).extracting(CustomerProfileGapService.GapItem::contactName).containsExactlyInAnyOrder("合成 一郎", "合成 二郎");

        documents.markReviewed(company, "FRONT", ACTOR, false, a);
        var after = gaps.list(CustomerProfileGapService.Kind.ID_DOCUMENT_UNREVIEWED);
        assertThat(after.unreviewedCount()).isEqualTo(1);
        assertThat(after.items()).extracting(CustomerProfileGapService.GapItem::contactId).containsExactly(b);
    }

    @ParameterizedTest(name = "review {0} first: failed sides 2 -> 1 -> 0, people 1 -> 1 -> 0")
    @ValueSource(strings = {"FRONT", "BACK"})
    void eachActualReviewRemovesOnlyItsSideAndPeopleReachZeroAfterBoth(String firstSide) {
        long customer = customer("両面失敗", AT);
        document(customer, "FRONT", "FAILED", AT.minusDays(2), null);
        document(customer, "BACK", "FAILED", AT.minusDays(1), null);
        String remaining = firstSide.equals("FRONT") ? "BACK" : "FRONT";
        String originalImages = imageState(customer);

        assertFailed(1, customer + "/FRONT", customer + "/BACK");
        documents.markReviewed(customer, firstSide, ACTOR);
        assertFailed(1, customer + "/" + remaining);
        assertThat(reviewedAt(customer, firstSide)).isNotNull();
        assertThat(reviewedAt(customer, remaining)).isNull();
        assertThat(jdbc.queryForObject("SELECT ocr_reviewed_by FROM customer_id_documents WHERE customer_id=? AND side=?",
                String.class, customer, firstSide)).isEqualTo(ACTOR.name());

        documents.markReviewed(customer, remaining, ACTOR);
        assertFailed(0);
        assertThat(reviewedAt(customer, remaining)).isNotNull();
        assertThat(jdbc.queryForList("SELECT document_side FROM customer_id_document_audit "
                + "WHERE customer_id=? AND action='REVIEW' ORDER BY id", String.class, customer))
                .containsExactly(firstSide, remaining);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM customer_id_document_audit "
                + "WHERE customer_id=? AND action='REVIEW' AND actor_operator_id=? AND actor_name=? AND actor_role='OPERATOR'",
                Integer.class, customer, ACTOR.operatorId(), ACTOR.name())).isEqualTo(2);
        assertThat(imageState(customer)).as("review changes stamps, not images, OCR failure status or customer identity").isEqualTo(originalImages);
    }

    @Test
    void backOnlyFailureReturnsBackWithoutInventingAFrontRow() {
        long customer = customer("裏だけ保存", AT);
        document(customer, "BACK", "FAILED", AT.minusHours(2), null);
        GapView view = assertFailed(1, customer + "/BACK");
        GapItem item = view.items().getFirst();
        assertThat(item.customerName()).isEqualTo("裏だけ保存");
        assertThat(item.plateNo()).isEqualTo("1234");
        assertThat(item.since()).isEqualTo(AT.minusHours(2));
        assertThat(item.lastTransactionAt()).isEqualTo(AT);
        documents.markReviewed(customer, "BACK", ACTOR);
        assertFailed(0);
    }

    @ParameterizedTest(name = "{0} front does not enter FAILED list or get reviewed with failed back")
    @ValueSource(strings = {"DONE", "PENDING", "SKIPPED"})
    void otherOcrStatusesDoNotEnterFailedPeopleOrItems(String status) {
        long customer = customer("状態別", AT);
        document(customer, "FRONT", status, AT.minusDays(3), null);
        document(customer, "BACK", "FAILED", AT.minusDays(1), null);
        GapView before = assertFailed(1, customer + "/BACK");
        assertThat(before.unreviewedCount()).isEqualTo(status.equals("DONE") ? 1 : 0);
        documents.markReviewed(customer, "BACK", ACTOR);
        GapView after = assertFailed(0);
        assertThat(after.unreviewedCount()).isEqualTo(status.equals("DONE") ? 1 : 0);
        assertThat(reviewedAt(customer, "FRONT")).isNull();
    }

    @Test
    void reviewedFailuresAreExcludedEvenThoughOcrStatusStaysFailed() {
        long customer = customer("既に片面対応済み", AT);
        LocalDateTime originalReview = AT.minusDays(4);
        document(customer, "FRONT", "FAILED", AT.minusDays(5), originalReview);
        document(customer, "BACK", "FAILED", AT.minusDays(2), null);
        assertFailed(1, customer + "/BACK");
        documents.markReviewed(customer, "FRONT", ACTOR);
        assertThat(reviewedAt(customer, "FRONT")).as("first review timestamp remains immutable on repeated review").isEqualTo(originalReview);
        assertFailed(1, customer + "/BACK");
        documents.markReviewed(customer, "BACK", ACTOR);
        assertFailed(0);
    }

    @Test
    void mergedCustomerFailuresAreExcludedWithoutHidingTheActiveSurvivor() {
        long survivor = customer("統合先", AT.minusDays(1));
        long merged = customer("旧顧客", AT.plusDays(1));
        document(survivor, "BACK", "FAILED", AT, null);
        document(merged, "FRONT", "FAILED", AT, null);
        document(merged, "BACK", "FAILED", AT, null);
        jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?", survivor, merged);
        assertFailed(1, survivor + "/BACK");
        documents.markReviewed(survivor, "BACK", ACTOR);
        assertFailed(0);
        assertThat(reviewedAt(merged, "FRONT")).isNull();
        assertThat(reviewedAt(merged, "BACK")).isNull();
    }

    @Test
    void existingOrderUsesLastTransactionThenCustomerIdThenFrontBeforeBack() {
        long older = customer("旧取引", AT.minusDays(1));
        long sameDateLowId = customer("同日小ID", AT);
        long sameDateHighId = customer("同日大ID", AT);
        long nullLowId = customer("日付なし小ID", null);
        long nullHighId = customer("日付なし大ID", null);
        for (long customer : List.of(older, sameDateLowId, sameDateHighId, nullLowId, nullHighId)) {
            // Deliberately insert BACK first and make it older. Neither insertion nor image age drives ordering.
            document(customer, "BACK", "FAILED", AT.minusDays(10), null);
            document(customer, "FRONT", "FAILED", AT.minusDays(1), null);
        }
        assertFailed(5, sameDateHighId + "/FRONT", sameDateHighId + "/BACK",
                sameDateLowId + "/FRONT", sameDateLowId + "/BACK", older + "/FRONT", older + "/BACK",
                nullHighId + "/FRONT", nullHighId + "/BACK", nullLowId + "/FRONT", nullLowId + "/BACK");
    }

    @Test
    void oneHundredItemLimitDoesNotTruncatePeopleCountAndEachReviewBackfillsTheNextSide() {
        List<Long> customers = new ArrayList<>();
        for (int i = 0; i < 51; i++) {
            long customer = customer("上限確認" + i, AT.plusMinutes(i));
            customers.add(customer);
            document(customer, "FRONT", "FAILED", AT, null);
            document(customer, "BACK", "FAILED", AT, null);
        }
        List<String> expected = new ArrayList<>();
        for (int i = 50; i >= 1; i--) {
            expected.add(customers.get(i) + "/FRONT");
            expected.add(customers.get(i) + "/BACK");
        }
        GapView before = gaps.list(Kind.ID_DOCUMENT_FAILED);
        assertThat(before.failedCount()).isEqualTo(51);
        assertThat(keys(before)).hasSize(100).containsExactlyElementsOf(expected);

        long newest = customers.getLast();
        long oldest = customers.getFirst();
        documents.markReviewed(newest, "FRONT", ACTOR);
        GapView afterFront = gaps.list(Kind.ID_DOCUMENT_FAILED);
        assertThat(afterFront.failedCount()).isEqualTo(51);
        assertThat(keys(afterFront)).hasSize(100).startsWith(newest + "/BACK").endsWith(oldest + "/FRONT");

        documents.markReviewed(newest, "BACK", ACTOR);
        GapView afterBack = gaps.list(Kind.ID_DOCUMENT_FAILED);
        assertThat(afterBack.failedCount()).isEqualTo(50);
        assertThat(keys(afterBack)).hasSize(100).doesNotContain(newest + "/FRONT", newest + "/BACK")
                .endsWith(oldest + "/FRONT", oldest + "/BACK");
    }

    @Test
    void kindFilteringChangesOnlyItemsAndRetainsTheSameFailurePeopleCount() {
        long failed = customer("失敗のみ", AT);
        long done = customer("未確認のみ", AT);
        document(failed, "FRONT", "FAILED", AT, null);
        document(failed, "BACK", "FAILED", AT, null);
        document(done, "FRONT", "DONE", AT, null);
        GapView failedView = gaps.list(Kind.ID_DOCUMENT_FAILED);
        GapView unreviewedView = gaps.list(Kind.ID_DOCUMENT_UNREVIEWED);
        assertThat(failedView.failedCount()).isEqualTo(1);
        assertThat(unreviewedView.failedCount()).isEqualTo(1);
        assertThat(failedView.unreviewedCount()).isEqualTo(1);
        assertThat(unreviewedView.unreviewedCount()).isEqualTo(1);
        assertThat(keys(failedView)).containsExactly(failed + "/FRONT", failed + "/BACK");
        assertThat(keys(unreviewedView)).containsExactly(done + "/FRONT");
        assertThat(unreviewedView.items()).allSatisfy(item -> assertThat(item.kind()).isEqualTo(Kind.ID_DOCUMENT_UNREVIEWED));
    }

    private GapView assertFailed(int people, String... expectedItems) {
        GapView view = gaps.list(Kind.ID_DOCUMENT_FAILED);
        assertThat(view.failedCount()).isEqualTo(people);
        assertThat(keys(view)).containsExactly(expectedItems);
        assertThat(view.items()).allSatisfy(item -> assertThat(item.kind()).isEqualTo(Kind.ID_DOCUMENT_FAILED));
        return view;
    }

    private List<String> keys(GapView view) {
        return view.items().stream().map(item -> item.customerId() + "/" + item.side()).toList();
    }

    private long customer(String name, LocalDateTime lastTransactionAt) {
        return jdbc.queryForObject("INSERT INTO customers(name,plate_no,address,last_transaction_at) "
                        + "VALUES (?,'1234','横浜市・テスト住所',?) RETURNING id", Long.class, name, lastTransactionAt);
    }

    private void document(long customer, String side, String status, LocalDateTime createdAt, LocalDateTime reviewedAt) {
        jdbc.update("INSERT INTO customer_id_documents(customer_id,side,mime,byte_size,sha256,image_bytes,source,"
                        + "ocr_status,ocr_error,created_at,ocr_reviewed_at) VALUES (?,?,'image/jpeg',4,?,?,'UPLOAD',?,?,?,?)",
                customer, side, "0".repeat(64), IMAGE, status, status.equals("FAILED") ? "試験用読み取り失敗" : null,
                createdAt, reviewedAt);
    }

    private LocalDateTime reviewedAt(long customer, String side) {
        return jdbc.queryForObject("SELECT ocr_reviewed_at FROM customer_id_documents WHERE customer_id=? AND side=?",
                LocalDateTime.class, customer, side);
    }

    private String imageState(long customer) {
        return jdbc.queryForObject("SELECT jsonb_agg(jsonb_build_object('customer',customer_id,'side',side,"
                        + "'status',ocr_status,'error',ocr_error,'bytes',encode(image_bytes,'hex'),'created',created_at) "
                        + "ORDER BY side)::text FROM customer_id_documents WHERE customer_id=?", String.class, customer);
    }
}
