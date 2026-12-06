package com.scrapmetalrecycling.dto.sharedwork;
import java.util.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkCommand.*;
public final class SharedWorkReply {
 private SharedWorkReply() {}
 public sealed interface Result permits CreateResult,LineResult,LeaseResult,QueryResult,ListResult,EventsPage,SnapshotRequired,SharedWorkSnapshot.SnapshotResult {}
 public record Envelope(String kind,Result result,String digestVersion,String digest) {}
 public record CreateResult(String requestId,String workId,String outcome,String reasonCode,Cursor cursor,Long lineVersion,Long fence) implements Result {}
 public record LineResult(String workId,String requestId,String outcome,String reasonCode,Cursor cursor,Long lineVersion,Long fence) implements Result {}
 public record Lease(boolean held,String holderRef,Long expiresAtMs) {}
 public record LeaseResult(String workId,String requestId,String outcome,String reasonCode,Cursor cursor,Long lineVersion,Long fence,Lease lease) implements Result {}
 public record QueryResult(String requestKind,Result reply) implements Result {}
 public record ListResult(List<SharedWorkSummary> items,String nextToken) implements Result {public ListResult {items=SharedWorkCommand.copyList(items);} }
 public record EventsPage(String workId,Cursor fromExclusive,Cursor toInclusive,List<SharedWorkEvent> events,boolean hasMore) implements Result {public EventsPage {events=SharedWorkCommand.copyList(events);} }
 public record SnapshotRequired(String workId,Cursor minCursor,String reason) implements Result {}
}
