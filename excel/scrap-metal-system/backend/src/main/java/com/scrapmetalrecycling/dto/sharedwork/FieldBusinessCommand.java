package com.scrapmetalrecycling.dto.sharedwork;

import java.util.Map;
import java.util.UUID;

/** Strictly decoded producer DTO, separate from the frozen sw-wire/1 kernel. */
public record FieldBusinessCommand(String deviceKey,String clientSessionKey,String requestId,
        UUID workId,long epoch,String lineId,String readingId,Long expectedVersion,Long fence,
        long clientSeq,String action,Long expectedWorkSeq,String masterRevision,Map<String,String> inputs,
        String reason,Target target,Pending pending,Boolean createLine,String source) {
    public FieldBusinessCommand { if(inputs!=null) inputs=Map.copyOf(inputs); }
    public record Pending(String sourceId,UUID activeAdoptionId,UUID pendingRevisionId,long pendingRawVersion,
                          long baseCoreSlipVersion,UUID bindingId,long bindingVersion) {}
    public record Target(String lineId,Long expectedVersion,Long fence,boolean createLine,Pending pending) {}
}
