package com.scrapmetalrecycling.util;

import com.scrapmetalrecycling.util.CorporateContactDecision.Action;
import com.scrapmetalrecycling.util.CorporateContactDecision.Existing;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 法人の担当者を名簿へ残すかどうか（便5）。
 *
 * <p>⚠️ <b>@Nested を使わない</b> —— この仓库では中身が 1 例も走らない（2026-09-20 実測）。</p>
 */
@DisplayName("CorporateContactDecision — 今日は誰が来たかを残す判断")
class CorporateContactDecisionTest {

    private static final LocalDate B1 = LocalDate.of(1980, 5, 3);
    private static final LocalDate B2 = LocalDate.of(1975, 11, 20);

    @Test
    @DisplayName("🔴 証明書の旧字体「髙田」と名簿の新字体「高田」は同じ人（重複の担当者を作らない・Q-20261009-05 D）")
    void 旧字体と新字体は同じ人() {
        var roster = List.of(new CorporateContactDecision.Existing(72L, "高田 裕一", B1));
        var d = CorporateContactDecision.decide(true, "髙田 裕一", B1, roster);
        assertThat(d.action()).isEqualTo(Action.MATCH);
        assertThat(d.contactId()).isEqualTo(72L);
        // 本当に違う姓（高木）は別人のまま
        assertThat(CorporateContactDecision.decide(true, "高木 裕一", B1, roster).contactId()).isNull();
    }

    @Test
    @DisplayName("個人客では名簿を使わない —— 証明書は本人の物")
    void 個人客は対象外() {
        var d = CorporateContactDecision.decide(false, "田中 太郎", B1, List.of());
        assertThat(d.action()).isEqualTo(Action.NOT_CORPORATE);
        assertThat(d.contactId()).isNull();
    }

    @Test
    @DisplayName("🔴 名前が読めていないなら作らない —— 名無しの担当者は台帳で役に立たない")
    void 氏名が読めていなければ作らない() {
        assertThat(CorporateContactDecision.decide(true, null, B1, List.of()).action())
                .isEqualTo(Action.NO_IDENTITY);
        assertThat(CorporateContactDecision.decide(true, "", B1, List.of()).action())
                .isEqualTo(Action.NO_IDENTITY);
        assertThat(CorporateContactDecision.decide(true, "   ", B1, List.of()).action())
                .isEqualTo(Action.NO_IDENTITY);
    }

    @Test
    @DisplayName("名簿が空なら新しい担当者として登録する（1 回目）")
    void 名簿が空なら作る() {
        var d = CorporateContactDecision.decide(true, "山田 花子", B1, List.of());
        assertThat(d.action()).isEqualTo(Action.CREATE);
        assertThat(d.contactId()).isNull();
    }

    @Test
    @DisplayName("氏名も生年月日も一致すれば同じ人（2 回目からは訊かない）")
    void 氏名と生年月日が一致すれば同じ人() {
        var d = CorporateContactDecision.decide(true, "山田 花子", B1,
                List.of(new Existing(7L, "山田 花子", B1), new Existing(8L, "鈴木 一郎", B2)));
        assertThat(d.action()).isEqualTo(Action.MATCH);
        assertThat(d.contactId()).isEqualTo(7L);
    }

    @Test
    @DisplayName("🔴 同姓同名でも生年月日が違えば別人 —— 同じ行に上書きしない")
    void 同姓同名で生年月日が違えば別人() {
        var d = CorporateContactDecision.decide(true, "山田 花子", B1,
                List.of(new Existing(7L, "山田 花子", B2)));
        assertThat(d.action()).isEqualTo(Action.CREATE);
        assertThat(d.reason()).contains("生年月日が違う");
    }

    @Test
    @DisplayName("片方に生年月日が無ければ、氏名の一致で同じ人とみなす")
    void 生年月日が片方に無いときは氏名で寄せる() {
        var d = CorporateContactDecision.decide(true, "山田 花子", B1,
                List.of(new Existing(7L, "山田 花子", null)));
        assertThat(d.action()).isEqualTo(Action.MATCH);
        assertThat(d.contactId()).isEqualTo(7L);
    }

    @Test
    @DisplayName("🔴 同姓が複数居たら黙って 1 人目を選ばない —— 操作員に訊く")
    void 同姓が複数なら決めない() {
        var d = CorporateContactDecision.decide(true, "山田 花子", null,
                List.of(new Existing(7L, "山田 花子", null), new Existing(9L, "山田 花子", B2)));
        assertThat(d.action()).isEqualTo(Action.AMBIGUOUS);
        assertThat(d.contactId()).isNull();
        assertThat(d.candidates()).containsExactlyInAnyOrder(7L, 9L);
    }

    @Test
    @DisplayName("氏名も生年月日も同じ人が 2 人居る（名簿が既に壊れている）ときも決めない")
    void 完全一致が複数なら決めない() {
        var d = CorporateContactDecision.decide(true, "山田 花子", B1,
                List.of(new Existing(7L, "山田 花子", B1), new Existing(9L, "山田 花子", B1)));
        assertThat(d.action()).isEqualTo(Action.AMBIGUOUS);
        assertThat(d.candidates()).containsExactlyInAnyOrder(7L, 9L);
    }

    @Test
    @DisplayName("表記ゆれを吸収する —— 全角空白・半角空白・姓名の間隔は同じ人")
    void 表記ゆれを吸収する() {
        var roster = List.of(new Existing(7L, "山田　花子", B1));
        assertThat(CorporateContactDecision.decide(true, "山田 花子", B1, roster).action())
                .isEqualTo(Action.MATCH);
        assertThat(CorporateContactDecision.decide(true, "山田花子", B1, roster).action())
                .isEqualTo(Action.MATCH);
    }

    @Test
    @DisplayName("別人なら名簿に居ても新規（1 社に複数の運転手）")
    void 別の運転手は新規() {
        var d = CorporateContactDecision.decide(true, "佐藤 次郎", B2,
                List.of(new Existing(7L, "山田 花子", B1)));
        assertThat(d.action()).isEqualTo(Action.CREATE);
    }

    @Test
    @DisplayName("名簿が null でも落ちない（新しい法人は名簿そのものが無い）")
    void 名簿がnullでも落ちない() {
        assertThat(CorporateContactDecision.decide(true, "山田 花子", B1, null).action())
                .isEqualTo(Action.CREATE);
    }

    @Test
    @DisplayName("どの結末にも理由が付く —— PC の画面に「なぜそう決めたか」を出すため")
    void 全ての結末に理由がある() {
        List<CorporateContactDecision.Decision> all = List.of(
                CorporateContactDecision.decide(false, "田中", B1, List.of()),
                CorporateContactDecision.decide(true, null, B1, List.of()),
                CorporateContactDecision.decide(true, "新人", B1, List.of()),
                CorporateContactDecision.decide(true, "山田 花子", B1, List.of(new Existing(7L, "山田 花子", B1))),
                CorporateContactDecision.decide(true, "山田 花子", null,
                        List.of(new Existing(7L, "山田 花子", null), new Existing(9L, "山田 花子", B2))));
        assertThat(all).allSatisfy(d ->
                assertThat(d.reason()).as("%s", d.action()).isNotBlank());
    }

    @Test
    @DisplayName("重複の決め打ち: 収起していない人 → 最近来た人 → 先に登録された人（2026-10-31 受付を止めない）")
    void 重複の決め打ち() {
        var d1 = LocalDate.of(2026, 10, 1);
        var d2 = LocalDate.of(2026, 10, 20);
        assertThat(CorporateContactDecision.prefer(List.of(
                new CorporateContactDecision.Seen(5L, false, d1),
                new CorporateContactDecision.Seen(9L, false, d2)))).isEqualTo(9L);
        // 最近来ていても収起した行は後回し
        assertThat(CorporateContactDecision.prefer(List.of(
                new CorporateContactDecision.Seen(5L, false, d1),
                new CorporateContactDecision.Seen(9L, true, d2)))).isEqualTo(5L);
        // 一度も来ていない行は来た行より後、同じなら古い id
        assertThat(CorporateContactDecision.prefer(List.of(
                new CorporateContactDecision.Seen(7L, false, null),
                new CorporateContactDecision.Seen(8L, false, null),
                new CorporateContactDecision.Seen(9L, false, d1)))).isEqualTo(9L);
        assertThat(CorporateContactDecision.prefer(List.of(
                new CorporateContactDecision.Seen(8L, false, null),
                new CorporateContactDecision.Seen(7L, false, null)))).isEqualTo(7L);
    }
}
