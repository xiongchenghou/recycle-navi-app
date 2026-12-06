package com.scrapmetalrecycling.util;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 官网契約バンドル（vendor 済み）の読み取りと、起動時の完全性検証。
 *
 * <h2>なぜ vendor したものを検証し直すのか</h2>
 * <p>契約は官网リポジトリの固定 commit が正本だが、訂正系統のビルド・テスト・実行は
 * <b>このマシン上の官网チェックアウトの絶対パスに依存してはならない</b>
 * （{@code contract-distribution.md} §3）。そこで manifest 本体と include-list の
 * 32 ファイルを {@code src/main/resources/vendor/jinwa-price-sync/} へ逐字节で持ち込み、
 * jar に同梱する。同梱してしまえば実行時にネットワークも Git も要らない。</p>
 *
 * <p>ただし「持ち込んだ」だけでは、後から誰かが 1 バイト直しても気づけない。
 * そこで <b>実行時に読んだバイトから hash を計算し直し、ビルド時に固めた
 * {@code CONTRACT_LOCK.json} と突き合わせる</b>。食い違ったら例外で止める —
 * 警告して続行はしない（{@code contract-distribution.md} §7:
 * 「runtime bundle hash と lock が違えば fail closed」）。</p>
 *
 * <h2>bundleSha256 の入力</h2>
 * <p>manifest の {@code files} 順に、1 件 1 行で
 * <pre>{@code <path>\0<10進バイト数>\0<小文字sha256>\n}</pre>
 * を連結した UTF-8 バイト列の SHA-256。manifest 自身はこの入力に<b>入らない</b>
 * （{@code manifestSha256} が別に守る）。path と hash は trim も Unicode 正規化もしない。</p>
 */
public final class CatalogContractBundle {

    /** classpath 上の vendor ルート。ここ以外は読まない（官网の絶対パスは参照しない） */
    static final String ROOT = "vendor/jinwa-price-sync/";
    static final String LOCK_PATH = ROOT + "CONTRACT_LOCK.json";
    static final String BUNDLE_DIR = ROOT + "bundle/";
    static final String MANIFEST_NAME = "bundle-manifest.json";

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private final String contractVersion;
    private final String websiteCommit;
    private final String manifestSha256;
    private final String bundleSha256;
    private final int includedFileCount;
    /** path -> 逐字节の中身。順序は manifest の files 順を保つ */
    private final Map<String, byte[]> files;

    private CatalogContractBundle(String contractVersion, String websiteCommit,
                                  String manifestSha256, String bundleSha256,
                                  int includedFileCount, Map<String, byte[]> files) {
        this.contractVersion = contractVersion;
        this.websiteCommit = websiteCommit;
        this.manifestSha256 = manifestSha256;
        this.bundleSha256 = bundleSha256;
        this.includedFileCount = includedFileCount;
        this.files = files;
    }

    /**
     * classpath から読み込み、lock と完全に一致することを確認して返す。
     *
     * @throws IllegalStateException 1 ヶ所でも食い違えば必ずここで落とす（fail closed）
     */
    public static CatalogContractBundle load() {
        JsonNode lock = readJson(LOCK_PATH);
        requireInt(lock, "lockVersion", 1);

        String contractVersion = requireText(lock, "contractVersion");
        String websiteCommit = requireText(lock, "websiteCommit");
        if (!websiteCommit.matches("^[0-9a-f]{40}$")) {
            throw new IllegalStateException("CONTRACT_LOCK.websiteCommit が 40 桁小文字 hex ではない");
        }
        String manifestPath = requireText(lock, "manifestPath");
        if (!MANIFEST_NAME.equals(manifestPath)) {
            throw new IllegalStateException("CONTRACT_LOCK.manifestPath が " + MANIFEST_NAME + " ではない: " + manifestPath);
        }
        String lockManifestSha = requireText(lock, "manifestSha256");
        String lockBundleSha = requireText(lock, "bundleSha256");
        int lockCount = lock.path("includedFileCount").asInt(-1);

        byte[] manifestBytes = readBytes(BUNDLE_DIR + MANIFEST_NAME);
        String actualManifestSha = Sha256.hex(manifestBytes);
        if (!actualManifestSha.equals(lockManifestSha)) {
            throw new IllegalStateException(
                    "vendor した bundle-manifest.json が CONTRACT_LOCK と一致しない（実測 "
                            + actualManifestSha + " / lock " + lockManifestSha + "）");
        }

        JsonNode manifest;
        try {
            manifest = MAPPER.readTree(manifestBytes);
        } catch (IOException e) {
            throw new IllegalStateException("bundle-manifest.json が JSON として読めない", e);
        }
        if (!contractVersion.equals(manifest.path("contractVersion").asText(null))) {
            throw new IllegalStateException("contractVersion が lock と manifest で食い違う");
        }
        if (!"sha256".equals(manifest.path("hashAlgorithm").asText(null))) {
            throw new IllegalStateException("manifest.hashAlgorithm が sha256 ではない");
        }

        JsonNode fileNodes = manifest.path("files");
        if (!fileNodes.isArray() || fileNodes.isEmpty()) {
            throw new IllegalStateException("manifest.files が空");
        }
        if (fileNodes.size() != lockCount) {
            throw new IllegalStateException(
                    "includedFileCount が manifest.files.length と違う（lock " + lockCount
                            + " / manifest " + fileNodes.size() + "）");
        }

        List<String> paths = new ArrayList<>();
        Map<String, byte[]> loaded = new LinkedHashMap<>();
        StringBuilder bundleInput = new StringBuilder();

        for (JsonNode node : fileNodes) {
            String path = requireText(node, "path");
            String expectedSha = requireText(node, "sha256");
            assertSafeRelativePath(path);
            if (loaded.containsKey(path)) {
                throw new IllegalStateException("manifest に同じ path が 2 回出ている: " + path);
            }
            byte[] bytes = readBytes(BUNDLE_DIR + path);
            String actual = Sha256.hex(bytes);
            if (!actual.equals(expectedSha)) {
                throw new IllegalStateException(
                        "vendor したファイルが manifest と一致しない: " + path
                                + "（実測 " + actual + " / manifest " + expectedSha + "）");
            }
            paths.add(path);
            loaded.put(path, bytes);
            bundleInput.append(path).append('\0')
                    .append(bytes.length).append('\0')
                    .append(actual).append('\n');
        }

        assertSortedByUtf8Bytes(paths);

        String actualBundleSha = Sha256.hex(bundleInput.toString().getBytes(StandardCharsets.UTF_8));
        if (!actualBundleSha.equals(lockBundleSha)) {
            throw new IllegalStateException(
                    "bundleSha256 が CONTRACT_LOCK と一致しない（実測 " + actualBundleSha
                            + " / lock " + lockBundleSha + "）");
        }

        return new CatalogContractBundle(contractVersion, websiteCommit, actualManifestSha,
                actualBundleSha, fileNodes.size(), Collections.unmodifiableMap(loaded));
    }

    /** manifest 相対パスで逐字节を返す。金様は必ずここから読む（自前の写しを作らない） */
    public byte[] file(String relativePath) {
        byte[] bytes = files.get(relativePath);
        if (bytes == null) {
            throw new IllegalArgumentException("バンドルに無いファイル: " + relativePath);
        }
        return bytes.clone();
    }

    public String fileAsString(String relativePath) {
        return new String(file(relativePath), StandardCharsets.UTF_8);
    }

    public boolean contains(String relativePath) {
        return files.containsKey(relativePath);
    }

    public List<String> paths() {
        return List.copyOf(files.keySet());
    }

    public String contractVersion() {
        return contractVersion;
    }

    public String websiteCommit() {
        return websiteCommit;
    }

    public String manifestSha256() {
        return manifestSha256;
    }

    public String bundleSha256() {
        return bundleSha256;
    }

    public int includedFileCount() {
        return includedFileCount;
    }

    // ========== helpers ==========

    /**
     * ディレクトリ脱出・絶対パス・バックスラッシュを拒否する。
     * manifest は官网側で作られるので、こちら側でも独立に確かめる。
     */
    static void assertSafeRelativePath(String path) {
        if (path.isBlank()
                || path.startsWith("/")
                || path.contains("\\")
                || path.contains("//")
                || path.equals("..")
                || path.startsWith("../")
                || path.contains("/../")
                || path.endsWith("/..")) {
            throw new IllegalStateException("manifest の path が安全な相対パスではない: " + path);
        }
    }

    /** {@code contract-distribution.md} §4: files は相対パスの UTF-8 バイト辞書順 */
    static void assertSortedByUtf8Bytes(List<String> paths) {
        for (int i = 1; i < paths.size(); i++) {
            byte[] a = paths.get(i - 1).getBytes(StandardCharsets.UTF_8);
            byte[] b = paths.get(i).getBytes(StandardCharsets.UTF_8);
            if (compareUnsigned(a, b) >= 0) {
                throw new IllegalStateException(
                        "manifest.files が UTF-8 バイト辞書順ではない: " + paths.get(i - 1) + " → " + paths.get(i));
            }
        }
    }

    private static int compareUnsigned(byte[] a, byte[] b) {
        int n = Math.min(a.length, b.length);
        for (int i = 0; i < n; i++) {
            int x = a[i] & 0xff;
            int y = b[i] & 0xff;
            if (x != y) return Integer.compare(x, y);
        }
        return Integer.compare(a.length, b.length);
    }

    static byte[] readBytes(String classpathPath) {
        try (InputStream in = CatalogContractBundle.class.getClassLoader().getResourceAsStream(classpathPath)) {
            if (in == null) {
                throw new IllegalStateException("vendor バンドルに存在しない: " + classpathPath);
            }
            return in.readAllBytes();
        } catch (IOException e) {
            throw new UncheckedIOException("vendor バンドルが読めない: " + classpathPath, e);
        }
    }

    private static JsonNode readJson(String classpathPath) {
        try {
            return MAPPER.readTree(readBytes(classpathPath));
        } catch (IOException e) {
            throw new IllegalStateException(classpathPath + " が JSON として読めない", e);
        }
    }

    private static String requireText(JsonNode node, String field) {
        JsonNode v = node.get(field);
        if (v == null || !v.isTextual() || v.asText().isBlank()) {
            throw new IllegalStateException("必須の文字列項目が無い: " + field);
        }
        return v.asText();
    }

    private static void requireInt(JsonNode node, String field, int expected) {
        JsonNode v = node.get(field);
        if (v == null || !v.isInt() || v.asInt() != expected) {
            throw new IllegalStateException(field + " は " + expected + " でなければならない");
        }
    }
}
