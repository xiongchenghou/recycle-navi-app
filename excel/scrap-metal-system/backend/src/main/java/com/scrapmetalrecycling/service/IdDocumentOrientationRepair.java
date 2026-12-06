package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.util.IdCardOrientation;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

/**
 * 🔴 <b>一度きりの道具</b>: 保存済みの倒立した証件写しを正立させる（大王 2026-09-27 09:2x）。
 *
 * <p>#371 より前は Google の経路が向きを判じておらず、倒れたまま置かれた写しがある。
 * 向きの判定は #371 と<b>同じ純関数</b>（{@link IdCardOrientation#uprightRotationCw}）、回し方も
 * 取り込み時と同じ {@link IdDocumentOcrService#rotate180}。</p>
 *
 * <p><b>アプリの起動では動かない</b>（Spring の部品ではない）。配布済みの jar から手で起こす:</p>
 * <pre>
 * set -a; . /opt/scrap-metal/.env; set +a
 * java -Dloader.main=com.scrapmetalrecycling.service.IdDocumentOrientationRepair \
 *      -cp /opt/scrap-metal/app.jar org.springframework.boot.loader.launch.PropertiesLauncher inventory
 * … apply &lt;棚卸しの件数&gt;   … verify
 * </pre>
 *
 * <p>🔴 <b>取り込み時に向きを決めた行は見ない</b>（2026-10-26 大王・問答卡「老证件批量转正」）。#371 以降は
 * 取り込みで正立させ {@code ocr_json.uprightRotationCw} に 0／180 を残している。それをもう一度 Vision だけで
 * 判じ直すと、判じ違えたときに正立の写しを逆さにする（しかも 3,000 枚超を読む費用がかかる）。棚卸しに載るのは
 * <b>向きを決めた記録の無い行</b>（#371 前の写しと、取り込み時に判じられなかった行）だけ。</p>
 *
 * <ul>
 *   <li>{@code inventory} —— 読むだけ。件数と行 id だけを出す（氏名・画像は出さない）</li>
 *   <li>{@code apply N} —— <b>その場で数え直し</b>、N と一致したときだけ回す。元の絵は同じ DB の
 *       退避スキーマ {@value #BACKUP_SCHEMA} へ残す（消さない）。書き換えは sha256 で柵をして、
 *       途中で撮り直された行は触らない</li>
 *   <li>{@code verify} —— 回した行を読み直し、全件が正立か・その後に変わっていないかを数える</li>
 * </ul>
 */
public final class IdDocumentOrientationRepair {

    /** 画像 1 枚の向き（時計回りに何度回せば正立か）。判じられなければ null */
    public interface Orientation {
        Integer rotationOf(byte[] image);
    }

    public record Target(String table, long id, String sha256) {}

    public record Inventory(int scanned, List<Target> inverted, int undecided) {}

    public record Verification(int backedUp, int upright, int notUpright, int changedSince) {}

    public static final String BACKUP_SCHEMA = "id_doc_rotation_20260927";
    public static final String BACKUP_TABLE = BACKUP_SCHEMA + ".originals";

    /** 触ってよい表はこの 2 つだけ（名前を外から受け取らない） */
    static final List<String> TABLES = List.of("customer_id_documents", "customer_id_document_intake");

    /**
     * 取り込み時に向きを決めた行（{@code "uprightRotationCw":0} か {@code 180}）。ocr_json は text なので
     * jsonb へ cast せず文字で見る（壊れた JSON の行が 1 つあっても棚卸し全体が落ちないように）
     */
    static final String DECIDED_AT_INTAKE =
            "t.ocr_json ~ '\"uprightRotationCw\"[[:space:]]*:[[:space:]]*(0|180)([^0-9]|$)'";

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final Orientation orientation;

    public IdDocumentOrientationRepair(DataSource ds, Orientation orientation) {
        this.jdbc = new JdbcTemplate(ds);
        this.tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
        this.orientation = orientation;
    }

    /** 読むだけ。既に退避して回した行は数えない（二度回さない） */
    public Inventory inventory() {
        boolean backup = backupExists();
        int scanned = 0, undecided = 0;
        List<Target> inverted = new ArrayList<>();
        for (String table : TABLES) {
            List<Target> rows = jdbc.query("SELECT id, sha256 FROM " + table + " t"
                            + " WHERE (t.ocr_json IS NULL OR NOT (" + DECIDED_AT_INTAKE + "))"
                            + (backup ? " AND NOT EXISTS (SELECT 1 FROM " + BACKUP_TABLE
                                    + " b WHERE b.source_table = '" + table + "' AND b.row_id = t.id)" : "")
                            + " ORDER BY id",
                    (rs, n) -> new Target(table, rs.getLong("id"), rs.getString("sha256").trim()));
            for (Target row : rows) {
                scanned++;
                if("customer_id_document_intake".equals(table) && CounterIntakeSourceProtection.referenced(jdbc,row.id())) continue;
                Integer rotation = orientation.rotationOf(bytesOf(row));
                if (rotation == null) undecided++;
                else if (rotation == 180) inverted.add(row);
            }
        }
        return new Inventory(scanned, List.copyOf(inverted), undecided);
    }

    /**
     * 回す。<b>いま数え直した倒立の件数が {@code expected} と違えば 1 件も回さない</b>
     * （数分前の棚卸しを信じない）。
     *
     * @return 実際に回した件数
     */
    public int apply(int expected) {
        Inventory now = inventory();
        if (now.inverted().size() != expected) {
            throw new IllegalStateException("倒立の件数がいま " + now.inverted().size()
                    + " 件で、渡された " + expected + " 件と違う。棚卸しからやり直す");
        }
        if (expected == 0) return 0;
        ensureBackup();
        int rotated = 0;
        for (Target t : now.inverted()) {
            Integer done = tx.execute(status -> {
                if("customer_id_document_intake".equals(t.table())) CounterIntakeSourceProtection.requireMutable(jdbc,t.id());
                byte[] original = bytesOf(t);
                byte[] upright = IdDocumentOcrService.rotate180(original);
                if (upright == null) return 0;
                String uprightSha = IdDocumentOcrService.sha256Of(upright);
                jdbc.update("INSERT INTO " + BACKUP_TABLE + " (source_table, row_id, sha256, mime, byte_size, "
                                + "image_bytes, rotated_sha256, backed_up_at) "
                                + "SELECT ?, id, sha256, mime, byte_size, image_bytes, ?, ? FROM " + t.table()
                                + " WHERE id = ? AND sha256 = ?",
                        t.table(), uprightSha, LocalDateTime.now(JST), t.id(), t.sha256());
                int written = jdbc.update("UPDATE " + t.table() + " SET image_bytes = ?, sha256 = ?, "
                                + "mime = 'image/jpeg', byte_size = ? WHERE id = ? AND sha256 = ?",
                        upright, uprightSha, upright.length, t.id(), t.sha256());
                if (written != 1) {
                    status.setRollbackOnly();   // 棚卸しの後に撮り直された。触らない
                    return 0;
                }
                return 1;
            });
            rotated += done == null ? 0 : done;
        }
        return rotated;
    }

    /** 回した行を読み直す。正立か・回した後に別の絵へ変わっていないか */
    public Verification verify() {
        if (!backupExists()) return new Verification(0, 0, 0, 0);
        List<Object[]> rows = jdbc.query("SELECT source_table, row_id, rotated_sha256 FROM " + BACKUP_TABLE,
                (rs, n) -> new Object[]{rs.getString(1), rs.getLong(2), rs.getString(3).trim()});
        int upright = 0, notUpright = 0, changed = 0;
        for (Object[] r : rows) {
            String table = (String) r[0];
            if (!TABLES.contains(table)) throw new IllegalStateException("退避表に知らない表名: " + table);
            Target t = new Target(table, (Long) r[1], (String) r[2]);
            List<String> sha = jdbc.queryForList("SELECT sha256 FROM " + table + " WHERE id = ?",
                    String.class, t.id());
            if (sha.isEmpty() || !t.sha256().equals(sha.getFirst().trim())) {
                changed++;
                continue;
            }
            Integer rotation = orientation.rotationOf(bytesOf(t));
            if (rotation != null && rotation == 0) upright++;
            else notUpright++;
        }
        return new Verification(rows.size(), upright, notUpright, changed);
    }

    private byte[] bytesOf(Target t) {
        return jdbc.queryForObject("SELECT image_bytes FROM " + t.table() + " WHERE id = ?", byte[].class, t.id());
    }

    private boolean backupExists() {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT to_regclass(?) IS NOT NULL", Boolean.class,
                BACKUP_TABLE));
    }

    private void ensureBackup() {
        jdbc.execute("CREATE SCHEMA IF NOT EXISTS " + BACKUP_SCHEMA);
        jdbc.execute("CREATE TABLE IF NOT EXISTS " + BACKUP_TABLE + " ("
                + "source_table VARCHAR(40) NOT NULL, row_id BIGINT NOT NULL, sha256 CHAR(64) NOT NULL, "
                + "mime VARCHAR(32) NOT NULL, byte_size INTEGER NOT NULL, image_bytes BYTEA NOT NULL, "
                + "rotated_sha256 CHAR(64) NOT NULL, backed_up_at TIMESTAMP NOT NULL, "
                + "PRIMARY KEY (source_table, row_id))");
    }

    /* ───────── 手で起こす入口（件数と id だけを出す） ───────── */

    public static void main(String[] args) {
        if (args.length == 0) usage();
        DataSource ds = new DriverManagerDataSource(env("DB_URL"),
                env("DB_USERNAME"), env("DB_PASSWORD"));
        GoogleVisionIdDocumentOcrClient google = new GoogleVisionIdDocumentOcrClient(env("GOOGLE_VISION_API_KEY"),
                System.getenv().getOrDefault("GOOGLE_VISION_ENDPOINT",
                        "https://vision.googleapis.com/v1/images:annotate"), 60);
        ObjectMapper json = new ObjectMapper();
        Orientation vision = bytes -> {
            String body = google.annotate(bytes);
            if (body == null) return null;
            try {
                return IdCardOrientation.uprightRotationCw(json.readTree(body).path("responses").path(0));
            } catch (Exception e) {
                return null;
            }
        };
        IdDocumentOrientationRepair repair = new IdDocumentOrientationRepair(ds, vision);
        switch (args[0]) {
            case "inventory" -> {
                Inventory inv = repair.inventory();
                System.out.println("scanned=" + inv.scanned() + " inverted=" + inv.inverted().size()
                        + " undecided=" + inv.undecided());
                for (String table : TABLES) {
                    System.out.println(table + " ids=" + inv.inverted().stream()
                            .filter(t -> t.table().equals(table)).map(Target::id).toList());
                }
            }
            case "apply" -> {
                if (args.length < 2) usage();
                System.out.println("rotated=" + repair.apply(Integer.parseInt(args[1])));
            }
            case "verify" -> {
                Verification v = repair.verify();
                System.out.println("backedUp=" + v.backedUp() + " upright=" + v.upright()
                        + " notUpright=" + v.notUpright() + " changedSince=" + v.changedSince());
            }
            default -> usage();
        }
    }

    private static String env(String name) {
        String v = System.getenv(name);
        if (v == null || v.isBlank()) throw new IllegalStateException("環境変数 " + name + " が無い");
        return v;
    }

    private static void usage() {
        System.err.println("usage: inventory | apply <棚卸しの件数> | verify");
        System.exit(2);
    }
}
