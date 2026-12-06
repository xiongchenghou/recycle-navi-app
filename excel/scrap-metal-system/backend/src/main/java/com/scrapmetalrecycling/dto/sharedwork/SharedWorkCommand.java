package com.scrapmetalrecycling.dto.sharedwork;
import java.util.*;
/** 共有wireの不変要求。認証主体は要求に載せない。 */
public final class SharedWorkCommand {
 private SharedWorkCommand() {}
 public sealed interface Request permits LineRequest,QueryRequest,SnapshotRequest,EventsRequest,ListRequest,SharedWorkCreateCommand,SharedWorkLeaseCommand { Context context(); }
 public record Context(String wireVersion,String deviceKey,String clientSessionKey) {}
 public record Cursor(long epoch,long seq) {}
 public record Plate(String number,String region,String classification,String kana) {}
 public sealed interface LineCommand permits InputChanged,AppendReading { String requestId(); String workId(); long epoch(); String lineId(); String readingId(); long clientSeq(); }
 public record InputChanged(String requestId,String workId,long epoch,String lineId,String readingId,long expectedVersion,long fence,long clientSeq,String field,String value) implements LineCommand {}
 public record AppendReading(String requestId,String workId,long epoch,String lineId,String readingId,Long expectedVersion,Long fence,long clientSeq,Map<String,String> inputs,String source,boolean createLine) implements LineCommand { public AppendReading { inputs=copyMap(inputs); } }
 public record LineRequest(Context context,LineCommand command) implements Request {}
 public record QueryRequest(Context context,String requestId,String workId,String requestKind) implements Request {}
 public record SnapshotRequest(Context context,String workId,Cursor minCursor) implements Request {}
 public record EventsRequest(Context context,String workId,Cursor afterCursor,long limit) implements Request {}
 public record ListRequest(Context context,String afterToken,long limit) implements Request {}
 public static <K,V> Map<K,V> copyMap(Map<K,V> source) { return source==null?null:Collections.unmodifiableMap(new LinkedHashMap<>(source)); }
 public static <T> List<T> copyList(List<T> source) { return source==null?null:Collections.unmodifiableList(new ArrayList<>(source)); }
 public static final class ProtocolFailure extends RuntimeException { private final String code; public ProtocolFailure(String code) { super(code);this.code=code; } public String code(){return code;} }
}
