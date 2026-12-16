package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.IdDocumentMask;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 顧客の身分証（運転免許証）写し（V74）。保存・状態・取得・削除・OCR の適用。
 *
 * <h2>設計の要点</h2>
 * <ul>
 *   <li><b>状態の取得は image_bytes を一切選ばない。</b> 顧客を開くたびに走る経路なので、
 *       画像バイトが混ざると数 MB が毎回往復する（V50 で写真を operators に置かなかった話）。
 *       {@code CustomerIdDocumentSqlScopeTest} が SQL 文字列で固定している。</li>
 *   <li><b>画像を返す経路は監査を先に書く。</b> 順序が逆だと、監査の INSERT が落ちた回の
 *       バイトだけが記録なしで出て行く。極性は V22 {@code cash_audit_log}。</li>
 *   <li><b>証件番号は完全な値を保持し、API へは必ず伏せて返す。</b>
 *       {@code operator_profiles.id_document_no} と同じ規約。</li>
 *   <li><b>画像を消しても「写しを取った」標記は消さない。</b> 写しを取った事実は
 *       画像の有無とは別で、消すと古物営業法の記録が画像の管理に引きずられる。</li>
 * </ul>
 *
 * <p>{@code JdbcTemplate} だけを使うのは V68 {@code ProductWebsiteImageService} の前例に倣う。
 * BYTEA と {@code ON CONFLICT} を素直に書けるほうが、この種の表では読みやすい。</p>
 */
@Service
@Slf4j
public class CustomerIdDocumentService {

    /** 3MB。移行の CHECK と同じ値 —— どちらか一方だけ変えない */
    static final int MAX_IMAGE_BYTES = 3_145_728;
    static final Set<String> ALLOWED_MIME = Set.of("image/jpeg", "image/png");
    /** 列幅（移行の VARCHAR と 1 対 1）。超過を PostgreSQL に判定させると 22001 で 500 になる */
    static final int DOC_TYPE_MAX = 30;
    /** {@code customers.id_document_no VARCHAR(40)}。写し側の同幅は {@link IdDocumentOcrService#DOC_NO_MAX}（両方一緒に動かす） */
    static final int DOC_NO_MAX = 40;
    /** {@code customer_id_documents.id_name VARCHAR(100)}（V96）。{@code customers.name} と同幅 */
    static final int ID_NAME_MAX = 100;
    /** {@code customer_id_documents.id_address VARCHAR(200)}（V96）。{@code customers.address} と同幅 */
    static final int ID_ADDRESS_MAX = 200;
    static final Set<String> SIDES = Set.of("FRONT", "BACK");
    /** 画像の出どころ。SCANNER = 複合機、UPLOAD = 画面からの手動 */
    public static final String SOURCE_SCANNER = "SCANNER";
    public static final String SOURCE_UPLOAD = "UPLOAD";
    /**
     * 客がカウンターの台に<b>自分で置いた</b>（便6・V102）。
     *
     * <p>UPLOAD（操作員が画面でファイルを選んだ）と混ぜない —— 誰が証件を扱ったかが違い、
     * 台帳の確認方法にも事故時の説明にも効く。一度混ぜると二度と分けられない。</p>
     */
    public static final String SOURCE_COUNTER = "COUNTER";

    private static final ObjectMapper JSON = new ObjectMapper();

    private final JdbcTemplate jdbc;
    private final CustomerIdDocumentAuditService audit;
    private final IdDocumentOcrService ocr;
    private final CustomerService customerService;

    public CustomerIdDocumentService(JdbcTemplate jdbc,
                                     CustomerIdDocumentAuditService audit,
                                     IdDocumentOcrService ocr,
                                     CustomerService customerService) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.ocr = ocr;
        this.customerService = customerService;
    }

    // ================================================================
    // 状態
    // ================================================================

    /**
     * 写しの状態。<b>画像バイトは 1 つも運ばない</b>（表裏の有無と OCR の状態だけ）。
     */
    @Transactional(readOnly = true)
    public IdDocumentStatus status(long customerId) {
        return status(customerId, null);
    }

    /**
     * @param contactId 法人の担当者（その人の写しの証件セットを読む）。null = 顧客本人（個人客）の写し
     */
    @Transactional(readOnly = true)
    public IdDocumentStatus status(long customerId, Long contactId) {
        CustomerMarkRow customer = requireCustomerRow(customerId);
        requireContactOwner(customerId, contactId);

        List<SideStatus> sides = jdbc.query(
                "SELECT side, doc_no, expires_on, ocr_status, ocr_reviewed_at, "
                        + "created_at, created_by_name, is_test "
                        + "FROM customer_id_documents WHERE customer_id = ? "
                        + (contactId == null ? "AND contact_id IS NULL " : "AND contact_id = ? ")
                        // 画面は sides[0] を表面として扱う。面の名前をそのまま
                        // 並べ替えるとアルファベット順で BACK が先頭に来てしまう
                        + "ORDER BY CASE side WHEN 'FRONT' THEN 0 ELSE 1 END",
                (rs, rowNum) -> new SideStatus(
                        rs.getString("side"),
                        true,
                        IdDocumentMask.mask(rs.getString("doc_no")),
                        rs.getObject("expires_on", LocalDate.class),
                        rs.getString("ocr_status"),
                        // 🔴 人が読み取り結果を見たか。**状態の応答に載っていないと
                        //    琥珀の「要確認」を出す材料が画面に無い**（V77 で列は在るのに
                        //    `getOcr` でしか読めず、小札は面ごとに OCR を取りに行けない）
                        rs.getObject("ocr_reviewed_at", LocalDateTime.class),
                        rs.getObject("created_at", LocalDateTime.class),
                        rs.getString("created_by_name"),
                        // テストの受付で預かった写し（V123）。顧客詳細で本物と見分けがつくように運ぶ
                        rs.getBoolean("is_test")),
                contactId == null ? new Object[]{customerId} : new Object[]{customerId, contactId});

        // 推定は既存の 1 か所から。ここには判断を書かない（上の注記を参照）
        CustomerCategoryResolver.Result category =
                CustomerCategoryResolver.resolve(customer.name(), customer.invoiceRegistration());

        IdSet idSet = readIdSet(customerId, contactId);

        return new IdDocumentStatus(
                customer.copiedAt() != null,
                customer.copiedAt(),
                customer.copiedBy(),
                customer.docType(),
                sides,
                idSet.address(),
                idSet.birthDate(),
                idSet.docNo(),
                customer.customerKind(),
                category.category().name(),
                category.basis(),
                category.certain(),
                idSet.name());
    }

    // ================================================================
    // 標記
    // ================================================================

    /**
     * 「写しを取った / 取っていない」の標記。
     *
     * <p>時刻と操作員は必ず一緒に書く（片方だけ古い値が残る形を作らない）。
     * <b>証件の種別だけは別扱い</b> —— 種別を伴わない「コピー済にする」で
     * {@code NULL} を書くと、読み取りや以前の取り込みが入れた種別が
     * <b>日常の操作で静かに消える</b>（古物営業法の記録として何で確認したかが分からなくなる）。
     * 種別を実際に渡したときだけ書き換える。</p>
     *
     * <p>「取っていない」へ戻すときは種別も消す —— 写しが無いのに
     * 「運転免許証で確認した」が残るほうが嘘になる。</p>
     *
     * <p>🔴 <b>既に立っている印は押し直さない。</b> この釦は写し済みの顧客にも
     * 常に出ている（{@code resolveIdDocumentActions} は隠さない）ので、無条件に
     * {@code now()} を書くと、うっかり押した一手で<b>最初に写しを取った日</b>が
     * 今日へ飛ぶ。古物営業法の記録として意味を持つのはその最初の日で、
     * {@link #save} と {@link #markPaperCopyOnly} は既にそう書いてある ——
     * ここだけが 3 つのうち 1 つ取り残されていた。</p>
     *
     * <p>種別だけは別で、<b>人が実際に選んだときは上書きしてよい</b>
     * （機械が読んだ値より人の申告が強い）。だから印とは別の文で書く。</p>
     */
    @Transactional
    public void mark(long customerId, boolean copied, String docType, CurrentActor actor) {
        requireCustomerRow(customerId);
        if (copied) {
            LocalDateTime now = LocalDateTime.now();
            // 印（日付と操作員）は必ず一対で、最初の一度だけ
            jdbc.update("UPDATE customers SET id_document_copied_at = ?, id_document_copied_by = ?, "
                            + "updated_at = ? WHERE id = ? AND id_document_copied_at IS NULL",
                    now, actor != null ? actor.name() : null, now, customerId);
            String type = clip(blankToNull(docType), DOC_TYPE_MAX);
            if (type != null) {
                jdbc.update("UPDATE customers SET id_document_type = ?, updated_at = ? WHERE id = ?",
                        type, now, customerId);
            }
        } else {
            jdbc.update("UPDATE customers SET id_document_copied_at = NULL, id_document_copied_by = NULL, "
                            + "id_document_type = NULL, updated_at = ? WHERE id = ?",
                    LocalDateTime.now(), customerId);
        }
        audit.record(customerId, null, null, copied ? "MARK" : "UNMARK", actor,
                copied ? "写し取得を登録" : "写し取得の登録を取り消し");
    }

    /**
     * 紙のコピーだけを出した便の標記（V76 の {@code COPY_ONLY}）。
     *
     * <p><b>{@link #mark} と分けてある理由は監査。</b> あちらは「紙が手元にある」と
     * 人が申告した MARK で、こちらは<b>複合機が印刷の依頼を受け付けた</b> PAPER_ONLY。
     * 監査する人が知りたいのは「画像を保管しているか」なので、
     * <b>数えられる形</b>（動作コード）で分けておく。{@code document_id} が NULL なのも
     * 同じ事実の裏づけになる。</p>
     *
     * <p>🔴 <b>「紙が出た」とは書かない。</b> 代理が送ってくる {@code printed=true} の
     * 出どころは IPP の Print-Job が成功したこと＝<b>複合機が受け付けた</b>という意味しか
     * 持たない。受け付けた後の紙切れ・紙詰まりはこの経路には返ってこないので、
     * <b>紙が本当に出たかは系のどこにも無い</b>。監査の文面が「出した」と言い切ると、
     * ファイルに紙が無いのに記録だけが在る状態を、人が見ても見抜けなくなる。
     * （送る前から出ないと分かっている状態は代理の {@code readPrinterReadiness} が塞ぐ。
     * 受け付けた後を追うのは複合機が現場に入って実測してから。）</p>
     *
     * <p>時刻は {@link #save} と同じで<b>既に立っていれば上書きしない</b> ——
     * 最初に写しを取った日が古物営業法の記録として意味を持つ。</p>
     */
    @Transactional
    public void markPaperCopyOnly(long customerId, String side, CurrentActor actor) {
        requireCustomerRow(customerId);
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("UPDATE customers SET id_document_copied_at = ?, id_document_copied_by = ?, "
                        + "updated_at = ? WHERE id = ? AND id_document_copied_at IS NULL",
                now, actor != null ? actor.name() : null, now, customerId);
        audit.record(customerId, null, side, "PAPER_ONLY", actor,
                "紙のコピーのみ（画像は保存していません／複合機が印刷を受け付けた時点の記録・紙の実在は未確認）");
    }

    /**
     * 証件の種別を<b>空のときだけ</b>埋める。人が入れた値は絶対に上書きしない。
     *
     * <p><b>ここが種別を書く唯一の形。</b> 取り込み（{@link #save}）と
     * 読み取り（{@link IdDocumentOcrService}）の両方から呼ばれる ——
     * 同じ判断を 2 か所に書くと、片方だけ直った状態がこの repo では必ず生まれる。
     * OCR 側はサービスを注入できない（{@code CustomerIdDocumentService} → OCR の
     * 向きで既に依存しているので循環する）ため、{@code static} で共有する。</p>
     *
     * <p>読み取りが返す種別を白名単で絞らないのは意図的 —— 「運転免許証（旧姓併記）」
     * のような実際の見え方のほうが、切り捨てて空にするより記録として役に立つ。
     * 長さは {@code clip} が抑える。おかしければ人が上書きできる。</p>
     */
    static void fillDocumentTypeIfBlank(JdbcTemplate jdbc, long customerId, String docType,
                                        LocalDateTime now) {
        if (docType == null || docType.isBlank()) return;
        jdbc.update("UPDATE customers SET id_document_type = ?, updated_at = ? "
                        + "WHERE id = ? AND (id_document_type IS NULL OR id_document_type = '')",
                docType, now, customerId);
    }

    // ================================================================
    // 保存
    // ================================================================

    /**
     * 画像を保存する（表・裏それぞれ 1 枚。同じ面は上書き）。
     *
     * <p>まだ「写しを取った」標記が無ければ<b>ついでに立てる</b> —— 画像が在るのに
     * 未取得と表示されるのは、現場から見て単なる嘘になる。</p>
     *
     * @return 保存した行の id
     */
    @Transactional
    public long save(long customerId, String side, String mime, String imageBase64,
                     String docType, String source, CurrentActor actor, Long scanJobId) {
        requireCustomerRow(customerId);
        String normalizedSide = requireSide(side);
        if (mime == null || !ALLOWED_MIME.contains(mime)) {
            throw new IdDocumentException(HttpStatus.BAD_REQUEST, "UNSUPPORTED_MIME",
                    "写しは JPEG か PNG のみ保存できます");
        }
        byte[] bytes;
        try {
            bytes = Base64.getDecoder().decode(imageBase64 == null ? "" : imageBase64);
        } catch (IllegalArgumentException e) {
            throw new IdDocumentException(HttpStatus.BAD_REQUEST, "BROKEN_IMAGE",
                    "画像データを読み取れませんでした");
        }
        if (bytes.length == 0 || bytes.length > MAX_IMAGE_BYTES) {
            throw new IdDocumentException(HttpStatus.BAD_REQUEST, "IMAGE_TOO_LARGE",
                    "写しは 3MB 以下で保存してください（画面側で自動圧縮されます）");
        }

        LocalDateTime now = LocalDateTime.now();
        Long documentId = jdbc.queryForObject(
                "INSERT INTO customer_id_documents "
                        + "(customer_id, side, doc_type, mime, byte_size, sha256, image_bytes, source, "
                        + " scan_job_id, ocr_status, created_by_operator_id, created_by_login_code, "
                        + " created_by_name, created_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?) "
                        // 🔴 V109 で一意制約は部分索引 2 本に割れた。この経路は個人（contact_id IS NULL）の行だけ。
                        //    WHERE を落とすと索引と合わず毎回 500（2026-09-26 再現・CustomerIdDocumentSaveUpsertIntegrationTest）
                        + "ON CONFLICT (customer_id, side) WHERE contact_id IS NULL DO UPDATE SET "
                        + "doc_type = EXCLUDED.doc_type, mime = EXCLUDED.mime, "
                        + "byte_size = EXCLUDED.byte_size, sha256 = EXCLUDED.sha256, "
                        + "image_bytes = EXCLUDED.image_bytes, source = EXCLUDED.source, "
                        + "scan_job_id = EXCLUDED.scan_job_id, ocr_status = 'PENDING', "
                        + "doc_no = NULL, expires_on = NULL, ocr_json = NULL, ocr_error = NULL, "
                        + "ocr_extracted_at = NULL, ocr_reviewed_at = NULL, ocr_reviewed_by = NULL, "
                        // 🔴 V96 で足した証件セットの 4 列も<b>必ずここで捨てる</b>（2026-09-16）。
                        //    落とすと、同じ面を撮り直したときに<b>画像は新しいのに
                        //    氏名・住所は前の人のまま</b>という行が出来る。読み取り前の
                        //    ocr_status='PENDING' と食い違うので画面からは見抜けない。
                        + "id_name = NULL, id_name_kana = NULL, id_address = NULL, "
                        + "id_birth_date = NULL, "
                        + "created_by_operator_id = EXCLUDED.created_by_operator_id, "
                        + "created_by_login_code = EXCLUDED.created_by_login_code, "
                        + "created_by_name = EXCLUDED.created_by_name, created_at = EXCLUDED.created_at "
                        + "RETURNING id",
                Long.class,
                customerId, normalizedSide, clip(blankToNull(docType), DOC_TYPE_MAX), mime, bytes.length,
                sha256Hex(bytes), bytes, source, scanJobId,
                actor != null ? actor.operatorId() : null,
                actor != null ? actor.loginCode() : null,
                actor != null ? actor.name() : null,
                now);

        // 画像が在るのに「未取得」と出るのは嘘なので、標記が無ければここで立てる。
        // 既に在るときは上書きしない（最初に取った時刻を保つ）。
        jdbc.update("UPDATE customers SET id_document_copied_at = ?, id_document_copied_by = ?, "
                        + "updated_at = ? WHERE id = ? AND id_document_copied_at IS NULL",
                now, actor != null ? actor.name() : null, now, customerId);

        // ⚠️ 種別は<b>印とは別に</b>判断する。同じ文へ混ぜると、紙だけで既に
        // 「写し済」になっている顧客（＝印が在る）に後から画像を取り込んでも、
        // 種別だけが永久に空のまま残る。C 組の顧客統合で踏んだのと同じ形。
        fillDocumentTypeIfBlank(jdbc, customerId, clip(blankToNull(docType), DOC_TYPE_MAX), now);

        audit.record(customerId, documentId, normalizedSide,
                SOURCE_SCANNER.equals(source) ? "SCAN" : "UPLOAD", actor,
                SOURCE_SCANNER.equals(source) ? "複合機から取り込み" : "画面から取り込み");

        if (documentId != null) {
            ocr.scheduleAfterCommit(documentId);
        }
        return documentId == null ? 0L : documentId;
    }

    // ================================================================
    // 取得・削除
    // ================================================================

    /**
     * 画像そのもの。ログイン両ロールの現在の担当者を呼び出し側で確認する。
     *
     * <p>⚠️ {@code readOnly = true} にしないこと —— 監査を同じトランザクションで書く。
     * 監査 → バイト読み出しの順序も守る（{@code CustomerIdDocumentSqlScopeTest} が固定）。</p>
     */
    @Transactional
    public StoredImage image(long customerId, String side, CurrentActor actor, Long contactId) {
        String normalizedSide = requireSide(side);
        requireContactOwner(customerId, contactId);
        List<Long> ids = jdbc.query(
                "SELECT id FROM customer_id_documents WHERE customer_id = ? AND side = ? "
                        + (contactId == null ? "AND contact_id IS NULL" : "AND contact_id = ?"),
                (rs, rowNum) -> rs.getLong("id"),
                contactId == null ? new Object[]{customerId, normalizedSide}
                        : new Object[]{customerId, normalizedSide, contactId});
        Long documentId = ids.isEmpty() ? null : ids.getFirst();
        if (documentId == null) {
            throw new IdDocumentException(HttpStatus.NOT_FOUND, "NOT_FOUND", "写しが登録されていません");
        }
        // 先に監査を書く。ここが落ちればバイトは 1 つも出て行かない
        audit.record(customerId, documentId, normalizedSide, "VIEW", actor, "画像を表示");

        return jdbc.queryForObject(
                "SELECT mime, image_bytes FROM customer_id_documents WHERE id = ?",
                (rs, rowNum) -> new StoredImage(rs.getString("mime"),
                        Base64.getEncoder().encodeToString(rs.getBytes("image_bytes"))),
                documentId);
    }

    /** 既存の呼び出しは顧客本人だけ。担当者の写しへは黙って落ちない。 */
    @Transactional
    public StoredImage image(long customerId, String side, CurrentActor actor) {
        return image(customerId, side, actor, null);
    }

    private void requireContactOwner(long customerId, Long contactId) {
        if (contactId == null) return;
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM customer_contacts WHERE customer_id = ? AND id = ?",
                Integer.class, customerId, contactId);
        if (count == null || count != 1) {
            throw new IdDocumentException(HttpStatus.NOT_FOUND, "CONTACT_NOT_FOUND", "担当者が見つかりません");
        }
    }

    /**
     * 画像を消す。<b>「写しを取った」標記は消さない</b> ——
     * 写しを取った事実と、画像を保管しているかは別の話。
     */
    @Transactional
    public void delete(long customerId, String side, CurrentActor actor) {
        delete(customerId, side, actor, null);
    }

    /** @param contactId 法人の担当者（その人の写し）。null = 顧客本人（個人客・会社そのもの）の写し */
    @Transactional
    public void delete(long customerId, String side, CurrentActor actor, Long contactId) {
        String normalizedSide = requireSide(side);
        requireContactOwner(customerId, contactId);
        Long documentId = findDocumentId(customerId, normalizedSide, contactId);
        if (documentId == null) {
            throw new IdDocumentException(HttpStatus.NOT_FOUND, "NOT_FOUND", "削除する写しがありません");
        }
        // 監査行が document_id を ON DELETE SET NULL で持つので、消す前に書いても後から NULL になる。
        // それでも「どの面を消したか」は document_side に残る
        audit.record(customerId, documentId, normalizedSide, "DELETE", actor, "画像を削除");
        jdbc.update("DELETE FROM customer_id_documents WHERE id = ?", documentId);
    }

    // ================================================================
    // OCR
    // ================================================================

    /**
     * 読み取り結果。<b>生 JSON も完全な番号も返さない。</b>
     */
    @Transactional(readOnly = true)
    public OcrView ocrView(long customerId, String side) {
        return ocrView(customerId, side, null);
    }

    /** @param contactId 法人の担当者（その人の写し）。null = 顧客本人（個人客・会社そのもの）の写し */
    @Transactional(readOnly = true)
    public OcrView ocrView(long customerId, String side, Long contactId) {
        String normalizedSide = requireSide(side);
        requireContactOwner(customerId, contactId);
        List<OcrRow> rows = jdbc.query(
                "SELECT doc_no, expires_on, ocr_status, ocr_error, ocr_extracted_at, "
                        + "ocr_reviewed_at, ocr_json "
                        + "FROM customer_id_documents WHERE customer_id = ? AND side = ? AND contact_id IS NOT DISTINCT FROM ?",
                (rs, rowNum) -> new OcrRow(rs.getString("doc_no"),
                        rs.getObject("expires_on", LocalDate.class),
                        rs.getString("ocr_status"), rs.getString("ocr_error"),
                        rs.getObject("ocr_extracted_at", LocalDateTime.class),
                        rs.getObject("ocr_reviewed_at", LocalDateTime.class),
                        rs.getString("ocr_json")),
                customerId, normalizedSide, contactId);
        if (rows.isEmpty()) {
            throw new IdDocumentException(HttpStatus.NOT_FOUND, "NOT_FOUND", "写しが登録されていません");
        }
        OcrRow row = rows.getFirst();
        IdDocumentOcrClient.OcrFields parsed = parseFields(row.ocrJson());
        OcrFieldsView fields = new OcrFieldsView(
                parsed != null ? parsed.name() : null,
                parsed != null ? parsed.address() : null,
                parsed != null ? parsed.birthDate() : null,
                // 伏せ字（従来の表示用）と全号（これから主档へ書く値の確認用）の両方。
                // 全号を返すのは<b>大王裁定 2026-09-03</b>「写进主档且画面直接显示全号」——
                // 操作員は何が書かれるか確かめてから反映する。伏せ忘れではないので戻さないこと。
                IdDocumentMask.mask(row.docNo()),
                row.docNo(),
                row.expiresOn(),
                parsed != null ? parsed.docType() : null,
                parsed != null ? parsed.companyName() : null,
                parsed != null ? parsed.contactName() : null,
                parsed != null ? parsed.phone() : null);
        return new OcrView(row.ocrStatus(), fields, row.ocrExtractedAt(), row.ocrError(),
                row.ocrReviewedAt());
    }

    /**
     * 読み取れた項目を<b>証件セット側へ</b>書き留める（V96・2026-09-16）。
     *
     * <h2>🔴 顧客主档へは 1 列も書かない</h2>
     *
     * <p>ここは以前 {@code CustomerService#update} を通して
     * <b>{@code customers.name} と {@code customers.address}</b> を書き換えていた。
     * ところが {@code customers.address} は仕入税額根拠 CSV がそのまま 1 欄として出力しており
     * （{@code TaxReportService#buildPurchaseTaxEvidence} → 「住所」欄）、
     * <b>証件に書かれた住所が税理士（社外）へ出て行っていた</b>。
     * {@code customers.name} はもっと広く、伝票・印刷・通知・候補一覧・
     * 支払明細書 PDF が読む —— 現値を読む紙は<b>過去の取引の見え方まで遡って</b>変わっていた。</p>
     *
     * <p>裁定 C-0（二組分存）と G4b（証件セットは対外に出さない）に真正面から反する。
     * 裁定 A-10 は「反映しても<b>顧客名は一字も変わらない</b>」と明言している。</p>
     *
     * <h2>なぜ「印を付けて同じ列に入れる」ではいけないか</h2>
     *
     * <p>{@code customers.address} には<b>人が顧客編集画面で打った住所</b>
     * （＝申告セット・対外に出してよい）も入る。1 本の列に 2 つの出どころが同居していると、
     * CSV の側からは見分けられない。<b>列を分ける以外に、機械で止める方法が無い。</b></p>
     *
     * <p>⚠️ 既に {@code customers} へ書かれてしまっている値は<b>ここでは触らない</b>
     * （裁定 1-3 / 58-2: 両方に一份。消すと、その顧客の住所欄が税理士 CSV から
     * 黙って消える）。移行での複製は別便。</p>
     *
     * @param name      証件に書かれた氏名（null = 触らない）
     * @param address   証件に書かれた住所（null = 触らない）
     * @param birthDate 証件に書かれた生年月日（null = 触らない）
     */
    @Transactional
    public void applyOcr(long customerId, String side, String name, String address,
                         LocalDate birthDate, String docNo, CurrentActor actor) {
        applyOcr(customerId, side, name, address, birthDate, docNo, actor, null);
    }

    /** @param contactId 法人の担当者（その人の写し）。null = 顧客本人（個人客・会社そのもの）の写し */
    @Transactional
    public void applyOcr(long customerId, String side, String name, String address,
                         LocalDate birthDate, String docNo, CurrentActor actor, Long contactId) {
        String normalizedSide = requireSide(side);
        requireContactOwner(customerId, contactId);
        Long documentId = findDocumentId(customerId, normalizedSide, contactId);
        if (documentId == null) {
            throw new IdDocumentException(HttpStatus.NOT_FOUND, "NOT_FOUND", "写しが登録されていません");
        }

        List<String> applied = new ArrayList<>();
        if (blankToNull(name) != null) applied.add("氏名");
        if (blankToNull(address) != null) applied.add("住所");
        if (birthDate != null) applied.add("生年月日");
        if (blankToNull(docNo) != null) applied.add("証明書番号");
        if (applied.isEmpty()) {
            throw new IdDocumentException(HttpStatus.BAD_REQUEST, "NOTHING_TO_APPLY",
                    "反映する項目が指定されていません");
        }

        // ⚠️ COALESCE で「渡されなかった項目は今の値を保つ」。
        //    profileFieldsUpdate のように 3 列まとめて書く形にしないこと ——
        //    1 つだけ反映したときに残りが黙って消える（そこを直した跡が
        //    この便より前の版の :422 付近に残っている）。
        jdbc.update("UPDATE customer_id_documents SET "
                        + "id_name = COALESCE(?, id_name), "
                        + "id_address = COALESCE(?, id_address), "
                        + "id_birth_date = COALESCE(?, id_birth_date), "
                        + "doc_no = COALESCE(?, doc_no) "
                        + "WHERE id = ?",
                clip(blankToNull(name), ID_NAME_MAX),
                clip(blankToNull(address), ID_ADDRESS_MAX),
                birthDate,
                clip(blankToNull(docNo), DOC_NO_MAX),
                documentId);

        audit.record(customerId, documentId, normalizedSide,
                "OCR_APPLY", actor, "反映: " + String.join("・", applied));
        // V77: 反映したなら人が見た。待办一覧から降ろす
        stampReviewed(documentId, actor);
    }

    /**
     * 読み取り結果を見たが<b>直す所が無かった</b>（V77・大王の裁定 2026-09-04
     *「人が『反映』か『変更不要』を押したら確認済み」）。
     *
     * <p>🔴 <b>これが無いと待办一覧がゼロに到達できない。</b>{@link #applyOcr} は
     * 1 項目も適用しないと {@code NOTHING_TO_APPLY} を投げるので、
     * <b>顧客マスタが既に正しい</b>顧客は「反映」を押しても確認済みにできず、
     * 琥珀の小札が永久に残る —— 計画 §5.3b が「介入感は<b>消えないこと</b>で作る」と
     * 言っている当の仕掛けが、常時鳴る警報に化ける。</p>
     */
    @Transactional
    public void markReviewed(long customerId, String side, CurrentActor actor) {
        markReviewed(customerId, side, actor, false);
    }

    /**
     * @param auto true＝読み取り結果が現在の記録とすべて一致していたので、人の操作なしに画面が自動で記録した
     *             （大王 2026-10-08「全部一致なら弾窓を出さず自動で核対済みにする」）。確認の時刻・操作員（その場の PC の
     *             操作員）は従来どおり刻み、監査の本文だけ「自動核対」と言う（人が押した「変更不要」と混ぜない）
     */
    @Transactional
    public void markReviewed(long customerId, String side, CurrentActor actor, boolean auto) {
        markReviewed(customerId, side, actor, auto, null);
    }

    /** @param contactId 法人の担当者（その人の写し）。null = 顧客本人（個人客・会社そのもの）の写し */
    @Transactional
    public void markReviewed(long customerId, String side, CurrentActor actor, boolean auto, Long contactId) {
        String normalizedSide = requireSide(side);
        requireContactOwner(customerId, contactId);
        Long documentId = findDocumentId(customerId, normalizedSide, contactId);
        if (documentId == null) {
            throw new IdDocumentException(HttpStatus.NOT_FOUND, "NOT_FOUND", "写しが登録されていません");
        }
        stampReviewed(documentId, actor);
        audit.record(customerId, documentId, normalizedSide, "REVIEW", actor,
                auto ? "自動核対（読み取りが現在の記録とすべて一致）" : "変更不要と判断");
    }

    /**
     * 「人が見た」の印。<b>最初に見た時刻を保つ</b>（{@code IS NULL} 条件）——
     * 何度も開いた最後の時刻で上書きすると、「いつ確認したか」が事務処理の時刻に化ける。
     *
     * <p>🔴 <b>写し 1 枚（id）にだけ押す</b>。以前は {@code customer_id と side} で押しており、法人の写しを 1 枚
     * 確認すると<b>その会社の司機全員の同じ面</b>まで「確認済み」になった —— 誰も見ていない司機の写しが
     * 確認済みとして司機の直接署名に使われる向きの欠陥（Q-20261009-05 F9）。</p>
     */
    private void stampReviewed(long documentId, CurrentActor actor) {
        jdbc.update("UPDATE customer_id_documents SET ocr_reviewed_at = ?, ocr_reviewed_by = ? "
                        + "WHERE id = ? AND ocr_reviewed_at IS NULL",
                LocalDateTime.now(), actor != null ? actor.name() : null, documentId);
    }

    // ================================================================
    // Helpers
    // ================================================================

    /**
     * ⚠️ {@code queryForList} + キャストにしないこと —— PostgreSQL の JDBC は
     * {@code getObject()} で {@code TIMESTAMP} を {@code java.sql.Timestamp}、
     * {@code DATE} を {@code java.sql.Date} として返すので、{@code (LocalDateTime)} の
     * キャストは<b>本番で初めて</b> ClassCastException になる（マッパをモックする単体テストでは
     * 型変換が一度も起きないので絶対に出ない類の欠陥。V51 で同型を踏んでいる）。
     */
    private CustomerMarkRow requireCustomerRow(long customerId) {
        List<CustomerMarkRow> rows = jdbc.query(
                "SELECT id_document_copied_at, id_document_copied_by, id_document_type, "
                        + "address, birth_date, id_document_no, "
                        // 🔴 顧客区分は<b>推定を後端の 1 か所から</b>出す。
                        //    名前と登録番号は `CustomerCategoryResolver` の入力で、
                        //    customer_kind は人が上書きした値（NULL = 未指定）
                        + "name, invoice_registration, customer_kind FROM customers WHERE id = ?",
                (rs, rowNum) -> new CustomerMarkRow(
                        rs.getObject("id_document_copied_at", LocalDateTime.class),
                        rs.getString("id_document_copied_by"),
                        rs.getString("id_document_type"),
                        rs.getString("address"),
                        rs.getObject("birth_date", LocalDate.class),
                        rs.getString("id_document_no"),
                        rs.getString("name"),
                        rs.getString("invoice_registration"),
                        rs.getString("customer_kind")),
                customerId);
        if (rows.isEmpty()) {
            throw new IdDocumentException(HttpStatus.NOT_FOUND, "CUSTOMER_NOT_FOUND",
                    "顧客が見つかりません");
        }
        return rows.getFirst();
    }

    /**
     * 🔴 <b>証件の内容を、客の口頭同意のもとで「申告」として顧客主档へ転記する</b>
     *（裁定 14-2・V97・2026-09-16）。
     *
     * <h2>{@link #applyOcr} との違い —— 同じ値でも意味が逆</h2>
     *
     * <table>
     *   <tr><th></th><th>{@code applyOcr}</th><th>{@code transcribeAsDeclared}（ここ）</th></tr>
     *   <tr><td>書き先</td><td>証件セット（写しの行）</td><td><b>申告セット</b>（{@code customers}）</td></tr>
     *   <tr><td>対外</td><td>出さない（裁定 G4b）</td><td><b>税理士 CSV に出る</b></td></tr>
     *   <tr><td>誰が</td><td>機械が黙って</td><td><b>人が、客の同意を取って</b></td></tr>
     *   <tr><td>扣税</td><td>—</td><td><b>しない</b>（情報は提供された）</td></tr>
     * </table>
     *
     * <p>V96 で {@code applyOcr} が主档を書かなくなった結果、証件を読んでも
     * 「住所未入力 N 人」が減らなくなった —— <b>顧客の住所は実際まだ空だから正しい</b>。
     * その数字を<b>合法に</b>減らす道がこれ。逆に言えば、
     * <b>この口を通らずに証件の値が {@code customers} へ入る経路は全部バグ</b>。</p>
     *
     * <h2>⚠️ 値ではなく「どの項目か」を受け取る</h2>
     *
     * <p>呼び出し側から値を受け取ると、この端点が<b>任意の文字列を主档へ書く口</b>になる
     * （証件に書かれていない住所を「転記」として通せてしまう）。
     * だから受け取るのは真偽値だけで、<b>値はこのサービスが証件セットから読む</b>。</p>
     *
     * <p>⚠️ {@code CustomerService#update} を通す —— 直接 UPDATE すると拼音・ふりがなが
     * 再生成されず、名前で検索できない顧客が生える。</p>
     *
     * <p>⚠️ 電話と職業はここでは書かない（裁定 14-2 が「口頭で聞いて補う」と明言）。
     * 証件に書かれていないものを「転記」と呼ばない。</p>
     *
     * @param takeName      証件の氏名を顧客名として採る
     * @param takeAddress   証件の住所を申告住所として採る
     * @param takeBirthDate 証件の生年月日を採る
     */
    @Transactional
    public void transcribeAsDeclared(long customerId, boolean takeName, boolean takeAddress,
                                     boolean takeBirthDate, CurrentActor actor) {
        // 申告として主档へ写すのは顧客本人（個人客）の写しだけ。法人の担当者の証件で会社の主档を書かない
        IdSet idSet = readIdSet(customerId, null);
        CustomerDTO current = customerService.getById(customerId);

        List<String> applied = new ArrayList<>();
        CustomerDTO patch = new CustomerDTO();

        if (takeName && blankToNull(idSet.name()) != null) {
            patch.setName(idSet.name().trim());
            applied.add("氏名");
        }
        // 「未定（届出後裏面に記載）」は住所ではないので転記しない
        String idAddress = takeAddress ? com.scrapmetalrecycling.util.LedgerAddressRule.usable(idSet.address()) : null;
        boolean touchesProfile = idAddress != null
                || (takeBirthDate && idSet.birthDate() != null);
        if (touchesProfile) {
            // ⚠️ profileFieldsUpdate は 3 列をまとめて書く（null = 消す）ので、
            //    採らない列は<b>今の値を渡し直す</b>。1 つだけ転記したときに
            //    残りが黙って消えるのを防ぐ（applyOcr が V96 以前に踏んでいた形）。
            patch.setProfileFieldsUpdate(Boolean.TRUE);
            patch.setAddress(idAddress != null ? idAddress : current.getAddress());
            patch.setBirthDate(takeBirthDate && idSet.birthDate() != null
                    ? idSet.birthDate() : current.getBirthDate());
            // 証件番号は主档の現在値を保つ（転記の対象ではない）
            patch.setIdDocumentNo(current.getIdDocumentNo());
            // 🔴 profileFieldsUpdate は<b>5 列</b>（V111 で郵便番号・電話が加わった）を書く。渡し直さないと
            //    住所や生年月日を写した瞬間に電話と郵便番号が黙って消える（2026-09-27 に発見）
            patch.setPostalCode(current.getPostalCode());
            patch.setPhone(current.getPhone());
            if (idAddress != null) applied.add("住所");
            if (takeBirthDate && idSet.birthDate() != null) applied.add("生年月日");
        }

        if (applied.isEmpty()) {
            throw new IdDocumentException(HttpStatus.BAD_REQUEST, "NOTHING_TO_TRANSCRIBE",
                    "転記できる項目がありません（証明書の読み取り結果が空です）");
        }

        // 改名の留痕（誰が）を残すため操作者を渡す。渡さないと customer_events の operator_name が空になる
        customerService.update(customerId, patch, actor != null ? actor.name() : null);
        // 🔴 OCR_APPLY と別の語で残す。detail の文言で見分ける形にすると、
        //    文言を直した日に件数の数え方が静かに壊れる（V97 の移行に理由を書いてある）
        audit.record(customerId, null, null, "TRANSCRIBE", actor,
                "申告として転記（客の口頭同意）: " + String.join("・", applied));
    }

    /** 個人客本人の写しの証件種別（表 → 裏）。無ければ null。E の「マイナンバーは番号を写さない」判定用 */
    String personalDocType(long customerId) {
        List<String> types = jdbc.queryForList(
                "SELECT doc_type FROM customer_id_documents WHERE customer_id = ? AND contact_id IS NULL "
                        + "AND doc_type IS NOT NULL ORDER BY CASE side WHEN 'FRONT' THEN 0 ELSE 1 END LIMIT 1",
                String.class, customerId);
        return types.isEmpty() ? null : types.getFirst();
    }

    /** 証件セットの現在値（V96）。画面の「今の値」はこれと突き合わせる。 */
    record IdSet(String name, String address, LocalDate birthDate, String docNo) {}

    /**
     * 証件セットを写しの行から読む（V96・2026-09-16）。
     *
     * <h2>🔴 主档からは読まない</h2>
     *
     * <p>{@link #applyOcr} が {@code customers} へ書かなくなったので、
     * ここも主档を読み続けると<b>画面が「反映されていない」と言い続ける</b>
     * （反映した値は写し側に在るのに、比較相手が主档のまま）。
     * 書き先と読み元は<b>同じ便で一緒に</b>動かすこと。</p>
     *
     * <h2>表と裏で値が違うときの規則（1 か所に固定する）</h2>
     *
     * <ul>
     *   <li><b>住所は裏を優先</b> —— 運転免許証の裏には「変更記載欄」が在り、
     *       引っ越した人の<b>新しい住所</b>はそこに書かれる。表を優先すると古い住所を掴む。</li>
     *   <li><b>氏名・生年月日・証件番号は表を優先</b> —— 裏には通常書かれていない。</li>
     * </ul>
     *
     * <p>⚠️ ここに判断を散らさない。同じ人に 2 つの住所が出来て、
     * 誰がどちらを採ったのか説明できなくなる。</p>
     *
     * <p>⚠️ <b>主档の値へ落ちない。</b>写し側が空の顧客で「主档の申告住所」を返すと、
     * それが証件セットの顔をして画面に出る —— 二組分存（裁定 C-0）が画面の上だけ崩れる。
     * そのため<b>この関数は顧客の行を引数に取らない</b> —— 落とし先を手元に持たせない、
     * というのが唯一の効く止め方（注意書きは読まれないが、無い引数は使えない）。</p>
     */
    IdSet readIdSet(long customerId, Long contactId) {
        Map<String, Object[]> bySide = new HashMap<>();
        /* 🔴 誰の写しかで絞る（BOARD #32・1.2 が発見）。V109 から法人は担当者ごとに写しを持つ ——
           絞らないと面ごとに Map へ詰めるので、運転手 A の表と B の裏（住所は裏優先）が 1 人の証件セットとして混ざる。
           contactId = null は顧客本人（個人客）の写し。単引数の版は置かない（誰のかを言わずに呼べないように） */
        jdbc.query("SELECT side, id_name, id_address, id_birth_date, doc_no "
                        + "FROM customer_id_documents WHERE customer_id = ? AND contact_id IS NOT DISTINCT FROM ?",
                rs -> {
                    bySide.put(rs.getString("side"), new Object[]{
                            rs.getString("id_name"), rs.getString("id_address"),
                            rs.getObject("id_birth_date", LocalDate.class), rs.getString("doc_no")});
                },
                customerId, contactId);
        Object[] front = bySide.get("FRONT");
        Object[] back = bySide.get("BACK");
        return new IdSet(
                pick(front, back, 0),                       // 氏名: 表 → 裏
                pick(back, front, 1),                       // 住所: 裏（変更記載欄）→ 表
                (LocalDate) pickObj(front, back, 2),        // 生年月日: 表 → 裏
                pick(front, back, 3));                      // 証件番号: 表 → 裏
    }

    private static String pick(Object[] first, Object[] second, int i) {
        return (String) pickObj(first, second, i);
    }

    private static Object pickObj(Object[] first, Object[] second, int i) {
        Object a = first == null ? null : first[i];
        if (a instanceof String str && str.isBlank()) a = null;
        if (a != null) return a;
        Object b = second == null ? null : second[i];
        if (b instanceof String str && str.isBlank()) b = null;
        return b;
    }

    /**
     * @param contactId 法人の担当者。null = 顧客本人（個人客・会社そのもの）の写し。
     *                  🔴 単引数（担当者を言わない）版は置かない —— 以前は担当者を見ずに最初の 1 行を返しており、
     *                  会社の写しのつもりで司機の写しを消す・直す・確認済みにすることがあった（F9）
     */
    Long findDocumentId(long customerId, String side, Long contactId) {
        List<Long> ids = jdbc.query(
                "SELECT id FROM customer_id_documents WHERE customer_id = ? AND side = ? AND contact_id IS NOT DISTINCT FROM ?",
                (rs, rowNum) -> rs.getLong("id"), customerId, side, contactId);
        return ids.isEmpty() ? null : ids.getFirst();
    }

    static String requireSide(String side) {
        String normalized = side == null ? null : side.trim().toUpperCase();
        if (normalized == null || !SIDES.contains(normalized)) {
            throw new IdDocumentException(HttpStatus.BAD_REQUEST, "INVALID_SIDE",
                    "面は FRONT か BACK のみです");
        }
        return normalized;
    }

    private static IdDocumentOcrClient.OcrFields parseFields(String json) {
        if (json == null || json.isBlank()) return null;
        try {
            return JSON.readValue(json, IdDocumentOcrClient.OcrFields.class);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            // 読めない控えは「項目なし」に倒す。画面が落ちる理由にはしない
            log.warn("id-document OCR json could not be parsed (ignored)");
            return null;
        }
    }

    /** 空文字を NULL 扱いに。預かり側（{@link CustomerIdDocumentIntakeService}）と<b>同じ実装を使う</b> */
    static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    /**
     * 列幅で切る。<b>サーバは相手が列幅を守ることを前提にしない</b> ——
     * 超過を DB に判定させると 22001 になり、写しの登録が丸ごと 500 で落ちる。
     */
    static String clip(String value, int max) {
        if (value == null) return null;
        return value.length() <= max ? value : value.substring(0, max);
    }

    /** 内容の指紋。預かり側と<b>同じ実装を使う</b> —— 2 つ持つと「同じ画像なのに別物」が生まれる */
    static String sha256Hex(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    // ================================================================
    // 応答の形
    // ================================================================

    public record SideStatus(String side, boolean hasImage, String docNoMasked, LocalDate expiresOn,
                             String ocrStatus,
                             /**
                              * 人が読み取り結果を見た時刻。<b>null = まだ誰も見ていない</b>
                              *（Jackson の {@code non_null} で欄ごと消える）。
                              *
                              * <p>「反映」と「変更不要」の<b>どちらでも</b>埋まる。
                              * 琥珀の「要確認」はこれで降りる —— 降りる手段が無いと、
                              * 介入感を作るはずの仕掛けが<b>常時鳴る警報</b>に化ける。</p>
                              */
                             LocalDateTime ocrReviewedAt,
                             LocalDateTime createdAt, String createdByName,
                             /** テストの受付（test_mode）で預かった写し。法定台帳・書き出し・再利用には使わない */
                             boolean test) {
    }

    /**
     * 写しの状態。<b>画像バイトは 1 つも運ばない。</b>
     *
     * <p>{@code address} / {@code birthDate} / {@code idDocumentNo} は<b>顧客マスタの現在値</b>。
     * 画面はこれと読み取り結果を突き合わせて「新規に入る」「上書きになる」「同じ」を出し分ける ——
     * <b>現在値を返さないと、その判定が黙って「新規に入る」に倒れて既存値を潰す</b>
     * （住所で実際に起きた形。番号は 2026-09-03 の裁定で主档に載ったので、同じ穴が空いていた）。</p>
     *
     * <p>{@code idDocumentNo} は伏せない（同裁定）。伏せ字なのは
     * {@link SideStatus#docNoMasked()} の側 —— あれは写し 1 枚ごとの読み取り結果で別物。</p>
     */
    /**
     * @param customerKind             人が明示した顧客区分（V77）。<b>NULL = 未指定</b>
     * @param customerCategory         推定した区分。<b>出どころは `CustomerCategoryResolver` ただ 1 つ</b>
     * @param customerCategoryBasis    そう推定した根拠。<b>読む者</b>: 前端
     *                                 {@code resolveCustomerKind} → 顧客詳細の顧客区分欄が
     *                                 <b>そのまま（日本語のまま）出す</b>。文面の正本は
     *                                 {@code CustomerCategoryResolver} 1 か所
     * @param customerCategoryCertain  positive に判定できたか。false = 消去法（＝個人）。
     *                                 <b>読む者</b>: 同じく {@code resolveCustomerKind} →
     *                                 消去法のときだけ「分かるなら選んでください」を出す。
     *                                 🔴 <b>催促（免許証 未コピーの赤）の条件には使わない。</b>
     *                                 {@code INDIVIDUAL} を返す経路は 1 本しかなく、それは必ず
     *                                 {@code certain=false} なので、
     *                                 <b>{@code INDIVIDUAL && certain} は恒偽</b> ——
     *                                 「ほぼ同じ集合だから危ない」ではなく<b>常に空</b>で、
     *                                 足せば 9,258 人<b>全員</b>から赤が消える。
     *                                 ⚠️ 「ほぼ同じ」と読むと<b>別の組み合わせなら使えるかも</b>と
     *                                 思う余地が残る。恒偽だと分かっていればその道を探さない。
     *                                 前提は {@code CustomerCategoryResolverTest} が固定している
     *
     * <p>⚠️ この 2 欄は 2026-09-04 に足してから 2026-09-05 まで<b>読み手が 1 人も居なかった</b>
     * （前端に名前は在ったが、実際に読む {@code customerCategoryFace} は<b>伝票専用</b>で
     * この応答を渡す場所が無かった）。<b>名前で grep して「読まれている」と読むと外す。</b></p>
     *
     * <p>🔴 <b>推定と上書きを別々の欄で返す。</b>合成（どちらを採るか）は画面が 1 か所でやる ——
     * 後端で合成して 1 欄にすると、画面は「人が決めたのか機械が当てたのか」を区別できなくなる。</p>
     *
     * <p>⚠️ <b>ここで新しい推定を書かない。</b>区分の判断は `CustomerCategoryResolver` に既に在り、
     * `SlipService` が同じものを使っている。2 つ目を書くと、同じ客が
     * <b>伝票では法人・小札では個人</b>になる（2026-09-05 に実際に 3 つ目を書きかけた）。</p>
     */
    public record IdDocumentStatus(boolean copied, LocalDateTime copiedAt, String copiedBy,
                                   String docType, List<SideStatus> sides,
                                   String address, LocalDate birthDate, String idDocumentNo,
                                   String customerKind, String customerCategory,
                                   String customerCategoryBasis, Boolean customerCategoryCertain,
                                   /* 証件セットの氏名（V96・写しの行から・主档ではない）。転記（TRANSCRIBE）が主档へ写すのは
                                      この値そのもの —— 開単の「保存後に証件のお名前へ替える」が、押す前に
                                      「何に替わるか」を見せるために使う（2026-09-26）。住所・生年月日は以前から返している */
                                   String documentName) {
    }

    public record StoredImage(String mime, String imageBase64) {
    }

    /**
     * OCR の読み取り結果（画面の確認欄）。
     *
     * <p>{@code docNoMasked} は従来からの表示用、{@code docNo} は<b>全号</b> ——
     * <b>大王裁定 2026-09-03</b>「写进主档且画面直接显示全号」により、
     * 主档へ書く前に操作員が中身を確かめられるようにしてある。
     * 一覧・状態の応答（{@link SideStatus}）は今までどおり伏せ字だけ。</p>
     */
    public record OcrFieldsView(String name, String address, String birthDate,
                                String docNoMasked, String docNo, LocalDate expiresOn,
                                String docType, String companyName, String contactName,
                                String phone) {
    }

    /**
     * @param reviewedAt 人が確認した時刻（V77）。<b>NULL = 未確認</b> ——
     *                   画面はこれで琥珀の小札を出し、待办一覧に並べる。
     *                   「反映」と「変更不要」の<b>どちらでも</b>埋まる。
     */
    public record OcrView(String ocrStatus, OcrFieldsView fields,
                          LocalDateTime extractedAt, String error, LocalDateTime reviewedAt) {
    }

    private record OcrRow(String docNo, LocalDate expiresOn, String ocrStatus, String ocrError,
                          LocalDateTime ocrExtractedAt, LocalDateTime ocrReviewedAt,
                          String ocrJson) {
    }

    record CustomerMarkRow(LocalDateTime copiedAt, String copiedBy, String docType,
                                   String address, LocalDate birthDate, String idDocumentNo,
                                   String name, String invoiceRegistration, String customerKind) {
    }

    /** 身分証写しの操作が拒まれたとき。HTTP の状態と安定コードを持つ（PriceCenterException と同じ形） */
    public static final class IdDocumentException extends RuntimeException {
        private final HttpStatus status;
        private final String code;

        public IdDocumentException(HttpStatus status, String code, String message) {
            super(message);
            this.status = status;
            this.code = code;
        }

        public HttpStatus status() {
            return status;
        }

        public String code() {
            return code;
        }
    }
}
