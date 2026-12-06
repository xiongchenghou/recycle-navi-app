package com.scrapmetalrecycling.migration;

import com.baomidou.mybatisplus.annotation.TableField;
import com.scrapmetalrecycling.entity.CashDeposit;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V23マイグレーション（入金の金種内訳 + 経費補充という種別）の構造ガード。
 *
 * <p>現場は帯封のまま金庫へ入れる（紙幣100枚1束・硬貨50枚1本）。束を入れるたびに
 * 1件記録する運用なので、金額だけでは後から突き合わせられない（オーナー要望）。</p>
 *
 * <p>あわせて入金の意味を確定させる: <b>OPENING も ADDITIONAL も仕入用の現金補充</b>で
 * あり（オーナー確認 2026-08-02「追加入金は今日収貨の金」）、税理士の経費一覧の借方に
 * 載せてよいのは経費のために入れた EXPENSE_FUND だけ。</p>
 */
@DisplayName("V23マイグレーション: 入金の金種内訳と経費補充")
class V23MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v23() throws IOException {
        return load("/db/migration/V23__cash_deposit_denominations.sql");
    }

    @Test
    @DisplayName("金種10列を NULL 可で足す（既存4行には内訳が無い）")
    void addsNullableDenominationColumns() throws IOException {
        String sql = v23();
        for (String col : new String[]{"yen_10000", "yen_5000", "yen_2000", "yen_1000",
                "yen_500", "yen_100", "yen_50", "yen_10", "yen_5", "yen_1"}) {
            assertThat(sql)
                    .as("列を足すこと: " + col)
                    .contains("ADD COLUMN IF NOT EXISTS " + col);
        }
        assertThat(sql)
                .as("NOT NULL にすると内訳の無い既存4行が壊れる")
                .doesNotContain("INT NOT NULL");
    }

    @Test
    @DisplayName("破壊的操作を含まない（既存の入金に触れない）")
    void isNonDestructive() throws IOException {
        String sql = v23().toUpperCase();
        assertThat(sql).doesNotContain("DROP");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql).doesNotContain("TRUNCATE");
        assertThat(sql).doesNotContain("UPDATE CASH_DEPOSITS");
    }

    @Test
    @DisplayName("schema.sql ミラー")
    void schemaSqlMirror() throws IOException {
        String schema = load("/schema.sql");
        assertThat(schema).contains("V23");
        assertThat(schema).contains("ALTER TABLE cash_deposits ADD COLUMN IF NOT EXISTS yen_10000");
    }

    @Test
    @DisplayName("V23 の履歴は10金種を保ち、V60 の実体は2000円を除く9金種を明示")
    void denominationFieldsAreExplicitlyMapped() throws NoSuchFieldException {
        for (String f : new String[]{"yen10000", "yen5000", "yen1000", "yen500",
                "yen100", "yen50", "yen10", "yen5", "yen1"}) {
            Field field = CashDeposit.class.getDeclaredField(f);
            TableField tf = field.getAnnotation(TableField.class);
            assertThat(tf)
                    .as("%s は @TableField 無しだと存在しない列を指す（精算確定と同じ壊れ方をする）", f)
                    .isNotNull();
            assertThat(tf.value()).isEqualTo("yen_" + f.substring(3));
        }
        assertThat(CashDeposit.class.getDeclaredFields())
                .extracting(Field::getName)
                .doesNotContain("yen2000");
    }
}
