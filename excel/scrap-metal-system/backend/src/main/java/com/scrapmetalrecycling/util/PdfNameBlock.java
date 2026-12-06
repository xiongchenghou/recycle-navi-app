package com.scrapmetalrecycling.util;

import com.itextpdf.kernel.font.PdfFont;
import com.itextpdf.layout.borders.Border;
import com.itextpdf.layout.element.Cell;
import com.itextpdf.layout.element.Div;
import com.itextpdf.layout.element.Paragraph;
import com.itextpdf.layout.element.Table;
import com.itextpdf.layout.element.Text;
import com.itextpdf.layout.properties.UnitValue;

/**
 * 宛名（相手の会社名＋敬称＋下線）— <b>流し込みの紙</b>用。
 *
 * <p><b>なぜ在るか。</b> 大王が伝票の実物を見て「顧客名の位置が下すぎる・小さい」と指摘し
 * （2026-08-17）、実測すると名前の下は罫線まで 0.16mm しか無かった。同じ書き方が
 * 支払明細書・請求書にも残っていて、しかもこちらは<b>幅の狭いセルに入れているので
 * 長い名前が折り返して2行になる</b>。</p>
 *
 * <p>⚠️ <b>伝票の {@code PdfService.buildCustomerNameBlock} を共有しない</b>のは意図的。
 * あちらの5つの判断のうち、
 * ④持ち上げ判定（標題列の墨に届くか）⑤朱印の左端を上限にする ⑥固定行送り
 * の<b>3つがこの紙には不要</b>で、引数で切り替えるとフラグだらけの万能ナイフになる。
 * 移したのは ①名前と敬称を別字号 ②下線を別要素にする ③長い名前は縮める の3つだけ。</p>
 *
 * <p>⚠️ <b>敬称は「御中」で固定し、{@code SlipPrintLabels.honorific()} を使わない。</b>
 * あれは売買で分岐し、仕入側では「様」を返す。支払明細書は仕入側の紙なので機械的に流用すると
 * <b>「御中」が「様」に変わる</b>。受け取るのは月結契約のある事業者で、伝票の
 * 「仕入先は個人が多い」という前提はここでは成立しない。
 * <b>業務上の意味が変わる変更を、共通化のついでに混ぜてはいけない。</b></p>
 */
public final class PdfNameBlock {

    private PdfNameBlock() {}

    /** 前の半角2個は伝票（{@code SlipPrintLabels}）と同じ間の取り方 */
    private static final String HONORIFIC = "  御中";

    /** 下線の既定幅(%)。Excel 原本の宛名枠と同じ */
    private static final float RULE_WIDTH_PCT = 62f;

    /**
     * 下線と、下の要素との間。
     * ⚠️ 伝票の 2f より広い 6f にしてある。伝票は 99mm に押し込むため 2f まで詰めているが、
     * この紙にその制約は無い。大王が指摘した「表に貼り付いて見える」を確実に避ける。
     */
    private static final float MARGIN_BOTTOM = 6f;

    /** 名前と下線の間 */
    private static final float RULE_GAP = 1.5f;

    /**
     * @param availWidth この紙で宛名に使える幅(pt)。
     *                   ⚠️ <b>狭いセルの幅を渡さないこと。</b> 本番の実顧客名 2,945 種のうち
     *                   17.4%(512名) が縮小・19名が末尾切り捨てになる（伝票側の実測）。
     *                   A4 全幅(約 515pt)なら最長級の実顧客名でも 16pt のまま 1 行に入る。
     */
    public static Div build(PdfFont font, String customerName, float availWidth) {
        String name = customerName != null ? customerName : "";

        float size = PdfPaperStyle.FS_CUST;
        while (size > PdfPaperStyle.FS_CUST_MIN && width(font, name, size) > availWidth) {
            size -= 0.5f;
        }

        Div block = new Div().setMarginBottom(MARGIN_BOTTOM);

        block.add(new Paragraph()
                .add(new Text(name).setFont(font).setFontSize(size))
                .add(new Text(HONORIFIC).setFont(font).setFontSize(honorificSize(size)))
                .setFontColor(PdfPaperStyle.GRAY_TEXT)
                .setMarginTop(0).setMarginBottom(RULE_GAP));

        // ⚠️ 下線は Paragraph の setBorderBottom ではなく**別要素**にする。
        //    名前と同じ箱に罫線を付けると箱幅を下線の幅に縛ることになり、
        //    長い名前が折り返して行が育つ（現状の支払明細書・請求書がその状態）。
        //    名前が既定幅より長いときは線を名前に合わせて伸ばす
        //    （伸ばさないと線が名前の途中でぷつりと切れる — 伝票で実測した症状）。
        float rulePct = Math.min(100f,
                Math.max(RULE_WIDTH_PCT, (width(font, name, size) + 6f) / availWidth * 100f));
        Table rule = new Table(UnitValue.createPercentArray(
                        new float[]{rulePct, Math.max(0.01f, 100f - rulePct)}))
                .useAllAvailableWidth().setMarginTop(0).setMarginBottom(0);
        rule.addCell(new Cell().setBorder(Border.NO_BORDER)
                .setBorderBottom(PdfPaperStyle.BORDER_CUST_RULE).setPadding(0).setMinHeight(0.2f));
        rule.addCell(new Cell().setBorder(Border.NO_BORDER).setPadding(0).setMinHeight(0.2f));
        block.add(rule);

        return block;
    }

    /** 名前＋敬称の実描画幅。縮小判定と下線の長さの両方から呼ぶ */
    public static float width(PdfFont font, String name, float size) {
        return font.getWidth(name, size) + font.getWidth(HONORIFIC, honorificSize(size));
    }

    private static float honorificSize(float nameSize) {
        return nameSize * PdfPaperStyle.HONORIFIC_RATIO;
    }
}
