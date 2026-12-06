package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * リセット前置検査の<b>故障注入</b>（Codex 復審 002 P2-04）。
 *
 * <h2>なぜスクリプトを実際に走らせるのか</h2>
 * <p>復審 001 の P1-04 で「DB の失敗を全部『表が無い』に折り畳んでいた」を直したが、
 * <b>実行して確かめてはいなかった</b>。ここが壊れると
 * 「dispatcher が止まっている証拠を一度も得ないまま TRUNCATE まで進む」ので、
 * コードを読んで納得するだけでは足りない。</p>
 *
 * <p>本物の DB は使わない。{@code psql} を<b>差し替え</b>て、
 * 接続失敗・権限失敗・表はあるが読めない・止まっていない・積み残しあり、を注入する。
 * スクリプトは {@code --dry-run} で走らせるので、何も消さない。</p>
 */
@EnabledOnOs({OS.MAC, OS.LINUX})
@DisplayName("リセット前置検査: 確かめられないときは必ず止まる（故障注入）")
class ResetScriptFailClosedTest {

    private static final Path SCRIPT =
            Path.of("..").resolve("scripts").resolve("reset-for-golive.sh").normalize();

    /** psql を差し替えた PATH でスクリプトを走らせ、終了コードと出力を返す（--dry-run） */
    private Result run(String psqlBody) throws IOException, InterruptedException {
        return run(psqlBody, true);
    }

    /**
     * psql を差し替えた PATH でスクリプトを走らせ、終了コードと出力を返す。
     *
     * <p>{@code dryRun=false} でも、psql・pg_dump は差し替え済みで完全に無害
     * （実引数の {@code case "$*"} だけを見て答える。渡された SQL の中身は一切見ないし、
     * 実行もしない）なので、本物の DB には絶対に繋がらない。
     * これで初めて「非 dry-run で本当に止まるか」（復審003 P2-06）を確かめられる。</p>
     */
    private Result run(String psqlBody, boolean dryRun) throws IOException, InterruptedException {
        Path dir = Files.createTempDirectory("reset-gate-");
        Path fake = dir.resolve("psql");
        Files.writeString(fake, "#!/bin/sh\n" + psqlBody + "\n");
        Files.setPosixFilePermissions(fake, PosixFilePermissions.fromString("rwxr-xr-x"));
        // pg_dump も呼ばれうるので無害な差し替えを置く（--dry-run なら到達しないはず）
        Path dump = dir.resolve("pg_dump");
        Files.writeString(dump, "#!/bin/sh\nexit 0\n");
        Files.setPosixFilePermissions(dump, PosixFilePermissions.fromString("rwxr-xr-x"));

        // 開始伝票番号が必須
        List<String> args = new java.util.ArrayList<>(List.of("bash", SCRIPT.toString(), "100000"));
        if (dryRun) args.add("--dry-run");
        args.add("--local");
        ProcessBuilder pb = new ProcessBuilder(args);
        Map<String, String> env = pb.environment();
        env.put("PATH", dir + ":" + env.getOrDefault("PATH", "/usr/bin:/bin"));
        env.put("PGHOST", "test-host");
        env.put("PGDATABASE", "test-db");
        pb.redirectErrorStream(true);
        Process p = pb.start();
        String out = new String(p.getInputStream().readAllBytes());
        int code = p.waitFor();
        return new Result(code, out);
    }

    private record Result(int exitCode, String output) {
    }

    @Test
    @DisplayName("【本丸】DB に接続できない → 表が無いのと区別できないので停止する")
    void connectionFailureStops() throws Exception {
        Result r = run("echo 'psql: could not connect to server' >&2; exit 2");

        // どこで止まるかは問わない（接続確認でも dispatcher 検査でも良い）。
        // 大事なのは<b>止まること</b>と、削除対象の一覧まで進まないこと。
        assertThat(r.exitCode()).as("止まる").isNotZero();
        assertThat(r.output()).containsAnyOf("DB に繋がらない", "問い合わせ自体が失敗");
        assertThat(r.output()).doesNotContain("消えるもの");
    }

    @Test
    @DisplayName("【本丸】権限不足で読めない → 停止する（「表が無い」に化かさない）")
    void permissionFailureStops() throws Exception {
        Result r = run("echo 'ERROR:  permission denied for table price_dispatcher_state' >&2; exit 1");

        assertThat(r.exitCode()).isNotZero();
        assertThat(r.output()).containsAnyOf("DB に繋がらない", "問い合わせ自体が失敗");
        assertThat(r.output()).doesNotContain("消えるもの");
    }

    @Test
    @DisplayName("表はあるのに状態を読めない → 停止する")
    void tableExistsButQueryFailsStops() throws Exception {
        // 1 回目（to_regclass）は成功、2 回目（状態）は失敗
        // 接続確認と to_regclass は通し、<b>状態の問い合わせだけ</b>を落とす
        Result r = run("""
                case "$*" in
                  *to_regclass*) echo 'price_dispatcher_state|price_publish_outbox' ;;
                  *paused*)      echo 'ERROR: relation disappeared' >&2; exit 1 ;;
                  *)             echo '1' ;;
                esac
                """);

        assertThat(r.exitCode()).isNotZero();
        assertThat(r.output()).contains("dispatcher の状態を読めなかった");
        assertThat(r.output()).doesNotContain("消えるもの");
    }

    @Test
    @DisplayName("dispatcher が止まっていない → 停止する")
    void notPausedStops() throws Exception {
        Result r = run("""
                case "$*" in
                  *to_regclass*) echo 'price_dispatcher_state|price_publish_outbox' ;;
                  *paused*)      echo 'false|0' ;;
                  *)             echo '' ;;
                esac
                """);

        assertThat(r.output()).contains("公開価格 dispatcher の前提が満たされていない");
        assertThat(r.output()).contains("paused=false");
    }

    @Test
    @DisplayName("未投遞が残っている → 停止する")
    void backlogStops() throws Exception {
        Result r = run("""
                case "$*" in
                  *to_regclass*) echo 'price_dispatcher_state|price_publish_outbox' ;;
                  *paused*)      echo 'true|3' ;;
                  *)             echo '' ;;
                esac
                """);

        assertThat(r.output()).contains("公開価格 dispatcher の前提が満たされていない");
        assertThat(r.output()).contains("未投遞=3");
    }

    @Test
    @DisplayName("表が<b>確証を持って</b>無いときだけ検査を飛ばす（V44 未適用の環境）")
    void bothTablesProvablyAbsentSkips() throws Exception {
        Result r = run("""
                case "$*" in
                  *to_regclass*) echo '-|-' ;;
                  *)             echo '0' ;;
                esac
                """);

        assertThat(r.output()).contains("V44 未適用と確認済み");
    }

    @Test
    @DisplayName("止まっていて積み残しも無ければ通る（厳しくしすぎて運用を止めていない）")
    void pausedAndDrainedPasses() throws Exception {
        Result r = run("""
                case "$*" in
                  *to_regclass*) echo 'price_dispatcher_state|price_publish_outbox' ;;
                  *paused*)      echo 'true|0' ;;
                  *)             echo '0' ;;
                esac
                """);

        assertThat(r.output()).contains("dispatcher は停止済み・未投遞 0 件");
    }

    // ══════════ 復審003 P2-06: 非 dry-run で本当に止まるか（実 harness・psql/pg_dump は完全に無害） ══════════

    @Test
    @DisplayName("【復審003 P2-06】非 dry-run: dispatcher が止まっていない → 非零終了し、削除の前段にすら進まない")
    void notPausedStopsForRealOutsideDryRun() throws Exception {
        Result r = run("""
                case "$*" in
                  *to_regclass*) echo 'price_dispatcher_state|price_publish_outbox' ;;
                  *paused*)      echo 'false|0' ;;
                  *)             echo '' ;;
                esac
                """, false);

        // --dry-run では「消えるもの」まで表示して 0 で終わる（notPausedStops で確認済み）。
        // ここは非 dry-run なので、本当に非零で止まり、「消えるもの」の一覧にも
        // バックアップ・削除実行の段にも一切進んではいけない。
        assertThat(r.exitCode()).as("非 dry-run では本当に非零で止まる").isNotZero();
        assertThat(r.output()).contains("公開価格 dispatcher の前提が満たされていない");
        assertThat(r.output()).contains("paused=false");
        assertThat(r.output()).as("削除対象の一覧にすら進んでいない").doesNotContain("消えるもの");
        assertThat(r.output()).as("バックアップにも進んでいない").doesNotContain("バックアップ");
        assertThat(r.output()).as("削除実行にも進んでいない").doesNotContain("削除実行");
    }

    @Test
    @DisplayName("【復審003 P2-06】非 dry-run: 未投遞が残っている → 非零終了し、削除の前段にすら進まない")
    void backlogStopsForRealOutsideDryRun() throws Exception {
        Result r = run("""
                case "$*" in
                  *to_regclass*) echo 'price_dispatcher_state|price_publish_outbox' ;;
                  *paused*)      echo 'true|3' ;;
                  *)             echo '' ;;
                esac
                """, false);

        assertThat(r.exitCode()).as("非 dry-run では本当に非零で止まる").isNotZero();
        assertThat(r.output()).contains("公開価格 dispatcher の前提が満たされていない");
        assertThat(r.output()).contains("未投遞=3");
        assertThat(r.output()).as("削除対象の一覧にすら進んでいない").doesNotContain("消えるもの");
        assertThat(r.output()).as("バックアップにも進んでいない").doesNotContain("バックアップ");
        assertThat(r.output()).as("削除実行にも進んでいない").doesNotContain("削除実行");
    }

    // ══════════ 2026-09-01 追加の 2 つの門も fail-closed か ══════════
    //
    // どちらも「確かめられなかった」を「確かめた・問題なし」に化かさないことが肝。
    // dispatcher 検査（上）と同じ性質なので、同じ形で故障を注入して確かめる。

    /** dispatcher と archive の門を通したうえで、目的の検査まで到達させる土台 */
    private static String passUntilNewGates(String tail) {
        return """
                case "$*" in
                  *to_regclass*)       echo 'price_dispatcher_state|price_publish_outbox' ;;
                  *paused*)            echo 'true|0' ;;
                  *schemata*)          echo '0' ;;
                  *to_regprocedure*)   echo 't' ;;
                """ + tail + """
                  *)             echo '' ;;
                esac
                """;
    }

    @Test
    @DisplayName("外部キーの向きを読めない → 停止する（読めなかったを「衝突なし」にしない）")
    void foreignKeyDirectionQueryFailureStops() throws Exception {
        Result r = run(passUntilNewGates(
                "  *contype*) echo 'ERROR:  permission denied for table pg_constraint' >&2; exit 1 ;;"));

        assertThat(r.exitCode()).as("止まる").isNotZero();
        assertThat(r.output()).contains("外部キーの向き検査に失敗");
        assertThat(r.output()).doesNotContain("消えるもの");
    }

    @Test
    @DisplayName("残す表が消す表を参照している → 停止する（TRUNCATE は構造上そこで死ぬ）")
    void foreignKeyConflictStops() throws Exception {
        Result r = run(passUntilNewGates(
                "  *contype*) echo 'cash_account_states → cash_custody_handovers' ;;"));

        assertThat(r.exitCode()).as("止まる").isNotZero();
        assertThat(r.output()).contains("残す表が、消す表を参照している");
        assertThat(r.output()).contains("cash_account_states");
        assertThat(r.output()).doesNotContain("消えるもの");
    }

    @Test
    @DisplayName("未決済の検査を読めない → 停止する")
    void openItemsQueryFailureStops() throws Exception {
        Result r = run(passUntilNewGates("""
                  *contype*)          echo '' ;;
                  *awaiting_payment*) echo 'ERROR:  relation "shipments" does not exist' >&2; exit 1 ;;"""));

        assertThat(r.exitCode()).as("止まる").isNotZero();
        assertThat(r.output()).contains("未決済取引の検査に失敗");
        assertThat(r.output()).doesNotContain("消えるもの");
    }

    @Test
    @DisplayName("未決済がある + 非 dry-run → 停止し、意思表示の仕方を示す")
    void openItemsStopOutsideDryRun() throws Exception {
        Result r = run(passUntilNewGates("""
                  *contype*)          echo '' ;;
                  *awaiting_payment*) echo '  未入金の売鉄: 16 件  ¥25356027' ;;"""), false);

        assertThat(r.exitCode()).as("止まる").isNotZero();
        assertThat(r.output()).contains("まだ終わっていない取引がある");
        assertThat(r.output()).contains("25356027");
        assertThat(r.output()).as("逃げ道を示す（規則を出したら出口も出す）")
                .contains("ARCHIVE_WITH_OPEN_ITEMS=1");
        assertThat(r.output()).doesNotContain("アーカイブ + 消去");
    }

    @Test
    @DisplayName("未決済が無ければ静かに通る（厳しくしすぎて運用を止めていない）")
    void noOpenItemsPasses() throws Exception {
        Result r = run(passUntilNewGates("""
                  *contype*)          echo '' ;;
                  *awaiting_payment*) echo '' ;;"""));

        assertThat(r.output()).contains("未決済の取引は無い");
    }

    @Test
    @DisplayName("スクリプト本体が KEEP に公開価格の durable 表を含んでいる")
    void keepListStillCoversPublicPriceTables() throws IOException {
        String script = Files.readString(SCRIPT);
        for (String table : List.of("price_publish_outbox", "price_publish_delivery_attempts",
                "price_publish_error_receipts", "website_active_state_current",
                "excel_price_grants_consumed", "auth_token_epoch")) {
            assertThat(script).as(table + " が KEEP に無いと上線初日に消える")
                    .contains("'" + table + "'");
        }
    }
}
