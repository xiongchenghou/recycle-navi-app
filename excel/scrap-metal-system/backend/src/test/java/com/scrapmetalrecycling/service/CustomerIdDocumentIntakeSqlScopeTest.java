package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 預かり（顧客未定の写し）の SQL 口径ガード（V77）。
 *
 * <p>{@code CustomerIdDocumentSqlScopeTest} と同じ規律を、新しい表にも敷く ——
 * <b>新しい表を足したときに古い表の守りだけが残る</b>のが、この repo が繰り返している形なので。</p>
 *
 * <p>⚠️ この検査は文字列を見るだけで SQL を<b>実行しない</b>。列名の綴りや三値論理の正しさは
 * ここでは分からない（実 PostgreSQL での確認は別途行う）。</p>
 */
@DisplayName("預かりの SQL 口径ガード（V77）")
class CustomerIdDocumentIntakeSqlScopeTest {

    private static final Path SERVICE = Paths.get(
            "src/main/java/com/scrapmetalrecycling/service/CustomerIdDocumentIntakeService.java");

    private String source() throws IOException {
        assertThat(SERVICE).as("サービス本体: " + SERVICE).exists();
        return Files.readString(SERVICE, StandardCharsets.UTF_8);
    }

    private String methodBody(String source, String signatureFragment) {
        int start = source.indexOf(signatureFragment);
        assertThat(start).as("メソッドが見つかること: " + signatureFragment).isGreaterThan(0);
        int end = source.indexOf("\n    }", start);
        assertThat(end).as("メソッドの終端が見つかること: " + signatureFragment).isGreaterThan(start);
        return source.substring(start, end);
    }

    @Test
    @DisplayName("一覧は image_bytes を一切選ばない（受付の画面が開くたびに数 MB を運ばない）")
    void theListingNeverCarriesBytes() throws IOException {
        String body = methodBody(source(), "public List<IntakeSummary> listPending(");
        assertThat(body)
                .as("預かりが 10 件あれば 30MB。しかも一覧は使う用の無い人にも開ける")
                .doesNotContain("image_bytes");
        assertThat(body)
                .as("SELECT * は将来 image_bytes を静かに巻き込む")
                .doesNotContain("SELECT *");
    }

    @Test
    @DisplayName("一覧は証明書番号も返さない（顧客が決まる前の画面に番号を並べない）")
    void theListingNeverCarriesTheDocumentNumber() throws IOException {
        assertThat(methodBody(source(), "public List<IntakeSummary> listPending("))
                .doesNotContain("doc_no");
    }

    @Test
    @DisplayName("画像バイトに触れるのは image と attach だけ")
    void onlyTwoMethodsTouchBytes() throws IOException {
        String source = source();
        assertThat(methodBody(source, "public CustomerIdDocumentService.StoredImage image("))
                .as("取得は当然バイトを読む").contains("image_bytes");
        assertThat(methodBody(source, "public long attach("))
                .as("紐付けは預かりから顧客側へバイトを移す").contains("image_bytes");
        for (String other : List.of("public List<IntakeSummary> listPending(",
                "public void delete(")) {
            assertThat(methodBody(source, other))
                    .as(other + " は画像バイトに触れないこと")
                    .doesNotContain("image_bytes");
        }
    }

    @Test
    @DisplayName("🔴 画像を返す経路は監査を書いてからバイトを読む（順序が逆だと記録なしで出て行く）")
    void theAuditIsWrittenBeforeTheBytesAreRead() throws IOException {
        String body = methodBody(source(), "public CustomerIdDocumentService.StoredImage image(");
        int audit = body.indexOf("INTAKE_VIEW");
        int byteRead = body.indexOf("image_bytes");
        assertThat(audit).as("閲覧監査を書いていること").isGreaterThan(0);
        assertThat(byteRead).as("バイトを読んでいること").isGreaterThan(0);
        assertThat(audit)
                .as("監査の INSERT が落ちた回のバイトだけが記録なしで出て行く形にしない")
                .isLessThan(byteRead);
    }

    @Test
    @DisplayName("🔴 紐付けは行を掴んでから読む（2 人が同時に押しても 1 人ぶんしか通らない）")
    void attachLocksTheRow() throws IOException {
        assertThat(methodBody(source(), "public long attach("))
                .as("FOR UPDATE が無いと、同じ預かりが 2 人の顧客へ同時に紐付く")
                .contains("FOR UPDATE");
    }

    @Test
    @DisplayName("🔴 預かりは上書きしない（顧客未定では『同じ人の撮り直し』を系が判定できない）")
    void theIntakeNeverUpserts() throws IOException {
        assertThat(methodBody(source(), "public long save("))
                .as("ON CONFLICT を書くと、別人の証明書が前の行を潰しうる。"
                        + "顧客側（customer_id_documents）は顧客が決まっているので上書きしてよい ——"
                        + "前提が違うので、あちらの作法をここへ持ち込まない")
                .doesNotContain("ON CONFLICT");
    }

    @Test
    @DisplayName("紐付け済みの預かりは消せない（写しの出どころが分からなくなる）")
    void attachedIntakeRowsAreNotDeletable() throws IOException {
        assertThat(methodBody(source(), "public void delete("))
                .contains("INTAKE_ALREADY_ATTACHED");
    }
}
