package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.dto.SlipSearchCriteria;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.SlipSearchConditions;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.LocalDateTime;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 取引履歴の検索条件（{@link SlipSearchConditions}）を<b>本物の PostgreSQL</b>で実行して、
 * 返る伝票 id の集合が期待と一致することを確かめる。文字列比較の単体テストでは、
 * 「EXISTS の相関名が間違っていて常に偽」のような欠陥が見えないため。
 * 各テストは同じ固定データに 1 つだけ条件を足し、<b>含まれるべき id と除かれるべき id の両方</b>を断言する。
 */
@Testcontainers(disabledWithoutDocker = true)
class SlipSearchConditionsIntegrationTest {

    private static final LocalDateTime AT = LocalDateTime.of(2026, 10, 1, 10, 0);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("slip_search_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private int slipNumber;
    private int lineNumber;

    // 固定データの id
    private long purchasePrinted;   // 仕入・印刷済み・入力者 佐藤・¥10,000・品名「銅線」・写真あり・受付あり・署名あり・台帳(電話あり 住所なし・銅・提示なし)
    private long purchaseSaved;     // 仕入・下書き・入力者 山田・¥500・品名「鉄」
    private long purchaseVoid;      // 仕入・作廃・入力者 佐藤・¥3,000
    private long saleConfirmed;     // 販売・印刷済み・計上済み・¥50,000・品名「銅線」(%を含まない)
    private long saleUnconfirmed;   // 販売・印刷済み・未計上
    private long testSlip;          // 仕入・印刷済み・テスト
    private long noDetail;          // 仕入・印刷済み・正味 5kg なのに明細なし
    private long nullStatus;        // 仕入・status NULL（旧データ）・入力者 NULL
    private long percentItem;       // 仕入・印刷済み・品名「100%銅」
    private long ledgerNoRow;       // 仕入・印刷済み・台帳の行なし
    private long saleWithLedger;    // 販売・台帳(電話あり 住所あり)

    @BeforeAll
    static void migrate() {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("slip-search", new JdbcTransactionFactory(), source));
        configuration.addMapper(SlipMapper.class);
        configuration.addMapper(CustomerMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void fixture() throws Exception {
        session = factory.openSession(false);
        execute("DELETE FROM slips");
        slipNumber = 960_000;
        lineNumber = 0;

        purchasePrinted = slip("PURCHASE", "PRINTED", "佐藤", 10_000, false, "10.0", null);
        item(purchasePrinted, "銅線");
        execute("INSERT INTO slip_photos(slip_id,position,mime,byte_size,sha256,image_bytes,thumb_mime,thumb_byte_size,thumb_bytes,created_at)"
                + " VALUES (?,1,'image/jpeg',1,repeat('a',64),'\\x00','image/jpeg',1,'\\x00',now())", purchasePrinted);
        counterSession(purchasePrinted, true);
        ledger(purchasePrinted, "090-1111-2222", null, true, "NOT_COMPLETED");

        purchaseSaved = slip("PURCHASE", "SAVED", "山田", 500, false, "1.0", null);
        item(purchaseSaved, "鉄");
        purchaseVoid = slip("PURCHASE", "VOID", "佐藤", 3_000, false, "2.0", null);
        item(purchaseVoid, "鉄");
        saleConfirmed = slip("SALE", "PRINTED", "佐藤", 50_000, false, "100.0", AT);
        item(saleConfirmed, "銅線");
        saleUnconfirmed = slip("SALE", "PRINTED", "山田", 20_000, false, "40.0", null);
        item(saleUnconfirmed, "鉄");
        testSlip = slip("PURCHASE", "PRINTED", "佐藤", 7_000, true, "7.0", null);
        item(testSlip, "鉄");
        noDetail = slip("PURCHASE", "PRINTED", "山田", 4_000, false, "5.0", null);
        nullStatus = slip("PURCHASE", null, null, 100, false, "1.0", null);
        item(nullStatus, "鉄");
        percentItem = slip("PURCHASE", "PRINTED", "佐藤", 6_000, false, "6.0", null);
        item(percentItem, "100%銅");
        ledgerNoRow = slip("PURCHASE", "PRINTED", "山田", 8_000, false, "8.0", null);
        item(ledgerNoRow, "鉄");
        saleWithLedger = slip("SALE", "PRINTED", "佐藤", 9_000, false, "9.0", AT);
        item(saleWithLedger, "鉄");
        ledger(saleWithLedger, "090-9999-0000", "東京都", false, null);
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    @Test
    void noNewParameterReturnsEverythingTheOldWayDid() throws Exception {
        assertThat(ids(c -> { })).contains(purchasePrinted, purchaseSaved, purchaseVoid, saleConfirmed,
                saleUnconfirmed, testSlip, noDetail, nullStatus, percentItem, ledgerNoRow, saleWithLedger).hasSize(11);
    }

    @Test
    void operatorIsAnExactMatchWhileOperatorNameStaysPartial() throws Exception {
        assertThat(ids(c -> c.setOperator("佐藤"))).containsExactlyInAnyOrder(
                purchasePrinted, purchaseVoid, saleConfirmed, testSlip, percentItem, saleWithLedger);
        assertThat(ids(c -> c.setOperator("佐"))).as("完全一致なので部分は当たらない").isEmpty();
        assertThat(ids(c -> c.setOperatorName("佐"))).as("従来の部分一致は残す").contains(purchasePrinted);
    }

    @Test
    void amountRangeIsInclusiveOnTotalAmount() throws Exception {
        assertThat(ids(c -> { c.setAmountMin(9_000L); c.setAmountMax(10_000L); }))
                .containsExactlyInAnyOrder(purchasePrinted, saleWithLedger);
        assertThat(ids(c -> c.setAmountMin(50_000L))).containsExactly(saleConfirmed);
        assertThat(ids(c -> c.setAmountMax(100L))).containsExactly(nullStatus);
    }

    @Test
    void itemNameMatchesPartiallyAndTreatsPercentAsALiteral() throws Exception {
        assertThat(ids(c -> c.setItemName("銅"))).containsExactlyInAnyOrder(
                purchasePrinted, saleConfirmed, percentItem);
        assertThat(ids(c -> c.setItemName("%"))).as("% はワイルドカードでなく文字そのもの").containsExactly(percentItem);
        assertThat(ids(c -> c.setItemName("_"))).as("_ も文字そのもの").isEmpty();
    }

    @Test
    void photoReceptionAndSignatureFilterBothWays() throws Exception {
        assertThat(ids(c -> c.setHasPhoto(true))).containsExactly(purchasePrinted);
        assertThat(ids(c -> c.setHasPhoto(false))).doesNotContain(purchasePrinted).hasSize(10);
        assertThat(ids(c -> c.setHasReception(true))).containsExactly(purchasePrinted);
        assertThat(ids(c -> c.setHasReception(false))).doesNotContain(purchasePrinted).hasSize(10);
        assertThat(ids(c -> c.setHasSignature(true))).containsExactly(purchasePrinted);
        assertThat(ids(c -> c.setHasSignature(false))).doesNotContain(purchasePrinted).hasSize(10);
    }

    @Test
    void ledgerPhoneAndAddressLookAtPurchasesOnlyAndMissingLedgerRowIsNotNone() throws Exception {
        assertThat(ids(c -> c.setHasLedgerPhone(true))).as("販売の台帳は数えない").containsExactly(purchasePrinted);
        assertThat(ids(c -> c.setHasLedgerAddress(true))).isEmpty();
        // 台帳に行はあるが電話が空の仕入だけが「なし」。行が無い仕入は「なし」ではない
        long blank = slip("PURCHASE", "PRINTED", "佐藤", 1_234, false, "1.0", null);
        item(blank, "鉄");
        ledger(blank, null, null, false, null);
        assertThat(ids(c -> c.setHasLedgerPhone(false))).containsExactly(blank);
        assertThat(ids(c -> c.setHasLedgerAddress(false))).containsExactlyInAnyOrder(purchasePrinted, blank);
    }

    @Test
    void copperUnpresentedMeansCopperPurchaseWithoutAPresentationRecord() throws Exception {
        assertThat(ids(c -> c.setCopperUnpresented(true))).containsExactly(purchasePrinted);
        long presented = slip("PURCHASE", "PRINTED", "佐藤", 2_222, false, "2.0", null);
        item(presented, "銅線");
        ledger(presented, null, null, true, "PRESENTED");
        long excelNoJudgement = slip("PURCHASE", "PRINTED", "佐藤", 3_333, false, "3.0", null);
        item(excelNoJudgement, "銅線");
        ledger(excelNoJudgement, null, null, true, null);
        assertThat(ids(c -> c.setCopperUnpresented(true)))
                .as("提示済みは除き、判定が空（Excel 由来など）は含む")
                .containsExactlyInAnyOrder(purchasePrinted, excelNoJudgement);
    }

    @Test
    void countedKeepsOnlyPrintedPurchasesAndConfirmedSalesAndDropsDraftsAndVoids() throws Exception {
        assertThat(ids(c -> c.setCounted(true))).containsExactlyInAnyOrder(
                purchasePrinted, saleConfirmed, testSlip, noDetail, percentItem, ledgerNoRow, saleWithLedger);
        assertThat(ids(c -> c.setCounted(true))).doesNotContain(purchaseSaved, purchaseVoid, saleUnconfirmed, nullStatus);
    }

    @Test
    void missingDetailFindsNetWeightWithoutAnyLine() throws Exception {
        assertThat(ids(c -> c.setMissingDetail(true))).containsExactly(noDetail);
    }

    @Test
    void excludeTestOnlyActsWhenAskedAndTheDefaultIsLeftToTheCaller() throws Exception {
        assertThat(ids(c -> { })).contains(testSlip);
        assertThat(ids(c -> c.setExcludeTest(false))).contains(testSlip);
        assertThat(ids(c -> c.setExcludeTest(true))).doesNotContain(testSlip).hasSize(10);
    }

    @Test
    void statusSavedAlsoCatchesLegacyRowsWithNullStatus() throws Exception {
        assertThat(ids(c -> c.setStatus("SAVED"))).containsExactlyInAnyOrder(purchaseSaved, nullStatus);
    }

    @Test
    void slipNumbersBeyondIntReturnNothingInsteadOfFailing() throws Exception {
        assertThat(ids(c -> c.setSlipNoFrom(10_000_000_000L))).isEmpty();
        assertThat(ids(c -> c.setSlipNoTo(-10_000_000_000L))).isEmpty();
        assertThat(ids(c -> c.setSlipNoTo(10_000_000_000L))).as("上限が int を超えるだけなら上限なしと同じ").hasSize(11);
    }

    @Test
    void idEvidenceFilterSelectsStatesAndRejectsUnknownNames() throws Exception {
        long excel = slip("PURCHASE", "PRINTED", "佐藤", 1_111, false, "1.0", null);
        item(excel, "鉄");
        ledger(excel, null, null, false, null);
        execute("INSERT INTO vba_sync_logs(slip_no,status,source) SELECT slip_no,'CREATED','excel-vba' FROM slips WHERE id=?", excel);
        long corp = slip("PURCHASE", "PRINTED", "佐藤", 2_222, false, "1.0", null);
        item(corp, "鉄");
        ledger(corp, null, null, false, null);
        execute("UPDATE slip_legal_ledger SET antique_check_method='PC_VISIT_VERIFIED' WHERE slip_id=?", corp);

        // ledger があり他の印が無い purchasePrinted は NONE、台帳の行が無い仕入は UNKNOWN、販売は SALE
        assertThat(ids(c -> c.setIdEvidence(List.of("EXCEL")))).containsExactly(excel);
        assertThat(ids(c -> c.setIdEvidence(List.of("CORP_QUICK")))).containsExactly(corp);
        assertThat(ids(c -> c.setIdEvidence(List.of("NONE")))).containsExactly(purchasePrinted);
        assertThat(ids(c -> c.setIdEvidence(List.of("SALE")))).containsExactlyInAnyOrder(saleConfirmed, saleUnconfirmed, saleWithLedger);
        assertThat(ids(c -> c.setIdEvidence(List.of("NONE", "EXCEL")))).containsExactlyInAnyOrder(purchasePrinted, excel);
        assertThat(ids(c -> c.setIdEvidence(List.of("UNKNOWN")))).as("台帳の行が無い仕入は「なし」ではなく不明")
                .contains(purchaseSaved, noDetail).doesNotContain(purchasePrinted, excel, corp, saleConfirmed);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> ids(c -> c.setIdEvidence(List.of("BOGUS"))))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void sourceSplitsExcelFromWeb() throws Exception {
        execute("INSERT INTO vba_sync_logs(slip_no,status,source) SELECT slip_no,'CREATED','excel-vba' FROM slips WHERE id=?", noDetail);
        execute("INSERT INTO vba_sync_logs(slip_no,status,source) SELECT slip_no,'FAILED','excel-vba' FROM slips WHERE id=?", purchasePrinted);
        assertThat(ids(c -> c.setSource("EXCEL"))).as("CREATED の記録がある伝票だけ").containsExactly(noDetail);
        assertThat(ids(c -> c.setSource("WEB"))).doesNotContain(noDetail).contains(purchasePrinted).hasSize(10);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> ids(c -> c.setSource("FAX")))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void firstVisitIsExactlyTheSetOfCustomerSequenceOne() throws Exception {
        long newbie = customer("初回の客");
        long regular = customer("常連の客");
        long archived = customer("退避後に来た常連");
        execute("UPDATE customers SET archived_transactions = 5 WHERE id = ?", archived);
        long testFirst = customer("テストが先の客");
        long firstOfNewbie = slipFor(newbie, "PRINTED", false);
        long firstOfRegular = slipFor(regular, "PRINTED", false);
        long secondOfRegular = slipFor(regular, "PRINTED", false);
        long onlyOfArchived = slipFor(archived, "PRINTED", false);
        long testBefore = slipFor(testFirst, "PRINTED", true);   // テストの伝票は数えない
        long realAfterTest = slipFor(testFirst, "PRINTED", false);
        long voidThenReal = customer("作廃が先の客");
        slipFor(voidThenReal, "VOID", false);
        long realAfterVoid = slipFor(voidThenReal, "PRINTED", false);
        // 2026-10-20 総司令: Web で 1 枚目でも、その日より前から主档がある客・退避の初回日時がある客は初回ではない（NewCustomerSql）
        long september = customer("九月建档・十月初来店");
        execute("UPDATE customers SET created_at = ? WHERE id = ?", LocalDateTime.of(2026, 9, 15, 10, 0), september);
        long onlyOfSeptember = slipFor(september, "PRINTED", false);
        long archivedFirstOnly = customer("退避の初回日時だけある客");
        execute("UPDATE customers SET archived_first_transaction_at = ? WHERE id = ?", LocalDateTime.of(2024, 5, 1, 9, 0), archivedFirstOnly);
        long onlyOfArchivedFirst = slipFor(archivedFirstOnly, "PRINTED", false);

        Set<Long> first = ids(c -> c.setFirstVisit(true));
        assertThat(first).containsExactlyInAnyOrder(firstOfNewbie, firstOfRegular, realAfterTest, realAfterVoid);
        assertThat(first).doesNotContain(secondOfRegular, onlyOfArchived, testBefore, onlyOfSeptember, onlyOfArchivedFirst);

        // 画面の「初回」の目印（first_visit）と同じ集合であること。「N回目」の seq は 1 のまま
        Set<Long> viaSequences = new LinkedHashSet<>();
        Map<Long, Integer> seqById = new java.util.HashMap<>();
        var customers = List.of(newbie, regular, archived, testFirst, voidThenReal, september, archivedFirstOnly);
        for (var row : session.getMapper(SlipMapper.class).findCustomerSequences(customers)) {
            long id = ((Number) row.get("id")).longValue();
            seqById.put(id, ((Number) row.get("seq")).intValue());
            if (Boolean.TRUE.equals(row.get("first_visit"))) viaSequences.add(id);
        }
        assertThat(first).as("絞り込みの結果＝一覧の「初回」と出る伝票の集合").isEqualTo(viaSequences);
        assertThat(seqById).as("回数の数字は動かさない").containsEntry(onlyOfSeptember, 1).containsEntry(onlyOfArchivedFirst, 1);
        assertThat(first).as("数字をずらさない: 作廃・テストは序号に入らない").isNotEmpty();
    }

    @Test
    void phoneFindsByLedgerPhoneOrByCustomerOrContactPhoneIgnoringHyphensAndFullWidth() throws Exception {
        // purchasePrinted の台帳電話は 090-1111-2222
        long viaCustomer = customer("電話で届く客");
        execute("UPDATE customers SET phone = '０８０-3333-4444' WHERE id = ?", viaCustomer);
        long customerSlip = slipFor(viaCustomer, "PRINTED", false);
        long viaContact = customer("担当者電話の客");
        execute("INSERT INTO customer_contacts(customer_id,name,phone,created_at,updated_at) VALUES (?,?,?,now(),now())", viaContact, "担当 太郎", "0120555666");
        long contactSlip = slipFor(viaContact, "PRINTED", false);

        assertThat(ids(c -> c.setPhone("09011112222"))).containsExactly(purchasePrinted);
        assertThat(ids(c -> c.setPhone("090-1111-2222"))).containsExactly(purchasePrinted);
        assertThat(ids(c -> c.setPhone("０９０１１１１２２２２"))).as("全角で入れても当たる").containsExactly(purchasePrinted);
        assertThat(ids(c -> c.setPhone("080-3333-4444"))).as("顧客の電話（全角で保存）").containsExactly(customerSlip);
        assertThat(ids(c -> c.setPhone("0120-555-666"))).as("担当者の電話").containsExactly(contactSlip);
        assertThat(ids(c -> c.setPhone("0900000000"))).isEmpty();
        // 他条件と AND
        assertThat(ids(c -> { c.setPhone("09011112222"); c.setSlipType("SALE"); })).isEmpty();
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> ids(c -> c.setPhone("12345")))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("10〜11");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> ids(c -> c.setPhone("090111122223333")))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(ids(c -> c.setPhone("  "))).as("空白だけは条件なし").hasSize(11 + 2);
    }

    @Test
    void ledgerPhoneHitsAreTheOnesWithoutTheViaCustomerMark() throws Exception {
        long viaCustomer = customer("印の検証客");
        execute("UPDATE customers SET phone = '09099998888' WHERE id = ?", viaCustomer);
        long slipViaCustomer = slipFor(viaCustomer, "PRINTED", false);
        // 台帳に同じ電話を持つ伝票と、顧客の電話でだけ届く伝票が混ざった一覧
        execute("UPDATE slip_legal_ledger SET counterparty_phone = '09099998888' WHERE slip_id = ?", purchasePrinted);
        Set<Long> hits = new LinkedHashSet<>(session.getMapper(SlipMapper.class)
                .findSlipIdsWithLedgerPhone(List.of(purchasePrinted, slipViaCustomer, saleWithLedger), "09099998888"));
        assertThat(hits).containsExactly(purchasePrinted);
        var dtos = new java.util.ArrayList<com.scrapmetalrecycling.dto.SlipDTO>();
        dtos.add(com.scrapmetalrecycling.dto.SlipDTO.builder().id(purchasePrinted).build());
        dtos.add(com.scrapmetalrecycling.dto.SlipDTO.builder().id(slipViaCustomer).build());
        SlipSearchConditions.markPhoneViaCustomer(dtos, hits);
        assertThat(dtos.get(0).getMatchedViaCustomer()).as("台帳の電話で当たった行には印を付けない").isNull();
        assertThat(dtos.get(1).getMatchedViaCustomer()).as("顧客の電話でだけ届いた行に印を付ける").isTrue();
    }

    @Test
    void customerCategoryFollowsTheBadgeOrderManualThenSnapshotThenInference() throws Exception {
        // 1) 人が設定した区分が最優先（名前は法人らしくなくても法人）
        long manualCorp = customer("山田商店");
        execute("UPDATE customers SET customer_kind = 'CORPORATE' WHERE id = ?", manualCorp);
        long manualCorpSlip = slipFor(manualCorp, "PRINTED", false);
        // 2) 人の設定が無ければ伝票に控えた区分
        long snapshotCustomer = customer("控えの客");
        long snapshotSlip = slipFor(snapshotCustomer, "PRINTED", false);
        execute("UPDATE slips SET customer_category = 'SOLE_PROPRIETOR' WHERE id = ?", snapshotSlip);
        // 3) どちらも無ければ名前・登録番号から推定（株式会社→法人、登録番号あり→個人事業主、他→個人）
        long inferCorp = customer("株式会社テスト鉄工");
        long inferCorpSlip = slipFor(inferCorp, "PRINTED", false);
        long inferSole = customer("佐々木 太郎");
        execute("UPDATE customers SET invoice_registration = 'T1234567890123' WHERE id = ?", inferSole);
        long inferSoleSlip = slipFor(inferSole, "PRINTED", false);
        long inferPerson = customer("鈴木 花子");
        long inferPersonSlip = slipFor(inferPerson, "PRINTED", false);

        assertThat(ids(c -> c.setCustomerCategory(List.of("CORPORATE"))))
                .as("人の設定の法人＋名前から法人と推定される客").containsExactlyInAnyOrder(manualCorpSlip, inferCorpSlip);
        assertThat(ids(c -> c.setCustomerCategory(List.of("SOLE_PROPRIETOR"))))
                .containsExactlyInAnyOrder(snapshotSlip, inferSoleSlip);
        assertThat(ids(c -> c.setCustomerCategory(List.of("INDIVIDUAL")))).contains(inferPersonSlip)
                .doesNotContain(manualCorpSlip, snapshotSlip, inferCorpSlip, inferSoleSlip);
        assertThat(ids(c -> c.setCustomerCategory(List.of("CORPORATE", "SOLE_PROPRIETOR"))))
                .containsExactlyInAnyOrder(manualCorpSlip, inferCorpSlip, snapshotSlip, inferSoleSlip);
        // 他の条件との AND（推定の対象も他の条件で絞られる）
        assertThat(ids(c -> { c.setCustomerCategory(List.of("CORPORATE")); c.setStatus("SAVED"); })).isEmpty();
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> ids(c -> c.setCustomerCategory(List.of("GOD"))))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void customerCategoryRefusesToInferForMoreThanTheCapInsteadOfSilentlyTruncating() throws Exception {
        execute("INSERT INTO customers(name) SELECT '推定上限' || g FROM generate_series(1, 5001) g");
        execute("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,slip_type,status,total_amount,is_test)"
                + " SELECT 990000 + c.id % 100000 + 1000000 * 0, ?, c.id, c.name, 'PURCHASE', 'PRINTED', 1, false"
                + " FROM customers c WHERE c.name LIKE '推定上限%'", AT);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> ids(c -> c.setCustomerCategory(List.of("INDIVIDUAL"))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("期間を短く");
        // 他の条件で十分に絞れていれば通る
        assertThat(ids(c -> { c.setCustomerCategory(List.of("INDIVIDUAL")); c.setAmountMin(100L); })).isEmpty();
    }

    @Test
    void candidatesTruncatedIsReportedWhenTheCustomerPrelookupHitsItsLimit() throws Exception {
        execute("INSERT INTO customers(name, phone) SELECT '打切検証' || g, '0901234' || lpad(g::text, 4, '0') FROM generate_series(1, 501) g");
        var mapper = session.getMapper(CustomerMapper.class);
        var slips = session.getMapper(SlipMapper.class);
        SlipSearchCriteria many = new SlipSearchCriteria();
        many.setDateFrom(AT.minusDays(1));
        many.setDateTo(AT.plusDays(1));
        many.setCustomerName("打切検証");
        assertThat(SlipSearchConditions.build(many, mapper, slips).candidatesTruncated())
                .as("500 件で打ち切った（実際は 501 人）ので知らせる").isTrue();
        SlipSearchCriteria few = new SlipSearchCriteria();
        few.setDateFrom(AT.minusDays(1));
        few.setDateTo(AT.plusDays(1));
        few.setCustomerName("打切検証1");     // 打切検証1, 10〜19, 100〜199 など 111 人
        assertThat(SlipSearchConditions.build(few, mapper, slips).candidatesTruncated()).isFalse();
        SlipSearchCriteria none = new SlipSearchCriteria();
        none.setDateFrom(AT.minusDays(1));
        none.setDateTo(AT.plusDays(1));
        assertThat(SlipSearchConditions.build(none, mapper, slips).candidatesTruncated()).isFalse();
    }

    @Test
    void customerNameSearchAlsoFindsByKanaWrittenInHiraganaAndByContactName() throws Exception {
        long byKana = customer("かな検索の客");
        execute("UPDATE customers SET name_kana = 'タナカショウテン' WHERE id = ?", byKana);
        long kanaSlip = slipFor(byKana, "PRINTED", false);
        execute("UPDATE slips SET customer_name = '旧い控え名' WHERE id = ?", kanaSlip);
        long corp = customer("連絡先検索の会社");
        execute("INSERT INTO customer_contacts(customer_id,name,created_at,updated_at) VALUES (?,?,now(),now())", corp, "担当 花子");
        long corpSlip = slipFor(corp, "PRINTED", false);
        execute("UPDATE slips SET customer_name = '別の控え名' WHERE id = ?", corpSlip);

        assertThat(ids(c -> c.setCustomerName("たなか"))).as("ひらがなで打ってもカタカナのふりがなに当たる").containsExactly(kanaSlip);
        assertThat(ids(c -> c.setCustomerName("タナカ"))).containsExactly(kanaSlip);
        assertThat(ids(c -> c.setCustomerName("花子"))).as("担当者の名前").containsExactly(corpSlip);
    }

    private long customer(String name) throws Exception {
        return insertId("INSERT INTO customers(name) VALUES (?) RETURNING id", name);
    }

    private long slipFor(long customerId, String status, boolean test) throws Exception {
        long id = slip("PURCHASE", status, "佐藤", 1_000, test, "1.0", null);
        execute("UPDATE slips SET customer_id = ? WHERE id = ?", customerId, id);
        return id;
    }

    // ------------------------------------------------------------------ helpers

    private Set<Long> ids(Consumer<SlipSearchCriteria> customise) {
        SlipSearchCriteria c = new SlipSearchCriteria();
        c.setDateFrom(AT.minusDays(1));
        c.setDateTo(AT.plusDays(1));
        customise.accept(c);
        SlipSearchConditions.BuiltSearch built = SlipSearchConditions.build(c, session.getMapper(CustomerMapper.class), session.getMapper(SlipMapper.class));
        Set<Long> out = new LinkedHashSet<>();
        for (Slip s : session.getMapper(SlipMapper.class).selectList(built.wrapper())) out.add(s.getId());
        return out;
    }

    private long slip(String type, String status, String operator, long total, boolean test, String net,
                      LocalDateTime confirmedAt) throws Exception {
        return insertId("INSERT INTO slips(slip_no,transaction_date,customer_name,slip_type,status,operator_name,"
                        + "total_amount,is_test,total_net_weight,sale_confirmed_at) VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING id",
                ++slipNumber, AT, "検索検証客", type, status, operator, total, test, new java.math.BigDecimal(net), confirmedAt);
    }

    private void item(long slip, String name) throws Exception {
        execute("INSERT INTO slip_items(slip_id,line_no,product_name,category,unit,gross_weight,net_weight,unit_price,amount)"
                + " VALUES (?,?,?,?,?,0,1,1,1)", slip, ++lineNumber, name, "分類", "kg");
    }

    private void counterSession(long slip, boolean signed) throws Exception {
        String sessionId = "00000000-0000-4000-8000-00000000" + String.format("%04d", slip % 10_000);
        execute("INSERT INTO counter_session_slips(session_id,slip_id,seq,attached_at) VALUES (CAST(? AS uuid),?,1,now())", sessionId, slip);
        if (signed) {
            execute("INSERT INTO counter_signatures(id,session_id,slip_id,stroke_json,image_png,image_width,image_height,"
                    + "point_count,stroke_count,duration_ms,has_pressure,input_kind,captured_at,created_at)"
                    + " VALUES (gen_random_uuid(),CAST(? AS uuid),?,'[]','\\x00',1,1,1,1,1,false,'PEN',now(),now())", sessionId, slip);
        }
    }

    private void ledger(long slip, String phone, String address, boolean copper, String theftCheck) throws Exception {
        execute("INSERT INTO slip_legal_ledger(slip_id,slip_no,origin,transacted_on,total_amount,counterparty_phone,"
                        + "counterparty_address,copper_line,theft_law_check,created_at,updated_at)"
                        + " SELECT id,slip_no,'WEB',CAST(transaction_date AS date),total_amount,?,?,?,?,now(),now() FROM slips WHERE id=?",
                phone, address, copper, theftCheck, slip);
    }

    private long insertId(String sql, Object... values) throws Exception {
        try (PreparedStatement st = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) st.setObject(i + 1, values[i]);
            try (ResultSet r = st.executeQuery()) {
                r.next();
                session.clearCache();
                return r.getLong(1);
            }
        }
    }

    private void execute(String sql, Object... values) throws Exception {
        try (PreparedStatement st = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) st.setObject(i + 1, values[i]);
            st.executeUpdate();
            session.clearCache();
        }
    }
}
