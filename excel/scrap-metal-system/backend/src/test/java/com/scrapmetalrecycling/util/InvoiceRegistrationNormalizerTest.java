package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * インボイス登録番号（適格請求書発行事業者登録番号、{@code T}+13桁）の
 * 正規化・検証の唯一の出どころ。
 *
 * <p>国税庁 API へ渡す前の整形（全角/空白/括弧の揺れ吸収）と、DB へ保存してよい形かの
 * 検証を1箇所に集める。顧客詳細画面の登録番号インライン編集（{@code CustomerDetailModal.tsx}）は
 * 前端側で正規化せず入力値をそのまま PUT するため、400 のメッセージ文言が
 * 利用者に見える形そのものになる。</p>
 */
@DisplayName("インボイス登録番号の正規化・検証")
class InvoiceRegistrationNormalizerTest {

    @Nested
    @DisplayName("normalize — 表記ゆれの吸収")
    class NormalizeTests {

        @Test
        @DisplayName("全角Ｔ＋全角数字＋全角括弧 → 半角T+13桁")
        void fullWidthTAndDigits() {
            assertThat(InvoiceRegistrationNormalizer.normalize("（Ｔ１２３４５６７８９０１２３）"))
                    .isEqualTo("T1234567890123");
        }

        @Test
        @DisplayName("小文字t・内部空白・半角括弧・鉤括弧はどれも同じ結果になる")
        void variousWrappersNormalizeToSameValue() {
            String expected = "T1234567890123";
            assertThat(InvoiceRegistrationNormalizer.normalize(" t 1234 5678 90123 ")).isEqualTo(expected);
            assertThat(InvoiceRegistrationNormalizer.normalize("(T1234567890123)")).isEqualTo(expected);
            assertThat(InvoiceRegistrationNormalizer.normalize("「T1234567890123」")).isEqualTo(expected);
        }

        @Test
        @DisplayName("裸の13桁は先頭にTを補う")
        void bareThirteenDigitsGetsTPrefix() {
            assertThat(InvoiceRegistrationNormalizer.normalize("1234567890123")).isEqualTo("T1234567890123");
        }

        @Test
        @DisplayName("null はそのまま null（呼び側の分岐を増やさない）")
        void nullStaysNull() {
            assertThat(InvoiceRegistrationNormalizer.normalize(null)).isNull();
        }
    }

    @Nested
    @DisplayName("isValid — ^T\\d{13}$ の判定")
    class IsValidTests {

        @Test
        @DisplayName("正しい形式: T+13桁は true")
        void validFormatIsTrue() {
            assertThat(InvoiceRegistrationNormalizer.isValid("T1234567890123")).isTrue();
        }

        @Test
        @DisplayName("14桁は false（打ち間違いを機械が勝手に丸めない）")
        void fourteenDigitsIsFalse() {
            assertThat(InvoiceRegistrationNormalizer.isValid("T12345678901234")).isFalse();
        }

        @Test
        @DisplayName("12桁は false")
        void twelveDigitsIsFalse() {
            assertThat(InvoiceRegistrationNormalizer.isValid("T123456789012")).isFalse();
        }

        @Test
        @DisplayName("Tが無いままは false")
        void withoutTPrefixIsFalse() {
            assertThat(InvoiceRegistrationNormalizer.isValid("1234567890123")).isFalse();
        }

        @Test
        @DisplayName("数字ですらない文字列は false")
        void nonNumericIsFalse() {
            assertThat(InvoiceRegistrationNormalizer.isValid("ABC")).isFalse();
        }
    }

    @Nested
    @DisplayName("normalizeForStorage — null=不触/空=クリア/不正=400 の三態")
    class NormalizeForStorageTests {

        @Test
        @DisplayName("null → null（指定なし・既存値に触らない）")
        void nullMeansUntouched() {
            assertThat(InvoiceRegistrationNormalizer.normalizeForStorage(null)).isNull();
        }

        @Test
        @DisplayName("空白のみ → 空文字（クリア。既存の慣習を変えない）")
        void blankMeansClear() {
            assertThat(InvoiceRegistrationNormalizer.normalizeForStorage("  ")).isEqualTo("");
        }

        @Test
        @DisplayName("不正な値は IllegalArgumentException（メッセージに T と 13桁 を含む）")
        void invalidValueThrows() {
            assertThatThrownBy(() -> InvoiceRegistrationNormalizer.normalizeForStorage("T123"))
                    .isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("T")
                    .hasMessageContaining("13桁")
                    .hasMessageContaining("T123");
        }

        @Test
        @DisplayName("正しい値はT+13桁に正規化されて返る")
        void validValueNormalizes() {
            assertThat(InvoiceRegistrationNormalizer.normalizeForStorage("（Ｔ１２３４５６７８９０１２３）"))
                    .isEqualTo("T1234567890123");
        }
    }

    /**
     * V35 の錨（{@link JapaneseNameNormalizer#stripInvoiceRegistration}）は半角13桁ちょうどしか
     * 見ないため、14桁の打ち間違いや全角数字の号は素通りしてマスタに残り続ける。
     * このクラスの {@code stripLegacyChunk} はその取りこぼしを拾うための<b>別の道具</b>
     * （VBA照合の3手目でのみ使う。V35 の正本である
     * {@code JapaneseNameNormalizer.INVOICE_REG_CHUNK} 自体は1文字も変えない）。
     */
    @Nested
    @DisplayName("stripLegacyChunk — V35 が取りこぼした旧番号のかたまりを外す")
    class StripLegacyChunkTests {

        @Test
        @DisplayName("14桁の打ち間違いの実例を外す（V35 は保留するが、こちらは外す）")
        void fourteenDigitTypoIsStripped() {
            assertThat(InvoiceRegistrationNormalizer.stripLegacyChunk("（有）イシダ工業（T10210020346911）"))
                    .isEqualTo("（有）イシダ工業");
        }

        @Test
        @DisplayName("全角数字の実例を外す（V35 の正規表現は半角数字しか見ない）")
        void fullWidthDigitsExampleIsStripped() {
            assertThat(InvoiceRegistrationNormalizer.stripLegacyChunk(
                    "(株)ＣＸＺリューションズ（Ｔ５０１０００１１０２１７８）"))
                    .isEqualTo("(株)ＣＸＺリューションズ");
        }

        @Test
        @DisplayName("括弧なし・VBAが実際に送る形も外す")
        void withoutBracketsIsStripped() {
            assertThat(InvoiceRegistrationNormalizer.stripLegacyChunk("リプロ(T3810039041326)"))
                    .isEqualTo("リプロ");
        }

        @Test
        @DisplayName("電話番号風の11桁は触らない（13桁未満は登録番号のかたまりと見なさない）")
        void elevenDigitPhoneNumberLikeStringUntouched() {
            String in = "サンプル商店(09012345678)"; // 携帯番号風の連続11桁
            assertThat(InvoiceRegistrationNormalizer.stripLegacyChunk(in)).isEqualTo(in);
        }

        @Test
        @DisplayName("外すと名前が空になるなら原文のまま（名前を消さない）")
        void refusesToEmptyTheName() {
            String in = "（T1021001000498）";
            assertThat(InvoiceRegistrationNormalizer.stripLegacyChunk(in)).isEqualTo(in);
        }

        @Test
        @DisplayName("番号を含まない名前は触らない")
        void nameWithoutNumberUntouched() {
            assertThat(InvoiceRegistrationNormalizer.stripLegacyChunk("（株）クラフト")).isEqualTo("（株）クラフト");
        }

        @Test
        @DisplayName("null はそのまま null")
        void nullStaysNull() {
            assertThat(InvoiceRegistrationNormalizer.stripLegacyChunk(null)).isNull();
        }

        @Test
        @DisplayName("13桁ちょうどの実例では JapaneseNameNormalizer.stripInvoiceRegistration と結果が一致する")
        void agreesWithJapaneseNameNormalizerForExactThirteenDigits() {
            String name = "リプロ(T3810039041326)";
            String viaLegacy = InvoiceRegistrationNormalizer.stripLegacyChunk(name);
            String viaAnchor = JapaneseNameNormalizer.stripInvoiceRegistration(name);
            assertThat(viaLegacy).isEqualTo(viaAnchor).isEqualTo("リプロ");
        }
    }

    /**
     * ECMAScript の {@code \s} との突き合わせ。前端は {@code \s} をそのまま使っており、
     * あちらは Unicode 空白を拾う。Java の {@code \s} は ASCII だけなので、
     * 揃えていないと<b>前端で通った値が後端で 400 になる</b>（貼り付けで NBSP が入る等）。
     *
     * <p>2026-09-03 の終審で見つかった穴。前端の {@code JAVA_PARITY_CASES} 表にも
     * 同じ入力を足してある（片側だけ直すと、また割れる）。</p>
     */
    @org.junit.jupiter.api.Nested
    @org.junit.jupiter.api.DisplayName("前端の \\s との一致 — Unicode 空白")
    class JsWhitespaceParity {

        @org.junit.jupiter.params.ParameterizedTest(name = "U+{0} を挟んでも正規化できる")
        @org.junit.jupiter.params.provider.ValueSource(strings = {
                "\u00a0", "\u1680", "\u2000", "\u2003", "\u200a",
                "\u2028", "\u2029", "\u202f", "\u205f", "\ufeff"})
        void unicodeSpacesAreStripped(String space) {
            String raw = "T1234567890" + space + "123";
            assertThat(InvoiceRegistrationNormalizer.normalize(raw)).isEqualTo("T1234567890123");
            assertThat(InvoiceRegistrationNormalizer.isValid(
                    InvoiceRegistrationNormalizer.normalize(raw))).isTrue();
        }

        @org.junit.jupiter.api.Test
        @org.junit.jupiter.api.DisplayName("長音「ー」と MINUS SIGN は今までどおり除去しない")
        void deliberatelyNotStripped() {
            assertThat(InvoiceRegistrationNormalizer.normalize("T123456789ー0123"))
                    .as("長音は残す（カナの名前に出る文字）").contains("ー");
            assertThat(InvoiceRegistrationNormalizer.normalize("T123456789\u22120123"))
                    .as("MINUS SIGN は残す").contains("\u2212");
        }
    }

    @org.junit.jupiter.api.Nested
    @DisplayName("個人事業主の番号と検査用数字（裁定 158〔仮番〕）")
    class SoleProprietorAndCheckDigit {
        @Test
        @DisplayName("検査用数字: 合う番号・合わない番号（2 桁の入れ替え）")
        void checkDigit() {
            assertThat(InvoiceRegistrationNormalizer.hasValidCheckDigit("T2810754663577")).isTrue();
            assertThat(InvoiceRegistrationNormalizer.hasValidCheckDigit("T2801754663577")).isFalse();
            assertThat(InvoiceRegistrationNormalizer.hasValidCheckDigit("T9234567890123")).isTrue();
            assertThat(InvoiceRegistrationNormalizer.hasValidCheckDigit("T1234567890123")).isFalse();
            assertThat(InvoiceRegistrationNormalizer.hasValidCheckDigit("T123")).isFalse();
        }

        @Test
        @DisplayName("国税庁に無い番号: 個人事業主（明示の区分）だけ刷る・法人／区分なしは刷らない")
        void soleProprietorPrintsEvenWhenNotFound() {
            String nf = InvoiceRegistrationNormalizer.STATUS_VERIFIED_NOT_FOUND;
            assertThat(InvoiceRegistrationNormalizer.printableOrNull("T9234567890123", nf, "SOLE_PROPRIETOR")).isEqualTo("T9234567890123");
            assertThat(InvoiceRegistrationNormalizer.printableOrNull("T9234567890123", nf, "CORPORATE")).isNull();
            assertThat(InvoiceRegistrationNormalizer.printableOrNull("T9234567890123", nf, null)).isNull();
            assertThat(InvoiceRegistrationNormalizer.printableOrNull("T9234567890123", nf)).isNull();
            assertThat(InvoiceRegistrationNormalizer.notFoundApplies(nf, "SOLE_PROPRIETOR")).isFalse();
            assertThat(InvoiceRegistrationNormalizer.notFoundApplies(nf, "INDIVIDUAL")).isTrue();
        }

        @Test
        @DisplayName("伝票ごとに刷らない理由があれば番号は刷らない（個人名義・番号違い）・無ければ今までどおり（V192〔仮番〕）")
        void suppressedPerSlip() {
            String nf = InvoiceRegistrationNormalizer.STATUS_VERIFIED_NOT_FOUND;
            assertThat(InvoiceRegistrationNormalizer.printableForSlip("T2810754663577", nf, "SOLE_PROPRIETOR", null)).isEqualTo("T2810754663577");
            assertThat(InvoiceRegistrationNormalizer.printableForSlip("T2810754663577", nf, "SOLE_PROPRIETOR", " ")).isEqualTo("T2810754663577");
            assertThat(InvoiceRegistrationNormalizer.printableForSlip("T2810754663577", nf, "SOLE_PROPRIETOR", "PERSONAL")).isNull();
            assertThat(InvoiceRegistrationNormalizer.printableForSlip("T2810754663577", null, "SOLE_PROPRIETOR", "CUSTOMER_DENIED")).isNull();
        }
    }
}
