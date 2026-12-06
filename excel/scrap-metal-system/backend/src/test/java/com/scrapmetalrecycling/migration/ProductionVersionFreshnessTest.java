package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 🔴 <b>「本番は V◯◯」が古くなったまま緑で居座るのを止める</b>（2026-09-20）。
 *
 * <h2>なぜ要るか</h2>
 *
 * <p>{@link MigrationVersionRegistryTest} にも本番版の検査は在るが、
 * <b>その行に「実測」という語が在るか</b>しか見ていない。
 * 「本番は V107（2026-09-18 に実測）…発布前に必ず自分で実測すること」という行は、
 * 中の番号がどれだけ古くなっても<b>永久に緑</b>になる。実際 2026-09-18〜20 の 2 日で
 * 本番は V107 → V110 へ進み、3 つの文書が古いまま残っていた。</p>
 *
 * <p>さらに悪いことに、<b>版番号を名指しで検索すると漏れる</b>。
 * 2026-09-20 に「V107 を探して直す」とやった結果、<b>V109 と書いてあった
 * {@code README.md} だけが取り残された</b>。探すべきは「特定の番号」ではなく
 * 「<b>本番の版を名乗っている行</b>」すべて。この検査はそちらを数える。</p>
 *
 * <h2>3 つの判定（2 つは時計に依存しない）</h2>
 *
 * <ol>
 *   <li><b>日付が在るか</b> —— 測った日を書いていない主張は検証できない</li>
 *   <li><b>互いに一致しているか</b> —— 1 つ直して他を忘れる、という実際に 2 回起きた形。
 *       <b>時計に依存しない</b>ので、放っておいて赤くなることがない</li>
 *   <li><b>配布記録より新しいか</b> —— {@code docs/RELEASES.md} に自分の主張より新しい便が
 *       記録されているなら、その主張は<b>証拠つきで古い</b>。これも時計に依存しない</li>
 *   <li><b>新鮮か</b> —— 上 3 つを抜けても、誰も何も記録しないまま日が経つ場合が在る。
 *       最後はこれで止める（{@link #MAX_AGE_DAYS} 日）</li>
 * </ol>
 *
 * <p>🔴 2026-12-07（流水線の修理・大王「先修再推进」）: 4 番目は<b>時計で赤くなる</b>ため、
 * 12-07 0 時に触っていない main を赤くして撤回の配布を止めた。以後 4 番目は
 * <b>{@code -Dfreshness.clock=true} を付けた時だけ</b>走る（毎日の定時ジョブ用・PR と main の必須検査では走らない）。
 * 1〜3 番目は時計に依存しないので従来どおり毎回走る。</p>
 *
 * <p>⚠️ 4 番目だけは<b>時計で赤くなる</b>。触っていない PR が突然赤くなり得るので、
 * 失敗文には「何をすれば緑に戻るか」を必ず書く。直し方は 2 つだけ ——
 * <b>本番を実測して日付ごと書き直す</b>か、その行が過去の話なら
 * <b>履歴の印</b>（{@code 当時} / {@code 過去} / {@code 記録時点} など）を付ける。</p>
 *
 * <p>⚠️ {@code docs/RELEASES.md} は<b>流水帳</b>なので走査に入れない ——
 * あそこの「本番は V103 のまま」は当時の記録であって、いまの主張ではない。</p>
 */
@DisplayName("本番の版の主張: 日付・一致・配布記録との前後・新鮮さ")
class ProductionVersionFreshnessTest {

    /** surefire はモジュールの basedir（= backend/）で走る */
    private static final Path MODULE_DIR = Path.of("").toAbsolutePath();
    /** backend/ の親 = excel/scrap-metal-system（文書が置いてある層） */
    private static final Path DOC_ROOT = MODULE_DIR.getParent();

    /**
     * 🔴 <b>時計で赤くなる唯一の閾値。</b>本番は日に何便も出る日が在るので短くしたいが、
     * 短すぎると<b>触っていない PR が巻き添えで赤くなる</b>。
     * 赤くなったときの直し方は失敗文に書いてある。
     */
    static final int MAX_AGE_DAYS = -1;

    /** 本番は Asia/Tokyo で回っている。CI は UTC なので<b>必ずゾーンを書く</b> */
    private static final ZoneId ZONE = ZoneId.of("Asia/Tokyo");

    /**
     * 「本番は V◯◯」。`本番は V110` / `本番は **V110**` / `リポジトリは V111 / 本番は V110` を拾う。
     * 🔴 <b>中文の書き方も拾う</b>（`生产 = V111` / `生产 2026-09-20 … 实测为 **V111**`）—— 日本語しか見ていなかったため、
     * SKILL-database・SKILL-deployment の「生产 = V111」が 09-20 から 09-27 まで 1 週間、誰にも気づかれずに残った。
     */
    static final Pattern CLAIM = Pattern.compile(
            "(?:本番は\\s*/?\\s*\\**|生产\\s*[=＝]\\s*\\**|生产[^\\n]{0,60}?实测为\\s*\\**)V(\\d+)");
    private static final Pattern DATE = Pattern.compile("(20\\d{2})-(\\d{2})-(\\d{2})");
    /** 配布記録の見出し `## ⬛ 2026-09-19 …`（`2026-09-19〜20` のような範囲でも頭の日付が取れる） */
    private static final Pattern RELEASE_HEADING = Pattern.compile("^##\\s*⬛\\s*(20\\d{2}-\\d{2}-\\d{2})");

    /**
     * 「これは過去の話」と地の文で名乗っている印。
     * ⚠️ {@code 実測} を入れてはいけない —— <b>いまの主張こそ</b>その語を持つ
     * （既存の検査がこれを混ぜていたせいで、古い主張が永久に緑だった）。
     */
    private static final List<String> HISTORICAL_MARKERS = List.of(
            "過去", "当時", "当时", "記録時点", "古い", "历史快照", "非当前事实", "履歴", "もう本番ではない");

    private record Claim(Path doc, int line, int version, LocalDate measuredOn, String text) {
        String where() { return doc.getFileName() + ":" + line; }
    }

    /** 走査対象。<b>流水帳（RELEASES.md）は入れない</b> */
    private List<Path> operationalDocs() throws IOException {
        List<Path> docs = new ArrayList<>();
        docs.add(DOC_ROOT.resolve("CLAUDE.md"));
        docs.add(DOC_ROOT.resolve("README.md"));
        Path skills = DOC_ROOT.resolve("skills");
        if (Files.isDirectory(skills)) {
            try (Stream<Path> s = Files.list(skills)) {
                s.filter(p -> p.getFileName().toString().endsWith(".md")).sorted().forEach(docs::add);
            }
        }
        return docs.stream().filter(Files::exists).toList();
    }

    private List<Claim> currentClaims() throws IOException {
        List<Claim> claims = new ArrayList<>();
        for (Path doc : operationalDocs()) {
            List<String> lines = Files.readAllLines(doc, StandardCharsets.UTF_8);
            for (int i = 0; i < lines.size(); i++) {
                String line = lines.get(i);
                if (HISTORICAL_MARKERS.stream().anyMatch(line::contains)) continue;
                Matcher m = CLAIM.matcher(line);
                if (!m.find()) continue;
                Matcher d = DATE.matcher(line);
                LocalDate on = d.find()
                        ? LocalDate.of(Integer.parseInt(d.group(1)),
                                       Integer.parseInt(d.group(2)),
                                       Integer.parseInt(d.group(3)))
                        : null;
                claims.add(new Claim(doc, i + 1, Integer.parseInt(m.group(1)), on, line));
            }
        }
        return claims;
    }

    @Test
    @DisplayName("陽性対照: 本番の版を名乗っている行を実際に拾えている")
    void weActuallyFindTheClaims() throws IOException {
        // 🔴 0 件のまま下の検査を走らせると「全部一致」も「全部新鮮」も
        //    <b>空振りで緑</b>になる（`zero-data-turns-count-checks-all-green`）
        List<Claim> claims = currentClaims();
        assertThat(claims)
                .as("本番の版を名乗る行が 1 つも見つからない —— 文言を変えたなら CLAIM の正規表現も直すこと")
                .hasSizeGreaterThanOrEqualTo(2);
        assertThat(claims).allSatisfy(c ->
                assertThat(c.version()).as(c.where() + " の版番号").isGreaterThan(0));
    }

    @Test
    @DisplayName("🔴 本番の版を名乗るなら、測った日を同じ行に書く")
    void everyClaimCarriesTheDayItWasMeasured() throws IOException {
        List<String> undated = currentClaims().stream()
                .filter(c -> c.measuredOn() == null)
                .map(c -> c.where() + " が「本番は V" + c.version()
                        + "」と名乗っているのに、測った日（YYYY-MM-DD）が同じ行に無い")
                .toList();
        assertThat(undated)
                .as("日付の無い主張は検証できない。実測して日付ごと書くか、過去の話なら履歴の印を付ける")
                .isEmpty();
    }

    @Test
    @DisplayName("🔴 文書どうしで食い違わない（1 つ直して他を忘れる形を止める・時計に依存しない）")
    void allDocumentsAgreeOnTheProductionVersion() throws IOException {
        List<Claim> claims = currentClaims();
        List<Integer> versions = claims.stream().map(Claim::version).distinct().sorted().toList();
        if (versions.size() > 1) {
            Claim newest = claims.stream()
                    .filter(c -> c.measuredOn() != null)
                    .max(Comparator.comparing(Claim::measuredOn))
                    .orElse(claims.get(0));
            String detail = claims.stream()
                    .map(c -> "    " + c.where() + " → V" + c.version()
                            + "（" + (c.measuredOn() == null ? "日付なし" : c.measuredOn()) + "）")
                    .reduce("", (a, b) -> a + "\n" + b);
            assertThat(versions).as(
                    "本番の版が文書ごとに食い違っている。いちばん新しい実測は "
                            + newest.where() + " の V" + newest.version()
                            + "。全部そこへ揃えること:" + detail).hasSize(1);
        }
    }

    /** 配布記録の 1 便から「その便の後の本番の flyway 番号」を読む式（先に当たった物を採る） */
    private static final List<Pattern> RELEASE_FLYWAY = List.of(
            Pattern.compile("flyway\\s*\\**\\d+\\**\\s*→\\s*\\**(\\d+)"),        // 「flyway 124→**125**」
            Pattern.compile("移行あり\\s*\\**V\\d+(?:〜V(\\d+))?\\**"),                // 見出しの「移行あり V122〜V124」
            Pattern.compile("flyway_max\\s*(\\d+)\\s*のまま"));                          // 移行なしの便

    /**
     * 配布記録（新しい便が上）を上から読み、最初に番号が取れた便の「その後の本番の flyway 番号」。
     * 前端だけの便は番号を持たないので飛ばす。⚠️ 本文の「配布直前の本番 flyway_max=121」は<b>配る前</b>の値なので拾わない。
     */
    static Integer newestReleasedFlyway(List<String> releaseLines) {
        List<List<String>> sections = new ArrayList<>();
        for (String line : releaseLines) {
            if (RELEASE_HEADING.matcher(line).find()) sections.add(new ArrayList<>());
            if (!sections.isEmpty()) sections.getLast().add(line);
        }
        for (List<String> section : sections) {
            String text = String.join("\n", section);
            for (Pattern p : RELEASE_FLYWAY) {
                // 「移行あり」は見出しの行だけで読む（本文の「前回は移行あり V125」のような地の文を拾わない・#413 査読 A）
                Matcher m = p.pattern().startsWith("移行あり") ? p.matcher(section.getFirst()) : p.matcher(text);
                if (!m.find()) continue;
                // 「移行あり V125」（範囲でない）は group(1) が null —— 見出しの V 番号そのもの
                if (m.group(1) != null) return Integer.parseInt(m.group(1));
                Matcher single = Pattern.compile("移行あり\\s*\\**V(\\d+)").matcher(section.getFirst());
                if (single.find()) return Integer.parseInt(single.group(1));
            }
        }
        return null;
    }

    @Test
    @DisplayName("陽性対照: 中文の書き方（生产 = V◯◯ / 生产 … 实测为 V◯◯）も本番の版として拾う")
    void chineseClaimsAreCaught() {
        for (String line : List.of(
                "> ⚠️ **仓库 = V127（…）/ 生产 = V111**（2026-09-20 09:4x 当窗 SSM 直读）",
                "**仓库 Flyway 已到 V127,下一个可用号 V128;生产 2026-09-20 09:4x SSM 实测为 **V111**(all_ok=t)",
                "> 現状: リポジトリは **V127** / **本番は V124**（2026-09-27 05:0x JST に SSM 実測）")) {
            Matcher m = CLAIM.matcher(line);
            assertThat(m.find()).as(line).isTrue();
            assertThat(m.group(1)).as(line).isIn("111", "124");
        }
    }

    @Test
    @DisplayName("配布記録の最新の便の flyway 番号: →・移行あり・のまま を読み、前端だけの便と「配る前の値」は飛ばす")
    void newestReleasedFlywayReadsTheRightNumber() {
        assertThat(newestReleasedFlyway(List.of(
                "## ⬛ 2026-09-27 14:48 の便（第 11 便・移行なし）", "- 後端 x.jar。移行なし・flyway_max 127 のまま。",
                "## ⬛ 2026-09-27 14:08 の便（第 10 便・**移行あり V126〜V127**）", "- flyway 125→127"))).isEqualTo(127);
        assertThat(newestReleasedFlyway(List.of(
                "## ⬛ 2026-09-27 11:11 の便（第 9 便・**移行あり V125**）", "- 後端 x.jar。flyway 124→**125**、health 200。"))).isEqualTo(125);
        assertThat(newestReleasedFlyway(List.of(
                "## ⬛ 2026-09-27 09:16 の便（第 8.1 便・前端のみ）", "- 前端 入口 a.js → b.js",
                "## ⬛ 2026-09-27 04:50 の便（第 8 便・**移行あり V122〜V124**）", "- 配布直前の本番 flyway_max=121（04:49 実測）")))
                .as("前端だけの便を飛ばし、配る前の flyway_max=121 ではなく見出しの V124").isEqualTo(124);
        assertThat(newestReleasedFlyway(List.of("## ⬛ 2026-09-01 の便", "- 何も書いていない"))).isNull();
        assertThat(newestReleasedFlyway(List.of(
                "## ⬛ 2026-09-28 の便（第 12 便・移行なし）", "- 前回は移行あり V120〜V124 だった（地の文）", "- flyway_max 127 のまま")))
                .as("本文の「移行あり」は拾わず、この便の「のまま」").isEqualTo(127);
    }

    @Test
    @DisplayName("🔴 各処の本番の版は、配布記録の最新の便の flyway 番号と同じ（同じ日の中で古くなった主張も止める）")
    void everyClaimEqualsTheNewestReleasedFlyway() throws IOException {
        Path releases = DOC_ROOT.resolve("docs/RELEASES.md");
        Integer newest = newestReleasedFlyway(Files.readAllLines(releases, StandardCharsets.UTF_8));
        // 陽性対照: 番号が取れないなら下の比較は素通りする
        assertThat(newest).as("配布記録の便から flyway 番号を 1 つも読めない —— 書き方を変えたなら RELEASE_FLYWAY も直す").isNotNull();
        List<String> wrong = currentClaims().stream()
                .filter(c -> c.version() != newest)
                .map(c -> c.where() + " は V" + c.version() + " を名乗っているが、配布記録の最新の便の後の本番は V" + newest)
                .toList();
        assertThat(wrong)
                .as("本番を実測し直し、配布記録の最新の便と同じ番号・日付で書き換えること（2026-09-27: 日付だけの比較では"
                        + "朝の V124 が夕方の V127 の後も緑のまま残った）")
                .isEmpty();
    }

    @Test
    @DisplayName("🔴 配布記録より古い主張は、証拠つきで古い（時計に依存しない）")
    void noClaimIsOlderThanTheNewestRecordedRelease() throws IOException {
        Path releases = DOC_ROOT.resolve("docs/RELEASES.md");
        assertThat(releases).as("配布記録が見つからない: " + releases).exists();

        LocalDate newestRelease = null;
        for (String line : Files.readAllLines(releases, StandardCharsets.UTF_8)) {
            Matcher m = RELEASE_HEADING.matcher(line);
            if (m.find()) {
                LocalDate d = LocalDate.parse(m.group(1));
                if (newestRelease == null || d.isAfter(newestRelease)) newestRelease = d;
            }
        }
        // 陽性対照: 見出しを 1 つも拾えないなら、下の比較は全部素通りする
        assertThat(newestRelease)
                .as("配布記録から日付つきの見出し（`## ⬛ YYYY-MM-DD …`）を 1 つも拾えない")
                .isNotNull();

        LocalDate anchor = newestRelease;
        List<String> stale = currentClaims().stream()
                .filter(c -> c.measuredOn() != null && c.measuredOn().isBefore(anchor))
                .map(c -> c.where() + " は " + c.measuredOn() + " に測った V" + c.version()
                        + " を名乗っているが、配布記録には " + anchor + " の便が在る"
                        + "（＝その後に本番が動いている）")
                .toList();
        assertThat(stale)
                .as("本番を実測し直して日付ごと書き換えること")
                .isEmpty();
    }

    @Test
    @EnabledIfSystemProperty(named = "freshness.clock", matches = "true")
    @DisplayName("🔴 いちばん新しい実測でも " + MAX_AGE_DAYS + " 日を超えたら赤（最後の砦・定時ジョブだけ: -Dfreshness.clock=true）")
    void theNewestMeasurementIsFreshEnough() throws IOException {
        List<Claim> dated = currentClaims().stream()
                .filter(c -> c.measuredOn() != null).toList();
        assertThat(dated).as("日付つきの主張が 1 つも無い（上の検査が先に赤くなるはず）").isNotEmpty();

        LocalDate newest = dated.stream().map(Claim::measuredOn).max(LocalDate::compareTo).orElseThrow();
        LocalDate today = LocalDate.now(ZONE);
        long age = ChronoUnit.DAYS.between(newest, today);

        assertThat(age).as(
                "本番の版の実測が " + age + " 日前（" + newest + "）で古すぎる。"
                        + "⚠️ この検査は<b>時計で赤くなる</b>ので、あなたの変更のせいではない。"
                        + "直し方は 2 つ —— (1) 本番を実測して CLAUDE.md / README.md / skills の"
                        + "「本番は V◯◯（YYYY-MM-DD …実測）」を書き直す "
                        + "(2) その行が過去の話なら「当時」「記録時点」などの印を付ける")
                .isLessThanOrEqualTo(MAX_AGE_DAYS);

        // 未来の日付＝打ち間違い。放置すると永久に新鮮に見える
        assertThat(age).as("実測日が未来（" + newest + "）—— 打ち間違いを疑う").isGreaterThanOrEqualTo(0);
    }
}
