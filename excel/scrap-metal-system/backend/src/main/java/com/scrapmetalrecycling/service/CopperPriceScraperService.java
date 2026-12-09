package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.dto.MarketPriceDTO;
import com.scrapmetalrecycling.entity.MarketPrice;
import com.scrapmetalrecycling.entity.PriceAlert;
import com.scrapmetalrecycling.entity.PriceAlertConfig;
import com.scrapmetalrecycling.mapper.MarketPriceMapper;
import com.scrapmetalrecycling.mapper.PriceAlertConfigMapper;
import com.scrapmetalrecycling.mapper.PriceAlertMapper;
import lombok.RequiredArgsConstructor;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.select.Elements;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
@RequiredArgsConstructor
public class CopperPriceScraperService {

    private static final Logger log = LoggerFactory.getLogger(CopperPriceScraperService.class);
    private static final String JX_URL = "https://www.jx-nmm.com/cuprice/";
    private static final String USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    // JX金属 price is in 円/トン. Valid range: 500,000 ~ 5,000,000
    private static final BigDecimal MIN_PRICE_PER_TON = new BigDecimal("500000");
    private static final BigDecimal MAX_PRICE_PER_TON = new BigDecimal("5000000");
    private static final BigDecimal THOUSAND = new BigDecimal("1000");

    private static final Pattern DATE_PATTERN = Pattern.compile("(\\d{1,2})月(\\d{1,2})日");

    private final MarketPriceMapper marketPriceMapper;
    private final MarketPriceService marketPriceService;
    private final PriceAlertConfigMapper alertConfigMapper;
    private final PriceAlertMapper alertMapper;

    @Scheduled(cron = "0 0 9,12,15 * * MON-FRI", zone = "Asia/Tokyo")
    public void scheduledFetch() {
        log.info("Scheduled copper price fetch starting...");
        try {
            fetchAndSave();
        } catch (Exception e) {
            log.error("Scheduled copper price fetch failed: {}", e.getMessage(), e);
        }
    }

    @Transactional
    public MarketPriceDTO fetchAndSave() {
        if (com.scrapmetalrecycling.config.DemoMode.blocks("JX 建値の取得")) throw new IllegalStateException("デモ環境では JX 建値を取りに行きません");
        log.info("Fetching copper price from JX Metals...");

        try {
            Document doc = Jsoup.connect(JX_URL)
                    .userAgent(USER_AGENT)
                    .timeout(15_000)
                    .get();

            BigDecimal pricePerTon = null;
            String dateStr = null;

            // Strategy: Parse the "最近の銅建値改定の履歴" accordion section
            // Structure: <th class="cell-style2 gp-al-center">3月5日</th>
            //            <td class="gp-al-center">2,050,000円</td>
            // The accordion "2026年" is marked with is-default-open

            // Find the default-open accordion (current year)
            Element openAccordion = doc.selectFirst(".accordion-layout.is-default-open");
            if (openAccordion != null) {
                Elements rows = openAccordion.select("tr");
                // Get the LAST row with data (most recent price)
                for (int i = rows.size() - 1; i >= 0; i--) {
                    Element row = rows.get(i);
                    Element dateCell = row.selectFirst("th.cell-style2");
                    Element priceCell = row.selectFirst("td");

                    if (dateCell == null || priceCell == null) continue;

                    String priceTxt = priceCell.text().replaceAll("[,\\s円]", "").trim();
                    try {
                        BigDecimal val = new BigDecimal(priceTxt);
                        if (val.compareTo(MIN_PRICE_PER_TON) >= 0 && val.compareTo(MAX_PRICE_PER_TON) <= 0) {
                            pricePerTon = val;
                            dateStr = dateCell.text().trim();
                            break;
                        }
                    } catch (NumberFormatException ignored) {}
                }
            }

            // Fallback: scan ALL tables for gp-al-center cells with price-like values
            if (pricePerTon == null) {
                Elements allCells = doc.select("td.gp-al-center, td.gp-al-right");
                for (int i = allCells.size() - 1; i >= 0; i--) {
                    String text = allCells.get(i).text().replaceAll("[,\\s円]", "").trim();
                    try {
                        BigDecimal val = new BigDecimal(text);
                        if (val.compareTo(MIN_PRICE_PER_TON) >= 0 && val.compareTo(MAX_PRICE_PER_TON) <= 0) {
                            pricePerTon = val;
                            // Try to find date from previous sibling or parent row
                            Element parentRow = allCells.get(i).parent();
                            if (parentRow != null) {
                                Element th = parentRow.selectFirst("th");
                                if (th != null) dateStr = th.text().trim();
                            }
                            break;
                        }
                    } catch (NumberFormatException ignored) {}
                }
            }

            if (pricePerTon == null) {
                log.warn("Could not extract copper price from JX Metals page");
                throw new RuntimeException("JX金属サイトから銅建値を抽出できませんでした");
            }

            // Convert 円/トン → 円/kg (÷1000, round to 1 decimal)
            BigDecimal pricePerKg = pricePerTon.divide(THOUSAND, 1, RoundingMode.HALF_UP);

            // Parse date if available
            LocalDate priceDate = LocalDate.now();
            if (dateStr != null) {
                Matcher m = DATE_PATTERN.matcher(dateStr);
                if (m.find()) {
                    int month = Integer.parseInt(m.group(1));
                    int day = Integer.parseInt(m.group(2));
                    priceDate = LocalDate.of(LocalDate.now().getYear(), month, day);
                }
            }

            log.info("JX Metals copper price: ¥{}/トン = ¥{}/kg (date: {})", pricePerTon, pricePerKg, dateStr);

            // Check for price change and generate alert
            // 比較相手は同じ JX金属 の前回値だけ。metals-api の市場参考価格と
            // 突き合わせると、値動きではなく口径の差が警報になる
            MarketPrice latestExisting = marketPriceMapper.findLatestByTypeAndSource("COPPER", "JX金属");
            if (latestExisting != null && latestExisting.getDomesticPrice() != null) {
                checkAndAlert("COPPER", "JX金属", latestExisting.getDomesticPrice(), pricePerKg);
            }

            // Save to market_prices
            MarketPriceDTO dto = MarketPriceDTO.builder()
                    .priceDate(priceDate)
                    .metalType("COPPER")
                    .domesticPrice(pricePerKg)
                    .source("JX金属")
                    .operatorName("システム自動取得")
                    .notes("JX公表: " + (dateStr != null ? dateStr : "") + " ¥" + pricePerTon + "/トン")
                    .build();

            return marketPriceService.save(dto);

        } catch (RuntimeException e) {
            throw e;
        } catch (Exception e) {
            log.error("Failed to fetch copper price from JX Metals: {}", e.getMessage(), e);
            throw new RuntimeException("銅価格の取得に失敗しました: " + e.getMessage());
        }
    }

    private void checkAndAlert(String metalType, String source, BigDecimal oldPrice, BigDecimal newPrice) {
        if (oldPrice.compareTo(BigDecimal.ZERO) == 0) return;
        if (oldPrice.compareTo(newPrice) == 0) return;

        BigDecimal changeAmount = newPrice.subtract(oldPrice);
        BigDecimal changePercent = changeAmount.multiply(new BigDecimal("100"))
                .divide(oldPrice, 2, RoundingMode.HALF_UP);

        LambdaQueryWrapper<PriceAlertConfig> qw = new LambdaQueryWrapper<>();
        qw.eq(PriceAlertConfig::getMetalType, metalType)
          .eq(PriceAlertConfig::getIsEnabled, true);
        PriceAlertConfig config = alertConfigMapper.selectOne(qw);

        if (config == null) return;

        boolean shouldAlert;
        if ("AMOUNT".equals(config.getThresholdType())) {
            shouldAlert = changeAmount.abs().compareTo(config.getThresholdValue()) >= 0;
        } else {
            shouldAlert = changePercent.abs().compareTo(config.getThresholdValue()) >= 0;
        }

        if (shouldAlert) {
            LocalDate alertDate = LocalDate.now();
            PriceAlert alert = PriceAlert.builder()
                    .metalType(metalType)
                    // どの系列の値動きなのかを残す。自社建値と市場参考価格が
                    // 同じ「銅」として並ぶと、画面はどちらの話か言えない
                    .sourceName(source)
                    .oldPrice(oldPrice)
                    .newPrice(newPrice)
                    .changeAmount(changeAmount)
                    .changePercent(changePercent)
                    .alertDate(alertDate)
                    .build();

            // V24 の重複防止indexは product_name IS NOT NULL の競合アラートだけが対象。
            // 金属相場アラートは product_name=NULL なので、署名ごとのtransaction lock後に
            // NULL安全な存在確認を行い、手入力・定時取得の競合でも通知を二重送信しない。
            String signature = String.join("|",
                    alertDate.toString(),
                    metalType,
                    source == null ? "" : source,
                    "",
                    oldPrice.stripTrailingZeros().toPlainString(),
                    newPrice.stripTrailingZeros().toPlainString());
            alertMapper.lockSignature(signature);
            if (alertMapper.countMatching(alertDate, metalType, source, null, oldPrice, newPrice) > 0) {
                log.info("Duplicate price alert suppressed: {} {} {} -> {}", metalType, source, oldPrice, newPrice);
                return;
            }
            alertMapper.insert(alert);
            log.warn("PRICE ALERT: {} changed from ¥{} to ¥{} ({}%, ¥{})",
                    metalType, oldPrice, newPrice, changePercent, changeAmount);
            // 記録だけ（画面の変動履歴）。通知はしない —— 値が ¥10 動くたびの「【価格変動アラート】」は
            // 大王 2026-10-31 に周报（毎週月曜）＋大変動の快报へ置き換えた（MetalMarketReportService）
        }
    }

    /**
     * 前回値と比べて、しきい値を超えていれば変動アラートを立てる。
     *
     * <p><b>比較相手は同じ出どころの前回値に限る。</b>
     * market_prices には同じ metal_type に自社建値（JX金属・手入力）と
     * 市場参考価格（metals-api(LME)）が同居していて、出どころを見ずに
     * 「最新1行」を前回値にすると<b>互いを自分の前回値と誤認して毎回対で警報が出る</b>
     * （本番実測: ¥2,280 ⇄ ¥2,068.6 が往復。1 日 2 回走るので毎日 2 対が積まれていた）。
     * 前端は同日往復を畳んで画面には出さないようにしたが、それは止血であって、
     * 出ないようにするのはここ。</p>
     */
    @Transactional
    public void checkPriceChangeAlert(String metalType, String source, BigDecimal newPrice) {
        MarketPrice latest = marketPriceMapper.findLatestByTypeAndSource(metalType, source);
        if (latest != null && latest.getDomesticPrice() != null) {
            checkAndAlert(metalType, source, latest.getDomesticPrice(), newPrice);
        }
    }
}
