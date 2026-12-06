package com.scrapmetalrecycling.config;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 「どの営業日か」を決めている箇所が<b>ゾーンを明示して</b>決めていることを見る。
 *
 * <h2>なぜこの護りが要るのか</h2>
 * <p>{@code LocalDate.now()}（引数なし）は JVM の既定時間帯を読む。既定が JST でない環境
 * ——CI の UTC、UTC 設定のサーバ——では日本時間 00:00〜09:00 のあいだ<b>前日</b>を返す。
 * {@code BusinessTimeZoneTest} が守っている二の矢（main() の {@code TimeZone.setDefault} と
 * surefire の {@code -Duser.timezone}）はこれを覆い隠すだけで、直してはいない。</p>
 *
 * <p>実害は「落ちる」ではなく「<b>同じ質問に二つの答えが出る</b>」形で現れていた。
 * 2026-09-16 時点で本番コードに実在していた 3 組:</p>
 * <ul>
 *   <li>売掛の延滞 —— 毎朝のリマインダ（{@code ReceivableReminderService}）は JST、
 *       画面のサマリー（{@code PaymentService}）は素の now。別の「今日」で数えていた</li>
 *   <li>ダッシュボードの「今日」—— {@code StatisticsController} は JST、
 *       {@code StatisticsService} は素の now。<b>同一リクエストの中で</b>二通り</li>
 *   <li>現金の対象日 —— 締め照会（{@code CashClosingQueryService}）は JST、
 *       日結の既定値（{@code CashManagementController}）は素の now</li>
 * </ul>
 *
 * <p>さらに {@code TaxReportService} の未来日付検査（ANOMALOUS_DATE = ERROR = 生成ブロック）は、
 * 比較される {@code transactionDate} 側だけが JST 化されて比較基準が素のままだった。
 * UTC で走ると当日の伝票が最大 9 時間<b>未来</b>に見え、月次 CSV の生成が止まる。</p>
 *
 * <p>⚠️ ここに挙がっているのは<b>業務日の判断</b>だけ。記録用の時刻
 * （{@code createdAt} / {@code voidedAt} / {@code sentAt} など）は対象外なので、
 * {@code LocalDateTime.now()} が残っているファイルがあるのは想定どおり。</p>
 */
@DisplayName("業務日の判断はゾーンを明示して決める")
class BusinessDateJudgmentSitesTest {

    private static final Path MAIN = Paths.get("src/main/java/com/scrapmetalrecycling");

    /** 業務日の判断しか置いていない＝素の LocalDate.now() が 1 つもあってはいけないファイル */
    private static final String[] DATE_JUDGMENT_FILES = {
            "service/PaymentService.java",
            "service/StatisticsService.java",
            "controller/StatisticsController.java",
            "controller/CashManagementController.java",
    };

    private static String codeOnly(String source) {
        return source.replaceAll("/\\*(?s).*?\\*/", "").replaceAll("//[^\n]*", "");
    }

    private String read(String relative) throws IOException {
        Path p = MAIN.resolve(relative);
        assertThat(Files.exists(p)).as("対象ファイルが実在すること: " + p).isTrue();
        return Files.readString(p, StandardCharsets.UTF_8);
    }

    @Test
    @DisplayName("陽性対照: 対象ファイルは実在し中身が読めている（否定断言が空振りしていない証拠）")
    void positiveControlTheFilesAreActuallyRead() throws IOException {
        for (String f : DATE_JUDGMENT_FILES) {
            String code = codeOnly(read(f));
            assertThat(code)
                    .as("%s を読めていること —— 空文字を走査して「0 件」と言っていないか", f)
                    .contains("class ")
                    .contains("JstBusinessDate");
        }
        assertThat(codeOnly(read("util/JstBusinessDate.java")))
                .as("陽性対照: 素の now を書けば検出できる形であること")
                .contains("LocalDate.now(ZONE)");
    }

    @Test
    @DisplayName("業務日を決めるファイルに素の LocalDate.now() が無い")
    void businessDateSitesNeverUseTheDefaultTimeZone() throws IOException {
        for (String f : DATE_JUDGMENT_FILES) {
            assertThat(codeOnly(read(f)))
                    .as("%s が引数なしの LocalDate.now() で業務日を決めている。"
                            + "既定時間帯が JST でない環境では 00:00〜09:00 に前日を指す —— "
                            + "JstBusinessDate.today() を使うこと", f)
                    .doesNotContain("LocalDate.now()");
        }
    }

    @Test
    @DisplayName("税理士報告の未来日付検査は、比較基準も JST で取る")
    void taxReportFutureDateCheckComparesAgainstJst() throws IOException {
        String code = codeOnly(read("service/TaxReportService.java"));
        int start = code.indexOf("List<CheckItem> runChecks(MonthData data)");
        assertThat(start).as("runChecks が見つかること").isGreaterThan(0);
        int end = code.indexOf("ANOMALOUS_DATE", start);
        assertThat(end).as("ANOMALOUS_DATE の検査が runChecks 内にあること").isGreaterThan(start);
        String section = code.substring(start, end);

        assertThat(section)
                .as("未来日付の比較基準が素の now。transactionDate は JST で書かれているので、"
                        + "UTC で走ると当日の伝票が未来に見え ANOMALOUS_DATE(ERROR) で月次 CSV が止まる")
                .contains("JstBusinessDate.now()")
                .doesNotContain("LocalDateTime.now()");
    }
}
