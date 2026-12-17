package com.scrapmetalrecycling.service;

import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfWriter;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.SlipTestScope;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Semaphore;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * 本人確認書をまとめて落とす（大王 2026-11-18 問答卡 2 回・D 稿 N82XUTBLjpxxB569FLz9KW）。
 *
 * <p>伝票を刷ったその場で本人確認書を刷らなかった分を、あとから<b>期間でまとめて</b>落として
 * 印刷所へ持って行くための口。紙面は 1 枚刷りと同じ {@link HonninKakuninPdfService}（版面を 2 つ持たない）。</p>
 *
 * <ul>
 *   <li><b>出すのは「印刷済の買取伝票」だけ</b>。作廃・売却・保存だけ（未印刷）・テスト（裁定 75）は出さず、
 *       何件外したかを {@link Excluded} で画面へ返す（黙って減らさない）。</li>
 *   <li><b>1 日 1 ファイル</b>。1 枚に証件の写しが 1 つ載るので 1 日（約 70 枚）で約 40MB・1 か月で 1GB を超える。
 *       期間を 1 つのファイルにはしない —— 画面が日ごとに順に呼び、失敗はその日だけやり直す。</li>
 *   <li>形式は合併 PDF（取引の時刻順）か ZIP（1 伝票 1 PDF・ファイル名に伝票番号）。</li>
 *   <li><b>落とした記録は伝票の監査から作る</b>（新しい表を作らない）。1 枚ごとに 1 枚刷りと同じ
 *       {@code HONNIN_PRINT}（＋写しを載せた便は {@code INTAKE_VIEW}）を書き、その {@code new_data} に
 *       まとめ落としの識別（{@code bulk.batchId}・期間・形式・予定ファイル数）を添える。
 *       {@link #history} はそれを batchId で束ねて読む。
 *       既存の監査表は「まとめ 1 回＝1 行」を受けられない（{@code slip_audit_log.slip_id} は NOT NULL、
 *       {@code ledger_print_archives} は PDF 本体と帳種の CHECK が要る、証件の監査は証件 1 件ごと）ので、
 *       1 枚ごとの行へ寄せた。</li>
 * </ul>
 *
 * <p>🔴 <b>本番の JVM は -Xmx512m</b>。1 日分（約 40MB）をヒープに積まない —— 1 枚作るごとに一時ファイルへ書き、
 * 応答を流し終えたら消す（{@link DayFile#file}）。同時に走るのは 1 本だけ（{@link #GATE}）: 営業中の開単を
 * 押しのけない。</p>
 */
@Service
public class HonninKakuninBulkService {

    private static final Logger log = LoggerFactory.getLogger(HonninKakuninBulkService.class);

    /** 期間の上限（日）。これを超える期間は断る —— 一覧が 1 年を超えると画面でも扱えない */
    public static final int MAX_SPAN_DAYS = 366;

    /** 履歴に出す件数 */
    public static final int HISTORY_LIMIT = 30;

    /** 一時ファイルの接頭辞。前回の取り残し（応答の途中で落ちた等）を {@link #sweepStale} が掃く */
    static final String TMP_PREFIX = "honnin-bulk-";

    /** 作る前に要る空き。根盘は過去に満杯で止まっている（10-08）ので、足りなければ作らずに言う */
    static final long MIN_FREE_BYTES = 300L * 1024 * 1024;

    /**
     * 出す伝票の条件の<b>唯一の置き場</b>（別名 {@code s} の slips）。件数（{@link #plan}）と中身（{@link #buildDay}）は
     * 必ずこれを通す —— 画面の「74 件」とファイルの 74 枚が別の式になると、存档に穴が開いても気付けない。
     */
    static final String TARGET_S = "s.id IS NOT NULL AND COALESCE(s.slip_type, 'PURCHASE') = 'PURCHASE'"
            + " AND COALESCE(s.status, 'SAVED') NOT IN ('VOID', 'SAVED')";

    /** 台帳の行 ＋ 伝票（消えていれば NULL）。テストの伝票は台帳の写しにも載せない（裁定 75） */
    private static final String FROM_LEDGER = " FROM slip_legal_ledger l LEFT JOIN slips s ON s.id = l.slip_id"
            + " WHERE " + HonninKakuninScope.IN_SCOPE_L + " AND " + SlipTestScope.NOT_TEST_S;

    private static final Pattern BATCH_ID = Pattern.compile("[0-9a-fA-F-]{36}");

    /** 紙にする順（取引の時刻順）。期間でも選択でも同じ */
    private static final String SLIP_ORDER = " ORDER BY l.transacted_at NULLS LAST, l.slip_no, l.id";

    /** 選んで落とすときの 1 ファイルの上限（約 35MB）。超える選択は画面が分ける */
    public static final int MAX_SELECTED = 60;

    /** 1 回の選択で分けるファイル数の上限（{@code HonninKakuninSearchService.ROW_LIMIT} ÷ 60 より大きく取る） */
    static final int MAX_PARTS = 200;

    /** 同時に 1 本だけ。待たせず断る（画面はその行を「失敗」にして、やり直す釦を出す） */
    private static final Semaphore GATE = new Semaphore(1);

    private final JdbcTemplate jdbc;
    private final HonninKakuninPdfService pdf;
    private final CustomerIdDocumentAuditService idAudit;
    private final TransactionTemplate tx;

    public HonninKakuninBulkService(JdbcTemplate jdbc, HonninKakuninPdfService pdf,
                                    CustomerIdDocumentAuditService idAudit, PlatformTransactionManager txManager) {
        this.jdbc = jdbc;
        this.pdf = pdf;
        this.idAudit = idAudit;
        this.tx = new TransactionTemplate(txManager);
    }

    public enum Format {
        PDF, ZIP;

        public static Format of(String raw) {
            try {
                return valueOf(String.valueOf(raw).trim().toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException e) {
                throw new IllegalArgumentException("形式は pdf か zip です");
            }
        }

        String extension() { return this == PDF ? ".pdf" : ".zip"; }
    }

    /** 1 日の行。0 件の日も返す（{@code slipNoFrom/To} は null）—— 画面は日付の計算をしない */
    public record Day(LocalDate date, int count, Integer slipNoFrom, Integer slipNoTo) {}

    /** 出さなかった行の内訳。{@code notInLedger}＝印刷済の買取なのに台帳にまだ行が無い伝票（紙を作れない） */
    public record Excluded(int voided, int sale, int unprinted, int deleted, int notInLedger) {}

    public record Plan(LocalDate from, LocalDate to, int total, int files, List<Day> days, Excluded excluded) {}

    /** まとめ落とし 1 回の識別。期間と予定ファイル数は記録に出すためだけに控える（権限・対象の判定には使わない） */
    public record Batch(String batchId, LocalDate from, LocalDate to, int files) {}

    /**
     * 1 日分のファイル。{@code file} は一時ファイル —— <b>呼んだ側が流し終えたら消す</b>。
     *
     * @param count          実際に入れた枚数（{@code fileName} の「N件」と同じ）
     * @param skippedSlipNos 紙を作れず入れられなかった伝票の番号（空が普通）
     */
    public record DayFile(Path file, String fileName, Format format, int count, List<Integer> skippedSlipNos) {}

    /** 選んで落とす 1 回の識別。{@code part}/{@code parts} は 60 件ずつ分けたときの何番目か・全部で幾つか */
    public record SelectBatch(String batchId, int part, int parts) {}

    /**
     * 落とした記録の 1 行。{@code kind} は {@code PERIOD}（期間でまとめて）か {@code SELECT}（探して選ぶ）。
     * 選んだ回は期間を持たないので {@code from/to/lastDay} が null。
     */
    public record HistoryRow(String batchId, LocalDateTime startedAt, String operatorName,
                             LocalDate from, LocalDate to, String format,
                             int slips, int filesDone, int files, LocalDate lastDay, String kind) {}

    /** 期間の日ごとの件数と、出さない行の内訳 */
    public Plan plan(LocalDate from, LocalDate to) {
        requireRange(from, to);
        Map<LocalDate, Map<String, Object>> byDay = new HashMap<>();
        jdbc.queryForList(
                "SELECT l.transacted_on AS day,"
                        + " count(*) FILTER (WHERE " + TARGET_S + ") AS target,"
                        + " min(l.slip_no) FILTER (WHERE " + TARGET_S + ") AS no_from,"
                        + " max(l.slip_no) FILTER (WHERE " + TARGET_S + ") AS no_to,"
                        + " count(*) FILTER (WHERE s.status = 'VOID') AS voided,"
                        + " count(*) FILTER (WHERE s.id IS NOT NULL AND COALESCE(s.status, 'SAVED') <> 'VOID'"
                        + "   AND COALESCE(s.slip_type, 'PURCHASE') <> 'PURCHASE') AS sale,"
                        + " count(*) FILTER (WHERE s.id IS NOT NULL AND COALESCE(s.status, 'SAVED') = 'SAVED'"
                        + "   AND COALESCE(s.slip_type, 'PURCHASE') = 'PURCHASE') AS unprinted,"
                        + " count(*) FILTER (WHERE s.id IS NULL) AS deleted"
                        + FROM_LEDGER + " AND l.transacted_on BETWEEN ? AND ?"
                        + " GROUP BY l.transacted_on", from, to)
                .forEach(r -> byDay.put(((java.sql.Date) r.get("day")).toLocalDate(), r));

        List<Day> days = new ArrayList<>();
        int total = 0, files = 0, voided = 0, sale = 0, unprinted = 0, deleted = 0;
        for (LocalDate d = from; !d.isAfter(to); d = d.plusDays(1)) {
            Map<String, Object> r = byDay.get(d);
            int count = r == null ? 0 : num(r.get("target"));
            days.add(new Day(d, count,
                    count == 0 ? null : (Integer) num(r.get("no_from")),
                    count == 0 ? null : (Integer) num(r.get("no_to"))));
            total += count;
            if (count > 0) files++;
            if (r != null) {
                voided += num(r.get("voided"));
                sale += num(r.get("sale"));
                unprinted += num(r.get("unprinted"));
                deleted += num(r.get("deleted"));
            }
        }
        Integer notInLedger = jdbc.queryForObject(
                "SELECT count(*) FROM slips s WHERE " + TARGET_S + " AND " + SlipTestScope.NOT_TEST_S
                        + " AND s.transaction_date >= ? AND s.transaction_date < ?"
                        + " AND NOT EXISTS (SELECT 1 FROM slip_legal_ledger l WHERE l.slip_id = s.id)",
                Integer.class, Timestamp.valueOf((from.isBefore(HonninKakuninScope.START) ? HonninKakuninScope.START : from).atStartOfDay()), Timestamp.valueOf(to.plusDays(1).atStartOfDay()));
        return new Plan(from, to, total, files, days,
                new Excluded(voided, sale, unprinted, deleted, notInLedger == null ? 0 : notInLedger));
    }

    /**
     * 1 日分を作る。<b>1 枚ごとに監査を残し、監査が書けなければファイルも返さない</b>（1 枚刷りと同じ向き）。
     *
     * <p>順番は「紙を全部作る → その日の監査を 1 つのトランザクションでまとめて書く → ファイルを返す」。
     * 🔴 <b>紙作りを監査のトランザクションの中で呼ばない</b>：{@link HonninKakuninPdfService#read} は
     * {@code @Transactional} の代理越しなので、中で呼ぶと 1 枚の例外が共有トランザクションを rollback-only にし、
     * ここで握っても最後の commit が {@code UnexpectedRollbackException} で落ちる ＝ 1 枚壊れた日は何度やっても
     * 落とせなくなる（#1745 の査読で指摘）。</p>
     *
     * <p>ある 1 枚だけ紙を作れなかった（版面の例外）ときは、その 1 枚を飛ばして残りを返し、番号を
     * {@link DayFile#skippedSlipNos} で言う —— 1 枚のためにその日ぜんぶを落とせなくしない。DB の例外は飛ばさない
     * （DB の具合が悪いときに黙って飛ばすと、欠けた冊子を渡してしまう。その日ごと失敗にする）。</p>
     *
     * @throws ResourceBusyException    別のまとめ落としが動いている・サーバーの空きが足りない
     * @throws IllegalArgumentException 入力が変・その日に対象が無い
     */
    public DayFile buildDay(LocalDate day, Format format, Batch batch, CurrentActor actor) {
        if (day == null || format == null) throw new IllegalArgumentException("日付と形式を指定してください");
        requireBatch(batch, day);
        return build(format, actor, day.toString(), file -> write(file, day, format, batch, actor));
    }

    /**
     * 選んだ伝票（「探して選ぶ」・大王 2026-11-21）を 1 ファイルにする。60 件を超える選択は画面が分けて呼ぶ
     * （{@code part}/{@code parts}）。<b>出せるかはここで判定し直す</b>（{@link #TARGET_S}）—— 画面が灰色にした行でも、
     * 送られてきたら断る（作廃・売却・未印刷・テスト・伝票削除済を紙にしない）。並びは取引の時刻順。
     *
     * @throws IllegalArgumentException 件数が 0 か {@link #MAX_SELECTED} 超・出せない伝票が混ざっている
     */
    public DayFile buildSelected(List<Long> slipIds, Format format, SelectBatch batch, CurrentActor actor) {
        if (format == null) throw new IllegalArgumentException("形式を指定してください");
        requireSelectBatch(batch);
        List<Long> ids = slipIds == null ? List.of()
                : slipIds.stream().filter(java.util.Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) throw new IllegalArgumentException("伝票を選んでください");
        if (ids.size() > MAX_SELECTED) {
            throw new IllegalArgumentException("1 つのファイルに入れられるのは " + MAX_SELECTED + " 件までです");
        }
        String idArray = "{" + ids.stream().map(String::valueOf).collect(java.util.stream.Collectors.joining(",")) + "}";
        List<Map<String, Object>> slips = jdbc.queryForList(
                "SELECT l.slip_id, l.slip_no" + FROM_LEDGER + " AND " + TARGET_S
                        + " AND l.slip_id = ANY(?::bigint[])" + SLIP_ORDER, idArray);
        if (slips.size() != ids.size()) {
            java.util.Set<Long> ok = new java.util.HashSet<>();
            slips.forEach(r -> ok.add(((Number) r.get("slip_id")).longValue()));
            String bad = jdbc.queryForList("SELECT slip_no FROM slip_legal_ledger WHERE slip_id = ANY(?::bigint[]) ORDER BY slip_no",
                            Integer.class, "{" + ids.stream().filter(id -> !ok.contains(id)).map(String::valueOf)
                                    .collect(java.util.stream.Collectors.joining(",")) + "}")
                    .stream().map(n -> "No." + n).collect(java.util.stream.Collectors.joining("・"));
            throw new IllegalArgumentException("出せない伝票が含まれています（作廃・売却・未印刷・テスト・削除済・台帳に無い・2026年9月26日より前）"
                    + (bad.isEmpty() ? "" : "：" + bad));
        }
        String bulkJson = "\"bulk\":{\"batchId\":\"" + batch.batchId() + "\",\"kind\":\"SELECT\",\"part\":" + batch.part()
                + ",\"format\":\"" + format + "\",\"files\":" + batch.parts() + "}";
        int noMin = slips.stream().mapToInt(r -> num(r.get("slip_no"))).min().orElseThrow();
        int noMax = slips.stream().mapToInt(r -> num(r.get("slip_no"))).max().orElseThrow();
        String stem = "本人確認書_No." + noMin + (noMin == noMax ? "" : "-" + noMax);
        String suffix = batch.parts() > 1 ? "_" + batch.part() + "of" + batch.parts() : "";
        return build(format, actor, "選択 " + batch.part() + "/" + batch.parts(),
                file -> writeSlips(file, slips, format, bulkJson, actor,
                        written -> stem + "_" + written + "件" + suffix + format.extension()));
    }

    /** 作る作業の共通の殻: 同時 1 本・空きの確認・一時ファイル（失敗したら消す） */
    private DayFile build(Format format, CurrentActor actor, String label, Writer writer) {
        if (!GATE.tryAcquire()) {
            throw new ResourceBusyException("いま別のまとめ落としを作っています。少し待って、もう一度押してください");
        }
        Path tmp = null;
        try {
            Path dir = Path.of(System.getProperty("java.io.tmpdir"));
            sweepStale(dir);
            if (dir.toFile().getUsableSpace() < MIN_FREE_BYTES) {
                throw new ResourceBusyException("サーバーの空きが足りないため作れません。管理者に知らせてください");
            }
            Path file = tmp = Files.createTempFile(dir, TMP_PREFIX, format.extension());
            file.toFile().deleteOnExit();
            Instant started = Instant.now();
            DayFile built = writer.write(file);
            log.info("本人確認書まとめ落とし: {} {} {} 枚（飛ばし {}）{} ms・{} bytes・{}",
                    label, format, built.count(), built.skippedSlipNos().size(),
                    Duration.between(started, Instant.now()).toMillis(), Files.size(file), actor.name());
            tmp = null;
            return built;
        } catch (IOException e) {
            throw new UncheckedIOException("本人確認書のファイルを作れませんでした", e);
        } finally {
            GATE.release();
            if (tmp != null) deleteQuietly(tmp);
        }
    }

    @FunctionalInterface
    private interface Writer {
        DayFile write(Path file) throws IOException;
    }

    /** ファイルへ入れ終えた 1 枚（あとで監査に書く分） */
    private record Audited(long slipId, int slipNo, Long intakeId) {}

    private DayFile write(Path file, LocalDate day, Format format, Batch batch, CurrentActor actor) {
        List<Map<String, Object>> slips = jdbc.queryForList(
                "SELECT l.slip_id, l.slip_no" + FROM_LEDGER + " AND " + TARGET_S
                        + " AND l.transacted_on = ?" + SLIP_ORDER, day);
        if (slips.isEmpty()) throw new IllegalArgumentException("この日は対象の伝票がありません");

        String bulkJson = "\"bulk\":{\"batchId\":\"" + batch.batchId() + "\",\"from\":\"" + batch.from()
                + "\",\"to\":\"" + batch.to() + "\",\"day\":\"" + day + "\",\"format\":\"" + format
                + "\",\"files\":" + batch.files() + "}";
        return writeSlips(file, slips, format, bulkJson, actor,
                written -> "本人確認書_" + day + "_" + written + "件" + format.extension());
    }

    /**
     * 伝票を 1 枚ずつ紙にしてファイルへ流し、閉じてから監査を 1 つのトランザクションで書く（{@link #buildDay} の説明のとおり）。
     *
     * @param bulkJson 監査の {@code new_data} に添えるまとめの印（{@code "bulk":{...}}）
     */
    private DayFile writeSlips(Path file, List<Map<String, Object>> slips, Format format, String bulkJson,
                               CurrentActor actor, java.util.function.IntFunction<String> fileName) {
        List<Integer> skipped = new ArrayList<>();
        List<Audited> done = new ArrayList<>();
        try (Sink sink = format == Format.PDF ? new MergedPdf(file, pdf) : new Zip(file, pdf)) {
            for (Map<String, Object> s : slips) {
                long slipId = ((Number) s.get("slip_id")).longValue();
                int slipNo = num(s.get("slip_no"));
                HonninKakuninPdfService.Sheet sheet;
                try {
                    sheet = pdf.read(slipId, actor.name());
                    sink.draw(sheet);
                } catch (DataAccessException e) {
                    throw e;
                } catch (RuntimeException e) {
                    log.warn("本人確認書まとめ落とし: 伝票 No.{} の紙を作れず飛ばした", slipNo, e);
                    skipped.add(slipNo);
                    continue;
                }
                sink.write(slipNo);   // 書けない（空きが無い等）のは 1 枚の問題ではないので飛ばさず、ファイルごと失敗にする
                // 監査に要るのは番号と写しの有無だけ。紙の中身は持ち回らない（繁忙日 90 枚ぶんを抱えない）
                done.add(new Audited(slipId, sheet.slipNo(), sheet.intakeId()));
            }
            if (done.isEmpty()) {
                throw new IllegalStateException("本人確認書を 1 件も作れませんでした（伝票 No." + skipped.get(0) + " ほか）");
            }
        } catch (IOException e) {
            throw new UncheckedIOException("本人確認書のファイルを書けませんでした", e);
        }
        // ファイルを閉じ終えてから、その日の監査を 1 つのトランザクションで書く。ここで落ちれば 1 行も残らず、
        // 呼び出し元（buildDay）が一時ファイルを消す ＝ 監査の無いファイルは渡らない
        tx.executeWithoutResult(status -> {
            for (Audited printed : done) {
                jdbc.update("INSERT INTO slip_audit_log (slip_id, slip_no, action, new_data, operator_id, operator_name, created_at) "
                                + "VALUES (?, ?, 'HONNIN_PRINT', ?, ?, ?, ?)",
                        printed.slipId(), printed.slipNo(),
                        "{\"intakeId\":" + (printed.intakeId() == null ? "null" : printed.intakeId()) + "," + bulkJson + "}",
                        actor.operatorId(), actor.name(),
                        Timestamp.valueOf(LocalDateTime.now(JstBusinessDate.ZONE)));
                if (printed.intakeId() != null) {
                    idAudit.recordIntake(printed.intakeId(), "FRONT", "INTAKE_VIEW", actor,
                            "本人確認書をまとめて落とした（伝票 No." + printed.slipNo() + "）");
                }
            }
        });
        int written = done.size();
        return new DayFile(file, fileName.apply(written), format, written, skipped);
    }

    /** これまでに落とした記録（新しい順）。{@code HONNIN_PRINT} のうち、まとめ落としの印が付いた行を batchId で束ねる */
    public List<HistoryRow> history() {
        return jdbc.query(
                "SELECT bulk->>'batchId' AS batch_id, min(created_at) AS started_at, min(operator_name) AS operator_name,"
                        + " min(bulk->>'from') AS period_from, max(bulk->>'to') AS period_to, min(bulk->>'format') AS format,"
                        + " max((bulk->>'files')::int) AS files, count(DISTINCT slip_id) AS slips,"
                        + " count(DISTINCT COALESCE(bulk->>'day', bulk->>'part')) AS files_done, max(bulk->>'day') AS last_day,"
                        + " COALESCE(min(bulk->>'kind'), 'PERIOD') AS kind"
                        + "  FROM (SELECT created_at, operator_name, slip_id, (new_data::jsonb)->'bulk' AS bulk"
                        + "          FROM slip_audit_log WHERE action = 'HONNIN_PRINT' AND new_data LIKE '%\"bulk\"%') b"
                        + " GROUP BY bulk->>'batchId' ORDER BY min(created_at) DESC LIMIT " + HISTORY_LIMIT,
                (rs, i) -> new HistoryRow(rs.getString("batch_id"), rs.getTimestamp("started_at").toLocalDateTime(),
                        rs.getString("operator_name"),
                        parseDate(rs.getString("period_from")), parseDate(rs.getString("period_to")),
                        rs.getString("format"), rs.getInt("slips"), rs.getInt("files_done"), rs.getInt("files"),
                        parseDate(rs.getString("last_day")), rs.getString("kind")));
    }

    // ---- 入力の検査 ----

    private static void requireRange(LocalDate from, LocalDate to) {
        if (from == null || to == null) throw new IllegalArgumentException("期間（開始日と終了日）を指定してください");
        if (to.isBefore(from)) throw new IllegalArgumentException("終了日が開始日より前です");
        if (ChronoUnit.DAYS.between(from, to) >= MAX_SPAN_DAYS) {
            throw new IllegalArgumentException("期間は 1 年までにしてください");
        }
    }

    /** batchId は監査の JSON へそのまま入るので、形を決め打ちで検査する（引用符・波括弧を通さない） */
    private static void requireBatch(Batch b, LocalDate day) {
        if (b == null || b.batchId() == null || !BATCH_ID.matcher(b.batchId()).matches()) {
            throw new IllegalArgumentException("まとめ落としの識別（batchId）が正しくありません");
        }
        requireRange(b.from(), b.to());
        if (day.isBefore(b.from()) || day.isAfter(b.to())) throw new IllegalArgumentException("日付が期間の外です");
        if (b.files() < 1 || b.files() > MAX_SPAN_DAYS) throw new IllegalArgumentException("ファイル数が正しくありません");
    }

    private static void requireSelectBatch(SelectBatch b) {
        if (b == null || b.batchId() == null || !BATCH_ID.matcher(b.batchId()).matches()) {
            throw new IllegalArgumentException("まとめ落としの識別（batchId）が正しくありません");
        }
        if (b.parts() < 1 || b.parts() > MAX_PARTS || b.part() < 1 || b.part() > b.parts()) {
            throw new IllegalArgumentException("ファイルの番号が正しくありません");
        }
    }

    private static LocalDate parseDate(String raw) { return raw == null ? null : LocalDate.parse(raw); }

    private static int num(Object o) { return o == null ? 0 : ((Number) o).intValue(); }

    // ---- 一時ファイル ----

    /** 1 時間より古い取り残しを消す。消せなくても作業は止めない */
    static void sweepStale(Path dir) {
        Instant limit = Instant.now().minus(1, ChronoUnit.HOURS);
        try (Stream<Path> s = Files.list(dir)) {
            s.filter(p -> p.getFileName().toString().startsWith(TMP_PREFIX))
                    .filter(p -> {
                        try {
                            return Files.getLastModifiedTime(p).toInstant().isBefore(limit);
                        } catch (IOException e) {
                            return false;
                        }
                    })
                    .forEach(HonninKakuninBulkService::deleteQuietly);
        } catch (IOException e) {
            log.warn("本人確認書まとめ落とし: 一時ファイルの掃除に失敗", e);
        }
    }

    public static void deleteQuietly(Path p) {
        try {
            Files.deleteIfExists(p);
        } catch (IOException e) {
            log.warn("本人確認書まとめ落とし: 一時ファイルを消せなかった {}", p, e);
        }
    }

    /** 別のまとめ落としが動いている・空きが足りない（409）。画面はその行を失敗にして理由を出す */
    public static class ResourceBusyException extends IllegalStateException {
        public ResourceBusyException(String message) { super(message); }
    }

    // ---- 書き先（合併 PDF / ZIP）。どちらも 1 枚ずつファイルへ流し、ヒープに積まない ----

    private interface Sink extends AutoCloseable {
        /** 1 枚描く。失敗しても、それまでに描いた分は壊さない */
        void draw(HonninKakuninPdfService.Sheet sheet);

        /** いま描いた 1 枚をファイルへ流す */
        void write(int slipNo) throws IOException;

        @Override
        void close() throws IOException;
    }

    /**
     * 合併 PDF。1 枚ずつ別の PDF にして繋ぐと書体（1 枚 約 460KB）が枚数ぶん入り、60 枚で約 27MB が重複になる。
     * 1 つの文書へ続けて描き、書体は文書に 1 組だけ入れる。
     */
    private static final class MergedPdf implements Sink {
        private final PdfDocument dst;
        private final HonninKakuninPdfService pdf;
        private final HonninKakuninPdfService.Fonts fonts = HonninKakuninPdfService.Fonts.load();
        private int written;

        MergedPdf(Path file, HonninKakuninPdfService pdf) throws IOException {
            this.dst = new PdfDocument(new PdfWriter(Files.newOutputStream(file)));
            this.pdf = pdf;
        }

        @Override
        public void draw(HonninKakuninPdfService.Sheet sheet) {
            pdf.drawInto(dst, sheet, fonts);
        }

        @Override
        public void write(int slipNo) {
            // 描き終えた頁は写真ごとファイルへ流す（ヒープに積まない）
            while (written < dst.getNumberOfPages()) dst.getPage(++written).flush(true);
        }

        @Override
        public void close() {
            if (dst.isClosed()) return;
            // 0 頁のままでは閉じられない。1 枚も入らずに例外で抜ける途中でも、書き口は必ず閉じる
            if (dst.getNumberOfPages() == 0) dst.addNewPage();
            dst.close();
        }
    }

    private static final class Zip implements Sink {
        private final ZipOutputStream zip;
        private final java.util.Set<String> names = new java.util.HashSet<>();

        private final HonninKakuninPdfService pdf;
        private byte[] onePdf;

        Zip(Path file, HonninKakuninPdfService pdf) throws IOException {
            this.pdf = pdf;
            OutputStream out = Files.newOutputStream(file);
            this.zip = new ZipOutputStream(out, StandardCharsets.UTF_8);
            // 中身は JPEG を抱えた PDF で、ほとんど縮まない。速さを取る
            this.zip.setLevel(java.util.zip.Deflater.BEST_SPEED);
        }

        @Override
        public void draw(HonninKakuninPdfService.Sheet sheet) {
            onePdf = pdf.render(sheet).pdf();
        }

        @Override
        public void write(int slipNo) throws IOException {
            // 伝票番号は 2 つの号段が並存する。万一同じ番号が同じ日に在っても、ZIP を壊さず両方入れる
            String name = "本人確認書_No." + slipNo;
            for (int n = 2; !names.add(name); n++) name = "本人確認書_No." + slipNo + "_" + n;
            zip.putNextEntry(new ZipEntry(name + ".pdf"));
            zip.write(onePdf);
            zip.closeEntry();
        }

        @Override
        public void close() throws IOException { zip.close(); }
    }
}
