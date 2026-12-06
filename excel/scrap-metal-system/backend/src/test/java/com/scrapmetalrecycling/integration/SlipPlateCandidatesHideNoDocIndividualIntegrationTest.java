package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CustomerService;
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

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 開単の車号候補に「証件の写し（画像）を 1 枚も持たない個人」を出さない（大王 2026-10-22・裁定 107）。
 * 「没有图片就当失败的，全部删除或者隐藏，不要让我查出来」→ 問答卡: 個人だけ隠す（法人・売り先は今まで通り）／
 * 消さずに隠すだけ（顧客管理・他の経路では今まで通り引ける）。実 DB で通す。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 開単の車号候補は証件画像の無い個人を出さない（実 DB）")
class SlipPlateCandidatesHideNoDocIndividualIntegrationTest {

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
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private Customer customer(String name, String plate, String kind, Boolean salesPartner) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(plate);
        c.setCustomerKind(kind);
        c.setIsSalesPartner(salesPartner);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    private void doc(Customer c, String side, byte[] image) {
        jdbc.update("INSERT INTO customer_id_documents(customer_id, side, doc_type, mime, byte_size, sha256, image_bytes, source, ocr_status, created_at) "
                + "VALUES (?, ?, 'DRIVERS_LICENSE', 'image/png', ?, ?, ?, 'COUNTER', 'DONE', CURRENT_TIMESTAMP)",
                c.getId(), side, image.length, "0".repeat(64), image);
    }

    private static List<Long> ids(List<CustomerDTO> list) {
        return list.stream().map(CustomerDTO::getId).toList();
    }

    @Test
    @DisplayName("78 の形: 画像の無い個人 2 人は消え、法人・売り先・画像のある個人は残る")
    void hidesOnlyIndividualsWithoutImages() {
        Customer kinmochi = customer("近持", "7801", null, null);
        Customer mishina = customer("三科", "7801", "INDIVIDUAL", null);
        Customer scanned = customer("読取済", "7801", null, null);
        doc(scanned, "BACK", new byte[] {1});
        Customer company = customer("サポートリンク", "7801", "CORPORATE", null);
        Customer buyer = customer("売り先個人", "7801", "INDIVIDUAL", true);

        List<Long> slip = ids(customerService.searchSlipPlateCandidates("7801"));
        assertThat(slip).doesNotContain(kinmochi.getId(), mishina.getId());
        assertThat(slip).contains(scanned.getId(), company.getId(), buyer.getId());

        // 他の経路（伝票の控え照合・作成競合の回復・顧客管理）は今まで通り全員引ける＝消していない
        assertThat(ids(customerService.searchByPlateNo("7801")))
                .contains(kinmochi.getId(), mishina.getId(), scanned.getId(), company.getId(), buyer.getId());
    }

    @Test
    @DisplayName("🔴 開単の入口: 档案 4298 の個人が 2026 で来たら 2026 で引ける（大王 2026-11-04・証件ありなら出る／無ければ 107 のまま隠す）")
    void slipCandidatesFindIndividualByPlateOtherThanArchive() {
        Customer c = customer("複数台の個人", "7803", "INDIVIDUAL", null);
        jdbc.update("INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, operator_name, "
                + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at) "
                + "VALUES (97803, CURRENT_TIMESTAMP, ?, '複数台の個人', '7804', '架空 操作員', 10, 1000, 91, "
                + " 'PURCHASE', 'PRINTED', 'CASH', CURRENT_TIMESTAMP)", c.getId());
        assertThat(ids(customerService.searchSlipPlateCandidates("7804"))).as("証件なしは 107 のまま隠す").doesNotContain(c.getId());

        doc(c, "FRONT", new byte[] {1});
        assertThat(ids(customerService.searchSlipPlateCandidates("7804"))).contains(c.getId());
        assertThat(ids(customerService.searchSlipPlateCandidates("7803"))).as("陽性対照: 档案の車号でも出る").contains(c.getId());
    }

    @Test
    @DisplayName("🔴 候補にも探した車号を返す: 伝票で当たった客・合併前の档案の車号で当たった客（大王 2026-11-04「查谁你就出谁」）")
    void candidatesCarryTheSearchedPlate() {
        Customer bySlip = customer("候補伝票", "7805", "CORPORATE", null);
        jdbc.update("INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, operator_name, "
                + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at) "
                + "VALUES (97805, CURRENT_TIMESTAMP, ?, '候補伝票', '7806', '架空 操作員', 10, 1000, 91, "
                + " 'PURCHASE', 'PRINTED', 'CASH', CURRENT_TIMESTAMP)", bySlip.getId());
        assertThat(customerService.searchSlipPlateCandidates("7806")).filteredOn(d -> bySlip.getId().equals(d.getId()))
                .singleElement().extracting(CustomerDTO::getSlipPlateNo).isEqualTo("7806");

        Customer byFormer = customer("候補旧車号", "7807", "CORPORATE", null);
        jdbc.update("INSERT INTO customer_former_identities (customer_id, source_customer_id, former_name, former_plate_no) VALUES (?, ?, '旧名', '7808')",
                byFormer.getId(), byFormer.getId());
        assertThat(customerService.searchSlipPlateCandidates("7808")).filteredOn(d -> byFormer.getId().equals(d.getId()))
                .singleElement().extracting(CustomerDTO::getSlipPlateNo).isEqualTo("7808");
    }

    @Test
    @DisplayName("档案の車号が空で伝票の車号だけで当たる個人（Q-29 経路）も、画像が無ければ出さない")
    void hidesBlankPlateSlipHitsToo() {
        Customer c = customer("伝票だけ", null, null, null);
        jdbc.update("INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, operator_name, "
                + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at) "
                + "VALUES (97802, CURRENT_TIMESTAMP, ?, '伝票だけ', '7802', '架空 操作員', 10, 1000, 91, "
                + " 'PURCHASE', 'PRINTED', 'CASH', CURRENT_TIMESTAMP)", c.getId());
        assertThat(ids(customerService.searchByPlateNo("7802"))).as("陽性対照: 旗なしなら出る").contains(c.getId());
        assertThat(ids(customerService.searchSlipPlateCandidates("7802"))).doesNotContain(c.getId());

        doc(c, "FRONT", new byte[] {1});
        assertThat(ids(customerService.searchSlipPlateCandidates("7802"))).as("証件を読めば候補に戻る").contains(c.getId());
    }

    @Test
    @DisplayName("名前検索（開単だけ旗あり）: 画像の無い個人は消え、法人・画像のある個人は残る／旗なしは全員")
    void nameSearchHidesTheSameIndividuals() {
        Customer noDoc = customer("名検甲 無画像", null, "INDIVIDUAL", null);
        Customer scanned = customer("名検甲 読取済", null, null, null);
        doc(scanned, "FRONT", new byte[] {1});
        Customer company = customer("名検甲 株式会社", null, "CORPORATE", null);

        CustomerService.SlipNameCandidates slip = customerService.searchSlipNameCandidates("名検甲", 0, 50);
        assertThat(ids(slip.data())).doesNotContain(noDoc.getId()).contains(scanned.getId(), company.getId());
        assertThat(slip.totalCount()).as("件数は隠した後の数").isEqualTo(2);
        assertThat(ids(customerService.searchByNamePaged("名検甲", 0, 50)))
                .as("顧客管理などの旗なし経路は全員").contains(noDoc.getId(), scanned.getId(), company.getId());
    }

    private void slipFor(Customer c, long slipNo, String plate, String region, String status, boolean test) {
        jdbc.update("INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, plate_region, operator_name, "
                + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, is_test, created_at) "
                + "VALUES (?, CURRENT_TIMESTAMP, ?, ?, ?, ?, '架空 操作員', 10, 1000, 91, 'PURCHASE', ?, 'CASH', ?, CURRENT_TIMESTAMP)",
                slipNo, c.getId(), c.getName(), plate, region, status, test);
    }

    @Test
    @DisplayName("🔴 名前で探した候補は開いた車を持つ（档案の車も・作廃とテストと 0 号は数えない・大王 2026-11-04）")
    void nameCandidatesCarryTheCarsHeCameWith() {
        Customer c = customer("名検丙 複数台", "7811", "CORPORATE", null);
        slipFor(c, 97811, "7812", "足立", "PRINTED", false);
        slipFor(c, 97812, "7812", "足立", "PRINTED", false);
        slipFor(c, 97813, "7813", "作廃", "VOID", false);
        slipFor(c, 97814, "7814", "テスト", "PRINTED", true);
        slipFor(c, 97815, "0", "", "PRINTED", false);

        CustomerDTO hit = customerService.searchSlipNameCandidates("名検丙", 0, 50).data().get(0);
        assertThat(hit.getPlateHistory()).extracting(com.scrapmetalrecycling.dto.PlateHistoryEntry::getPlateNo)
                .containsExactly("7812", "7811");
        assertThat(hit.getPlateHistory().get(0).getUseCount()).isEqualTo(2);
        assertThat(hit.getPlateHistory().get(0).getPlateRegion()).isEqualTo("足立");
        assertThat(hit.getPlateHistory().get(0).getLastUsedAt()).hasSize(10);
        assertThat(hit.getPlateHistory().get(1).isRegistered()).isTrue();
        assertThat(hit.getPlateHistoryTotal()).isEqualTo(2);

        assertThat(customerService.searchByNamePaged("名検丙", 0, 50).get(0).getPlateHistory())
                .as("開単以外の経路は今まで通り").isNull();
    }

    @Test
    @DisplayName("開いた車は 1 客 50 台まで（総数は別に返す）")
    void plateHistoryIsCapped() {
        Customer c = customer("名検丁 大量", null, "CORPORATE", null);
        for (int i = 0; i < 53; i++) slipFor(c, 97900 + i, String.valueOf(7000 + i), "", "PRINTED", false);
        CustomerDTO hit = customerService.searchSlipNameCandidates("名検丁", 0, 50).data().get(0);
        assertThat(hit.getPlateHistory()).hasSize(50);
        assertThat(hit.getPlateHistoryTotal()).isEqualTo(53);
    }

    @Test
    @DisplayName("名前検索の頁: 隠した後で頁に切る（最初の頁が全部隠れても該当なしにならない）")
    void nameSearchPagesAfterHiding() {
        for (int i = 0; i < 3; i++) customer("名検乙 無画像" + i, null, null, null);
        Customer a = customer("名検乙 法人A", null, "CORPORATE", null);
        Customer b = customer("名検乙 法人B", null, "CORPORATE", null);
        Customer c = customer("名検乙 法人C", null, "CORPORATE", null);

        CustomerService.SlipNameCandidates first = customerService.searchSlipNameCandidates("名検乙", 0, 2);
        CustomerService.SlipNameCandidates second = customerService.searchSlipNameCandidates("名検乙", 1, 2);
        assertThat(first.totalCount()).isEqualTo(3);
        assertThat(first.data()).hasSize(2);
        assertThat(second.data()).hasSize(1);
        assertThat(ids(first.data())).doesNotContainAnyElementsOf(ids(second.data()));
        assertThat(java.util.stream.Stream.concat(ids(first.data()).stream(), ids(second.data()).stream()).toList())
                .containsExactlyInAnyOrder(a.getId(), b.getId(), c.getId());
    }
}
