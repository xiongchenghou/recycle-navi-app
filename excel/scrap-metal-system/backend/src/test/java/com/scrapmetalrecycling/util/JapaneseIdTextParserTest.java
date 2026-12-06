package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.service.IdDocumentOcrClient.OcrFields;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V92 の臨時解析器。固定データは<b>すべて架空</b>（実在の氏名・番号・住所は使わない）。
 */
@DisplayName("身分証の文字列 → 項目（V92・臨時解析器）")
class JapaneseIdTextParserTest {

    /** Vision が免許証から返しそうな形（ラベルと値が同じ行・次の行の両方を含む） */
    private static final String LICENSE = """
            運転免許証
            氏名 架空 太郎
            生年月日 昭和45年3月1日
            住所 架空県架空市テスト町1-2-3
            交付 令和3年4月5日
            令和8年3月31日まで有効
            第 1234 5678 9012 号
            """;

    @Test
    @DisplayName("免許証: 氏名・住所・生年月日（昭和）・有効期限（令和）・12 桁番号・種別が取れる")
    void licenseAllFields() {
        OcrFields f = JapaneseIdTextParser.parse(LICENSE).orElseThrow();

        assertThat(f.isReadable()).isTrue();
        assertThat(f.docType()).isEqualTo("運転免許証");
        assertThat(f.name()).isEqualTo("架空 太郎");
        assertThat(f.address()).isEqualTo("架空県架空市テスト町1-2-3");
        assertThat(f.birthDate()).isEqualTo("1970-03-01");
        assertThat(f.expiresOn()).isEqualTo("2026-03-31");
        assertThat(f.docNo()).isEqualTo("123456789012");
        assertThat(f.notes()).isNull();
    }

    @Test
    @DisplayName("値が次の行に落ちている形（Vision は縦のブロックを別行にする）")
    void valueOnNextLine() {
        String text = """
                氏名
                架空 花子
                住所
                架空県テスト市1-1
                """;
        OcrFields f = JapaneseIdTextParser.parse(text).orElseThrow();
        assertThat(f.name()).isEqualTo("架空 花子");
        assertThat(f.address()).isEqualTo("架空県テスト市1-1");
    }

    @ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {
            "交付", "交付 令和3年4月5日", "有効", "有効期限 令和8年3月31日",
            "令和8年3月31日まで有効", "番号 第 123456789012 号", "第1234 5678 9012号",
            "氏名", "住 所", "交 付 令和3年4月5日", "有 効 期 限 令和8年3月31日", "氏 名 架空 次郎"})
    @DisplayName("住所の次行が別の項目ラベル・日付なら住所として採らない")
    void otherFieldAfterAddressIsNotAnAddress(String nextLine) {
        OcrFields f = JapaneseIdTextParser.parse(
                "運転免許証\n氏名 架空 太郎\n住所\n" + nextLine + "\n第123456789012号").orElseThrow();
        assertThat(f.address()).isNull();
        assertThat(f.name()).isEqualTo("架空 太郎");
        assertThat(f.docNo()).isEqualTo("123456789012");
        assertThat(f.isReadable()).isTrue();
    }

    @ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"交付", "有効", "交付:令和3年4月5日"})
    @DisplayName("同じ行でも別項目ラベルだけなら住所は未読")
    void sameLineLabelIsNotAnAddress(String value) {
        assertThat(JapaneseIdTextParser.parse("氏名 架空 太郎\n住所 " + value)
                .orElseThrow().address()).isNull();
    }

    @ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {
            "架空県架空市交付町1-2 有効ハイツ301", "交付町1-2-3", "有効町2-3-4"})
    @DisplayName("住所・建物名の一部の交付や有効は削らない")
    void labelWordsInsideAnAddressArePreserved(String address) {
        assertThat(JapaneseIdTextParser.parse("氏名 架空 太郎\n住所 " + address)
                .orElseThrow().address()).isEqualTo(address);
    }

    @Test
    @DisplayName("在留カード: 西暦の日付と英字ラベルも受ける")
    void residenceCard() {
        String text = """
                在留カード RESIDENCE CARD
                氏名 NAME KAKU TARO
                生年月日 DATE OF BIRTH 1990年12月05日
                住居地 架空県架空市2-3-4
                在留期間 PERIOD OF STAY 2027年06月30日
                有効期間 PERIOD OF VALIDITY 2027年06月30日まで
                """;
        OcrFields f = JapaneseIdTextParser.parse(text).orElseThrow();
        assertThat(f.docType()).isEqualTo("在留カード");
        assertThat(f.birthDate()).isEqualTo("1990-12-05");
        assertThat(f.expiresOn()).isEqualTo("2027-06-30");
        assertThat(f.address()).isEqualTo("架空県架空市2-3-4");
    }

    @Test
    @DisplayName("マイナンバーカード: 種別は取るが、番号は 12 桁の個人番号を拾わない（表面に無い前提で null）")
    void myNumberCardFront() {
        String text = """
                個人番号カード
                氏名 架空 次郎
                住所 架空県架空市5-6-7
                生年月日 平成2年1月8日
                有効期限 令和12年1月8日
                """;
        OcrFields f = JapaneseIdTextParser.parse(text).orElseThrow();
        assertThat(f.docType()).isEqualTo("マイナンバーカード");
        assertThat(f.birthDate()).isEqualTo("1990-01-08");
        assertThat(f.expiresOn()).isEqualTo("2030-01-08");
        assertThat(f.docNo()).isNull();
    }

    @Nested
    @DisplayName("推測しない（読めない項目は null・空文字にしない）")
    class NoGuessing {

        @Test
        @DisplayName("有効期限が無ければ expiresOn は null")
        void missingExpiryIsNull() {
            String text = "運転免許証\n氏名 架空 太郎\n第 1234 5678 9012 号\n";
            OcrFields f = JapaneseIdTextParser.parse(text).orElseThrow();
            assertThat(f.expiresOn()).isNull();          // "" だと「読めた」と誤読される
            assertThat(f.birthDate()).isNull();
            assertThat(f.address()).isNull();
        }

        @Test
        @DisplayName("氏名も番号も無い文字列は isReadable=false（呼び出し側が FAILED にする）")
        void unreadableWhenNothingIdentifying() {
            OcrFields f = JapaneseIdTextParser.parse("領収書\n合計 1,200円\n").orElseThrow();
            assertThat(f.isReadable()).isFalse();
            assertThat(f.name()).isNull();
            assertThat(f.docNo()).isNull();
            assertThat(f.notes()).isNotBlank();
        }

        @Test
        @DisplayName("空文字・null は empty")
        void blankIsEmpty() {
            assertThat(JapaneseIdTextParser.parse(null)).isEmpty();
            assertThat(JapaneseIdTextParser.parse("   \n ")).isEmpty();
        }

        @Test
        @DisplayName("元号の無い 2 桁年は西暦へ直さない（45年 を 1945 とも 2045 とも決めない）")
        void twoDigitYearWithoutEraIsNull() {
            assertThat(JapaneseIdTextParser.toIso(null, "45", "3", "1")).isNull();
        }
    }

    @Nested
    @DisplayName("和暦 → 西暦")
    class Wareki {

        @ParameterizedTest(name = "{0}{1}年{2}月{3}日 → {4}")
        @CsvSource({
                // 元号ごと（元年 = 1年）
                "明治, 元, 1, 25, 1868-01-25",
                "明治, 45, 7, 29, 1912-07-29",
                "大正, 元, 7, 30, 1912-07-30",
                "大正, 15, 12, 24, 1926-12-24",
                "昭和, 元, 12, 25, 1926-12-25",
                "昭和, 64, 1, 7, 1989-01-07",
                "平成, 元, 1, 8, 1989-01-08",
                "平成, 31, 4, 30, 2019-04-30",
                "令和, 元, 5, 1, 2019-05-01",
                "令和, 8, 3, 31, 2026-03-31",
                // 1 文字の元号（免許証の交付欄）
                "M, 45, 7, 29, 1912-07-29",
                "T, 元, 7, 30, 1912-07-30",
                "R, 8, 3, 31, 2026-03-31",
                "S, 45, 3, 1, 1970-03-01",
                "S, 50, 1, 1, 1975-01-01",
                "H, 24, 1, 31, 2012-01-31",
        })
        void eraBoundaries(String era, String year, String month, String day, String expected) {
            assertThat(JapaneseIdTextParser.toIso(era, year, month, day)).isEqualTo(expected);
        }

        /**
         * 改元日は<b>新元号側</b>に属するので、その 1 日を旧元号で書いた日付は存在しない。
         * 足し算だけで換算すると、実在しない日付が顧客主档へ静かに入る。
         */
        @ParameterizedTest(name = "{0}{1}年{2}月{3}日 は存在しない → null")
        @CsvSource({
                "明治, 45, 7, 30",     // その日は大正元年7月30日
                "大正, 15, 12, 25",    // その日は昭和元年12月25日
                "昭和, 64, 1, 8",      // その日は平成元年1月8日
                "昭和, 65, 1, 1",      // 昭和に65年は無い
                "平成, 31, 5, 1",      // その日は令和元年5月1日
                "平成, 32, 1, 1",      // 平成に32年は無い
                "明治, 元, 1, 24",     // 明治の始まりは1868-01-25
                "令和, 元, 4, 30",     // 令和の始まりは2019-05-01
        })
        void datesOutsideTheEraAreNull(String era, String year, String month, String day) {
            assertThat(JapaneseIdTextParser.toIso(era, year, month, day)).isNull();
        }

        @Test
        @DisplayName("併記（免許証の有効期限の書き方）: 2026年(令和08年)02月01日 → 2026-02-01")
        void dualNotation() {
            assertThat(JapaneseIdTextParser.firstDate("2026年(令和08年)02月01日まで有効"))
                    .isEqualTo("2026-02-01");
            assertThat(JapaneseIdTextParser.firstDate("２０２６年（令和０８年）０２月０１日まで有効"))
                    .as("全角の括弧・数字でも読む").isEqualTo("2026-02-01");
        }

        @Test
        @DisplayName("併記が食い違ったら捨てる（片方を選ぶと1年ずれた期限が静かに通る）")
        void dualNotationMismatchIsNull() {
            assertThat(JapaneseIdTextParser.firstDate("2026年(令和07年)3月15日まで有効")).isNull();
            assertThat(JapaneseIdTextParser.firstDate("2025年(令和08年)3月15日まで有効")).isNull();
        }

        @Test
        @DisplayName("併記でも元号の区間の外なら null（2019年(平成31年)5月1日 は存在しない）")
        void dualNotationOutsideEraIsNull() {
            assertThat(JapaneseIdTextParser.firstDate("2019年(平成31年)5月1日")).isNull();
            assertThat(JapaneseIdTextParser.firstDate("2019年(令和01年)5月1日")).isEqualTo("2019-05-01");
        }

        @Test
        @DisplayName("西暦 4 桁はそのまま")
        void westernYear() {
            assertThat(JapaneseIdTextParser.toIso(null, "2030", "3", "31")).isEqualTo("2030-03-31");
        }

        @Test
        @DisplayName("暦として不正な日付は null（2 月 30 日）")
        void invalidCalendarDateIsNull() {
            assertThat(JapaneseIdTextParser.toIso("令和", "8", "2", "30")).isNull();
        }

        @Test
        @DisplayName("英単語の中の H/M/T/S/R を元号と読まない（DATE OF BIRTH 1990… が 3978 年になった実績）")
        void latinLettersInsideWordsAreNotEras() {
            assertThat(JapaneseIdTextParser.firstDate("DATE OF BIRTH 1990年12月05日")).isEqualTo("1990-12-05");
            assertThat(JapaneseIdTextParser.firstDate("PERIOD OF STAY 2027年06月30日")).isEqualTo("2027-06-30");
            assertThat(JapaneseIdTextParser.firstDate(" R5.4.1")).isEqualTo("2023-04-01");   // 単独の R は令和
        }

        @Test
        @DisplayName("元号つきで 3 桁以上の年は日付として認めない（推測しない）")
        void eraWithFourDigitYearIsNull() {
            assertThat(JapaneseIdTextParser.toIso("H", "1990", "12", "5")).isNull();
            assertThat(JapaneseIdTextParser.toIso("令和", "2026", "3", "31")).isNull();
        }

        @Test
        @DisplayName("全角数字も読める")
        void fullWidthDigits() {
            String text = "免許証\n氏名 架空 太郎\n生年月日 昭和４５年３月１日\n";
            OcrFields f = JapaneseIdTextParser.parse(text).orElseThrow();
            assertThat(f.birthDate()).isEqualTo("1970-03-01");
        }
    }

    @Nested
    @DisplayName("運転免許証の版面そのまま（2026-09-18・本番の実カードから起こした形）")
    class RealLicenseLayout {

        /**
         * 実カード 9 枚の Vision 出力から起こした形。<b>個人情報は架空の値へ置き換えてある</b>が、
         * 行の並び・ラベルの有無・空白の入り方は実物のまま。
         *
         * <p>ここが 0/9 だった理由は 2 つ:
         * ①「生年月日」というラベルが免許証には<b>無い</b>（「…日生」と刷ってあるだけ）、
         * ② 有効期限は「2026年(令和08年)02月01日」という<b>併記</b>で、生の日付正規表現は
         * 「年」の直後の「(」で必ず外れる。</p>
         */
        private static final String REAL = """
                氏名
                架空 太郎
                昭和50年01月01日生
                住所 架空県架空市架空町1-2-3 架空ガーデン100
                交付
                令和05年11月09日 00000
                2026年(令和08年)02月01日まで有効
                免許の
                条件等 準中型で運転できる準中型車は準中型車(5t)に限る
                番号 第012345678901号
                他 平成24年 01月31日
                準中型
                運転免許証
                架空県
                公安委員会
                """;

        @Test
        @DisplayName("生年月日は「…日生」から取る（ラベルが無い）")
        void birthDateFromTheBornMark() {
            OcrFields f = JapaneseIdTextParser.parse(REAL).orElseThrow();
            assertThat(f.birthDate()).isEqualTo("1975-01-01");
        }

        @Test
        @DisplayName("有効期限は併記から取る（交付日 2023-11-09 を拾わない）")
        void expiryFromDualNotation() {
            OcrFields f = JapaneseIdTextParser.parse(REAL).orElseThrow();
            assertThat(f.expiresOn()).isEqualTo("2026-02-01");
        }

        @Test
        @DisplayName("氏名・住所・番号・種別も同じ版面から取れる")
        void otherFields() {
            OcrFields f = JapaneseIdTextParser.parse(REAL).orElseThrow();
            assertThat(f.name()).isEqualTo("架空 太郎");
            assertThat(f.address()).isEqualTo("架空県架空市架空町1-2-3 架空ガーデン100");
            assertThat(f.docNo()).isEqualTo("012345678901");
            assertThat(f.docType()).isEqualTo("運転免許証");
        }

        @Test
        @DisplayName("ラベル付き「生年月日」が在るときはそちらが勝つ（在留カード等）")
        void labelWinsOverTheBornMark() {
            String text = """
                    在留カード
                    氏名 架空 花子
                    生年月日 1990年12月05日
                    昭和50年01月01日生
                    """;
            assertThat(JapaneseIdTextParser.parse(text).orElseThrow().birthDate())
                    .isEqualTo("1990-12-05");
        }

        @Test
        @DisplayName("「日生」が無ければ生年月日は null（近くの日付を勝手に生年月日にしない）")
        void noBornMarkNoBirthDate() {
            String text = "運転免許証\n氏名 架空 太郎\n交付 令和05年11月09日\n";
            assertThat(JapaneseIdTextParser.parse(text).orElseThrow().birthDate()).isNull();
        }
    }

    @Test
    @DisplayName("12 桁番号はハイフン・空白区切りでも 1 本の数字に戻す")
    void docNoSeparators() {
        assertThat(JapaneseIdTextParser.parse("免許証\n番号 1234-5678-9012\n").orElseThrow().docNo())
                .isEqualTo("123456789012");
        assertThat(JapaneseIdTextParser.parse("免許証\n第123456789012号\n").orElseThrow().docNo())
                .isEqualTo("123456789012");
    }

    @Test
    @DisplayName("Optional の中身の型は OcrFields（呼び出し側の契約）")
    void returnsOcrFields() {
        Optional<OcrFields> r = JapaneseIdTextParser.parse(LICENSE);
        assertThat(r).isPresent();
    }

    /**
     * 旅券（2026-09-25・T の考卷で実測: Google 経路では 2 回とも FAILED）。
     *
     * <p>旅券の票面は英語ラベル（Surname / Given name）で、日本語の「氏名」「住所」が無いので
     * 旧実装は何も拾えなかった。<b>下の 2 行の機械読取帯（MRZ・ICAO 9303）</b>から読む ——
     * 検査数字が付いているので、読み違いは<b>推測せず捨てられる</b>。外国の旅券も同じ形。
     * 固定データは架空（検査数字だけ正しく計算してある）。</p>
     */
    @Nested
    @DisplayName("旅券: 機械読取帯（MRZ）から読む")
    class Passport {

        private static final String JAPANESE = """
                日本国 JAPAN
                旅券 PASSPORT
                Type / 型 P  Issuing country / 発行国 JPN  Passport No. / 旅券番号 TZ1234567
                Surname / 姓
                KAKUU
                Given name / 名
                TARO
                Date of birth / 生年月日 01 APR 1980
                Date of expiry / 有効期間満了日 15 MAY 2030
                P<JPNKAKUU<<TARO<<<<<<<<<<<<<<<<<<<<<<<<<<<<
                TZ12345676JPN8004015M3005154<<<<<<<<<<<<<<00
                """;

        @Test
        @DisplayName("日本の旅券: 氏名（ローマ字）・旅券番号・生年月日・有効期限・種別が取れる。住所は無い")
        void japanesePassport() {
            OcrFields f = JapaneseIdTextParser.parse(JAPANESE).orElseThrow();
            assertThat(f.isReadable()).isTrue();
            assertThat(f.docType()).isEqualTo("パスポート");
            assertThat(f.name()).isEqualTo("KAKUU TARO");
            assertThat(f.docNo()).isEqualTo("TZ1234567");
            assertThat(f.birthDate()).isEqualTo("1980-04-01");
            assertThat(f.expiresOn()).isEqualTo("2030-05-15");
            assertThat(f.address()).as("旅券に住所は載っていない —— 推測で埋めない").isNull();
        }

        @Test
        @DisplayName("外国の旅券（替老板来卖货的外国籍司机）も同じ形で読める・名が 2 語でも崩れない")
        void foreignPassport() {
            String text = """
                    PASSPORT
                    P<VNMNGUYEN<<VAN<AN<<<<<<<<<<<<<<<<<<<<<<<<<
                    N012345679VNM9507203F2901020<<<<<<<<<<<<<<08
                    """;
            OcrFields f = JapaneseIdTextParser.parse(text).orElseThrow();
            assertThat(f.isReadable()).isTrue();
            assertThat(f.name()).isEqualTo("NGUYEN VAN AN");
            assertThat(f.docNo()).isEqualTo("N01234567");
            assertThat(f.birthDate()).isEqualTo("1995-07-20");
            assertThat(f.expiresOn()).isEqualTo("2029-01-02");
        }

        @Test
        @DisplayName("OCR が帯の中に空白を挟んでも読める")
        void spacesInsideTheZone() {
            String text = """
                    PASSPORT
                    P<JPNKAKUU<<TARO<<<<<<<<< <<<<<<<<<<<<<<<<<<<
                    TZ1234567 6JPN8004015M 3005154<<<<<<<<<<<<<< 00
                    """;
            OcrFields f = JapaneseIdTextParser.parse(text).orElseThrow();
            assertThat(f.name()).isEqualTo("KAKUU TARO");
            assertThat(f.docNo()).isEqualTo("TZ1234567");
        }

        @Test
        @DisplayName("🔴 検査数字が合わない項目は捨てる（1 桁読み違えた生年月日を黙って通さない）")
        void badCheckDigitDropsOnlyThatField() {
            // 生年月日 800401 → 800407 に読み違えた（検査数字 5 のまま）。総合検査も合わなくなる
            String text = """
                    PASSPORT
                    P<JPNKAKUU<<TARO<<<<<<<<<<<<<<<<<<<<<<<<<<<<
                    TZ12345676JPN8004075M3005154<<<<<<<<<<<<<<00
                    """;
            OcrFields f = JapaneseIdTextParser.parse(text).orElseThrow();
            assertThat(f.birthDate()).isNull();
            assertThat(f.name()).as("総合検査が合わない帯の氏名は信用しない（氏名には検査数字が無い）").isNull();
            assertThat(f.docNo()).as("番号は自分の検査数字が合っているので残る").isEqualTo("TZ1234567");
        }

        /* A の #288 審査: 有効期限と旅券番号の検査数字を外しても上の試験は緑のままだった。
           有効期限は法定台帳の「期限」欄と銅の可否を動かす値なので、1 項目ずつ釘を打つ。 */
        @Test
        @DisplayName("🔴 有効期限を 1 桁読み違えたら（検査数字が合わない）期限は捨てる。他の項目は残る")
        void badExpiryCheckDigitDropsTheExpiry() {
            // 期限 300515 → 300516 に読み違えた（検査数字 4 のまま）
            String text = """
                    PASSPORT
                    P<JPNKAKUU<<TARO<<<<<<<<<<<<<<<<<<<<<<<<<<<<
                    TZ12345676JPN8004015M3005164<<<<<<<<<<<<<<00
                    """;
            OcrFields f = JapaneseIdTextParser.parse(text).orElseThrow();
            assertThat(f.expiresOn()).as("1 日ずれた期限を黙って通さない").isNull();
            assertThat(f.birthDate()).isEqualTo("1980-04-01");
            assertThat(f.docNo()).isEqualTo("TZ1234567");
        }

        @Test
        @DisplayName("🔴 旅券番号を 1 字読み違えたら（検査数字が合わない）番号は捨てる。他の項目は残る")
        void badDocNoCheckDigitDropsTheNumber() {
            // 番号 TZ1234567 → TZ1234568 に読み違えた（検査数字 6 のまま）
            String text = """
                    PASSPORT
                    P<JPNKAKUU<<TARO<<<<<<<<<<<<<<<<<<<<<<<<<<<<
                    TZ12345686JPN8004015M3005154<<<<<<<<<<<<<<00
                    """;
            OcrFields f = JapaneseIdTextParser.parse(text).orElseThrow();
            assertThat(f.docNo()).as("別人の番号になり得る読みを残さない").isNull();
            assertThat(f.birthDate()).isEqualTo("1980-04-01");
            assertThat(f.expiresOn()).isEqualTo("2030-05-15");
        }

        @Test
        @DisplayName("帯が無い（読めていない）旅券は、票面の英語ラベルから推測しない＝従来どおり読めない")
        void noZoneStaysUnreadable() {
            String text = """
                    PASSPORT
                    Surname / 姓
                    KAKUU
                    Given name / 名
                    TARO
                    """;
            OcrFields f = JapaneseIdTextParser.parse(text).orElseThrow();
            assertThat(f.isReadable()).isFalse();
        }
    }
}
