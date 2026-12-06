package com.scrapmetalrecycling.config;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * カウンター設備通路の端点と白名単が 1 対 1 であることを固定する（V93）。
 *
 * <h2>なぜ機械で見るのか</h2>
 * <p>このリポジトリが繰り返し踏んでいる形が 2 つあり、どちらもここで起きうる:</p>
 * <ul>
 *   <li><b>足し忘れ</b>（{@code last-hop-never-connected}）—— 端点を作ったのに
 *       {@code COUNTER_AGENT_PATHS} へ足さない。JWT を要求されて iPad から届かず、
 *       例外もテスト失敗も出ないまま<b>その機能だけが一度も起きない</b></li>
 *   <li><b>足しすぎ</b>（{@code /scanner-agent/jobs/} の Javadoc が警告している穴）——
 *       白名単に載った端点は<b>共有資格だけで通る</b>＝ロール検査を素通りする。
 *       画面向けの端点をうっかり載せると、そこが穴になる</li>
 * </ul>
 *
 * <p>だから「両方向」を見る。片方向だけだと、載せすぎのほうが永久に緑になる。</p>
 */
@DisplayName("カウンター設備通路: 端点と白名単が 1 対 1（V93）")
class CounterAgentPathRegistryTest {

    private static final Path FILTER =
            Path.of("src/main/java/com/scrapmetalrecycling/config/JwtAuthFilter.java");
    /**
     * 設備通路の端点を生やしている全てのクラス。
     *
     * <p>🔴 <b>1 ファイル決め打ちにしない</b>（2026-09-20）。以前はここが
     * {@code CounterAgentController} 1 本だった。便4 で住所の選択肢を別クラスへ分けた
     * （あのファイルは他窓が毎日触るので衝突を避けた）瞬間、<b>実在する 4 端点が
     * 「実在しない」と判定されて赤くなった</b> —— 守衛の意図は正しいのに、
     * 探す範囲のほうが現実に追いつかなくなる形。</p>
     *
     * <p>だから<b>ディレクトリを走査して `/counter-agent` を名乗るクラスを全部拾う</b>。
     * 新しいクラスを足しても、この一覧を人が直す必要は無い。</p>
     */
    private static final Path CONTROLLER_DIR =
            Path.of("src/main/java/com/scrapmetalrecycling/controller");

    private static String read(Path p) throws IOException {
        assertThat(Files.exists(p)).as("読む先が実在すること: " + p).isTrue();
        return Files.readString(p, StandardCharsets.UTF_8);
    }

    /** 白名単に書いてあるフルパス。 */
    private static Set<String> whitelisted() throws IOException {
        String src = read(FILTER);
        int from = src.indexOf("COUNTER_AGENT_PATHS = Set.of(");
        assertThat(from).as("COUNTER_AGENT_PATHS の定義が見つかること").isGreaterThan(0);
        String block = src.substring(from, src.indexOf(");", from));
        Set<String> paths = new TreeSet<>();
        // ⚠️ 接頭辞で絞って拾わないこと。絞ると「画面向けの経路を白名単へ足す」変異が
        //    そもそも数に入らず、この守衛は<b>永久に緑</b>になる（実際に変異試験で露見した）。
        //    ここは<b>書いてある文字列を全部</b>拾い、要否は下の検査に判定させる。
        Matcher m = Pattern.compile("\"(/[^\"]+)\"").matcher(block);
        while (m.find()) paths.add(m.group(1));
        return paths;
    }

    /**
     * 資格なしで入れる {@code /counter-agent} の口（{@code PUBLIC_PATHS} に載っている物）。
     * 🔴 6 桁を打つ旧来の {@code /join}（BOARD #66）と、固定端末の登録（V166・大王 2026-10-19）の
     * {@code /enter}（登録の鍵）・{@code /code}・{@code /enroll}（10 分・1 回きりの 6 桁）の<b>4 本だけ</b>であること。
     * 鍵もコードも無しで入る口（2026-10-19 午前の「開くだけで入る」）は作らない —— 大王「必须得登录」。
     */
    private static final Set<String> PUBLIC_COUNTER_PATHS = Set.of("/counter-agent/join", "/counter-agent/enter",
            "/counter-agent/code", "/counter-agent/enroll");

    private static Set<String> publicCounterPaths() throws IOException {
        String src = read(FILTER);
        int from = src.indexOf("PUBLIC_PATHS = Set.of(");
        assertThat(from).as("PUBLIC_PATHS の定義が見つかること").isGreaterThan(0);
        String block = src.substring(from, src.indexOf(");", from));
        Set<String> paths = new TreeSet<>();
        Matcher m = Pattern.compile("\"(/counter-agent[^\"]*)\"").matcher(block);
        while (m.find()) paths.add(m.group(1));
        return paths;
    }

    /**
     * コントローラが実際に生やしている端点（{@code /counter-agent} を名乗る全クラス）。
     */
    private static Set<String> mapped() throws IOException {
        Set<String> paths = new TreeSet<>();
        try (var files = Files.list(CONTROLLER_DIR)) {
            for (Path f : files.filter(x -> x.toString().endsWith(".java")).toList()) {
                String src = Files.readString(f, StandardCharsets.UTF_8);
                // コメントを外してから数える —— このリポジトリは注意書きに禁止形そのものを書くので、
                // 素で grep すると Javadoc の例示を端点として数えてしまう（同じ形で 3 回誤読している）
                String code = src.replaceAll("(?s)/\\*.*?\\*/", "").replaceAll("//[^\\n]*", "");
                Matcher base = Pattern.compile("@RequestMapping\\(\"(/counter-agent[^\"]*)\"\\)")
                        .matcher(code);
                if (!base.find()) {
                    continue;   // 設備通路のクラスではない
                }
                String prefix = base.group(1);
                // Bare @GetMapping is the controller root path. It must count too; otherwise
                // a valid root endpoint looks like an extra whitelist entry forever.
                Matcher m = Pattern.compile("@(?:Post|Get|Put|Patch|Delete)Mapping(?:\\(\"([^\"]+)\"\\))?")
                        .matcher(code);
                while (m.find()) {
                    paths.add(prefix + (m.group(1) == null ? "" : m.group(1)));
                }
            }
        }
        return paths;
    }

    @Test
    @DisplayName("端点を足して白名単へ足し忘れていない（足し忘れると iPad から永久に届かない）")
    void everyEndpointIsWhitelisted() throws IOException {
        Set<String> missing = new TreeSet<>(mapped());
        missing.removeAll(whitelisted());
        missing.removeAll(publicCounterPaths());
        assertThat(missing)
                .as("JwtAuthFilter.COUNTER_AGENT_PATHS へフルパスを 1 行足すこと")
                .isEmpty();
    }

    @Test
    @DisplayName("🔴 資格なしで入れる iPad の口は /join・/enter・/code・/enroll だけ（どれも鍵かコードを自分で照合する）。資格の要る白名単とは重ならない")
    void onlyJoinIsPublic() throws IOException {
        assertThat(publicCounterPaths()).as("PUBLIC_PATHS の /counter-agent は /join・/enter・/code・/enroll だけ")
                .isEqualTo(PUBLIC_COUNTER_PATHS);
        assertThat(mapped()).as("/join は実在する").containsAll(PUBLIC_COUNTER_PATHS);
        assertThat(whitelisted()).as("/join に資格を要求すると iPad が永久に入れない")
                .doesNotContainAnyElementsOf(PUBLIC_COUNTER_PATHS);
    }

    @Test
    @DisplayName("白名単に、実在しない端点が載っていない（載せすぎはロール検査の穴になる）")
    void everyWhitelistedPathExists() throws IOException {
        Set<String> extra = new TreeSet<>(whitelisted());
        extra.removeAll(mapped());
        assertThat(extra)
                .as("白名単に載った経路は共有資格だけで通る —— 実在しない/画面向けの経路を載せない")
                .isEmpty();
    }

    @Test
    @DisplayName("陽性対照: 走査が実際に何かを数えている（0 対 0 で緑になる空振りを防ぐ）")
    void theScanActuallyFindsSomething() throws IOException {
        assertThat(mapped()).as("コントローラの端点").isNotEmpty();
        assertThat(whitelisted()).as("白名単の経路").isNotEmpty();
        assertThat(mapped()).contains("/counter-agent/poll");
    }

    @Test
    @DisplayName("前方一致を 1 つも持たない（V80 と同じ規律 —— 配下に画面用を足せる形にしない）")
    void noPrefixMatching() throws IOException {
        String src = read(FILTER);
        assertThat(src).doesNotContain("COUNTER_AGENT_PATH_PREFIXES");
        int from = src.indexOf("static boolean isCounterAgentPath(");
        assertThat(from).as("判定メソッドが在ること").isGreaterThan(0);
        String body = src.substring(from, src.indexOf('}', from));
        assertThat(body)
                .as("完全一致だけ。startsWith を使い始めたら、その下は共有資格で通る")
                .contains("contains(path)")
                .doesNotContain("startsWith");
    }

    @Test
    @DisplayName("PC 側（/counter/**）が設備通路に混ざっていない —— あちらは JWT + ロール")
    void browserPathsAreNotOnTheDeviceChannel() throws IOException {
        for (String p : whitelisted()) {
            assertThat(p).startsWith("/counter-agent/");
        }
    }
}
