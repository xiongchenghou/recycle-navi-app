package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doReturn;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 🔴 Q-20260927-10（本番 伝票 100121）: 受け取る前に刷った紙は署名が空白。後から受け取って刷り直しても、
 * 再印刷は<b>最初の快照を重放する</b>ので空白のままだった。
 *
 * <p>大王 2026-09-27 13:0x 問答卡「只在签名是后来才挂上的时允许生成新版」: 再印刷で、最新の快照に署名が無く・
 * いま署名があり・金額・品目・番号が快照と一致するときだけ、<b>署名だけを足した</b>新しい版（version+1）を作る。
 * 監査に「署名追加」。それ以外は従来どおり快照の重放。実 DB。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=late-signature-reprint-test-only-secret",
})
@AutoConfigureMockMvc
@DisplayName("統合: 後から受け取った署名を再印刷に載せる（実 DB）")
class LateSignatureReprintIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("late_signature_reprint").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired MockMvc mvc;
    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;
    @MockitoSpyBean CounterSignatureService counterSignatures;

    private static final AtomicInteger PLATE = new AtomicInteger(6200);

    private SlipDTO slip(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setPlateNo(String.valueOf(PLATE.incrementAndGet()));
        customerMapper.insert(c);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("銅くず");
        item.setGrossWeight(new BigDecimal("10.0"));
        item.setUnitPrice(new BigDecimal("1000"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("署名追加検証");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item));
        return slipService.create(req);
    }

    private static byte[] png() throws Exception {
        BufferedImage img = new BufferedImage(40, 20, BufferedImage.TYPE_INT_ARGB);
        img.setRGB(5, 5, 0xff000000);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        return out.toByteArray();
    }

    private void print(long id, boolean reprint) throws Exception {
        mvc.perform(get("/slips/" + id + "/print-pdf").param("reprint", String.valueOf(reprint))).andExpect(status().isOk());
    }

    private int snapshots(long id) {
        return jdbc.queryForObject("SELECT count(*) FROM slip_print_snapshots WHERE slip_id = ?", Integer.class, id);
    }

    private boolean latestHasSignature(long id) {
        String json = jdbc.queryForObject(
                "SELECT snapshot_json FROM slip_print_snapshots WHERE slip_id = ? ORDER BY version DESC LIMIT 1", String.class, id);
        return json != null && json.matches("(?s).*\"signaturePng\"\\s*:\\s*\"[^\"]+\".*");
    }

    private int audits(long id) {
        return jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id = ? AND action = 'SIGNATURE_ADDED'", Integer.class, id);
    }

    @Test
    @DisplayName("🔴 署名の無いまま刷った → 後から署名 → 再印刷で署名だけ足した新しい版・監査に署名追加・もう一度刷っても版は増えない")
    void lateSignatureMakesOneNewVersion() throws Exception {
        SlipDTO s = slip("架空 後署名");
        print(s.getId(), false);
        assertThat(latestHasSignature(s.getId())).isFalse();

        doReturn(Optional.of(png())).when(counterSignatures).signatureForSlip(s.getId());
        print(s.getId(), true);
        assertThat(snapshots(s.getId())).as("署名だけ足した新しい版").isEqualTo(2);
        assertThat(latestHasSignature(s.getId())).isTrue();
        assertThat(audits(s.getId())).isEqualTo(1);
        // 新しい版は署名以外は元の快照のまま（金額・番号・品目・会社設定）
        List<String> jsons = jdbc.queryForList(
                "SELECT snapshot_json FROM slip_print_snapshots WHERE slip_id = ? ORDER BY version", String.class, s.getId());
        com.fasterxml.jackson.databind.ObjectMapper om = new com.fasterxml.jackson.databind.ObjectMapper();
        com.fasterxml.jackson.databind.node.ObjectNode v1 = (com.fasterxml.jackson.databind.node.ObjectNode) om.readTree(jsons.get(0));
        com.fasterxml.jackson.databind.node.ObjectNode v2 = (com.fasterxml.jackson.databind.node.ObjectNode) om.readTree(jsons.get(1));
        v1.remove("signaturePng");
        v2.remove("signaturePng");
        assertThat(v2).as("署名以外は 1 字も動かない").isEqualTo(v1);
        assertThat(jdbc.queryForList(
                "SELECT company_settings_json FROM slip_print_snapshots WHERE slip_id = ? ORDER BY version", String.class, s.getId()))
                .as("会社設定も当時のまま").hasSize(2).satisfies(l -> assertThat(l.get(1)).isEqualTo(l.get(0)));

        print(s.getId(), true);
        assertThat(snapshots(s.getId())).as("署名入りの版を重放するだけ").isEqualTo(2);
        assertThat(audits(s.getId())).isEqualTo(1);
    }

    @Test
    @DisplayName("刷った後に金額が変わっていたら、署名があっても新しい版を作らない（快照の重放のまま）")
    void changedAmountDoesNotMakeNewVersion() throws Exception {
        SlipDTO s = slip("架空 金額変更");
        print(s.getId(), false);
        jdbc.update("UPDATE slips SET total_amount = total_amount + 1000 WHERE id = ?", s.getId());
        doReturn(Optional.of(png())).when(counterSignatures).signatureForSlip(s.getId());
        print(s.getId(), true);
        assertThat(snapshots(s.getId())).isEqualTo(1);
        assertThat(latestHasSignature(s.getId())).isFalse();
        assertThat(audits(s.getId())).isZero();
    }

    @Test
    @DisplayName("合計が同じでも品目の中身・客名・車号が変わっていたら、新しい版を作らない（#401 査読 A）")
    void changedItemOrCustomerDoesNotMakeNewVersion() throws Exception {
        SlipDTO item = slip("架空 品名変更");
        print(item.getId(), false);
        jdbc.update("UPDATE slip_items SET product_name = '別の品目' WHERE slip_id = ?", item.getId());
        doReturn(Optional.of(png())).when(counterSignatures).signatureForSlip(item.getId());
        print(item.getId(), true);
        assertThat(snapshots(item.getId())).as("品名だけ変わった").isEqualTo(1);

        SlipDTO customer = slip("架空 客変更");
        print(customer.getId(), false);
        jdbc.update("UPDATE slips SET customer_name = '架空 別の客' WHERE id = ?", customer.getId());
        doReturn(Optional.of(png())).when(counterSignatures).signatureForSlip(customer.getId());
        print(customer.getId(), true);
        assertThat(snapshots(customer.getId())).as("客名だけ変わった").isEqualTo(1);

        SlipDTO plate = slip("架空 車号変更");
        print(plate.getId(), false);
        jdbc.update("UPDATE slips SET plate_no = '9999' WHERE id = ?", plate.getId());
        doReturn(Optional.of(png())).when(counterSignatures).signatureForSlip(plate.getId());
        print(plate.getId(), true);
        assertThat(snapshots(plate.getId())).as("車号だけ変わった").isEqualTo(1);
        assertThat(audits(item.getId()) + audits(customer.getId()) + audits(plate.getId())).isZero();
    }

    @Test
    @DisplayName("署名がまだ無ければ・最初から署名入りなら、再印刷は重放のまま")
    void otherwiseReplay() throws Exception {
        SlipDTO none = slip("架空 署名なし");
        print(none.getId(), false);
        print(none.getId(), true);
        assertThat(snapshots(none.getId())).isEqualTo(1);

        SlipDTO signed = slip("架空 最初から署名");
        doReturn(Optional.of(png())).when(counterSignatures).signatureForSlip(signed.getId());
        print(signed.getId(), false);
        assertThat(latestHasSignature(signed.getId())).isTrue();
        print(signed.getId(), true);
        assertThat(snapshots(signed.getId())).isEqualTo(1);
        assertThat(audits(signed.getId())).isZero();
    }
}
