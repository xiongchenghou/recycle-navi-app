package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@code slip_photos} の取り扱い規律を機械で固定する。
 *
 * <p><b>なぜ要るか。</b> この表は 1 行に 2 種類のバイトを持つ —— 原図（最大 1MB）と
 * サムネ（最大 24KB）。一覧は 1 ページ最大 100 行なので、うっかり原図に触る SQL が
 * 1 本混ざるだけで一覧の応答が数 MB になる。V50 の教訓（{@code selectById} が
 * 全列を運ぶ）と同じ形が<b>新しい表の内部で</b>再演する経路なので、構造では防げない。</p>
 *
 * <p>典型的な壊れ方は悪意ではなく善意: 「撮影者も表示したい」と思った人が
 * メタ情報を取るのに全列取得を書く。それだけで原図 4 枚が JVM に乗る。</p>
 *
 * <p>リフレクションではメソッド本体の SQL 文字列を覗けないのでソースを読む
 * （{@code CustomerSearchFormerIdentityGuardTest} と同じ手段）。</p>
 *
 * <p>⚠️ <b>判定は必ず {@link #codeOnly()} を通す。</b> この守衛も被検査側も、
 * 説明のためにコメントの中で禁止形そのものを書く。生のソースへ否定断言を張ると
 * <b>自分の注意書きで落ちる</b>（実際に一度落ちた）。前端の
 * {@code utils/testing/sourceGuards.ts} が同じ理由で存在している。</p>
 */
@DisplayName("伝票写真の SQL 口径ガード（原図バイトを運ぶ場所を限定する）")
class SlipPhotoSqlScopeTest {

    private static final Path SERVICE =
            Paths.get("src/main/java/com/scrapmetalrecycling/service/SlipPhotoService.java");

    /** ソースの宣言順。チャンク分割の境界に使う */
    private static final String THUMBS = "public List<ThumbRow> thumbs(";
    private static final String LIST = "public List<PhotoMeta> list(";
    private static final String GET = "public StoredPhoto get(";
    private static final String ADD = "public SaveResult add(";
    private static final String DELETE = "public int delete(";
    private static final String COUNT = "private int count(";
    private static final String DECODE = "private static byte[] decode(";

    private String source() {
        try {
            return Files.readString(SERVICE, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** コメント（javadoc・ブロック・行）を落とした「実際に走るコード」だけ */
    private String codeOnly() {
        return source()
                .replaceAll("(?s)/\\*.*?\\*/", "")
                .replaceAll("(?m)//.*$", "");
    }

    /** from から to の直前までを切り出す（宣言順が前提） */
    private String chunk(String from, String to) {
        String code = codeOnly();
        int start = code.indexOf(from);
        int end = code.indexOf(to, start + 1);
        assertThat(start).as("『" + from + "』が見つかること").isGreaterThanOrEqualTo(0);
        assertThat(end).as("『" + to + "』が " + from + " の後に見つかること").isGreaterThan(start);
        return code.substring(start, end);
    }

    @Test
    @DisplayName("前提: コメント除去でコードが消えていない（否定断言が空振りしていない）")
    void sourceMaterialSurvivesCommentStripping() {
        String code = codeOnly();
        assertThat(code).as(SERVICE + " が読めていること").isNotBlank();
        // 陽性対照 — 狙いの構造が除去後も実在する
        assertThat(code).contains("FROM slip_photos");
        assertThat(code).contains(THUMBS).contains(LIST).contains(GET)
                .contains(ADD).contains(DELETE).contains(COUNT);
        // 除去が効いていること自体の対照（javadoc の目印はコードには残らない）
        assertThat(code).doesNotContain("<b>");
    }

    @Test
    @DisplayName("全列取得を書かない — 取る列は必ず明示する")
    void neverSelectsEverything() {
        assertThat(codeOnly()).doesNotContain("SELECT *");
    }

    @Test
    @DisplayName("原図バイトを運ぶのは「1 枚を開く」と「INSERT」の 2 メソッドだけ")
    void originalBytesAppearOnlyWhenOpeningOnePhotoOrInserting() {
        // 読み・書きの両方を含めて image_bytes が現れてよいのはこの 2 つ
        assertThat(chunk(GET, ADD)).contains("image_bytes");
        assertThat(chunk(ADD, DELETE)).contains("image_bytes");

        // それ以外のメソッドは 1 度も触らない
        assertThat(chunk(THUMBS, LIST))
                .as("一括サムネが原図を読むと 1 ページ 100 行で数 MB になる")
                .doesNotContain("image_bytes");
        assertThat(chunk(LIST, GET))
                .as("詳細を開いただけで原図 4 枚を引かない")
                .doesNotContain("image_bytes");
        assertThat(chunk(DELETE, COUNT)).doesNotContain("image_bytes");
        assertThat(chunk(COUNT, DECODE)).doesNotContain("image_bytes");
    }

    @Test
    @DisplayName("詳細一覧はサムネだけ運ぶ — 4 枚並べても最悪 96KB、原図なら 4MB")
    void metadataListingCarriesThumbnailsButNeverOriginals() {
        String list = chunk(LIST, GET);
        assertThat(list).contains("thumb_bytes");
        assertThat(list)
                .as("詳細を開いただけで原図 4 枚を引かない")
                .doesNotContain("image_bytes");
    }

    @Test
    @DisplayName("一括サムネはサムネ列だけを読む")
    void bulkThumbLookupReadsOnlyThumbnails() {
        assertThat(chunk(THUMBS, LIST)).contains("thumb_bytes");
    }

    @Test
    @DisplayName("作廃の判定を書き写していない — 門番は SlipService の 1 箇所だけ")
    void voidStatusIsNeverReimplementedHere() {
        // 生の "VOID" が現れたら、それは SlipService.assertPhotoMutable の書き写し。
        // 2026-08-08〜09 の欠陥 4 件はすべてこの形から出た
        assertThat(codeOnly()).doesNotContain("\"VOID\"");
        assertThat(codeOnly()).contains("assertPhotoMutable");
    }
}
