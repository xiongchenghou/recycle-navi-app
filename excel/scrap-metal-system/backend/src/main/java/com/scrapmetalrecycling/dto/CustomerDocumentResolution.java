package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import java.util.UUID;

/** Current-intake result; this is not a signature or a merge of customer masters. */
public record CustomerDocumentResolution(State state, Long customerId, Long documentId,
                                         long intakeId, String intakeSha256, String basis,
                                         String reason, List<Long> candidateIds) {
    /** VISIT_PENDING: 認人が決まらない・PC も選んでいない受付。客は署名へ進み、誰かは PC が印刷前に決める（大王 2026-10-10 P0 A） */
    public enum State { EXISTING, CREATED, VISIT_ONLY, VISIT_PENDING, NEEDS_CHOICE, INCOMPLETE }
    public record Request(UUID sessionId,long intakeId,String intakeSha256,JsonNode declared,String operatorDocumentChoiceVersion,boolean currentVisitOnly) {
        public Request(UUID sessionId,long intakeId,String intakeSha256,JsonNode declared) {this(sessionId,intakeId,intakeSha256,declared,null,false);}
        public Request(UUID sessionId,long intakeId,String intakeSha256,JsonNode declared,String version) {this(sessionId,intakeId,intakeSha256,declared,version,false);}
    }
}
