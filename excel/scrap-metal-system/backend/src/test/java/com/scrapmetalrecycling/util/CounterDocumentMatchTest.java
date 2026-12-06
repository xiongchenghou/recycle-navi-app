package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.CounterDocumentMatch.Basis;
import com.scrapmetalrecycling.util.CounterDocumentMatch.Probe;
import com.scrapmetalrecycling.util.CounterDocumentMatch.Stored;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 老客の認人（大王 2026-09-25 19:2x 問答卡）: 生年月日が一致したうえで、
 * (A) 証件番号 (B) 氏名の部分一致 (C) 住所 50% 以上＋姓か名 のどれか。
 *
 * <p>🔴 表は<b>今日の本番で Google が同じ免許証から実際に返した読みの形</b>を、架空の人に置き換えた物
 * （実名・実住所は使わない）。本番の読み: 全名／姓だけ／名だけ／名の 1 字／カナの屑／生年月日の行。</p>
 *
 * <p>生年月日の一致は SQL が先に絞る（{@code d.id_birth_date = ?}）ので、ここへ来る控えは全部同じ生年月日。</p>
 */
@DisplayName("老客の認人: 生年月日一致 ＋ 番号 / 氏名の部分一致 / 住所＋姓か名")
class CounterDocumentMatchTest {

    private static final LocalDate BIRTH = LocalDate.of(1975, 1, 1);
    /** 以前の控え（初回来店で撮った免許証） */
    private static final Stored KURI = new Stored("栗 正道", "架空県架空市試験町1-2-3テストハイツ101",
            "123456789012", "運転免許証");

    private static Probe read(String name, String address) {
        return new Probe(List.of(name), BIRTH, address, null, "運転免許証");
    }

    @Nested
    @DisplayName("(B) 氏名の部分一致 —— 今日の本番の読み方")
    class TodaysReads {

        @ParameterizedTest(name = "「{0}」は当たる")
        @ValueSource(strings = {"栗 正道", "栗正道", "栗", "正道", "栗　正道", "正道)", "（栗）"})
        void partialNamesMatch(String ocrName) {
            // 住所は毎回違って読まれた（ここでは全然違う読みにして、氏名だけで当たることを見る）
            assertThat(CounterDocumentMatch.match(read(ocrName, "読めない"), KURI)).contains(Basis.NAME);
        }

        @Test
        @DisplayName("名の 1 字だけ（本番の「成」の形）: 住所が半分以上似ていれば当たる")
        void oneCharOfGivenNameWithAddress() {
            assertThat(CounterDocumentMatch.match(
                    read("正", "架空県架空市試験町1-2-浜テストハイツ101"), KURI)).isPresent();
        }

        @Test
        @DisplayName("🔴 名の 1 字だけで住所も違う → 当てない（「正木」「正子」…同じ生年月日の他人に当たる）")
        void oneCharAloneIsTooWeak() {
            assertThat(CounterDocumentMatch.match(read("正", "別県別市1-1"), KURI)).isEmpty();
        }

        @ParameterizedTest(name = "「{0}」は当たらない")
        @ValueSource(strings = {"ムヒ", "昭和50年01月01日生)", "50", ")"})
        void garbageDoesNotMatch(String ocrName) {
            assertThat(CounterDocumentMatch.match(read(ocrName, "別県別市1-1"), KURI)).isEmpty();
        }

        @Test
        @DisplayName("氏名の行に生年月日の行が繋がって読まれても、氏名の部分で当たる")
        void nameMergedWithBirthLine() {
            assertThat(CounterDocumentMatch.match(read("栗 正道 昭和50年01月01日生", "別県別市1-1"), KURI))
                    .contains(Basis.NAME);
        }

        @Test
        @DisplayName("客が iPad で直した氏名で判断する（OCR が屑でも直した方で当たる）")
        void declaredNameCounts() {
            Probe p = Probe.fromReads("栗 正道", "ムヒ", BIRTH, null, null, "運転免許証");
            assertThat(CounterDocumentMatch.match(p, KURI)).contains(Basis.NAME);
        }

        /* A の #293 審査: 客が全名を直したのに OCR の欠けた読み（姓だけ）でも照合すると、
           同じ生年月日・同じ姓の別人に当たる。直した氏名があれば OCR の読みは使わない。 */
        @Test
        @DisplayName("🔴 客が全名を直していれば OCR の欠けた読みは使わない（同じ姓・同じ生年月日の別人に当てない）")
        void declaredFullNameReplacesOcrFragment() {
            Stored ichiro = new Stored("佐藤 一郎", "別県別市1-1", null, "運転免許証");
            Probe p = Probe.fromReads("佐藤 花子", "佐藤", BIRTH, "架空県架空市試験町1-2-3", null, "運転免許証");
            assertThat(p.names()).containsExactly("佐藤 花子");
            assertThat(CounterDocumentMatch.match(p, ichiro)).isEmpty();
        }

        @Test
        @DisplayName("客が直していなければ OCR の読みで判断する")
        void ocrNameWhenNotDeclared() {
            Probe p = Probe.fromReads(null, "栗", BIRTH, null, null, "運転免許証");
            assertThat(p.names()).containsExactly("栗");
            assertThat(CounterDocumentMatch.match(p, KURI)).contains(Basis.NAME);
        }

        @Test
        @DisplayName("旧字体と新字体・全角半角の違いは同じ字として扱う")
        void oldAndNewKanji() {
            Stored takahashi = new Stored("髙橋 太郎", null, null, "運転免許証");
            assertThat(CounterDocumentMatch.match(read("高橋 太郎", null), takahashi)).contains(Basis.NAME);
            Stored sawa = new Stored("澤田 一", null, null, "運転免許証");
            assertThat(CounterDocumentMatch.match(read("沢田", null), sawa)).contains(Basis.NAME);
        }
    }

    @Nested
    @DisplayName("(C) 住所が半分以上似ている ＋ 姓か名が一致")
    class AddressAndNamePart {

        @Test
        @DisplayName("名を読み違えても（正道→正通）、姓が合って住所が似ていれば当たる")
        void surnameAndAddress() {
            assertThat(CounterDocumentMatch.match(
                    read("栗 正通", "架空県架空市試験町1-2-浜テストハイツ101"), KURI))
                    .contains(Basis.ADDRESS_AND_NAME_PART);
        }

        @Test
        @DisplayName("姓を読み違えても（栗→粟）、名が合って住所が似ていれば当たる")
        void givenNameAndAddress() {
            assertThat(CounterDocumentMatch.match(
                    read("粟 正道", "架空県架空市試験町1ー2ー3テストハイツ101"), KURI))
                    .contains(Basis.ADDRESS_AND_NAME_PART);
        }

        @Test
        @DisplayName("姓も名も合わなければ、住所がそっくりでも当てない（同じ家の別人）")
        void addressAloneIsNotEnough() {
            assertThat(CounterDocumentMatch.match(
                    read("柿 花子", "架空県架空市試験町1-2-3テストハイツ101"), KURI)).isEmpty();
        }

        @Test
        @DisplayName("住所の似かた（文字 2-gram の Dice）: 番地の 1 字違いは 0.5 以上、別の町は 0.5 未満")
        void similarity() {
            assertThat(CounterDocumentMatch.addressSimilarity(
                    "架空県架空市試験町1-2-3テストハイツ101", "架空県架空市試験町1-2-浜テストハイツ101"))
                    .isGreaterThanOrEqualTo(0.5);
            assertThat(CounterDocumentMatch.addressSimilarity(
                    "架空県架空市試験町1-2-3テストハイツ101", "別県別市1-1")).isLessThan(0.5);
        }
    }

    @Nested
    @DisplayName("(A) 証明書番号")
    class DocumentNumber {

        @Test
        @DisplayName("氏名が屑でも、番号が一致すれば当たる（区切りや全角の違いは無視）")
        void numberMatches() {
            Probe p = new Probe(List.of("ムヒ"), BIRTH, null, "1234 5678 9012", "運転免許証");
            assertThat(CounterDocumentMatch.match(p, KURI)).contains(Basis.DOC_NO);
        }

        @Test
        @DisplayName("形の崩れた番号（桁が足りない）は使わない")
        void malformedNumberIsIgnored() {
            Stored s = new Stored("栗 正道", null, "1234", "運転免許証");
            Probe p = new Probe(List.of("ムヒ"), BIRTH, null, "1234", "運転免許証");
            assertThat(CounterDocumentMatch.match(p, s)).isEmpty();
        }

        /* A の #293 審査で見つかった形: 番号が両方読めて食い違っているのに、OCR の姓だけ「佐藤」が
           同じ生年月日の「佐藤 一郎」に当たっていた。大王の原話「生日＋证件号码，读不出号码再看姓名」——
           番号が読めているなら番号で決める。食い違えば別人（氏名・住所では救わない）。 */
        @Test
        @DisplayName("🔴 番号が両方読めて食い違えば、氏名や住所が合っても当てない（読めないときだけ氏名を見る）")
        void differentNumbersNeverFallBackToName() {
            Stored ichiro = new Stored("佐藤 一郎", "架空県架空市試験町1-2-3", "123456789012", "運転免許証");
            Probe partial = new Probe(List.of("佐藤"), BIRTH, "架空県架空市試験町1-2-3", "210987654321", "運転免許証");
            assertThat(CounterDocumentMatch.match(partial, ichiro)).isEmpty();
            Probe full = new Probe(List.of("佐藤 一郎"), BIRTH, "架空県架空市試験町1-2-3", "210987654321", "運転免許証");
            assertThat(CounterDocumentMatch.match(full, ichiro)).isEmpty();
        }

        /* 0 の #293 読み（2132e471）: 種類の違う証件の番号を比べて「別人」にしていた／免許証の 12 桁目（再交付の回数）で別人にしていた。
           どちらも「同じ人なのに認められない」側の失敗。 */
        @Test
        @DisplayName("🔴 前回は免許証・今回は旅券（種類が違う）→ 番号は比べず、氏名で同じ人と分かる")
        void differentDocumentKindsCompareByName() {
            Stored license = new Stored("栗 正道", null, "123456789012", "運転免許証");
            Probe passport = new Probe(List.of("栗 正道"), BIRTH, null, "TZ1234567", "パスポート");
            assertThat(CounterDocumentMatch.match(passport, license)).contains(Basis.NAME);
        }

        @Test
        @DisplayName("🔴 免許証番号が 12 桁目（再交付の回数）だけ違う → 同じ人（前 11 桁で比べる）")
        void licenseReissueDigitIsIgnored() {
            Stored before = new Stored("栗 正道", null, "123456789010", "運転免許証");
            Probe reissued = new Probe(List.of("ムヒ"), BIRTH, null, "123456789011", "運転免許証");
            assertThat(CounterDocumentMatch.match(reissued, before)).contains(Basis.DOC_NO);
        }

        @Test
        @DisplayName("免許証番号の前 11 桁のどこかが違う → 別人（氏名が合っても）")
        void licenseFirstElevenDigitsMustMatch() {
            Stored before = new Stored("栗 正道", null, "123456789010", "運転免許証");
            Probe other = new Probe(List.of("栗 正道"), BIRTH, null, "123456789910", "運転免許証");
            assertThat(CounterDocumentMatch.match(other, before)).isEmpty();
        }

        @Test
        @DisplayName("在留カードどうしで番号が違う → 別人（氏名が合っても）")
        void residenceCardsWithDifferentNumbers() {
            Stored before = new Stored("NGUYEN VAN AN", null, "AB12345678CD", "在留カード");
            Probe other = new Probe(List.of("NGUYEN VAN AN"), BIRTH, null, "AB12345679CD", "在留カード");
            assertThat(CounterDocumentMatch.match(other, before)).isEmpty();
        }

        @Test
        @DisplayName("どちらかの番号が読めていなければ（空・形が崩れている）氏名で判断する")
        void unreadableNumberFallsBackToName() {
            Stored ichiro = new Stored("佐藤 一郎", null, "123456789012", "運転免許証");
            assertThat(CounterDocumentMatch.match(
                    new Probe(List.of("佐藤 一郎"), BIRTH, null, null, "運転免許証"), ichiro)).contains(Basis.NAME);
            assertThat(CounterDocumentMatch.match(
                    new Probe(List.of("佐藤 一郎"), BIRTH, null, "1234", "運転免許証"), ichiro)).contains(Basis.NAME);
            Stored noNumber = new Stored("佐藤 一郎", null, null, "運転免許証");
            assertThat(CounterDocumentMatch.match(
                    new Probe(List.of("佐藤 一郎"), BIRTH, null, "123456789012", "運転免許証"), noNumber)).contains(Basis.NAME);
        }

        @Test
        @DisplayName("マイナンバーカードの番号は使わない（番号法・保存もしない約束）")
        void myNumberIsNeverUsed() {
            Stored s = new Stored("栗 正道", null, "123456789012", "マイナンバーカード");
            Probe p = new Probe(List.of("ムヒ"), BIRTH, null, "123456789012", "マイナンバーカード");
            assertThat(CounterDocumentMatch.match(p, s)).isEmpty();
        }
    }

    @Test
    @DisplayName("🔴 反例: 同じ生年月日でも、名前も住所も番号も違う人には当てない")
    void samebirthdayStrangerNeverMatches() {
        Stored stranger = new Stored("山田 花子", "別県別市桜台1-1", "987654321098", "運転免許証");
        for (String name : List.of("栗 正道", "栗", "正道", "正", "ムヒ", "昭和50年01月01日生)")) {
            Probe p = new Probe(List.of(name), BIRTH, "架空県架空市試験町1-2-3テストハイツ101",
                    "123456789012", "運転免許証");
            assertThat(CounterDocumentMatch.match(p, stranger)).as(name).isEmpty();
        }
    }

    @Test
    @DisplayName("生年月日が読めていなければ何もしない（必要条件）")
    void birthDateIsRequired() {
        Probe p = new Probe(List.of("栗 正道"), null, null, "123456789012", "運転免許証");
        assertThat(CounterDocumentMatch.match(p, KURI)).isEqualTo(Optional.empty());
        assertThat(p.hasMaterial()).isFalse();
    }

    /**
     * 🔴 車号の補助（大王 2026-09-27 14:1x「智能的结合车号，加姓名、或姓、或名，再加上地址的相似度」）。
     * 生年月日が読めない・控えが無い老客でも、同じ車号の客のうち「氏名の部分一致か姓・名の一致」かつ
     * 「住所が半分以上似ている」なら同じ人。<b>電話・職業の回填だけ</b>に使う（候補の絞り込み＝同じ車号は呼び出し側）。
     */
    @Nested
    @DisplayName("車号の補助（同じ車号の客の中で 氏名 ＋ 住所）")
    class PlateAssist {

        private final CounterDocumentMatch.PlateCandidate kuri = new CounterDocumentMatch.PlateCandidate(
                List.of("栗 正道"), List.of("架空県架空市試験町1-2-3テストハイツ101"), List.of(), List.of());

        private Probe noBirth(String name, String address) {
            return new Probe(List.of(name), null, address, null, "運転免許証");
        }

        @Test
        @DisplayName("生年月日が読めなくても: 姓だけ一致 ＋ 住所が半分以上似ている → 同じ人")
        void surnameAndSimilarAddress() {
            assertThat(CounterDocumentMatch.samePersonByPlate(
                    noBirth("栗", "架空県架空市試験町1-2-3テストハイツ"), kuri)).isTrue();
            assertThat(CounterDocumentMatch.samePersonByPlate(
                    noBirth("栗 正通", "架空県架空市試験町1-2-3"), kuri)).isTrue();   // 名は読み違い・姓で当たる
        }

        @Test
        @DisplayName("🔴 同じ車号でも別人: 姓も名も当たらなければ（住所が同じでも）→ 違う。⚠️ 同姓の家族は姓で当たる —— 大王 2026-09-27 は「保持现状」（家族は iPad で自分で直す）")
        void sameVehicleDifferentPerson() {
            assertThat(CounterDocumentMatch.samePersonByPlate(
                    noBirth("松本 花子", "架空県架空市試験町1-2-3テストハイツ101"), kuri)).isFalse();
        }

        @Test
        @DisplayName("🔴 氏名は当たっても住所が似ていない → 違う（住所は必須）")
        void nameWithoutAddress() {
            assertThat(CounterDocumentMatch.samePersonByPlate(noBirth("栗 正道", "別県別市9-9-9"), kuri)).isFalse();
            assertThat(CounterDocumentMatch.samePersonByPlate(noBirth("栗 正道", null), kuri)).isFalse();
        }

        @Test
        @DisplayName("住所は主档か控えのどちらかが似ていればよい")
        void anyKnownAddress() {
            var c = new CounterDocumentMatch.PlateCandidate(List.of("栗 正道"),
                    List.of("旧住所 別県", "架空県架空市試験町1-2-3"), List.of(), List.of());
            assertThat(CounterDocumentMatch.samePersonByPlate(noBirth("栗 正道", "架空県架空市試験町1-2-3"), c)).isTrue();
        }

        @Test
        @DisplayName("🔴 生年月日が読めて、その人の控えのどれとも違う → 違う（読めないときだけ補助する）")
        void contradictingBirthDate() {
            var withBirth = new CounterDocumentMatch.PlateCandidate(List.of("栗 正道"),
                    List.of("架空県架空市試験町1-2-3"), List.of(LocalDate.of(1980, 5, 5)), List.of());
            assertThat(CounterDocumentMatch.samePersonByPlate(
                    new Probe(List.of("栗 正道"), BIRTH, "架空県架空市試験町1-2-3", null, "運転免許証"), withBirth)).isFalse();
            // 控えに生年月日が無い（控えが無い老客）なら読めていても補助してよい
            assertThat(CounterDocumentMatch.samePersonByPlate(
                    new Probe(List.of("栗 正道"), BIRTH, "架空県架空市試験町1-2-3", null, "運転免許証"), kuri)).isTrue();
        }

        @Test
        @DisplayName("🔴 同じ種類の証明書で番号が読めて食い違う → 違う（証明書が別人を指している）")
        void contradictingDocumentNumber() {
            var withDoc = new CounterDocumentMatch.PlateCandidate(List.of("栗 正道"),
                    List.of("架空県架空市試験町1-2-3"), List.of(), List.of(KURI));
            assertThat(CounterDocumentMatch.samePersonByPlate(
                    new Probe(List.of("栗 正道"), null, "架空県架空市試験町1-2-3", "999999999999", "運転免許証"), withDoc)).isFalse();
            assertThat(CounterDocumentMatch.samePersonByPlate(
                    new Probe(List.of("栗 正道"), null, "架空県架空市試験町1-2-3", "123456789013", "運転免許証"), withDoc)).isTrue();
        }

        @Test
        @DisplayName("名の 1 字だけ・数字だけの読みでは当てない")
        void weakReadsDoNotCount() {
            assertThat(CounterDocumentMatch.samePersonByPlate(noBirth("正", "架空県架空市試験町1-2-3"), kuri)).isFalse();
            assertThat(CounterDocumentMatch.samePersonByPlate(noBirth("55", "架空県架空市試験町1-2-3"), kuri)).isFalse();
        }
    }

    /** 🔴 OCR 平板の確認頁（大王 2026-10-11）: 本人確認が要る受付では、客の氏名は証件と同じ全名 */
    @Nested
    @DisplayName("sameFullName: 証明書と同じ全名か")
    class SameFullName {
        @Test
        @DisplayName("異体字（邉/邊→辺・髙→高）・空白の有無・全角半角は同じ")
        void variantsAndSpacing() {
            assertThat(CounterDocumentMatch.sameFullName("渡辺 太郎", "渡邉 太郎")).isTrue();
            assertThat(CounterDocumentMatch.sameFullName("渡辺太郎", "渡邊　太郎")).isTrue();
            assertThat(CounterDocumentMatch.sameFullName("高橋 実", "髙橋 実")).isTrue();
            assertThat(CounterDocumentMatch.sameFullName("ｶｸｳ ﾀﾛｳ", "カクウ タロウ")).isTrue();
            assertThat(CounterDocumentMatch.sameFullName("taro yamada", "TARO YAMADA")).isTrue();
        }

        @Test
        @DisplayName("姓だけ・名だけ・別の字は別人。空は偽")
        void partialOrDifferentIsNotTheSame() {
            assertThat(CounterDocumentMatch.sameFullName("渡辺", "渡邉 太郎")).isFalse();
            assertThat(CounterDocumentMatch.sameFullName("太郎", "渡邉 太郎")).isFalse();
            assertThat(CounterDocumentMatch.sameFullName("渡部 太郎", "渡邉 太郎")).isFalse();
            assertThat(CounterDocumentMatch.sameFullName("", "渡邉 太郎")).isFalse();
            assertThat(CounterDocumentMatch.sameFullName(null, null)).isFalse();
        }

        @Test
        @DisplayName("🔴 OCR が氏名の行に繋げた生年月日（和暦・西暦）は見ない —— 申告「栗 正道」は一致")
        void birthDateGluedToTheOcrNameIsIgnored() {
            assertThat(CounterDocumentMatch.sameFullName("栗 正道", "栗 正道 昭和50年01月01日生")).isTrue();
            assertThat(CounterDocumentMatch.sameFullName("栗 正道", "栗 正道 S50年1月1日")).isTrue();
            assertThat(CounterDocumentMatch.sameFullName("栗 正道", "栗 正道 １９７５年０１月０１日生")).isTrue();
            assertThat(CounterDocumentMatch.sameFullName("合成 太郎", "合成1990年1月2日 太郎")).isTrue();
            // 日付を落としても名が欠けていれば別人
            assertThat(CounterDocumentMatch.sameFullName("栗", "栗 正道 昭和50年01月01日生")).isFalse();
        }

        @Test
        @DisplayName("nameKey 自体は日付の残りを持ったまま（他の照合の道を変えない）")
        void nameKeyIsUnchanged() {
            assertThat(CounterDocumentMatch.nameKey("栗 正道 昭和50年01月01日生")).isEqualTo("栗正道昭和年月日生");
        }
    }
}
