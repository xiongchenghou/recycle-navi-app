package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V76: 複合機の 3 通りの使い分け（紙を出すか × 画像を残すか）。
 *
 * <p>V74 の作業行は {@code print_copy} しか持たず、「紙は出すが画像は残さない」を
 * 表現できなかった。ここで足すのは<b>直交するもう 1 つの事実</b>だけ ——
 * 列挙型の列を足すと「紙を出すか」を 2 か所が持つことになる。</p>
 */
@DisplayName("V76: スキャン作業に store_image（紙だけ出す便を表せるようにする）")
class V76MigrationTest {

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    private String migration() {
        return load("/db/migration/V76__customer_id_scan_job_mode.sql");
    }

    @Test
    @DisplayName("store_image を既定 TRUE で足す（既存の作業行は実際に画像を保存する便だった）")
    void storeImageIsAddedWithATruthfulDefault() {
        assertThat(migration()).containsPattern(
                "ALTER TABLE customer_id_scan_jobs\\s+ADD COLUMN IF NOT EXISTS store_image "
                        + "BOOLEAN NOT NULL DEFAULT TRUE");
    }

    @Test
    @DisplayName("🔴 mode の列挙型を列として持たない — 「紙を出すか」を 2 か所に置かない")
    void theModeIsNotStoredAsASecondSourceOfTruth() {
        String sql = migration();
        assertThat(sql)
                .as("print_copy が既に持っている事実を mode 列にも持たせると、"
                        + "食い違った日にどちらが正か決められない")
                .doesNotContain("ADD COLUMN IF NOT EXISTS mode")
                .doesNotContain("ADD COLUMN mode");
        assertThat(sql).doesNotContain("DROP COLUMN print_copy");
    }

    @Test
    @DisplayName("紙も画像も無い便は DB が拒む（複合機を動かす理由が無い組み合わせ）")
    void theEmptyCombinationIsRefusedByTheDatabase() {
        assertThat(migration())
                .contains("ADD CONSTRAINT ck_customer_id_scan_jobs_outcome "
                        + "CHECK (print_copy OR store_image)");
    }

    @Test
    @DisplayName("監査に PAPER_ONLY を足す — 「紙だけ」と「画像を保管」を数えて区別できる形にする")
    void theAuditGainsAPaperOnlyAction() {
        String sql = migration();
        assertThat(sql)
                .contains("ALTER TABLE customer_id_document_audit\n"
                        + "    DROP CONSTRAINT ck_customer_id_document_audit_action")
                .contains("CHECK (action IN ('MARK', 'UNMARK', 'UPLOAD', 'SCAN', 'VIEW', "
                        + "'DELETE', 'OCR_APPLY', 'PAPER_ONLY'))");
    }

    @Test
    @DisplayName("表も索引も作らない（列 1 本 + 制約 2 本だけ）")
    void itOnlyAddsOneColumnAndConstraints() {
        String sql = migration();
        assertThat(sql).doesNotContain("CREATE TABLE");
        assertThat(sql).doesNotContain("CREATE INDEX");
    }

    @Test
    @DisplayName("schema.sql も現在の形を写している（store_image と PAPER_ONLY）")
    void schemaMirrorFollows() {
        String schema = load("/schema.sql");
        assertThat(schema)
                .as("schema.sql は「現在あるべき姿」の写し。作業表は在るので列を書き足す")
                .contains("store_image               BOOLEAN NOT NULL DEFAULT TRUE")
                .contains("CONSTRAINT ck_customer_id_scan_jobs_outcome CHECK (print_copy OR store_image)")
                // ⚠️ V77 が動作コードを 14 値へ広げたので、「8 値が 1 行に並ぶ」という<b>形</b>では
                //    もう固定できない（この用例は V77 の合流で実際に落ちた）。
                //    ここで守りたいのは「V76 が足した PAPER_ONLY が schema.sql の白名単に居ること」
                //    なので、形ではなく<b>値</b>で固定する —— 落とすと V76 の「紙だけ出す便」が
                //    本番で静かに書けなくなる（監査が書けない＝操作ごと失敗する設計）。
                //    ⚠️ 上の migration 側の用例（V76 のファイルそのもの）は 8 値のままで正しい。
                //    あちらは過去に書いた SQL の逐字なので、V77 が増えても 1 文字も変わらない。
                .contains("'MARK', 'UNMARK', 'UPLOAD', 'SCAN', 'VIEW', "
                        + "'DELETE', 'OCR_APPLY', 'PAPER_ONLY'")
                .containsPattern("(?s)ck_customer_id_document_audit_action[^;]*'PAPER_ONLY'");
    }

    @Test
    @DisplayName("schema.sql の末尾は V60 の逐字ミラーのまま")
    void schemaMirrorStaysBeforeTheV60Tail() {
        String schema = load("/schema.sql");
        int inserted = schema.indexOf("store_image               BOOLEAN NOT NULL DEFAULT TRUE");
        int v60Tail = schema.indexOf("-- V60: THREE-ACCOUNT CASH CLOSING");
        assertThat(inserted).as("V76 のミラーが schema.sql に在ること").isGreaterThan(0);
        assertThat(inserted)
                .as("末尾へ append すると V60CashClosingSqlContractTest が落ちる")
                .isLessThan(v60Tail);
    }
}
