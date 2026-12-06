package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 標題行の会社ブロック（社名＋会社情報）。
 *
 * <p>2026-09-18 大王裁定「三聯とも社名をもっと大きく、大きいほどよい。会社詳細は少し下げて
 * 窮屈にしない。どちらも朱印に重ならないこと」。</p>
 *
 * <p>🔴 <b>この試験が本当に守っているのは「大きくしてもタダだった」という事実のほう。</b>
 * 上部ブロックは朱印の下端（{@code STAMP_SIZE + STAMP_CLEARANCE_PT} = 60.8pt）まで
 * {@code stampShortfallPt} が空白で押し下げており、社名 14pt の時点で中身は 55.2pt しか
 * 無かった —— <b>5.6pt がただ空いていた</b>。社名 +3pt と行間 +2.5pt はそこへ収まるので、
 * 表の上端は 1pt も動かず縦予算も減らない（実測で確認）。<b>これ以上大きくすると
 * 1pt ごとに区2 の脚注の余白（実測 8.4pt しかない）を削る</b>ので、
 * 下の {@code companyBlockStillFitsUnderTheStampFloor} が上限の見張りになっている。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("会社ブロック: 社名は最大まで大きく、ただし朱印にも縦予算にも食い込まない")
class PdfServiceCompanyNameBlockTest {

    @Mock private SlipService slipService;
    @Mock private CompanySettingsService companySettingsService;
    @InjectMocks private PdfService pdfService;

    private static final float MM = 2.8346f;
    private static final float PAGE_H = 841.89f;
    private static final float SECTION_H = 99 * MM;
    /** 実装と同じ値。STAMP_X = 210mm - 7mm - 58pt */
    private static final float STAMP_LEFT_X = 210 * MM - 7 * MM - 58f;

    private static String stampPng() {
        byte[] png = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(png);
    }

    /** 本番 company_settings の実値（2026-09-18 SSM 実測。登録番号は空） */
    private static CompanySettings.CompanySettingsBuilder prod() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)")
                .stampImage(stampPng())
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").weightTicketTitle("計量票");
    }

    private static SlipPrintDTO slip() {
        return SlipPrintDTO.builder().slipNo(100014).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 9, 18, 16, 25))
                .customerName("山口").plateNo("88").operatorName("四本松 誠")
                .totalNetWeight(new BigDecimal("21.0"))
                .totalAmount(new BigDecimal("6300")).taxAmount(new BigDecimal("573"))
                .items(List.of(SlipPrintDTO.SlipItemPrintDTO.builder()
                        .lineNo(1).productName("アルミガラA（付物無）")
                        .grossWeight(new BigDecimal("21.0")).netWeight(new BigDecimal("21.0"))
                        .unitPrice(new BigDecimal("300")).amount(new BigDecimal("6300")).build()))
                .build();
    }

    /** 区画 i（0..2）の描画片だけ。紙の上端からの座標系に直して返す。 */
    private static List<PdfLayoutProbe.Piece> section(byte[] pdf, int i) {
        float top = i * SECTION_H, bottom = top + SECTION_H;
        return PdfLayoutProbe.read(pdf).stream()
                .filter(p -> PAGE_H - p.baselineY() > top && PAGE_H - p.baselineY() < bottom)
                .toList();
    }

    private static PdfLayoutProbe.Piece piece(List<PdfLayoutProbe.Piece> pieces, String needle) {
        return pieces.stream().filter(p -> p.text().contains(needle)).findFirst().orElse(null);
    }

    @Test
    @DisplayName("⭐ 三聯とも社名は 17pt で刷られる（大王 2026-09-18「大きいほどよい」）")
    void theCompanyNameIsSeventeenPointInAllThreeSections() {
        byte[] pdf = pdfService.buildPdf(slip(), prod().build());
        for (int i = 0; i < 3; i++) {
            var name = piece(section(pdf, i), "仁和商事");
            assertThat(name).as("区画%d の社名が読めること", i + 1).isNotNull();
            assertThat(name.fontSize()).as("区画%d の社名の字号", i + 1).isEqualTo(17f);
        }
    }

    @Test
    @DisplayName("⭐ 社名を大きくしても朱印の下へは入らない — 長い社名は字号のほうが折れる")
    void aLongCompanyNameShrinksInsteadOfSlidingUnderTheStamp() {
        // 設定画面で正式名称に変えた日を想定（本番の「仁和商事(株)」の 3 倍近い長さ）
        byte[] pdf = pdfService.buildPdf(slip(),
                prod().companyName("株式会社仁和商事　厚木リサイクルセンター").build());

        var name = piece(section(pdf, 0), "株式会社仁和商事");
        assertThat(name).as("長い社名も刷られること（消してはいけない）").isNotNull();
        assertThat(name.right())
                .as("社名の右端が朱印の左端(%.1fpt)を越えていないこと。越えると印影に沈んで読めない",
                        STAMP_LEFT_X)
                .isLessThanOrEqualTo(STAMP_LEFT_X);
        assertThat(name.fontSize())
                .as("収めるために字号は落ちるが、本番で4年間刷ってきた 14pt は割らない"
                        + "（下限でも入らない長さなら、字を潰さず折り返す）")
                .isLessThanOrEqualTo(17f).isGreaterThanOrEqualTo(14f);
    }

    @Test
    @DisplayName("社名と会社情報は離れている（大王「窮屈に見える」）")
    void theCompanyDetailsSitClearOfTheName() {
        byte[] pdf = pdfService.buildPdf(slip(), prod().build());
        var pieces = section(pdf, 0);
        var name = piece(pieces, "仁和商事");
        var addr = piece(pieces, "〒243-0023");
        assertThat(name).isNotNull();
        assertThat(addr).isNotNull();
        // 社名のベースライン → 住所のベースライン。字の高さ(17pt)＋隙間(5pt)ぶんは空く。
        assertThat((PAGE_H - addr.baselineY()) - (PAGE_H - name.baselineY()))
                .as("社名と住所のベースライン間隔(pt)。詰めると大王の「窮屈」が戻る")
                .isGreaterThanOrEqualTo(12f);
    }

    @Test
    @DisplayName("🔴 会社ブロックは朱印が既に押し下げている高さの内側に収まっている"
            + " — ここが赤いなら、社名の拡大がついに縦予算を食い始めた")
    void companyBlockStillFitsUnderTheStampFloor() {
        byte[] pdf = pdfService.buildPdf(slip(), prod().build());
        var imgs = PdfLayoutProbe.readImages(pdf);
        var lines = PdfLayoutProbe.readHorizontalLines(pdf, 20f, 2.5f);

        float stampBottom = imgs.stream().map(im -> PAGE_H - im.bottom())
                .filter(y -> y < SECTION_H).findFirst().orElseThrow();
        // 宛名の下線の次に現れる水平線＝ヘッダ表の上端
        float tableTop = lines.stream().map(l -> PAGE_H - l.y())
                .filter(y -> y > 5 && y < SECTION_H).sorted().skip(1).findFirst().orElseThrow();

        float gapMm = (tableTop - stampBottom) * 0.3528f;
        assertThat(gapMm)
                .as("朱印の下端と表の上端の間隔(mm)。1mm ちょうど＝上部は朱印が決めた高さのまま"
                        + "（＝社名の拡大はタダ）。これより広がったということは会社ブロックが"
                        + "朱印より背高くなった＝そのぶん区2 の脚注の余白 8.4pt を削っている。"
                        + "広げたいなら BASE_SLACK_PT を測り直し、脚注が生きることを確かめること")
                .isBetween(0.85f, 1.25f);
    }
}
