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
 * 変異検査（訂単線）で生き残った箇所を固める。土台は SlipPlateCandidatesHideNoDocIndividualIntegrationTest と同じ。
 * 🔴 開単の車号候補に「証件の写し（画像）を 1 枚も持たない個人」を出さない（大王 2026-10-22・裁定 107）。
 * 「没有图片就当失败的，全部删除或者隐藏，不要让我查出来」→ 問答卡: 個人だけ隠す（法人・売り先は今まで通り）／
 * 消さずに隠すだけ（顧客管理・他の経路では今まで通り引ける）。実 DB で通す。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 開単の車号候補（変異検査で生き残った箇所・実 DB）")
class SlipPlateCandidatesMutationIntegrationTest {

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

    private void slip(Customer c, long slipNo, String plate, String type) {
        jdbc.update("INSERT INTO slips (slip_no, transaction_date, customer_id, customer_name, plate_no, operator_name, "
                + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, created_at) "
                + "VALUES (?, CURRENT_TIMESTAMP, ?, ?, ?, '架空 操作員', 10, 1000, 91, ?, 'PRINTED', 'CASH', CURRENT_TIMESTAMP)",
                slipNo, c.getId(), c.getName(), plate, type);
    }

    @Test
    @DisplayName("販売の実績がある個人（売り先の実態）は、証件画像が無くても隠さない")
    void individualWithSalesIsNotHidden() {
        Customer seller = customer("販売実績の個人", "7850", "INDIVIDUAL", null);
        slip(seller, 97850, "7850", "SALE");
        Customer plain = customer("実績なしの個人", "7850", "INDIVIDUAL", null);
        List<Long> slip = ids(customerService.searchSlipPlateCandidates("7850"));
        assertThat(slip).contains(seller.getId());
        assertThat(slip).as("陽性対照: 販売の無い個人は隠す").doesNotContain(plain.getId());
    }

    @Test
    @DisplayName("画像バイトを持たない写し（image_bytes が 0 バイト）しか無い個人は、画像の無い個人として隠す")
    void emptyImageBytesCountAsNoImage() {
        Customer empty = customer("空の写し", "7851", "INDIVIDUAL", null);
        jdbc.update("INSERT INTO customer_id_documents(customer_id, side, doc_type, mime, byte_size, sha256, image_bytes, source, ocr_status, created_at) "
                + "VALUES (?, 'FRONT', 'DRIVERS_LICENSE', 'image/png', 1, ?, ?, 'COUNTER', 'DONE', CURRENT_TIMESTAMP)",
                empty.getId(), "0".repeat(64), new byte[0]);
        Customer real = customer("中身のある写し", "7851", "INDIVIDUAL", null);
        doc(real, "FRONT", new byte[] {1});
        List<Long> slip = ids(customerService.searchSlipPlateCandidates("7851"));
        assertThat(slip).doesNotContain(empty.getId());
        assertThat(slip).contains(real.getId());
    }

    @Test
    @DisplayName("車号で引いたら、その車号で伝票を切った客が一番上（切ったことの無い客は後ろ）")
    void slipUserOfThePlateComesFirst() {
        Customer never = customer("切ったこと無し", "7852", "CORPORATE", null);
        Customer user = customer("この車で切った", "7852", "CORPORATE", null);
        slip(user, 97852, "7852", "PURCHASE");
        // 来店（別の車号の伝票 2 枚）も取引回数も切ったこと無しの方が多い＝来店先験・SQL の並びだけなら下の客が先に来る
        slip(never, 97855, "7859", "PURCHASE");
        slip(never, 97856, "7859", "PURCHASE");
        jdbc.update("UPDATE customers SET total_transactions = 50 WHERE id = ?", never.getId());
        jdbc.update("UPDATE customers SET total_transactions = 1 WHERE id = ?", user.getId());
        List<Long> slip = ids(customerService.searchSlipPlateCandidates("7852"));
        assertThat(slip).containsExactly(user.getId(), never.getId());
    }

    @Test
    @DisplayName("0 号で探したときは、0 号で伝票を切っただけの客を足さない（0 号は档案だけ・大王 2026-11-06）")
    void plateZeroDoesNotAddSlipUsers() {
        Customer c = customer("0号で来た法人", "7853", "CORPORATE", null);
        slip(c, 97853, "0", "PURCHASE");
        slip(c, 97854, "7854", "PURCHASE");
        assertThat(ids(customerService.searchByPlateNo("0"))).doesNotContain(c.getId());
        assertThat(ids(customerService.searchByPlateNo("7854"))).as("陽性対照: 0 以外の車号なら伝票から足す").contains(c.getId());
    }
}
