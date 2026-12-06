package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import static com.scrapmetalrecycling.service.CustomerIdDocumentService.IdDocumentException;

/** Read/copy the actual current receipt image; no customer/profile/identity confirmation writes. */
@Service @RequiredArgsConstructor
public class CounterIntakeOcrViewService {
    private static final ObjectMapper JSON=new ObjectMapper();
    private final JdbcTemplate jdbc;
    private final CustomerIdDocumentAuditService audit;
    private final IdDocumentOcrService ocr;
    public record View(long intakeId,String sha256,String ocrStatus,JsonNode fields,String error) {}

    @Transactional
    public View read(long intakeId,UUID sessionId,String expectedSha256,CurrentActor actor) {
        var row=current(intakeId,sessionId,expectedSha256,actor);
        audit.recordIntake(intakeId,(String)row.get("side"),"INTAKE_VIEW",actor,"受付証明書の読み取り結果を閲覧");
        return view(row);
    }

    @Transactional
    public View retry(long intakeId,UUID sessionId,String expectedSha256,CurrentActor actor) {
        if(expectedSha256==null || !expectedSha256.matches("[0-9a-f]{64}"))
            throw new IdDocumentException(HttpStatus.BAD_REQUEST,"SOURCE_REQUIRED","現在の画像を確認してください");
        var row=current(intakeId,sessionId,expectedSha256,actor);
        String state=(String)row.get("ocr_status");
        View current=view(row);
        if("DONE".equals(current.ocrStatus()) || "PENDING".equals(state)) return current;
        CounterIntakeSourceProtection.requireMutable(jdbc,intakeId);
        if(ocr.intakeInFlight(intakeId)) return current;
        if(row.get("byte_size")==null || ((Number)row.get("byte_size")).longValue()<=0)
            throw new IdDocumentException(HttpStatus.CONFLICT,"IMAGE_MISSING","証明書の画像がありません");
        int updated=jdbc.update("UPDATE customer_id_document_intake SET ocr_status='PENDING',ocr_error=NULL,ocr_json=? "
            + "WHERE id=? AND sha256=? AND ocr_status IS NOT DISTINCT FROM ? AND image_bytes IS NOT NULL",
            IdDocumentOcrService.receiptCopyIntent(expectedSha256),intakeId,expectedSha256,state);
        if(updated!=1) throw new IdDocumentException(HttpStatus.CONFLICT,"OCR_STATE_CHANGED","画像の読み取り状態を再確認してください");
        audit.recordIntake(intakeId,(String)row.get("side"),"INTAKE_VIEW",actor,"受付証明書の読み取りを再要求");
        row.put("ocr_status","PENDING");row.put("ocr_error",null);
        ocr.scheduleIntakeCopyAfterCommit(intakeId);
        return view(row);
    }

    private Map<String,Object> current(long intakeId,UUID sessionId,String sha,CurrentActor actor) {
        if(actor==null || (!actor.isAdmin() && !"OPERATOR".equals(actor.role())))
            throw new IdDocumentException(HttpStatus.FORBIDDEN,"ROLE_REQUIRED","証明書の閲覧権限がありません");
        var sessions=jdbc.queryForList("SELECT customer_id,test_mode FROM counter_sessions WHERE id=? AND intake_id=? "
            + "AND status IN ('PENDING','IN_PROGRESS','SUSPENDED','COMPLETED') FOR UPDATE",sessionId,intakeId);
        if(sessions.isEmpty()) throw new IdDocumentException(HttpStatus.NOT_FOUND,"NOT_CURRENT_INTAKE","この受付の現在の証明書ではありません");
        var rows=jdbc.queryForList("SELECT id,side,sha256,byte_size,ocr_status,ocr_json,ocr_error,is_test,attached_customer_id "
            + "FROM customer_id_document_intake WHERE id=? FOR UPDATE",intakeId);
        if(rows.isEmpty()) throw new IdDocumentException(HttpStatus.NOT_FOUND,"NOT_FOUND","証明書がありません");
        var row=rows.getFirst();var session=sessions.getFirst();
        if(!Objects.equals(row.get("is_test"),session.get("test_mode"))
            || (row.get("attached_customer_id")!=null && !Objects.equals(row.get("attached_customer_id"),session.get("customer_id"))))
            throw new IdDocumentException(HttpStatus.CONFLICT,"OWNER_CHANGED","証明書の受付と所属を再確認してください");
        if(sha!=null && !sha.equals(row.get("sha256")))
            throw new IdDocumentException(HttpStatus.CONFLICT,"IMAGE_CHANGED","証明書の画像が変わりました。開き直してください");
        return row;
    }
    private View view(Map<String,Object> row) {
        ObjectNode fields=JSON.createObjectNode();String state=(String)row.get("ocr_status");String error=(String)row.get("ocr_error");
        if("DONE".equals(state)) {
            try {
                JsonNode raw=JSON.readTree(String.valueOf(row.get("ocr_json")));
                if(raw==null || !raw.isObject()) throw new IllegalArgumentException("Not an OCR object");
                for(String key:List.of("name","address","birthDate","docNo","docType","expiresOn","phone","companyName","contactName")) {
                    JsonNode value=raw==null?null:raw.get(key);
                    if(value!=null && value.isTextual()) fields.put(key,value.asText());
                }
                // Preserve the existing OcrFields invariant for legacy rows as well as new results.
                if(IdDocumentOcrClient.MY_NUMBER_DOC_TYPE.equals(fields.path("docType").asText())) fields.remove("docNo");
                if(fields.isEmpty()) throw new IllegalArgumentException("No copyable OCR fields");
            } catch(Exception unreadable) {state="FAILED";fields.removeAll();error="保存された読み取り結果を読み出せません";}
        }
        return new View(((Number)row.get("id")).longValue(),(String)row.get("sha256"),state==null?"NONE":state,fields,error);
    }
}
