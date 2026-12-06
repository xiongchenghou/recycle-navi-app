package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.doAnswer;

/**
 * 🔴 顧客一覧の車号検索（大王 2026-11-04・裁定 188〔仮番〕）: 档案の車号だけでなく、
 * その車号で伝票を切ったことがある客も出す。開単の候補（187）と同じ「来たことのある車号なら本人が出る」。実 DB で通す。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 顧客一覧は、来たことのある車号でも本人を引ける（実 DB）")
class CustomerListPlateSearchIntegrationTest {

    private static final AtomicLong SLIP_NO = new AtomicLong(98100);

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

    @Autowired CustomerService customerService;
    @MockitoSpyBean CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private Customer customer(String name, String plate) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(plate);
        c.setCustomerKind("INDIVIDUAL");
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    private void slip(Customer c, String plate, String status, boolean test) {
        jdbc.update("INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, operator_name, "
                + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, is_test, created_at) "
                + "VALUES (?, CURRENT_TIMESTAMP, ?, ?, ?, '架空 操作員', 10, 1000, 91, 'PURCHASE', ?, 'CASH', ?, CURRENT_TIMESTAMP)",
                SLIP_NO.incrementAndGet(), c.getId(), c.getName(), plate, status, test);
    }

    @SuppressWarnings("unchecked")
    private List<Long> search(String plate) {
        Map<String, Object> result = customerService.advancedSearchPaged(
                plate, null, null, null, null, null, null, null, null, null, 1, 50, null);
        return ((List<CustomerDTO>) result.get("list")).stream().map(CustomerDTO::getId).toList();
    }

    @Test
    @DisplayName("🔴 档案 7901 の客が 7902・7903 で来たら、どの車号でも一覧に出る（最新の 1 枚でなくても）")
    void findsCustomerByEveryPlateHeCameWith() {
        Customer c = customer("一覧複数台の個人", "7901");
        slip(c, "7902", "PRINTED", false);
        slip(c, "7903", "PRINTED", false);
        assertThat(search("7901")).as("陽性対照: 档案の車号").contains(c.getId());
        assertThat(search("7902")).contains(c.getId());
        assertThat(search("7903")).contains(c.getId());
        assertThat(search("7904")).as("陰性対照: 来ていない車号").doesNotContain(c.getId());
    }

    @SuppressWarnings("unchecked")
    private CustomerDTO rowOf(Map<String, Object> result, Customer c) {
        return ((List<CustomerDTO>) result.get("list")).stream()
                .filter(row -> c.getId().equals(row.getId())).findFirst().orElseThrow();
    }

    @Test
    @DisplayName("🔴 裁定 192: 既定の一覧と名前検索の行には開いた車を添え、車号で探した行には添えない（191）")
    void plateHistoryOnDefaultListAndNameSearchOnly() {
        Customer c = customer("一覧開いた車の個人", "7961");
        slip(c, "7962", "PRINTED", false);
        slip(c, "7963", "PRINTED", false);
        slip(c, "7964", "VOID", false);

        CustomerDTO byName = rowOf(customerService.advancedSearchPaged(
                null, "一覧開いた車", null, null, null, null, null, null, null, null, 1, 50, null), c);
        assertThat(byName.getPlateHistory()).extracting(com.scrapmetalrecycling.dto.PlateHistoryEntry::getPlateNo)
                .containsExactlyInAnyOrder("7961", "7962", "7963");
        assertThat(byName.getPlateHistoryTotal()).isEqualTo(3);

        CustomerDTO onList = rowOf(customerService.getAllPaged(1, 5000, "id"), c);
        assertThat(onList.getPlateHistoryTotal()).as("既定の一覧").isEqualTo(3);

        CustomerDTO byPlate = rowOf(customerService.advancedSearchPaged(
                "7962", null, null, null, null, null, null, null, null, null, 1, 50, null), c);
        assertThat(byPlate.getPlateHistory()).as("陰性対照: 車号で探した行").isNull();
    }

    @Test
    @DisplayName("档案と同じ車号で伝票が何枚あっても 1 行だけ")
    void noDuplicateRows() {
        Customer c = customer("一覧重複確認", "7911");
        slip(c, "7911", "PRINTED", false);
        slip(c, "7911", "PRINTED", false);
        assertThat(search("7911")).containsOnlyOnce(c.getId());
    }

    @Test
    @DisplayName("作廃・テストの伝票と 0 号（徒歩）は「来た車号」に数えない")
    void voidTestAndWalkInDoNotCount() {
        Customer c = customer("一覧作廃確認", "7921");
        slip(c, "7922", "VOID", false);
        slip(c, "7923", "PRINTED", true);
        slip(c, "0", "PRINTED", false);
        assertThat(search("7922")).doesNotContain(c.getId());
        assertThat(search("7923")).doesNotContain(c.getId());
        assertThat(search("0")).doesNotContain(c.getId());
    }

    @SuppressWarnings("unchecked")
    private CustomerDTO row(String plate, Customer c) {
        Map<String, Object> result = customerService.advancedSearchPaged(
                plate, null, null, null, null, null, null, null, null, null, 1, 50, null);
        return ((List<CustomerDTO>) result.get("list")).stream()
                .filter(d -> c.getId().equals(d.getId())).findFirst().orElseThrow();
    }

    @Test
    @DisplayName("🔴 7932 で探せば 7932 と、その車の車牌詳細が返る（档案の 7931 ではなく・大王 2026-11-04「查谁你就出谁」）")
    void returnsTheSearchedPlateAndItsDetails() {
        Customer c = customer("一覧表示確認", "7931");
        slip(c, "7932", "PRINTED", false);
        jdbc.update("UPDATE slips SET plate_region='湘南', plate_class='100', plate_kana='あ' WHERE customer_id=? AND plate_no='7932'", c.getId());
        CustomerDTO hit = row("7932", c);
        assertThat(hit.getSlipPlateNo()).isEqualTo("7932");
        assertThat(hit.getSlipPlateRegion()).isEqualTo("湘南");
        assertThat(hit.getSlipPlateClass()).isEqualTo("100");
        assertThat(hit.getSlipPlateKana()).isEqualTo("あ");
        assertThat(hit.getPlateNo()).as("档案は書き換えない（直す窓は档案の車号を開く）").isEqualTo("7931");
    }

    @Test
    @DisplayName("🔴 合併前の档案の車号で当たった客にも、探した車号を返す（大王 2026-11-04 問答卡・31 と 7317）")
    void formerPlateHitReturnsTheSearchedPlate() {
        Customer c = customer("一覧旧車号確認", "7941");
        jdbc.update("INSERT INTO customer_former_identities (customer_id, source_customer_id, former_name, former_plate_no) VALUES (?, ?, '旧名', '7942')",
                c.getId(), c.getId());
        CustomerDTO hit = row("7942", c);
        assertThat(hit.getMatchedFormerIdentity()).isTrue();
        assertThat(hit.getSlipPlateNo()).isEqualTo("7942");
        assertThat(hit.getSlipPlateRegion()).as("詳細は別の車のものを流用しない").isNull();
    }

    @Test
    @DisplayName("0 号（徒歩）は档案が 0 の客だけ当たる（A 査読の意見）")
    void walkInPlateMatchesArchiveOnly() {
        Customer walker = customer("一覧徒歩客", "0");
        Customer other = customer("一覧別客", "7951");
        slip(other, "0", "PRINTED", false);
        assertThat(search("0")).contains(walker.getId()).doesNotContain(other.getId());
    }

    @Test
    @DisplayName("車号と名前を一緒に探すと両方に合う客だけ（A 査読の意見）")
    @SuppressWarnings("unchecked")
    void plateAndNameTogether() {
        Customer hit = customer("一覧両方甲", "7961");
        Customer otherName = customer("一覧別名乙", "7962");
        slip(hit, "7963", "PRINTED", false);
        slip(otherName, "7963", "PRINTED", false);
        Map<String, Object> result = customerService.advancedSearchPaged(
                "7963", "両方甲", null, null, null, null, null, null, null, null, 1, 50, null);
        assertThat(((List<CustomerDTO>) result.get("list")).stream().map(CustomerDTO::getId).toList())
                .contains(hit.getId()).doesNotContain(otherName.getId());
    }

    /** 開いた車を読む SQL を本当に失敗させる（同じ取引の中で 1 文失敗すると PostgreSQL は以後の文を通さない） */
    private void plateUsesFailInTheSameTransaction() {
        doAnswer(call -> jdbc.queryForObject("SELECT 1 / 0", Integer.class)).when(customerMapper).findSlipPlateUses(anyList());
    }

    @Test
    @DisplayName("🔴 裁定 192: 開いた車が読めなくても、既定の一覧・名前検索・開単の候補は今まで通り返す（営業を止めない）")
    void plateHistoryFailureLeavesEveryListWorking() {
        Customer c = customer("読失敗の客", "7971");
        jdbc.update("UPDATE customers SET customer_kind = 'CORPORATE' WHERE id = ?", c.getId());
        slip(c, "7972", "PRINTED", false);
        plateUsesFailInTheSameTransaction();

        Map<String, Object> list = customerService.getAllPaged(1, 5000, "id");
        assertThat(rowOf(list, c).getPlateHistory()).as("読めなければ添えない").isNull();
        assertThat(list).containsKey("hiddenCount");

        Map<String, Object> byName = customerService.advancedSearchPaged(
                null, "読失敗の客", null, null, null, null, null, null, null, null, 1, 50, null);
        assertThat(rowOf(byName, c).getPlateHistory()).as("読めなければ添えない").isNull();

        CustomerService.SlipNameCandidates candidates = customerService.searchSlipNameCandidates("読失敗の客", 0, 50);
        assertThat(candidates.totalCount()).isEqualTo(1);
        assertThat(candidates.data().get(0).getId()).isEqualTo(c.getId());
        assertThat(candidates.data().get(0).getPlateHistory()).isNull();
    }
}
