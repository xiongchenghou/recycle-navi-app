package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import java.util.UUID;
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
 * 同じ車号の「姓だけ」と「全名」の档案の合併を実 DB で端から端まで（Q-20261008-14）。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 同車号の姓だけ＋全名の合併 Q-14（実 DB）")
class SamePlateSurnameMergeIntegrationTest {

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
    @Autowired CustomerMapper customerMapper;
    @Autowired com.scrapmetalrecycling.service.SamePlateSurnameMergeService merger;
    @Autowired JdbcTemplate jdbc;

    private Customer customer(String name, String plateNo, String region, String cls, String kana, LocalDate birth) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(plateNo);
        c.setPlateRegion(region);
        c.setPlateClass(cls);
        c.setPlateKana(kana);
        c.setBirthDate(birth);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** 単価 {@code unitPrice} × 10kg の 1 行（金額＝unitPrice×10）。既定は仕入 */
    private CreateSlipRequest request(Customer c, long unitPrice, UUID key, UUID origin, String type) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("拆単テスト銅");
        item.setGrossWeight(new BigDecimal("10"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(BigDecimal.valueOf(unitPrice));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now(JstBusinessDate.ZONE).toString());
        req.setCustomerId(c == null ? null : c.getId());
        req.setCustomerName(c == null ? "散客" : c.getName());
        req.setOperatorName("開単担当");
        req.setSlipType(type);
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        return req;
    }
    private CreateSlipRequest purchase(Customer c, long unitPrice, UUID key) { return request(c, unitPrice, key, null, "PURCHASE"); }

    private com.scrapmetalrecycling.service.SamePlateSurnameMergeService.Group groupOf(Customer target) {
        return merger.plan().groups().stream().filter(g -> g.target().id() == target.getId()).findFirst().orElse(null);
    }

    private void slip(Customer c) { slipService.create(request(c, 100, null, null, "PURCHASE")); }

    @Test
    @DisplayName("星（老・伝票 2 枚）＋星 直輝（新）: 合併後 伝票は老 ID・名前は全名・車牌詳細は新・旧名は両方残る・新は統合済み")
    void surnameOnlyAndFullNameAreMergedKeepingTheOldId() {
        Customer old = customer("星Q14", "9171", "横浜", "300", "あ", null);
        slip(old); slip(old);
        Customer full = customer("星Q14 直輝", "9171", "品川", "500", "い", LocalDate.of(1980, 1, 2));
        slip(full);
        full.setNameKana("ホシ ナオキ"); customerMapper.updateById(full);

        var group = groupOf(old);
        assertThat(group).as("自動合併の組に出る").isNotNull();
        assertThat(group.full().id()).isEqualTo(full.getId());

        var result = merger.execute(List.of(old.getId()), "Q14テスト");
        assertThat(result.results()).hasSize(1);
        assertThat(result.results().get(0).merged()).isTrue();

        Map<String, Object> row = jdbc.queryForMap("SELECT name, name_kana, plate_region, plate_class, plate_kana, birth_date, merged_into_customer_id FROM customers WHERE id = ?", old.getId());
        assertThat(row.get("name")).isEqualTo("星Q14 直輝");
        assertThat(row.get("name_kana")).isEqualTo("ホシ ナオキ");
        assertThat(row.get("plate_region")).isEqualTo("品川");
        assertThat(row.get("plate_class")).isEqualTo("500");
        assertThat(row.get("plate_kana")).isEqualTo("い");
        assertThat(row.get("birth_date")).as("老に生年月日が無ければ新から補う").isNotNull();
        assertThat(row.get("merged_into_customer_id")).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ?", Integer.class, old.getId())).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ?", Integer.class, full.getId())).isZero();
        assertThat(jdbc.queryForObject("SELECT merged_into_customer_id FROM customers WHERE id = ?", Long.class, full.getId())).isEqualTo(old.getId());
        List<String> former = jdbc.queryForList("SELECT former_name FROM customer_former_identities WHERE customer_id = ?", String.class, old.getId());
        assertThat(former).contains("星Q14", "星Q14 直輝");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_merges WHERE source_customer_id = ? AND target_customer_id = ?", Integer.class, full.getId(), old.getId())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM information_schema.tables WHERE table_name = ?", Integer.class,
                "customers_q14_backup_" + result.backupSuffix())).as("実行前の控えの表が在る").isEqualTo(1);
    }

    @Test
    @DisplayName("同じ車号・同じ姓に別々の全名が 2 つ: 自動では合わせず「単列」に出し、実行しても動かない")
    void twoDifferentFullNamesAreNotAutoMerged() {
        Customer old = customer("森Q14", "9172", "横浜", "300", "あ", null);
        Customer a = customer("森Q14 太郎", "9172", "横浜", "300", "あ", null);
        Customer b = customer("森Q14 花子", "9172", "横浜", "300", "あ", null);
        assertThat(groupOf(old)).isNull();
        assertThat(merger.plan().skipped()).anySatisfy(s -> assertThat(s.members()).extracting(p -> p.id()).contains(old.getId(), a.getId(), b.getId()));
        var result = merger.execute(List.of(old.getId()), "Q14テスト");
        assertThat(result.results().get(0).merged()).isFalse();
        assertThat(jdbc.queryForObject("SELECT merged_into_customer_id FROM customers WHERE id = ?", Long.class, a.getId())).isNull();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, old.getId())).isEqualTo("森Q14");
    }

    @Test
    @DisplayName("生年月日が矛盾する・テスト档案・名前が姓の語の途中（林/林田 太郎）は自動合併に入れない")
    void contradictionsTestAccountsAndNonBoundaryAreExcluded() {
        Customer oldBirth = customer("岡Q14", "9173", "横浜", "300", "あ", LocalDate.of(1970, 5, 5));
        customer("岡Q14 一郎", "9173", "横浜", "300", "あ", LocalDate.of(1971, 6, 6));
        assertThat(groupOf(oldBirth)).isNull();
        assertThat(merger.plan().skipped()).anySatisfy(s -> assertThat(s.reason()).contains("生年月日"));

        Customer oldNb = customer("林Q14", "9174", "横浜", "300", "あ", null);
        customer("林Q14田 太郎", "9174", "横浜", "300", "あ", null);
        assertThat(groupOf(oldNb)).as("姓の途中までの一致は合わない").isNull();

        Customer oldRoman = customer("AUTOQ", "9177", "横浜", "300", "あ", null);
        customer("AUTOQ GALERIA", "9177", "横浜", "300", "あ", null);
        assertThat(groupOf(oldRoman)).as("ローマ字だけの名前は会社の可能性があるので自動では合わせない").isNull();
        assertThat(merger.plan().skipped()).anySatisfy(sk -> assertThat(sk.reason()).contains("日本語を含まない"));

        Customer oldTest = customer("谷Q14", "9175", "横浜", "300", "あ", null);
        Customer fullTest = customer("谷Q14 二郎", "9175", "横浜", "300", "あ", null);
        jdbc.update("UPDATE customers SET is_test = true WHERE id = ?", fullTest.getId());
        assertThat(groupOf(oldTest)).as("テスト档案は対象外").isNull();
    }

    @Test
    @DisplayName("実行は数え直す: 承認後に条件が崩れた組（全名がもう 1 人増えた）は実行されない")
    void executionRecountsAndRefusesAGroupThatNoLongerQualifies() {
        Customer old = customer("原Q14", "9176", "横浜", "300", "あ", null);
        customer("原Q14 次郎", "9176", "横浜", "300", "あ", null);
        assertThat(groupOf(old)).isNotNull();
        customer("原Q14 三郎", "9176", "横浜", "300", "あ", null);
        var result = merger.execute(List.of(old.getId()), "Q14テスト");
        assertThat(result.results().get(0).merged()).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customers WHERE plate_no = '9176' AND merged_into_customer_id IS NOT NULL", Integer.class)).isZero();
    }

    @Test
    @DisplayName("承認の一覧に条件を満たさない番号が混ざっていても、その番号だけ拒否し、満たす組は実行される")
    void unqualifiedIdsInTheApprovalListAreRefusedIndividually() {
        Customer old = customer("藤Q14", "9178", "横浜", "300", "あ", null);
        customer("藤Q14 四郎", "9178", "横浜", "300", "あ", null);
        Customer unrelated = customer("単独Q14", "9179", "横浜", "300", "あ", null);
        var result = merger.execute(List.of(old.getId(), unrelated.getId(), 99_999_999L), "Q14テスト");
        assertThat(result.results()).hasSize(3);
        assertThat(result.results().stream().filter(r -> r.merged()).map(r -> r.targetId())).containsExactly(old.getId());
        assertThat(result.results().stream().filter(r -> !r.merged()).map(r -> r.targetId())).containsExactlyInAnyOrder(unrelated.getId(), 99_999_999L);
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, unrelated.getId())).isEqualTo("単独Q14");
    }

    @Test
    @DisplayName("🔴 向き: 老い全名（取引あり）・新しい空の姓だけ（飯澤 型）→ 番号が小さい老い全名を残す")
    void targetIsTheOldestEvenWhenItIsTheFullNameOne() {
        Customer full = customer("飯Q 澤一", "9180", "品川", "500", "い", null);
        slip(full); slip(full);
        Customer surname = customer("飯Q", "9180", "横浜", "300", "あ", null);   // 後から作られた空の档案
        var group = groupOf(full);
        assertThat(group).as("残す側は取引のある全名の档案").isNotNull();
        assertThat(groupOf(surname)).isNull();
        assertThat(group.sourceIds()).containsExactly(surname.getId());
        var result = merger.execute(List.of(full.getId()), "Q14テスト");
        assertThat(result.results().get(0).merged()).isTrue();
        assertThat(jdbc.queryForObject("SELECT name FROM customers WHERE id = ?", String.class, full.getId())).isEqualTo("飯Q 澤一");
        assertThat(jdbc.queryForObject("SELECT merged_into_customer_id FROM customers WHERE id = ?", Long.class, surname.getId())).isEqualTo(full.getId());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ?", Integer.class, full.getId())).as("履歴は残す側のまま").isEqualTo(2);
        assertThat(jdbc.queryForList("SELECT former_name FROM customer_former_identities WHERE customer_id = ?", String.class, full.getId())).contains("飯Q");
    }

    @Test
    @DisplayName("老い方（番号の小さい方）を残す。名前は全名・車牌詳細は詳細を持つ最新の档案のもの")
    void tieGoesToTheOlderProfileAndPlateDetailsComeFromTheNewestWithDetails() {
        Customer old = customer("柳Q", "9181", null, null, null, null);               // 老・詳細なし
        Customer full = customer("柳Q 五郎", "9181", "品川", "500", "い", null);       // 新・詳細あり
        var group = groupOf(old);
        assertThat(group).isNotNull();
        merger.execute(List.of(old.getId()), "Q14テスト");
        Map<String, Object> row = jdbc.queryForMap("SELECT name, plate_region, plate_class, plate_kana FROM customers WHERE id = ?", old.getId());
        assertThat(row.get("name")).isEqualTo("柳Q 五郎");
        assertThat(row.get("plate_region")).isEqualTo("品川");
        assertThat(row.get("plate_class")).isEqualTo("500");
        assertThat(row.get("plate_kana")).isEqualTo("い");
    }

    @Test
    @DisplayName("実行の回読: 名前・車牌詳細・伝票件数（期待と一致）・統合した元の番号が返る")
    void executeReturnsAReadBackOfWhatWasActuallyWritten() {
        Customer old = customer("堀Q", "9182", "横浜", "300", "あ", null);
        slip(old);
        Customer full = customer("堀Q 六郎", "9182", "品川", "500", "い", null);
        slip(full);
        var r = merger.execute(List.of(old.getId()), "Q14テスト").results().get(0);
        assertThat(r.merged()).isTrue();
        assertThat(r.readback().name()).isEqualTo("堀Q 六郎");
        assertThat(r.readback().plateRegion()).isEqualTo("品川");
        assertThat(r.readback().slipsAfter()).isEqualTo(2).isEqualTo(r.readback().slipsExpected());
        assertThat(r.readback().sourcesMerged()).containsExactly(full.getId());
        assertThat(r.readback().sourcesNotMerged()).isEmpty();
    }

    @Test
    @DisplayName("🔴 向き: 老い姓だけが空で、新しい全名が伝票を持つ → 老い姓だけを残し、伝票は老いほうの名下へ・名前は全名へ")
    void theOldestIsKeptAndTheNewerHistoryMovesToIt() {
        Customer surname = customer("岩Q", "9183", "横浜", "300", "あ", null);       // 老いが空
        Customer full = customer("岩Q 七郎", "9183", "品川", "500", "い", null);
        slip(full); slip(full); slip(full);
        var group = groupOf(surname);
        assertThat(group).isNotNull();
        assertThat(group.target().id()).isEqualTo(surname.getId());
        assertThat(group.sourceIds()).containsExactly(full.getId());
        var r = merger.execute(List.of(surname.getId()), "Q14テスト").results().get(0);
        assertThat(r.readback().slipsAfter()).isEqualTo(3);
        assertThat(r.readback().name()).isEqualTo("岩Q 七郎");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ?", Integer.class, surname.getId())).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE customer_id = ?", Integer.class, full.getId())).isZero();
    }
}
