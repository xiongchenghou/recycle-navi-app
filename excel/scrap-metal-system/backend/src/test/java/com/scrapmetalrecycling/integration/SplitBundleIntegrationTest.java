package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.service.SlipContinuationService;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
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
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 拆単の束（V138）を実 DB で端から端まで: 建単の検証・顧客と種別の固定（409）・束の承担者と合計・紙は 1 枚ずつ・
 * 台帳の 1 万円判断が束合計で読まれる（作廃で追随）・無 key の伝票は従来どおり。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 拆単の束（実 DB）")
class SplitBundleIntegrationTest {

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
    @Autowired SlipContinuationService continuations;
    @Autowired SlipLegalLedgerService ledger;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;

    private Customer customer(String name) {
        Customer c = new Customer();
        c.setName(name);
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
        req.setSplitGroupKey(key);
        req.setSplitOriginKey(origin);
        return req;
    }
    private CreateSlipRequest purchase(Customer c, long unitPrice, UUID key) { return request(c, unitPrice, key, null, "PURCHASE"); }

    private long highTotal() {
        return ledger.complianceGap(LocalDate.now(JstBusinessDate.ZONE)).highValueTotal();
    }

    @Test
    @DisplayName("同じ key・同じ客・同じ種別なら束に入る。束の合計と承担者（最初に保存した未作廃の 1 枚）は後端が出す")
    void sameKeySameCustomerFormsABundleWithACarrier() {
        Customer c = customer("拆単A");
        UUID key = UUID.randomUUID();
        SlipDTO first = slipService.create(purchase(c, 300, key));
        SlipDTO second = slipService.create(purchase(c, 400, key));
        assertThat(first.getSplitGroupKey()).isEqualTo(key);
        var bundle = continuations.splitBundleOf(second.getId()).orElseThrow();
        assertThat(bundle.slips()).extracting(SlipContinuationService.SplitSlip::id).containsExactly(first.getId(), second.getId());
        assertThat(bundle.groupTotal()).isEqualByComparingTo(first.getTotalAmount().add(second.getTotalAmount()));
        assertThat(bundle.stampCarrierSlipId()).isEqualTo(first.getId());
    }

    @Test
    @DisplayName("異なる客・異なる種別・散客（customer_id なし）・続単との併用は拒否する")
    void rejectsDifferentCustomerTypeNoCustomerAndContinuationMix() {
        Customer a = customer("拆単B1");
        Customer b = customer("拆単B2");
        UUID key = UUID.randomUUID();
        slipService.create(purchase(a, 300, key));
        assertThatThrownBy(() -> slipService.create(purchase(b, 300, key))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> slipService.create(request(a, 300, key, null, "SALE"))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> slipService.create(purchase(null, 300, UUID.randomUUID()))).isInstanceOf(IllegalArgumentException.class);
        CreateSlipRequest mix = purchase(a, 300, UUID.randomUUID());
        mix.setContinuationOfSlipId(1L);
        assertThatThrownBy(() -> slipService.create(mix)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("束の成員は顧客も種別も変えられない（409）。同じ客のままの更新は通る。鍵なしの伝票は従来どおり変えられる")
    void bundleMembersAreLockedToTheirCustomerAndType() {
        Customer a = customer("拆単C1");
        Customer other = customer("拆単C2");
        UUID key = UUID.randomUUID();
        SlipDTO member = slipService.create(purchase(a, 300, key));
        CreateSlipRequest changeCustomer = purchase(other, 300, null);
        assertThatThrownBy(() -> slipService.update(member.getId(), changeCustomer)).isInstanceOf(IllegalStateException.class);
        CreateSlipRequest changeType = request(a, 300, null, null, "SALE");
        assertThatThrownBy(() -> slipService.update(member.getId(), changeType)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> slipService.correctSlipType(member.getId(), "SALE", null, "訂正者")).isInstanceOf(IllegalStateException.class);
        var batch = slipService.correctSlipTypeBatch(List.of(member.getId()), "SALE", "訂正者");
        assertThat(batch).hasSize(1);
        assertThat(batch.getFirst().ok()).isFalse();
        assertThat(batch.getFirst().message()).contains("分けた伝票の束");
        assertThat(jdbc.queryForObject("SELECT slip_type FROM slips WHERE id = ?", String.class, member.getId())).isEqualTo("PURCHASE");
        // 同じ客のままの更新は通る
        slipService.update(member.getId(), purchase(a, 350, null));
        // 鍵なしの伝票は従来どおり顧客を変えられる
        SlipDTO plain = slipService.create(purchase(a, 300, null));
        slipService.update(plain.getId(), purchase(other, 300, null));
        assertThat(jdbc.queryForObject("SELECT customer_id FROM slips WHERE id = ?", Long.class, plain.getId())).isEqualTo(other.getId());
    }

    @Test
    @DisplayName("「別のお客様」の標签が同じ客で保存されたら自動で元の束へ入る。別の客なら独立")
    void originKeyJoinsOnlyWhenTheCustomerIsTheSame() {
        Customer a = customer("拆単D1");
        Customer other = customer("拆單D2");
        UUID key = UUID.randomUUID();
        slipService.create(purchase(a, 300, key));
        SlipDTO joined = slipService.create(request(a, 300, null, key, "PURCHASE"));
        assertThat(joined.getSplitGroupKey()).isEqualTo(key);
        assertThat(joined.getJoinedSplitGroup()).isTrue();
        SlipDTO independent = slipService.create(request(other, 300, null, key, "PURCHASE"));
        assertThat(independent.getSplitGroupKey()).isNull();
        assertThat(independent.getJoinedSplitGroup()).isNull();
        assertThat(slipService.create(request(a, 300, null, UUID.randomUUID(), "PURCHASE")).getSplitGroupKey()).isNull();
    }

    @Test
    @DisplayName("作廃すると承担者は次の最古へ移り、合計は下がる。全員作廃した後の同じ鍵は旧い束を復活させない")
    void voidingShiftsTheCarrierAndTheTotal() {
        Customer c = customer("拆単E");
        UUID key = UUID.randomUUID();
        SlipDTO first = slipService.create(purchase(c, 300, key));
        SlipDTO second = slipService.create(purchase(c, 400, key));
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", first.getId());
        var bundle = continuations.splitBundleOf(second.getId()).orElseThrow();
        assertThat(bundle.slips()).hasSize(1);
        assertThat(bundle.stampCarrierSlipId()).isEqualTo(second.getId());
        assertThat(bundle.groupTotal()).isEqualByComparingTo(second.getTotalAmount());
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", second.getId());
        assertThat(continuations.splitBundleByKey(key)).isEmpty();
        SlipDTO fresh = slipService.create(purchase(c, 500, key));   // 全員作廃の鍵でも新しい束として始まる
        assertThat(continuations.splitBundleOf(fresh.getId()).orElseThrow().slips()).hasSize(1);
    }

    @Test
    @DisplayName("本票の印紙注記（裁定〔仮番・印紙注記〕）: 拆単は束合計で判定・両方の枚に刷る・作廃で外れる")
    void stampNoticeOnCustomerCopyFollowsTheSplitBundleTotal() {
        Customer c = customer("拆単印紙");
        UUID key = UUID.randomUUID();
        // 10kg × 3,000 = 30,000 円／枚 → 束 60,000
        SlipDTO first = slipService.create(purchase(c, 3000, key));
        SlipDTO second = slipService.create(purchase(c, 3000, key));
        assertThat(slipService.getPrintData(first.getId()).getStampNoticeOnCustomerCopy()).isTrue();
        assertThat(slipService.getPrintData(second.getId()).getStampNoticeOnCustomerCopy()).isTrue();

        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", second.getId());
        assertThat(slipService.getPrintData(first.getId()).getStampNoticeOnCustomerCopy())
                .as("片方を作廃したら束 3 万＝対象外").isNull();
    }

    @Test
    @DisplayName("束の紙は 1 枚ずつ: groupOf は 1 枚の束・n/N なし（7 行の続単の仕組みへ混ざらない）")
    void sheetsAreNotPrintedAsAContinuationBundle() {
        Customer c = customer("拆単F");
        UUID key = UUID.randomUUID();
        SlipDTO first = slipService.create(purchase(c, 300, key));
        SlipDTO second = slipService.create(purchase(c, 400, key));
        assertThat(continuations.groupOf(first.getId()).slips()).hasSize(1);
        assertThat(continuations.groupOf(second.getId()).slips()).hasSize(1);
        assertThat(continuations.sheetOf(first.getId())).isEmpty();
        assertThat(continuations.sheetOf(second.getId())).isEmpty();
    }

    @Test
    @DisplayName("🔴 印紙: 3 万＋3 万の束は 6 万で 1 回。1 枚作廃で最後の 1 枚は自分の 3 万に戻り印紙なし。承担者は残った枚へ移る")
    void stampFollowsTheBundleTotalWhenOneIsVoided() {
        Customer c = customer("拆単印紙");
        UUID key = UUID.randomUUID();
        SlipDTO a = slipService.create(purchase(c, 3000, key));   // 3,000 × 10kg = ¥30,000
        SlipDTO b = slipService.create(purchase(c, 3000, key));
        var both = continuations.splitBundleOf(b.getId()).orElseThrow();
        assertThat(both.groupTotal()).isEqualByComparingTo("60000");
        assertThat(both.stampCarrierSlipId()).isEqualTo(a.getId());
        assertThat(com.scrapmetalrecycling.util.StampDutyRule.required(both.groupTotal())).isTrue();

        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", a.getId());
        var last = continuations.splitBundleOf(b.getId()).orElseThrow();
        assertThat(last.groupTotal()).isEqualByComparingTo("30000");
        assertThat(last.stampCarrierSlipId()).isEqualTo(b.getId());
        assertThat(com.scrapmetalrecycling.util.StampDutyRule.required(last.groupTotal())).isFalse();
        // 残った枚の金額は変わらない
        assertThat(jdbc.queryForObject("SELECT total_amount FROM slips WHERE id = ?", BigDecimal.class, b.getId())).isEqualByComparingTo("30000");
    }

    @Test
    @DisplayName("🔴 台帳: 同じ束は束の合計で判断・別の名義（別の鍵）は自分の金額。1 枚作廃で最後の 1 枚は自分の金額に戻り、作廃の枚は判断の母数から外れる")
    void ledgerJudgmentByHolderAndAfterVoid() {
        Customer c = customer("拆単台帳");
        UUID key = UUID.randomUUID();
        SlipDTO a = slipService.create(purchase(c, 600, key));
        SlipDTO b = slipService.create(purchase(c, 700, key));
        SlipDTO other = slipService.create(purchase(customer("拆単台帳別"), 700, UUID.randomUUID()));
        assertThat(judgmentOf(a)).isEqualTo(13000L);
        assertThat(judgmentOf(b)).isEqualTo(13000L);
        assertThat(judgmentOf(other)).isEqualTo(7000L);

        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", a.getId());
        assertThat(judgmentOf(b)).isEqualTo(7000L);
        // 台帳の「金額」列は本張の金額のまま（束の合計を書かない）
        assertThat(jdbc.queryForObject("SELECT total_amount FROM slip_legal_ledger WHERE slip_id = ?", BigDecimal.class, b.getId())).isEqualByComparingTo("7000");
    }

    @Test
    @DisplayName("🔴 台帳の 1 万円判断: 6,000＋6,000 の同束は 2 件とも「1 万円以上」。無 key／別々の客なら 0 件。作廃で追随。金額列は本張のまま")
    void ledgerThresholdReadsTheBundleTotal() {
        long before = highTotal();
        Customer c = customer("拆単G");
        UUID key = UUID.randomUUID();
        SlipDTO a = slipService.create(purchase(c, 600, key));    // 600 × 10kg = ¥6,000
        SlipDTO b = slipService.create(purchase(c, 600, key));
        assertThat(a.getTotalAmount()).isEqualByComparingTo("6000");
        assertThat(highTotal() - before).isEqualTo(2);
        // 台帳の「金額」列は本張の真実の金額のまま
        assertThat(jdbc.queryForObject("SELECT total_amount FROM slip_legal_ledger WHERE slip_id = ?", java.math.BigDecimal.class, a.getId()))
                .isEqualByComparingTo("6000");
        // 束の鍵は台帳行に不変の控えとして残る
        assertThat(jdbc.queryForObject("SELECT split_group_key FROM slip_legal_ledger WHERE slip_id = ?", UUID.class, a.getId())).isEqualTo(key);
        // 作廃で束合計が 6,000 に下がれば、残りの 1 件は 1 万円未満へ戻る（追随）
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", b.getId());
        assertThat(highTotal() - before).isZero();
        // 無 key の同額 2 枚・別々の客の 2 枚は従来どおり「1 万円未満」
        Customer other = customer("拆単G2");
        slipService.create(purchase(other, 600, null));
        slipService.create(purchase(other, 600, null));
        assertThat(highTotal() - before).isZero();
    }

    @Test
    @DisplayName("台帳を作り直しても（upsert の再実行）束の鍵は残る")
    void theLedgerKeySurvivesARebuild() {
        Customer c = customer("拆単H");
        UUID key = UUID.randomUUID();
        SlipDTO a = slipService.create(purchase(c, 300, key));
        ledger.upsertFor(a.getId(), SlipLegalLedgerService.Origin.WEB, "再作成");
        assertThat(jdbc.queryForObject("SELECT split_group_key FROM slip_legal_ledger WHERE slip_id = ?", UUID.class, a.getId())).isEqualTo(key);
    }

    @Test
    @DisplayName("元の束の成員が全員作廃されていたら（自動入束の判断の瞬間に束が消えていた）、独立の伝票として保存される（エラーにしない）")
    void originBundleVoidedAtThatMomentJustMeansIndependent() {
        Customer a = customer("拆単I");
        UUID key = UUID.randomUUID();
        SlipDTO member = slipService.create(purchase(a, 300, key));
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", member.getId());
        SlipDTO saved = slipService.create(request(a, 300, null, key, "PURCHASE"));
        assertThat(saved.getSplitGroupKey()).isNull();
        assertThat(saved.getJoinedSplitGroup()).isNull();
    }

    @Test
    @DisplayName("鍵を持つ台帳の SELECT / 集計（台帳 PDF・Excel・CSV の取数・欠け一覧・compliance）が束のあるデータで全部通る")
    void theLedgerReadersAllRunWithBundleData() {
        Customer c = customer("拆単J");
        UUID key = UUID.randomUUID();
        slipService.create(purchase(c, 600, key));
        slipService.create(purchase(c, 600, key));
        assertThat(ledger.complianceGap(LocalDate.now(JstBusinessDate.ZONE))).isNotNull();
        // 台帳の全読み手が使う判断額の列（JUDGMENT_COLUMNS）と、欠けの条件（HIGH_VALUE_MISSING_ID）を同じ表へ当てて構文・別名を確かめる
        var rows = jdbc.queryForList("SELECT slip_no, " + com.scrapmetalrecycling.service.LegalLedgerPdfService.JUDGMENT_COLUMNS
                + " FROM slip_legal_ledger WHERE split_group_key = ?", key);
        assertThat(rows).hasSize(2);
        rows.forEach(r -> assertThat(((Number) r.get("judgment_amount")).longValue()).isEqualTo(12000L));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger WHERE split_group_key = ? AND "
                + SlipLegalLedgerService.HIGH_VALUE_MISSING_ID, Integer.class, key)).isEqualTo(2);
    }

    @Test
    @DisplayName("台帳の行ごとの古物判定（PDF・Excel・CSV 共通の antiqueLaw）: 6k+6k の同束は両行とも要対応、鍵なしの 6k は対象外")
    void exportRowAntiqueVerdictReadsBundleTotal() {
        Customer c = customer("拆単K");
        UUID key = UUID.randomUUID();
        SlipDTO a = slipService.create(purchase(c, 600, key));
        SlipDTO b = slipService.create(purchase(c, 600, key));
        SlipDTO solo = slipService.create(purchase(customer("拆単L"), 600, null));
        for (SlipDTO s : List.of(a, b, solo)) {
            Map<String, Object> row = jdbc.queryForMap("SELECT item_summary, total_amount, id_doc_expiry_state, antique_check_method, "
                    + "counterparty_kind, counterparty_age, origin, " + com.scrapmetalrecycling.service.LegalLedgerPdfService.JUDGMENT_COLUMNS
                    + " FROM slip_legal_ledger WHERE slip_no = ?", s.getSlipNo());
            var verdict = com.scrapmetalrecycling.service.LegalLedgerPdfService.antiqueLaw(row);
            if (s == solo) {
                assertThat(verdict.label()).as("鍵なし 6k は 1 万円未満").isEqualTo(com.scrapmetalrecycling.util.LedgerLawJudgment.NOT_APPLICABLE);
            } else {
                assertThat(verdict.alarming()).as("同束の 6k は束合計 1.2 万円で要対応（証明書なし）").isTrue();
            }
        }
    }

    private long judgmentOf(SlipDTO s) {
        return jdbc.queryForObject("SELECT " + SlipLegalLedgerService.JUDGMENT_AMOUNT_SQL
                + " FROM slip_legal_ledger WHERE slip_id = ?", Long.class, s.getId());
    }

    @Test
    @DisplayName("続き伝票の束も台帳の 1 万円判断は束合計（大王 09-27・10-07）: 8k＋7k は両方要対応・単独の 7k は対象外・作廃で追随")
    void continuationBundleIsJudgedByBundleTotal() {
        Customer c = customer("続単A");
        SlipDTO head = slipService.create(purchase(c, 800, null));
        SlipDTO tail = slipService.create(purchase(c, 700, null));
        jdbc.update("UPDATE slips SET continuation_of_slip_id = ? WHERE id = ?", head.getId(), tail.getId());
        SlipDTO solo = slipService.create(purchase(customer("続単B"), 700, null));

        assertThat(judgmentOf(head)).isEqualTo(15000L);
        assertThat(judgmentOf(tail)).isEqualTo(15000L);
        assertThat(judgmentOf(solo)).as("束でない伝票は本張の金額のまま").isEqualTo(7000L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger WHERE slip_id IN (?, ?, ?) AND "
                + SlipLegalLedgerService.HIGH_VALUE_MISSING_ID, Integer.class, head.getId(), tail.getId(), solo.getId())).isEqualTo(2);
        // 台帳の金額列は本張の真実の金額のまま（判断だけが束で読む）
        assertThat(jdbc.queryForObject("SELECT total_amount FROM slip_legal_ledger WHERE slip_id = ?", Long.class, tail.getId())).isEqualTo(7000L);

        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", tail.getId());
        assertThat(judgmentOf(head)).as("続きを作廃したら 1 枚目は本張だけに戻る").isEqualTo(8000L);
    }
}
