package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 標題の下へ落ちた長い宛名（法人名＋登録番号）が、右の会社情報（営業時間の行）と重ならない（2026-09-27）。
 *
 * <p>字面の箱は「ベースライン −0.12em 〜 +0.88em」で近似する（Noto CJK の和字の字面）。
 * 会社情報の列（x ≥ 372pt）に在る小さい字（会社名 17pt を除く）と、宛名の行の字が、
 * 横にも縦にも重なる組を探し、<b>1 組も無い</b>こと・縦の間が 1pt 以上あることを見る。</p>
 *
 * <p>縮める順（大王 2026-09-27 問答卡「登録番号一定要印，改成缩小客户名」）: ① 番号・敬称・担当者を 6.5pt まで
 * ② それでも越えるなら顧客名（09-03「16pt のまま」の例外）。<b>番号は省かない</b>。</p>

 */
class PdfServiceCustomerNameCompanyOverlapTest {

    private final PdfService pdf = new PdfService(null, null);
    private static final float MM = 2.8346f, SECTION_H = 99 * MM;
    private static final float COMPANY_COL_X = 15 * MM + (210 * MM - 15 * MM - 7 * MM) * 0.63f;

    private static String stampPng() {
        try {
            java.awt.image.BufferedImage img =
                    new java.awt.image.BufferedImage(200, 200, java.awt.image.BufferedImage.TYPE_INT_ARGB);
            java.awt.Graphics2D g = img.createGraphics();
            g.setColor(new java.awt.Color(200, 30, 30));
            g.fillOval(0, 0, 199, 199);
            g.dispose();
            var out = new java.io.ByteArrayOutputStream();
            javax.imageio.ImageIO.write(img, "png", out);
            return java.util.Base64.getEncoder().encodeToString(out.toByteArray());
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static CompanySettings settings(boolean stamp) {
        return CompanySettings.builder().id(1L).stampImage(stamp ? stampPng() : null)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806").fax("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)").registrationNumber("T1234567890123")
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").invoiceTitle("仕入伝票")
                .weightTicketTitle("計量票").build();
    }

    private static SlipPrintDTO slip(String name, String reg, int rows) {
        List<SlipPrintDTO.SlipItemPrintDTO> items = new java.util.ArrayList<>();
        for (int i = 1; i <= rows; i++) {
            items.add(SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(i).productName("鋼くず")
                    .grossWeight(new BigDecimal("1000.0")).netWeight(new BigDecimal("1000.0"))
                    .unitPrice(new BigDecimal("50")).amount(new BigDecimal("50000")).build());
        }
        return SlipPrintDTO.builder().slipNo(90060).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 9, 27, 10, 30))
                .customerName(name).customerInvoiceRegistration(reg.isEmpty() ? null : reg)
                .plateNo("8888").operatorName("架空 操作員")
                .remarks(rows < 7 ? null : "軽トラ2台分・雨天のため水分控除あり、次回は事前にご連絡をお願いします。"
                        + "ダンプ1台分は明日持ち込み予定。支払は月末締めで振込、端数は切り捨てで了承済み。")
                .items(items)
                .totalNetWeight(new BigDecimal("1000.0")).totalAmountBeforeTax(new BigDecimal("45455"))
                .taxRate(new BigDecimal("10.00")).taxAmount(new BigDecimal("4545")).totalAmount(new BigDecimal("50000"))
                .build();
    }

    private static float top(PdfLayoutProbe.Piece p) { return p.baselineY() + 0.88f * p.fontSize(); }
    private static float bottom(PdfLayoutProbe.Piece p) { return p.baselineY() - 0.12f * p.fontSize(); }

    @ParameterizedTest(name = "{0}")
    @CsvSource({
            // 宛名, 登録番号, 担当者, 明細行数, 朱印, 顧客名を縮めるか（SHRINK_NAME / KEEP_NAME）
            "①番号を縮める: 法人名 16 字＋番号, 架空リサイクル株式会社関東事業部, T9999999999999, '', 1, false, KEEP_NAME",
            "①番号を縮める: 同じ宛名・明細 7 行・長い備考, 架空リサイクル株式会社関東事業部, T9999999999999, '', 7, false, KEEP_NAME",
            "①番号を縮める: 朱印あり, 架空リサイクル株式会社関東事業部, T9999999999999, '', 1, true, KEEP_NAME",
            "②顧客名を縮める: 法人名 18 字＋番号（番号 4pt 前後なら入るが下限 6.5pt で止める）, 架空リサイクル株式会社関東事業部厚木, T9999999999999, '', 1, false, SHRINK_NAME",
            "②顧客名を縮める: 法人名 19 字＋番号・明細 7 行, 架空リサイクル株式会社関東事業部厚木所, T9999999999999, '', 7, false, SHRINK_NAME",
            "②顧客名を縮める: 朱印あり, 架空リサイクル株式会社関東事業部厚木所, T9999999999999, '', 1, true, SHRINK_NAME",
            "②顧客名を縮める: 担当者つき, 架空リサイクル株式会社関東事業部, T9999999999999, 架空 担当, 1, false, SHRINK_NAME",
            "②顧客名を縮める: 名前だけで会社情報の列へ入る 24 字, 架空リサイクル株式会社関東事業部厚木営業所第二, '', '', 1, false, SHRINK_NAME",
            "対照: 法人名 12 字＋番号（越えない）, 架空リサイクル株式会社関東, T9999999999999, '', 1, false, KEEP_NAME",
            "対照: 短い個人名, 架空 太郎, '', '', 1, false, KEEP_NAME",
    })
    @DisplayName("🔴 宛名の字と会社情報の字が重ならない（3 連とも）")
    void customerNameNeverTouchesCompanyInfo(String label, String name, String reg, String contact, int rows,
                                             boolean stamp, String expected) {
        SlipPrintDTO slip = slip(name, reg, rows);
        if (!contact.isEmpty()) slip.setContactName(contact);
        List<PdfLayoutProbe.Piece> pieces = PdfLayoutProbe.read(pdf.buildPdf(slip, settings(stamp)));
        String head = name.substring(0, 4);
        for (int section = 0; section <= 2; section++) {
            List<PdfLayoutProbe.Piece> sec = PdfLayoutProbe.inSection(pieces, section);
            PdfLayoutProbe.Piece first = PdfLayoutProbe.find(sec, head);
            assertThat(first).as("母数: 区画 " + section + " に宛名が在る").isNotNull();
            float lineY = first.baselineY();
            List<PdfLayoutProbe.Piece> nameLine = sec.stream()
                    .filter(p -> Math.abs(p.baselineY() - lineY) < 1f).toList();
            List<PdfLayoutProbe.Piece> company = sec.stream()
                    .filter(p -> p.left() >= COMPANY_COL_X - 1f && p.fontSize() < 12f && p.baselineY() > lineY)
                    .toList();
            assertThat(company).as("母数: 区画 " + section + " の会社情報の行").hasSizeGreaterThanOrEqualTo(3);
            if (!reg.isEmpty()) {
                // 🔴 大王 2026-09-27「登録番号一定要印」—— 重なりを番号を落として消していないこと
                assertThat(nameLine).as("区画 " + section + " の宛名に登録番号が残る")
                        .anyMatch(p -> p.text().contains(reg));
            }
            if (!contact.isEmpty()) {
                assertThat(nameLine).as("区画 " + section + " の担当者").anyMatch(p -> p.text().contains(contact));
            }
            // 顧客名を縮めるのは会社情報に重なる長い宛名のときだけ（09-03「16pt」の例外）
            if (expected.equals("SHRINK_NAME")) {
                assertThat(first.fontSize()).as("区画 " + section + " の顧客名は縮める").isLessThan(16f);
            } else {
                assertThat(first.fontSize()).as("区画 " + section + " の顧客名は 16pt のまま").isEqualTo(16f);
            }
            // 番号・敬称を縮めても、会社情報の下限（6.5pt）より小さくしない
            // （担当者は朱印を避ける既存の道と同じ 5.5pt が下限）
            assertThat(nameLine).as("区画 " + section + " の宛名の字号の下限")
                    .allSatisfy(p -> assertThat(p.fontSize())
                            .isGreaterThanOrEqualTo(p.text().contains("担当") ? 5.5f : 6.5f));
            for (PdfLayoutProbe.Piece n : nameLine) {
                for (PdfLayoutProbe.Piece c : company) {
                    boolean xOverlap = n.left() < c.right() && c.left() < n.right();
                    if (!xOverlap) continue;
                    assertThat(bottom(c) - top(n))
                            .as("区画 " + section + "「" + n.text() + "」と会社情報「" + c.text() + "」の縦の間（pt）")
                            .isGreaterThanOrEqualTo(1f);
                }
            }
        }
    }
}
