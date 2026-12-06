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
 * 身分証写しの SQL 口径ガード（V74）。
 *
 * <p>この画面は<b>顧客を開くたび</b>に状態を引く。そこに画像バイトが混ざると、
 * 一覧・詳細のたびに数 MB が JVM を往復する（V50 で operators に写真を置かなかったのと同じ話）。
 * 「今は選んでいない」はレビューでは守れないので、SQL の文字列で固定する。</p>
 *
 * <p>もう 1 つ固定するのが<b>監査と取得の順序</b> —— 画像を返すメソッドは
 * <b>監査を書いてからバイトを読む</b>。逆にすると、監査の INSERT が落ちた回のバイトだけが
 * 記録なしで出て行く。</p>
 *
 * <p>⚠️ この検査は文字列を見るだけで SQL を<b>実行しない</b>（{@code MapperSqlScopeTest} と同じ
 * 限界）。列名の綴りや GROUP BY の正しさはここでは分からない。</p>
 */
@DisplayName("身分証写し SQL 口径ガード（V74）")
class CustomerIdDocumentSqlScopeTest {

    private static final Path SERVICE =
            Paths.get("src/main/java/com/scrapmetalrecycling/service/CustomerIdDocumentService.java");

    private String source() throws IOException {
        assertThat(SERVICE).as("サービス本体: " + SERVICE).exists();
        return Files.readString(SERVICE, StandardCharsets.UTF_8);
    }

    /** メソッド本体を「宣言行から次の同じインデントの閉じ括弧まで」で切り出す */
    private String methodBody(String source, String signatureFragment) {
        int start = source.indexOf(signatureFragment);
        assertThat(start).as("メソッドが見つかること: " + signatureFragment).isGreaterThan(0);
        int end = source.indexOf("\n    }", start);
        assertThat(end).as("メソッドの終端が見つかること: " + signatureFragment).isGreaterThan(start);
        return source.substring(start, end);
    }

    /** {@code //} と {@code /* *}{@code /} のコメントを落とす。
     *  ⚠️ このリポジトリは<b>注釈の中に禁止形そのもの</b>を書くので、
     *  剥がさずに検索すると「守れている」と誤読する（memory: grep-must-strip-comments-first）。 */
    private static String codeOnly(String src) {
        String noBlock = src.replaceAll("(?s)/\\*.*?\\*/", " ");
        return noBlock.replaceAll("(?m)^\\s*//.*$", " ");
    }

    @Test
    @DisplayName("🔴 同じ面を撮り直したら証明書セットも必ず捨てる（前の人の氏名・住所が残らない）")
    void reshootClearsTheIdSet() throws IOException {
        String body = codeOnly(methodBody(source(), "public long save("));

        // 陽性対照: そもそも ON CONFLICT の reset を掴めていること。
        // これが落ちたら「0 件」は守れている証拠ではなく、切り出しが壊れた証拠
        assertThat(body)
                .as("撮り直しの reset 節そのものが在ること（無ければ以下の断言は空転する）")
                .contains("ON CONFLICT (customer_id, side) WHERE contact_id IS NULL DO UPDATE SET")
                .contains("ocr_json = NULL");

        // 🔴 本体: V96 の 4 列。落とすと「画像は新しいのに氏名・住所は前の人のまま」の行が出来る。
        //    ocr_status は 'PENDING' に戻るので、画面からはこの食い違いが見えない
        for (String column : List.of("id_name = NULL", "id_name_kana = NULL",
                "id_address = NULL", "id_birth_date = NULL")) {
            assertThat(body)
                    .as("撮り直しで " + column + " を撃たないと、前の人の証明書セットが残る")
                    .contains(column);
        }
    }

    @Test
    @DisplayName("🔴 反映は顧客主档へ 1 列も書かない（証明書セットが税理士 CSV へ出ていた穴）")
    void applyOcrNeverWritesTheCustomerMaster() throws IOException {
        String body = codeOnly(methodBody(source(), "LocalDate birthDate, String docNo, CurrentActor actor, Long contactId)"));

        // 陽性対照: 反映が確かに証件セットを書いていること（空の関数で通らないように）
        assertThat(body)
                .as("反映先が証明書セットであること")
                .contains("UPDATE customer_id_documents")
                .contains("id_address = COALESCE");

        // 🔴 本体
        assertThat(body)
                .as("customerService.update を通すと customers.name / address が書き換わり、"
                        + "仕入税額根拠 CSV の「住所」欄として税理士へ出る（裁定 C-0 / G4b）")
                .doesNotContain("customerService.update");
        assertThat(body)
                .as("UPDATE customers も同じこと")
                .doesNotContain("UPDATE customers");
    }

    @Test
    @DisplayName("状態の取得は image_bytes を一切選ばない（顧客を開くたびに数 MB を運ばない）")
    void statusQueryNeverSelectsImageBytes() throws IOException {
        String body = methodBody(source(), "public IdDocumentStatus status(long customerId, Long contactId)");
        assertThat(body)
                .as("状態だけを引く経路に画像バイトを混ぜない")
                .doesNotContain("image_bytes");
        assertThat(body)
                .as("SELECT * は将来 image_bytes を静かに巻き込む")
                .doesNotContain("SELECT *");
    }

    @Test
    @DisplayName("画像バイトに触れるのは save と image だけ（他の経路は 1 バイトも運ばない）")
    void onlyTheImageAccessorReadsBytes() throws IOException {
        String source = source();
        assertThat(methodBody(source, "public StoredImage image("))
                .as("取得は当然バイトを読む").contains("image_bytes");
        for (String other : List.of("public IdDocumentStatus status(long customerId, Long contactId)", "public void mark(",
                "public void delete(", "public OcrView ocrView(", "public void applyOcr(")) {
            assertThat(methodBody(source, other))
                    .as(other + " は画像バイトに触れないこと")
                    .doesNotContain("image_bytes");
        }
    }

    @Test
    @DisplayName("取得は監査を書いてからバイトを読む（順序が逆だと記録なしの閲覧が成立する）")
    void imageAuditsBeforeReadingBytes() throws IOException {
        String body = methodBody(source(), "public StoredImage image(");
        int auditCall = body.indexOf("audit.record(");
        int byteRead = body.indexOf("image_bytes");
        assertThat(auditCall).as("閲覧の監査を書いていること").isGreaterThan(0);
        assertThat(byteRead).as("バイトを読んでいること").isGreaterThan(0);
        assertThat(auditCall)
                .as("監査 → バイト の順であること（V22 cash_audit_log の極性）")
                .isLessThan(byteRead);
    }

    @Test
    @DisplayName("取得は読み取り専用トランザクションにしない（監査を書くため）")
    void imageIsNotReadOnly() throws IOException {
        String source = source();
        int method = source.indexOf("public StoredImage image(");
        assertThat(method).isGreaterThan(0);
        // 宣言の直前 1 行（＝トランザクション注解）だけを見る。
        // javadoc まで含めると「readOnly にするな」と書いた説明文に引っかかる
        String head = source.substring(0, method);
        int currentLineStart = head.lastIndexOf('\n');
        int previousLineStart = head.lastIndexOf('\n', currentLineStart - 1);
        String annotation = head.substring(previousLineStart + 1, currentLineStart).trim();
        assertThat(annotation).as("トランザクション注解が直前にあること").startsWith("@Transactional");
        assertThat(annotation)
                .as("readOnly=true にすると監査の INSERT が落ちる")
                .doesNotContain("readOnly");
    }

    @Test
    @DisplayName("削除は「写しを取った」標記を消さない（写しを取った事実は消えない）")
    void deleteDoesNotClearTheCopiedMark() throws IOException {
        String body = methodBody(source(), "public void delete(long customerId, String side, CurrentActor actor, Long contactId)");
        assertThat(body)
                .as("画像を消しても『いつ写しを取ったか』は残す。"
                        + "消すと古物営業法の記録が画像の有無に引きずられる")
                .doesNotContain("id_document_copied_at = NULL")
                .doesNotContain("UPDATE customers");
    }

    @Test
    @DisplayName("標記は 3 列を必ず一緒に書く（NULL クリアが列単位で漏れない）")
    void markWritesAllThreeColumnsTogether() throws IOException {
        String body = methodBody(source(), "public void mark(");
        assertThat(body)
                .contains("id_document_copied_at")
                .contains("id_document_copied_by")
                .contains("id_document_type");
    }

    @Test
    @DisplayName("表裏の並びは FRONT が先（アルファベット順だと BACK が先頭に来る）")
    void frontComesBeforeBack() throws IOException {
        // ⚠️ この守衛は 2026-09-03 の docNo 追加便（03ffd755）で<b>黙って消えていた</b>。
        // 守っている SQL は生きたままだったので事故にはならなかったが、
        // 「テストが消えたこと自体が誰にも見えない」のがこのリポジトリで何度も痛い目を見ている形。
        // 消すなら消したと言う。ここは戻す。
        String body = methodBody(source(), "public IdDocumentStatus status(long customerId, Long contactId)");
        assertThat(body)
                .as("画面は sides[0] を表面として扱う。面の名前をそのまま並べると BACK が先になる")
                .contains("CASE side WHEN 'FRONT' THEN 0 ELSE 1 END");
    }

    @Test
    @DisplayName("OCR の読み出しは生 JSON を返さない（番号は裁定により全号も返す）")
    void ocrViewNeverExposesRawJson() throws IOException {
        String source = source();
        assertThat(methodBody(source, "public OcrView ocrView(long customerId, String side, Long contactId)"))
                .as("伏せ字も併せて返すので、伏せ字化の経路は残っていること")
                .contains("IdDocumentMask.mask");

        // 生 JSON はモデルの出力そのままで、何が入っているか保証が無い。
        // 応答の<b>形</b>として持たせない。
        String ocrView = source.substring(source.indexOf("public record OcrView("));
        assertThat(ocrView.substring(0, ocrView.indexOf('}')))
                .doesNotContain("json").doesNotContain("Json");
    }

    @Test
    @DisplayName("OCR の応答は伏せ字と全号の両方を持つ（大王裁定 2026-09-03）")
    void ocrViewCarriesBothTheMaskedAndTheFullNumber() throws IOException {
        String source = source();
        String fieldsView = source.substring(source.indexOf("public record OcrFieldsView("));
        fieldsView = fieldsView.substring(0, fieldsView.indexOf('}'));
        assertThat(fieldsView)
                .as("操作員は「何が主档へ書かれるか」を確かめてから反映する。"
                        + "伏せ字しか出さないと確認しようが無い")
                .contains("docNo")
                .contains("docNoMasked");
    }

    @Test
    @DisplayName("写し 1 枚ごとの応答（SideStatus）は伏せ字しか持たない")
    void sideStatusOnlyCarriesTheMaskedNumber() throws IOException {
        // ⚠️ 名前を「状態の応答も伏せ字だけ」から変えた（2026-09-03）——
        // 状態の応答は<b>主档の全号</b> idDocumentNo を返すようになったので、
        // 旧い名前は「この検査が守っていない約束」を語っていた。
        // 見ているのは昔から SideStatus だけ。名前を実体に合わせる。
        String source = source();
        String sideStatus = source.substring(source.indexOf("public record SideStatus("));
        sideStatus = sideStatus.substring(0, sideStatus.indexOf('}'));
        assertThat(sideStatus).contains("docNoMasked");
        assertThat(sideStatus).doesNotContain("String docNo,");
    }
}
