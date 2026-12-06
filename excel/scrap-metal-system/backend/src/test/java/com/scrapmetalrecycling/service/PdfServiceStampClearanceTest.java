package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SlipPrintDTO;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.InjectMocks;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 朱印が表の枠線に食い込まないこと。
 *
 * <p><b>なぜ要るか</b>（2026-09-17 の事故）: 朱印は<b>絶対座標</b>で描かれ（区画の上端から
 * {@code PAD_TOP}）、表は<b>流し込み</b>で上から積み上がる。両者を結ぶものがコードに無く、
 * 会社情報の行送りを 6.15pt 詰めた便で表だけが上へ動き、<b>朱印の下へ 2.06mm 食い込んだまま
 * 本番へ配布した</b>（3 区画とも）。事故の前も余裕は 0.3pt しか無く、上部の高さを触る人が
 * いれば誰でも壊せる状態だった。</p>
 *
 * <p>🔴 <b>止められなかった理由は「朱印と罫線の位置関係を見る機械が 1 つも無かった」こと。</b>
 * 字号も余白も全部緑のまま出て行った。採寸は PDF を SVG へ変換して外部ツールでやるしか
 * 手段が無く、テストからは届かなかった。この試験と
 * {@link PdfLayoutProbe#readHorizontalLines} がその穴を塞ぐ。</p>
 *
 * <p>⚠️ <b>朱印を上へ逃がす修正はできない。</b> 第 1 区画の上は紙の端（残り 1.6mm）、
 * 第 2・3 区画の上は<b>マイクロミシン</b>（99mm / 198mm・実紙の規格）で、跨ぐと印影が
 * 破り取られる。逃がせるのは下（＝表を下げる）だけ。</p>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("朱印: 表の枠線に食い込まない")
class PdfServiceStampClearanceTest {

    @Mock private SlipService slipService;
    @Mock private CompanySettingsService companySettingsService;
    @InjectMocks private PdfService pdfService;

    private static final float MM = 2.8346f;
    private static final float PAGE_H = 841.89f;
    private static final float SECTION_H = 99 * MM;
    /** 実装と同じ値。ここを直すときは PdfService.STAMP_CLEARANCE_PT も一緒に動かすこと */
    private static final float CLEARANCE_PT = 2.8f;

    /** 位置だけ測れればよいので 1x1 の PNG を朱印に使う（実画像は本番 DB にしかない） */
    private static String stampPng() {
        byte[] png = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(png);
    }

    private static CompanySettings.CompanySettingsBuilder settings() {
        return CompanySettings.builder().id(1L)
                .companyName("仁和商事(株)").postalCode("〒243-0023")
                .address("神奈川県厚木市戸田1282").phone("046-401-1806")
                .businessHours("8:00-19:00 年中無休(年始年末除外)")
                .stampImage(stampPng())
                .footerNote1("※5万円超は、印紙代:200円はお客様のご負担となります。")
                .footerNote2("＊価格に疑問がある場合はお知らせください、適切な範囲で調整いたします。")
                .copy1Label("仕入伝票(控)").copy2Label("仕入伝票").weightTicketTitle("計量票");
    }

    private static SlipPrintDTO slip(String customer, int itemCount) {
        List<SlipPrintDTO.SlipItemPrintDTO> items = new ArrayList<>();
        for (int i = 1; i <= itemCount; i++) {
            items.add(SlipPrintDTO.SlipItemPrintDTO.builder().lineNo(i).productName("アルミガラA（付物無）")
                    .grossWeight(new BigDecimal("21.0")).netWeight(new BigDecimal("21.0"))
                    .unitPrice(new BigDecimal("300")).amount(new BigDecimal("6300")).build());
        }
        return SlipPrintDTO.builder().slipNo(100014).slipType("PURCHASE")
                .transactionDate(LocalDateTime.of(2026, 9, 17, 22, 47))
                .customerName(customer).plateNo("88").operatorName("四本松 誠")
                .totalAmount(new BigDecimal("6300")).taxAmount(new BigDecimal("573"))
                .items(items).build();
    }

    /** 区画 i の「朱印の下端」と「その下で最初に現れる表の罫線」の間隔(mm)。紙の上端からの座標で測る */
    private float[] clearancesMm(byte[] pdf) {
        var imgs = PdfLayoutProbe.readImages(pdf);
        var lines = PdfLayoutProbe.readHorizontalLines(pdf, 20f, 2.5f);
        float[] out = new float[3];
        for (int i = 0; i < 3; i++) {
            final float top = i * SECTION_H, bottom = top + SECTION_H;
            Float stampBottom = imgs.stream()
                    .map(im -> new float[]{PAGE_H - im.top(), PAGE_H - im.bottom()})
                    .filter(a -> a[0] >= top - 1 && a[0] < bottom)
                    .map(a -> a[1]).findFirst().orElse(null);
            assertThat(stampBottom).as("区画%d に朱印が描かれていること（描かれていないと本試験は空転する）", i + 1)
                    .isNotNull();
            // 宛名の下線より下＝ヘッダ表の上端。下線自身を拾わないよう朱印の下端以降から探す
            Float tableTop = lines.stream().map(l -> PAGE_H - l.y())
                    .filter(y -> y > top + 5 && y < bottom)
                    .sorted().skip(1).findFirst().orElse(null);
            assertThat(tableTop).as("区画%d に表の罫線が読めること", i + 1).isNotNull();
            out[i] = (tableTop - stampBottom) * 0.3528f;
        }
        return out;
    }

    @Test
    @DisplayName("⭐ 3 区画すべてで、朱印の下端と表の上端罫線が離れている")
    void stampNeverTouchesTheTableInAnySection() {
        byte[] pdf = pdfService.buildPdf(slip("山口", 1), settings().build());

        float[] gaps = clearancesMm(pdf);
        for (int i = 0; i < 3; i++) {
            assertThat(gaps[i])
                    .as("区画%d の朱印の下端と表の上端の間隔(mm)。0 以下なら紙の上で重なっている", i + 1)
                    .isGreaterThanOrEqualTo(CLEARANCE_PT * 0.3528f - 0.15f);
        }
    }

    @Test
    @DisplayName("⭐ 会社情報が増減しても間隔は保たれる（上部の高さが変わっても壊れないこと）")
    void clearanceHoldsWhenTheCompanyBlockChangesHeight() {
        // 事故の本質は「上部の高さが変わると表が動く」こと。だから<b>変化する入力</b>で確かめる。
        byte[] lean = pdfService.buildPdf(slip("山口", 1),
                settings().businessHours(null).phone(null).build());
        byte[] fat = pdfService.buildPdf(slip("山口", 1),
                settings().registrationNumber("T1021001076992").build());

        for (float g : clearancesMm(lean)) {
            assertThat(g).as("会社情報が少ないとき（表が上がりやすい）").isGreaterThan(0f);
        }
        for (float g : clearancesMm(fat)) {
            assertThat(g).as("会社情報が多いとき").isGreaterThan(0f);
        }
    }

    @Test
    @DisplayName("宛名の下線は表幅の 45%、表の上端とは約 2mm 離す（大王裁定 2026-09-17）")
    void customerRuleWidthAndGap() {
        byte[] pdf = pdfService.buildPdf(slip("山口", 1), settings().build());
        var lines = PdfLayoutProbe.readHorizontalLines(pdf, 20f, 2.5f);

        // 第1区画で最初に現れる長い水平線＝宛名の下線
        var rule = lines.stream().filter(l -> PAGE_H - l.y() > 5 && PAGE_H - l.y() < SECTION_H)
                .min((a, b) -> Float.compare(PAGE_H - a.y(), PAGE_H - b.y())).orElseThrow();
        float contentW = (210 - 15 - 7) * MM;

        assertThat(rule.length() / contentW * 100f)
                .as("宛名の下線の長さ（表幅に対する%）")
                .isCloseTo(45f, org.assertj.core.data.Offset.offset(0.5f));

        float tableTop = lines.stream().map(l -> PAGE_H - l.y())
                .filter(y -> y > PAGE_H - rule.y() + 0.5f && y < SECTION_H)
                .min(Float::compare).orElseThrow();
        assertThat((tableTop - (PAGE_H - rule.y())) * 0.3528f)
                .as("宛名の下線と表の上端の間隔(mm)。1mm を切ると二重線に見える")
                .isBetween(1.5f, 3.0f);
    }
}
