package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerDTO;
import com.scrapmetalrecycling.dto.CustomerDeclaredFillRequest;
import com.scrapmetalrecycling.util.CounterDocumentMatch;
import com.scrapmetalrecycling.util.CustomerDataStatusSql;
import com.scrapmetalrecycling.util.IdAutofillGuard;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.text.Normalizer;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 証件で一意に確かめたお客様の登録（氏名・住所・生年月日）を、<b>伝票を保存したときに証件の内容へ自動で揃える</b>
 * （大王 2026-09-27 00:4x「自动替换，不给操作员增加判断负担…客户都用证件扫描了，必须100%无条件信」・裁定表 #352）。
 *
 * <h2>🔴 これは C-0 / G4b「証件の値は主档へ入れない」を覆す<b>唯一の出口</b></h2>
 * <p>証件セットの値が {@code customers} へ入る道はここだけ。ほかの経路（OCR の反映・受付の書き戻し）は
 * 従来どおり主档を書かない。住所は税理士 CSV へ出る —— 大王は承知の上。</p>
 *
 * <h2>何を写すか</h2>
 * <ul>
 *   <li><b>氏名・住所</b> = 客が iPad で確かめた値（{@code submitted_json.declared}。客が直していれば直した値）。
 *       OCR の生の読みではない</li>
 *   <li><b>生年月日</b> = 証件の読み（個人の受付では iPad に生年月日を確かめる欄が無い。0 の確認 09-27）</li>
 *   <li>電話・証件番号・車牌は触らない</li>
 * </ul>
 *
 * <h2>いつ写すか（全部満たすときだけ）</h2>
 * <ol>
 *   <li>受付の引き当てが <b>ONE</b>（証件で一意に確かめた）</li>
 *   <li>その人が<b>伝票の顧客そのもの</b>（別人なら G6 の領分。ここは何もしない）</li>
 *   <li>個人の受付（法人は会社名・所在地が証件の外なので写さない）</li>
 *   <li>写し（証件の行）がこの顧客へ渡った後（生年月日を写しから読むため）</li>
 * </ol>
 *
 * <p>今と同じ値は書かない。旧い氏名は {@code CustomerService.update} が {@code customer_former_identities} へ残す
 * （Excel 同期の第四段照合が旧名で当たる）。監査は {@code TRANSCRIBE}（証件から自動転記・伝票番号・前後の値）。</p>
 */
@Service
@RequiredArgsConstructor
public class CounterIdAutoTranscribeService {

    private static final ObjectMapper JSON = new ObjectMapper();
    /** {@code customer_id_document_audit.detail VARCHAR(300)} */
    private static final int AUDIT_DETAIL_MAX = 300;

    private final JdbcTemplate jdbc;
    private final CustomerIdDocumentService idDocuments;
    private final CustomerService customers;
    private final CustomerIdDocumentAuditService audit;

    /** 写した 1 項目。{@code field} は name / address / birthDate */
    public record Change(String field, String before, String after) {}

    /** 以前のお客様を補う道（{@link #transcribe(UUID, long, CurrentActor, boolean)}）を通さない従来の入口 */
    @Transactional
    public List<Change> transcribe(UUID sessionId, long slipId, CurrentActor actor) {
        return transcribe(sessionId, slipId, actor, true);
    }

    /** {@link #transcribeWithGuard} の書いた項目だけ（従来の呼び口） */
    @Transactional
    public List<Change> transcribe(UUID sessionId, long slipId, CurrentActor actor, boolean hadIdDocumentBefore) {
        return transcribeWithGuard(sessionId, slipId, actor, hadIdDocumentBefore).changes();
    }

    /**
     * 写しを渡す<b>前</b>に、伝票の顧客が個人の証件（表面）を持っていたか。
     * 渡すと同じ面は置き換わる（{@code ON CONFLICT}）ので、渡した後では判らない。
     */
    public boolean slipCustomerHadIdDocument(long slipId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM slips s JOIN customer_id_documents d ON d.customer_id = s.customer_id "
                        + "WHERE s.id = ? AND d.side = 'FRONT' AND d.contact_id IS NULL)",
                Boolean.class, slipId));
    }

    /**
     * @param hadIdDocumentBefore 写しを渡す前に伝票の顧客が証件を持っていたか（{@link #slipCustomerHadIdDocument}）。
     *        false のときだけ「以前のお客様を補う」道を通す
     */
    @Transactional
    public Result transcribeWithGuard(UUID sessionId, long slipId, CurrentActor actor, boolean hadIdDocumentBefore) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT s.submitted_json, s.display_json, s.identity_resolution, s.intake_id, sl.customer_id AS slip_customer_id, sl.slip_no "
                        // 🔴 テストの回の受付は写さない（V123・BOARD #66・1.3 と約束）。大王が自宅で本物の客の証件に
                        //    一意に当たっても、その客の主档をテストの読みで書き換えない
                        + "FROM counter_sessions s JOIN slips sl ON sl.id = ? WHERE s.id = ? AND NOT s.test_mode",
                slipId, sessionId);
        if (rows.isEmpty()) return Result.none();
        Map<String, Object> row = rows.getFirst();
        String resolution = (String) row.get("identity_resolution");
        // 🔴 大王 10-04 問答卡（A）: PC が署名の後に「この方です」で既存の客を明示した受付は主档を自動で書き換えない（#709）
        if (CounterPendingIdentityService.pcChoseExistingAfterSignature(resolution)) return Result.none();
        Long slipCustomer = row.get("slip_customer_id") instanceof Number n ? n.longValue() : null;
        Long verified = CounterIdentityBinder.verifiedCustomerId(resolution);
        Long target;
        boolean legacy = false;
        // 🔴 手で選んだ受付は写さない（09-27 裁定「手選びへ広げない」）。④ から手選びにも照合の結果が残るので、印で見分ける
        if (!CounterIdentityBinder.pickedByOperator(resolution) && verified != null && verified.equals(slipCustomer)) {
            target = verified;
        } else if (!hadIdDocumentBefore && slipCustomer != null
                && CounterIdentityBinder.legacyUpgradeTarget(resolution, slipCustomer)) {
            /* 🔴 <b>以前のお客様を補う</b>（大王 2026-09-29 問答卡）: Excel 時代の老客（車号＋姓だけ・証件未登録）を、
               操作員が手で選んだ／PC に並べた候補から「同じ方」を押した。09-27「手選びへ広げない」の例外は
               <b>この顧客が証件を持っていなかった・氏名が前方一致</b>のときだけ（下で見る） */
            target = slipCustomer;
            legacy = true;
        } else {
            return Result.none();
        }

        /* 🔴 操作員が客户资料弹窗で訂正した値（訂正層）を客の申告より優先する。優先しないと、訂正した主档を
           ここが客の旧い確認値で巻き戻す。署名した申告（submitted_json）そのものは書き換えない */
        Declared declared = withCorrection(readDeclared((String) row.get("submitted_json")), (String) row.get("display_json"));
        if (declared == null || declared.corporate()) return Result.none();

        CustomerDTO current = customers.getById(target);
        if (legacy && "CORPORATE".equals(current.getCustomerKind())) return Result.none();
        LocalDate idBirth = visitBirth((Number) row.get("intake_id"), target);   // 個人客だけ（法人は上で除いた）

        /* 🔴 「車号＋姓」で機械認定した客（basis=PLATE_SURNAME・Q-20261008-01・A 審 4)）は、人も生年月日も確かめていない。
           写してよいのは <b>姓→全名（語の境界が成り立つときだけ）</b>と、<b>主档が空の住所・生年月日</b>だけ。
           これは護欄の第 ④ 条として<b>そのまま</b>残す（A 審 P1-1）—— 下の 3 条（IdAutofillGuard）はこの道には掛けない */
        boolean plateSurname = DocumentResolutionPolicy.PLATE_SURNAME.equals(resolutionBasis(resolution));
        Planned planned = plan(current, declared, idBirth, plateSurname);
        if (planned.changes().isEmpty()) return Result.none();

        if (!plateSurname) {
            /* 🔴 手で選んだ老客は認人を経ていない。主档に生年月日があるのに証件で読めなかったら確かめようがないので、今までどおり書かない（09-29）。
               「片方が空なら違うとは言わない」（D 草稿 v2・カードは出さない）とは両立する: 違うと言わないだけで、書く根拠も無い */
            if (legacy && current.getBirthDate() != null && idBirth == null) return Result.none();
            /* 🔴 護欄（大王 2026-10-10・10-12 Q1「是，不再默默改」）: 証件で一意に認めた客（A 路）にも以前のお客様（B 路）にも掛ける。
               B 路は氏名を語の境界まで見る（黙って飛ばしていた便をカードにした）。
               当たったら主档は変えない —— 履歴に 1 行残し、PC に「証件に合わせる／今の登録のまま」を出させる */
            List<Candidate> same = samePlateSurname(current, hadIdDocumentBefore);
            int withImage = (int) same.stream().filter(Candidate::hasIdImage).count();
            IdAutofillGuard.Reason reason = legacy
                    ? IdAutofillGuard.checkLegacy(current.getName(), current.getBirthDate(), declared.name(), idBirth, withImage)
                    : IdAutofillGuard.check(current.getName(), current.getBirthDate(), declared.name(), idBirth, withImage);
            if (reason != null) {
                // 🔴 操作員が「今の登録のまま」を選んだ受付は、保存し直しても・印刷しても二度と出さない（D 草稿 v2）
                if (recorded(target, sessionId, SOURCE_ID_FILL_KEPT, null)) return Result.none();
                boolean many = reason == IdAutofillGuard.Reason.SAME_PLATE_SURNAME;
                Held held = new Held(reason.name(), target, snapshot(current),
                        document(declared, idBirth),
                        documentReadAt(sessionId),
                        many ? same.stream().limit(CANDIDATES_SHOWN).toList() : List.of(),
                        many ? Math.max(0, same.size() - CANDIDATES_SHOWN) : 0);
                recordSkipped(target, sessionId, reason, held, actor);
                return new Result(List.of(), held);
            }
        }

        customers.update(target, planned.patch(), actor != null ? actor.name() : null);
        recordChanges(target, planned.changes(), actor, CustomerService.SOURCE_ID_FILL_AUTO);
        audit.record(target, null, null, "TRANSCRIBE", actor,
                auditDetail(row.get("slip_no"), planned.changes(), legacy));
        return new Result(planned.changes(), null);
    }

    /** 護欄の画面に出す片側（主档／今回の証件）。生年月日は yyyy-MM-dd、無ければ null */
    public record Snapshot(String name, String address, String birthDate) {}
    /**
     * 同じ車号・同じ姓の登録（③の候補カード）。{@code lastVisit} は最後の伝票の日、{@code birthDate} は主档の生年月日（無ければ null）。
     * {@code hasIdImage=false} は今の客だけ（今回渡す前は写しが無かった老客）—— カードに「証明書なし」と出し、件数に数えない。
     * 小図は画面が既存の {@code GET /customers/id-thumbs}（閲覧監査つき）で取る。ここに画像を載せない。
     */
    public record Candidate(long customerId, String name, String plateNo, String lastVisit, String birthDate, boolean hasIdImage) {}
    /**
     * 護欄が当たって<b>自動では揃えなかった</b>（10-12 Q1）。PC は開単頁に「証件に合わせる／今の登録のまま」の一行を出す。
     * {@code candidates} は③のときだけ（最大 {@link #CANDIDATES_SHOWN} 件・残りは {@code moreCandidates}）。
     * 🔴 返りの<b>付け足し</b>（A 審 P2-5）: 保存も印刷も止めない。知らない PC は今までどおり何も出さない。
     */
    public record Held(String reason, long customerId, Snapshot current, Snapshot document, String documentReadAt,
                       List<Candidate> candidates, int moreCandidates) {}
    /** 自動転記の返り: 書いた項目（無ければ空）と、護欄で止めたときの中身（無ければ null） */
    public record Result(List<Change> changes, Held held) {
        public static Result none() { return new Result(List.of(), null); }
    }

    /** ③の候補カードの数（D 草稿 RUHHEPWppJ7CCPtK4so65H・大王 10-12 Q2「最多 3 张＋ほか N 件」） */
    static final int CANDIDATES_SHOWN = 3;

    /** 書く予定（{@code patch} は {@code customers.update} へ渡す形） */
    record Planned(CustomerDTO patch, List<Change> changes) {}

    /**
     * 証件の内容（客が確かめた氏名・住所と証件の生年月日）へ揃えるときに書く項目。今と同じ値は書かない。
     * {@code plateSurname} のときは姓→全名（語の境界）と空欄の住所・生年月日だけ。
     */
    Planned plan(CustomerDTO current, Declared declared, LocalDate idBirth, boolean plateSurname) {
        List<Change> changes = new ArrayList<>();
        CustomerDTO patch = new CustomerDTO();
        boolean nameChanged = declared.name() != null && !sameName(current.getName(), declared.name())
                && (!plateSurname || com.scrapmetalrecycling.util.CounterSurname.expandsAtWordBoundary(current.getName(), declared.name()));
        if (nameChanged) {
            patch.setName(declared.name());
            changes.add(new Change("name", nullToEmpty(current.getName()), declared.name()));
        }
        // 「未定（届出後裏面に記載）」は住所ではないので、登録済みの住所を替えない
        boolean address = declared.address() != null
                && !com.scrapmetalrecycling.util.LedgerAddressRule.undetermined(declared.address())
                && !sameText(current.getAddress(), declared.address())
                && (!plateSurname || current.getAddress() == null || current.getAddress().isBlank());
        boolean birth = idBirth != null && !idBirth.equals(current.getBirthDate())
                && (!plateSurname || current.getBirthDate() == null);
        if (address || birth) {
            // profileFieldsUpdate は住所・生年月日・証件番号・郵便番号・電話を<b>まとめて</b>書く（null = 消す）ので、
            // 写さない列は今の値を渡し直す（transcribeAsDeclared と同じ作法）
            patch.setProfileFieldsUpdate(Boolean.TRUE);
            patch.setAddress(address ? declared.address() : current.getAddress());
            patch.setBirthDate(birth ? idBirth : current.getBirthDate());
            patch.setIdDocumentNo(current.getIdDocumentNo());
            // 🔴 5 列目・6 列目（V111）: 郵便番号と電話も今の値を渡し直す。落とすと黙って消える。
            //    ただし住所を替えたときの郵便番号は新しい住所から引き直す（大王 2026-09-27 01:4x 問答卡）
            patch.setPostalCode(address ? postalCodeFor(declared.address()) : current.getPostalCode());
            patch.setPhone(current.getPhone());
            if (address) changes.add(new Change("address", nullToEmpty(current.getAddress()), declared.address()));
            if (birth) changes.add(new Change("birthDate",
                    current.getBirthDate() == null ? "" : current.getBirthDate().toString(), idBirth.toString()));
        }
        return new Planned(patch, changes);
    }

    /**
     * 同じ車号・同じ姓の<b>現役</b>の登録で<b>証件の画像を持つもの</b>＋今の客（必ず先頭）。
     * 現役＝未統合・テストでない・法人でない（A 審 P2-2）。画像の判定は {@link CustomerDataStatusSql#ID_IMAGE_HAS} の 1 か所。
     * 🔴 画像の無い登録は候補でない（大王 2026-11-04 問答卡・裁定 109）: 数えない・カードに並べない。
     * 今の客はここへ来た時点で今回の写しを受け取っているので、「持っていたか」は渡す前に控えた {@code hadIdDocumentBefore} で見る。
     * 主档の車号だけで見る（一度来た車号まで広げるとカードが増えて営業の邪魔になる。裁定 187 は開単の検索の話）。
     * 車号が無い・「0」（車なし）なら空 —— 数えない。あとは最後の伝票が新しい順。
     */
    List<Candidate> samePlateSurname(CustomerDTO current, boolean hadIdDocumentBefore) {
        String plate = current.getPlateNo() == null ? "" : current.getPlateNo().strip();
        String key = IdAutofillGuard.surnameKey(current.getName());
        if (plate.isEmpty() || "0".equals(plate) || key.isEmpty()) return List.of();
        List<Candidate> rows = jdbc.query(
                "SELECT customers.id, customers.name, customers.plate_no, customers.birth_date, (SELECT max(s.transaction_date) FROM slips s "
                        + "WHERE s.customer_id = customers.id AND s.status <> 'VOID') AS last_visit FROM customers "
                        + "WHERE customers.plate_no = ? AND customers.merged_into_customer_id IS NULL AND NOT customers.is_test "
                        + "AND customers.customer_kind IS DISTINCT FROM 'CORPORATE' "
                        + "AND (customers.id = ? OR " + CustomerDataStatusSql.ID_IMAGE_HAS + ") "
                        + "ORDER BY (customers.id = ?) DESC, last_visit DESC NULLS LAST, customers.id LIMIT 200",
                (rs, n) -> {
                    long id = rs.getLong("id");
                    return new Candidate(id, rs.getString("name"), rs.getString("plate_no"),
                            rs.getObject("last_visit") == null ? null : rs.getObject("last_visit").toString(),
                            rs.getObject("birth_date") == null ? null : rs.getObject("birth_date").toString(),
                            id != current.getId() || hadIdDocumentBefore);
                },
                plate, current.getId(), current.getId());
        return rows.stream().filter(c -> key.equals(IdAutofillGuard.surnameKey(c.name()))).toList();
    }

    /**
     * 🔴 <b>この受付の証件</b>の生年月日（カード・「証件に合わせる」・履歴の共通の読み口）。
     * 写しがこの受付の画像のままなら今までどおり写しから読む（人の訂正・読み遅れを捨てない）。
     * 別の受付の証件に置き換わっていたら（{@code CustomerIdDocumentIntakeService.attach} は客ごと 1 面 1 行）、
     * この受付の預かりの控えから読む —— 申告はこの受付・生年月日は別の受付、と混ぜない。控えに無ければ null（書かない）。
     */
    private LocalDate visitBirth(Number intakeId, long customerId) {
        if (intakeId != null) {
            List<Map<String, Object>> rows = jdbc.queryForList(
                    "SELECT i.id_birth_date, i.ocr_json, EXISTS (SELECT 1 FROM customer_id_documents d WHERE d.customer_id = ? "
                            + "AND d.side = i.side AND d.contact_id IS NULL AND d.sha256 = i.sha256) AS same_image "
                            + "FROM customer_id_document_intake i WHERE i.id = ?",
                    customerId, intakeId.longValue());
            if (!rows.isEmpty() && !Boolean.TRUE.equals(rows.getFirst().get("same_image"))) {
                Map<String, Object> intake = rows.getFirst();
                // 列が先・無ければ OCR の読み（attach が写しへ移すときと同じ順）
                return intake.get("id_birth_date") instanceof java.sql.Date own ? own.toLocalDate()
                        : com.scrapmetalrecycling.util.IdDocumentOcrJson.read(intake.get("ocr_json")).birthDate();
            }
        }
        return idDocuments.readIdSet(customerId, null).birthDate();
    }

    /** 今回の証件を読んだ時刻（受付の預かり。無ければ null）。画面の「今回の証明書（今日 09:12 読取り）」 */
    private String documentReadAt(UUID sessionId) {
        List<Object> at = jdbc.query("SELECT i.created_at FROM counter_sessions s JOIN customer_id_document_intake i ON i.id = s.intake_id WHERE s.id = ?",
                (rs, n) -> rs.getObject(1, LocalDateTime.class), sessionId);
        return at.isEmpty() || at.getFirst() == null ? null : at.getFirst().toString();
    }

    /** カードの「今回の証明書」側（氏名・住所は客が確かめた申告、生年月日は証件の読み） */
    private static Snapshot document(Declared declared, LocalDate idBirth) {
        return new Snapshot(declared == null ? null : declared.name(), declared == null ? null : declared.address(),
                idBirth == null ? null : idBirth.toString());
    }

    private static Snapshot snapshot(CustomerDTO c) {
        return new Snapshot(c.getName(), c.getAddress(), c.getBirthDate() == null ? null : c.getBirthDate().toString());
    }

    /** 項目ごとの変更履歴（④・{@code ID_FILL_AUTO} ＝自動／{@code ID_FILL} ＝操作員の「証件に合わせる」） */
    private void recordChanges(long customerId, List<Change> changes, CurrentActor actor, String source) {
        for (Change c : changes)
            customers.recordContactChange(customerId, c.field(), c.before(), c.after(), actor != null ? actor.name() : null, source);
    }

    /** 変更履歴の来源: 護欄で自動では揃えなかった */
    public static final String SOURCE_ID_FILL_SKIPPED = "ID_FILL_SKIPPED";
    /** 変更履歴の来源: 操作員が「今の登録のまま」を選んだ */
    public static final String SOURCE_ID_FILL_KEPT = "ID_FILL_KEPT";

    /**
     * 護欄で止めた 1 行を変更履歴へ（「証件と登録が違うため自動では更新しませんでした」）。
     * 同じ受付・同じ客・同じ理由は 1 回だけ（A 審 P2-3: 保存し直すたびに増やさない）。
     * 中身は氏名・住所・生年月日の前後と理由だけ —— 証件番号・証件の種類は書かない（V96 の境界・A 審 P2-4）。
     */
    private void recordSkipped(long customerId, UUID sessionId, IdAutofillGuard.Reason reason, Held held, CurrentActor actor) {
        if (recorded(customerId, sessionId, SOURCE_ID_FILL_SKIPPED, reason.name())) return;
        writeHeldEvent(customerId, sessionId, SOURCE_ID_FILL_SKIPPED, reason.name(), held.current(), held.document(), actor);
    }

    /** この受付・この客・この来源（{@code reason} があれば理由も）の履歴が既にあるか */
    private boolean recorded(long customerId, UUID sessionId, String source, String reason) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM customer_events WHERE customer_id = ? AND event_type = ? "
                        + "AND event_content LIKE ? AND event_content LIKE ? AND event_content LIKE ?)", Boolean.class,
                customerId, CustomerService.CONTACT_INFO_CHANGE, "%\"source\":\"" + source + "\"%",
                "%\"sessionId\":\"" + sessionId + "\"%", reason == null ? "%" : "%\"reason\":\"" + reason + "\"%"));
    }

    private void writeHeldEvent(long customerId, UUID sessionId, String source, String reason, Snapshot current, Snapshot document, CurrentActor actor) {
        var content = JSON.createObjectNode()
                .put("field", "autofillHeld")
                .put("from", summary(current))
                .put("to", summary(document))
                .put("source", source)
                .put("sessionId", sessionId.toString());
        if (reason != null) content.put("reason", reason);
        jdbc.update("INSERT INTO customer_events (customer_id, event_type, event_content, operator_name, created_at) VALUES (?, ?, ?, ?, ?)",
                customerId, CustomerService.CONTACT_INFO_CHANGE, content.toString(), actor != null ? actor.name() : null,
                LocalDateTime.now(JstBusinessDate.ZONE));
    }

    /** 「氏名 / 生年月日 / 住所」（空の項目は省く） */
    private static String summary(Snapshot s) {
        List<String> parts = new ArrayList<>();
        for (String v : new String[]{s.name(), s.birthDate(), s.address()}) if (v != null && !v.isBlank()) parts.add(v);
        return String.join(" / ", parts);
    }

    /**
     * 「証件に合わせる」（PC 開単頁の護欄の一行・10-12 Q1）: 操作員が明示したので<b>護欄は掛けない</b>が、
     * <b>前提は掛ける</b>（A 審 P1-2）—— どれか外れたら書かずに断る（409／権限は 403）。
     * <ul>
     *   <li>伝票がこの受付の束（{@code counter_session_slips}）にあり、伝票の顧客＝{@code customerId}</li>
     *   <li>テストの回でない・個人の申告・個人の顧客（法人は会社の所在地が証件の外）</li>
     *   <li>証件はこの受付の今回の預かり（{@code counter_sessions.intake_id}）がこの顧客へ渡ったもの</li>
     *   <li>受付を始めた操作員か ADMIN</li>
     *   <li>{@code expected}＝今の主档（氏名・住所・生年月日）—— 押す間に誰かが直していたら上書きしない（楽観錠）</li>
     *   <li>{@code expectedDocument}＝カードに出した証件側 —— 押す間に訂正が入っていたら、見ていない値を書かない</li>
     * </ul>
     * <p>既に証件の内容と同じなら何も書かずに空を返す（同じ要求の再送は幂等）。#709「この方です」の便も<b>押せる</b>
     * —— 自動では書かない便でも、操作員が明示すれば揃えてよい（A 審 P1-2）。履歴の来源は {@code ID_FILL}（操作員）。</p>
     */
    @Transactional
    public List<Change> apply(UUID sessionId, long slipId, long customerId, Snapshot expected, Snapshot expectedDocument, CurrentActor actor) {
        Map<String, Object> row = lockedHeldRow(sessionId, slipId, customerId, actor);
        Number intake = (Number) row.get("intake_id");
        Long attachedTo = intake == null ? null : jdbc.queryForObject(
                "SELECT attached_customer_id FROM customer_id_document_intake WHERE id = ?", Long.class, intake.longValue());
        if (attachedTo == null || attachedTo != customerId) throw new IllegalStateException("今回の証明書がこのお客様へ渡っていません");
        Declared declared = withCorrection(readDeclared((String) row.get("submitted_json")), (String) row.get("display_json"));
        if (declared == null || declared.corporate()) throw new IllegalStateException("個人の申告がありません");

        CustomerDTO current = customers.getById(customerId);
        if ("CORPORATE".equals(current.getCustomerKind())) throw new IllegalStateException("法人の登録は証明書で変えません");
        LocalDate idBirth = visitBirth(intake, customerId);
        Planned planned = plan(current, declared, idBirth, false);
        if (planned.changes().isEmpty()) return List.of();   // 既に揃っている（再送）
        Snapshot now = snapshot(current);
        if (expected == null || !sameSnapshot(expected, now)) throw new IllegalStateException("登録がほかで変わりました。開き直してください");
        if (expectedDocument == null || !sameSnapshot(expectedDocument, document(declared, idBirth)))
            throw new IllegalStateException("証明書の内容が画面と変わりました。開き直してください");

        customers.update(customerId, planned.patch(), actor.name());
        recordChanges(customerId, planned.changes(), actor, CustomerService.SOURCE_ID_FILL);
        audit.record(customerId, null, null, "TRANSCRIBE", actor,
                auditDetail(row.get("slip_no"), planned.changes(), false).replaceFirst("証明書から自動転記", "操作員が証明書に合わせた"));
        return planned.changes();
    }

    /**
     * 「今の登録のまま」: 主档は変えず、この受付では二度とカードを出さないように履歴へ 1 行残す（D 草稿 v2・A 審の前提は {@link #apply} と同じ）。
     * 書くのは氏名・住所・生年月日の前後だけ。同じ要求の再送は何もしない（幂等）。
     */
    @Transactional
    public void keep(UUID sessionId, long slipId, long customerId, CurrentActor actor) {
        Map<String, Object> row = lockedHeldRow(sessionId, slipId, customerId, actor);
        if (recorded(customerId, sessionId, SOURCE_ID_FILL_KEPT, null)) return;
        Declared declared = withCorrection(readDeclared((String) row.get("submitted_json")), (String) row.get("display_json"));
        LocalDate idBirth = visitBirth((Number) row.get("intake_id"), customerId);
        writeHeldEvent(customerId, sessionId, SOURCE_ID_FILL_KEPT, null, snapshot(customers.getById(customerId)), document(declared, idBirth), actor);
    }

    /**
     * 護欄の一行の操作に共通の前提（権限・受付の束にある伝票・テストの回でない・伝票のお客様）。受付の行を錠で押さえて返す。
     * 🔴 錠は {@link CounterSessionService#attachSlip} と同じ「顧客 → 伝票 → 受付」。受付を先に握ると、同じ受付の保存・印刷と循環待ちになる。
     */
    private Map<String, Object> lockedHeldRow(UUID sessionId, long slipId, long customerId, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null || !List.of("ADMIN", "OPERATOR").contains(actor.role()))
            throw new com.scrapmetalrecycling.config.ForbiddenOperationException("この操作はできません");
        Long lockedCustomer = CounterSessionService.lockCustomersBeforeSlip(jdbc, slipId, customerId);
        jdbc.queryForList("SELECT id FROM slips WHERE id=? FOR UPDATE", slipId);
        CounterSessionService.requireLockedSlipCustomer(jdbc, slipId, lockedCustomer);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT s.submitted_json, s.display_json, s.operator_id, s.intake_id, s.test_mode, sl.customer_id AS slip_customer_id, sl.slip_no "
                        + "FROM counter_sessions s JOIN counter_session_slips b ON b.session_id = s.id "
                        + "JOIN slips sl ON sl.id = b.slip_id WHERE s.id = ? AND sl.id = ? FOR UPDATE OF s",
                sessionId, slipId);
        if (rows.isEmpty()) throw new IllegalStateException("この受付の伝票ではありません");
        Map<String, Object> row = rows.getFirst();
        Number owner = (Number) row.get("operator_id");
        if (!"ADMIN".equals(actor.role()) && (owner == null || owner.longValue() != actor.operatorId()))
            throw new com.scrapmetalrecycling.config.ForbiddenOperationException("受付を始めた担当者か管理者だけが操作できます");
        if (Boolean.TRUE.equals(row.get("test_mode"))) throw new IllegalStateException("テストの受付では登録を変えません");
        Number slipCustomer = (Number) row.get("slip_customer_id");
        if (slipCustomer == null || slipCustomer.longValue() != customerId) throw new IllegalStateException("伝票のお客様が替わっています");
        return row;
    }

    /** 楽観錠の比較: 空と null は同じ・氏名は照合の鍵・住所は空白と全半角を無視 */
    static boolean sameSnapshot(Snapshot a, Snapshot b) {
        return sameName(a.name(), b.name()) && sameText(a.address(), b.address())
                && nullToEmpty(a.birthDate()).equals(nullToEmpty(b.birthDate()));
    }

    /** {@code identity_resolution.documentResolution.basis}。読めなければ null */
    static String resolutionBasis(String resolution) {
        if (resolution == null || resolution.isBlank()) return null;
        try {
            JsonNode node = JSON.readTree(resolution).path("documentResolution").path("basis");
            return node.isTextual() ? node.asText() : null;
        } catch (Exception ex) {
            return null;
        }
    }

    /** 自動で本人確認を済ませたときの「確認した者」（{@code customer_id_documents.ocr_reviewed_by}） */
    public static final String AUTO_CONFIRMED_BY = "証明書で自動確認";

    /**
     * 🔴 本人確認を<b>自動で済ませる</b>（大王 2026-09-27 12:5x 問答卡・草稿 L）。
     *
     * <p>正常な便（証件で一意に認めた客が、iPad で確認して署名した）では、操作員に「読み取った内容」を
     * 見比べさせない —— 渡した写しに「確認済み」の印を押し、確認した者を {@link #AUTO_CONFIRMED_BY} と残す。
     * 印が付かなかった便（手選び・別人・一意でない・署名なし）だけ、小札が「要確認」のまま人に見せる。</p>
     *
     * <p>条件は {@link #transcribe} と同じ「証件で一意に確かめた・伝票の顧客そのもの・手選びでない」に、
     * <b>客が署名した</b>を足したもの。法人は除かない（主档は書かず、渡した写しに印を押すだけ）。テストの回は除く。
     * ⚠️ 読み取りが済んでいない写し・人が既に確認した写しには触らない（最初の確認の時刻と人を保つ）。</p>
     *
     * @return 印を押したら true
     */
    @Transactional
    public boolean confirmIdentity(UUID sessionId, long slipId, long documentId, CurrentActor actor) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT s.identity_resolution, s.signed_at IS NOT NULL AS signed, sl.customer_id AS slip_customer_id, "
                        // 🔴 テストの回の受付は済ませない（自動転記と同じ・A の査読 #398）。本物の客に渡った写しを
                        //    テストの便で「確認済み」にすると、その客の要確認が黙って消える
                        + "sl.slip_no FROM counter_sessions s JOIN slips sl ON sl.id = ? WHERE s.id = ? AND NOT s.test_mode",
                slipId, sessionId);
        if (rows.isEmpty()) return false;
        Map<String, Object> row = rows.getFirst();
        if (!Boolean.TRUE.equals(row.get("signed"))) return false;
        String resolution = (String) row.get("identity_resolution");
        if (CounterIdentityBinder.pickedByOperator(resolution)) return false;
        Long verified = CounterIdentityBinder.verifiedCustomerId(resolution);
        Long slipCustomer = row.get("slip_customer_id") instanceof Number n ? n.longValue() : null;
        if (verified == null || !verified.equals(slipCustomer)) return false;

        List<Map<String, Object>> doc = jdbc.queryForList(
                "UPDATE customer_id_documents SET ocr_reviewed_at = ?, ocr_reviewed_by = ? "
                        + "WHERE id = ? AND customer_id = ? AND ocr_status = 'DONE' AND ocr_reviewed_at IS NULL "
                        + "RETURNING side",
                LocalDateTime.now(JstBusinessDate.ZONE), AUTO_CONFIRMED_BY, documentId, verified);
        if (doc.isEmpty()) return false;
        audit.record(verified, documentId, (String) doc.getFirst().get("side"), "REVIEW", actor,
                AUTO_CONFIRMED_BY + "（伝票 " + row.get("slip_no") + "）");
        return true;
    }

    /**
     * 🔴 法人の司機が柜台で証件を読ませ、署名した便では、<b>その司機の写し 1 枚</b>に「確認済み」を押す（Q-20261009-05 G1）。
     *
     * <p>{@link #confirmIdentity} は PC が客（会社）を選んだ便を除くので、法人の司機の写しは誰の手でも確認済みに
     * ならず、次の来店で司機の直接署名（旧写しの再利用）が {@code MATERIAL_NOT_REVIEWED} で必ず止まっていた。</p>
     *
     * <p>押すのは次が全部そろったときだけ: 受付が署名済み・テストの回でない・伝票の顧客＝受付の顧客・
     * 写しが PC で選んだ司機のもの（その会社の担当者）・写しの氏名と司機档案の氏名が同じ人（{@code identityKey}）・
     * 生年月日は<b>両方に在れば</b>一致。片方が空でも押す（直接署名の門 {@code DRIVER_BIRTH_UNVERIFIED} が別に見る）。
     * 読み取りが済んでいない写し・人が既に確認した写しには触らない。主档は書かない。司機档案は<b>生年月日が空のときだけ</b>
     * 証件の生年月日で埋める（{@link #fillEmptyDriverBirth}・G2）。</p>
     *
     * @return 印を押したら true
     */
    @Transactional
    public boolean confirmDriverIdentity(UUID sessionId, long slipId, long documentId, CurrentActor actor) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT s.display_json, s.customer_id AS session_customer_id, sl.customer_id AS slip_customer_id, sl.slip_no "
                        + "FROM counter_sessions s JOIN slips sl ON sl.id = ? "
                        + "WHERE s.id = ? AND NOT s.test_mode AND s.signed_at IS NOT NULL",
                slipId, sessionId);
        if (rows.isEmpty()) return false;
        Map<String, Object> row = rows.getFirst();
        Long slipCustomer = row.get("slip_customer_id") instanceof Number n ? n.longValue() : null;
        Long sessionCustomer = row.get("session_customer_id") instanceof Number n ? n.longValue() : null;
        if (slipCustomer == null || !slipCustomer.equals(sessionCustomer)) return false;
        long chosen;
        try {
            chosen = JSON.readTree((String) row.get("display_json")).path("contact").path("id").asLong(0);
        } catch (Exception e) {
            return false;
        }
        if (chosen <= 0) return false;
        List<Map<String, Object>> pair = jdbc.queryForList(
                "SELECT d.id_name, d.id_birth_date, c.name AS contact_name, c.birth_date AS contact_birth "
                        + "FROM customer_id_documents d JOIN customer_contacts c ON c.id = d.contact_id AND c.customer_id = d.customer_id "
                        + "WHERE d.id = ? AND d.customer_id = ? AND d.contact_id = ?",
                documentId, slipCustomer, chosen);
        if (pair.size() != 1) return false;
        Map<String, Object> p = pair.getFirst();
        String documentName = (String) p.get("id_name");
        String contactName = (String) p.get("contact_name");
        if (documentName == null || documentName.isBlank() || contactName == null || contactName.isBlank()) return false;
        // 旧字体・異体字は同じ人（司機の直接署名の門と同じ口径）
        if (!CounterDocumentMatch.nameKey(documentName).equals(CounterDocumentMatch.nameKey(contactName))) return false;
        Object documentBirth = p.get("id_birth_date"), contactBirth = p.get("contact_birth");
        if (documentBirth != null && contactBirth != null && !documentBirth.toString().equals(contactBirth.toString())) return false;
        if (contactBirth == null) fillEmptyDriverBirth(slipCustomer, chosen, documentBirth, row.get("slip_no"), documentId, actor);

        List<Map<String, Object>> doc = jdbc.queryForList(
                "UPDATE customer_id_documents SET ocr_reviewed_at = ?, ocr_reviewed_by = ? "
                        + "WHERE id = ? AND ocr_status = 'DONE' AND ocr_reviewed_at IS NULL RETURNING side",
                LocalDateTime.now(JstBusinessDate.ZONE), AUTO_CONFIRMED_BY, documentId);
        if (doc.isEmpty()) return false;
        audit.record(slipCustomer, documentId, (String) doc.getFirst().get("side"), "REVIEW", actor,
                AUTO_CONFIRMED_BY + "・司機（伝票 " + row.get("slip_no") + "）");
        return true;
    }

    /**
     * 🔴 司機档案の生年月日が<b>空のときだけ</b>、この司機と確かめた証件の生年月日で埋める（大王 2026-10-09 問答卡・G2）。
     *
     * <p>10-04「PC が選んだ客の主档は自動で書き換えない」の<b>この 1 項目だけの例外</b>。既に生年月日がある档案は
     * 触らない（{@code birth_date IS NULL} を条件に 1 文で書くので、並行の手入力にも勝たない）。証件と档案で日が違う便は
     * 呼び出し側が先に止めている。留痕は連絡先の監査（誰が・いつ・空→どの日・どの伝票と写しから）。</p>
     */
    private void fillEmptyDriverBirth(long customerId, long contactId, Object documentBirth, Object slipNo,
                                      long documentId, CurrentActor actor) {
        if (documentBirth == null) return;
        LocalDate birth = LocalDate.parse(documentBirth.toString());
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        int filled = jdbc.update("UPDATE customer_contacts SET birth_date = ?, updated_at = ? "
                + "WHERE id = ? AND customer_id = ? AND birth_date IS NULL", birth, now, contactId, customerId);
        if (filled != 1) return;
        var before = JSON.createObjectNode().putNull("birthDate");
        var after = JSON.createObjectNode().put("birthDate", birth.toString())
                .put("source", "証明書から自動補完（伝票 " + slipNo + "・写し " + documentId + "）");
        jdbc.update("INSERT INTO customer_contact_audit (customer_id, contact_id, action, actor_operator_id, actor_login_code, "
                        + "actor_name, actor_role, before_json, after_json, created_at) "
                        + "VALUES (?, ?, 'UPDATE', ?, ?, ?, ?, CAST(? AS jsonb), CAST(? AS jsonb), ?)",
                customerId, contactId, actor != null ? actor.operatorId() : null, actor != null ? actor.loginCode() : null,
                actor != null ? actor.name() : null, actor != null ? actor.role() : null,
                before.toString(), after.toString(), now);
    }

    /**
     * 🔴 客が iPad で答えた<b>電話・職業</b>を、伝票の顧客の主档へ入れる（大王 2026-09-27 Q-20260927-12・BOARD #95）。
     *
     * <p>本番: 新客（車号 7371）の初回で主档に電話・職業が入らず、同日 2 回目の iPad に回填されなかった
     * （主档が埋まったのは 2 回目の伝票の後）。書き戻しは前端の「受け取る」と顧客の作成の<b>順序頼み</b>で、
     * どちらかが噛み合わないと例外もなく抜けていた。だから伝票と受付が結び付く attach-slip（必ず通る 1 点）で
     * 後端が書く。前端の書き戻しは残す（同じ値なら後端が何もしない）。</p>
     *
     * <p>規則は主档の申告書き戻し（{@link CustomerService#fillDeclaredFields}）と同じ: 電話は空欄だけ埋める・
     * 職業は客が答えた値へ・法人の主档へ職業は書かない・証件で別人と確かめた受付は断る（ここでは投げずに何もしない）。
     * 個人の申告だけ（法人の申告は会社の所在地・担当者の話で、前端の法人便が持つ）。テストの回は書かない。</p>
     *
     * @return 主档へ入れた項目（phone / occupation）
     */
    @Transactional
    public List<String> fillDeclaredContact(UUID sessionId, long slipId, CurrentActor actor) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT s.submitted_json, s.display_json, sl.customer_id AS slip_customer_id FROM counter_sessions s "
                        + "JOIN slips sl ON sl.id = ? WHERE s.id = ? AND NOT s.test_mode",
                slipId, sessionId);
        if (rows.isEmpty()) return List.of();
        Long slipCustomer = rows.getFirst().get("slip_customer_id") instanceof Number n ? n.longValue() : null;
        if (slipCustomer == null) return List.of();
        JsonNode declared;
        try {
            declared = JSON.readTree((String) rows.getFirst().get("submitted_json")).path("declared");
        } catch (Exception e) {
            return List.of();
        }
        if (!declared.isObject() || "CORPORATE".equals(declared.path("party").asText(null))) return List.of();
        String phone = CounterContactCorrectionService.effective((String) rows.getFirst().get("display_json"), "phone", text(declared.path("phone")));
        // 職業は両側入力の正本（PC で操作員が入れた・直した値・#388）を優先 —— 台帳（SlipLegalLedgerService）と同じ読み方
        String synced = SlipLegalLedgerService.syncedOccupation((String) rows.getFirst().get("display_json"));
        String occupation = synced != null ? synced : text(declared.path("occupation"));
        if (phone == null && occupation == null) return List.of();
        /* 証件で別人と確かめた受付は書かない。⚠️ 先にここで見る —— fillDeclaredFields の中で投げさせると、
           CustomerService の @Transactional が外側の取引を rollback-only にし、握っても提交で
           UnexpectedRollbackException になる（A の査読 #404。Spring の代理を通らない実 DB 試験では出ない） */
        // 前端の申告補完も顧客 → 受付。先に受付を押さえてから fillDeclaredFields の顧客錠を待たない。
        CounterSessionService.lockCustomerRows(jdbc, slipCustomer);
        // 顧客錠を待つ間に伝票の相手が替わっていたら、旧い読取りで連絡先を書き戻さない。
        jdbc.queryForList("SELECT id FROM slips WHERE id=? FOR UPDATE", slipId);
        CounterSessionService.requireLockedSlipCustomer(jdbc, slipId, slipCustomer);
        if (CounterSeparateVisitorService.separate(jdbc,sessionId)) return List.of();
        if (CounterSessionService.verifiedOtherPerson(jdbc, sessionId, slipCustomer) != null) return List.of();

        CustomerDeclaredFillRequest request = new CustomerDeclaredFillRequest();
        request.setPhone(phone);
        request.setOccupation(occupation);
        request.setCounterSessionId(sessionId);
        try {
            return customers.fillDeclaredFields(slipCustomer, request, actor != null ? actor.name() : null).getFilled();
        } catch (CounterSessionService.CounterIdentityMismatchException e) {
            // 証件で別人と確かめた受付。書かない（G6 が保存の側で止める・画面は前端が言う）
            return List.of();
        }
    }

    /**
     * 住所から郵便番号を引く（V112 の日本郵便データ）。<b>町名まで一致した行</b>のうち最も長く一致した町の郵便番号が
     * 1 つに決まればそれ、決まらなければ（当たらない・複数）null。市区町村だけの行（町名が空）は使わない ——
     * 大王の裁定は「一意に当たれば埋める、当たらなければ空」で、町を問わない番号は推測になる。
     */
    String postalCodeFor(String address) {
        String key = address == null ? "" : address.replaceAll("[\\s\\u3000]", "");
        if (key.isEmpty()) return null;
        List<PostalRow> rows = jdbc.query(
                "SELECT postal_code, prefecture || city || town AS place FROM postal_addresses "
                        + "WHERE town <> '' AND left(?, length(prefecture || city || town)) = prefecture || city || town",
                (rs, n) -> new PostalRow(rs.getString("postal_code"), rs.getString("place")), key);
        return pickPostalCode(rows);
    }

    record PostalRow(String postalCode, String place) {}

    /** 最も長く一致した町の郵便番号が 1 つに決まるときだけ返す */
    static String pickPostalCode(List<PostalRow> rows) {
        int longest = rows.stream().mapToInt(r -> r.place().length()).max().orElse(-1);
        List<String> codes = rows.stream().filter(r -> r.place().length() == longest)
                .map(PostalRow::postalCode).distinct().toList();
        return codes.size() == 1 ? codes.getFirst() : null;
    }

    /** 客が iPad で確かめた氏名・住所（個人だけ）。読めなければ null（推測で埋めない） */
    record Declared(boolean corporate, String name, String address) {}

    /** 訂正層（{@link CounterContactCorrectionService}）を重ねた氏名・住所 */
    static Declared withCorrection(Declared d, String displayJson) {
        if (d == null) return null;
        return new Declared(d.corporate(),
                CounterContactCorrectionService.effective(displayJson, "name", d.name()),
                CounterContactCorrectionService.effective(displayJson, "address", d.address()));
    }

    static Declared readDeclared(String submittedJson) {
        if (submittedJson == null || submittedJson.isBlank()) return null;
        try {
            JsonNode d = JSON.readTree(submittedJson).path("declared");
            if (!d.isObject()) return null;
            boolean corporate = "CORPORATE".equals(d.path("party").asText(null));
            return new Declared(corporate, text(d.path("name")), text(d.path("address")));
        } catch (Exception e) {
            return null;
        }
    }

    private static String text(JsonNode n) {
        if (n == null || !n.isTextual()) return null;
        String t = n.asText().trim();
        return t.isEmpty() ? null : t;
    }

    /** 氏名は主档の照合と同じ鍵で比べる（空白・全半角の違いで「変わった」と言わない） */
    static boolean sameName(String a, String b) {
        return JapaneseNameNormalizer.identityKey(nullToEmpty(a)).equals(JapaneseNameNormalizer.identityKey(nullToEmpty(b)));
    }

    static boolean sameText(String a, String b) {
        return fold(a).equals(fold(b));
    }

    private static String fold(String s) {
        return Normalizer.normalize(nullToEmpty(s), Normalizer.Form.NFKC).replaceAll("[\\s\\u3000]", "");
    }

    private static String nullToEmpty(String s) {
        return s == null ? "" : s;
    }

    private static String auditDetail(Object slipNo, List<Change> changes, boolean legacy) {
        StringBuilder sb = new StringBuilder(legacy ? "以前のお客様を証明書で補完（伝票 " : "証明書から自動転記（伝票 ")
                .append(slipNo).append("）: ");
        List<String> parts = new ArrayList<>();
        for (Change c : changes) {
            String label = switch (c.field()) {
                case "name" -> "氏名";
                case "address" -> "住所";
                default -> "生年月日";
            };
            parts.add(label + " " + c.before() + "→" + c.after());
        }
        sb.append(String.join(" / ", parts));
        return sb.length() > AUDIT_DETAIL_MAX ? sb.substring(0, AUDIT_DETAIL_MAX) : sb.toString();
    }
}
