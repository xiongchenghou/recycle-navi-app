package com.scrapmetalrecycling.service;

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

import javax.imageio.ImageIO;
import javax.sql.DataSource;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.time.LocalDateTime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 保存済みの倒立した証件写しを一度だけ正立させる道具（大王 2026-09-27 09:2x）。実 DB で確かめる。
 *
 * <p>向きの判定は本物では Google Vision ＋ {@code IdCardOrientation}（#371 と同じ純関数）。
 * ここでは絵の左上に赤い印を置き、印が右下にあれば倒立と判ずる偽物を差し込む ——
 * 回した後の読み直し（verify）まで本当に絵が回ったかで確かめられる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
class IdDocumentOrientationRepairIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("id_rotation_test").withUsername("test").withPassword("test");

    private static DataSource ds;
    private static JdbcTemplate jdbc;

    /** 印の位置で向きを判ずる偽の Vision。判じられなければ null */
    private static final IdDocumentOrientationRepair.Orientation MARKER = bytes -> {
        try {
            BufferedImage img = ImageIO.read(new ByteArrayInputStream(bytes));
            if (isRed(img.getRGB(8, 8))) return 0;
            if (isRed(img.getRGB(img.getWidth() - 9, img.getHeight() - 9))) return 180;
            return null;
        } catch (Exception e) {
            return null;
        }
    };

    private IdDocumentOrientationRepair repair;
    private long customerId;

    @BeforeAll
    static void migrate() {
        ds = new SimpleDriverDataSource(new org.postgresql.Driver(), POSTGRES.getJdbcUrl(),
                POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void setUp() {
        jdbc.execute("DROP SCHEMA IF EXISTS " + IdDocumentOrientationRepair.BACKUP_SCHEMA + " CASCADE");
        jdbc.update("DELETE FROM customer_id_documents");
        jdbc.update("DELETE FROM customer_id_document_intake");
        LocalDateTime now = LocalDateTime.now();
        customerId = jdbc.queryForObject("INSERT INTO customers (name, created_at, updated_at) "
                + "VALUES ('架空 一郎', ?, ?) RETURNING id", Long.class, now, now);
        repair = new IdDocumentOrientationRepair(ds, MARKER);
    }

    @Test
    @DisplayName("棚卸しは読むだけ: 倒立した写しの件数と id を返し、DB は 1 バイトも変えない")
    void 棚卸しは読むだけ() {
        long upright = document("FRONT", card(false), "image/jpeg");
        long inverted = document("BACK", card(true), "image/jpeg");
        long intake = intake(card(true), "image/png");
        String before = fingerprints();

        var inv = repair.inventory();

        assertThat(inv.scanned()).isEqualTo(3);
        assertThat(inv.inverted()).extracting(IdDocumentOrientationRepair.Target::id)
                .containsExactlyInAnyOrder(inverted, intake);
        assertThat(inv.inverted()).extracting(IdDocumentOrientationRepair.Target::id).doesNotContain(upright);
        assertThat(fingerprints()).as("棚卸しで何も書かない").isEqualTo(before);
        assertThat(backupExists()).as("棚卸しで退避表も作らない").isFalse();
    }

    @Test
    @DisplayName("🔴 回す直前に数え直し、渡された件数と違えば 1 件も回さない")
    void 件数が違えば回さない() {
        document("FRONT", card(true), "image/jpeg");
        intake(card(true), "image/jpeg");
        String before = fingerprints();

        assertThatThrownBy(() -> repair.apply(1)).hasMessageContaining("2");

        assertThat(fingerprints()).isEqualTo(before);
        assertThat(backupExists()).isFalse();
    }

    @Test
    @DisplayName("回す: 元の絵を退避してから正立させ、mime・大きさ・指紋も絵に合わせる。正立の写しは触らない")
    void 退避してから正立させる() {
        byte[] uprightBytes = card(false);
        long upright = document("FRONT", uprightBytes, "image/jpeg");
        byte[] invertedBytes = card(true);
        long inverted = document("BACK", invertedBytes, "image/jpeg");
        byte[] intakeBytes = png(true);
        long intake = intake(intakeBytes, "image/png");

        assertThat(repair.apply(2)).isEqualTo(2);

        for (Object[] row : new Object[][]{{"customer_id_documents", inverted, invertedBytes},
                {"customer_id_document_intake", intake, intakeBytes}}) {
            String table = (String) row[0];
            long id = (Long) row[1];
            byte[] now = jdbc.queryForObject("SELECT image_bytes FROM " + table + " WHERE id = ?", byte[].class, id);
            assertThat(MARKER.rotationOf(now)).as(table + " は正立になった").isZero();
            assertThat(jdbc.queryForObject("SELECT mime FROM " + table + " WHERE id = ?", String.class, id))
                    .as("焼き直した JPEG を PNG と名乗らない").isEqualTo("image/jpeg");
            assertThat(jdbc.queryForObject("SELECT byte_size FROM " + table + " WHERE id = ?", Integer.class, id))
                    .isEqualTo(now.length);
            assertThat(jdbc.queryForObject("SELECT sha256 FROM " + table + " WHERE id = ?", String.class, id))
                    .isEqualTo(IdDocumentOcrService.sha256Of(now));
            assertThat(jdbc.queryForObject("SELECT image_bytes FROM " + IdDocumentOrientationRepair.BACKUP_TABLE
                            + " WHERE source_table = ? AND row_id = ?", byte[].class, table, id))
                    .as(table + " の元の絵は退避してある").isEqualTo((byte[]) row[2]);
        }
        assertThat(jdbc.queryForObject("SELECT image_bytes FROM customer_id_documents WHERE id = ?",
                byte[].class, upright)).as("正立の写しは触らない").isEqualTo(uprightBytes);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM " + IdDocumentOrientationRepair.BACKUP_TABLE,
                Integer.class)).isEqualTo(2);
    }

    @Test
    @DisplayName("二度流しても二度回さない（退避済みの行は棚卸しから外れる）。読み直しは全件正立")
    void 二度回さない() {
        document("BACK", card(true), "image/jpeg");
        intake(card(true), "image/jpeg");
        repair.apply(2);

        assertThat(repair.inventory().inverted()).isEmpty();
        assertThat(repair.apply(0)).isZero();

        // 🔴 読み直しで（誤って）また倒立と判じられても、退避済みの行は二度と回さない
        var stubborn = new IdDocumentOrientationRepair(ds, bytes -> 180);
        assertThat(stubborn.inventory().inverted()).as("退避済みの行は棚卸しに出ない").isEmpty();
        assertThat(stubborn.inventory().scanned()).isZero();

        var v = repair.verify();
        assertThat(v.backedUp()).isEqualTo(2);
        assertThat(v.upright()).isEqualTo(2);
        assertThat(v.notUpright()).isZero();
        assertThat(v.changedSince()).isZero();
    }

    @Test
    @DisplayName("🔴 数え直した後に撮り直された行は触らない（新しい絵を古い絵の回転で上書きしない・A の査読 #378）")
    void 撮り直された行は触らない() {
        long retaken = document("BACK", card(true), "image/jpeg");
        intake(card(true), "image/jpeg");
        byte[] fresh = card(false);
        String freshSha = IdDocumentOcrService.sha256Of(fresh);
        // apply の中の数え直しでこの行を判じた直後に、別の人が撮り直す
        var retakeAfterJudging = new IdDocumentOrientationRepair(ds, bytes -> {
            Integer r = MARKER.rotationOf(bytes);
            jdbc.update("UPDATE customer_id_documents SET image_bytes = ?, sha256 = ?, byte_size = ? "
                    + "WHERE id = ? AND sha256 <> ?", fresh, freshSha, fresh.length, retaken, freshSha);
            return r;
        });

        assertThat(retakeAfterJudging.apply(2)).as("撮り直された 1 件は回さない").isEqualTo(1);

        assertThat(jdbc.queryForObject("SELECT image_bytes FROM customer_id_documents WHERE id = ?",
                byte[].class, retaken)).as("撮り直した新しい絵のまま").isEqualTo(fresh);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM " + IdDocumentOrientationRepair.BACKUP_TABLE
                        + " WHERE source_table = 'customer_id_documents' AND row_id = ?", Integer.class, retaken))
                .as("回していない行は退避にも残さない").isZero();
    }

    @Test
    @DisplayName("🔴 取り込み時に向きを決めた行（uprightRotationCw 0／180）は判じ直さない・決めていない行だけ棚卸しに載る（大王 2026-10-26）")
    void 取り込みで向きを決めた行は見ない() {
        // 偽 Vision はどれも倒立と判ずる（取り込み時の判定と食い違ったとき、正立の写しを逆さにしないこと）
        long decided0 = documentOfAnother("FRONT", card(true));
        long decided180 = documentOfAnother("BACK", card(true));
        long undecidedNull = documentOfAnother("FRONT", card(true));
        long noKey = documentOfAnother("BACK", card(true));
        long broken = documentOfAnother("FRONT", card(true));
        long intakeDecided = intake(card(true), "image/jpeg");
        long intakeUndecided = intake(card(true), "image/jpeg");
        ocrJson("customer_id_documents", decided0, "{\"name\":\"x\",\"uprightRotationCw\":0}");
        ocrJson("customer_id_documents", decided180, "{\"uprightRotationCw\": 180, \"notes\":\"\"}");
        ocrJson("customer_id_documents", undecidedNull, "{\"uprightRotationCw\":null}");
        ocrJson("customer_id_documents", noKey, "{\"name\":\"x\"}");
        ocrJson("customer_id_documents", broken, "{not json");
        ocrJson("customer_id_document_intake", intakeDecided, "{\"uprightRotationCw\":180}");
        ocrJson("customer_id_document_intake", intakeUndecided, "{\"uprightRotationCw\":1800}");
        String before = fingerprints();

        var inv = new IdDocumentOrientationRepair(ds, bytes -> 180).inventory();

        assertThat(inv.scanned()).as("決めた行は読みもしない（Vision の費用も掛けない）").isEqualTo(4);
        // 2 つの表の id は重なるので「表:id」で見る
        assertThat(inv.inverted()).extracting(t -> t.table() + ":" + t.id())
                .containsExactlyInAnyOrder("customer_id_documents:" + undecidedNull, "customer_id_documents:" + noKey,
                        "customer_id_documents:" + broken, "customer_id_document_intake:" + intakeUndecided)
                .doesNotContain("customer_id_documents:" + decided0, "customer_id_documents:" + decided180,
                        "customer_id_document_intake:" + intakeDecided);
        assertThat(fingerprints()).isEqualTo(before);
    }

    /* ───────── 下ごしらえ ───────── */

    /** 写しは 1 人 1 面に 1 枚なので、別の人を作って置く */
    private long documentOfAnother(String side, byte[] bytes) {
        LocalDateTime now = LocalDateTime.now();
        long saved = customerId;
        customerId = jdbc.queryForObject("INSERT INTO customers (name, created_at, updated_at) "
                + "VALUES ('架空 二郎', ?, ?) RETURNING id", Long.class, now, now);
        try {
            return document(side, bytes, "image/jpeg");
        } finally {
            customerId = saved;
        }
    }

    private void ocrJson(String table, long id, String json) {
        jdbc.update("UPDATE " + table + " SET ocr_json = ? WHERE id = ?", json, id);
    }

    /* ───────── 下ごしらえ ───────── */

    private long document(String side, byte[] bytes, String mime) {
        return jdbc.queryForObject("INSERT INTO customer_id_documents (customer_id, side, mime, byte_size, sha256, "
                        + "image_bytes, source, ocr_status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'UPLOAD', 'DONE', ?) "
                        + "RETURNING id", Long.class, customerId, side, mime, bytes.length,
                IdDocumentOcrService.sha256Of(bytes), bytes, LocalDateTime.now());
    }

    private long intake(byte[] bytes, String mime) {
        return jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no, side, mime, byte_size, sha256, "
                        + "image_bytes, source, ocr_status, created_at) VALUES ('8888', 'FRONT', ?, ?, ?, ?, 'SCANNER', "
                        + "'DONE', ?) RETURNING id", Long.class, mime, bytes.length,
                IdDocumentOcrService.sha256Of(bytes), bytes, LocalDateTime.now());
    }

    private String fingerprints() {
        return jdbc.queryForList("SELECT 'd' || id || sha256 || mime || byte_size FROM customer_id_documents "
                + "UNION ALL SELECT 'i' || id || sha256 || mime || byte_size FROM customer_id_document_intake "
                + "ORDER BY 1", String.class).toString();
    }

    private boolean backupExists() {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM information_schema.schemata "
                + "WHERE schema_name = ?)", Boolean.class, IdDocumentOrientationRepair.BACKUP_SCHEMA));
    }

    private static byte[] card(boolean inverted) {
        return encode(marked(inverted), "jpeg");
    }

    private static byte[] png(boolean inverted) {
        return encode(marked(inverted), "png");
    }

    private static BufferedImage marked(boolean inverted) {
        BufferedImage img = new BufferedImage(200, 120, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = img.createGraphics();
        g.setColor(Color.WHITE);
        g.fillRect(0, 0, 200, 120);
        g.setColor(Color.RED);
        if (inverted) g.fillRect(200 - 24, 120 - 24, 24, 24);
        else g.fillRect(0, 0, 24, 24);
        g.dispose();
        return img;
    }

    private static byte[] encode(BufferedImage img, String format) {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ImageIO.write(img, format, out);
            return out.toByteArray();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static boolean isRed(int rgb) {
        Color c = new Color(rgb);
        return c.getRed() > 200 && c.getGreen() < 80 && c.getBlue() < 80;
    }
}
