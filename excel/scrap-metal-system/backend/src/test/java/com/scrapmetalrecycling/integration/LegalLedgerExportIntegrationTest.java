package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.service.LegalLedgerExportService;
import com.scrapmetalrecycling.service.LegalLedgerPdfService;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 法定台帳の Excel / CSV。<b>SQL を実際の PostgreSQL で走らせる</b>。
 *
 * <p>🔴 この repo の口径ガードは SQL を<b>実行しない</b>（文字列を比べるだけ）。
 * GROUP BY の抜け・別名の衝突・三値論理は、真の DB で 1 度走らせないと出てこない
 * （{@code sql-guard-tests-never-execute-sql}）。だからここは Testcontainers。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("法定台帳の Excel / CSV: 実 DB で集計を確かめる")
class LegalLedgerExportIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("ledger_export_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;
    private LegalLedgerExportService export;

    @BeforeAll
    static void migrate() {
        DataSource src = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(src).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(src);
    }

    @BeforeEach
    void setup() {
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        jdbc.update("DELETE FROM slip_print_snapshots");
        jdbc.update("DELETE FROM slips");
        jdbc.update("DELETE FROM customer_contacts");
        jdbc.update("DELETE FROM customers");
        export = new LegalLedgerExportService(jdbc);
    }

    private LegalLedgerPdfService.Criteria all() {
        return new LegalLedgerPdfService.Criteria(null, null, null, null, null, null, null);
    }

    /** 伝票 1 枚 + その明細 + 台帳 1 行。{@code slip_id} で繋がっている「普通の」形 */
    private long slipWithItems(int slipNo, LocalDate on, long amount, boolean copper,
                               String expiry, String name, Object[]... items) {
        LocalDateTime now = LocalDateTime.now();
        Long slipId = jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, total_amount, status, created_at)"
                        + " VALUES (?,?,?,'PRINTED',?) RETURNING id",
                Long.class, slipNo, on, amount, now);
        for (Object[] it : items) {
            // {product_name, unit, net_weight, amount}
            jdbc.update("INSERT INTO slip_items (slip_id, product_name, unit, net_weight, amount)"
                    + " VALUES (?,?,?,?,?)", slipId, it[0], it[1], it[2], it[3]);
        }
        ledgerRow(slipId, slipNo, on, amount, copper, expiry, name);
        return slipId;
    }

    private void ledgerRow(Long slipId, int slipNo, LocalDate on, long amount, boolean copper,
                           String expiry, String name) {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO slip_legal_ledger (slip_id, slip_no, origin, transacted_on,"
                        + " transacted_at, total_amount, payment_method, item_summary,"
                        + " counterparty_name, counterparty_address, counterparty_occupation,"
                        + " counterparty_phone, plate_no, id_doc_type, id_doc_presented_on,"
                        + " id_doc_expiry_state, copper_line, created_at, updated_at)"
                        + " VALUES (?,?,'WEB',?,?,?,'現金','ピカ線 20.5kg',?,'東京都1-1','会社員',"
                        + " '090-0000-0001','8888',?,?,?,?,?,?)",
                slipId, slipNo, on, LocalDateTime.of(on, LocalTime.of(14, 30)), amount, name,
                "VALID".equals(expiry) ? "運転免許証" : null,
                "VALID".equals(expiry) ? on : null,
                expiry, copper, now, now);
    }

    @Test void forcedPrintMarkerAppearsInTheCsvAndExcelMethodColumn() throws Exception {
        LocalDate on = LocalDate.of(2026, 10, 1);
        slipWithItems(90801, on, 50_000, false, "VALID", "強制 太郎", new Object[]{"上銅", "kg", 10, 50_000});
        slipWithItems(90802, on, 50_000, false, "VALID", "普通 次郎", new Object[]{"上銅", "kg", 10, 50_000});
        jdbc.update("UPDATE slip_legal_ledger SET check_reason_text = ? WHERE slip_no = 90801",
                com.scrapmetalrecycling.service.CounterTransactionProfileService.FORCED_PRINT_LEDGER_NOTE);

        String[] lines = new String(export.csv(all()), StandardCharsets.UTF_8).split("\n");
        assertThat(java.util.Arrays.stream(lines).filter(l -> l.contains("90801")).findFirst().orElseThrow()).contains("未確認・要補完");
        assertThat(java.util.Arrays.stream(lines).filter(l -> l.contains("90802")).findFirst().orElseThrow()).doesNotContain("未確認・要補完");
        try (Workbook wb = open(export.xlsx(all(), "合成操作員", LocalDateTime.now()))) {
            assertThat(column(wb.getSheet("明細"), "確認方法")).containsExactly("記録なし・未確認・要補完", "記録なし");
        }
    }

    /** Codex #1893: 電話が両方とも無い行の CSV は空欄（文字の "null" を出さない）。法人は「担当 … ／ 会社 …」 */
    @Test void phoneColumnIsBlankWhenMissingAndShowsBothForCorporate() throws Exception {
        LocalDate on = LocalDate.of(2026, 10, 2);
        slipWithItems(90811, on, 50_000, false, "VALID", "電話 無し", new Object[]{"上銅", "kg", 10, 50_000});
        slipWithItems(90812, on, 50_000, false, "VALID", "法人 担当", new Object[]{"上銅", "kg", 10, 50_000});
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_phone = NULL WHERE slip_no = 90811");
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_kind = 'CORPORATE', counterparty_company_phone = '046-000-1111' WHERE slip_no = 90812");

        String[] lines = new String(export.csv(all()), StandardCharsets.UTF_8).split("\n");
        assertThat(java.util.Arrays.stream(lines).filter(l -> l.contains("90811")).findFirst().orElseThrow()).doesNotContain("null");
        assertThat(java.util.Arrays.stream(lines).filter(l -> l.contains("90812")).findFirst().orElseThrow())
                .contains("担当 090-0000-0001 ／ 会社 046-000-1111");
    }

    /** 大王 11-06 問答卡: 販売の行は残すが法律の 2 欄は「売却」だけ（銅の有無に関わらず）。欠けに数えない */
    @Test void saleRowsSayOnlySaleInTheAntiqueColumnAndStayOutOfTheGapSheet() throws Exception {
        LocalDate on = LocalDate.of(2026, 10, 3);
        slipWithItems(90821, on, 50_000, false, "NONE", "買取 太郎");
        long sale = slipWithItems(90822, on, 50_000, true, "NONE", "販売 先");
        long voidedSale = slipWithItems(90823, on, 50_000, false, "NONE", "作廃 販売先");
        jdbc.update("UPDATE slips SET slip_type='SALE' WHERE id IN (?,?)", sale, voidedSale);
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=?", voidedSale);

        String[] lines = new String(export.csv(all()), StandardCharsets.UTF_8).split("\n");
        assertThat(lines).hasSize(4);
        assertThat(java.util.Arrays.stream(lines).filter(l -> l.contains("90821")).findFirst().orElseThrow()).contains("対象・要対応");
        assertThat(java.util.Arrays.stream(lines).filter(l -> l.contains("90822")).findFirst().orElseThrow())
                .doesNotContain("要対応").doesNotContain("対象外").endsWith(",売却,,売却,,売却");
        assertThat(java.util.Arrays.stream(lines).filter(l -> l.contains("90823")).findFirst().orElseThrow())
                .doesNotContain("要対応").doesNotContain("対象外").endsWith(",売却,,売却,,売却・作廃");

        try (Workbook wb = open(export.xlsx(all(), "合成操作員", LocalDateTime.now()))) {
            Sheet detail = wb.getSheet("明細");
            assertThat(column(detail, "金属盗対策法")).containsExactly("対象外", "売却", "売却");
            assertThat(column(detail, "金属盗の理由").subList(1, 3)).containsExactly("", "");
            assertThat(column(detail, "古物営業法")).containsExactly("対象・要対応", "売却", "売却");
            assertThat(column(detail, "古物の理由").subList(1, 3)).containsExactly("", "");
            assertThat(column(detail, "伝票の状態")).containsExactly("", "売却", "売却・作廃");
            assertThat(column(wb.getSheet("本人確認の欠け"), "伝票番号"))
                    .as("欠けの一覧は買取だけ").hasSize(1).first().asString().startsWith("90821");
        }
    }

    @Test void everyLedgerRowStaysAndCarriesItsSlipState() throws Exception {
        LocalDate on = LocalDate.of(2026, 10, 2);
        slipWithItems(90811, on, 100, false, "VALID", "普通 買取");
        long voided = slipWithItems(90812, on, 200, false, "VALID", "作廃 買取");
        long excelVoid = slipWithItems(90813, on, 300, false, "VALID", "旧表 買取");
        long saved = slipWithItems(90814, on, 400, false, "VALID", "保存 買取");
        long sale = slipWithItems(90815, on, 500, false, "VALID", "売却 先");
        long gone = slipWithItems(90816, on, 600, false, "VALID", "削除 買取");
        jdbc.update("UPDATE slips SET status='VOID' WHERE id IN (?,?)", voided, excelVoid);
        jdbc.update("UPDATE slip_legal_ledger SET origin='EXCEL' WHERE slip_id=?", excelVoid);
        jdbc.update("UPDATE slips SET status='SAVED' WHERE id=?", saved);
        jdbc.update("UPDATE slips SET slip_type='SALE' WHERE id=?", sale);
        jdbc.update("UPDATE slip_legal_ledger SET slip_id=NULL WHERE slip_id=?", gone);
        jdbc.update("DELETE FROM slips WHERE id=?", gone);

        String[] lines = new String(export.csv(all()), StandardCharsets.UTF_8).split("\n");
        assertThat(lines[0]).endsWith("伝票の状態");
        assertThat(lines).hasSize(7);
        assertThat(java.util.Arrays.stream(lines).filter(l -> l.contains("90811")).findFirst().orElseThrow()).endsWith(",");
        assertThat(java.util.Arrays.stream(lines).filter(l -> l.contains("90813")).findFirst().orElseThrow()).endsWith("Excel 時代・Web 上作廃");
        try (Workbook wb = open(export.xlsx(all(), "合成操作員", LocalDateTime.now()))) {
            assertThat(column(wb.getSheet("明細"), "伝票の状態")).containsExactly(
                    "", "作廃", "Excel 時代・Web 上作廃", "未印刷", "売却", "伝票削除済");
            assertThat(column(wb.getSheet("状態別"), "伝票の状態")).containsExactly(
                    "（印なし・普通の買取）", "作廃", "Excel 時代・Web 上作廃", "未印刷", "売却", "伝票削除済");
            assertThat(column(wb.getSheet("状態別"), "件数")).containsExactly("1", "1", "1", "1", "1", "1");
            assertThat(column(wb.getSheet("状態別"), "金額")).hasSize(6).first().isIn("100", "100.0");
        }
    }

    @Test void actualOccupationPrintsAndAbsentOccupationIsBlankInCsvAndExcel() throws Exception {
        LocalDate on=LocalDate.of(2026,9,29);
        long known=slipWithItems(90901,on,1000,false,"VALID","合成 有職");
        long absent=slipWithItems(90902,on,1000,false,"VALID","合成 空欄");
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_occupation='合成職業' WHERE slip_id=?",known);
        jdbc.update("UPDATE slip_legal_ledger SET counterparty_occupation=NULL WHERE slip_id=?",absent);
        try(Workbook wb=open(export.xlsx(all(),"合成操作員",LocalDateTime.now()))) {
            assertThat(column(wb.getSheet("明細"),"職業")).containsExactly("合成職業","");
        }
        String csv=new String(export.csv(all()),StandardCharsets.UTF_8);
        var rows=csv.lines().skip(1).map(line->line.split(",",-1)).toList();
        assertThat(rows).hasSize(2);
        assertThat(rows.get(0)[7].replace("\"", "")).isEqualTo("合成職業");
        assertThat(rows.get(1)[7].replace("\"", "")).isEmpty();
    }

    /**
     * 🔴 テストの回で作った伝票（{@code slips.is_test}）は法定台帳（本人確認記録）とその書き出しに出さない
     * （大王 2026-09-27 朝の問答卡）。伝票そのものは消さない —— 台帳の行も残り、読む側が外す。
     */
    @Test
    @DisplayName("🔴 テストの伝票は台帳の件数・CSV・Excel・遵守の数字に出ない（伝票と台帳の行は残る）")
    void testSlipsStayOutOfTheLegalLedger() throws Exception {
        LocalDate on = LocalDate.of(2026, 9, 27);
        slipWithItems(90801, on, 12_000, true, "VALID", "本物 一郎", new Object[]{"銅A", "kg", 2.0, 12_000});
        long test = slipWithItems(90802, on, 34_000, true, "VALID", "試験 二郎", new Object[]{"試験銅", "kg", 5.0, 34_000});
        jdbc.update("UPDATE slips SET is_test = TRUE WHERE id = ?", test);

        String csv = new String(export.csv(all()), StandardCharsets.UTF_8);
        assertThat(csv).contains("本物 一郎").doesNotContain("試験 二郎");
        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            assertThat(column(wb.getSheet("品目明細"), "品目")).contains("銅A").doesNotContain("試験銅");
        }
        assertThat(new LegalLedgerPdfService(jdbc).count(all())).as("台帳の頁・印刷の件数").isEqualTo(1);
        assertThat(new com.scrapmetalrecycling.service.SlipLegalLedgerService(jdbc).complianceGap(on).total())
                .as("遵守の数字（直近 12 か月）").isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger WHERE slip_id = ?", Integer.class, test))
                .as("台帳の行そのものは消さない").isEqualTo(1);
    }

    /**
     * 🔴 自由集計（ピボット）と図は<b>部品が実際に入っているか</b>を見る。
     * シートが在るだけでは、Excel を開いたとき空っぽということが起こる ——
     * 中身は `xl/pivotTables/` と `xl/charts/` という別部品で、シートとは別に生える。
     */
    @Test
    @DisplayName("自由集計と図は、部品まで入っている")
    void pivotAndChartPartsExist() throws Exception {
        slipWithItems(90601, LocalDate.of(2026, 9, 1), 10_000, false, "VALID", "分析 一郎",
                new Object[]{"鉄くず", "kg", 100.0, 6_000},
                new Object[]{"銅A", "kg", 1.0, 4_000});
        // 月は 2 つ・品目は 3 種（数が違うので、図がどちらを指しているか取り違えない）
        slipWithItems(90602, LocalDate.of(2026, 10, 2), 20_000, false, "VALID", "分析 二郎",
                new Object[]{"鉄くず", "kg", 200.0, 14_000},
                new Object[]{"アルミサッシ", "kg", 10.0, 6_000});

        byte[] xlsx = export.xlsx(all(), "受付 花子", LocalDateTime.now());
        Map<String, String> parts = unzip(xlsx);
        assertThat(parts.keySet()).anyMatch(n -> n.startsWith("xl/pivotTables/pivotTable"));
        assertThat(parts.keySet()).anyMatch(n -> n.startsWith("xl/pivotCache/"));
        assertThat(parts.keySet()).anyMatch(n -> n.startsWith("xl/charts/chart"));

        try (Workbook wb = open(xlsx)) {
            // 品目明細は「1 品目 1 行」—— 伝票 2 枚・明細 4 つで 4 行
            assertThat(column(wb.getSheet("品目明細"), "品目"))
                    .containsExactlyInAnyOrder("鉄くず", "銅A", "鉄くず", "アルミサッシ");
        }

        /*
         * 🔴 図が<b>実際に書いた行だけ</b>を指しているか。ここを見ないと、合計の塊まで
         * 巻き込んだ図（棒が 1 本だけ天まで伸びて他が潰れる）が緑のまま出て行く。
         * 実測: 月別は 2 行・品目別は 3 行。参照の行数がそれと一致すること。
         */
        Map<String, Integer> spans = chartRowSpans(parts);
        assertThat(spans).isNotEmpty();
        assertThat(spans.get("月別")).isEqualTo(2);
        assertThat(spans.get("品目別")).isEqualTo(3);
    }

    /** zip の中身を名前 → 本文で返す */
    private static Map<String, String> unzip(byte[] xlsx) throws Exception {
        Map<String, String> out = new java.util.LinkedHashMap<>();
        try (var zip = new java.util.zip.ZipInputStream(new ByteArrayInputStream(xlsx))) {
            for (var e = zip.getNextEntry(); e != null; e = zip.getNextEntry()) {
                out.put(e.getName(), new String(zip.readAllBytes(), StandardCharsets.UTF_8));
            }
        }
        return out;
    }

    /** 図の参照（例 {@code 月別!$A$5:$A$6}）から、表ごとに「何行を指しているか」を出す */
    private static Map<String, Integer> chartRowSpans(Map<String, String> parts) {
        var re = java.util.regex.Pattern.compile("([^!<>]+)!\\$[A-Z]+\\$(\\d+):\\$[A-Z]+\\$(\\d+)");
        Map<String, Integer> out = new java.util.LinkedHashMap<>();
        for (var e : parts.entrySet()) {
            if (!e.getKey().startsWith("xl/charts/chart")) continue;
            var m = re.matcher(e.getValue());
            while (m.find()) {
                int span = Integer.parseInt(m.group(3)) - Integer.parseInt(m.group(2)) + 1;
                Integer prev = out.put(m.group(1), span);
                // 同じ表を指す参照（見出しと値）は行数が揃っていること
                if (prev != null) assertThat(prev).isEqualTo(span);
            }
        }
        return out;
    }

    /**
     * 曜日別。🔴 <b>取引が 1 件も無い曜日も 0 で出す</b> —— 出さないと「日曜は
     * 買っていない」が表から消え、週 7 日やっているように見える
     * （[[zero-data-turns-count-checks-all-green]] と同じ形）。
     *
     * <p>⚠️ 「1 日あたり」は<b>その曜日が何日あったか</b>で割る。期間の週数が
     * 揃っていないとき、件数をそのまま比べると長いほうの曜日が勝つ。</p>
     */
    @Test
    @DisplayName("曜日別は 7 行出る・1 日あたりはその曜日の日数で割る")
    void weekdayAlwaysShowsSevenRows() throws Exception {
        // 2026-09-07(月) と 2026-09-14(月) の 2 日に 3 件、9-08(火) に 1 件
        slipWithItems(90401, LocalDate.of(2026, 9, 7), 10_000, false, "VALID", "月曜 一郎",
                new Object[]{"鉄くず", "kg", 100.0, 10_000});
        slipWithItems(90402, LocalDate.of(2026, 9, 7), 20_000, false, "VALID", "月曜 二郎",
                new Object[]{"鉄くず", "kg", 200.0, 20_000});
        slipWithItems(90403, LocalDate.of(2026, 9, 14), 30_000, false, "VALID", "月曜 三郎",
                new Object[]{"鉄くず", "kg", 300.0, 30_000});
        slipWithItems(90404, LocalDate.of(2026, 9, 8), 5_000, false, "VALID", "火曜 四郎",
                new Object[]{"鉄くず", "kg", 50.0, 5_000});

        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            Sheet sh = wb.getSheet("曜日別");
            assertThat(column(sh, "曜日")).containsExactly("月", "火", "水", "木", "金", "土", "日");
            assertThat(column(sh, "件数")).containsExactly("3", "1", "0", "0", "0", "0", "0");
            // 月曜は 2 日あったので 1 日あたり 1.5 件（3 件ではない）
            assertThat(column(sh, "その曜日の日数")).containsExactly("2", "1", "0", "0", "0", "0", "0");
            assertThat(column(sh, "1 日あたり件数")).containsExactly("1.5", "1", "—", "—", "—", "—", "—");
        }
    }

    /**
     * 支払方法別・経路別。🔴 <b>紙と同じ日本語</b>で束ねる —— 本番の DB には
     * CASH / TRANSFER / EXCEL / WEB という符号が入っている。
     */
    @Test
    @DisplayName("支払方法別と経路別は符号ではなく日本語で束ねる")
    void axisSheetsUseJapaneseLabels() throws Exception {
        fullLedgerRow(90501, LocalDate.of(2026, 9, 3), 10_000, false, "VALID", "現金 一郎", 40,
                "ID_PRESENTED", null, "CASH");
        fullLedgerRow(90502, LocalDate.of(2026, 9, 4), 20_000, false, "VALID", "現金 二郎", 41,
                "ID_PRESENTED", null, "CASH");
        fullLedgerRow(90503, LocalDate.of(2026, 9, 5), 30_000, false, "VALID", "振込 三郎", 42,
                "ID_PRESENTED", null, "TRANSFER");

        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            Sheet pay = wb.getSheet("支払方法別");
            assertThat(column(pay, "支払")).containsExactly("現金", "振込");
            assertThat(column(pay, "件数")).containsExactly("2", "1");
            assertThat(sheetText(pay)).doesNotContain("CASH").doesNotContain("TRANSFER");

            // fullLedgerRow は origin='WEB' で書く
            Sheet org = wb.getSheet("経路別");
            assertThat(column(org, "経路")).containsExactly("Web");
            assertThat(sheetText(org)).doesNotContain("WEB");
        }
    }

    /**
     * 🔴 月別は<b>日別を足し直さない</b>。足し直すと「相手方の数」が重複する ——
     * 同じ人が月内に 3 日来れば 3 人に化ける。月の括りは取引年月日で決め、
     * 同期した日ではない。
     */
    @Test
    @DisplayName("月別は月ごとに数え直す（相手方は延べにしない）")
    void monthlyCountsPeopleOncePerMonth() throws Exception {
        // 同じ人が 9 月に 3 日来る + 10 月に 1 日来る
        slipWithItems(90301, LocalDate.of(2026, 9, 2), 5_000, false, "VALID", "常連 太郎",
                new Object[]{"鉄くず", "kg", 50.0, 5_000});
        slipWithItems(90302, LocalDate.of(2026, 9, 10), 6_000, false, "VALID", "常連 太郎",
                new Object[]{"鉄くず", "kg", 60.0, 6_000});
        slipWithItems(90303, LocalDate.of(2026, 9, 20), 7_000, false, "VALID", "常連 太郎",
                new Object[]{"鉄くず", "kg", 70.0, 7_000});
        slipWithItems(90304, LocalDate.of(2026, 9, 20), 2_000, true, "NONE", "別人 花子",
                new Object[]{"銅A", "kg", 1.0, 2_000});
        slipWithItems(90305, LocalDate.of(2026, 10, 3), 8_000, false, "VALID", "常連 太郎",
                new Object[]{"鉄くず", "kg", 80.0, 8_000});

        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            Sheet sh = wb.getSheet("月別");
            assertThat(column(sh, "年月")).containsExactly("2026-09", "2026-10");
            assertThat(column(sh, "件数")).containsExactly("4", "1");
            assertThat(column(sh, "金額")).containsExactly("20000", "8000");
            // 9 月は 4 件だが人は 2 人（延べ 4 人ではない）
            assertThat(column(sh, "相手方の数")).containsExactly("2", "1");
            // 9 月に取引が在ったのは 3 日（2・10・20 —— 20 日は 2 件あるが 1 日）
            assertThat(column(sh, "取引のあった日数")).containsExactly("3", "1");
            assertThat(column(sh, "銅を含む")).containsExactly("1", "0");
            assertThat(column(sh, "銅で写しなし")).containsExactly("1", "0");

            // 合計は件数と金額だけ。相手方と日数は足さない（足すと延べになる）
            String text = sheetText(sh);
            assertThat(text).contains("合計");
            assertThat(text).contains("相手方と日数は月をまたぐと重複するので合計しません");
        }
    }

    /** 月別も抽出条件の内側だけを数える */
    @Test
    @DisplayName("期間を絞ると月別もその範囲だけになる")
    void monthlyObeysTheCriteria() throws Exception {
        slipWithItems(90311, LocalDate.of(2026, 8, 31), 1_000, false, "VALID", "八月 太郎",
                new Object[]{"鉄くず", "kg", 10.0, 1_000});
        slipWithItems(90312, LocalDate.of(2026, 9, 1), 2_000, false, "VALID", "九月 太郎",
                new Object[]{"鉄くず", "kg", 20.0, 2_000});

        var c = new LegalLedgerPdfService.Criteria(
                LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 30), null, null, null, null, null);
        try (Workbook wb = open(export.xlsx(c, "受付 花子", LocalDateTime.now()))) {
            assertThat(column(wb.getSheet("月別"), "年月")).containsExactly("2026-09");
        }
    }

    /**
     * 🔴 控えは<b>紙と同じ言葉</b>で書く。生の {@code DECLARATION_AND_SIGNATURE} や
     * {@code NONE} を出すと、紙と突き合わせた人（警察・税理士・大王）が別の帳簿だと思う。
     * 年齢の無い相手（法人）を 0 と書かないことも、ここで固定する。
     */
    @Test
    @DisplayName("明細は紙と同じ言葉で書く・年齢が無い欄は空のまま")
    void detailReadsLikeThePaper() throws Exception {
        var on = LocalDate.of(2026, 9, 10);
        fullLedgerRow(90101, on, 12_000, true, "VALID", "個人 太郎", 47,
                "ID_PRESENTED", "PRESENTED");
        fullLedgerRow(90102, on, 43_400, false, "NONE", "法人商事（株）", null,
                "DECLARATION_AND_SIGNATURE", null, "TRANSFER");
        fullLedgerRow(90103, on, 5_000, true, "EXPIRED", "個人 次郎", 55,
                null, "PRIOR_COPY_NO_PRESENTATION_TODAY", "MONTHLY");
        // ⚠️ 知らない支払方法は<b>そのまま出す</b>。既定値（現金）へ寄せると、後から
        //    増えた支払方法が紙の上で全部「現金」に化ける
        fullLedgerRow(90104, on, 3_000, false, "VALID", "新手 四郎", 30,
                "ID_PRESENTED", null, "QR_PAY");

        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            Sheet sh = wb.getSheet("明細");
            assertThat(column(sh, "期限")).containsExactly("有効", "—", "期限切れ", "有効");
            // 🔴 本番の DB には CASH / TRANSFER が入っている。紙にも控えにも符号を出さない
            // 振込でまだ払っていない伝票は「未払・支払時に追記」（V127・施行規則 10 条: 振込は振込先も記す）
            assertThat(column(sh, "支払")).containsExactly("現金", "振込（未払・支払時に追記）", "月結", "QR_PAY");
            assertThat(column(sh, "確認方法")).containsExactly("証明書提示", "申告署名", "記録なし", "証明書提示");
            // 法律ごとの判定（大王 2026-09-27 11:2x）。90101: 銅・証件有効／90102: 銅なし・法人・申告署名（署名の受付は無い）
            // 90103: 銅・既往写し／90104: 銅なし・1 万円未満だが品目が電線（ピカ線）
            assertThat(column(sh, "金属盗対策法")).containsExactly("対象・確認済", "対象外", "対象・要対応", "対象外");
            assertThat(column(sh, "金属盗の理由")).containsExactly("証明書提示・有効", "銅類なし", "本日の提示なし（既往写し）", "銅類なし");
            assertThat(column(sh, "古物営業法")).containsExactly("対象・確認済", "対象・要対応", "対象・要対応", "対象・確認済");
            // 法人には年齢が無い。0 ではなく空
            assertThat(column(sh, "年齢")).containsExactly("47", "", "55", "30");

            String text = sheetText(sh);
            assertThat(text)
                    .doesNotContain("DECLARATION_AND_SIGNATURE")
                    .doesNotContain("PRIOR_COPY_NO_PRESENTATION_TODAY")
                    .doesNotContain("ID_PRESENTED")
                    .doesNotContain("EXPIRED");
        }

        String csv = new String(export.csv(all()), StandardCharsets.UTF_8);
        assertThat(csv).contains("申告署名").contains("既往写し").contains("期限切れ").contains("金属盗対策法").contains("古物の理由");
        assertThat(csv).doesNotContain("DECLARATION_AND_SIGNATURE").doesNotContain("EXPIRED");
    }

    /** 本人確認まわりを一通り指定できる台帳 1 行（伝票は作らない） */
    private void fullLedgerRow(int slipNo, LocalDate on, long amount, boolean copper,
                               String expiry, String name, Integer age,
                               String antique, String theft) {
        fullLedgerRow(slipNo, on, amount, copper, expiry, name, age, antique, theft, "CASH");
    }

    private void fullLedgerRow(int slipNo, LocalDate on, long amount, boolean copper,
                               String expiry, String name, Integer age,
                               String antique, String theft, String pay) {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO slip_legal_ledger (slip_no, origin, transacted_on, transacted_at,"
                        + " total_amount, payment_method, item_summary, counterparty_name,"
                        + " counterparty_address, counterparty_occupation, counterparty_age,"
                        + " counterparty_phone, plate_no, id_doc_type, id_doc_presented_on,"
                        + " id_doc_expiry_state, copper_line, antique_check_method,"
                        + " theft_law_check, created_at, updated_at)"
                        + " VALUES (?,'WEB',?,?,?,?,'ピカ線 20.5kg',?,'東京都1-1','会社員',?,"
                        + " '090-0000-0001','8888',?,?,?,?,?,?,?,?)",
                slipNo, on, LocalDateTime.of(on, LocalTime.of(14, 30)), amount, pay, name, age,
                "VALID".equals(expiry) ? "運転免許証" : null,
                "VALID".equals(expiry) ? on : null,
                expiry, copper, antique, theft, now, now);
    }

    private static Workbook open(byte[] xlsx) throws Exception {
        return new XSSFWorkbook(new ByteArrayInputStream(xlsx));
    }

    /** その見出しの列から、見出し行の下の値を順に拾う */
    private static List<String> column(Sheet sh, String head) {
        int headRow = -1;
        int col = -1;
        for (int r = 0; r <= sh.getLastRowNum() && headRow < 0; r++) {
            Row row = sh.getRow(r);
            if (row == null) continue;
            for (int c = 0; c < row.getLastCellNum(); c++) {
                if (row.getCell(c) != null
                        && head.equals(row.getCell(c).getStringCellValue())) {
                    headRow = r;
                    col = c;
                    break;
                }
            }
        }
        if (headRow < 0) throw new IllegalArgumentException("見出しが無い: " + head);
        List<String> out = new ArrayList<>();
        for (int r = headRow + 1; r <= sh.getLastRowNum(); r++) {
            Row row = sh.getRow(r);
            // ⚠️ 空行で<b>止める</b>。読み飛ばすと、その下に置いた合計表まで
            //    同じ列として拾ってしまう（最初そうなって、集計が壊れていると誤読した）。
            if (row == null || row.getCell(col) == null) break;
            var cell = row.getCell(col);
            out.add(switch (cell.getCellType()) {
                case NUMERIC -> {
                    double d = cell.getNumericCellValue();
                    yield d == Math.rint(d) ? String.valueOf((long) d) : String.valueOf(d);
                }
                default -> cell.getStringCellValue();
            });
        }
        return out;
    }

    @Test
    @DisplayName("5 つの表が入っている")
    void hasAllSheets() throws Exception {
        slipWithItems(90001, LocalDate.of(2026, 9, 1), 10_000, false, "VALID", "山田 一郎",
                new Object[]{"鉄くず", "kg", 100.0, 10_000});
        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            List<String> names = new ArrayList<>();
            for (int i = 0; i < wb.getNumberOfSheets(); i++) names.add(wb.getSheetName(i));
            assertThat(names).containsExactly("明細", "品目別", "相手方別", "月別", "日別",
                    "曜日別", "支払方法別", "経路別", "状態別", "本人確認の欠け",
                    "品目明細", "自由集計", "図");
        }
    }

    /**
     * 🔴 品目別は {@code item_summary} の文字列を割らず、{@code slip_items} へ戻って数える。
     * 台帳の文字列（この固定データでは「ピカ線 20.5kg」）に出てこない品名が
     * 表に並ぶことで、文字列を見ていないと分かる。
     */
    @Test
    @DisplayName("品目別は伝票明細から数える（台帳の文字列は割らない）")
    void productsComeFromSlipItems() throws Exception {
        slipWithItems(90001, LocalDate.of(2026, 9, 1), 30_000, true, "VALID", "山田 一郎",
                new Object[]{"銅A", "kg", 20.0, 20_000},
                new Object[]{"鉄くず", "kg", 100.0, 10_000});
        slipWithItems(90002, LocalDate.of(2026, 9, 2), 5_000, false, "NONE", "佐藤 花子",
                new Object[]{"銅A", "kg", 5.0, 5_000});

        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            Sheet sh = wb.getSheet("品目別");
            // 台帳の item_summary は「ピカ線 20.5kg」固定。そこに無い品名が出ている
            assertThat(column(sh, "品目")).containsExactly("銅A", "鉄くず");
            assertThat(column(sh, "数量")).containsExactly("25", "100");
            assertThat(column(sh, "金額")).containsExactly("25000", "10000");
            assertThat(column(sh, "伝票数")).containsExactly("2", "1");
            assertThat(column(sh, "品目")).doesNotContain("ピカ線");
        }
    }

    /**
     * 🔴 タイヤは「本」、他は kg（V40）。<b>単位をまたいで足した数量に意味は無い。</b>
     * 合計は単位ごとに出し、1 本の数字へまとめない。
     */
    @Test
    @DisplayName("重量を単位をまたいで足さない（本と kg を混ぜない）")
    void neverSumsAcrossUnits() throws Exception {
        slipWithItems(90001, LocalDate.of(2026, 9, 1), 20_000, false, "VALID", "山田 一郎",
                new Object[]{"鉄くず", "kg", 100.0, 15_000},
                new Object[]{"タイヤ", "本", 4.0, 5_000});

        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            Sheet sh = wb.getSheet("品目別");
            assertThat(column(sh, "単位")).containsExactlyInAnyOrder("kg", "本");
            // 合計表（見出し「単位」が 2 度出る形にはせず、合計は別表として下に置いてある）
            List<String> qty = column(sh, "数量");
            assertThat(qty).as("104 のような、本と kg を足した数が出ていない")
                    .doesNotContain("104", "104.0");
        }
    }

    /**
     * 大王 2026-10-09: 単位は kg か 本 のみ。空・空白・NULL は kg、品名に「タイヤ」なら 本（統計と同じ UnitSql）。
     * 法定台帳の品目別・明細の単位列が、タイヤを kg と書いてはいけない（対外ファイル）。
     */
    @Test
    @DisplayName("単位が空／NULL の行は kg、タイヤは 本 と書く（統計と同じ判断）")
    void emptyUnitIsKgAndTireIsHonLikeTheStatistics() throws Exception {
        slipWithItems(90001, LocalDate.of(2026, 9, 1), 9_000, false, "VALID", "山田 一郎",
                new Object[]{"鉄くず", "", 10.0, 1_000},
                new Object[]{"鉄くず", null, 20.0, 2_000},
                new Object[]{"鉄くず", "  ", 30.0, 3_000},
                new Object[]{"廃タイヤ", null, 3.0, 300},
                new Object[]{"廃タイヤ", "", 1.0, 100});

        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            Sheet sh = wb.getSheet("品目別");
            List<String> names = column(sh, "品目");
            List<String> units = column(sh, "単位");
            List<String> qty = column(sh, "数量");
            assertThat(names).containsExactlyInAnyOrder("鉄くず", "廃タイヤ");
            assertThat(units.get(names.indexOf("鉄くず"))).isEqualTo("kg");
            assertThat(qty.get(names.indexOf("鉄くず"))).as("空・NULL・空白は 1 行の kg に束ねる").isEqualTo("60");
            assertThat(units.get(names.indexOf("廃タイヤ"))).isEqualTo("本");
            assertThat(qty.get(names.indexOf("廃タイヤ"))).isEqualTo("4");
            assertThat(units).doesNotContain("");
            Sheet detail = wb.getSheet("品目明細");
            assertThat(detail).isNotNull();
            {
                List<String> dn = column(detail, "品目");
                List<String> du = column(detail, "単位");
                for (int i = 0; i < dn.size(); i++) {
                    assertThat(du.get(i)).as("明細 %s", dn.get(i)).isEqualTo(dn.get(i).contains("タイヤ") ? "本" : "kg");
                }
            }
        }
    }

    /**
     * 🔴 伝票が消えている台帳の行（{@code slip_id} が NULL）は品目別に入れられない。
     * <b>黙って落とさず、件数を表に出す。</b>
     */
    @Test
    @DisplayName("伝票へ戻れない行は品目別から落ちるが、件数を画面に出す")
    void orphanRowsAreCountedNotHidden() throws Exception {
        slipWithItems(90001, LocalDate.of(2026, 9, 1), 10_000, false, "VALID", "山田 一郎",
                new Object[]{"鉄くず", "kg", 100.0, 10_000});
        ledgerRow(null, 90002, LocalDate.of(2026, 9, 2), 7_000, false, "NONE", "孤児 太郎");

        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            Sheet sh = wb.getSheet("品目別");
            String text = sheetText(sh);
            assertThat(text).contains("伝票が残っていない台帳の行が 1 件");
            // 明細には載っている（落としたのは集計だけ）
            assertThat(sheetText(wb.getSheet("明細"))).contains("孤児 太郎");
        }
    }

    /**
     * 欠けの数え方が画面（{@code complianceGap}）と同じ 1 本を通っていること。
     * 銅で写しなし 1 件、1 万円以上で写しなし 1 件、期限切れは<b>欠けに数えない</b>。
     */
    @Test
    @DisplayName("欠けの口径は画面と同じ（期限切れ・読取不能は欠けに数えない）")
    void gapSheetUsesTheSamePredicate() throws Exception {
        // 銅・写しなし → 欠け
        slipWithItems(90001, LocalDate.of(2026, 9, 1), 5_000, true, "NONE", "銅 写しなし",
                new Object[]{"銅A", "kg", 5.0, 5_000});
        // 1 万円以上・写しなし → 欠け
        slipWithItems(90002, LocalDate.of(2026, 9, 2), 50_000, false, "NONE", "高額 写しなし",
                new Object[]{"鉄くず", "kg", 500.0, 50_000});
        // 銅だが写しは在る（期限切れ）→ 欠けではない（裁定 21）
        slipWithItems(90003, LocalDate.of(2026, 9, 3), 9_000, true, "EXPIRED", "銅 期限切れ",
                new Object[]{"銅A", "kg", 9.0, 9_000});
        // 銅でなく 1 万円未満 → そもそも対象外
        slipWithItems(90004, LocalDate.of(2026, 9, 4), 900, false, "NONE", "小口 鉄",
                new Object[]{"鉄くず", "kg", 9.0, 900});

        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            List<String> names = column(wb.getSheet("本人確認の欠け"), "相手方氏名");
            assertThat(names).containsExactlyInAnyOrder("銅 写しなし", "高額 写しなし");
            assertThat(names).as("写しが在る（期限切れ）は欠けではない").doesNotContain("銅 期限切れ");
            assertThat(names).as("対象外の小口は欠けではない").doesNotContain("小口 鉄");
        }
    }

    @Test
    @DisplayName("相手方別と日別が実 DB の GROUP BY で通る")
    void counterpartyAndDailyAggregate() throws Exception {
        slipWithItems(90001, LocalDate.of(2026, 9, 1), 10_000, false, "VALID", "山田 一郎",
                new Object[]{"鉄くず", "kg", 100.0, 10_000});
        slipWithItems(90002, LocalDate.of(2026, 9, 1), 20_000, true, "NONE", "山田 一郎",
                new Object[]{"銅A", "kg", 20.0, 20_000});
        slipWithItems(90003, LocalDate.of(2026, 9, 2), 5_000, false, "VALID", "佐藤 花子",
                new Object[]{"鉄くず", "kg", 50.0, 5_000});

        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            Sheet cp = wb.getSheet("相手方別");
            assertThat(column(cp, "相手方氏名")).containsExactly("山田 一郎", "佐藤 花子");
            assertThat(column(cp, "件数")).containsExactly("2", "1");
            assertThat(column(cp, "金額")).containsExactly("30000", "5000");
            assertThat(column(cp, "銅で写しなし")).containsExactly("1", "0");

            Sheet d = wb.getSheet("日別");
            assertThat(column(d, "取引年月日")).containsExactly("2026-09-01", "2026-09-02");
            assertThat(column(d, "件数")).containsExactly("2", "1");
            assertThat(column(d, "金額")).containsExactly("30000", "5000");
        }
    }

    @Test
    @DisplayName("抽出条件は紙と同じ 1 本を通る（絞ると Excel も減る）")
    void criteriaNarrowsTheWorkbook() throws Exception {
        slipWithItems(90001, LocalDate.of(2026, 8, 20), 10_000, false, "VALID", "八月 太郎",
                new Object[]{"鉄くず", "kg", 100.0, 10_000});
        slipWithItems(90002, LocalDate.of(2026, 9, 5), 20_000, false, "VALID", "九月 花子",
                new Object[]{"銅A", "kg", 20.0, 20_000});

        var sept = new LegalLedgerPdfService.Criteria(
                LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 30), null, null, null, null, null);
        try (Workbook wb = open(export.xlsx(sept, "受付 花子", LocalDateTime.now()))) {
            assertThat(sheetText(wb.getSheet("明細"))).contains("九月 花子").doesNotContain("八月 太郎");
            // 🔴 集計側も同じ条件で絞れていること（副問い合わせの中まで効いている証明）
            assertThat(column(wb.getSheet("品目別"), "品目")).containsExactly("銅A");
            assertThat(column(wb.getSheet("相手方別"), "相手方氏名")).containsExactly("九月 花子");
        }
    }

    @Test
    @DisplayName("CSV は BOM + LF、見出しと中身が入っている")
    void csvShape() {
        slipWithItems(90001, LocalDate.of(2026, 9, 1), 10_000, false, "VALID", "山田 一郎",
                new Object[]{"鉄くず", "kg", 100.0, 10_000});

        byte[] csv = export.csv(all());
        assertThat(csv[0] & 0xFF).isEqualTo(0xEF);
        assertThat(csv[1] & 0xFF).isEqualTo(0xBB);
        assertThat(csv[2] & 0xFF).isEqualTo(0xBF);

        String text = new String(csv, StandardCharsets.UTF_8);
        assertThat(text).doesNotContain("\r");
        assertThat(text).contains("取引年月日").contains("山田 一郎").contains("2026-09-01");
    }

    /**
     * 登録番号（大王 2026-09-27 10:4x）: 伝票の印刷控え → 顧客主档 の順。形の正しい番号だけ出す。
     * 壊れた控えが 1 枚混ざっていても出力全体は落ちない。
     */
    @Test
    @DisplayName("登録番号: 印刷控えが主档より勝つ・控えが無ければ主档・形の悪い番号と壊れた控えは空")
    void invoiceRegistrationComesFromTheSnapshotThenTheMaster() throws Exception {
        LocalDate on = LocalDate.of(2026, 9, 20);
        long a = slipWithItems(90201, on, 1_000, false, "VALID", "控え 太郎", new Object[]{"鉄くず", "kg", 10.0, 1_000});
        long b = slipWithItems(90202, on, 1_000, false, "VALID", "主档 次郎", new Object[]{"鉄くず", "kg", 10.0, 1_000});
        long c = slipWithItems(90203, on, 1_000, false, "VALID", "不正 三郎", new Object[]{"鉄くず", "kg", 10.0, 1_000});
        bindCustomer(a, "T2222222222222");
        bindCustomer(b, "Ｔ３３３３３３３３３３３３３");   // 全角でも正規化して出す
        bindCustomer(c, "登録予定");
        snapshot(a, 90201, "{\"slipNo\":90201,\"customerInvoiceRegistration\":\"T1111111111111\"}");
        snapshot(c, 90203, "{broken");

        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            assertThat(column(wb.getSheet("明細"), "登録番号"))
                    .containsExactly("T1111111111111", "T3333333333333", "");
        }
        String csv = new String(export.csv(all()), StandardCharsets.UTF_8);
        assertThat(csv).contains("登録番号").contains("T1111111111111").contains("T3333333333333")
                .doesNotContain("T2222222222222").doesNotContain("登録予定");
    }

    /** 🔴 国税庁で登録なしと確かめた番号（VERIFIED_NOT_FOUND）は主档から引かない（大王 2026-10-23「不印假号」）。既に刷った控えの番号はそのまま */
    @Test
    @DisplayName("🔴 登録番号: 主档の VERIFIED_NOT_FOUND は空・UNVERIFIED は従来どおり・刷った控えの番号は残る")
    void verifiedNotFoundMasterNumberIsNotListed() throws Exception {
        LocalDate on = LocalDate.of(2026, 10, 23);
        long a = slipWithItems(90301, on, 1_000, false, "VALID", "無登録 一郎", new Object[]{"鉄くず", "kg", 10.0, 1_000});
        long b = slipWithItems(90302, on, 1_000, false, "VALID", "未確認 二郎", new Object[]{"鉄くず", "kg", 10.0, 1_000});
        long c = slipWithItems(90303, on, 1_000, false, "VALID", "旧控え 三郎", new Object[]{"鉄くず", "kg", 10.0, 1_000});
        bindCustomer(a, "T2020001162686", "VERIFIED_NOT_FOUND");
        bindCustomer(b, "T4444444444444", "UNVERIFIED");
        bindCustomer(c, "T5555555555555", "VERIFIED_NOT_FOUND");
        snapshot(c, 90303, "{\"slipNo\":90303,\"customerInvoiceRegistration\":\"T5555555555555\"}");

        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            assertThat(column(wb.getSheet("明細"), "登録番号"))
                    .containsExactly("", "T4444444444444", "T5555555555555");
        }
        assertThat(new String(export.csv(all()), StandardCharsets.UTF_8)).doesNotContain("T2020001162686");
    }

    private void bindCustomer(long slipId, String invoiceRegistration, String status) {
        bindCustomer(slipId, invoiceRegistration);
        // V86 の検査制約: 未確認以外は確認時刻と出どころが要る
        boolean verified = !"UNVERIFIED".equals(status);
        jdbc.update("UPDATE customers SET invoice_registration_status = ?,"
                + " invoice_registration_verified_at = ?, invoice_registration_verification_source = ? WHERE id ="
                + " (SELECT customer_id FROM slip_legal_ledger WHERE slip_id = ?)",
                status, verified ? LocalDateTime.now() : null, verified ? "NTA_API" : null, slipId);
    }

    private void bindCustomer(long slipId, String invoiceRegistration) {
        LocalDateTime now = LocalDateTime.now();
        Long customerId = jdbc.queryForObject("INSERT INTO customers (region, plate_no, name, invoice_registration,"
                + " created_at, updated_at) VALUES ('東京','8888','架空',?,?,?) RETURNING id",
                Long.class, invoiceRegistration, now, now);
        jdbc.update("UPDATE slip_legal_ledger SET customer_id = ? WHERE slip_id = ?", customerId, slipId);
    }

    private void snapshot(long slipId, int slipNo, String json) {
        jdbc.update("INSERT INTO slip_print_snapshots (slip_id, slip_no, snapshot_json, version, created_at)"
                + " VALUES (?,?,?,1,?)", slipId, slipNo, json, LocalDateTime.now());
    }

    /** 0 件でも Excel は出る（数える物が無いのと異常が無いのは別・zero-data の原則） */
    @Test
    @DisplayName("0 件でも壊れずに出る")
    void zeroRows() throws Exception {
        try (Workbook wb = open(export.xlsx(all(), "受付 花子", LocalDateTime.now()))) {
            assertThat(wb.getNumberOfSheets()).isEqualTo(13);
            assertThat(sheetText(wb.getSheet("明細"))).contains("母数 0 件");
        }
        assertThat(new String(export.csv(all()), StandardCharsets.UTF_8)).contains("取引年月日");
    }

    private static String sheetText(Sheet sh) {
        StringBuilder sb = new StringBuilder();
        for (int r = 0; r <= sh.getLastRowNum(); r++) {
            Row row = sh.getRow(r);
            if (row == null) continue;
            for (int c = 0; c < row.getLastCellNum(); c++) {
                if (row.getCell(c) == null) continue;
                var cell = row.getCell(c);
                sb.append(switch (cell.getCellType()) {
                    case NUMERIC -> String.valueOf(cell.getNumericCellValue());
                    case BOOLEAN -> String.valueOf(cell.getBooleanCellValue());
                    default -> cell.getStringCellValue();
                }).append('\t');
            }
            sb.append('\n');
        }
        return sb.toString();
    }
}
