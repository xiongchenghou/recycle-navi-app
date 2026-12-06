package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.CustomerIdThumbDTO;
import com.scrapmetalrecycling.dto.SlipIdThumbDTO;
import com.scrapmetalrecycling.mapper.SlipIdEvidenceMapper;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.SlipIdEvidenceService;
import org.apache.ibatis.mapping.Environment;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 証件の 8 態（{@code SlipIdEvidenceSql.STATE}）と小図の端点を<b>本物の PG15 + Flyway（V145 込み）</b>で流す。
 *
 * <p>{@code SlipIdEvidenceSqlTest} は文字列しか見ない（MapperSqlScopeTest と同じ限界）。ここは 1 つの態につき
 * 1 枚の伝票を作り、SQL が実際にその態を返すこと・小図の監査が CHECK を通って 1 行だけ残ることを確かめる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("証明書の 8 態と小図（本物の PG15）")
class SlipIdEvidencePostgresIntegrationTest {

    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    static JdbcTemplate jdbc;
    static SlipIdEvidenceMapper mapper;
    static SlipIdEvidenceService service;
    static final CurrentActor ACTOR = new CurrentActor(3L, "op", "係員", "OPERATOR", Set.of());
    static final LocalDateTime TXN = LocalDateTime.of(2026, 10, 5, 10, 0);
    static byte[] jpeg;
    static String jpegSha;

    @BeforeAll
    static void migrate() throws Exception {
        var ds = new SimpleDriverDataSource(new org.postgresql.Driver(), PG.getJdbcUrl(), PG.getUsername(), PG.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        var config = new MybatisConfiguration();
        config.setMapUnderscoreToCamelCase(true);   // 本番と同じ（Map の鍵は列名のまま）
        config.setEnvironment(new Environment("slip-id-evidence", new SpringManagedTransactionFactory(), ds));
        config.addMapper(SlipIdEvidenceMapper.class);
        mapper = new SqlSessionTemplate(new MybatisSqlSessionFactoryBuilder().build(config)).getMapper(SlipIdEvidenceMapper.class);
        service = new SlipIdEvidenceService(mapper, new CustomerIdDocumentAuditService(jdbc), jdbc,
                new DataSourceTransactionManager(ds), true, 100, 20_000_000L);
        BufferedImage img = new BufferedImage(1200, 760, BufferedImage.TYPE_INT_RGB);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "jpeg", out);
        jpeg = out.toByteArray();
        jpegSha = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(jpeg));
    }

    @BeforeEach
    void reset() {
        jdbc.execute("TRUNCATE slip_visit_verifications, vba_sync_logs, slip_legal_ledger, customer_id_document_intake, "
                + "customer_id_documents, slips, customers CASCADE");
        jdbc.execute("DELETE FROM customer_id_document_audit");
    }

    // ───────── 種まき ─────────

    long customer(String name) {
        return jdbc.queryForObject("INSERT INTO customers(name) VALUES (?) RETURNING id", Long.class, name);
    }

    long slip(int no, Long customerId, String type) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no, transaction_date, customer_id, customer_name, slip_type, status) "
                + "VALUES (?, ?, ?, '合成', ?, 'PRINTED') RETURNING id", Long.class, no, TXN, customerId, type);
    }

    void ledger(long slipId, int no, Long intakeId, String method) {
        jdbc.update("INSERT INTO slip_legal_ledger(slip_id, slip_no, origin, transacted_on, total_amount, id_front_intake_id, "
                        + "antique_check_method, created_at, updated_at) VALUES (?, ?, 'WEB', ?, 1000, ?, ?, ?, ?)",
                slipId, no, TXN.toLocalDate(), intakeId, method, TXN, TXN);
    }

    long intake(String side, String mark, String sha, LocalDate expires) {
        return jdbc.queryForObject("INSERT INTO customer_id_document_intake(side, mime, byte_size, sha256, image_bytes, source, "
                        + "ocr_status, doc_type, expires_on, attached_by_name, ocr_extracted_at, created_at) "
                        + "VALUES (?, 'image/jpeg', ?, ?, ?, 'COUNTER', 'DONE', '運転免許証', ?, ?, ?, ?) RETURNING id",
                Long.class, side, jpeg.length, sha, jpeg, expires, mark, LocalDateTime.of(2026, 9, 1, 9, 0), TXN.minusMinutes(5));
    }

    long document(long customerId, String side, boolean test, Long contactId) {
        return document(customerId, side, test, contactId, "運転免許証", TXN.plusDays(1));
    }

    long document(long customerId, String side, boolean test, Long contactId, String docType, LocalDateTime createdAt) {
        return jdbc.queryForObject("INSERT INTO customer_id_documents(customer_id, side, mime, byte_size, sha256, image_bytes, "
                        + "source, ocr_status, doc_type, is_test, contact_id, created_at) "
                        + "VALUES (?, ?, 'image/jpeg', ?, ?, ?, 'UPLOAD', 'DONE', ?, ?, ?, ?) RETURNING id",
                Long.class, customerId, side, jpeg.length, jpegSha, jpeg, docType, test, contactId, createdAt);
    }

    long contact(long customerId, String name) {
        return jdbc.queryForObject("INSERT INTO customer_contacts(customer_id, name, created_at, updated_at) "
                + "VALUES (?, ?, ?, ?) RETURNING id", Long.class, customerId, name, TXN, TXN);
    }

    /** 証件の監査 1 行（取得・閲覧など）。控えの「初回登録」はここの最古の取得から決まる */
    void documentAudit(long customerId, String side, String action, LocalDateTime at) {
        jdbc.update("INSERT INTO customer_id_document_audit(customer_id, action, document_side, actor_name, detail, created_at) "
                + "VALUES (?, ?, ?, '係員', '合成', ?)", customerId, action, side, at);
    }

    SlipDTO enriched(long slipId) {
        SlipDTO d = new SlipDTO();
        d.setId(slipId);
        service.enrich(List.of(d));
        return d;
    }

    void visitSnapshot(long slipId, String receptionMode) {
        jdbc.update("INSERT INTO slip_visit_verifications(slip_id, session_id, snapshot_json, recorded_at) "
                + "VALUES (?, ?, CAST(? AS JSONB), ?)", slipId, UUID.randomUUID(),
                "{\"receptionMode\":\"" + receptionMode + "\"}", TXN);
    }

    Map<Long, String> states(List<Long> ids) {
        Map<Long, String> out = new LinkedHashMap<>();
        for (Map<String, Object> r : mapper.findForSlips(ids)) {
            out.put(((Number) r.get("slip_id")).longValue(), (String) r.get("state"));
        }
        return out;
    }

    long auditRows() {
        return jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE action = 'THUMB_VIEW'", Long.class);
    }

    // ───────── 態 ─────────

    @Test
    @DisplayName("🔴 8 態: 1 枚ずつ作った伝票に、SQL がその態を返す（普通の受付の控え・テストの写しは化けない）")
    void eachSlipGetsItsState() {
        long c1 = customer("控えあり");
        document(c1, "FRONT", false, null);
        long cTest = customer("テストの写しだけ");
        document(cTest, "FRONT", true, null);
        long cNone = customer("何も無い");

        long sale = slip(1, c1, "SALE");
        long thisSlip = slip(2, cNone, "PURCHASE");
        ledger(thisSlip, 2, intake("FRONT", null, jpegSha, null), "ID_PRESENTED");
        long reusedByMark = slip(3, cNone, "PURCHASE");
        ledger(reusedByMark, 3, intake("FRONT", CounterSessionService.REUSED_FRONT_MARK, jpegSha, null), "DECLARATION_AND_SIGNATURE");
        long reusedByMethod = slip(4, cNone, "PURCHASE");
        ledger(reusedByMethod, 4, intake("FRONT", null, jpegSha, null), "REUSED_FRONT_SIGNATURE_ONLY");
        long corpQuick = slip(5, c1, "PURCHASE");
        ledger(corpQuick, 5, null, null);
        visitSnapshot(corpQuick, "CORPORATE_QUICK");
        long standardVisit = slip(6, cNone, "PURCHASE");
        ledger(standardVisit, 6, null, null);
        visitSnapshot(standardVisit, "STANDARD");
        long excel = slip(7, c1, "PURCHASE");
        ledger(excel, 7, null, null);
        jdbc.update("INSERT INTO vba_sync_logs(slip_no, status, source) VALUES (7, 'CREATED', 'web-recovery')");
        long onFile = slip(8, c1, "PURCHASE");
        ledger(onFile, 8, null, null);
        long testDocOnly = slip(9, cTest, "PURCHASE");
        ledger(testDocOnly, 9, null, null);
        long unknown = slip(10, c1, "PURCHASE");
        long nullType = slip(11, cNone, null);
        ledger(nullType, 11, null, "DECLARATION_AND_SIGNATURE");

        Map<Long, String> got = states(List.of(sale, thisSlip, reusedByMark, reusedByMethod, corpQuick, standardVisit,
                excel, onFile, testDocOnly, unknown, nullType));

        assertThat(got).containsEntry(sale, "SALE")
                .containsEntry(thisSlip, "THIS_SLIP")
                .containsEntry(reusedByMark, "REUSED")
                .containsEntry(reusedByMethod, "REUSED")
                .containsEntry(corpQuick, "CORP_QUICK")
                .containsEntry(standardVisit, "NONE")
                .containsEntry(excel, "EXCEL")
                .containsEntry(onFile, "ON_FILE")
                .containsEntry(testDocOnly, "NONE")
                .containsEntry(unknown, "UNKNOWN")
                .containsEntry(nullType, "NONE")
                .hasSize(11);
    }

    @Test
    @DisplayName("一覧の充填: 期限切れ・控えの初回登録が取引後・確認方法の原値が DTO に載る")
    void enrichFillsTheDto() {
        long c1 = customer("控えあり");
        document(c1, "FRONT", false, null);
        long thisSlip = slip(2, null, "PURCHASE");
        long intakeId = intake("FRONT", null, jpegSha, LocalDate.of(2026, 10, 1));
        ledger(thisSlip, 2, intakeId, "ID_PRESENTED");
        long onFile = slip(8, c1, "PURCHASE");
        ledger(onFile, 8, null, "DECLARATION_AND_SIGNATURE");

        SlipDTO a = new SlipDTO();
        a.setId(thisSlip);
        SlipDTO b = new SlipDTO();
        b.setId(onFile);
        service.enrich(List.of(a, b));

        assertThat(a.getIdEvidence()).isEqualTo("THIS_SLIP");
        assertThat(a.getIdFrontIntakeId()).isEqualTo(intakeId);
        assertThat(a.getIdExpired()).isTrue();
        assertThat(a.getIdCheckMethod()).isEqualTo("ID_PRESENTED");
        assertThat(b.getIdEvidence()).isEqualTo("ON_FILE");
        assertThat(b.getIdOnFileAfterTxn()).as("控えは取引の翌日に作った").isTrue();
        assertThat(b.getIdCheckMethod()).isEqualTo("DECLARATION_AND_SIGNATURE");
    }

    @Test
    @DisplayName("🔴 控えの初回登録は監査の最古の「表の取得」: 取引後に撮り直した老客（created_at は上書き）を「取引後」と言わない")
    void onFileSinceUsesTheEarliestAcquisition() {
        long reshot = customer("取引後に撮り直した老客");
        documentAudit(reshot, "FRONT", "UPLOAD", TXN.minusDays(30));
        // 撮り直しの upsert で created_at は取引の後へ上書きされている
        document(reshot, "FRONT", false, null, "運転免許証", TXN.plusDays(1));
        long reshotSlip = slip(8, reshot, "PURCHASE");
        ledger(reshotSlip, 8, null, null);
        // 対照: 表を初めて取ったのが取引の後。裏の取得・表の閲覧は取引前でも「表の初回登録」に数えない
        long late = customer("取引後に初めて登録");
        documentAudit(late, "FRONT", "SCAN", TXN.plusDays(2));
        documentAudit(late, "BACK", "UPLOAD", TXN.minusDays(40));
        documentAudit(late, "FRONT", "VIEW", TXN.minusDays(40));
        document(late, "FRONT", false, null, "運転免許証", TXN.plusDays(2));
        long lateSlip = slip(9, late, "PURCHASE");
        ledger(lateSlip, 9, null, null);

        SlipDTO a = enriched(reshotSlip);
        assertThat(a.getIdEvidence()).isEqualTo("ON_FILE");
        assertThat(a.getIdEvidenceAt()).isEqualTo(TXN.minusDays(30));
        assertThat(a.getIdOnFileAfterTxn()).as("取引の 30 日前に初めて登録した客").isFalse();
        SlipDTO b = enriched(lateSlip);
        assertThat(b.getIdEvidenceAt()).isEqualTo(TXN.plusDays(2));
        assertThat(b.getIdOnFileAfterTxn()).isTrue();
    }

    @Test
    @DisplayName("控えが裏だけの客は NONE ＋ idBackOnly。何も無い客・テストの裏だけの客は idBackOnly=false")
    void backOnlyFileIsNoneWithBackOnly() {
        long backOnly = customer("裏だけ");
        document(backOnly, "BACK", false, null, null, TXN.minusDays(2));
        long nothing = customer("何も無い");
        long testBackOnly = customer("テストの裏だけ");
        document(testBackOnly, "BACK", true, null, null, TXN.minusDays(2));
        long s1 = slip(21, backOnly, "PURCHASE");
        ledger(s1, 21, null, null);
        long s2 = slip(22, nothing, "PURCHASE");
        ledger(s2, 22, null, null);
        long s3 = slip(23, testBackOnly, "PURCHASE");
        ledger(s3, 23, null, null);

        SlipDTO a = enriched(s1);
        assertThat(a.getIdEvidence()).isEqualTo("NONE");
        assertThat(a.getIdBackOnly()).isTrue();
        assertThat(enriched(s2).getIdBackOnly()).isFalse();
        SlipDTO c = enriched(s3);
        assertThat(c.getIdEvidence()).isEqualTo("NONE");
        assertThat(c.getIdBackOnly()).as("テストの写しは数えない").isFalse();
    }

    @Test
    @DisplayName("🔴 裏を出してよいかは、個人の枠の・テストでない裏<b>自身</b>の種別で決める（番号法・表から推さない）")
    void backViewableReadsThePersonalBackItself() {
        long[] slips = new long[7];
        // 表はどれも個人の枠の免許証。裏だけを変える
        String[] names = {"裏も免許証", "裏の種別が不明", "裏がマイナンバー", "裏がテストの写し", "裏は担当者の枠だけ"};
        for (int k = 0; k < names.length; k++) {
            long c = customer(names[k]);
            document(c, "FRONT", false, null, "運転免許証", TXN.minusDays(10));
            switch (k) {
                case 0 -> document(c, "BACK", false, null, "運転免許証", TXN.minusDays(10));
                case 1 -> document(c, "BACK", false, null, null, TXN.minusDays(300));
                case 2 -> document(c, "BACK", false, null, "マイナンバーカード", TXN.minusDays(300));
                case 3 -> document(c, "BACK", true, null, "運転免許証", TXN.minusDays(10));
                default -> document(c, "BACK", false, contact(c, "担当者"), "運転免許証", TXN.minusDays(10));
            }
            slips[k] = slip(30 + k, c, "PURCHASE");
            ledger(slips[k], 30 + k, null, null);
        }
        // この取引で読んだ表（預かり・免許証）と控えの裏は別の時に撮った物。裏の種別が分からなければ出さない
        long thisUnknown = customer("今回は免許証・控えの裏は種別不明");
        document(thisUnknown, "BACK", false, null, null, TXN.minusDays(300));
        slips[5] = slip(35, thisUnknown, "PURCHASE");
        ledger(slips[5], 35, intake("FRONT", null, jpegSha, null), "ID_PRESENTED");
        long thisKnown = customer("今回は免許証・控えの裏も免許証");
        document(thisKnown, "BACK", false, null, "運転免許証", TXN.minusDays(10));
        slips[6] = slip(36, thisKnown, "PURCHASE");
        ledger(slips[6], 36, intake("FRONT", null, jpegSha, null), "ID_PRESENTED");

        Map<String, Boolean> got = new LinkedHashMap<>();
        for (int k = 0; k < slips.length; k++) {
            SlipDTO d = enriched(slips[k]);
            got.put(k < names.length ? names[k] : (k == 5 ? "この取引・裏不明" : "この取引・裏も免許証"), d.getIdBackViewable());
        }
        assertThat(got).containsExactly(
                Map.entry("裏も免許証", true),
                Map.entry("裏の種別が不明", false),
                Map.entry("裏がマイナンバー", false),
                Map.entry("裏がテストの写し", false),
                Map.entry("裏は担当者の枠だけ", false),
                Map.entry("この取引・裏不明", false),
                Map.entry("この取引・裏も免許証", true));
    }

    @Test
    @DisplayName("署名だけ（SIGNATURE_ONLY・証明書なし）は NONE。既往（REUSED_FRONT_SIGNATURE_ONLY）と混ぜない。確認方法は原値")
    void signatureOnlyIsNone() {
        long c = customer("証明書なしで署名だけ");
        long s = slip(12, c, "PURCHASE");
        ledger(s, 12, null, "SIGNATURE_ONLY");
        SlipDTO d = enriched(s);
        assertThat(d.getIdEvidence()).isEqualTo("NONE");
        assertThat(d.getIdCheckMethod()).isEqualTo("SIGNATURE_ONLY");
        assertThat(d.getIdFrontIntakeId()).isNull();
    }

    // ───────── 小図 ─────────

    @Test
    @DisplayName("🔴 小図: 出せる伝票だけ返り、監査は 1 頁 1 行（slip_ids・顧客/預かり/控えは NULL）で CHECK を通る")
    void thumbsWriteOneAuditRow() {
        long c1 = customer("控えあり");
        long doc = document(c1, "FRONT", false, null);
        long thisSlip = slip(2, null, "PURCHASE");
        long intakeId = intake("FRONT", null, jpegSha, null);
        ledger(thisSlip, 2, intakeId, "ID_PRESENTED");
        long onFile = slip(8, c1, "PURCHASE");
        ledger(onFile, 8, null, null);
        long sale = slip(1, c1, "SALE");
        long backIntake = slip(3, null, "PURCHASE");
        ledger(backIntake, 3, intake("BACK", null, jpegSha, null), "ID_PRESENTED");

        List<SlipIdThumbDTO> out = service.thumbs(List.of(sale, thisSlip, onFile, backIntake), ACTOR);

        assertThat(out).extracting(SlipIdThumbDTO::slipId).containsExactly(thisSlip, onFile);
        assertThat(out.get(0).intakeId()).isEqualTo(intakeId);
        assertThat(out.get(1).documentId()).isEqualTo(doc);
        assertThat(out.get(0).width()).isEqualTo(160);
        assertThat(auditRows()).isEqualTo(1);
        Map<String, Object> row = jdbc.queryForMap("SELECT customer_id, intake_id, document_id, actor_login_code, detail, "
                + "array_to_string(slip_ids, ',') AS ids FROM customer_id_document_audit WHERE action = 'THUMB_VIEW'");
        assertThat(row.get("customer_id")).isNull();
        assertThat(row.get("intake_id")).isNull();
        assertThat(row.get("document_id")).isNull();
        assertThat(row.get("actor_login_code")).isEqualTo("op");
        assertThat(row.get("detail")).isEqualTo("取引履歴 小図 2/4 件");
        assertThat(row.get("ids")).isEqualTo(thisSlip + "," + onFile);
        // 「誰がこの伝票の証件を見たか」が GIN の部分索引の形で引ける
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE action = 'THUMB_VIEW' "
                + "AND slip_ids @> ARRAY[?::bigint]", Long.class, onFile)).isEqualTo(1);
        // 一覧も裏の預かりを「表」として渡さない（拡大がその id で原図を取りに行かない）
        SlipDTO back = enriched(backIntake);
        assertThat(back.getIdEvidence()).isEqualTo("THIS_SLIP");
        assertThat(back.getIdFrontIntakeId()).isNull();
    }

    @Test
    @DisplayName("🔴 出せる物が無い頁は監査を書かない")
    void nothingServableNoAudit() {
        long c = customer("無し");
        long sale = slip(1, c, "SALE");
        long none = slip(2, c, "PURCHASE");
        ledger(none, 2, null, null);
        assertThat(service.thumbs(List.of(sale, none), ACTOR)).isEmpty();
        assertThat(auditRows()).isZero();
    }

    // ───────── 顧客管理の一覧の小図（V194） ─────────

    @Test
    @DisplayName("🔴 顧客一覧の小図: 表・非テストの控えを持つ顧客だけ返り、監査は 1 頁 1 行（customer_ids）で CHECK を通る。状態条の口径と一致")
    void customerThumbsWriteOneAuditRow() {
        long personal = customer("控えあり");
        long personalDoc = document(personal, "FRONT", false, null);
        long testOnly = customer("テストの写しだけ");
        document(testOnly, "FRONT", true, null);
        long backOnly = customer("裏だけ");
        document(backOnly, "BACK", false, null);
        long corp = customer("合成商事");
        long driver = contact(corp, "運転手");
        long corpDoc = document(corp, "FRONT", false, driver);
        long nothing = customer("何も無し");
        List<Long> page = List.of(nothing, corp, testOnly, personal, backOnly);

        List<CustomerIdThumbDTO> out = service.customerThumbs(page, ACTOR);

        assertThat(out).extracting(CustomerIdThumbDTO::customerId).containsExactly(corp, personal);
        assertThat(out.get(0).documentId()).isEqualTo(corpDoc);
        assertThat(out.get(0).contactId()).isEqualTo(driver);
        assertThat(out.get(1).documentId()).isEqualTo(personalDoc);
        assertThat(out.get(1).contactId()).isNull();
        assertThat(out.get(1).width()).isEqualTo(160);
        // 状態条（裁定 108・CustomerDataStatusSql.ID_IMAGE_HAS）が「証明書あり」と言う顧客と同じ集合
        List<Long> statusHas = jdbc.queryForList("SELECT id FROM customers WHERE id IN (?, ?, ?, ?, ?) AND "
                        + com.scrapmetalrecycling.util.CustomerDataStatusSql.ID_IMAGE_HAS + " ORDER BY id",
                Long.class, page.toArray());
        assertThat(out).extracting(CustomerIdThumbDTO::customerId).containsExactlyInAnyOrderElementsOf(statusHas);

        Map<String, Object> row = jdbc.queryForMap("SELECT customer_id, intake_id, document_id, slip_ids, actor_login_code, detail, "
                + "array_to_string(customer_ids, ',') AS ids FROM customer_id_document_audit WHERE action = 'CUSTOMER_THUMB_VIEW'");
        assertThat(row.get("customer_id")).isNull();
        assertThat(row.get("intake_id")).isNull();
        assertThat(row.get("document_id")).isNull();
        assertThat(row.get("slip_ids")).isNull();
        assertThat(row.get("actor_login_code")).isEqualTo("op");
        assertThat(row.get("detail")).isEqualTo("顧客一覧 小図 2/5 件");
        assertThat(row.get("ids")).isEqualTo(corp + "," + personal);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE action = 'CUSTOMER_THUMB_VIEW' "
                + "AND customer_ids @> ARRAY[?::bigint]", Long.class, personal)).isEqualTo(1);
        assertThat(auditRows()).as("取引履歴の THUMB_VIEW とは混ざらない").isZero();
    }

    @Test
    @DisplayName("🔴 V194 の CHECK: 対象の無い CUSTOMER_THUMB_VIEW は DB が拒む。取引履歴の THUMB_VIEW の CHECK も残っている")
    void customerThumbTargetCheckIsEnforced() {
        String insert = "INSERT INTO customer_id_document_audit(action, document_side, actor_name, detail, created_at, customer_ids, slip_ids) "
                + "VALUES (?, 'FRONT', '係員', '合成', ?, CAST(? AS BIGINT[]), CAST(? AS BIGINT[]))";
        assertThatThrownBy(() -> jdbc.update(insert, "CUSTOMER_THUMB_VIEW", TXN, null, null))
                .hasMessageContaining("ck_customer_id_document_audit_customer_thumb_target");
        assertThatThrownBy(() -> jdbc.update(insert, "CUSTOMER_THUMB_VIEW", TXN, "{}", null))
                .hasMessageContaining("ck_customer_id_document_audit_customer_thumb_target");
        assertThatThrownBy(() -> jdbc.update(insert, "THUMB_VIEW", TXN, "{1}", null))
                .hasMessageContaining("ck_customer_id_document_audit_thumb_target");
        assertThatThrownBy(() -> jdbc.update(insert, "NO_SUCH_ACTION", TXN, null, null))
                .hasMessageContaining("ck_customer_id_document_audit_action");
    }

    @Test
    @DisplayName("🔴 V194 は既存の 17 動作を 1 つも落とさない（落とすとその操作ごと失敗する）")
    void allPreviousActionsStillAllowed() {
        for (String action : List.of("MARK", "UNMARK", "UPLOAD", "SCAN", "VIEW", "DELETE", "OCR_APPLY", "PAPER_ONLY",
                "INTAKE", "INTAKE_VIEW", "INTAKE_DELETE", "ATTACH", "CORRECT", "REVIEW", "TRANSCRIBE", "FORCE_ATTACH")) {
            jdbc.update("INSERT INTO customer_id_document_audit(action, document_side, actor_name, detail, created_at) "
                    + "VALUES (?, 'FRONT', '係員', '合成', ?)", action, TXN);
        }
        jdbc.update("INSERT INTO customer_id_document_audit(action, document_side, actor_name, detail, created_at, slip_ids) "
                + "VALUES ('THUMB_VIEW', 'FRONT', '係員', '合成', ?, '{1}')", TXN);
        assertThat(jdbc.queryForObject("SELECT count(DISTINCT action) FROM customer_id_document_audit", Long.class)).isEqualTo(17);
    }

    @Test
    @DisplayName("🔴 証明書を持つ顧客が 1 人もいない頁は監査を書かない")
    void customerThumbsNothingNoAudit() {
        long a = customer("無し");
        long b = customer("テストだけ");
        document(b, "FRONT", true, null);
        assertThat(service.customerThumbs(List.of(a, b), ACTOR)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_id_document_audit WHERE action = 'CUSTOMER_THUMB_VIEW'",
                Long.class)).isZero();
    }
}
