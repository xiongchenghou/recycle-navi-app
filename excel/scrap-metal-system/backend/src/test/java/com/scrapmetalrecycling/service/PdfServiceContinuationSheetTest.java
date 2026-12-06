package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 続き伝票（V124・BOARD #34）の紙: 伝票No. の欄に「n/N」と「続き No.」（大王 2026-09-26 14:2x 方案 B・三連とも）。
 *
 * <p>🔴 行を増やさないこと —— 第 2 区画の価格注記は 7 行・備考 2 行・登録番号付きで崖に一番近い。
 * 添え書きで欄が 2 行に割れると注記が<b>黙って</b>落ちる。</p>
 */
@DisplayName("伝票 PDF: 続き伝票の「n/N」「続き No.」")
class PdfServiceContinuationSheetTest {

    private final PdfService pdf = new PdfService(null, null);

    private static CompanySettings settings() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806").fax("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)")
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").invoiceTitle("仕入伝票")
                .weightTicketTitle("計量票").registrationNumber("T1234567890123").build();
    }

    /** 崖に一番近い形: 7 行満杯・長い品名・備考 2 行 */
    private static SlipPrintDTO.SlipPrintDTOBuilder worst(int slipNo) {
        List<SlipPrintDTO.SlipItemPrintDTO> seven = new ArrayList<>();
        for (int i = 1; i <= 7; i++) {
            seven.add(SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(i).productName("被覆銅線（太物・アルミ混じり）特級")
                    .grossWeight(new BigDecimal("8776.5")).netWeight(new BigDecimal("8776.5"))
                    .unitPrice(new BigDecimal("120")).amount(new BigDecimal("1053180")).build());
        }
        return SlipPrintDTO.builder().slipNo(slipNo).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 9, 26, 14, 30))
                .customerName("架空 続き太郎").plateNo("8888").operatorName("架空 操作員")
                .remarks("軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。")
                .items(seven).totalNetWeight(new BigDecimal("61435.5"))
                .totalAmountBeforeTax(new BigDecimal("6702055")).taxRate(new BigDecimal("10.00"))
                .taxAmount(new BigDecimal("670205")).totalAmount(new BigDecimal("7372260"));
    }

    private static String section(byte[] bytes, int i) {
        return PdfLayoutProbe.inSection(PdfLayoutProbe.read(bytes), i).stream()
                .map(PdfLayoutProbe.Piece::text).collect(Collectors.joining());
    }

    @Test
    @DisplayName("2 枚目: 三連とも「2/2」「続き No.1 枚目」・価格注記は落ちない")
    void secondSheetShowsFractionAndContinuationOnAllThreeSections() {
        byte[] bytes = pdf.buildPdf(worst(100046).sheetNo(2).sheetCount(2).continuationOfSlipNo(100045).build(), settings());
        for (int i = 0; i < 3; i++) {
            String s = section(bytes, i);
            assertThat(s).as("区画 %d", i).contains("伝票No.100046  2/2  続き No.100045車両No.");
        }
        assertThat(section(bytes, 1)).as("🔴 第 2 区画の価格注記").contains("価格に疑問");
    }

    @Test
    @DisplayName("1 枚目: 「1/2」だけ（続き No. は無い）")
    void firstSheetShowsOnlyTheFraction() {
        byte[] bytes = pdf.buildPdf(worst(100045).sheetNo(1).sheetCount(2).build(), settings());
        String s = section(bytes, 2);
        assertThat(s).as("「続き No.」は 2 枚目以降だけ").contains("伝票No.100045  1/2車両No.");
        assertThat(section(bytes, 1)).contains("価格に疑問");
    }

    @Test
    @DisplayName("陽性対照: 1 枚だけの伝票は何も足さない")
    void loneSlipPrintsNoFraction() {
        String s = section(pdf.buildPdf(worst(100047).build(), settings()), 2);
        assertThat(s).as("番号の直後に何も付かない").contains("伝票No.100047車両No.");
    }

    /* ───────── 「N 枚合計」と「担当：○○ 様」（大王 2026-09-26 15:3x） ───────── */

    private static final String STAMP = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    /** PdfService.STAMP_X（朱印の左端 517.4pt） */
    private static final float STAMP_LEFT = 517.4f;

    private static CompanySettings withStamp() {
        CompanySettings c = settings();
        c.setStampImage(STAMP);
        return c;
    }

    private static SlipPrintDTO lastSheet(String customer, String registration, String contact) {
        return worst(100046).customerName(customer).customerInvoiceRegistration(registration)
                .sheetNo(2).sheetCount(2).continuationOfSlipNo(100045)
                .groupTotalAmount(new BigDecimal("14744520")).contactName(contact).build();
    }

    @Test
    @DisplayName("最後の 1 枚: 【備考】の行に「2 枚合計」・控えと本票だけ（計量票は金額の紙ではない）")
    void lastSheetPrintsTheGroupTotalBesideTheRemarksLabel() {
        byte[] bytes = pdf.buildPdf(lastSheet("架空 続き太郎", null, null), withStamp());
        assertThat(section(bytes, 2)).contains("【備考】2 枚合計 ¥14,744,520");
        assertThat(section(bytes, 1)).contains("【備考】2 枚合計 ¥14,744,520").contains("価格に疑問");
        assertThat(section(bytes, 0)).doesNotContain("枚合計");
        assertThat(section(pdf.buildPdf(worst(100045).sheetNo(1).sheetCount(2).build(), withStamp()), 1))
                .as("最後でない枚には出さない").doesNotContain("枚合計");
    }

    @org.junit.jupiter.params.ParameterizedTest(name = "{0}")
    @org.junit.jupiter.params.provider.CsvSource(delimiter = '|', value = {
            "法人・長名・登録番号 | 株式会社ＣＸＺリューションズ関東 | T5010001102178 | 山田 太郎",
            "法人・短名・登録番号 | (株)丸架空 | T5010001102178 | 山田 太郎",
            "法人・短名・番号なし | (株)丸架空 | | 山田 太郎",
            "個人 | 架空 続き太郎 | | ",
    })
    @DisplayName("🔴 担当者を足しても、最も詰まった形で第 2 区画の価格注記が残り、担当者は朱印の手前で止まる")
    void contactNeverPushesThePriceNoteOffOrRunsUnderTheStamp(String label, String customer, String registration, String contact) {
        byte[] bytes = pdf.buildPdf(lastSheet(customer, registration, contact), withStamp());
        List<PdfLayoutProbe.Piece> pieces = PdfLayoutProbe.read(bytes);
        assertThat(section(bytes, 1)).as(label + ": 価格注記").contains("価格に疑問");
        for (int i = 0; i < 3; i++) {
            for (PdfLayoutProbe.Piece p : PdfLayoutProbe.inSection(pieces, i)) {
                if (p.text().contains("担当")) {
                    assertThat(p.right()).as(label + ": 区画 %d の担当者が朱印の下へ潜らない", i).isLessThan(STAMP_LEFT);
                }
            }
        }
        if (contact != null) {
            assertThat(section(bytes, 1)).as(label + ": 担当者が刷られる").contains("担当:" + contact + " 様");
        }
    }

    @Test
    @DisplayName("担当者の名前が長いときは社名ごと字号を縮めて朱印の手前に収め、それでも届くなら担当者のほうを省く")
    void longContactShrinksAndAnImpossibleOneIsDropped() {
        String longName = "寿限無寿限無五劫の擦り切れ海砂利水魚の水行末雲来末風来末";
        byte[] fits = pdf.buildPdf(lastSheet("株式会社ＣＸＺリューションズ関東", "T5010001102178", longName), withStamp());
        for (PdfLayoutProbe.Piece p : PdfLayoutProbe.read(fits)) {
            if (p.text().contains("担当")) assertThat(p.right()).as("縮めて収める").isLessThan(STAMP_LEFT);
        }
        assertThat(section(fits, 1)).contains("担当:" + longName).contains("価格に疑問");

        byte[] dropped = pdf.buildPdf(lastSheet("株式会社ＣＸＺリューションズ関東", "T5010001102178",
                longName + longName + longName), withStamp());
        assertThat(section(dropped, 1)).as("最小の字号でも届かない → 担当者を省く・社名と登録番号は残す")
                .contains("リューションズ関東").contains("T5010001102178").doesNotContain("担当").contains("価格に疑問");
    }
}
