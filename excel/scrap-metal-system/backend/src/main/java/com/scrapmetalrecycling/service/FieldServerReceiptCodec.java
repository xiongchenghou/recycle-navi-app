package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.springframework.stereotype.Service;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;

/** Internal receipts are a separate storage protocol, never a seventh client producer. */
@Service
public class FieldServerReceiptCodec {
    public static final String WIRE="field-server/1";
    public static final String DIGEST="field-server-digest/1";
    public static final String KIND="internalLeaseCleanup";
    public static final String ACTION="terminalLeaveRevoke";
    private final FieldBusinessCodec json;
    public FieldServerReceiptCodec(FieldBusinessCodec json){this.json=json;}
    public record Receipt(String requestId,String digest,byte[] bytes) {}
    public Receipt cleanup(SharedWorkPrincipal subject,UUID work,String line,long epoch,long seq,long beforeVersion,long beforeFence,String reason) {
        String id="srv-revoke-"+UUID.randomUUID();long version=beforeVersion+1,fence=beforeFence+1;
        String digest=FieldBusinessCodec.sha256(FieldBusinessCodec.frame(Arrays.asList(
            WIRE,DIGEST,KIND,ACTION,id,subject.kind(),subject.id(),subject.deviceKey(),subject.shiftId().toString(),
            work.toString(),line,epoch,seq,beforeVersion,beforeFence,version,fence,reason)));
        Object result=object("workId",work.toString(),"requestId",id,"outcome","accepted","reasonCode",null,
            "cursor",object("epoch",epoch,"seq",seq),"lineId",line,"lineVersion",version,"fence",fence,
            "lease",object("held",false,"holderRef",null,"expiresAtMs",null),"revocationReason",reason,
            "subject",object("principalKind",subject.kind(),"principalId",subject.id(),"deviceKey",subject.deviceKey(),"shiftId",subject.shiftId().toString()));
        return new Receipt(id,digest,json.encode(object("wireVersion",WIRE,"kind",KIND,"result",result,"digestVersion",DIGEST,"digest",digest),65536));
    }
}
