package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 表記ゆれの吸収。<b>データを揃えるだけでは終わらない</b>ことの受け皿。
 *
 * <p>V32 が商品マスタを全角へ揃えた直後、本番でこうなった:</p>
 * <pre>
 * マスタ         雑線（銅率：70%）    ← 全角に揃えた
 * VBA 同期       雑線(銅率:70%)      ← 半角のまま送ってくる
 * ensureProductExists は完全一致で探す → 見つからない
 * → 半角の品名で商品を自動作成（autoCreated=true）
 * </pre>
 * <p>つまり<b>掃除した直後から、伝票 1 枚ごとに重複品目が生える</b>。顧客名も同じ構造だった。</p>
 */
@DisplayName("日本語の名前: 表記ゆれの吸収")
class JapaneseNameNormalizerTest {

    @Test
    @DisplayName("記号を全角へ寄せる")
    void normalizesSymbols() {
        assertThat(JapaneseNameNormalizer.normalize("雑線(銅率:70%)")).isEqualTo("雑線（銅率：70%）");
        assertThat(JapaneseNameNormalizer.normalize("(株)山田商店")).isEqualTo("（株）山田商店");
    }

    /**
     * ここが本体。半角で来ても全角のマスタと同じキーになるから、
     * 完全一致で外れて自動作成が走る、が起きなくなる。
     */
    @Test
    @DisplayName("半角で来た名前と全角のマスタが同じキーになる")
    void halfAndFullWidthShareTheSameKey() {
        assertThat(JapaneseNameNormalizer.matchKey("雑線(銅率:70%)"))
                .isEqualTo(JapaneseNameNormalizer.matchKey("雑線（銅率：70%）"));
        assertThat(JapaneseNameNormalizer.matchKey("(株)山田商店"))
                .isEqualTo(JapaneseNameNormalizer.matchKey("（株）山田商店"));
    }

    /**
     * 数字を触らないのは、全角数字→半角の変換が前端の {@code toHalfWidthNum} の役目だから。
     * ここで両方やると、どちらが直したのか分からなくなる。
     */
    @Test
    @DisplayName("数字は変換しない（半角化は前端の役目）")
    void leavesDigitsAlone() {
        assertThat(JapaneseNameNormalizer.normalize("タイヤ小（16インチ）")).isEqualTo("タイヤ小（16インチ）");
        assertThat(JapaneseNameNormalizer.normalize("タイヤ小（１６インチ）")).isEqualTo("タイヤ小（１６インチ）");
    }

    @Test
    @DisplayName("前後の空白は落とす（「 鉄くず 」と「鉄くず」を別物にしない）")
    void trimsSurroundingSpace() {
        assertThat(JapaneseNameNormalizer.normalize("  鉄くず  ")).isEqualTo("鉄くず");
    }

    @Test
    @DisplayName("null と空はそのまま返す（呼び側の分岐を増やさない）")
    void handlesNullAndEmpty() {
        assertThat(JapaneseNameNormalizer.normalize(null)).isNull();
        assertThat(JapaneseNameNormalizer.normalize("")).isEmpty();
    }

    /**
     * SQL 側は {@code translate(name, '():', '（）：')} で同じ変換をする。
     * 片方だけ文字を足すと「Java では一致するのに SQL では引けない」が起きるので、
     * 変換対象の文字が 3 つであることをここで固定しておく。
     */
    @Test
    @DisplayName("変換する文字は 3 つだけ — SQL の translate と対で保つ")
    void convertsExactlyThreeCharacters() {
        String all = "()::()";
        assertThat(JapaneseNameNormalizer.normalize(all)).isEqualTo("（）：：（）");
        // 他の記号は触らない（勝手に増やすと SQL 側とずれる）
        assertThat(JapaneseNameNormalizer.normalize("A-B_C/D「E」")).isEqualTo("A-B_C/D「E」");
    }

    /**
     * <b>ここが本当の対の保証</b>。上のテストは Java 側だけを見ているので、
     * SQL の文字列を書き換えても落ちない。
     *
     * <p>そこで {@code SQL_NORMALIZED_NAME} から translate の from/to を取り出して
     * <b>PostgreSQL と同じ規則で自分で適用し</b>、{@link JapaneseNameNormalizer#normalize}
     * の結果と突き合わせる。どちらか片方に文字を足すとここで落ちる。</p>
     */
    @Test
    @DisplayName("SQL の translate と Java の normalize が同じ変換をする")
    void sqlTranslateAgreesWithJava() {
        Matcher m = Pattern.compile("^translate\\(name, '(.+)', '(.+)'\\)$")
                .matcher(JapaneseNameNormalizer.SQL_NORMALIZED_NAME);
        assertThat(m.matches())
                .as("SQL 式の形が変わった: " + JapaneseNameNormalizer.SQL_NORMALIZED_NAME)
                .isTrue();
        String from = m.group(1);
        String to = m.group(2);
        assertThat(to).as("translate の from と to は同じ長さであること").hasSameSizeAs(from);

        // PostgreSQL の translate と同じ規則 — from の i 文字目を to の i 文字目へ
        String sample = "（株）山田商店(A):B 雑線(銅率:70%)";
        StringBuilder sql = new StringBuilder();
        for (char c : sample.toCharArray()) {
            int i = from.indexOf(c);
            sql.append(i >= 0 ? to.charAt(i) : c);
        }
        assertThat(sql.toString()).isEqualTo(JapaneseNameNormalizer.normalize(sample));
    }

    /**
     * V35 がマスタから登録番号を外した後も、Excel 側の顧客名は書き換わらない
     * （SyncCustomers は既存行を更新しない）ので、VBA は番号つきの名前を送り続ける。
     * 照合の前にこのかたまりを外さないと、番号を抜かれた 902 社の全てに
     * 幽霊顧客が生える（デプロイ前査読の再生実測: 73 行/週 → 109 行/週）。
     *
     * <p>錨は V35 と同じ「13 桁の連続数字（空白混じり許容）」。
     * 事例は V35 のコメントに載った本番実データの 4 形態。</p>
     */
    @org.junit.jupiter.api.Nested
    @DisplayName("インボイス登録番号の分離（V35 の錨と同じ規則）")
    class InvoiceRegistrationStripping {

        @Test
        @DisplayName("素直な形: （T1021001000498）を外し、番号を取り出す")
        void straightForm() {
            String in = "（株）村井紙業（T1021001000498）";
            assertThat(JapaneseNameNormalizer.stripInvoiceRegistration(in)).isEqualTo("（株）村井紙業");
            assertThat(JapaneseNameNormalizer.extractInvoiceRegistration(in)).isEqualTo("T1021001000498");
        }

        @Test
        @DisplayName("空白混じり: （T8021001039142 ）でも 1 かたまりとして外れる")
        void withInnerSpaces() {
            String in = "(株）RSL （T8021001039142 ）";
            assertThat(JapaneseNameNormalizer.stripInvoiceRegistration(in)).isEqualTo("(株）RSL");
            assertThat(JapaneseNameNormalizer.extractInvoiceRegistration(in)).isEqualTo("T8021001039142");
        }

        @Test
        @DisplayName("T 無し: （7021002056542）→ T を付け直して取り出す")
        void withoutT() {
            String in = "テスト商店（7021002056542）";
            assertThat(JapaneseNameNormalizer.stripInvoiceRegistration(in)).isEqualTo("テスト商店");
            assertThat(JapaneseNameNormalizer.extractInvoiceRegistration(in)).isEqualTo("T7021002056542");
        }

        @Test
        @DisplayName("括弧無し・半角記号: リプロ(T3810039041326) — VBA が実際に送る形")
        void vbaRealForm() {
            String in = "リプロ(T3810039041326)";
            assertThat(JapaneseNameNormalizer.stripInvoiceRegistration(in)).isEqualTo("リプロ");
            assertThat(JapaneseNameNormalizer.extractInvoiceRegistration(in)).isEqualTo("T3810039041326");
        }

        @Test
        @DisplayName("14 桁の打ち間違いは保留（V35 と同じ — どの桁が余分か機械では決められない）")
        void fourteenDigitsHeldBack() {
            String in = "（有）イシダ工業（T10210020346911）";
            assertThat(JapaneseNameNormalizer.stripInvoiceRegistration(in)).isEqualTo(in);
            assertThat(JapaneseNameNormalizer.extractInvoiceRegistration(in)).isNull();
        }

        @Test
        @DisplayName("番号を含まない名前は触らない")
        void nameWithoutNumberUntouched() {
            assertThat(JapaneseNameNormalizer.stripInvoiceRegistration("（株）クラフト")).isEqualTo("（株）クラフト");
            assertThat(JapaneseNameNormalizer.extractInvoiceRegistration("（株）クラフト")).isNull();
        }

        @Test
        @DisplayName("外すと名前が空になるなら触らない（V35 の new_name <> '' と同じ）")
        void refusesToEmptyTheName() {
            assertThat(JapaneseNameNormalizer.stripInvoiceRegistration("T1021001000498"))
                    .isEqualTo("T1021001000498");
        }
    }
}
