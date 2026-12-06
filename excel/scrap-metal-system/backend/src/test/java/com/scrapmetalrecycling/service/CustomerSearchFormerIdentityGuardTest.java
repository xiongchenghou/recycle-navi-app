package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「名前・車号で引ける経路はすべて旧識別子を解決する」ことのガード（F4 追補）
 *
 * <p><strong>このテストが存在する理由。</strong> F4 の顧客統合は操作員に
 * 「旧顧客名・旧車番でも統合先が検索できます」と約束している。ところが最初の修正は
 * {@code ?q=} が通る1ブランチだけを配線し、顧客管理画面が実際に叩く
 * {@code ?name=}（{@code advancedSearchPaged}）を素通ししていた。
 * つまり<strong>「1経路直して全部直ったつもり」が実際に起きた</strong>。
 * 同じ取りこぼしを人のレビューで防ぐのは無理なので、機械で落とす。</p>
 *
 * <p>手段はソース走査。メソッド本体の呼び出しはリフレクションでは覗けないため、
 * {@code CustomerService} / {@code CustomerController} のソースを読んで
 * ① 名前・車号を受け取る公開検索メソッドが共通の解決を通っているか
 * ② Controller が叩くサービスメソッドが配線済みか未配線かを判定する。</p>
 */
@DisplayName("顧客検索の旧識別子配線ガード（F4）")
class CustomerSearchFormerIdentityGuardTest {

    /** 識別子（本人性）を受け取るとみなす引数名の断片 */
    private static final List<String> IDENTITY_PARAM_HINTS = List.of("name", "plate", "keyword");

    /** 旧識別子の解決を通っていると認める呼び出し */
    private static final List<String> RESOLUTION_TOKENS = List.of(
            "resolveFormerIdentityHits",   // 共通実装
            "resolveFormerNameHits",       // 1入力欄経路のラッパ
            "appendFormerHits",            // 連結（ForPage 版も前方一致で拾う）
            "findBySameNameKey(",          // 同名確認（裁定 227）。全半角・法人格を除いた比較が要るので SQL が旧名の表を直接読む。旧名で統合先が返ることは CustomerSameNameIntegrationTest が実 DB で固定
            "searchByPlateNo(",            // 配線済みメソッドへの委譲
            "searchByNamePaged(");         // 同上（開単の名前検索 searchSlipNameCandidates・裁定 107。委譲先は KNOWN_WIRED_BRANCHES が配線を守る）

    /**
     * 識別子を受け取るが検索ではないため解決が不要な公開メソッド。
     * <strong>ここに足すのは意識的な判断であるべき</strong> — 安易に足すとガードが死ぬ。
     */
    private static final Set<String> EXEMPT_SERVICE_METHODS = Set.of(
            // 2026-10-18 会社名の確認（#966）: id 確定済みの法人の名前を書き換える口で、検索ではない。
            // expectedName は「画面に出ていた名前が今の主档と同じか」の楽観検査に使うだけで、それで客を探さない。
            // 旧識別子で解決すると、旧名を見ていた画面の訂正が他で直された主档を上書きしてしまう（Codex 指摘の逆）
            "renameCompanyFromCounter");

    /** Controller が叩くが識別子入力を持たないメソッド（旧識別子の解決は不要が正しい） */
    private static final Set<String> CONTROLLER_METHODS_WITHOUT_IDENTITY_INPUT = Set.of(
            "getAll", "getAllPaged", "getById", "getAllRegions", "getAllPlateRegions",
            // V149: 休眠一覧（客户管理の「休眠を表示」）。休眠かどうかの管理画面の絞りで、本人特定の検索ではない。
            // 旧識別子は「また来た客」を候補に出す路で使う（休眠档はそこから外す）ので、休眠一覧で旧名を解決する意味が無い
            "listDormant",
            // Q-20261008-18: 付款方式の既定を id で 1 列だけ直す口（検索ではない）。名前も車号も受け取らないので解決すべき旧識別子が無い
            "changeDefaultPaymentMethod",
            // 地域は「本人性」の手がかりではない。旧地域だけで統合先に解決すると
            // 同じ地域の統合先が全部出てきて誤爆する
            "searchByRegion",
            // F8/P3-5: 車号前方一致は「候補の提示」であって本人特定ではない。
            // 旧識別子の解決は完全一致（searchByPlateNo / findByExactPlateNo）が担う。
            // 前方一致まで旧車号に広げると、1-3桁の入力で統合先が大量に誤爆する。
            "searchByPlateNoPrefix",
            // F8-B1: 売り先一覧は検索ではなく「今使える買い手の全件」。
            // 名前も車号も受け取らないので解決すべき識別子が無い。むしろ統合済みを
            // 出さないこと（Mapper 側の merged_into_customer_id IS NULL）が要件で、
            // 旧識別子を混ぜると名寄せで消したはずの表記がクイック選択に戻ってくる。
            "listSalesPartners",
            // BOARD #98 ⑤: 登録番号での重複確認は「いま生きている会社」だけを返す（合併済みは出さない）。
            // 名前も車号も受け取らず、旧識別子を混ぜると合併で消したはずの会社が候補に戻ってくる。
            // 使うかどうかは操作員が選ぶ（探すだけ）。
            "findByInvoiceRegistration",
            // Q-29: 名前で選んだ客の車号枠の補完用（GET /customers/{id}/recent-plates）。id 確定済みで、
            // その客「自身」の最近の伝票の車号を返すだけ。名前も車号も受け取らず、別の客や旧識別子を探す検索ではない。読むだけ。
            "recentPlateNos",
            "getCustomerDetail", "getCustomerTransactions",
            // 旧識別子の一覧（id 指定）: 名前も車号も受け取らない。旧識別子そのものを返す経路
            "listFormerIdentities",
            // 伝票録入画面の履歴パネル（GET /customers/{id}/history）。id 確定済みで
            // 名前も車号も受け取らない。統合で吸収した旧顧客の伝票は
            // CustomerHistoryMapper.mergeSourceIds が id の連鎖で拾う（旧識別子の文字列照合ではない）。
            // ⚠️ 今の抽出は customerService.◯◯( だけを見るので、customerHistoryService 経由の
            //    この呼び出しは実際には抽出されない。抽出を広げたときに分類済みであるよう先に登録しておく。
            "history",
            // 車牌の一部更新は対象 customer id が確定済みで、検索入力を受け取らない。
            // 便6: 受付の申告を主档の空欄へ埋める（PATCH /customers/{id}/declared-fields）。
            // 対象 id が確定済みで、名前も車号も受け取らない（書き先が受付の証件の人と食い違うかは、
            // 旧識別子ではなく counterSessionId で見る —— 2026-09-25 E2E ①）
            "fillDeclaredFields",
            "create", "update", "updatePlateDetails", "delete", "updatePhoto", "bulkImport",
            "migratePinyin", "migrateNameKana", "syncTransactionStats");

    /** 現時点で配線済みであることが分かっているブランチ（退行・改名の検知） */
    private static final List<String> KNOWN_WIRED_BRANCHES = List.of(
            "countByName",              // GET /customers/search?q=（件数）
            "searchByNamePaged",        // GET /customers/search?q=
            "searchByRegionAndKeyword", // GET /customers/search?q=&region=
            "advancedSearch",           // GET /customers/search?name=
            "advancedSearchPaged",      // GET /customers/search?name=&page= ← 顧客管理画面
            "searchByPlateNo",          // GET /customers/by-plate
            "findByExactPlateNo",       // GET /customers/by-plate-exact
            "searchSlipNameCandidates"); // GET /customers/search?q=&slipCandidates=true（開単・裁定 107）

    private static final Pattern PUBLIC_METHOD = Pattern.compile(
            "(?m)^ {4}public\\s+[\\w.<>,\\[\\]\\s]+?\\s+(\\w+)\\s*\\(([^)]*)\\)\\s*\\{");

    // ================================================================

    private String readSource(String relativePath) {
        Path path = Paths.get(relativePath);
        if (!Files.exists(path)) {
            path = Paths.get("backend").resolve(relativePath);   // リポジトリ直下から実行された場合
        }
        assertThat(Files.exists(path)).as("ソースが見つかりません: " + relativePath).isTrue();
        try {
            return Files.readString(path, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new AssertionError("ソースを読めません: " + path, e);
        }
    }

    private String serviceSource() {
        return readSource("src/main/java/com/scrapmetalrecycling/service/CustomerService.java");
    }

    /** 公開メソッド名 → 本体（波括弧の対応で切り出す） */
    private Map<String, String> publicMethodBodies(String source) {
        Map<String, String> bodies = new LinkedHashMap<>();
        Matcher matcher = PUBLIC_METHOD.matcher(source);
        while (matcher.find()) {
            int open = source.indexOf('{', matcher.end() - 1);
            int depth = 0;
            int end = open;
            for (int i = open; i < source.length(); i++) {
                char c = source.charAt(i);
                if (c == '{') depth++;
                else if (c == '}') {
                    depth--;
                    if (depth == 0) { end = i; break; }
                }
            }
            // オーバーロードは本体を連結して扱う（どれか1つだけ配線、を許さない）
            bodies.merge(matcher.group(1), source.substring(open, end + 1), (a, b) -> a + "\n" + b);
        }
        return bodies;
    }

    /** 引数リストに識別子（名前・車号）らしき String 引数があるか */
    private boolean takesIdentityArgument(String params) {
        for (String param : params.split(",")) {
            String trimmed = param.trim();
            if (!trimmed.startsWith("String ")) continue;
            String argName = trimmed.substring("String ".length()).trim().toLowerCase(Locale.ROOT);
            if (IDENTITY_PARAM_HINTS.stream().anyMatch(argName::contains)) return true;
        }
        return false;
    }

    /** 識別子を受け取る公開メソッド名 */
    private Set<String> identityTakingPublicMethods(String source) {
        Set<String> methods = new LinkedHashSet<>();
        Matcher matcher = PUBLIC_METHOD.matcher(source);
        while (matcher.find()) {
            if (takesIdentityArgument(matcher.group(2))) methods.add(matcher.group(1));
        }
        return methods;
    }

    private boolean isWired(String body) {
        return RESOLUTION_TOKENS.stream().anyMatch(body::contains);
    }

    // ================================================================

    @Test
    @DisplayName("名前・車号を受け取る公開検索メソッドはすべて旧識別子の解決を通る")
    void everyIdentityTakingSearchResolvesFormerIdentities() {
        String source = serviceSource();
        Map<String, String> bodies = publicMethodBodies(source);

        List<String> unwired = new ArrayList<>();
        for (String method : identityTakingPublicMethods(source)) {
            if (EXEMPT_SERVICE_METHODS.contains(method)) continue;
            if (!isWired(bodies.getOrDefault(method, ""))) unwired.add(method);
        }

        assertThat(unwired)
                .as("名前・車号で引けるのに旧識別子を解決していない検索経路がある。"
                        + "統合ウィザードの「旧顧客名・旧車番でも検索できます」が"
                        + "その画面では嘘になる。resolveFormerIdentityHits を通すこと")
                .isEmpty();
    }

    @Test
    @DisplayName("既知の配線済みブランチが1つも欠けていない（改名・退行の検知）")
    void knownBranchesStayWired() {
        String source = serviceSource();
        Map<String, String> bodies = publicMethodBodies(source);

        for (String method : KNOWN_WIRED_BRANCHES) {
            assertThat(bodies).as("検索メソッドが消えた/改名された: " + method).containsKey(method);
            assertThat(isWired(bodies.get(method)))
                    .as(method + ": 旧識別子の解決が外れている").isTrue();
        }
    }

    @Test
    @DisplayName("CustomerController が叩く検索は配線済みか、識別子入力が無いかのどちらか")
    void controllerOnlyReachesWiredSearches() {
        String serviceSource = serviceSource();
        Map<String, String> bodies = publicMethodBodies(serviceSource);
        String controllerSource =
                readSource("src/main/java/com/scrapmetalrecycling/controller/CustomerController.java");

        Set<String> called = new LinkedHashSet<>();
        Matcher matcher = Pattern.compile("customerService\\.(\\w+)\\s*\\(").matcher(controllerSource);
        while (matcher.find()) called.add(matcher.group(1));
        assertThat(called).as("Controller からの呼び出しを抽出できていること").isNotEmpty();

        List<String> unclassified = new ArrayList<>();
        for (String method : called) {
            if (CONTROLLER_METHODS_WITHOUT_IDENTITY_INPUT.contains(method)) continue;
            if (isWired(bodies.getOrDefault(method, ""))) continue;
            unclassified.add(method);
        }

        assertThat(unclassified)
                .as("Controller が到達できるのに旧識別子を解決しない検索経路がある。"
                        + "配線するか、識別子入力を持たないことを明示して"
                        + "CONTROLLER_METHODS_WITHOUT_IDENTITY_INPUT に登録すること")
                .isEmpty();
    }

    @Test
    @DisplayName("旧識別子の解決は1実装しかない（ブランチごとの再実装を許さない）")
    void resolutionHasSingleImplementation() {
        String source = serviceSource();

        // 「統合先が現役か」の判定はこの1か所だけ。各ブランチに書き散らすと
        // 連鎖統合（A→B→C）の扱いが経路ごとにズレる
        assertThat(countOf(source, "getMergedIntoCustomerId() != null"))
                .as("統合先の現役判定が複数箇所にある（共通実装に寄せること）")
                .isEqualTo(1);

        // 「旧: ○○」の印付けも1か所
        assertThat(countOf(source, "setMatchedFormerIdentity("))
                .as("旧識別子の印付けが複数箇所にある（FormerIdentityHit に寄せること）")
                .isEqualTo(1);
    }

    private static int countOf(String haystack, String needle) {
        int count = 0;
        for (int i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) count++;
        return count;
    }
}
