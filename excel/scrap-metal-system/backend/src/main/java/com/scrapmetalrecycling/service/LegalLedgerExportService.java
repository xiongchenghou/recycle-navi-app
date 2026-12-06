package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.LedgerCheckNote;
import com.scrapmetalrecycling.util.LedgerRowState;
import com.scrapmetalrecycling.util.UnitSql;
import com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer;

import com.scrapmetalrecycling.util.CsvUtil;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.LedgerLawJudgment;
import lombok.extern.slf4j.Slf4j;
import org.apache.poi.ss.usermodel.BorderStyle;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.HorizontalAlignment;
import org.apache.poi.ss.usermodel.IndexedColors;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.ss.SpreadsheetVersion;
import org.apache.poi.ss.usermodel.DataConsolidateFunction;
import org.apache.poi.ss.util.AreaReference;
import org.apache.poi.ss.util.CellReference;
import org.apache.poi.xddf.usermodel.chart.AxisPosition;
import org.apache.poi.xddf.usermodel.chart.ChartTypes;
import org.apache.poi.xddf.usermodel.chart.XDDFCategoryAxis;
import org.apache.poi.xddf.usermodel.chart.XDDFChartData;
import org.apache.poi.xddf.usermodel.chart.XDDFDataSource;
import org.apache.poi.xddf.usermodel.chart.XDDFDataSourcesFactory;
import org.apache.poi.xddf.usermodel.chart.XDDFNumericalDataSource;
import org.apache.poi.xddf.usermodel.chart.XDDFValueAxis;
import org.apache.poi.xssf.usermodel.XSSFChart;
import org.apache.poi.xssf.usermodel.XSSFDrawing;
import org.apache.poi.xssf.usermodel.XSSFPivotTable;
import org.apache.poi.xssf.usermodel.XSSFSheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

import org.apache.poi.xssf.streaming.SXSSFWorkbook;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 法定台帳を<b>調べるための形</b>で出す（Excel / CSV）。大王の裁定 2026-09-18。
 *
 * <h2>紙とは役割が違う</h2>
 * PDF（{@link LegalLedgerPdfService}）は<b>正本</b> —— 警察・税務署へ出す紙で、
 * 刷った物をそのまま凍結して保管する（裁定 18）。
 * こちらは<b>手元で調べるための控え</b>。凍結も保管もしない。
 * 「あのとき出した台帳」を名乗れるのは紙のほうだけで、この Excel はいつ出しても
 * そのときの中身になる —— 混同すると、訂正後の数字を「あのときの記録」として出してしまう。
 *
 * <h2>載る個人情報は紙と同じ</h2>
 * 相手方の氏名・住所・職業・年齢・電話は<b>申告セット</b>（客が名乗った内容）で、紙にも載っている。
 * 🔴 <b>証件セット（証件に書かれた氏名・住所・番号）は 1 文字も載らない</b> ——
 * 台帳の表にそもそも入っていない（裁定 C-0 / G4b）。
 *
 * <h2>集計の口径</h2>
 * <ul>
 *   <li><b>品目別は文字列を割らない。</b> {@code item_summary}（「銅A 26kg・F線 33.5kg」）を
 *       解析すると品名が欠片になる（2026-08 に競合スクレイプで実際に全滅した形）。
 *       {@code slip_id} で {@code slip_items} へ戻って<b>逐行の実データ</b>を読む。
 *       伝票が消えていて戻れない行は<b>別に数えて表に出す</b> —— 黙って落とさない。</li>
 *   <li>🔴 <b>重量を単位をまたいで足さない。</b> タイヤは「本」、他は kg（V40）。
 *       品目ごとに単位を添え、合計行は<b>単位ごと</b>に出す。</li>
 *   <li>欠けの述語は {@link SlipLegalLedgerService#COPPER_MISSING_ID} /
 *       {@link SlipLegalLedgerService#HIGH_VALUE_MISSING_ID} を借りる。
 *       画面の赤い数字と同じ 1 本を通すので、数が食い違わない。</li>
 * </ul>
 */
@Service
@Slf4j
public class LegalLedgerExportService {

    /**
     * これ以上の件数は Excel を作らない。
     * 本番の JVM は既定上限が RAM の 1/4（t3.medium で約 960MB）で、
     * 際限なく作ると台帳ではなく後端が落ちる。CSV は行ごとに書くので上限を設けない。
     */
    static final int XLSX_ROW_LIMIT = 100_000;

    /** 画面に出す窓を 200 行だけ持つ流し込み。列幅は自動計測しない（全行をメモリへ載せるため） */
    private static final int SXSSF_WINDOW = 200;

    private static final DateTimeFormatter D = DateTimeFormatter.ofPattern("yyyy-MM-dd");
    private static final DateTimeFormatter TS = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");

    private static final String[] DETAIL_HEAD = {
        "取引年月日", "時刻", "伝票番号", "経路", "相手方氏名", "登録番号", "住所", "職業", "年齢", "電話",
        "品目・数量", "価額", "支払", "書類種別", "提示日", "期限", "確認方法",
        "金属盗対策法", "金属盗の理由", "古物営業法", "古物の理由", "伝票の状態",
    };
    /** 文字数のめやす（POI は 1/256 文字単位）。自動計測の代わりに決め打ちする */
    private static final int[] DETAIL_WIDTH = {
        12, 7, 9, 10, 20, 16, 26, 12, 6, 15, 34, 12, 8, 12, 9, 9, 20, 14, 24, 14, 26, 22,
    };

    /** 状態別シートの「印なし」の行の名前 */
    private static final String STATE_NONE = "（印なし・普通の買取）";

    private final JdbcTemplate jdbc;

    /** 図とピボットを入れる上限。⚠️ 試験からだけ下げる —— 2 万行の固定データは作れない */
    private final int analysisLimit;

    /**
     * ⚠️ <b>@Autowired を外さない。</b>構築子が 2 つ在ると Spring はどちらを使うか決められず、
     * 既定構築子を探して落ちる（2026-09-20 実測: 応用文脈が起きず 570 例が連鎖で倒れた。
     * コンパイルも的を絞った試験も緑のままで、全量でしか出ない）。
     */
    @Autowired
    public LegalLedgerExportService(JdbcTemplate jdbc) {
        this(jdbc, ANALYSIS_LIMIT);
    }

    LegalLedgerExportService(JdbcTemplate jdbc, int analysisLimit) {
        this.jdbc = jdbc;
        this.analysisLimit = analysisLimit;
    }

    // ───────────────────────── CSV ─────────────────────────

    /**
     * 明細だけの CSV。税理士や他の系へ渡す用。
     * 書式は {@link CsvUtil} の流儀（UTF-8 BOM + LF）—— 出納帳 CSV とは別物なので混ぜない。
     */
    public byte[] csv(LegalLedgerPdfService.Criteria c) {
        List<String> lines = new ArrayList<>();
        lines.add(CsvUtil.joinFields(DETAIL_HEAD));
        for (Map<String, Object> r : detailRows(c)) {
            lines.add(CsvUtil.joinFields(
                    date(r.get("transacted_on")), time(r.get("transacted_at")),
                    str(r.get("slip_no")), origin(r), str(r.get("counterparty_name")),
                    invoiceRegistration(r), str(r.get("counterparty_address")), str(r.get("counterparty_occupation")),
                    str(r.get("counterparty_age")), str(com.scrapmetalrecycling.util.LedgerPhoneText.of(r.get("counterparty_phone"), r.get("counterparty_company_phone"))),
                    str(r.get("item_summary")), str(r.get("total_amount")),
                    LegalLedgerPdfService.paymentLabel(str(r.get("payment_method")), str(r.get("transfer_account"))),
                    str(r.get("id_doc_type")),
                    date(r.get("id_doc_presented_on")),
                    LegalLedgerPdfService.expiryLabel(str(r.get("id_doc_expiry_state"))),
                    LegalLedgerPdfService.antiqueMethodLabel(str(r.get("antique_check_method")), str(r.get("check_reason_text"))),
                    theft(r).label(), theft(r).reason(), antique(r).label(), antique(r).reason(),
                    orBlank(LedgerRowState.of(r))));
        }
        return CsvUtil.toCsvBytesLf(lines);   // 法定台帳の CSV は従来どおり LF（HANDOFF-legal-ledger-export「BOM + LF」）
    }

    // ───────────────────────── Excel ─────────────────────────

    /**
     * これ以下なら<b>自由集計（ピボット）と図</b>を入れる。
     *
     * <p>🔴 図とピボットは POI の<b>流し込みでない書き方</b>（XSSF）でしか作れず、
     * その書き方は全行を記憶に載せる。上限いっぱいの 10 万件で作ると落ちる。
     * だから件数で分ける —— ただし<b>黙って減らさない</b>。入れなかった便には
     * 明細の頭に「入れなかった・なぜか」を書く（画面に出さない自動降格は嘘になる）。</p>
     */
    static final int ANALYSIS_LIMIT = 20_000;

    /** 図が指す先。どの表の・どこから何行が・どの列か */
    private record Block(String sheet, int headRow, int rows, int catCol, int valCol) {
        boolean usable() { return rows > 0; }
    }

    /** 件数が上限を超えていることを、作り始める前に知らせる */
    public static class TooManyRowsException extends IllegalStateException {
        public TooManyRowsException(int rows) {
            super("台帳が " + rows + " 件あり、Excel には収めません（上限 " + XLSX_ROW_LIMIT
                    + " 件）。期間を絞ってください。CSV なら件数の上限はありません。");
        }
    }

    public byte[] xlsx(LegalLedgerPdfService.Criteria c, String operator, LocalDateTime now) {
        List<Map<String, Object>> rows = detailRows(c);
        if (rows.size() > XLSX_ROW_LIMIT) throw new TooManyRowsException(rows.size());

        boolean analysis = rows.size() <= analysisLimit;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        Workbook wb = analysis ? new XSSFWorkbook() : new SXSSFWorkbook(SXSSF_WINDOW);
        try {
            Styles st = new Styles(wb);
            detailSheet(wb, st, rows, c, operator, now, analysis);
            Block products = productSheet(wb, st, c);
            counterpartySheet(wb, st, c);
            Block months = monthlySheet(wb, st, c);
            dailySheet(wb, st, c);
            weekdaySheet(wb, st, c);
            paymentSheet(wb, st, c);
            originSheet(wb, st, c);
            stateSheet(wb, st, rows);
            gapSheet(wb, st, c);
            if (analysis) {
                Block items = itemSheet(wb, st, c);
                pivotSheet((XSSFWorkbook) wb, items);
                chartSheet((XSSFWorkbook) wb, st, months, products);
            }
            wb.write(out);
        } catch (Exception e) {
            throw new IllegalStateException("法定台帳の Excel 生成に失敗: " + e.getMessage(), e);
        } finally {
            try {
                if (wb instanceof SXSSFWorkbook sx) sx.dispose();  // 流し込みの一時ファイルを残さない
                wb.close();
            } catch (Exception ignored) {
                // 閉じ損ねても出来上がったバイト列は返す
            }
        }
        return out.toByteArray();
    }

    // ── 明細 ──
    private void detailSheet(Workbook wb, Styles st, List<Map<String, Object>> rows,
                             LegalLedgerPdfService.Criteria c, String operator, LocalDateTime now,
                             boolean analysis) {
        Sheet sh = wb.createSheet("明細");
        int r = 0;

        // 何を抜いた紙なのかを Excel にも残す（紙の頁頭と同じ理由・裁定 18）
        put(sh.createRow(r++), 0, st.title, "取引記録・本人確認記録・古物台帳");
        put(sh.createRow(r++), 0, st.note,
                "抽出条件: " + c.describe() + "　／　母数 " + rows.size() + " 件"
                        + "　／　出力 " + now.format(TS) + " JST"
                        + "　／　操作員 " + (notBlank(operator) ? operator : "不明"));
        put(sh.createRow(r++), 0, st.note,
                "⚠️ これは調べるための控えです。警察・税務署へ出す正本は PDF のほう（刷った物が保管されます）。");
        // 🔴 黙って減らさない。入っていないなら「入っていない」と紙面に書く
        if (!analysis) {
            put(sh.createRow(r++), 0, st.alarm,
                    "⚠️ 件数が " + rows.size() + " 件（" + analysisLimit + " 件超）なので、"
                            + "この Excel には〈品目明細〉〈自由集計〉〈図〉を入れていません。"
                            + "期間を絞って落とし直すと付きます。");
        }
        r++;

        int headRow = r;
        Row h = sh.createRow(r++);
        for (int i = 0; i < DETAIL_HEAD.length; i++) {
            put(h, i, st.head, DETAIL_HEAD[i]);
            sh.setColumnWidth(i, DETAIL_WIDTH[i] * 256);
        }
        for (Map<String, Object> row : rows) {
            Row x = sh.createRow(r++);
            int i = 0;
            put(x, i++, st.text, date(row.get("transacted_on")));
            put(x, i++, st.text, time(row.get("transacted_at")));
            putNum(x, i++, st.intNum, num(row.get("slip_no")));
            put(x, i++, st.text, origin(row));
            put(x, i++, st.text, str(row.get("counterparty_name")));
            put(x, i++, st.text, invoiceRegistration(row));
            put(x, i++, st.wrap, str(row.get("counterparty_address")));
            put(x, i++, st.text, str(row.get("counterparty_occupation")));
            // ⚠️ 年齢が無いのは 0 歳ではない。法人には年齢が無く、0 と書くと嘘になる
            putNumOrBlank(x, i++, st.intNum, row.get("counterparty_age"));
            put(x, i++, st.text, com.scrapmetalrecycling.util.LedgerPhoneText.of(row.get("counterparty_phone"), row.get("counterparty_company_phone")));
            put(x, i++, st.wrap, str(row.get("item_summary")));
            putNum(x, i++, st.yen, num(row.get("total_amount")));
            put(x, i++, st.text,
                    LegalLedgerPdfService.paymentLabel(str(row.get("payment_method")), str(row.get("transfer_account"))));
            put(x, i++, st.text, str(row.get("id_doc_type")));
            put(x, i++, st.text, date(row.get("id_doc_presented_on")));
            String expiry = LegalLedgerPdfService.expiryLabel(str(row.get("id_doc_expiry_state")));
            put(x, i++, LegalLedgerPdfService.alarming(expiry) ? st.alarm : st.text, expiry);
            String reasonText = str(row.get("check_reason_text"));
            String method = LegalLedgerPdfService.antiqueMethodLabel(str(row.get("antique_check_method")), reasonText);
            put(x, i++, LegalLedgerPdfService.alarming(method) || LedgerCheckNote.marker(reasonText) != null ? st.alarm : st.text, method);
            for (LedgerLawJudgment.Verdict v : List.of(theft(row), antique(row))) {
                put(x, i++, v.alarming() ? st.alarm : st.text, v.label());
                put(x, i++, v.alarming() ? st.alarm : st.wrap, v.reason());
            }
            String state = LedgerRowState.of(row);
            put(x, i++, state == null ? st.text : st.alarm, orBlank(state));
        }
        sh.createFreezePane(0, headRow + 1);
        if (!rows.isEmpty()) {
            sh.setAutoFilter(new CellRangeAddress(headRow, r - 1, 0, DETAIL_HEAD.length - 1));
        }
    }

    // ── 品目別（slip_items へ戻って読む。文字列は割らない）──
    private Block productSheet(Workbook wb, Styles st, LegalLedgerPdfService.Criteria c) {
        List<Object> args = new ArrayList<>();
        // 🔴 抽出条件の WHERE は<b>そのまま副問い合わせに入れる</b>。
        //    列名に表の別名を付け足す文字列加工をしない —— SQL へ文字列手術をすると、
        //    条件が 1 つ増えた日に静かに当たらなくなる（この repo が何度も踏んでいる形）。
        List<Map<String, Object>> agg = jdbc.queryForList(
                "SELECT si.product_name, " + UnitSql.EFFECTIVE_UNIT + " AS unit,"
                        + " count(*) AS lines, count(DISTINCT si.slip_id) AS slips,"
                        + " COALESCE(sum(si.net_weight), 0) AS qty,"
                        + " COALESCE(sum(si.amount), 0) AS amount"
                        + "  FROM slip_items si"
                        + "  JOIN (SELECT slip_id FROM slip_legal_ledger "
                        + LegalLedgerPdfService.where(c, args)
                        + "          AND slip_id IS NOT NULL) l ON l.slip_id = si.slip_id"
                        + " GROUP BY si.product_name, " + UnitSql.EFFECTIVE_UNIT + ""
                        + " ORDER BY sum(si.amount) DESC", args.toArray());

        // 伝票へ戻れない行（作廃・物理削除で slip_id が NULL）。黙って落とさない
        List<Object> args2 = new ArrayList<>();
        Integer orphan = jdbc.queryForObject(
                "SELECT count(*) FROM slip_legal_ledger "
                        + LegalLedgerPdfService.where(c, args2) + " AND slip_id IS NULL",
                Integer.class, args2.toArray());

        Sheet sh = wb.createSheet("品目別");
        int r = 0;
        put(sh.createRow(r++), 0, st.title, "品目別");
        put(sh.createRow(r++), 0, st.note,
                "伝票の明細（slip_items）へ戻って数えています。台帳の「品目・数量」の文字列は割っていません。");
        if (orphan != null && orphan > 0) {
            put(sh.createRow(r++), 0, st.alarm,
                    "⚠️ 伝票が残っていない台帳の行が " + orphan + " 件あり、この表には入っていません"
                            + "（明細シートには載っています）。");
        }
        r++;
        String[] head = {"品目", "単位", "数量", "金額", "明細行数", "伝票数"};
        int[] width = {30, 8, 14, 16, 12, 10};
        int headRow = r;
        Row h = sh.createRow(r++);
        for (int i = 0; i < head.length; i++) { put(h, i, st.head, head[i]); sh.setColumnWidth(i, width[i] * 256); }
        for (Map<String, Object> a : agg) {
            Row x = sh.createRow(r++);
            put(x, 0, st.text, str(a.get("product_name")));
            put(x, 1, st.text, str(a.get("unit")));
            putNum(x, 2, st.dec1, num(a.get("qty")));
            putNum(x, 3, st.yen, num(a.get("amount")));
            putNum(x, 4, st.intNum, num(a.get("lines")));
            putNum(x, 5, st.intNum, num(a.get("slips")));
        }
        sh.createFreezePane(0, headRow + 1);
        if (!agg.isEmpty()) sh.setAutoFilter(new CellRangeAddress(headRow, r - 1, 0, head.length - 1));

        // 🔴 合計は単位ごと。本と kg を足した数に意味は無い
        r++;
        put(sh.createRow(r++), 0, st.note, "合計（単位ごと。単位をまたいだ数量の合計は出しません）");
        Row th = sh.createRow(r++);
        put(th, 0, st.head, "単位"); put(th, 1, st.head, "数量"); put(th, 2, st.head, "金額");
        Map<String, double[]> byUnit = new java.util.LinkedHashMap<>();
        for (Map<String, Object> a : agg) {
            double[] t = byUnit.computeIfAbsent(str(a.get("unit")), k -> new double[2]);
            t[0] += num(a.get("qty")); t[1] += num(a.get("amount"));
        }
        for (Map.Entry<String, double[]> e : byUnit.entrySet()) {
            Row x = sh.createRow(r++);
            put(x, 0, st.text, e.getKey());
            putNum(x, 1, st.dec1, e.getValue()[0]);
            putNum(x, 2, st.yen, e.getValue()[1]);
        }
        // 図が指す先: 品目(列0) × 金額(列3)。合計の塊は含めない
        return new Block("品目別", headRow, agg.size(), 0, 3);
    }

    // ── 相手方別 ──
    private void counterpartySheet(Workbook wb, Styles st, LegalLedgerPdfService.Criteria c) {
        List<Object> args = new ArrayList<>();
        List<Map<String, Object>> agg = jdbc.queryForList(
                "SELECT COALESCE(counterparty_name, '（氏名なし）') AS name, plate_no,"
                        + " count(*) AS slips, COALESCE(sum(total_amount), 0) AS amount,"
                        + " min(transacted_on) AS first_on, max(transacted_on) AS last_on,"
                        + " count(*) FILTER (WHERE copper_line) AS copper,"
                        + " count(*) FILTER (WHERE " + SlipLegalLedgerService.COPPER_MISSING_ID + ") AS copper_missing,"
                        + " count(*) FILTER (WHERE " + SlipLegalLedgerService.HIGH_VALUE_MISSING_ID + ") AS high_missing"
                        + "  FROM slip_legal_ledger " + LegalLedgerPdfService.where(c, args)
                        + " GROUP BY COALESCE(counterparty_name, '（氏名なし）'), plate_no"
                        + " ORDER BY sum(total_amount) DESC", args.toArray());

        Sheet sh = wb.createSheet("相手方別");
        int r = 0;
        put(sh.createRow(r++), 0, st.title, "相手方別");
        put(sh.createRow(r++), 0, st.note,
                "台帳に控えた氏名と車号で束ねています（顧客マスタの統合は追いません）。"
                        + "赤い列は本人確認が欠けている件数 —— 画面の赤い数字と同じ数え方です。");
        r++;
        String[] head = {"相手方氏名", "車号", "件数", "金額", "初回", "最終", "銅を含む", "銅で写しなし", "1万円以上で写しなし"};
        int[] width = {26, 10, 9, 16, 12, 12, 11, 14, 19};
        int headRow = r;
        Row h = sh.createRow(r++);
        for (int i = 0; i < head.length; i++) { put(h, i, st.head, head[i]); sh.setColumnWidth(i, width[i] * 256); }
        for (Map<String, Object> a : agg) {
            Row x = sh.createRow(r++);
            put(x, 0, st.text, str(a.get("name")));
            put(x, 1, st.text, str(a.get("plate_no")));
            putNum(x, 2, st.intNum, num(a.get("slips")));
            putNum(x, 3, st.yen, num(a.get("amount")));
            put(x, 4, st.text, date(a.get("first_on")));
            put(x, 5, st.text, date(a.get("last_on")));
            putNum(x, 6, st.intNum, num(a.get("copper")));
            putNum(x, 7, num(a.get("copper_missing")) > 0 ? st.alarmNum : st.intNum, num(a.get("copper_missing")));
            putNum(x, 8, num(a.get("high_missing")) > 0 ? st.alarmNum : st.intNum, num(a.get("high_missing")));
        }
        sh.createFreezePane(0, headRow + 1);
        if (!agg.isEmpty()) sh.setAutoFilter(new CellRangeAddress(headRow, r - 1, 0, head.length - 1));
    }

    // ── 日別 ──
    /**
     * 月別。<b>日別を足し直したものではなく、台帳から直接数える</b> ——
     * 足し直すと「相手方の数」が月をまたいで重複する（同じ人が 3 日来たら 3 人になる）。
     *
     * <p>⚠️ 月の括りは {@code transacted_on}（取引年月日）で決める。作成日でも
     * 同期日でもない —— 遅れて同期された伝票は<b>取引した月</b>に載る。</p>
     */
    private Block monthlySheet(Workbook wb, Styles st, LegalLedgerPdfService.Criteria c) {
        List<Object> args = new ArrayList<>();
        List<Map<String, Object>> agg = jdbc.queryForList(
                "SELECT to_char(transacted_on, 'YYYY-MM') AS ym, count(*) AS slips,"
                        + " COALESCE(sum(total_amount), 0) AS amount,"
                        + " count(DISTINCT counterparty_name) AS people,"
                        + " count(DISTINCT transacted_on) AS days,"
                        + " count(*) FILTER (WHERE copper_line) AS copper,"
                        + " count(*) FILTER (WHERE " + SlipLegalLedgerService.COPPER_MISSING_ID + ") AS copper_missing,"
                        + " count(*) FILTER (WHERE " + SlipLegalLedgerService.HIGH_VALUE_MISSING_ID + ") AS high_missing"
                        + "  FROM slip_legal_ledger " + LegalLedgerPdfService.where(c, args)
                        + " GROUP BY to_char(transacted_on, 'YYYY-MM')"
                        + " ORDER BY to_char(transacted_on, 'YYYY-MM')", args.toArray());

        Sheet sh = wb.createSheet("月別");
        int r = 0;
        put(sh.createRow(r++), 0, st.title, "月別");
        put(sh.createRow(r++), 0, st.note,
                "月の括りは取引年月日で決めています（同期した日ではありません）。"
                        + "「相手方の数」は月ごとに数え直した実人数 —— 日別を足しても合いません。");
        r++;
        String[] head = {"年月", "件数", "金額", "相手方の数", "取引のあった日数",
                "銅を含む", "銅で写しなし", "1万円以上で写しなし"};
        int[] width = {10, 9, 16, 12, 16, 11, 14, 18};
        int headRow = r;
        Row h = sh.createRow(r++);
        for (int i = 0; i < head.length; i++) { put(h, i, st.head, head[i]); sh.setColumnWidth(i, width[i] * 256); }
        long slips = 0;
        long amount = 0;
        for (Map<String, Object> a : agg) {
            Row x = sh.createRow(r++);
            put(x, 0, st.text, str(a.get("ym")));
            putNum(x, 1, st.intNum, num(a.get("slips")));
            putNum(x, 2, st.yen, num(a.get("amount")));
            putNum(x, 3, st.intNum, num(a.get("people")));
            putNum(x, 4, st.intNum, num(a.get("days")));
            putNum(x, 5, st.intNum, num(a.get("copper")));
            putNum(x, 6, num(a.get("copper_missing")) > 0 ? st.alarmNum : st.intNum,
                    num(a.get("copper_missing")));
            putNum(x, 7, num(a.get("high_missing")) > 0 ? st.alarmNum : st.intNum,
                    num(a.get("high_missing")));
            slips += (long) num(a.get("slips"));
            amount += (long) num(a.get("amount"));
        }
        // 合計。⚠️ 件数と金額だけ —— 相手方と日数は月をまたぐと重複するので足さない
        if (!agg.isEmpty()) {
            r++;
            Row t = sh.createRow(r++);
            put(t, 0, st.head, "合計");
            putNum(t, 1, st.intNum, slips);
            putNum(t, 2, st.yen, amount);
            put(t, 3, st.note, "相手方と日数は月をまたぐと重複するので合計しません");
        }
        sh.createFreezePane(0, headRow + 1);
        if (!agg.isEmpty()) {
            sh.setAutoFilter(new CellRangeAddress(headRow, headRow + agg.size(), 0, head.length - 1));
        }
        // 図が指す先: 年月(列0) × 金額(列2)。⚠️ 合計行は含めない（棒が 1 本突き出て使えなくなる）
        return new Block("月別", headRow, agg.size(), 0, 2);
    }

    private void dailySheet(Workbook wb, Styles st, LegalLedgerPdfService.Criteria c) {
        List<Object> args = new ArrayList<>();
        List<Map<String, Object>> agg = jdbc.queryForList(
                "SELECT transacted_on, count(*) AS slips,"
                        + " COALESCE(sum(total_amount), 0) AS amount,"
                        + " count(DISTINCT counterparty_name) AS people,"
                        + " count(*) FILTER (WHERE copper_line) AS copper,"
                        + " count(*) FILTER (WHERE " + SlipLegalLedgerService.COPPER_MISSING_ID + ") AS copper_missing"
                        + "  FROM slip_legal_ledger " + LegalLedgerPdfService.where(c, args)
                        + " GROUP BY transacted_on ORDER BY transacted_on", args.toArray());

        Sheet sh = wb.createSheet("日別");
        int r = 0;
        put(sh.createRow(r++), 0, st.title, "日別");
        r++;
        String[] head = {"取引年月日", "件数", "金額", "相手方の数", "銅を含む", "銅で写しなし"};
        int[] width = {13, 9, 16, 12, 11, 14};
        int headRow = r;
        Row h = sh.createRow(r++);
        for (int i = 0; i < head.length; i++) { put(h, i, st.head, head[i]); sh.setColumnWidth(i, width[i] * 256); }
        for (Map<String, Object> a : agg) {
            Row x = sh.createRow(r++);
            put(x, 0, st.text, date(a.get("transacted_on")));
            putNum(x, 1, st.intNum, num(a.get("slips")));
            putNum(x, 2, st.yen, num(a.get("amount")));
            putNum(x, 3, st.intNum, num(a.get("people")));
            putNum(x, 4, st.intNum, num(a.get("copper")));
            putNum(x, 5, num(a.get("copper_missing")) > 0 ? st.alarmNum : st.intNum, num(a.get("copper_missing")));
        }
        sh.createFreezePane(0, headRow + 1);
        if (!agg.isEmpty()) sh.setAutoFilter(new CellRangeAddress(headRow, r - 1, 0, head.length - 1));
    }

    /** 月〜日。⚠️ 取引が 1 件も無い曜日も<b>0 で出す</b>（「日曜は買わない」が見えるように） */
    private static final String[] DOW = {"月", "火", "水", "木", "金", "土", "日"};

    private void weekdaySheet(Workbook wb, Styles st, LegalLedgerPdfService.Criteria c) {
        List<Object> args = new ArrayList<>();
        List<Map<String, Object>> agg = jdbc.queryForList(
                "SELECT EXTRACT(ISODOW FROM transacted_on)::int AS dow, count(*) AS slips,"
                        + " COALESCE(sum(total_amount), 0) AS amount,"
                        + " count(DISTINCT transacted_on) AS days,"
                        + " count(*) FILTER (WHERE copper_line) AS copper"
                        + "  FROM slip_legal_ledger " + LegalLedgerPdfService.where(c, args)
                        + " GROUP BY 1 ORDER BY 1", args.toArray());
        Map<Integer, Map<String, Object>> byDow = new HashMap<>();
        for (Map<String, Object> a : agg) byDow.put((int) num(a.get("dow")), a);

        Sheet sh = wb.createSheet("曜日別");
        int r = 0;
        put(sh.createRow(r++), 0, st.title, "曜日別");
        put(sh.createRow(r++), 0, st.note,
                "抽出した期間の中で曜日ごとに足し直したものです。「1 日あたり」は"
                        + "その曜日が何日あったかで割っています（週の数が揃っていなくても比べられます）。");
        r++;
        String[] head = {"曜日", "件数", "金額", "その曜日の日数", "1 日あたり件数", "1 日あたり金額", "銅を含む"};
        int[] width = {8, 9, 16, 15, 15, 16, 11};
        int headRow = r;
        Row h = sh.createRow(r++);
        for (int i = 0; i < head.length; i++) { put(h, i, st.head, head[i]); sh.setColumnWidth(i, width[i] * 256); }
        for (int d = 1; d <= 7; d++) {
            Map<String, Object> a = byDow.get(d);
            Row x = sh.createRow(r++);
            put(x, 0, st.text, DOW[d - 1]);
            double slips = a == null ? 0 : num(a.get("slips"));
            double amount = a == null ? 0 : num(a.get("amount"));
            double days = a == null ? 0 : num(a.get("days"));
            putNum(x, 1, st.intNum, slips);
            putNum(x, 2, st.yen, amount);
            putNum(x, 3, st.intNum, days);
            if (days > 0) {
                putNum(x, 4, st.dec1, slips / days);
                putNum(x, 5, st.yen, amount / days);
            } else {
                // ⚠️ 0 日を 0 件/日 と書かない。割れないのと 0 なのは別
                put(x, 4, st.text, "—");
                put(x, 5, st.text, "—");
            }
            putNum(x, 6, st.intNum, a == null ? 0 : num(a.get("copper")));
        }
        sh.createFreezePane(0, headRow + 1);
        sh.setAutoFilter(new CellRangeAddress(headRow, r - 1, 0, head.length - 1));
    }

    /**
     * 支払方法別。<b>本番は 2026-09-19 時点で CASH に 99.9% 寄っている</b>（1,046 対 1）——
     * それでも出すのは、月結の客が増えたときに<b>増えたと分かる</b>ようにするため。
     */
    private void paymentSheet(Workbook wb, Styles st, LegalLedgerPdfService.Criteria c) {
        simpleAxisSheet(wb, st, c, "支払方法別", "支払",
                "coalesce(payment_method, '')", LegalLedgerPdfService::paymentLabel,
                "帳簿の支払区分そのままです。未記入は「（記録なし）」として出します。");
    }

    /** 経路別。Web の伝票と Excel(VBA) から同期されてきた伝票の別 */
    private void originSheet(Workbook wb, Styles st, LegalLedgerPdfService.Criteria c) {
        simpleAxisSheet(wb, st, c, "経路別", "経路",
                "coalesce(origin, '')",
                o -> "EXCEL".equals(o) ? "Excel経由" : ("WEB".equals(o) ? "Web" : o),
                "Web で入力した伝票と、Excel(VBA) から同期されてきた伝票の別です。");
    }

    /**
     * 伝票の状態ごとの件数と金額（大王 11-05 問答卡）。明細の「伝票の状態」をそのまま束ねるので必ず合う。
     * 🔴 他のシートの合計からは引かない（台帳の行は全部残す）。読む人がどれだけ混じっているかを見るためのもの。
     */
    private void stateSheet(Workbook wb, Styles st, List<Map<String, Object>> rows) {
        Map<String, long[]> agg = new java.util.LinkedHashMap<>();
        agg.put(STATE_NONE, new long[2]);
        for (Map<String, Object> row : rows) {
            String state = LedgerRowState.of(row);
            long[] a = agg.computeIfAbsent(state == null ? STATE_NONE : state, k -> new long[2]);
            a[0]++;
            a[1] += num(row.get("total_amount"));
        }
        Sheet sh = wb.createSheet("状態別");
        int r = 0;
        put(sh.createRow(r++), 0, st.title, "状態別");
        put(sh.createRow(r++), 0, st.note,
                "明細の「伝票の状態」の内訳です。台帳の行は全部残すので、他のシートの合計にはどの状態も含まれています。"
                        + LedgerRowState.EXCEL_ERA_VOID + "は Excel で行った取引の伝票を Web 上で整理した行で、取引の取消の記録ではありません。");
        r++;
        String[] head = {"伝票の状態", "件数", "金額"};
        int[] width = {26, 9, 16};
        Row h = sh.createRow(r++);
        for (int i = 0; i < head.length; i++) { put(h, i, st.head, head[i]); sh.setColumnWidth(i, width[i] * 256); }
        for (Map.Entry<String, long[]> e : agg.entrySet()) {
            Row x = sh.createRow(r++);
            put(x, 0, STATE_NONE.equals(e.getKey()) ? st.text : st.alarm, e.getKey());
            putNum(x, 1, st.intNum, e.getValue()[0]);
            putNum(x, 2, st.yen, e.getValue()[1]);
        }
        sh.createFreezePane(0, 4);
    }

    /** 1 列で束ねるだけの軸は形が同じ。<b>2 度書かない</b> */
    private void simpleAxisSheet(Workbook wb, Styles st, LegalLedgerPdfService.Criteria c,
                                 String sheetName, String keyHead, String keyExpr,
                                 java.util.function.UnaryOperator<String> label, String note) {
        List<Object> args = new ArrayList<>();
        List<Map<String, Object>> agg = jdbc.queryForList(
                "SELECT " + keyExpr + " AS k, count(*) AS slips,"
                        + " COALESCE(sum(total_amount), 0) AS amount,"
                        + " count(DISTINCT counterparty_name) AS people,"
                        + " count(*) FILTER (WHERE copper_line) AS copper,"
                        + " count(*) FILTER (WHERE " + SlipLegalLedgerService.COPPER_MISSING_ID + ") AS copper_missing,"
                        + " count(*) FILTER (WHERE " + SlipLegalLedgerService.HIGH_VALUE_MISSING_ID + ") AS high_missing"
                        + "  FROM slip_legal_ledger " + LegalLedgerPdfService.where(c, args)
                        + " GROUP BY 1 ORDER BY count(*) DESC", args.toArray());

        Sheet sh = wb.createSheet(sheetName);
        int r = 0;
        put(sh.createRow(r++), 0, st.title, sheetName);
        put(sh.createRow(r++), 0, st.note, note);
        r++;
        String[] head = {keyHead, "件数", "金額", "相手方の数", "銅を含む", "銅で写しなし", "1万円以上で写しなし"};
        int[] width = {14, 9, 16, 12, 11, 14, 18};
        int headRow = r;
        Row h = sh.createRow(r++);
        for (int i = 0; i < head.length; i++) { put(h, i, st.head, head[i]); sh.setColumnWidth(i, width[i] * 256); }
        for (Map<String, Object> a : agg) {
            Row x = sh.createRow(r++);
            String raw = str(a.get("k"));
            put(x, 0, st.text, raw.isBlank() ? "（記録なし）" : label.apply(raw));
            putNum(x, 1, st.intNum, num(a.get("slips")));
            putNum(x, 2, st.yen, num(a.get("amount")));
            putNum(x, 3, st.intNum, num(a.get("people")));
            putNum(x, 4, st.intNum, num(a.get("copper")));
            putNum(x, 5, num(a.get("copper_missing")) > 0 ? st.alarmNum : st.intNum, num(a.get("copper_missing")));
            putNum(x, 6, num(a.get("high_missing")) > 0 ? st.alarmNum : st.intNum, num(a.get("high_missing")));
        }
        sh.createFreezePane(0, headRow + 1);
        if (!agg.isEmpty()) sh.setAutoFilter(new CellRangeAddress(headRow, r - 1, 0, head.length - 1));
    }

    /**
     * 品目ごとに 1 行の生の表。<b>自由集計（ピボット）の元</b>であり、それ自体が
     * 「品目 × 相手方 × 月」を自分で切るための材料になる。
     *
     * <p>🔴 抽出条件の WHERE は<b>そのまま副問い合わせへ入れる</b>（品目別と同じ形）——
     * 正規表現で SQL を書き換えると、条件が 1 つ増えるたびに静かに壊れる。</p>
     *
     * <p>⚠️ 伝票が残っていない台帳の行は<b>ここに出せない</b>（品目が無い）。
     * 件数は品目別シートの注記が言っている。</p>
     */
    private Block itemSheet(Workbook wb, Styles st, LegalLedgerPdfService.Criteria c) {
        List<Object> args = new ArrayList<>();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT l.transacted_on, to_char(l.transacted_on, 'YYYY-MM') AS ym,"
                        + " l.slip_no, l.counterparty_name, l.plate_no,"
                        + " si.product_name, " + UnitSql.EFFECTIVE_UNIT + " AS unit,"
                        + " COALESCE(si.net_weight, 0) AS qty, COALESCE(si.amount, 0) AS amount,"
                        + " l.payment_method, l.origin, l.copper_line"
                        + "  FROM slip_items si"
                        + "  JOIN (SELECT slip_id, transacted_on, slip_no, counterparty_name,"
                        + "               plate_no, payment_method, origin, copper_line"
                        + "          FROM slip_legal_ledger " + LegalLedgerPdfService.where(c, args)
                        + "          AND slip_id IS NOT NULL) l ON l.slip_id = si.slip_id"
                        + " ORDER BY l.transacted_on, l.slip_no", args.toArray());

        Sheet sh = wb.createSheet("品目明細");
        int r = 0;
        put(sh.createRow(r++), 0, st.title, "品目明細（1 品目 1 行）");
        put(sh.createRow(r++), 0, st.note,
                "〈自由集計〉はこの表を見ています。ここを触ると集計も変わります。"
                        + "1 枚の伝票に品目が 3 つあれば 3 行になります（伝票の枚数ではありません）。");
        r++;
        String[] head = {"取引年月日", "年月", "伝票番号", "相手方氏名", "車号",
                "品目", "単位", "数量", "金額", "支払", "経路", "銅"};
        int[] width = {13, 9, 10, 26, 8, 24, 7, 11, 14, 9, 11, 7};
        int headRow = r;
        Row h = sh.createRow(r++);
        for (int i = 0; i < head.length; i++) { put(h, i, st.head, head[i]); sh.setColumnWidth(i, width[i] * 256); }
        for (Map<String, Object> a : rows) {
            Row x = sh.createRow(r++);
            put(x, 0, st.text, date(a.get("transacted_on")));
            put(x, 1, st.text, str(a.get("ym")));
            putNum(x, 2, st.intNum, num(a.get("slip_no")));
            put(x, 3, st.text, str(a.get("counterparty_name")));
            put(x, 4, st.text, str(a.get("plate_no")));
            put(x, 5, st.text, str(a.get("product_name")));
            put(x, 6, st.text, str(a.get("unit")));
            putNum(x, 7, st.dec1, num(a.get("qty")));
            putNum(x, 8, st.yen, num(a.get("amount")));
            put(x, 9, st.text, LegalLedgerPdfService.paymentLabel(str(a.get("payment_method"))));
            put(x, 10, st.text, origin(a));
            put(x, 11, st.text, Boolean.TRUE.equals(a.get("copper_line")) ? "該当" : "—");
        }
        sh.createFreezePane(0, headRow + 1);
        if (!rows.isEmpty()) sh.setAutoFilter(new CellRangeAddress(headRow, r - 1, 0, head.length - 1));
        return new Block("品目明細", headRow, rows.size(), 5, 8);
    }

    /**
     * 自分で切り直せる集計表。既定は「品目 × 年月 → 金額の合計」。
     *
     * <p>⚠️ 元の表が空だと Excel が壊れた扱いにするので、<b>0 件のときは作らない</b>
     * （代わりに理由を書いた 1 枚を置く）。</p>
     */
    private void pivotSheet(XSSFWorkbook wb, Block src) {
        XSSFSheet sh = wb.createSheet("自由集計");
        sh.setColumnWidth(0, 30 * 256);
        Styles st = new Styles(wb);
        put(sh.createRow(0), 0, st.title, "自由集計");
        if (!src.usable()) {
            put(sh.createRow(1), 0, st.note,
                    "この期間には品目の行が 1 件もないので、集計表は作っていません"
                            + "（「数える物が無い」であって「0 件だった」ではありません）。");
            return;
        }
        put(sh.createRow(1), 0, st.note,
                "既定は「品目 × 年月 → 金額の合計」。枠を触れば相手方別・支払別へ切り直せます"
                        + "（元は〈品目明細〉。Excel で開くたびに読み直します）。");

        XSSFSheet source = wb.getSheet(src.sheet());
        AreaReference area = new AreaReference(
                new CellReference(src.headRow(), 0),
                new CellReference(src.headRow() + src.rows(), 11),
                SpreadsheetVersion.EXCEL2007);
        XSSFPivotTable pivot = sh.createPivotTable(area, new CellReference(3, 0), source);
        pivot.addRowLabel(5);                                            // 品目
        pivot.addColLabel(1);                                            // 年月
        pivot.addColumnLabel(DataConsolidateFunction.SUM, 8, "金額合計");   // 金額
    }

    /**
     * 図。<b>見出しの並びではなく、実際に書いた行だけ</b>を指す ——
     * 合計行まで巻き込むと、棒が 1 本だけ突き出た使えない図になる。
     */
    private void chartSheet(XSSFWorkbook wb, Styles st, Block months, Block products) {
        XSSFSheet sh = wb.createSheet("図");
        put(sh.createRow(0), 0, st.title, "図");
        put(sh.createRow(1), 0, st.note,
                "元の表（〈月別〉〈品目別〉）を直せば図も変わります。図だけ直しても表は変わりません。");
        XSSFDrawing drawing = sh.createDrawingPatriarch();
        int top = 3;
        if (months.usable()) {
            bar(wb, drawing, months, "月ごとの金額", top, top + 16);
            top += 17;
        }
        if (products.usable()) {
            bar(wb, drawing, products, "品目ごとの金額", top, top + 16);
        }
        if (!months.usable() && !products.usable()) {
            put(sh.createRow(3), 0, st.note, "この期間には図にする物がありません。");
        }
    }

    private void bar(XSSFWorkbook wb, XSSFDrawing drawing, Block b,
                     String title, int rowFrom, int rowTo) {
        XSSFSheet src = wb.getSheet(b.sheet());
        XSSFChart chart = drawing.createChart(
                drawing.createAnchor(0, 0, 0, 0, 0, rowFrom, 11, rowTo));
        chart.setTitleText(title);
        chart.setTitleOverlay(false);
        XDDFCategoryAxis bottom = chart.createCategoryAxis(AxisPosition.BOTTOM);
        XDDFValueAxis left = chart.createValueAxis(AxisPosition.LEFT);
        left.setNumberFormat("#,##0");
        int first = b.headRow() + 1;
        int last = b.headRow() + b.rows();
        XDDFDataSource<String> cats = XDDFDataSourcesFactory.fromStringCellRange(
                src, new CellRangeAddress(first, last, b.catCol(), b.catCol()));
        XDDFNumericalDataSource<Double> vals = XDDFDataSourcesFactory.fromNumericCellRange(
                src, new CellRangeAddress(first, last, b.valCol(), b.valCol()));
        XDDFChartData data = chart.createData(ChartTypes.BAR, bottom, left);
        data.setVaryColors(false);
        XDDFChartData.Series series = data.addSeries(cats, vals);
        series.setTitle(title, null);
        chart.plot(data);
    }

    // ── 本人確認の欠け（逐笔）──
    private void gapSheet(Workbook wb, Styles st, LegalLedgerPdfService.Criteria c) {
        List<Object> args = new ArrayList<>();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT transacted_on, slip_no, counterparty_name, plate_no, total_amount,"
                        + " copper_line, id_doc_expiry_state,"
                        + " (" + SlipLegalLedgerService.COPPER_MISSING_ID + ") AS copper_gap,"
                        + " (" + SlipLegalLedgerService.HIGH_VALUE_MISSING_ID + ") AS high_gap"
                        + "  FROM slip_legal_ledger " + LegalLedgerPdfService.where(c, args)
                        + " AND ((" + SlipLegalLedgerService.COPPER_MISSING_ID + ")"
                        + "   OR (" + SlipLegalLedgerService.HIGH_VALUE_MISSING_ID + "))"
                        + " ORDER BY transacted_on, slip_no", args.toArray());

        Sheet sh = wb.createSheet("本人確認の欠け");
        int r = 0;
        put(sh.createRow(r++), 0, st.title, "本人確認の欠け");
        put(sh.createRow(r++), 0, st.note,
                "銅は金額に関わらず顔写真付き本人確認書類が要ります（金属盗対策法・2026-06-01 から）。"
                        + "1 万円以上は古物営業法。販売伝票の行はどちらにも数えません。数え方は画面の赤い数字と同じです。");
        put(sh.createRow(r++), 0, st.note,
                "⚠️ 期限が切れている・読めない写しは<ここに>入りません。写しは在るので「欠け」とは別に数えます（裁定 21）。");
        r++;
        String[] head = {"取引年月日", "伝票番号", "相手方氏名", "車号", "価額", "銅", "写しの状態", "銅で欠け", "1万円以上で欠け"};
        int[] width = {13, 10, 26, 10, 14, 7, 12, 11, 16};
        int headRow = r;
        Row h = sh.createRow(r++);
        for (int i = 0; i < head.length; i++) { put(h, i, st.head, head[i]); sh.setColumnWidth(i, width[i] * 256); }
        for (Map<String, Object> a : rows) {
            Row x = sh.createRow(r++);
            put(x, 0, st.text, date(a.get("transacted_on")));
            putNum(x, 1, st.intNum, num(a.get("slip_no")));
            put(x, 2, st.text, str(a.get("counterparty_name")));
            put(x, 3, st.text, str(a.get("plate_no")));
            putNum(x, 4, st.yen, num(a.get("total_amount")));
            put(x, 5, st.text, Boolean.TRUE.equals(a.get("copper_line")) ? "該当" : "—");
            put(x, 6, st.text, LegalLedgerPdfService.expiryLabel(str(a.get("id_doc_expiry_state"))));
            put(x, 7, Boolean.TRUE.equals(a.get("copper_gap")) ? st.alarm : st.text,
                    Boolean.TRUE.equals(a.get("copper_gap")) ? "欠け" : "");
            put(x, 8, Boolean.TRUE.equals(a.get("high_gap")) ? st.alarm : st.text,
                    Boolean.TRUE.equals(a.get("high_gap")) ? "欠け" : "");
        }
        sh.createFreezePane(0, headRow + 1);
        if (!rows.isEmpty()) sh.setAutoFilter(new CellRangeAddress(headRow, r - 1, 0, head.length - 1));
    }

    // ───────────────────────── 小道具 ─────────────────────────

    List<Map<String, Object>> detailRows(LegalLedgerPdfService.Criteria c) {
        List<Object> args = new ArrayList<>();
        return jdbc.queryForList(
                "SELECT transacted_on, transacted_at, slip_no, origin, counterparty_name,"
                        + " counterparty_address, counterparty_occupation, counterparty_age,"
                        + " counterparty_phone, counterparty_company_phone, item_summary, total_amount, payment_method, transfer_account,"
                        + " id_doc_type, id_doc_presented_on, id_doc_expiry_state, copper_line,"
                        + " antique_check_method, check_reason_text, theft_law_check, " + LegalLedgerPdfService.JUDGMENT_COLUMNS + ", "
                        + LedgerRowState.COLUMNS + ", "
                        + INVOICE_REGISTRATION_COLUMNS
                        + "  FROM slip_legal_ledger " + LegalLedgerPdfService.where(c, args)
                        + " ORDER BY transacted_on, slip_no", args.toArray());
    }

    /**
     * 登録番号（大王 2026-09-27 10:4x「台帐里也要加登録番号」）。出どころは 2 段:
     * <b>伝票の印刷控え</b>（取引時点で刷った番号・仕入伝票だけ）→ 無ければ<b>顧客主档</b>の今の番号。
     * 台帳の行に列は足さず、読むときに引く（行を書いた後に番号が判った客も拾える）。
     */
    static final String INVOICE_REGISTRATION_COLUMNS =
            // ⚠️ ::jsonb で読まない —— 壊れた控えが 1 枚あるだけで台帳の出力全体が落ちる。正規表現で拾い、無ければ NULL
            "(SELECT " + com.scrapmetalrecycling.util.SnapshotRegistrationSql.OPEN + "p.snapshot_json"
                    + com.scrapmetalrecycling.util.SnapshotRegistrationSql.CLOSE
                    + "   FROM slip_print_snapshots p"
                    + "   WHERE p.slip_id = slip_legal_ledger.slip_id ORDER BY p.version DESC LIMIT 1) AS snapshot_invoice,"
                    // 国税庁で登録が無いと確かめた番号（VERIFIED_NOT_FOUND）は載せない（伝票の宛名と同じ・大王 2026-10-23）
                    // 個人事業主（明示の区分）は国税庁に無くても載せる（裁定 158〔仮番〕・InvoiceRegistrationNormalizer と同じ）
                    + " (SELECT CASE WHEN cu.invoice_registration_status = 'VERIFIED_NOT_FOUND'"
                    + "                AND cu.customer_kind IS DISTINCT FROM 'SOLE_PROPRIETOR' THEN NULL"
                    + "          ELSE cu.invoice_registration END FROM customers cu"
                    + "   WHERE cu.id = slip_legal_ledger.customer_id) AS master_invoice";

    private static String orBlank(String s) { return s == null ? "" : s; }

    private static LedgerLawJudgment.Verdict theft(Map<String, Object> r) { return LegalLedgerPdfService.theftLaw(r); }

    private static LedgerLawJudgment.Verdict antique(Map<String, Object> r) { return LegalLedgerPdfService.antiqueLaw(r); }

    /** 形の正しい番号だけ出す（検証前の文字列を社外へ出す紙に刷らない。印刷控えと同じ考え） */
    static String invoiceRegistration(Map<String, Object> r) {
        for (String key : new String[]{"snapshot_invoice", "master_invoice"}) {
            String n = InvoiceRegistrationNormalizer.normalize(str(r.get(key)));
            if (n != null && InvoiceRegistrationNormalizer.isValid(n)) return n;
        }
        return "";
    }

    /** 出来上がりのファイル名。日付は業務日（JST）で、DB の UTC に引きずられない */
    public static String filename(String ext) {
        return "legal-ledger-" + LocalDate.now(JstBusinessDate.ZONE) + "." + ext;
    }

    /** 書式の置き場。POI は style を使い回さないとセルごとに定義が増えてファイルが膨らむ */
    private static final class Styles {
        final CellStyle title;
        final CellStyle note;
        final CellStyle head;
        final CellStyle text;
        final CellStyle wrap;
        final CellStyle alarm;
        final CellStyle intNum;
        final CellStyle alarmNum;
        final CellStyle yen;
        final CellStyle dec1;

        Styles(Workbook wb) {
            Font bold = wb.createFont();
            bold.setBold(true);
            Font big = wb.createFont();
            big.setBold(true);
            big.setFontHeightInPoints((short) 13);
            Font red = wb.createFont();
            red.setColor(IndexedColors.DARK_RED.getIndex());

            title = wb.createCellStyle();
            title.setFont(big);
            note = wb.createCellStyle();
            head = wb.createCellStyle();
            head.setFont(bold);
            head.setBorderBottom(BorderStyle.MEDIUM);
            head.setFillForegroundColor(IndexedColors.GREY_25_PERCENT.getIndex());
            head.setFillPattern(FillPatternType.SOLID_FOREGROUND);
            text = wb.createCellStyle();
            wrap = wb.createCellStyle();
            wrap.setWrapText(true);
            alarm = wb.createCellStyle();
            alarm.setFont(red);
            intNum = wb.createCellStyle();
            intNum.setAlignment(HorizontalAlignment.RIGHT);
            alarmNum = wb.createCellStyle();
            alarmNum.setFont(red);
            alarmNum.setAlignment(HorizontalAlignment.RIGHT);
            yen = wb.createCellStyle();
            yen.setDataFormat(wb.createDataFormat().getFormat("#,##0"));
            dec1 = wb.createCellStyle();
            dec1.setDataFormat(wb.createDataFormat().getFormat("#,##0.0"));
        }
    }

    private static void put(Row row, int col, CellStyle style, String value) {
        Cell c = row.createCell(col);
        c.setCellValue(value == null ? "" : value);
        c.setCellStyle(style);
    }

    /** 値が無い欄は<b>空のまま</b>にする。0 と書くと「0 だった」という別の事実になる */
    private static void putNumOrBlank(Row row, int col, CellStyle style, Object value) {
        if (value == null) {
            put(row, col, style, "");
            return;
        }
        putNum(row, col, style, num(value));
    }

    private static void putNum(Row row, int col, CellStyle style, double value) {
        Cell c = row.createCell(col);
        c.setCellValue(value);
        c.setCellStyle(style);
    }

    private static String origin(Map<String, Object> r) {
        return "EXCEL".equals(str(r.get("origin"))) ? "Excel経由" : "Web";
    }

    private static double num(Object o) {
        if (o instanceof Number n) return n.doubleValue();
        if (o instanceof BigDecimal b) return b.doubleValue();
        return 0d;
    }

    private static String date(Object o) {
        if (o instanceof java.sql.Date d) return d.toLocalDate().format(D);
        if (o instanceof LocalDate d) return d.format(D);
        return "";
    }

    private static String time(Object o) {
        if (o instanceof Timestamp ts) return ts.toLocalDateTime().toLocalTime().toString().substring(0, 5);
        return "";
    }

    private static String str(Object o) {
        return o == null ? "" : String.valueOf(o);
    }

    private static boolean notBlank(String s) {
        return s != null && !s.isBlank();
    }
}
