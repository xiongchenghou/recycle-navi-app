package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.util.CounterIdentityMatch;
import com.scrapmetalrecycling.util.IdDocumentOcrJson;
import com.scrapmetalrecycling.util.CounterIdentityMatch.Outcome;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

/**
 * 証件で読めた人を控えへ引き当て、<b>PC の受付条へ返す</b>（便1 の最後の 1 ホップ）。
 *
 * <h2>🔴 これが無いと便1 は一度も起きない</h2>
 *
 * <p>判断（{@code CounterIdentityMatch}）も問い合わせ（{@code CounterIdentityService}）も
 * 書いてあり、テストも通っていた。ところが 2026-09-20 に数えたら
 * <b>呼ぶ人が一人も居なかった</b>（参照するファイル 0 件）。
 * 例外もテスト失敗も出ないまま、機能だけが一度も起きていない ——
 * この仓库が繰り返している形で、便1 を書いた本人が同じ穴に落ちた。</p>
 *
 * <h2>いつ動くか</h2>
 *
 * <p>客が段を終えるたび（{@code confirm}）に呼ばれる。証件の生年月日と（氏名か番号）が
 * 揃った瞬間に 1 度だけ引き当て、結果を {@code identity_resolution} へ置く。
 * <b>すでに顧客が決まっている受付では何もしない</b> —— 操作員が PC で選んだ人を
 * 機械が上書きしたら、操作員は自分が何を選んだのか判らなくなる。</p>
 *
 * <h2>当たったときだけ顧客を書く</h2>
 *
 * <p>1 件に絞れたときだけ {@code customer_id} を書く。複数・0 件のときは
 * <b>理由を残して黙る</b> —— 候補から機械が 1 人目を選ぶと、
 * 80% が姓しか無いこの主档では高い確率で別人になる。</p>
 *
 * <h2>失敗しても接客を止めない</h2>
 *
 * <p>{@code REQUIRES_NEW}。既定の {@code REQUIRED} だと、ここで落ちた瞬間に
 * 呼び出し元のトランザクションが rollback-only になり、catch しても
 * 外側の commit で<b>客の申告ごと巻き戻る</b>（同じ形を {@code CorporateContactRecorder} で
 * 実測済み）。</p>
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class CounterIdentityBinder {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final String OPERATOR_CHOICE_RECHECK = "operatorChoiceRecheckRequired";
    private static final String OPERATOR_CHOICE_ROW = "SELECT customer_id,intake_id,identity_resolution,display_json,submitted_json,plate_no,test_mode "
            + "FROM counter_sessions WHERE id=?";

    private final JdbcTemplate jdbc;
    private final CounterIdentityService identity;

    /** 今回読んだ証件の回填（読むだけ）。規則は {@link com.scrapmetalrecycling.util.CounterDocumentMatch}（大王 2026-09-25 19:2x）。 */
    public java.util.Optional<CounterIdentityService.ReturningProfile> returningProfile(
            com.scrapmetalrecycling.util.CounterDocumentMatch.Probe probe, Long selectedCustomerId, String displayJson) {
        try {
            JsonNode display = displayJson == null ? MAPPER.getNodeFactory().nullNode() : MAPPER.readTree(displayJson);
            boolean corporate = "CORPORATE".equals(display.path("partyKind").asText());
            JsonNode contact = display.path("contact").path("id");
            Long contactId = contact.canConvertToLong() ? contact.asLong() : null;
            return identity.returningProfile(probe, selectedCustomerId, contactId, corporate);
        } catch (Exception e) {
            log.warn("証明書からの再来店予填に失敗した: 接客は続ける", e);
            return java.util.Optional.empty();
        }
    }

    /**
     * 車号の補助の回填（電話・職業だけ）。規則は {@link CounterIdentityService#plateAssistProfile}（大王 2026-09-27 14:1x）。
     * 法人の受付では使わない（担当者を車号で引き当てない）。
     */
    public java.util.Optional<CounterIdentityService.ReturningProfile> plateAssistProfile(
            com.scrapmetalrecycling.util.CounterDocumentMatch.Probe probe, String plateNo, String displayJson) {
        try {
            JsonNode display = displayJson == null ? MAPPER.getNodeFactory().nullNode() : MAPPER.readTree(displayJson);
            if ("CORPORATE".equals(display.path("partyKind").asText())) return java.util.Optional.empty();
            return identity.plateAssistProfile(probe, plateNo);
        } catch (Exception e) {
            log.warn("車号の補助での再来店予填に失敗した: 接客は続ける", e);
            return java.util.Optional.empty();
        }
    }

    /** PC が既に客を挂けた受付の回填（電話・職業だけ）。規則は {@link CounterIdentityService#attachedProfile}（大王 2026-09-27 09:2x）。 */
    public java.util.Optional<CounterIdentityService.ReturningProfile> attachedProfile(
            com.scrapmetalrecycling.util.CounterDocumentMatch.Probe probe, long customerId, String displayJson) {
        try {
            JsonNode display = displayJson == null ? MAPPER.getNodeFactory().nullNode() : MAPPER.readTree(displayJson);
            boolean corporate = "CORPORATE".equals(display.path("partyKind").asText());
            JsonNode contact = display.path("contact").path("id");
            Long contactId = contact.canConvertToLong() ? contact.asLong() : null;
            return identity.attachedProfile(probe, customerId, contactId, corporate);
        } catch (Exception e) {
            log.warn("挂けた客からの再来店予填に失敗した: 接客は続ける", e);
            return java.util.Optional.empty();
        }
    }

    /**
     * この受付の申告から人を引き当て、結果を残す。
     *
     * @return 引き当てた結果（何もしなかったときは空）
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public java.util.Optional<CounterIdentityMatch.Resolution> bindIfPossible(UUID sessionId) {
        try {
            return attempt(sessionId);
        } catch (RuntimeException e) {
            // 接客は止めない。引き当ては便利機能であって、取引の前提ではない
            log.warn("証明書からの引き当てに失敗した（接客は続ける）: session={}", sessionId, e);
            return java.util.Optional.empty();
        }
    }

    private java.util.Optional<CounterIdentityMatch.Resolution> attempt(UUID sessionId) {
        List<Row> rows = jdbc.query(
                "SELECT customer_id, submitted_json, intake_id, display_json, plate_no, identity_resolution "
                        + "FROM counter_sessions WHERE id = ?",
                (rs, n) -> new Row((Long) rs.getObject("customer_id"), rs.getString("submitted_json"),
                        (Long) rs.getObject("intake_id"), rs.getString("display_json"), rs.getString("plate_no"),rs.getString("identity_resolution")),
                sessionId);
        if (rows.isEmpty()) {
            return java.util.Optional.empty();
        }
        Row row = rows.get(0);
        if(CounterSeparateVisitorService.separate(jdbc,sessionId)) return java.util.Optional.empty();
        // 🔴 待認（P0 A・大王 2026-10-10）: 誰かは PC が決める。自動の照合で上書きしない（上書きすると保存の門が外れる）
        //    PC が署名後に決めた結果（decidedAfterSignature）も同じ: 操作員の明示の選択を自動の照合で消さない
        if(row.identityResolution()!=null && (row.identityResolution().contains(CounterPendingIdentityService.OUTCOME)
                || row.identityResolution().contains("\"decidedAfterSignature\":true")))
            return java.util.Optional.empty();
        // 裁定 96: PC の指定から証件の人へ替えた受付。後の照合で替えた記録（A に戻す の元）を消さない。新しい証件を読むと列ごと NULL に戻る
        if(row.identityResolution()!=null && row.identityResolution().contains("\""+CounterSeparateVisitorService.SWAPPED_FROM+"\":{"))
            return java.util.Optional.empty();
        // 無証件の手入力に「証件の生年月日が無い」を理由にした照合待ちを作らない。
        if (CounterManualDeclarationService.isManualRoute(row.intakeId(),row.displayJson()))
            return java.util.Optional.empty();
        // The customer explicitly confirmed the transaction company and scanned person together.
        // Do not replace this binding with the driver's unrelated personal customer account.
        try {
            JsonNode selection = MAPPER.readTree(row.displayJson() == null ? "{}" : row.displayJson()).path("partySelection");
            if ("CORPORATE".equals(selection.path("kind").asText()) && selection.path("confirmed").asBoolean())
                return java.util.Optional.empty();
        } catch (java.io.IOException e) { throw new IllegalArgumentException("受付の登録形式が読めません", e); }

        var operatorChoice = preserveCurrentOperatorChoice(sessionId);
        if (operatorChoice.isPresent()) return operatorChoice;

        /* 🔴 操作員が既に人を選んでいる受付でも<b>照合は走らせ、結果を残す</b>（④・0 の決定 2026-09-27）。
           customer_id は<b>動かさない</b>（下の UPDATE は印の付いた結果だけを書く）。
           以前ここは早期 return で、手選びの受付では結果が永久に空だった —— その結果を材料にする
           G6（選んだ人 ≠ 証件の人 → 証件の人へ付け替えて知らせる・09-27 裁定）が、まさに手選びの便で働かなかった。
           結果には pickedCustomerId（手選び）を付ける。自動転記はこの印を見て書かない（09-27 裁定「手選びへ広げない」）。 */
        Long picked = row.customerId();
        try {
            JsonNode selection = MAPPER.readTree(row.displayJson() == null ? "{}" : row.displayJson()).path("partySelection");
            if (selection.has("pcCustomerId")) {
                JsonNode original = selection.path("pcCustomerId");
                picked = original.canConvertToLong() ? original.asLong() : null;
            }
        } catch (java.io.IOException e) { throw new IllegalArgumentException("受付の登録形式が読めません", e); }
        /* 氏名は客が直した申告（無ければ OCR）、生年月日・住所・番号は今回の証件の読みだけ
           （客の画面に出さない・申告から来ない・裁定 22）。連絡住所は照合に使わない。
           規則は CounterDocumentMatch（大王 2026-09-25 19:2x）。 */
        Declared d = readDeclared(row.submittedJson());
        var probe = IdDocumentOcrJson.probe(readIntakeOcrJson(row.intakeId()), d.name());

        if (!probe.hasMaterial()) {
            /* 🔴 <b>黙って帰らない。</b>この列の存在理由は「なぜ PC に名前が出ないのか」を
               言えるようにすることなので、材料が足りないことも<b>理由として残す</b>
               （`AMBIGUOUS` は証件の氏名・住所が足りない場合も含む）。
               以前ここは `Optional.empty()` で黙って帰っており、本番では
               <b>列がいつまでも NULL のまま</b>で、機能が動いていないことすら見えなかった。 */
            var noMaterial = identity.resolveDocument(probe, null, false);
            int wrote=writeCurrent(row,sessionId,false,"identity_resolution = ?, updated_at = ?",
                    withPicked(toJson(noMaterial),picked),LocalDateTime.now(JST));
            return wrote==0?java.util.Optional.empty():java.util.Optional.of(noMaterial);
        }

        JsonNode display;
        try {
            display = row.displayJson() == null ? MAPPER.getNodeFactory().nullNode()
                    : MAPPER.readTree(row.displayJson());
        } catch (Exception e) {
            display = MAPPER.getNodeFactory().nullNode();
        }
        boolean corporate = "CORPORATE".equals(display.path("partyKind").asText());
        JsonNode contact = display.path("contact").path("id");
        Long contactId = contact.canConvertToLong() ? contact.asLong() : null;
        var resolution = identity.resolveDocument(probe, contactId, corporate);
        /* 🔴 大王 2026-10-22 問答卡「没扫过证件、没证件图片的人登记时不要再弹出来干扰」: 誰にも当たらなくても、
           同じ車号の「以前のお客様」（姓だけ・証件未登録）を手掛かり（hints）に<b>載せない</b>（PC に
           「以前のお客様に同じ方がいるかもしれません」を出さない）。09-29 の手掛かりを覆す。重複は客户管理の重复客户工作台で後から合併。
           操作員が自分で選んだ以前のお客様を補う道（legacyUpgradeTarget の pickedCustomerId）は残す */
        String json = withPicked(toJson(resolution), picked);
        LocalDateTime now = LocalDateTime.now(JST);   // DB 既定に頼らない（本番 RDS は UTC）

        if (picked != null) {
            // 手選び: 顧客はそのまま、照合の結果だけを印つきで残す
            int wrote=writeCurrent(row,sessionId,false,"identity_resolution = ?, updated_at = ?",json,now);
            return wrote==0?java.util.Optional.empty():java.util.Optional.of(resolution);
        }
        int wrote;
        if (resolution.outcome() == Outcome.ONE && resolution.customerId() != null) {
            /* 🔴 <b>WHERE customer_id IS NULL は並行のための護り</b>。
               上の早期 return とは<b>役割が違う</b>: あちらは問い合わせを 1 回省く節約で、
               「問い合わせた後・ここへ来る前に操作員が選んだ」順序には効かない。
               ⚠️ この護りは<b>単スレッドの集成テストでは検証できない</b> ——
               早期 return が必ず先に止めるので、外す変異を入れても赤くならない
               （2026-09-20 に実際に試して確認した）。テストで守れないことを承知で残す。
               根拠は [[concurrent-puts-clobber-whole-row]]: この仓库は
               「同じ行への同時 UPDATE が値を静かに戻す」形で一度事故を起こしている。 */
            wrote=writeCurrent(row,sessionId,true,"customer_id = ?, identity_resolution = ?, updated_at = ?",resolution.customerId(),json,now);
            if(wrote>0) log.info("証明書から顧客を引き当てた: session={} customer={}",sessionId,resolution.customerId());
        } else {
            // 当たらなかった・複数当たった。<b>理由だけ残す</b> —— 黙ると PC は
            // 「なぜ名前が出ないのか」を言えない
            wrote=writeCurrent(row,sessionId,false,"identity_resolution = ?, updated_at = ?",json,now);
        }
        return wrote==0?java.util.Optional.empty():java.util.Optional.of(resolution);
    }

    /** A worker that read before a PC choice or resolver commit must not erase that
     * new authority. Compare the original source, not a later re-read, and never retry. */
    private int writeCurrent(Row row,UUID sessionId,boolean automatic,String columns,Object... values) {
        var args=new java.util.ArrayList<Object>(java.util.Arrays.asList(values));
        args.add(sessionId);args.add(row.customerId());args.add(row.intakeId());args.add(row.displayJson());
        args.add(row.submittedJson());args.add(row.identityResolution());
        return jdbc.update("UPDATE counter_sessions SET "+columns+" WHERE id=? "
                +"AND customer_id IS NOT DISTINCT FROM ? AND intake_id IS NOT DISTINCT FROM ? "
                +"AND display_json IS NOT DISTINCT FROM ? AND submitted_json IS NOT DISTINCT FROM ? "
                +"AND identity_resolution IS NOT DISTINCT FROM ?"+(automatic?" AND customer_id IS NULL":""),args.toArray());
    }

    /** Preserve a real current PC attach, not just an already-populated customer_id.
     * Customer-first locks match resolver/merge; registration revalidates current SHA,
     * scoped strong document evidence and the authenticated ATTACH audit. */
    private java.util.Optional<CounterIdentityMatch.Resolution> preserveCurrentOperatorChoice(UUID sessionId) {
        String sql=OPERATOR_CHOICE_ROW;
        var snapshots=jdbc.queryForList(sql,sessionId);
        if (snapshots.isEmpty()) return java.util.Optional.empty();
        var snapshot=snapshots.getFirst();
        try {
            if (!(snapshot.get("identity_resolution") instanceof String stored) || stored.isBlank())
                return java.util.Optional.empty();
            JsonNode previous;
            try { previous=MAPPER.readTree(stored); }
            catch (java.io.IOException unrelatedLegacyJson) { return java.util.Optional.empty(); }
            // Repeated afterCommit passes must not erase an unresolved explicit choice
            // by replacing it with an ordinary ambiguous match that permits manual save.
            if (previous!=null && previous.path(OPERATOR_CHOICE_RECHECK).asBoolean())
                return java.util.Optional.of(operatorChoiceNeedsRecheck());
            if (previous==null || !"OPERATOR_ATTACHED".equals(previous.path("documentResolution").path("basis").asText()))
                return java.util.Optional.empty();
            Long customer=snapshot.get("customer_id") instanceof Number id ? id.longValue() : null;
            CounterSessionService.lockCustomerRows(jdbc,customer);
            var currentRows=jdbc.queryForList(sql+" FOR UPDATE",sessionId);
            if (currentRows.isEmpty()) return java.util.Optional.of(operatorChoiceNeedsRecheck());
            var current=currentRows.getFirst();
            JsonNode resolution=MAPPER.readTree((String)current.get("identity_resolution"));
            if (!java.util.Objects.equals(customer,current.get("customer_id")) || resolution==null
                    || !"OPERATOR_ATTACHED".equals(resolution.path("documentResolution").path("basis").asText()))
                return java.util.Optional.of(operatorChoiceNeedsRecheck()); // another writer owns the new source; never overwrite it
            Long proven=currentOperatorChoice(jdbc,current,resolution);
            if (proven!=null && proven.equals(customer))
                return java.util.Optional.of(new CounterIdentityMatch.Resolution(Outcome.ONE,proven,List.of(proven),List.of(),resolution.path("reason").asText()));
            // The saved operator marker is stale or unproven. Keep the customer but
            // fail closed for formal save instead of treating an old marker as today's proof.
            var recheck=operatorChoiceNeedsRecheck();
            ObjectNode blocked=(ObjectNode)MAPPER.readTree(toJson(recheck));
            blocked.put(OPERATOR_CHOICE_RECHECK,true);
            jdbc.update("UPDATE counter_sessions SET identity_resolution=?,updated_at=? WHERE id=?",
                    blocked.toString(),LocalDateTime.now(JST),sessionId);
            return java.util.Optional.of(recheck);
        } catch (java.io.IOException e) {
            throw new IllegalArgumentException("受付の指定資料が読めません",e);
        }
    }

    /** Called in the writer's transaction, before slip/customer writes. Recheck the
     * current source even when no afterCommit binder ran after collection. Ordinary
     * AMBIGUOUS and no-document/manual visits keep their established save rules. */
    static void requireCurrentOperatorChoice(JdbcTemplate jdbc,UUID sessionId) {
        if(CounterSeparateVisitorService.separate(jdbc,sessionId)) {
            CounterSeparateVisitorService.requireCurrent(jdbc,sessionId);return;
        }
        var rows=jdbc.queryForList(OPERATOR_CHOICE_ROW+" FOR UPDATE",sessionId);
        if (rows.isEmpty() || !(rows.getFirst().get("identity_resolution") instanceof String stored)
                || stored.isBlank()) return;
        try {
            JsonNode resolution=MAPPER.readTree(stored);
            if (resolution==null) return;
            boolean explicit="OPERATOR_ATTACHED".equals(resolution.path("documentResolution").path("basis").asText());
            if (resolution.path(OPERATOR_CHOICE_RECHECK).asBoolean()
                    || (explicit && currentOperatorChoice(jdbc,rows.getFirst(),resolution)==null))
                throw new CustomerIdDocumentService.IdDocumentException(org.springframework.http.HttpStatus.CONFLICT,
                        "COUNTER_DOCUMENT_CHOICE_RECHECK_REQUIRED","今回の指定と証明書を再確認し、新しい受付で署名してください");
        } catch (java.io.IOException unreadable) {
            throw new IllegalArgumentException("受付の指定資料が読めません",unreadable);
        }
    }

    /** One evidence check shared by the binder and the formal writer. Receipt and
     * current intake locks are held through the caller's transaction. */
    private static Long currentOperatorChoice(JdbcTemplate jdbc,java.util.Map<String,Object> current,JsonNode resolution)
            throws java.io.IOException {
        Long customer=current.get("customer_id") instanceof Number id ? id.longValue() : null;
        JsonNode display=current.get("display_json") instanceof String payload && !payload.isBlank()
                ? MAPPER.readTree(payload) : MAPPER.createObjectNode();
        JsonNode selection=display.path("partySelection");
        if (!selection.path("confirmed").asBoolean()
                || !List.of("INDIVIDUAL","SOLE_PROPRIETOR").contains(selection.path("kind").asText())
                || customer==null || selection.path("personalCustomerId").asLong(-1)!=customer
                || !"ONE".equals(resolution.path("outcome").asText()) || resolution.path("customerId").asLong(-1)!=customer) return null;
        JsonNode submitted=current.get("submitted_json") instanceof String payload && !payload.isBlank()
                ? MAPPER.readTree(payload) : MAPPER.createObjectNode();
        JsonNode declared=submitted.path("declared");
        boolean samePerson=List.of("name","address","phone").stream().allMatch(field->
                selection.path("person").path(field).asText().equals(declared.path(field).asText()));
        if (!samePerson) return null;
        try {
            CounterPartyRegistrationService.confirmedPerson(declared,selection.path("kind").asText());
            return new CounterPartyRegistrationService(jdbc).resolvedPersonalCustomer(current);
        } catch (IllegalArgumentException incompletePerson) {
            return null;
        }
    }

    private static CounterIdentityMatch.Resolution operatorChoiceNeedsRecheck() {
        return new CounterIdentityMatch.Resolution(Outcome.AMBIGUOUS,null,List.of(),List.of(),"今回の指定と証明書を再確認してください");
    }

    /**
     * 預かり（証件）から読めた字を取る。証件住所は連絡住所と混ぜない。
     *
     * <p>【実測 2026-09-20・本番】預かり 9 件は<b>全件</b> `ocr_json` を持ち `ocr_status=DONE`、
     * その中の `name` と `birthDate` も<b>9/9 で非 null</b>。
     * 一方 `id_name` / `id_birth_date` の列のほうは <b>0 件</b> —— 読めた字が列へ運ばれるのは
     * 顧客へ紐付けるとき（{@code CustomerIdDocumentIntakeService} の attach）なので、
     * 接客の途中ではまだ空。<b>だから列ではなく `ocr_json` を読む。</b></p>
     *
     * <p>⚠️ 壊れた JSON でも投げない。引き当ては接客の前提ではない。</p>
     */
    private Object readIntakeOcrJson(Long intakeId) {
        if (intakeId == null) return null;
        List<Object> json = jdbc.query(
                "SELECT ocr_json FROM customer_id_document_intake WHERE id = ?",
                (rs, n) -> rs.getObject("ocr_json"), intakeId);
        return json.isEmpty() ? null : json.get(0);
    }

    /** 客が iPad で直した氏名（無ければ null） */
    static Declared readDeclared(String submittedJson) {
        if (submittedJson == null || submittedJson.isBlank()) {
            return new Declared(null);
        }
        try {
            JsonNode declared = MAPPER.readTree(submittedJson).path("declared");
            String name = blankToNull(declared.path("name").asText(null));
            return new Declared(name);
        } catch (Exception e) {
            return new Declared(null);
        }
    }

    private static String blankToNull(String s) {
        return (s == null || s.isBlank()) ? null : s.trim();
    }

    /**
     * 結果を JSON へ。
     *
     * <p>⚠️ <b>顧客の氏名は入れない</b>。id だけ置き、名前は PC が自分の権限で引く
     * —— 設備資格の通路から顧客情報が漏れる道を作らない（裁定 B-12）。</p>
     */
    static String toJson(CounterIdentityMatch.Resolution r) {
        ObjectNode o = MAPPER.createObjectNode();
        o.put("outcome", r.outcome().name());
        if (r.customerId() != null) {
            o.put("customerId", r.customerId());
        }
        ArrayNode cands = o.putArray("candidates");
        r.candidateIds().forEach(cands::add);
        ArrayNode hints = o.putArray("hints");
        r.hints().forEach(hints::add);
        o.put("reason", r.reason());
        return o.toString();
    }

    /**
     * {@link #toJson} が書いた結果から、<b>証件で一意に確かめた顧客</b>を読む（1.3 独審 HOLD・2026-09-25）。
     * ONE 以外・読めない値は null。
     *
     * <p>書く側（{@link #toJson}）と同じクラスに置く —— 鍵の名前を片方だけ変える事故を作らない。</p>
     *
     * <p>⚠️ 壊れた値は別人の証拠にしない（前端 {@code parseIdentityResolution} と同じ向き）。</p>
     */
    /** 操作員が手で選んでいた受付の結果に、その顧客を印として足す（手選びでなければそのまま） */
    static String withPicked(String json, Long picked) {
        if (picked == null || json == null) return json;
        try {
            com.fasterxml.jackson.databind.node.ObjectNode o = (com.fasterxml.jackson.databind.node.ObjectNode) MAPPER.readTree(json);
            o.put("pickedCustomerId", picked);
            return o.toString();
        } catch (Exception e) {
            return json;
        }
    }

    /**
     * 🔴 以前のお客様（証件未登録）を補う受付か（大王 2026-09-29）: 証件で誰にも当たらず（NOT_FOUND）、
     * 伝票の顧客が<b>操作員が手で選んだ人</b>か、<b>PC に並べた以前のお客様から操作員が押した人</b>。
     * 証件の有無・氏名の前方一致は呼ぶ側が見る。壊れた値は偽。
     * 2026-10-22 から hints は新たに書かない（{@link #attempt}）。hints の枝は、それより前に書かれた受付の行のためだけに残す。
     */
    static boolean legacyUpgradeTarget(String resolutionJson, long slipCustomerId) {
        if (resolutionJson == null || resolutionJson.isBlank()) return false;
        try {
            JsonNode o = MAPPER.readTree(resolutionJson);
            if (!"NOT_FOUND".equals(o.path("outcome").asText(null))) return false;
            if (o.path("pickedCustomerId").canConvertToLong()) return o.path("pickedCustomerId").asLong() == slipCustomerId;
            for (JsonNode h : o.path("hints")) {
                if (h.canConvertToLong() && h.asLong() == slipCustomerId) return true;
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    /** 操作員が手で選んだ受付の結果か（自動転記を手選びへ広げないため・09-27 裁定） */
    static boolean pickedByOperator(String resolutionJson) {
        if (resolutionJson == null || resolutionJson.isBlank()) return false;
        try {
            return MAPPER.readTree(resolutionJson).hasNonNull("pickedCustomerId");
        } catch (Exception e) {
            return false;
        }
    }

    static Long verifiedCustomerId(String resolutionJson) {
        if (resolutionJson == null || resolutionJson.isBlank()) {
            return null;
        }
        try {
            JsonNode o = MAPPER.readTree(resolutionJson);
            if (!Outcome.ONE.name().equals(o.path("outcome").asText())) {
                return null;
            }
            JsonNode id = o.path("customerId");
            return id.canConvertToLong() ? id.asLong() : null;
        } catch (Exception e) {
            return null;
        }
    }

    record Declared(String name) {
    }

    private record Row(Long customerId,String submittedJson,Long intakeId,String displayJson,String plateNo,String identityResolution) {
    }
}
