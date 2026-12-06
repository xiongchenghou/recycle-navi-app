package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.IdDocumentOcrJson.Read;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("ocr_json から控えに残す 3 つを取り出す（便1）")
class IdDocumentOcrJsonTest {

    @Nested
    @DisplayName("読める形")
    class Readable {

        @Test
        @DisplayName("3 つとも取れる")
        void all() {
            Read r = IdDocumentOcrJson.read(
                    "{\"name\":\"駒場 誠\",\"address\":\"神奈川県相模原市南区麻溝台 5-6-7\",\"birthDate\":\"1978-04-02\"}");
            assertThat(r.name()).isEqualTo("駒場 誠");
            assertThat(r.address()).isEqualTo("神奈川県相模原市南区麻溝台 5-6-7");
            assertThat(r.birthDate()).isEqualTo(LocalDate.of(1978, 4, 2));
            assertThat(r.isEmpty()).isFalse();
        }

        @Test
        @DisplayName("前後の空白は落とす")
        void trims() {
            Read r = IdDocumentOcrJson.read("{\"name\":\"  駒場 誠  \"}");
            assertThat(r.name()).isEqualTo("駒場 誠");
        }

        @Test
        @DisplayName("知らない欄が増えても壊れない（OcrFields は育つ）")
        void extraFieldsAreIgnored() {
            Read r = IdDocumentOcrJson.read(
                    "{\"name\":\"駒場 誠\",\"docType\":\"運転免許証\",\"uprightRotationCw\":180,\"isReadable\":true}");
            assertThat(r.name()).isEqualTo("駒場 誠");
            assertThat(r.address()).isNull();
        }
    }

    @Nested
    @DisplayName("🔴 推測して埋めない")
    class NeverGuesses {

        @Test
        @DisplayName("鍵が無い欄は null（Jackson の non_null で鍵ごと消える）")
        void missingKey() {
            Read r = IdDocumentOcrJson.read("{\"name\":\"駒場 誠\"}");
            assertThat(r.address()).isNull();
            assertThat(r.birthDate()).isNull();
        }

        @Test
        @DisplayName("null も空文字も空白だけも、同じ null に畳む")
        void nullAndBlankFoldTogether() {
            Read r = IdDocumentOcrJson.read("{\"name\":null,\"address\":\"\",\"birthDate\":\"   \"}");
            assertThat(r.name()).isNull();
            assertThat(r.address()).isNull();
            assertThat(r.birthDate()).isNull();
            assertThat(r.isEmpty()).isTrue();
        }

        @Test
        @DisplayName("ISO でない日付は null に倒す —— 和暦のまま入ってきても組み立てない")
        void nonIsoDateBecomesNull() {
            assertThat(IdDocumentOcrJson.read("{\"birthDate\":\"昭和53年4月2日\"}").birthDate()).isNull();
            assertThat(IdDocumentOcrJson.read("{\"birthDate\":\"1978/04/02\"}").birthDate()).isNull();
            assertThat(IdDocumentOcrJson.read("{\"birthDate\":\"1978-13-45\"}").birthDate()).isNull();
        }
    }

    @Nested
    @DisplayName("壊れていても例外を投げない")
    class NeverThrows {

        @Test
        @DisplayName("null・空・壊れた JSON・配列 —— 全部 空として返す")
        void brokenInputs() {
            for (Object bad : new Object[]{null, "", "   ", "{壊れて", "[1,2,3]", "\"ただの文字列\"", "123"}) {
                Read r = IdDocumentOcrJson.read(bad);
                assertThat(r.isEmpty())
                        .as("ここで例外を投げると、写しの紐付けごと巻き戻る: %s", String.valueOf(bad))
                        .isTrue();
            }
        }
    }

    /* A の #293 審査: 本番の認人が通る組み立て口。客が直した全名があれば OCR の欠けた読みは入れない */
    @org.junit.jupiter.api.Test
    @org.junit.jupiter.api.DisplayName("認人の材料: 客が直した氏名があればそれだけ、無ければ OCR の読み")
    void probeUsesTheDeclaredNameAlone() {
        String json = "{\"name\":\"佐藤\",\"birthDate\":\"1975-01-01\",\"docNo\":\"123456789012\",\"docType\":\"運転免許証\"}";
        org.assertj.core.api.Assertions.assertThat(IdDocumentOcrJson.probe(json, "佐藤 花子").names())
                .containsExactly("佐藤 花子");
        org.assertj.core.api.Assertions.assertThat(IdDocumentOcrJson.probe(json, null).names())
                .containsExactly("佐藤");
        org.assertj.core.api.Assertions.assertThat(IdDocumentOcrJson.probe(json, null).docNo())
                .isEqualTo("123456789012");
    }
}
