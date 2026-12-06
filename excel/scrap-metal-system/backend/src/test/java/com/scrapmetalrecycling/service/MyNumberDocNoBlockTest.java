package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.IdDocumentOcrClient.OcrFields;
import com.scrapmetalrecycling.util.JapaneseIdTextParser;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 番号法の門（2026-09-18 大王裁定「三層とも塞ぐ」）。
 *
 * <p>実機で確かめた事実から来ている —— 本システムは表裏 2 枚を控える設計（V74）で、
 * 個人番号カードの裏面には 12 桁がそのまま載っている。そして {@code docNo} は主档
 * {@code customers.id_document_no} へ行き、画面に全号で出る（V75）。</p>
 *
 * <p>⚠️ <b>この検体に本物の個人番号は書かない。</b> 形だけ同じ 12 桁を使う。</p>
 */
class MyNumberDocNoBlockTest {

    /** 本物ではない。12 桁という形だけを借りた並び。 */
    private static final String TWELVE_DIGITS = "123456789012";

    @Nested
    @DisplayName("第1層: 契約の形")
    class ContractShape {

        @Test
        @DisplayName("個人番号カードだと docNo は捨てられる —— 作ろうとしても作れない")
        void myNumberCardCannotCarryDocNo() {
            OcrFields f = new OcrFields("試験 太郎", "東京都…", "1975-01-01", TWELVE_DIGITS,
                    "2028-11-21", "マイナンバーカード", true, null, null, null, null);
            assertThat(f.docNo()).isNull();
        }

        @Test
        @DisplayName("他の項目は落とさない —— 塞ぐのは番号だけ")
        void otherFieldsSurvive() {
            OcrFields f = new OcrFields("試験 太郎", "東京都…", "1975-01-01", TWELVE_DIGITS,
                    "2028-11-21", "マイナンバーカード", true, null, null, null, null);
            assertThat(f.name()).isEqualTo("試験 太郎");
            assertThat(f.address()).isEqualTo("東京都…");
            assertThat(f.birthDate()).isEqualTo("1975-01-01");
            assertThat(f.expiresOn()).isEqualTo("2028-11-21");
            assertThat(f.isReadable()).isTrue();
        }

        @Test
        @DisplayName("陽性対照: 免許証の番号は今までどおり通る（門が効きすぎていない）")
        void licenceNumberStillPasses() {
            OcrFields f = new OcrFields("試験 太郎", "東京都…", "1975-01-01", TWELVE_DIGITS,
                    "2026-02-01", "運転免許証", true, null, null, null, null);
            assertThat(f.docNo()).isEqualTo(TWELVE_DIGITS);
        }

        @Test
        @DisplayName("互換の短い方の構築子も同じ門を通る")
        void legacyConstructorAlsoBlocked() {
            OcrFields f = new OcrFields("試験 太郎", null, null, TWELVE_DIGITS,
                    null, "マイナンバーカード", true, null);
            assertThat(f.docNo()).isNull();
        }
    }

    @Nested
    @DisplayName("第2層: Google 経路の解析器")
    class GoogleParser {

        /** 実物の裏面と同じ並び（番号は作り物）。「個人番号」は「番号」を含むので旧実装は拾ってしまう。 */
        private static final String BACK_SIDE = String.join("\n",
                "個人番号 " + TWELVE_DIGITS,
                "氏名 SHIKEN TARO 試験 太郎",
                "1975年01月01日生",
                "法律で認められた者以外の者が個人番号をコピーすることは、法律で禁止されています。");

        @Test
        @DisplayName("裏面を読ませても個人番号は項目にならない")
        void backSideYieldsNoDocNo() {
            Optional<OcrFields> got = JapaneseIdTextParser.parse(BACK_SIDE);
            assertThat(got).isPresent();
            assertThat(got.get().docNo()).isNull();
        }

        @Test
        @DisplayName("裏面でも証明書種別は個人番号カードだと分かる")
        void backSideStillIdentifiesDocType() {
            Optional<OcrFields> got = JapaneseIdTextParser.parse(BACK_SIDE);
            assertThat(got).isPresent();
            assertThat(got.get().docType()).isEqualTo("マイナンバーカード");
        }

        @Test
        @DisplayName("陽性対照: 免許証の面では番号が今までどおり取れる")
        void licenceFrontStillParsesDocNo() {
            String front = String.join("\n",
                    "氏名 試験 太郎",
                    "番号 第 " + TWELVE_DIGITS + " 号",
                    "2026年(令和08年)02月01日まで有効");
            Optional<OcrFields> got = JapaneseIdTextParser.parse(front);
            assertThat(got).isPresent();
            assertThat(got.get().docNo()).isEqualTo(TWELVE_DIGITS);
        }
    }

    @Nested
    @DisplayName("第3層: Claude の提示文")
    class AnthropicPrompt {

        @Test
        @DisplayName("提示文が個人番号を返すなと明示している")
        void instructionForbidsMyNumber() {
            String instruction = AnthropicIdDocumentOcrClient.INSTRUCTION;
            assertThat(instruction).contains("マイナンバーカード");
            assertThat(instruction).contains("個人番号");
            assertThat(instruction)
                    .as("docNo を null にせよ、と読める一文が要る")
                    .containsPattern("個人番号[^\\n]*null|null[^\\n]*個人番号");
        }
    }
}
