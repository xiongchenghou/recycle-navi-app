package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.*;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.scrapmetalrecycling.dto.sharedwork.*;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkReply.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkSnapshot.*;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkCommand.*;
import java.io.*;
import java.nio.*;
import java.nio.charset.*;
import java.util.*;
import java.util.regex.Pattern;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** 独立wire境界。Spring登録・DB・既存JSON設定に副作用なし。 */
public final class SharedWorkProjectionService {
 private static final long MAX=9007199254740991L;
 // garbageWeight は保留・不用（旧端の包みを断らないため残す）。ゴミは itemId="gomi" の読取で来る（契約 field-gomi-contract §1）
 private static final Set<String> FIELDS=Set.of("itemId","unitCode","weight","grossWeight","tareWeight","deductionWeight","garbageWeight","dustRate");
 private static final Pattern UUID=Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
 private final ObjectMapper mapper=new ObjectMapper(JsonFactory.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).build());
 public SharedWorkProjectionService() {}
 private static ProtocolFailure fail(String code){return new ProtocolFailure(code);}
 private static void check(boolean yes,String code){if(!yes)throw fail(code);}
 private static void schema(boolean yes){check(yes,"INVALID_SCHEMA");}
 private static void scalar(String s){schema(s!=null);for(int i=0;i<s.length();i++){char c=s.charAt(i);if(Character.isHighSurrogate(c)){schema(i+1<s.length()&&Character.isLowSurrogate(s.charAt(++i)));}else schema(!Character.isLowSurrogate(c));}}
 private static int bytes(String s){scalar(s);return s.getBytes(StandardCharsets.UTF_8).length;}
 private static String bounded(String s,int max,String code,boolean nonempty){scalar(s);schema(!nonempty||!s.isEmpty());check(bytes(s)<=max,code);return s;}
 private static String opaque(String s,int max){scalar(s);check(!s.isEmpty()&&!s.codePoints().allMatch(c->Character.isWhitespace(c)||Character.isSpaceChar(c))&&!s.codePoints().anyMatch(Character::isISOControl)&&!Set.of("__proto__","constructor","prototype").contains(s),"INVALID_ID");check(bytes(s)<=max,"ID_TOO_LONG");return s;}
 private static String work(String s){check(s!=null&&UUID.matcher(s).matches(),"INVALID_ID");return s;}
 private static long number(long n){schema(n>=0&&n<=MAX);return n;}
 private static void keys(JsonNode n,String... expected){schema(n!=null&&n.isObject());Set<String> actual=new HashSet<>();n.fieldNames().forEachRemaining(actual::add);schema(actual.equals(Set.of(expected)));}
 private static String text(JsonNode n){schema(n!=null&&n.isTextual());return n.textValue();}
 private static String text(JsonNode n,String key){return text(n.get(key));}
 private static String nullableText(JsonNode n,String key,int max){JsonNode x=n.get(key);schema(x!=null);return x.isNull()?null:bounded(text(x),max,"INPUT_TOO_LONG",false);}
 private static long n(JsonNode x){schema(x!=null&&x.isIntegralNumber()&&x.canConvertToLong());return number(x.longValue());}
 private static long n(JsonNode x,String key){return n(x.get(key));}
 private static Long nullableN(JsonNode x,String key){JsonNode v=x.get(key);schema(v!=null);return v.isNull()?null:n(v);}
 private static boolean bool(JsonNode x,String key){JsonNode v=x.get(key);schema(v!=null&&v.isBoolean());return v.booleanValue();}
 private static String option(String s,String... choices){schema(Arrays.asList(choices).contains(s));return s;}
 private JsonNode read(JsonParser p,JsonToken token) throws IOException {
  schema(token!=null);
  if(token==JsonToken.START_OBJECT){ObjectNode o=mapper.createObjectNode();while(p.nextToken()!=JsonToken.END_OBJECT){schema(p.currentToken()==JsonToken.FIELD_NAME);String name=p.currentName();scalar(name);o.set(name,read(p,p.nextToken()));}return o;}
  if(token==JsonToken.START_ARRAY){ArrayNode a=mapper.createArrayNode();while(p.nextToken()!=JsonToken.END_ARRAY)a.add(read(p,p.currentToken()));return a;}
  if(token==JsonToken.VALUE_STRING){String s=p.getText();scalar(s);return TextNode.valueOf(s);}
  if(token==JsonToken.VALUE_NUMBER_INT){String lex=p.getText();schema(lex.matches("0|[1-9][0-9]*"));try{return LongNode.valueOf(number(Long.parseLong(lex)));}catch(NumberFormatException e){throw fail("INVALID_SCHEMA");}}
  if(token==JsonToken.VALUE_TRUE)return BooleanNode.TRUE;if(token==JsonToken.VALUE_FALSE)return BooleanNode.FALSE;if(token==JsonToken.VALUE_NULL)return NullNode.instance;throw fail("INVALID_SCHEMA");
 }
 public Request decode(String kind,byte[] utf8Json){
  schema(kind!=null&&utf8Json!=null);check(utf8Json.length<=262144,"PAYLOAD_TOO_LARGE");
  try{StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(utf8Json));
   JsonNode root;try(JsonParser p=mapper.createParser(utf8Json)){root=read(p,p.nextToken());schema(p.nextToken()==null);}
   schema(root.isObject());check("sw-wire/1".equals(text(root,"wireVersion")),"UNSUPPORTED_PROTOCOL");Context context=new Context("sw-wire/1",opaque(text(root,"deviceKey"),128),opaque(text(root,"clientSessionKey"),128));
   return switch(kind){
    case "createWork"->{keys(root,"wireVersion","deviceKey","clientSessionKey","requestId","plate","vehicleHint");yield new SharedWorkCreateCommand(context,opaque(text(root,"requestId"),128),plate(root.get("plate")),nullableText(root,"vehicleHint",256));}
    case "line"->{keys(root,"wireVersion","deviceKey","clientSessionKey","command");JsonNode c=root.get("command");keys(c,"requestId","workId","epoch","lineId","readingId","expectedVersion","fence","clientSeq","type","payload");String request=opaque(text(c,"requestId"),128),wid=work(text(c,"workId")),line=opaque(text(c,"lineId"),128),reading=opaque(text(c,"readingId"),128);long epoch=n(c,"epoch"),seq=n(c,"clientSeq");Long version=nullableN(c,"expectedVersion"),fence=nullableN(c,"fence");JsonNode payload=c.get("payload");String type=text(c,"type");
      LineCommand command;if("inputChanged".equals(type)){keys(payload,"field","value");schema(version!=null&&fence!=null);command=new InputChanged(request,wid,epoch,line,reading,version,fence,seq,field(text(payload,"field")),raw(text(payload,"value")));}
      else{schema("appendReading".equals(type));keys(payload,"inputs","source","createLine");boolean create=bool(payload,"createLine");schema(create?(version==null&&fence==null):(version!=null&&fence!=null));command=new AppendReading(request,wid,epoch,line,reading,version,fence,seq,inputs(payload.get("inputs")),option(text(payload,"source"),"small","truck"),create);}yield new LineRequest(context,command);}
    case "lease"->{keys(root,"wireVersion","deviceKey","clientSessionKey","requestId","workId","epoch","lineId","expectedVersion","fence","clientSeq","action");yield new SharedWorkLeaseCommand(context,opaque(text(root,"requestId"),128),work(text(root,"workId")),n(root,"epoch"),opaque(text(root,"lineId"),128),n(root,"expectedVersion"),n(root,"fence"),n(root,"clientSeq"),option(text(root,"action"),"acquire","renew","release","takeover"));}
    case "query"->{keys(root,"wireVersion","deviceKey","clientSessionKey","requestId","workId","requestKind");String rk=option(text(root,"requestKind"),"createWork","line","lease");JsonNode w=root.get("workId");schema(w!=null);String wid=w.isNull()?null:work(text(w));schema(wid!=null||rk.equals("createWork"));yield new QueryRequest(context,opaque(text(root,"requestId"),128),wid,rk);}
    case "snapshot"->{keys(root,"wireVersion","deviceKey","clientSessionKey","workId","minCursor");JsonNode min=root.get("minCursor");schema(min!=null);yield new SnapshotRequest(context,work(text(root,"workId")),min.isNull()?null:cursor(min));}
    case "events"->{keys(root,"wireVersion","deviceKey","clientSessionKey","workId","afterCursor","limit");long limit=n(root,"limit");check(limit>=1&&limit<=256,"INVALID_LIMIT");yield new EventsRequest(context,work(text(root,"workId")),cursor(root.get("afterCursor")),limit);}
    case "list"->{keys(root,"wireVersion","deviceKey","clientSessionKey","afterToken","limit");JsonNode token=root.get("afterToken");schema(token!=null);long limit=n(root,"limit");check(limit>=1&&limit<=100,"INVALID_LIMIT");yield new ListRequest(context,token.isNull()?null:opaque(text(token),1024),limit);}
    default->throw fail("INVALID_SCHEMA");};
  }catch(ProtocolFailure e){throw e;}catch(IOException|IllegalArgumentException e){throw fail("INVALID_SCHEMA");}
 }
 private static String field(String s){schema(s!=null&&FIELDS.contains(s));return s;}
 private static String raw(String s){return bounded(s,4096,"INPUT_TOO_LONG",false);}
 private static Map<String,String> inputs(JsonNode n){schema(n!=null&&n.isObject());var result=new LinkedHashMap<String,String>();n.fields().forEachRemaining(e->result.put(field(e.getKey()),raw(text(e.getValue()))));return result;}
 private static Cursor cursor(JsonNode n){keys(n,"epoch","seq");return new Cursor(n(n,"epoch"),n(n,"seq"));}
 private static Plate plate(JsonNode n){keys(n,"number","region","class","kana");String[] extras=new String[3];String[] names={"region","class","kana"};for(int i=0;i<3;i++){JsonNode v=n.get(names[i]);extras[i]=v.isNull()?null:bounded(text(v),64,"INPUT_TOO_LONG",true);}return new Plate(bounded(text(n,"number"),32,"INPUT_TOO_LONG",false),extras[0],extras[1],extras[2]);}

 /** 構築済みDTOにも同じwire検証を適用する。任意のエンティティは直列化しない。 */
 private Request validateRequest(Request request) {
  schema(request!=null&&request.context()!=null);
  Context c=request.context();ObjectNode root=object();root.put("wireVersion",c.wireVersion());root.put("deviceKey",c.deviceKey());root.put("clientSessionKey",c.clientSessionKey());
  String kind;
  if(request instanceof SharedWorkCreateCommand r){kind="createWork";root.put("requestId",r.requestId());root.set("plate",plateNode(r.plate()));root.put("vehicleHint",r.vehicleHint());}
  else if(request instanceof LineRequest r){kind="line";schema(r.command()!=null);LineCommand v=r.command();ObjectNode x=object();x.put("requestId",v.requestId());x.put("workId",v.workId());x.put("epoch",v.epoch());x.put("lineId",v.lineId());x.put("readingId",v.readingId());x.put("clientSeq",v.clientSeq());ObjectNode payload=object();
   if(v instanceof InputChanged i){x.put("type","inputChanged");x.put("expectedVersion",i.expectedVersion());x.put("fence",i.fence());payload.put("field",i.field());payload.put("value",i.value());}
   else{AppendReading a=(AppendReading)v;x.put("type","appendReading");x.put("expectedVersion",a.expectedVersion());x.put("fence",a.fence());payload.set("inputs",inputsNode(a.inputs()));payload.put("source",a.source());payload.put("createLine",a.createLine());}x.set("payload",payload);root.set("command",x);
  }else if(request instanceof SharedWorkLeaseCommand r){kind="lease";root.put("requestId",r.requestId());root.put("workId",r.workId());root.put("epoch",r.epoch());root.put("lineId",r.lineId());root.put("expectedVersion",r.expectedVersion());root.put("fence",r.fence());root.put("clientSeq",r.clientSeq());root.put("action",r.action());}
  else if(request instanceof QueryRequest r){kind="query";root.put("requestId",r.requestId());root.put("workId",r.workId());root.put("requestKind",r.requestKind());}
  else if(request instanceof SnapshotRequest r){kind="snapshot";root.put("workId",r.workId());root.set("minCursor",r.minCursor()==null?NullNode.instance:cursorNode(r.minCursor()));}
  else if(request instanceof EventsRequest r){kind="events";root.put("workId",r.workId());root.set("afterCursor",cursorNode(r.afterCursor()));root.put("limit",r.limit());}
  else{ListRequest r=(ListRequest)request;kind="list";root.put("afterToken",r.afterToken());root.put("limit",r.limit());}
  return decode(kind,jsonBytes(root));
 }
 private ObjectNode object(){return mapper.createObjectNode();}
 private byte[] jsonBytes(JsonNode node){try{return mapper.writeValueAsBytes(node);}catch(IOException e){throw fail("INVALID_SCHEMA");}}
 private ObjectNode plateNode(Plate p){schema(p!=null);ObjectNode n=object();n.put("number",p.number());n.put("region",p.region());n.put("class",p.classification());n.put("kana",p.kana());plate(n);return n;}
 private ObjectNode inputsNode(Map<String,String> values){schema(values!=null);ObjectNode n=object();values.forEach((key,value)->n.put(field(key),raw(value)));return n;}
 private ObjectNode cursorNode(Cursor c){schema(c!=null);ObjectNode n=object();n.put("epoch",number(c.epoch()));n.put("seq",number(c.seq()));return n;}
 public byte[] canonicalBytes(Request command,CurrentActor actor,String boundDeviceKey){
  check(actor!=null&&actor.operatorId()!=null&&command!=null&&command.context()!=null&&Objects.equals(boundDeviceKey,command.context().deviceKey()),"NOT_AUTHORIZED");
  Request valid=validateRequest(command);String action;List<?> business;
  if(valid instanceof SharedWorkCreateCommand r){action="createWork";Plate p=r.plate();business=Arrays.asList(p.number(),p.region(),p.classification(),p.kana(),r.vehicleHint());}
  else if(valid instanceof LineRequest r){LineCommand c=r.command();if(c instanceof InputChanged i){action="inputChanged";business=Arrays.asList(i.workId(),i.epoch(),i.lineId(),i.readingId(),i.expectedVersion(),i.fence(),i.clientSeq(),action,i.field(),i.value());}
   else{AppendReading a=(AppendReading)c;action="appendReading";List<List<String>> pairs=new ArrayList<>();a.inputs().keySet().stream().sorted().forEach(key->pairs.add(List.of(key,a.inputs().get(key))));business=Arrays.asList(a.workId(),a.epoch(),a.lineId(),a.readingId(),a.expectedVersion(),a.fence(),a.clientSeq(),action,a.source(),a.createLine(),pairs);}}
  else if(valid instanceof SharedWorkLeaseCommand r){action="lease";business=Arrays.asList(r.workId(),r.epoch(),r.lineId(),r.expectedVersion(),r.fence(),r.clientSeq(),r.action());}
  else throw fail("INVALID_SCHEMA");
  try{ByteArrayOutputStream bytes=new ByteArrayOutputStream();DataOutputStream out=new DataOutputStream(bytes);frame(out,List.of(action,"sw-wire/1","sw-digest/1",actor.operatorId().toString(),boundDeviceKey,business));return bytes.toByteArray();}catch(IOException e){throw fail("INVALID_SCHEMA");}
 }
 private static void frame(DataOutputStream out,Object value)throws IOException {
  if(value==null){out.writeByte(0);}
  else if(value instanceof Boolean b){out.writeByte(b?2:1);}
  else if(value instanceof Long n){out.writeByte(3);out.writeLong(number(n));}
  else if(value instanceof String s){scalar(s);byte[] bytes=s.getBytes(StandardCharsets.UTF_8);out.writeByte(4);out.writeInt(bytes.length);out.write(bytes);}
  else if(value instanceof List<?> list){out.writeByte(5);out.writeInt(list.size());for(Object v:list)frame(out,v);}
  else throw fail("INVALID_SCHEMA");
 }
 public String digest(Request command,CurrentActor actor,String boundDeviceKey){
  try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(canonicalBytes(command,actor,boundDeviceKey)));}catch(NoSuchAlgorithmException e){throw new IllegalStateException("SHA-256",e);}
 }
 public record Limits(long maxSnapshotResponseBytes,long maxEventsResponseBytes) {
  public Limits {schema(maxSnapshotResponseBytes>0&&maxEventsResponseBytes>0);}
 }
 private static final Set<String> ERRORS=Set.of("UNSUPPORTED_PROTOCOL","INVALID_SCHEMA","INVALID_ID","ID_TOO_LONG","INPUT_TOO_LONG","PAYLOAD_TOO_LARGE","INVALID_CURSOR","INVALID_LIMIT","NOT_AUTHORIZED","TEMPORARILY_UNAVAILABLE","REQUEST_CONTENT_CONFLICT","RESPONSE_TOO_LARGE");
 private static final Set<String> REJECTED=Set.of("CLIENT_SEQUENCE_CONFLICT","STALE_EPOCH","VERSION_CONFLICT","STALE_FENCE","LEASE_REQUIRED","LEASE_HELD","LEASE_EXPIRED","TARGET_NOT_FOUND","TARGET_DELETED","TARGET_EXISTS","WORK_NOT_EDITABLE","STALE_BINDING","RECONCILIATION_REQUIRED","COUNTER_EXHAUSTED");
 private static final Set<String> UNKNOWN=Set.of("RESULT_UNKNOWN","RESULT_EXPIRED","TEMPORARILY_UNAVAILABLE");
 private static String lifecycle(String s){return option(s,"open","reviewing","final");}
 private static void outcome(String outcome,String reason){option(outcome,"accepted","rejected","unknown");schema(switch(outcome){case "accepted"->reason==null;case "rejected"->reason!=null&&REJECTED.contains(reason);default->reason!=null&&UNKNOWN.contains(reason);});}
 private ObjectNode envelopeNode(String kind,JsonNode result){ObjectNode root=object();root.put("wireVersion","sw-wire/1");root.put("kind",kind);root.set("result",result);return root;}
 private ObjectNode resultBase(String requestId,String workId,String outcome,String reason,Cursor cursor,Long version,Long fence){
  ObjectNode node=object();node.put("requestId",opaque(requestId,128));node.put("workId",workId);node.put("outcome",outcome);node.put("reasonCode",reason);node.set("cursor",cursor==null?NullNode.instance:cursorNode(cursor));node.put("lineVersion",version==null?null:number(version));node.put("fence",fence==null?null:number(fence));return node;
 }
 private static void lineAccepted(String outcome,Cursor cursor,Long version,Long fence){schema("accepted".equals(outcome)?cursor!=null&&version!=null&&fence!=null:cursor==null&&version==null&&fence==null);}
 private ObjectNode leaseNode(Lease lease){
  schema(lease!=null);schema(lease.held()?lease.holderRef()!=null&&lease.expiresAtMs()!=null:lease.holderRef()==null&&lease.expiresAtMs()==null);
  ObjectNode node=object();node.put("held",lease.held());node.put("holderRef",lease.holderRef()==null?null:opaque(lease.holderRef(),128));node.put("expiresAtMs",lease.expiresAtMs()==null?null:number(lease.expiresAtMs()));return node;
 }
 private ObjectNode actionNode(Result result){
  schema(result!=null);
  if(result instanceof CreateResult r){outcome(r.outcome(),r.reasonCode());schema(r.lineVersion()==null&&r.fence()==null);
   if("accepted".equals(r.outcome()))schema(r.workId()!=null&&r.cursor()!=null);else schema(r.cursor()==null&&(!"rejected".equals(r.outcome())||r.workId()==null));if(r.workId()!=null)work(r.workId());return resultBase(r.requestId(),r.workId(),r.outcome(),r.reasonCode(),r.cursor(),r.lineVersion(),r.fence());}
  if(result instanceof LineResult r){work(r.workId());outcome(r.outcome(),r.reasonCode());lineAccepted(r.outcome(),r.cursor(),r.lineVersion(),r.fence());return resultBase(r.requestId(),r.workId(),r.outcome(),r.reasonCode(),r.cursor(),r.lineVersion(),r.fence());}
  if(result instanceof LeaseResult r){work(r.workId());outcome(r.outcome(),r.reasonCode());lineAccepted(r.outcome(),r.cursor(),r.lineVersion(),r.fence());schema("accepted".equals(r.outcome())?r.lease()!=null:r.lease()==null);ObjectNode node=resultBase(r.requestId(),r.workId(),r.outcome(),r.reasonCode(),r.cursor(),r.lineVersion(),r.fence());node.set("lease",r.lease()==null?NullNode.instance:leaseNode(r.lease()));return node;}
  throw fail("INVALID_SCHEMA");
 }
 private static String actionKind(Result r){if(r instanceof CreateResult)return "createWork";if(r instanceof LineResult)return "line";if(r instanceof LeaseResult)return "lease";throw fail("INVALID_SCHEMA");}
 private static String actionOutcome(Result r){if(r instanceof CreateResult v)return v.outcome();if(r instanceof LineResult v)return v.outcome();if(r instanceof LeaseResult v)return v.outcome();throw fail("INVALID_SCHEMA");}
 public byte[] encode(Envelope reply){
  schema(reply!=null&&reply.result()!=null);String kind=option(reply.kind(),"createWork","line","lease","query","list","events");ObjectNode result;Result original=null;
  switch(kind){
   case "createWork","line","lease"->{schema(kind.equals(actionKind(reply.result())));original=reply.result();result=actionNode(original);}
   case "query"->{schema(reply.result() instanceof QueryResult);QueryResult r=(QueryResult)reply.result();schema(r.requestKind()!=null&&r.requestKind().equals(actionKind(r.reply())));original=r.reply();result=object();result.put("requestKind",r.requestKind());result.set("reply",actionNode(original));}
   case "list"->{schema(reply.result() instanceof ListResult);ListResult r=(ListResult)reply.result();schema(r.items()!=null);result=object();ArrayNode items=mapper.createArrayNode();for(var s:r.items())items.add(summaryNode(s));result.set("items",items);result.put("nextToken",r.nextToken()==null?null:opaque(r.nextToken(),1024));}
   default->{schema(reply.result() instanceof SnapshotRequired);SnapshotRequired r=(SnapshotRequired)reply.result();result=object();result.put("mode","snapshotRequired");result.put("workId",work(r.workId()));result.set("minCursor",cursorNode(r.minCursor()));result.put("reason",option(r.reason(),"CURSOR_TOO_OLD","OBJECT_CREATED","EPOCH_CHANGED"));}
  }
  ObjectNode root=envelopeNode(kind,result);
  if(original!=null){boolean absent=reply.digestVersion()==null&&reply.digest()==null;schema(absent?"unknown".equals(actionOutcome(original)):"sw-digest/1".equals(reply.digestVersion())&&reply.digest()!=null&&reply.digest().matches("[0-9a-f]{64}"));root.put("digestVersion",reply.digestVersion());root.put("digest",reply.digest());}
  else schema(reply.digestVersion()==null&&reply.digest()==null);
  return jsonBytes(root);
 }
 public byte[] encodeError(String code){schema(code!=null&&ERRORS.contains(code));ObjectNode root=object();root.put("wireVersion","sw-wire/1");ObjectNode err=object();err.put("code",code);root.set("error",err);return jsonBytes(root);}
 private ObjectNode summaryNode(SharedWorkSummary summary){
  schema(summary!=null);String date=summary.callDate();schema(date!=null&&date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"));try{LocalDate.parse(date);}catch(DateTimeParseException e){throw fail("INVALID_SCHEMA");}
  ObjectNode node=object();node.put("workId",work(summary.workId()));node.put("callDate",date);node.put("callNumber",number(summary.callNumber()));node.set("plate",plateNode(summary.plate()));node.put("vehicleHint",summary.vehicleHint()==null?null:bounded(summary.vehicleHint(),256,"INPUT_TOO_LONG",false));node.put("lifecycle",lifecycle(summary.lifecycle()));node.put("epoch",number(summary.epoch()));node.put("seq",number(summary.seq()));return node;
 }
 private ObjectNode recordedNode(Recorded recorded,String readingId){
  schema(recorded!=null&&Objects.equals(readingId,recorded.readingId())&&Double.isFinite(recorded.value())&&recorded.value()>=0);
  ObjectNode node=object();node.put("readingId",opaque(recorded.readingId(),128));node.put("value",recorded.value());node.put("unitCode",opaque(recorded.unitCode(),128));node.put("source",option(recorded.source(),"small","truck"));return node;
 }
 private ArrayNode tombstones(List<String> ids,Set<String> live){
  schema(ids!=null);ArrayNode result=mapper.createArrayNode();Set<String> seen=new HashSet<>();for(String id:ids){opaque(id,128);schema(seen.add(id)&&!live.contains(id));result.add(id);}return result;
 }
 private ObjectNode kernelNode(Kernel state){
  schema(state!=null&&state.lines()!=null);ObjectNode node=object();node.put("workId",work(state.workId()));node.put("epoch",number(state.epoch()));node.put("seq",number(state.seq()));node.put("lifecycle",lifecycle(state.lifecycle()));ObjectNode lines=object();Set<String> readingIds=new HashSet<>();
  for(var entry:state.lines().entrySet()){String id=opaque(entry.getKey(),128);Line line=entry.getValue();schema(line!=null&&id.equals(line.lineId())&&line.readings()!=null);ObjectNode n=object();n.put("lineId",id);n.put("version",number(line.version()));n.put("fence",number(line.fence()));ObjectNode readings=object();
   for(var readingEntry:line.readings().entrySet()){String readingId=opaque(readingEntry.getKey(),128);schema(readingIds.add(readingId));Reading reading=readingEntry.getValue();schema(reading!=null);ObjectNode r=object();r.set("inputs",inputsNode(reading.inputs()));r.set("recorded",reading.recorded()==null?NullNode.instance:recordedNode(reading.recorded(),readingId));r.put("createdByRequestId",reading.createdByRequestId()==null?null:opaque(reading.createdByRequestId(),128));readings.set(readingId,r);}n.set("readings",readings);lines.set(id,n);
  }
  node.set("lines",lines);node.set("deletedLineIds",tombstones(state.deletedLineIds(),state.lines().keySet()));node.set("deletedReadingIds",tombstones(state.deletedReadingIds(),readingIds));return node;
 }
 public byte[] encodeSnapshot(SnapshotRequest request,SnapshotResult cut,Limits limits){
  request=(SnapshotRequest)validateRequest(request);schema(cut!=null&&cut.state()!=null&&cut.summary()!=null&&cut.cursor()!=null&&limits!=null);
  Kernel k=cut.state();SharedWorkSummary s=cut.summary();Cursor cursor=cut.cursor();
  schema(request.workId().equals(cut.workId())&&cut.workId().equals(k.workId())&&cut.workId().equals(s.workId())&&cursor.epoch()==k.epoch()&&cursor.seq()==k.seq()&&cursor.epoch()==s.epoch()&&cursor.seq()==s.seq()&&Objects.equals(k.lifecycle(),s.lifecycle()));
  ObjectNode state=kernelNode(k);ObjectNode summary=summaryNode(s);ObjectNode cursorNode=cursorNode(cursor);
  check(request.minCursor()==null||(cursor.epoch()>=request.minCursor().epoch()&&cursor.seq()>=request.minCursor().seq()),"TEMPORARILY_UNAVAILABLE");
  number(cut.leaseAsOfMs());schema(cut.leases()!=null);Set<String> seen=new HashSet<>();ArrayNode leases=mapper.createArrayNode();
  for(LeaseSidecar side:cut.leases()){schema(side!=null);String id=opaque(side.lineId(),128);schema(k.lines().containsKey(id)&&seen.add(id));ObjectNode n=leaseNode(new Lease(side.held(),side.holderRef(),side.expiresAtMs()));schema(!side.held()||side.expiresAtMs()>cut.leaseAsOfMs());n.put("lineId",id);leases.add(n);}schema(seen.equals(k.lines().keySet()));
  ObjectNode result=object();result.put("workId",cut.workId());result.set("cursor",cursorNode);result.set("state",state);result.set("summary",summary);result.set("leases",leases);result.put("leaseAsOfMs",cut.leaseAsOfMs());return budget(jsonBytes(envelopeNode("snapshot",result)),limits.maxSnapshotResponseBytes());
 }
 private static byte[] budget(byte[] bytes,long cap){check(bytes.length<=cap,"RESPONSE_TOO_LARGE");return bytes;}
 private ObjectNode eventNode(SharedWorkEvent event){
  schema(event!=null);ObjectNode node=object();node.put("workId",work(event.workId()));node.put("epoch",number(event.epoch()));node.put("seq",number(event.seq()));ObjectNode payload=object();
  if(event instanceof SharedWorkEvent.InputChanged e){node.put("type","inputChanged");eventTarget(node,e.lineId(),e.version(),opaque(e.readingId(),128));payload.put("field",field(e.field()));payload.put("value",raw(e.value()));}
  else if(event instanceof SharedWorkEvent.ReadingCommitted e){node.put("type","readingCommitted");eventTarget(node,e.lineId(),e.version(),opaque(e.readingId(),128));payload.set("recorded",recordedNode(e.recorded(),e.readingId()));}
  else if(event instanceof SharedWorkEvent.ReadingRemoved e){node.put("type","readingRemoved");eventTarget(node,e.lineId(),e.version(),opaque(e.readingId(),128));}
  else if(event instanceof SharedWorkEvent.LineRemoved e){node.put("type","lineRemoved");eventTarget(node,e.lineId(),e.version(),null);}
  else if(event instanceof SharedWorkEvent.LeaseChanged e){node.put("type","leaseChanged");eventTarget(node,e.lineId(),e.version(),null);payload.put("fence",number(e.fence()));}
  else{SharedWorkEvent.LifecycleChanged e=(SharedWorkEvent.LifecycleChanged)event;node.put("type","lifecycleChanged");payload.put("lifecycle",lifecycle(e.lifecycle()));}
  node.set("payload",payload);return node;
 }
 private static void eventTarget(ObjectNode node,String line,long version,String reading){node.put("lineId",opaque(line,128));node.put("version",number(version));if(reading!=null)node.put("readingId",opaque(reading,128));}
 private byte[] eventsPage(EventsRequest request,List<ObjectNode> nodes,int length,boolean more){
  Cursor last=length==0?request.afterCursor():new Cursor(nodes.get(length-1).get("epoch").longValue(),nodes.get(length-1).get("seq").longValue());ObjectNode result=object();result.put("mode","events");result.put("workId",request.workId());result.set("fromExclusive",cursorNode(request.afterCursor()));result.set("toInclusive",cursorNode(last));ArrayNode events=mapper.createArrayNode();for(int i=0;i<length;i++)events.add(nodes.get(i));result.set("events",events);result.put("hasMore",more);return jsonBytes(envelopeNode("events",result));
 }
 public byte[] encodeEvents(EventsRequest request,List<SharedWorkEvent> candidates,boolean hasMoreAfterCandidates,Limits limits){
  request=(EventsRequest)validateRequest(request);schema(candidates!=null&&limits!=null);check(!candidates.isEmpty()||!hasMoreAfterCandidates,"TEMPORARILY_UNAVAILABLE");List<ObjectNode> nodes=new ArrayList<>();Cursor previous=request.afterCursor();
  // ページに入らない候補も先に検証し、欠落・異なる作業を隠さない。
  for(SharedWorkEvent event:candidates){schema(event!=null);ObjectNode node=eventNode(event);check(request.workId().equals(event.workId())&&previous.seq()<MAX&&event.seq()==previous.seq()+1&&event.epoch()>=previous.epoch(),"INVALID_CURSOR");nodes.add(node);previous=new Cursor(event.epoch(),event.seq());}
  if(nodes.isEmpty())return budget(eventsPage(request,nodes,0,false),limits.maxEventsResponseBytes());
  for(int length=(int)Math.min(request.limit(),nodes.size());length>0;length--){byte[] bytes=eventsPage(request,nodes,length,length<nodes.size()||hasMoreAfterCandidates);if(bytes.length<=limits.maxEventsResponseBytes())return bytes;}
  throw fail("RESPONSE_TOO_LARGE");
 }

}
