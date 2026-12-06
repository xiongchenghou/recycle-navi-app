package com.scrapmetalrecycling.dto.sharedwork;

import com.fasterxml.jackson.annotation.JsonInclude;

/** Exact v2 source sidecar. productId は品名未入力（裁定 141）で null —— 鍵ごと消えると閉じた schema に落ちるので常に書く。 Decimal and product identifiers never pass through floating point. */
public final class FieldReadingSourceSnapshot {
    private FieldReadingSourceSnapshot() {}
    public enum SourceStatus { UNRECORDED, AUTHORITATIVE, UNAVAILABLE }
    public record ReadingSource(String lineId,String readingId,long currentLineVersion,
                                SourceStatus sourceStatus,RecordedSource recordedSource) {}
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record RecordedSource(long sourceVersion,long sourceEpoch,String sourceLineId,long sourceLineVersion,
                                 @JsonInclude(JsonInclude.Include.ALWAYS) String productId,String source,String unitCode,String masterRevision,
                                 String grossDecimal,String deductionDecimal,Integer measurementVersion,String tareDecimal,String dustRateDecimal) {
        public RecordedSource(long sourceVersion,long sourceEpoch,String sourceLineId,long sourceLineVersion,
                String productId,String source,String unitCode,String masterRevision,String grossDecimal,String deductionDecimal){
            this(sourceVersion,sourceEpoch,sourceLineId,sourceLineVersion,productId,source,unitCode,masterRevision,grossDecimal,deductionDecimal,null,null,null);
        }
    }
}
