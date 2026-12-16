package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.AdditionalMatchers.and;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * OCR の 4 つの結末（V74）。本物の API は叩かず、偽の {@link IdDocumentOcrClient} を挿す。
 *
 * <p><b>どの結末でも呼び出し元へ例外を返さない</b>のがこの service の約束 ——
 * 解析の失敗で写しの保存を巻き戻すのは本末転倒。結果は必ず {@code ocr_status} に残す。</p>
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("身分証 OCR（V74: SKIPPED / FAILED / DONE の分かれ道）")
class IdDocumentOcrServiceTest {

    @Mock private JdbcTemplate jdbc;
    @Mock private IdDocumentOcrClient client;

    /** 直列実行。非同期の待ち合わせをテストへ持ち込まない */
    private static final Executor DIRECT = Runnable::run;

    private IdDocumentOcrService service(boolean enabled, String apiKey) {
        return service(enabled, apiKey, 20_000_000);
    }

    /**
     * V92: 鍵の有無は service ではなく {@link IdDocumentOcrClient#isConfigured()} が答える。
     * 既存テストの「apiKey」引数は、その答えを偽実装へ流し込む形で残してある（空白 = 未設定）。
     */
    private IdDocumentOcrService service(boolean enabled, String apiKey, long maxDecodedPixels) {
        when(client.isConfigured()).thenReturn(apiKey != null && !apiKey.isBlank());
        return new IdDocumentOcrService(jdbc, client, DIRECT, enabled, 1568, maxDecodedPixels, true);
    }

    /** 既定は「鍵あり・既定エンジン」。個々のテストが必要なら上書きする */
    @BeforeEach
    void clientIsConfiguredByDefault() {
        when(client.isConfigured()).thenReturn(true);
        when(client.providerId()).thenReturn("anthropic");
        /* 2026-09-18 以降、service は天地の 2 通りを送る {@code extractOriented} を呼ぶ。
           これは interface の default メソッドなので、mock のままだと<b>既定値の empty</b>が
           返り、各テストが置いた {@code when(client.extract(...))} が一切効かなくなる。
           既定の実装（1 枚目だけを読む）へ通してやると、既存のテストはそのまま意味を保つ。
           2 枚送ることそのものは orientation の項で別に固定している。 */
        when(client.extractOriented(any(), any())).thenCallRealMethod();
    }

    /** 解析中の画像の指紋。柵（sha256）が効いているかを見るので、既定でも必ず持たせる */
    private static final String SHA = "a".repeat(64);

    private void documentExists() {
        documentExists(SHA);
    }

    private void documentExists(String sha256) {
        Map<String, Object> row = new HashMap<>();
        row.put("customer_id", 7L);
        row.put("side", "FRONT");
        row.put("mime", "image/jpeg");
        row.put("sha256", sha256);
        row.put("image_bytes", new byte[]{1, 2, 3});
        when(jdbc.queryForList(contains("FROM customer_id_documents WHERE id = ?"), eq(55L)))
                .thenReturn(List.of(row));
        /* 既定は「柵を通った」= 1 行更新。通らない便は各テストで 0 を立て直す。
           ⚠️ 引数の数はこの UPDATE の実物と<b>一致していなければならない</b>。
           ずれると mock は黙って既定値 0 を返し、「柵を通らなかった」便と区別がつかない
           —— 後続（主档への種別の書き込み）が走らなくなるだけで、失敗の形は出ない。 */
        when(jdbc.update(contains("ocr_status = 'DONE'"), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any()))
                .thenReturn(1);
    }

    @Test
    @DisplayName("選ばれたエンジンの鍵が無ければ SKIPPED（失敗ではない — 鍵が無いのは設定の話）。V92 からは client に聞く")
    void unconfiguredClientIsSkipped() {
        service(true, "  ").run(55L);

        ArgumentCaptor<Object> reason = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(contains("ocr_status = 'SKIPPED'"), reason.capture(), any(), eq(55L));
        assertThat(reason.getValue().toString())
                .as("どのエンジンの鍵が無いのかを残す（2 つになったので「無効」だけでは足りない）")
                .contains("anthropic");
        verify(client, never()).extract(any(), any());
    }

    @Test
    @DisplayName("機能ごと無効なら SKIPPED")
    void disabledIsSkipped() {
        service(false, "sk-test").run(55L);
        verify(jdbc).update(contains("ocr_status = 'SKIPPED'"), any(), any(), eq(55L));
    }

    @Test
    @DisplayName("読めなかった（拒否・空応答）なら FAILED")
    void emptyResultIsFailed() {
        documentExists();
        when(client.extract(any(), any())).thenReturn(Optional.empty());

        service(true, "sk-test").run(55L);

        verify(jdbc).update(contains("ocr_status = 'FAILED'"), any(), any(), eq(55L), any());
    }

    @Test
    @DisplayName("身分証として読めない画像（isReadable=false）も FAILED — 推測で埋めない")
    void unreadableImageIsFailed() {
        documentExists();
        when(client.extract(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields(null, null, null, null, null, null, false,
                        "身分証ではない画像")));

        service(true, "sk-test").run(55L);

        verify(jdbc).update(contains("ocr_status = 'FAILED'"), any(), any(), eq(55L), any());
    }

    @Test
    @DisplayName("読めたら DONE + 番号・有効期限を保存する")
    void successStoresTheFields() {
        documentExists();
        when(client.extract(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("架空 太郎", "架空県架空市テスト1-2-3",
                        "1970-01-01", "123456789012", "2030-03-31", "運転免許証", true, null)));

        service(true, "sk-test").run(55L);

        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(contains("ocr_status = 'DONE'"), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(), args.capture());
        assertThat(args.getAllValues().get(0)).isEqualTo("123456789012");
        assertThat(args.getAllValues().get(1)).isEqualTo(LocalDate.of(2030, 3, 31));
        assertThat(args.getAllValues().get(2))
                .as("証明書の種別も同じ柵の中で保存する")
                .isEqualTo("運転免許証");
        assertThat(args.getAllValues().get(11))
                .as("柵は行 id だけでなく、解析した画像の指紋も見る")
                .isEqualTo(SHA);
        assertThat(args.getAllValues().get(3))
                .as("正立していたなら控えは書き換えない（回す必要が無い）")
                .isNull();
        assertThat(args.getAllValues().get(4))
                .as("控えを書き換えないなら指紋も据え置き")
                .isNull();
    }

    @Test void receiptCopyReadsWithExistingProviderWithoutFillingCompanyMasterType() throws Exception {
        // Execute the production transaction manager; the unit fixture supplies its connection only.
        var source = org.mockito.Mockito.mock(javax.sql.DataSource.class);
        var connection = org.mockito.Mockito.mock(java.sql.Connection.class);
        when(jdbc.getDataSource()).thenReturn(source);
        when(source.getConnection()).thenReturn(connection);
        when(connection.getAutoCommit()).thenReturn(true);
        when(jdbc.queryForObject(contains("SELECT EXISTS(SELECT 1 FROM slip_legal_ledger"), eq(Boolean.class), eq(55L))).thenReturn(false);
        var row=new HashMap<String,Object>();
        row.put("customer_id",7L);row.put("side","FRONT");row.put("mime","image/jpeg");row.put("sha256",SHA);row.put("image_bytes",new byte[]{1,2,3});
        when(jdbc.queryForList(contains("FROM customer_id_document_intake WHERE id = ?"),eq(55L))).thenReturn(List.of(row));
        when(jdbc.update(contains("ocr_status = 'DONE'"),any(),any(),any(),any(),any(),any(),any(),any(),any(),any(),any(),any())).thenReturn(1);
        when(client.extract(any(),any())).thenReturn(Optional.of(new IdDocumentOcrClient.OcrFields("架空 太郎","架空県","1970-01-01","123456789012","2030-03-31","運転免許証",true,null)));
        var reader=service(true,"test-configured");reader.scheduleIntakeCopyAfterCommit(55L);
        verify(client,times(1)).extract(any(),any());
        verify(jdbc).update(contains("ocr_status = 'DONE'"),any(),any(),any(),any(),any(),any(),any(),any(),any(),any(),any(),any());
        assertThat(org.mockito.Mockito.mockingDetails(jdbc).getInvocations()).noneMatch(i->i.getArguments().length > 0 && String.valueOf(i.getArguments()[0]).contains("UPDATE customers"));
        var ordered = org.mockito.Mockito.inOrder(jdbc, connection);
        ordered.verify(jdbc).queryForList(contains("FOR UPDATE"), eq(55L));
        ordered.verify(jdbc).queryForObject(contains("SELECT EXISTS(SELECT 1 FROM slip_legal_ledger"), eq(Boolean.class), eq(55L));
        ordered.verify(jdbc).update(contains("ocr_status = 'DONE'"),any(),any(),any(),any(),any(),any(),any(),any(),any(),any(),any(),any());
        ordered.verify(connection).commit();
        verify(connection).setAutoCommit(false);
        verify(connection).setAutoCommit(true);
        verify(connection, never()).rollback();
        assertThat(reader.intakeInFlight(55L)).isFalse();
    }

    /* ══════════ 取り残しの拾い直し（2026-09-04 の監査 D 組） ══════════ */

    /**
     * 🔴 <b>後端が落ちると写しが「読み取り中」のまま永久に止まる。</b>
     *
     * <p>解析は executor の中でだけ生きているので、配布で再起動すると列も走行中も消え、
     * 行は {@code PENDING} のまま残る。終端へ落ちないので {@code ocr_error} も空 ——
     * 画面には「読み取り中」だけが出続け、誰にも気づけない。この repo は
     * 1 日に 5 便出した日があるので、稀な事故ではない。</p>
     */
    @Nested
    @DisplayName("取り残しの拾い直し")
    class SweepingStalledReadings {

        /** 既定は「どちらの表にも取り残しは無い」。掃除が 2 つの表を別々に見るので必要。 */
        @BeforeEach
        void noStalledRowsAnywhere() {
            when(jdbc.queryForList(contains("ocr_status = 'PENDING'"), eq(Long.class),
                    any(Object[].class))).thenReturn(List.of());
        }

        private void stalled(Long... ids) {
            stalled("customer_id_documents", ids);
        }

        /**
         * 表を名指しして「そこに取り残しが在る」と答えさせる。
         * <b>片方だけ返すことで、掃除が両表を別々に見ていることを実際に測れる</b>
         * （どちらの問い合わせにも同じ答えを返す作りだと、1 表しか見ていなくても通る）。
         */
        private void stalled(String table, Long... ids) {
            when(jdbc.queryForList(
                    and(contains("ocr_status = 'PENDING'"), contains("FROM " + table)),
                    eq(Long.class), any(Object[].class)))
                    .thenReturn(java.util.Arrays.asList(ids));
        }

        @Test
        @DisplayName("🔴 取り残された写しをもう一度解析へ回す")
        void aStalledReadingIsResubmitted() {
            stalled(55L);
            documentExists();
            when(client.extract(any(), any())).thenReturn(Optional.of(
                    new IdDocumentOcrClient.OcrFields("架空 太郎", null, null, "123456789012",
                            null, "運転免許証", true, null)));

            service(true, "sk-test").recoverStalled();

            verify(client).extract(any(), any());
        }

        @Test
        @DisplayName("拾う条件は「この JVM が起きる前」か「15 分より古い」の 2 つ")
        void theSweepAsksForBothKindsOfStalledRow() {
            stalled();
            service(true, "sk-test").recoverStalled();

            ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
            ArgumentCaptor<Object[]> args = ArgumentCaptor.forClass(Object[].class);
            verify(jdbc, times(2)).queryForList(sql.capture(), eq(Long.class), args.capture());
            assertThat(sql.getAllValues()).allSatisfy(q -> {
                assertThat(q).contains("created_at < ? OR created_at < ?");
                assertThat(q).as("現場の依頼を列から押し出さないための蓋").contains("LIMIT ?");
            });
            assertThat(sql.getAllValues())
                    .as("正式な写しと預かりの<b>両方</b>を見る（便6）")
                    .anySatisfy(q -> assertThat(q).contains("FROM customer_id_documents"))
                    .anySatisfy(q -> assertThat(q).contains("FROM customer_id_document_intake"));
            assertThat(args.getAllValues().getFirst()[2])
                    .isEqualTo(IdDocumentOcrService.SWEEP_BATCH);
        }

        /**
         * 🔴 <b>預かり側を拾い漏らすのがいちばん痛い。</b>
         * 正式な写しの取り残しは事務所で後から気づけるが、預かりは
         * <b>客が iPad の前に立っている最中</b>に「読み取り中」のまま止まる。
         */
        @Test
        @DisplayName("🔴 預かり（顧客未定）の取り残しも拾う")
        void stalledIntakeRowsAreSweptToo() {
            stalled("customer_id_document_intake", 77L);
            when(jdbc.queryForList(contains("FROM customer_id_document_intake WHERE id = ?"),
                    eq(77L))).thenReturn(List.of());
            List<Runnable> queued = new java.util.ArrayList<>();
            IdDocumentOcrService svc = new IdDocumentOcrService(
                    jdbc, client, queued::add, true, 1568, 20_000_000, true);

            svc.recoverStalled();

            assertThat(queued).as("預かりの取り残しが 1 件投げられる").hasSize(1);
            queued.forEach(Runnable::run);
            // 🔴 投げた先が<b>預かりの表</b>であることまで見る。件数だけだと、
            //    正式な写しを 2 回投げていても同じ 1 件に見える
            verify(jdbc).queryForList(
                    contains("FROM customer_id_document_intake WHERE id = ?"), eq(77L));
        }

        /**
         * 🔴 <b>まだ握っている写しには触らない。</b> 単線の列に 8 枚並んでいる日、
         * 後ろの写しは何分も PENDING のまま順番を待つ。時間だけで判断すると、
         * それを「止まっている」と誤読して同じ画像へ 2 回 API を投げる。
         */
        @Test
        @DisplayName("🔴 まだ列に居る写しは拾わない（二重に API を呼ばない）")
        void aReadingStillInFlightIsNeverPickedUp() {
            // ⚠️ <b>走らせない executor では何も測れない</b> —— 場を見ようが見まいが
            //    API は呼ばれないので、この断言は必ず通る（＝飾り）。
            //    投げられた仕事を<b>溜めておいて後から全部走らせる</b>ことで、
            //    「1 回ぶんしか投げていない」を実際に数える。
            List<Runnable> queued = new java.util.ArrayList<>();
            IdDocumentOcrService svc = new IdDocumentOcrService(
                    jdbc, client, queued::add, true, 1568, 20_000_000, true);
            documentExists();
            when(client.extract(any(), any())).thenReturn(Optional.of(
                    new IdDocumentOcrClient.OcrFields("架空 太郎", null, null, "123456789012",
                            null, "運転免許証", true, null)));

            svc.scheduleAfterCommit(55L);   // 列に並んだが、まだ走っていない
            stalled(55L);
            svc.recoverStalled();

            assertThat(queued)
                    .as("同じ写しを 2 回投げたら、外部 API 代を 2 回払う")
                    .hasSize(1);
            queued.forEach(Runnable::run);
            verify(client).extract(any(), any());
        }

        @Test
        @DisplayName("走り終わったら場から外れる（一度きりの永久除外にしない）")
        void aFinishedReadingLeavesTheInFlightSet() {
            documentExists();
            when(client.extract(any(), any())).thenReturn(Optional.of(
                    new IdDocumentOcrClient.OcrFields("架空 太郎", null, null, "123456789012",
                            null, "運転免許証", true, null)));
            IdDocumentOcrService svc = service(true, "sk-test");
            svc.scheduleAfterCommit(55L);   // DIRECT executor なので同期で走り切る

            stalled(55L);
            svc.recoverStalled();

            verify(client, org.mockito.Mockito.times(2)).extract(any(), any());
        }

        @Test
        @DisplayName("開関が OFF なら時計から呼ばれても何もしない")
        void theScheduledSweepRespectsTheSwitch() {
            new IdDocumentOcrService(jdbc, client, DIRECT, true, 1568, 20_000_000, false)
                    .sweepStalled();
            verify(jdbc, never()).queryForList(contains("ocr_status = 'PENDING'"), eq(Long.class),
                    any(Object[].class));
        }

        @Test
        @DisplayName("行を読めなくても外へ投げない（時計から呼ばれるので受け取る相手が居ない）")
        void aDatabaseFailureDuringTheSweepIsSwallowed() {
            when(jdbc.queryForList(contains("ocr_status = 'PENDING'"), eq(Long.class),
                    any(Object[].class)))
                    .thenThrow(new org.springframework.dao.DataAccessResourceFailureException("down"));

            service(true, "sk-test").recoverStalled();

            verify(client, never()).extract(any(), any());
        }
    }

    /* ══════════ 証件の種別（2026-09-04 の監査 D 組） ══════════ */

    /**
     * 🔴 <b>「何で本人確認したか」が主档に一度も入らなかった。</b>
     *
     * <p>読み取りは種別を返していたのに、書き戻しは {@code ocr_json} に丸ごと畳むだけで
     * {@code doc_type} にも {@code customers.id_document_type} にも入れていなかった。
     * 古物営業法の記録として一番効く一項が、JSON を開かないと分からない＝数えられない
     * 形で埋もれていた。</p>
     */
    @Test
    @DisplayName("🔴 読み取れた種別を主档の空欄へ運ぶ（人の値は上書きしない SQL で）")
    void theDocumentTypeReachesTheCustomerRecord() {
        documentExists();
        when(client.extract(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("架空 太郎", null, null, "123456789012",
                        null, "運転免許証", true, null)));

        service(true, "sk-test").run(55L);

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(sql.capture(), args.capture(), args.capture(), args.capture());
        assertThat(sql.getValue()).contains("id_document_type = ?");
        assertThat(sql.getValue())
                .as("既に人が入れている種別を、機械が読んだ値で塗り替えない")
                .contains("id_document_type IS NULL OR id_document_type = ''");
        assertThat(args.getAllValues().get(0)).isEqualTo("運転免許証");
        assertThat(args.getAllValues().get(2)).isEqualTo(7L);
    }

    @Test
    @DisplayName("種別が読めなかった便は主档を一切触らない（空で塗り潰さない）")
    void aMissingTypeWritesNothingToTheCustomerRecord() {
        documentExists();
        when(client.extract(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("架空 太郎", null, null, "123456789012",
                        null, "  ", true, null)));

        service(true, "sk-test").run(55L);

        verify(jdbc, never()).update(contains("id_document_type"), any(), any(), any());
    }

    /**
     * 🔴 <b>主档への書き込みは try の外。</b> 中に入れると、そこで落ちた瞬間に
     * 外側の {@code catch (Throwable)} が拾い、たった今 DONE にした行を FAILED へ落とす。
     * 読めていた氏名・住所ごと画面から消え、利用者は「読めなかった」と受け取って
     * もう一度撮り直す —— 同じ結果になるので、永久に直らない。
     */
    @Test
    @DisplayName("🔴 主档の更新が落ちても、読み取り結果は DONE のまま残す")
    void aFailureWritingTheTypeNeverUndoesTheReading() {
        documentExists();
        when(client.extract(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("架空 太郎", null, null, "123456789012",
                        null, "運転免許証", true, null)));
        when(jdbc.update(contains("id_document_type"), any(), any(), any()))
                .thenThrow(new org.springframework.dao.DataAccessResourceFailureException("db down"));

        service(true, "sk-test").run(55L);   // 呼び出し元へ漏らさない

        verify(jdbc, never()).update(contains("ocr_status = 'FAILED'"), any(), any(), any());
        verify(jdbc, never()).update(contains("ocr_status = 'FAILED'"), any(), any(), any(), any());
    }

    @Test
    @DisplayName("柵を通らなかった便（撮り直された）は主档にも書かない")
    void adiscardedReadingDoesNotTouchTheCustomerRecord() {
        documentExists();
        when(jdbc.update(contains("ocr_status = 'DONE'"), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any())).thenReturn(0);
        when(client.extract(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("前の客 一郎", null, null, "999999999999",
                        null, "在留カード", true, null)));

        service(true, "sk-test").run(55L);

        verify(jdbc, never()).update(contains("id_document_type"), any(), any(), any());
    }

    /* ══════════ 天地の 2 通りを送る（2026-09-18 大王裁定） ══════════ */

    /** 本物の JPEG を行に載せる（{@code new byte[]{1,2,3}} では回せないので null に落ちる）。 */
    private void documentExistsWithRealJpeg() throws java.io.IOException {
        java.awt.image.BufferedImage img =
                new java.awt.image.BufferedImage(40, 25, java.awt.image.BufferedImage.TYPE_INT_RGB);
        img.setRGB(1, 1, 0xFF0000);
        java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(img, "jpeg", buf);

        Map<String, Object> row = new HashMap<>();
        row.put("customer_id", 7L);
        row.put("side", "FRONT");
        row.put("mime", "image/jpeg");
        row.put("sha256", SHA);
        row.put("image_bytes", buf.toByteArray());
        when(jdbc.queryForList(contains("FROM customer_id_documents WHERE id = ?"), eq(55L)))
                .thenReturn(List.of(row));
        when(jdbc.update(contains("ocr_status = 'DONE'"), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any()))
                .thenReturn(1);
    }

    @Test
    @DisplayName("天地の 2 通りを 1 回の要求で送る（方向を聞いてから読み直す 2 往復にしない）")
    void sendsBothOrientationsInOneCall() throws java.io.IOException {
        documentExistsWithRealJpeg();
        when(client.extractOriented(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("架空 太郎", null, null, "123456789012",
                        null, "運転免許証", true, null)));

        service(true, "sk-test").run(55L);

        @SuppressWarnings("unchecked")
        ArgumentCaptor<List<byte[]>> sent = ArgumentCaptor.forClass(List.class);
        verify(client).extractOriented(sent.capture(), any());
        assertThat(sent.getValue()).as("そのままと 180 度回した方の 2 枚").hasSize(2);
        assertThat(sent.getValue().get(0)).isNotEqualTo(sent.getValue().get(1));
        verify(client, never()).extract(any(), any());
    }

    @Test
    @DisplayName("🔴 1 枚目が倒立と返ってきたら、控えも回して残す（読んだ絵と残す絵を一致させる）")
    void theStoredCopyIsRotatedWhenTheModelSaysSo() throws java.io.IOException {
        documentExistsWithRealJpeg();
        when(client.extractOriented(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("架空 太郎", null, null, "123456789012",
                        null, "運転免許証", true, null, null, null, null, 180)));

        service(true, "sk-test").run(55L);

        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).update(sql.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(), args.capture());
        assertThat(args.getAllValues().get(3))
                .as("控えを回したバイトが渡る")
                .isInstanceOf(byte[].class);
        assertThat((String) args.getAllValues().get(4))
                .as("指紋も差し替わる（据え置きだと控えと指紋が食い違う）")
                .isNotNull().hasSize(64).isNotEqualTo(SHA);
        assertThat(args.getAllValues().get(11))
                .as("書き換えは今までどおり柵の内側（撮り直されていれば向きごと捨てる）")
                .isEqualTo(SHA);
        byte[] rotated = (byte[]) args.getAllValues().get(3);
        assertThat(sql.getValue()).contains("mime = 'image/jpeg'", "byte_size = " + rotated.length,
                "image_bytes = COALESCE", "sha256 = COALESCE", "ocr_status = 'DONE'", "ocr_json = ?",
                "WHERE id = ? AND sha256 = ? AND ocr_status = 'PENDING'");
    }

    @Test
    @DisplayName("正立と返ってきたら控えは触らない")
    void theStoredCopyIsLeftAloneWhenAlreadyUpright() throws java.io.IOException {
        documentExistsWithRealJpeg();
        when(client.extractOriented(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("架空 太郎", null, null, "123456789012",
                        null, "運転免許証", true, null, null, null, null, 0)));

        service(true, "sk-test").run(55L);

        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).update(sql.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(), args.capture());
        assertThat(args.getAllValues().get(3)).isNull();
        assertThat(args.getAllValues().get(4)).isNull();
        assertThat(sql.getValue()).contains("ocr_status = 'DONE'").doesNotContain("mime = 'image/jpeg'", "byte_size = ");
    }

    /* ══════════ 撮り直しの追い越し（2026-09-03 の多観点レビュー critical #2） ══════════ */

    /**
     * 🔴 <b>飛んでいた解析が、撮り直した後の行に前の画像の中身を載せる。</b>
     *
     * <p>解析は非同期で数秒〜十数秒かかる。その間に撮り直すと、写しは
     * {@code ON CONFLICT (customer_id, side)} で<b>同じ行を使い回す</b>ので id は変わらない。
     * 柵が {@code WHERE id = ?} だけだと、前の画像の氏名・住所が新しい行に DONE として載る。
     * 別人の証件を撮り直した場合、A の情報が B の行に入る。</p>
     *
     * <p>⚠️ {@code ocr_status = 'PENDING'} だけでは<b>防げない</b> —— 撮り直しは status を
     * PENDING へ戻すので一致してしまう。効いているのは sha256 のほう。この 2 本はそこを見る。</p>
     */
    @Test
    @DisplayName("柵は sha256 を見る。撮り直された行（0 件更新）には結果を残さない")
    void staleResultIsDiscardedWhenTheImageChanged() {
        documentExists();
        // 書き戻しの時点では別の画像に差し替わっていた = 柵に弾かれて 0 行
        when(jdbc.update(contains("ocr_status = 'DONE'"), any(), any(), any(), any(), any(), any(),
                any(), any(), any(), any(), any(), any()))
                .thenReturn(0);
        when(client.extract(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("前の客 一郎", "前の住所", "1970-01-01",
                        "111111111111", "2030-03-31", "運転免許証", true, null)));

        service(true, "sk-test").run(55L);

        // 弾かれたあとに「念のため」で書き直さない。新しい画像には新しい解析が走っている
        verify(jdbc, never()).update(contains("ocr_status = 'FAILED'"), any(), any(), any(), any());
        verify(jdbc, never()).update(contains("ocr_status = 'FAILED'"), any(), any(), any());
    }

    @Test
    @DisplayName("書き戻しの WHERE に sha256 と PENDING の両方が入っている")
    void theWriteBackIsFencedOnBothTheDigestAndTheStatus() {
        documentExists();
        when(client.extract(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("架空 太郎", null, null, "123456789012",
                        null, "運転免許証", true, null)));

        service(true, "sk-test").run(55L);

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).update(sql.capture(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
        assertThat(sql.getValue())
                .as("行 id だけの柵は、撮り直しを一切防げない")
                .contains("sha256 = ?")
                .contains("ocr_status = 'PENDING'");
    }

    @Test
    @DisplayName("失敗の記録も柵の内側 — 古い失敗で新しい解析を「失敗」に見せない")
    void failuresAfterReadingAreAlsoFenced() {
        documentExists();
        when(client.extract(any(), any())).thenReturn(Optional.empty());

        service(true, "sk-test").run(55L);

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).update(sql.capture(), any(), any(), eq(55L), eq(SHA));
        assertThat(sql.getValue()).contains("sha256 = ?");
    }

    @Test
    @DisplayName("読めない日付は NULL に倒す（推測して埋めない）")
    void unparsableDateBecomesNull() {
        documentExists();
        when(client.extract(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("架空 太郎", null, null, "123456789012",
                        "令和12年3月31日", "運転免許証", true, null)));

        service(true, "sk-test").run(55L);

        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(contains("ocr_status = 'DONE'"), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(), args.capture());
        assertThat(args.getAllValues().get(1)).isNull();
    }

    @Test
    @DisplayName("クライアントが例外を投げても呼び出し元へ漏らさず FAILED に倒す")
    void clientExceptionNeverPropagates() {
        documentExists();
        when(client.extract(any(), any())).thenThrow(new IllegalStateException("boom"));

        IdDocumentOcrService service = service(true, "sk-test");
        assertThatCode(() -> service.run(55L)).doesNotThrowAnyException();
        verify(jdbc).update(contains("ocr_status = 'FAILED'"), any(), any(), eq(55L));
    }

    @Test
    @DisplayName("解析待ちの間に画像が消されていたら何もしない（異常ではない）")
    void deletedDocumentIsIgnored() {
        when(jdbc.queryForList(contains("FROM customer_id_documents WHERE id = ?"), eq(55L)))
                .thenReturn(List.of());

        service(true, "sk-test").run(55L);

        verify(jdbc, never()).update(contains("ocr_status"), any(), any(), any());
    }

    @Test
    @DisplayName("待ち行列が溢れたら FAILED として残す（黙って捨てない）")
    void rejectedExecutionIsRecorded() {
        Executor full = task -> { throw new RejectedExecutionException("queue full"); };
        IdDocumentOcrService service =
                new IdDocumentOcrService(jdbc, client, full, true, 1568, 20_000_000, true);

        service.scheduleAfterCommit(55L);

        verify(jdbc).update(contains("ocr_status = 'FAILED'"), any(), any(), eq(55L));
    }

    /** 長辺 2000px の PNG。縮小の閾値（1568px）を確実に超える */
    private static byte[] widePng() throws java.io.IOException {
        java.awt.image.BufferedImage image =
                new java.awt.image.BufferedImage(2000, 300, java.awt.image.BufferedImage.TYPE_INT_RGB);
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        assertThat(javax.imageio.ImageIO.write(image, "png", out)).isTrue();
        return out.toByteArray();
    }

    @Test
    @DisplayName("縮小で JPEG へ焼き直したら、渡す mime も image/jpeg にする")
    void reEncodedPngIsSentAsJpeg() throws java.io.IOException {
        Map<String, Object> row = new HashMap<>();
        row.put("customer_id", 7L);
        row.put("side", "FRONT");
        row.put("mime", "image/png");
        row.put("image_bytes", widePng());
        when(jdbc.queryForList(contains("FROM customer_id_documents WHERE id = ?"), eq(55L)))
                .thenReturn(List.of(row));
        when(client.extract(any(), any())).thenReturn(Optional.empty());

        service(true, "sk-test").run(55L);

        ArgumentCaptor<String> mime = ArgumentCaptor.forClass(String.class);
        verify(client).extract(any(), mime.capture());
        assertThat(mime.getValue())
                .as("JPEG のバイトを image/png と名乗ると API が拒み、"
                        + "「読めない身分証」と区別が付かない FAILED になる")
                .isEqualTo("image/jpeg");
    }

    @Test
    @DisplayName("縮小しなかった PNG は image/png のまま渡す")
    void untouchedPngKeepsItsMime() throws java.io.IOException {
        java.awt.image.BufferedImage small =
                new java.awt.image.BufferedImage(300, 200, java.awt.image.BufferedImage.TYPE_INT_RGB);
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(small, "png", out);

        Map<String, Object> row = new HashMap<>();
        row.put("customer_id", 7L);
        row.put("side", "FRONT");
        row.put("mime", "image/png");
        row.put("image_bytes", out.toByteArray());
        when(jdbc.queryForList(contains("FROM customer_id_documents WHERE id = ?"), eq(55L)))
                .thenReturn(List.of(row));
        when(client.extract(any(), any())).thenReturn(Optional.empty());

        service(true, "sk-test").run(55L);

        ArgumentCaptor<String> mime = ArgumentCaptor.forClass(String.class);
        verify(client).extract(any(), mime.capture());
        assertThat(mime.getValue()).isEqualTo("image/png");
    }

    @Test
    @DisplayName("読めない画像バイトは縮小せずそのまま送る（縮小の失敗で解析ごと諦めない）")
    void undecodableBytesArePassedThrough() {
        byte[] garbage = "not an image".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        IdDocumentOcrService.PreparedImage prepared =
                service(true, "sk-test").prepare(garbage, "image/png");
        assertThat(prepared.bytes()).isSameAs(garbage);
        assertThat(prepared.mime()).as("触っていないなら名乗りも変えない").isEqualTo("image/png");
    }

    @Test
    @DisplayName("画素数の予算を超える画像は<b>展開せずに</b>断る（解凍爆弾で OOM を起こさない）")
    void oversizedImagesAreRejectedBeforeDecoding() throws java.io.IOException {
        Map<String, Object> row = new HashMap<>();
        row.put("customer_id", 7L);
        row.put("side", "FRONT");
        row.put("mime", "image/png");
        row.put("image_bytes", widePng());   // 2000×300 = 600,000 画素
        when(jdbc.queryForList(contains("FROM customer_id_documents WHERE id = ?"), eq(55L)))
                .thenReturn(List.of(row));

        // 予算 1,000 画素 = この画像でも超える
        service(true, "sk-test", 1_000).run(55L);

        verify(client, never()).extract(any(), any());
        verify(jdbc).update(contains("ocr_status = 'FAILED'"), any(), any(), eq(55L));
    }

    @Test
    @DisplayName("予算内の画像はいつもどおり通る（門が広すぎ・狭すぎでないことの対照）")
    void imagesWithinTheBudgetStillGoThrough() throws java.io.IOException {
        Map<String, Object> row = new HashMap<>();
        row.put("customer_id", 7L);
        row.put("side", "FRONT");
        row.put("mime", "image/png");
        row.put("image_bytes", widePng());
        when(jdbc.queryForList(contains("FROM customer_id_documents WHERE id = ?"), eq(55L)))
                .thenReturn(List.of(row));
        when(client.extract(any(), any())).thenReturn(Optional.empty());

        service(true, "sk-test", 1_000_000).run(55L);

        verify(client).extract(any(), any());
    }

    @Test
    @DisplayName("Error（OutOfMemoryError 等）でも行は終端状態へ落とす — PENDING で放置しない")
    void errorsAlsoReachATerminalState() {
        documentExists();
        when(client.extract(any(), any())).thenThrow(new OutOfMemoryError("simulated"));

        assertThatCode(() -> service(true, "sk-test").run(55L)).doesNotThrowAnyException();
        verify(jdbc).update(contains("ocr_status = 'FAILED'"), any(), any(), eq(55L));
    }

    @Test
    @DisplayName("長すぎる証明書番号は 40 文字で切る（22001 で読み取り全体を FAILED にしない）")
    void longDocumentNumberIsClipped() {
        documentExists();
        when(client.extract(any(), any())).thenReturn(Optional.of(
                new IdDocumentOcrClient.OcrFields("架空 太郎", null, null, "9".repeat(120),
                        "2030-03-31", "運転免許証", true, null)));

        service(true, "sk-test").run(55L);

        ArgumentCaptor<Object> args = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(contains("ocr_status = 'DONE'"), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(), args.capture(),
                args.capture(), args.capture(), args.capture(), args.capture(), args.capture());
        assertThat((String) args.getAllValues().get(0))
                .as("doc_no VARCHAR(40)。読めた分は残す（全部捨てるほうが損）")
                .hasSize(40);
    }

    @Test
    @DisplayName("和暦や空文字の期限は NULL（parseDate の単体）")
    void parseDateIsForgiving() {
        assertThat(IdDocumentOcrService.parseDate(null)).isNull();
        assertThat(IdDocumentOcrService.parseDate("  ")).isNull();
        assertThat(IdDocumentOcrService.parseDate("令和12年3月31日")).isNull();
        assertThat(IdDocumentOcrService.parseDate("2030-03-31")).isEqualTo(LocalDate.of(2030, 3, 31));
    }

    @Test
    @DisplayName("🔴 有効期限が生年月日以前の読みは捨てる（生年月日の読み違い。期限切れ扱いにしない）")
    void anExpiryNotAfterBirthIsDropped() {
        assertThat(ocr("1990-05-06", "1990-05-06").expiresOn()).isNull();
        assertThat(ocr("1990-05-06", "1989-01-01").expiresOn()).isNull();
        assertThat(ocr("1990-05-06", "2020-05-06").expiresOn()).as("本当の期限切れは残す").isEqualTo("2020-05-06");
        assertThat(ocr(null, "2020-05-06").expiresOn()).isEqualTo("2020-05-06");
        assertThat(ocr("1990-05-06", null).expiresOn()).isNull();
    }

    private static IdDocumentOcrClient.OcrFields ocr(String birth, String expires) {
        return new IdDocumentOcrClient.OcrFields("架空 太郎", "架空県", birth, null, expires, "マイナンバーカード", true, null);
    }
}
