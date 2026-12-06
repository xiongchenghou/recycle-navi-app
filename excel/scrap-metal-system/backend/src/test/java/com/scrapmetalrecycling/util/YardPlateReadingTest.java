package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 来場カメラが読んだナンバーの正規化。
 *
 * <p>約束は 1 つ —— <b>読めなかった物を、読めたことにしない</b>。
 * 開単の車号へ預填される値なので、間違った 4 桁は「空」より悪い。</p>
 */
class YardPlateReadingTest {

    @Test
    void 四要素が読めたら_FULL() {
        YardPlateReading r = YardPlateReading.of("湘南", "330", "す", "12-34");
        assertThat(r.level()).isEqualTo(YardPlateReading.Level.FULL);
        assertThat(r.region()).isEqualTo("湘南");
        assertThat(r.classNo()).isEqualTo("330");
        assertThat(r.kana()).isEqualTo("す");
        assertThat(r.serial()).isEqualTo("1234");
    }

    @Test
    void 一連番号の先頭の点とハイフンと空白は落とす() {
        assertThat(YardPlateReading.of("横浜", "100", "あ", "・・・1").serial()).isEqualTo("1");
        assertThat(YardPlateReading.of("横浜", "100", "あ", "・1 23").serial()).isEqualTo("123");
        assertThat(YardPlateReading.of("横浜", "100", "あ", ".. 45").serial()).isEqualTo("45");
        assertThat(YardPlateReading.of("横浜", "100", "あ", " 12－34 ").serial()).isEqualTo("1234");
    }

    @Test
    void 全角数字は半角へ() {
        YardPlateReading r = YardPlateReading.of("相模", "４８０", "わ", "５６－７８");
        assertThat(r.classNo()).isEqualTo("480");
        assertThat(r.serial()).isEqualTo("5678");
        assertThat(r.level()).isEqualTo(YardPlateReading.Level.FULL);
    }

    @Test
    void 読めない桁が一つでもあれば一連番号は無し() {
        // 「12-?4」を 1204 や 124 にしてはいけない
        assertThat(YardPlateReading.of("湘南", "330", "す", "12-?4").serial()).isNull();
        assertThat(YardPlateReading.of("湘南", "330", "す", "12-?4").level())
                .isEqualTo(YardPlateReading.Level.NONE);
        assertThat(YardPlateReading.of("湘南", "330", "す", "1２３４５").serial()).isNull();
        assertThat(YardPlateReading.of("湘南", "330", "す", "").serial()).isNull();
        assertThat(YardPlateReading.of("湘南", "330", "す", null).serial()).isNull();
        // 点が数字の後ろに来る並びは実在しない —— 読み違い
        assertThat(YardPlateReading.of("湘南", "330", "す", "12・4").serial()).isNull();
        // 点だけ（数字が 1 つも無い）
        assertThat(YardPlateReading.of("湘南", "330", "す", "・・・・").serial()).isNull();
    }

    @Test
    void ゼロで始まる一連番号は実在しないので採らない() {
        // 実物は上の桁が無いとき「・」で埋める（・・・1／・1 23）。0 で始まる読みは「・」か他の字の読み違い。
        // 手元の DB の customers・slips の車号にも 0 始まりは 1 件も無い（2026-11-10 実測・母数 9,017 客／35,605 伝票）
        assertThat(YardPlateReading.of("湘南", "330", "す", "01-23").serial()).isNull();
        assertThat(YardPlateReading.of("湘南", "330", "す", "0123").level())
                .isEqualTo(YardPlateReading.Level.NONE);
        assertThat(YardPlateReading.of("湘南", "330", "す", "・・・0").serial()).isNull();
        assertThat(YardPlateReading.of("湘南", "330", "す", "０１").serial()).isNull();
        // 途中・末尾の 0 は普通に在る
        assertThat(YardPlateReading.of("湘南", "330", "す", "10-00").serial()).isEqualTo("1000");
        assertThat(YardPlateReading.of("湘南", "330", "す", "・2 03").serial()).isEqualTo("203");
    }

    @Test
    void 一連番号だけ読めたら_SERIAL_ONLY_で他は個別に残す() {
        YardPlateReading r = YardPlateReading.of("湘南", "3?0", null, "8");
        assertThat(r.level()).isEqualTo(YardPlateReading.Level.SERIAL_ONLY);
        assertThat(r.serial()).isEqualTo("8");
        assertThat(r.region()).isEqualTo("湘南");
        assertThat(r.classNo()).isNull();
        assertThat(r.kana()).isNull();
    }

    @Test
    void 分類番号は国交省の形だけ通す() {
        assertThat(YardPlateReading.of("湘南", "30a", "す", "1").classNo()).isEqualTo("30A");
        assertThat(YardPlateReading.of("湘南", "3C7", "す", "1").classNo()).isEqualTo("3C7");
        assertThat(YardPlateReading.of("湘南", "5", "す", "1").classNo()).isEqualTo("5");
        // 1 桁目は数字だけ
        assertThat(YardPlateReading.of("湘南", "A30", "す", "1").classNo()).isNull();
        // 使われない英字
        assertThat(YardPlateReading.of("湘南", "30B", "す", "1").classNo()).isNull();
        // 4 桁
        assertThat(YardPlateReading.of("湘南", "3300", "す", "1").classNo()).isNull();
    }

    @Test
    void かなは一文字だけ_使われない字は通さない() {
        assertThat(YardPlateReading.of("湘南", "330", "わ", "1").kana()).isEqualTo("わ");
        assertThat(YardPlateReading.of("湘南", "330", "Y", "1").kana()).isEqualTo("Y");
        assertThat(YardPlateReading.of("湘南", "330", "y", "1").kana()).isEqualTo("Y");
        assertThat(YardPlateReading.of("湘南", "330", "さす", "1").kana()).isNull();
        assertThat(YardPlateReading.of("湘南", "330", "?", "1").kana()).isNull();
        // お・し・へ・ん は交付されない
        for (String unused : new String[] {"お", "し", "へ", "ん"}) {
            assertThat(YardPlateReading.of("湘南", "330", unused, "1").kana()).isNull();
        }
        // カタカナは読み違い（ナンバーは平仮名）
        assertThat(YardPlateReading.of("湘南", "330", "ス", "1").kana()).isNull();
    }

    @Test
    void 地名は一から四文字の和字だけ() {
        assertThat(YardPlateReading.of("尾張小牧", "330", "す", "1").region()).isEqualTo("尾張小牧");
        assertThat(YardPlateReading.of("つくば", "330", "す", "1").region()).isEqualTo("つくば");
        assertThat(YardPlateReading.of(" 湘南 ", "330", "す", "1").region()).isEqualTo("湘南");
        assertThat(YardPlateReading.of("湘?", "330", "す", "1").region()).isNull();
        assertThat(YardPlateReading.of("湘南横浜相模", "330", "す", "1").region()).isNull();
        assertThat(YardPlateReading.of("ABC", "330", "す", "1").region()).isNull();
        assertThat(YardPlateReading.of("", "330", "す", "1").region()).isNull();
    }

    @Test
    void 何も読めなければ_NONE_で全部_null() {
        YardPlateReading r = YardPlateReading.of(null, null, null, null);
        assertThat(r.level()).isEqualTo(YardPlateReading.Level.NONE);
        assertThat(r.region()).isNull();
        assertThat(r.classNo()).isNull();
        assertThat(r.kana()).isNull();
        assertThat(r.serial()).isNull();
    }

    // ───────── 2 枚の読みを合わせる ─────────

    @Test
    void 二枚の一連番号が同じなら_欠けた要素を補い合う() {
        YardPlateReading a = YardPlateReading.of("湘南", "330", "?", "12-34");
        YardPlateReading b = YardPlateReading.of(null, "330", "す", "12-34");
        YardPlateReading m = YardPlateReading.merge(a, b);
        assertThat(m.level()).isEqualTo(YardPlateReading.Level.FULL);
        assertThat(m.region()).isEqualTo("湘南");
        assertThat(m.kana()).isEqualTo("す");
        assertThat(m.serial()).isEqualTo("1234");
    }

    @Test
    void 二枚の一連番号が割れたら_どちらも採らない() {
        YardPlateReading a = YardPlateReading.of("湘南", "330", "す", "12-34");
        YardPlateReading b = YardPlateReading.of("湘南", "330", "す", "12-84");
        YardPlateReading m = YardPlateReading.merge(a, b);
        assertThat(m.level()).isEqualTo(YardPlateReading.Level.NONE);
        assertThat(m.serial()).isNull();
        assertThat(m.region()).isNull();
    }

    @Test
    void 一連番号は同じでも_割れた要素は空にする() {
        YardPlateReading a = YardPlateReading.of("湘南", "330", "す", "12-34");
        YardPlateReading b = YardPlateReading.of("湘南", "300", "す", "12-34");
        YardPlateReading m = YardPlateReading.merge(a, b);
        assertThat(m.level()).isEqualTo(YardPlateReading.Level.SERIAL_ONLY);
        assertThat(m.serial()).isEqualTo("1234");
        assertThat(m.classNo()).isNull();
        assertThat(m.region()).isEqualTo("湘南");
    }

    @Test
    void 片方が読めていなければ_読めたほうをそのまま() {
        YardPlateReading read = YardPlateReading.of("横浜", "100", "あ", "・・・1");
        YardPlateReading none = YardPlateReading.of(null, null, null, null);
        assertThat(YardPlateReading.merge(read, none)).isEqualTo(read);
        assertThat(YardPlateReading.merge(none, read)).isEqualTo(read);
        assertThat(YardPlateReading.merge(null, read)).isEqualTo(read);
        assertThat(YardPlateReading.merge(none, null).level()).isEqualTo(YardPlateReading.Level.NONE);
    }

    // ── 2026-11-18 手で変異を入れて「壊しても緑のまま」だった所（どれも 1 度赤を見てから足した） ──

    @Test
    void 地名は4字まで_片仮名も地名として受ける() {
        assertThat(YardPlateReading.of("袖ケ浦市原", "330", "す", "1234").region()).isNull();
        assertThat(YardPlateReading.of("袖ケ浦", "330", "す", "1234").region()).isEqualTo("袖ケ浦");
    }

    @Test
    void かなが読めていなければ_FULL_にしない() {
        assertThat(YardPlateReading.of("湘南", "330", null, "1234").level())
                .isEqualTo(YardPlateReading.Level.SERIAL_ONLY);
    }

    @Test
    void 分類番号が読めていなければ_FULL_にしない() {
        assertThat(YardPlateReading.of("湘南", null, "す", "1234").level())
                .isEqualTo(YardPlateReading.Level.SERIAL_ONLY);
    }

    @Test
    void 二枚でかなが割れたら_FULL_にしない() {
        YardPlateReading a = YardPlateReading.of("湘南", "330", "す", "12-34");
        YardPlateReading b = YardPlateReading.of("湘南", "330", "さ", "12-34");
        YardPlateReading m = YardPlateReading.merge(a, b);
        assertThat(m.level()).isEqualTo(YardPlateReading.Level.SERIAL_ONLY);
        assertThat(m.kana()).isNull();
    }

    @Test
    void 一連番号の長音符も区切りとして読む() {
        assertThat(YardPlateReading.of("湘南", "330", "す", "12ー34").serial()).isEqualTo("1234");
    }
}
