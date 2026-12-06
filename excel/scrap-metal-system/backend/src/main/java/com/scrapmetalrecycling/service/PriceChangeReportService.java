package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.font.PdfFont;
import com.itextpdf.kernel.geom.PageSize;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfWriter;
import com.itextpdf.layout.Document;
import com.itextpdf.layout.borders.SolidBorder;
import com.itextpdf.layout.element.Cell;
import com.itextpdf.layout.element.Paragraph;
import com.itextpdf.layout.element.Table;
import com.itextpdf.layout.element.Text;
import com.itextpdf.layout.properties.TextAlignment;
import com.itextpdf.layout.properties.UnitValue;
import com.itextpdf.layout.properties.VerticalAlignment;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.entity.PriceHistory;
import com.scrapmetalrecycling.mapper.PriceHistoryMapper;
import com.scrapmetalrecycling.util.PdfFontUtil;
import com.scrapmetalrecycling.util.PdfPaperStyle;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.text.DecimalFormat;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 改価リスト PDF — 値段を直した後、工場裏の価格看板を書き替えに行くための一枚。
 *
 * <p><b>紙の中身は「今日直した品目だけ」。</b> 大王の原語:「打印出这次改的价格表、
 * 省得我拿纸去记这次要改什么商品、改到什么价格」——手書きのメモを置き換えるのが仕事で、
 * 一覧表を配るのが仕事ではない。だから<b>設定は一つも要らない</b>: 直した物が出る。
 * 将来看板に品目が増えても、その品目の値段を直せばそのまま紙に出る（設定漏れが起き得ない）。</p>
 *
 * <p><b>「今日」で束ねる理由。</b> 商品管理の行内編集は1行ずつ、官网価格センターは
 * まとめて1回と、保存の粒度が画面によって違う。「今の保存ぶん」で切ると、
 * 5 品目を続けて直した人は紙が 5 枚になる。看板を書き替えるのは一日の終わりか
 * 直した直後の一度きりなので、<b>その日直した全部</b>が一枚に載るのが実務に合う
 * （どちらの画面から押しても同じ紙が出る、という利点もある）。</p>
 *
 * <p>同じ品目を一日に何度直しても<b>「その日最初の値段 → 今の値段」</b>へ畳む
 * （途中の値は看板に書かないので出さない）。直して元へ戻した品目は載せない
 * ——看板を触る必要が無いため。<b>該当が 0 件なら紙は作らない</b>
 * （空の紙が出てくるのは、押した人にとって故障と区別が付かない）。</p>
 *
 * <p>データ源は price_history（全改価経路の唯一の書き込み先）と products の現在値。
 * created_at は書き込み側（{@code ProductService} の全4箇所）がアプリの JST 壁時計を
 * 明示的に入れるので、「今日」の窓は JST の日界を<b>そのまま</b>引く。
 * ⚠️ この列を DB DEFAULT に戻してはいけない: DEFAULT はサーバ時区依存で
 * 本番(RDS)=UTC / ローカル=JST と口径が割れ、この窓が環境によって 9 時間ずれる。</p>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class PriceChangeReportService {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final SolidBorder BORDER = PdfPaperStyle.BORDER;
    /** 円額の千分位。運用は整数だが、小数の単価も落とさず出す */
    private static final DecimalFormat YEN = new DecimalFormat("#,##0.##");
    private static final DateTimeFormatter TITLE_DATE_FMT = DateTimeFormatter.ofPattern("yyyyMMdd");
    /** 曜日は自前配列（ICU 版差で「(金)」と「金」が揺れる既知の坑を避ける） */
    private static final String[] WEEKDAYS = {"月", "火", "水", "木", "金", "土", "日"};

    private final JdbcTemplate jdbc;
    private final PriceHistoryMapper priceHistoryMapper;

    /** 看板を書き替える1行 */
    public record ChangeLine(long productId, String name, String unit,
                             BigDecimal oldPrice, BigDecimal newPrice) {}

    /** 紙1枚ぶんの中身（PDF 化と分けてある。テストはここを見る） */
    public record Report(LocalDate date, LocalDateTime printedAt, List<ChangeLine> lines) {}

    /** 画面のボタンを出すかどうかだけを決める軽い問い合わせ（0 件ならボタンを出さない） */
    public record Summary(LocalDate date, int changeCount) {}

    public Summary summary() {
        LocalDate today = LocalDate.now(JST);
        return new Summary(today, collect(today, LocalDateTime.now(JST)).lines().size());
    }

    /** 今日の改価リストを刷る。該当 0 件なら 404 相当で止める（空の紙を出さない）。 */
    public byte[] generate() {
        LocalDateTime now = LocalDateTime.now(JST);
        Report report = collect(now.toLocalDate(), now);
        if (report.lines().isEmpty()) {
            throw new ResourceNotFoundException("本日の価格変更はありません。値段を直してから印刷してください。");
        }
        return buildPdf(report);
    }

    /**
     * 紙に載せる中身を集める。PDF 化と分けてあるのは、「何を変更とみなすか」
     * （その日最初の値段への畳み込み・元へ戻した品目の除外）がこの紙の本体だから。
     */
    @Transactional(readOnly = true)
    public Report collect(LocalDate date, LocalDateTime printedAt) {
        LocalDateTime from = date.atStartOfDay();
        // 1日分の改価は多くて数十行。全件引いて Java 側で品目ごとに束ねる
        Map<Long, BigDecimal> firstOldPrice = new LinkedHashMap<>();
        for (PriceHistory change : priceHistoryMapper.findChangesBetween(from, from.plusDays(1))) {
            if (change.getProductId() == null || change.getOldPrice() == null) continue;
            firstOldPrice.putIfAbsent(change.getProductId(), change.getOldPrice());
        }
        if (firstOldPrice.isEmpty()) {
            return new Report(date, printedAt, List.of());
        }

        // 品名・単位・並び順は<b>現在のマスタ</b>から取る — 看板に書くのは今の名前と今の値段。
        // 並びは商品管理画面と同じ順（探す順番が画面と紙で食い違わない）
        String placeholders = String.join(",", java.util.Collections.nCopies(firstOldPrice.size(), "?"));
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id,name,unit,unit_price FROM products WHERE id IN (" + placeholders + ") "
                        + "ORDER BY sort_order, id",
                firstOldPrice.keySet().toArray());

        List<ChangeLine> lines = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            long productId = ((Number) row.get("id")).longValue();
            BigDecimal newPrice = (BigDecimal) row.get("unit_price");
            BigDecimal oldPrice = firstOldPrice.get(productId);
            if (newPrice == null || oldPrice == null) continue;
            // 直して元へ戻した品目は載せない（看板を触る必要が無い）
            if (oldPrice.compareTo(newPrice) == 0) continue;
            String unit = (String) row.get("unit");
            lines.add(new ChangeLine(productId, (String) row.get("name"),
                    unit == null || unit.isBlank() ? "kg" : unit, oldPrice, newPrice));
        }
        return new Report(date, printedAt, lines);
    }

    // package-private: 版面のテストが DB を経由せず直接呼ぶため（PayableStatementPdfService と同じ理由）
    byte[] buildPdf(Report report) {
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
            PdfDocument pdfDoc = new PdfDocument(new PdfWriter(baos));
            pdfDoc.setDefaultPageSize(PageSize.A4);
            // PDFのTitleメタデータ。前端が document.title に写し、印刷ダイアログの既定ファイル名になる
            pdfDoc.getDocumentInfo().setTitle("改価リスト_" + report.date().format(TITLE_DATE_FMT));
            Document doc = new Document(pdfDoc, PageSize.A4);
            doc.setMargins(40, 40, 40, 40);
            PdfFont font = PdfFontUtil.loadJapaneseFont();
            PdfFont bold = PdfFontUtil.loadJapaneseBoldFont();
            doc.setFont(font);

            doc.add(new Paragraph("価　格　変　更").setFont(bold).setFontSize(PdfPaperStyle.FS_TITLE)
                    .setFontColor(PdfPaperStyle.GRAY_TEXT)
                    .setTextAlignment(TextAlignment.CENTER).setMarginBottom(2f));
            String weekday = WEEKDAYS[report.date().getDayOfWeek().getValue() - 1];
            doc.add(new Paragraph(String.format("%d年%d月%d日（%s）　%02d:%02d 印刷　　看板の書き替え用（%d 品目）",
                    report.date().getYear(), report.date().getMonthValue(), report.date().getDayOfMonth(),
                    weekday, report.printedAt().getHour(), report.printedAt().getMinute(),
                    report.lines().size()))
                    .setFont(font).setFontSize(PdfPaperStyle.FS_VAL)
                    .setFontColor(PdfPaperStyle.LABEL_TEXT)
                    .setTextAlignment(TextAlignment.CENTER).setMarginBottom(14f));

            Table table = new Table(UnitValue.createPercentArray(new float[]{40, 26, 8, 26}))
                    .useAllAvailableWidth();
            for (String label : new String[]{"品　名", "今までの値段", "", "新しい値段"}) {
                table.addHeaderCell(new Cell().setBorder(BORDER).setBorderBottom(PdfPaperStyle.BORDER_HEADER)
                        .setPaddingTop(PdfPaperStyle.CELL_PAD_Y).setPaddingBottom(PdfPaperStyle.CELL_PAD_Y)
                        .setPaddingLeft(PdfPaperStyle.CELL_PAD_X).setPaddingRight(PdfPaperStyle.CELL_PAD_X)
                        .add(new Paragraph(label).setFont(font).setFontSize(PdfPaperStyle.FS_TH)
                                .setFontColor(PdfPaperStyle.LABEL_TEXT)
                                .setTextAlignment(TextAlignment.CENTER)));
            }
            for (ChangeLine line : report.lines()) {
                // 現場で立ったまま読む紙なので、字は伝票類より一回り大きく取る
                table.addCell(cell().add(new Paragraph(line.name()).setFont(bold).setFontSize(15f)
                        .setFontColor(PdfPaperStyle.GRAY_TEXT)));
                // 旧値は「消す値段」なので控えめに（取り違え防止に取り消し線）
                table.addCell(cell().add(new Paragraph("¥" + yen(line.oldPrice()))
                        .setFont(font).setFontSize(13f).setFontColor(PdfPaperStyle.LABEL_TEXT)
                        .setLineThrough().setTextAlignment(TextAlignment.RIGHT)));
                table.addCell(cell().add(new Paragraph("→").setFont(font).setFontSize(13f)
                        .setFontColor(PdfPaperStyle.LABEL_TEXT).setTextAlignment(TextAlignment.CENTER)));
                // 新値＝看板に書く数字。この紙で一番大きい
                Paragraph next = new Paragraph().setTextAlignment(TextAlignment.RIGHT);
                next.add(new Text("¥" + yen(line.newPrice())).setFont(bold).setFontSize(22f)
                        .setFontColor(PdfPaperStyle.GRAY_TEXT));
                next.add(new Text(" /" + line.unit()).setFont(font).setFontSize(PdfPaperStyle.FS_LBL)
                        .setFontColor(PdfPaperStyle.LABEL_TEXT));
                table.addCell(cell().add(next));
            }
            doc.add(table);

            doc.add(new Paragraph("※ この紙は本日値段を直した品目だけです。書き替えが済んだら破棄してください。")
                    .setFont(font).setFontSize(PdfPaperStyle.FS_SMALL)
                    .setFontColor(PdfPaperStyle.LABEL_TEXT).setMarginTop(12f));
            doc.close();
            return baos.toByteArray();
        } catch (Exception e) {
            throw new RuntimeException("改価リストPDFの生成に失敗しました", e);
        }
    }

    private static Cell cell() {
        return new Cell().setBorder(BORDER)
                .setPaddingTop(7f).setPaddingBottom(7f)
                .setPaddingLeft(6f).setPaddingRight(6f)
                .setVerticalAlignment(VerticalAlignment.MIDDLE);
    }

    private static String yen(BigDecimal value) {
        return value == null ? "-" : YEN.format(value);
    }
}
