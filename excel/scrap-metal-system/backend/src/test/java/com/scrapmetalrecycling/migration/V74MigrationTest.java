package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V74: 顧客の身分証（運転免許証）写しの追跡。
 *
 * <p>ここで固定するのは「形の門」— 移行の中身は本番で 1 回しか流れないので、
 * 流す前に読める形で断言しておく。実際に SQL が通るかは
 * {@code FlywayUpgradePathIntegrationTest}（Docker 必須）が実 PostgreSQL で見る。</p>
 */
@DisplayName("V74: 身分証写しの追跡（顧客列 + 画像・作業・監査・ハートビートの4表）")
class V74MigrationTest {

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    private String migration() {
        return load("/db/migration/V74__customer_id_document.sql");
    }

    @Test
    @DisplayName("customers には小さなスカラーだけ足す — 画像バイトは本表に置かない（V50/V68 原則）")
    void customersOnlyGainsSmallScalars() {
        String sql = migration();
        assertThat(sql)
                .contains("ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_copied_at TIMESTAMP")
                .containsPattern("ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_copied_by\\s+VARCHAR\\(100\\)")
                .containsPattern("ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_type\\s+VARCHAR\\(30\\)")
                .containsPattern("ALTER TABLE customers ADD COLUMN IF NOT EXISTS address\\s+VARCHAR\\(200\\)")
                .containsPattern("ALTER TABLE customers ADD COLUMN IF NOT EXISTS birth_date\\s+DATE");
        assertThat(sql)
                .as("画像は独立表に置く。customers に BYTEA を足すと顧客一覧のたびに数 MB が往復する")
                .doesNotContain("ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_image");
    }

    @Test
    @DisplayName("真偽値の列を持たない — copied_at IS NOT NULL が唯一の真偽源")
    void thereIsNoBooleanCopiedColumn() {
        assertThat(migration())
                .as("真偽値列を足すと copied_at と食い違ったときにどちらが正か決められない")
                .doesNotContain("id_document_copied BOOLEAN");
    }

    @Test
    @DisplayName("画像表: 表裏の一意・jpeg/png 限定・3MB 上限・OCR 4状態")
    void documentTableConstraintsAreFailClosed() {
        String sql = migration();
        assertThat(sql)
                .contains("CREATE TABLE customer_id_documents")
                .contains("REFERENCES customers(id) ON DELETE CASCADE")
                .contains("CONSTRAINT uk_customer_id_documents_side UNIQUE (customer_id, side)")
                .contains("CHECK (side IN ('FRONT', 'BACK'))")
                .contains("CHECK (mime IN ('image/jpeg', 'image/png'))")
                .contains("CHECK (byte_size BETWEEN 1 AND 3145728)")
                .contains("CHECK (source IN ('SCANNER', 'UPLOAD'))")
                .contains("CHECK (ocr_status IN ('PENDING', 'DONE', 'FAILED', 'SKIPPED'))");
        assertThat(sql)
                .as("webp は受けない — ImageIO が読めず、保存できるのに OCR だけ静かに落ちる形になる")
                .doesNotContain("'image/webp'");
    }

    @Test
    @DisplayName("scan_job_id に外部キーを張らない — 残す表が消す表を参照すると reset の向き検査で止まる")
    void scanJobIdIsNotAForeignKey() {
        String sql = migration();
        assertThat(sql).containsPattern("scan_job_id\\s+BIGINT,");
        assertThat(sql)
                .as("customer_id_documents は KEEP 側 / customer_id_scan_jobs は消える側")
                .doesNotContain("scan_job_id             BIGINT REFERENCES customer_id_scan_jobs");
        assertThat(sql).doesNotContain("REFERENCES customer_id_scan_jobs");
    }

    @Test
    @DisplayName("作業表: 7状態と、引き取り・活動中の 2 索引")
    void scanJobsHaveStatusMachineAndIndexes() {
        String sql = migration();
        assertThat(sql)
                .contains("CREATE TABLE customer_id_scan_jobs")
                .contains("CHECK (status IN ('REQUESTED', 'CLAIMED', 'SCANNING', 'DONE', 'FAILED', 'CANCELLED', 'EXPIRED'))")
                .contains("REFERENCES customer_id_documents(id) ON DELETE SET NULL")
                .contains("ON customer_id_scan_jobs (created_at) WHERE status = 'REQUESTED'")
                .contains("ON customer_id_scan_jobs (customer_id) WHERE status IN ('REQUESTED', 'CLAIMED', 'SCANNING')");
    }

    @Test
    @DisplayName("監査表: 閲覧を含む7動作と、顧客ごとの時系列索引")
    void auditTableRecordsViewsToo() {
        String sql = migration();
        assertThat(sql)
                .contains("CREATE TABLE customer_id_document_audit")
                .contains("CHECK (action IN ('MARK', 'UNMARK', 'UPLOAD', 'SCAN', 'VIEW', 'DELETE', 'OCR_APPLY'))")
                .contains("ON customer_id_document_audit (customer_id, created_at DESC)");
    }

    @Test
    @DisplayName("エージェントのハートビートは単一行（V14 vba_channel_heartbeat と同じ作法）")
    void heartbeatIsASingleRow() {
        String sql = migration();
        assertThat(sql)
                .contains("CREATE TABLE scanner_agent_heartbeat")
                .contains("CHECK (id = 1)")
                .contains("CHECK (scanner_status IS NULL OR scanner_status IN ('READY', 'BUSY', 'ERROR', 'OFFLINE'))");
    }

    @Test
    @DisplayName("created_at は DB DEFAULT を持たない（RDS の now() は UTC で 9 時間ずれる）")
    void createdAtHasNoUtcDefaultLie() {
        String sql = migration();
        assertThat(sql).contains("created_at              TIMESTAMP NOT NULL,");
        assertThat(sql).doesNotContain("created_at TIMESTAMP NOT NULL DEFAULT");
        assertThat(sql).doesNotContain("DEFAULT CURRENT_TIMESTAMP");
        assertThat(sql).doesNotContain("DEFAULT now()");
    }

    @Test
    @DisplayName("索引は「OCR 待ち」の部分索引だけ — 8,985 行の顧客表には索引を足さない")
    void onlyThePendingOcrPartialIndexIsAdded() {
        String sql = migration();
        assertThat(sql).contains("ON customer_id_documents (id) WHERE ocr_status = 'PENDING'");
        assertThat(sql)
                .as("customers への索引は 1 行直すたびの書き込みが増えるだけで、全表走査より高い")
                .doesNotContain("ON customers (id_document_copied_at)");
    }

    @Test
    @DisplayName("schema.sql も V74 の実行時の形を写している（EntityColumnMappingTest の照合先）")
    void schemaMirrorContainsV74() {
        String schema = load("/schema.sql");
        assertThat(schema)
                .contains("ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_copied_at TIMESTAMP")
                .contains("ALTER TABLE customers ADD COLUMN IF NOT EXISTS birth_date")
                .contains("CREATE TABLE IF NOT EXISTS customer_id_documents")
                .contains("CREATE TABLE IF NOT EXISTS customer_id_scan_jobs")
                .contains("CREATE TABLE IF NOT EXISTS customer_id_document_audit")
                .contains("CREATE TABLE IF NOT EXISTS scanner_agent_heartbeat");
    }

    @Test
    @DisplayName("schema.sql の末尾は V60 の逐字ミラーのまま（追記ではなく V70 の直後へ挿す）")
    void schemaMirrorIsInsertedBeforeTheV60Tail() {
        String schema = load("/schema.sql");
        int inserted = schema.indexOf("CREATE TABLE IF NOT EXISTS customer_id_documents");
        int v60Tail = schema.indexOf("-- V60: THREE-ACCOUNT CASH CLOSING");
        assertThat(inserted).as("V74 のミラーが schema.sql に在ること").isGreaterThan(0);
        assertThat(v60Tail).as("V60 の尾が在ること").isGreaterThan(0);
        assertThat(inserted)
                .as("末尾へ append すると V60CashClosingSqlContractTest が落ちる")
                .isLessThan(v60Tail);
    }
}
