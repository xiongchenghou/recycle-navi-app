package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 Q-29（大王 2026-10-08）: 档案の車号が空の客（交易履歴に伝票があるのに、車号で引けない）。
 * ① 伝票を保存したとき档案に車号が無ければ本次の車号を写す（空のときだけ・既存は触らない・0/空は写さない・同名同車号の別行があれば写さない）
 * ② すでに車号が空の档案でも、最近の伝票の車号で候補に出る（読むだけ）。実 DB で通す。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 客の車号が空でも、伝票の車号で引ける（実 DB）")
class CustomerPlateBackfillIntegrationTest {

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

    @Autowired SlipService slipService;
    @Autowired CustomerService customerService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private Customer customer(String name, String plate) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(plate);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    private CreateSlipRequest request(Customer c, String plate) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("車号補完テスト銅");
        item.setGrossWeight(new BigDecimal("10"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal("600"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now(JstBusinessDate.ZONE).toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(plate);
        req.setOperatorName("開単担当");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        return req;
    }

    private String plateOf(Customer c) {
        return jdbc.queryForObject("SELECT plate_no FROM customers WHERE id = ?", String.class, c.getId());
    }

    @Test
    @DisplayName("档案の車号が空 → 伝票を保存すると本次の車号が入り、車号で引ける")
    void blankPlateIsFilledFromTheSavedSlip() {
        Customer c = customer("田村車号補完A", null);
        slipService.create(request(c, "247"));
        assertThat(plateOf(c)).isEqualTo("247");
        assertThat(customerService.searchByPlateNo("247")).extracting(CustomerDTO::getId).contains(c.getId());
    }

    @Test
    @DisplayName("档案に車号が既にある → 上書きしない")
    void existingPlateIsNeverOverwritten() {
        Customer c = customer("田村車号補完B", "1111");
        slipService.create(request(c, "247"));
        assertThat(plateOf(c)).isEqualTo("1111");
    }

    @Test
    @DisplayName("車号 0（車号なし）・空の伝票では写さない")
    void zeroOrBlankPlateIsNotCopied() {
        Customer zero = customer("田村車号補完C", null);
        slipService.create(request(zero, "0"));
        assertThat(plateOf(zero)).isNull();
        Customer blank = customer("田村車号補完D", null);
        slipService.create(request(blank, ""));
        assertThat(plateOf(blank)).isNull();
    }

    @Test
    @DisplayName("同じ名前・同じ車号の別行が既にある → 一意索引に当たらないよう写さない（伝票は保存される）")
    void sameNameSamePlateElsewhereIsSkippedWithoutFailing() {
        customer("田村車号補完E", "247");
        Customer twin = customer("田村車号補完E", null);
        SlipDTO saved = slipService.create(request(twin, "247"));
        assertThat(saved.getId()).isNotNull();
        assertThat(plateOf(twin)).isNull();
    }

    @Test
    @DisplayName("すでに車号が空の档案（修正前に作った客）も、最近の伝票の車号で候補に出る")
    void alreadyBlankCustomerIsFoundByLatestSlipPlate() {
        Customer c = customer("田村車号補完F", "9999");
        slipService.create(request(c, "5151"));
        jdbc.update("UPDATE customers SET plate_no = NULL WHERE id = ?", c.getId());   // 修正前の状態を作る
        assertThat(customerService.searchByPlateNo("5151")).extracting(CustomerDTO::getId).contains(c.getId());
        // 档案は書かない（読むだけ）
        assertThat(plateOf(c)).isNull();
    }

    @Test
    @DisplayName("🔴 档案の車号と違う車で来た客（法人の 2 台目）も、その車号で伝票を切っていれば候補に出る（大王 11-04・11-02 の 184 を覆す・10-12 の 6988）")
    void customerWithAnotherRegisteredPlateIsFoundBySlipPlate() {
        Customer c = customer("株式会社車号補完H", "1909");
        slipService.create(request(c, "6988"));
        assertThat(plateOf(c)).as("档案は書かない").isEqualTo("1909");
        var hit = customerService.searchByPlateNo("6988").stream().filter(d -> d.getId().equals(c.getId())).findFirst().orElseThrow();
        assertThat(hit.getSlipPlateLastUsedAt()).as("根拠の日付を添える").isEqualTo(java.time.LocalDate.now(JstBusinessDate.ZONE).toString());
        assertThat(customerService.searchByPlateNo("1909")).as("陽性対照: 档案の車号でも引ける").extracting(CustomerDTO::getId).contains(c.getId());
    }

    @Test
    @DisplayName("🔴 個人が何台で来ても、来た車号のどれでも本人が出る —— 最新の 1 枚でなくても（大王 2026-11-04「十个车…都应该能把这人查出来」・4298 と 2026）")
    void individualIsFoundByEveryPlateHeCameWith() {
        Customer c = customer("車号複数台の個人", "4298");
        slipService.create(request(c, "4298"));
        slipService.create(request(c, "2026"));
        slipService.create(request(c, "2027"));                     // 最新は 2027
        assertThat(plateOf(c)).as("档案は書かない").isEqualTo("4298");
        for (String plate : java.util.List.of("4298", "2026", "2027")) {
            assertThat(customerService.searchByPlateNo(plate)).as(plate).extracting(CustomerDTO::getId).contains(c.getId());
        }
        assertThat(customerService.searchByPlateNo("2028")).as("陰性対照: 来ていない車号では出ない").extracting(CustomerDTO::getId).doesNotContain(c.getId());
    }

    @Test
    @DisplayName("🔴 作廃した伝票は「この車号を使った」に数えない —— 打ち間違いの伝票を作廃したら、その客はもう候補に出ない（大王 10-15・101324）")
    void voidedSlipDoesNotCountAsPlateUse() {
        Customer c = customer("車号作廃確認", "8164");
        Long slipId = slipService.create(request(c, "6000")).getId();
        assertThat(customerService.searchByPlateNo("6000")).as("陽性対照: 作廃前は出る").extracting(CustomerDTO::getId).contains(c.getId());
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", slipId);
        assertThat(customerService.searchByPlateNo("6000")).extracting(CustomerDTO::getId).doesNotContain(c.getId());
        assertThat(plateOf(c)).as("档案は触らない").isEqualTo("8164");
    }

    @Test
    @DisplayName("档案の車号が空の法人は「違う」ではない —— 2 台目の車号でも（最新の伝票でなくても）候補に出る")
    void blankPlateCompanyIsFoundByAnOlderSlipPlate() {
        Customer c = customer("株式会社車号空二台", "1910");
        slipService.create(request(c, "6977"));
        slipService.create(request(c, "6978"));                     // 最新は 6978
        jdbc.update("UPDATE customers SET plate_no = NULL WHERE id = ?", c.getId());
        assertThat(customerService.searchByPlateNo("6977")).extracting(CustomerDTO::getId).contains(c.getId());
        assertThat(customerService.searchByPlateNo("6978")).as("陽性対照: 最新の車号").extracting(CustomerDTO::getId).contains(c.getId());
    }

    @Test
    @DisplayName("🔴 車号で引いたら、その車号で最後に伝票を切った客が一番上（別の車での来店回数が多い客より上・大王 10-12・6988）")
    void lastUserOfThePlateComesFirstEvenWithFewerVisits() {
        Customer regular = customer("車号順位個人", "6989");
        for (int i = 0; i < 3; i++) slipService.create(request(regular, "6989"));   // 何度も来ている
        Customer company = customer("株式会社車号順位", "6989");
        slipService.create(request(company, "6989"));                                // この車号を最後に使った
        assertThat(customerService.searchByPlateNo("6989")).extracting(CustomerDTO::getId)
                .startsWith(company.getId(), regular.getId());
    }

    private java.util.Map<String, Object> details(Customer c) {
        return jdbc.queryForMap("SELECT COALESCE(plate_region,'') r, COALESCE(plate_class,'') c, COALESCE(plate_kana,'') k FROM customers WHERE id = ?", c.getId());
    }

    @Test
    @DisplayName("🔴 档案の車号が同じで車牌詳細が空 → 伝票の地名・分類・かなで埋める（大王 10-13・使うほど絞れる）")
    void blankPlateDetailsAreFilledFromTheSlip() {
        Customer c = customer("車牌詳細補完K", "3");
        CreateSlipRequest req = request(c, "3");
        req.setPlateRegion("湘南");
        req.setPlateClass("300");
        req.setPlateKana("あ");
        slipService.create(req);
        assertThat(details(c)).containsEntry("r", "湘南").containsEntry("c", "300").containsEntry("k", "あ");
    }

    @Test
    @DisplayName("既にある値は変えない・車号が違う（別の車）なら触らない・同じ 5 項目＋名前の別档案があれば埋めない")
    void neverOverwritesOtherCarsOrUniqueTwins() {
        Customer kept = customer("車牌詳細補完L", "3");
        jdbc.update("UPDATE customers SET plate_region='相模' WHERE id=?", kept.getId());
        CreateSlipRequest a = request(kept, "3"); a.setPlateRegion("湘南"); a.setPlateKana("い");
        slipService.create(a);
        assertThat(details(kept)).containsEntry("r", "相模").containsEntry("k", "");    // 地名が档案と違う＝別の車。空のかなも埋めない（1.0 #808）

        Customer other = customer("車牌詳細補完M", "1909");
        CreateSlipRequest b = request(other, "6988"); b.setPlateRegion("和泉");
        slipService.create(b);
        assertThat(details(other)).containsEntry("r", "");                             // 別の車の詳細は档案へ入れない

        Customer twin = customer("車牌詳細補完N", "5");
        jdbc.update("UPDATE customers SET plate_region='湘南' WHERE id=?", twin.getId());
        Customer blank = customer("車牌詳細補完N", null);
        jdbc.update("UPDATE customers SET plate_no='5' WHERE id=?", blank.getId());
        CreateSlipRequest d = request(blank, "5"); d.setPlateRegion("湘南");
        slipService.create(d);
        assertThat(details(blank)).containsEntry("r", "");                             // 埋めると一意索引で twin とぶつかる
    }

    @Test
    @DisplayName("🔴 档案に既にある項と伝票の項が違う（同じ車号の別の車）→ 空の項も埋めない。存在しない車牌を作らない（1.0 #808）")
    void aConflictingExistingItemBlocksFillingTheBlankOnes() {
        // 档案 1234 は分類 500 だけ。同じ車号の別の車（品川 300 あ）の伝票で埋めると「品川 500 あ 1234」という無い車になる
        Customer c = customer("車牌詳細衝突P", "1234");
        jdbc.update("UPDATE customers SET plate_class='500' WHERE id=?", c.getId());
        CreateSlipRequest other = request(c, "1234");
        other.setPlateRegion("品川"); other.setPlateClass("300"); other.setPlateKana("あ");
        slipService.create(other);
        assertThat(details(c)).containsEntry("r", "").containsEntry("c", "500").containsEntry("k", "");

        // 陽性対照: 分類が同じ（または伝票の分類が空）なら、空の地名・かなは埋まる
        CreateSlipRequest same = request(c, "1234");
        same.setPlateRegion("品川"); same.setPlateClass("500"); same.setPlateKana("あ");
        slipService.create(same);
        assertThat(details(c)).containsEntry("r", "品川").containsEntry("c", "500").containsEntry("k", "あ");

        Customer d = customer("車牌詳細衝突Q", "1235");
        jdbc.update("UPDATE customers SET plate_class='500' WHERE id=?", d.getId());
        CreateSlipRequest noClass = request(d, "1235");
        noClass.setPlateRegion("品川");
        slipService.create(noClass);
        assertThat(details(d)).containsEntry("r", "品川").containsEntry("c", "500");
    }

    @Test
    @DisplayName("車牌詳細の補完 SQL: 埋めると同名・同じ 5 項目の別档案とぶつかる → 0 行（DuplicateKey を投げない）")
    void fillPlateDetailsReturnsZeroInsteadOfHittingTheUniqueIndex() {
        jdbc.update("INSERT INTO customers(name, plate_no, plate_region, plate_class, plate_kana) VALUES ('車牌詳細双子R', '5', '湘南', '500', 'さ')");
        Long blankId = jdbc.queryForObject("INSERT INTO customers(name, plate_no) VALUES ('車牌詳細双子R', '5') RETURNING id", Long.class);
        int updated = customerMapper.fillPlateDetailsIfBlank(blankId, "5", "湘南", "500", "さ", java.time.LocalDateTime.now());
        assertThat(updated).isZero();
        assertThat(details(customerMapper.selectById(blankId))).containsEntry("r", "").containsEntry("c", "").containsEntry("k", "");
    }

    @Test
    @DisplayName("🔴 伝票から当たった客に、その車号の地名・分類番号・かな（最近の伝票）が付く（大王 10-13・車牌詳細を空にしない）")
    void slipPlateUserCarriesThatCarsDetails() {
        Customer c = customer("株式会社車号詳細J", "1909");
        var saved = slipService.create(request(c, "6987"));
        jdbc.update("UPDATE customers SET plate_no = NULL WHERE id = ?", c.getId());   // 档案の車号が空（Q-29 で候補に居る）
        jdbc.update("UPDATE slips SET plate_region='和泉', plate_class='480', plate_kana='れ' WHERE id=?", saved.getId());
        var hit = customerService.searchByPlateNo("6987").stream().filter(d -> d.getId().equals(c.getId())).findFirst().orElseThrow();
        assertThat(hit.getSlipPlateRegion()).isEqualTo("和泉");
        assertThat(hit.getSlipPlateClass()).isEqualTo("480");
        assertThat(hit.getSlipPlateKana()).isEqualTo("れ");
    }

    @Test
    @DisplayName("🔴 候補に存档の表面の写しの氏名と関係が付く（姓だけの客 → EXPANDS・大王 10-12 証件全名で直す）")
    void candidateCarriesTheStoredFrontName() {
        Customer c = customer("渡辺", "6363");
        jdbc.update("INSERT INTO customer_id_documents(customer_id, side, doc_type, mime, byte_size, sha256, image_bytes, source, ocr_status, id_name, created_at) "
                + "VALUES (?, 'FRONT', 'DRIVERS_LICENSE', 'image/png', 1, ?, ?, 'COUNTER', 'DONE', '渡邊 一郎', CURRENT_TIMESTAMP)",
                c.getId(), "0".repeat(64), new byte[] {1});
        var hit = customerService.searchByPlateNo("6363").stream().filter(d -> d.getId().equals(c.getId())).findFirst().orElseThrow();
        assertThat(hit.getIdDocumentName()).isEqualTo("渡邊 一郎");
        assertThat(hit.getIdNameRelation()).isEqualTo("EXPANDS");
    }

    @Test
    @DisplayName("🔴 写しの生年月日が档案と違えば BIRTH_MISMATCH（直す釦を出さない）・どちらかが空なら今までどおり EXPANDS")
    void birthConflictWithTheMasterBlocksTheRename() {
        Customer c = customer("渡辺", "6364");
        jdbc.update("UPDATE customers SET birth_date = DATE '1980-01-02' WHERE id = ?", c.getId());
        jdbc.update("INSERT INTO customer_id_documents(customer_id, side, doc_type, mime, byte_size, sha256, image_bytes, source, ocr_status, id_name, id_birth_date, created_at) "
                + "VALUES (?, 'FRONT', 'DRIVERS_LICENSE', 'image/png', 1, ?, ?, 'COUNTER', 'DONE', '渡邊 一郎', DATE '1975-05-06', CURRENT_TIMESTAMP)",
                c.getId(), "0".repeat(64), new byte[] {1});
        var hit = customerService.searchByPlateNo("6364").stream().filter(d -> d.getId().equals(c.getId())).findFirst().orElseThrow();
        assertThat(hit.getIdDocumentName()).isEqualTo("渡邊 一郎");
        assertThat(hit.getIdNameRelation()).isEqualTo("BIRTH_MISMATCH");

        jdbc.update("UPDATE customers SET birth_date = NULL WHERE id = ?", c.getId());
        var again = customerService.searchByPlateNo("6364").stream().filter(d -> d.getId().equals(c.getId())).findFirst().orElseThrow();
        assertThat(again.getIdNameRelation()).isEqualTo("EXPANDS");
    }

    @Test
    @DisplayName("🔴 V96 以前の写し（id_birth_date が空で OCR の birthDate だけ）でも生年月日の食い違いを見る・壊れた日付で照会ごと落ちない")
    void legacyOcrBirthDateIsCheckedAndABrokenDateDoesNotBreakTheSearch() {
        Customer c = customer("渡辺", "6365");
        jdbc.update("UPDATE customers SET birth_date = DATE '1980-01-02' WHERE id = ?", c.getId());
        jdbc.update("INSERT INTO customer_id_documents(customer_id, side, doc_type, mime, byte_size, sha256, image_bytes, source, ocr_status, ocr_json, created_at) "
                + "VALUES (?, 'FRONT', 'DRIVERS_LICENSE', 'image/png', 1, ?, ?, 'COUNTER', 'DONE', ?, CURRENT_TIMESTAMP)",
                c.getId(), "0".repeat(64), new byte[] {1}, "{\"name\":\"渡邊 一郎\",\"birthDate\":\"1975-05-06\"}");
        var hit = customerService.searchByPlateNo("6365").stream().filter(d -> d.getId().equals(c.getId())).findFirst().orElseThrow();
        assertThat(hit.getIdDocumentName()).isEqualTo("渡邊 一郎");
        assertThat(hit.getIdNameRelation()).isEqualTo("BIRTH_MISMATCH");

        // 形だけ合う在り得ない日付は文字で違う＝釦を出さない側（照会は落ちない）。形の違う値は比べない（推測しない）
        jdbc.update("UPDATE customer_id_documents SET ocr_json = ? WHERE customer_id = ?",
                "{\"name\":\"渡邊 一郎\",\"birthDate\":\"1975-02-30\"}", c.getId());
        var broken = customerService.searchByPlateNo("6365").stream().filter(d -> d.getId().equals(c.getId())).findFirst().orElseThrow();
        assertThat(broken.getIdDocumentName()).isEqualTo("渡邊 一郎");
        assertThat(broken.getIdNameRelation()).isEqualTo("BIRTH_MISMATCH");
        jdbc.update("UPDATE customer_id_documents SET ocr_json = ? WHERE customer_id = ?",
                "{\"name\":\"渡邊 一郎\",\"birthDate\":\"昭和50年\"}", c.getId());
        var unreadable = customerService.searchByPlateNo("6365").stream().filter(d -> d.getId().equals(c.getId())).findFirst().orElseThrow();
        assertThat(unreadable.getIdNameRelation()).isEqualTo("EXPANDS");
    }

    /** 表面の写しを 1 枚。{@code contactId} が在れば運転手の写し、{@code test} はテストの回の写し。{@code minutesAgo} が小さいほど新しい */
    private void frontDoc(Customer c, String idName, Long contactId, boolean test, int minutesAgo) {
        jdbc.update("INSERT INTO customer_id_documents(customer_id, contact_id, is_test, side, doc_type, mime, byte_size, sha256, image_bytes, source, ocr_status, id_name, created_at) "
                + "VALUES (?, ?, ?, 'FRONT', 'DRIVERS_LICENSE', 'image/png', 1, ?, ?, 'COUNTER', 'DONE', ?, CURRENT_TIMESTAMP - make_interval(mins => ?))",
                c.getId(), contactId, test, "0".repeat(64), new byte[] {1}, idName, minutesAgo);
    }

    @Test
    @DisplayName("🔴 運転手の写し（contact_id 在り）は客本人の氏名にしない —— 新しくても本人の写しの氏名を出す（A 審査 #989 ①）")
    void driverDocumentIsNotTheCustomersOwnName() {
        Customer c = customer("渡辺", "6366");
        Long driver = jdbc.queryForObject("INSERT INTO customer_contacts(customer_id, name, created_at, updated_at) "
                + "VALUES (?, '架空 運転手', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) RETURNING id", Long.class, c.getId());
        frontDoc(c, "渡邊 一郎", null, false, 60);
        frontDoc(c, "佐藤 次郎", driver, false, 1);
        var hit = customerService.searchByPlateNo("6366").stream().filter(d -> d.getId().equals(c.getId())).findFirst().orElseThrow();
        assertThat(hit.getIdDocumentName()).isEqualTo("渡邊 一郎");
        assertThat(hit.getIdNameRelation()).isEqualTo("EXPANDS");
    }

    @Test
    @DisplayName("🔴 テストの回の写し（is_test）は判断に使わない —— 氏名も関係も付けない（改名の釦を出さない・A 審査 #989 ②）")
    void testDocumentIsIgnored() {
        Customer c = customer("渡辺", "6367");
        frontDoc(c, "渡邊 一郎", null, true, 1);
        var hit = customerService.searchByPlateNo("6367").stream().filter(d -> d.getId().equals(c.getId())).findFirst().orElseThrow();
        assertThat(hit.getIdDocumentName()).isNull();
        assertThat(hit.getIdNameRelation()).isNull();
    }

    @Test
    @DisplayName("境界①同じ車号で切った客が複数 → 全員候補に出す（機械は 1 人に絞らない・人が選ぶ）")
    void everyCustomerWhoUsedThePlateIsListed() {
        Customer a = customer("車号共有甲", "1001");
        Customer b = customer("車号共有乙", "1002");
        slipService.create(request(a, "7878"));
        slipService.create(request(b, "7878"));
        jdbc.update("UPDATE customers SET plate_no = NULL WHERE id IN (?, ?)", a.getId(), b.getId());   // 档案の車号が空の 2 人
        assertThat(customerService.searchByPlateNo("7878")).extracting(CustomerDTO::getId).contains(a.getId(), b.getId());
    }

    @Test
    @DisplayName("境界③档案が統合された → 伝票は統合先へ移るので統合先だけ出る（統合元は出ない）")
    void aMergedSourceIsNotListedButItsTargetIs() {
        Customer target = customer("統合先丙", "1003");
        Customer source = customer("統合元丁", "1004");
        slipService.create(request(source, "7979"));
        // CustomerMergeMapper と同じ移し替え（伝票を統合先へ・統合元に印）
        jdbc.update("UPDATE slips SET customer_id = ? WHERE customer_id = ?", target.getId(), source.getId());
        jdbc.update("UPDATE customers SET merged_into_customer_id = ? WHERE id = ?", target.getId(), source.getId());
        jdbc.update("UPDATE customers SET plate_no = NULL WHERE id = ?", target.getId());   // 統合先の档案は車号が空
        var ids = customerService.searchByPlateNo("7979").stream().map(CustomerDTO::getId).toList();
        assertThat(ids).contains(target.getId()).doesNotContain(source.getId());
    }

    @Test
    @DisplayName("档案の車号と違う車号でも、作廃した伝票だけなら引かない")
    void anotherPlateOnlyOnVoidedSlipDoesNotMatch() {
        Customer c = customer("株式会社車号補完I", "1908");
        SlipDTO s = slipService.create(request(c, "6363"));
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", s.getId());
        assertThat(customerService.searchByPlateNo("6363")).extracting(CustomerDTO::getId).doesNotContain(c.getId());
    }

    @Test
    @DisplayName("作廃した伝票の車号では引かない")
    void voidedSlipPlateDoesNotMatch() {
        Customer c = customer("田村車号補完G", "9998");
        SlipDTO s = slipService.create(request(c, "6262"));
        jdbc.update("UPDATE customers SET plate_no = NULL WHERE id = ?", c.getId());
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", s.getId());
        assertThat(customerService.searchByPlateNo("6262")).extracting(CustomerDTO::getId).doesNotContain(c.getId());
    }

    @Test
    @DisplayName("名前で選んだ客の車号枠の補完用に、最近の伝票の車号を新しい順に返す（作廃・0・重複は除く）")
    void recentPlateNosListsDistinctRecentPlatesNewestFirst() {
        Customer c = customer("田村車号補完H", null);
        slipService.create(request(c, "111"));
        slipService.create(request(c, "222"));
        slipService.create(request(c, "111"));
        SlipDTO voided = slipService.create(request(c, "333"));
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", voided.getId());
        jdbc.update("UPDATE customers SET plate_no = NULL WHERE id = ?", c.getId());
        assertThat(customerService.recentPlateNos(c.getId())).containsExactly("111", "222");
    }

    @Test
    @DisplayName("回填対象の読み取り SQL（scripts/report-customers-missing-plate.sql）が実 DB で通り、車号が空で伝票に車号がある客を挙げる")
    void theReadOnlyReportQueriesRunAndListTheAffectedCustomer() throws Exception {
        Customer c = customer("田村報告用", "9001");
        slipService.create(request(c, "7777"));
        jdbc.update("UPDATE customers SET plate_no = NULL WHERE id = ?", c.getId());
        String sql = java.nio.file.Files.readString(java.nio.file.Path.of("../scripts/report-customers-missing-plate.sql"));
        assertThat(sql.toUpperCase()).doesNotContain("UPDATE ").doesNotContain("INSERT ").doesNotContain("DELETE ");
        String[] statements = java.util.Arrays.stream(sql.split("\\n"))
                .filter(line -> !line.strip().startsWith("--")).collect(java.util.stream.Collectors.joining("\n")).split(";");
        java.util.List<java.util.Map<String, Object>> summary = jdbc.queryForList(statements[0]);
        assertThat(summary).anySatisfy(row -> {
            assertThat(row.get("customer_id")).isEqualTo(c.getId());
            assertThat(row.get("latest_plate")).isEqualTo("7777");
        });
        assertThat(jdbc.queryForList(statements[1])).anySatisfy(row -> assertThat(row.get("customer_id")).isEqualTo(c.getId()));
        // 読むだけ: 档案は書き換わっていない
        assertThat(plateOf(c)).isNull();
    }

    @Test
    @DisplayName("同名・同じ車牌の別行が既にある → 補完 SQL は 0 行更新（一意索引に当たる前に断る）。伝票は保存される")
    void sameNameSamePlateElsewhereUpdatesZeroRowsEvenWhenTheUniqueIndexWouldCollide() {
        // 一意索引 uk_customer_plate_full は (plate_region, plate_class, plate_kana, plate_no, name)。NULL は別物扱いなので、
        // 車牌の各項を同じ値にして「本当に衝突する形」を作る。NOT EXISTS が無ければここで DuplicateKeyException になる
        jdbc.update("INSERT INTO customers(name, plate_no, plate_region, plate_class, plate_kana) VALUES ('田村同名同車号', '247', '相模', '300', 'あ')");
        Long twinId = jdbc.queryForObject("INSERT INTO customers(name, plate_region, plate_class, plate_kana) "
                + "VALUES ('田村同名同車号', '相模', '300', 'あ') RETURNING id", Long.class);
        int updated = customerMapper.fillPlateNoIfBlank(twinId, "247", java.time.LocalDateTime.now());
        assertThat(updated).isZero();
        assertThat(jdbc.queryForObject("SELECT plate_no FROM customers WHERE id = ?", String.class, twinId)).isNull();
        // 伝票の保存経路でも、伝票は保存され档案は空のまま
        Customer twin = customerMapper.selectById(twinId);
        SlipDTO saved = slipService.create(request(twin, "247"));
        assertThat(saved.getId()).isNotNull();
        assertThat(plateOf(twin)).isNull();
    }
}
