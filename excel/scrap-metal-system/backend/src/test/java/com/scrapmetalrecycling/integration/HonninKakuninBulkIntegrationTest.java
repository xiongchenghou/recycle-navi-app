package com.scrapmetalrecycling.integration;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CustomerIdDocumentAuditService;
import com.scrapmetalrecycling.service.HonninKakuninBulkService;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.Batch;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.DayFile;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.Format;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.HistoryRow;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.Plan;
import com.scrapmetalrecycling.service.HonninKakuninPdfService;
import com.scrapmetalrecycling.service.HonninKakuninPrintService;
import com.scrapmetalrecycling.service.SlipLegalLedgerService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 本人確認書をまとめて落とす（大王 2026-11-18 問答卡）。名前・番号はぜんぶ架空。
 *
 * <p>守っているもの: ①出すのは印刷済の買取だけ（作廃・売却・未印刷・テスト・伝票削除済は出さず、件数で言う）
 * ②画面の件数とファイルの中身が同じ式 ③取引の時刻順 ④1 枚ごとに監査（まとめの印つき）・写しは INTAKE_VIEW
 * ⑤監査が書けなければファイルも残さない ⑥落とした記録は監査から束ねる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("本人確認書まとめ落とし（実 DB）")
class HonninKakuninBulkIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("honnin_bulk_test").withUsername("test").withPassword("test");

    private static final LocalDate D1 = LocalDate.of(2026, 10, 1);
    private static final LocalDate D2 = D1.plusDays(1);
    private static final LocalDate D3 = D1.plusDays(2);
    private static final String BATCH = "11111111-2222-3333-4444-555555555555";

    private static JdbcTemplate jdbc;
    private static DataSourceTransactionManager txManager;
    private SlipLegalLedgerService ledger;
    private HonninKakuninBulkService bulk;
    private final List<Path> made = new ArrayList<>();

    private long early, late, confirmed, nextDay;

    @BeforeAll
    static void migrate() {
        // 1 本の接続を使い回す: トランザクション（TransactionTemplate）と JdbcTemplate が同じ接続に乗る
        SingleConnectionDataSource ds = new SingleConnectionDataSource(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword(), true);
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
        txManager = new DataSourceTransactionManager(ds);
    }

    @BeforeEach
    void setUp() throws Exception {
        jdbc.update("DELETE FROM slip_legal_ledger_changes");
        jdbc.update("DELETE FROM slip_legal_ledger");
        jdbc.update("DELETE FROM slip_audit_log");
        jdbc.update("DELETE FROM customer_id_document_audit");
        jdbc.update("DELETE FROM counter_session_slips");
        jdbc.update("DELETE FROM counter_sessions");
        jdbc.update("DELETE FROM counter_devices");
        jdbc.update("DELETE FROM customer_id_document_intake");
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        ledger = new SlipLegalLedgerService(jdbc);
        bulk = service(new HonninKakuninPdfService(jdbc), new CustomerIdDocumentAuditService(jdbc));

        // 10/1: 出す 3 枚（番号順と時刻順をわざと逆にしてある）
        late = slip(90802, D1.atTime(10, 0), "PURCHASE", "PRINTED", false);
        early = slip(90803, D1.atTime(9, 0), "PURCHASE", "PRINTED", false);
        confirmed = slip(90804, D1.atTime(11, 0), "PURCHASE", "LEDGER_CONFIRMED", false);
        session(late, intake());                      // 写しが載るのは 90802 だけ
        // 10/1: 出さない物
        long voided = slip(90805, D1.atTime(12, 0), "PURCHASE", "VOID", false);
        long saved = slip(90806, D1.atTime(13, 0), "PURCHASE", "SAVED", false);
        long sale = slip(90807, D1.atTime(14, 0), "SALE", "PRINTED", false);
        long test = slip(90808, D1.atTime(15, 0), "PURCHASE", "PRINTED", true);
        long deleted = slip(90809, D1.atTime(16, 0), "PURCHASE", "PRINTED", false);
        slip(90810, D1.atTime(17, 0), "PURCHASE", "PRINTED", false);   // 台帳にまだ行が無い
        // 10/2 は 1 枚も無い。10/3 に 1 枚
        nextDay = slip(90811, D3.atTime(9, 30), "PURCHASE", "PRINTED", false);
        for (long id : new long[]{late, early, confirmed, voided, saved, sale, test, deleted, nextDay}) {
            ledger.upsertFor(id, SlipLegalLedgerService.Origin.WEB, "架空 操作員");
        }
        jdbc.update("DELETE FROM slips WHERE id = ?", deleted);        // 台帳の行は残る（slip_id が NULL になる）
    }

    @AfterEach
    void cleanUp() {
        made.forEach(HonninKakuninBulkService::deleteQuietly);
    }

    // ───────── 件数 ─────────

    @Test
    @DisplayName("🔴 件数は印刷済の買取だけ。0 件の日も 1 行返し、出さない物は内訳で言う")
    void planCountsOnlyPrintedPurchases() {
        Plan p = bulk.plan(D1, D3);

        assertThat(p.days()).extracting(HonninKakuninBulkService.Day::date).containsExactly(D1, D2, D3);
        assertThat(p.days()).extracting(HonninKakuninBulkService.Day::count).containsExactly(3, 0, 1);
        assertThat(p.days().get(0).slipNoFrom()).isEqualTo(90802);
        assertThat(p.days().get(0).slipNoTo()).isEqualTo(90804);
        assertThat(p.days().get(1).slipNoFrom()).as("0 件の日は番号を持たない").isNull();
        assertThat(p.total()).isEqualTo(4);
        assertThat(p.files()).as("ファイルは 1 件以上ある日の数").isEqualTo(2);
        assertThat(p.excluded().voided()).isEqualTo(1);
        assertThat(p.excluded().sale()).isEqualTo(1);
        assertThat(p.excluded().unprinted()).isEqualTo(1);
        assertThat(p.excluded().deleted()).isEqualTo(1);
        assertThat(p.excluded().notInLedger()).as("印刷済の買取なのに台帳に行が無い伝票").isEqualTo(1);
    }

    @Test
    @DisplayName("期間が変なら断る（逆順・1 年超）")
    void planRejectsBadRanges() {
        assertThatThrownBy(() -> bulk.plan(D3, D1)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> bulk.plan(D1, D1.plusDays(366))).isInstanceOf(IllegalArgumentException.class);
        assertThat(bulk.plan(D1, D1.plusDays(365)).days()).hasSize(366);
    }

    // ───────── 合併 PDF ─────────

    @Test
    @DisplayName("🔴 合併 PDF: 件数と同じ伝票だけを、取引の時刻順で 1 ファイルに")
    void mergedPdfHasExactlyThePlannedSlipsInTimeOrder() throws Exception {
        DayFile f = build(D1, Format.PDF);

        assertThat(f.count()).isEqualTo(bulk.plan(D1, D1).total()).isEqualTo(3);
        assertThat(f.fileName()).isEqualTo("本人確認書_2026-10-01_3件.pdf");
        assertThat(f.skippedSlipNos()).isEmpty();
        List<String> pages = pageTexts(Files.readAllBytes(f.file()));
        assertThat(pages).hasSize(3);
        assertThat(pages.get(0)).contains("90803");   // 09:00
        assertThat(pages.get(1)).contains("90802");   // 10:00
        assertThat(pages.get(2)).contains("90804");   // 11:00
        assertThat(String.join("\n", pages))
                .doesNotContain("90805").doesNotContain("90806").doesNotContain("90807")
                .doesNotContain("90808").doesNotContain("90809").doesNotContain("90810");
    }

    @Test
    @DisplayName("🔴 合併 PDF の書体は文書に 1 組だけ（枚数ぶん重ねて入れない＝1 枚ずつ別に作って繋いでいた頃は 60 枚で約 27MB が重複）")
    void mergedPdfEmbedsFontsOnce() throws Exception {
        byte[] bytes = Files.readAllBytes(build(D1, Format.PDF).file());
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            int fonts = 0;
            for (int i = 1; i < doc.getNumberOfPdfObjects(); i++) {
                if (doc.getPdfObject(i) instanceof com.itextpdf.kernel.pdf.PdfDictionary d
                        && d.containsKey(com.itextpdf.kernel.pdf.PdfName.FontFile3)) fonts++;
            }
            assertThat(fonts).as("標準と太字の 2 つ").isEqualTo(2);
        }
    }

    @Test
    @DisplayName("🔴 描いている途中で落ちた 1 枚は、描きかけの頁を冊子に残さず飛ばす")
    void halfDrawnPageIsRemoved() throws Exception {
        HonninKakuninPdfService breaksAfterDrawing = new HonninKakuninPdfService(jdbc) {
            @Override
            protected void draw(com.itextpdf.layout.Document doc, Sheet sheet) {
                super.draw(doc, sheet);
                if (sheet.slipNo() == 90802) throw new IllegalStateException("試験: 描いている途中で落ちる");
            }
        };
        DayFile f = track(service(breaksAfterDrawing, new CustomerIdDocumentAuditService(jdbc))
                .buildDay(D1, Format.PDF, batch(), admin()));

        assertThat(f.skippedSlipNos()).containsExactly(90802);
        List<String> pages = pageTexts(Files.readAllBytes(f.file()));
        assertThat(pages).hasSize(2);
        assertThat(pages.get(0)).contains("90803").doesNotContain("90802");
        assertThat(pages.get(1)).contains("90804").doesNotContain("90802");
    }

    // ───────── ZIP ─────────

    @Test
    @DisplayName("🔴 ZIP: 1 伝票 1 PDF・ファイル名に伝票番号・時刻順")
    void zipHasOnePdfPerSlipNamedBySlipNo() throws Exception {
        DayFile f = build(D1, Format.ZIP);

        assertThat(f.fileName()).isEqualTo("本人確認書_2026-10-01_3件.zip");
        List<String> names = new ArrayList<>();
        try (ZipInputStream zip = new ZipInputStream(Files.newInputStream(f.file()))) {
            for (ZipEntry e; (e = zip.getNextEntry()) != null; ) {
                names.add(e.getName());
                byte[] one = zip.readAllBytes();
                assertThat(new String(one, 0, 5, java.nio.charset.StandardCharsets.US_ASCII)).isEqualTo("%PDF-");
                assertThat(pageTexts(one).get(0)).contains(e.getName().replaceAll("\\D", ""));
            }
        }
        assertThat(names).containsExactly("本人確認書_No.90803.pdf", "本人確認書_No.90802.pdf", "本人確認書_No.90804.pdf");
    }

    // ───────── 監査 ─────────

    @Test
    @DisplayName("🔴 1 枚ごとに HONNIN_PRINT（誰・いつ・どの伝票・どのまとめ）。写しを載せた便だけ INTAKE_VIEW")
    void everySlipInTheFileIsAudited() {
        build(D1, Format.PDF);

        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT slip_id, slip_no, operator_id, operator_name, new_data, created_at FROM slip_audit_log "
                        + " WHERE action = 'HONNIN_PRINT' ORDER BY slip_no");
        assertThat(rows).extracting(r -> r.get("slip_no")).containsExactly(90802, 90803, 90804);
        for (Map<String, Object> r : rows) {
            assertThat(r.get("operator_name")).isEqualTo("架空 管理者");
            assertThat(((Number) r.get("operator_id")).longValue()).isEqualTo(1L);
            assertThat(r.get("created_at")).isNotNull();
            assertThat((String) r.get("new_data"))
                    .contains("\"batchId\":\"" + BATCH + "\"").contains("\"from\":\"2026-10-01\"")
                    .contains("\"to\":\"2026-10-03\"").contains("\"day\":\"2026-10-01\"")
                    .contains("\"format\":\"PDF\"").contains("\"files\":2");
        }
        List<Map<String, Object>> views = jdbc.queryForList(
                "SELECT action, detail, actor_name FROM customer_id_document_audit");
        assertThat(views).hasSize(1);
        assertThat(views.get(0).get("action")).isEqualTo("INTAKE_VIEW");
        assertThat((String) views.get(0).get("detail")).contains("まとめて").contains("90802");
    }

    @Test
    @DisplayName("🔴 監査が書けなければファイルも残さない（その日ごと巻き戻す）")
    void noAuditNoFile() throws Exception {
        CustomerIdDocumentAuditService broken = new CustomerIdDocumentAuditService(jdbc) {
            @Override
            public void recordIntake(Long intakeId, String side, String action, CurrentActor actor, String detail) {
                throw new IllegalStateException("監査が書けない（試験）");
            }
        };
        HonninKakuninBulkService svc = service(new HonninKakuninPdfService(jdbc), broken);
        Set<Path> before = tmpFiles();

        assertThatThrownBy(() -> svc.buildDay(D1, Format.PDF, batch(), admin()))
                .isInstanceOf(IllegalStateException.class);

        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE action = 'HONNIN_PRINT'", Integer.class))
                .as("先に書いた 90803 の分も巻き戻る").isZero();
        assertThat(tmpFiles()).as("一時ファイルを置き去りにしない").isEqualTo(before);
    }

    // ───────── 1 枚だけ作れないとき ─────────

    @Test
    @DisplayName("🔴 1 枚だけ紙を作れなくても残りは返し、作れなかった番号を言う（その 1 枚の監査は書かない）")
    void oneBrokenSlipDoesNotBlockTheDay() throws Exception {
        HonninKakuninBulkService svc = service(failingFor(late), new CustomerIdDocumentAuditService(jdbc));

        DayFile f = track(svc.buildDay(D1, Format.PDF, batch(), admin()));

        assertThat(f.count()).isEqualTo(2);
        assertThat(f.skippedSlipNos()).containsExactly(90802);
        assertThat(f.fileName()).isEqualTo("本人確認書_2026-10-01_2件.pdf");
        assertThat(pageTexts(Files.readAllBytes(f.file()))).hasSize(2);
        assertThat(jdbc.queryForList("SELECT slip_no FROM slip_audit_log WHERE action = 'HONNIN_PRINT' ORDER BY slip_no",
                Integer.class)).containsExactly(90803, 90804);
    }

    @Test
    @DisplayName("🔴 本番と同じ @Transactional の代理越しでも、1 枚だけ作れない日は残りを返す（その日の監査を道連れに巻き戻さない）")
    void oneBrokenSlipBehindTheTransactionProxyDoesNotBlockTheDay() throws Exception {
        // 本番の read() は @Transactional(readOnly = true) の代理越しに呼ばれる。紙作りを監査のトランザクションの中で
        // 呼ぶと、例外が代理を抜けた時点で共有トランザクションが rollback-only になり、ここで握っても最後の commit が
        // UnexpectedRollbackException で落ちる ＝ 1 枚壊れた日は何度やっても落とせない（#1745 の査読で指摘）。
        HonninKakuninBulkService svc = service(transactional(new FailingPdf(jdbc, late)), new CustomerIdDocumentAuditService(jdbc));

        DayFile f = track(svc.buildDay(D1, Format.PDF, batch(), admin()));

        assertThat(f.count()).isEqualTo(2);
        assertThat(f.skippedSlipNos()).containsExactly(90802);
        assertThat(pageTexts(Files.readAllBytes(f.file()))).hasSize(2);
        assertThat(jdbc.queryForList("SELECT slip_no FROM slip_audit_log WHERE action = 'HONNIN_PRINT' ORDER BY slip_no",
                Integer.class)).as("作れた 2 枚の監査は残る").containsExactly(90803, 90804);
    }

    @Test
    @DisplayName("1 枚も作れなければ失敗にして、ファイルも監査も残さない")
    void allBrokenIsAFailure() throws Exception {
        HonninKakuninBulkService svc = service(failingFor(late, early, confirmed), new CustomerIdDocumentAuditService(jdbc));
        Set<Path> before = tmpFiles();

        assertThatThrownBy(() -> svc.buildDay(D1, Format.ZIP, batch(), admin()))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("90803");

        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log", Integer.class)).isZero();
        assertThat(tmpFiles()).isEqualTo(before);
    }

    // ───────── 入力 ─────────

    @Test
    @DisplayName("対象の無い日・期間の外の日・変な batchId は断る")
    void rejectsBadInput() {
        assertThatThrownBy(() -> bulk.buildDay(D2, Format.PDF, batch(), admin()))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("対象");
        assertThatThrownBy(() -> bulk.buildDay(D1.minusDays(1), Format.PDF, batch(), admin()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> bulk.buildDay(D1, Format.PDF, new Batch("x\",\"evil\":\"1", D1, D3, 2), admin()))
                .as("batchId は監査の JSON へ入るので形を縛る").isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> bulk.buildDay(D1, Format.PDF, new Batch(BATCH, D1, D3, 0), admin()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> Format.of("docx")).isInstanceOf(IllegalArgumentException.class);
        assertThat(Format.of("zip")).isEqualTo(Format.ZIP);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log", Integer.class)).isZero();
    }

    @Test
    @DisplayName("🔴 同時に走るのは 1 本だけ。2 本目は待たせず断る")
    void onlyOneAtATime() throws Exception {
        CountDownLatch inside = new CountDownLatch(1), release = new CountDownLatch(1);
        HonninKakuninPdfService slow = new HonninKakuninPdfService(jdbc) {
            @Override
            public Sheet read(long slipId, String printedBy) {
                inside.countDown();
                try {
                    release.await(20, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
                throw new IllegalStateException("試験: 作らない");
            }
        };
        HonninKakuninBulkService first = service(slow, new CustomerIdDocumentAuditService(jdbc));
        Thread t = new Thread(() -> {
            try {
                first.buildDay(D1, Format.PDF, batch(), admin());
            } catch (RuntimeException expected) {
                // 1 枚も作れず失敗で終わる
            }
        });
        t.start();
        try {
            assertThat(inside.await(20, TimeUnit.SECONDS)).isTrue();
            assertThatThrownBy(() -> bulk.buildDay(D3, Format.PDF, batch(), admin()))
                    .isInstanceOf(HonninKakuninBulkService.ResourceBusyException.class);
        } finally {
            release.countDown();
            t.join(30_000);
        }
        assertThat(track(bulk.buildDay(D3, Format.PDF, batch(), admin())).count())
                .as("1 本目が終われば次は通る").isEqualTo(1);
    }

    // ───────── 落とした記録 ─────────

    @Test
    @DisplayName("🔴 記録はまとめ 1 回で 1 行: 誰・いつ・期間・形式・件数・済 N/M。やり直しで件数を水増ししない")
    void historyGroupsByBatch() {
        // 1 枚刷り（まとめの印なし）と、JSON でない監査行が混ざっていても壊れない・数えない
        new HonninKakuninPrintService(new HonninKakuninPdfService(jdbc), jdbc, new CustomerIdDocumentAuditService(jdbc))
                .print(early, admin());
        jdbc.update("INSERT INTO slip_audit_log (slip_id, slip_no, action, new_data, operator_name, created_at) "
                + "VALUES (?, 90803, 'UPDATE', '\"bulk\" と書いてあるだけの文', '架空 操作員', ?)", early, LocalDateTime.now());

        build(D1, Format.PDF);
        build(D1, Format.PDF);          // やり直し（同じ batchId）
        build(D3, Format.PDF);
        String second = "99999999-2222-3333-4444-555555555555";
        track(bulk.buildDay(D3, Format.ZIP, new Batch(second, D3, D3, 1), admin()));

        List<HistoryRow> h = bulk.history();

        assertThat(h).extracting(HistoryRow::batchId).as("新しい順").containsExactly(second, BATCH);
        HistoryRow one = h.get(1);
        assertThat(one.operatorName()).isEqualTo("架空 管理者");
        assertThat(one.from()).isEqualTo(D1);
        assertThat(one.to()).isEqualTo(D3);
        assertThat(one.format()).isEqualTo("PDF");
        assertThat(one.slips()).as("伝票の数。やり直しの重複は数えない").isEqualTo(4);
        assertThat(one.filesDone()).isEqualTo(2);
        assertThat(one.files()).isEqualTo(2);
        assertThat(one.lastDay()).isEqualTo(D3);
        assertThat(one.startedAt()).isNotNull();
        assertThat(h.get(0).format()).isEqualTo("ZIP");
        assertThat(h.get(0).slips()).isEqualTo(1);
    }

    @Test
    @DisplayName("途中までの回は「済 1/2」と読める")
    void historyShowsPartialBatches() {
        build(D1, Format.PDF);
        HistoryRow h = bulk.history().get(0);
        assertThat(h.filesDone()).isEqualTo(1);
        assertThat(h.files()).isEqualTo(2);
        assertThat(h.lastDay()).isEqualTo(D1);
    }

    @Test
    @DisplayName("まだ 1 度も落としていなければ空")
    void historyIsEmptyAtFirst() {
        assertThat(bulk.history()).isEmpty();
    }

    /* ───────── 下ごしらえ ───────── */

    private HonninKakuninBulkService service(HonninKakuninPdfService pdf, CustomerIdDocumentAuditService idAudit) {
        return new HonninKakuninBulkService(jdbc, pdf, idAudit, txManager);
    }

    /** 本番と同じ注解つきで、指定の伝票だけ紙を作れない物（{@link #transactional} で代理に包んで使う） */
    static class FailingPdf extends HonninKakuninPdfService {
        private final long[] broken;

        FailingPdf(JdbcTemplate jdbc, long... broken) {
            super(jdbc);
            this.broken = broken;
        }

        @Override
        @Transactional(readOnly = true)
        public Sheet read(long slipId, String printedBy) {
            for (long id : broken) if (id == slipId) throw new IllegalStateException("試験: この 1 枚は作れない");
            return super.read(slipId, printedBy);
        }
    }

    /** Spring が本番で掛けるのと同じ @Transactional の代理（CustomerIdDocumentImageAccessIntegrationTest と同じ作り） */
    @SuppressWarnings("unchecked")
    private static <T> T transactional(T target) {
        ProxyFactory proxy = new ProxyFactory(target);
        proxy.setProxyTargetClass(true);
        TransactionInterceptor advice = new TransactionInterceptor();
        advice.setTransactionManager(txManager);
        advice.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        proxy.addAdvice(advice);
        return (T) proxy.getProxy();
    }

    private HonninKakuninPdfService failingFor(long... slipIds) {
        return new HonninKakuninPdfService(jdbc) {
            @Override
            public Sheet read(long slipId, String printedBy) {
                for (long id : slipIds) if (id == slipId) throw new IllegalStateException("試験: この 1 枚は作れない");
                return super.read(slipId, printedBy);
            }
        };
    }

    private DayFile build(LocalDate day, Format format) {
        return track(bulk.buildDay(day, format, batch(), admin()));
    }

    private DayFile track(DayFile f) {
        made.add(f.file());
        return f;
    }

    private static Batch batch() {
        return new Batch(BATCH, D1, D3, 2);
    }

    private static CurrentActor admin() {
        return new CurrentActor(1L, "admin01", "架空 管理者", "ADMIN", Set.of());
    }

    private static Set<Path> tmpFiles() throws IOException {
        try (Stream<Path> s = Files.list(Path.of(System.getProperty("java.io.tmpdir")))) {
            return s.filter(p -> p.getFileName().toString().startsWith("honnin-bulk-"))
                    .collect(java.util.stream.Collectors.toSet());
        }
    }

    private long slip(int slipNo, LocalDateTime at, String type, String status, boolean test) {
        return jdbc.queryForObject(
                "INSERT INTO slips (slip_no, transaction_date, customer_name, plate_no, operator_name, "
                        + " total_net_weight, total_amount, tax_amount, slip_type, status, payment_method, is_test, created_at) "
                        + "VALUES (?, ?, '架空 太郎', '8888', '架空 操作員', 10, 1000, 91, ?, ?, 'CASH', ?, ?) RETURNING id",
                Long.class, slipNo, at, type, status, test, at);
    }

    private long intake() throws Exception {
        BufferedImage img = new BufferedImage(40, 25, BufferedImage.TYPE_INT_RGB);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(img, "png", out);
        byte[] png = out.toByteArray();
        return jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake (plate_no, side, doc_type, doc_no, mime, byte_size, "
                        + " sha256, image_bytes, source, ocr_status, ocr_json, created_at) "
                        + "VALUES ('8888', 'FRONT', '運転免許証', '123456789012', 'image/png', ?, ?, ?, 'COUNTER', 'DONE', "
                        + " '{\"birthDate\":\"1980-04-01\"}', ?) RETURNING id",
                Long.class, png.length, "sha-" + UUID.randomUUID(), png, LocalDateTime.now());
    }

    private void session(long slipId, long intakeId) {
        LocalDateTime now = LocalDateTime.now();
        UUID deviceId = UUID.randomUUID();
        UUID sessionId = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id, device_name, code_salt, code_hash, code_lookup, "
                        + " issued_at, issued_by) VALUES (?, '架空 iPad', ?, ?, ?, ?, '架空')",
                deviceId, "0".repeat(32), "0".repeat(64),
                deviceId.toString().replace("-", "") + "0".repeat(32), now);
        jdbc.update("INSERT INTO counter_sessions (id, device_id, operator_id, operator_name, slip_id, step, "
                        + " status, submitted_json, submitted_at, signed_at, collected_at, intake_id, "
                        + " created_at, updated_at, expires_at) "
                        + "VALUES (?, ?, 1, '架空 操作員', ?, 'DONE', 'COMPLETED', '{\"declared\":{}}', ?, ?, ?, ?, ?, ?, ?)",
                sessionId, deviceId, slipId, now, now, now, intakeId, now, now, now.plusHours(1));
        jdbc.update("INSERT INTO counter_session_slips (session_id, slip_id, seq, attached_at) VALUES (?, ?, 1, ?) "
                + "ON CONFLICT DO NOTHING", sessionId, slipId, now);
    }

    private static List<String> pageTexts(byte[] bytes) throws Exception {
        try (PdfDocument doc = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            List<String> out = new ArrayList<>();
            for (int i = 1; i <= doc.getNumberOfPages(); i++) {
                out.add(Normalizer.normalize(PdfTextExtractor.getTextFromPage(doc.getPage(i)), Normalizer.Form.NFKC));
            }
            return out;
        }
    }
}
