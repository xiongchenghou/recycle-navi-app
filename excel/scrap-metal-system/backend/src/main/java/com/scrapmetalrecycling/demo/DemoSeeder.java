package com.scrapmetalrecycling.demo;

import com.scrapmetalrecycling.config.DemoMode;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.CompanySettingsMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.ProductMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.SlipLineCalculator;
import com.scrapmetalrecycling.util.SlipTaxCalculator;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import javax.imageio.ImageIO;
import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Random;

/**
 * デモ環境の種まき（演示套件）。<b>DEMO_MODE=true かつ DB が空のときだけ</b>動く。
 *
 * <p>架空の会社「デモ金属株式会社」・架空のお客様 30 人・直近 3 か月の架空の伝票を作る。
 * 金額は本番と同じ {@link SlipLineCalculator}（行・5 円取整）と {@link SlipTaxCalculator}（内税）で計算する。
 * 本物のデータには触れない・写さない（DB が空でなければ何もしない）。</p>
 *
 * <p>まき終わったら各表の最大 id を {@code demo_seed_watermarks} へ残す。「デモをリセット」はそれより
 * 後に増えた行だけを消して、この状態へ戻す（{@link DemoResetService}）。</p>
 *
 * <p>起動の最後（{@link ApplicationReadyEvent}）に動く —— 商品と会社設定の初期化
 * （{@code DataInitializer}）が済んでからでないと、品目が無く、会社名が上書きされる。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class DemoSeeder {

    static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    static final String COMPANY = "デモ金属株式会社";
    static final int CUSTOMERS = 30;
    static final int DAYS = 90;

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final CompanySettingsMapper companySettingsMapper;
    private final CustomerMapper customerMapper;
    private final ProductMapper productMapper;
    private final SlipMapper slipMapper;
    private final SlipItemMapper slipItemMapper;
    private final DemoResetService resetService;

    @EventListener(ApplicationReadyEvent.class)
    public void onReady() {
        if (!DemoMode.isOn()) return;
        if (!isEmpty()) {
            log.info("[DEMO_MODE] DB が空ではないので種まきしません");
            return;
        }
        tx.executeWithoutResult(s -> seed(LocalDate.now(JST), new Random(20261209L)));
    }

    /** 伝票も顧客も境目も無い ＝ まだ何も無い DB */
    boolean isEmpty() {
        return count("slips") == 0 && count("customers") == 0 && count("demo_seed_watermarks") == 0;
    }

    private long count(String table) {
        Long n = jdbc.queryForObject("SELECT COUNT(*) FROM " + table, Long.class);
        return n == null ? 0 : n;
    }

    /** 種をまく。{@code today} の前日までの {@link #DAYS} 日分（今日は実演で作る） */
    void seed(LocalDate today, Random rnd) {
        seedCompany();
        List<Product> products = pickProducts();
        if (products.isEmpty()) {
            log.warn("[DEMO_MODE] 単価のある商品が無いので伝票はまきません");
        }
        List<Customer> customers = seedCustomers(rnd);
        int slips = products.isEmpty() ? 0 : seedSlips(today, rnd, customers, products);
        resetService.recordWatermarks();
        log.warn("[DEMO_MODE] 種まき完了: 会社={} 顧客={} 伝票={}", COMPANY, customers.size(), slips);
    }

    private void seedCompany() {
        List<CompanySettings> rows = companySettingsMapper.selectList(null);
        CompanySettings s = rows.isEmpty() ? new CompanySettings() : rows.get(0);
        s.setCompanyName(COMPANY);
        s.setPostalCode("〒000-0000");
        s.setAddress("見本県見本市中央1-2-3（架空）");
        s.setPhone("000-0000-0000");
        s.setFax("000-0000-0001");
        s.setBusinessHours("8:00-18:00（デモ）");
        s.setRegistrationNumber("T0000000000000");
        s.setAntiqueDealerLicenseNo("第000000000000号（見本）");
        s.setMetalScrapNotificationNo("見本県公安委員会 第00000000号（見本）");
        s.setReportBrandName("デモ金属");
        s.setLegalLedgerFooter("");
        s.setGoogleReviewUrl("");
        s.setStampImage(sampleStamp());
        s.setUpdatedAt(LocalDateTime.now(JST));
        if (s.getId() == null) companySettingsMapper.insert(s); else companySettingsMapper.updateById(s);
    }

    /** 朱の丸に「見本」。フォントに漢字が無い環境では SAMPLE（豆腐の印は出さない） */
    static String sampleStamp() {
        int size = 240;
        BufferedImage img = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
        Graphics2D g = img.createGraphics();
        try {
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            Color red = new Color(0xD0, 0x21, 0x21);
            g.setColor(red);
            g.setStroke(new BasicStroke(12f));
            g.drawOval(12, 12, size - 24, size - 24);
            Font f = new Font(Font.SANS_SERIF, Font.BOLD, 84);
            String text = f.canDisplayUpTo("見本") == -1 ? "見本" : "SAMPLE";
            if (!"見本".equals(text)) f = new Font(Font.SANS_SERIF, Font.BOLD, 44);
            g.setFont(f);
            var fm = g.getFontMetrics();
            int x = (size - fm.stringWidth(text)) / 2;
            int y = (size - fm.getHeight()) / 2 + fm.getAscent();
            g.drawString(text, x, y);
        } finally {
            g.dispose();
        }
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            ImageIO.write(img, "png", out);
            return "data:image/png;base64," + Base64.getEncoder().encodeToString(out.toByteArray());
        } catch (Exception e) {
            throw new IllegalStateException("見本の印を作れませんでした", e);
        }
    }

    /** kg 単価のある有効な商品を最大 12 個（並び順のまま） */
    private List<Product> pickProducts() {
        List<Product> out = new ArrayList<>();
        for (Product p : productMapper.selectList(null)) {
            if (Boolean.FALSE.equals(p.getIsActive())) continue;
            if (p.getUnitPrice() == null || p.getUnitPrice().signum() <= 0) continue;
            if (p.getUnit() != null && !"kg".equalsIgnoreCase(p.getUnit())) continue;
            out.add(p);
            if (out.size() >= 12) break;
        }
        return out;
    }

    private static final String[] FAMILY = {"見本", "仮野", "例田", "試川", "架空", "模範", "演木", "示原", "標本", "雛形"};
    private static final String[] GIVEN = {"一郎", "二郎", "三郎", "花子", "健太", "直美", "誠", "裕子", "大輔", "恵"};
    private static final String[] FAMILY_KANA = {"みほん", "かりの", "れいだ", "ためしかわ", "かくう", "もはん", "えんぎ", "しめはら", "ひょうほん", "ひながた"};
    private static final String[] GIVEN_KANA = {"いちろう", "じろう", "さぶろう", "はなこ", "けんた", "なおみ", "まこと", "ゆうこ", "だいすけ", "めぐみ"};
    private static final String[] CORP = {"デモ解体工業株式会社", "見本設備有限会社", "架空電設株式会社", "例示建設株式会社", "試作金属工業所", "模範リサイクル株式会社"};

    private List<Customer> seedCustomers(Random rnd) {
        List<Customer> out = new ArrayList<>();
        LocalDateTime now = LocalDateTime.now(JST);
        for (int i = 0; i < CUSTOMERS; i++) {
            Customer c = new Customer();
            boolean corp = i < CORP.length;
            if (corp) {
                c.setName(CORP[i]);
                c.setCustomerKind("CORPORATE");
            } else {
                int k = i - CORP.length;
                c.setName(FAMILY[k % FAMILY.length] + " " + GIVEN[(k * 3 + k / FAMILY.length) % GIVEN.length]);
                c.setNameKana(FAMILY_KANA[k % FAMILY.length] + " " + GIVEN_KANA[(k * 3 + k / FAMILY.length) % GIVEN.length]);
                c.setCustomerKind("INDIVIDUAL");
            }
            c.setPlateNo(String.valueOf(1000 + i * 271 % 8999));
            c.setPlateRegion("見本");
            c.setPlateClass("400");
            c.setPlateKana("あ");
            c.setAddress("見本県見本市" + (i % 5 + 1) + "丁目" + (i + 1) + "番（架空）");
            c.setPhone("000-0000-" + String.format("%04d", i));
            c.setIsTest(false);
            c.setTotalTransactions(0);
            c.setTotalAmount(BigDecimal.ZERO);
            c.setCreatedAt(now.minusDays(DAYS + 10));
            c.setUpdatedAt(now);
            customerMapper.insert(c);
            out.add(c);
        }
        return out;
    }

    private int seedSlips(LocalDate today, Random rnd, List<Customer> customers, List<Product> products) {
        int made = 0;
        for (int back = DAYS; back >= 1; back--) {
            LocalDate day = today.minusDays(back);
            if (day.getDayOfWeek() == DayOfWeek.SUNDAY) continue;
            int n = 4 + rnd.nextInt(6);
            for (int k = 0; k < n; k++) {
                LocalDateTime at = day.atTime(8 + rnd.nextInt(10), rnd.nextInt(60));
                makeSlip(at, pickCustomer(rnd, customers), products, rnd);
                made++;
            }
        }
        return made;
    }

    /** 常連（最初の 10 人）がよく来る。法人は月結 */
    private static Customer pickCustomer(Random rnd, List<Customer> cs) {
        return rnd.nextInt(10) < 7 ? cs.get(rnd.nextInt(Math.min(10, cs.size()))) : cs.get(rnd.nextInt(cs.size()));
    }

    void makeSlip(LocalDateTime at, Customer c, List<Product> products, Random rnd) {
        int lines = 1 + rnd.nextInt(3);
        List<SlipItem> items = new ArrayList<>();
        List<SlipLineCalculator.TaxLine> taxLines = new ArrayList<>();
        BigDecimal sum = BigDecimal.ZERO;
        BigDecimal net = BigDecimal.ZERO;
        for (int i = 1; i <= lines; i++) {
            Product p = products.get(rnd.nextInt(products.size()));
            BigDecimal gross = BigDecimal.valueOf(20 + rnd.nextInt(780)).add(BigDecimal.valueOf(rnd.nextInt(10), 1));
            BigDecimal dust = p.getDustRate() == null ? BigDecimal.ZERO : p.getDustRate();
            SlipLineCalculator.Line line = SlipLineCalculator.compute(i, new SlipLineCalculator.Input(
                    p.getName(), gross, BigDecimal.ZERO, dust, BigDecimal.ZERO, p.getUnitPrice(), null, null),
                    "PURCHASE", true);
            SlipItem it = new SlipItem();
            it.setLineNo(i);
            it.setProductId(p.getId());
            it.setProductName(p.getName());
            it.setCategory(p.getCategory());
            it.setGrossWeight(line.grossWeight());
            it.setEmptyWeight(line.emptyWeight());
            it.setDustRate(line.dustRate());
            it.setDustDeduction(line.dustDeduction());
            it.setWeightDeduction(line.weightDeduction());
            it.setNetWeight(line.netWeight());
            it.setUnitPrice(line.unitPrice());
            it.setPriceTaxMode(line.priceTaxMode());
            it.setAmount(line.amount());
            it.setUnit(p.getUnit() == null ? "kg" : p.getUnit());
            items.add(it);
            taxLines.add(new SlipLineCalculator.TaxLine(line.amount(), line.priceTaxMode()));
            sum = sum.add(line.amount());
            net = net.add(line.netWeight());
        }
        BigDecimal rate = SlipTaxCalculator.resolveRate("PURCHASE", null, null);
        SlipTaxCalculator.Totals t = SlipLineCalculator.totalsOf("PURCHASE", sum, taxLines, rate, true);
        boolean corp = "CORPORATE".equals(c.getCustomerKind());

        Slip s = new Slip();
        s.setSlipNo(slipMapper.nextSlipNo());
        s.setTransactionDate(at);
        s.setCustomerId(c.getId());
        s.setCustomerName(c.getName());
        s.setPlateNo(c.getPlateNo());
        s.setPlateRegion(c.getPlateRegion());
        s.setPlateClass(c.getPlateClass());
        s.setPlateKana(c.getPlateKana());
        s.setOperatorName("デモ 係員");
        s.setTotalNetWeight(net.setScale(1, RoundingMode.HALF_UP));
        s.setTotalAmount(t.totalAmount());
        s.setTaxAmount(t.taxAmount());
        s.setTaxRate(rate);
        s.setSlipType("PURCHASE");
        s.setStatus("PRINTED");
        s.setPaymentMethod(corp ? "MONTHLY" : "CASH");
        s.setPaymentType(corp ? "MONTHLY" : "CASH");
        s.setPrintedAt(at.plusMinutes(3));
        s.setIsTest(false);
        s.setCreatedAt(at);
        slipMapper.insert(s);
        for (SlipItem it : items) {
            it.setSlipId(s.getId());
            slipItemMapper.insert(it);
        }
        jdbc.update("UPDATE customers SET total_transactions = COALESCE(total_transactions,0) + 1,"
                        + " total_amount = COALESCE(total_amount,0) + ?,"
                        + " last_transaction_at = GREATEST(COALESCE(last_transaction_at, ?), ?) WHERE id = ?",
                t.totalAmount(), at, at, c.getId());
    }
}
