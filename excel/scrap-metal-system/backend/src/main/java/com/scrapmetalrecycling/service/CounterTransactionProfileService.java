package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.util.JapaneseNameNormalizer;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;

/** 取引の宛名・住所は本人資料と顧客マスタを変更しない。 */
@Service
@RequiredArgsConstructor
public class CounterTransactionProfileService {
    static final String SEED="transactionProfileSeed", CHOICE="transactionProfileChoice";
    private static final ObjectMapper JSON=new ObjectMapper();
    private static final ZoneId JST=ZoneId.of("Asia/Tokyo");
    private final JdbcTemplate jdbc;
    public record ValueChoice(String source,String customValue) {}
    public record ProfileChoice(String pcTabKey,String accountSelectionVersion,String identityVersion,
            String vehicleVersion,String expectedChoiceRev,ValueChoice name,ValueChoice address,
            Long slipId,Integer expectedSlipVersion) {}

    /** PCが指定した時点の登録資料をサーバーで控える。リクエスト内の控えは採用しない。 */
    static void seed(JdbcTemplate jdbc,ObjectNode display,Long customerId,String plateNo) {
        display.remove(List.of(SEED,CHOICE,"transactionProfileContext"));
        if(customerId==null || "SALE".equals(display.path("mode").asText())
                || "CORPORATE".equals(display.path("partyKind").asText())) return;
        var masters=jdbc.queryForList("SELECT name,address,customer_kind,invoice_registration FROM customers WHERE id=? AND merged_into_customer_id IS NULL",customerId);
        // 🔴 区分が空の客を個人と決めつけない（生産は customer_kind がほぼ全件 NULL・Excel の会社も NULL）。統一の判定で法人なら個人の控えを作らない
        if(masters.isEmpty() || com.scrapmetalrecycling.util.CustomerCategoryResolver.isCorporate((String)masters.getFirst().get("customer_kind"),
                (String)masters.getFirst().get("name"),(String)masters.getFirst().get("invoice_registration"))) return;
        var master=masters.getFirst();
        var seed=JSON.createObjectNode().put("accountId",customerId)
                .put("accountSelectionVersion",UUID.randomUUID().toString()).put("vehicleVersion",UUID.randomUUID().toString());
        seed.set("registered",JSON.createObjectNode().put("name",(String)master.get("name")).put("address",Objects.toString(master.get("address"),"")));
        seed.set("vehicle",vehicle(display,plateNo));
        display.set(SEED,seed);
    }
    static void plateChanged(ObjectNode display,String plateNo) {
        if(!display.path(SEED).isObject()) return;
        var seed=(ObjectNode)display.get(SEED);var vehicle=vehicle(display,plateNo);
        if(vehicle.equals(seed.path("vehicle"))) return;
        seed.set("vehicle",vehicle);seed.put("vehicleVersion",UUID.randomUUID().toString());
        display.remove(CHOICE);
    }
    private static ObjectNode vehicle(ObjectNode display,String plateNo) {
        var out=JSON.createObjectNode().put("plateNo",Objects.toString(plateNo,""));
        for(String key:List.of("plateRegion","plateClass","plateKana")) out.put(key,display.path(key).asText(""));
        return out;
    }
    static boolean applies(Map<String,Object> row) {
        var display=object(row.get("display_json"));
        return display.path(SEED).isObject() && Objects.equals(number(row.get("customer_id")),display.path(SEED).path("accountId").asLong(-1))
                && row.get("intake_id")!=null
                && "STANDARD".equals(row.get("reception_mode")) && !"SALE".equals(display.path("mode").asText())
                && List.of("INDIVIDUAL","SOLE_PROPRIETOR").contains(display.path("partySelection").path("kind").asText());
    }
    static boolean applies(JdbcTemplate jdbc,UUID id) {
        return id!=null && jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?",id).stream().anyMatch(CounterTransactionProfileService::applies);
    }
    /** 署名時の証件版を控える。後日の取り込みや修正で再解釈しない。 */
    static void captureSignedSource(JdbcTemplate jdbc,UUID id) {
        var rows=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE",id);
        if(rows.isEmpty()) return;
        var row=rows.getFirst();
        if(!applies(row)) return;
        var display=object(row.get("display_json"));var seed=(ObjectNode)display.get(SEED);
        CounterIntakeSourceProtection.lock(jdbc,((Number)row.get("intake_id")).longValue());
        seed.set("signedSource",source(jdbc,row));
        jdbc.update("UPDATE counter_sessions SET display_json=? WHERE id=?",display.toString(),id);
    }
    private static ObjectNode source(JdbcTemplate jdbc,Map<String,Object> row) {
        var out=CounterSignedSource.snapshot(jdbc,row,false);
        if(out==null || !"DONE".equals(out.path("ocr_status").asText())) throw changed("今回の証明書資料がありません");
        return out;
    }

    @Transactional(readOnly=true)
    public ObjectNode context(UUID id,String tab,Long slipId,CurrentActor actor) {
        var row=row(jdbc,id,false);requireOwner(row,tab,actor);
        return context(jdbc,row,slipId,true);
    }
    /** 普通のPC回読にも現在資料を載せる。設備通路へは渡さない。 */
    static ObjectNode pcContext(JdbcTemplate jdbc,UUID id) {
        var row=row(jdbc,id,false);
        if(!applies(row)) return null;
        return context(jdbc,row,null,false);
    }
    private static ObjectNode context(JdbcTemplate jdbc,Map<String,Object> row,Long slipId,boolean owned) {
        if(!applies(row)) return JSON.createObjectNode().put("ready",false).put("canReselect",false).put("reason","NOT_APPLICABLE");
        var display=object(row.get("display_json"));var seed=display.path(SEED);
        var out=JSON.createObjectNode().put("sessionId",row.get("id").toString()).put("pcTabKey",(String)row.get("pc_tab_key"))
                .put("accountId",number(row.get("customer_id"))).put("accountSelectionVersion",seed.path("accountSelectionVersion").asText())
                .put("vehicleVersion",seed.path("vehicleVersion").asText()).put("collected",row.get("collected_at")!=null);
        out.set("registered",seed.path("registered").deepCopy());out.set("vehicle",seed.path("vehicle").deepCopy());
        var signed=signed(jdbc,row,false);boolean ink=signed!=null;
        out.put("signed",ink).put("ready",ink && row.get("collected_at")!=null);
        ObjectNode person=ink ? confirmed(signed) : confirmed(display);
        out.set("confirmed",person);out.put("identityVersion",ink?identityVersion(row,signed):"");
        var diff=JSON.createObjectNode().put("name",!same(seed.path("registered").path("name").asText(),person.path("name").asText()))
                .put("address",!same(seed.path("registered").path("address").asText(),person.path("address").asText()));
        out.set("difference",diff);
        var choice=display.path(CHOICE);out.put("choiceRev",choice.path("choiceRev").asText(null));
        if(choice.isObject()) out.set(CHOICE,choice.deepCopy());
        boolean linked=row.get("slip_id")!=null || jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM counter_session_slips WHERE session_id=?)",Boolean.class,row.get("id"));
        // 2026-11-27 大王「还是修，当保险」: 墨跡と同意は在るのに確認した氏名・住所が空 → signed() は null だが署名は済んでいる。
        // 「署名待ち」と言うと PC は待ち続けて誰も進めない。収下後は待っても直らない理由で返し、保存は SAVE_FALLBACK へ通す。
        boolean inkedButIncomplete=!ink && row.get("consent_agreed_at")!=null && hasInk(jdbc,row);
        String reason=!List.of("IN_PROGRESS","COMPLETED").contains(row.get("status"))?"SESSION_CLOSED"
                :!ink && !inkedButIncomplete?"WAITING_SIGNATURE":row.get("collected_at")==null?"WAITING_COLLECTION"
                :inkedButIncomplete?"SIGNED_PROFILE_INCOMPLETE"
                :linked && slipId==null?"SAVED_ORDER_CONTEXT_REQUIRED":!owned?"OWNER_CONTEXT_REQUIRED":null;
        if(reason==null) reason=sourceReadReason(jdbc,row,signed);
        if(reason!=null) out.put("ready",false);
        out.put("canReselect",reason==null);out.put("reason",reason);
        if(slipId!=null) {
            var slips=jdbc.queryForList("SELECT version,transaction_profile_choice FROM slips WHERE id=? AND COALESCE(status,'SAVED')!='VOID' AND customer_id=?",slipId,row.get("customer_id"));
            boolean linkedSlip=jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM counter_session_slips WHERE session_id=? AND slip_id=?) OR EXISTS(SELECT 1 FROM counter_sessions WHERE id=? AND slip_id=?)",Boolean.class,row.get("id"),slipId,row.get("id"),slipId);
            if(slips.size()!=1 || !linkedSlip) out.put("canReselect",false).put("reason","ORDER_CONTEXT_CHANGED");
            else {
                out.put("slipId",slipId).put("expectedSlipVersion",((Number)slips.getFirst().get("version")).intValue());
                // 選択のCASは受付の現在版、画面の復元はこの伝票が保存した控え。続き伝票を混ぜない。
                if(slips.getFirst().get("transaction_profile_choice")!=null) {
                    var saved=object(slips.getFirst().get("transaction_profile_choice"));
                    out.set(CHOICE,saved);
                    // 保存済みの控えと未保存の再選択は別に返す。別伝票や古い版の回包を採用させない。
                    if(out.path("ready").asBoolean() && out.path("canReselect").asBoolean()
                            && choice.isObject() && choice.hasNonNull("slipId") && choice.path("slipId").asLong()==slipId
                            && choice.hasNonNull("expectedSlipVersion")
                            && choice.path("expectedSlipVersion").asInt()==out.path("expectedSlipVersion").asInt()
                            && !choice.path("choiceRev").asText().equals(saved.path("choiceRev").asText())
                            && List.of("accountSelectionVersion","identityVersion","vehicleVersion","choiceRev").stream()
                                .allMatch(key->choice.path(key).equals(out.path(key))))
                        out.set("pendingTransactionProfileChoice",choice.deepCopy());
                }
            }
        }
        return out;
    }
    /** GETは錠を取らず、署名した出所がまだ同じかを表示に反映する。POSTでは既存の厳格な門を再実行する。 */
    private static String sourceReadReason(JdbcTemplate jdbc,Map<String,Object> row,ObjectNode signed) {
        if("IN_PROGRESS".equals(row.get("status")) && (!(row.get("expires_at") instanceof java.sql.Timestamp expiry)
                || !expiry.toLocalDateTime().isAfter(LocalDateTime.now(JST)))) return "SESSION_EXPIRED";
        if(!confirmed(signed).equals(confirmed(object(row.get("display_json"))))) return "IDENTITY_SOURCE_CHANGED";
        try {
            if(!source(jdbc,row).equals(object(row.get("display_json")).path(SEED).path("signedSource"))) return "IDENTITY_SOURCE_CHANGED";
        } catch(CustomerIdDocumentService.IdDocumentException ex) { return "IDENTITY_SOURCE_CHANGED"; }
        return null;
    }
    /** 通常の同名同址では追加操作を求めず、同じ控えをサーバーで作る。 */
    static void defaultAfterCollect(JdbcTemplate jdbc,UUID id) {
        var rows=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE",id);
        if(rows.isEmpty()) return;
        var row=rows.getFirst();
        if(!applies(row)) return;
        var context=context(jdbc,row,null,true);
        // 裁定 96: 「A に戻す」は PC が A と決めた受付。名前も住所も A の登録のまま、もう一度は訊かない（Q4）
        boolean returned=object(row.get("display_json")).path(CounterSeparateVisitorService.VISITOR).path(CounterSeparateVisitorService.RETURNED).asBoolean();
        if(!context.path("ready").asBoolean() || (!returned && (context.path("difference").path("name").asBoolean()
                || context.path("difference").path("address").asBoolean())) || object(row.get("display_json")).has(CHOICE)) return;
        var choice=choice(context,new ValueChoice("REGISTERED",null),new ValueChoice("REGISTERED",null),number(row.get("operator_id")),returned?"RETURNED_TO_ORDER_ACCOUNT":"UNCHANGED_DEFAULT");
        store(jdbc,row,choice);
    }
    @Transactional
    public ObjectNode choose(UUID id,ProfileChoice request,CurrentActor actor) {
        if(request==null) throw new IllegalArgumentException("今回の表示資料を選んでください");
        var initial=row(jdbc,id,false);requireOwner(initial,request.pcTabKey(),actor);
        CounterSessionService.lockCustomerRows(jdbc,number(initial.get("customer_id")));
        var row=row(jdbc,id,true);requireOwner(row,request.pcTabKey(),actor);
        if(!applies(row)) throw changed("この受付は取引表示の選択対象ではありません");
        var context=context(jdbc,row,request.slipId(),true);
        if(!context.path("canReselect").asBoolean()) throw changed("署名済みの資料を受け取ってから選んでください（"+context.path("reason").asText()+"）");
        if((request.slipId()==null)!=(request.expectedSlipVersion()==null)) throw changed("保存済み伝票の版を指定してください");
        if(request.slipId()!=null) {
            var slips=jdbc.queryForList("SELECT version FROM slips WHERE id=? FOR UPDATE",request.slipId());
            if(slips.size()!=1 || ((Number)slips.getFirst().get("version")).intValue()!=request.expectedSlipVersion()) throw changed("伝票が更新されました");
        }
        requireSource(jdbc,row);
        if(!Objects.equals(request.accountSelectionVersion(),context.path("accountSelectionVersion").asText())
                || !Objects.equals(request.identityVersion(),context.path("identityVersion").asText())
                || !Objects.equals(request.vehicleVersion(),context.path("vehicleVersion").asText())
                || !Objects.equals(request.expectedChoiceRev(),context.path("choiceRev").asText(null))) throw changed("今回の資料または選択が更新されました");
        var choice=choice(context,request.name(),request.address(),actor.operatorId(),"OPERATOR_CHOICE");
        if(request.slipId()!=null) choice.put("slipId",request.slipId()).put("expectedSlipVersion",request.expectedSlipVersion());
        store(jdbc,row,choice);return choice;
    }
    /** 署名済みの受付で通常の選択ができないときの出口（大王 2026-10-12 A）: 登録の氏名・住所で保存し、署名は伝票へ結ぶ */
    public static final String SOURCE_CHANGED_REGISTERED = "SOURCE_CHANGED_REGISTERED";
    /** 法定台帳の確認理由に足す一言（本人確認記録で「来源有変化，按登記保存」と分かる） */
    public static final String FALLBACK_LEDGER_NOTE = "本人資料の出所に変化あり・登録の氏名住所で保存";
    public record RegisteredFallback(String pcTabKey, Long slipId, Integer expectedSlipVersion) {}
    /** 登録保存を使ってよい「選び直せない」理由（A 審 #786 P1）。署名・収下を待つ間（WAITING_*）・担当者違い等は入れない */
    static final java.util.Set<String> FALLBACK_REASONS = java.util.Set.of(
            "IDENTITY_SOURCE_CHANGED","ORDER_CONTEXT_CHANGED","SAVED_ORDER_CONTEXT_REQUIRED","SESSION_EXPIRED","SIGNED_PROFILE_INCOMPLETE");

    /**
     * 🔴 生産 101147（10-12）: 署名した客の受付が「選び直せない」状態（出所の変化・別受付で保存済みの伝票 等）になると、
     * PC には「受付の資料を使わずに続ける」しか残らず、押すと<b>署名が伝票から外れた</b>。大王 A: 署名済みの受付の出口は
     * 「登録の氏名と住所で保存（署名はそのまま印字）」にし、本人確認記録に一言を残す。営業は止めない。
     *
     * <p>通常の選択ができる便では使えない（その便は普通に選ぶ）。署名の墨跡があること・受付の担当者とタブが同じことは見る。
     * 氏名は主档（seed.registered）の名前。住所は主档、空なら署名時に確認した住所。</p>
     */
    @Transactional
    public ObjectNode registeredFallback(UUID id,RegisteredFallback request,CurrentActor actor) {
        if(request==null) throw new IllegalArgumentException("受付のタブを指定してください");
        var initial=row(jdbc,id,false);requireOwner(initial,request.pcTabKey(),actor);
        CounterSessionService.lockCustomerRows(jdbc,number(initial.get("customer_id")));
        var row=row(jdbc,id,true);requireOwner(row,request.pcTabKey(),actor);
        if(!applies(row)) throw changed("この受付は取引表示の選択対象ではありません");
        if(!List.of("IN_PROGRESS","COMPLETED").contains(row.get("status"))) throw changed("この受付は終了しています");
        if(!hasInk(jdbc,row)) throw changed("署名がまだありません");
        if((request.slipId()==null)!=(request.expectedSlipVersion()==null)) throw changed("保存済み伝票の版を指定してください");
        if(request.slipId()!=null) {
            var slips=jdbc.queryForList("SELECT version,customer_id FROM slips WHERE id=? FOR UPDATE",request.slipId());
            if(slips.size()!=1 || ((Number)slips.getFirst().get("version")).intValue()!=request.expectedSlipVersion()
                    || !Objects.equals(number(slips.getFirst().get("customer_id")),number(row.get("customer_id")))) throw changed("伝票が更新されました");
        }
        // A 審 #786 P1: 後端の門は前端より広くしない。「選び直せない」理由が白名単のときだけ（WAITING_* ＝収下前・先に署名して認人前は使わせない。
        // 収下前は理由が必ず WAITING_COLLECTION 以前になるので、収下の有無はこの白名単で決まる）。
        // 「証件で別人」は保存の G6（SlipService.refuseSlipForAnotherPerson: 待認の未決＋verifiedOtherPerson）が受付を名乗る保存すべてで見る
        var context=context(jdbc,row,request.slipId(),true);
        if(context.path("ready").asBoolean() && context.path("canReselect").asBoolean()) throw changed("通常どおり氏名と住所を選んでください");
        if(!FALLBACK_REASONS.contains(context.path("reason").asText(""))) throw changed("この状態では登録の氏名と住所で保存できません（"+context.path("reason").asText()+"）");
        var registered=object(row.get("display_json")).path(SEED).path("registered");
        String name=JapaneseNameNormalizer.normalize(registered.path("name").asText(""));
        String address=registered.path("address").asText("").strip();
        String addressSource="REGISTERED";
        if(address.isBlank()) {address=context.path("confirmed").path("address").asText("").strip();addressSource="CONFIRMED_IDENTITY";}
        if(name==null || name.isBlank() || address.isBlank()) throw changed("登録の氏名と住所がありません");
        var choice=JSON.createObjectNode().put("choiceRev",UUID.randomUUID().toString());
        for(String key:List.of("accountSelectionVersion","identityVersion","vehicleVersion")) choice.set(key,context.path(key).deepCopy());
        choice.set("name",JSON.createObjectNode().put("source","REGISTERED").put("value",name));
        choice.set("address",JSON.createObjectNode().put("source",addressSource).put("value",address));
        choice.put("chosenByOperatorId",actor.operatorId()).put("chosenAt",LocalDateTime.now(JST).toString())
                .put("generatedBy",SOURCE_CHANGED_REGISTERED).put("reason",context.path("reason").asText(null));
        if(request.slipId()!=null) choice.put("slipId",request.slipId()).put("expectedSlipVersion",request.expectedSlipVersion());
        store(jdbc,row,choice);return choice;
    }
    /** 署名の墨跡が 1 行在るか（人の資料の中身は見ない —— 出所の変化で signed() が null でも出口は使える） */
    private static boolean hasInk(JdbcTemplate jdbc,Map<String,Object> row) {
        var ink=jdbc.queryForList("SELECT image_png,point_count,stroke_count FROM counter_signatures WHERE session_id=?",row.get("id"));
        return row.get("signed_at")!=null && ink.size()==1 && ink.getFirst().get("image_png") instanceof byte[] png && png.length>0
                && number(ink.getFirst().get("point_count"))>=1 && number(ink.getFirst().get("stroke_count"))>=1;
    }
    private static ObjectNode choice(ObjectNode context,ValueChoice name,ValueChoice address,long actor,String generatedBy) {
        var choice=JSON.createObjectNode().put("choiceRev",UUID.randomUUID().toString());
        for(String key:List.of("accountSelectionVersion","identityVersion","vehicleVersion")) choice.set(key,context.path(key).deepCopy());
        choice.set("name",resolve(context,"name",name,100));choice.set("address",resolve(context,"address",address,300));
        choice.put("chosenByOperatorId",actor).put("chosenAt",LocalDateTime.now(JST).toString()).put("generatedBy",generatedBy);
        return choice;
    }
    private static ObjectNode resolve(ObjectNode context,String field,ValueChoice request,int max) {
        if(request==null || !List.of("REGISTERED","CONFIRMED_IDENTITY","CUSTOM").contains(Objects.toString(request.source(),""))) throw new IllegalArgumentException("資料の出所を選んでください");
        if(!"CUSTOM".equals(request.source()) && request.customValue()!=null) throw new IllegalArgumentException("登録資料の値はサーバーが確定します");
        String value="CUSTOM".equals(request.source())?request.customValue():context.path("REGISTERED".equals(request.source())?"registered":"confirmed").path(field).asText("");
        value="name".equals(field)?JapaneseNameNormalizer.normalize(value):value==null?null:value.strip();
        if(value==null || value.isBlank() || value.length()>max) throw new IllegalArgumentException("name".equals(field)?"氏名は1〜100文字で入力してください":"住所は1〜300文字で入力してください");
        return JSON.createObjectNode().put("source",request.source()).put("value",value);
    }
    private static void store(JdbcTemplate jdbc,Map<String,Object> row,ObjectNode choice) {
        var display=object(row.get("display_json"));display.set(CHOICE,choice.deepCopy());
        jdbc.update("UPDATE counter_sessions SET display_json=?,updated_at=? WHERE id=?",display.toString(),LocalDateTime.now(JST),row.get("id"));
    }
    /** 呼出し元の伝票トランザクション内で、選択を再検証して控えとして返す。 */
    static ObjectNode snapshotForSave(JdbcTemplate jdbc,UUID id,CreateSlipRequest request) {
        return snapshotForSave(jdbc,id,request,null,null);
    }
    /** 保存を止めた代わりの控えの印（大王 2026-10-14 15:1x「阻挡营业…打印总是被挡」・10-10「宁可错了也不能挡营业」） */
    public static final String SAVE_FALLBACK = "SAVE_FALLBACK";
    /** 本人確認記録の確認理由に残す一言（客が確かめた氏名・住所ではない、と台帳で分かるように・総司令 10-14 b） */
    public static final String SAVE_FALLBACK_LEDGER_NOTE = "取引の氏名住所は確定できず・PC の入力値で保存（客の確認ではない）";
    /**
     * 🔴 保存の門で「今回の表示資料」が選ばれていない・版が古い・欄と食い違うとき、<b>保存を止めない</b>。
     * 操作員がいま画面に出している氏名と住所（住所が空なら受付時点の登録住所）で控えを作り、印 {@link #SAVE_FALLBACK} と
     * 理由を残して保存を続ける。客に確認・署名をやり直させない。
     * <p>止めるのは取り違えだけ: 買取の受付を販売伝票へ／受付と別の顧客へ（人違いの門 {@code refuseSlipForAnotherPerson} も呼出し元で従来どおり）。</p>
     */
    static ObjectNode snapshotForSave(JdbcTemplate jdbc,UUID id,CreateSlipRequest request,Long slipId,Integer slipVersion) {
        try {
            return strictSnapshotForSave(jdbc,id,request,slipId,slipVersion);
        } catch(CustomerIdDocumentService.IdDocumentException ex) {
            if(id==null) return null;
            var rows=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?",id);
            if(rows.isEmpty() || !applies(rows.getFirst())) return null;
            var row=rows.getFirst();
            // 降級は「客が確認を終えた後」だけ（A 審査 #841 P1）: 署名の墨跡が在り、OCR から収下済み。
            // 署名前に通すと伝票・台帳の本人確認が署名より先に書かれる（09-19「署名は明細より前」）。署名しない客は強制印刷の出口へ
            if(!hasInk(jdbc,row) || row.get("collected_at")==null) throw ex;
            // 取り違え（買取の受付を販売へ・別の顧客へ・別の PC タブから）だけは従来どおり止める —— 署名が他人・他種の伝票へ載る。
            // 別の顧客を先に止めるのは呼出し元 SlipService.refuseSlipForAnotherPerson（G6・新規 POST も更新 PUT も snapshotForSave の前）。
            // ここの顧客一致は二重の守り —— 外しても用例 theFallbackNeverCoversASaveForAnotherCustomer は G6 で 409 のまま（A 審査 #841 P3 で実測）
            if(!"PURCHASE".equals(request.getSlipType())
                    || !Objects.equals(request.getCustomerId(),number(row.get("customer_id")))
                    || !Objects.equals(request.getCounterPcTabKey(),row.get("pc_tab_key"))) throw ex;
            org.slf4j.LoggerFactory.getLogger(CounterTransactionProfileService.class)
                    .warn("取引表示資料の門を止めずに保存: session={} slipId={} reason={}",id,slipId,ex.getMessage());
            return saveFallback(row,request,slipId,slipVersion,ex.getMessage());
        }
    }
    static ObjectNode saveFallback(Map<String,Object> row,CreateSlipRequest request,Long slipId,Integer slipVersion,String reason) {
        var seed=object(row.get("display_json")).path(SEED);
        String name=JapaneseNameNormalizer.normalize(Objects.toString(request.getCustomerName(),""));
        String typed=request.getTransactionAddress()==null?"":request.getTransactionAddress().strip();
        String address=!typed.isEmpty()?typed:seed.path("registered").path("address").asText("").strip();
        var choice=JSON.createObjectNode().put("choiceRev",UUID.randomUUID().toString());
        for(String key:List.of("accountSelectionVersion","vehicleVersion")) choice.set(key,seed.path(key).deepCopy());
        choice.set("name",JSON.createObjectNode().put("source","CUSTOM").put("value",name));
        choice.set("address",JSON.createObjectNode().put("source",typed.isEmpty()?"REGISTERED":"CUSTOM").put("value",address));
        choice.put("chosenAt",LocalDateTime.now(JST).toString()).put("generatedBy",SAVE_FALLBACK)
                .put("fallbackReason",reason==null?"":reason.length()>200?reason.substring(0,200):reason);
        if(slipId!=null) choice.put("slipId",slipId).put("expectedSlipVersion",slipVersion);
        return choice;
    }
    /** 署名なしで強制印刷した伝票の印（大王 2026-10-14「绝对强制，别再挡营业」・草稿 D pc-force-print-v1 を問答卡で採用） */
    public static final String FORCED_PRINT = "FORCED_PRINT";
    /** 本人確認記録の確認理由に残す一言（台帳は「未確認・要補完」・紙には何も足さない） */
    public static final String FORCED_PRINT_LEDGER_NOTE = "未確認・要補完（署名なしで強制印刷）";
    /** 署名を済ませた受付の伝票を強制印刷した便（裁定 195: 署名は残る）。「署名なし」と事実に反することを書かない */
    public static final String FORCED_PRINT_SIGNED_LEDGER_NOTE = "未確認・要補完（署名ありで強制印刷）";
    /**
     * 🔴 強制印刷の控え。受付・署名・表示資料の選択を一切見ず、PC の画面の氏名と住所をそのまま控える。
     * 住所が空なら主档の住所を写すだけ（主档は書き換えない）。誰がいつ押したかを残す。
     */
    /** 押した人はログイン中の操作員（JWT）。画面で選んだ担当は代理で打てるので、留痕には使わない。HTTP 外の呼び出しだけ画面の担当へ落とす。 */
    private static String forcedBy(CreateSlipRequest request) {
        var attributes=org.springframework.web.context.request.RequestContextHolder.getRequestAttributes();
        if(attributes instanceof org.springframework.web.context.request.ServletRequestAttributes servlet
                && servlet.getRequest().getAttribute("operatorName") instanceof String login && !login.isBlank()) return login;
        return Objects.toString(request.getOperatorName(),"");
    }
    public static ObjectNode forcedPrintSnapshot(CreateSlipRequest request,String masterAddress) {
        String name=JapaneseNameNormalizer.normalize(Objects.toString(request.getCustomerName(),""));
        String typed=request.getTransactionAddress()==null?"":request.getTransactionAddress().strip();
        String master=masterAddress==null?"":masterAddress.strip();
        var choice=JSON.createObjectNode().put("choiceRev",UUID.randomUUID().toString());
        choice.set("name",JSON.createObjectNode().put("source","CUSTOM").put("value",name));
        choice.set("address",JSON.createObjectNode().put("source",typed.isEmpty()&&!master.isEmpty()?"REGISTERED":"CUSTOM")
                .put("value",typed.isEmpty()?master:typed));
        String now=LocalDateTime.now(JST).toString();
        choice.put("chosenAt",now).put("generatedBy",FORCED_PRINT)
                .put("forcedAt",now).put("forcedBy",forcedBy(request));
        return choice;
    }
    /** 保存済みの控え（{@code slips.transaction_profile_choice}）が強制印刷か */
    public static boolean isForcedPrint(String choiceJson) {
        return choiceJson!=null && choiceJson.contains("\""+FORCED_PRINT+"\"");
    }
    /** 強制印刷の控えに書いた時刻（JST の forcedAt）を epoch ms で。強制印刷でない・読めないなら null */
    public static Long forcedAtMs(String choiceJson) {
        if(!isForcedPrint(choiceJson)) return null;
        try {
            JsonNode choice=JSON.readTree(choiceJson);
            if(!FORCED_PRINT.equals(choice.path("generatedBy").asText(null))) return null;
            String at=choice.path("forcedAt").asText("");
            return at.isEmpty()?null:LocalDateTime.parse(at).atZone(JST).toInstant().toEpochMilli();
        } catch(com.fasterxml.jackson.core.JsonProcessingException|java.time.format.DateTimeParseException e) {
            return null;
        }
    }
    /** その伝票が強制印刷か（印刷・記入の門が受付を見る前に通すため） */
    public static boolean isForcedPrint(JdbcTemplate jdbc,Long slipId) {
        if(slipId==null) return false;
        return jdbc.queryForList("SELECT transaction_profile_choice FROM slips WHERE id=?",String.class,slipId)
                .stream().anyMatch(CounterTransactionProfileService::isForcedPrint);
    }
    private static ObjectNode strictSnapshotForSave(JdbcTemplate jdbc,UUID id,CreateSlipRequest request,Long slipId,Integer slipVersion) {
        if((slipId==null)!=(slipVersion==null)) throw changed("保存済み伝票の版を指定してください");
        if(id==null) {if(request.getCounterProfileChoiceRev()!=null) throw changed("元の受付を指定してください");return null;}
        var row=row(jdbc,id,true);
        if(!applies(row)) {if(request.getCounterProfileChoiceRev()!=null) throw changed("受付の選択対象が変わりました");return null;}
        var choice=object(row.get("display_json")).path(CHOICE);
        // 新受付は旧URL・省略した版でも選択を飛ばさない。同名同址の既定だけは追加操作を求めない。
        if(!choice.isObject()) throw changed("今回の氏名と住所を選んでから保存してください");
        if(SOURCE_CHANGED_REGISTERED.equals(choice.path("generatedBy").asText())) {
            // 大王 A（10-12）: 出所の門は掛けない（掛けられないから出口を使った）。担当者・タブ・顧客・署名の墨跡・選んだ値・版だけを見る
            CounterSeparateVisitorService.requireHttpWriter(jdbc,id,request.getCounterPcTabKey());
            if(!List.of("IN_PROGRESS","COMPLETED").contains(row.get("status")) || !"PURCHASE".equals(request.getSlipType())
                    || !Objects.equals(request.getCounterPcTabKey(),row.get("pc_tab_key"))
                    || !Objects.equals(request.getCustomerId(),number(row.get("customer_id"))) || !hasInk(jdbc,row)
                    || !Objects.equals(request.getCounterProfileChoiceRev(),choice.path("choiceRev").asText(null))
                    || !Objects.equals(JapaneseNameNormalizer.normalize(request.getCustomerName()),choice.path("name").path("value").asText())
                    || !Objects.equals(request.getTransactionAddress(),choice.path("address").path("value").asText())
                    || !Objects.equals(slipId,choice.hasNonNull("slipId")?choice.path("slipId").asLong():null)
                    || !Objects.equals(slipVersion,choice.hasNonNull("expectedSlipVersion")?choice.path("expectedSlipVersion").asInt():null))
                throw changed("登録の氏名と住所で保存し直してください");
            return ((ObjectNode)choice).deepCopy();
        }
        boolean unchangedDefault=request.getCounterProfileChoiceRev()==null
                && List.of("UNCHANGED_DEFAULT","RETURNED_TO_ORDER_ACCOUNT").contains(choice.path("generatedBy").asText());
        CounterSeparateVisitorService.requireHttpWriter(jdbc,id,request.getCounterPcTabKey());
        requireSource(jdbc,row);var context=context(jdbc,row,slipId,true);
        if(!"PURCHASE".equals(request.getSlipType()) || !context.path("ready").asBoolean()
                || (slipId!=null && !context.path("canReselect").asBoolean()) || !Objects.equals(request.getCounterPcTabKey(),row.get("pc_tab_key"))
                || !Objects.equals(request.getCustomerId(),number(row.get("customer_id")))
                || (!unchangedDefault && !Objects.equals(request.getCounterProfileChoiceRev(),choice.path("choiceRev").asText(null)))
                || (!unchangedDefault && !Objects.equals(request.getCounterAccountSelectionVersion(),choice.path("accountSelectionVersion").asText()))
                || (!unchangedDefault && !Objects.equals(request.getCounterVehicleVersion(),choice.path("vehicleVersion").asText()))
                || !context.path("identityVersion").asText().equals(choice.path("identityVersion").asText())
                || !context.path("vehicleVersion").asText().equals(choice.path("vehicleVersion").asText())
                || !Objects.equals(JapaneseNameNormalizer.normalize(request.getCustomerName()),choice.path("name").path("value").asText())
                || (!(unchangedDefault && request.getTransactionAddress()==null)
                    && !Objects.equals(request.getTransactionAddress(),choice.path("address").path("value").asText()))) throw changed("今回の表示資料を選び直してから保存してください");
        var vehicle=context.path("vehicle");
        if(!com.scrapmetalrecycling.util.NullableJsonText.same(vehicle.path("plateNo"),request.getPlateNo())
                || !same(request.getPlateRegion(),vehicle.path("plateRegion").asText())
                || !same(request.getPlateClass(),vehicle.path("plateClass").asText())
                || !same(request.getPlateKana(),vehicle.path("plateKana").asText())) throw changed("今回の車牌が更新されました");
        if(!unchangedDefault && request.getCounterNameChoiceVersion()!=null) throw changed("旧表示名の版と新しい資料の版を混在させないでください");
        if(!Objects.equals(slipId,choice.hasNonNull("slipId")?choice.path("slipId").asLong():null)
                || !Objects.equals(slipVersion,choice.hasNonNull("expectedSlipVersion")?choice.path("expectedSlipVersion").asInt():null))
            throw changed("元の保存済み伝票の版から表示資料を選んでください");
        return ((ObjectNode)choice).deepCopy();
    }
    /** 同じ保存済み控えは、他の続き伝票の再選択に引きずられない。 */
    static boolean requireSavedProfile(JdbcTemplate jdbc,UUID id,long slipId,CreateSlipRequest request) {
        // 🔴 保存済みの控えと合わない → 止めずに false（呼出し元が snapshotForSave へ進み、合わなければ SAVE_FALLBACK で保存する）
        try { return strictRequireSavedProfile(jdbc,id,slipId,request); }
        catch(CustomerIdDocumentService.IdDocumentException ex) {
            org.slf4j.LoggerFactory.getLogger(CounterTransactionProfileService.class)
                    .warn("保存済み控えの門を止めずに再選択へ: session={} slipId={} reason={}",id,slipId,ex.getMessage());
            return false;
        }
    }
    private static boolean strictRequireSavedProfile(JdbcTemplate jdbc,UUID id,long slipId,CreateSlipRequest request) {
        var slips=jdbc.queryForList("SELECT customer_id,transaction_profile_choice,plate_no,plate_region,plate_class,plate_kana FROM slips WHERE id=?",slipId);
        if(slips.isEmpty() || slips.getFirst().get("transaction_profile_choice")==null) return false;
        var frozen=object(slips.getFirst().get("transaction_profile_choice"));
        if(request.getCounterProfileChoiceRev()!=null && !request.getCounterProfileChoiceRev().equals(frozen.path("choiceRev").asText())) return false;
        if(id==null || !Objects.equals(request.getCustomerId(),number(slips.getFirst().get("customer_id")))) throw changed("元の取引先と受付を維持してください");
        var row=row(jdbc,id,true);
        CounterSeparateVisitorService.requireHttpWriter(jdbc,id,request.getCounterPcTabKey());
        boolean fallback=SOURCE_CHANGED_REGISTERED.equals(frozen.path("generatedBy").asText());
        // 登録の氏名・住所で保存した伝票（大王 A）は出所の門を掛けない（掛けられないから出口を使った）。担当者・顧客・車牌は見る
        if(!fallback) requireSource(jdbc,row);
        if(!Objects.equals(request.getCounterPcTabKey(),row.get("pc_tab_key"))
                || !Objects.equals(number(row.get("customer_id")),request.getCustomerId())
                || (!fallback && !frozen.path("identityVersion").asText().equals(context(jdbc,row,slipId,true).path("identityVersion").asText()))) throw changed("元の署名資料と取引先を確認してください");
        var slip=slips.getFirst();
        if(!same(request.getPlateNo(),Objects.toString(slip.get("plate_no"),""))
                || !same(request.getPlateRegion(),Objects.toString(slip.get("plate_region"),""))
                || !same(request.getPlateClass(),Objects.toString(slip.get("plate_class"),""))
                || !same(request.getPlateKana(),Objects.toString(slip.get("plate_kana"),""))) throw changed("車牌を変えた後は今回の表示資料を選び直してください");
        return true;
    }
    private static void requireSource(JdbcTemplate jdbc,Map<String,Object> row) {
        if(!List.of("IN_PROGRESS","COMPLETED").contains(row.get("status"))
                || ("IN_PROGRESS".equals(row.get("status")) && (!(row.get("expires_at") instanceof java.sql.Timestamp expiry)
                    || !expiry.toLocalDateTime().isAfter(LocalDateTime.now(JST))))) throw changed("この受付は終了または期限切れです");
        if(CounterSeparateVisitorService.separate(row)) CounterSeparateVisitorService.requireSignedSource(jdbc,(UUID)row.get("id"));
        else {
            CounterDocumentCustomerChoiceService.requireAgentSource(jdbc,row,object(row.get("display_json")).path(CounterDocumentCustomerChoiceService.VERSION).asText(null),true);
            Long other=CounterSessionService.verifiedOtherPerson(jdbc,(UUID)row.get("id"),number(row.get("customer_id")));
            if(other!=null || signed(jdbc,row,true)==null
                    || !source(jdbc,row).equals(object(row.get("display_json")).path(SEED).path("signedSource"))) throw changed("今回の本人資料と署名を確認できません");
        }
    }
    private static ObjectNode signed(JdbcTemplate jdbc,Map<String,Object> row,boolean strict) {
        if(row.get("signed_at")==null || row.get("consent_agreed_at")==null) return null;
        var ink=jdbc.queryForList("SELECT display_json,image_png,point_count,stroke_count FROM counter_signatures WHERE session_id=?",row.get("id"));
        if(ink.size()!=1 || !(ink.getFirst().get("image_png") instanceof byte[] png) || png.length==0
                || number(ink.getFirst().get("point_count"))<1 || number(ink.getFirst().get("stroke_count"))<1) return null;
        var signed=object(ink.getFirst().get("display_json"));var person=confirmed(signed);
        if(person.path("name").asText().isBlank() || person.path("address").asText().isBlank()) return null;
        if(strict && !person.equals(confirmed(object(row.get("display_json"))))) throw changed("署名した本人資料が変わりました");
        return signed;
    }
    private static ObjectNode confirmed(ObjectNode display) {
        var visitor=display.path(CounterSeparateVisitorService.VISITOR);
        var person=visitor.isObject()?visitor.path("person"):display.path("partySelection").path("person");
        var out=object(person);// 裁定 96: 証件の人として署名した後に A へ戻した受付は、署名した本人資料と同じ物として比べる
        out.put("source",visitor.isObject() && !visitor.path(CounterSeparateVisitorService.RETURNED).asBoolean()?"TRANSACTION_VISITOR":"CONFIRMED_PROFILE");
        return out;
    }
    private static String identityVersion(Map<String,Object> row,ObjectNode signed) {
        var visitor=signed.path(CounterSeparateVisitorService.VISITOR);
        if(visitor.isObject()) return visitor.path("version").asText();
        return UUID.nameUUIDFromBytes((row.get("id")+":"+row.get("intake_id")+":"+signed).getBytes(StandardCharsets.UTF_8)).toString();
    }
    private static void requireOwner(Map<String,Object> row,String tab,CurrentActor actor) {
        if(actor==null || actor.role()==null || !List.of("ADMIN","OPERATOR").contains(actor.role()) || !Objects.equals(actor.operatorId(),number(row.get("operator_id")))
                || tab==null || !tab.equals(row.get("pc_tab_key"))) throw new ForbiddenOperationException("元の操作員とタブで今回の資料を選んでください");
    }
    private static Map<String,Object> row(JdbcTemplate jdbc,UUID id,boolean lock) {
        var rows=jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?"+(lock?" FOR UPDATE":""),id);
        if(rows.isEmpty()) throw changed("元の受付がありません");return rows.getFirst();
    }
    private static ObjectNode object(Object raw) {return CounterSeparateVisitorService.object(raw);}
    private static Long number(Object value) {return value instanceof Number n?n.longValue():-1L;}
    /**
     * 空白（半角・全角・語の間も）は違いにしない —— {@code CounterSeparateVisitorService.comparable} と同じ口径。
     * 🔴 生産 101147（10-12）: 主档「合成太郎」と署名「合成 太郎」の空白 1 つで既定の控えが作られず、保存が「選んでから」で止まった。
     */
    private static boolean same(String a,String b) {return comparable(a).equals(comparable(b));}
    private static String comparable(String value) {return Objects.toString(JapaneseNameNormalizer.normalize(value),"").replaceAll("[\\s\\u3000]+","");}
    private static CustomerIdDocumentService.IdDocumentException changed(String message) {
        return new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT,"COUNTER_PROFILE_CHOICE_CHANGED",message);
    }
}
