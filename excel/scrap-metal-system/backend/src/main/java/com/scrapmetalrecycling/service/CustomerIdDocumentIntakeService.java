package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.IdDocumentOcrJson;
import com.scrapmetalrecycling.util.LedgerAddressRule;
import com.scrapmetalrecycling.util.StrandedIntake;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.stream.Collectors;
import java.util.List;
import java.util.Map;

/**
 * 顧客がまだ決まっていない身分証の写し＝<b>預かり</b>（V77）。
 *
 * <h2>なぜ別の表・別のサービスなのか</h2>
 *
 * <p>現場は「証件を受け取る → <b>まず複合機に載せる</b>（顧客名はまだ空）→ 証件を即返す
 * → 見た氏名を打つ」の順に動く。系はその逆（顧客が決まってからでないとスキャンできない）
 * だったので、受付の順序に合わせ直す。</p>
 *
 * <p>🔴 <b>{@code customer_id_documents} を NULL 可にして流用してはいけない。</b>
 * あちらは {@code UNIQUE(customer_id, side)} + {@code ON CONFLICT} で「同じ面は上書き」を
 * 実現しているが、Postgres は NULL を互いに別物と見なすので、NULL 可にした瞬間
 * {@code ON CONFLICT} が<b>顧客未定の行に対して永久に発火しなくなる</b>
 * （＝撮り直すたびに行が増え、置き換えの裁定が静かに反転する）。
 * V77 の適用前に実 PostgreSQL 15 で確かめてある —— 同じ {@code (NULL,'FRONT')} を
 * 3 回入れると 3 行残り、顧客 id を入れた対照は 1 行だった。</p>
 *
 * <h2>OCR の走らせ方（実装者の判断・2026-09-04）</h2>
 *
 * <p>計画 §2.5 は「OCR はスキャン完了時に自動」と書いているが、<b>この便では紐付けの時に走らせる</b>。
 * {@link IdDocumentOcrService} の安全性（sha256 + PENDING の柵・取り残しの掃除・
 * {@code inFlight} の集合）は<b>1 つの表を前提に組んである</b>ので、2 表対応にすると
 * 「別人の読み取り結果が別人の行に載る」経路が倍になる —— この機能全体が直そうとしている
 * 事故そのものの表面積を増やすことになる。</p>
 *
 * <p>利用者から見た差は「紐付けた直後の数秒だけ『読み取り中』が出る」ことだけで、
 * どちらの順序でも入力は一切妨げられない。預かり表の {@code ocr_*} 列は
 * <b>いま誰も書かない</b>（将来 OCR を前倒しするときの受け皿として残してある。
 * 紐付けは値が在れば引き継ぐので、前倒ししてもこのサービスは変えなくてよい）。</p>
 */
@Service
@Slf4j
public class CustomerIdDocumentIntakeService {

    /** 車号の列幅（{@code customer_id_document_intake.plate_no VARCHAR(32)}） */
    static final int PLATE_NO_MAX = 32;

    private final JdbcTemplate jdbc;
    private final CustomerIdDocumentAuditService audit;
    private final IdDocumentOcrService ocr;

    public CustomerIdDocumentIntakeService(JdbcTemplate jdbc,
                                           CustomerIdDocumentAuditService audit,
                                           IdDocumentOcrService ocr) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.ocr = ocr;
    }

    // ================================================================
    // 取り込み
    // ================================================================

    /**
     * 顧客未定の写しを預かる。検証は {@link CustomerIdDocumentService#save} と<b>同じ口径</b>
     * （jpeg/png・3MB・FRONT/BACK）。
     *
     * <p>⚠️ <b>上書きしない。</b>顧客が決まっていない以上「同じ人の撮り直し」を系が判定できない
     * （車号は同じでも別人が持ってきた証件かもしれない）。撮り直しは新しい行として積み、
     * 要らない行は人が消す。<b>推測して片方を消すより、余分に残るほうが安全。</b></p>
     *
     * @param plateNo 受付の時点で分かっている唯一の手掛かり（無くてもよい）
     * @return 預かり id
     */
    @Transactional
    public long save(String plateNo, String side, String mime, String imageBase64,
                     String docType, String source, CurrentActor actor, Long scanJobId) {
        String normalizedSide = CustomerIdDocumentService.requireSide(side);
        if (mime == null || !CustomerIdDocumentService.ALLOWED_MIME.contains(mime)) {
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
        if (bytes.length == 0 || bytes.length > CustomerIdDocumentService.MAX_IMAGE_BYTES) {
            throw new IdDocumentException(HttpStatus.BAD_REQUEST, "IMAGE_TOO_LARGE",
                    "写しは 3MB 以下で保存してください（画面側で自動圧縮されます）");
        }

        LocalDateTime now = LocalDateTime.now();
        Long intakeId = jdbc.queryForObject(
                "INSERT INTO customer_id_document_intake "
                        + "(plate_no, side, doc_type, mime, byte_size, sha256, image_bytes, source, "
                        + " scan_job_id, ocr_status, created_by_operator_id, created_by_login_code, "
                        + " created_by_name, created_at) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?) RETURNING id",
                Long.class,
                CustomerIdDocumentService.clip(
                        CustomerIdDocumentService.blankToNull(plateNo), PLATE_NO_MAX),
                normalizedSide,
                CustomerIdDocumentService.clip(
                        CustomerIdDocumentService.blankToNull(docType),
                        CustomerIdDocumentService.DOC_TYPE_MAX),
                mime, bytes.length, CustomerIdDocumentService.sha256Hex(bytes), bytes, source,
                scanJobId,
                actor != null ? actor.operatorId() : null,
                actor != null ? actor.loginCode() : null,
                actor != null ? actor.name() : null,
                now);

        audit.recordIntake(intakeId, normalizedSide, "INTAKE", actor, intakeNote(source));

        // 🔴 <b>預かったその場で読む</b>（便6）。
        //
        // V77 は預かりの行に ocr_status / ocr_json / doc_no / expires_on を用意し、
        // {@link #attach} は「預かり側が DONE なら読み直さず引き継ぐ」と書いてある。
        // つまり<b>表も引き継ぎも最初から「預かりで読む」前提</b>だったのに、
        // 読ませる 1 行だけが繋がっていなかった —— 行は PENDING で積まれ、
        // 誰かが顧客に紐付けるまで一度も読まれない。
        //
        // カウンターでは客が自分で置いた直後に iPad が氏名・住所を出す必要がある。
        // 紐付けを待っていては間に合わない（そもそも新客はまだ顧客が居ない）。
        if (intakeId != null) {
            ocr.scheduleAfterCommit(IdDocumentOcrService.Target.INTAKE, intakeId);
        }
        return intakeId == null ? 0L : intakeId;
    }

    /** 監査に残す一言。<b>出どころごとに言い分ける</b> —— 誰が証件を扱ったかが違う。 */
    private static String intakeNote(String source) {
        if (CustomerIdDocumentService.SOURCE_SCANNER.equals(source)) {
            return "顧客未定のまま複合機から預かり";
        }
        if (CustomerIdDocumentService.SOURCE_COUNTER.equals(source)) {
            return "顧客未定のままカウンターで客が自分で置いた";
        }
        return "顧客未定のまま画面から預かり";
    }

    // ================================================================
    // 一覧・取得・削除
    // ================================================================

    /**
     * まだ顧客に紐付いていない預かりの一覧。<b>画像バイトは 1 つも運ばない。</b>
     *
     * <p>⚠️ サムネイルも返さない（計画 §5.3）。一覧に顔写真が並ぶと、
     * 用の無い人の目にも一日中さらされる。</p>
     *
     * <p>古い順に返す —— 画面は<b>最古の経過日数</b>を出す。件数だけだと人は慣れてしまう。</p>
     */
    @Transactional(readOnly = true)
    public List<IntakeSummary> listPending() {
        return jdbc.query(
                /* 🔴 <b>読み取れた氏名も返す</b>（2026-09-19）。それまで一覧は車号と時刻だけで、
                      <b>誰の写しかが画面から判らなかった</b> —— まとめて消すとき人は中身を見ずに消すしかなく、
                      実際に本物のお客様 1 件が紛れて消えた。顔写真（画像）は今までどおり運ばない。 */
                "SELECT id, plate_no, side, doc_type, mime, byte_size, source, "
                        + "       created_by_name, created_at, ocr_json "
                        + "FROM customer_id_document_intake "
                        + "WHERE attached_customer_id IS NULL "
                        + "ORDER BY created_at, id",
                (rs, rowNum) -> new IntakeSummary(
                        rs.getLong("id"),
                        rs.getString("plate_no"),
                        rs.getString("side"),
                        rs.getString("doc_type"),
                        rs.getString("mime"),
                        rs.getInt("byte_size"),
                        rs.getString("source"),
                        rs.getString("created_by_name"),
                        rs.getObject("created_at", LocalDateTime.class),
                        ocrName(rs.getString("ocr_json"))));
    }

    /* ══════════════ 宙に浮いた写しを拾い直す（2026-09-18） ══════════════ */

    /**
     * 宙に浮いた写し 1 件と、<b>いま顧客へ渡せるかどうか</b>。
     *
     * @param canHandOver 渡してよいか（判断は {@link StrandedIntake}）
     * @param reason      渡せない理由。渡せるときは null ——<b>黙って除外しない</b>
     * @param canForce    渡せないが、ADMIN が理由書を添えれば押し切れるか（V110・裁定 2026-09-18）。
     *                    <b>画面が理由コードを解釈しなくて済むように、判断はここで済ませて渡す</b>
     */
    public record StrandedSummary(
            long intakeId, String plateNo, String docType, String ocrStatus,
            String sessionStatus, Long customerId, String customerName,
            LocalDateTime createdAt, boolean canHandOver, String reason, boolean canForce,
            boolean sharedWithOtherCustomers) {}

    /**
     * 受付の写しのうち、まだ顧客へ渡っていない物を全部。
     *
     * <p>🔴 <b>SQL は材料を取るだけ</b>。「渡してよいか」は {@link StrandedIntake} が決める ——
     * 条件を WHERE に書くと、画面の側と食い違った日に<b>片方だけ直る</b>。
     * ここでは渡せない物も<b>理由付きで返す</b>ので、画面が「なぜ出来ないか」を言える。</p>
     */
    @Transactional(readOnly = true)
    public List<StrandedSummary> listStranded() {
        List<Row> rows = jdbc.query(
                "SELECT i.id, i.plate_no, i.doc_type, i.ocr_status, i.created_at, "
                        + "       i.doc_no, i.ocr_json, "
                        + "       s.status AS session_status, s.customer_id, c.name AS customer_name "
                        + "  FROM customer_id_document_intake i "
                        + "  LEFT JOIN counter_sessions s ON s.intake_id = i.id "
                        + "  LEFT JOIN customers c ON c.id = s.customer_id "
                        + " WHERE i.attached_customer_id IS NULL "
                        + " ORDER BY i.created_at, i.id",
                (rs, n) -> {
                    String sessionStatus = rs.getString("session_status");
                    Long customerId = (Long) rs.getObject("customer_id");
                    boolean ocrDone = "DONE".equals(rs.getString("ocr_status"));
                    String ocrJson = rs.getString("ocr_json");
                    return new Row(
                            new StrandedSummary(
                                    rs.getLong("id"), rs.getString("plate_no"), rs.getString("doc_type"),
                                    rs.getString("ocr_status"), sessionStatus, customerId,
                                    rs.getString("customer_name"),
                                    rs.getObject("created_at", LocalDateTime.class),
                                    StrandedIntake.canHandOver(false, sessionStatus, customerId, ocrDone),
                                    StrandedIntake.whyNot(false, sessionStatus, customerId, ocrDone),
                                    StrandedIntake.canOverride(false, sessionStatus, customerId, ocrDone),
                                    false),
                            StrandedIntake.identityKey(
                                    rs.getString("doc_no"),
                                    jsonField(ocrJson, "name"),
                                    jsonField(ocrJson, "birthDate")));
                });

        // 🔴 身元鍵ごとに「何人の客にぶら下がっているか」を数えてから印を付ける。
        //    1 行だけ見ても跨ぎは絶対に判らない —— 跨ぎは行と行の間に在る性質だから。
        Map<String, List<Long>> customersByKey = new HashMap<>();
        for (Row r : rows) {
            if (r.identityKey() == null) continue;
            customersByKey.computeIfAbsent(r.identityKey(), k -> new ArrayList<>())
                    .add(r.summary().customerId());
        }
        return rows.stream().map(r -> {
            boolean shared = r.identityKey() != null
                    && StrandedIntake.sharedAcrossCustomers(customersByKey.get(r.identityKey()));
            StrandedSummary x = r.summary();
            return new StrandedSummary(x.intakeId(), x.plateNo(), x.docType(), x.ocrStatus(),
                    x.sessionStatus(), x.customerId(), x.customerName(), x.createdAt(),
                    x.canHandOver(), x.reason(), x.canForce(), shared);
        }).toList();
    }

    /** 組み立ての途中だけで使う入れ物（身元鍵は画面へ出さない —— 証件番号そのものだから） */
    private record Row(StrandedSummary summary, String identityKey) {}

    /**
     * OCR の JSON から 1 つの文字列項目を取る。
     *
     * <p>⚠️ <b>壊れた JSON で例外を投げない</b>。ここで落ちると一覧が丸ごと出なくなり、
     * 「宙に浮いた写しが 0 件」に見える —— いちばん避けたい嘘。読めなければ null。</p>
     */
    static String jsonField(String json, String field) {
        if (json == null || json.isBlank()) return null;
        try {
            com.fasterxml.jackson.databind.JsonNode node =
                    new com.fasterxml.jackson.databind.ObjectMapper().readTree(json);
            com.fasterxml.jackson.databind.JsonNode v = node.get(field);
            return v == null || v.isNull() ? null : v.asText();
        } catch (Exception e) {
            return null;
        }
    }

    /** 拾い直しの結果 1 件 */
    public record HandOverOutcome(long intakeId, boolean ok, String reason) {}

    /**
     * 宙に浮いた写しを、まとめて顧客へ渡し直す。
     *
     * <p>🔴 <b>渡す処理そのものは {@link #attach} をそのまま呼ぶ</b> —— ここで書き込みを
     * 自前で組むと、正規の経路と<b>二つ目の実装</b>が出来て、片方だけ直る日が来る
     * （記憶: `fix-the-shape-not-the-callsite`）。監査も採番も向こうの責任のまま。</p>
     *
     * <p>⚠️ <b>1 件ずつ独立して試す。</b>1 件が落ちても残りは続ける ——
     * 全部を 1 つの取引にすると、1 件の 409 で<b>拾えるはずの物まで巻き戻る</b>。</p>
     *
     * <p>⚠️ 落ちた理由は<b>例外のクラス名まで</b>。本文には顧客名・住所が混ざり得る
     * （これは画面へ出す値）。</p>
     */
    public List<HandOverOutcome> handOverStranded(
            List<Long> intakeIds, String forceReason, CurrentActor actor) {
        List<HandOverOutcome> out = new ArrayList<>();
        // 判断の材料は毎回取り直す —— 一覧を見てから押すまでの間に状況が変わり得る
        Map<Long, StrandedSummary> now = listStranded().stream()
                .collect(Collectors.toMap(StrandedSummary::intakeId, x -> x, (a, b) -> a));
        for (Long id : intakeIds) {
            StrandedSummary row = now.get(id);
            if (row == null) {
                out.add(new HandOverOutcome(id, false, "ALREADY_ATTACHED"));
                continue;
            }
            boolean forced = false;
            // 🔴 同じ証件が複数の客に跨っている行は、条件を満たしていても止める。
            //    一枚の証件は一人の物で、跨いでいるのは テスト痕跡・OCR の読み違い・
            //    なりすまし のどれか。どれであっても黙って法定記録にしてよい物ではない。
            //    ⚠️ 画面で隠すだけにしない —— 止めるのは後端の仕事（前端が釦を隠すのは守りではない）。
            //    出口は在る: ADMIN が理由書を書けば越えられる（下の押し切りと同じ道）。
            if (!StrandedIntake.mayHandOverShared(row.sharedWithOtherCustomers(), forceReason)) {
                out.add(new HandOverOutcome(id, false, "SHARED_DOCUMENT"));
                continue;
            }
            if (row.sharedWithOtherCustomers()) {
                forced = true;   // 理由書つきで跨ぎを越えた ＝ 押し切りとして記録する
            }
            if (!row.canHandOver()) {
                // 🔴 押し切りは「受付が完了していない」だけを越える。
                //    宛先が無い・既に渡っている・読み取り未了は、理由書では直らない
                boolean ocrDone = "DONE".equals(row.ocrStatus());
                if (!StrandedIntake.canForceHandOver(
                        false, row.sessionStatus(), row.customerId(), ocrDone, forceReason)) {
                    out.add(new HandOverOutcome(id, false, row.reason()));
                    continue;
                }
                forced = true;
            }
            try {
                if (forced) {
                    // ⚠️ 押し切った事実を**先に**残す。attach が落ちても
                    //    「越えようとした」記録は残したい（出口を抜け道にしないため）
                    audit.recordIntake(id, null, "FORCE_ATTACH", actor,
                            forceNote(row.sessionStatus(), forceReason));
                }
                // contactId = null: 宙に浮いた 19 件は V109（担当者ごとの写し）より前の
                // 受付で、counter_sessions に担当者を持つ列そのものが無い。当時カウンターに
                // 居たのが誰かは今から復元できないので、V109 が既存行に与えたのと同じ
                // 「個人客（contact_id IS NULL）」の側に置く。推測で担当者を当てない
                attach(row.customerId(), null, id, actor);
                out.add(new HandOverOutcome(id, true, forced ? "FORCED" : null));
            } catch (RuntimeException e) {
                log.warn("stranded intake could not be handed over intake={} forced={} reason={}",
                        id, forced, e.getClass().getSimpleName());
                out.add(new HandOverOutcome(id, false, e.getClass().getSimpleName()));
            }
        }
        return out;
    }

    /** 監査 1 行ぶんの文面。detail は VARCHAR(300) なので理由は切り詰める */
    static String forceNote(String sessionStatus, String reason) {
        String head = (sessionStatus == null ? "接客が見当たらない" : "接客が" + sessionStatus)
                + "／または同じ証明書が複数の客に跨る写しを、理由書付きで渡した：";
        String body = reason == null ? "" : reason.trim();
        int room = 300 - head.length();
        if (body.length() > room) body = body.substring(0, Math.max(0, room));
        return head + body;
    }

    /**
     * 預かりの画像そのもの。<b>ADMIN だけ</b>（呼び出し側が二重に門を置く）。
     *
     * <p>監査を<b>先に</b>書く。順序が逆だと、監査の INSERT が落ちた回のバイトだけが
     * 記録なしで出て行く（{@link CustomerIdDocumentService#image} と同じ極性）。</p>
     */
    @Transactional
    public CustomerIdDocumentService.StoredImage image(long intakeId, CurrentActor actor) {
        String side = requireIntakeSide(intakeId);
        audit.recordIntake(intakeId, side, "INTAKE_VIEW", actor, "預かりの画像を表示");
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT mime, image_bytes FROM customer_id_document_intake WHERE id = ?", intakeId);
        byte[] bytes = (byte[]) row.get("image_bytes");
        return new CustomerIdDocumentService.StoredImage(
                (String) row.get("mime"), Base64.getEncoder().encodeToString(bytes));
    }

    /**
     * 預かりを消す。<b>ADMIN だけ</b>（大王の裁定 §2.5「削除はオーナーのみ」）。
     *
     * <p>⚠️ 紐付け済みの行は消さない —— あれは「この写しがどこから来たか」の足跡で、
     * 消すと顧客側の写しだけが出どころ不明で残る。</p>
     */
    @Transactional
    public void delete(long intakeId, CurrentActor actor) {
        Map<String, Object> row = requireIntake(intakeId);
        if (row.get("attached_customer_id") != null) {
            throw new IdDocumentException(HttpStatus.CONFLICT, "INTAKE_ALREADY_ATTACHED",
                    "この預かりは既にお客様へ紐付いています。消すなら顧客側の写しを削除してください");
        }
        // 🔴 本人確認記録（台帳）が指している写しは消せない（V116・DB も ON DELETE RESTRICT で止める）。
        //    外部キー違反の 500 で落とさず、理由を言って断る
        Integer usedBy = jdbc.queryForObject(
                "SELECT count(*) FROM slip_legal_ledger WHERE id_front_intake_id = ?", Integer.class, intakeId);
        if (usedBy != null && usedBy > 0) {
            throw new IdDocumentException(HttpStatus.CONFLICT, "INTAKE_USED_BY_LEDGER",
                    "この写しは伝票の本人確認記録に使われているため消せません（法定の保存期間中）");
        }
        audit.recordIntake(intakeId, (String) row.get("side"), "INTAKE_DELETE", actor, deletedSummary(row));
        jdbc.update("DELETE FROM customer_id_document_intake WHERE id = ?", intakeId);
    }

    /**
     * まとめて消す（2026-09-19・大王の指摘「为什么不能批量操作呢」）。
     *
     * <p>🔴 <b>1 件ずつの {@link #delete} をそのまま呼ぶ</b>。速い SQL を別に書かない ——
     * 「紐付け済みは消せない」も「消した中身を監査へ残す」も、あちらに書いてある。
     * 別経路を作った日に、その 2 つが片方だけ抜ける。</p>
     *
     * <p>⚠️ <b>途中で止めない</b>。27 件のうち 3 件目が「紐付け済み」で落ちたときに
     * 残り 24 件を消さずに終わると、人はもう一度最初から選び直すことになる。
     * 消せた物と消せなかった物を<b>両方返して</b>、画面に言わせる。</p>
     */
    @Transactional
    public BulkDeleteResult deleteAll(List<Long> intakeIds, CurrentActor actor) {
        if (intakeIds == null || intakeIds.isEmpty()) {
            return new BulkDeleteResult(List.of(), List.of());
        }
        List<Long> deleted = new java.util.ArrayList<>();
        List<Skipped> skipped = new java.util.ArrayList<>();
        for (Long id : intakeIds.stream().filter(java.util.Objects::nonNull).distinct().toList()) {
            try {
                delete(id, actor);
                deleted.add(id);
            } catch (IdDocumentException e) {
                // ⚠️ 理由はコード（画面が文言を持つ）。ここで日本語を組み立てない
                skipped.add(new Skipped(id, e.code()));
            }
        }
        return new BulkDeleteResult(List.copyOf(deleted), List.copyOf(skipped));
    }

    public record Skipped(long intakeId, String reason) {}
    public record BulkDeleteResult(List<Long> deleted, List<Skipped> skipped) {}

    /**
     * 消した物が<b>何だったか</b>を監査へ残す（2026-09-19 の事故を受けて）。
     *
     * <p>🔴 それまで detail は「預かりを削除」の 6 文字だけで、行そのものは DELETE で消えるので、
     * <b>後から「あれは誰の写しだったのか」を答える手段が無かった</b>。実際に本物のお客様の
     * 1 件が紛れて消え、`customer_id_documents` にも `customers` にも当日の伝票にも痕跡が無く、
     * RDS の時点復旧まで行かないと判らない状態になった。</p>
     *
     * <p>⚠️ 画像は入れない（監査表が肥大する）。<b>誰の物か特定できる最小限</b>だけ ——
     * 読み取れた氏名・車号・預かった時刻・写しの sha256 の頭。
     * detail は 300 字なので、長い値は切り詰める。</p>
     */
    private String deletedSummary(Map<String, Object> row) {
        String name = ocrName(row.get("ocr_json"));
        String plate = row.get("plate_no") == null ? "" : String.valueOf(row.get("plate_no"));
        Object created = row.get("created_at");
        String sha = row.get("sha256") == null ? "" : String.valueOf(row.get("sha256"));
        String summary = "預かりを削除"
                + "｜氏名=" + (name.isEmpty() ? "(読み取れず)" : name)
                + "｜車号=" + (plate.isEmpty() ? "(無し)" : plate)
                + "｜預かり=" + (created == null ? "(不明)" : String.valueOf(created))
                + "｜sha256=" + (sha.length() >= 12 ? sha.substring(0, 12) : sha);
        return summary.length() > 290 ? summary.substring(0, 290) : summary;
    }

    /** 読み取り結果から氏名だけを拾う。壊れていても落ちない（削除は止めない）。 */
    /** 預かりで確かめた値を優先し、無ければ OCR の生値。どちらも空なら null（COALESCE に任せる） */
    private static String firstNonBlank(Object preferred, String fallback) {
        if (preferred != null) {
            String s = String.valueOf(preferred).trim();
            if (!s.isEmpty()) return s;
        }
        return fallback;
    }

    private String ocrName(Object ocrJson) {
        if (ocrJson == null) return "";
        try {
            com.fasterxml.jackson.databind.JsonNode node =
                    new com.fasterxml.jackson.databind.ObjectMapper().readTree(String.valueOf(ocrJson));
            com.fasterxml.jackson.databind.JsonNode name = node.get("name");
            return name == null || name.isNull() ? "" : name.asText("").trim();
        } catch (Exception e) {
            return "";
        }
    }

    // ================================================================
    // 紐付け
    // ================================================================

    /**
     * 預かりを顧客の写しへ移す。<b>この機能の中心。</b>
     *
     * <p>1 トランザクション・{@code FOR UPDATE} で直列化・冪等。同じ預かりを
     * <b>別の顧客</b>へ付け直そうとしたら 409（付け間違いは静かに直してはいけない ——
     * 誰の法定記録かが変わる）。</p>
     *
     * <p>⚠️ {@code created_at} は<b>預かった時刻</b>を運ぶ（紐付けた時刻ではない）。
     * 「いつ本人確認したか」が帳簿の要件なので、事務処理の時刻で上書きしない。</p>
     *
     * <p>⚠️ 顧客側に同じ面が既に在れば<b>置き換える</b>（{@code ON CONFLICT}）。
     * これは顧客が決まっている以上「同じ人の撮り直し」と判定できるので、
     * 預かり側で上書きしないのとは前提が違う。</p>
     *
     * @return 顧客側の写し id
     */
    @Transactional
    /**
     * 預かった写しを、この顧客（法人なら<b>その担当者</b>）の写しへ移す。
     *
     * @param contactId 便5。法人の担当者の行。個人客は null
     *                  —— 🔴 <b>既定値つきの短い版を足さないこと</b>。渡し忘れると
     *                  法人の 2 人目の写しが 1 人目を上書きし、誰も気付かない。
     */
    public long attach(long customerId, Long contactId, long intakeId, CurrentActor actor) {
        var snapshots=jdbc.queryForList("SELECT sha256,attached_customer_id FROM customer_id_document_intake WHERE id=?",intakeId);
        if (snapshots.isEmpty()) throw new IdDocumentException(HttpStatus.NOT_FOUND,"INTAKE_NOT_FOUND","預かりが見つかりません");
        var snapshot=snapshots.getFirst();
        Long previousOwner=snapshot.get("attached_customer_id") instanceof Number owner ? owner.longValue() : null;
        // Merge and the counter resolver lock customers first. Never acquire a new customer lock after intake.
        CounterSessionService.lockCustomerRows(jdbc,customerId,previousOwner);
        if (jdbc.queryForList("SELECT id FROM customers WHERE id=? AND merged_into_customer_id IS NULL",customerId).isEmpty())
            throw new IdDocumentException(HttpStatus.CONFLICT,"CUSTOMER_CHANGED","紐付け先のお客様が更新されました。再確認してください");
        Map<String, Object> row = jdbc.queryForList(
                        "SELECT id, side, doc_type, mime, byte_size, sha256, image_bytes, source, "
                                + "       scan_job_id, doc_no, expires_on, ocr_status, ocr_json, "
                                + "       ocr_error, ocr_extracted_at, ocr_reviewed_at, ocr_reviewed_by, "
                                + "       attached_customer_id, created_by_operator_id, "
                                + "       created_by_login_code, created_by_name, created_at, "
                                /* 便1: 預かりの段階で人が確かめた値が在ればそれを優先する。
                                   今は書く経路が無いので実際は常に NULL だが、
                                   後で確認画面が付いたときにここが素通りしないよう先に読んでおく */
                                + "       id_name, id_address, id_birth_date, is_test "
                                + "FROM customer_id_document_intake WHERE id = ? FOR UPDATE",
                        intakeId)
                .stream().findFirst()
                .orElseThrow(() -> new IdDocumentException(HttpStatus.NOT_FOUND, "INTAKE_NOT_FOUND",
                        "預かりが見つかりません"));

        if (!java.util.Objects.equals(snapshot.get("sha256"),row.get("sha256")))
            throw new IdDocumentException(HttpStatus.CONFLICT,"INTAKE_CHANGED","預かりの証明書が更新されました。再確認してください");

        Long attachedTo = row.get("attached_customer_id") == null ? null
                : ((Number) row.get("attached_customer_id")).longValue();
        String side = (String) row.get("side");
        if (attachedTo != null) {
            if (attachedTo.longValue() != customerId) {
                throw new IdDocumentException(HttpStatus.CONFLICT, "INTAKE_ATTACHED_ELSEWHERE",
                        "この預かりは別のお客様へ紐付け済みです");
            }
            // 冪等: 同じ相手への再送。もう一度移すと画像を書き直し OCR の料金を二重に払う
            // ⚠️ `IS NOT DISTINCT FROM` —— NULL 同士を等しいとみなす（個人客の行を引くため）。
            //    `= ?` だと contact_id が NULL の行は永遠に引けず、毎回「無い」になる
            Long existing = jdbc.queryForList(
                            "SELECT id FROM customer_id_documents WHERE customer_id = ? AND side = ? "
                                    + "AND contact_id IS NOT DISTINCT FROM ?",
                            Long.class, customerId, side, contactId)
                    .stream().findFirst().orElse(null);
            log.info("id-document intake {} already attached to customer {}; returning documentId={}",
                    intakeId, customerId, existing);
            return existing == null ? 0L : existing;
        }

        LocalDateTime intakeCreatedAt = row.get("created_at") == null ? LocalDateTime.now()
                : ((java.sql.Timestamp) row.get("created_at")).toLocalDateTime();
        String docType = (String) row.get("doc_type");
        LocalDateTime now = LocalDateTime.now();

        /* 🔴 テストの受付の預かりで、本物の写しを上書きしない（2026-10-16・总司令裁定）。
           下の ON CONFLICT は「同じ人の撮り直し」として置き換えるので、テストの受付で本物の客を
           手選びすると、その客の法定の写し（画像・証件番号・期限）が模擬スキャンの絵に替わって消えていた。
           預かりの側は紐付け済みにして受付は先へ進め、顧客側の写しは本物のまま残す。
           顧客の行は上の lockCustomerRows で押さえてあるので、ここで読んでから書くまでに割り込まれない。 */
        if (Boolean.TRUE.equals(row.get("is_test"))) {
            Long realCopy = jdbc.queryForList(
                            "SELECT id FROM customer_id_documents WHERE customer_id = ? AND side = ? "
                                    + "AND contact_id IS NOT DISTINCT FROM ? AND is_test = FALSE",
                            Long.class, customerId, side, contactId)
                    .stream().findFirst().orElse(null);
            if (realCopy != null) {
                jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id = ?, "
                                + "attached_at = ?, attached_by_name = ? WHERE id = ?",
                        customerId, now, actor != null ? actor.name() : null, intakeId);
                audit.recordAttach(customerId, intakeId, realCopy, side, actor,
                        "テストの預かり（本物の写しは上書きせず残した）");
                log.info("test intake {} attached to customer {} without replacing real copy {}",
                        intakeId, customerId, realCopy);
                return realCopy;
            }
        }

        /* 🔴 便1: ここが「読めた字を控えへ移す」唯一の跳び先。
           2026-09-20 の実測では、預かり 6 件すべてに ocr_json が入っていて
           expires_on も 6 件取れているのに、id_name / id_birth_date は 0 件だった ——
           <b>OCR は読めていたが、氏名と生年月日だけ運ばれていなかった</b>。
           この 3 列が空のままだと、次に来た同じ人を証件で引き当てられない（裁定 71-1）。

           値は「証件に印刷されている物」。客が iPad で直した値は<b>申告側</b>（customers）へ行き、
           ここには入らない —— 二つを突き合わせて「証件の氏名と顧客名が違う」を出すため（裁定 71-4）。 */
        IdDocumentOcrJson.Read ocrRead = IdDocumentOcrJson.read(row.get("ocr_json"));
        String idName = firstNonBlank(row.get("id_name"), ocrRead.name());
        String idAddress = firstNonBlank(row.get("id_address"), ocrRead.address());
        Object idBirthDate = row.get("id_birth_date") != null ? row.get("id_birth_date") : ocrRead.birthDate();

        Long documentId = jdbc.queryForObject(
                "INSERT INTO customer_id_documents "
                        + "(customer_id, contact_id, side, doc_type, mime, byte_size, sha256, image_bytes, source, "
                        + " scan_job_id, doc_no, expires_on, ocr_status, ocr_json, ocr_error, "
                        + " ocr_extracted_at, ocr_reviewed_at, ocr_reviewed_by, "
                        + " created_by_operator_id, created_by_login_code, created_by_name, created_at, "
                        + " id_name, id_address, id_birth_date) "
                        + "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                        /* 🔴 V109 で一意制約を<b>部分索引 2 本</b>へ割ったので、衝突の宛先も割れる。
                           古い `ON CONFLICT (customer_id, side)` のままだと、対応する制約が
                           存在せず<b>実行時に必ず落ちる</b>（移行だけ出して気付かない形の典型）。 */
                        + conflictTarget(contactId) + " DO UPDATE SET "
                        + "doc_type = EXCLUDED.doc_type, mime = EXCLUDED.mime, "
                        + "byte_size = EXCLUDED.byte_size, sha256 = EXCLUDED.sha256, "
                        + "image_bytes = EXCLUDED.image_bytes, source = EXCLUDED.source, "
                        + "scan_job_id = EXCLUDED.scan_job_id, doc_no = EXCLUDED.doc_no, "
                        + "expires_on = EXCLUDED.expires_on, ocr_status = EXCLUDED.ocr_status, "
                        + "ocr_json = EXCLUDED.ocr_json, ocr_error = EXCLUDED.ocr_error, "
                        + "ocr_extracted_at = EXCLUDED.ocr_extracted_at, "
                        + "ocr_reviewed_at = EXCLUDED.ocr_reviewed_at, "
                        + "ocr_reviewed_by = EXCLUDED.ocr_reviewed_by, "
                        + "created_by_operator_id = EXCLUDED.created_by_operator_id, "
                        + "created_by_login_code = EXCLUDED.created_by_login_code, "
                        + "created_by_name = EXCLUDED.created_by_name, "
                        + "created_at = EXCLUDED.created_at, "
                        /* 読めなかった回に、前に読めていた字を消さない。
                           証件を撮り直した回は新しい字で上書きする（doc_no・expires_on と同じ向き） */
                        + "id_name = COALESCE(EXCLUDED.id_name, customer_id_documents.id_name), "
                        // 「未定（届出後裏面に記載）」は住所ではないので、前に読めていた住所を優先する
                        + (LedgerAddressRule.undetermined(idAddress)
                                ? "id_address = COALESCE(customer_id_documents.id_address, EXCLUDED.id_address), "
                                : "id_address = COALESCE(EXCLUDED.id_address, customer_id_documents.id_address), ")
                        + "id_birth_date = COALESCE(EXCLUDED.id_birth_date, customer_id_documents.id_birth_date) "
                        + "RETURNING id",
                Long.class,
                customerId, contactId, side, docType, row.get("mime"), row.get("byte_size"), row.get("sha256"),
                row.get("image_bytes"), row.get("source"), row.get("scan_job_id"),
                row.get("doc_no"), row.get("expires_on"), row.get("ocr_status"),
                row.get("ocr_json"), row.get("ocr_error"), row.get("ocr_extracted_at"),
                row.get("ocr_reviewed_at"), row.get("ocr_reviewed_by"),
                row.get("created_by_operator_id"), row.get("created_by_login_code"),
                row.get("created_by_name"), intakeCreatedAt,
                idName, idAddress, idBirthDate);

        // テストの回で預かった写しなら、移した先にも印を移す（V123・草稿 G）。上書きした行は写しの側に合わせる
        jdbc.update("UPDATE customer_id_documents SET is_test = "
                + "(SELECT is_test FROM customer_id_document_intake WHERE id = ?) WHERE id = ?", intakeId, documentId);

        jdbc.update("UPDATE customer_id_document_intake SET attached_customer_id = ?, "
                        + "attached_at = ?, attached_by_name = ? WHERE id = ?",
                customerId, now, actor != null ? actor.name() : null, intakeId);

        // 画像が在るのに「未取得」と出るのは嘘なので、標記が無ければここで立てる。
        // ⚠️ 時刻は<b>預かった時刻</b>（本人確認をした瞬間）。紐付けの事務処理時刻ではない。
        jdbc.update("UPDATE customers SET id_document_copied_at = ?, id_document_copied_by = ?, "
                        + "updated_at = ? WHERE id = ? AND id_document_copied_at IS NULL",
                intakeCreatedAt, actor != null ? actor.name() : null, now, customerId);
        // 種別は印とは別に判断する（紙だけで既に「写し済」の顧客に後から画像が付く経路がある）
        CustomerIdDocumentService.fillDocumentTypeIfBlank(jdbc, customerId, docType, now);

        audit.recordAttach(customerId, intakeId, documentId, side, actor,
                "預かりをお客様へ紐付け");

        // 読み取りはここから。預かりの段階では走らせない（クラス javadoc の「OCR の走らせ方」）
        if (documentId != null && !"DONE".equals(row.get("ocr_status"))) {
            ocr.scheduleAfterCommit(documentId);
        }
        return documentId == null ? 0L : documentId;
    }

    // ================================================================
    // 内部
    // ================================================================

    private Map<String, Object> requireIntake(long intakeId) {
        return jdbc.queryForList(
                        // ⚠️ 削除の監査に「何を消したか」を残すので、氏名・車号・時刻・sha256 も要る
                        //    （2026-09-19: detail が 6 文字だったせいで、消した物を答えられなかった）
                        "SELECT id, side, attached_customer_id, plate_no, ocr_json, sha256, created_at "
                                + "FROM customer_id_document_intake WHERE id = ?", intakeId)
                .stream().findFirst()
                .orElseThrow(() -> new IdDocumentException(HttpStatus.NOT_FOUND, "INTAKE_NOT_FOUND",
                        "預かりが見つかりません"));
    }

    private String requireIntakeSide(long intakeId) {
        return (String) requireIntake(intakeId).get("side");
    }

    /**
     * 衝突の宛先（便5・V109）。一意制約は<b>部分索引 2 本</b>に割れているので、
     * 個人客の行と担当者の行で宛先が違う。
     *
     * <p>🔴 文字列は<b>この 2 つしか作らない</b>（値を埋め込まない）—— ここに
     * `contactId` を直接連結すると SQL の連結になる。</p>
     */
    private static String conflictTarget(Long contactId) {
        return contactId == null
                ? "ON CONFLICT (customer_id, side) WHERE contact_id IS NULL"
                : "ON CONFLICT (customer_id, contact_id, side) WHERE contact_id IS NOT NULL";
    }

    private void requireCustomerExists(long customerId) {
        List<Long> ids = jdbc.queryForList(
                "SELECT id FROM customers WHERE id = ?", Long.class, customerId);
        if (ids.isEmpty()) {
            throw new IdDocumentException(HttpStatus.NOT_FOUND, "CUSTOMER_NOT_FOUND",
                    "顧客が見つかりません");
        }
    }

    // ================================================================
    // 応答の形
    // ================================================================

    /** 預かり一覧の 1 行。<b>画像も証件番号も含まない</b> */
    /**
     * @param ocrName 読み取れた氏名。空 = まだ読めていない／読めなかった。
     *                <b>これが無いと、消してよい物かどうかを人が判断できない</b>（2026-09-19 の事故）
     */
    public record IntakeSummary(long id, String plateNo, String side, String docType,
                                String mime, int byteSize, String source,
                                String createdByName, LocalDateTime createdAt,
                                String ocrName) {
    }

    /** 使わないが、将来 OCR を預かり段階へ前倒しするときの受け皿（列は V77 で在る） */
    record IntakeOcr(String docNo, LocalDate expiresOn, String ocrStatus) {
    }
}
