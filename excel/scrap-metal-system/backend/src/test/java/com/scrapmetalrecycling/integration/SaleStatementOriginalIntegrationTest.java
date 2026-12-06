package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.SaleRecordHistoryService;
import com.scrapmetalrecycling.service.SaleStatementOriginalService;
import com.scrapmetalrecycling.service.SaleStatementOriginalService.Meta;
import com.scrapmetalrecycling.service.SaleStatementOriginalService.Upload;
import com.scrapmetalrecycling.service.SalesInspectionService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.Sha256;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.Base64;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 仕切書の原本（V207〔仮番〕）を実 DB で。保存したら変えられない・消せない（trigger）・同じファイルは 1 回だけ・
 * 取り下げは理由つきで一度だけ・差し替えは旧い 1 枚を残す・伝票へ結ぶので仕切の鍵が変わっても付いて行く。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 仕切書の原本（実 DB）")
class SaleStatementOriginalIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired SaleStatementOriginalService originals;
    @Autowired SalesInspectionService inspection;
    @Autowired SaleRecordHistoryService history;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired TransactionTemplate tx;

    private Customer buyer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    private long sale(Customer c) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("原本テスト新断");
        item.setGrossWeight(new BigDecimal("5200"));
        item.setEmptyWeight(new BigDecimal("3000"));
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal("50"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now(JstBusinessDate.ZONE).toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setOperatorName("開単担当");
        req.setSlipType("SALE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        SlipDTO s = slipService.create(req);
        return s.getId();
    }

    /** 中身が 1 枚ずつ違う PDF（先頭は %PDF-） */
    private static byte[] pdf(String body) {
        return ("%PDF-1.7\n" + body).getBytes(StandardCharsets.UTF_8);
    }

    private static Upload upload(String name, byte[] bytes) {
        return new Upload(name, "application/pdf", Base64.getEncoder().encodeToString(bytes), null, null);
    }

    @Test
    @DisplayName("取り込んだ 1 枚は仕切のどの伝票からも見え、中身と sha256 は保存した時のまま。一覧の応答に結びが乗る")
    void addListContentAndSheetLinks() {
        Customer c = buyer("原本 買主A");
        long s1 = sale(c), s2 = sale(c);
        byte[] bytes = pdf("page-A1");
        byte[] thumb = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, 1, 2};
        Meta m = originals.add(List.of(s1, s2), new Upload("C:\\fax\\仕切書.pdf", "application/pdf",
                Base64.getEncoder().encodeToString(bytes), "image/jpeg", Base64.getEncoder().encodeToString(thumb)), "admin1");

        assertThat(m.fileName()).isEqualTo("仕切書.pdf");
        assertThat(m.sha256()).isEqualTo(Sha256.hex(bytes));
        assertThat(m.byteSize()).isEqualTo(bytes.length);
        assertThat(m.createdBy()).isEqualTo("admin1");
        for (long only : new long[]{s1, s2}) {
            List<Meta> seen = originals.list(List.of(only));
            assertThat(seen).extracting(Meta::id).containsExactly(m.id());
            assertThat(seen.get(0).thumbBase64()).isEqualTo(Base64.getEncoder().encodeToString(thumb));
            assertThat(seen.get(0).retiredAt()).isNull();
        }
        var content = originals.content(m.id());
        assertThat(content.bytes()).isEqualTo(bytes);
        assertThat(content.sha256()).isEqualTo(Sha256.hex(bytes));
        assertThat(content.mime()).isEqualTo("application/pdf");

        LocalDate today = LocalDate.now(JstBusinessDate.ZONE);
        Map<String, Object> sheet = inspection.sheet(today.atStartOfDay(), today.plusDays(1).atStartOfDay());
        @SuppressWarnings("unchecked")
        List<SaleStatementOriginalService.Link> links = (List<SaleStatementOriginalService.Link>) sheet.get("originalLinks");
        assertThat(links).contains(new SaleStatementOriginalService.Link(m.id(), s1), new SaleStatementOriginalService.Link(m.id(), s2));
    }

    @Test
    @DisplayName("🔴 DB が止める: 原本の行は消せない・中身も誰がいつも書き換えられない・結びも消せない（応用を通らない経路でも）")
    void databaseRefusesDeleteAndRewrite() {
        long s = sale(buyer("原本 買主B"));
        Meta m = originals.add(List.of(s), upload("b.pdf", pdf("page-B1")), "admin1");

        assertThatThrownBy(() -> jdbc.update("DELETE FROM sale_statement_originals WHERE id=?", m.id()))
                .hasMessageContaining("削除できません");
        assertThatThrownBy(() -> jdbc.update("UPDATE sale_statement_originals SET content=? WHERE id=?", pdf("forged"), m.id()))
                .hasMessageContaining("書き換えられません");
        assertThatThrownBy(() -> jdbc.update("UPDATE sale_statement_originals SET sha256=? WHERE id=?", "f".repeat(64), m.id()))
                .hasMessageContaining("書き換えられません");
        assertThatThrownBy(() -> jdbc.update("UPDATE sale_statement_originals SET created_by='other', created_at=created_at - interval '1 day' WHERE id=?", m.id()))
                .hasMessageContaining("書き換えられません");
        assertThatThrownBy(() -> jdbc.update("UPDATE sale_statement_originals SET file_name='x.pdf' WHERE id=?", m.id()))
                .hasMessageContaining("書き換えられません");
        assertThatThrownBy(() -> jdbc.update("DELETE FROM sale_statement_original_slips WHERE original_id=?", m.id()))
                .hasMessageContaining("書き換え・削除できません");
        assertThatThrownBy(() -> jdbc.update("UPDATE sale_statement_original_slips SET slip_id=slip_id+1 WHERE original_id=?", m.id()))
                .hasMessageContaining("書き換え・削除できません");
        // 理由の無い取り下げは表の CHECK が断る
        assertThatThrownBy(() -> jdbc.update("UPDATE sale_statement_originals SET retired_at=now() WHERE id=?", m.id()))
                .hasMessageContaining("ck_sale_original_retire_whole");

        assertThat(originals.content(m.id()).bytes()).isEqualTo(pdf("page-B1"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sale_statement_original_slips WHERE original_id=?", Integer.class, m.id())).isEqualTo(1);
    }

    @Test
    @DisplayName("取り下げは理由つきで一度だけ。行は残り、取り下げた後は同じファイルを取り込み直せる。取り下げた行は DB でも戻せない")
    void retireOnceKeepsRow() {
        long s = sale(buyer("原本 買主C"));
        Meta m = originals.add(List.of(s), upload("c.pdf", pdf("page-C1")), "admin1");

        assertThat(originals.retire(m.id(), "  別の買主の紙だった  ", null, "admin2")).isNull();
        Meta kept = originals.list(List.of(s)).get(0);
        assertThat(kept.retiredAt()).isNotNull();
        assertThat(kept.retiredBy()).isEqualTo("admin2");
        assertThat(kept.retireReason()).isEqualTo("別の買主の紙だった");
        assertThat(originals.content(m.id()).bytes()).isEqualTo(pdf("page-C1"));
        assertThat(originals.activeLinks(List.of(s))).isEmpty();

        assertThatThrownBy(() -> originals.retire(m.id(), "もう一度", null, "admin2"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("取り下げ済み");
        assertThatThrownBy(() -> jdbc.update("UPDATE sale_statement_originals SET retired_at=NULL, retired_by=NULL, retire_reason=NULL WHERE id=?", m.id()))
                .hasMessageContaining("取り下げ済み");
        assertThatThrownBy(() -> jdbc.update("UPDATE sale_statement_originals SET retire_reason='書き換え' WHERE id=?", m.id()))
                .hasMessageContaining("取り下げ済み");

        Meta again = originals.add(List.of(s), upload("c.pdf", pdf("page-C1")), "admin1");
        assertThat(originals.list(List.of(s))).extracting(Meta::id).containsExactly(m.id(), again.id());
    }

    @Test
    @DisplayName("差し替えは新しい 1 枚を足して旧い 1 枚を残す。同じファイルへの差し替えは断り、旧い 1 枚は生きたまま")
    void replaceKeepsOldVersion() {
        Customer c = buyer("原本 買主D");
        long s1 = sale(c), s2 = sale(c);
        Meta old = originals.add(List.of(s1, s2), upload("d.pdf", pdf("page-D1")), "admin1");

        assertThatThrownBy(() -> originals.retire(old.id(), "向きが逆", upload("d.pdf", pdf("page-D1")), "admin1"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("同じファイル");
        assertThat(originals.list(List.of(s1))).hasSize(1).allSatisfy(x -> assertThat(x.retiredAt()).isNull());

        Meta fresh = originals.retire(old.id(), "向きが逆", upload("d2.pdf", pdf("page-D1-rotated")), "admin2");
        assertThat(fresh.replacesId()).isEqualTo(old.id());
        List<Meta> all = originals.list(List.of(s2));
        assertThat(all).extracting(Meta::id).containsExactly(old.id(), fresh.id());
        assertThat(all.get(0).retireReason()).isEqualTo("向きが逆");
        assertThat(all.get(1).retiredAt()).isNull();
        assertThat(originals.activeLinks(List.of(s1, s2))).extracting(SaleStatementOriginalService.Link::originalId).containsOnly(fresh.id()).hasSize(2);
        assertThat(originals.content(old.id()).bytes()).isEqualTo(pdf("page-D1"));

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> events = (List<Map<String, Object>>) history.history(List.of(s1, s2)).get("events");
        assertThat(events).filteredOn(e -> "original".equals(e.get("kind"))).singleElement()
                .satisfies(e -> assertThat(e).containsEntry("count", 1).containsEntry("by", "admin1"));
        assertThat(events).filteredOn(e -> "originalRetired".equals(e.get("kind"))).singleElement()
                .satisfies(e -> assertThat(e).containsEntry("reason", "向きが逆").containsEntry("replaced", true).containsEntry("by", "admin2"));
    }

    @Test
    @DisplayName("同じファイルは 1 つの仕切に 1 回だけ・枚数の柵・無い伝票と無い原本は断る")
    void duplicatesCapAndMissing() {
        long s = sale(buyer("原本 買主E"));
        originals.add(List.of(s), upload("e.pdf", pdf("page-E0")), "admin1");
        assertThatThrownBy(() -> originals.add(List.of(s), upload("e-copy.pdf", pdf("page-E0")), "admin1"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("同じファイル");
        for (int i = 1; i < SaleStatementOriginalService.MAX_ACTIVE; i++) originals.add(List.of(s), upload("e.pdf", pdf("page-E" + i)), "admin1");
        assertThatThrownBy(() -> originals.add(List.of(s), upload("e.pdf", pdf("page-E-over")), "admin1"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("枚まで");
        assertThat(originals.list(List.of(s))).hasSize(SaleStatementOriginalService.MAX_ACTIVE);

        assertThatThrownBy(() -> originals.add(List.of(s, 9_999_999_999L), upload("x.pdf", pdf("page-X")), "admin1"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("伝票が見つかりません");
        assertThatThrownBy(() -> originals.retire(9_999_999_999L, "無い", null, "admin1")).isInstanceOf(ResourceNotFoundException.class);
        assertThatThrownBy(() -> originals.content(9_999_999_999L)).isInstanceOf(ResourceNotFoundException.class);
    }

    @Test
    @DisplayName("買主を付け替えても日付を直しても、原本は伝票に付いて行く。リセットの TRUNCATE は trigger に止められない")
    void followsSlipAndAllowsTruncate() {
        long s = sale(buyer("原本 買主F"));
        Meta m = originals.add(List.of(s), upload("f.pdf", pdf("page-F1")), "admin1");
        Customer other = buyer("原本 買主F 統合先");
        jdbc.update("UPDATE slips SET customer_id=?, customer_name=?, transaction_date=transaction_date - interval '3 day' WHERE id=?",
                other.getId(), other.getName(), s);
        assertThat(originals.list(List.of(s))).extracting(Meta::id).containsExactly(m.id());

        // 正式運用のリセットは補集合を 1 文で TRUNCATE する。ここでは巻き戻して他のテストの行を残す
        tx.executeWithoutResult(status -> {
            jdbc.execute("TRUNCATE sale_statement_original_slips, sale_statement_originals");
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sale_statement_originals", Integer.class)).isZero();
            status.setRollbackOnly();
        });
        assertThat(originals.content(m.id()).bytes()).isEqualTo(pdf("page-F1"));
    }
}
