package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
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
import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.text.Normalizer;
import java.util.List;
import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties={"app.auth.jwt-secret=sale-tax-test-only-secret-do-not-use-in-production",
        "app.product-feed.scheduler.enabled=false","app.public-price.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"})
class SalePriceTaxModeIntegrationTest {
    @Container static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("sale_tax").withUsername("postgres").withPassword("postgres");
    @DynamicPropertySource static void datasource(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username",POSTGRES::getUsername);
        r.add("spring.datasource.password",POSTGRES::getPassword);
        r.add("spring.flyway.baseline-on-migrate",()->"false");
    }
    @Autowired SlipService slips;
    @Autowired SlipMapper slipMapper;
    @Autowired ProductMapper products;
    @Autowired CustomerMapper customers;
    @Autowired ShipmentService shipments;
    @Autowired SlipPrintService prints;
    @Autowired TaxReportService reports;
    @Autowired JdbcTemplate jdbc;
    @Autowired CounterSessionService sessions;
    @Autowired CounterPartyRegistrationService registrations;

    private Customer customer(String suffix) {
        Customer c=Customer.builder().name("税区分テスト"+suffix).plateNo("9941").defaultPaymentMethod("TRANSFER").build();
        customers.insert(c); return c;
    }
    private Product product(String name,String unit) {
        Product p=Product.builder().name(name).category("鉄").unit(unit).unitPrice(new BigDecimal("44")).dustRate(BigDecimal.ZERO).build();
        products.insert(p);return p;
    }
    private CreateSlipRequest.CreateSlipItemRequest line(Product p,String quantity,String price,String mode) {
        return CreateSlipRequest.CreateSlipItemRequest.builder().productId(p.getId()).productName(p.getName())
                .grossWeight(new BigDecimal(quantity)).unitPrice(new BigDecimal(price)).priceTaxMode(mode).build();
    }
    private CreateSlipRequest request(Customer c,List<CreateSlipRequest.CreateSlipItemRequest> lines) {
        return CreateSlipRequest.builder().customerId(c.getId()).customerName(c.getName()).plateNo(c.getPlateNo())
                .transactionDateTime("2026-06-15 10:00:00").operatorName("税区分テスト").slipType("SALE")
                .taxRate(BigDecimal.TEN).paymentMethod("TRANSFER").skipNotification(true).items(lines).build();
    }
    private String text(byte[] bytes) throws Exception {
        try(PdfDocument pdf = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            StringBuilder s=new StringBuilder();for(int n=1;n<=pdf.getNumberOfPages();n++)s.append(PdfTextExtractor.getTextFromPage(pdf.getPage(n)));
            return Normalizer.normalize(s.toString(),Normalizer.Form.NFKC);
        }
    }
    @Test void realSaveReadUpdatePrintShipmentAndCsvKeepTheSameRawModesAndTotal() throws Exception {
        Customer c=customer("混在");Product a=product("税区分テスト鉄","kg"),b=product("税区分テスト本","本");
        // 2026-10-05 以降、新しい混在は入口で拒否される。ここで守るのは「旧画面（行ごと抜/込）で既に作られた混在単」の
        // 再保存・印刷・出荷派生・税理士 CSV が原額のまま通ること。旧単は全行 EXCL で作ってから行 2 を INCL に直して再現する。
        SlipDTO first=slips.create(request(c,List.of(line(a,"1000","44","EXCL"),line(b,"1","550","EXCL"))));
        jdbc.update("UPDATE slip_items SET price_tax_mode='INCL' WHERE slip_id=? AND line_no=2",first.getId());
        jdbc.update("UPDATE slips SET total_amount=48950,tax_amount=4450 WHERE id=?",first.getId());
        assertThat(slips.getById(first.getId()).getTotalAmount()).isEqualByComparingTo("48950");
        assertThat(slips.getById(first.getId()).getTaxAmount()).isEqualByComparingTo("4450");
        assertThat(slips.getById(first.getId()).getLegacyMixedSalePriceTaxMode()).isTrue();
        assertThat(jdbc.queryForObject("SELECT price_tax_mode FROM slip_items WHERE slip_id=? AND line_no=2",String.class,first.getId())).isEqualTo("INCL");
        var update=request(c,List.of(line(a,"1000","44","EXCL"),line(b,"1","550","INCL")));update.setVersion(first.getVersion());
        SlipDTO saved=slips.update(first.getId(),update);
        assertThat(saved.getItems().get(1).getUnit()).isEqualTo("本");assertThat(saved.getItems().get(1).getUnitPrice()).isEqualByComparingTo("550");
        assertThat(saved.getTotalAmount()).isEqualByComparingTo("48950");
        Slip raw=slipMapper.selectById(saved.getId());
        shipments.createFromSaleSlip(raw);
        assertThat(jdbc.queryForObject("SELECT si.price_tax_mode FROM shipment_items si JOIN shipments sh ON sh.id=si.shipment_id WHERE sh.slip_id=? AND si.line_no=2",String.class,saved.getId())).isEqualTo("INCL");
        assertThat(text(prints.renderPrintPdf(saved.getId(),false,"税区分テスト"))).contains("550(込)","44(抜)","48,950");
        jdbc.update("UPDATE slips SET sale_confirmed_at=CURRENT_TIMESTAMP WHERE id=?",saved.getId());
        var rows=reports.buildSalesRows(reports.loadMonthData(raw.getTransactionDate().getYear(),raw.getTransactionDate().getMonthValue()));
        assertThat(rows).hasSize(2);assertThat(rows.stream().mapToLong(TaxReportCsvGenerator.SalesRow::totalAmount).sum()).isEqualTo(48950);
        assertThat(rows.get(1).unitPriceIncl()).isEqualByComparingTo("550");
    }
    @Test void legacyNullTaxRateStaysInternalEvenIfAnOldSlipReceivesInclusiveMode() {
        Customer c=customer("旧税");Product a=product("税区分テスト旧","kg");
        SlipDTO first=slips.create(request(c,List.of(line(a,"1","550","EXCL"))));
        jdbc.update("UPDATE slips SET tax_rate=NULL WHERE id=?",first.getId());
        var update=request(c,List.of(line(a,"1","550","INCL")));update.setTaxRate(null);update.setVersion(first.getVersion());
        SlipDTO saved=slips.update(first.getId(),update);
        assertThat(saved.getTotalAmount()).isEqualByComparingTo("550");assertThat(saved.getTaxAmount()).isEqualByComparingTo("50");
        assertThat(saved.getTaxRate()).isNull();assertThat(saved.getItems().getFirst().getPriceTaxMode()).isEqualTo("EXCL");
    }
    @Test void purchaseRegistrationStillWorksInItsActualReadOnlyTransaction() {
        java.util.UUID device=java.util.UUID.randomUUID(),shift=java.util.UUID.randomUUID();
        var now=java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));
        jdbc.update("UPDATE counter_shifts SET closed_at=?,closed_by='検証' WHERE closed_at IS NULL",now);
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'TEST','992237','購入登録検証',1,?)",shift,now);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) "
                + "VALUES (?,'購入登録','PRIMARY',?,?,?,'ACTIVE',?,'検証',?,?)",device,"s".repeat(32),"h".repeat(64),device.toString().replace("-","")+"0".repeat(32),now,now,shift);
        var session=sessions.request(device,1L,"購入登録検証","purchase-readonly-tab","9941",null,null,"{\"mode\":\"PURCHASE\"}",null);
        sessions.claimPending(device);
        var intake=jdbc.queryForObject("INSERT INTO customer_id_document_intake(side,mime,byte_size,sha256,image_bytes,source,ocr_status,ocr_json,created_at) VALUES ('FRONT','image/png',1,?,?,'UPLOAD','DONE',?,?) RETURNING id",Long.class,"0".repeat(64),new byte[]{1},"{\"name\":\"合成 太郎\",\"address\":\"検証県一丁目\"}",now);
        sessions.attachIntake(session,device,intake);
        // Spring の readOnly 代理を通し、実 PostgreSQL で既存の購入読取が壊れないことを確かめる。
        assertThat(registrations.state(session,device).displayJson()).contains("PURCHASE");
    }

    @Test void saleIpadActualSavePdfAndMarkPrintedDoNotNeedIdentityOrConfirmation() throws Exception {
        java.util.UUID device=java.util.UUID.randomUUID(),shift=java.util.UUID.randomUUID();
        java.time.LocalDateTime now=java.time.LocalDateTime.now(java.time.ZoneId.of("Asia/Tokyo"));
        jdbc.update("UPDATE counter_shifts SET closed_at=?,closed_by='検証' WHERE closed_at IS NULL",now);
        jdbc.update("INSERT INTO counter_shifts(id,mode,code,opened_by,opened_by_operator_id,opened_at) VALUES (?,'TEST','991234','売り表示検証',1,?)",shift,now);
        jdbc.update("INSERT INTO counter_devices(id,device_name,kind,code_salt,code_hash,code_lookup,status,issued_at,issued_by,last_seen_at,shift_id) "
                + "VALUES (?,'売り表示','PRIMARY',?,?,?,'ACTIVE',?,'検証',?,?)",device,"s".repeat(32),"h".repeat(64),device.toString().replace("-","")+"0".repeat(32),now,now,shift);
        Customer c=customer("売り表示"); Product p=product("売り表示検証品","kg");
        java.util.UUID session=sessions.request(device,1L,"売り表示検証","sale-test-tab",c.getPlateNo(),c.getId(),null,"{\"mode\":\"SALE\"}",null);
        assertThat(sessions.claimPending(device).orElseThrow().step()).isEqualTo("DETAILS");
        var request=request(c,List.of(line(p,"1","550","INCL"))); request.setCounterSessionId(session);
        SlipDTO saved=slips.create(request);
        sessions.attachSlip(session,saved.getId());
        sessions.updateDisplay(session,"{\"mode\":\"SALE\",\"items\":[{\"name\":\"売り表示検証品\",\"amount\":550}],\"detailsRev\":\"sale-r1\",\"detailsTotalYen\":550}");
        assertThat(text(prints.renderPrintPdf(saved.getId(),false,"売り表示検証"))).contains("550(込)");
        assertThat(sessions.currentForDevice(device)).isPresent();
        assertThat(slipMapper.selectById(saved.getId()).getPrintedAt()).isNull();
        // 本物の保存・PDF・印刷済みサービスを通す。iPad の確認を偽装しない。
        SlipDTO printed=slips.markAsPrinted(saved.getId(),"TRANSFER");
        assertThat(printed.getStatus()).isEqualTo("PRINTED");
        assertThat(sessions.currentForDevice(device)).isEmpty();
        assertThat(sessions.outcomeOf(session,device)).contains("COMPLETED");
        assertThat(jdbc.queryForObject("SELECT signed_at FROM counter_sessions WHERE id=?",java.time.LocalDateTime.class,session)).isNull();
        assertThat(jdbc.queryForObject("SELECT details_confirmed_at FROM counter_sessions WHERE id=?",java.time.LocalDateTime.class,session)).isNull();
        assertThat(jdbc.queryForObject("SELECT submitted_json FROM counter_sessions WHERE id=?",String.class,session)).isNull();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM counter_signatures WHERE session_id=?",Long.class,session)).isZero();
        assertThat(jdbc.queryForObject("SELECT is_test FROM slips WHERE id=?",Boolean.class,saved.getId())).isTrue();
    }

}
