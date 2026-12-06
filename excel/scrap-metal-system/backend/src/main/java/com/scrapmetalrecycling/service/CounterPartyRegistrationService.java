package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.util.CounterDocumentMatch;
import com.scrapmetalrecycling.util.CounterIdentityCheck;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.InvoiceRegistrationNormalizer;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import com.scrapmetalrecycling.util.IdDocumentOcrJson;
import com.scrapmetalrecycling.dto.CustomerDocumentResolution;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.BooleanSupplier;

/** The transaction company is assigned by PC; documents identify its visiting person. */
@Service
public class CounterPartyRegistrationService {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private final JdbcTemplate jdbc;
    private final CustomerDocumentResolutionService documentResolution;

    public CounterPartyRegistrationService(JdbcTemplate jdbc) {this(jdbc,null);}
    @Autowired
    public CounterPartyRegistrationService(JdbcTemplate jdbc, CustomerDocumentResolutionService documentResolution) {
        this.jdbc=jdbc;this.documentResolution=documentResolution;
    }

    public CustomerDocumentResolution resolveDocument(UUID deviceId, CustomerDocumentResolution.Request request) {
        if (documentResolution==null) throw new IllegalStateException("証明書の引き当てを利用できません");
        return documentResolution.resolve(deviceId,request);
    }

    /** 客が OCR で「法人」を選んだが、この受付にまだ会社が無い（PC が会社を指定するまで進めない）。OCR はこれを見て再送をやめる */
    public static final String COMPANY_SELECTION_REQUIRED = "COMPANY_SELECTION_REQUIRED";
    /** PC からの会社指定を受け付けられない形。出口は従来どおり「取消して会社を挂けて再派単」 */
    public static final String PC_COMPANY_NOT_ASSIGNABLE = "COUNTER_PC_COMPANY_NOT_ASSIGNABLE";
    /** display_json の監査キー（誰がいつ会社を指定したか）。サーバーだけが書く —— PC の明細送信では消えず偽れない */
    public static final String PC_COMPANY_ASSIGNMENT = "pcCompanyAssignment";

    /**
     * 🔴 PC が「法人」を選んだ受付へ会社を指定する（2026-10-10 P0・死路の出口）。
     *
     * <p>派単時に会社を挂けず、客が OCR で「法人」を選ぶと、OCR は会社が来るまで進めない。ところが pcCustomerId は
     * 派単時にしか書かれず、PC の顧客欄で会社を選んでも受付へ届かなかった（出口は取消→再派単→証件の読み直しだけ）。
     * ここでは<b>会社がまだ無い受付だけ</b>に会社を入れる（既に在る会社の付け替えは別の取捨・ここではしない）。
     * 会社の詳細・担当者の引き当ては既存の {@link #select} を通す（指定した会社の名簿で引き直す）。
     * 主档・証件の帰属は書かない。誰がいつ指定したかを受付に残す。</p>
     */
    @Transactional
    public State assignPcCompany(UUID sessionId, String pcTabKey, long companyId, String operatorName) {
        return assignPcCompany(sessionId, pcTabKey, companyId, operatorName, null);
    }

    /** 監査の出どころ（PC が顧客欄で選んだときは無し）。受付が会社待ちのとき PC が自動で決めた形だけ */
    public static final String SOURCE_AUTO_MATCHED = "AUTO_MATCHED";
    public static final String SOURCE_AUTO_CREATED = "AUTO_CREATED";

    /**
     * @param source 監査に残す出どころ（{@link #SOURCE_AUTO_CREATED} ＝ 受付が会社待ちのとき PC が新しい会社を自動建档して指定）。
     *               {@code null} は従来どおり（操作員が顧客欄で選んだ）
     */
    @Transactional
    public State assignPcCompany(UUID sessionId, String pcTabKey, long companyId, String operatorName, String source) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE", sessionId);
        Map<String, Object> row = rows.isEmpty() ? null : rows.getFirst();
        return assignLocked(sessionId, row, pcTabKey, companyId, operatorName, source, 0);
    }

    private State assignLocked(UUID sessionId, Map<String, Object> row, String pcTabKey, long companyId, String operatorName,
                               String source, int sameNameCount) {
        String blocker = pcCompanyAssignBlocker(row, pcTabKey, companyId);
        if (blocker != null)
            throw new CustomerIdDocumentService.IdDocumentException(org.springframework.http.HttpStatus.CONFLICT, PC_COMPANY_NOT_ASSIGNABLE, blocker);
        ObjectNode display = object(row.get("display_json"));
        ObjectNode audit = JSON.createObjectNode().put("companyId", companyId)
                .put("by", operatorName == null ? "" : operatorName).put("at", LocalDateTime.now(JST).toString());
        if (source != null) audit.put("source", source);
        if (sameNameCount > 1) audit.put("sameNameCount", sameNameCount);
        JsonNode previous = display.path(PC_COMPANY_ASSIGNMENT);
        if (!previous.isMissingNode() && previous.isObject()) audit.set("replaced", previous.deepCopy());
        display.put("pcCustomerId", companyId);
        display.set(PC_COMPANY_ASSIGNMENT, audit);
        jdbc.update("UPDATE counter_sessions SET display_json=?, updated_at=? WHERE id=?", display.toString(), LocalDateTime.now(JST), sessionId);
        return select(sessionId, (UUID) row.get("device_id"), new Selection("CORPORATE", companyId, null, null, null));
    }

    public record AutoAssignResult(String outcome, Long customerId, int sameNameCount, State state) {
        public static final String ASSIGNED = "ASSIGNED", NONE = "NONE", ALREADY = "ALREADY";
    }

    /**
     * 🔴 大王 2026-10-10（総司令転達）: 客が OCR で「法人」を選んで会社を待っている受付で、PC の顧客欄に会社名だけが
     * 手で入っている（顧客は未選択）なら、押させずに PC が自動で会社を決める。ここはその前半 —— 同じ会社が既に在れば指定する。
     *
     * <ul>
     *   <li>同じ名前（{@link JapaneseNameNormalizer#SQL_NORMALIZED_NAME} の照合キー・法人格は外さない／互いに換算しない）か
     *       同じ登録番号の、<b>法人</b>（統一の判定）・未統合・営業の受付ならテストでない顧客を探す。</li>
     *   <li>1 件ならそれ、複数なら<b>番号の最小</b>（監査に「同名 N 件」）。0 件なら何も書かずに {@code NONE} ——
     *       PC は通常の顧客作成（CustomerService）で会社を作り、{@link #SOURCE_AUTO_CREATED} で指定する。</li>
     *   <li>冪等: この受付に既に会社の指定があれば何もせず {@code ALREADY}（連打・再描画で二重に決めない）。</li>
     *   <li>可否は {@link #pcCompanyAssignBlocker} の 1 か所（会社待ちでない・署名後・別タブ…は従来どおり 409）。</li>
     * </ul>
     */
    /** 会社名の照合キー（括弧の全半角と空白だけを揃える・法人格は外さない／換算しない —— 総司令 10-10・A 審②）。SQL 側は {@link #SQL_COMPANY_KEY} */
    static String companyKey(String name) {
        String key = JapaneseNameNormalizer.matchKey(name);
        return key == null ? null : key.replace(" ", "").replace("　", "");
    }
    static final String SQL_COMPANY_KEY = "replace(replace(" + JapaneseNameNormalizer.SQL_NORMALIZED_NAME + ", ' ', ''), '　', '')";

    @Transactional
    public AutoAssignResult autoAssignPcCompany(UUID sessionId, String pcTabKey, String name, String invoiceRegistration, String operatorName) {
        String key = companyKey(name);
        if (key == null || key.isBlank()) throw new IllegalArgumentException("会社名を入力してください");
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE", sessionId);
        Map<String, Object> row = rows.isEmpty() ? null : rows.getFirst();
        if (row != null && pcCustomerId(row, object(row.get("display_json"))) != null && Objects.equals(pcTabKey, row.get("pc_tab_key")))
            return new AutoAssignResult(AutoAssignResult.ALREADY, pcCustomerId(row, object(row.get("display_json"))), 0, null);
        // 可否は会社を決める前にも見る（会社待ちでない受付で探しも建てもしない）。会社そのものの可否は指定時にもう一度
        String early = receptionAssignBlocker(row, pcTabKey, -1L);
        if (early != null)
            throw new CustomerIdDocumentService.IdDocumentException(org.springframework.http.HttpStatus.CONFLICT, PC_COMPANY_NOT_ASSIGNABLE, early);
        String registration = invoiceRegistration == null ? null : InvoiceRegistrationNormalizer.normalize(invoiceRegistration);
        boolean byRegistration = registration != null && InvoiceRegistrationNormalizer.isValid(registration);
        List<Long> same = jdbc.queryForList("SELECT id,name,customer_kind,invoice_registration FROM customers "
                        + "WHERE merged_into_customer_id IS NULL AND (NOT is_test OR ?) AND (" + SQL_COMPANY_KEY + " = ?"
                        + (byRegistration ? " OR invoice_registration = ?" : "") + ") ORDER BY id",
                byRegistration ? new Object[]{Boolean.TRUE.equals(row.get("test_mode")), key, registration}
                        : new Object[]{Boolean.TRUE.equals(row.get("test_mode")), key}).stream()
                .filter(c -> CustomerCategoryResolver.isCorporate((String) c.get("customer_kind"), (String) c.get("name"), (String) c.get("invoice_registration")))
                .map(c -> ((Number) c.get("id")).longValue()).toList();
        if (same.isEmpty()) return new AutoAssignResult(AutoAssignResult.NONE, null, 0, null);
        State state = assignLocked(sessionId, row, pcTabKey, same.getFirst(), operatorName, SOURCE_AUTO_MATCHED, same.size());
        return new AutoAssignResult(AutoAssignResult.ASSIGNED, same.getFirst(), same.size(), state);
    }

    /** 客が OCR で「法人」を選び、会社も PC の指定も無い（PC へ「会社を選んでください」と出す元）。可否の最終判断は {@link #pcCompanyAssignBlocker} */
    public static boolean awaitingPcCompany(JsonNode display) {
        JsonNode selection = display.path("partySelection");
        return "CORPORATE".equals(selection.path("kind").asText()) && selection.path("companySelectionRequired").asBoolean()
                && (!display.has("pcCustomerId") || display.get("pcCustomerId").isNull());
    }

    /** 会社待ちの拒否（400 のまま・業務 code 付き）。OCR は同じ申告の再送をやめ「係員が会社を指定するまで」と待つ */
    private static CustomerIdDocumentService.IdDocumentException companySelectionRequired() {
        return new CustomerIdDocumentService.IdDocumentException(org.springframework.http.HttpStatus.BAD_REQUEST,
                COMPANY_SELECTION_REQUIRED, "係員が会社を指定するまでお待ちください");
    }

    /**
     * PC が会社を指定してよいか —— 判定はここ 1 か所。null なら可、理由の文があれば不可。
     * 進行中・この開単タブの受付・快速署名でも販売でもない・署名／同意／収下／伝票の前・客が「法人」を選び会社がまだ無い・
     * 相手が統一の判定で法人・統合されていない・営業の受付ならテストの顧客でない（テストの受付は営業の顧客も可 ＝ 派単時と同じ規則）。
     */
    String pcCompanyAssignBlocker(Map<String, Object> row, String pcTabKey, long companyId) {
        String reception = receptionAssignBlocker(row, pcTabKey, companyId);
        if (reception != null) return reception;
        Map<String, Object> probe = new java.util.HashMap<>(row);
        probe.put("display_json", object(row.get("display_json")).deepCopy().put("pcCustomerId", companyId).toString());
        if (pcCompany(probe) == null) return "この顧客は会社として指定できません（法人でない・統合済み・テスト区分が違う）";
        return null;
    }

    /** 受付の側の可否（会社そのものの可否は {@link #pcCompanyAssignBlocker} の後半）。null なら可 */
    String receptionAssignBlocker(Map<String, Object> row, String pcTabKey, long companyId) {
        if (row == null || !"IN_PROGRESS".equals(row.get("status"))
                || !(row.get("expires_at") instanceof java.sql.Timestamp exp && exp.toLocalDateTime().isAfter(LocalDateTime.now(JST))))
            return "この受付はすでに終了しています。取消して会社を指定し、受付し直してください";
        if (pcTabKey == null || !pcTabKey.equals(row.get("pc_tab_key"))) return "この受付は別の開単タブのものです";
        if (CounterQuickVisitService.QUICK.equals(row.get("reception_mode"))) return "快速署名の受付には会社を指定できません";
        ObjectNode display = object(row.get("display_json"));
        if ("SALE".equals(display.path("mode").asText())) return "販売の受付には会社を指定できません";
        if (row.get("signed_at") != null || row.get("consent_agreed_at") != null || row.get("collected_at") != null || row.get("slip_id") != null)
            return "署名後は会社を指定できません";
        JsonNode selection = display.path("partySelection");
        // 自動で決めた同名の会社（AUTO_MATCHED）だけは、署名前なら別の会社へ選び直せる（同名の別会社が実在する・A 審③）
        boolean autoMatchedReplace = SOURCE_AUTO_MATCHED.equals(display.path(PC_COMPANY_ASSIGNMENT).path("source").asText())
                && "CORPORATE".equals(selection.path("kind").asText())
                && !Objects.equals(pcCustomerId(row, display), companyId);
        if (!autoMatchedReplace && (!"CORPORATE".equals(selection.path("kind").asText()) || !selection.path("companySelectionRequired").asBoolean()))
            return "お客様が OCR で「法人」を選んで会社を待っている受付ではありません";
        if (!autoMatchedReplace && pcCustomerId(row, display) != null) return "この受付には既に PC の指定があります。付け替えはできません";
        return null;
    }

    public record Company(Long id, String name, String address, String phone) {}
    public record Selection(String kind, Long companyId, String name, String address, String phone) {}
    /**
     * @param signed 🔴 署名が生きている（署名・収下済みで印刷前・この応答で無効にしていない）。平板はこれが真なら
     *               署名し直さずに明細へ戻る（内容が同じ確定・2026-10-14）
     */
    public record State(List<Company> companies, JsonNode selection, JsonNode declared, String displayJson, boolean signed) {
        public State(List<Company> companies, JsonNode selection, JsonNode declared, String displayJson) {
            this(companies, selection, declared, displayJson, false);
        }
    }

    @Transactional(readOnly = true)
    public State state(UUID sessionId, UUID deviceId) {
        CounterSessionService.requirePurchaseMode(jdbc, sessionId, deviceId);
        Map<String, Object> row = live(sessionId, deviceId, false);
        if (row.get("intake_id") == null) {
            ObjectNode display = object(row.get("display_json"));
            // 客が書く道、または操作員が転記を渡し済み（版の印あり）の代理入力の道だけ。🔴 転記済みを断ると iPad が申告を
            // 読み戻せず、客の確認の顔で住所・電話が空になる（2026-10-10 実ブラウザで発見）。転記の前は従来どおり断る（待ちの顔）
            String route = display.path("idExitRoute").asText();
            boolean transcribed = "OPERATOR_INPUT".equals(route)
                    && display.path("operatorTranscription").path("version").isTextual()
                    && !display.path("operatorTranscription").path("version").asText().isBlank();
            if (!"CUSTOMER_INPUT".equals(route) && !transcribed
                    && !com.scrapmetalrecycling.util.CounterIdentityCheck.withoutDocument(null, display))
                throw new IllegalArgumentException("証明書を読み取ってください");
            JsonNode declared = object(row.get("submitted_json")).path("declared");
            ObjectNode selection = JSON.createObjectNode();
            selection.put("kind", "SOLE_PROPRIETOR".equals(declared.path("registrationKind").asText())
                    ? "SOLE_PROPRIETOR" : "CORPORATE".equals(display.path("partyKind").asText()) ? "CORPORATE" : "INDIVIDUAL");
            // 現在の受付の申告を復元するだけ。証件照合・取引先核验・署名を作らない。
            return new State(companies(row), selection, declared, display.toString());
        }
        intakeOcr(row);
        return state(row);
    }

    private State state(Map<String, Object> row) {
        ObjectNode display = object(row.get("display_json"));
        return new State(companies(row),
                display.path("partySelection"), display.path("partySelection").path("confirmed").asBoolean()
                        ? object(row.get("submitted_json")).path("declared") : JSON.missingNode(), display.toString(),
                row.get("id") != null && CounterSignatureRevision.touched(jdbc, row) && !CounterSignatureRevision.attached(jdbc, row));
    }

    /** No master writes on selection or typing. The current intake survives a change of party. */
    @Transactional
    public State select(UUID sessionId, UUID deviceId, Selection request) {
        return select(sessionId,deviceId,request,null);
    }
    @Transactional
    public State select(UUID sessionId,UUID deviceId,Selection request,String operatorDocumentChoiceVersion) {
        CounterSessionService.requirePurchaseMode(jdbc, sessionId, deviceId);
        Map<String, Object> row = live(sessionId, deviceId, true);
        CounterDocumentCustomerChoiceService.requireAgentSource(jdbc,row,operatorDocumentChoiceVersion,false);
        CounterDocumentCustomerChoiceService.requireChoiceProfileEditable(jdbc,row,true);
        if (request == null || request.kind() == null || !List.of("INDIVIDUAL", "CORPORATE", "SOLE_PROPRIETOR").contains(request.kind()))
            throw new IllegalArgumentException("登録形式を選んでください");
        /* 🔴 署名後に確認頁へ戻って同じ形式を押し直しただけなら何も変えない（署名を無効にしない）。
           形式を変えたら前の署名を無効にして署名し直し（大王 2026-10-14 23:20・A 審査） */
        if (CounterSignatureRevision.touched(jdbc, row) && !CounterSignatureRevision.attached(jdbc, row)
                && request.kind().equals(object(row.get("display_json")).path("partySelection").path("kind").asText()))
            return state(row);
        requireEditable(row, null);
        ObjectNode display = object(row.get("display_json"));
        ObjectNode previous = object(display.path("partySelection"));
        if(display.hasNonNull(CounterDocumentCustomerChoiceService.VERSION)
                && ("CORPORATE".equals(request.kind()) || "CORPORATE".equals(previous.path("kind").asText())))
            throw new CustomerIdDocumentService.IdDocumentException(org.springframework.http.HttpStatus.CONFLICT,
                    "COUNTER_DOCUMENT_CHOICE_CHANGED","現在の個人指定を会社の受付へ変更できません");
        Long pcCustomerId = pcCustomerId(row, display);
        ObjectNode selection = JSON.createObjectNode().put("kind", request.kind());
        if (pcCustomerId != null) selection.put("pcCustomerId", pcCustomerId);
        else selection.putNull("pcCustomerId");
        Long selectedCustomerId = null;
        display.remove(List.of("contact", "company", "partySelection"));
        display.put("partyKind", "CORPORATE".equals(request.kind()) ? "CORPORATE" : "INDIVIDUAL");
        if ("CORPORATE".equals(request.kind())) {
            clearSyncedOccupation(display);
            // Tablet company fields remain in the compatible DTO, but cannot assign or create a company.
            Company company = pcCompany(row);
            if (company == null) {
                selection.put("companySelectionRequired", true);
                display.set("partySelection", selection);
                saveSelection(row, display, null);
                return state(row);
            }
            selection.put("companyId", company.id());
            selectedCustomerId = company.id();
            display.set("company", JSON.valueToTree(company));
            selection.set("company", JSON.valueToTree(company));
            // Only this scanned person within the chosen company may supply a private phone.
            if (company.id() != null) {
                var match = match(row, company.id(), null);
                if (match != null) {
                    ObjectNode contact = JSON.createObjectNode().put("id", match.id());
                    if (match.phone() != null) contact.put("phone", match.phone());
                    display.set("contact", contact);
                    selection.put("matchedContactId", match.id());
                    ObjectNode returning = object(previousPerson(company.id(), match.id(), sessionId));
                    returning.put("customerId", company.id()).put("contactId", match.id()).put("source", "COMPANY_CONTACT");
                    if (match.phone() != null) returning.put("phone", match.phone());
                    returning.remove("occupation");
                    selection.set("returningPerson", returning);
                }
            }
        }
        if (!"CORPORATE".equals(request.kind())) {
            var identities = new CounterIdentityService(jdbc);
            var probe = IdDocumentOcrJson.probe(intakeOcr(row), null);
            var personal = identities.returningProfile(probe, null, null, false);
            String source = "DOCUMENT";
            if (personal.isEmpty() && pcCustomerId != null) {
                personal = identities.attachedProfile(probe, pcCustomerId, null, false);
                source = "PC_ATTACHED";
            }
            if (personal.isEmpty() && pcCustomerId == null) {
                personal = identities.plateAssistProfile(probe, CounterVisitPlate.of(row));
                source = "PLATE_ASSIST";
            }
            if (personal.isPresent()) {
                var profile = personal.get();
                selection.set("returningPerson", JSON.createObjectNode().put("customerId", profile.customerId())
                        .put("source", source).put("phone", profile.phone()).put("occupation", profile.occupation()));
                // Only a document match or the conflict-checked PC attachment may bind the customer.
                // Plate assistance is prefill only and must not claim verified identity.
                if (pcCustomerId != null && pcCustomerId == profile.customerId() && !"PLATE_ASSIST".equals(source))
                    selectedCustomerId = pcCustomerId;
                if (selectedCustomerId != null) selection.put("personalCustomerId", selectedCustomerId);
            }
            Long automatic=resolvedPersonalCustomer(row);
            if (automatic!=null && pcCustomerId==null) {
                selectedCustomerId=automatic;
                selection.put("personalCustomerId",automatic);
            }
            if (selectedCustomerId == null) clearSyncedOccupation(display);
        }
        display.set("partySelection", selection);
        saveSelection(row, display, selectedCustomerId);
        return state(row);
    }

    /** Customer explicitly confirms the profile. Row lock makes retry/reload idempotent. */
    @Transactional
    public State confirm(UUID sessionId, UUID deviceId, JsonNode declared) {
        return confirm(sessionId,deviceId,declared,null);
    }
    @Transactional
    public State confirm(UUID sessionId,UUID deviceId,JsonNode declared,String operatorDocumentChoiceVersion) {
        CounterSessionService.requirePurchaseMode(jdbc, sessionId, deviceId);
        Map<String, Object> row = live(sessionId, deviceId, true);
        CounterDocumentCustomerChoiceService.requireAgentSource(jdbc,row,operatorDocumentChoiceVersion,false);
        CounterDocumentCustomerChoiceService.requireChoiceProfileEditable(jdbc,row,true);
        ObjectNode display = object(row.get("display_json"));
        JsonNode selection = display.path("partySelection");
        String kind = selection.path("kind").asText();
        if (kind.isBlank()) throw new IllegalArgumentException("登録形式を選んでください");
        if (selection.path("companySelectionRequired").asBoolean())
            throw companySelectionRequired();
        if ("CORPORATE".equals(kind)) requirePcCompany(row, selection);
        else {
            Long automatic=resolvedPersonalCustomer(row);
            if (automatic!=null && pcCustomerId(row,display)==null)
                ((ObjectNode)selection).put("personalCustomerId",automatic);
        }
        ObjectNode out = object(declared);
        /* 🔴 本人確認が要る受付（identityCheck≠NAME_SIGN）: 電話・住所は必須で、客は平板で飛ばせない。
           係員の放行（contactWaiver）か、主档に住所がある老客だけが空を許す。氏名は証件と同じ全名（大王 2026-10-11） */
        applyContactRules(out, display, addressOnFile(jdbc, selection, sessionId), true);
        CounterInvoiceConfirmService.sanitize(out, display);
        if (CounterIdentityCheck.strict(display)) requireIdDocumentName(row, out, display);
        ObjectNode person = confirmedPerson(out, kind);
        if ("CORPORATE".equals(kind) && selection.path("confirmed").asBoolean() && !out.path("companyPhoneEdited").asBoolean()) {
            JsonNode previous = object(row.get("submitted_json")).path("declared");
            if (previous.path("companyPhoneEdited").asBoolean()
                    && Objects.equals(longOrNull(previous.path("company").path("id")), longOrNull(selection.path("companyId")))) {
                out.put("companyPhoneEdited", true);
                out.set("company", previous.path("company").deepCopy());
            }
        }
        ObjectNode confirmedCompany = "CORPORATE".equals(kind) ? companySnapshot(requirePcCompany(row, selection), out) : null;
        if (selection.path("confirmed").asBoolean() && person.equals(selection.path("person"))
                && out.path(CounterInvoiceConfirmService.ANSWER).equals(object(row.get("submitted_json")).path("declared").path(CounterInvoiceConfirmService.ANSWER))
                && (confirmedCompany == null || confirmedCompany.equals(selection.path("company")))) {
            if(display.hasNonNull(CounterDocumentCustomerChoiceService.VERSION)
                    && !operatorDocumentChoiceVersion.equals(display.path(CounterDocumentCustomerChoiceService.CONFIRMED_VERSION).asText())) {
                display.put(CounterDocumentCustomerChoiceService.CONFIRMED_VERSION,operatorDocumentChoiceVersion);
                jdbc.update("UPDATE counter_sessions SET display_json=?,updated_at=? WHERE id=?",display.toString(),LocalDateTime.now(JST),sessionId);
                row.put("display_json",display.toString());
            }
            return state(row);
        }
        // 署名を無効にしたら、先に読んだ display へも同じ印を移す（この後の UPDATE が古い display で上書きするため）
        if (requireEditable(row, out)) CounterSignatureRevision.carryVoidMarks(display, row);
        out.put("registrationKind", kind);
        if(display.has(CounterSeparateVisitorService.VISITOR)) {
            display.remove(List.of(CounterSeparateVisitorService.VISITOR,CounterSeparateVisitorService.NAME_CHOICE));
            jdbc.update("UPDATE counter_sessions SET identity_resolution=NULL WHERE id=?",sessionId);
        }
        if (!person.has("occupation")) out.remove("occupation");
        if ("CORPORATE".equals(kind)) {
            out.put("party", "CORPORATE");
            out.remove("occupation");
            ObjectNode company = confirmedCompany;
            out.set("company", company);
            ((ObjectNode) selection).set("company", company.deepCopy());
            display.set("company", company.deepCopy());
            out.set("contact", person.deepCopy());
        } else out.remove(List.of("party", "company", "contact"));
        ((ObjectNode) selection).put("confirmed", true);
        ((ObjectNode) selection).set("person", person);
        display.set("partySelection", selection);
        if(display.hasNonNull(CounterDocumentCustomerChoiceService.VERSION))
            display.put(CounterDocumentCustomerChoiceService.CONFIRMED_VERSION,operatorDocumentChoiceVersion);
        ObjectNode submitted = JSON.createObjectNode().set("declared", out);
        jdbc.update("UPDATE counter_sessions SET display_json=?,submitted_json=?,customer_id=?,updated_at=? WHERE id=?",
                display.toString(), submitted.toString(), "CORPORATE".equals(kind) ? longOrNull(selection.path("companyId")) : longOrNull(selection.path("personalCustomerId")), LocalDateTime.now(JST), sessionId);
        row.put("display_json", display.toString()); row.put("submitted_json", submitted.toString());
        CounterInvoiceConfirmService.record(jdbc, display, out, Boolean.TRUE.equals(row.get("test_mode")), LocalDateTime.now(JST));
        return state(row);
    }

    /** Called within collect's transaction after the existing collection rules accepted this visit. */
    void persistCollected(UUID sessionId) {
        var rows = jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE", sessionId);
        if (rows.isEmpty()) return;
        var row = rows.getFirst();
        ObjectNode display = object(row.get("display_json"));
        JsonNode selection = display.path("partySelection");
        if (!selection.path("confirmed").asBoolean() || !"CORPORATE".equals(selection.path("kind").asText())
                || selection.path("persisted").asBoolean()) return;
        if (row.get("collected_at") == null) throw new IllegalStateException("受付の受け取りが必要です");
        ObjectNode person = object(selection.path("person"));
        ObjectNode out = object(object(row.get("submitted_json")).path("declared"));
        Company assigned = requirePcCompany(row, selection);
        Long customerId = assigned.id();
        JsonNode company = companySnapshot(assigned, out);
        var match = match(row, customerId, person.path("name").asText());
        Long contactId;
        if (match != null) {
            contactId = match.id();
            ContactRestore.restoreIfHidden(jdbc, contactId, customerId, Objects.toString(row.get("operator_name"), null));
            // Current customer's confirmed phone only, scoped to this company and matched person.
            // 「とばした」空の電話で担当者の既存電話を消さない（OCR 平板 v3.2 T2a・A 事前審査 10-10 ①(a)）
            if (!person.path("phone").asText().isBlank())
                jdbc.update("UPDATE customer_contacts SET phone=?,updated_at=? WHERE id=? AND customer_id=?",
                        person.path("phone").asText(), LocalDateTime.now(JST), contactId, customerId);
        } else {
            Object ocr = intakeOcr(row);
            var probe = IdDocumentOcrJson.probe(ocr, person.path("name").asText());
            contactId = jdbc.queryForObject("INSERT INTO customer_contacts (customer_id,name,phone,birth_date,is_primary,created_at,updated_at) "
                            + "VALUES (?,?,?,?,false,?,?) RETURNING id", Long.class, customerId, person.path("name").asText(),
                    person.path("phone").asText().isBlank() ? null : person.path("phone").asText(), probe.birthDate(), LocalDateTime.now(JST), LocalDateTime.now(JST));
        }
        ObjectNode contact = person.deepCopy();
        contact.put("id", contactId);
        out.put("party", "CORPORATE");
        out.set("company", company.deepCopy());
        out.set("contact", contact);
        display.set("contact", contact.deepCopy());
        display.set("company", company.deepCopy());
        ((ObjectNode) selection).set("company", company.deepCopy());
        ((ObjectNode) selection).put("companyId", customerId).put("contactId", contactId);
        ((ObjectNode) selection).put("persisted", true);
        display.set("partySelection", selection);
        ObjectNode submitted = JSON.createObjectNode().set("declared", out);
        jdbc.update("UPDATE counter_sessions SET display_json=?,submitted_json=?,customer_id=?,updated_at=? WHERE id=?",
                display.toString(), submitted.toString(), customerId, LocalDateTime.now(JST), sessionId);
    }

    private static void clearSyncedOccupation(ObjectNode display) {
        // 係員が PC で書いた職業は消さない（PC にはまだ見えている・#444「PC の職業は任意で、あれば刷る」）。
        if ("OPERATOR".equals(display.path("plateSync").path("who").path("occupation").asText(null))) return;
        display.remove("occupation");
        if (display.path("plateSync").path("who") instanceof ObjectNode who) who.remove("occupation");
    }

    private CounterIdentityService.CompanyContact match(Map<String, Object> row, long companyId, String declaredName) {
        return new CounterIdentityService(jdbc).companyContact(IdDocumentOcrJson.probe(intakeOcr(row), declaredName), companyId).orElse(null);
    }
    private Object intakeOcr(Map<String, Object> row) {
        if (row.get("intake_id") == null) throw new IllegalArgumentException("証明書を読み取ってください");
        List<String> values = jdbc.queryForList("SELECT ocr_json FROM customer_id_document_intake WHERE id=? AND ocr_status='DONE'", String.class, row.get("intake_id"));
        if (values.isEmpty() || values.getFirst() == null) throw new IllegalArgumentException("証明書の読み取り完了をお待ちください");
        return values.getFirst();
    }
    private JsonNode previousPerson(long companyId, long contactId, UUID excluding) {
        List<String> histories = jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE customer_id=? AND id<>? "
                + "AND signed_at IS NOT NULL AND collected_at IS NOT NULL AND status<>'CANCELLED' AND NOT test_mode ORDER BY updated_at DESC LIMIT 100", String.class, companyId, excluding);
        for (String history : histories) {
            JsonNode selected = object(history).path("partySelection");
            if (selected.path("confirmed").asBoolean() && selected.path("contactId").asLong(-1) == contactId)
                return JSON.createObjectNode().put("phone", selected.path("person").path("phone").asText())
                        .put("occupation", selected.path("person").path("occupation").asText());
        }
        return JSON.createObjectNode();
    }
    private void saveSelection(Map<String, Object> row, ObjectNode display, Long customerId) {
        if(display.has(CounterSeparateVisitorService.VISITOR)) {
            display.remove(List.of(CounterSeparateVisitorService.VISITOR,CounterSeparateVisitorService.NAME_CHOICE));
            jdbc.update("UPDATE counter_sessions SET identity_resolution=NULL WHERE id=?",row.get("id"));
        }
        if(display.hasNonNull(CounterDocumentCustomerChoiceService.VERSION)) {
            display.remove(CounterDocumentCustomerChoiceService.CONFIRMED_VERSION);
            Long picked=pcCustomerId(row,display);
            if(picked==null) throw new IllegalStateException("現在のPC指定がありません");
            jdbc.update("UPDATE counter_sessions SET display_json=?,customer_id=?,identity_resolution=?,updated_at=? WHERE id=?",
                    display.toString(),customerId,CounterDocumentCustomerChoiceService.pending(picked).toString(),LocalDateTime.now(JST),row.get("id"));
        } else {
            jdbc.update("UPDATE counter_sessions SET display_json=?, customer_id=?, submitted_json=NULL, updated_at=? WHERE id=?",
                    display.toString(),customerId,LocalDateTime.now(JST),row.get("id"));
            row.put("submitted_json",null);
        }
        row.put("display_json",display.toString());row.put("customer_id",customerId);
    }
    /** Preserve only this intake's successful automatic binding, never a stale source or manual claim. */
    Long resolvedPersonalCustomer(Map<String,Object> row) {
        JsonNode resolved=object(row.get("identity_resolution")).path("documentResolution");
        if (!List.of("EXISTING","CREATED").contains(resolved.path("state").asText())
                || !(row.get("customer_id") instanceof Number current)
                || !(row.get("intake_id") instanceof Number intake)
                || resolved.path("customerId").asLong(-1)!=current.longValue()
                || resolved.path("intakeId").asLong(-1)!=intake.longValue()) return null;
        var scans=jdbc.queryForList("SELECT sha256,ocr_json,is_test FROM customer_id_document_intake WHERE id=? AND side='FRONT' AND ocr_status='DONE' FOR UPDATE",intake.longValue());
        if (scans.isEmpty() || !resolved.path("intakeSha256").asText().equals(scans.getFirst().get("sha256"))) return null;
        if (Boolean.TRUE.equals(scans.getFirst().get("is_test"))!=Boolean.TRUE.equals(row.get("test_mode"))
                || !object(scans.getFirst().get("ocr_json")).path("isReadable").asBoolean()) return null;
        var evidence=new CounterIdentityService(jdbc).automaticEvidence(IdDocumentOcrJson.probe(scans.getFirst().get("ocr_json"),null),
                CounterVisitPlate.of(row),Boolean.TRUE.equals(row.get("test_mode")));
        if ("OPERATOR_ATTACHED".equals(resolved.path("basis").asText())) {
            // This resolution claims an audited explicit choice. An audit that
            // disappeared must not be silently relabelled as automatic uniqueness.
            return !evidence.truncated()
                && Objects.equals(CustomerDocumentResolutionService.operatorAttachedCustomer(jdbc,intake.longValue()),current.longValue())
                && evidence.matches().stream().anyMatch(match->match.customerId()==current.longValue()) ? current.longValue() : null;
        }
        return !evidence.truncated() && evidence.possibleIds().isEmpty() && evidence.matches().size()==1
                && evidence.matches().getFirst().customerId()==current.longValue() ? current.longValue() : null;
    }
    private static Long longOrNull(JsonNode value) { return value.canConvertToLong() ? value.asLong() : null; }
    private Long pcCustomerId(Map<String, Object> row, ObjectNode display) {
        if (display.has("pcCustomerId")) return longOrNull(display.path("pcCustomerId"));
        if (display.path("partySelection").has("pcCustomerId"))
            return longOrNull(display.path("partySelection").path("pcCustomerId"));
        JsonNode resolution = object(row.get("identity_resolution"));
        if (resolution.hasNonNull("pickedCustomerId")) return longOrNull(resolution.path("pickedCustomerId"));
        // Legacy sessions: ONE without a picked marker is an OCR binding, not a PC choice.
        if ("ONE".equals(resolution.path("outcome").asText())) return null;
        return row.get("customer_id") instanceof Number id ? id.longValue() : null;
    }
    private List<Company> companies(Map<String, Object> row) {
        Company company = pcCompany(row);
        return company == null ? List.of() : List.of(company);
    }
    private Company pcCompany(Map<String, Object> row) {
        Long pc = pcCustomerId(row, object(row.get("display_json")));
        if (pc == null) return null;
        return jdbc.queryForList("SELECT id,name,address,phone,customer_kind,invoice_registration FROM customers "
                + "WHERE id=? AND merged_into_customer_id IS NULL AND (NOT is_test OR ?)",
                pc, Boolean.TRUE.equals(row.get("test_mode"))).stream()
                .filter(c -> CustomerCategoryResolver.isCorporate((String)c.get("customer_kind"), (String)c.get("name"), (String)c.get("invoice_registration")))
                .map(c -> new Company(((Number)c.get("id")).longValue(), (String)c.get("name"),
                        (String)c.get("address"), (String)c.get("phone")))
                .findFirst().orElse(null);
    }
    private Company requirePcCompany(Map<String, Object> row, JsonNode selection) {
        Company company = pcCompany(row);
        if (company == null || !company.id().equals(longOrNull(selection.path("companyId"))))
            throw new IllegalArgumentException("PCの会社指定が変わりました。元の受付を取消し、会社を指定して再受付してください");
        return company;
    }

    /** This visit's explicitly edited company phone is not the driver's phone or a master update. */
    private static ObjectNode companySnapshot(Company assigned, JsonNode declared) {
        ObjectNode company = JSON.valueToTree(assigned);
        if (declared.path("companyPhoneEdited").asBoolean()) {
            JsonNode phone = declared.path("company").path("phone");
            if (!phone.isTextual()) throw new IllegalArgumentException("会社の連絡先を確認してください");
            company.put("phone", clean(phone.asText(), 50));
        }
        return company;
    }

    /** Declaration without a document keeps its existing manual identity flow, with PC-owned company data. */
    String normalizeCorporateDeclaration(Map<String, Object> row, String incoming) {
        ObjectNode payload;
        // 読めない申告は従来どおり素通し（引き当ては取引の前提ではない・壊れた申告でも段は進む）。
        try { payload = object(incoming); } catch (IllegalArgumentException unreadable) { return incoming; }
        if (!"CORPORATE".equals(payload.path("declared").path("party").asText())) return incoming;
        Company company = pcCompany(row);
        if (company == null) throw companySelectionRequired();
        ObjectNode declared = object(payload.path("declared"));
        declared.set("company", companySnapshot(company, declared));
        declared.remove("occupation");
        if (declared.path("contact").isObject()) {
            ObjectNode contact = object(declared.path("contact"));
            contact.remove("occupation");
            declared.set("contact", contact);
        }
        payload.set("declared", declared);
        return payload.toString();
    }
    private Map<String, Object> live(UUID sessionId, UUID deviceId, boolean lock) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? AND device_id=? "
                + "AND status " + (lock ? "='IN_PROGRESS'" : "IN ('IN_PROGRESS','COMPLETED')") + " AND expires_at>?" + (lock ? " FOR UPDATE" : ""), sessionId, deviceId, LocalDateTime.now(JST));
        if (rows.isEmpty()) throw new IllegalArgumentException("この受付はすでに終了しています");
        if (CounterQuickVisitService.QUICK.equals(rows.getFirst().get("reception_mode")))
            throw new IllegalStateException("快速署名では本人情報を確認・登録しません");
        return rows.getFirst();
    }
    /**
     * 🔴 印刷済みは変えさせない（#58）。署名・収下が済んでいて印刷前なら、前の署名を控えへ移して無効にする ——
     * 客はもう一度署名する（大王 2026-10-14 23:20。以前はここで「署名後の取引先は変更できません」を投げ、平板の
     * 「再試行」が同じ要求を送り続けて抜けられなかった）。内容が同じ確定はここへ来ない（{@link #confirm} が先に返す）。
     *
     * @param declared 新しい申告（形式の選び直しは null ＝ 氏名は変わらない）
     */
    private boolean requireEditable(Map<String,Object> row, JsonNode declared) {
        CounterSignatureRevision.requireNotAttached(jdbc, row);
        boolean voided = CounterSignatureRevision.touched(jdbc, row)
                && CounterSignatureRevision.voidForEdit(jdbc, row,
                    declared != null && CounterSignatureRevision.identityChanged(CounterSignatureRevision.signedDeclared(row), declared),
                    CounterSignatureRevision.EDITED_AFTER_SIGN);
        intakeOcr(row);
        return voided;
    }
    private static ObjectNode object(Object raw) {
        if (raw instanceof ObjectNode object) return object.deepCopy();
        try { JsonNode value= raw == null ? null : JSON.readTree(raw.toString());
            return value instanceof ObjectNode object ? object : JSON.createObjectNode();
        } catch (Exception e) { throw new IllegalArgumentException("受付の保存データを読み取れません", e); }
    }
    static ObjectNode confirmedPerson(JsonNode declared, String kind) {
        if (declared == null) throw new IllegalArgumentException("必要な項目を入力してください");
        ObjectNode person = JSON.createObjectNode();
        person.put("name", required(declared.path("name").asText(), 120));
        // 住所も「とばす」印があり本当に空のときだけ空でよい（v3.2 T2b・大王 10-10「住所はとばせる・強く頼む」）
        person.put("address", skipped(declared, "address") ? "" : required(declared.path("address").asText(), 500));
        // 電話は客が「とばす」を押したときだけ空でよい（OCR 平板 v3.2 T2a・A 事前審査 10-10 ①）。印の無い空は従来どおり止める
        person.put("phone", skipped(declared, "phone") ? "" : required(declared.path("phone").asText(), 50));
        String occupation = clean(declared.path("occupation").asText(), 40);
        if (!"CORPORATE".equals(kind) && !occupation.isBlank()) person.put("occupation", occupation);
        return person;
    }
    /** 平板が送る「とばした」印のうち、本当に空の欄のものだけを認める（A 事前審査 10-10）。 */
    /** 電話・年齢（年齢は証件なしの便だけ尋ねる）・住所（T2b）。 */
    static final List<String> SKIPPABLE = List.of("phone", "age", "address");
    static boolean skipped(JsonNode declared, String field) {
        return declared != null && SKIPPABLE.contains(field)
                && declared.path("skipped").path(field).isTextual() && !declared.path("skipped").path(field).asText().isBlank()
                && trimLikeJs(declared.path(field).asText("")).isEmpty();
    }
    /** 申告を凍結する前に、効かない「とばした」印（欄が埋まっている・対象外の欄）を落とす。 */
    static void honourSkips(ObjectNode declared) {
        if (!(declared.get("skipped") instanceof ObjectNode marks)) { declared.remove("skipped"); return; }
        ObjectNode kept = JSON.createObjectNode();
        for (String field : SKIPPABLE) if (skipped(declared, field)) kept.set(field, marks.get(field));
        if (kept.isEmpty()) declared.remove("skipped"); else declared.set("skipped", kept);
    }
    /** 申告の電話・住所を係員が放行した写し（誰が・いつ）。server だけが書く —— 平板の送った同名の鍵は必ず捨てる */
    public static final String SKIP_RELEASED_BY = "skipReleasedBy";
    /**
     * 平板が自動保存の写しにだけ載せる「電話・住所が空で止まっている」印（PC の受付条に放行の口を出すため）。
     * 確定・署名する申告には残さない（来ても捨てる）
     */
    public static final String CONTACT_PENDING = "contactPending";
    /**
     * 係員が証明書の実物を見て「申告の氏名は証明書と同じ」と確かめた写し（誰が・いつ）。OCR が氏名を読み違えた便だけ。
     * server だけが書く —— 平板の送った同名の鍵は必ず捨てる
     */
    public static final String NAME_RELEASED_BY = "nameReleasedBy";
    /** 平板・PC の送った申告から必ず捨てる、server だけが書く鍵 */
    public static final List<String> SERVER_DECLARATION_KEYS = List.of(SKIP_RELEASED_BY, CONTACT_PENDING, NAME_RELEASED_BY);
    public static final String PHONE_REQUIRED = "COUNTER_PHONE_REQUIRED";
    public static final String ADDRESS_REQUIRED = "COUNTER_ADDRESS_REQUIRED";
    public static final String NAME_NOT_ID_NAME = "COUNTER_NAME_NOT_ID_NAME";
    private static final List<String> CONTACT_FIELDS = List.of("phone", "address");

    /**
     * 🔴 OCR 平板の確認頁の電話・住所（大王 2026-10-11）。{@link #honourSkips} を含む —— 申告を凍結する道はこれだけを呼ぶ。
     *
     * <ul>
     *   <li>{@code identityCheck = NAME_SIGN}（銅なし・1 万円未満・指定品目なしと PC で判っている）: 今までどおり。客の「とばす」も効く</li>
     *   <li>それ以外（明細が未確定を含む）: 客の「とばす」印は<b>効かない</b>。空でよいのは
     *       ① 係員が PC で放行した欄（{@code display.contactWaiver}）—— 印は放行の時刻、{@link #SKIP_RELEASED_BY} に誰が・いつ、
     *       ② 住所だけ: 主档に住所がある老客（{@link #addressOnFile}）</li>
     * </ul>
     *
     * @param addressOnFile 住所の空を許す老客か（法人の担当者は常に偽）。要るときだけ問い合わせる
     * @param reject 真なら足りない欄を 400 で断る（confirm・申告の便の署名）。偽なら印を正すだけ（resolve が confirm と同じ判断で揃うか答えるため）
     */
    static void applyContactRules(ObjectNode declared, JsonNode display, BooleanSupplier addressOnFile, boolean reject) {
        declared.remove(SERVER_DECLARATION_KEYS);
        honourSkips(declared);
        if (!CounterIdentityCheck.strict(display)) return;
        requireContactOrRelease(declared, display, addressOnFile, reject);
    }

    /**
     * 住所の空を許す「主档に住所がある老客」（大王 2026-10-11）: 証件・PC で決まった個人（{@code personalCustomerId}）か、
     * 平板が「お店に登録があります」と出した客（{@link CounterSessionService#returningAddressOnFile} —— 平板と同じ判定）。
     * 平板が頼まなかった住所をここで断ると、PC にも放行の口が出ず客が行き止まる。法人の担当者は偽（行の住所は会社の所在地）。
     */
    static BooleanSupplier addressOnFile(JdbcTemplate jdbc, JsonNode selection, UUID sessionId) {
        return () -> {
            if ("CORPORATE".equals(selection.path("kind").asText())) return false;
            Long personal = longOrNull(selection.path("personalCustomerId"));
            if (personal != null && CounterAddressReminder.of(jdbc, personal, sessionId).onFile()) return true;
            return CounterSessionService.returningAddressOnFile(jdbc, sessionId);
        };
    }

    /** {@link #applyContactRules} の厳しい側だけ（{@link #honourSkips} は呼ばない）。証件なしの申告の便（markStep）もこれを使う */
    static void requireContactOrRelease(ObjectNode declared, JsonNode display, BooleanSupplier addressOnFile, boolean reject) {
        JsonNode waiver = display == null ? JSON.missingNode() : display.path(CounterIdentityCheck.WAIVER);
        ObjectNode marks = declared.get("skipped") instanceof ObjectNode m ? m : JSON.createObjectNode();
        ObjectNode released = JSON.createObjectNode();
        for (String field : CONTACT_FIELDS) {
            JsonNode tabletMark = marks.remove(field);
            if (!trimLikeJs(declared.path(field).asText("")).isEmpty()) continue;
            if (release(marks, released, waiver, field)) continue;
            if ("address".equals(field) && addressOnFile.getAsBoolean()) {
                marks.put(field, tabletMark != null && tabletMark.isTextual() && !tabletMark.asText().isBlank()
                        ? tabletMark.asText() : LocalDateTime.now(JST).toString());
            } else if (reject) {
                throw "phone".equals(field)
                        ? new CustomerIdDocumentService.IdDocumentException(HttpStatus.BAD_REQUEST, PHONE_REQUIRED, "お電話番号を入力してください")
                        : new CustomerIdDocumentService.IdDocumentException(HttpStatus.BAD_REQUEST, ADDRESS_REQUIRED, "ご住所を入力してください");
            }
        }
        if (marks.isEmpty()) declared.remove("skipped"); else declared.set("skipped", marks);
        if (!released.isEmpty()) declared.set(SKIP_RELEASED_BY, released);
    }

    /**
     * 確認頁で確定していない申告（証件なしの便）を平板が段ごとに送り直しても、係員の放行の写しが消えないよう、
     * 受付の印（{@code display.contactWaiver}）から {@code skipped} と {@link #SKIP_RELEASED_BY} を書き直す。
     * 空の欄だけ・断らない・他の「とばした」印は触らない。本人確認が要る受付だけ（NAME_SIGN は今までどおり）。
     */
    static void stampReleases(ObjectNode declared, JsonNode display) {
        declared.remove(SERVER_DECLARATION_KEYS);
        if (!CounterIdentityCheck.strict(display)) return;
        JsonNode waiver = display == null ? JSON.missingNode() : display.path(CounterIdentityCheck.WAIVER);
        ObjectNode marks = declared.get("skipped") instanceof ObjectNode m ? m : JSON.createObjectNode();
        ObjectNode released = JSON.createObjectNode();
        for (String field : CONTACT_FIELDS)
            if (trimLikeJs(declared.path(field).asText("")).isEmpty()) release(marks, released, waiver, field);
        if (!released.isEmpty()) {
            declared.set("skipped", marks);
            declared.set(SKIP_RELEASED_BY, released);
        }
    }

    /** 係員の放行の印がその欄にあれば、申告の印（時刻）と誰が・いつを書く */
    private static boolean release(ObjectNode marks, ObjectNode released, JsonNode waiver, String field) {
        JsonNode stamp = waiver.path(field);
        if (!stamp.path("at").isTextual() || stamp.path("at").asText().isBlank()) return false;
        marks.put(field, stamp.path("at").asText());
        ObjectNode by = released.putObject(field);
        by.set("operatorId", stamp.path("operatorId").isMissingNode() ? JSON.nullNode() : stamp.get("operatorId"));
        by.put("by", stamp.path("by").asText("")).put("at", stamp.path("at").asText());
        return true;
    }

    /**
     * 🔴 本人確認が要る受付: 客が書いた氏名は証件と<b>同じ全名</b>（異体字・空白は同じと見る・{@link CounterDocumentMatch#sameFullName}）。
     * 証件の読みが済んでいない・氏名が読めていないときは比べない。断りの文言に証件の氏名は出さない。
     *
     * <p>OCR が氏名を読み違えた（本番「ムヒ」）ときの出口は PC の係員だけ（2026-10-11）: 証明書の実物を見て
     * 「この氏名は証明書と同じ」と押した印（{@code display.contactWaiver.name}・{@link CounterSessionService#recordContactWaiver}）の
     * 氏名と申告の氏名が同じなら照合を飛ばし、{@link #NAME_RELEASED_BY} に誰が・いつを写す。申告を書き換えたら効かない。</p>
     */
    private void requireIdDocumentName(Map<String, Object> row, ObjectNode declared, JsonNode display) {
        if (!(row.get("intake_id") instanceof Number intake)) return;
        List<String> values = jdbc.queryForList("SELECT ocr_json FROM customer_id_document_intake WHERE id=? AND ocr_status='DONE'",
                String.class, intake.longValue());
        if (values.isEmpty() || values.getFirst() == null) return;
        String ocrName = IdDocumentOcrJson.read(values.getFirst()).name();
        if (ocrName == null || ocrName.codePoints().noneMatch(Character::isLetter)) return;
        String name = declared.path("name").asText("");
        if (CounterDocumentMatch.sameFullName(name, ocrName)) return;
        JsonNode stamp = display == null ? JSON.missingNode() : display.path(CounterIdentityCheck.WAIVER).path("name");
        if (stamp.path("at").isTextual() && !stamp.path("at").asText().isBlank()
                && CounterDocumentMatch.sameFullName(name, stamp.path("name").asText(""))) {
            ObjectNode by = declared.putObject(NAME_RELEASED_BY);
            by.set("operatorId", stamp.path("operatorId").isMissingNode() ? JSON.nullNode() : stamp.get("operatorId"));
            by.put("by", stamp.path("by").asText("")).put("at", stamp.path("at").asText());
            return;
        }
        throw new CustomerIdDocumentService.IdDocumentException(HttpStatus.BAD_REQUEST, NAME_NOT_ID_NAME,
                "証明書に記載のお名前（フルネーム）を入力してください");
    }

    /** 申告から本人の確認資料が揃うか（{@link #confirmedPerson} が通るか）を、例外を使わずに答える。 */
    static boolean personComplete(JsonNode declared) {
        if (declared == null) return false;
        java.util.function.Predicate<String> present = f -> !trimLikeJs(declared.path(f).asText("")).isEmpty();
        return present.test("name") && (present.test("address") || skipped(declared, "address"))
                && (present.test("phone") || skipped(declared, "phone"));
    }
    /**
     * 平板（JS の {@code String.prototype.trim}）と同じ空白で両端を落とす。Java の {@code trim()} は U+0020 以下しか
     * 落とさず、末尾の全角空白「　」が残る —— 平板は「署名はそのまま」と言うのに、ここでは別人扱いで署名を無効にしていた
     * （#855 A P3）。前端の口径は {@code utils/counterResign.ts} の {@code text()}。
     */
    static String trimLikeJs(String value) {
        return value == null ? "" : JS_TRIM.matcher(value).replaceAll("");
    }
    private static final java.util.regex.Pattern JS_TRIM = java.util.regex.Pattern.compile(
            "^[\\s\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+"
                    + "|[\\s\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+$");
    private static String clean(String value, int max) {
        String v=trimLikeJs(value);
        if (v.length()>max) throw new IllegalArgumentException("入力が長すぎます");
        return v;
    }
    private static String required(String value, int max) {
        String v=clean(value,max); if (v.isBlank()) throw new IllegalArgumentException("必要な項目を入力してください"); return v;
    }
}
