package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("V73: 伝票そのものの写真（独立表・原図+サムネの2バイト列）")
class V73MigrationTest {

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    @Test
    @DisplayName("独立表であること — slips 本表に写真列を足していない（V50 原則）")
    void photosLiveInTheirOwnTable() {
        String sql = load("/db/migration/V73__slip_photos.sql");
        assertThat(sql).contains("CREATE TABLE slip_photos")
                .contains("REFERENCES slips(id) ON DELETE CASCADE")
                .contains("UNIQUE (slip_id, position)");
        // slips に画像列があると SlipAuditService.insertAction の
        // writeValueAsString(slip) が監査行ごとに base64 を運ぶ
        assertThat(sql).doesNotContain("ALTER TABLE slips");
    }

    @Test
    @DisplayName("形の門: position 1..4 / mime 3種×2 / 原図1MB / サムネ24KB")
    void constraintsAreFailClosed() {
        String sql = load("/db/migration/V73__slip_photos.sql");
        assertThat(sql)
                .contains("CHECK (position BETWEEN 1 AND 4)")
                .contains("CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp'))")
                .contains("CHECK (thumb_mime IN ('image/jpeg', 'image/png', 'image/webp'))")
                .contains("CHECK (byte_size BETWEEN 1 AND 1048576)")
                // 一覧は 1 ページ最大 100 行。ここが緩いと一覧の転送量が MB 級になる
                .contains("CHECK (thumb_byte_size BETWEEN 1 AND 24576)");
    }

    @Test
    @DisplayName("枚数の上限は COUNT ではなく UNIQUE で守る — 同時アップロードで 5 枚目が生えない")
    void limitIsADatabaseFactNotAnApplicationCheck() {
        String sql = load("/db/migration/V73__slip_photos.sql");
        assertThat(sql).contains("CONSTRAINT uk_slip_photos_position UNIQUE (slip_id, position)");
    }

    @Test
    @DisplayName("同じ写真の再送で配額を無駄にしない（弱電波のダブルタップ対策）")
    void duplicateUploadIsIdempotentByDigest() {
        String sql = load("/db/migration/V73__slip_photos.sql");
        assertThat(sql).contains("CONSTRAINT uk_slip_photos_digest UNIQUE (slip_id, sha256)");
    }

    @Test
    @DisplayName("created_at は DB DEFAULT を持たない（UTC の now() で 9 時間の嘘をつかない）")
    void createdAtHasNoUtcDefaultLie() {
        String sql = load("/db/migration/V73__slip_photos.sql");
        assertThat(sql).contains("created_at TIMESTAMP NOT NULL,");
        assertThat(sql).doesNotContain("created_at TIMESTAMP NOT NULL DEFAULT");
    }

    @Test
    @DisplayName("schema.sql も V73 の実行時形を写す（EntityColumnMappingTest の照合源）")
    void schemaMirrorContainsV73() {
        String schema = load("/schema.sql");
        assertThat(schema)
                .contains("CREATE TABLE IF NOT EXISTS slip_photos")
                .contains("idx_slip_photos_slip");
    }

    @Test
    @DisplayName("Slip 実体に画像フィールドが生えていない — 監査行が base64 を背負わない前提")
    void slipEntityStaysFreeOfImageFields() {
        // SlipAuditService.insertAction は new_data に writeValueAsString(slip) を書く。
        // slips に画像列（＝Slip に画像フィールド）が生えた瞬間、
        // 監査行 1 本ごとに写真が丸ごと複製される。V73 を独立表にした理由のひとつ。
        String offenders = java.util.Arrays.stream(
                        com.scrapmetalrecycling.entity.Slip.class.getDeclaredFields())
                .map(java.lang.reflect.Field::getName)
                .filter(name -> {
                    String lower = name.toLowerCase(java.util.Locale.ROOT);
                    return lower.contains("photo") || lower.contains("image")
                            || lower.contains("thumb") || lower.contains("bytes");
                })
                .collect(java.util.stream.Collectors.joining(", "));
        assertThat(offenders)
                .as("写真は slip_photos に置く。Slip 本体に持たせると監査ログが爆発する")
                .isEmpty();
    }

    @Test
    @DisplayName("監査の action 値が VARCHAR(40) に収まる（V43 で 23 文字が静かに消えた前科がある）")
    void auditActionValuesFitTheColumn() {
        // SlipAuditService.logAction は例外を握り潰すので、長すぎると
        // その監査行だけが無音で消える（V43__widen_slip_audit_action.sql の事故）
        assertThat("PHOTO_ADD".length()).isLessThanOrEqualTo(40);
        assertThat("PHOTO_DELETE".length()).isLessThanOrEqualTo(40);
    }
}
