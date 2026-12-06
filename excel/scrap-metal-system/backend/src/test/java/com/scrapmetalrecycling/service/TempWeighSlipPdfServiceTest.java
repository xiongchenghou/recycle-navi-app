package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.TempWeighSlipPayload;
import com.scrapmetalrecycling.dto.TempWeighSlipRequest;
import com.scrapmetalrecycling.entity.CompanySettings;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.text.Normalizer;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 一時計量票の紙を<b>刷った中身を読んで</b>確かめる（大王が確認した草稿 v3.1・第 10 版どおりか）。
 * 紙に出す数字は冻結した内容をそのまま書くだけ（ここでは計算しない）ので、値は {@code normalize}（正式伝票と同じ計算）から作る。
 */
@DisplayName("一時計量票の紙（刷った PDF の文字を読んで確かめる）")
class TempWeighSlipPdfServiceTest {

    private static final LocalDateTime AT = LocalDateTime.of(2026, 10, 5, 14, 32);

    private final TempWeighSlipPdfService pdf = new TempWeighSlipPdfService(null);

    private static CompanySettings company() {
        CompanySettings cs = new CompanySettings();
        cs.setCompanyName("仁和商事");
        return cs;
    }

    private static TempWeighSlipRequest.Item item(String name, String gross, String price) {
        return new TempWeighSlipRequest.Item(name, new BigDecimal(gross), null, null, null,
                price == null ? null : new BigDecimal(price), null);
    }

    private static TempWeighSlipPayload payload(String type, String mode, String customer, String plate,
                                                TempWeighSlipRequest.Item... items) {
        return TempWeighSlipService.normalize(new TempWeighSlipRequest(UUID.randomUUID(), type, customer, plate, mode,
                null, List.of(items)));
    }

    /**
     * 刷った頁の文字を読む。フォントの文字対応のせいで、取り出した文字は元と少し違う形で戻る
     * （全角の括弧は半角へ・中点は別の記号へ・長い一文は折り返しで改行が入る）。
     * だから<b>比べる両側を同じ規整にかける</b>（{@link #flat}）。⚠️ 「出ていない」の断言（{@link #lacks}）にも
     * 同じ規整をかける —— 規整しないと全角の語は取り出し後の文字と一致せず、「出ていない」が必ず通ってしまう（空転する）。
     */
    private static String extract(byte[] bytes) throws Exception {
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            assertThat(d.getNumberOfPages()).as("1 枚の紙に収まる（頁が増えない）").isEqualTo(1);
            return PdfTextExtractor.getTextFromPage(d.getPage(1));
        }
    }

    private static String flat(String s) {
        return Normalizer.normalize(s, Normalizer.Form.NFKC).replace('\u2027', '\u30fb').replace("\n", "");
    }

    /** すべての語が紙に出ている */
    private static void has(String paper, String... needles) {
        for (String n : needles) assertThat(flat(paper)).as("紙に出ているはずの語: " + n).contains(flat(n));
    }

    /** どの語も紙に出ていない */
    private static void lacks(String paper, String... needles) {
        for (String n : needles) assertThat(flat(paper)).as("紙に出てはいけない語: " + n).doesNotContain(flat(n));
    }

    private String paper(TempWeighSlipPayload p) throws Exception {
        return extract(pdf.render(42, p, AT, company()));
    }

    @Test
    @DisplayName("全行に単価があるとき: 会社名・日時・見出し・仮No.・4 列の明細・税額・合計（税込）・免責 2 行が出る（第 5 版）")
    void completePaperHasEverythingTheDraftShows() throws Exception {
        String t = paper(payload("SALE", null, "山田商会", "1234", item("鉄", "120.5", "35"), item("銅", "15.2", "980")));
        has(t, "仁和商事", "2026/10/5 14:32", "一時計量票", "仮No. 0042", "客先", "山田商会", "車番", "1234",
                "品名", "正味(kg)", "単価", "金額",
                "鉄", "120.5", "¥35", "¥4,217", "銅", "15.2", "¥980", "¥14,896",
                "税額（10%）", "¥1,911", "合計（税込）", "¥21,024",
                TempWeighSlipPdfService.FOOTER_1, TempWeighSlipPdfService.FOOTER_2);
        // 🔴 大王 2026-10-06（第 5 版）で外したもの: 副題・受付No の行・旧 2 段の免責・B 案の 1 行免責。復活させない
        lacks(t, "T-0042", "（正式な伝票ではありません）", "受付No",
                "この用紙は正式な伝票として使用できません", "仕入明細書として使用できません", "呼び出してください",
                "後日、正式な伝票をお渡しします", TempWeighSlipPdfService.UNPRICED_NOTE);
    }

    @Test
    @DisplayName("🔴 単価が空の行があるとき: 税額・合計は出さず、理由の一句が出る。空の行は単価・金額が空白、0 の行は ¥0 と出る")
    void blankPriceHidesTotalsAndZeroPrintsYenZero() throws Exception {
        String t = paper(payload("SALE", null, null, null,
                item("鉄", "120.5", "35"), item("銅", "15.2", "0"), item("アルミ", "8", null)));
        has(t, "鉄", "¥35", "¥4,217", "銅", "¥0", "アルミ", "8.0", TempWeighSlipPdfService.UNPRICED_NOTE);
        lacks(t, "合計（税込）", "税額");
        // アルミの行に金額は出ない: ¥ が付く数字は鉄の 2 つ・銅の 2 つ（¥0 と ¥0）だけ
        assertThat(t.chars().filter(c -> c == '¥').count()).isEqualTo(4);
    }

    @Test
    @DisplayName("🔴 単価 0 の行は ¥0 として出て、全行が埋まっていれば合計も出る（雑品 ¥0 を足しても合計は変わらない）")
    void zeroPriceLineCountsTowardsTheTotals() throws Exception {
        String t = paper(payload("SALE", null, null, null,
                item("鉄", "120.5", "35"), item("銅", "15.2", "980"), item("雑品", "8", "0")));
        has(t, "雑品", "¥0", "税額（10%）", "¥1,911", "合計（税込）", "¥21,024");
    }

    @Test
    @DisplayName("税額の見出し: 仕入＝（内税）・販売の税抜入力＝（税率%）・販売の税込入力＝（内税）")
    void taxLabelFollowsTheTaxBasis() throws Exception {
        has(paper(payload("PURCHASE", null, null, null, item("鉄", "120.5", "35"))), "税額（内税）", "合計（税込）");
        has(paper(payload("SALE", "INCL", null, null, item("鉄", "120.5", "35"))), "税額（内税）");
        TempWeighSlipPayload eight = TempWeighSlipService.normalize(new TempWeighSlipRequest(UUID.randomUUID(), "SALE", null, null,
                "EXCL", new BigDecimal("8"), List.of(item("鉄", "100", "10"))));
        has(paper(eight), "税額（8%）", "¥80", "¥1,080");
    }

    @Test
    @DisplayName("仕入の紙は 5 円向下取整後の金額を出す（4,217→¥4,215）。内税の税額は合計から逆算した値")
    void purchasePaperShowsTheRoundedAmounts() throws Exception {
        String t = paper(payload("PURCHASE", null, null, null, item("鉄", "120.5", "35"), item("銅", "15.2", "980")));
        has(t, "¥4,215", "¥14,895", "¥19,110", "¥1,737");
        lacks(t, "¥4,217", "¥14,896");
    }

    @Test
    @DisplayName("正味を出す（総重 100・皮重 10・ダスト 5%・重量引 1.5 → 84.0）。総重・皮重・ダスト・重量引・操作員・重量計の語は出さない")
    void paperShowsNetWeightOnly() throws Exception {
        var line = new TempWeighSlipRequest.Item("鉄", new BigDecimal("100"), new BigDecimal("10"),
                new BigDecimal("5"), new BigDecimal("1.5"), new BigDecimal("10"), null);
        String t = paper(payload("SALE", null, null, null, line));
        has(t, "正味(kg)", "84.0", "¥840");
        lacks(t, "総重", "皮重", "ダスト", "重量引", "操作", "重量計", "100.0");
    }

    @Test
    @DisplayName("客先・車番は填めたときだけ出る（空欄は行ごと出ない）")
    void optionalLinesAppearOnlyWhenFilled() throws Exception {
        String empty = paper(payload("PURCHASE", null, null, null, item("鉄", "5", null)));
        lacks(empty, "客先", "車番");
        String onlyPlate = paper(payload("PURCHASE", null, null, "3141", item("鉄", "5", null)));
        has(onlyPlate, "車番", "3141");
        lacks(onlyPlate, "客先");
    }

    @Test
    @DisplayName("値引き行は「¥-1,000」と出る（正式伝票と同じ書き方）")
    void negativeAmountsUseTheFormalNotation() throws Exception {
        String t = paper(payload("SALE", null, null, null, item("値引き", "10", "-100")));
        has(t, "¥-100", "¥-1,000", "¥-1,100");
    }

    @Test
    @DisplayName("🔴 行数の上限いっぱい（MAX_ITEMS 行）でも、最後の行・税額・合計・案内 2 行が 1 枚の紙に収まる（切れて落ちない）")
    void maxRowsStillFitOnOnePage() throws Exception {
        TempWeighSlipRequest.Item[] items = IntStream.rangeClosed(1, TempWeighSlipService.MAX_ITEMS)
                .mapToObj(i -> item("品目" + i, "10." + i % 10, "100")).toArray(TempWeighSlipRequest.Item[]::new);
        String t = paper(payload("SALE", null, "山田商会", "1234", items));
        has(t, "品目1", "品目" + TempWeighSlipService.MAX_ITEMS, "税額（10%）", "合計（税込）",
                TempWeighSlipPdfService.FOOTER_1, TempWeighSlipPdfService.FOOTER_2);
    }

    @Test
    @DisplayName("🔴 長い品名で 1 頁に収まらないときは次の頁へ流れ、合計と末尾の免責の一行は落ちない")
    void overflowFlowsToTheNextPageInsteadOfDroppingContent() throws Exception {
        TempWeighSlipRequest.Item[] items = IntStream.rangeClosed(1, TempWeighSlipService.MAX_ITEMS)
                .mapToObj(i -> item(("あ".repeat(95)) + i, "10", "100")).toArray(TempWeighSlipRequest.Item[]::new);
        byte[] bytes = pdf.render(42, payload("SALE", null, null, null, items), AT, company());
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            // 陽性対照: このデータは本当に 1 頁を溢れる（溢れないなら、この試験は何も確かめていない）
            assertThat(d.getNumberOfPages()).as("溢れて頁が増える").isGreaterThanOrEqualTo(2);
            StringBuilder all = new StringBuilder();
            for (int i = 1; i <= d.getNumberOfPages(); i++) {
                all.append(PdfTextExtractor.getTextFromPage(d.getPage(i))).append('\n');
            }
            has(all.toString(), "合計（税込）", "税額（10%）", TempWeighSlipPdfService.FOOTER_1, TempWeighSlipPdfService.FOOTER_2);
        }
    }

    @Test
    @DisplayName("🔴 満頁の「仮」の透かしは無い（大王 2026-10-06）。全頁で「仮」は「仮No.」の 1 回だけ（1 頁 1 回の仮No. 以外に「仮」が無い）")
    void thereIsNoWatermarkOnAnyPage() throws Exception {
        TempWeighSlipRequest.Item[] items = IntStream.rangeClosed(1, TempWeighSlipService.MAX_ITEMS)
                .mapToObj(i -> item(("あ".repeat(95)) + i, "10", "100")).toArray(TempWeighSlipRequest.Item[]::new);
        byte[] bytes = pdf.render(42, payload("SALE", null, null, null, items), AT, company());
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            assertThat(d.getNumberOfPages()).as("2 頁以上（全頁を確かめるため）").isGreaterThanOrEqualTo(2);
            for (int i = 1; i <= d.getNumberOfPages(); i++) {
                // 位置で並べ替えない抽出（内容の描画順のまま）。透かしがあれば先頭に「仮」が 1 字で出る
                String inStreamOrder = flat(PdfTextExtractor.getTextFromPage(d.getPage(i),
                        new com.itextpdf.kernel.pdf.canvas.parser.listener.SimpleTextExtractionStrategy()));
                if (i == 1) assertThat(inStreamOrder).as("1 頁目の描画順の先頭は会社名（透かしではない）").startsWith("仁和商事");
                long kari = inStreamOrder.chars().filter(c -> c == '仮').count();
                long kariNo = (inStreamOrder.length() - inStreamOrder.replace("仮No.", "").length()) / "仮No.".length();
                assertThat(kari).as(i + " 頁目の「仮」の数は「仮No.」の数と同じ（余分な「仮」が無い）").isEqualTo(kariNo);
                assertThat(inStreamOrder.length()).as("母数: 内容がある").isGreaterThan(20);
            }
        }
    }

    /** 紙の色は灰だけ。橙（旧 v3.1 の見出し・透かし）も緑（記入済み専用）も塗らない。描画命令の色を読んで確かめる */
    @Test
    @DisplayName("🔴 紙の色は灰だけ: 描画命令の RGB は無彩色に近い（橙・緑を塗らない）")
    void paperUsesOnlyGray() throws Exception {
        byte[] bytes = pdf.render(42, payload("SALE", null, "山田商会", "1234", item("鉄", "120.5", "35"), item("銅", "15.2", "980")), AT, company());
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            String content = new String(d.getPage(1).getContentBytes(), java.nio.charset.StandardCharsets.ISO_8859_1);
            var m = java.util.regex.Pattern.compile("(-?[0-9.]+) (-?[0-9.]+) (-?[0-9.]+) (?:rg|RG)").matcher(content);
            int colours = 0;
            while (m.find()) {
                colours++;
                double r = Double.parseDouble(m.group(1)), g = Double.parseDouble(m.group(2)), b = Double.parseDouble(m.group(3));
                double spread = Math.max(r, Math.max(g, b)) - Math.min(r, Math.min(g, b));
                assertThat(spread).as("色 (" + m.group() + ") は灰（R/G/B の差が小さい）").isLessThan(0.12);
            }
            assertThat(colours).as("母数: RGB で塗った命令が実際にある（読めていなければこの試験は何も確かめていない）").isGreaterThan(3);
        }
    }

    /** 描いた文字の（文字列, 下辺からの高さ）を、描画命令から取り出す */
    private static java.util.List<Object[]> textWithY(byte[] bytes, int page) throws Exception {
        java.util.List<Object[]> found = new java.util.ArrayList<>();
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            var processor = new com.itextpdf.kernel.pdf.canvas.parser.PdfCanvasProcessor(
                    new com.itextpdf.kernel.pdf.canvas.parser.listener.IEventListener() {
                        @Override
                        public void eventOccurred(com.itextpdf.kernel.pdf.canvas.parser.data.IEventData data,
                                                  com.itextpdf.kernel.pdf.canvas.parser.EventType type) {
                            if (data instanceof com.itextpdf.kernel.pdf.canvas.parser.data.TextRenderInfo t) {
                                found.add(new Object[]{t.getText(), t.getBaseline().getStartPoint().get(1)});
                            }
                        }

                        @Override
                        public java.util.Set<com.itextpdf.kernel.pdf.canvas.parser.EventType> getSupportedEvents() {
                            return java.util.Set.of(com.itextpdf.kernel.pdf.canvas.parser.EventType.RENDER_TEXT);
                        }
                    });
            processor.processPageContent(d.getPage(page));
        }
        return found;
    }

    @Test
    @DisplayName("🔴 免責 2 行はページ下端に固定（表の直後ではない）: 明細が 2 行でも、免責の位置は下端のままで、合計よりずっと下にある")
    void footerIsPinnedToTheBottomOfThePage() throws Exception {
        byte[] bytes = pdf.render(42, payload("SALE", null, "山田商会", "1234", item("鉄", "120.5", "35"), item("銅", "15.2", "980")), AT, company());
        var texts = textWithY(bytes, 1);
        double footerY = texts.stream().filter(o -> flat((String) o[0]).contains("正式な伝票")).mapToDouble(o -> ((Number) o[1]).doubleValue()).min().orElseThrow();
        double totalY = texts.stream().filter(o -> flat((String) o[0]).contains("合計")).mapToDouble(o -> ((Number) o[1]).doubleValue()).max().orElseThrow();
        assertThat(texts).as("母数: 描いた文字を読めている").hasSizeGreaterThan(20);
        assertThat(footerY).as("免責の下辺からの高さ（A5 は高さ 595pt・下端付近）").isLessThan(80);
        assertThat(totalY - footerY).as("合計と免責の間が十分にあいている（表の直後ではない）").isGreaterThan(250);
    }

    private byte[] twoPagePaper() {
        String longName = "ステンレス混合雑品（異物付き・袋入り・要選別）".repeat(4);
        var items = new TempWeighSlipRequest.Item[5];
        for (int i = 0; i < items.length; i++) items[i] = item(longName + i, "10", "35");
        return pdf.render(42, payload("SALE", null, "山田商会", "1234", items), AT, company());
    }

    /** 免責の帯（頁の下端 76pt 未満）に描かれた文字の行（高さ）の数。免責は 2 行ちょうど */
    private static long footerLines(java.util.List<Object[]> texts, boolean excludePageLabel) {
        return texts.stream()
                .filter(o -> ((Number) o[1]).doubleValue() < 76)
                .filter(o -> !excludePageLabel || !flat((String) o[0]).matches("\\d+/\\d+"))
                .map(o -> Math.round(((Number) o[1]).doubleValue()))
                .distinct().count();
    }

    @Test
    @DisplayName("🔴 複数頁の単: 免責 2 行を<b>どの頁にも</b>印刷し、頁番号「1/2」「2/2」を出す（単頁は頁番号なし）")
    void everyPageCarriesTheDisclaimerAndMultiPageHasPageNumbers() throws Exception {
        byte[] two = twoPagePaper();
        java.nio.file.Files.write(java.nio.file.Path.of(System.getProperty("java.io.tmpdir"), "temp-slip-paper-v5-2pages.pdf"), two);
        try (PdfDocument d = new PdfDocument(new PdfReader(new ByteArrayInputStream(two)))) {
            assertThat(d.getNumberOfPages()).as("母数: 長い品名で 2 頁になっている").isEqualTo(2);
        }
        for (int page = 1; page <= 2; page++) {
            var texts = textWithY(two, page);
            String t = flat(texts.stream().map(o -> (String) o[0]).reduce("", String::concat));
            assertThat(t).as(page + " 頁にも免責 1 行目").contains(flat(TempWeighSlipPdfService.FOOTER_1));
            assertThat(t).as(page + " 頁にも免責 2 行目").contains(flat(TempWeighSlipPdfService.FOOTER_2));
            assertThat(t).as("頁番号").contains(page + "/2");
            assertThat(footerLines(texts, true)).as("免責は 2 行ちょうど（帯の幅で折り返さない）").isEqualTo(2);
        }
        // 単頁: 免責は出るが頁番号は出ない
        byte[] one = pdf.render(42, payload("SALE", null, null, null, item("鉄", "5", "35")), AT, company());
        var oneTexts = textWithY(one, 1);
        String t = flat(oneTexts.stream().map(o -> (String) o[0]).reduce("", String::concat));
        assertThat(t).contains(flat(TempWeighSlipPdfService.FOOTER_1));
        assertThat(oneTexts.stream().map(o -> flat((String) o[0])).filter(x -> x.matches("\\d+/\\d+")).count())
                .as("単頁に頁番号は無い").isZero();
    }

    @Test
    @DisplayName("🔴 続きの頁の上端に「一時計量票（続き）　仮No. 0042」が出る（1 頁目には出ない）")
    void continuationPagesCarryTheRecordNumber() throws Exception {
        byte[] two = twoPagePaper();
        String first = flat(textWithY(two, 1).stream().map(o -> (String) o[0]).reduce("", String::concat));
        String second = flat(textWithY(two, 2).stream().map(o -> (String) o[0]).reduce("", String::concat));
        assertThat(second).contains(flat("（続き）")).contains("仮No. 0042");
        assertThat(first).doesNotContain(flat("（続き）"));
    }

    @Test
    @DisplayName("🔴 1 行は頁をまたがない: 各頁の金額（¥350）の数と、その頁で品名が完結している行の数が一致する")
    void aRowIsNeverSplitAcrossPages() throws Exception {
        byte[] two = twoPagePaper();
        long amounts = 0, names = 0;
        for (int page = 1; page <= 2; page++) {
            String t = flat(textWithY(two, page).stream().map(o -> (String) o[0]).reduce("", String::concat));
            long a = (t.length() - t.replace("¥350", "").length()) / 4;
            long n = java.util.stream.IntStream.rangeClosed(0, 4).filter(i -> t.contains(")" + i)).count();
            assertThat(a).as(page + " 頁: 金額の数と、品名が完結している行の数が一致").isEqualTo(n);
            amounts += a; names += n;
        }
        assertThat(amounts).isEqualTo(5);
        assertThat(names).isEqualTo(5);
    }

    @Test
    @DisplayName("🔴 免責の帯の幅: 1 頁の免責は 2 行ちょうどで折り返さない（帯の幅を狭めると 3 行以上になって赤）")
    void disclaimerBandIsWideEnoughForTwoLines() throws Exception {
        var texts = textWithY(pdf.render(42, payload("SALE", null, null, null, item("鉄", "5", "35")), AT, company()), 1);
        assertThat(footerLines(texts, false)).isEqualTo(2);
    }

    @Test
    @DisplayName("単価が全部埋まっていれば、「合計は記載していません」の一句は出ない（出すのは未入力のときだけ）")
    void unpricedNoteOnlyWhenTotalsAreHidden() throws Exception {
        lacks(paper(payload("SALE", null, null, null, item("鉄", "5", "35"))), TempWeighSlipPdfService.UNPRICED_NOTE);
        has(paper(payload("SALE", null, null, null, item("鉄", "5", null))), TempWeighSlipPdfService.UNPRICED_NOTE);
    }

    @Test
    @DisplayName("標題行: 「一時計量票」と「仮No.」が同じ行に出る（客先・車番は 1 行・無ければ出ない）")
    void titleAndNumberShareTheLineAndCustomerPlateShareALine() throws Exception {
        byte[] bytes = pdf.render(42, payload("SALE", null, "山田商会", "1234", item("鉄", "5", "35")), AT, company());
        var texts = textWithY(bytes, 1);
        double titleY = texts.stream().filter(o -> flat((String) o[0]).contains("一") && flat((String) o[0]).contains("時")).mapToDouble(o -> ((Number) o[1]).doubleValue()).max().orElseThrow();
        double noY = texts.stream().filter(o -> flat((String) o[0]).contains("0042")).mapToDouble(o -> ((Number) o[1]).doubleValue()).max().orElseThrow();
        assertThat(Math.abs(titleY - noY)).as("標題と仮No. の番号は同じ行（高さの差が小さい）").isLessThan(6);
        double customerY = texts.stream().filter(o -> flat((String) o[0]).contains("山田商会")).mapToDouble(o -> ((Number) o[1]).doubleValue()).max().orElseThrow();
        double plateY = texts.stream().filter(o -> flat((String) o[0]).contains("1234")).mapToDouble(o -> ((Number) o[1]).doubleValue()).max().orElseThrow();
        assertThat(Math.abs(customerY - plateY)).as("客先と車番は 1 行").isLessThan(2);
    }

    @Test
    @DisplayName("税額の見出しと円の書式（純関数）")
    void formattingHelpers() {
        assertThat(TempWeighSlipPdfService.yen(new BigDecimal("1234567"), 0)).isEqualTo("¥1,234,567");
        assertThat(TempWeighSlipPdfService.yen(new BigDecimal("-1234"), 0)).isEqualTo("¥-1,234");
        assertThat(TempWeighSlipPdfService.yen(new BigDecimal("35.50"), 2)).isEqualTo("¥35.5");
        assertThat(TempWeighSlipPdfService.yen(BigDecimal.ZERO, 2)).isEqualTo("¥0");
    }
}
