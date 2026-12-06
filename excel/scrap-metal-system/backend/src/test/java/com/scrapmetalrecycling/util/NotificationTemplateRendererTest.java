package com.scrapmetalrecycling.util;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 通知本文テンプレートの差し込み（V39）。
 *
 * <p>守りたいのは 2 つ:</p>
 * <ol>
 *   <li><b>誰も設定を触らなければ通知は今までと 1 文字も変わらない</b> — 既定テンプレートが
 *       移行前の {@code buildSlipMessage} の出力と逐字一致すること</li>
 *   <li><b>入力データが差し込みを壊せない</b> — 品名などに {@code {…}} が入っても
 *       再解釈されず、値としてそのまま出ること</li>
 * </ol>
 */
@DisplayName("通知本文テンプレート（V39）")
class NotificationTemplateRendererTest {

    @Test
    @DisplayName("既定は Slack で「体裁が整う」5点を満たす（詰めた版で素人くさいと言われた反省）")
    void defaultTemplateUsesTheThingsThatActuallyLookGood() {
        String t = NotificationTemplateRenderer.DEFAULT_SLIP_TEMPLATE;
        String i = NotificationTemplateRenderer.DEFAULT_SLIP_ITEM_TEMPLATE;

        // 1. 値のバッジ = inline code。これが無いと伝票No/車号がラベルに埋もれる
        assertThat(t).as("伝票No をバッジにする").contains("`{伝票番号}`");
        assertThat(t).as("車号をバッジにする").contains("`{車号}`");
        // 2. 節見出しが太字である
        for (String h : new String[]{"*取引情報*", "*明細*", "*集計*"}) {
            assertThat(t).as("節見出し %s", h).contains(h);
        }
        // 3. 節と節の間に空行がある（詰めると密度だけ上がって読めない）
        assertThat(t).as("空行で節を分ける").contains("\n\n");
        // 4. 罫線が切れ目に入っている
        assertThat(t).as("罫線").contains(NotificationTemplateRenderer.LINE);
        // 5. コードブロックを使わない — Slack では灰色・小さく・低コントラストで、
        //    いちばん読ませたい明細がいちばん目立たなくなる
        assertThat(t).as("本文でコードブロックを使わない").doesNotContain("```");
        assertThat(i).as("明細でコードブロックを使わない").doesNotContain("```");
        // 金額は太字（一秒で読む対象）
        assertThat(i).as("明細の金額を太字に").contains("*¥{金額}*");
        assertThat(t).as("合計金額を太字に").contains("*¥{合計金額}*");
    }

    @Test
    @DisplayName("既定は VBA が載せていた情報を1つも落とさない")
    void defaultTemplateKeepsEveryFieldTheVbaHad() {
        String all = NotificationTemplateRenderer.DEFAULT_SLIP_TEMPLATE
                + NotificationTemplateRenderer.DEFAULT_SLIP_ITEM_TEMPLATE;
        // 単価と正味重量は一度こちらの判断で落とし、「情報が足りない」と指摘された。
        // 単価は最も入力ミスが起きる欄なので、通知から消してはいけない
        for (String key : new String[]{"{伝票番号}", "{車号}", "{顧客名}", "{取引日時}", "{入力者}",
                                        "{品名}", "{正味重量}", "{単価}", "{金額}",
                                        "{合計重量}", "{合計金額}", "{本日売上}", "{本日件数}"}) {
            assertThat(all).as("既定が %s を載せていること", key).contains(key);
        }
    }

    @Test
    @DisplayName("旧: 移行前の逐字一致（既定を作り直す前の形。参考として残す）")
    void legacyPlainStyleStillRendersIfChosen() {
        String line = "━━━━━━━━━━━━━━━";   // 旧スタイルは 15 本だった
        // 移行前の buildSlipMessage が組んでいた形。ただし末尾の "[{環境}]" は
        // 大王の指示で既定から外した（本番では常に同じ値＝ノイズ）。
        // {環境} はプレースホルダとしては残っているので、必要なら本文に足せる。
        String legacy = "本日12件目\n"
                + line + "\n"
                + "No.90142 | 仁和商事（株） 様 | 車習志野 100 あ 12-34 🆕新規\n"
                + "2026/08/07 16:46 | 四本松 誠\n"
                + line + "\n"
                + "雑線（銅率：70%）  182.5kg  ¥620  = ¥113,150\n"
                + "ピカ銅  44.0kg  ¥1,380  = ¥60,720\n"
                + "タイヤ小（14-15インチ）  8.0本  ¥150  = ¥1,200\n"
                + line + "\n"
                + "合計 226.5kg  ¥173,870\n"
                + "★本日売上 ¥486,300";

        String legacyItem = "{品名}  {正味重量}{単位}  ¥{単価}  = ¥{金額}";
        String items = String.join("\n",
                NotificationTemplateRenderer.render(
                        legacyItem,
                        Map.of("行番号", "1", "品名", "雑線（銅率：70%）",
                                "正味重量", "182.5", "単価", "620", "金額", "113,150", "単位", "kg")),
                NotificationTemplateRenderer.render(
                        legacyItem,
                        Map.of("行番号", "2", "品名", "ピカ銅",
                                "正味重量", "44.0", "単価", "1,380", "金額", "60,720", "単位", "kg")),
                NotificationTemplateRenderer.render(
                        legacyItem,
                        Map.of("行番号", "3", "品名", "タイヤ小（14-15インチ）",
                                "正味重量", "8.0", "単価", "150", "金額", "1,200", "単位", "本")));

        String legacyTpl = String.join("\n",
                "本日{本日件数}件目", line,
                "No.{伝票番号} | {顧客名} 様 | 車{車号}{新規タグ}",
                "{取引日時} | {入力者}", line, "{明細}", line,
                "合計 {合計重量}kg  ¥{合計金額}", "★本日売上 ¥{本日売上}");
        String rendered = NotificationTemplateRenderer.render(
                legacyTpl,
                Map.ofEntries(
                        Map.entry("本日件数", "12"),
                        Map.entry("伝票番号", "90142"),
                        Map.entry("顧客名", "仁和商事（株）"),
                        Map.entry("車号", "習志野 100 あ 12-34"),
                        Map.entry("新規タグ", " 🆕新規"),
                        Map.entry("取引日時", "2026/08/07 16:46"),
                        Map.entry("入力者", "四本松 誠"),
                        Map.entry("明細", items),
                        Map.entry("合計重量", "226.5"),
                        Map.entry("合計金額", "173,870"),
                        Map.entry("本日売上", "486,300")));

        assertThat(rendered).isEqualTo(legacy);
    }

    @Test
    @DisplayName("単位は品目ごとに変わる — タイヤは「本」、それ以外は「kg」")
    void unitVariesPerItem() {
        String tire = NotificationTemplateRenderer.render(
                NotificationTemplateRenderer.DEFAULT_SLIP_ITEM_TEMPLATE,
                Map.of("行番号", "1", "品名", "タイヤ大（16-17インチ）", "正味重量", "4.0",
                        "単価", "300", "金額", "1,200", "単位", "本"));
        assertThat(tire).isEqualTo("*1. タイヤ大（16-17インチ）*\n　4.0本 × ¥300 = *¥1,200*");
        assertThat(tire).doesNotContain("kg");
    }

    @Test
    @DisplayName("既定の単位は kg — V40 以前の明細（単位を持たない）は見た目が変わらない")
    void unknownUnitFallsBackToKg() {
        assertThat(NotificationTemplateRenderer.DEFAULT_UNIT).isEqualTo("kg");
        // 単位が kg のときの出力は、単位列が無かった頃と逐字一致する
        assertThat(NotificationTemplateRenderer.render(
                NotificationTemplateRenderer.DEFAULT_SLIP_ITEM_TEMPLATE,
                Map.of("行番号", "1", "品名", "鉄くず", "正味重量", "100.0", "単価", "40", "金額", "4,000",
                        "単位", NotificationTemplateRenderer.DEFAULT_UNIT)))
                .isEqualTo("*1. 鉄くず*\n　100.0kg × ¥40 = *¥4,000*");
    }

    @Test
    @DisplayName("桁揃え: 全角は幅2で数える（文字数で数えると日本語の列がずれる）")
    void paddingCountsFullWidthAsTwo() {
        // 「ピカ銅」は3文字だが表示幅6。幅10なら空白4つで埋まる
        assertThat(NotificationTemplateRenderer.pad("ピカ銅", "10")).isEqualTo("ピカ銅    ");
        assertThat(NotificationTemplateRenderer.displayWidth("ピカ銅")).isEqualTo(6);
        // ASCII は幅1
        assertThat(NotificationTemplateRenderer.pad("abc", "6")).isEqualTo("abc   ");
        // 混在
        assertThat(NotificationTemplateRenderer.displayWidth("タイヤ14")).isEqualTo(8);
    }

    @Test
    @DisplayName("桁揃え: 絵文字はコードポイントで数える（サロゲートペアで幅が狂わない）")
    void paddingHandlesSurrogatePairs() {
        // 🆕 は Java の char 2つぶんだが、表示幅は 2（4 ではない）
        assertThat(NotificationTemplateRenderer.displayWidth("🆕")).isEqualTo(2);
        assertThat(NotificationTemplateRenderer.displayWidth("新規🆕")).isEqualTo(6);
    }

    @Test
    @DisplayName("桁揃え: > は右寄せ（金額の桁を揃える）")
    void paddingRightAligns() {
        assertThat(NotificationTemplateRenderer.pad("1,200", ">9")).isEqualTo("    1,200");
        assertThat(NotificationTemplateRenderer.pad("113,150", ">9")).isEqualTo("  113,150");
    }

    @Test
    @DisplayName("桁揃え: 幅を超える値は切り詰めない（金額を黙って削らない）")
    void paddingNeverTruncates() {
        assertThat(NotificationTemplateRenderer.pad("1,234,567", ">5")).isEqualTo("1,234,567");
        assertThat(NotificationTemplateRenderer.pad("タイヤ小（14-15インチ）", "4"))
                .isEqualTo("タイヤ小（14-15インチ）");
    }

    @Test
    @DisplayName("桁揃え: 読めない指定は無視する（打ち間違いで本文を壊さない）")
    void paddingIgnoresBadSpec() {
        assertThat(NotificationTemplateRenderer.pad("値", "abc")).isEqualTo("値");
        assertThat(NotificationTemplateRenderer.pad("値", "")).isEqualTo("値");
        assertThat(NotificationTemplateRenderer.pad("値", null)).isEqualTo("値");
        assertThat(NotificationTemplateRenderer.render("[{x:zz}]", Map.of("x", "v"))).isEqualTo("[v]");
    }

    @Test
    @DisplayName("桁揃え: テンプレートから使うと列が揃う")
    void paddingAlignsColumnsInTemplate() {
        String tpl = "{品名:22}{正味重量:>6}{単位}  ¥{金額:>9}";
        String a = NotificationTemplateRenderer.render(tpl,
                Map.of("品名", "雑線（銅率：70%）", "正味重量", "182.5", "単位", "kg", "金額", "113,150"));
        String b = NotificationTemplateRenderer.render(tpl,
                Map.of("品名", "ピカ銅", "正味重量", "44.0", "単位", "kg", "金額", "60,720"));
        // 「¥」の位置＝表示幅が両行で一致していれば、等幅表示で縦が揃う
        assertThat(NotificationTemplateRenderer.displayWidth(a.substring(0, a.indexOf('¥'))))
                .isEqualTo(NotificationTemplateRenderer.displayWidth(b.substring(0, b.indexOf('¥'))));
    }

    // ══════════════ 既製テンプレート（プリセット）══════════════

    /** サンプル値。品名の長さが極端に違う3行で、桁揃えが本当に効くか見る。 */
    private static java.util.List<Map<String, String>> sampleItems() {
        return java.util.List.of(
                Map.of("行番号", "1", "品名", "雑線（銅率：70%）", "正味重量", "182.5",
                        "単位", "kg", "単価", "620", "金額", "113,150"),
                Map.of("行番号", "2", "品名", "ピカ銅", "正味重量", "44.0",
                        "単位", "kg", "単価", "1,380", "金額", "60,720"),
                Map.of("行番号", "3", "品名", "タイヤ小（14-15インチ）", "正味重量", "8.0",
                        "単位", "本", "単価", "150", "金額", "1,200"));
    }

    private static String renderPreset(NotificationTemplateRenderer.Preset p) {
        StringBuilder items = new StringBuilder();
        for (Map<String, String> it : sampleItems()) {
            if (items.length() > 0) items.append("\n");
            items.append(NotificationTemplateRenderer.render(p.itemTemplate(), it));
        }
        return NotificationTemplateRenderer.render(p.bodyTemplate(), Map.ofEntries(
                Map.entry("本日件数", "12"), Map.entry("伝票番号", "90142"),
                Map.entry("会社名", "仁和商事株式会社"), Map.entry("取引日", "2026/08/07"),
                Map.entry("顧客名", "仁和商事（株）"), Map.entry("車号", "習志野 100 あ 12-34"),
                Map.entry("新規タグ", " 🆕新規"), Map.entry("取引日時", "2026/08/07 22:08"),
                Map.entry("入力者", "四本松 誠"), Map.entry("明細", items.toString()),
                Map.entry("合計重量", "234.5"), Map.entry("合計金額", "175,070"),
                Map.entry("本日売上", "486,300"), Map.entry("環境", "Web")));
    }

    @Test
    @DisplayName("プリセット: 存在しない桁揃え記法を使っていない（使うと行が丸ごと素通しになる）")
    void presetsUseOnlySupportedPaddingSyntax() {
        // 対応しているのは {名前:16}（左寄せ）と {名前:>9}（右寄せ）だけ。
        // {名前:<12} のような書き方は置換されず、本文に生のまま出てしまう
        for (var p : NotificationTemplateRenderer.PRESETS) {
            for (String tpl : new String[]{p.bodyTemplate(), p.itemTemplate()}) {
                java.util.regex.Matcher m = java.util.regex.Pattern
                        .compile("\\{[^{}]*:([^{}]*)\\}").matcher(tpl);
                while (m.find()) {
                    assertThat(m.group(1))
                            .as("%s の桁揃え指定 '%s' は 数字 か >数字 のみ", p.key(), m.group(1))
                            .matches(">?\\d+");
                }
            }
        }
    }

    @Test
    @DisplayName("プリセット: 未知のプレースホルダが残らない（打ち間違いがそのまま送信される）")
    void presetsLeaveNoUnresolvedPlaceholder() {
        for (var p : NotificationTemplateRenderer.PRESETS) {
            assertThat(renderPreset(p))
                    .as("%s に未解決のプレースホルダが残っている", p.key())
                    .doesNotContain("{").doesNotContain("}");
        }
    }

    @Test
    @DisplayName("プリセット: {新規タグ} が空でも区切り記号が宙に浮かない")
    void presetsSurviveEmptyNewTag() {
        for (var p : NotificationTemplateRenderer.PRESETS) {
            String out = NotificationTemplateRenderer.render(p.bodyTemplate(), Map.ofEntries(
                    Map.entry("本日件数", "3"), Map.entry("伝票番号", "90143"),
                    Map.entry("会社名", "仁和商事株式会社"), Map.entry("取引日", "2026/08/07"),
                    Map.entry("顧客名", "山田金属"), Map.entry("車号", "袖ヶ浦 800 す 9-88"),
                    Map.entry("新規タグ", ""), Map.entry("取引日時", "2026/08/07 09:04"),
                    Map.entry("入力者", "渡辺 健"), Map.entry("明細", "  1,000  鉄くず"),
                    Map.entry("合計重量", "10.0"), Map.entry("合計金額", "1,000"),
                    Map.entry("本日売上", "5,000"), Map.entry("環境", "Web")));
            for (String line : out.split("\n")) {
                assertThat(line.stripTrailing())
                        .as("%s: 行末に区切り記号が残っている → '%s'", p.key(), line)
                        .doesNotEndWith("・").doesNotEndWith("|").doesNotEndWith("　");
            }
        }
    }

    @Test
    @DisplayName("プリセット: コードブロックを使わない（灰色・小さく・低コントラストで明細が沈む）")
    void presetsAvoidCodeBlocks() {
        for (var p : NotificationTemplateRenderer.PRESETS) {
            assertThat(p.bodyTemplate()).as("%s の本文", p.key()).doesNotContain("```");
            assertThat(p.itemTemplate()).as("%s の明細", p.key()).doesNotContain("```");
        }
    }

    /** テンプレート文字列が実際に使っているプレースホルダ名（桁揃え指定は除く）。 */
    private static java.util.Set<String> usedPlaceholders(String template) {
        java.util.Set<String> keys = new java.util.LinkedHashSet<>();
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("\\{([^{}:]+)(?::[^{}]*)?\\}").matcher(template);
        while (m.find()) keys.add(m.group(1));
        return keys;
    }

    @Test
    @DisplayName("値に含まれる {…} は再解釈されない（品名が差し込みを乗っ取れない）")
    void valuesAreNotReinterpreted() {
        String out = NotificationTemplateRenderer.render(
                "品名={品名} 金額={金額}",
                Map.of("品名", "雑線{金額}", "金額", "1,000"));

        // 品名の中の {金額} は値のまま。差し込まれてはいけない
        assertThat(out).isEqualTo("品名=雑線{金額} 金額=1,000");
    }

    @Test
    @DisplayName("知らないプレースホルダはそのまま残す（打ち間違いを黙って消さない）")
    void unknownPlaceholderIsKept() {
        String out = NotificationTemplateRenderer.render("{顧客名} / {顧客明}", Map.of("顧客名", "仁和商事"));

        assertThat(out).isEqualTo("仁和商事 / {顧客明}");
    }

    @Test
    @DisplayName("閉じ括弧の無い { は素通しする（本文が途中で切れない）")
    void unclosedBraceIsPassedThrough() {
        assertThat(NotificationTemplateRenderer.render("合計 {金額", Map.of("金額", "100")))
                .isEqualTo("合計 {金額");
    }

    @Test
    @DisplayName("null 値は空文字として差し込む")
    void nullValueBecomesEmpty() {
        Map<String, String> v = new java.util.HashMap<>();
        v.put("備考", null);
        assertThat(NotificationTemplateRenderer.render("[{備考}]", v)).isEqualTo("[]");
    }

    @Test
    @DisplayName("未設定（null / 空白のみ）は既定へ落ちる")
    void blankTemplateFallsBackToDefault() {
        String def = "DEFAULT";
        assertThat(NotificationTemplateRenderer.orDefault(null, def)).isEqualTo(def);
        assertThat(NotificationTemplateRenderer.orDefault("", def)).isEqualTo(def);
        assertThat(NotificationTemplateRenderer.orDefault("   \n ", def)).isEqualTo(def);
        assertThat(NotificationTemplateRenderer.orDefault("独自", def)).isEqualTo("独自");
    }

    @Test
    @DisplayName("画面ガイドのプレースホルダ一覧が、既定テンプレートで実際に使われているものを網羅する")
    void guideListsEveryPlaceholderUsedByDefaults() {
        // 逆向き（既定が使っているのにガイドに無い）を禁じる。
        // ガイドに無いものを既定が使っていると、「消したら何が出なくなるのか」が
        // 画面から読み取れなくなる。
        //
        // ガイドにあるが既定では使っていないものは<b>許す</b> — {行番号} や {環境} のように
        // 「使いたい人だけ足す」プレースホルダがあるため（{環境} は本番でノイズになるので既定から外した）。
        for (String key : usedPlaceholders(NotificationTemplateRenderer.DEFAULT_SLIP_TEMPLATE)) {
            assertThat(NotificationTemplateRenderer.SLIP_PLACEHOLDERS)
                    .as("既定本文が使う {%s} がガイドに載っていること", key).containsKey(key);
        }
        for (String key : usedPlaceholders(NotificationTemplateRenderer.DEFAULT_SLIP_ITEM_TEMPLATE)) {
            assertThat(NotificationTemplateRenderer.ITEM_PLACEHOLDERS)
                    .as("既定明細が使う {%s} がガイドに載っていること", key).containsKey(key);
        }
    }
}
