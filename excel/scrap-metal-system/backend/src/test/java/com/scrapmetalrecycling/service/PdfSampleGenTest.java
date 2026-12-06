package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

import java.math.BigDecimal;
import java.nio.file.*;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/** 大王に見せる見本 PDF を書き出す。-Dsample.out=<dir> を付けたときだけ走る */
@EnabledIfSystemProperty(named = "sample.out", matches = ".+")
class PdfSampleGenTest {

    private final PdfService pdf = new PdfService(null, null);

    private static String stamp() {
        try {
            return Files.readString(Path.of(System.getProperty("sample.stamp", "/dev/null")));
        } catch (Exception e) { return null; }
    }

    private static CompanySettings.CompanySettingsBuilder base() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806").fax("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)")
                .stampImage(stamp())
                .footerNote1("※5万円以上は、印紙代:200円はお客様のご負担となります。")
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").invoiceTitle("仕入伝票")
                .weightTicketTitle("計量票");
    }

    private static SlipPrintDTO.SlipItemPrintDTO item(int no, String name, String w, String up, String amt) {
        return SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(no).productName(name)
                .grossWeight(new BigDecimal(w)).netWeight(new BigDecimal(w))
                .unitPrice(new BigDecimal(up)).amount(new BigDecimal(amt)).build();
    }

    private static SlipPrintDTO.SlipPrintDTOBuilder slip(String type, String cust) {
        return SlipPrintDTO.builder().slipNo(90026).slipType(type)
                .transactionDate(LocalDateTime.of(2026, 8, 18, 1, 30))
                .customerName(cust).plateNo("88").operatorName("四本松 誠");
    }

    private void write(String name, byte[] bytes) throws Exception {
        Path p = Path.of(System.getProperty("sample.out"), name);
        Files.createDirectories(p.getParent());
        Files.write(p, bytes);
        System.out.printf("  書き出し %-34s %6.1f KB%n", name, bytes.length / 1024.0);
    }

    @Test
    void generate() throws Exception {
        // ① 大王の実例そのもの（売り）
        write("1_売上_大王の実例.pdf", pdf.buildPdf(
                slip("SALE", "山口")
                        .items(List.of(item(1, "アルミホイール", "777", "400", "310800")))
                        .totalNetWeight(new BigDecimal("777"))
                        .totalAmountBeforeTax(new BigDecimal("310800"))
                        .taxRate(new BigDecimal("10.00")).taxAmount(new BigDecimal("31080"))
                        .totalAmount(new BigDecimal("341880")).build(),
                base().build()));

        // ② 同じ中身の買い伝票（改悪していないかの対照）
        write("2_仕入_同じ中身.pdf", pdf.buildPdf(
                slip("PURCHASE", "山口")
                        .items(List.of(item(1, "アルミホイール", "777", "400", "310800")))
                        .totalNetWeight(new BigDecimal("777"))
                        .totalAmountBeforeTax(new BigDecimal("282546"))
                        .taxRate(new BigDecimal("10.00")).taxAmount(new BigDecimal("28254"))
                        .totalAmount(new BigDecimal("310800")).build(),
                base().build()));

        // ③ 最長級の実顧客名 — 朱印に潜らないか
        write("3_仕入_最長の顧客名.pdf", pdf.buildPdf(
                slip("PURCHASE", "(株)ＣＸＺリューションズ（Ｔ５０１０００１１０２１７８）")
                        .items(List.of(item(1, "被覆銅線（太物・アルミ混じり）特級", "8776.5", "120", "1053180")))
                        .totalNetWeight(new BigDecimal("8776.5"))
                        .totalAmountBeforeTax(new BigDecimal("957436"))
                        .taxRate(new BigDecimal("10.00")).taxAmount(new BigDecimal("95744"))
                        .totalAmount(new BigDecimal("1053180")).build(),
                base().registrationNumber("T1234567890123").build()));

        // ④ 最悪ケース — 7行満杯 + 長品名 + 備考2行 + 登録番号 + 5万円超（印紙枠あり）
        List<SlipPrintDTO.SlipItemPrintDTO> seven = new ArrayList<>();
        for (int i = 1; i <= 7; i++) seven.add(item(i, "被覆銅線（太物・アルミ混じり）特級", "8776.5", "120", "1053180"));
        write("4_仕入_最悪ケース.pdf", pdf.buildPdf(
                slip("PURCHASE", "山口")
                        .remarks("軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。")
                        .items(seven).totalNetWeight(new BigDecimal("61435.5"))
                        .totalAmountBeforeTax(new BigDecimal("6702055"))
                        .taxRate(new BigDecimal("10.00")).taxAmount(new BigDecimal("670205"))
                        .totalAmount(new BigDecimal("7372260")).build(),
                base().registrationNumber("T1234567890123").build()));

        // ⑤ 8% の伝票（実在する）
        write("5_売上_8パーセント.pdf", pdf.buildPdf(
                slip("SALE", "富山繫商事")
                        .items(List.of(item(1, "ステンレスB(付物有)", "1234.5", "120", "148140")))
                        .totalNetWeight(new BigDecimal("1234.5"))
                        .totalAmountBeforeTax(new BigDecimal("148140"))
                        .taxRate(new BigDecimal("8.00")).taxAmount(new BigDecimal("11851"))
                        .totalAmount(new BigDecimal("159991")).build(),
                base().build()));

        // ⑥ 情報未提供の差し引き（扣税）— 明細 ¥147,515 を 80% で引いて ¥144,880
        write("6_仕入_扣税あり.pdf", pdf.buildPdf(
                slip("PURCHASE", "佐藤")
                        .items(List.of(item(1, "雑品（家電混じり）", "2950.3", "50", "147515")))
                        .totalNetWeight(new BigDecimal("2950.3"))
                        .totalAmountBeforeTax(new BigDecimal("131709"))
                        .taxRate(new BigDecimal("10.00")).taxAmount(new BigDecimal("13171"))
                        .totalAmount(new BigDecimal("144880"))
                        .deductionAmount(new BigDecimal("2635"))
                        .transitionalRate(80).build(),
                base().build()));

        // ⑦ 扣税 × 最悪ケース — 7行満杯 + 備考2行 + 登録番号 + 印紙枠。99mm の崖に一番近い
        List<SlipPrintDTO.SlipItemPrintDTO> seven2 = new ArrayList<>();
        for (int i = 1; i <= 7; i++) seven2.add(item(i, "被覆銅線（太物・アルミ混じり）特級", "8776.5", "120", "1053180"));
        write("7_仕入_扣税あり最悪ケース.pdf", pdf.buildPdf(
                slip("PURCHASE", "山口")
                        .remarks("軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。")
                        .items(seven2).totalNetWeight(new BigDecimal("61435.5"))
                        .totalAmountBeforeTax(new BigDecimal("6580410"))
                        .taxRate(new BigDecimal("10.00")).taxAmount(new BigDecimal("658041"))
                        .totalAmount(new BigDecimal("7238450"))
                        .deductionAmount(new BigDecimal("133810"))
                        .transitionalRate(80).build(),
                base().registrationNumber("T1234567890123").build()));
    }
}
