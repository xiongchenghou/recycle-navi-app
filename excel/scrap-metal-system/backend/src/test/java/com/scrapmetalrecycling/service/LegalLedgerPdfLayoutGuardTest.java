package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.LedgerLawJudgment;

import com.itextpdf.io.font.PdfEncodings;
import com.itextpdf.kernel.font.PdfFont;
import com.itextpdf.kernel.font.PdfFontFactory;
import com.itextpdf.kernel.geom.PageSize;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 法定台帳の列幅を<b>本番と同じフォントで実測して</b>固定する。
 *
 * <p>🔴 <b>列幅は「重みの合計」で割った比率で決まる。</b> だから列を 1 本足して合計が膨らむと、
 * <b>一文字も触っていない列まで一緒に狭くなる</b>。狭くなった列で起きるのは折り返しで、
 * 折り返すと隣の欄の文字が割れ目へ食い込み、紙の上で別の語に見える ——
 * 実測 2026-09-18: 確認欄を 2 つに割って合計を 113.5 まで上げたとき、
 * 触っていない「期限」の『読取不能』が 2 行に折れた。</p>
 *
 * <p>⚠️ <b>この表にはもう余裕が無い。</b> 2026-09-18 時点で「伝票番号」は <b>+0.79pt</b>、
 * 「提示日」は <b>+0.78pt</b> しか残っていない（住所を 15→18% へ広げたとき、
 * 中身より明らかに広かったこの 2 列から回したため）。
 * <b>列を足すときは重みの合計を増やさず、余っている列から回すこと。</b></p>
 *
 * <p>ここは算術だけを見る。実際に紙へ組んだ結果は
 * {@code LegalLedgerPdfIntegrationTest} が見る（あちらは Docker が要る）。</p>
 */
@DisplayName("法定台帳の版面: 列に文字が収まっている")
class LegalLedgerPdfLayoutGuardTest {

    private static PdfFont font;

    @BeforeAll
    static void loadFont() throws Exception {
        // 本番（LegalLedgerPdfService.japaneseFont）と同じ同梱フォントを同じ読み方で。
        // 別のフォントで測ると幅がずれて、この試験は何も守らなくなる。
        byte[] bytes = LegalLedgerPdfService.class
                .getResourceAsStream("/fonts/NotoSansCJKjp-Regular.otf").readAllBytes();
        font = PdfFontFactory.createFont(bytes, PdfEncodings.IDENTITY_H);
    }

    /** その列で文字を書ける幅（左右の余白を引いた残り） */
    private static float usable(int column) {
        float sum = 0;
        for (float w : LegalLedgerPdfService.COLS) sum += w;
        float table = PageSize.A4.rotate().getWidth() - LegalLedgerPdfService.MARGIN * 2;
        return LegalLedgerPdfService.COLS[column] / sum * table
                - LegalLedgerPdfService.CELL_PADDING_X * 2;
    }

    private static int columnOf(String header) {
        for (int i = 0; i < LegalLedgerPdfService.HEAD.length; i++) {
            if (LegalLedgerPdfService.HEAD[i].equals(header)) return i;
        }
        throw new IllegalArgumentException("そんな見出しの列は無い: " + header);
    }

    @Test
    @DisplayName("列の本数と見出しの本数が合っている")
    void columnsAndHeadersAgree() {
        assertThat(LegalLedgerPdfService.COLS.length)
                .as("COLS と HEAD の本数がずれると、列と中身が 1 つずつ横へずれた紙が出る")
                .isEqualTo(LegalLedgerPdfService.HEAD.length);
    }

    @Test
    @DisplayName("どの見出しも 1 行に収まる（折り返した見出しは隣の欄と混ざって読める）")
    void everyHeaderFitsItsColumn() {
        for (int i = 0; i < LegalLedgerPdfService.HEAD.length; i++) {
            String head = LegalLedgerPdfService.HEAD[i];
            float need = font.getWidth(head, LegalLedgerPdfService.FS_HEAD);
            assertThat(usable(i))
                    .as("見出し「%s」（重み %.1f・要る %.2fpt）", head, LegalLedgerPdfService.COLS[i], need)
                    .isGreaterThanOrEqualTo(need);
        }
    }

    /**
     * 中身の語彙が決まっている列は、<b>その列に出しうる一番長い語</b>で測る。
     *
     * <p>住所・氏名・職業・品目・価額はいくらでも長くなり得るので折り返して構わない
     * （折り返す前提で幅を決めてある）。ここに並べたのは「折り返したら読めなくなる」列だけ。</p>
     */
    @Test
    @DisplayName("語彙が決まっている列は、一番長い語でも 1 行に収まる")
    void fixedVocabularyFitsOnOneLine() {
        assertFits("取引年月日", "2026-09-08");
        assertFits("時刻", "14:30");
        assertFits("伝票番号", "99999");
        assertFits("経路", "Excel経由");          // origin=EXCEL のときの表記
        assertFits("年齢", "130");                 // ck_sll_age の上限
        assertFits("電話", "090-1234-5678");
        // ⚠️ 本番に実在する値を<b>全部</b>入れる。2026-09-19 まで、この守衛は「現金」だけを
        //    測っていた —— ところが本番に「現金」という値は 1 件も無く、DB には CASH /
        //    TRANSFER が入っていて、紙にはその符号がそのまま刷られていた。
        //    <b>起こらない語彙を測る守衛は、起きている事故を緑のまま通す。</b>
        assertFits("支払", "現金");
        assertFits("支払", "月結");
        assertFits("支払", "振込");
        assertFits("提示日", "09-08");
        assertFits("期限", "期限切れ");            // 実測 2026-09-18: ここが折れた事故がある
        assertFits("期限", "読取不能");
        // 法律ごとの判定 2 欄（大王 2026-09-27 11:2x）。判定の語は FS_VERDICT で組む。理由の小字は折り返してよい
        for (String law : new String[]{"金属盗対策法", "古物営業法"}) {
            for (String label : new String[]{LedgerLawJudgment.NOT_APPLICABLE, LedgerLawJudgment.CONFIRMED,
                    LedgerLawJudgment.ACTION_NEEDED}) {
                float need = font.getWidth(label, LegalLedgerPdfService.FS_VERDICT);
                assertThat(usable(columnOf(law))).as("%s の「%s」（要る %.2fpt）", law, label, need)
                        .isGreaterThanOrEqualTo(need);
            }
        }
    }

    private static void assertFits(String header, String text) {
        int i = columnOf(header);
        float need = font.getWidth(text, LegalLedgerPdfService.FS_HEAD);
        assertThat(usable(i))
                .as("「%s」列に『%s』（重み %.1f・要る %.2fpt）", header, text,
                        LegalLedgerPdfService.COLS[i], need)
                .isGreaterThanOrEqualTo(need);
    }

    /** 裁定 92 の印は古物欄の幅に 1 行で収まる（折れると「客の確認ではな／い」と刷られる） */
    @org.junit.jupiter.api.Test
    void checkMarkersFitOnOneLine() {
        for (String marker : java.util.List.of(com.scrapmetalrecycling.util.LedgerCheckNote.NEEDS_COMPLETION,
                com.scrapmetalrecycling.util.LedgerCheckNote.NOT_CUSTOMER_CONFIRMED)) {
            assertThat(font.getWidth(marker, LegalLedgerPdfService.FS_MARKER)).as(marker).isLessThanOrEqualTo(usable(columnOf("古物営業法")));
        }
    }

    /** 伝票の状態の印は経路の欄に収まる（紙で改行する所は paperState が決める。語の途中で割らない） */
    @org.junit.jupiter.api.Test
    void stateMarkersFitInTheOriginColumn() {
        String[] states = {com.scrapmetalrecycling.util.LedgerRowState.DELETED,
                com.scrapmetalrecycling.util.LedgerRowState.VOID,
                com.scrapmetalrecycling.util.LedgerRowState.EXCEL_ERA_VOID,
                com.scrapmetalrecycling.util.LedgerRowState.UNPRINTED,
                com.scrapmetalrecycling.util.LedgerRowState.SALE,
                com.scrapmetalrecycling.util.LedgerRowState.label("SAVED", "SALE", "WEB"),
                com.scrapmetalrecycling.util.LedgerRowState.label("VOID", "SALE", "WEB"),
                com.scrapmetalrecycling.util.LedgerRowState.label("VOID", "SALE", "EXCEL")};
        for (String state : states) {
            for (String line : LegalLedgerPdfService.paperState(state).split("\n")) {
                assertThat(font.getWidth(line, LegalLedgerPdfService.FS_MARKER)).as(line).isLessThanOrEqualTo(usable(columnOf("経路")));
            }
        }
    }
}
