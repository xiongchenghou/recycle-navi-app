package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * metals-api の単位換算 — ここを誤ると画面の建値がまるごと誤る。
 *
 * <p>金の値は 2026-08-03 の実応答（較正時に採取）。API 仕様が変わって
 * このテストが落ちたら、換算を直す前に MetalsApiConverter の Javadoc の
 * 較正記録を読み直すこと。</p>
 */
@DisplayName("MetalsApiConverter 単位換算")
class MetalsApiConverterTest {

    // 2026-08-03 実応答（base=USD）
    private static final BigDecimal XCU_RATE = new BigDecimal("2.4418161007249");
    private static final BigDecimal ALU_RATE = new BigDecimal("10.063919365189");
    private static final BigDecimal JPY_PER_USD = new BigDecimal("156.5");

    @Nested
    @DisplayName("USD/トロイオンス（1/rates）")
    class UsdPerOunce {

        @Test
        @DisplayName("銅: rates 2.4418 → $0.4095/ozt（応答内の USDXCU と一致）")
        void copper() {
            assertThat(MetalsApiConverter.usdPerTroyOunce(XCU_RATE))
                    .isEqualByComparingTo(new BigDecimal("0.4095312500"));
        }

        @Test
        @DisplayName("0 以下は API 異常として弾く（0 除算で意味不明な例外にしない）")
        void rejectsNonPositive() {
            assertThatThrownBy(() -> MetalsApiConverter.usdPerTroyOunce(BigDecimal.ZERO))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> MetalsApiConverter.usdPerTroyOunce(null))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Nested
    @DisplayName("¥/kg")
    class JpyPerKg {

        @Test
        @DisplayName("銅: ¥2,060/kg 前後（JX建値 ¥2,280 と同じ桁 — 差は国内プレミアム）")
        void copper() {
            BigDecimal v = MetalsApiConverter.jpyPerKg(XCU_RATE, JPY_PER_USD);
            assertThat(v).isEqualByComparingTo(new BigDecimal("2060.59"));
        }

        @Test
        @DisplayName("アルミ: ¥500/kg 前後（地金相場と同じ桁）")
        void aluminum() {
            BigDecimal v = MetalsApiConverter.jpyPerKg(ALU_RATE, JPY_PER_USD);
            assertThat(v).isEqualByComparingTo(new BigDecimal("499.96"));
        }

        @Test
        @DisplayName("為替 0 以下は弾く")
        void rejectsBadFx() {
            assertThatThrownBy(() -> MetalsApiConverter.jpyPerKg(XCU_RATE, BigDecimal.ZERO))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Nested
    @DisplayName("妥当性の見張り — 単位取り違えは数百倍ずれるので範囲で捕まる")
    class Plausibility {

        @Test
        @DisplayName("正しい換算値は通る")
        void acceptsSane() {
            assertThat(MetalsApiConverter.plausibleJpyPerKg("COPPER", new BigDecimal("2060.59"))).isTrue();
            assertThat(MetalsApiConverter.plausibleJpyPerKg("ALUMINUM", new BigDecimal("499.96"))).isTrue();
        }

        @Test
        @DisplayName("JPY base を鵜呑みにした事故値は落ちる")
        void rejectsJpyBaseMistakes() {
            // 銅を JPY base の ALU 方式（1/64.08 → ¥0.50/kg）で読んだ場合
            assertThat(MetalsApiConverter.plausibleJpyPerKg("COPPER", new BigDecimal("0.50"))).isFalse();
            // アルミを JPY base の XCU 方式（0.0643 をそのまま → ¥2.07/kg）で読んだ場合
            assertThat(MetalsApiConverter.plausibleJpyPerKg("ALUMINUM", new BigDecimal("2.07"))).isFalse();
            // ozt→kg 換算を忘れた場合（銅 ¥64/kg）
            assertThat(MetalsApiConverter.plausibleJpyPerKg("COPPER", new BigDecimal("64.08"))).isFalse();
            // トン建てと取り違えた場合（銅 ¥2,060,000/kg）
            assertThat(MetalsApiConverter.plausibleJpyPerKg("COPPER", new BigDecimal("2060720"))).isFalse();
        }

        @Test
        @DisplayName("0 以下・null は常に不合格")
        void rejectsNonPositive() {
            assertThat(MetalsApiConverter.plausibleJpyPerKg("COPPER", null)).isFalse();
            assertThat(MetalsApiConverter.plausibleJpyPerKg("COPPER", BigDecimal.ZERO)).isFalse();
        }
    }
}
