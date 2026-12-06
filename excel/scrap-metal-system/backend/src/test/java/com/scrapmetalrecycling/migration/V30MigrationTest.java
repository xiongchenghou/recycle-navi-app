package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V30マイグレーション（商品の相場紐付けと回収率を実勢へ）の構造ガード。
 *
 * <p>建値提案は {@code 参考価格 × 回収率 − 加工費} で出しているが、回収率が
 * 金属ごとの一律値で入っていたため（アルミ全品目 85%、銅 90/95%、亜鉛 80%）、
 * 同じ金属の品目がすべて同じ提案額になり、<b>34 品目中 33 件が橙</b>になっていた。
 * 97% を染める印は印として働かない。</p>
 *
 * <p>この移行は業務データ（products）を書き換えるので、
 * <b>何を根拠に決めたかが移行ファイル自身から読めること</b>を条件にする。
 * 数値だけが並んでいると、次に相場の構造が変わったとき誰も再計算できない。</p>
 */
@DisplayName("V30マイグレーション: 商品の相場紐付けと回収率")
class V30MigrationTest {

    private String v30() throws IOException {
        String path = "/db/migration/V30__product_market_link_and_recovery_rate.sql";
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    @Test
    @DisplayName("タイヤ類は相場との紐付けを外す（本数売りなので ¥/kg 相場に意味が無い）")
    void unlinksTiresFromMarket() throws IOException {
        String sql = v30();
        assertThat(sql).contains("market_metal_type = NULL");
        assertThat(sql).contains("タイヤ小（18インチ以上)");
        assertThat(sql).contains("タイヤ大(16インチ以上)");
    }

    /**
     * 真鍮は銅＋亜鉛、砲金は銅＋錫の合金で、価値の大半は銅から来る。
     * 亜鉛建値を基準にすると実勢との比が 154〜271% になり物理的にあり得ない。
     */
    @Test
    @DisplayName("真鍮・砲金は亜鉛ではなく銅へ紐付ける")
    void relinksBrassAndBronzeToCopper() throws IOException {
        String sql = v30().replaceAll("\\s+", " ");
        assertThat(sql).contains("SET market_metal_type = 'COPPER' WHERE market_metal_type = 'ZINC'");
    }

    /**
     * ステンレスの 80% → 6.8% は極端に見えるが、SUS304 のニッケル含有率が
     * 約 8% なので妥当。紐付け自体は正しく、係数だけが桁違いだった —
     * この判断の根拠がファイルに残っていないと、次の人が「打ち間違いでは」と戻してしまう。
     */
    @Test
    @DisplayName("極端に見える値には理由が併記されている（ステンレス 6.8%）")
    void extremeValuesCarryTheirReason() throws IOException {
        String sql = v30();
        assertThat(sql).contains("recovery_rate = 6.8");
        assertThat(sql).contains("SUS304");
    }

    @Test
    @DisplayName("各行に件数と実勢額が残っている（後から再計算できる）")
    void keepsEvidencePerRow() throws IOException {
        String sql = v30();
        // 最多・最少の 2 例で代表させる
        assertThat(sql).contains("1025件");   // F線(VA線)
        assertThat(sql).contains("2件");      // アルミ雑品 — 件数が少ないことも隠さない
        assertThat(sql).contains("2026-05-01");
        assertThat(sql).contains("中央値");
    }

    /**
     * recovery_rate は名前こそ「回収率」だが、この移行が入れるのは
     * 含有率 × 歩留り × 利幅 を合成した総合掛け率。
     * 「家電線 26.3%」を銅の含有率と読まれると、次の改修で必ず壊れる。
     */
    @Test
    @DisplayName("列の意味が変質したことを明記している")
    void documentsSemanticShiftOfRecoveryRate() throws IOException {
        String sql = v30();
        assertThat(sql).contains("総合掛け率");
        assertThat(sql).contains("含有率が 26.3% という意味ではない");
    }

    @Test
    @DisplayName("成交が無い品目の回収率は推測しない")
    void doesNotGuessWithoutEvidence() throws IOException {
        String sql = v30();
        assertThat(sql).contains("回収率は推測しない");
        assertThat(sql).contains("メッキ砲金");
    }
}
