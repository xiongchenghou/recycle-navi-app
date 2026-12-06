package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * archive_YYYYMMDD 只読アクセスの口径ガード（Phase 0, vehicle-plate-customer-matching, 2026-09-04）。
 *
 * <p>この機能は 9/1 リセット後も候補の並び順を意味あるものにするために
 * {@code archive_YYYYMMDD} スキーマを読む。<b>archive の文字列を知ってよいのは
 * {@code CustomerHistoryMapper} だけ</b>にする —— 呼び出し側（{@code CustomerService}）が
 * schema 名を知ってしまうと、将来 archive の命名規則が変わったときに 2 か所を直すはめになる。</p>
 *
 * <p>⚠️ この検査は文字列を見るだけで SQL を<b>実行しない</b>（他の SqlScopeTest と同じ限界）。</p>
 */
@DisplayName("車号候補の来店先験 SQL 口径ガード（Phase 0）")
class CustomerHistorySqlScopeTest {

    private static final Path MAPPER = Paths.get(
            "src/main/java/com/scrapmetalrecycling/mapper/CustomerHistoryMapper.java");
    private static final Path SERVICE = Paths.get(
            "src/main/java/com/scrapmetalrecycling/service/CustomerService.java");
    private static final Path HISTORY_SERVICE = Paths.get(
            "src/main/java/com/scrapmetalrecycling/service/CustomerHistoryService.java");

    private String mapperSource() throws IOException {
        assertThat(MAPPER).as("マッパー本体: " + MAPPER).exists();
        return Files.readString(MAPPER, StandardCharsets.UTF_8);
    }

    private String serviceSource() throws IOException {
        assertThat(SERVICE).as("サービス本体: " + SERVICE).exists();
        return Files.readString(SERVICE, StandardCharsets.UTF_8);
    }

    private String historyServiceSource() throws IOException {
        assertThat(HISTORY_SERVICE).as("履歴サービス本体: " + HISTORY_SERVICE).exists();
        return Files.readString(HISTORY_SERVICE, StandardCharsets.UTF_8);
    }

    /** コメントを大まかに除去した本文（否定断言がコメント中の言及に化けないように） */
    private static String codeOnly(String source) {
        return source.replaceAll("/\\*(?s).*?\\*/", "").replaceAll("//[^\n]*", "");
    }

    /** メソッド本体を「宣言行から次の同じインデントの閉じ括弧まで」で切り出す */
    private String methodBody(String source, String signatureFragment) {
        int start = source.indexOf(signatureFragment);
        assertThat(start).as("メソッドが見つかること: " + signatureFragment).isGreaterThan(0);
        int end = source.indexOf("\n    }", start);
        assertThat(end).as("メソッドの終端が見つかること: " + signatureFragment).isGreaterThan(start);
        return source.substring(start, end);
    }

    @Test
    @DisplayName("阳性对照: マッパー本体は実在し archive の文字列を含む（否定断言が空振りしない証拠）")
    void mapperSourceIsNonEmptyAndMentionsArchive() throws IOException {
        String code = codeOnly(mapperSource());
        assertThat(code).as("ファイルが空/読めていないと以下の否定断言が全部空振りする").isNotBlank();
        assertThat(code).contains("archive");
    }

    @Test
    @DisplayName("archive の文字列は CustomerHistoryMapper にしか現れない（CustomerService は schema 名を知らない）")
    void archiveLiteralOnlyInHistoryMapper() throws IOException {
        String serviceCode = codeOnly(serviceSource());
        assertThat(serviceCode)
                .as("CustomerService は archive スキーマの命名を一切知らないこと"
                        + "（将来スキーマ名の規則が変わっても CustomerHistoryMapper だけ直せばよい）")
                .doesNotContain("archive_")
                .doesNotContain("ARCHIVE_SCHEMA");
    }

    @Test
    @DisplayName("CustomerHistoryMapper は1本も書き込まない（読むだけ）")
    void historyMapperNeverWrites() throws IOException {
        String code = codeOnly(mapperSource());
        assertThat(code)
                .as("並び順を補うためだけの機能が、うっかり書き込みを持つと"
                        + "9/1 リセットの裁定（アーカイブして隠す）を壊しかねない")
                .doesNotContain("INSERT INTO")
                .doesNotContain("UPDATE ")
                .doesNotContain("DELETE FROM");
    }

    @Test
    @DisplayName("9/1 リセットで清算した列には一切書き戻さない")
    void neverWritesBackToResetColumns() throws IOException {
        String mapperCode = codeOnly(mapperSource());
        String serviceCode = codeOnly(serviceSource());
        for (String forbidden : new String[]{
                "SET total_transactions", "SET last_transaction_at",
                "total_transactions =", "last_transaction_at ="}) {
            assertThat(mapperCode)
                    .as("CustomerHistoryMapper が9/1リセット列を書き換えないこと: " + forbidden)
                    .doesNotContain(forbidden);
        }
        String fillHistoryPriors = methodBody(serviceCode, "private void fillHistoryPriors(");
        assertThat(fillHistoryPriors)
                .as("fillHistoryPriors は customers.total_transactions/last_transaction_at を"
                        + "書き換えない（並び替えの材料にするだけ）")
                .doesNotContain("setTotalTransactions")
                .doesNotContain("setLastTransactionAt");
    }

    @Test
    @DisplayName("advancedSearchPaged（顧客一覧9,000行の経路）は fillHistoryPriors を呼ばない")
    void advancedSearchPagedDoesNotCallFillHistoryPriors() throws IOException {
        String source = serviceSource();
        String body = methodBody(source, "public Map<String, Object> advancedSearchPaged(");
        assertThat(body)
                .as("候補一覧（多くて数十件）専用の集計を、9,000行の一覧経路で毎回走らせない"
                        + "（fillUsualProducts と同じ既存の約束）")
                .doesNotContain("fillHistoryPriors")
                .doesNotContain("customerHistoryMapper");
    }

    @Test
    @DisplayName("阳性对照: searchByPlateNo と searchByPlateNoPrefix は fillHistoryPriors を呼ぶ")
    void plateSearchMethodsCallFillHistoryPriors() throws IOException {
        String source = serviceSource();
        assertThat(methodBody(source, "public List<CustomerDTO> searchByPlateNo("))
                .contains("fillHistoryPriors(results)");
        assertThat(methodBody(source, "public List<CustomerDTO> searchByPlateNoPrefix("))
                .contains("fillHistoryPriors(results)");
    }

    // ================================================================
    // 履歴パネル（GET /customers/{id}/history、2026-09-16）の口径
    // ================================================================

    @Test
    @DisplayName("阳性对照: 履歴サービスは実在し、退避側を読む語彙を持つ")
    void historyServiceSourceIsNonEmpty() throws IOException {
        String code = codeOnly(historyServiceSource());
        assertThat(code).as("ファイルが空/読めていないと以下の否定断言が全部空振りする").isNotBlank();
        assertThat(code).as("そもそも退避側を束ねる実装であること")
                .contains("ARCHIVE")
                .contains("historySlips");
    }

    @Test
    @DisplayName("CustomerHistoryService も schema 名を知らない（知ってよいのは Mapper だけ）")
    void historyServiceDoesNotKnowSchemaNames() throws IOException {
        String code = codeOnly(historyServiceSource());
        assertThat(code)
                .as("履歴パネルのサービスが退避スキーマの命名を持つと、"
                        + "命名規則が変わったとき直す場所が 2 か所になる。"
                        + "schema 名は Mapper が行に載せて渡すだけにすること")
                .doesNotContain("archive_")
                .doesNotContain("ARCHIVE_SCHEMA");
    }

    @Test
    @DisplayName("退避表に SELECT * を撃たない（列の増減で黙って形が変わらないように）")
    void neverSelectsStarFromArchive() throws IOException {
        String code = codeOnly(mapperSource());
        assertThat(code)
                .as("退避表は CREATE TABLE AS で作った写しで、列は本番の当時の形のまま。"
                        + "SELECT * だと public 側と列がずれた瞬間に UNION ALL が落ちる")
                .doesNotContain("SELECT *")
                .doesNotContain("select *");
    }

    @Test
    @DisplayName("historySlips は VOID を SQL で握り潰さない（作廃も返して画面が灰色にする）")
    void historySlipsDoesNotHardFilterVoid() throws IOException {
        String body = methodBody(codeOnly(mapperSource()),
                "public List<HistorySlipRow> historySlips(");
        assertThat(body)
                .as("作廃伝票を SQL で消すと includeVoid=true が嘘になり、"
                        + "「あの伝票どこ行った」を画面から追えなくなる。絞るのはサービス層の責務")
                .doesNotContain("VOID");
    }

    @Test
    @DisplayName("履歴の新メソッドも1本も書き込まない（阳性对照つき）")
    void historyMethodsAreReadOnly() throws IOException {
        String code = codeOnly(mapperSource());
        for (String method : new String[]{
                "public static List<String> archiveSchemas(",
                "public static List<Long> mergeChainSourceIds(",
                "public List<HistorySlipRow> historySlips(",
                "public List<HistoryItemRow> historyItems("}) {
            String body = methodBody(code, method);
            assertThat(body).as("メソッド本体が空でないこと（否定断言の空振り防止）: " + method)
                    .contains("SELECT");
            assertThat(body).as(method + " が書き込みを持たないこと")
                    .doesNotContain("INSERT INTO")
                    .doesNotContain("UPDATE ")
                    .doesNotContain("DELETE FROM");
        }
    }
}
