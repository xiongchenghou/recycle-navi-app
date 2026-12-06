package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 紙に刷る言葉の出し分け。
 *
 * <p>PDF はバイト列でしか確かめられず最後は目視が要る。だからせめて
 * <b>「どちらの紙に何と書くか」だけは純関数にしてここで固定する</b>。</p>
 */
class SlipPrintLabelsTest {

    @Nested
    @DisplayName("isSale — null は仕入扱い（旧スナップショットに slipType が無い）")
    class IsSale {
        @Test void sale() { assertThat(SlipPrintLabels.isSale("SALE")).isTrue(); }
        @Test void purchase() { assertThat(SlipPrintLabels.isSale("PURCHASE")).isFalse(); }
        @Test void nullIsPurchase() { assertThat(SlipPrintLabels.isSale(null)).isFalse(); }
        @Test void unknownIsPurchase() { assertThat(SlipPrintLabels.isSale("XXX")).isFalse(); }
    }

    @Nested
    @DisplayName("列見出し — ここが固定だったのが今回いちばん重い誤り")
    class Headers {
        @Test
        @DisplayName("⭐ 販売は税抜・仕入は税込。両方向で固定する")
        void unitPrice() {
            assertThat(SlipPrintLabels.unitPriceHeader(true)).isEqualTo("単価(税抜)");
            assertThat(SlipPrintLabels.unitPriceHeader(false)).isEqualTo("単価(税込)");
        }

        @Test
        @DisplayName("金額列も単価に揃える（同じ列名で中身が変わらないように）")
        void amount() {
            assertThat(SlipPrintLabels.amountHeader(true)).isEqualTo("金額(税抜)");
            assertThat(SlipPrintLabels.amountHeader(false)).isEqualTo("金額(税込)");
        }
    }

    @Nested
    @DisplayName("消費税の行 — 「内」の有無と、税率が実値であること")
    class TaxLabel {
        @Test
        @DisplayName("仕入は内税なので「内」が付く")
        void purchaseIsInternal() {
            assertThat(SlipPrintLabels.taxLabel(false, new BigDecimal("10.00")))
                    .isEqualTo("内消費税10%");
        }

        @Test
        @DisplayName("販売は外税なので「内」を外す")
        void saleIsExternal() {
            assertThat(SlipPrintLabels.taxLabel(true, new BigDecimal("10.00")))
                    .isEqualTo("消費税10%");
        }

        @Test
        @DisplayName("⭐ 8% の伝票は「8%」と刷る（10% 埋め込みが税務書類の誤記だった）")
        void eightPercent() {
            assertThat(SlipPrintLabels.taxLabel(true, new BigDecimal("8.00")))
                    .isEqualTo("消費税8%");
            assertThat(SlipPrintLabels.taxLabel(false, new BigDecimal("8")))
                    .isEqualTo("内消費税8%");
        }

        @Test
        @DisplayName("⚠️ 税率が無い旧伝票は 10 に倒す（「消費税null%」を刷らない）")
        void nullRateFallsBackToTen() {
            assertThat(SlipPrintLabels.taxLabel(true, null)).isEqualTo("消費税10%");
            assertThat(SlipPrintLabels.taxLabel(false, null)).isEqualTo("内消費税10%");
        }

        @Test
        @DisplayName("端数のある税率は落とさない")
        void keepsFraction() {
            assertThat(SlipPrintLabels.formatRate(new BigDecimal("8.25"))).isEqualTo("8.25");
            assertThat(SlipPrintLabels.formatRate(new BigDecimal("10.00"))).isEqualTo("10");
            assertThat(SlipPrintLabels.formatRate(new BigDecimal("0"))).isEqualTo("0");
        }
    }

    @Nested
    @DisplayName("合計の見出しと敬称")
    class TotalsAndHonorific {
        @Test
        @DisplayName("販売は3行になるので「税込合計」、仕入は従来の「税込額計」")
        void totals() {
            assertThat(SlipPrintLabels.totalLabel(true)).isEqualTo("税込合計");
            assertThat(SlipPrintLabels.totalLabel(false)).isEqualTo("税込額計");
            assertThat(SlipPrintLabels.subtotalLabel()).isEqualTo("税抜合計");
        }

        @Test
        @DisplayName("⭐ 買主は業者なので販売は「御中」。仕入先は個人が多いので「様」")
        void honorific() {
            assertThat(SlipPrintLabels.honorific(true)).isEqualTo("  御中");
            assertThat(SlipPrintLabels.honorific(false)).isEqualTo("  様");
        }
    }

    /**
     * 宛名に刷る登録番号（T2, 2026-09-03 大王裁定）。
     *
     * <p>適格請求書で相手の登録番号の記載が要るのは、買手が作る仕入側の紙だけ。
     * 販売伝票には絶対に出さない。仕入でも、顧客マスタの番号が保存可能な形（{@code T}+13桁）
     * でなければ載せない — 税務書類に検証前の文字列を刷らないため。</p>
     */
    @Nested
    @DisplayName("printedCustomerName — 仕入だけ登録番号を添える")
    class PrintedCustomerNameTests {

        @Test
        @DisplayName("仕入＋正な番号 → 名前そのまま＋番号")
        void purchaseWithValidRegistration() {
            var printed = SlipPrintLabels.printedCustomerName("山田太郎", "T1234567890123", false);
            assertThat(printed.name()).isEqualTo("山田太郎");
            assertThat(printed.registration()).isEqualTo("T1234567890123");
        }

        @Test
        @DisplayName("⭐ 仕入＋名前に旧番号が残っている → 名前が掃除され、番号は主档の値")
        void purchaseStripsLegacyChunkFromName() {
            // V35 が保留した14桁の打ち間違い等、名前に番号のかたまりが残っている行。
            var printed = SlipPrintLabels.printedCustomerName(
                    "（株）村井紙業（T1021001000498）", "T1021001000498", false);
            assertThat(printed.name()).isEqualTo("（株）村井紙業");
            assertThat(printed.registration()).isEqualTo("T1021001000498");
        }

        @Test
        @DisplayName("⭐ 全角で書かれた旧番号の残骸も掃除する（PdfSlipLayoutGuardTest の LONGEST と同じ形）")
        void purchaseStripsFullWidthLegacyChunkFromName() {
            var printed = SlipPrintLabels.printedCustomerName(
                    "(株)ＣＸＺリューションズ（Ｔ５０１０００１１０２１７８）", "T5010001102178", false);
            assertThat(printed.name()).isEqualTo("(株)ＣＸＺリューションズ");
            assertThat(printed.registration()).isEqualTo("T5010001102178");
        }

        @Test
        @DisplayName("販売＋番号あり → 番号 null（適格請求書で番号が要るのは仕入側だけ）")
        void saleNeverPrintsRegistration() {
            var printed = SlipPrintLabels.printedCustomerName("山田太郎", "T1234567890123", true);
            assertThat(printed.name()).isEqualTo("山田太郎");
            assertThat(printed.registration()).isNull();
        }

        @Test
        @DisplayName("番号が null → 番号 null・名前は掃除しない（触らない）")
        void nullRegistrationLeavesNameUntouched() {
            var printed = SlipPrintLabels.printedCustomerName(
                    "（株）村井紙業（T1021001000498）", null, false);
            assertThat(printed.registration()).isNull();
            assertThat(printed.name()).isEqualTo("（株）村井紙業（T1021001000498）");
        }

        @Test
        @DisplayName("番号が空文字 → 番号 null・名前は掃除しない")
        void blankRegistrationLeavesNameUntouched() {
            var printed = SlipPrintLabels.printedCustomerName(
                    "（株）村井紙業（T1021001000498）", "", false);
            assertThat(printed.registration()).isNull();
            assertThat(printed.name()).isEqualTo("（株）村井紙業（T1021001000498）");
        }

        @Test
        @DisplayName("番号が不正な形（桁不足）→ 番号 null・名前は掃除しない")
        void invalidRegistrationLeavesNameUntouched() {
            var printed = SlipPrintLabels.printedCustomerName(
                    "（株）村井紙業（T1021001000498）", "T123", false);
            assertThat(printed.registration()).isNull();
            assertThat(printed.name()).isEqualTo("（株）村井紙業（T1021001000498）");
        }

        @Test
        @DisplayName("customerName が null なら空文字として扱う（既存 nn 相当）")
        void nullCustomerNameBecomesEmptyString() {
            assertThat(SlipPrintLabels.printedCustomerName(null, "T1234567890123", false).name())
                    .isEqualTo("");
            assertThat(SlipPrintLabels.printedCustomerName(null, null, true).name())
                    .isEqualTo("");
        }
    }
}
