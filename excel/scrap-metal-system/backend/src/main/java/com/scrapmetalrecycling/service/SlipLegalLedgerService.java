package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.util.CopperGate;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.IdDocumentOcrJson;
import com.scrapmetalrecycling.util.LedgerAddressRule;
import com.scrapmetalrecycling.util.IdDocumentExpiry;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.Period;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * 伝票 1 枚から法定台帳の 1 行を組み立てて {@code slip_legal_ledger} へ置く（便4）。
 *
 * <h2>🔴 証件セットはここから外へ出ない</h2>
 * 台帳は<b>印刷して社外（警察・税務署）へ出すための器</b>なので、
 * 証件に書かれた氏名は 1 文字も載せない（裁定 C-0 / G4b）。
 * 🔴 <b>住所だけは 2026-09-27 10:4x に開いた</b>（大王「台帐…没有客户地址」）—— 証件で本人確認した便は
 * その住所を載せる。口径は {@link LedgerAddressRule} の 1 か所。
 * 証件セットが貢献するのは <b>書類種別・有効期限・（生年月日から計算した）年齢</b>の 3 つだけ。
 * 年齢を載せるのは古物営業法が要求し、裁定 22 が「客には見せず当社が証件から確認する」と
 * 決めたため。
 *
 * <p>🔴 <b>例外（V116・大王 2026-09-26 11:3x 本人確認書の確定）</b>: 金属盗対策法の本人確認記録は
 * 写し・生年月日・書類の記号番号を要るので、<b>受付で読んだ写しの参照と生年月日・番号</b>を
 * {@code id_front_intake_id} / {@code frozen_birth_date} / {@code frozen_id_doc_no} に凍結する。
 * 読むのは本人確認書だけ —— 台帳の既存の印刷・CSV には出さない
 * （{@code LedgerIdFreezeColumnScopeTest}）。氏名・住所は引き続き置かない。</p>
 *
 * <h2>台帳の行そのものが「伝票時点の控え」</h2>
 * {@code slips} に住所・職業の列は無い。だから<b>行を書くその瞬間の</b>申告セットを
 * この表へ写し取る。客が後で引っ越しても、過去の月を刷り直した台帳は当時の住所のまま
 * （裁定 1-1）。逆に言うと<b>ここへ書いた後に主档を直しても台帳は動かない</b> —— それが正しい。
 *
 * <h2>まだ埋まらない欄が在る（隠さない）</h2>
 * 職業は<b>顧客主档に列が無い</b>（2026-09-16 実測。存在するのは V99 のこの表だけ）。
 * 年齢も証件セットの生年月日が全件 NULL なので今は出ない。
 * <b>空欄のまま入れて、印刷側で「未取得」と言わせる</b>。埋まったように見せない
 * （{@code degrade-silently-is-a-lie-on-screen}）。
 */
@Service
@Slf4j
public class SlipLegalLedgerService {

    /**
     * 販売伝票の行ではない（大王 2026-11-06 問答卡: 銅・1 万円以上とも欠けに数えない・行は台帳に残す）。
     * 伝票が物理削除された行は種別が分からないので、従来どおり数える。内側の別名は sx（外側の s と衝突しない）。
     */
    static final String NOT_SALE =
            "NOT EXISTS (SELECT 1 FROM slips sx WHERE sx.id = slip_legal_ledger.slip_id AND sx.slip_type = 'SALE')";

    /**
     * 「本人確認が欠けている」の述語。<b>ここが唯一の口径</b> ——
     * 画面の赤い数字も、Excel の欠け一覧も、同じこの 1 本を通す。
     * 別々に書くと、画面が 439 件と言いながら一覧に 441 行出る類の食い違いになる。
     *
     * <p>⚠️ {@code id_doc_expiry_state = 'NONE'} は「写しがそもそも無い」を表す。
     * {@code EXPIRED}（切れている）と {@code UNKNOWN}（読めない）は<b>欠けとは別に数える</b> ——
     * 写しは在るので、法が要求する「提示を受けた」までは済んでいる（裁定 21）。</p>
     */
    public static final String COPPER_MISSING_ID =
            "copper_line AND id_doc_expiry_state = 'NONE' AND " + NOT_SALE;

    /**
     * 銅を含む行で、<b>この取引の提示記録が無い</b>（取引履歴の「銅・未提示」）。
     * {@link #COPPER_MISSING_ID}（主档に写しが無い）とは別の問い —— こちらは取引ごとの提示の有無。
     * 判定が空の行（Excel 由来など）も含む。部分索引 {@code idx_sll_theft_unmet} と同じ述語。
     */
    public static final String COPPER_NOT_PRESENTED =
            "copper_line AND theft_law_check IS DISTINCT FROM 'PRESENTED'";

    /**
     * 🔴 拆単（V138）・続き伝票: 台帳の 1 万円判断に使う金額。拆単の束に入った台帳行は<b>束の未作廃合計</b>、
     * 続き伝票の束（{@code continuation_of_slip_id}・未作廃が 2 枚以上）も<b>束の未作廃合計</b>（大王 09-27「続きは束の合計」・
     * 10-07「同じ客の拆単は一回の取引」。以前は拆単の鍵だけを見て続きを 1 枚ずつ判断していた＝2026-10-26 発見）、
     * それ以外は本張の金額（＝従来どおり）。束合計は保存せず slips から読むので、作廃・金額訂正・成員の加入に自動で追随する。
     * 台帳の「金額」列は本張の真実の金額のまま（法定記録）。この判断額を別の場所で組み立てない（全仓守卫が見張る）。
     * 呼び出し側の SELECT / WHERE では台帳の表名 {@code slip_legal_ledger} を別名にしないこと（相関サブクエリが参照する）。
     * 内側の slips は別名 s2・s3・s3h（外側が slips を s と呼んでいても衝突しない）。
     */
    public static final String JUDGMENT_AMOUNT_SQL =
            "COALESCE((SELECT SUM(s2.total_amount) FROM slips s2 WHERE s2.split_group_key = slip_legal_ledger.split_group_key "
                    + "AND COALESCE(s2.status,'SAVED') <> 'VOID'), "
                    + "(SELECT SUM(s3.total_amount) FROM slips s3h JOIN slips s3 "
                    + "ON s3.id = COALESCE(s3h.continuation_of_slip_id, s3h.id) "
                    + "OR s3.continuation_of_slip_id = COALESCE(s3h.continuation_of_slip_id, s3h.id) "
                    + "WHERE s3h.id = slip_legal_ledger.slip_id AND COALESCE(s3.status,'SAVED') <> 'VOID' HAVING COUNT(*) > 1), "
                    + "slip_legal_ledger.total_amount)";

    /** 1 万円以上（古物営業法）の母数。金額の境目は法の側の数字で、変えない。拆単・続き伝票の束は束合計で判断する（JUDGMENT_AMOUNT_SQL） */
    static final String HIGH_VALUE =
            "(" + JUDGMENT_AMOUNT_SQL + ") >= 10000 AND " + NOT_SALE;

    /** 1 万円以上で写しが無い */
    public static final String HIGH_VALUE_MISSING_ID =
            HIGH_VALUE + " AND id_doc_expiry_state = 'NONE'";



    private final JdbcTemplate jdbc;

    public SlipLegalLedgerService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** 回填で 1 枚ごとに取引を分けるため。DI の外（単体テスト）では null */
    private org.springframework.transaction.PlatformTransactionManager transactionManager;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setTransactionManager(org.springframework.transaction.PlatformTransactionManager transactionManager) {
        this.transactionManager = transactionManager;
    }

    /** 伝票がどこから来たか。台帳に印字する（Excel 経由は「未確認」と出す・裁定 18） */
    public enum Origin { WEB, EXCEL, VBA }

    private static final ObjectMapper JSON = new ObjectMapper();

    /**
     * カウンターで客が自分で申告した分（便6 段6）。<b>受付が在った便にしか存在しない</b>。
     *
     * @param occupation 職業。V118（2026-09-26）から個人の客は毎回答える（裁定 27 を大王が覆した）。取引時点の値として凍結する
     * @param age        年齢。証件を読めた便では使わない —— そちらは生年月日から計算する（裁定 22）
     * @param address    住所。証件を読めた便では初期値が証件の読みで、客が確かめた値
     *                   （台帳へどう使うかは {@link LedgerAddressRule}・2026-09-27 10:4x）
     * @param phone      電話。上と同じ扱い
     * @param idPresented この接客で<b>証件の中身を読めた</b>か
     * @param signed     面前で署名を書かせたか（第④種を名乗る資格はこれが要る）
     */
    private record CounterDeclaration(String occupation, Integer age, String address, String phone,
                                      boolean idPresented, boolean signed, Long intakeId, String visitorName,JsonNode visitorSnapshot,
                                      /** 司機直接署名（Q-21）: サーバの印がある受付。申告なし・旧写し再利用・署名のみ */
                                      boolean directSign,
                                      /** 目視照合（大王 2026-10-10 v3）: 旧写しを操作員が顔で照合して採用した受付の一言。それ以外は null */
                                      String visualMatchNote,
                                      /** 法人の会社電話の申告（{@code declared.company.phone}）。空への訂正は null で companyPhoneDeclared=true */
                                      String companyPhone,
                                      /** 申告に会社電話の鍵が在ったか（裁定 2026-10-02「空への訂正も保持」—— 在れば主档へ戻らない） */
                                      boolean companyPhoneDeclared) {}

    /**
     * 本人確認記録のために凍結する、<b>この取引で読んだ証件</b>（V116・大王 2026-09-26 11:3x）。
     *
     * <p>🔴 この 3 つを読むのは本人確認書だけ。既存の台帳の印刷・CSV へは出さない
     * （{@code LedgerIdFreezeColumnScopeTest} が読む場所を固定している）。
     * 証件の氏名・住所はここにも置かない。</p>
     */
    private record FrozenId(Long frontIntakeId, LocalDate birthDate, String docNo) {
        static final FrozenId NONE = new FrozenId(null, null, null);
    }

    /** 番号法 20 条: 個人番号は集めない・持たない。OCR の段で既に落としているが、ここでも落とす */
    private static final String MY_NUMBER_DOC_TYPE = "マイナンバーカード";

    private FrozenId readFrozenId(Long intakeId) {
        if (intakeId == null) return FrozenId.NONE;
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id, side, doc_type, doc_no, id_birth_date, ocr_json "
                        + "  FROM customer_id_document_intake WHERE id = ?", intakeId);
        // 受付の預かり番号が指す行が無い（消された・壊れた）なら凍結しない。外部キーに当てて落とさない
        if (rows.isEmpty() || !"FRONT".equals(str(rows.get(0).get("side")))) return FrozenId.NONE;
        Map<String, Object> r = rows.get(0);
        LocalDate birth = toLocalDate(r.get("id_birth_date"));
        if (birth == null) {
            // 預かりの列は顧客へ渡すときにしか埋まらない（CounterIdentityBinder の注記）。読みは ocr_json に在る
            birth = ocrBirthDate(str(r.get("ocr_json")));
        }
        String docNo = MY_NUMBER_DOC_TYPE.equals(str(r.get("doc_type"))) ? null
                : trim(blankToNull(str(r.get("doc_no"))), 40);
        return new FrozenId(num(r.get("id")), birth, docNo);
    }

    private static boolean corporate(Map<String, Object> h) {
        return CustomerCategoryResolver.isCorporate(str(h.get("customer_kind")),
                first(str(h.get("master_name")), str(h.get("customer_name"))), str(h.get("invoice_registration")));
    }

    /** 台帳の住所。書き込み（{@link #writeRow}）と空欄の補完（{@link #backfillBlankAddresses}）が同じこの 1 本を通る */
    private String ledgerAddress(Map<String, Object> h, boolean corporate, CounterDeclaration decl, String storedIdAddress) {
        if(decl!=null && decl.visitorSnapshot()!=null) {
            String confirmed=decl.visitorSnapshot().path("person").path("address").asText();
            if(!LedgerAddressRule.undetermined(confirmed)) return confirmed;
        }
        return LedgerAddressRule.resolve(corporate, decl != null,
                decl != null && decl.idPresented(),
                decl == null ? null : decl.address(),
                decl == null ? null : intakeIdAddress(decl.intakeId()),
                str(h.get("declared_address")), storedIdAddress);
    }

    /** 補完の結果。住所そのものは返さない（件数と伝票番号だけ。台帳の中身を API へ流さない） */
    public record AddressBackfill(int blankRows, int fillable, List<Integer> slipNos, boolean applied) {}

    public static final String ADDRESS_BACKFILL_ACTOR = "住所の一括補完（2026-09-27）";

    /**
     * 🔴 住所が空の台帳行を、{@link LedgerAddressRule} で<b>空欄だけ</b>埋める（大王 2026-09-27 10:4x）。
     *
     * <p>行ごと {@link #upsertFor} し直さないのは、台帳の行が<b>取引時点の凍結</b>だから ——
     * 刷り直すと、その後に直した主档の氏名・電話まで過去の行へ流れ込む。触るのは住所の 1 欄だけ。</p>
     *
     * <p>V119 のトリガーは「空が埋まっただけ」を追記しない（記録の完成と見なす）。一括で後から埋めた事実は
     * 残すべきなので、この補完に限って追記の 1 行を<b>自分で</b>書く（誰が＝{@link #ADDRESS_BACKFILL_ACTOR}）。</p>
     *
     * @param apply false なら数えるだけ（書かない）
     */
    @Transactional
    public AddressBackfill backfillBlankAddresses(boolean apply) {
        List<Map<String, Object>> blanks = jdbc.queryForList(
                "SELECT id, slip_id, slip_no FROM slip_legal_ledger "
                        + " WHERE coalesce(btrim(counterparty_address), '') = '' AND slip_id IS NOT NULL"
                        + "   AND " + com.scrapmetalrecycling.util.SlipTestScope.LEDGER_NOT_TEST
                        + " ORDER BY transacted_on, slip_no");
        List<Integer> filled = new ArrayList<>();
        for (Map<String, Object> b : blanks) {
            long slipId = num(b.get("slip_id"));
            List<Map<String, Object>> head = jdbc.queryForList(
                    "SELECT s.customer_id, s.customer_name, c.address AS declared_address, c.customer_kind,"
                            + "       c.name AS master_name, c.invoice_registration"
                            + "  FROM slips s LEFT JOIN customers c ON c.id = s.customer_id WHERE s.id = ?", slipId);
            if (head.isEmpty()) continue;
            Map<String, Object> h = head.get(0);
            Long customerId = num(h.get("customer_id"));
            Map<String, Object> doc = customerId == null ? null : counterpartyDocument(slipId, customerId);
            String storedIdAddress = doc != null && "FRONT".equals(str(doc.get("side"))) ? str(doc.get("id_address")) : null;
            String address = trim(ledgerAddress(h, corporate(h), readCounterDeclaration(slipId, corporate(h)), storedIdAddress), 200);
            if (!notBlank(address)) continue;
            filled.add(((Number) b.get("slip_no")).intValue());
            if (!apply) continue;
            int n = jdbc.update("UPDATE slip_legal_ledger SET counterparty_address = ? "
                    + " WHERE id = ? AND coalesce(btrim(counterparty_address), '') = ''", address, b.get("id"));
            if (n == 1) {
                jdbc.update("INSERT INTO slip_legal_ledger_changes (ledger_id, slip_no, changed_at, changed_by, changes)"
                                + " VALUES (?, ?, ?, ?, jsonb_build_array(jsonb_build_object("
                                + "   'field', 'counterparty_address', 'before', NULL, 'after', ?::text)))",
                        b.get("id"), b.get("slip_no"), LocalDateTime.now(JstBusinessDate.ZONE),
                        ADDRESS_BACKFILL_ACTOR, address);
            }
        }
        log.info("法定台帳の住所補完: 空欄 {} 行・埋められる {} 行・書いた={}", blanks.size(), filled.size(), apply);
        return new AddressBackfill(blanks.size(), filled.size(), filled, apply);
    }

    /**
     * 🔴 <b>この伝票の相手方</b>の写し（表を優先した 1 行）。決められなければ null（BOARD #32・0 の決定 2026-09-27 15:1x）。
     *
     * <p>V109 から法人は担当者（運転手）ごとに写しを持つ。以前は顧客の写しを「どれか 1 枚」（{@code ORDER BY id LIMIT 1}）
     * 取っていたので、法人の伝票に<b>別の運転手の</b>書類種別・期限・年齢・住所が載り得た。</p>
     * <ul>
     *   <li>受付に担当者が載っていれば（{@code display_json.contact.id}）その人の写しだけ。その人の写しが無ければ null</li>
     *   <li>受付が無い・担当者が載っていない法人は null。個人は写しの持ち主が 1 人ならその写し、
     *       <b>2 人以上なら null</b> —— 誰の伝票か判らないのに他の運転手の値で法定の欄を埋めない</li>
     * </ul>
     */
    private Map<String, Object> counterpartyDocument(long slipId, long customerId) {
        List<Map<String, Object>> docs = jdbc.queryForList(
                "SELECT contact_id, side, doc_type, expires_on, id_birth_date, id_address "
                        + "  FROM customer_id_documents WHERE customer_id = ? "
                        + " ORDER BY CASE WHEN side = 'FRONT' THEN 0 ELSE 1 END, id", customerId);
        if (docs.isEmpty()) return null;
        Long contact = sessionContactId(slipId);
        if (contact != null) {
            return docs.stream().filter(d -> contact.equals(num(d.get("contact_id")))).findFirst().orElse(null);
        }
        List<Map<String, Object>> customers = jdbc.queryForList("SELECT customer_kind,name AS master_name,invoice_registration FROM customers WHERE id=?", customerId);
        if (!customers.isEmpty() && corporate(customers.getFirst())) return null;
        long owners = docs.stream().map(d -> String.valueOf(d.get("contact_id"))).distinct().count();
        return owners == 1 ? docs.getFirst() : null;
    }

    /** 伝票の受付に載っている法人の担当者（{@code display_json.contact.id}）。無ければ null */
    private Long sessionContactId(long slipId) {
        java.util.Optional<java.util.UUID> session = CounterSessionService.sessionForSlip(jdbc, slipId);
        if (session.isEmpty()) return null;
        List<String> display = jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id = ?",
                String.class, session.get());
        if (display.isEmpty() || display.getFirst() == null) return null;
        try {
            JsonNode id = JSON.readTree(display.getFirst()).path("contact").path("id");
            return id.canConvertToLong() ? id.asLong() : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** この便で預かった証件（表）の住所。預かりの列は顧客へ渡すまで空なので、無ければ読みから取る */
    private String intakeIdAddress(Long intakeId) {
        if (intakeId == null) return null;
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT side, id_address, ocr_json FROM customer_id_document_intake WHERE id = ?", intakeId);
        if (rows.isEmpty() || !"FRONT".equals(str(rows.get(0).get("side")))) return null;
        String stored = blankToNull(str(rows.get(0).get("id_address")));
        return stored != null ? stored : blankToNull(IdDocumentOcrJson.read(rows.get(0).get("ocr_json")).address());
    }

    private static String first(String a, String b) {
        return a != null && !a.isBlank() ? a : b;
    }

    private static LocalDate ocrBirthDate(String ocrJson) {
        if (ocrJson == null) return null;
        try {
            String v = JSON.readTree(ocrJson).path("birthDate").asText(null);
            return v == null || !v.matches("\\d{4}-\\d{2}-\\d{2}") ? null : LocalDate.parse(v);
        } catch (Exception e) {
            return null;   // 壊れた読み・在り得ない日付。推測しない
        }
    }

    /**
     * この伝票に結び付いた受付から、客の申告を読む。
     *
     * <p>🔴 <b>伝票を保存した瞬間には読めない</b>（2026-09-18 にコードで確認）。
     * 時系列は ① {@code SlipService.create} が伝票を作る → ② 前端が
     * {@code POST /counter/sessions/{id}/attach-slip} を撃つ → ③ そこで初めて
     * {@code counter_sessions.slip_id} が入る、の順で、保存点ではこの検索は<b>必ず</b>空を返す。
     * だから {@code CounterController.attachSlip} が③の後にもう一度 {@code upsertFor} を呼ぶ。
     * ここを {@code SlipService} の保存点だけに任せると、例外もテスト失敗も出ないまま
     * 職業と確認方法が永久に NULL になる（{@code last-hop-never-connected}）。</p>
     */
    /** 両側入力の正本の職業（書き手の記録が在るときだけ）。無ければ null */
    public static String syncedOccupation(String displayJson) {
        if (displayJson == null || displayJson.isBlank()) return null;
        try {
            JsonNode d = JSON.readTree(displayJson);
            if (!d.path("plateSync").path("who").has("occupation")) return null;
            String v = d.path("occupation").asText("");
            return v.isBlank() ? null : v;
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 目視照合（大王 2026-10-10 v3）で旧写しを採用した受付か。サーバだけが書く印（個人 storedFrontAdoption・司機 driverDirectSign）の
     * visualMatch を読み、台帳の「確認の理由（文）」へ一言で残す。🔴「本日提示」とは書かない（実際には写しの顔を見ただけ）。
     */
    static String visualMatchNote(Object displayJson) {
        try {
            JsonNode display = JSON.readTree(String.valueOf(displayJson == null ? "{}" : displayJson));
            for (String key : List.of(CounterStoredFrontDocumentService.PROOF, CounterSessionService.DRIVER_DIRECT_SIGN)) {
                JsonNode mark = display.path(key);
                if (!mark.path("visualMatch").asBoolean()
                        || !CounterStoredFrontDocumentService.VISUAL_BASIS.equals(mark.path("historicalBasis").asText())) continue;
                String unmet = switch (mark.path("unmetReason").asText("")) {
                    case "DRIVER_BIRTH_UNVERIFIED" -> "生年月日の照合不可";
                    case "MATERIAL_NOT_REVIEWED", "REVIEW_VERSION_UNKNOWN", "REVIEW_STALE_FOR_CURRENT_MATERIAL" -> "読取内容の確認なし";
                    default -> "条件未充足";
                };
                // 照合した旧写しの番号（A 審 P3②・裁定原文「操作员目视对照既有证件 #id」）。台帳・本人確認記録だけで辿れるように
                String source = mark.path("sourceDocumentId").canConvertToLong() && mark.path("sourceDocumentId").asLong() > 0
                        ? " #" + mark.path("sourceDocumentId").asLong() + " " : "";
                return "目視照合：旧写し" + source + "の顔を操作員が照合（本日提示なし・" + unmet + "）";
            }
        } catch (Exception ignored) { /* 読めない受付は印なしとして扱う（推測で書かない） */ }
        return null;
    }

    private CounterDeclaration readCounterDeclaration(long slipId, boolean corporate) {
        // 🔴 受付は {@code CounterSessionService.sessionForSlip}（V124）で引く。{@code counter_sessions.slip_id} は
        //    受付の 1 枚目しか持たないので、続き伝票の 2 枚目以降は<b>例外もなく</b>申告の無い台帳になる
        java.util.Optional<java.util.UUID> session = CounterSessionService.sessionForSlip(jdbc, slipId);
        if (session.isEmpty()) return null;
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id,submitted_json, signed_at,consent_agreed_at, intake_id, display_json,identity_resolution,status,collected_at FROM counter_sessions "
                        + " WHERE id = ?", session.get());
        if (rows.isEmpty()) return null;
        if(!"COMPLETED".equals(rows.getFirst().get("status"))
                && (!CounterSeparateVisitorService.separate(rows.getFirst()) || rows.getFirst().get("collected_at")==null)) return null;
        JsonNode signedVisitor=CounterSeparateVisitorService.separate(rows.getFirst())
                ? CounterSeparateVisitorService.signedVisitor(jdbc,rows.getFirst()) : null;
        if(signedVisitor!=null) corporate=false;
        boolean signed = rows.get(0).get("signed_at") != null;
        boolean directSign = CounterDriverDirect.stamp(rows.get(0).get("display_json")) != null;
        String visualMatchNote = visualMatchNote(rows.get(0).get("display_json"));
        /*
         * 🔴 <b>「証件の提示を受けたか」を iPad の申告だけで決めない</b>（2026-09-19・本番で実測）。
         *
         * <p>読み取りの結果は iPad の画面の状態として持たれていて、<b>再読込・中断からの復帰で消える</b>。
         * 消えた状態で客が進むと、送られて来る申告には {@code idDocument} が入らない ——
         * かつてはそれだけを見ていたので、<b>実際には証件を出した客</b>の便に
         * 「未提示・申告および署名」と刷られた（しかも第④種が要求する職業・年齢は空）。
         * 紙に残るのは<b>起きていないこと</b>であり、虚偽記載そのもの。</p>
         *
         * <p>だから判定材料を<b>消えない事実</b>へ移す —— この受付に預かり（`intake_id`）が
         * 結び付いているかどうか。客が台に置き、画像が保存された、という取り消せない痕跡。
         * ⚠️ OCR が読めたかは関係ない（裁定: 読めない ≠ 本人確認の失敗。法が要るのは
         * 「見て記録した」ことで、機械が読めたことではない）。</p>
         *
         * <p>申告側の鍵も<b>残す</b>（OR で足す）—— 預かりを作らない経路（将来の別端末・
         * 紙の写しから入る便）を黙って「未提示」へ倒さないため。</p>
         */
        Long intakeId = num(rows.get(0).get("intake_id"));
        /* 🔴 前回の写しを再利用した受付（大王 2026-09-29・{@link CounterSessionService#REUSED_FRONT_MARK}）は
           「本日提示」ではない。写しの像・生年月日は刷る（intakeId は渡す）が、提示の判定には数えない */
        boolean reused = intakeId != null && CounterSessionService.REUSED_FRONT_MARK.equals(str(
                jdbc.queryForList("SELECT COALESCE(attached_by_name, '') FROM customer_id_document_intake WHERE id = ?",
                        String.class, intakeId).stream().findFirst().orElse(null)));
        boolean intakeAttached = intakeId != null && !reused;
        String json = str(rows.get(0).get("submitted_json"));
        if (json == null) return new CounterDeclaration(null, null, null, null, intakeAttached, signed, intakeId, null,null, directSign, visualMatchNote, null, false);
        try {
            JsonNode root = JSON.readTree(json);
            JsonNode declared = root.path("declared");
            /* 🔴 職業は PC でも入れられる（大王 2026-09-27「两边录入」・草稿 K）。両側入力の正本（受付の display_json の
               occupation・書き手が plateSync.who に在るときだけ）が<b>最後の一回</b>なので、在ればそちらを載せる。
               操作員が手で入力する便（iPad が申告を出さない）でも台帳が空にならない */
            String synced = syncedOccupation(str(rows.get(0).get("display_json")));
            String occupation = corporate ? blankToNull(declared.path("contact").path("occupation").asText(null))
                    : synced != null ? synced : declared.path("occupation").asText(null);
            Integer age = declared.path("age").isMissingNode() || declared.path("age").asText("").isBlank()
                    ? null
                    : parseAge(declared.path("age").asText());
            // idDocument が在る＝この接客で証件の中身を読めた（Jackson の non_null で消えている便＝読めていない）。
            // ⚠️ <b>これ単独では判定材料にならない</b>（上の注記）。預かりの事実と OR で足す。
            boolean idPresented = intakeAttached || (!reused
                    && !root.path("idDocument").isMissingNode() && !root.path("idDocument").isNull());
            /* 🔴 法人の申告は電話を 2 つに分けて送る（裁定 2026-10-02）: 来た担当者は contact.phone、会社は company.phone。
               以前は declared.phone（個人の形）しか読まず、法人の台帳の電話が「未取得」と刷られた（2026-11-27・伝票 104175）。
               担当者の電話は本人の欄、会社の電話は別の欄 —— 会社の番号を本人の電話として載せない */
            String ownPhone = corporate
                    ? firstNonBlank(declared.path("contact").path("phone").asText(null), declared.path("phone").asText(null))
                    : blankToNull(declared.path("phone").asText(null));
            JsonNode company = declared.path("company");
            boolean companyPhoneDeclared = corporate && company.isObject() && company.has("phone");
            return new CounterDeclaration(occupation, age,
                    blankToNull(declared.path("address").asText(null)),
                    ownPhone,
                    idPresented, signed, intakeId, signedVisitor==null ? null : signedVisitor.path("person").path("name").asText(),signedVisitor, directSign, visualMatchNote,
                    companyPhoneDeclared ? blankToNull(company.path("phone").asText(null)) : null, companyPhoneDeclared);
        } catch (Exception e) {
            // 読めなくても伝票の保存は済んでいる。台帳の欄が空になるだけ（推測で埋めない）
            log.warn("法定台帳: 受付の申告が読めなかった slip_id={} reason={}", slipId, e.toString());
            if(signedVisitor!=null) throw new IllegalStateException("署名済み来店者の法定資料を確認できません",e);
            return new CounterDeclaration(null, null, null, null, intakeAttached, signed, intakeId, null,null, directSign, visualMatchNote, null, false);
        }
    }

    /** 「48歳」と打たれても数字だけ拾う。範囲外は捨てる（CHECK に当てて行ごと落とさない） */
    private static Integer parseAge(String raw) {
        String digits = raw == null ? "" : raw.replaceAll("[^0-9]", "");
        if (digits.isEmpty() || digits.length() > 3) return null;
        int v = Integer.parseInt(digits);
        return (v >= 0 && v <= 130) ? v : null;
    }

    /**
     * 取引当日の年齢。生年月日の読み違いで範囲外になるなら null（申告があればそちらへ譲る）。
     * CHECK に当てると行ごと落ち、この伝票が台帳から消えるため。生年月日そのものは凍結欄に残る。
     */
    private static Integer ageOn(LocalDate birth, LocalDate on) {
        int years = Period.between(birth, on).getYears();
        return (years >= 0 && years <= 130) ? years : null;
    }

    /**
     * 1 枚分を組み立てて置く。既に在れば差し替える（伝票を直したら台帳も追随する）。
     *
     * @return 置けたら true。伝票が見つからなければ false（例外にしない —— 台帳の失敗で
     *         伝票の保存を巻き添えにしない。裁定 §0.0「どの一歩も人が迂回できる」）
     */
    @Transactional
    public boolean upsertFor(long slipId, Origin origin) {
        return upsertFor(slipId, origin, null);
    }

    /**
     * 1 枚分を組み立てて置く。前の内容は<b>DB のトリガーが追記で残す</b>（V119・施行規則 8 条 3 項）。
     *
     * <p>🔴 追記の判断（どの欄を・空が埋まっただけは残さない）は<b>トリガー 1 か所</b>が持つ ——
     * アプリで前後を比べると、自分が書いた分しか見えず、顧客統合のような直接の UPDATE が漏れる（A の査読）。
     * ここは「誰が書き換えたか」を同じ取引の {@code app.ledger_changed_by} に置くだけ。</p>
     *
     * @param changedBy 書き換えた人（保存した操作員の名前 /「Excel 同期」/「カウンター受付」）。
     *                  null なら「システム（経路）」—— 追記の「誰が」を空欄にしない
     */
    @Transactional
    public boolean upsertFor(long slipId, Origin origin, String changedBy) {
        String who = notBlank(changedBy) ? trim(changedBy.trim(), 100) : "システム（" + origin.name() + "）";
        /*
         * ⚠️ 取引ローカル（is_local=true）にしない —— 取引の外（自動コミット）で呼ばれると次の文へ届かない。
         * 接続単位で置いて finally で必ず空へ戻す。取引が巻き戻れば set_config も一緒に巻き戻る
         * （その場合 finally の文は abort で失敗するので握る）。接続プールへ名前を持ち越さない。
         */
        jdbc.queryForObject("SELECT set_config('app.ledger_changed_by', ?, false)", String.class, who);
        try {
            return writeRow(slipId, origin);
        } finally {
            try {
                jdbc.queryForObject("SELECT set_config('app.ledger_changed_by', '', false)", String.class);
            } catch (RuntimeException ignored) {
                // abort した取引の中。巻き戻しで設定も戻る
            }
        }
    }

    /**
     * 銅の判定は書いた時点の値を保つ（大王 11-05 問答卡「只修今后」）: 品目と重量が前回と同じ再保存では、銅側の分類名が後から
     * 増えても行を変えない。品目か重量が変わったら、その時点の判定で書き直す。
     */
    private boolean frozenCopperLine(long slipId, String itemSummary, boolean computed) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT copper_line, item_summary FROM slip_legal_ledger WHERE slip_id = ?", slipId);
        if (rows.isEmpty() || !java.util.Objects.equals(itemSummary, rows.getFirst().get("item_summary"))) return computed;
        return Boolean.TRUE.equals(rows.getFirst().get("copper_line"));
    }

    private boolean writeRow(long slipId, Origin origin) {
        List<Map<String, Object>> head = jdbc.queryForList(
                "SELECT s.id, s.slip_no, s.transaction_date, s.customer_id, s.customer_name, "
                        + "       s.plate_no, s.plate_region, s.plate_class, s.plate_kana, s.split_group_key, s.transaction_profile_choice AS profile_choice, "
                        + "       s.total_amount, s.total_net_weight, s.payment_method, s.operator_name, "
                        + "       c.address        AS declared_address, "
                        + "       c.occupation     AS master_occupation, "
                        + "       c.customer_kind  AS customer_kind, "
                        + "       c.name           AS master_name, "
                        + "       c.invoice_registration AS invoice_registration "
                        + "  FROM slips s "
                        + "  LEFT JOIN customers c ON c.id = s.customer_id "
                        + " WHERE s.id = ?", slipId);
        if (head.isEmpty()) {
            log.warn("法定台帳: 伝票 id={} が見つからないので行を作らない", slipId);
            return false;
        }
        Map<String, Object> h = head.get(0);

        // ── 明細（銅の門と「品目・数量・特徴」の材料）──
        List<Map<String, Object>> items = jdbc.queryForList(
                "SELECT product_name, category, tax_material_classification, net_weight, amount "
                        + "  FROM slip_items WHERE slip_id = ? ORDER BY line_no", slipId);

        List<CopperGate.Line> lines = new ArrayList<>();
        List<String> summary = new ArrayList<>();
        for (Map<String, Object> it : items) {
            lines.add(new CopperGate.Line(str(it.get("category")), str(it.get("tax_material_classification"))));
            String name = str(it.get("product_name"));
            BigDecimal w = (BigDecimal) it.get("net_weight");
            summary.add(w == null ? name : name + " " + w.stripTrailingZeros().toPlainString() + "kg");
        }
        String fullSummary = String.join("・", summary).trim();
        // 300 字を超えると控えは切り詰められ、後ろの品目や重量の変化を比べられない＝凍結の根拠にしない
        boolean copper = fullSummary.length() > 300
                ? CopperGate.hasCopperLine(lines)
                : frozenCopperLine(slipId, trim(fullSummary, 300), CopperGate.hasCopperLine(lines));

        Long customerId = num(h.get("customer_id"));

        // ── 証件セットから貢献するのは書類種別・期限・年齢と、主档が空のときの住所（氏名は読まない）──
        LocalDate transactedOn = date(h.get("transaction_date"));
        String docType = null;
        LocalDate expiresOn = null;
        Integer age = null;
        boolean hasDoc = false;
        String storedIdAddress = null;
        Map<String, Object> doc = customerId == null ? null : counterpartyDocument(slipId, customerId);
        if (doc != null) {
            hasDoc = true;
            docType = str(doc.get("doc_type"));
            if ("FRONT".equals(str(doc.get("side")))) storedIdAddress = str(doc.get("id_address"));
            expiresOn = toLocalDate(doc.get("expires_on"));
            LocalDate birth = toLocalDate(doc.get("id_birth_date"));
            if (birth != null && transactedOn != null) {
                // 裁定 22: 年齢は「取引当日」で計算して凍結する（年齢は時間で動くため）
                age = ageOn(birth, transactedOn);
            }
        }
        IdDocumentExpiry.State expiry =
                IdDocumentExpiry.state(expiresOn, hasDoc, LocalDate.now(JstBusinessDate.ZONE));

        // ── 客の申告（カウンターを通った便だけ）と、2 つの法律の「確認」欄 ──
        CounterDeclaration decl = readCounterDeclaration(slipId, corporate(h));
        /*
         * 🔴 <b>2 欄に割る</b>（V105・大王裁定 2026-09-17）。合わせて 1 欄に書くと、
         * 第④種で<b>合規に</b>済んだ取引まで紙の上で「未確認」と名乗ることになる。
         *
         * ・古物営業法 規則 15 条 1 項: 証件を読めた便は ①〜③相当、読めなかった便は
         *   ④（申告および署名）—— <b>署名が在って初めて</b>④を名乗れる。
         * ・金属盗対策法: 銅を含む便だけ。提示以外を認めないので、読めなかった便は
         *   写しが在れば「既往の写しによる確認（本日提示なし）」、無ければ「未了」。
         *
         * 🔴 <b>受付を通らなかった便（Excel 経由・直接入力）は両方 NULL のまま</b>。
         * 何が起きたかの記録が無いのに「未了」と書くのは、起きていないことを書くのと同じ。
         * 印刷側は既に「未確認（Excel経由）」と経路つきで言う。
         */
        String antiqueMethod = decl == null ? null
                // 🔴 司機直接署名は「申告＋署名」と名乗らない（申告の頁を通っていない・Q-21）。旧写し再利用＋署名のみ
                : decl.directSign() && decl.signed() && !decl.idPresented() ? "REUSED_FRONT_SIGNATURE_ONLY"
                : decl.idPresented() ? "ID_PRESENTED"
                : decl.signed() ? "DECLARATION_AND_SIGNATURE"
                : null;
        String theftLawCheck = (!copper || decl == null) ? null
                : decl.idPresented() ? "PRESENTED"
                : hasDoc ? "PRIOR_COPY_NO_PRESENTATION_TODAY"
                : "NOT_COMPLETED";
        // 提示日は<b>実際に読めた便だけ</b>。写しが手元に在るだけの日を提示日にすると虚偽記載
        LocalDate presentedOn = decl != null && decl.idPresented() ? transactedOn : null;
        // 年齢は証件が優先（裁定 22: 当社が証件から確認する）。読めなかった便だけ客の申告を使う
        Integer ledgerAge = age != null ? age : (decl == null ? null : decl.age());
        boolean corporate = decl!=null && decl.visitorSnapshot()!=null ? false : corporate(h);
        String occupation = decl == null ? null : blankToNull(decl.occupation());
        boolean explicitOccupation = occupation != null;
        // 09-29: iPad does not ask occupation. Preserve a real personal master value, never a company's.
        if (occupation == null && !corporate && (decl==null || decl.visitorName()==null)) occupation = blankToNull(str(h.get("master_occupation")));

        /*
         * 🔴 <b>住所は {@link LedgerAddressRule} の 1 か所で決める</b>（大王 2026-09-27 10:4x）。
         *
         * <p>経緯: 第④種で客が申告した住所を誰も読んでいなかった（2026-09-20・伝票 100021）のを
         * 直した後も、<b>証件を読めた便</b>は「証件の住所を紙へ出さない」（V96 / 裁定 C-0）ために
         * 主档の住所だけを見ていた。主档が空の客では法が要求する住所が空のまま紙になり、
         * 09-26 は証件を読んだのに住所が空の行が 55 行出た（0 の本番只読実測）。
         * 大王が台帳にも証件の住所を載せると決めたので、この便で確かめた住所を採る。</p>
         */
        String declaredAddress = ledgerAddress(h, corporate, decl, storedIdAddress);
        String declaredPhone = masterPhone(slipId, customerId, corporate);
        String companyPhone = companyPhone(customerId, corporate, decl);

        /*
         * 🔴 <b>電話に同じ門を掛けない</b>（2026-09-20・大王の実機で踏んだ）。
         *
         * <p>最初この 2 つを同じ条件で括った。住所はそれで正しいが、
         * <b>電話は証件に載っていない</b> —— 運転免許証にもマイナンバーカードにも
         * 電話の欄は無いので、申告された電話は<b>客が自分で打った物しか有り得ない</b>。
         * 括ったせいで、証件を出した客の電話が台帳から丸ごと落ちていた
         * （本番実測・伝票 100022: 客は 090-1234-5678 を打ったのに CSV の電話欄は空）。</p>
         *
         * <p>🔴 <b>申告が在れば主档より勝つ。</b>台帳の 1 行は<b>その取引の相手方</b>を
         * 凍結した物なので、その日その人が目の前で言った番号のほうが、主档の古い番号より
         * この取引を正しく表す。「会社の代表番号を運転手の携帯で上書きしない」という心配は
         * <b>顧客主档</b>の話（別窓の `PATCH /customers/{id}/declared-fields`）で、
         * 取引ごとに凍結するこの表には当たらない。
         * ⚠️ 一度ここに主档優先の門を掛けて、#210 で自分が書いた検査に落とされた。門は要らない。</p>
         */
        if (decl != null && notBlank(decl.phone())) {
            declaredPhone = decl.phone();
        }

        FrozenId frozen = decl == null ? FrozenId.NONE : readFrozenId(decl.intakeId());
        if(decl!=null && decl.visitorName()!=null) {
            // All legal identity fields belong to the confirmed visitor, never the order account.
            var visitor=decl.visitorSnapshot();var source=visitor.path("source");
            declaredAddress=visitor.path("person").path("address").asText();declaredPhone=visitor.path("person").path("phone").asText();
            companyPhone=null;   // 個人として確かめた来店者の便（corporate=false）。会社の電話は持たない
            var probe=com.scrapmetalrecycling.util.IdDocumentOcrJson.probe(source.path("ocr").toString(),decl.visitorName());
            docType=probe.docType();
            frozen=new FrozenId(visitor.path("intakeId").asLong(),probe.birthDate(),MY_NUMBER_DOC_TYPE.equals(docType)?null:probe.docNo());
            Integer frozenAge=frozen.birthDate()==null || transactedOn==null ? null : ageOn(frozen.birthDate(),transactedOn);
            ledgerAge=frozenAge!=null ? frozenAge : decl.age();
            String frozenExpiry=source.path("documentExpiresOn").asText("");
            expiresOn=frozenExpiry.isBlank()?null:LocalDate.parse(frozenExpiry);
            expiry=IdDocumentExpiry.state(expiresOn,true,transactedOn);
        }

        // 快署名はiPad個人申告を持たない。PCの当日核验スナップショットを全出力の唯一の源にする。
        List<String> quickSnapshots=jdbc.queryForList("SELECT snapshot_json::text FROM slip_visit_verifications WHERE slip_id=?",String.class,slipId);
        if(!quickSnapshots.isEmpty()) {
            JsonNode snapshot=CounterQuickVisitService.parse(quickSnapshots.getFirst());
            if(CounterQuickVisitService.QUICK.equals(snapshot.path("receptionMode").asText())) {
                JsonNode companyFact=snapshot.path("facts").path("company");
                JsonNode recipientFact=snapshot.path("facts").path("recipient");
                antiqueMethod=null; theftLawCheck=copper?"NOT_COMPLETED":null;
                presentedOn=null; frozen=FrozenId.NONE; ledgerAge=null; occupation=null;
                declaredPhone=null; companyPhone=null; docType=null; expiresOn=null;
                expiry=IdDocumentExpiry.state(null,false,transactedOn);
                if(companyFact.path("subjectAddress").isTextual()) declaredAddress=companyFact.path("subjectAddress").asText();
                if("CONFIRMED".equals(companyFact.path("outcome").asText())
                        && "CONFIRMED".equals(recipientFact.path("outcome").asText())
                        && companyFact.path("evidence").path("copyComplete").asBoolean()
                        && recipientFact.path("evidence").path("copyComplete").asBoolean()) {
                    antiqueMethod="PC_VISIT_VERIFIED";
                    String date=recipientFact.path("documentExpiresOn").asText("");
                    if(!date.isBlank()) expiresOn=LocalDate.parse(date);
                    boolean presented=recipientFact.path("presentedToday").asBoolean()
                            && "DOCUMENT_PRESENTED".equals(recipientFact.path("method").asText());
                    expiry=IdDocumentExpiry.state(expiresOn,presented,transactedOn);
                    if(presented) {
                        presentedOn=LocalDateTime.parse(recipientFact.path("verifiedAt").asText()).toLocalDate();
                        theftLawCheck=copper?"PRESENTED":null;
                    }
                }
            }
        }
        LocalDateTime nowJst = LocalDateTime.now(JstBusinessDate.ZONE);

        jdbc.update(
                "INSERT INTO slip_legal_ledger ("
                        + " slip_id, slip_no, origin, transacted_on, transacted_at, total_amount,"
                        + " payment_method, net_weight_total, item_summary,"
                        + " customer_id, counterparty_kind, counterparty_name, counterparty_address,"
                        + " counterparty_occupation, counterparty_age, counterparty_phone, counterparty_company_phone,"
                        + " plate_region, plate_class, plate_kana, plate_no,"
                        + " id_doc_type, id_doc_expires_on, id_doc_expiry_state,"
                        + " id_doc_presented_on, copper_line,"
                        + " antique_check_method, theft_law_check,"
                        + " id_front_intake_id, frozen_birth_date, frozen_id_doc_no,"
                        + " transfer_account,"
                        + " operator_name, created_at, updated_at, split_group_key, check_reason_text"
                        + ") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
                        + "ON CONFLICT (slip_id) DO UPDATE SET "
                        + " slip_no = EXCLUDED.slip_no, origin = EXCLUDED.origin,"
                        + " transacted_on = EXCLUDED.transacted_on, transacted_at = EXCLUDED.transacted_at,"
                        + " total_amount = EXCLUDED.total_amount, payment_method = EXCLUDED.payment_method,"
                        + " net_weight_total = EXCLUDED.net_weight_total, item_summary = EXCLUDED.item_summary,"
                        + " customer_id = EXCLUDED.customer_id, counterparty_kind = EXCLUDED.counterparty_kind,"
                        + " counterparty_name = EXCLUDED.counterparty_name,"
                        + " counterparty_address = EXCLUDED.counterparty_address,"
                        // 09-29: absent input preserves the same visitor's frozen value, not a later master edit.
                        // A corporate customer ID names a company: require the same intake or document as well.
                        + " counterparty_occupation = CASE WHEN ? AND EXCLUDED.counterparty_occupation IS NOT NULL "
                        + " THEN EXCLUDED.counterparty_occupation "
                        + " WHEN EXCLUDED.customer_id IS NOT NULL AND EXCLUDED.customer_id = slip_legal_ledger.customer_id "
                        + " AND EXCLUDED.counterparty_kind = slip_legal_ledger.counterparty_kind "
                        + " AND EXCLUDED.counterparty_name = slip_legal_ledger.counterparty_name "
                        + " AND (EXCLUDED.frozen_birth_date IS NULL OR EXCLUDED.frozen_birth_date IS NOT DISTINCT FROM slip_legal_ledger.frozen_birth_date) "
                        + " AND (EXCLUDED.frozen_id_doc_no IS NULL OR EXCLUDED.frozen_id_doc_no IS NOT DISTINCT FROM slip_legal_ledger.frozen_id_doc_no) "
                        + " AND (EXCLUDED.counterparty_kind <> 'CORPORATE' "
                        + " OR (EXCLUDED.id_front_intake_id IS NOT NULL AND EXCLUDED.id_front_intake_id = slip_legal_ledger.id_front_intake_id) "
                        + " OR (EXCLUDED.frozen_id_doc_no IS NOT NULL AND EXCLUDED.frozen_id_doc_no = slip_legal_ledger.frozen_id_doc_no)) "
                        + " THEN COALESCE(slip_legal_ledger.counterparty_occupation, EXCLUDED.counterparty_occupation) "
                        + " ELSE EXCLUDED.counterparty_occupation END,"
                        + " counterparty_age = EXCLUDED.counterparty_age,"
                        + " counterparty_phone = EXCLUDED.counterparty_phone,"
                        + " counterparty_company_phone = EXCLUDED.counterparty_company_phone,"
                        + " plate_region = EXCLUDED.plate_region, plate_class = EXCLUDED.plate_class,"
                        + " plate_kana = EXCLUDED.plate_kana, plate_no = EXCLUDED.plate_no,"
                        + " id_doc_type = EXCLUDED.id_doc_type, id_doc_expires_on = EXCLUDED.id_doc_expires_on,"
                        + " id_doc_expiry_state = EXCLUDED.id_doc_expiry_state,"
                        + " id_doc_presented_on = EXCLUDED.id_doc_presented_on,"
                        // ⚠️ この 2 つが EXCLUDED を取るのは<b>意図</b>（便6 段6）。伝票の保存点では
                        //    受付がまだ結び付いていないので NULL が入り、`attach-slip` の後に
                        //    もう一度この upsert が走って本当の値で上書きする。
                        + " antique_check_method = EXCLUDED.antique_check_method,"
                        + " theft_law_check = EXCLUDED.theft_law_check,"
                        // 目視照合の一言（v3）も確認の方法と同じく受付を読めた upsert の値を取る
                        + " check_reason_text = EXCLUDED.check_reason_text,"
                        // 🔴 凍結した証件は<b>空で上書きしない</b>（V116）。伝票の保存点など受付を読めない
                        //    経路からも upsert は走るので、EXCLUDED をそのまま取ると本人確認記録が消える。
                        //    読めた時は新しい方を取る（同じ伝票で受付をやり直した場合）
                        + " id_front_intake_id = COALESCE(EXCLUDED.id_front_intake_id, slip_legal_ledger.id_front_intake_id),"
                        + " frozen_birth_date = CASE WHEN EXCLUDED.id_front_intake_id IS NULL"
                        + "     THEN slip_legal_ledger.frozen_birth_date ELSE EXCLUDED.frozen_birth_date END,"
                        + " frozen_id_doc_no = CASE WHEN EXCLUDED.id_front_intake_id IS NULL"
                        + "     THEN slip_legal_ledger.frozen_id_doc_no ELSE EXCLUDED.frozen_id_doc_no END,"
                        // 振込先（V127）は支払記録から毎回作り直す（伝票の保存し直しでも最新の有効な振込へ揃う）
                        + " transfer_account = EXCLUDED.transfer_account,"
                        + " copper_line = EXCLUDED.copper_line, operator_name = EXCLUDED.operator_name,"
                        // 拆単の束の鍵（V138）の不変の控え: 一度入ったら動かさない。台帳の 1 万円判断が束合計で読む（JUDGMENT_AMOUNT_SQL）
                        + " split_group_key = COALESCE(slip_legal_ledger.split_group_key, EXCLUDED.split_group_key),"
                        + " updated_at = EXCLUDED.updated_at",
                slipId,
                h.get("slip_no"),
                origin.name(),
                transactedOn,
                h.get("transaction_date"),
                h.get("total_amount"),
                str(h.get("payment_method")),
                h.get("total_net_weight"),
                trim(String.join("・", summary), 300),
                customerId,
                corporate ? "CORPORATE" : "INDIVIDUAL",
                trim(decl!=null && decl.visitorName()!=null ? decl.visitorName() : str(h.get("customer_name")), 100),
                trim(declaredAddress, 200),
                trim(occupation, 40),                   // 実際の申告・PC入力・個人主档の値のみ。無ければ空欄
                ledgerAge,
                trim(declaredPhone, 20),
                trim(companyPhone, 20),
                trim(str(h.get("plate_region")), 20),
                trim(str(h.get("plate_class")), 8),
                trim(str(h.get("plate_kana")), 4),
                trim(str(h.get("plate_no")), 8),
                trim(docType, 30),
                expiresOn,
                expiry.name(),
                presentedOn,
                copper,
                antiqueMethod,
                theftLawCheck,
                frozen.frontIntakeId(),
                frozen.birthDate(),
                frozen.docNo(),
                trim(transferAccountOf(jdbc, slipId), 300),
                trim(str(h.get("operator_name")), 100),
                Timestamp.valueOf(nowJst),
                Timestamp.valueOf(nowJst),
                h.get("split_group_key"),
                trim(withFallbackNote(decl == null ? null : decl.visualMatchNote(), h.get("profile_choice"),
                        CounterTransactionProfileService.isForcedPrint(str(h.get("profile_choice"))) && CounterSignatureService.printsSignature(jdbc, slipId)), 200),
                explicitOccupation);
        return true;
    }

    /**
     * 確認理由の文に「署名済みの受付を登録の氏名住所で保存した」一言を足す（大王 2026-10-12 A・生産 101147）。
     * 伝票の取引資料の控え（transaction_profile_choice）の generatedBy で見分ける。
     */
    static String withFallbackNote(String note, Object profileChoice, boolean signed) {
        String choice = profileChoice == null ? "" : profileChoice.toString();
        // 🔴 SAVE_FALLBACK（10-14 止めない保存）は「客が確かめた」と書かない —— 別の一言で区別する
        String head = CounterTransactionProfileService.isForcedPrint(choice)
                ? (signed ? CounterTransactionProfileService.FORCED_PRINT_SIGNED_LEDGER_NOTE : CounterTransactionProfileService.FORCED_PRINT_LEDGER_NOTE)
                : choice.contains("\"" + CounterTransactionProfileService.SAVE_FALLBACK + "\"") ? CounterTransactionProfileService.SAVE_FALLBACK_LEDGER_NOTE
                : choice.contains("\"" + CounterTransactionProfileService.SOURCE_CHANGED_REGISTERED + "\"") ? CounterTransactionProfileService.FALLBACK_LEDGER_NOTE : null;
        if (head == null) return note;
        // A 審 #786 P3: 先頭に置く（後ろの目視照合の文が長くても 200 字の切り詰めで消えない）
        return note == null || note.isBlank() ? head : head + "／" + note;
    }


    /**
     * この伝票の台帳の出どころ（生まれ）。行がまだ無ければ {@code EXCEL}（{@link #backfillMissing} と同じ寄せ方 ——
     * 判らない分を WEB と言い切るほうが嘘になりやすい）。Excel v4 の修正が出どころを WEB へ書き換えないために使う。
     */
    public Origin originOf(long slipId) {
        List<String> origins = jdbc.queryForList(
                "SELECT origin FROM slip_legal_ledger WHERE slip_id = ?", String.class, slipId);
        return origins.isEmpty() ? Origin.EXCEL : Origin.valueOf(origins.getFirst());
    }

    /**
     * この伝票が法定台帳に凍結した証件（表）の写しの預かり id（大王 2026-09-27 草稿 push-details ④）。
     * 開単頁の顧客名の格に小図を出すため —— 受付が終わっても・タブを閉じて取引履歴から開き直しても同じ写し。
     * 無い（証件なしの客・Excel 由来の伝票）なら null。画像そのものは従来の {@code /id-document-intake/{id}/image}
     * （閲覧の監査つき）から取る。
     */
    public Long frontIntakeIdOf(long slipId) {
        List<Long> ids = jdbc.queryForList(
                "SELECT id_front_intake_id FROM slip_legal_ledger WHERE slip_id = ? AND id_front_intake_id IS NOT NULL",
                Long.class, slipId);
        return ids.isEmpty() ? null : ids.getFirst();
    }

    /**
     * この伝票の振込先（V127・施行規則 10 条）—— 伝票の買掛金へ配分された<b>最新の有効な振込</b>から作る 1 文。
     * 振込で払っていない（未払・現金・取消済み）なら null。
     *
     * <p>静的なのは、支払の登録（{@code PayableService}）からも同じ規則で書くため（同じ規則を 2 か所に持たない）。</p>
     */
    static String transferAccountOf(JdbcTemplate jdbc, long slipId) {
        List<Map<String, Object>> r = jdbc.queryForList(
                "SELECT p.bank_name, p.bank_branch, p.account_type, p.account_number, p.account_holder "
                        + "  FROM purchase_payment_allocations a "
                        + "  JOIN purchase_payments p  ON p.id = a.payment_id "
                        + "  JOIN purchase_payables pp ON pp.id = a.payable_id "
                        + " WHERE pp.slip_id = ? AND p.status = 'ACTIVE' AND p.method = 'TRANSFER' "
                        + " ORDER BY p.payment_date DESC, p.id DESC LIMIT 1", slipId);
        if (r.isEmpty()) return null;
        Map<String, Object> p = r.get(0);
        return TransferAccount.format(str(p.get("bank_name")), str(p.get("bank_branch")),
                str(p.get("account_type")), str(p.get("account_number")), str(p.get("account_holder")));
    }

    /**
     * 支払の登録・取消の後に、台帳の振込先だけを書き直す（V127）。台帳の無い伝票は触らない。
     *
     * <p>🔴 伝票ごと {@link #upsertFor} し直さない —— あれは顧客主档などを読み直すので、支払という別の出来事で
     * 本人確認の欄まで動いてしまう。振込先の 1 欄だけを UPDATE し、変わった内容の追記は V119 のトリガーが残す
     * （空が埋まっただけ＝未払 → 支払は記録の完成なので追記しない）。</p>
     */
    @Transactional
    public void refreshTransferAccount(long slipId, String changedBy) {
        String who = notBlank(changedBy) ? trim(changedBy.trim(), 100) : "システム（支払）";
        jdbc.queryForObject("SELECT set_config('app.ledger_changed_by', ?, false)", String.class, who);
        try {
            String account = trim(transferAccountOf(jdbc, slipId), 300);
            jdbc.update("UPDATE slip_legal_ledger SET transfer_account = ?, updated_at = ? "
                            + " WHERE slip_id = ? AND transfer_account IS DISTINCT FROM ?",
                    account, Timestamp.valueOf(LocalDateTime.now(JstBusinessDate.ZONE)), slipId, account);
        } finally {
            try {
                jdbc.queryForObject("SELECT set_config('app.ledger_changed_by', '', false)", String.class);
            } catch (RuntimeException ignored) {
                // abort した取引の中。巻き戻しで設定も戻る
            }
        }
    }

    /**
     * まだ台帳に載っていない伝票を遡って載せる（存量の回填）。
     *
     * <p>台帳が空のままだと「異常 0 件」と「そもそも数える物が無い」が区別できず、
     * 画面も検査も全部緑になる（{@code zero-data-turns-count-checks-all-green}）。
     * だから投入時に一度だけ遡る。</p>
     *
     * <p>⚠️ 既に在る行は<b>触らない</b>。書き込み点が稼働した後に走らせても、
     * 稼働中に書かれた行を古い計算で上書きしない。</p>
     *
     * <p>⚠️ 遡った行の {@code origin} は伝票の出どころで決める。Web 経由と
     * Excel 経由は台帳の印字が違う（裁定 18: Excel 由来は「Excel経由・未確認」）。
     * 出どころが判らない過去分は {@code EXCEL} 側へ寄せる —— 本番の伝票は
     * 99.8% が Excel 由来なので、{@code WEB} と言い切るほうが嘘になりやすい。</p>
     *
     * <p>🔴 取引は 1 枚ごとに分ける。全体を 1 取引にすると、SQL で落ちた 1 枚で PostgreSQL の取引が壊れ、
     * 例外を握っても後ろの枚は全部失敗し、前の枚も巻き戻る。</p>
     *
     * @param batchSize 1 回で処理する枚数の上限（本番 899 枚なので 1 回で終わる）
     * @return 今回載せた枚数（本当に残った枚数）
     */
    public int backfillMissing(int batchSize) {
        List<Long> ids = jdbc.queryForList(
                "SELECT s.id FROM slips s "
                        + " LEFT JOIN slip_legal_ledger l ON l.slip_id = s.id "
                        + " WHERE l.id IS NULL ORDER BY s.id LIMIT ?", Long.class, batchSize);
        int done = 0;
        for (Long id : ids) {
            // 1 枚の失敗で後ろの枚まで止めない。書けなかった枚は pendingCount に残る
            try {
                if (upsertInOwnTransaction(id)) {
                    done++;
                }
            } catch (RuntimeException e) {
                log.error("法定台帳の回填: 伝票 id={} を載せられませんでした: {}", id, e.toString(), e);
            }
        }
        log.info("法定台帳の回填: 対象 {} 枚・載せた {} 枚", ids.size(), done);
        return done;
    }

    private boolean upsertInOwnTransaction(long slipId) {
        if (transactionManager == null) {
            return upsertFor(slipId, Origin.EXCEL);
        }
        org.springframework.transaction.support.TransactionTemplate own =
                new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        own.setPropagationBehavior(org.springframework.transaction.TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        return Boolean.TRUE.equals(own.execute(status -> upsertFor(slipId, Origin.EXCEL)));
    }

    /** 署名後の補い用（{@link #staleAfterSign}）。回填（上）の呼び方は変えない —— 2 引数の upsertFor を差し替える試験が在る */
    private boolean rewriteInOwnTransaction(long slipId, Origin origin, String changedBy) {
        if (transactionManager == null) {
            return upsertFor(slipId, origin, changedBy);
        }
        org.springframework.transaction.support.TransactionTemplate own =
                new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        own.setPropagationBehavior(org.springframework.transaction.TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        return Boolean.TRUE.equals(own.execute(status -> upsertFor(slipId, origin, changedBy)));
    }

    /** 「署名を結んだ後に台帳を書き直せなかった行」を補ったとき、追記の「誰が」 */
    public static final String STALE_AFTER_SIGN_ACTOR = "署名後の書き直し（補い）";

    /** 一覧に載せる伝票番号の上限（画面で見せる母数。件数そのものは上限なしで数える） */
    static final int STALE_AFTER_SIGN_LIST_LIMIT = 200;

    /**
     * 🔴 判定の唯一の出どころ: 台帳の行が、その伝票に受付（署名）が結ばれた時刻より<b>前</b>に書かれたまま。
     *
     * <p>結んだ直後に台帳を書き直す（{@code CounterController.refreshLegalLedger}）はずが落ちると、行は伝票の保存点の
     * 内容（確認の方法・証件の種別／期限が空か旧い）で止まる。{@link #backfillMissing} は「行が無い」しか拾わないので、
     * ここが「行は在るが旧い」を拾う（監査 2026-11-13 08-swallow P1・総司令 11-13 案 A）。</p>
     *
     * <p>両列ともアプリが JST で書く（{@code updated_at} は upsert のたびに必ず更新される）ので、書き直せた行は載らない。
     * ⚠️ V124 で写した古い結び付きの {@code attached_at} は受付の更新時刻なので、窓（{@code from}）で新しい側に限る。</p>
     *
     * <p>🔴 <b>販売の受付は除く</b>（A #1654 RETURN）: 販売の受付は結んでも台帳を書き直さない
     * （{@code CounterController.attachSlip} の {@code isSaleSession → nothingToDo}）ので、
     * 「先に保存 → iPad で確認・署名 → 結ぶ」の販売は失敗していなくても必ずこの形になる。
     * 受付の型は SQL ではなく {@link #isPurchaseAttachment} が決める（{@code display_json} は TEXT で、
     * {@code ::jsonb} にすると壊れた 1 行で全体が落ちる）。この SQL は候補を出すだけ。</p>
     */
    static final String STALE_AFTER_SIGN_FROM =
            " FROM slip_legal_ledger JOIN counter_session_slips cs ON cs.slip_id = slip_legal_ledger.slip_id"
                    + " LEFT JOIN counter_sessions sess ON sess.id = cs.session_id"
                    + " LEFT JOIN slips sl ON sl.id = slip_legal_ledger.slip_id"
                    + " WHERE slip_legal_ledger.updated_at < cs.attached_at AND cs.attached_at >= ?"
                    + "   AND " + com.scrapmetalrecycling.util.SlipTestScope.LEDGER_NOT_TEST;

    /**
     * その結び付きが「結んだ後に台帳を書き直すはずの受付」か。受付の型（{@code display_json} の mode）で決める
     * —— 事後に買取↔販売を直した伝票（裁定 266）でも、結んだ時に通った道は受付の型のほうだから。
     * 受付の行が見つからないときだけ伝票の区分へ倒す（販売なら書き直さない側）。
     */
    static boolean isPurchaseAttachment(String sessionDisplayJson, String slipType) {
        if (sessionDisplayJson != null) return !CounterSessionService.saleDisplay(sessionDisplayJson);
        return !"SALE".equals(slipType);
    }

    /** 判定に当たった行（伝票ごとに 1 行・結んだ順）。数える・補う・残りを数えるの 3 か所が同じこれを通る */
    private List<Map<String, Object>> staleAfterSignRows(Object since) {
        Map<Long, Map<String, Object>> bySlip = new java.util.LinkedHashMap<>();
        for (Map<String, Object> r : jdbc.queryForList(
                "SELECT slip_legal_ledger.slip_id, slip_legal_ledger.slip_no, slip_legal_ledger.origin,"
                        + " cs.attached_at, sess.display_json AS session_display, sl.slip_type"
                        + STALE_AFTER_SIGN_FROM + " ORDER BY cs.attached_at, slip_legal_ledger.slip_no", since)) {
            if (!isPurchaseAttachment(str(r.get("session_display")), str(r.get("slip_type")))) continue;
            bySlip.putIfAbsent(((Number) r.get("slip_id")).longValue(), r);
        }
        return List.copyOf(bySlip.values());
    }

    /**
     * @param count     判定に当たった行（窓の中・上限なし）
     * @param slipNos   その伝票番号（結んだ時刻の古い順・最大 {@link #STALE_AFTER_SIGN_LIST_LIMIT}）
     * @param applied   書き直したか（false は数えただけ）
     * @param rewritten 書き直せた行
     * @param remaining 書き直した後にまだ当たる行（落ちた行。数えるだけなら count と同じ）
     * @param rows      画面の一覧（伝票番号と結んだ時刻だけ・{@code slipNos} と同じ並びと上限）。
     *                  🔴 <b>客の資料は載せない</b>（管理者が対象を確かめるのに要るのは番号と時刻だけ）。
     *                  書き直した後は「まだ当たる行」（{@code remaining} の中身）
     */
    public record StaleAfterSign(int count, List<Integer> slipNos, boolean applied, int rewritten, int remaining,
                                 List<StaleAfterSignRow> rows) {}

    /** 一覧の 1 行。{@code attachedAt} は受付（署名）を伝票に結んだ時刻（JST の壁時計・アプリが書く） */
    public record StaleAfterSignRow(int slipNo, LocalDateTime attachedAt) {}

    private static List<StaleAfterSignRow> listRows(List<Map<String, Object>> rows) {
        return rows.stream().limit(STALE_AFTER_SIGN_LIST_LIMIT)
                .map(r -> new StaleAfterSignRow(((Number) r.get("slip_no")).intValue(),
                        r.get("attached_at") instanceof java.sql.Timestamp ts ? ts.toLocalDateTime() : null))
                .toList();
    }

    /**
     * 署名を結んだ後に書き直せなかった台帳の行を数える／書き直す。
     *
     * <p>書き直しは開単頁の結び付けと<b>同じ {@link #upsertFor}</b>（銅の判定の凍結・証件の凍結 V116 もそのまま効く）。
     * 前の内容は V119 のトリガーが追記に残し、「誰が」は {@link #STALE_AFTER_SIGN_ACTOR}。
     * 出どころ（WEB/EXCEL/VBA）は<b>行が持っている値を保つ</b>（補いで印字の出どころを変えない）。
     * 1 行ずつ取引を分ける（{@link #backfillMissing} と同じ理由: 1 行の SQL の失敗で後ろを道連れにしない）。</p>
     *
     * @param from  結んだ日がこの日以降の行だけ（JST の日の始まり）
     * @param apply false なら数えるだけ
     */
    public StaleAfterSign staleAfterSign(LocalDate from, boolean apply) {
        Object since = java.sql.Timestamp.valueOf(from.atStartOfDay());
        List<Map<String, Object>> rows = staleAfterSignRows(since);
        List<Integer> slipNos = rows.stream().limit(STALE_AFTER_SIGN_LIST_LIMIT)
                .map(r -> ((Number) r.get("slip_no")).intValue()).toList();
        if (!apply) return new StaleAfterSign(rows.size(), slipNos, false, 0, rows.size(), listRows(rows));
        int rewritten = 0;
        for (Map<String, Object> r : rows) {
            long slipId = ((Number) r.get("slip_id")).longValue();
            Origin origin = Origin.valueOf(str(r.get("origin")));
            try {
                if (rewriteInOwnTransaction(slipId, origin, STALE_AFTER_SIGN_ACTOR)) rewritten++;
            } catch (RuntimeException e) {
                // 本文は書かない（客の資料が混ざり得る）。残った行は remaining に出る
                log.warn("法定台帳の補い（署名後）: slip_id={} を書き直せませんでした where={}", slipId,
                        com.scrapmetalrecycling.util.ThrowableWhere.of(e));
            }
        }
        List<Map<String, Object>> left = staleAfterSignRows(since);
        int remaining = left.size();
        log.info("法定台帳の補い（署名後）: 対象 {} 行・書き直した {} 行・残り {} 行", rows.size(), rewritten, remaining);
        return new StaleAfterSign(rows.size(), slipNos, true, rewritten, remaining, listRows(left));
    }

    /** まだ載っていない枚数。回填が終わったかを人が確かめるための母数 */
    /**
     * 税理士 CSV 用に、伝票ごとの<b>凍結された客の控え</b>を引く（便6 E-3）。
     *
     * <p>🔴 主档ではなく<b>この表</b>を読むのが要点 —— 台帳の行は取引ごとに凍結されていて、
     * あとで顧客主档を直しても動かない。税理士へ出した数字が後から変わらない唯一の担保。</p>
     *
     * <p>⚠️ 空のときは<b>キーごと返さない</b>（null を詰めない）——
     * 呼び手は「控えが無い」と「控えが空文字」を区別する必要がある。</p>
     */
    public Map<Long, com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot>
            snapshotsForSlips(java.util.Collection<Long> slipIds) {
        if (slipIds == null || slipIds.isEmpty()) return Map.of();
        List<Long> ids = slipIds.stream().filter(java.util.Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return Map.of();
        String marks = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        Map<Long, com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot> out =
                new java.util.HashMap<>();
        jdbc.query("SELECT slip_id, counterparty_name, counterparty_address, counterparty_occupation, "
                        + "counterparty_phone, counterparty_kind FROM slip_legal_ledger "
                        + "WHERE slip_id IN (" + marks + ")",
                rs -> {
                    out.put(rs.getLong("slip_id"),
                            new com.scrapmetalrecycling.util.TaxReportCustomerColumns.LedgerSnapshot(
                                    rs.getString("counterparty_name"),
                                    rs.getString("counterparty_address"),
                                    rs.getString("counterparty_occupation"),
                                    rs.getString("counterparty_phone"),
                                    rs.getString("counterparty_kind")));
                }, ids.toArray());
        return out;
    }

    public int pendingCount() {
        Integer n = jdbc.queryForObject(
                "SELECT count(*) FROM slips s LEFT JOIN slip_legal_ledger l ON l.slip_id = s.id "
                        + " WHERE l.id IS NULL", Integer.class);
        return n == null ? 0 : n;
    }

    /**
     * 合規の欠け —— 「法が記録を要求している取引のうち、記録が無いものが何件か」。
     *
     * <h2>これは告発ではなく物差し</h2>
     * 数字が大きいのは<b>採る仕組みがまだ動いていない</b>から（カウンターは休眠・
     * スキャンは便6 まで空）。便6 が動き始めるとこの数は自然に下がる。
     * つまり<b>あと何件残っているか</b>を測る物差しであって、違反の数え上げではない。
     *
     * <h2>2 本の法律の線</h2>
     * <ul>
     *   <li><b>銅を含む取引</b> —— 金額に関わらず顔写真付き本人確認書類の提示と記録が要る
     *       （金属盗対策法・2026-06-01 から）</li>
     *   <li><b>税込 1 万円以上</b> —— 本人確認が要る（古物営業法）</li>
     * </ul>
     *
     * <p>⚠️ 窓は<b>直近 12 か月</b>。他の数え方（未申告の人数など）と揃える（裁定 67-4）。</p>
     * <p>⚠️ 「記録が無い」＝ 写しそのものが無い（{@code id_doc_expiry_state = 'NONE'}）。
     * 期限切れや読取不能は<b>ここでは欠けに数えない</b> —— 別の問題なので別に数える。</p>
     */
    public ComplianceGap complianceGap(LocalDate todayJst) {
        LocalDate from = todayJst.minusMonths(12);
        Map<String, Object> r = jdbc.queryForMap(
                "SELECT "
                        + " count(*) FILTER (WHERE copper_line AND " + NOT_SALE + ")                 AS copper_total,"
                        + " count(*) FILTER (WHERE " + COPPER_MISSING_ID + ")   AS copper_missing,"
                        + " count(*) FILTER (WHERE " + HIGH_VALUE + ")       AS high_total,"
                        + " count(*) FILTER (WHERE " + HIGH_VALUE_MISSING_ID + ") AS high_missing,"
                        + " count(*)                                                               AS all_total,"
                        + " count(*) FILTER (WHERE counterparty_address IS NOT NULL)               AS with_address,"
                        + " count(*) FILTER (WHERE counterparty_occupation IS NOT NULL)            AS with_occupation,"
                        + " count(*) FILTER (WHERE id_doc_expiry_state = 'EXPIRED')                AS expired,"
                        + " count(*) FILTER (WHERE id_doc_expiry_state = 'UNKNOWN')                AS unreadable"
                        + "  FROM slip_legal_ledger WHERE transacted_on >= ? AND "
                        + com.scrapmetalrecycling.util.SlipTestScope.LEDGER_NOT_TEST, from);
        return new ComplianceGap(
                from, todayJst,
                n(r.get("all_total")),
                n(r.get("copper_total")), n(r.get("copper_missing")),
                n(r.get("high_total")), n(r.get("high_missing")),
                n(r.get("with_address")), n(r.get("with_occupation")),
                n(r.get("expired")), n(r.get("unreadable")), missingAge(from),
                gapBreakdown(from, COPPER_MISSING_ID), gapBreakdown(from, HIGH_VALUE_MISSING_ID));
    }

    /**
     * 欠けの件数を伝票の今の状態で分ける（11-05 取証: 高額の欠け 1264 のうち 1072 が作廃で、数字だけでは何を直すのか読めない）。
     * 🔴 <b>数え方は変えない</b>: 合計は欠けの件数と必ず一致する。状態は台帳の行に無いので伝票から引き、
     * 伝票が物理削除された行（slip_id が NULL・伝票が無い）は「削除済み」に数える。
     */
    private GapBreakdown gapBreakdown(LocalDate from, String missing) {
        Map<String, Integer> byState = new java.util.HashMap<>();
        jdbc.query("SELECT bucket, count(*) AS n FROM ("
                        + "SELECT slip_legal_ledger.*, (SELECT CASE WHEN s.status = 'VOID' THEN 'VOID'"
                        + " WHEN COALESCE(s.status,'SAVED') = 'SAVED' THEN 'SAVED'"
                        + " WHEN COALESCE(s.slip_type,'PURCHASE') = 'SALE' THEN 'SALE' ELSE 'PURCHASE' END"
                        + " FROM slips s WHERE s.id = slip_legal_ledger.slip_id) AS bucket"
                        + " FROM slip_legal_ledger WHERE transacted_on >= ? AND "
                        + com.scrapmetalrecycling.util.SlipTestScope.LEDGER_NOT_TEST
                        + ") slip_legal_ledger WHERE " + missing + " GROUP BY bucket",
                rs -> { byState.put(rs.getString("bucket"), rs.getInt("n")); }, from);
        return new GapBreakdown(byState.getOrDefault("PURCHASE", 0), byState.getOrDefault("SALE", 0),
                byState.getOrDefault("SAVED", 0), byState.getOrDefault("VOID", 0), byState.getOrDefault(null, 0));
    }

    /** 欠けの内訳。purchase＝印刷済みの買取（直す相手）・それ以外は別の問題 */
    public record GapBreakdown(int purchase, int sale, int saved, int voided, int deleted) {}

    /**
     * v3.2 T2b②（#725 A 審 P2）: 年齢の欠け ＝ <b>台帳の判定そのもの</b>（{@link LegalLedgerPdfService#antiqueLaw}）が要対応で、
     * 年齢を入れれば確認済になる行。SQL で判定を写すと、電線等の 1 万円未満・PC 当日確認・旧写し再利用＋署名のような
     * 例外が別の物差しになってずれるので、判定の関数を 1 本だけ使う。候補は法人以外・年齢なしの行だけ（窓は直近 12 か月）。
     */
    private int missingAge(LocalDate from) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT total_amount, item_summary, antique_check_method, id_doc_expiry_state, counterparty_occupation, counterparty_age, origin, "
                        + LegalLedgerPdfService.JUDGMENT_COLUMNS + ", " + com.scrapmetalrecycling.util.LedgerRowState.COLUMNS
                        + " FROM slip_legal_ledger WHERE transacted_on >= ? AND counterparty_kind <> 'CORPORATE' AND counterparty_age IS NULL AND "
                        + com.scrapmetalrecycling.util.SlipTestScope.LEDGER_NOT_TEST, from);
        int count = 0;
        for (Map<String, Object> row : rows) {
            if (!LegalLedgerPdfService.antiqueLaw(row).alarming()) continue;
            Map<String, Object> withAge = new java.util.HashMap<>(row);
            withAge.put("counterparty_age", 40);   // 年齢だけを入れたら判定が変わるか
            if (!LegalLedgerPdfService.antiqueLaw(withAge).alarming()) count++;
        }
        return count;
    }

    /**
     * @param occupationColumnExists 職業は顧客主档に列が無いので常に 0 件になる。
     *        「0 件」と「そもそも集めていない」を画面で言い分けるための印
     *        （{@code zero-data-turns-count-checks-all-green}）。
     */
    public record ComplianceGap(
            LocalDate from, LocalDate to,
            int total,
            int copperTotal, int copperMissingId,
            int highValueTotal, int highValueMissingId,
            int withAddress, int withOccupation,
            int expiredId, int unreadableExpiry,
            /** 年齢が無いために台帳の判定が要対応になっている行（年齢を入れれば確認済・v3.2 T2b②） */
            int missingAge,
            /** 銅で写しなし（{@code copperMissingId}）の内訳。合計は同じ */
            GapBreakdown copperMissingBreakdown,
            /** 1 万円以上で写しなし（{@code highValueMissingId}）の内訳。合計は同じ */
            GapBreakdown highValueMissingBreakdown) {

        public boolean occupationColumnExists() {
            return false;   // V99 の台帳にしか無い。顧客主档に列が出来たら true にする
        }
    }

    private static int n(Object o) {
        return o == null ? 0 : ((Number) o).intValue();
    }

    /**
     * 本人の電話の<b>主档側</b>（申告が無い・空のときに使う。申告が在れば {@link #writeRow} で申告が勝つ）。
     *
     * <ul>
     *   <li>個人: 顧客主档の電話（V111・受付 iPad が書く）、無ければ主担当の連絡先（V85 の旧い置き場）</li>
     *   <li>法人: <b>この伝票に来た担当者</b>（受付の {@code display_json.contact.id}）の連絡先の電話だけ。
     *       分からなければ null —— 主担当は別の運転手かもしれない（写しの {@link #counterpartyDocument} と同じ考え）。
     *       会社の代表番号を本人の電話にしない（裁定 2026-10-02）</li>
     * </ul>
     */
    private String masterPhone(long slipId, Long customerId, boolean corporate) {
        if (customerId == null) return null;
        if (corporate) {
            Long contact = sessionContactId(slipId);
            if (contact == null) return null;
            List<String> r = jdbc.queryForList("SELECT phone FROM customer_contacts WHERE id = ? AND customer_id = ?",
                    String.class, contact, customerId);
            return r.isEmpty() ? null : blankToNull(r.getFirst());
        }
        return firstNonBlank(one("SELECT phone FROM customers WHERE id = ?", customerId),
                one("SELECT phone FROM customer_contacts WHERE customer_id = ? AND is_primary "
                        + " AND coalesce(phone,'') <> '' ORDER BY id LIMIT 1", customerId));
    }

    /** 法人の会社電話: 受付の申告（空への訂正も含めて）が在ればそれ、無ければ会社主档。個人は null */
    private String companyPhone(Long customerId, boolean corporate, CounterDeclaration decl) {
        if (!corporate) return null;
        if (decl != null && decl.companyPhoneDeclared()) return decl.companyPhone();
        return customerId == null ? null : blankToNull(one("SELECT phone FROM customers WHERE id = ?", customerId));
    }

    /** 補完の結果。電話そのものは返さない（件数と伝票番号だけ） */
    public record PhoneBackfill(int blankRows, int fillable, List<Integer> slipNos, boolean applied) {}

    public static final String PHONE_BACKFILL_ACTOR = "法人の電話の一括補完（2026-11-27）";

    /**
     * 🔴 法人の台帳行で<b>空の電話欄だけ</b>を、今の取り方（{@link #masterPhone}・{@link #companyPhone}）で埋める
     * （大王 2026-11-27 問答卡「补旧的法人单」）。
     *
     * <p>{@link #backfillBlankAddresses} と同じ作法: 行ごと upsert し直さない（凍結した他の欄を動かさない）・
     * 埋まっている欄は書き換えない・トリガーは「空が埋まった」を追記しないので、ここで追記を自分で書く。</p>
     *
     * @param apply false なら数えるだけ（書かない）
     */
    @Transactional
    public PhoneBackfill backfillCorporatePhones(boolean apply) {
        List<Map<String, Object>> blanks = jdbc.queryForList(
                "SELECT id, slip_id, slip_no, customer_id, counterparty_phone, counterparty_company_phone FROM slip_legal_ledger "
                        + " WHERE counterparty_kind = 'CORPORATE' AND slip_id IS NOT NULL"
                        + "   AND (coalesce(btrim(counterparty_phone), '') = '' OR coalesce(btrim(counterparty_company_phone), '') = '')"
                        + "   AND " + com.scrapmetalrecycling.util.SlipTestScope.LEDGER_NOT_TEST
                        + " ORDER BY transacted_on, slip_no");
        List<Integer> filled = new ArrayList<>();
        for (Map<String, Object> b : blanks) {
            long slipId = num(b.get("slip_id"));
            Long customerId = num(b.get("customer_id"));
            CounterDeclaration decl = readCounterDeclaration(slipId, true);
            // 個人として確かめた来店者の便（別の来店者の署名）は法人の電話を持たない —— 触らない
            if (decl != null && decl.visitorSnapshot() != null) continue;
            String own = notBlank(str(b.get("counterparty_phone"))) ? null
                    : trim(decl != null && notBlank(decl.phone()) ? decl.phone() : masterPhone(slipId, customerId, true), 20);
            String company = notBlank(str(b.get("counterparty_company_phone"))) ? null
                    : trim(companyPhone(customerId, true, decl), 20);
            if (!notBlank(own) && !notBlank(company)) continue;
            filled.add(((Number) b.get("slip_no")).intValue());
            if (!apply) continue;
            ArrayNode changes = JSON.createArrayNode();
            if (notBlank(own) && jdbc.update("UPDATE slip_legal_ledger SET counterparty_phone = ? "
                    + " WHERE id = ? AND coalesce(btrim(counterparty_phone), '') = ''", own, b.get("id")) == 1) {
                changes.addObject().put("field", "counterparty_phone").putNull("before").put("after", own);
            }
            if (notBlank(company) && jdbc.update("UPDATE slip_legal_ledger SET counterparty_company_phone = ? "
                    + " WHERE id = ? AND coalesce(btrim(counterparty_company_phone), '') = ''", company, b.get("id")) == 1) {
                changes.addObject().put("field", "counterparty_company_phone").putNull("before").put("after", company);
            }
            if (!changes.isEmpty()) {
                jdbc.update("INSERT INTO slip_legal_ledger_changes (ledger_id, slip_no, changed_at, changed_by, changes)"
                                + " VALUES (?, ?, ?, ?, CAST(? AS jsonb))",
                        b.get("id"), b.get("slip_no"), LocalDateTime.now(JstBusinessDate.ZONE),
                        PHONE_BACKFILL_ACTOR, changes.toString());
            }
        }
        log.info("法定台帳の法人電話補完: 空欄のある法人行 {} 行・埋められる {} 行・書いた={}", blanks.size(), filled.size(), apply);
        return new PhoneBackfill(blanks.size(), filled.size(), filled, apply);
    }

    private static String firstNonBlank(String a, String b) {
        return notBlank(a) ? a.trim() : blankToNull(b);
    }

    // ── 小道具 ──
    private String one(String sql, Object arg) {
        List<String> r = jdbc.queryForList(sql, String.class, arg);
        return r.isEmpty() ? null : r.get(0);
    }

    private static String str(Object o) { return o == null ? null : o.toString(); }

    /** 空白だけの申告は「打たれていない」と同じ（推測で埋めないための門） */
    private static boolean notBlank(String v) { return v != null && !v.isBlank(); }

    /** Jackson の {@code asText(null)} は空文字も返すので、空は NULL へ寄せる */
    private static String blankToNull(String v) { return notBlank(v) ? v.trim() : null; }

    private static Long num(Object o) { return o == null ? null : ((Number) o).longValue(); }

    private static String trim(String s, int max) {
        if (s == null) return null;
        String t = s.trim();
        return t.isEmpty() ? null : (t.length() <= max ? t : t.substring(0, max));
    }

    private static LocalDate date(Object o) {
        LocalDateTime dt = o instanceof Timestamp ts ? ts.toLocalDateTime() : (LocalDateTime) o;
        return dt == null ? null : dt.toLocalDate();
    }

    private static LocalDate toLocalDate(Object o) {
        if (o == null) return null;
        if (o instanceof java.sql.Date d) return d.toLocalDate();
        if (o instanceof LocalDate d) return d;
        return null;
    }
}
