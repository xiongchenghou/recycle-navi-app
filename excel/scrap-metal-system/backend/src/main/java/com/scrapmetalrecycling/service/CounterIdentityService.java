package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.CorporateContactDecision;
import com.scrapmetalrecycling.util.CorporateContactDecision.Existing;
import com.scrapmetalrecycling.util.CounterDocumentMatch;
import com.scrapmetalrecycling.util.IdDocumentOcrJson;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.util.CounterDocumentMatch.Probe;
import com.scrapmetalrecycling.util.CounterIdentityMatch;
import com.scrapmetalrecycling.util.CounterIdentityMatch.Candidate;
import com.scrapmetalrecycling.util.CounterIdentityMatch.Resolution;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 客が読ませた証件から、控えのどの顧客かを引く（便1・裁定 71-1）。
 *
 * <h2>判断はここに書かない</h2>
 *
 * <p>「何件当たったらどうするか」は {@link CounterIdentityMatch} が持つ。
 * ここがやるのは<b>引くこと</b>だけ —— SQL に判断を混ぜると誰も守れなくなる
 * （このリポジトリの口径ガードは SQL を実行しないので、混ぜた判断は試験の外側に出る）。</p>
 *
 * <h2>🔴 統合済みの顧客は引かない</h2>
 *
 * <p>本番に <b>82 件</b>の統合済み顧客が居る（2026-09-20 実測）。
 * 死んだ行に当てると、本人確認の記録が<b>誰も見ない場所</b>に積まれる。
 * 既存の検索（{@code CustomerMapper}）と同じ {@code merged_into_customer_id IS NULL} で弾く。</p>
 *
 * <h2>再来店は「生年月日の一致＋（番号／氏名の部分一致／住所＋姓か名）」で引く（大王 2026-09-25 19:2x）</h2>
 *
 * <p>14:1x の「氏名＋生年月日（完全一致）」を置き換えた。19:13 の本番で Google が氏名を姓の 1 字だけ読み、
 * 完全一致が外れて新しい顧客が作られた（同じ免許証で氏名は 6 通りに読まれ、生年月日は 8 回とも正しかった）。
 * 規則そのものは {@link CounterDocumentMatch}（純関数）。ここは生年月日で SQL を絞り、控えごとに判断へ渡すだけ。
 * 氏名は客が iPad で直した物があればそれ、無ければ OCR（A の #293 審査）。一意でない便は電話も車牌も返さず、PC の人手に任せる。</p>
 */
@Service
public class CounterIdentityService {

    /** Only information the customer may confirm after a unique document match. */
    public record ReturningProfile(long customerId, Long contactId, String phone, String companyPhone,
                                   String plateRegion, String plateClass, String plateKana,
                                   String plateNo, String occupation,
                                   /** 主档の住所。個人だけ（大王 2026-09-26 問答卡「带出上次的住址，客人可改」）。法人の来店者には出さない */
                                   String address) {}

    private record DocumentRow(long customerId, Long contactId, String name, String address,
                               String docNo, String docType, String customerKind, String customerName, String invoiceRegistration,
                               String customerPhone, String contactPhone,
                               String plateRegion, String plateClass, String plateKana,
                               String plateNo, String occupation, String customerAddress, boolean documentTest) {}

    private final JdbcTemplate jdbc;

    public CounterIdentityService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 証件で一意に当たった控えの電話・車牌（iPad の回填）。車号は身元の鍵にしない。
     * 複数当たれば何も返さない。
     */
    public java.util.Optional<ReturningProfile> returningProfile(
            Probe probe, Long selectedCustomerId, Long selectedContactId, boolean corporate) {
        if (corporate && selectedContactId == null) return java.util.Optional.empty();
        // 🔴 数える範囲（大王 2026-10-18 問答卡）: 個人の受付は会社の控え（担当者の行を含む）を数えない／
        //    法人の受付はその会社のその担当者の控えだけを見る。同じ人が個人でも会社の運転手でも控えられていると、
        //    以前はここが 2 件になって回填が出なかった
        List<DocumentRow> scoped = inScope(documentMatches(probe), selectedContactId, corporate);
        if (scoped.size() != 1) return java.util.Optional.empty();
        DocumentRow row = scoped.getFirst();
        if (selectedCustomerId != null && selectedCustomerId != row.customerId()) return java.util.Optional.empty();
        if (corporate) {
            if (!selectedContactId.equals(row.contactId())) return java.util.Optional.empty();
        } else if (row.contactId() != null || corporateCustomer(row)) {
            return java.util.Optional.empty();
        }
        String phone = corporate ? row.contactPhone() : row.customerPhone();
        if (!corporate && !row.documentTest() && blank(phone)) phone = historicalCollectedPhone(row.customerId(), probe);
        return java.util.Optional.of(new ReturningProfile(row.customerId(), row.contactId(), phone,
                corporate ? row.customerPhone() : null,
                row.plateRegion(), row.plateClass(), row.plateKana(), row.plateNo(),
                // 職業は個人だけ（法人の来店者には聞かない・大王 2026-09-26 12:0x）
                corporate ? null : row.occupation(),
                // 🔴 主档の住所も個人だけ。証件で一意に当たった老客にだけ出す（大王 2026-09-26 問答卡「带出上次的住址，客人可改」）。
                //    法人の担当者の行の住所は会社の所在地で、来店者本人の住所ではない
                corporate ? null : row.customerAddress()));
    }

    private static final ObjectMapper HISTORY_JSON = new ObjectMapper();

    /** Read only: never backfill old sessions or disclose history on attached/plate-assist paths. */
    private String historicalCollectedPhone(long customerId, Probe current) {
        List<Map<String, Object>> history = jdbc.queryForList(
                "SELECT s.submitted_json, s.identity_resolution, i.ocr_json "
                        + "FROM counter_sessions s JOIN customer_id_document_intake i ON i.id = s.intake_id "
                        + "JOIN customers c ON c.id = s.customer_id "
                        + "WHERE s.customer_id = ? AND i.attached_customer_id = s.customer_id "
                        + "AND i.attached_at IS NOT NULL AND i.side = 'FRONT' AND i.ocr_status = 'DONE' "
                        + "AND s.status = 'COMPLETED' AND s.collected_at IS NOT NULL AND s.signed_at IS NOT NULL "
                        + "AND NOT s.test_mode AND NOT c.is_test AND NOT i.is_test "
                        + "AND EXISTS (SELECT 1 FROM counter_signatures sig WHERE sig.session_id = s.id) "
                        + "ORDER BY s.collected_at DESC, s.id DESC", customerId);
        for (Map<String, Object> row : history) {
            try {
                var resolution = HISTORY_JSON.readTree((String) row.get("identity_resolution"));
                // An old ambiguous or malformed binding is not a trustworthy source.
                if (resolution == null || "AMBIGUOUS".equals(resolution.path("outcome").asText())) continue;
                String outcome = resolution.path("outcome").asText();
                if (!"ONE".equals(outcome) && !"NOT_FOUND".equals(outcome)) continue;
                if ("ONE".equals(outcome) && resolution.path("customerId").asLong(-1) != customerId) continue;
                var declared = HISTORY_JSON.readTree((String) row.get("submitted_json")).path("declared");
                if (!declared.isObject() || "CORPORATE".equals(declared.path("party").asText())) continue;
                var historicalProbe = IdDocumentOcrJson.probe(row.get("ocr_json"), null);
                if (!CounterDocumentMatch.sameDocumentForPhoneHistory(current, historicalProbe)) continue;
                String phone = declared.path("phone").isTextual() ? declared.path("phone").asText().strip() : null;
                if (!blank(phone)) return phone;
            } catch (Exception ignored) {
                // Broken historical JSON must not fail today's customer confirmation.
            }
        }
        return null;
    }

    /**
     * 🔴 PC が既に客を挂けた受付の回填（大王 2026-09-27 09:2x「第二次再也不需要了」）。
     *
     * <p>本番 09:18: 証件の控えが無い老客・同日 2 回目の客は {@link #returningProfile} の一意照合が
     * 成り立たず、電話も職業も空で出て客がまた打たされた。挂けてある客の主档から<b>電話と職業だけ</b>出す
     * （客が直せる）。住所・車牌は証件で一意に認めた客だけ（09-25・09-26 22:2x）なので出さない。</p>
     *
     * <p>出さないとき: 今回の証件が<b>別の人</b>を指す（一致した控えの中に挂けた人が居ない）／
     * 読みの生年月日が挂けた人の控えのどれとも違う（別人の電話を見せない）／
     * 個人の受付に法人が挂かっている（会社の電話を本人の電話として出さない）／法人で担当者が未選択。</p>
     */
    public java.util.Optional<ReturningProfile> attachedProfile(
            Probe probe, long customerId, Long contactId, boolean corporate) {
        if (corporate && contactId == null) return java.util.Optional.empty();
        if (probe != null && probe.hasMaterial()) {
            Map<String, DocumentRow> matches = documentMatches(probe);
            if (!matches.isEmpty() && !matches.containsKey(customerId + ":" + (corporate ? contactId : null))) {
                return java.util.Optional.empty();
            }
        }
        if (probe != null && probe.birthDate() != null) {
            List<LocalDate> births = jdbc.queryForList(
                    "SELECT id_birth_date FROM customer_id_documents WHERE customer_id = ? AND side = 'FRONT' "
                            + "AND id_birth_date IS NOT NULL AND contact_id IS NOT DISTINCT FROM ?",
                    LocalDate.class, customerId, corporate ? contactId : null);
            if (!births.isEmpty() && !births.contains(probe.birthDate())) return java.util.Optional.empty();
        }
        List<ReturningProfile> rows = jdbc.query(
                "SELECT c.phone, c.occupation, c.customer_kind, c.name, c.invoice_registration, cc.id AS contact_id, cc.phone AS contact_phone "
                        + "FROM customers c LEFT JOIN customer_contacts cc ON cc.id = ? AND cc.customer_id = c.id "
                        + "WHERE c.id = ? AND c.merged_into_customer_id IS NULL",
                (rs, n) -> {
                    boolean corporateCustomer = rs.getString("customer_kind") != null
                            ? "CORPORATE".equals(rs.getString("customer_kind"))
                            : CustomerCategoryResolver.resolve(rs.getString("name"), rs.getString("invoice_registration"))
                                    .category() == CustomerCategoryResolver.Category.CORPORATE;
                    if (corporate) {
                        // 担当者がこの会社の人でなければ出さない（別の会社の担当者の電話を混ぜない）
                        if (rs.getObject("contact_id") == null) return null;
                        return new ReturningProfile(customerId, contactId, rs.getString("contact_phone"),
                                rs.getString("phone"), null, null, null, null, null, null);
                    }
                    if (corporateCustomer) return null;
                    return new ReturningProfile(customerId, null, rs.getString("phone"), null,
                            null, null, null, null, rs.getString("occupation"), null);
                },
                contactId, customerId);
        return rows.stream().filter(java.util.Objects::nonNull).findFirst();
    }

    /** 同じ車号の候補の上限（1 つの車号を何十人も共有することは無い。多すぎる車号は補助しない） */
    private static final int PLATE_CANDIDATES_MAX = 20;

    /**
     * 🔴 <b>車号の補助</b>で老客の電話・職業を出す（大王 2026-09-27 14:1x）。判断は
     * {@link CounterDocumentMatch#samePersonByPlate}（純関数 1 か所）。
     *
     * <p>生年月日が読めない・控えが無い老客は {@link #returningProfile} に届かない。候補を<b>同じ車号の客</b>
     * （主档の車号か、過去の伝票の車号）に絞り、氏名＋住所で<b>1 人だけ</b>当たれば、その主档の<b>電話と職業だけ</b>を出す
     * （住所・車牌は証件の一意照合だけ・裁定 09-25/26）。出さないとき: 証件（生年月日＋氏名・番号）で当たる控えが在る
     * （そちらが正・別人を指しているかもしれない）／2 人以上当たる／法人。</p>
     */
    public java.util.Optional<ReturningProfile> plateAssistProfile(Probe probe, String plateNo) {
        if (probe == null || probe.names().isEmpty() || plateNo == null || plateNo.isBlank()) return java.util.Optional.empty();
        // 証件で当たる控えが在れば、そちらの規則が正（一意なら returningProfile が出す・別人なら出さない）。
        // 数える範囲は個人の受付と同じ —— 会社の控え（担当者の行を含む）では止めない（大王 2026-10-18・Codex #931 P2）
        if (probe.hasMaterial() && !inScope(documentMatches(probe), null, false).isEmpty()) return java.util.Optional.empty();
        String plate = plateNo.strip();
        List<Map<String, Object>> candidates = jdbc.queryForList(
                "SELECT c.id, c.name, c.address, c.phone, c.occupation, c.customer_kind, c.invoice_registration "
                        + "FROM customers c WHERE c.merged_into_customer_id IS NULL AND (c.plate_no = ? "
                        + "  OR EXISTS (SELECT 1 FROM slips s WHERE s.customer_id = c.id AND s.plate_no = ? AND s.status <> 'VOID')) "
                        + "ORDER BY c.id LIMIT " + (PLATE_CANDIDATES_MAX + 1),
                plate, plate);
        if (candidates.isEmpty() || candidates.size() > PLATE_CANDIDATES_MAX) return java.util.Optional.empty();
        ReturningProfile hit = null;
        for (Map<String, Object> c : candidates) {
            String kind = (String) c.get("customer_kind");
            boolean corporate = kind != null ? "CORPORATE".equals(kind)
                    : CustomerCategoryResolver.resolve((String) c.get("name"), (String) c.get("invoice_registration"))
                            .category() == CustomerCategoryResolver.Category.CORPORATE;
            if (corporate) continue;
            long id = ((Number) c.get("id")).longValue();
            List<CounterDocumentMatch.Stored> docs = new java.util.ArrayList<>();
            List<LocalDate> births = new java.util.ArrayList<>();
            List<String> names = new java.util.ArrayList<>();
            List<String> addresses = new java.util.ArrayList<>();
            names.add((String) c.get("name"));
            addresses.add((String) c.get("address"));
            jdbc.query("SELECT id_name, id_address, id_birth_date, doc_no, doc_type FROM customer_id_documents "
                            + "WHERE customer_id = ? AND side = 'FRONT' AND contact_id IS NULL",
                    rs -> {
                        docs.add(new CounterDocumentMatch.Stored(rs.getString("id_name"), rs.getString("id_address"),
                                rs.getString("doc_no"), rs.getString("doc_type")));
                        names.add(rs.getString("id_name"));
                        addresses.add(rs.getString("id_address"));
                        LocalDate birth = rs.getObject("id_birth_date", LocalDate.class);
                        if (birth != null) births.add(birth);
                    }, id);
            var candidate = new CounterDocumentMatch.PlateCandidate(names, addresses, births, docs);
            if (!CounterDocumentMatch.samePersonByPlate(probe, candidate)) continue;
            if (hit != null) return java.util.Optional.empty();   // 2 人目 —— 機械は 1 人を選ばない
            hit = new ReturningProfile(id, null, (String) c.get("phone"), null,
                    null, null, null, null, (String) c.get("occupation"), null);
        }
        return java.util.Optional.ofNullable(hit);
    }

    public record CompanyContact(long id, String phone) {}

    /**
     * Scan match inside the chosen company only. Never return a roster or another driver's phone.
     *
     * <p>🔴 2026-10-31（司機管理 V12）: 名簿の認人を 1 つの口径にした。以前は「この人に挂かった写し」だけで引き、
     * 名簿に同じ氏名＋生年月日の人が居ても写しが無ければ新しい行を作っていた（本番 Cools で 3 人×2 行）。
     * ① 写しで当たればそれ（合併で吸収された行の写しは残った方へ読み替え）② 当たらなければ名簿を
     * {@link CorporateContactDecision#decide}（受付後の記録 {@code CorporateContactRecorder} と同じ判断）で引く。
     * 複数行が同じ人なら止めずに {@link CorporateContactDecision#prefer} で決め打つ（重複は画面で合併する）。</p>
     */
    public java.util.Optional<CompanyContact> companyContact(Probe probe, long companyId) {
        if (probe == null) return java.util.Optional.empty();
        List<Long> ids = documentMatches(probe).values().stream()
                .filter(r -> r.customerId() == companyId && r.contactId() != null)
                .map(DocumentRow::contactId).distinct().toList();
        if (ids.isEmpty()) ids = rosterMatches(probe, companyId);
        if (ids.isEmpty()) return java.util.Optional.empty();
        long chosen = ids.size() == 1 ? ids.getFirst() : CorporateContactDecision.prefer(seen(ids));
        String phone = jdbc.queryForObject("SELECT phone FROM customer_contacts WHERE id = ?", String.class, chosen);
        return java.util.Optional.of(new CompanyContact(chosen, phone));
    }

    /** 名簿（合併で吸収された行を除く・収起した行は含む＝また来たら戻す）を氏名＋生年月日で引く */
    private List<Long> rosterMatches(Probe probe, long companyId) {
        if (probe.names() == null || probe.names().isEmpty()) return List.of();
        List<Existing> roster = jdbc.query(
                "SELECT id, name, birth_date FROM customer_contacts WHERE customer_id = ? AND merged_into_contact_id IS NULL ORDER BY id",
                (rs, n) -> new Existing(rs.getLong("id"), rs.getString("name"), rs.getObject("birth_date", LocalDate.class)),
                companyId);
        if (roster.isEmpty()) return List.of();
        for (String name : probe.names()) {
            var decision = CorporateContactDecision.decide(true, name, probe.birthDate(), roster);
            if (decision.action() == CorporateContactDecision.Action.MATCH) return List.of(decision.contactId());
            if (decision.action() == CorporateContactDecision.Action.AMBIGUOUS) {
                // 生年月日が両方あって違う行は同姓同名の別人 —— 決め打ちの候補にも入れない
                var sameBirth = roster.stream().filter(e -> decision.candidates().contains(e.contactId())
                        && (probe.birthDate() == null || e.birthDate() == null || probe.birthDate().equals(e.birthDate())))
                        .map(Existing::contactId).toList();
                if (!sameBirth.isEmpty()) return sameBirth;
            }
        }
        return List.of();
    }

    private List<CorporateContactDecision.Seen> seen(List<Long> ids) {
        return jdbc.query("SELECT cc.id, cc.hidden_at IS NOT NULL AS hidden, "
                        + "(SELECT max(s.transaction_date)::date FROM slips s WHERE s.visitor_contact_id = cc.id AND s.status <> 'VOID') AS last_visit "
                        + "FROM customer_contacts cc WHERE cc.id IN (" + String.join(",", java.util.Collections.nCopies(ids.size(), "?")) + ")",
                (rs, n) -> new CorporateContactDecision.Seen(rs.getLong("id"), rs.getBoolean("hidden"),
                        rs.getObject("last_visit", LocalDate.class)),
                ids.toArray());
    }

    /** The later PC binding must use exactly the same identity rule as the iPad prefill. */
    public Resolution resolveDocument(Probe probe, Long selectedContactId, boolean corporate) {
        if (probe == null) {
            return new Resolution(CounterIdentityMatch.Outcome.AMBIGUOUS, null,
                    List.of(), List.of(), "証明書情報を取得できていません");
        }
        if (probe.birthDate() == null) {
            return new Resolution(CounterIdentityMatch.Outcome.AMBIGUOUS, null,
                    List.of(), List.of(), "証明書の生年月日を読み取れていません");
        }
        if (!probe.hasMaterial()) {
            return new Resolution(CounterIdentityMatch.Outcome.AMBIGUOUS, null,
                    List.of(), List.of(), "照合に使える氏名または番号を確認できていません");
        }
        if (corporate && selectedContactId == null) {
            return new Resolution(CounterIdentityMatch.Outcome.AMBIGUOUS, null,
                    List.of(), List.of(), "会社の担当者が選ばれていません");
        }
        Map<String, DocumentRow> matches = documentMatches(probe);
        List<DocumentRow> eligible = matches.values().stream().filter(r -> corporate
                ? selectedContactId.equals(r.contactId())
                : r.contactId() == null && !corporateCustomer(r)).toList();
        if (eligible.isEmpty()) {
            return new Resolution(CounterIdentityMatch.Outcome.NOT_FOUND, null,
                    List.of(), List.of(), "証明書の生年月日が一致し、番号・氏名・住所でも当たる控えが無い");
        }
        // 一意の判断も同じ範囲で（会社の担当者の控えは個人の受付の「別の候補」にしない・大王 2026-10-18）
        if (inScope(matches, selectedContactId, corporate).size() == 1 && eligible.size() == 1) {
            return new Resolution(CounterIdentityMatch.Outcome.ONE, eligible.getFirst().customerId(),
                    List.of(), List.of(), "証明書の生年月日が一致し、番号・氏名・住所のどれかで当たった");
        }
        return new Resolution(CounterIdentityMatch.Outcome.AMBIGUOUS, null,
                eligible.stream().map(DocumentRow::customerId).distinct().toList(), List.of(),
                "証明書で当たる控えが複数ある");
    }

    public record AutomaticMatch(long customerId, String masterName, String basis) {}
    /**
     * @param legacyPossibleIds possibleIds のうち<b>証件の控えを持たない旧い主档の氏名だけの当たり</b>（控えの番号・住所・生年月日の食い違いではない）。
     *                          死路回避（大王 2026-10-08）でだけ使う。旧い呼び出しは空。
     */
    public record AutomaticEvidence(List<AutomaticMatch> matches, List<Long> possibleIds, boolean truncated, List<Long> legacyPossibleIds) {
        public AutomaticEvidence(List<AutomaticMatch> matches, List<Long> possibleIds, boolean truncated) {
            this(matches, possibleIds, truncated, List.of());
        }
    }

    /** Detailed, scope-separated evidence for transactional automatic resolution. Old prefill APIs stay unchanged. */
    public AutomaticEvidence automaticEvidence(Probe probe, String plateNo, boolean testMode) {
        if (probe==null || !probe.hasMaterial()) return new AutomaticEvidence(List.of(),List.of(),false);
        boolean vehicle=plateNo!=null && !plateNo.isBlank() && !"0".equals(plateNo.trim());
        var matches=new LinkedHashMap<Long,AutomaticMatch>();
        var possible=new java.util.LinkedHashSet<Long>();
        String documentNumber=CounterDocumentMatch.stableDocumentNumber(probe);
        var documents=jdbc.queryForList("SELECT c.id,c.name,c.customer_kind,c.invoice_registration,d.contact_id,"
                + "d.id_name,d.id_address,d.id_birth_date,d.doc_no,d.doc_type,d.ocr_status "
                + "FROM customer_id_documents d JOIN customers c ON c.id=d.customer_id "
                + "WHERE c.merged_into_customer_id IS NULL AND c.is_test=? AND d.is_test=? AND d.side='FRONT' "
                + "AND (d.id_birth_date=? OR (? AND c.plate_no=?) OR (CAST(? AS VARCHAR) IS NOT NULL AND "
                + "left(regexp_replace(translate(upper(d.doc_no),'０１２３４５６７８９ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺ','0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'),'[^0-9A-Z]','','g'),length(CAST(? AS VARCHAR)))=?)) "
                + "ORDER BY c.id,d.id LIMIT 201",
                testMode,testMode,probe.birthDate(),vehicle,plateNo,documentNumber,documentNumber,documentNumber);
        boolean truncated=documents.size()>200;
        for (var row:documents) {
            long id=((Number)row.get("id")).longValue();
            String name=(String)row.get("id_name");
            var stored=new CounterDocumentMatch.Stored(name,(String)row.get("id_address"),(String)row.get("doc_no"),(String)row.get("doc_type"));
            boolean birthday=row.get("id_birth_date") instanceof java.sql.Date date && date.toLocalDate().equals(probe.birthDate());
            var basis=CounterDocumentMatch.match(probe,stored);
            boolean corporateCustomer=CustomerCategoryResolver.isCorporate((String)row.get("customer_kind"),(String)row.get("name"),(String)row.get("invoice_registration"));
            /* 🔴 会社の控え（担当者の行を含む）は個人の認人の候補に数えない（大王 2026-10-18 問答卡・B 報告の問題 1）。
               数えると、以前は個人で来ていた客が一度会社の運転手として控えられただけで「不確かな候補」になり、自動で認められず回填も消えた。
               法人の客は PC の「この方」でも選べない（COUNTER_IDENTITY_SAME_CONFLICT）ので、候補に並べても押せない。
               法人の受付はここを通らない（担当者は companyContact がその会社の中だけで探す） */
            if (corporateCustomer) continue;
            boolean personal=row.get("contact_id")==null;
            if (birthday && basis.isPresent() && personal && "DONE".equals(row.get("ocr_status")))
                matches.put(id,new AutomaticMatch(id,(String)row.get("name"),basis.get().name()));
            else if (basis.isPresent() || probe.names().stream().anyMatch(n -> CounterDocumentMatch.legacyNameCompatible(name,n)
                    || CounterDocumentMatch.legacyNameCompatible((String)row.get("name"),n))) possible.add(id);
        }
        // A no-document surname/vehicle hint is not absence of a customer. Never silently duplicate it.
        var legacy=jdbc.queryForList("SELECT id,name,address,birth_date,customer_kind,invoice_registration "
                + "FROM customers WHERE merged_into_customer_id IS NULL AND is_test=? "
                + "AND (birth_date=? OR regexp_replace(translate(name,'():','（）：'),'[[:space:]　]','','g')=? "
                + "OR (? AND (plate_no=? OR EXISTS (SELECT 1 FROM slips s WHERE s.customer_id=customers.id AND s.plate_no=? AND s.status<>'VOID')))) "
                + "AND NOT EXISTS (SELECT 1 FROM customer_id_documents d WHERE d.customer_id=customers.id AND d.side='FRONT' AND d.contact_id IS NULL) "
                + "ORDER BY id LIMIT 201",testMode,probe.birthDate(),JapaneseNameNormalizer.identityKey(probe.names().isEmpty() ? null : probe.names().getFirst()),vehicle,plateNo,plateNo);
        truncated|=legacy.size()>200;
        var documentPossible=new java.util.LinkedHashSet<Long>(possible);
        var legacyOnly=new java.util.LinkedHashSet<Long>();
        for (var row:legacy) {
            if (CustomerCategoryResolver.isCorporate((String)row.get("customer_kind"),(String)row.get("name"),(String)row.get("invoice_registration"))) continue;
            String name=(String)row.get("name");
            if (probe.names().stream().anyMatch(n -> CounterDocumentMatch.legacyNameCompatible(name,n))) {
                long id=((Number)row.get("id")).longValue();
                possible.add(id);
                if (!documentPossible.contains(id)) legacyOnly.add(id);
            }
        }
        possible.removeAll(matches.keySet());
        legacyOnly.removeAll(matches.keySet());
        return new AutomaticEvidence(List.copyOf(matches.values()),List.copyOf(possible),truncated,List.copyOf(legacyOnly));
    }

    /**
     * 判断は 1 か所（iPad の回填と PC の認人が同じ規則を使う）。生年月日で SQL を絞り（必要条件）、
     * 残りの判断は {@link CounterDocumentMatch#match}。
     */
    private Map<String, DocumentRow> documentMatches(Probe probe) {
        if (probe == null || !probe.hasMaterial()) return Map.of();
        List<DocumentRow> rows = jdbc.query(
                "SELECT c.id AS customer_id, COALESCE(cd.merged_into_contact_id, d.contact_id) AS contact_id, d.id_name, d.id_address, d.doc_no, d.doc_type, "
                        + "c.customer_kind, c.name AS customer_name, c.invoice_registration, "
                        + "c.phone AS customer_phone, cc.phone AS contact_phone, d.is_test AS document_test, "
                        + "c.plate_region, c.plate_class, c.plate_kana, c.plate_no, c.occupation, c.address AS customer_address "
                        + "FROM customer_id_documents d JOIN customers c ON c.id = d.customer_id "
                        // 合併で吸収された行の写しは残った方の人として引く（V189・吸収の連鎖は合併のときに平らにしてある）
                        + "LEFT JOIN customer_contacts cd ON cd.id = d.contact_id AND cd.customer_id = c.id "
                        + "LEFT JOIN customer_contacts cc ON cc.id = COALESCE(cd.merged_into_contact_id, cd.id) "
                        + "WHERE d.side = 'FRONT' AND c.merged_into_customer_id IS NULL "
                        + "AND d.id_birth_date = ?",
                (rs, n) -> new DocumentRow(rs.getLong("customer_id"),
                        (Long) rs.getObject("contact_id"), rs.getString("id_name"),
                        rs.getString("id_address"), rs.getString("doc_no"), rs.getString("doc_type"),
                        rs.getString("customer_kind"),
                        rs.getString("customer_name"), rs.getString("invoice_registration"),
                        rs.getString("customer_phone"), rs.getString("contact_phone"),
                        rs.getString("plate_region"), rs.getString("plate_class"),
                        rs.getString("plate_kana"), rs.getString("plate_no"), rs.getString("occupation"),
                        rs.getString("customer_address"), rs.getBoolean("document_test")),
                probe.birthDate());
        Map<String, DocumentRow> matches = new LinkedHashMap<>();
        for (DocumentRow row : rows) {
            var stored = new CounterDocumentMatch.Stored(row.name(), row.address(), row.docNo(), row.docType());
            if (CounterDocumentMatch.match(probe, stored).isEmpty()) continue;
            matches.put(row.customerId() + ":" + row.contactId(), row);
        }
        return matches;
    }


    /** 照合の範囲: 法人の受付は選ばれた担当者の控えだけ、個人の受付は会社の控えを除いた全部（個人の客に付いた担当者の行は従来どおり数える） */
    private static List<DocumentRow> inScope(Map<String, DocumentRow> matches, Long selectedContactId, boolean corporate) {
        return matches.values().stream().filter(r -> corporate
                ? r.contactId() != null && r.contactId().equals(selectedContactId)
                : !corporateCustomer(r)).toList();
    }

    private static boolean corporateCustomer(DocumentRow row) {
        if (row.customerKind() != null) return "CORPORATE".equals(row.customerKind());
        return CustomerCategoryResolver.resolve(row.customerName(), row.invoiceRegistration()).category()
                == CustomerCategoryResolver.Category.CORPORATE;
    }

    /**
     * Legacy birth-date lookup retained for comparison tests; the live counter uses resolveDocument.
     * @param declaredName 客が iPad で確かめた氏名
     * @param declaredBirth 同じく生年月日。読めていなければ {@code null}（自動では決めない）
     * @param plateNo 操作員が入れた車号。過渡期の手がかり用。無ければ {@code null}
     */
    public Resolution resolve(String declaredName, LocalDate declaredBirth, String plateNo) {
        String key = JapaneseNameNormalizer.identityKey(declaredName);
        List<Candidate> byIdentity = (key.isEmpty() || declaredBirth == null)
                ? List.of()
                : jdbc.query(
                        /* 🔴 JOIN ではなく EXISTS —— SQL_NORMALIZED_NAME は `translate(name, …)` と
                           <b>別名を持たない</b>ので、JOIN の中に置くと相手の表に name 列が生えた日に
                           曖昧参照で落ちる。customers だけの作用域に閉じ込めておく。 */
                        "SELECT id, name, birth_date FROM customers "
                                + "WHERE merged_into_customer_id IS NULL "
                                + "  AND " + JapaneseNameNormalizer.SQL_NORMALIZED_NAME + " = ? "
                                + "  AND EXISTS (SELECT 1 FROM customer_id_documents d "
                                + "              WHERE d.customer_id = customers.id AND d.id_birth_date = ?) "
                                + "ORDER BY id",
                        (rs, n) -> new Candidate(rs.getLong("id"), rs.getString("name"),
                                rs.getObject("birth_date", LocalDate.class)),
                        JapaneseNameNormalizer.matchKey(declaredName), declaredBirth);

        List<Candidate> byPlate = blank(plateNo)
                ? List.of()
                : jdbc.query(
                        "SELECT id, name, birth_date FROM customers "
                                + "WHERE merged_into_customer_id IS NULL AND plate_no = ? "
                                + "ORDER BY id",
                        (rs, n) -> new Candidate(rs.getLong("id"), rs.getString("name"),
                                rs.getObject("birth_date", LocalDate.class)),
                        plateNo.trim());

        return CounterIdentityMatch.resolve(declaredName, declaredBirth, byIdentity, byPlate);
    }

    private static boolean blank(String s) {
        return s == null || s.trim().isEmpty();
    }
}
