package com.scrapmetalrecycling.service;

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
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 <b>件数が多いとき、黙って中身を減らさない</b>ことの守り。
 *
 * <p>図とピボットは流し込みでない書き方でしか作れず、その書き方は全行を記憶へ載せる。
 * だから件数で分けている —— が、<b>減らしたことを画面（紙面）に書かない自動降格は嘘になる</b>
 * （degrade-silently-is-a-lie-on-screen）。ここはその 1 行が本当に出るかを見る。</p>
 *
 * <p>⚠️ 本物の上限は 2 万件。固定データで 2 万行は作れないので、<b>上限を下げられる
 * 組み立て</b>（パッケージ内だけに見える構築子）を使って同じ分岐を通す。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("法定台帳の Excel: 件数が多い便は、減らしたことを書く")
class LegalLedgerExportDegradeIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("ledger_degrade").withUsername("t").withPassword("t");

    private static JdbcTemplate jdbc;

    @BeforeAll
    static void migrate() {
        DataSource src = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(src).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(src);
    }

    @BeforeEach
    void setup() {
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        ledgerRow(90701, LocalDate.of(2026, 9, 1));
        ledgerRow(90702, LocalDate.of(2026, 9, 2));
    }

    private void ledgerRow(int slipNo, LocalDate on) {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("INSERT INTO slip_legal_ledger (slip_no, origin, transacted_on, transacted_at,"
                        + " total_amount, payment_method, item_summary, counterparty_name,"
                        + " id_doc_expiry_state, copper_line, created_at, updated_at)"
                        + " VALUES (?,'WEB',?,?,10000,'CASH','鉄くず 100kg','多件 太郎',"
                        + " 'VALID',false,?,?)",
                slipNo, on, LocalDateTime.of(on, LocalTime.of(10, 0)), now, now);
    }

    private LegalLedgerPdfService.Criteria all() {
        return new LegalLedgerPdfService.Criteria(null, null, null, null, null, null, null);
    }

    @Test
    @DisplayName("上限内なら 自由集計 と 図 が入る")
    void withinLimitCarriesAnalysis() throws Exception {
        var export = new LegalLedgerExportService(jdbc, 10);
        byte[] xlsx = export.xlsx(all(), "受付 花子", LocalDateTime.now());
        try (Workbook wb = new XSSFWorkbook(new ByteArrayInputStream(xlsx))) {
            assertThat(names(wb)).contains("品目明細", "自由集計", "図");
            assertThat(sheetText(wb.getSheet("明細"))).doesNotContain("入れていません");
        }
    }

    /** 🔴 これが本体 —— 入れなかった便は、入れなかったと<b>明細の頭に書く</b> */
    @Test
    @DisplayName("上限を超えたら 3 枚を落とし、その理由を明細に書く")
    void beyondLimitSaysWhatItDropped() throws Exception {
        var export = new LegalLedgerExportService(jdbc, 1);   // 2 件 > 1 件
        byte[] xlsx = export.xlsx(all(), "受付 花子", LocalDateTime.now());
        try (Workbook wb = new XSSFWorkbook(new ByteArrayInputStream(xlsx))) {
            assertThat(names(wb)).doesNotContain("品目明細", "自由集計", "図");
            String text = sheetText(wb.getSheet("明細"));
            assertThat(text).contains("入れていません");
            assertThat(text).contains("自由集計");
            // 件数と上限の両方を出す（「多い」とだけ書かれても絞りようがない）
            assertThat(text).contains("2 件").contains("1 件超");
            // 落ちていない表はそのまま在る
            assertThat(names(wb)).contains("明細", "品目別", "月別", "本人確認の欠け");
        }
    }

    private static List<String> names(Workbook wb) {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < wb.getNumberOfSheets(); i++) out.add(wb.getSheetName(i));
        return out;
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
