package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.imageio.ImageIO;
import java.awt.Image;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;

/**
 * 身分証 OCR の実行（V74）。保存が<b>コミットしてから</b>非同期で走る。
 *
 * <h2>この service の約束</h2>
 * <ul>
 *   <li><b>呼び出し元へ例外を返さない。</b> OCR が落ちても写しの保存は成立している —
 *       解析の失敗で保存を巻き戻すのは本末転倒。結末は必ず {@code ocr_status} に残す。</li>
 *   <li>キーが空／機能が無効なら {@code SKIPPED}（失敗ではない）。</li>
 *   <li>拒否・読めない画像・例外はすべて {@code FAILED} + <b>PII を含まない</b>短い説明。</li>
 * </ul>
 *
 * <p>ログに出すのは documentId / customerId / side / status / 所要時間だけ。
 * <b>氏名・住所・証件番号は 1 文字も書かない</b>（ログは監査より広い範囲に流れる）。</p>
 */
@Service
@Slf4j
public class IdDocumentOcrService {

    private static final ObjectMapper JSON = new ObjectMapper();
    /**
     * {@code customer_id_documents.doc_no VARCHAR(40)}。モデルが長い文字列を返しても
     * 22001 で読み取り全体を落とさないための切り詰め幅。
     *
     * <p>同じ列幅を {@link CustomerIdDocumentService#DOC_NO_MAX} も持っている（主档側の
     * {@code customers.id_document_no} が同じ 40 桁だから）。<b>片方だけ変えないこと</b> ——
     * 移行の VARCHAR を動かすなら両方と一緒に。</p>
     */
    static final int DOC_NO_MAX = 40;

    /**
     * 読み取りの対象。<b>表の名前はこの列挙の外から来ない</b>
     * —— SQL へ文字列として埋めるので、外から来る値を混ぜたら注入口になる。
     *
     * <p>顧客が決まる前の写しは {@code customer_id_document_intake} に居る（V77）。
     * 両表は OCR が触る列（side / mime / sha256 / image_bytes / ocr_*）を
     * <b>同じ名前で</b>持っているので、違うのは表の名前と「持ち主の列」だけ。
     * 預かりはまだ顧客に付いていないので {@code attached_customer_id}
     * （紐付け前は常に NULL）を見る —— これは記録ではなく<b>ログに出す用</b>。</p>
     *
     * <p>🔴 <b>預かりにも読み取りを走らせるのが便6 の要</b>。列も
     * {@code attach()} の引き継ぎも V77 の時点で用意されていたのに、
     * 「預かった直後に読む」の 1 ホップだけが繋がっていなかった。</p>
     */
    public enum Target {
        DOCUMENT("customer_id_documents", "customer_id"),
        INTAKE("customer_id_document_intake", "attached_customer_id");

        private final String table;
        private final String ownerColumn;

        Target(String table, String ownerColumn) {
            this.table = table;
            this.ownerColumn = ownerColumn;
        }

        String table() { return table; }

        String ownerColumn() { return ownerColumn; }
    }

    private final JdbcTemplate jdbc;
    /** V92 からは設定表で振り分ける {@link RoutingIdDocumentOcrClient}。鍵の有無もあちらに聞く。 */
    private final IdDocumentOcrClient client;
    private final Executor executor;
    private final boolean enabled;
    private final int maxEdgePixels;
    private final long maxDecodedPixels;
    private final boolean sweepEnabled;

    /**
     * この JVM が<b>実際に握っている</b>写しの id（列に並んでいる or 走っている）。
     *
     * <p>掃除が「まだ処理中」と「取り残された」を見分ける唯一の根拠。時間だけで当てようとすると、
     * 列の後ろで順番待ちしている写しを「止まっている」と誤判定して二重に API を呼ぶ。
     * <b>再起動すると空になる</b>ので、前の JVM が握ったまま落ちた写しは自動的に
     * 「取り残された」側へ回る —— それがこの掃除がいちばん拾いたい場合そのもの。</p>
     *
     * <p>⚠️ 鍵は<b>対象 + id</b>。id だけにすると、正式な写しの 5 番と預かりの 5 番が
     * 同じ物として扱われ、片方が走っている間もう片方が「処理中」に見えて掃除から漏れる。</p>
     */
    private final Set<String> inFlight = ConcurrentHashMap.newKeySet();
    /** 掃除が「署名済みで読めない」と知った預かり。枠を塞がないよう SQL で除く。署名は取り消せるので掃除のたびに確かめ直す。 */
    private final Set<Long> signedCopies = ConcurrentHashMap.newKeySet();

    /**
     * この JVM が立ち上がった時刻。<b>これより前に作られてまだ PENDING の写しは、
     * この JVM が一度も握っていない</b>＝確実に取り残されている（後端は 1 台構成）。
     * 配布のたびに起きるこの型を、時間の経過を待たずに拾うために持つ。
     */
    private final LocalDateTime bootedAt = LocalDateTime.now();

    public IdDocumentOcrService(JdbcTemplate jdbc,
                                IdDocumentOcrClient client,
                                @Qualifier("idDocumentOcrExecutor") Executor executor,
                                @Value("${app.id-document.ocr.enabled:true}") boolean enabled,
                                @Value("${app.id-document.ocr.max-edge-pixels:1568}") int maxEdgePixels,
                                @Value("${app.id-document.ocr.max-decoded-pixels:20000000}")
                                long maxDecodedPixels,
                                @Value("${app.id-document.ocr.sweep.enabled:true}")
                                boolean sweepEnabled) {
        this.jdbc = jdbc;
        this.client = client;
        this.executor = executor;
        this.enabled = enabled;
        this.maxEdgePixels = maxEdgePixels;
        this.maxDecodedPixels = maxDecodedPixels;
        this.sweepEnabled = sweepEnabled;
    }

    /**
     * コミット後に走らせる。トランザクションの中で走らせると、
     * <b>まだ見えていない行</b>を読みに行って毎回「画像が無い」になる。
     */
    public void scheduleAfterCommit(long documentId) {
        scheduleAfterCommit(Target.DOCUMENT, documentId);
    }

    /** 預かり（顧客未定）の行にも走らせる版。 */
    public void scheduleAfterCommit(Target target, long id) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            submit(target, id);
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { submit(target, id); }
        });
    }

    public boolean intakeInFlight(long id) { return inFlight.contains(key(Target.INTAKE,id)); }

    /** Server-only pending-job intent. Attach carries it with the image; new uploads clear ocr_json. */
    static String receiptCopyIntent(String sha256) {
        var pending = JSON.createObjectNode();
        pending.putObject("_ocrJob").put("version",1).put("purpose","RECEIPT_COPY").put("sourceSha256",sha256);
        return pending.toString();
    }

    private static boolean receiptCopyOnly(Object raw,String sha256) {
        if(raw==null) return false;
        try {
            var job=JSON.readTree(raw.toString()).path("_ocrJob");
            return job.isObject() && job.path("version").isInt() && job.path("version").intValue()==1
                && "RECEIPT_COPY".equals(job.path("purpose").textValue())
                && sha256!=null && sha256.equals(job.path("sourceSha256").textValue());
        } catch(Exception invalid) {return false;}
    }

    /** Receipt image copy helper: reuse the provider but never fill a company's document mark. */
    public void scheduleIntakeCopyAfterCommit(long id) {
        Runnable dispatch=()->submit(Target.INTAKE,id,false);
        if(!TransactionSynchronizationManager.isSynchronizationActive()) {dispatch.run();return;}
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() {dispatch.run();}
        });
    }

    private static String key(Target target, long id) {
        return target.name() + ":" + id;
    }

    private void submit(Target target, long documentId) {
        submit(target,documentId,true);
    }

    private void submit(Target target, long documentId, boolean fillMasterType) {
        final String inFlightKey = key(target, documentId);
        // ⚠️ 場へ載せるのは execute の<b>前</b>。後に置くと、単線の executor が
        //    先に走り切って remove した後に add することがあり、二度と外れない。
        inFlight.add(inFlightKey);
        try {
            executor.execute(() -> {
                try {
                    run(target, documentId, fillMasterType);
                } finally {
                    inFlight.remove(inFlightKey);
                }
            });
        } catch (RejectedExecutionException e) {
            inFlight.remove(inFlightKey);
            // 待ち行列が溢れた = 今は解析できない。黙って PENDING のまま残すと
            // 「いつまでも解析中」に見えるので、失敗として残して手動再取得へ誘導する。
            log.warn("id-document OCR queue is full target={} documentId={}", target, documentId);
            markFailed(target, documentId, "解析の待ち行列が一杯でした。時間をおいて再取得してください");
        }
    }

    /**
     * 1 枚ぶんの解析。<b>ここから外へ例外を出さない。</b>
     *
     * <p>トランザクション注解は<b>付けない</b>。ここは executor のラムダから
     * 自己呼び出しで入るので Spring のプロキシを通らず、付けても効かない
     * （効いているつもりの注解は、読む人を誤らせるぶん無いより悪い）。
     * 書き込みは常に単文の UPDATE 1 本なので、自動コミットで足りる。</p>
     */
    public void run(long documentId) {
        run(Target.DOCUMENT, documentId);
    }

    /** 対象を指定して 1 枚ぶん解析する。 */
    public void run(Target target, long documentId) {
        run(target,documentId,true);
    }

    private void run(Target target, long documentId, boolean fillMasterType) {
        long startedAt = System.currentTimeMillis();
        // 主档へ運ぶ証件の種別。DONE を書けたときだけ埋まる（下の finally で使う）。
        Long typeOwner = null;
        String extractedType = null;
        try {
            if(target==Target.INTAKE && CounterIntakeSourceProtection.referenced(jdbc,documentId)) return;
            if (!enabled) {
                markSkipped(target, documentId, "自動読み取りは無効です");
                return;
            }
            if (!client.isConfigured()) {
                // 鍵が無いのは設定の話で失敗ではない。どのエンジンの鍵かを残す（V92 で 2 つになった）
                markSkipped(target, documentId,
                        "読み取りエンジン「" + client.providerId() + "」の鍵が未設定です");
                return;
            }
            List<Map<String, Object>> rows = jdbc.queryForList(
                    "SELECT " + target.ownerColumn() + " AS customer_id, "
                            + "side, mime, sha256, image_bytes, ocr_json FROM " + target.table()
                            + " WHERE id = ?",
                    documentId);
            if (rows.isEmpty()) {
                // 解析を待つ間に消された。異常ではないので何もしない
                return;
            }
            Map<String, Object> row = rows.getFirst();
            // 🔴 **解析を始めた画像の指紋**。書き戻す時に「まだ同じ画像か」を問うために握る。
            //    行 id だけでは足りない —— 撮り直しは同じ行を使い回すので id は一致する。
            String sha256 = (String) row.get("sha256");
            // Freeze intent before DONE replaces ocr_json or upright rotation changes the image SHA.
            // This is required for restart sweeps and the pending intake -> document handoff too.
            if(receiptCopyOnly(row.get("ocr_json"),sha256)) fillMasterType=false;
            PreparedImage prepared = prepare((byte[]) row.get("image_bytes"), (String) row.get("mime"));

            // ⚠️ 渡す mime は<b>縮小後の実際の形式</b>。元の mime を使うと、JPEG へ焼き直した
            // バイトを image/png と名乗ることになり API に拒まれる —— しかも結末は
            // 「読めない身分証」と同じ FAILED なので、原因が画面からは一切分からない
            // 🔴 天地の 2 通りを 1 回の要求で送る（大王裁定 2026-09-18）。
            //
            // iPad 側は券面を切り抜いて長辺を横へ揃えて上げてくるので、残る不定は
            // <b>天地の 1 ビットだけ</b>。そのビットは絵柄からは決まらない。
            // 180 度回した方をここで作って両方送り、正立している方を読ませる。
            //
            // ⚠️ 片方だけ送って「たぶん正立」で読ませてはいけない —— 実機で確かめた通り、
            //    外れたときに返るのは空欄ではなく<b>筋の通った別人の氏名と住所</b>。
            //    有効期限まで 6 年ずれた例がある（法定台帳の「期限」欄と銅の可否を動かす値）。
            byte[] flipped = rotate180(prepared.bytes());
            Optional<IdDocumentOcrClient.OcrFields> result = flipped == null
                    ? client.extract(prepared.bytes(), prepared.mime())
                    : client.extractOriented(List.of(prepared.bytes(), flipped), prepared.mime());
            if (result.isEmpty() || !result.get().isReadable()) {
                markFailed(target, documentId, "画像から証明書の内容を読み取れませんでした", sha256);
                logOutcome(target, documentId, row, "FAILED", startedAt);
                return;
            }

            IdDocumentOcrClient.OcrFields fields = result.get();
            // 🔴 **読み取り結果は「解析した当の画像」にしか書かない。**
            //
            // 解析は非同期で数秒〜十数秒かかる。その間に同じ顧客の写しを撮り直すと、
            // 撮り直しは <b>同じ行を使い回す</b>（{@code ON CONFLICT (customer_id, side)}）ので
            // 行 id は変わらない。柵が {@code WHERE id = ?} だけだと、飛んでいた前回の解析が
            // <b>前の画像の氏名・住所</b>を新しい画像の行に DONE として載せる。
            // 別人の証件を撮り直した場合、A の情報が B の行に入る。
            //
            // ⚠️ {@code ocr_status = 'PENDING'} だけでは防げない —— 撮り直しは status を
            //    PENDING へ戻すので一致してしまう。<b>効いているのは sha256 のほう</b>。
            //    それでも両方を書くのは、既に DONE/FAILED へ落ちた行を二度書きしないため。
            // ⚠️ 種別も<b>この柵の中で</b>書く。ocr_json にしか残さないと、
            //    「何で本人確認したか」が JSON を開かないと分からない＝数えられない。
            String docType = clip(blankToNull(fields.docType()),
                    CustomerIdDocumentService.DOC_TYPE_MAX);

            /* 🔴 <b>読んだ絵と、控えとして残す絵を一致させる。</b>
               モデルが「1 枚目は 180 度回すと正立する」と言ったなら、控えも回して残す。
               台帳に載るのはこの写しなので、読んだ向きと残した向きが食い違うと、
               <b>画面では倒立しているのに項目は正しい</b>という説明のつかない物ができる。
               回すのは<b>保存してある元のバイト</b>（縮小前）—— 送った絵は API 用の縮小版。
               書き換えは下の柵（id + sha256 + PENDING）の中でしか起きないので、
               途中で撮り直されていれば向きも項目も一緒に捨てられる。 */
            byte[] uprightBytes = null;
            String uprightSha = null;
            if (fields.uprightRotationCw() != null && fields.uprightRotationCw() == 180) {
                uprightBytes = rotate180((byte[]) row.get("image_bytes"));
                if (uprightBytes != null) uprightSha = sha256Of(uprightBytes);
            }
            // 同じ画像の DONE と索引を原子的に保存する。先に顧客へ渡した写しも次回来店で照合できる。
            // 人の確認が読取中に終わっていても、その値は優先。空の読みで以前の値を消さない。
            final byte[] resultImage = uprightBytes;
            final String resultSha = uprightSha;
            // 「未定（届出後裏面に記載）」は、前に読めている住所を上書きしない（無ければ書いてある通りに残す）
            final boolean noAddress = com.scrapmetalrecycling.util.LedgerAddressRule.undetermined(fields.address());
            int written = writeSource(target,documentId,() -> jdbc.update("UPDATE " + target.table() + " SET doc_no = ?, expires_on = ?, "
                            + "doc_type = COALESCE(CAST(? AS VARCHAR), doc_type), "
                            // Only a server-created byte-array length is embedded, never request text.
                            // Store format/size with bytes/SHA/DONE; a later metadata error must not undo DONE.
                            + (resultImage == null ? "" : "mime = 'image/jpeg', byte_size = " + resultImage.length + ", ")
                            + "image_bytes = COALESCE(?, image_bytes), "
                            + "sha256 = COALESCE(CAST(? AS VARCHAR), sha256), "
                            + "ocr_status = 'DONE', ocr_json = ?, ocr_error = NULL, ocr_extracted_at = ?, "
                            + "id_name = CASE WHEN ocr_reviewed_at IS NULL THEN COALESCE(?, id_name) ELSE id_name END, "
                            + "id_address = CASE WHEN ocr_reviewed_at IS NULL THEN "
                            + (noAddress ? "COALESCE(id_address, ?)" : "COALESCE(?, id_address)") + " ELSE id_address END, "
                            + "id_birth_date = CASE WHEN ocr_reviewed_at IS NULL THEN COALESCE(?, id_birth_date) ELSE id_birth_date END"
                            + " WHERE id = ? AND sha256 = ? AND ocr_status = 'PENDING'",
                    clip(blankToNull(fields.docNo()), DOC_NO_MAX),
                    parseDate(fields.expiresOn()),
                    docType,
                    resultImage,
                    resultSha,
                    toJson(fields),
                    LocalDateTime.now(),
                    clip(blankToNull(fields.name()), CustomerIdDocumentService.ID_NAME_MAX),
                    clip(blankToNull(fields.address()), CustomerIdDocumentService.ID_ADDRESS_MAX),
                    parseDate(fields.birthDate()),
                    documentId,
                    sha256));
            if (written == 0) {
                // 撮り直された（sha が変わった）か、既に終端状態。**捨てるのが正しい。**
                // 新しい画像には新しい解析が走っているので、ここで何もしなくても穴は開かない。
                log.info("id-document OCR result discarded: the image changed while reading "
                        + "target={} documentId={}", target, documentId);
                return;
            }
            // ⚠️ 預かりの行はまだ顧客に付いていないので持ち主が NULL。素で unbox すると
            //    <b>読み取りに成功した直後に NPE</b> で落ち、外側の catch が
            //    たった今 DONE にした行を FAILED へ落とす（結果は消えないが画面は「失敗」になる）。
            Object owner = row.get("customer_id");
            typeOwner = owner == null ? null : ((Number) owner).longValue();
            extractedType = docType;
            logOutcome(target, documentId, row, "DONE", startedAt);
        } catch (OversizedImageException e) {
            // 圧縮は小さいのに展開すると巨大になる画像（解凍爆弾）。
            // 認証済みなら誰でも上げられるので、<b>展開する前に</b>断る。
            log.warn("id-document OCR rejected an oversized image target={} documentId={} pixels={}",
                    target, documentId, e.pixels);
            markFailed(target, documentId,
                    "画像の解像度が大きすぎます。もう少し小さい設定で取り込み直してください");
        } catch (Throwable e) {
            // ⚠️ Throwable まで受けるのは<b>行を必ず終端状態へ落とす</b>ため。
            // OutOfMemoryError は RuntimeException ではないので、catch を狭くすると
            // executor の uncaught handler へ抜け、行は PENDING・ocr_error は空のまま
            // 永久に「解析中」に見える（画面からは原因が一切分からない）。
            log.error("id-document OCR failed target={} documentId={} type={}", target, documentId,
                    e.getClass().getSimpleName());
            markFailed(target, documentId, "解析の途中で問題が起きました");
        } finally {
            // 🔴 <b>try の外</b>。主档への書き込みをあの中に入れると、ここで落ちた瞬間に
            //    外側の catch が拾って、たった今 DONE にした行を FAILED へ落とす ——
            //    読めていた氏名・住所ごと画面から消え、利用者は「読めなかった」と受け取って
            //    もう一度撮り直す（同じ結果になる）。写しの行と主档は別の話なので、
            //    主档が書けなくても読み取りの結果は残す。
            if(fillMasterType) fillCustomerDocumentType(typeOwner, extractedType);
        }
    }

    /**
     * 読み取れた証件の種別を主档へ運ぶ。<b>空のときだけ</b>入る（人の値は上書きしない）。
     *
     * <p>失敗しても外へ投げない —— 呼び元は非同期の executor で、受け取る相手が居ない。
     * 種別は写しの行にも残っているので、ここが落ちても行方不明にはならない。</p>
     */
    private void fillCustomerDocumentType(Long customerId, String docType) {
        // 空かどうかは fillDocumentTypeIfBlank が見ている。ここで二度見ない
        // ——「二重に守っている」という誤った安心のほうが有害（変異で1件も赤くならなかった）。
        if (customerId == null) return;
        try {
            CustomerIdDocumentService.fillDocumentTypeIfBlank(
                    jdbc, customerId, docType, LocalDateTime.now());
        } catch (RuntimeException e) {
            log.warn("id-document OCR could not record the document type customerId={} type={}",
                    customerId, e.getClass().getSimpleName());
        }
    }

    // ================================================================
    // 取り残しの拾い直し（2026-09-04 の監査 D 組）
    // ================================================================

    /**
     * 掃除が「止まっている」と見なすまでの時間。列に 8 枚並んで順番待ちしている写しを
     * 巻き込まない長さにする（外部 API 1 枚ぶんの上限 × 列の深さより十分に長い）。
     */
    static final int STALLED_AFTER_MINUTES = 15;

    /** 1 回の掃除で拾い直す上限。現場の依頼を列から押し出さないための蓋。 */
    static final int SWEEP_BATCH = 5;

    /**
     * 🔴 <b>「読み取り中」のまま永久に止まる写しを拾い直す。</b>
     *
     * <p>解析は executor の中でだけ生きている。後端が落ちる／配布で再起動すると、
     * 列に並んでいた写しも走っていた写しも消え、行は {@code PENDING} のまま残る。
     * 終端へ落ちないので {@code ocr_error} も空 —— 画面には「読み取り中」だけが出続け、
     * <b>誰にも気づけない</b>。この repo は 1 日に 5 便出した日があるので、稀な事故ではない。</p>
     *
     * <p><b>拾う根拠は 2 つ。</b>
     * ①{@link #bootedAt} より前に作られた ＝ この JVM は一度も握っていない（後端は 1 台）。
     * 配布の直後にこれで即座に拾える。
     * ②作られてから {@link #STALLED_AFTER_MINUTES} 分より古い ＝ 走っている最中でもない。
     * どちらの場合も {@link #inFlight} で最終確認するので、まだ握っている写しは絶対に触らない。</p>
     *
     * <p>二重に呼んでも壊れない —— 書き戻しは {@code sha256 + PENDING} の柵の内側なので、
     * 先に終わったほうが勝ち、後から来たほうは 0 行更新で捨てられる。無駄になるのは
     * API 呼び出し 1 回ぶんだけで、記録が壊れることはない。</p>
     */
    @Scheduled(fixedDelay = 300_000, initialDelay = 60_000)
    public void sweepStalled() {
        if (!sweepEnabled) return;
        recoverStalled();
    }

    /** 掃除の中身（時計と切り離してテストから直接呼ぶ）。 */
    void recoverStalled() {
        // ⚠️ <b>両方の表を見る</b>。預かり側だけ拾い漏らすと、客が iPad で読ませた写しが
        //    配布のたびに「読み取り中」のまま永久に止まる —— しかも客の目の前で止まる。
        for (Target target : Target.values()) {
            recoverStalled(target);
        }
    }

    private void recoverStalled(Target target) {
        // 印刷前の申告修正は署名を取り消して受付を残す（voidForEdit）。もう守られない写しは読み直せるよう除外を外す
        if (target == Target.INTAKE) signedCopies.removeIf(id -> !isSignedCopy(target, id));
        List<Long> ids;
        try {
            ids = jdbc.queryForList(
                    "SELECT id FROM " + target.table() + " WHERE ocr_status = 'PENDING' "
                            + "AND (created_at < ? OR created_at < ?)" + exceptSignedCopies(target)
                            + " ORDER BY created_at LIMIT ?",
                    Long.class,
                    bootedAt,
                    LocalDateTime.now().minusMinutes(STALLED_AFTER_MINUTES),
                    SWEEP_BATCH);
        } catch (RuntimeException e) {
            log.warn("id-document OCR sweep could not read the stalled rows target={} type={}",
                    target, e.getClass().getSimpleName());
            return;
        }
        for (Long id : ids) {
            if (id == null || inFlight.contains(key(target, id))) continue;
            if (isSignedCopy(target, id)) {
                signedCopies.add(id);
                log.warn("id-document OCR leaves a signed copy unread target={} documentId={}", target, id);
                continue;
            }
            // WARN で出す —— 静かに直すと「なぜか毎回時間がかかる」の原因が見えなくなる。
            log.warn("id-document OCR resubmitting a stalled reading target={} documentId={}",
                    target, id);
            submit(target, id);
        }
    }

    /**
     * 署名・伝票に結び付いた預かりは {@link #run} が入口で返すので、投げ直しても永久に {@code PENDING} のまま
     * （書き換えも禁止なので終端へ落とせない）。本番では 1 枚が 5 分ごとに 2,646 回投げ直され、
     * 古い順の枠も塞いでいた（2026-11-05 実測）。分からないときは今までどおり投げる（run が確かめ直す）。
     */
    private boolean isSignedCopy(Target target, long id) {
        if (target != Target.INTAKE) return false;
        try {
            return CounterIntakeSourceProtection.referenced(jdbc, id);
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** id は DB が返した Long だけなので文字列へ組んでよい。 */
    private String exceptSignedCopies(Target target) {
        if (target != Target.INTAKE || signedCopies.isEmpty()) return "";
        return " AND id NOT IN (" + signedCopies.stream().map(String::valueOf)
                .collect(java.util.stream.Collectors.joining(",")) + ")";
    }

    /**
     * 送る前に縮める。長辺が上限を超えていれば {@code SCALE_SMOOTH} で縮めて JPEG へ焼き直す。
     *
     * <p>読めない形式（標準 ImageIO は webp を読めない）や、極端に小さい画像は
     * <b>元のバイトをそのまま返す</b> —— 縮小の失敗で解析ごと諦める理由が無い。</p>
     *
     * <p><b>バイトと一緒に mime も返す。</b> 焼き直したのに元の mime を名乗ると、
     * 中身 JPEG・名乗り PNG の食い違いで API に拒まれる。バイトと名乗りは
     * 必ず同じ場所から出す —— 別々に持つと、いつかまたずれる。</p>
     */
    /**
     * 180 度回した JPEG を作る。作れなければ null（呼び出し側は 1 枚だけ送る形へ退がる）。
     *
     * <p>90 度ではなく 180 度しか要らないのは、iPad 側の切り抜きで<b>長辺が既に横</b>に
     * 揃っているため（{@code counterIdDocumentCrop.orientLongSideHorizontal}）。</p>
     */
    static byte[] rotate180(byte[] bytes) {
        if (bytes == null || bytes.length == 0) return null;
        try {
            BufferedImage src = ImageIO.read(new java.io.ByteArrayInputStream(bytes));
            if (src == null) return null;
            int w = src.getWidth(), h = src.getHeight();
            BufferedImage out = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
            java.awt.Graphics2D g = out.createGraphics();
            g.rotate(Math.PI, w / 2.0, h / 2.0);
            g.drawImage(src, 0, 0, null);
            g.dispose();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            if (!ImageIO.write(out, "jpeg", buf) || buf.size() == 0) return null;
            return buf.toByteArray();
        } catch (Exception e) {
            log.warn("id-document OCR could not rotate the image ({})", e.getClass().getSimpleName());
            return null;
        }
    }

    /** 控えを書き換えたときの指紋。列の規約は取り込み側と同じ（小文字 16 進）。 */
    static String sha256Of(byte[] bytes) {
        try {
            byte[] d = java.security.MessageDigest.getInstance("SHA-256").digest(bytes);
            StringBuilder sb = new StringBuilder(d.length * 2);
            for (byte b : d) sb.append(Character.forDigit((b >> 4) & 0xF, 16))
                               .append(Character.forDigit(b & 0xF, 16));
            return sb.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);   // SHA-256 は JRE の必須実装
        }
    }

    PreparedImage prepare(byte[] original, String mime) {
        if (original == null || original.length == 0) return new PreparedImage(original, mime);
        BufferedImage source;
        try {
            source = decodeWithinBudget(original);
            if (source == null) return new PreparedImage(original, mime);
        } catch (OversizedImageException e) {
            throw e;   // 上の run() が FAILED として記録する（元のバイトを外へ送らない）
        } catch (Exception e) {
            log.warn("id-document OCR could not read the image ({}), sending the original bytes",
                    e.getClass().getSimpleName());
            return new PreparedImage(original, mime);
        }
        try {
            int longest = Math.max(source.getWidth(), source.getHeight());
            if (longest <= maxEdgePixels) return new PreparedImage(original, mime);

            double scale = (double) maxEdgePixels / longest;
            int width = Math.max(1, (int) Math.round(source.getWidth() * scale));
            int height = Math.max(1, (int) Math.round(source.getHeight() * scale));
            Image scaled = source.getScaledInstance(width, height, Image.SCALE_SMOOTH);
            BufferedImage target = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
            target.getGraphics().drawImage(scaled, 0, 0, null);

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            if (!ImageIO.write(target, "jpeg", out) || out.size() == 0) {
                return new PreparedImage(original, mime);
            }
            return new PreparedImage(out.toByteArray(), "image/jpeg");
        } catch (Exception e) {
            log.warn("id-document OCR downscale skipped ({}), sending the original bytes",
                    e.getClass().getSimpleName());
            return new PreparedImage(original, mime);
        }
    }

    /**
     * ヘッダの寸法を先に読み、画素数の予算を超えるものは<b>展開せずに</b>弾く。
     *
     * <p>{@code ImageIO.read} は中身を全部展開してから寸法が分かるので、
     * 3MB の PNG が数ギガ画素に化ける「解凍爆弾」に対しては手遅れになる。
     * 本番は {@code -Xmx512m} の t3.medium なので、これは実際に落ちる経路。
     * （機種は 2026-09-10 に small→medium。ヒープ上限は systemd の設定なので据え置き。）</p>
     *
     * <p>予算の既定 2,000 万画素は、A4 300dpi（約 870 万画素）を余裕で包み、
     * かつ {@code TYPE_INT_RGB} 換算 80MB でヒープに収まる線として選んである。
     * ヒープを増やすなら {@code app.id-document.ocr.max-decoded-pixels} で上げられる。</p>
     *
     * @return 読めない形式なら null（元のバイトをそのまま送る）
     */
    private BufferedImage decodeWithinBudget(byte[] original) throws java.io.IOException {
        try (javax.imageio.stream.ImageInputStream in =
                     ImageIO.createImageInputStream(new ByteArrayInputStream(original))) {
            if (in == null) return null;
            java.util.Iterator<javax.imageio.ImageReader> readers = ImageIO.getImageReaders(in);
            if (!readers.hasNext()) return null;
            javax.imageio.ImageReader reader = readers.next();
            try {
                reader.setInput(in);
                long pixels = (long) reader.getWidth(0) * reader.getHeight(0);
                if (pixels > maxDecodedPixels) {
                    throw new OversizedImageException(pixels);
                }
                return reader.read(0);
            } finally {
                reader.dispose();
            }
        }
    }

    /** 展開したら予算を超える画像。呼び出し元は「読めなかった」ではなく専用の理由を残す */
    static final class OversizedImageException extends RuntimeException {
        private final long pixels;

        OversizedImageException(long pixels) {
            super("decoded pixels " + pixels + " exceeds the budget");
            this.pixels = pixels;
        }
    }

    /** 送るバイトと、その<b>実際の</b>形式。片方だけ持ち回らせないための組 */
    record PreparedImage(byte[] bytes, String mime) {
    }

    private void markSkipped(Target target, long documentId, String reason) {
        writeSource(target,documentId,() -> jdbc.update("UPDATE " + target.table() + " SET ocr_status = 'SKIPPED', ocr_error = ?, "
                        + "ocr_extracted_at = ? WHERE id = ?",
                reason, LocalDateTime.now(), documentId));
    }

    /**
     * 画像を読む前に呼ぶ版（待ち行列が溢れた等）。指紋がまだ無いので柵は張れないが、
     * この時点では「いま積んだ行」以外を指しようがない。
     */
    private void markFailed(Target target, long documentId, String reason) {
        markFailed(target, documentId, reason, null);
    }

    /**
     * 画像を読んだ後に呼ぶ版。<b>解析した当の画像にしか失敗を書かない。</b>
     * 撮り直された行へ古い失敗を書くと、走り出したばかりの新しい解析が
     * 画面では「失敗」に見え、利用者はもう一度撮り直す（直らない）。
     */
    private void markFailed(Target target, long documentId, String reason, String sha256) {
        try {
            if (sha256 == null) {
                writeSource(target,documentId,() -> jdbc.update("UPDATE " + target.table() + " SET ocr_status = 'FAILED', ocr_error = ?, "
                                + "ocr_extracted_at = ? WHERE id = ?",
                        reason, LocalDateTime.now(), documentId));
                return;
            }
            writeSource(target,documentId,() -> jdbc.update("UPDATE " + target.table() + " SET ocr_status = 'FAILED', ocr_error = ?, "
                            + "ocr_extracted_at = ? WHERE id = ? AND sha256 = ? AND ocr_status = 'PENDING'",
                    reason, LocalDateTime.now(), documentId, sha256));
        } catch (RuntimeException e) {
            // 失敗の記録にすら失敗した。ここで投げても受け取る相手が居ない（非同期）
            log.error("id-document OCR could not record the failure target={} documentId={}",
                    target, documentId);
        }
    }

    private void logOutcome(Target target, long documentId, Map<String, Object> row,
                            String status, long startedAt) {
        log.info("id-document OCR target={} documentId={} customerId={} side={} status={} elapsedMs={}",
                target, documentId, row.get("customer_id"), row.get("side"), status,
                System.currentTimeMillis() - startedAt);
    }

    private int writeSource(Target target,long id,java.util.function.IntSupplier write) {
        return target==Target.INTAKE ? CounterIntakeSourceProtection.writeIfMutable(jdbc,id,write) : write.getAsInt();
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    /** 列幅で切る。読めた分は残す —— 長すぎたからと全部捨てるほうが損 */
    static String clip(String value, int max) {
        if (value == null) return null;
        return value.length() <= max ? value : value.substring(0, max);
    }

    static LocalDate parseDate(String iso) {
        String value = blankToNull(iso);
        if (value == null) return null;
        try {
            return LocalDate.parse(value);
        } catch (DateTimeParseException e) {
            // 読めない形は「読めなかった」に倒す。推測して埋めない
            return null;
        }
    }

    private static String toJson(IdDocumentOcrClient.OcrFields fields) {
        try {
            return JSON.writeValueAsString(fields);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            return null;
        }
    }
}
