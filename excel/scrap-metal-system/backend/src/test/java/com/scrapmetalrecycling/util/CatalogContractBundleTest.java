package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

/**
 * vendor した契約バンドルの離線検証（{@code contract-distribution.md} §6）。
 *
 * <p>ここは <b>ネットワークも官网の絶対パスも一切使わない</b>。使えるのは
 * 訂正系統リポジトリの中身だけ。CI がこれを最初に走らせる想定。</p>
 *
 * <p>「同級の官网チェックアウトがあれば逐字节比較する」は<b>加強項</b>であって
 * 前提ではない。環境変数 {@code JINWA_WEBSITE_CHECKOUT} が指定され、かつ
 * lock の commit に居るときだけ走る。指定が無ければ skip し、
 * <b>「やった」と偽らない</b>（C3 交接に「未実行」と書くための根拠になる）。</p>
 */
@DisplayName("契約バンドル: vendor した 32 ファイルと CONTRACT_LOCK の離線検証")
class CatalogContractBundleTest {

    /** surefire はモジュールの basedir（= backend/）で走る */
    private static final Path RESOURCES = Path.of("src/main/resources");
    private static final Path VENDOR = RESOURCES.resolve("vendor/jinwa-price-sync");
    private static final Path BUNDLE = VENDOR.resolve("bundle");
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private JsonNode manifest() throws IOException {
        return MAPPER.readTree(Files.readAllBytes(BUNDLE.resolve("bundle-manifest.json")));
    }

    private List<String> manifestPaths() throws IOException {
        List<String> out = new ArrayList<>();
        manifest().path("files").forEach(n -> out.add(n.path("path").asText()));
        return out;
    }

    @Test
    @DisplayName("classpath から読み込むと lock と完全一致する（1 ヶ所でも違えば例外で止まる）")
    void loadsAndVerifies() {
        CatalogContractBundle bundle = CatalogContractBundle.load();

        assertThat(bundle.contractVersion()).isEqualTo("jinwa-price-sync-v2.0.0");
        assertThat(bundle.websiteCommit()).isEqualTo("1229854b92e62c62a6994201b4ee4aa093229e32");
        assertThat(bundle.includedFileCount())
                .as("contract-distribution.md §4 は本冻结版を 32 に固定している")
                .isEqualTo(32);
        assertThat(bundle.manifestSha256())
                .isEqualTo("c38b8bc23b9b1fe2583dbed8e7796c7f7b4a765a98b6cab3a04552c28fadc73c");
        assertThat(bundle.bundleSha256())
                .isEqualTo("8c267f9226a755ecb8b7e65d1758dd603f6e7738f81ba4d4046bf937c7b04d72");
    }

    @Test
    @DisplayName("bundle/ の普通ファイル集合は manifest 自身 + include-list に<b>ちょうど</b>等しい")
    void allowedSetIsExactlyManifestPlusIncludeList() throws IOException {
        Set<String> allowed = new LinkedHashSet<>();
        allowed.add("bundle-manifest.json");
        allowed.addAll(manifestPaths());

        Set<String> onDisk = new LinkedHashSet<>();
        try (Stream<Path> walk = Files.walk(BUNDLE)) {
            walk.filter(Files::isRegularFile)
                    .map(p -> BUNDLE.relativize(p).toString().replace('\\', '/'))
                    .forEach(onDisk::add);
        }

        assertThat(onDisk)
                .as("bundle/ に余計なファイルがある（vendor は「manifest + include-list ちょうど」でなければならない）")
                .containsExactlyInAnyOrderElementsOf(allowed);
    }

    @Test
    @DisplayName("明確な除外項（reviews/** と Claude 操作文書2つ）は vendor されていない")
    void excludedFilesAreNotVendored() throws IOException {
        List<String> forbidden = List.of(
                "reviews/README.md",
                "CLAUDE_ORDER_SYSTEM_TASK.md",
                "CLAUDE_HANDOFF_TEMPLATE.md");
        for (String f : forbidden) {
            assertThat(Files.exists(BUNDLE.resolve(f)))
                    .as(f + " は不可変バンドルに入れてはいけない（後から更新されても re-vendor しない対象）")
                    .isFalse();
        }
        assertThat(manifestPaths())
                .as("manifest 自身は files に載らない（自己参照を避ける）")
                .doesNotContain("bundle-manifest.json");
    }

    @Test
    @DisplayName("manifest の path は相対・順序どおり・重複なし")
    void manifestPathsAreSafeAndSorted() throws IOException {
        List<String> paths = manifestPaths();
        assertThat(paths).doesNotHaveDuplicates();
        paths.forEach(CatalogContractBundle::assertSafeRelativePath);
        CatalogContractBundle.assertSortedByUtf8Bytes(paths);   // 違反すれば例外
    }

    @Test
    @DisplayName("危険な path は弾く（絶対パス・ディレクトリ脱出・バックスラッシュ）")
    void rejectsUnsafePaths() {
        for (String bad : List.of("/etc/passwd", "../secret.json", "a/../../b", "a\\b", "", "a//b")) {
            assertThatThrownBy(() -> CatalogContractBundle.assertSafeRelativePath(bad))
                    .as("弾くべき path: " + bad)
                    .isInstanceOf(IllegalStateException.class);
        }
    }

    @Test
    @DisplayName("署名対象 fixture は末尾に LF を 1 個だけ持つ（raw body の一部）")
    void signedFixturesEndWithSingleLf() throws IOException {
        for (String p : manifestPaths()) {
            if (!p.startsWith("fixtures/")) continue;
            byte[] bytes = Files.readAllBytes(BUNDLE.resolve(p));
            assertThat(bytes[bytes.length - 1]).as(p + " の末尾は LF").isEqualTo((byte) '\n');
            assertThat(bytes[bytes.length - 2]).as(p + " の末尾 LF は 1 個だけ").isNotEqualTo((byte) '\n');
        }
    }

    @Test
    @DisplayName("bundleSha256 の入力形式は path\\0バイト数\\0hash\\n の連結（仕様どおり手で組み直しても一致する）")
    void bundleShaInputFormatIsAsSpecified() throws IOException {
        StringBuilder sb = new StringBuilder();
        for (JsonNode n : manifest().path("files")) {
            String path = n.path("path").asText();
            byte[] bytes = Files.readAllBytes(BUNDLE.resolve(path));
            sb.append(path).append('\0').append(bytes.length).append('\0')
              .append(Sha256.hex(bytes)).append('\n');
        }
        String recomputed = Sha256.hex(sb.toString().getBytes(StandardCharsets.UTF_8));

        JsonNode lock = MAPPER.readTree(Files.readAllBytes(VENDOR.resolve("CONTRACT_LOCK.json")));
        assertThat(recomputed).isEqualTo(lock.path("bundleSha256").asText());
    }

    @Test
    @DisplayName("CONTRACT_LOCK に本機固有の情報（絶対パス・ユーザー名・時刻）が入っていない")
    void lockIsReproducible() throws IOException {
        String raw = Files.readString(VENDOR.resolve("CONTRACT_LOCK.json"), StandardCharsets.UTF_8);
        assertThat(raw)
                .as("同じ commit なら誰がやっても同じ lock になること（clone 時刻・本機ユーザー名・絶対パス禁止）")
                .doesNotContain("/Users/")
                .doesNotContain("/home/")
                .doesNotContain("clonedAt")
                .doesNotContain("generatedAt");
        JsonNode lock = MAPPER.readTree(raw);
        assertThat(lock.path("websiteRepository").asText())
                .as("資格情報つき URL を書かない")
                .doesNotContain("@")
                .doesNotContain("token");
    }

    @Test
    @DisplayName("[加強・任意] 同級の官网チェックアウトがあれば逐字节比較する。無ければ skip し「やった」と偽らない")
    void optionalSiblingCheckoutComparison() throws IOException {
        String checkout = System.getenv("JINWA_WEBSITE_CHECKOUT");
        assumeTrue(checkout != null && !checkout.isBlank(),
                "JINWA_WEBSITE_CHECKOUT 未指定のため加強比較は未実行（ビルドの前提ではない）");

        Path src = Path.of(checkout, "docs/integrations/price-sync");
        assumeTrue(Files.isDirectory(src), "指定されたチェックアウトに契約ディレクトリが無いため未実行");

        for (String p : manifestPaths()) {
            assertThat(Files.readAllBytes(BUNDLE.resolve(p)))
                    .as("vendor と官网チェックアウトの逐字节比較: " + p)
                    .isEqualTo(Files.readAllBytes(src.resolve(p)));
        }
    }
}
