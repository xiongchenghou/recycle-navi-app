package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.SlipService;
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
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 情報未提供の差し引きを<b>実 PostgreSQL</b> で端から端まで通す（扣税）。
 *
 * <h2>mock では意味が無い 3 点</h2>
 * <ol>
 *   <li>V103 の CHECK は<b>DB だけ</b>が執行する。「引いたのに未提供と名乗っていない」行が
 *       作れないことは、実際に書いてみるまで分からない</li>
 *   <li>差し引きは<b>金額そのもの</b>を書き換える。焼かれた値を読み戻さないと確かめられない</li>
 *   <li>「印刷したら固まる」は保存を跨ぐ状態。1 トランザクション内の mock では出ない</li>
 * </ol>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=slip-deduction-test-only-secret-do-not-use",
})
@DisplayName("統合: 情報未提供の差し引き（扣税・実 DB）")
class SlipDeductionIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("slip_deduction")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired com.scrapmetalrecycling.service.CashManagementService cashService;

    /** 車号がぶつかると顧客が作れないので、1 件ごとに違う番号を配る。 */
    private static final AtomicInteger PLATE = new AtomicInteger(1000);

    private Customer customer(String name, String address, boolean salesPartner, String invoiceReg) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(String.valueOf(PLATE.incrementAndGet()));
        c.setAddress(address);
        c.setIsSalesPartner(salesPartner);
        c.setInvoiceRegistration(invoiceReg);
        customerMapper.insert(c);
        return c;
    }

    /** 明細 100kg × ¥1,500 = ¥150,000（差し引きが見える大きさ）。 */
    private CreateSlipRequest request(Customer c, Boolean apply, String reason) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("銅くず");
        item.setGrossWeight(new BigDecimal("100.0"));
        item.setUnitPrice(new BigDecimal("1500"));

        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("扣税検証操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        req.setApplyTransitionalDeduction(apply);
        req.setNotProvidedReason(reason);
        return req;
    }

    private Map<String, Object> row(Long slipId) {
        return jdbc.queryForMap(
                // ⚠️ 読みたい列は<b>全部ここに並べる</b>。queryForMap は選んでいない列を
                //    「キーごと持たない」ので、get("...") が黙って null を返し、
                //    isNull() の断言が<b>空転する</b>（実際に一度やった）
                "SELECT total_amount, tax_amount, info_provision_status, not_provided_reason, "
                        + "transitional_rate, deduction_amount, deduction_locked_at, "
                        + "printed_at, status "
                        + "FROM slips WHERE id = ?", slipId);
    }

    @Test
    @DisplayName("🔴 姓だけ・住所なしの客から、操作員が押したら実際に金額が減る")
    void pressingTheSwitchActuallyReducesWhatIsPaid() {
        Customer c = customer("田中", null, false, null);
        SlipDTO created = slipService.create(request(c, true, "CUSTOMER_REFUSED"));

        Map<String, Object> r = row(created.getId());
        BigDecimal total = (BigDecimal) r.get("total_amount");
        long deduction = ((Number) r.get("deduction_amount")).longValue();

        assertThat(r.get("info_provision_status")).isEqualTo("NOT_PROVIDED");
        assertThat(r.get("transitional_rate")).isNotNull();
        assertThat(deduction).as("差し引きが起きていない").isPositive();
        assertThat(total).as("焼かれるのは引いた後＝実際に渡す額")
                .isEqualByComparingTo(new BigDecimal("150000").subtract(new BigDecimal(deduction)));
        assertThat(total.remainder(new BigDecimal("5")))
                .as("現金で 1 円玉を出さない（5 円の倍数）").isEqualByComparingTo("0");
        assertThat(r.get("not_provided_reason")).isEqualTo("CUSTOMER_REFUSED");
    }

    @Test
    @DisplayName("🔴 押されていなければ 1 円も引かない —— ただし「未提供」は記録に残る")
    void withoutTheSwitchNothingIsDeductedButTheFactIsRecorded() {
        Customer c = customer("鈴木", null, false, null);
        SlipDTO created = slipService.create(request(c, false, null));

        Map<String, Object> r = row(created.getId());
        assertThat(r.get("info_provision_status")).isEqualTo("NOT_PROVIDED");
        assertThat(((Number) r.get("deduction_amount")).longValue()).isZero();
        assertThat(r.get("transitional_rate")).isNull();
        assertThat((BigDecimal) r.get("total_amount")).isEqualByComparingTo("150000");
    }

    @Test
    @DisplayName("氏名も住所も揃っている客は、押しても引かれない")
    void aFullyDeclaredCustomerIsNeverReduced() {
        Customer c = customer("佐藤 太郎", "東京都〇〇区1-2-3", false, null);
        SlipDTO created = slipService.create(request(c, true, "CUSTOMER_REFUSED"));

        Map<String, Object> r = row(created.getId());
        assertThat(r.get("info_provision_status")).isEqualTo("PROVIDED");
        assertThat(((Number) r.get("deduction_amount")).longValue()).isZero();
        assertThat((BigDecimal) r.get("total_amount")).isEqualByComparingTo("150000");
        assertThat(r.get("not_provided_reason"))
                .as("揃っている客に理由が残ると帳簿が読めなくなる").isNull();
    }

    @Test
    @DisplayName("🔴 買家（こちらが売る相手）は押しても引かれない")
    void salesPartnersAreNeverReduced() {
        Customer c = customer("大西", null, true, null);
        SlipDTO created = slipService.create(request(c, true, "CUSTOMER_REFUSED"));

        Map<String, Object> r = row(created.getId());
        assertThat(r.get("info_provision_status")).isEqualTo("NOT_APPLICABLE");
        assertThat(((Number) r.get("deduction_amount")).longValue()).isZero();
    }

    @Test
    @DisplayName("🔴 登録番号を持つ相手は押しても引かれない（適格請求書が出る）")
    void registeredCounterpartiesAreNeverReduced() {
        Customer c = customer("〇〇", null, false, "T1234567890123");
        SlipDTO created = slipService.create(request(c, true, "CUSTOMER_REFUSED"));

        Map<String, Object> r = row(created.getId());
        assertThat(r.get("info_provision_status")).isEqualTo("NOT_APPLICABLE");
        assertThat(((Number) r.get("deduction_amount")).longValue()).isZero();
    }

    @Test
    @DisplayName("🔴 印刷したら固まる。印刷取消でも降りない（裁定 61-2）")
    void theDecisionFreezesOnPrintAndNeverThaws() {
        Customer c = customer("高橋", null, false, null);
        SlipDTO created = slipService.create(request(c, true, "CUSTOMER_REFUSED"));

        assertThat(row(created.getId()).get("deduction_locked_at"))
                .as("保存しただけでは固まらない").isNull();

        slipService.markAsPrinted(created.getId(), null);
        // ⚠️ queryForMap は java.sql.Timestamp を返す。LocalDateTime へ素で cast すると落ちる
        Object locked = row(created.getId()).get("deduction_locked_at");
        assertThat(locked).as("印刷で固まっていない").isNotNull();

        slipService.cancelPrint(created.getId());
        Map<String, Object> after = row(created.getId());
        assertThat(after).as("読みたい列が SELECT に並んでいない＝断言が空転する")
                .containsKeys("printed_at", "deduction_locked_at", "status");
        assertThat(after.get("status")).as("印刷取消は効いている").isEqualTo("SAVED");
        // 🔴 <b>ここがこの機能の要</b>: 印刷取消で printed_at は<b>戻る</b>が、
        //    差し引きの固めは<b>戻らない</b>。この 2 つが同じ動きをするなら専用の列は要らない。
        //    ⚠️ printed_at が戻るようになったのは 2026-09-17 の別便（c1ac9d96・MyBatis Plus の
        //    updateById が null 欄を UPDATE 文へ載せていなかった既存不具合の修正）。
        //    それより前は戻らなかったので、この断言は当時は書けなかった。
        assertThat(after.get("printed_at")).as("印刷取消で印刷の印は戻る").isNull();
        assertThat(after.get("deduction_locked_at"))
                .as("🔴 印刷取消で固めが降りたら、紙と現金箱と帳簿が食い違う")
                .isEqualTo(locked);
    }

    @Test
    @DisplayName("🔴 保存済みの伝票を直しても差し引きが効く（画面は 2 度目以降こちらを通る）")
    void updatingASavedSlipStillAppliesTheSwitch() {
        Customer c = customer("渡辺", null, false, null);
        SlipDTO created = slipService.create(request(c, false, null));
        assertThat(((Number) row(created.getId()).get("deduction_amount")).longValue())
                .as("前提: この時点ではまだ引いていない").isZero();

        // 画面の動き: 保存 → 客と話す → 小札を押す → もう一度保存（＝ update）
        slipService.update(created.getId(), request(c, true, "NO_ID_ON_HAND"));

        Map<String, Object> r = row(created.getId());
        long deduction = ((Number) r.get("deduction_amount")).longValue();
        assertThat(deduction).as("🔴 update に接いでいないと、画面の小札は永久に届かない").isPositive();
        assertThat(r.get("info_provision_status")).isEqualTo("NOT_PROVIDED");
        assertThat(r.get("not_provided_reason")).isEqualTo("NO_ID_ON_HAND");
        assertThat((BigDecimal) r.get("total_amount"))
                .isEqualByComparingTo(new BigDecimal("150000").subtract(new BigDecimal(deduction)));
    }

    @Test
    @DisplayName("🔴 何度保存し直しても二重には引かない（合計は明細から立て直してから引く）")
    void repeatedSavesNeverDeductTwice() {
        Customer c = customer("中村", null, false, null);
        SlipDTO created = slipService.create(request(c, true, "CANNOT_WRITE"));
        BigDecimal once = (BigDecimal) row(created.getId()).get("total_amount");

        slipService.update(created.getId(), request(c, true, "CANNOT_WRITE"));
        slipService.update(created.getId(), request(c, true, "CANNOT_WRITE"));

        assertThat((BigDecimal) row(created.getId()).get("total_amount"))
                .as("保存のたびに減っていく").isEqualByComparingTo(once);
    }

    @Test
    @DisplayName("🔴 押したのを取り消せる（印刷前なら元の額へ戻る）")
    void theOperatorCanTakeItBackBeforePrinting() {
        Customer c = customer("小林", null, false, null);
        SlipDTO created = slipService.create(request(c, true, "CUSTOMER_REFUSED"));
        assertThat(((Number) row(created.getId()).get("deduction_amount")).longValue()).isPositive();

        slipService.update(created.getId(), request(c, false, null));

        Map<String, Object> r = row(created.getId());
        assertThat(((Number) r.get("deduction_amount")).longValue()).isZero();
        assertThat((BigDecimal) r.get("total_amount")).isEqualByComparingTo("150000");
        assertThat(r.get("info_provision_status"))
                .as("引かなくても「未提供だった」事実は残る").isEqualTo("NOT_PROVIDED");
    }

    @Test
    @DisplayName("🔴 画面が「固まっているか」を読める（DTO に載っていないと押せない釦を出す）")
    void theScreenCanTellWhetherTheDecisionIsFrozen() {
        Customer c = customer("加藤", null, false, null);
        SlipDTO created = slipService.create(request(c, true, "CUSTOMER_OTHER"));

        SlipDTO before = slipService.getById(created.getId());
        assertThat(before.getInfoProvisionStatus()).isEqualTo("NOT_PROVIDED");
        assertThat(before.getNotProvidedReason()).isEqualTo("CUSTOMER_OTHER");
        assertThat(before.getTransitionalRate()).isNotNull();
        assertThat(before.getDeductionAmount()).isNotNull().isPositive();
        assertThat(before.getDeductionLockedAt()).as("まだ動かせる").isNull();

        slipService.markAsPrinted(created.getId(), null);

        assertThat(slipService.getById(created.getId()).getDeductionLockedAt())
                .as("🔴 これが載っていないと、画面は灰色にすべき小札を押せる顔で出す").isNotNull();
    }

    @Test
    @DisplayName("🔴 顧客の累計は「実際に渡した額」で積む（作廃で綺麗に 0 へ戻る）")
    void customerTotalsUseTheAmountActuallyPaid() {
        Customer c = customer("山本", null, false, null);
        SlipDTO created = slipService.create(request(c, true, "CUSTOMER_REFUSED"));

        BigDecimal burned = (BigDecimal) row(created.getId()).get("total_amount");
        assertThat(customerTotal(c.getId()))
                .as("明細の和（¥150,000）を積むと、渡していない額が累計に残る")
                .isEqualByComparingTo(burned);

        slipService.delete(created.getId(), "扣税の検証", "扣税検証操作員");

        assertThat(customerTotal(c.getId()))
                .as("🔴 足す側と戻す側の出どころが違うと、作廃のたびに差が積み残る")
                .isEqualByComparingTo("0");
    }

    @Test
    @DisplayName("🔴 出納帳の行が「なぜ少ないか」を持って帰る（貸方は引いた後のまま）")
    void theLedgerRowCarriesTheAdjustment() {
        Customer c = customer("斎藤", null, false, null);
        SlipDTO created = slipService.create(request(c, true, "CUSTOMER_REFUSED"));
        BigDecimal burned = (BigDecimal) row(created.getId()).get("total_amount");

        cashService.confirmSlipToLedgerDetailed(created.getId());

        var entries = cashService.getLedgerEntriesByRange(
                java.time.LocalDate.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE).minusDays(1),
                java.time.LocalDate.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE).plusDays(1));
        var mine = entries.stream().filter(e -> created.getId().equals(e.getSlipId())).findFirst();

        assertThat(mine).as("記帳した行が出納帳に居る（母数）").isPresent();
        assertThat(mine.get().getAmount())
                .as("🔴 貸方は<b>引いた後</b>のまま。ここが動くと現金箱と合わなくなる")
                .isEqualByComparingTo(burned);
        assertThat(mine.get().getDeductionAmount())
                .as("🔴 充填していないと、帳簿は「なぜ帳簿価額より少ないか」を言えない")
                .isNotNull().isPositive();
        assertThat(mine.get().getTransitionalRate()).isNotNull();
        assertThat(mine.get().getInfoProvisionStatus()).isEqualTo("NOT_PROVIDED");
    }

    private BigDecimal customerTotal(Long customerId) {
        BigDecimal v = jdbc.queryForObject(
                "SELECT COALESCE(total_amount, 0) FROM customers WHERE id = ?",
                BigDecimal.class, customerId);
        return v == null ? BigDecimal.ZERO : v;
    }

    @Test
    @DisplayName("🔴 DB が「引いたのに未提供と名乗っていない」行を拒む（V103 の CHECK）")
    void theDatabaseRefusesADeductionWithoutTheStatus() {
        Customer c = customer("伊藤", null, false, null);
        SlipDTO created = slipService.create(request(c, false, null));

        assertThat(org.assertj.core.api.Assertions.catchThrowable(() ->
                jdbc.update("UPDATE slips SET deduction_amount = 2635, transitional_rate = 80, "
                        + "info_provision_status = 'PROVIDED' WHERE id = ?", created.getId())))
                .as("提供済みの客から引いた記録が作れてしまう")
                .isNotNull();
    }
}
