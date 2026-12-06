package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * マイグレーション版番号の払い出しガード。
 *
 * <p>「次に使う版番号」はこれまで文書に書いてあるだけで、人が読んで従う運用だった。
 * その文書が V17・V18 と二度続けて<b>すでに使われている番号</b>を指しており、素直に従うと
 * Flyway が重複バージョンで例外を投げ、後端がそもそも起動しない。事故の入口が文書なので、
 * 文書ごと機械で縛る。
 *
 * <ul>
 *   <li>版番号が重複していないこと（重複＝起動不能）</li>
 *   <li>V1 から連番であること（欠けると「次＝最大+1」という約束が崩れる）</li>
 *   <li>ファイル名が {@code V〈数字〉__〈説明〉.sql} であること（Flyway が版を読めない名前を混ぜない）</li>
 *   <li>文書の「リポジトリは V◯◯」「次の空きは V◯◯」も、実在する最大版とその次を指していること</li>
 * </ul>
 *
 * <p>個々の DDL の中身は V7〜V18 の各 MigrationTest が見る。ここは<b>番号の払い出しだけ</b>を見る。
 */
@DisplayName("マイグレーション版番号: 重複・欠番・文書の食い違いを機械で止める")
class MigrationVersionRegistryTest {

    /** surefire はモジュールの basedir（= backend/）で走る */
    private static final Path MODULE_DIR = Path.of("").toAbsolutePath();
    private static final Path MIGRATION_DIR = MODULE_DIR.resolve("src/main/resources/db/migration");
    /** backend/ の親 = excel/scrap-metal-system（文書が置いてある層） */
    private static final Path DOC_ROOT = MODULE_DIR.getParent();

    private static final Pattern FILE_NAME = Pattern.compile("^V(\\d+)__[a-z0-9_]+\\.sql$");

    /** 文書中の「次に使う版番号」表記。{@code V19__} のように __ まで書いてある形だけを拾う */
    private static final Pattern DECLARED_VERSION = Pattern.compile("V(\\d+)__");
    private static final Pattern REPOSITORY_VERSION = Pattern.compile("リポジトリは\\s+V(\\d+)");
    private static final Pattern NEXT_AVAILABLE_VERSION = Pattern.compile("次の空きは\\s+V(\\d+)");
    private static final Pattern FORWARD_MIGRATION_RANGE =
            Pattern.compile("V1\\s*[〜~→–—-]\\s*V?(\\d+)");
    private static final Pattern MARKDOWN_REPOSITORY_VERSION =
            Pattern.compile("リポジトリ\\s*(?:は|=)\\s*\\**V(\\d+)");
    private static final Pattern CHINESE_REPOSITORY_VERSION =
            Pattern.compile("仓库\\s*(?:Flyway\\s*)?(?:已到|=)\\s*\\**V(\\d+)");
    private static final Pattern DEPLOYMENT_REPOSITORY_VERSION =
            Pattern.compile("仓库最新版\\s*\\(现为\\s*V(\\d+)\\)");
    private static final Pattern UNMEASURED_PRODUCTION_VERSION =
            Pattern.compile("(?:本番は|生产实际版本(?:为|=))\\s*\\**V(\\d+)");
    private static final Pattern PROJECT_SQL_INIT_ALIAS =
            Pattern.compile("(?<!SPRING_)SQL_INIT_MODE");
    /**
     * 中国語の払い出し表記。日本語の「次の空きは」しか見ていなかったので、
     * {@code skills/SKILL-deployment.md} の「下一个可用号 V◯◯」は<b>誰も見ていなかった</b>。
     *
     * <p>2026-09-03 の番号衝突はまさにここが原因: その行は同時に「历史快照」という語を
     * 含んでいたため、下の {@link #EXPLICIT_HISTORICAL_MARKERS} の例外が
     * <b>行ごと</b>検査を飛ばし、使用済みの番号を次の窓口へ配り続けていた。</p>
     */
    private static final Pattern CHINESE_NEXT_AVAILABLE_VERSION =
            Pattern.compile("下一个可用号\\s*\\**V(\\d+)");

    private static final List<String> FORWARD_RANGE_MARKERS =
            List.of("Flyway", "db/migration", "DDL事实源", "DDL 事实源", "DDL事実源", "空の DB");
    private static final List<String> EXPLICIT_HISTORICAL_MARKERS =
            List.of("历史快照", "非当前事实", "当時の履歴", "過去の記録");

    private static final List<Path> FORWARD_OPERATIONAL_DOCS = List.of(
            DOC_ROOT.resolve("CLAUDE.md"),
            // 2026-10-13: Flyway 表と「リポジトリは V◯◯」の記述は CLAUDE.md から移設した（#810）。
            DOC_ROOT.resolve("docs/FLYWAY-MIGRATIONS.md"),
            DOC_ROOT.resolve("README.md"),
            DOC_ROOT.resolve("skills/SKILL-database.md"),
            DOC_ROOT.resolve("skills/SKILL-testing.md"),
            DOC_ROOT.resolve("skills/SKILL-deployment.md"),
            // 2026-09-20 追加: ここの「本番は V◯◯／リポジトリは V◯◯」は<b>誰も見ていなかった</b>。
            // 実際に 2 日で古くなり（V107 のまま本番は V110 へ進んだ）、大王に指摘された
            DOC_ROOT.resolve("skills/SKILL-backend-api.md"));

    private static List<String> forwardOperationalLineProblems(String location, String line, int current) {
        List<String> wrong = new ArrayList<>();
        boolean explicitHistoricalSnapshot =
                EXPLICIT_HISTORICAL_MARKERS.stream().anyMatch(line::contains);

        if (!explicitHistoricalSnapshot && FORWARD_RANGE_MARKERS.stream().anyMatch(line::contains)) {
            Matcher range = FORWARD_MIGRATION_RANGE.matcher(line);
            while (range.find()) {
                int declared = Integer.parseInt(range.group(1));
                if (declared != current) {
                    wrong.add(location + " が forward migration range を V1-V"
                            + declared + " と案内している（正しくは V1-V" + current + "）");
                }
            }
        }

        if (!explicitHistoricalSnapshot) {
            for (Pattern declaration : List.of(
                    MARKDOWN_REPOSITORY_VERSION,
                    CHINESE_REPOSITORY_VERSION,
                    DEPLOYMENT_REPOSITORY_VERSION)) {
                Matcher repository = declaration.matcher(line);
                while (repository.find()) {
                    int declared = Integer.parseInt(repository.group(1));
                    if (declared != current) {
                        wrong.add(location + " が repository を V" + declared
                                + " と案内している（正しくは V" + current + "）");
                    }
                }
            }
        }

        if (!explicitHistoricalSnapshot) {
            Matcher next = CHINESE_NEXT_AVAILABLE_VERSION.matcher(line);
            while (next.find()) {
                int declared = Integer.parseInt(next.group(1));
                if (declared != current + 1) {
                    wrong.add(location + " が次の空きを V" + declared
                            + " と案内している（正しくは V" + (current + 1) + "）");
                }
            }
        }

        Matcher production = UNMEASURED_PRODUCTION_VERSION.matcher(line);
        boolean historicalOrMeasured = List.of(
                        "実測", "要再実測", "記録時点", "過去", "古い", "当時", "历史", "履歴")
                .stream().anyMatch(line::contains);
        if (production.find() && !historicalOrMeasured) {
            wrong.add(location + " が production version V" + production.group(1)
                    + " を実測なしの current fact として固定している");
        }
        if (PROJECT_SQL_INIT_ALIAS.matcher(line).find()) {
            wrong.add(location + " が存在しない project SQL init alias を案内している");
        }
        return wrong;
    }

    /**
     * その行が「次に使う番号」の話をしている印。
     * 過去の版に言及しただけの行（マイグレーション一覧表など）を巻き込まないための絞り込み。
     */
    private static final List<String> NEXT_VERSION_MARKERS =
            List.of("新 DDL", "新DDL", "新規 DDL", "新規DDL", "新バージョン");

    private List<String> migrationFileNames() throws IOException {
        assertThat(MIGRATION_DIR).as("マイグレーション置き場: " + MIGRATION_DIR).exists();
        try (Stream<Path> files = Files.list(MIGRATION_DIR)) {
            List<String> names = files.map(p -> p.getFileName().toString())
                    .filter(n -> n.endsWith(".sql"))
                    .sorted()
                    .toList();
            assertThat(names).as("マイグレーションが 1 本も無いのは異常").isNotEmpty();
            return names;
        }
    }

    private static int versionOf(String fileName) {
        Matcher m = FILE_NAME.matcher(fileName);
        assertThat(m.matches())
                .as("Flyway が版を読める名前であること（V〈数字〉__〈説明〉.sql）: " + fileName)
                .isTrue();
        return Integer.parseInt(m.group(1));
    }

    private int maxVersion() throws IOException {
        return migrationFileNames().stream()
                .mapToInt(MigrationVersionRegistryTest::versionOf)
                .max()
                .orElseThrow();
    }

    private List<Path> docFiles() throws IOException {
        List<Path> docs = new ArrayList<>();
        for (Path dir : List.of(DOC_ROOT, DOC_ROOT.resolve("skills"), DOC_ROOT.resolve("docs"))) {
            if (!Files.isDirectory(dir)) continue;
            try (Stream<Path> s = Files.list(dir)) {
                s.filter(p -> p.getFileName().toString().endsWith(".md")).sorted().forEach(docs::add);
            }
        }
        assertThat(docs).as("文書が 1 つも見つからない（探した場所: " + DOC_ROOT + "）").isNotEmpty();
        return docs;
    }

    @Test
    @DisplayName("版番号に重複が無い — 重複すると Flyway が起動時に例外を投げて後端が上がらない")
    void versionsAreUnique() throws IOException {
        Map<Integer, List<String>> byVersion = new TreeMap<>();
        for (String name : migrationFileNames()) {
            byVersion.computeIfAbsent(versionOf(name), k -> new ArrayList<>()).add(name);
        }

        List<String> duplicated = byVersion.entrySet().stream()
                .filter(e -> e.getValue().size() > 1)
                .map(e -> "V" + e.getKey() + " -> " + e.getValue())
                .toList();

        assertThat(duplicated)
                .as("同じ版番号のファイルが複数ある（Flyway: Found more than one migration with version）")
                .isEmpty();
    }

    /**
     * 「この分支には無いが、他の分支が予約している」版番号の宣言行。
     *
     * <p>例: {@code | V43 | *(このリポジトリには無い)* | fix/ledger-cancel-semantics が予約している …}</p>
     */
    private static final Pattern RESERVED_ELSEWHERE =
            Pattern.compile("^\\|\\s*V(\\d+)\\s*\\|[^|]*このリポジトリには無い[^|]*\\|", Pattern.MULTILINE);

    /**
     * 他の分支が予約している版番号を文書から読む。
     *
     * <p><b>なぜ必要か（2026-08-14 に実際に踏んだ）</b>: 版番号は<b>全体で 1 本の資源</b>だが、
     * この検査は<b>自分の分支のファイルしか見ない</b>。並行窓口が V43 を持っている状態で
     * こちらが V44 を取ると、自分の分支には 43 が無いので「欠番」に見える。
     * かといって V43 を取れば正面衝突する。</p>
     *
     * <p>そこで<b>緩めるのではなく厳しくした</b>: 欠番は「誰が予約しているか」を
     * 移行表に<b>明記したときだけ</b>許す。書かずに空けるのは今までどおり失格。
     * CLAUDE.md は元々この検査が「次の版番号」の事実源として信頼している文書なので、
     * 信頼の範囲を広げてはいない。</p>
     */
    private Set<Integer> reservedByOtherBranches() throws IOException {
        Set<Integer> reserved = new java.util.TreeSet<>();
        for (Path doc : docFiles()) {
            Matcher m = RESERVED_ELSEWHERE.matcher(Files.readString(doc, StandardCharsets.UTF_8));
            while (m.find()) reserved.add(Integer.parseInt(m.group(1)));
        }
        return reserved;
    }

    @Test
    @DisplayName("V1 から連番 — 欠番は退役番号として移行表に明記したときだけ許す")
    void versionsAreContiguousFromOne() throws IOException {
        List<Integer> versions = migrationFileNames().stream()
                .map(MigrationVersionRegistryTest::versionOf)
                .distinct()
                .sorted()
                .toList();
        Set<Integer> reserved = reservedByOtherBranches();

        int max = versions.get(versions.size() - 1);
        List<Integer> missing = new ArrayList<>();
        for (int v = 1; v <= max; v++) {
            if (!versions.contains(v) && !reserved.contains(v)) missing.add(v);
        }

        assertThat(missing)
                .as("説明の無い欠番（V1〜V" + max + " のうち）。"
                        + "他分支が持っているなら移行表に「(このリポジトリには無い) …が予約している」と書くこと")
                .isEmpty();
    }

    @Test
    @DisplayName("予約として宣言した番号を、自分の分支のファイルにも置いていない（宣言と実体の二重取り防止）")
    void reservedVersionsAreNotAlsoPresentLocally() throws IOException {
        Set<Integer> reserved = reservedByOtherBranches();
        List<Integer> versions = migrationFileNames().stream()
                .map(MigrationVersionRegistryTest::versionOf).toList();
        List<Integer> both = reserved.stream().filter(versions::contains).toList();
        assertThat(both)
                .as("「他分支が予約中」と書いた番号のファイルが自分の分支にもある（宣言が嘘になっている）")
                .isEmpty();
    }

    /**
     * 🔴 <b>規則 A（大王裁定 2026-09-25）</b>: 番号は main へ合流するその瞬間に「main の最大 +1」で決まる。
     * 合流前の枝の番号は仮番号なので、移行表に<b>未来の番号を「予約行」として書くこと自体が規則違反</b>
     * ——それは仮番号を占有済みとして扱い、他の枝を待たせる形になる（09-25 に V115〜V119 の 5 つが
     * 枝と本機に散り、V119 が先に本番へ出ると V115〜V118 が永久に使えなくなる寸前だった）。
     *
     * <p>予約行として残してよいのは、<b>本番が先へ進んだために飛ばされた退役番号</b>だけ。
     * それを<b>固定の一覧</b>で持つ（{@link #RETIRED_VERSIONS}）。
     * 「分支の最大より小さければよい」と判定すると、分支に仮番号 V116 を置いたうえで
     * 「V115 は予約中」と 1 行書けば連番検査ごと素通りしてしまう（Codex 査読 P1・PR #264）——
     * 分支の最大は仮番号を含むので、比べる基準にならない。</p>
     *
     * <p>規則 A の下では本番へは main からしか出ないので、新しい退役番号は原則として生まれない。
     * 生まれたら（枝から直接本番へ出された等）、この一覧を<b>明示的に</b>書き足して査読を通すこと。</p>
     */
    static final Set<Integer> RETIRED_VERSIONS = Set.of(60, 61, 62, 78, 99);

    @Test
    @DisplayName("予約行は退役番号の固定一覧だけ — 仮番号の手前を「予約中」と書いて欠番を作らない（規則 A）")
    void reservationRowsOnlyNameRetiredNumbers() throws IOException {
        List<Integer> notRetired = reservedByOtherBranches().stream()
                .filter(v -> !RETIRED_VERSIONS.contains(v)).sorted().toList();
        assertThat(notRetired)
                .as("移行表に退役番号 " + new java.util.TreeSet<>(RETIRED_VERSIONS) + " 以外の予約行がある。"
                        + "規則 A では合流前の番号は仮番号で、予約して押さえることはしない —— 行を消し、"
                        + "自分の移行を main の最大 +1 へ振り直すこと")
                .isEmpty();
    }

    @Test
    @DisplayName("ファイル名は V〈数字〉__〈説明〉.sql — 版を読めない名前を置き場に混ぜない")
    void fileNamesFollowConvention() throws IOException {
        for (String name : migrationFileNames()) {
            versionOf(name);   // 名前が規約から外れていればここで落ちる
        }
    }

    @Test
    @DisplayName("文書が実在する最大版と、その次の空き版を正しく案内している")
    void documentsHandOutTheNextUnusedVersion() throws IOException {
        int current = maxVersion();
        int next = current + 1;
        List<String> wrong = new ArrayList<>();
        int declarations = 0;

        for (Path doc : docFiles()) {
            List<String> lines = Files.readAllLines(doc, StandardCharsets.UTF_8);
            for (int i = 0; i < lines.size(); i++) {
                String line = lines.get(i);
                Matcher repository = REPOSITORY_VERSION.matcher(line);
                while (repository.find()) {
                    declarations++;
                    int declared = Integer.parseInt(repository.group(1));
                    if (declared != current) {
                        wrong.add(DOC_ROOT.relativize(doc) + ":" + (i + 1)
                                + " がリポジトリを V" + declared + " と案内している（正しくは V" + current + "）");
                    }
                }

                Matcher available = NEXT_AVAILABLE_VERSION.matcher(line);
                while (available.find()) {
                    declarations++;
                    int declared = Integer.parseInt(available.group(1));
                    if (declared != next) {
                        wrong.add(DOC_ROOT.relativize(doc) + ":" + (i + 1)
                                + " が次の空きを V" + declared + " と案内している（正しくは V" + next + "）");
                    }
                }

                if (NEXT_VERSION_MARKERS.stream().noneMatch(line::contains)) continue;

                Matcher m = DECLARED_VERSION.matcher(line);
                while (m.find()) {
                    declarations++;
                    int declared = Integer.parseInt(m.group(1));
                    if (declared != next) {
                        wrong.add(DOC_ROOT.relativize(doc) + ":" + (i + 1)
                                + " が V" + declared + " を配っている（正しくは V" + next + "）");
                    }
                }
            }
        }

        assertThat(declarations)
                .as("マイグレーション版番号の案内がどこにも見つからない。"
                        + "文言を変えたなら検出パターンも直すこと（黙って素通りさせない）")
                .isGreaterThan(0);

        assertThat(wrong)
                .as("すでに使われている版番号を配っている文書（従うと後端が起動しない）")
                .isEmpty();
    }

    @Test
    @DisplayName("forward 運用行は current/history と SQL init の標準名を区別する")
    void forwardOperationalLineGuardDistinguishesCurrentHistoryAndSqlInitNames() {
        List<String> staleCurrent = forwardOperationalLineProblems(
                "fixture:1", "Flyway V1〜V59 是当前迁移范围", 60);
        assertThat(staleCurrent).hasSize(1);
        assertThat(staleCurrent.get(0)).contains("V1-V59");

        assertThat(forwardOperationalLineProblems(
                "fixture:2", "历史快照（非当前事实）：Flyway V1→V34 是当时的迁移范围", 60))
                .isEmpty();
        assertThat(forwardOperationalLineProblems(
                "fixture:3", "当時の履歴：リポジトリは V34", 60))
                .isEmpty();

        // 2026-09-03 の衝突そのもの: 中国語の払い出しは誰も見ていなかった
        List<String> staleChineseHandout = forwardOperationalLineProblems(
                "fixture:3b", "仓库 Flyway 已到 V60,下一个可用号 V60", 60);
        assertThat(staleChineseHandout).hasSize(1);
        assertThat(staleChineseHandout.get(0)).contains("次の空きを V60");

        assertThat(forwardOperationalLineProblems(
                "fixture:3c", "仓库 Flyway 已到 V60,下一个可用号 V61", 60))
                .as("正しい払い出しは通す")
                .isEmpty();
        assertThat(forwardOperationalLineProblems(
                "fixture:3d", "历史快照・非当前事实: 当时下一个可用号 V50", 60))
                .as("本物の歴史引用は今までどおり除外する")
                .isEmpty();

        List<String> projectAlias = forwardOperationalLineProblems(
                "fixture:4", "SQL_INIT_MODE=never", 60);
        assertThat(projectAlias).hasSize(1);
        assertThat(projectAlias.get(0)).contains("project SQL init alias");

        assertThat(forwardOperationalLineProblems(
                "fixture:5", "SPRING_SQL_INIT_MODE=never", 60))
                .isEmpty();
    }

    @Test
    @DisplayName("運用文書は repository V60／next V61 と標準 Spring SQL init 名だけを案内する")
    void forwardOperationalDocsMatchRepositoryMigrationContract() throws IOException {
        int current = maxVersion();
        List<String> wrong = new ArrayList<>();

        for (Path doc : FORWARD_OPERATIONAL_DOCS) {
            assertThat(doc).as("運用文書: " + doc).exists();
            List<String> lines = Files.readAllLines(doc, StandardCharsets.UTF_8);
            for (int i = 0; i < lines.size(); i++) {
                String line = lines.get(i);
                String location = DOC_ROOT.relativize(doc) + ":" + (i + 1);
                wrong.addAll(forwardOperationalLineProblems(location, line, current));
            }
        }

        assertThat(wrong)
                .as("forward migration/release 文書は repository の immutable range と測定境界に従う")
                .isEmpty();
    }
}
