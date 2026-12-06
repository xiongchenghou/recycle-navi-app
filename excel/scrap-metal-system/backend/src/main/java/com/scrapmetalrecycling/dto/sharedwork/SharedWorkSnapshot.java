package com.scrapmetalrecycling.dto.sharedwork;
import java.util.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkCommand.*;
public final class SharedWorkSnapshot {
 private SharedWorkSnapshot() {}
 public record Recorded(String readingId,double value,String unitCode,String source) {}
 public record Reading(Map<String,String> inputs,Recorded recorded,String createdByRequestId) { public Reading { inputs=SharedWorkCommand.copyMap(inputs); } }
 public record Line(String lineId,long version,long fence,Map<String,Reading> readings) { public Line { readings=SharedWorkCommand.copyMap(readings); } }
 public record Kernel(String workId,long epoch,long seq,String lifecycle,Map<String,Line> lines,List<String> deletedLineIds,List<String> deletedReadingIds) { public Kernel {lines=SharedWorkCommand.copyMap(lines);deletedLineIds=SharedWorkCommand.copyList(deletedLineIds);deletedReadingIds=SharedWorkCommand.copyList(deletedReadingIds);} }
 public record LeaseSidecar(String lineId,boolean held,String holderRef,Long expiresAtMs) {}
 public record SnapshotResult(String workId,Cursor cursor,Kernel state,SharedWorkSummary summary,List<LeaseSidecar> leases,long leaseAsOfMs) implements SharedWorkReply.Result {public SnapshotResult {leases=SharedWorkCommand.copyList(leases);} }
}
