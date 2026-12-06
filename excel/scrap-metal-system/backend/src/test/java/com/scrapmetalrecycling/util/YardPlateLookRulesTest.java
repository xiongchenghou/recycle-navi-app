package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.YardPlateLookRules.Answer;
import com.scrapmetalrecycling.util.YardPlateLookRules.Kind;
import com.scrapmetalrecycling.util.YardPlateLookRules.Read;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 番号・地名は全部架空。 */
@DisplayName("「看车牌」の判断（主＝車頭 2 号・補助＝車尾 6 号）")
class YardPlateLookRulesTest {
    private static final YardScaleRules.Detail A = new YardScaleRules.Detail("湘南", "330", "す");
    private static final YardScaleRules.Detail B = new YardScaleRules.Detail("横浜", "100", "あ");

    private static Read full(int ch, String serial) { return new Read(ch, serial, "湘南", "330", "す", null); }
    private static Read no(int ch, String serial) { return new Read(ch, serial, null, null, null, null); }
    private static Read kana(int ch, String serial) { return new Read(ch, serial, null, null, "す", null); }
    private static Read part(int ch, String partial) { return new Read(ch, null, null, null, null, partial); }
    private static Read blank(int ch) { return new Read(ch, null, null, null, null, null); }

    private static Answer ask(List<Read> primary, List<Read> sub, YardScaleRules.Detail... past) {
        return YardPlateLookRules.answer(YardPlateLookRules.decide(primary, sub), List.of(past));
    }

    @Test
    void 主の二枚で四要素が揃えば_それで足りる() {
        Answer a = ask(List.of(full(2, "1234"), full(2, "1234")), List.of());
        assertThat(a.kind()).isEqualTo(Kind.FULL);
        assertThat(List.of(a.plateNo(), a.region(), a.classNo(), a.kana())).containsExactly("1234", "湘南", "330", "す");
        assertThat(a.single()).isFalse();
        assertThat(a.enough()).isTrue();
    }

    @Test
    void 主が一枚だけなら_補助の同じ番号が裏づけになる() {
        Answer a = ask(List.of(full(2, "1234")), List.of(full(6, "1234")));
        assertThat(a.kind()).isEqualTo(Kind.FULL);
        assertThat(a.enough()).isTrue();
        assertThat(ask(List.of(full(2, "1234")), List.of(part(6, "?234"))).single()).as("欠けた読みも番号の裏づけ").isFalse();
    }

    @Test
    void 主が一枚だけ_補助が読めないなら_見比べてもらう() {
        Answer a = ask(List.of(full(2, "1234")), List.of(blank(6)));
        assertThat(a.kind()).isEqualTo(Kind.PART);
        assertThat(a.single()).isTrue();
        assertThat(a.enough()).isFalse();
        assertThat(a.plateNo()).isEqualTo("1234");
        assertThat(a.region()).as("1 枚だけの詳細は出さない").isNull();
    }

    @Test
    void 補助の違う番号は主へ混ざらない() {
        Answer a = ask(List.of(full(2, "1234"), full(2, "1234")), List.of(full(6, "5678")));
        assertThat(a.kind()).as("補助 1 枚の違いは主を割らない").isEqualTo(Kind.FULL);
        assertThat(a.plateNo()).isEqualTo("1234");
        // 補助の反対の欠けた読みも、主の票にしない
        assertThat(ask(List.of(full(2, "1234"), full(2, "1234")), List.of(part(6, "?679"), part(6, "?679"))).kind()).isEqualTo(Kind.FULL);
    }

    @Test
    void 二台が違う番号で揃ったら_主を答えにして補助の番号も見せる_終わらせない() {
        Answer a = ask(List.of(full(2, "1234"), full(2, "1234")), List.of(full(6, "5678"), full(6, "5678")));
        assertThat(a.kind()).isEqualTo(Kind.SPLIT);
        assertThat(a.plateNo()).isEqualTo("1234");
        assertThat(a.other()).isEqualTo("5678");
        assertThat(a.enough()).isFalse();
    }

    @Test
    void 主が一枚だけで_補助が別の番号で揃ったら決めない() {
        Answer a = ask(List.of(full(2, "1234")), List.of(full(6, "5678"), full(6, "5678")));
        assertThat(a.kind()).isEqualTo(Kind.UNSURE);
        assertThat(a.plateNo()).isNull();
        // 補助も 1 枚なら揃っていない → 主の 1 枚を見比べてもらう
        assertThat(ask(List.of(full(2, "1234")), List.of(full(6, "5678"))).plateNo()).isEqualTo("1234");
    }

    @Test
    void 主が割れたら_補助が揃っても決めない() {
        Answer a = ask(List.of(no(2, "1234"), no(2, "7234")), List.of(full(6, "1234"), full(6, "1234")));
        assertThat(a.kind()).isEqualTo(Kind.UNSURE);
        assertThat(a.plateNo()).isNull();
    }

    @Test
    void 主が番号を読めないときだけ_補助で決める() {
        Answer a = ask(List.of(blank(2)), List.of(full(6, "1234"), full(6, "1234")));
        assertThat(a.kind()).isEqualTo(Kind.FULL);
        // 主の欠けた読みは、そのときも賛成・反対の票
        assertThat(ask(List.of(part(2, "?234")), List.of(full(6, "1234"))).single()).isFalse();
        assertThat(ask(List.of(part(2, "?679")), List.of(full(6, "1234"))).kind()).isEqualTo(Kind.UNSURE);
        assertThat(ask(List.of(), List.of(full(6, "1234"), full(6, "5678"))).kind()).isEqualTo(Kind.UNSURE);
    }

    @Test
    void 何も読めなければ_なし() {
        assertThat(ask(List.of(), List.of()).kind()).isEqualTo(Kind.NONE);
        assertThat(ask(List.of(blank(2), part(2, "?234")), List.of(blank(6))).kind()).isEqualTo(Kind.NONE);
    }

    @Test
    void 読めた要素は_全部そろわなくても出す() {
        Answer a = ask(List.of(kana(2, "1234"), kana(2, "1234")), List.of());
        assertThat(a.kind()).isEqualTo(Kind.PART);
        assertThat(a.kana()).isEqualTo("す");
        assertThat(a.region()).isNull();
        assertThat(a.enough()).isFalse();
    }

    @Test
    void 番号とかなが揃えば_過去の伝票で補う_補った答えでは撮るのを止めない() {
        Answer a = ask(List.of(kana(2, "1234"), kana(2, "1234")), List.of(), A, B);
        assertThat(a.kind()).isEqualTo(Kind.FULL);
        assertThat(List.of(a.region(), a.classNo(), a.kana())).containsExactly("湘南", "330", "す");
        assertThat(a.fromHistory()).isTrue();
        assertThat(a.enough()).isFalse();
    }

    @Test
    void 過去の伝票のどれとも違えば_違うと言う_値は見えたまま() {
        Answer a = ask(List.of(full(2, "1234"), full(2, "1234")), List.of(), B);
        assertThat(a.kind()).isEqualTo(Kind.FULL);
        assertThat(a.differs()).isTrue();
        assertThat(a.region()).isEqualTo("湘南");
        assertThat(a.enough()).isFalse();
        assertThat(ask(List.of(full(2, "1234"), full(2, "1234")), List.of(), B, A).differs()).isFalse();
    }

    @Test
    void 二台が違うときは_過去の伝票で全部そろっても_割れたまま() {
        Answer a = ask(List.of(kana(2, "1234"), kana(2, "1234")), List.of(full(6, "5678"), full(6, "5678")), A);
        assertThat(a.kind()).isEqualTo(Kind.SPLIT);
        assertThat(a.enough()).isFalse();
    }
}
