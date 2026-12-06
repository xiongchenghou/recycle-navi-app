package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.service.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.util.AopTestUtils;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.text.Normalizer;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.*;

/** Existing V40 column and real delete/insert/update transactions, without schema changes. */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production")
class SlipItemUnitSnapshotIntegrationTest {
    @Container
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");
    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", POSTGRES::getUsername);
        r.add("spring.datasource.password", POSTGRES::getPassword);
        r.add("spring.flyway.baseline-on-migrate", () -> "false");
    }
    @Autowired SlipService slips;
    @Autowired SlipPrintService prints;
    @Autowired CashManagementService cash;
    @Autowired ProductMapper products;
    @Autowired CustomerMapper customers;
    @Autowired SlipMapper slipMapper;
    @Autowired SlipItemMapper itemMapper;
    @Autowired PurchasePayableMapper payables;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired PlatformTransactionManager transactionManager;
    private static final AtomicInteger SEQ = new AtomicInteger();

    private Product product(String unit) {
        Product p = Product.builder().name("単位試験品" + SEQ.incrementAndGet()).unit(unit)
                .unitPrice(new BigDecimal("100")).dustRate(BigDecimal.ZERO).category("鉄").build();
        products.insert(p);
        return p;
    }
    private Customer customer() {
        Customer c = new Customer();
        c.setName("単位試験顧客" + SEQ.incrementAndGet());
        c.setPlateNo("7777"); c.setDefaultPaymentMethod("MONTHLY");
        c.setClosingDay(31); c.setPaymentDay(31);
        customers.insert(c); return c;
    }
    // JSON intentionally exercises the additive wire contract before its Java field exists.
    private CreateSlipRequest.CreateSlipItemRequest line(Product p, String quantity, Long itemId) {
        ObjectNode n = json.createObjectNode();
        n.put("productId", p.getId()); n.put("productName", p.getName());
        n.put("grossWeight", quantity); n.put("emptyWeight", "0");
        n.put("dustRate", "0"); n.put("weightDeduction", "0"); n.put("unitPrice", "100");
        if (itemId != null) n.put("itemId", itemId);
        return json.convertValue(n, CreateSlipRequest.CreateSlipItemRequest.class);
    }
    private CreateSlipRequest request(Customer c, List<CreateSlipRequest.CreateSlipItemRequest> lines) {
        return CreateSlipRequest.builder().customerId(c.getId()).customerName(c.getName())
                .plateNo(c.getPlateNo()).operatorName("単位試験").slipType("PURCHASE")
                .paymentMethod("MONTHLY").skipNotification(true).items(lines).build();
    }
    private CreateSlipRequest update(Customer c, SlipDTO saved, List<CreateSlipRequest.CreateSlipItemRequest> lines) {
        CreateSlipRequest r = request(c, lines); r.setVersion(saved.getVersion()); r.setRemarks("備考だけの訂正");
        return r;
    }
    private List<Long> ids(Long slipId) {
        return jdbc.queryForList("SELECT id FROM slip_items WHERE slip_id=? ORDER BY line_no", Long.class, slipId);
    }
    private String pdfText(byte[] bytes) throws Exception {
        try (PdfDocument pdf = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            StringBuilder out = new StringBuilder();
            for (int i=1;i<=pdf.getNumberOfPages();i++) out.append(PdfTextExtractor.getTextFromPage(pdf.getPage(i)));
            return Normalizer.normalize(out, Normalizer.Form.NFKC);
        }
    }

    @Test void oldUnitAndIdsSurviveTwoSavesReorderAndProductReplacement() {
        Customer c=customer(); Product tire=product("本"), iron=product("kg"), replacement=product("台");
        SlipDTO initial=slips.create(request(c,List.of(line(tire,"3",null),line(iron,"10",null))));
        Long tireId=initial.getItems().get(0).getId(), ironId=initial.getItems().get(1).getId();
        tire.setUnit("kg"); products.updateById(tire);
        SlipDTO first=slips.update(initial.getId(),update(c,initial,List.of(line(iron,"10",ironId),line(tire,"3",tireId))));
        assertThat(ids(initial.getId())).containsExactly(ironId,tireId);
        assertThat(first.getItems().get(1).getUnit()).isEqualTo("本");
        SlipDTO second=slips.update(initial.getId(),update(c,first,List.of(line(iron,"10",ironId),line(tire,"3",tireId))));
        assertThat(second.getItems().get(1).getUnit()).isEqualTo("本");
        SlipDTO changed=slips.update(initial.getId(),update(c,second,List.of(line(replacement,"3",tireId),line(iron,"10",ironId),line(tire,"2",null))));
        assertThat(changed.getItems().get(0).getId()).isEqualTo(tireId);
        assertThat(changed.getItems().get(0).getUnit()).isEqualTo("台");
        assertThat(changed.getItems().get(2).getUnit()).isEqualTo("kg");
        assertThat(changed.getItems().get(2).getId()).isNotIn(tireId,ironId);
        assertThat(changed.getTotalAmount()).isEqualByComparingTo("1500");
        assertThat(changed.getTaxAmount()).isEqualByComparingTo("136");
    }

    @Test void foreignUnknownAndDuplicateIdsCannotReplaceRowsAndCreateCannotInjectId() {
        Customer c=customer(); Product p=product("本");
        SlipDTO a=slips.create(request(c,List.of(line(p,"3",null))));
        SlipDTO b=slips.create(request(c,List.of(line(p,"2",null))));
        Long id=a.getItems().getFirst().getId(), foreign=b.getItems().getFirst().getId();
        for (Long invalid : List.of(foreign,Long.MAX_VALUE)) {
            assertThatThrownBy(() -> slips.update(a.getId(),update(c,a,List.of(line(p,"7",invalid)))))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("明細");
            assertThat(ids(a.getId())).containsExactly(id);
        }
        assertThatThrownBy(() -> slips.update(a.getId(),update(c,a,List.of(line(p,"3",id),line(p,"2",id)))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("明細");
        assertThatThrownBy(() -> slips.create(request(c,List.of(line(p,"3",id)))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("明細");
        assertThat(ids(a.getId())).containsExactly(id); assertThat(ids(b.getId())).containsExactly(foreign);
    }

    @Test void suppliedUnitIsIgnoredAndOnlyServerMasterDeterminesNewLineUnit() {
        Customer c=customer(); Product p=product("本");
        ObjectNode supplied=json.valueToTree(line(p,"3",null)); supplied.put("unit","偽単位");
        var req=json.convertValue(supplied,CreateSlipRequest.CreateSlipItemRequest.class);
        SlipDTO saved=slips.create(request(c,List.of(req)));
        assertThat(saved.getItems().getFirst().getUnit()).isEqualTo("本");
    }

    @Test void explicitUnknownUnitIsPreservedButLegacyClientWithoutIdRetainsItsContract() {
        Customer c=customer(); Product p=product("本");
        SlipDTO a=slips.create(request(c,List.of(line(p,"3",null)))); Long id=a.getItems().getFirst().getId();
        jdbc.update("UPDATE slip_items SET unit=NULL WHERE id=?",id);
        SlipDTO same=slips.update(a.getId(),update(c,a,List.of(line(p,"3",id))));
        assertThat(same.getItems().getFirst().getUnit()).isNull();
        SlipDTO legacy=slips.update(a.getId(),update(c,same,List.of(line(p,"3",null))));
        assertThat(legacy.getItems().getFirst().getUnit()).isEqualTo("本");
        assertThat(legacy.getItems().getFirst().getId()).isNotEqualTo(id);
    }

    @Test void mismatchedProductNameCannotBorrowAnOldUnit() {
        Customer c=customer(); Product p=product("本");
        SlipDTO a=slips.create(request(c,List.of(line(p,"3",null))));
        var forged=line(p,"3",a.getItems().getFirst().getId()); forged.setProductName("別の商品を偽装");
        assertThatThrownBy(() -> slips.update(a.getId(),update(c,a,List.of(forged))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("品名");
        assertThat(itemMapper.selectById(a.getItems().getFirst().getId()).getProductName()).isEqualTo(p.getName());
    }

    @Test void failedRebuildAndStaleVersionLeaveTheWholeSavedSnapshotIntact() {
        Customer c=customer(); Product p=product("本");
        SlipDTO a=slips.create(request(c,List.of(line(p,"3",null)))); Long id=a.getItems().getFirst().getId();
        var bad=line(p,"100000",null);
        assertThatThrownBy(() -> slips.update(a.getId(),update(c,a,List.of(line(p,"4",id),bad))))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(ids(a.getId())).containsExactly(id);
        assertThat(itemMapper.selectById(id).getNetWeight()).isEqualByComparingTo("3");
        SlipDTO newer=slips.update(a.getId(),update(c,a,List.of(line(p,"4",id))));
        assertThatThrownBy(() -> slips.update(a.getId(),update(c,a,List.of(line(p,"9",id)))))
                .isInstanceOf(IllegalStateException.class);
        assertThat(itemMapper.selectById(id).getNetWeight()).isEqualByComparingTo("4");
        assertThat(slipMapper.selectById(a.getId()).getVersion()).isEqualTo(newer.getVersion());
        // A failure after the service completed its real SQL must also roll the aggregate back.
        assertThatThrownBy(() -> new TransactionTemplate(transactionManager).executeWithoutResult(tx -> {
            slips.update(a.getId(),update(c,newer,List.of(line(p,"8",id))));
            throw new IllegalStateException("downstream rollback probe");
        })).isInstanceOf(IllegalStateException.class);
        assertThat(ids(a.getId())).containsExactly(id);
        assertThat(itemMapper.selectById(id).getNetWeight()).isEqualByComparingTo("4");
        assertThat(slipMapper.selectById(a.getId()).getVersion()).isEqualTo(newer.getVersion());
    }

    @Test void printFreezesUnitsAndMonthlyLedgerStillUsesTheSameMoney() throws Exception {
        Customer c=customer(); Product tire=product("本"), iron=product("kg");
        SlipDTO a=slips.create(request(c,List.of(line(tire,"3",null),line(iron,"10",null))));
        String text=pdfText(prints.renderPrintPdf(a.getId(),false,"単位試験"));
        assertThat(text).contains("3.0本","10.0kg").doesNotContain("13.0kg");
        String snapshot=jdbc.queryForObject("SELECT snapshot_json::text FROM slip_print_snapshots WHERE slip_id=? ORDER BY version DESC LIMIT 1",String.class,a.getId());
        assertThat(json.readTree(snapshot).path("items").get(0).path("unit").asText()).isEqualTo("本");
        tire.setUnit("台"); products.updateById(tire);
        assertThat(pdfText(prints.renderPrintPdf(a.getId(),true,"単位試験"))).contains("3.0本").doesNotContain("3.0台");
        slips.markAsPrinted(a.getId(),"MONTHLY");
        cash.confirmSlipToLedgerDetailed(a.getId());
        assertThat(slipMapper.selectById(a.getId()).getStatus()).isEqualTo("LEDGER_CONFIRMED");
        assertThat(slipMapper.selectById(a.getId()).getTotalAmount()).isEqualByComparingTo("1300");
        assertThat(slipMapper.selectById(a.getId()).getTaxAmount()).isEqualByComparingTo("118");
        assertThat(payables.findBySlipId(a.getId()).getAmount()).isEqualByComparingTo("1300");
        assertThat(jdbc.queryForObject("SELECT amount FROM cash_ledger_entries WHERE slip_id=?",BigDecimal.class,a.getId())).isEqualByComparingTo("1300");
        assertThatThrownBy(() -> slips.update(a.getId(),update(c,a,List.of(line(tire,"3",a.getItems().getFirst().getId())))))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test void competingSavesKeepOneCompleteVersionAndStableIds() throws Exception {
        Customer c=customer(); Product p=product("本");
        SlipDTO a=slips.create(request(c,List.of(line(p,"3",null)))); Long id=a.getItems().getFirst().getId();
        var start=new java.util.concurrent.CyclicBarrier(2);
        try (var workers=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var futures=java.util.stream.Stream.of("4","5").map(quantity -> workers.submit(() -> {
                start.await(10,java.util.concurrent.TimeUnit.SECONDS);
                try { return (Object)slips.update(a.getId(),update(c,a,List.of(line(p,quantity,id)))); }
                catch (IllegalStateException conflict) { return conflict; }
            })).toList();
            var outcomes=new java.util.ArrayList<Object>();
            for(var future:futures) outcomes.add(future.get(20,java.util.concurrent.TimeUnit.SECONDS));
            assertThat(outcomes).filteredOn(result -> result instanceof SlipDTO).hasSize(1);
            assertThat(outcomes).filteredOn(result -> result instanceof IllegalStateException).hasSize(1);
        }
        assertThat(ids(a.getId())).containsExactly(id);
        assertThat(itemMapper.selectById(id).getUnit()).isEqualTo("本");
        assertThat(slipMapper.selectById(a.getId()).getVersion()).isEqualTo(a.getVersion()+1);
        BigDecimal quantity=itemMapper.selectById(id).getNetWeight();
        assertThat(quantity.intValueExact()).isIn(4,5);
        assertThat(slipMapper.selectById(a.getId()).getTotalAmount()).isEqualByComparingTo(quantity.multiply(new BigDecimal("100")));
    }

    @Test void actualZeroRowVersionGuardRollsBackReinsertedItemsInPostgres() {
        Customer c=customer(); Product p=product("本");
        SlipDTO a=slips.create(request(c,List.of(line(p,"3",null)))); Long id=a.getItems().getFirst().getId();
        // A disposable-DB trigger produces an actual JDBC 0-row UPDATE, after real item deletes/inserts.
        // Unlike mocking updateById, this verifies Spring rollback at the mapper/transaction boundary.
        String probe="unit_version_probe_"+a.getId();
        jdbc.execute("CREATE FUNCTION "+probe+"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.id="+a.getId()+" THEN RETURN NULL; END IF; RETURN NEW; END $$");
        jdbc.execute("CREATE TRIGGER "+probe+" BEFORE UPDATE ON slips FOR EACH ROW EXECUTE FUNCTION "+probe+"()");
        try {
            assertThatThrownBy(() -> slips.update(a.getId(),update(c,a,List.of(line(p,"8",id),line(p,"2",null)))))
                    .isInstanceOf(com.scrapmetalrecycling.exception.SlipConflictException.class);
            assertThat(ids(a.getId())).containsExactly(id);
            assertThat(itemMapper.selectById(id).getNetWeight()).isEqualByComparingTo("3");
            assertThat(itemMapper.selectById(id).getUnit()).isEqualTo("本");
            assertThat(slipMapper.selectById(a.getId()).getVersion()).isEqualTo(a.getVersion());
        } finally {
            jdbc.execute("DROP TRIGGER "+probe+" ON slips"); jdbc.execute("DROP FUNCTION "+probe+"()");
        }
    }

    @Test void legacyFrozenPrintWithoutUnitDoesNotReadCurrentMasterOrRewriteSnapshot() throws Exception {
        Customer c=customer(); Product p=product("本");
        SlipDTO a=slips.create(request(c,List.of(line(p,"3",null))));
        prints.renderPrintPdf(a.getId(),false,"単位試験");
        String original=jdbc.queryForObject("SELECT snapshot_json FROM slip_print_snapshots WHERE slip_id=?",String.class,a.getId());
        ObjectNode old=(ObjectNode)json.readTree(original);
        for(var item:old.path("items")) ((ObjectNode)item).remove("unit");
        String legacy=json.writeValueAsString(old);
        jdbc.update("UPDATE slip_print_snapshots SET snapshot_json=? WHERE slip_id=?",legacy,a.getId());
        p.setUnit("台"); products.updateById(p);
        assertThat(pdfText(prints.renderPrintPdf(a.getId(),true,"単位試験"))).contains("3.0kg").doesNotContain("3.0本","3.0台");
        assertThat(jdbc.queryForObject("SELECT snapshot_json FROM slip_print_snapshots WHERE slip_id=?",String.class,a.getId())).isEqualTo(legacy);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_print_snapshots WHERE slip_id=?",Integer.class,a.getId())).isEqualTo(1);
    }

    @Test void renamedOrMissingMasterDoesNotDestroyAnExistingUnit() {
        Customer c=customer(); Product p=product("本");
        SlipDTO a=slips.create(request(c,List.of(line(p,"3",null)))); Long id=a.getItems().getFirst().getId();
        p.setName(p.getName()+"改名"); p.setUnit("台"); products.updateById(p);
        SlipDTO renamed=slips.update(a.getId(),update(c,a,List.of(line(p,"3",id))));
        assertThat(renamed.getItems().getFirst().getUnit()).isEqualTo("本");
        products.deleteById(p.getId());
        SlipDTO missing=slips.update(a.getId(),update(c,renamed,List.of(line(p,"3",id))));
        assertThat(missing.getItems().getFirst().getId()).isEqualTo(id);
        assertThat(missing.getItems().getFirst().getUnit()).isEqualTo("本");
    }

    @Test void ordinaryVbaBuilderAlsoSnapshotsTheUnitWithoutChangingPrecomputedValues() throws Exception {
        Product p=product("本"); var req=line(p,"3",null); req.setNetWeight(new BigDecimal("3")); req.setAmount(new BigDecimal("300"));
        Object target=AopTestUtils.getTargetObject(slips);
        SlipItem item=ReflectionTestUtils.invokeMethod(target,"buildItemFromVba",1,req);
        assertThat(item).isNotNull(); assertThat(item.getUnit()).isEqualTo("本");
        assertThat(item.getNetWeight()).isEqualByComparingTo("3"); assertThat(item.getAmount()).isEqualByComparingTo("300");
    }
}
