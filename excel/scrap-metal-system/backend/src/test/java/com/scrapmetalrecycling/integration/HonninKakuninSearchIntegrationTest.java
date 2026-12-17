package com.scrapmetalrecycling.integration;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.HonninKakuninBulkService;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.DayFile;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.Format;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.HistoryRow;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.SelectBatch;
import com.scrapmetalrecycling.service.HonninKakuninPdfService;
import com.scrapmetalrecycling.service.HonninKakuninSearchService;
import com.scrapmetalrecycling.service.HonninKakuninSearchService.Criteria;
import com.scrapmetalrecycling.service.HonninKakuninSearchService.Person;
import com.scrapmetalrecycling.service.HonninKakuninSearchService.Printed;
import com.scrapmetalrecycling.service.HonninKakuninSearchService.Reason;
import com.scrapmetalrecycling.service.HonninKakuninSearchService.Result;
import com.scrapmetalrecycling.service.HonninKakuninSearchService.Row;
import com.scrapmetalrecycling.service.HonninSearchAuditService;
import com.scrapmetalrecycling.service.HonninTotalsService;
import com.scrapmetalrecycling.service.HonninTotalsService.Totals;
import com.scrapmetalrecycling.service.HonninTotalsXlsx;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.Row.MissingCellPolicy;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.io.ByteArrayInputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.LongStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 本人確認書を「探して選ぶ」（大王 2026-11-21 問答卡）。名前・番号・電話はぜんぶ架空。
 *
 * <p>守っているもの: ①台帳の写しで探す（電話・番号の範囲・氏名の空白・免許証の前 11 桁）②出せない行も理由つきで返す
 * ③同じ人＝生年月日＋（番号 or 氏名）・証件の無い行は档案で寄せる（家族が居る档案では寄せない）
 * ④選んだ伝票だけを時刻順で 1 ファイル・出せない伝票は断る ⑤探した監査に値を書かない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("本人確認書を探して選ぶ（実 DB）")
class HonninKakuninSearchIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("honnin_search_test").withUsername("test").withPassword("test");

    private static final LocalDate D1 = LocalDate.of(2026, 10, 1);
    private static final LocalDate TARO_BIRTH = LocalDate.of(1970, 3, 2);
    private static final String BATCH = "22222222-2222-3333-4444-555555555555";

    private static JdbcTemplate jdbc;
    private static DataSourceTransactionManager txManager;
    private SlipLegalLedgerService ledger;
    private HonninKakuninSearchService search;
    private HonninKakuninBulkService bulk;
    private final List<Path> made = new ArrayList<>();

    private long taroCustomer, familyCustomer;
    private long t1, t2, tVoid, tNoDoc, tTest, tSale, tUnprinted, jiro, mother, son, familyNoDoc;

    @BeforeAll
    static void migrate() {
        SingleConnectionDataSource ds = new SingleConnectionDataSource(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword(), true);
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        txManager = new DataSourceTransactionManager(ds);
    }

    @BeforeEach
    void setUp() {
        for (String t : List.of("honnin_search_audit", "slip_legal_ledger_changes", "slip_legal_ledger", "slip_audit_log",
                "customer_id_document_audit", "counter_session_slips", "counter_sessions", "counter_devices",
                "customer_id_document_intake", "slip_items", "slips")) {
            jdbc.update("DELETE FROM " + t);
        }
        jdbc.update("DELETE FROM customers WHERE name LIKE '架空%'");
        ledger = new SlipLegalLedgerService(jdbc);
        search = new HonninKakuninSearchService(jdbc);
        bulk = new HonninKakuninBulkService(jdbc, new HonninKakuninPdfService(jdbc),
                new CustomerIdDocumentAuditService(jdbc), txManager);
        taroCustomer = customer("架空 太郎");
        familyCustomer = customer("架空 家族");

        // 太郎: 電話は 1 枚目にだけ。2 枚目は免許証を再交付（12 桁目だけ違う）。番号は時刻と逆順にしてある
        t1 = slip(10002, D1.atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(t1, "架空 太郎", "090-1111-2222", TARO_BIRTH, "123456789012", taroCustomer, "INDIVIDUAL");
        t2 = slip(10001, D1.plusDays(1).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(t2, "架空　太郎", null, TARO_BIRTH, "123456789013", taroCustomer, "INDIVIDUAL");
        tVoid = slip(10003, D1.plusDays(2).atTime(9, 0), "PURCHASE", "VOID", false);
        person(tVoid, "架空 太郎", "09011112222", TARO_BIRTH, "123456789012", taroCustomer, "INDIVIDUAL");
        tNoDoc = slip(10004, D1.plusDays(3).atTime(9, 0), "PURCHASE", "LEDGER_CONFIRMED", false);
        person(tNoDoc, "架空 太郎", null, null, null, taroCustomer, "INDIVIDUAL");
        tTest = slip(10005, D1.plusDays(4).atTime(9, 0), "PURCHASE", "PRINTED", true);
        person(tTest, "架空 太郎", "09011112222", TARO_BIRTH, "123456789012", taroCustomer, "INDIVIDUAL");
        tSale = slip(10006, D1.plusDays(4).atTime(10, 0), "SALE", "PRINTED", false);
        person(tSale, "架空 太郎", "09011112222", TARO_BIRTH, "123456789012", taroCustomer, "INDIVIDUAL");
        tUnprinted = slip(10007, D1.plusDays(4).atTime(11, 0), "PURCHASE", "SAVED", false);
        person(tUnprinted, "架空 太郎", "09011112222", TARO_BIRTH, "123456789012", taroCustomer, "INDIVIDUAL");
        // 同じ生年月日の別人（番号も氏名も違う）
        jiro = slip(10008, D1.plusDays(5).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(jiro, "架空 次郎", "08033334444", TARO_BIRTH, "999999999999", null, "INDIVIDUAL");
        // 家族が 1 つの档案に居る: 母と息子は生年月日が違う。証件の無い 1 枚はどちらにも寄せない
        mother = slip(10009, D1.plusDays(6).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(mother, "架空 花子", null, LocalDate.of(1950, 1, 1), "111111111111", familyCustomer, "INDIVIDUAL");
        son = slip(10010, D1.plusDays(6).atTime(10, 0), "PURCHASE", "PRINTED", false);
        person(son, "架空 一郎", null, LocalDate.of(1980, 1, 1), "222222222222", familyCustomer, "INDIVIDUAL");
        familyNoDoc = slip(10011, D1.plusDays(6).atTime(11, 0), "PURCHASE", "PRINTED", false);
        person(familyNoDoc, "架空 家族", null, null, null, familyCustomer, "INDIVIDUAL");
    }

    @AfterEach
    void cleanUp() {
        made.forEach(HonninKakuninBulkService::deleteQuietly);
    }

    // ───────── 探す ─────────

    @Test
    @DisplayName("🔴 電話で探すと台帳の電話が一致した行。人の札は同じ人の他の本人確認書まで数える（電話の無い行・証件の無い行も）")
    void phoneFindsRowsAndThePersonCountsAllTheirSlips() {
        Result r = search.search(criteria().phone("090-1111-2222").build());

        assertThat(r.rows()).extracting(Row::slipNo).containsExactly(10002, 10003, 10005, 10006, 10007);
        assertThat(r.eligible()).isEqualTo(1);
        assertThat(r.rows()).extracting(Row::reason)
                .containsExactly(null, Reason.VOID, Reason.TEST, Reason.SALE, Reason.UNPRINTED);
        assertThat(r.excluded().voided()).isEqualTo(1);
        assertThat(r.excluded().test()).isEqualTo(1);
        assertThat(r.excluded().sale()).isEqualTo(1);
        assertThat(r.excluded().unprinted()).isEqualTo(1);

        assertThat(r.people()).hasSize(1);
        Person taro = r.people().get(0);
        assertThat(taro.name()).isEqualTo("架空 太郎");
        assertThat(taro.birth()).isEqualTo(TARO_BIRTH);
        assertThat(taro.slipIds()).as("出せる本人確認書だけ・電話の無い 10001・証件の無い 10004 も同じ人")
                .containsExactlyInAnyOrder(t1, t2, tNoDoc);
        assertThat(taro.count()).isEqualTo(3);
        assertThat(r.rows()).extracting(Row::personKey).containsOnly(taro.key());
    }

    @Test
    @DisplayName("🔴 2026-09-26 より前の取引は、番号・氏名・人の束・期間・選んで落とすのどれでも出さない。当日からは出す")
    void transactionsBeforeTheStartDateNeverAppear() {
        LocalDate start = LocalDate.of(2026, 9, 26);
        long old = slip(9001, start.minusDays(1).atTime(23, 59), "PURCHASE", "PRINTED", false);
        person(old, "架空 太郎", "09011112222", TARO_BIRTH, "123456789012", taroCustomer, "INDIVIDUAL");
        long first = slip(9002, start.atStartOfDay(), "PURCHASE", "PRINTED", false);
        person(first, "架空 太郎", "09011112222", TARO_BIRTH, "123456789012", taroCustomer, "INDIVIDUAL");

        Result byNo = search.search(criteria().noRange(9001, 9002).build());
        assertThat(byNo.rows()).extracting(Row::slipNo).containsExactly(9002);
        assertThat(byNo.total()).isEqualTo(1);
        Result byName = search.search(criteria().name("架空 太郎").build());
        assertThat(byName.rows()).extracting(Row::slipNo).contains(9002).doesNotContain(9001);
        assertThat(search.search(criteria().phone("090-1111-2222").build()).people().get(0).slipIds())
                .as("人の束を広げる時にも入らない").containsExactlyInAnyOrder(first, t1, t2, tNoDoc);

        assertThat(bulk.plan(start.minusDays(1), start).days()).extracting(HonninKakuninBulkService.Day::count).containsExactly(0, 1);
        assertThatThrownBy(() -> bulk.buildSelected(List.of(first, old), HonninKakuninBulkService.Format.PDF,
                new HonninKakuninBulkService.SelectBatch(BATCH, 1, 1), admin()))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("No.9001").hasMessageContaining("2026年9月26日より前");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger WHERE slip_id = ?", Integer.class, old))
                .as("取引の記録そのものは台帳に残る").isEqualTo(1);
    }

    @Test
    @DisplayName("🔴 車番・車牌詳情で探す（台帳に記録した当時の車牌・全角や先頭の 0・カタカナも同じ）")
    void plateFindsRowsByTheRecordedPlate() {
        jdbc.update("UPDATE slip_legal_ledger SET plate_region = '相模', plate_class = '502', plate_kana = 'さ',"
                + " plate_no = '4753' WHERE slip_no = 10001");
        jdbc.update("UPDATE slip_legal_ledger SET plate_region = '横浜', plate_class = '300', plate_kana = 'あ',"
                + " plate_no = '4753' WHERE slip_no = 10002");

        Result byNo = search.search(criteria().plateNo("4753").build());
        assertThat(byNo.rows()).extracting(Row::slipNo).containsExactlyInAnyOrder(10001, 10002);
        assertThat(byNo.fields()).containsExactly("PLATE");
        assertThat(search.search(criteria().plateNo("４７５３").build()).rows()).hasSize(2);

        Result full = search.search(criteria().plate("相模", "５０２", "サ", "4753").build());
        assertThat(full.rows()).extracting(Row::slipNo).containsExactly(10001);
        assertThat(full.rows().get(0).plate()).isEqualTo("相模 502 さ 4753");
        assertThat(search.search(criteria().plate(null, "300", null, null).build()).rows())
                .extracting(Row::slipNo).containsExactly(10002);
        assertThatThrownBy(() -> search.search(criteria().plateNo("12345").build()))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("🔴 袖ヶ浦は小さい「ヶ」でも大きい「ケ」でも同じ地名（台帳・検索のどちらがどちらでも当たる）")
    void sodegauraMatchesEitherKe() {
        jdbc.update("UPDATE slip_legal_ledger SET plate_region = '袖ケ浦', plate_class = '300', plate_kana = 'あ',"
                + " plate_no = '12' WHERE slip_no = 10001");
        jdbc.update("UPDATE slip_legal_ledger SET plate_region = '袖ヶ浦', plate_class = '300', plate_kana = 'あ',"
                + " plate_no = '12' WHERE slip_no = 10002");

        assertThat(search.search(criteria().plate("袖ヶ浦", null, null, null).build()).rows())
                .extracting(Row::slipNo).containsExactlyInAnyOrder(10001, 10002);
        assertThat(search.search(criteria().plate("袖ケ浦", null, null, null).build()).rows())
                .extracting(Row::slipNo).containsExactlyInAnyOrder(10001, 10002);
    }

    @Test
    @DisplayName("🔴 免許証は前 11 桁で比べる（再交付の 12 桁目を気にしない）・全角や空白も")
    void licenceMatchesOnTheFirstElevenDigits() {
        Result r = search.search(criteria().docNo("１２３４ ５６７８ ９０１３").build());
        assertThat(r.rows()).extracting(Row::slipNo).contains(10001, 10002).doesNotContain(10008, 10009);
        assertThat(search.search(criteria().docNo("999999999998").build()).rows())
                .extracting(Row::slipNo).containsExactly(10008);
    }

    @Test
    @DisplayName("氏名は空白・全角空白を気にしない")
    void nameIgnoresSpaces() {
        assertThat(search.search(criteria().name("架空太郎").build()).rows()).extracting(Row::slipNo)
                .containsExactly(10002, 10001, 10003, 10004, 10005, 10006, 10007);
    }

    @Test
    @DisplayName("🔴 同じ生年月日でも番号も氏名も違えば別人の札")
    void sameBirthdayDifferentPeople() {
        Result r = search.search(criteria().birth(TARO_BIRTH).build());
        assertThat(r.people()).extracting(Person::name).containsExactlyInAnyOrder("架空 太郎", "架空 次郎");
        Person jiroPerson = r.people().stream().filter(p -> p.name().equals("架空 次郎")).findFirst().orElseThrow();
        assertThat(jiroPerson.slipIds()).containsExactly(jiro);
        assertThat(jiroPerson.phone()).isEqualTo("08033334444");
    }

    @Test
    @DisplayName("🔴 家族が同じ档案に居れば、証件の無い行はどちらの人にも寄せない")
    void noDocRowIsNotGuessedIntoAFamilyMember() {
        Result r = search.search(criteria().customerId(familyCustomer).build());
        assertThat(r.people()).hasSize(3);
        assertThat(r.people()).filteredOn(p -> p.slipIds().contains(familyNoDoc)).singleElement()
                .satisfies(p -> assertThat(p.slipIds()).containsExactly(familyNoDoc));
    }

    @Test
    @DisplayName("番号の範囲: 範囲の中ぜんぶ（出せない行は内訳で）")
    void slipNumberRange() {
        Result r = search.search(criteria().noRange(10001, 10007).build());
        assertThat(r.total()).isEqualTo(7);
        assertThat(r.eligible()).isEqualTo(3);
        assertThat(r.truncated()).isFalse();
        assertThat(r.fields()).containsExactly("SLIP_NO");
    }

    @Test
    @DisplayName("絞り込みだけでは探さない（台帳ぜんぶを返さない）・変な電話は断る")
    void rejectsFilterOnlyAndBadPhone() {
        assertThatThrownBy(() -> search.search(criteria().printed(Printed.NEVER).build()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> search.search(criteria().phone("123").build()))
                .isInstanceOf(IllegalArgumentException.class);
    }

    // ───────── 選んで落とす ─────────

    @Test
    @DisplayName("🔴 選んだ伝票だけを時刻順で 1 ファイルに。記録は SELECT の印で残り、まだ／済で探せる")
    void selectedFileHasOnlyTheChosenSlipsInTimeOrder() throws Exception {
        DayFile f = track(bulk.buildSelected(List.of(t2, t1), Format.PDF, new SelectBatch(BATCH, 1, 2), admin()));

        assertThat(f.count()).isEqualTo(2);
        assertThat(f.fileName()).isEqualTo("本人確認書_No.10001-10002_2件_1of2.pdf");
        List<String> pages = pageTexts(Files.readAllBytes(f.file()));
        assertThat(pages).hasSize(2);
        assertThat(pages.get(0)).contains("10002");   // 10/1 09:00
        assertThat(pages.get(1)).contains("10001");   // 10/2 09:00

        List<Map<String, Object>> audit = jdbc.queryForList(
                "SELECT slip_no, new_data FROM slip_audit_log WHERE action = 'HONNIN_PRINT' ORDER BY slip_no");
        assertThat(audit).extracting(a -> a.get("slip_no")).containsExactly(10001, 10002);
        assertThat((String) audit.get(0).get("new_data")).contains("\"kind\":\"SELECT\"").contains("\"part\":1")
                .contains("\"files\":2");

        HistoryRow h = bulk.history().get(0);
        assertThat(h.kind()).isEqualTo("SELECT");
        assertThat(h.from()).isNull();
        assertThat(h.lastDay()).isNull();
        assertThat(h.slips()).isEqualTo(2);
        assertThat(h.filesDone()).isEqualTo(1);
        assertThat(h.files()).isEqualTo(2);

        Result done = search.search(criteria().name("架空太郎").printed(Printed.DONE).build());
        assertThat(done.rows()).extracting(Row::slipNo).containsExactly(10002, 10001);
        assertThat(done.rows().get(0).lastPrintedBy()).isEqualTo("架空 管理者");
        assertThat(search.search(criteria().name("架空太郎").printed(Printed.NEVER).build()).rows())
                .extracting(Row::slipNo).doesNotContain(10001, 10002);
    }

    @Test
    @DisplayName("🔴 出せない伝票（作廃・テスト・売却・未印刷）が混ざれば断り、何も書かない")
    void rejectsIneligibleSlips() {
        for (long bad : new long[]{tVoid, tTest, tSale, tUnprinted}) {
            assertThatThrownBy(() -> bulk.buildSelected(List.of(t1, bad), Format.ZIP, new SelectBatch(BATCH, 1, 1), admin()))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("出せない");
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log", Integer.class)).isZero();
    }

    @Test
    @DisplayName("1 ファイル 60 件まで・番号の形が変なら断る")
    void rejectsTooManyOrBadParts() {
        List<Long> many = LongStream.rangeClosed(1, 61).boxed().toList();
        assertThatThrownBy(() -> bulk.buildSelected(many, Format.PDF, new SelectBatch(BATCH, 1, 2), admin()))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("60");
        assertThatThrownBy(() -> bulk.buildSelected(List.of(t1), Format.PDF, new SelectBatch(BATCH, 3, 2), admin()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> bulk.buildSelected(List.of(t1), Format.PDF, new SelectBatch("x\",\"y", 1, 1), admin()))
                .isInstanceOf(IllegalArgumentException.class);
    }

    // ───────── 探した監査 ─────────

    @Test
    @DisplayName("🔴 探した監査は 誰・いつ・条件の種類・件数 だけ（値の列が無い・値の形を通さない）")
    void searchAuditHasNoValues() {
        HonninSearchAuditService audit = new HonninSearchAuditService(jdbc);
        audit.record(1L, List.of("PHONE", "BIRTH"), 3);
        audit.record(1L, List.of("09011112222"), 1);   // 値が紛れ込んでも書かない（例外にもしない）

        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM honnin_search_audit");
        assertThat(rows).hasSize(1);
        assertThat(rows.get(0).keySet()).containsExactlyInAnyOrder(
                "id", "operator_id", "operator_login_code", "fields", "hits", "searched_at");
        assertThat(rows.get(0).get("fields")).isEqualTo("PHONE,BIRTH");
        assertThat(rows.get(0).get("hits")).isEqualTo(3);
    }

    /* ───────── 下ごしらえ ───────── */

    @Test
    @DisplayName("🔴 伝票を完全に消した台帳の行（slip_id が NULL）も、落ちずに「削除済」の灰色で返す・人の札にも数えない")
    void deletedSlipRowDoesNotBreakSearch() {
        long gone = slip(10020, D1.plusDays(7).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(gone, "架空 太郎", "09011112222", TARO_BIRTH, "123456789012", taroCustomer, "INDIVIDUAL");
        jdbc.update("DELETE FROM slips WHERE id = ?", gone);   // 台帳は ON DELETE SET NULL で残る

        Result r = search.search(criteria().phone("09011112222").build());

        Row deleted = r.rows().stream().filter(x -> x.slipNo() == 10020).findFirst().orElseThrow();
        assertThat(deleted.slipId()).isNull();
        assertThat(deleted.reason()).isEqualTo(Reason.DELETED);
        assertThat(r.excluded().deleted()).isEqualTo(1);
        Person taro = r.people().stream().filter(p -> p.slipIds().contains(t1)).findFirst().orElseThrow();
        assertThat(taro.slipIds()).doesNotContainNull().containsExactlyInAnyOrder(t1, t2, tNoDoc);
        assertThat(r.rows()).extracting(Row::rowId).doesNotHaveDuplicates();
    }

    @Test
    @DisplayName("🔴 同じ人が档案 2 つ: 当たった行に生年月日が無くても、档案→証件→もう 1 つの档案まで広げて全部数える（入口で件数が変わらない）")
    void personExpandsAcrossTwoCustomerFiles() {
        long fileA = customer("架空 三郎");
        long fileB = customer("架空 三郎（旧）");
        LocalDate birth = LocalDate.of(1965, 6, 6);
        long aNoDoc = slip(10030, D1.plusDays(8).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(aNoDoc, "架空 三郎", null, null, null, fileA, "INDIVIDUAL");
        long aDoc = slip(10031, D1.plusDays(8).atTime(10, 0), "PURCHASE", "PRINTED", false);
        person(aDoc, "架空 三郎", null, birth, "333333333333", fileA, "INDIVIDUAL");
        long bDoc = slip(10032, D1.plusDays(8).atTime(11, 0), "PURCHASE", "PRINTED", false);
        person(bDoc, "架空 三郎", null, birth, "333333333334", fileB, "INDIVIDUAL");
        long bNoDoc = slip(10033, D1.plusDays(8).atTime(12, 0), "PURCHASE", "PRINTED", false);
        person(bNoDoc, "架空 三郎", null, null, null, fileB, "INDIVIDUAL");

        for (int no : List.of(10030, 10033)) {
            Result r = search.search(criteria().noRange(no, no).build());
            assertThat(r.people()).as("入口 No.%d", no).hasSize(1);
            assertThat(r.people().get(0).slipIds()).as("入口 No.%d", no)
                    .containsExactlyInAnyOrder(aNoDoc, aDoc, bDoc, bNoDoc);
        }
    }

    @Test
    @DisplayName("🔴 証明書が違っても（免許の再取得・別の証明書）、同じ生年月日＋同じ氏名なら同じ人に束ねる")
    void birthAndNameJoinAcrossDifferentDocuments() {
        long fileA = customer("架空 四郎");
        long fileB = customer("架空 四郎（別）");
        LocalDate birth = LocalDate.of(1972, 7, 7);
        long license = slip(10040, D1.plusDays(9).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(license, "架空 四郎", "09044445555", birth, "444444444444", fileA, "INDIVIDUAL");
        long myNumber = slip(10041, D1.plusDays(9).atTime(10, 0), "PURCHASE", "PRINTED", false);
        person(myNumber, "架空 四郎", null, birth, "X98765", fileB, "INDIVIDUAL");
        long stranger = slip(10042, D1.plusDays(9).atTime(11, 0), "PURCHASE", "PRINTED", false);
        person(stranger, "架空 五郎", null, birth, "X55555", null, "INDIVIDUAL");

        Result r = search.search(criteria().phone("09044445555").build());

        assertThat(r.people()).hasSize(1);
        assertThat(r.people().get(0).slipIds()).as("同じ生年月日でも氏名の違う人は入れない")
                .containsExactlyInAnyOrder(license, myNumber);
    }

    @Test
    @DisplayName("🔴 個人の档案に会社名の行（証件なし）が混ざっても、その人の札に会社の本人確認書を入れない")
    void companyRowsInAPersonsFileDoNotJoinThePerson() {
        long file = customer("架空 六郎");
        LocalDate birth = LocalDate.of(1977, 8, 8);
        long own = slip(10050, D1.plusDays(10).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(own, "架空 六郎", "09066667777", birth, "666666666666", file, "INDIVIDUAL");
        long ownNoDoc = slip(10051, D1.plusDays(10).atTime(10, 0), "PURCHASE", "PRINTED", false);
        person(ownNoDoc, "架空 六郎", null, null, null, file, "INDIVIDUAL");
        long surnameOnly = slip(10052, D1.plusDays(10).atTime(11, 0), "PURCHASE", "PRINTED", false);
        person(surnameOnly, "架空", null, null, null, file, "INDIVIDUAL");
        long company = slip(10053, D1.plusDays(10).atTime(12, 0), "PURCHASE", "PRINTED", false);
        person(company, "（株）Ｔ．Ｅ．Ｓ．Ｔ", null, null, null, file, "CORPORATE");
        long companyOldKind = slip(10054, D1.plusDays(10).atTime(13, 0), "PURCHASE", "PRINTED", false);
        person(companyOldKind, "株式会社Ｔ．Ｅ．Ｓ．Ｔ", null, null, null, file, "INDIVIDUAL");
        long otherName = slip(10055, D1.plusDays(10).atTime(14, 0), "PURCHASE", "PRINTED", false);
        person(otherName, "見本 七子", null, null, null, file, "INDIVIDUAL");

        Result r = search.search(criteria().name("架空六郎").build());
        assertThat(r.people()).singleElement().satisfies(p -> {
            assertThat(p.name()).isEqualTo("架空 六郎");
            assertThat(p.slipIds()).containsExactlyInAnyOrder(own, ownNoDoc, surnameOnly);
        });

        Result corp = search.search(criteria().name("T.E.S.T").build());
        assertThat(corp.people()).singleElement()
                .satisfies(p -> assertThat(p.slipIds()).containsExactlyInAnyOrder(company, companyOldKind));
    }

    @Test
    @DisplayName("🔴 会社の档案に個人名の行が 1 枚あっても、個人名で探した札が会社の名前と枚数にならない")
    void aPersonsRowInACompanyFileDoesNotBecomeTheCompany() {
        long file = customer("株式会社ＴＥＳＴ");
        LocalDate birth = LocalDate.of(1981, 9, 9);
        long driver = slip(10060, D1.plusDays(11).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(driver, "見本 八郎", null, birth, "888888888888", file, "INDIVIDUAL");
        long driverForCompany = slip(10061, D1.plusDays(11).atTime(10, 0), "PURCHASE", "PRINTED", false);
        person(driverForCompany, "株式会社ＴＥＳＴ", null, birth, "888888888888", file, "CORPORATE");
        long driverForCompany2 = slip(10062, D1.plusDays(11).atTime(11, 0), "PURCHASE", "PRINTED", false);
        person(driverForCompany2, "株式会社ＴＥＳＴ", null, birth, "888888888888", file, "CORPORATE");
        long companyNoDoc = slip(10063, D1.plusDays(11).atTime(12, 0), "PURCHASE", "PRINTED", false);
        person(companyNoDoc, "株式会社ＴＥＳＴ", null, null, null, file, "CORPORATE");

        Person p = search.search(criteria().name("見本八郎").build()).people().get(0);
        assertThat(p.name()).as("札の名前は探して当たった名前").isEqualTo("見本 八郎");
        assertThat(p.slipIds()).as("来店者本人の証件で入った会社の伝票は含む・証件の無い会社の伝票は含まない")
                .containsExactlyInAnyOrder(driver, driverForCompany, driverForCompany2);
    }

    @Test
    @DisplayName("🔴 苗字だけの同姓を見分けられる: 人ごとに最新の車牌・他の車牌の数・最後の取引日・会社かを返し、30 人を超えても切らない")
    void peopleCarryWhatTellsSameSurnamesApart() {
        long a = customer("架空田");
        long b = customer("架空田");
        long a1 = slip(10070, D1.plusDays(12).atTime(9, 0), "PURCHASE", "PRINTED", false);
        long a2 = slip(10071, D1.plusDays(14).atTime(9, 0), "PURCHASE", "PRINTED", false);
        long b1 = slip(10072, D1.plusDays(13).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(a1, "架空田", null, null, null, a, "INDIVIDUAL");
        person(a2, "架空田", null, null, null, a, "INDIVIDUAL");
        person(b1, "架空田", null, null, null, b, "INDIVIDUAL");
        long corp = slip(10073, D1.plusDays(12).atTime(10, 0), "PURCHASE", "PRINTED", false);
        person(corp, "株式会社架空田", null, null, null, customer("株式会社架空田"), "CORPORATE");
        String plate = "UPDATE slip_legal_ledger SET plate_region = '横浜', plate_class = '300', plate_kana = 'あ', plate_no = ? WHERE slip_id = ?";
        jdbc.update(plate, "1111", a1);
        jdbc.update(plate, "2222", a2);
        jdbc.update(plate, "3333", b1);

        List<Person> people = search.search(criteria().name("架空田").build()).people();
        assertThat(people).hasSize(3);
        assertThat(people).filteredOn(p -> p.slipIds().contains(a1)).singleElement().satisfies(p -> {
            assertThat(p.plate()).isEqualTo("横浜 300 あ 2222");
            assertThat(p.otherPlates()).isEqualTo(1);
            assertThat(p.lastOn()).isEqualTo(D1.plusDays(14));
            assertThat(p.corporate()).isFalse();
        });
        assertThat(people).filteredOn(p -> p.slipIds().contains(b1)).singleElement()
                .satisfies(p -> assertThat(p.plate()).isEqualTo("横浜 300 あ 3333"));
        assertThat(people).filteredOn(p -> p.slipIds().contains(corp)).singleElement()
                .satisfies(p -> assertThat(p.corporate()).isTrue());

        for (int i = 0; i < 35; i++) {
            long id = slip(10100 + i, D1.plusDays(15).atTime(9, 0), "PURCHASE", "PRINTED", false);
            person(id, "見本村", null, null, null, customer("見本村"), "INDIVIDUAL");
        }
        assertThat(search.search(criteria().name("見本村").build()).people()).hasSize(35);
    }

    @Test
    @DisplayName("🔴 会社の名義で売った伝票も、来店者（証明書・受付で確かめた氏名）で探せる。関係の無い来店者・会社の伝票は混ざらない")
    void theVisitorsNameFindsTheSlipsSoldUnderACompanyName() {
        long company = customer("株式会社ＴＥＳＴ");
        long file = customer("見本 九郎");
        LocalDate birth = LocalDate.of(1983, 4, 5);
        long own = slip(10080, D1.plusDays(16).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(own, "見本 九郎", "09077778888", birth, "777777777777", file, "INDIVIDUAL");
        long byId = slip(10081, D1.plusDays(17).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(byId, "株式会社ＴＥＳＴ", null, birth, "777777777777", company, "CORPORATE");
        idName(byId, "見本　九郎");
        long byCounter = slip(10082, D1.plusDays(18).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(byCounter, "株式会社ＴＥＳＴ", null, null, null, company, "CORPORATE");
        counterName(byCounter, "{\"declared\":{\"contact\":{\"name\":\"見本 九郎\"}}}");
        long otherVisitor = slip(10083, D1.plusDays(18).atTime(10, 0), "PURCHASE", "PRINTED", false);
        person(otherVisitor, "株式会社ＴＥＳＴ", null, LocalDate.of(1990, 1, 1), "555555555555", company, "CORPORATE");
        idName(otherVisitor, "見本 十子");
        long noVisitor = slip(10084, D1.plusDays(18).atTime(11, 0), "PURCHASE", "PRINTED", false);
        person(noVisitor, "株式会社ＴＥＳＴ", null, null, null, company, "CORPORATE");

        Result r = search.search(criteria().name("九郎 見本").build());
        assertThat(r.rows()).extracting(Row::slipNo).containsExactly(10080, 10081, 10082);
        assertThat(r.eligible()).isEqualTo(3);
        assertThat(r.rows()).extracting(Row::visitor).as("名義と同じ名前なら重ねて出さない")
                .containsExactly(null, "見本　九郎", "見本 九郎");
        assertThat(r.people()).singleElement().satisfies(p -> {
            assertThat(p.name().replaceAll("[ 　]", "")).isEqualTo("見本九郎");
            assertThat(p.corporate()).as("人の札であって会社の札ではない").isFalse();
            assertThat(p.slipIds()).containsExactlyInAnyOrder(own, byId, byCounter);
        });

        Result corp = search.search(criteria().name("TEST").build());
        assertThat(corp.rows()).extracting(Row::slipNo).containsExactly(10081, 10082, 10083, 10084);
        assertThat(corp.people()).allSatisfy(p -> {
            assertThat(p.name()).isEqualTo("株式会社ＴＥＳＴ");
            assertThat(p.corporate()).isTrue();
        });
        assertThat(corp.people()).filteredOn(p -> p.slipIds().contains(noVisitor)).singleElement()
                .satisfies(p -> assertThat(p.slipIds()).containsExactly(noVisitor));
    }

    @Test
    @DisplayName("🔴 個人の名義と証件の名前が別人の伝票が橋になって、別の 2 人が 1 枚の札にまとまらない")
    void aMismatchedDocumentDoesNotJoinTwoPeople() {
        LocalDate birth = LocalDate.of(1986, 7, 8);
        long yamada = customer("甲山 一"), kawada = customer("乙川 二");
        long one = slip(10093, D1.plusDays(21).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(one, "甲山 一", null, birth, null, yamada, "INDIVIDUAL");
        idName(one, "甲山 一");
        long mismatched = slip(10094, D1.plusDays(21).atTime(10, 0), "PURCHASE", "PRINTED", false);
        person(mismatched, "乙川 二", null, birth, null, kawada, "INDIVIDUAL");
        idName(mismatched, "甲山 一");
        long other = slip(10095, D1.plusDays(21).atTime(11, 0), "PURCHASE", "PRINTED", false);
        person(other, "乙川 二", null, null, null, kawada, "INDIVIDUAL");

        Result r = search.search(criteria().name("甲山").build());
        assertThat(r.rows()).extracting(Row::slipNo).as("証件の名前では当たる").containsExactly(10093, 10094);
        assertThat(r.rows()).extracting(Row::visitor).containsExactly(null, "甲山 一");
        assertThat(r.people()).hasSize(2);
        assertThat(r.people()).filteredOn(p -> "甲山 一".equals(p.name())).singleElement()
                .satisfies(p -> assertThat(p.slipIds()).containsExactly(one));
        assertThat(r.people()).filteredOn(p -> "乙川 二".equals(p.name())).as("乙川さんの伝票が入る札に甲山と書かない")
                .singleElement().satisfies(p -> assertThat(p.slipIds()).containsExactlyInAnyOrder(mismatched, other));
    }

    @Test
    @DisplayName("🔴 受付の控えが途中で切れている・\\u0000 を含む伝票が混ざっても検索全体を落とさない")
    void anUnreadableCounterRecordDoesNotBreakTheSearch() {
        String[] records = {"{\"declared\":{\"name\":\"見本沢 一\"", "{\"declared\":{\"name\":\"見本沢\\u0000 二\"}}",
                "{\"declared\":{\"name\":\"見本沢 三\"}}"};
        for (int i = 0; i < records.length; i++) {
            long id = slip(10096 + i, D1.plusDays(22).atTime(9 + i, 0), "PURCHASE", "PRINTED", false);
            person(id, "見本沢", null, null, null, customer("見本沢"), "INDIVIDUAL");
            counterName(id, records[i]);
        }
        assertThat(search.search(criteria().name("見本沢").build()).rows()).extracting(Row::visitor)
                .containsExactly(null, null, "見本沢 三");
    }

    @Test
    @DisplayName("🔴 台帳の名前が空・「株式会社」だけの伝票が混ざっても探せる（1 枚のために検索全体を落とさない）")
    void aRowWithoutALedgerNameDoesNotBreakTheSearch() {
        long company = customer("株式会社");
        long blank = slip(10090, D1.plusDays(19).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(blank, "架空", null, LocalDate.of(1983, 4, 5), "777777777777", null, "INDIVIDUAL");
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_name = NULL WHERE slip_id = ?", blank);
        idName(blank, "見本 九郎");
        long wordOnly = slip(10091, D1.plusDays(19).atTime(10, 0), "PURCHASE", "PRINTED", false);
        person(wordOnly, "株式会社", null, null, null, company, "CORPORATE");
        long nameless = slip(10092, D1.plusDays(19).atTime(11, 0), "PURCHASE", "PRINTED", false);
        person(nameless, "架空", null, null, null, null, "INDIVIDUAL");
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_name = NULL WHERE slip_id = ?", nameless);

        Result byName = search.search(criteria().name("見本九郎").build());
        assertThat(byName.rows()).extracting(Row::slipNo).containsExactly(10090);
        assertThat(byName.rows().get(0).visitor()).isEqualTo("見本 九郎");
        assertThat(search.search(criteria().noRange(10090, 10092).build()).rows())
                .extracting(Row::slipNo).containsExactly(10090, 10091, 10092);
    }

    @Test
    @DisplayName("🔴 生年月日・証明書の番号で探した札は、会社の名義の伝票でも来店者の名前で出す")
    void birthAndDocumentSearchesNameTheVisitor() {
        long company = customer("株式会社ＴＥＳＴ");
        LocalDate birth = LocalDate.of(1984, 5, 6);
        long id = slip(10085, D1.plusDays(19).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(id, "株式会社ＴＥＳＴ", null, birth, "444444444444", company, "CORPORATE");
        idName(id, "見本 十郎");
        for (Criteria c : List.of(criteria().birth(birth).build(), criteria().docNo("444444444444").build())) {
            assertThat(search.search(c).people()).singleElement().satisfies(p -> {
                assertThat(p.name()).isEqualTo("見本 十郎");
                assertThat(p.corporate()).isFalse();
            });
        }
    }

    @Test
    @DisplayName("台帳の名前が苗字だけ・書き違いでも、証明書の氏名・受付で確かめた氏名で探せる。受付の控えが壊れていても検索は止まらない")
    void aPersonIsFoundByTheNameOnTheDocument() {
        long id = slip(10086, D1.plusDays(20).atTime(9, 0), "PURCHASE", "PRINTED", false);
        person(id, "見本川", null, LocalDate.of(1985, 6, 7), "333333333333", customer("見本川"), "INDIVIDUAL");
        idName(id, "見本川 十一郎");
        long declared = slip(10087, D1.plusDays(20).atTime(10, 0), "PURCHASE", "PRINTED", false);
        person(declared, "見本川", null, null, null, customer("見本川"), "INDIVIDUAL");
        counterName(declared, "{\"declared\":{\"name\":\"見本川 十一郎\"}}");
        long broken = slip(10088, D1.plusDays(20).atTime(11, 0), "PURCHASE", "PRINTED", false);
        person(broken, "見本川", null, null, null, customer("見本川"), "INDIVIDUAL");
        counterName(broken, "壊れた控え");

        Result r = search.search(criteria().name("十一郎").build());
        assertThat(r.rows()).extracting(Row::slipNo).containsExactly(10086, 10087);
        assertThat(r.rows()).extracting(Row::visitor).containsOnly("見本川 十一郎");
        assertThat(search.search(criteria().name("見本川").build()).rows()).hasSize(3);
    }

    // ───────── 合計 ─────────

    @Test
    @DisplayName("🔴 合計: 出せる伝票だけ・kg と本は混ぜない・品目別も月別も全体の合計と必ず合う")
    void totalsCountOnlyPrintableSlipsAndNeverMixUnits() {
        item(t1, "架空銅", null, 12.5, 600);
        item(t1, "架空鉄", "kg", 100, 400);
        item(t2, "架空銅", "kg", 7.5, 700);
        item(t2, "古タイヤ", null, 4, 300);
        item(tVoid, "架空銅", "kg", 999, 1000);
        item(tTest, "架空銅", "kg", 999, 1000);
        item(tSale, "架空銅", "kg", 999, 1000);
        item(tUnprinted, "架空銅", "kg", 999, 1000);
        item(jiro, "架空銅", "kg", 999, 1000);
        jdbc.update("UPDATE slip_legal_ledger SET transacted_on = DATE '2026-11-05', transacted_at = TIMESTAMP '2026-11-05 09:00' WHERE slip_id = ?", t2);

        // 頼む側が出せない伝票を混ぜても、同じ id を 2 回入れても増えない
        Totals t = totals(t1, t1, t2, tVoid, tTest, tSale, tUnprinted);

        assertThat(t.count()).isEqualTo(2);
        assertThat(t.amount()).isEqualTo(2000);
        assertThat(qty(t.qty())).isEqualTo("120kg 4本");
        assertThat(t.from()).isEqualTo(D1);
        assertThat(t.to()).isEqualTo(LocalDate.of(2026, 11, 5));
        assertThat(t.products()).extracting(g -> g.label() + "/" + g.slips() + "/" + qty(g.qty()) + "/" + g.amount())
                .containsExactly("架空銅/2/20kg/1300", "架空鉄/1/100kg/400", "古タイヤ/1/4本/300");
        assertThat(t.months()).extracting(g -> g.label() + "/" + g.slips() + "/" + qty(g.qty()) + "/" + g.amount())
                .containsExactly("2026-11/1/7.5kg 4本/1000", "2026-10/1/112.5kg/1000");
        assertThat(t.restSlips()).isZero();
        assertThat(t.slips()).extracting(x -> x.slipNo() + "/" + qty(x.qty()) + "/" + x.amount())
                .containsExactly("10002/112.5kg/1000", "10001/7.5kg 4本/1000");
    }

    @Test
    @DisplayName("🔴 合計: 明細の無い伝票・明細の金額が合わない伝票は、落とさずに件数と差額を返す")
    void totalsSayWhatTheItemsCannotExplain() {
        item(t1, "架空銅", "kg", 10, 900);

        Totals t = totals(t1, tNoDoc);

        assertThat(t.count()).isEqualTo(2);
        assertThat(t.amount()).isEqualTo(2000);
        assertThat(t.restSlips()).isEqualTo(2);
        assertThat(t.restAmount()).isEqualTo(1100);
        assertThat(t.products().stream().mapToLong(HonninTotalsService.Group::amount).sum() + t.restAmount()).isEqualTo(t.amount());
    }

    @Test
    @DisplayName("🔴 合計: 2026-09-26 より前の伝票の id を直接渡しても数えない（画面と Excel の両方）。当日からは数える")
    void totalsNeverCountSlipsBeforeTheStartDate() throws Exception {
        LocalDate start = LocalDate.of(2026, 9, 26);
        long old = slip(9001, start.minusDays(1).atTime(23, 59), "PURCHASE", "PRINTED", false);
        long first = slip(9002, start.atStartOfDay(), "PURCHASE", "PRINTED", false);
        item(old, "架空銅", "kg", 999, 5000);
        item(first, "架空銅", "kg", 10, 800);

        Totals t = totals(old, first);

        assertThat(t.count()).isEqualTo(1);
        assertThat(t.slips()).extracting(HonninTotalsService.Slip::slipNo).containsExactly(9002);
        assertThat(qty(t.qty())).isEqualTo("10kg");
        assertThat(t.from()).isEqualTo(start);
        assertThat(t.products()).extracting(g -> g.label() + "/" + g.slips() + "/" + g.amount()).containsExactly("架空銅/1/800");
        try (Workbook wb = new XSSFWorkbook(new ByteArrayInputStream(HonninTotalsXlsx.of(t, "架空 太郎", start.atTime(8, 0))))) {
            assertThat(lines(wb.getSheet("合計"))).contains("取引の回数|1").anyMatch(l -> l.contains("2026年9月26日以降の取引だけです"));
            assertThat(lines(wb.getSheet("伝票一覧"))).hasSize(2).noneMatch(l -> l.startsWith("9001|"));
        }
    }

    @Test
    @DisplayName("合計: 何も選んでいない・多すぎるときは断る")
    void totalsRejectNothingAndTooMany() {
        assertThatThrownBy(() -> new HonninTotalsService(jdbc).of(List.of())).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new HonninTotalsService(jdbc).of(LongStream.rangeClosed(1, 5001).boxed().toList()))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("5000");
    }

    @Test
    @DisplayName("🔴 合計の Excel: 画面と同じ数字・単位ごとに列を分ける・名前はファイル名に使える形にする")
    void totalsWorkbookShowsTheSameNumbers() throws Exception {
        item(t1, "架空銅", "kg", 12.5, 1000);
        item(t2, "古タイヤ", null, 4, 900);

        Totals t = totals(t1, t2);
        byte[] bytes = HonninTotalsXlsx.of(t, "架空 太郎", D1.atTime(8, 0));

        assertThat(HonninTotalsXlsx.fileName(t, " 架空/太郎:\n ")).isEqualTo("取引の合計_架空太郎_2件.xlsx");
        assertThat(HonninTotalsXlsx.fileName(t, null)).isEqualTo("取引の合計_全部の伝票_2件.xlsx");
        try (Workbook wb = new XSSFWorkbook(new ByteArrayInputStream(bytes))) {
            assertThat(LongStream.range(0, wb.getNumberOfSheets()).mapToObj(i -> wb.getSheetName((int) i)))
                    .containsExactly("合計", "品目別", "月別", "伝票一覧");
            assertThat(lines(wb.getSheet("合計"))).contains("お名前|架空 太郎", "期間|2026/10/01 〜 2026/10/02", "取引の回数|2",
                    "重量（kg）|12.5", "数量（本）|4.0", "お支払いした金額（円・税込）|2,000");
            assertThat(lines(wb.getSheet("品目別"))).containsExactly("品目|取引の回数|重量（kg）|数量（本）|金額（円）",
                    "架空銅|1|12.5||1,000", "古タイヤ|1||4.0|900", "品目の明細に無い分|1|||100", "合計|2|12.5|4.0|2,000");
            assertThat(lines(wb.getSheet("月別"))).containsExactly("月|取引の回数|重量（kg）|数量（本）|金額（円）",
                    "2026-10|2|12.5|4.0|2,000", "合計|2|12.5|4.0|2,000");
            assertThat(lines(wb.getSheet("伝票一覧"))).hasSize(3).element(1).asString().startsWith("10002|2026/10/01 09:00|架空 太郎|");
        }
    }

    private static Totals totals(long... ids) {
        return new HonninTotalsService(jdbc).of(LongStream.of(ids).boxed().toList());
    }

    private static String qty(List<HonninTotalsService.UnitQty> qtys) {
        return String.join(" ", qtys.stream().map(q -> q.qty().stripTrailingZeros().toPlainString() + q.unit()).toList());
    }

    private static void item(long slipId, String product, String unit, double qty, long amount) {
        jdbc.update("INSERT INTO slip_items (slip_id, product_name, unit, gross_weight, net_weight, amount) VALUES (?, ?, ?, 0, ?, ?)",
                slipId, product, unit, qty, amount);
    }

    private static List<String> lines(Sheet sheet) {
        DataFormatter f = new DataFormatter();
        List<String> out = new ArrayList<>();
        sheet.forEach(r -> out.add(String.join("|", LongStream.range(0, r.getLastCellNum())
                .mapToObj(i -> f.formatCellValue(r.getCell((int) i, MissingCellPolicy.CREATE_NULL_AS_BLANK))).toList())));
        return out;
    }

    private static CriteriaBuilder criteria() {
        return new CriteriaBuilder();
    }

    /** テストで条件を組むだけの道具 */
    private static final class CriteriaBuilder {
        private Integer noFrom, noTo;
        private String name, phone, docNo;
        private LocalDate birth;
        private Printed printed;
        private Long customerId;
        private String plateNo, plateRegion, plateClass, plateKana;

        CriteriaBuilder plateNo(String v) { plateNo = v; return this; }
        CriteriaBuilder plate(String region, String cls, String kana, String no) {
            plateRegion = region; plateClass = cls; plateKana = kana; plateNo = no; return this;
        }
        CriteriaBuilder noRange(int from, int to) { noFrom = from; noTo = to; return this; }
        CriteriaBuilder name(String v) { name = v; return this; }
        CriteriaBuilder phone(String v) { phone = v; return this; }
        CriteriaBuilder docNo(String v) { docNo = v; return this; }
        CriteriaBuilder birth(LocalDate v) { birth = v; return this; }
        CriteriaBuilder printed(Printed v) { printed = v; return this; }
        CriteriaBuilder customerId(long v) { customerId = v; return this; }

        Criteria build() {
            return new Criteria(null, null, noFrom, noTo, name, phone, birth, docNo, null, null, printed, null,
                    customerId, null, plateNo, plateRegion, plateClass, plateKana);
        }
    }

    private DayFile track(DayFile f) {
        made.add(f.file());
        return f;
    }

    private static CurrentActor admin() {
        return new CurrentActor(1L, "admin01", "架空 管理者", "ADMIN", Set.of());
    }

    private long customer(String name) {
        return jdbc.queryForObject("INSERT INTO customers (plate_no, name, created_at, updated_at) "
                + "VALUES ('8888', ?, now(), now()) RETURNING id", Long.class, name);
    }

    private long slip(int slipNo, LocalDateTime at, String type, String status, boolean test) {
        long id = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_name, plate_no, operator_name, "
                        + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, is_test, created_at) "
                        + "VALUES (?, ?, '架空 太郎', '8888', '架空 操作員', 10, 1000, 91, ?, ?, 'CASH', ?, ?) RETURNING id",
                Long.class, slipNo, at, type, status, test, at);
        ledger.upsertFor(id, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        return id;
    }

    /** 台帳の写しの相手方を決め打ちにする（探すのは台帳の値なので、ここを動かせば足りる） */
    private void person(long slipId, String name, String phone, LocalDate birth, String docNo, Long customerId, String kind) {
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_name = ?, counterparty_phone = ?, frozen_birth_date = ?,"
                        + " frozen_id_doc_no = ?, id_doc_type = ?, customer_id = ?, counterparty_kind = ? WHERE slip_id = ?",
                name, phone, birth, docNo, docNo == null ? null : "運転免許証", customerId, kind, slipId);
    }

    /** その伝票の台帳に、氏名を読めた証明書（表）を結ぶ */
    private void idName(long slipId, String name) {
        Long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no, side, doc_type, mime, byte_size,"
                        + " sha256, image_bytes, source, ocr_status, id_name, created_at) VALUES ('8888', 'FRONT', '運転免許証',"
                        + " 'image/png', 1, ?, ?, 'COUNTER', 'DONE', ?, now()) RETURNING id",
                Long.class, "sha-" + java.util.UUID.randomUUID(), new byte[]{1}, name);
        jdbc.update("UPDATE slip_legal_ledger SET id_front_intake_id = ? WHERE slip_id = ?", intake, slipId);
    }

    /** その伝票に、送信済みの受付を結ぶ */
    private void counterName(long slipId, String submittedJson) {
        java.util.UUID device = java.util.UUID.randomUUID(), session = java.util.UUID.randomUUID();
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, issued_at, issued_by)"
                        + " VALUES (?, '架空 iPad', ?, ?, ?, ?, '架空')", device, "0".repeat(32), "0".repeat(64),
                device.toString().replace("-", "") + "0".repeat(32), now);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, slip_id, step, status,"
                        + " submitted_json, submitted_at, signed_at, collected_at, created_at, updated_at, expires_at)"
                        + " VALUES (?, ?, 1, '架空 操作員', ?, 'DONE', 'COMPLETED', ?, ?, ?, ?, ?, ?, ?)",
                session, device, slipId, submittedJson, now, now, now, now, now, now.plusHours(1));
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) VALUES (?, ?, 1, ?)",
                session, slipId, now);
    }

    private static List<String> pageTexts(byte[] bytes) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            List<String> out = new ArrayList<>();
            for (int i = 1; i <= doc.getNumberOfPages(); i++) {
                out.add(Normalizer.normalize(PdfTextExtractor.getTextFromPage(doc.getPage(i)), Normalizer.Form.NFKC));
            }
            return out;
        }
    }
}
