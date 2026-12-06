package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import com.fasterxml.jackson.databind.JsonNode;
import com.scrapmetalrecycling.dto.sharedwork.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkCommand.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkReply.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkSnapshot.*;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkCommand.Request;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import java.lang.reflect.InvocationTargetException;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.stream.Stream;
import static org.junit.jupiter.api.Assertions.*;

class SharedWorkProjectionServiceTest {
    private final ObjectMapper json = new ObjectMapper();
    private static final String W = "00000000-0000-4000-8000-000000000001";
    private Object codec() {
        return assertDoesNotThrow(() -> Class.forName("com.scrapmetalrecycling.service.SharedWorkProjectionService").getConstructor().newInstance(), "S1専用decoderが必要");
    }
    private Object decode(String kind, byte[] body) throws Exception {
        Object codec = codec();
        try { return codec.getClass().getMethod("decode", String.class, byte[].class).invoke(codec, kind, body); }
        catch (InvocationTargetException e) { if(e.getCause() instanceof RuntimeException r) throw r; throw e; }
    }
    private Object decode(String kind, Map<String,Object> body) throws Exception { return decode(kind,json.writeValueAsBytes(body)); }
    private Object get(Object o,String field) throws Exception { return o.getClass().getMethod(field).invoke(o); }
    private Map<String,Object> body(String kind) {
        var b = new LinkedHashMap<String,Object>();b.put("wireVersion","sw-wire/1");b.put("deviceKey","dev-1");b.put("clientSessionKey","session-1");
        switch(kind) {
            case "createWork" -> { b.put("requestId","request-1");var plate=new LinkedHashMap<String,Object>();plate.put("number","0");plate.put("region",null);plate.put("class",null);plate.put("kana",null);b.put("plate",plate);b.put("vehicleHint",null); }
            case "line" -> {var c=new LinkedHashMap<String,Object>();c.put("requestId","r");c.put("workId",W);c.put("epoch",2);c.put("lineId","line-1");c.put("readingId","reading-1");c.put("expectedVersion",7);c.put("fence",3);c.put("clientSeq",42);c.put("type","inputChanged");c.put("payload",new LinkedHashMap<>(Map.of("field","weight","value","25.")));b.put("command",c);}
            case "lease" -> {b.put("requestId","r");b.put("workId",W);b.put("epoch",2);b.put("lineId","line-1");b.put("expectedVersion",7);b.put("fence",3);b.put("clientSeq",42);b.put("action","renew");}
            case "query" -> {b.put("requestId","r");b.put("workId",null);b.put("requestKind","createWork");}
            case "snapshot" -> {b.put("workId",W);b.put("minCursor",null);}
            case "events" -> {b.put("workId",W);b.put("afterCursor",new LinkedHashMap<>(Map.of("epoch",2,"seq",10)));b.put("limit",256);}
            case "list" -> {b.put("afterToken",null);b.put("limit",100);}
            default -> throw new IllegalArgumentException();
        }return b;
    }
    @SuppressWarnings("unchecked") private Map<String,Object> command(Map<String,Object> b) { return (Map<String,Object>)b.get("command"); }
    @SuppressWarnings("unchecked") private Map<String,Object> payload(Map<String,Object> b) { return (Map<String,Object>)command(b).get("payload"); }
    static Stream<String> kinds(){return Stream.of("createWork","line","lease","query","snapshot","events","list");}
    static Stream<String> rawValues(){return Stream.of("","-","25.","错误","\u0000","é","e\u0301");}
    @ParameterizedTest @MethodSource("kinds") void allRequestKindsDecode(String kind) throws Exception { assertNotNull(decode(kind,body(kind))); }
    @ParameterizedTest @MethodSource("rawValues") void rawIsPreserved(String raw) throws Exception {var b=body("line");payload(b).put("value",raw);assertEquals(raw,get(get(decode("line",b),"command"),"value"));}
    @ParameterizedTest @MethodSource("kinds") void requiredMissingNullAndUnknownRejected(String kind) throws Exception {
        var good=body(kind);
        for(String key:good.keySet()) {var bad=new LinkedHashMap<>(good);bad.remove(key);assertThrows(RuntimeException.class,()->decode(kind,bad),kind+" missing "+key);}
        for(String key:List.of("wireVersion","deviceKey","clientSessionKey")){var bad=new LinkedHashMap<>(good);bad.put(key,null);assertThrows(RuntimeException.class,()->decode(kind,bad));}
        var unknown=new LinkedHashMap<>(good);unknown.put("actor",Map.of("operatorId",1));assertThrows(RuntimeException.class,()->decode(kind,unknown));
    }
    static Stream<String> fields(){return Stream.of("itemId","unitCode","weight","grossWeight","tareWeight","deductionWeight","garbageWeight");}
    @ParameterizedTest @MethodSource("fields") void allSevenFieldsPreserveRaw(String field) throws Exception {var b=body("line");payload(b).put("field",field);assertEquals(field,get(get(decode("line",b),"command"),"field"));}
    static Stream<String> invalidNumbers(){return Stream.of("-0","1.0","1e0","9007199254740992","-1");}
    @ParameterizedTest @MethodSource("invalidNumbers") void nLexemeRejectedBeforeConversion(String token) throws Exception {String s=json.writeValueAsString(body("lease")).replace("\"epoch\":2","\"epoch\":"+token);assertThrows(RuntimeException.class,()->decode("lease",s.getBytes(StandardCharsets.UTF_8)));}
    @Test void safeIntegerEndpointsAccepted() throws Exception {for(long n:new long[]{0,9007199254740991L}){var b=body("lease");b.put("epoch",n);assertEquals(n,get(decode("lease",b),"epoch"));}}
    @Test void duplicateRootNestedTrailingAndMalformedUtf8Rejected() throws Exception {
        String s=json.writeValueAsString(body("line"));
        for(String bad:List.of(s.replaceFirst("\\{","{\"deviceKey\":\"other\","),s.replace("\"field\":\"weight\"","\"field\":\"weight\",\"field\":\"itemId\""),s+"{}",s.replace("25.","\\ud800")))assertThrows(RuntimeException.class,()->decode("line",bad.getBytes(StandardCharsets.UTF_8)));
        assertThrows(RuntimeException.class,()->decode("line",new byte[]{(byte)0xc3,0x28}));
    }
    @Test void utf8BoundsAndValidBodyWhitespaceBoundary() throws Exception {
        var b=body("line");payload(b).put("value","é".repeat(2048));assertNotNull(decode("line",b));payload(b).put("value","é".repeat(2048)+"a");assertThrows(RuntimeException.class,()->decode("line",b));
        for(String key:List.of("deviceKey","clientSessionKey")){var good=body("list");good.put(key,"é".repeat(64));assertNotNull(decode("list",good));good.put(key,"é".repeat(64)+"a");assertThrows(RuntimeException.class,()->decode("list",good));}
        var list=body("list");list.put("afterToken","é".repeat(512));assertNotNull(decode("list",list));list.put("afterToken","é".repeat(512)+"a");assertThrows(RuntimeException.class,()->decode("list",list));
        byte[] good=json.writeValueAsBytes(body("list"));byte[] exact=new byte[262144];Arrays.fill(exact,(byte)' ');System.arraycopy(good,0,exact,0,good.length);assertNotNull(decode("list",exact));byte[] over=Arrays.copyOf(exact,262145);over[262144]=' ';assertThrows(RuntimeException.class,()->decode("list",over));
    }
    @Test void opaqueNamesControlAndEmptyRules() throws Exception {
        for(String key:List.of("toString","valueOf")){var b=body("lease");b.put("lineId",key);assertNotNull(decode("lease",b));}
        for(String key:List.of("__proto__","constructor","prototype",""," ","a\u0000")){var b=body("lease");b.put("lineId",key);assertThrows(RuntimeException.class,()->decode("lease",b));}
        var plateBody=body("createWork");((Map<String,Object>)plateBody.get("plate")).put("region","");assertThrows(RuntimeException.class,()->decode("createWork",plateBody));
        var invalid=body("line");payload(invalid).put("customerId",9);assertThrows(RuntimeException.class,()->decode("line",invalid));
    }
    @Test void appendNullVersionOnlyForNewLineAndInputsStrict() throws Exception {
        var b=body("line");var c=command(b);c.put("type","appendReading");c.put("expectedVersion",null);c.put("fence",null);var inputs=new LinkedHashMap<String,Object>();inputs.put("weight","");c.put("payload",new LinkedHashMap<>(Map.of("inputs",inputs,"source","small","createLine",true)));assertNotNull(decode("line",b));
        c.put("fence",1);assertThrows(RuntimeException.class,()->decode("line",b));c.put("fence",null);((Map<String,Object>)c.get("payload")).put("createLine",false);assertThrows(RuntimeException.class,()->decode("line",b));c.put("expectedVersion",1);c.put("fence",1);assertNotNull(decode("line",b));inputs.put("weight",null);assertThrows(RuntimeException.class,()->decode("line",b));inputs.put("weight","");inputs.put("price","100");assertThrows(RuntimeException.class,()->decode("line",b));
    }
    @Test void nestedMissingUnknownAndLimits() throws Exception {
        var b=body("line");var c=command(b);
        for(String key:new ArrayList<>(c.keySet())){Object v=c.remove(key);assertThrows(RuntimeException.class,()->decode("line",b));c.put(key,v);}
        c.put("status","accepted");assertThrows(RuntimeException.class,()->decode("line",b));
        var query=body("query");query.put("requestKind","line");assertThrows(RuntimeException.class,()->decode("query",query));
        for(String kind:List.of("events","list")){var x=body(kind);x.put("limit",1);assertNotNull(decode(kind,x));for(int n:List.of(0,kind.equals("events")?257:101)){x.put("limit",n);assertThrows(RuntimeException.class,()->decode(kind,x));}}
    }
    @ParameterizedTest @MethodSource("kinds") void nonNullableRequiredValuesRejectNull(String kind) throws Exception {
        Set<String> nullable=switch(kind){case "createWork"->Set.of("vehicleHint");case "query"->Set.of("workId");case "snapshot"->Set.of("minCursor");case "list"->Set.of("afterToken");default->Set.of();};
        var good=body(kind);for(String key:good.keySet())if(!nullable.contains(key)){var bad=new LinkedHashMap<>(good);bad.put(key,null);assertThrows(RuntimeException.class,()->decode(kind,bad),kind+" null "+key);}
    }
    /** 10-26 裁定 140/141：車番を空のまま建てられる（createWork の入口）。空は "0"（ナンバーなし）へ化けず、一覧・快照の summary でも空のまま返る。 */
    @SuppressWarnings("unchecked") @Test void emptyPlateNumberCreatesWorkAndStaysEmptyInListAndSnapshot() throws Exception {
        var create=body("createWork");((Map<String,Object>)create.get("plate")).put("number","");
        Object cmd=decode("createWork",create);assertEquals("",get(get(cmd,"plate"),"number"));
        var empty=new SharedWorkSummary(W,"2026-10-01",0,new Plate("",null,null,null),null,"open",2,12);
        var list=tree(encode(new Envelope("list",new ListResult(List.of(empty),null),null,null)));
        assertEquals("",list.at("/result/items/0/plate/number").textValue());
        var c=cut();var snap=tree(snapshot(snapshotRequest(),new SnapshotResult(W,c.cursor(),c.state(),empty,c.leases(),1000),100000));
        assertEquals("",snap.at("/result/summary/plate/number").textValue());
    }
    @Test void nestedPlatePayloadCursorSchemaStrict() throws Exception {
        var create=body("createWork");var plate=(Map<String,Object>)create.get("plate");
        for(String key:List.of("number","region","class","kana")){Object old=plate.remove(key);assertThrows(RuntimeException.class,()->decode("createWork",create));plate.put(key,old);}
        plate.put("price",1);assertThrows(RuntimeException.class,()->decode("createWork",create));plate.remove("price");plate.put("number",null);assertThrows(RuntimeException.class,()->decode("createWork",create));
        var line=body("line");var payload=payload(line);for(String key:List.of("field","value")){Object old=payload.remove(key);assertThrows(RuntimeException.class,()->decode("line",line));payload.put(key,null);assertThrows(RuntimeException.class,()->decode("line",line));payload.put(key,old);}
        var events=body("events");events.put("afterCursor",Map.of("epoch",0));assertThrows(RuntimeException.class,()->decode("events",events));events.put("afterCursor",Map.of("epoch",0,"seq",0,"price",1));assertThrows(RuntimeException.class,()->decode("events",events));
        var lease=body("lease");lease.put("workId",W.toUpperCase().replace("0001","ABCD"));assertThrows(RuntimeException.class,()->decode("lease",lease));lease.put("workId",W);lease.put("action","claim");assertThrows(RuntimeException.class,()->decode("lease",lease));
    }

    private byte[] canonical(Object request,CurrentActor actor,String boundDevice) throws Exception {
        Object codec=codec();try{return (byte[])assertDoesNotThrow(() -> codec.getClass().getMethod("canonicalBytes",Request.class,CurrentActor.class,String.class)).invoke(codec,request,actor,boundDevice);}catch(InvocationTargetException e){throw (RuntimeException)e.getCause();}
    }
    private String digest(Object request,CurrentActor actor,String boundDevice) throws Exception {
        Object codec=codec();try{return (String)assertDoesNotThrow(() -> codec.getClass().getMethod("digest",Request.class,CurrentActor.class,String.class)).invoke(codec,request,actor,boundDevice);}catch(InvocationTargetException e){throw (RuntimeException)e.getCause();}
    }
    private final CurrentActor actor=new CurrentActor(9007199254740993L,"not-exported","not-exported","FIELD_OPERATOR",Set.of());
    @Test void canonicalMatchesIndependentGoldenVectors() throws Exception {
        var input=getClass().getResourceAsStream("/sharedwork/shared-work-wire-golden-vectors-v1.json");assertNotNull(input);var fixture=json.readTree(input);
        for(var v:fixture.get("vectors")){
            var fields=v.get("input").get(5);String action=v.get("input").get(0).textValue();String kind=action.equals("createWork")?action:"line";var b=body(kind);
            if(action.equals("inputChanged")){payload(b).put("value",fields.get(9).textValue());}
            if(action.equals("appendReading")){var c=command(b);c.put("type","appendReading");c.put("lineId",fields.get(2).textValue());c.put("readingId",fields.get(3).textValue());c.put("clientSeq",43);c.put("expectedVersion",null);c.put("fence",null);var inputs=new LinkedHashMap<String,Object>();for(var pair:fields.get(10))inputs.put(pair.get(0).textValue(),pair.get(1).textValue());c.put("payload",Map.of("source","small","createLine",true,"inputs",inputs));}
            var request=decode(kind,b);byte[] actual=canonical(request,actor,"dev-1");assertEquals(v.get("byteLength").intValue(),actual.length);assertEquals(v.get("hex").textValue(),HexFormat.of().formatHex(actual));assertEquals(v.get("sha256").textValue(),digest(request,actor,"dev-1"));
        }
    }
    @Test void canonicalEquivalenceSeparationAndTrustedBinding() throws Exception {
        var original=body("line");var first=decode("line",original);String base=digest(first,actor,"dev-1");original.put("clientSessionKey","reconnected");command(original).put("requestId","different-key");assertEquals(base,digest(decode("line",original),actor,"dev-1"));
        for(String value:List.of("2","25","","é","e\u0301")){payload(original).put("value",value);assertNotEquals(base,digest(decode("line",original),actor,"dev-1"));}
        for(String field:List.of("epoch","expectedVersion","fence","clientSeq")){var changed=body("line");command(changed).put(field,99);assertNotEquals(base,digest(decode("line",changed),actor,"dev-1"));}
        for(String field:List.of("lineId","readingId")){var changed=body("line");command(changed).put(field,"different");assertNotEquals(base,digest(decode("line",changed),actor,"dev-1"));}
        var otherActor=new CurrentActor(9007199254740994L,"","","",Set.of());assertNotEquals(base,digest(first,otherActor,"dev-1"));var otherDevice=body("line");otherDevice.put("deviceKey","dev-2");assertNotEquals(base,digest(decode("line",otherDevice),actor,"dev-2"));
        assertThrows(RuntimeException.class,()->canonical(first,null,"dev-1"));assertThrows(RuntimeException.class,()->canonical(first,actor,"wrong"));assertThrows(RuntimeException.class,()->canonical(decode("list",body("list")),actor,"dev-1"));
        var lease=decode("lease",body("lease"));byte[] expected=HexFormat.of().parseHex("050000000604000000056c65617365040000000973772d776972652f31040000000b73772d6469676573742f3104000000103930303731393932353437343039393304000000056465762d310500000007040000002430303030303030302d303030302d343030302d383030302d30303030303030303030303103000000000000000204000000066c696e652d3103000000000000000703000000000000000303000000000000002a040000000572656e6577");assertArrayEquals(expected,canonical(lease,actor,"dev-1"));assertNotEquals(base,digest(lease,actor,"dev-1"));
    }
    @Test void canonicalMissingEmptyOrderingAndDefensiveCopies() throws Exception {
        var b=body("line");var c=command(b);c.put("type","appendReading");c.put("expectedVersion",null);c.put("fence",null);var inputs=new LinkedHashMap<String,Object>();inputs.put("weight","");inputs.put("itemId","銅é");c.put("payload",new LinkedHashMap<>(Map.of("inputs",inputs,"source","small","createLine",true)));var first=decode("line",b);String initial=digest(first,actor,"dev-1");inputs.clear();inputs.put("itemId","銅é");inputs.put("weight","");assertEquals(initial,digest(decode("line",b),actor,"dev-1"));inputs.remove("weight");assertNotEquals(initial,digest(decode("line",b),actor,"dev-1"));assertEquals(initial,digest(first,actor,"dev-1"));
    }

    @Test void canonicalNullZeroAndConstructedDtoBounds() throws Exception {
        var b=body("line");var c=command(b);c.put("type","appendReading");c.put("expectedVersion",null);c.put("fence",null);c.put("payload",Map.of("inputs",Map.of(),"source","truck","createLine",true));
        var initial=decode("line",b);String before=digest(initial,actor,"dev-1");c.put("expectedVersion",0);c.put("fence",0);c.put("payload",Map.of("inputs",Map.of(),"source","truck","createLine",false));assertNotEquals(before,digest(decode("line",b),actor,"dev-1"));
        var invalid=new com.scrapmetalrecycling.dto.sharedwork.SharedWorkLeaseCommand(new com.scrapmetalrecycling.dto.sharedwork.SharedWorkCommand.Context("sw-wire/1","dev-1","s"),"r",W,-1,"l",0,0,0,"renew");assertThrows(RuntimeException.class,()->canonical(invalid,actor,"dev-1"));
        var decodedInputs=(Map<String,String>)get(get(initial,"command"),"inputs");assertThrows(UnsupportedOperationException.class,()->decodedInputs.put("weight","changed"));
    }

    private static final String HASH="a".repeat(64);
    private Object invoke(String method,Class<?>[] types,Object... args)throws Exception {
        Object codec=codec();var m=assertDoesNotThrow(()->codec.getClass().getMethod(method,types),method+" が必要");
        try{return m.invoke(codec,args);}catch(InvocationTargetException e){if(e.getCause() instanceof RuntimeException r)throw r;throw e;}
    }
    private Class<?> limitsType(){return assertDoesNotThrow(()->Class.forName("com.scrapmetalrecycling.service.SharedWorkProjectionService$Limits"));}
    private Object limits(long snapshot,long events)throws Exception {
        var c=assertDoesNotThrow(()->limitsType().getConstructor(long.class,long.class));try{return c.newInstance(snapshot,events);}catch(InvocationTargetException e){throw (RuntimeException)e.getCause();}
    }
    private byte[] encode(Envelope e)throws Exception {return (byte[])invoke("encode",new Class<?>[]{Envelope.class},e);}
    private byte[] snapshot(SnapshotRequest r,SnapshotResult c,long cap)throws Exception {return (byte[])invoke("encodeSnapshot",new Class<?>[]{SnapshotRequest.class,SnapshotResult.class,limitsType()},r,c,limits(cap,100000));}
    private byte[] events(EventsRequest r,List<SharedWorkEvent> e,boolean more,long cap)throws Exception {return (byte[])invoke("encodeEvents",new Class<?>[]{EventsRequest.class,List.class,boolean.class,limitsType()},r,e,more,limits(100000,cap));}
    private JsonNode tree(byte[] b)throws Exception{return json.readTree(b);}
    private void exactKeys(JsonNode n,String... expected){assertTrue(n.isObject());Set<String> keys=new HashSet<>();n.fieldNames().forEachRemaining(keys::add);assertEquals(Set.of(expected),keys);}
    private Envelope write(String kind,Result result){return new Envelope(kind,result,"sw-digest/1",HASH);}
    private Context context(){return new Context("sw-wire/1","dev-1","s");}
    private Cursor cursor(){return new Cursor(2,12);}
    private SharedWorkSummary summary(){return new SharedWorkSummary(W,"2026-10-01",0,new Plate("0",null,null,null),null,"open",2,12);}
    private SnapshotRequest snapshotRequest(){return new SnapshotRequest(context(),W,new Cursor(2,10));}
    private SnapshotResult cut(){
        Map<String,String> raw=new LinkedHashMap<>();for(String f:fields().toList())raw.put(f,"日本語\u0000\"\\25.");
        var reading=new Reading(raw,new Recorded("reading-1",0,"kg","small"),null);
        var line=new Line("toString",7,3,Map.of("reading-1",reading));
        var state=new Kernel(W,2,12,"open",Map.of("toString",line),List.of("deleted-line"),List.of("deleted-reading"));
        return new SnapshotResult(W,cursor(),state,summary(),List.of(new LeaseSidecar("toString",false,null,null)),1000);
    }
    private SnapshotResult stateCut(Kernel state){var c=cut();return new SnapshotResult(c.workId(),c.cursor(),state,c.summary(),c.leases(),c.leaseAsOfMs());}
    private EventsRequest eventsRequest(long limit){return new EventsRequest(context(),W,new Cursor(2,10),limit);}
    private List<SharedWorkEvent> eventPair(){return List.of(new SharedWorkEvent.InputChanged(W,2,11,"l",7,"r","weight","日本語\u0000\"\\25."),new SharedWorkEvent.LeaseChanged(W,3,12,"l",8,4));}
    @Test void writeAndQueryEnvelopesHaveExactWhitelistAndNulls()throws Exception {
        var created=new CreateResult("r",W,"accepted",null,cursor(),null,null);JsonNode root=tree(encode(write("createWork",created)));exactKeys(root,"wireVersion","kind","result","digestVersion","digest");exactKeys(root.get("result"),"requestId","workId","outcome","reasonCode","cursor","lineVersion","fence");assertTrue(root.at("/result/lineVersion").isNull());assertTrue(root.at("/result/fence").isNull());exactKeys(root.at("/result/cursor"),"epoch","seq");
        var line=new LineResult(W,"r","accepted",null,cursor(),7L,3L);var l=tree(encode(write("line",line)));exactKeys(l.get("result"),"workId","requestId","outcome","reasonCode","cursor","lineVersion","fence");
        for(boolean held:List.of(false,true)){var lease=new LeaseResult(W,"r","accepted",null,cursor(),7L,3L,new Lease(held,held?"holder":null,held?2000L:null));var n=tree(encode(write("lease",lease)));exactKeys(n.at("/result/lease"),"held","holderRef","expiresAtMs");assertEquals(!held,n.at("/result/lease/holderRef").isNull());}
        var q=tree(encode(write("query",new QueryResult("line",line))));exactKeys(q.get("result"),"requestKind","reply");assertEquals(l.get("result"),q.at("/result/reply"));assertEquals(HASH,q.get("digest").textValue());
        var unknown=new CreateResult("r",null,"unknown","RESULT_UNKNOWN",null,null,null);var u=tree(encode(new Envelope("query",new QueryResult("createWork",unknown),null,null)));assertTrue(u.get("digest").isNull());assertTrue(u.get("digestVersion").isNull());
        var rejected=new LineResult(W,"r","rejected","VERSION_CONFLICT",null,null,null);assertEquals("VERSION_CONFLICT",tree(encode(write("line",rejected))).at("/result/reasonCode").textValue());
    }
    @Test void invalidWriteBranchesAndMetadataCannotBecomeSuccess()throws Exception {
        List<Envelope> invalid=List.of(
          write("createWork",new CreateResult("r",null,"accepted",null,cursor(),null,null)),
          write("createWork",new CreateResult("r",W,"rejected","TARGET_NOT_FOUND",null,null,null)),
          write("createWork",new CreateResult("r",W,"accepted",null,cursor(),1L,null)),
          write("line",new LineResult(W,"r","accepted",null,cursor(),null,3L)),
          write("line",new LineResult(W,"r","unknown","RESULT_UNKNOWN",cursor(),null,null)),
          write("line",new LineResult(W,"r","rejected",null,null,null,null)),
          write("line",new LineResult(W,"r","notProcessed",null,null,null,null)),
          write("lease",new LeaseResult(W,"r","accepted",null,cursor(),1L,1L,new Lease(false,"h",null))),
          write("lease",new LeaseResult(W,"r","rejected","LEASE_HELD",null,null,null,new Lease(false,null,null))),
          write("query",new QueryResult("lease",new LineResult(W,"r","unknown","RESULT_UNKNOWN",null,null,null))),
          new Envelope("line",new LineResult(W,"r","accepted",null,cursor(),1L,1L),null,null),
          new Envelope("query",new QueryResult("line",new LineResult(W,"r","unknown","RESULT_UNKNOWN",null,null,null)),"sw-digest/1",null),
          write("line",new CreateResult("r",W,"accepted",null,cursor(),null,null)),
          write("snapshot",cut()),write("events",new EventsPage(W,cursor(),cursor(),List.of(),false)));
        for(var e:invalid)assertThrows(ProtocolFailure.class,()->encode(e));
        assertThrows(ProtocolFailure.class,()->encode(new Envelope("line",new LineResult(W,"r","accepted",null,cursor(),1L,1L),"sw-digest/2",HASH)));
        assertThrows(ProtocolFailure.class,()->encode(new Envelope("line",new LineResult(W,"r","accepted",null,cursor(),1L,1L),"sw-digest/1",HASH.toUpperCase())));
    }
    @Test void listRecoveryAndErrorsRemainSeparateFromAcks()throws Exception {
        var list=tree(encode(new Envelope("list",new ListResult(List.of(summary()),null),null,null)));exactKeys(list,"wireVersion","kind","result");exactKeys(list.get("result"),"items","nextToken");exactKeys(list.at("/result/items/0"),"workId","callDate","callNumber","plate","vehicleHint","lifecycle","epoch","seq");exactKeys(list.at("/result/items/0/plate"),"number","region","class","kana");
        var recovery=tree(encode(new Envelope("events",new SnapshotRequired(W,cursor(),"OBJECT_CREATED"),null,null)));exactKeys(recovery.get("result"),"mode","workId","minCursor","reason");assertEquals("snapshotRequired",recovery.at("/result/mode").textValue());
        assertThrows(ProtocolFailure.class,()->encode(new Envelope("list",new ListResult(List.of(summary()),null),"sw-digest/1",HASH)));
        assertThrows(ProtocolFailure.class,()->encode(new Envelope("events",new SnapshotRequired(W,cursor(),"GAP"),null,null)));
        var err=tree((byte[])invoke("encodeError",new Class<?>[]{String.class},"REQUEST_CONTENT_CONFLICT"));exactKeys(err,"wireVersion","error");exactKeys(err.get("error"),"code");assertThrows(ProtocolFailure.class,()->invoke("encodeError",new Class<?>[]{String.class},"SQL password"));
        for(Class<?> type:List.of(CreateResult.class,LineResult.class,LeaseResult.class,SharedWorkSummary.class,Reading.class,SharedWorkEvent.InputChanged.class))for(var component:type.getRecordComponents())assertNotEquals(Object.class,component.getType());
    }
    @Test void snapshotKeepsEveryRawTombstoneAndLeaseAsOfCut()throws Exception {
        var c=cut();var n=tree(snapshot(snapshotRequest(),c,100000));exactKeys(n,"wireVersion","kind","result");exactKeys(n.get("result"),"workId","cursor","state","summary","leases","leaseAsOfMs");exactKeys(n.at("/result/state"),"workId","epoch","seq","lifecycle","lines","deletedLineIds","deletedReadingIds");exactKeys(n.at("/result/state/lines/toString"),"lineId","version","fence","readings");exactKeys(n.at("/result/state/lines/toString/readings/reading-1"),"inputs","recorded","createdByRequestId");exactKeys(n.at("/result/state/lines/toString/readings/reading-1/recorded"),"readingId","value","unitCode","source");
        assertEquals(json.valueToTree(c.state().lines().get("toString").readings().get("reading-1").inputs()),n.at("/result/state/lines/toString/readings/reading-1/inputs"));assertEquals(0,n.at("/result/state/lines/toString/readings/reading-1/recorded/value").doubleValue());assertEquals("deleted-line",n.at("/result/state/deletedLineIds/0").textValue());assertEquals("deleted-reading",n.at("/result/state/deletedReadingIds/0").textValue());assertEquals(1000,n.at("/result/leaseAsOfMs").longValue());assertEquals(7,c.state().lines().get("toString").version());assertEquals(3,c.state().lines().get("toString").fence());assertEquals(12,c.state().seq());
        byte[] exact=snapshot(snapshotRequest(),c,100000);assertArrayEquals(exact,snapshot(snapshotRequest(),c,exact.length));assertEquals("RESPONSE_TOO_LARGE",assertThrows(ProtocolFailure.class,()->snapshot(snapshotRequest(),c,exact.length-1)).code());
    }
    @Test void snapshotRejectsBrokenCutsAndMinCursor()throws Exception {
        var c=cut();var k=c.state();var wrong="00000000-0000-4000-8000-000000000002";
        List<SnapshotResult> invalid=List.of(new SnapshotResult(wrong,c.cursor(),k,c.summary(),c.leases(),1000),new SnapshotResult(W,new Cursor(2,13),k,c.summary(),c.leases(),1000),new SnapshotResult(W,c.cursor(),k,new SharedWorkSummary(W,"2026-02-30",0,summary().plate(),null,"open",2,12),c.leases(),1000),new SnapshotResult(W,c.cursor(),k,new SharedWorkSummary(W,"2026-10-01",0,summary().plate(),null,"final",2,12),c.leases(),1000),new SnapshotResult(W,c.cursor(),k,c.summary(),List.of(),1000),new SnapshotResult(W,c.cursor(),k,c.summary(),List.of(c.leases().get(0),c.leases().get(0)),1000),new SnapshotResult(W,c.cursor(),k,c.summary(),List.of(new LeaseSidecar("unknown",false,null,null)),1000),new SnapshotResult(W,c.cursor(),k,c.summary(),List.of(new LeaseSidecar("toString",true,"h",1000L)),1000),new SnapshotResult(W,c.cursor(),k,c.summary(),List.of(new LeaseSidecar("toString",false,"h",null)),1000));
        for(var bad:invalid)assertThrows(ProtocolFailure.class,()->snapshot(snapshotRequest(),bad,100000));
        for(Cursor min:List.of(new Cursor(3,0),new Cursor(0,13)))assertEquals("TEMPORARILY_UNAVAILABLE",assertThrows(ProtocolFailure.class,()->snapshot(new SnapshotRequest(context(),W,min),c,100000)).code());
        assertNotNull(snapshot(new SnapshotRequest(context(),W,null),c,100000));
    }
    @Test void snapshotRejectsLiveTombstoneIntersectionsDuplicateReadingsAndBadRecorded()throws Exception {
        var c=cut();var k=c.state();var line=k.lines().get("toString");
        for(Kernel bad:List.of(new Kernel(W,2,12,"open",k.lines(),List.of("toString"),List.of()),new Kernel(W,2,12,"open",k.lines(),List.of(),List.of("reading-1")),new Kernel(W,2,12,"open",k.lines(),List.of("d","d"),List.of()),new Kernel(W,2,12,"open",Map.of("other",line),List.of(),List.of()),new Kernel(W,2,12,"open",Map.of("toString",line,"second",new Line("second",0,0,line.readings())),List.of(),List.of())))assertThrows(ProtocolFailure.class,()->snapshot(snapshotRequest(),stateCut(bad),100000));
        for(double v:new double[]{Double.NaN,Double.POSITIVE_INFINITY,-1}){var bad=new Reading(Map.of(),new Recorded("reading-1",v,"kg","small"),null);assertThrows(ProtocolFailure.class,()->snapshot(snapshotRequest(),stateCut(new Kernel(W,2,12,"open",Map.of("toString",new Line("toString",7,3,Map.of("reading-1",bad))),List.of(),List.of())),100000));}
        for(Reading bad:List.of(new Reading(Map.of("price","999"),null,null),new Reading(Map.of("weight","x"),new Recorded("other",0,"kg","small"),null),new Reading(Map.of(),new Recorded("reading-1",0,"kg","money"),null)))assertThrows(ProtocolFailure.class,()->snapshot(snapshotRequest(),stateCut(new Kernel(W,2,12,"open",Map.of("toString",new Line("toString",7,3,Map.of("reading-1",bad))),List.of(),List.of())),100000));
    }
    @Test void eventsAreContiguousAndCountFinalUtf8EnvelopeBudget()throws Exception {
        var r=eventsRequest(256);var pair=eventPair();var full=events(r,pair,false,100000);var n=tree(full);exactKeys(n,"wireVersion","kind","result");exactKeys(n.get("result"),"mode","workId","fromExclusive","toInclusive","events","hasMore");exactKeys(n.at("/result/events/0"),"workId","epoch","seq","type","lineId","version","readingId","payload");exactKeys(n.at("/result/events/0/payload"),"field","value");assertEquals(12,n.at("/result/toInclusive/seq").longValue());assertFalse(n.at("/result/hasMore").booleanValue());assertArrayEquals(full,events(r,pair,false,full.length));
        var shortPage=tree(events(r,pair,false,full.length-1));assertEquals(1,shortPage.at("/result/events").size());assertEquals(11,shortPage.at("/result/toInclusive/seq").longValue());assertTrue(shortPage.at("/result/hasMore").booleanValue());
        byte[] one=events(r,List.of(pair.get(0)),true,100000);assertArrayEquals(one,events(r,pair,false,one.length));assertEquals("RESPONSE_TOO_LARGE",assertThrows(ProtocolFailure.class,()->events(r,pair,false,one.length-1)).code());
        var limited=tree(events(eventsRequest(1),pair,false,100000));assertEquals(1,limited.at("/result/events").size());assertTrue(limited.at("/result/hasMore").booleanValue());
        var empty=tree(events(r,List.of(),false,100000));assertEquals(empty.at("/result/fromExclusive"),empty.at("/result/toInclusive"));assertFalse(empty.at("/result/hasMore").booleanValue());assertEquals("TEMPORARILY_UNAVAILABLE",assertThrows(ProtocolFailure.class,()->events(r,List.of(),true,100000)).code());
    }
    @Test void eventsRejectGapsCrossWorkBackwardsOverflowEvenOutsidePage()throws Exception {
        var first=eventPair().get(0);String wrong="00000000-0000-4000-8000-000000000002";
        for(SharedWorkEvent bad:List.of(new SharedWorkEvent.LifecycleChanged(wrong,2,12,"open"),new SharedWorkEvent.LifecycleChanged(W,2,13,"open"),new SharedWorkEvent.LifecycleChanged(W,1,12,"open"),new SharedWorkEvent.LifecycleChanged(W,2,12,"completed")))assertThrows(ProtocolFailure.class,()->events(eventsRequest(1),List.of(first,bad),false,100000));
        assertThrows(ProtocolFailure.class,()->events(eventsRequest(256),List.of(new SharedWorkEvent.LineRemoved(W,2,10,"l",1)),false,100000));
        var overflow=new EventsRequest(context(),W,new Cursor(2,9007199254740991L),1);assertThrows(ProtocolFailure.class,()->events(overflow,List.of(new SharedWorkEvent.LineRemoved(W,2,9007199254740992L,"l",1)),false,100000));
        assertThrows(ProtocolFailure.class,()->events(eventsRequest(0),List.of(),false,100000));assertThrows(ProtocolFailure.class,()->limits(0,1));assertThrows(ProtocolFailure.class,()->limits(1,-1));
    }
    @Test void sixEventPayloadsHaveOnlyDeclaredFields()throws Exception {
        var values=List.<SharedWorkEvent>of(new SharedWorkEvent.InputChanged(W,2,11,"l",1,"r","weight","customer tax signature 25."),new SharedWorkEvent.ReadingCommitted(W,2,12,"l",2,"r",new Recorded("r",0,"kg","truck")),new SharedWorkEvent.ReadingRemoved(W,2,13,"l",3,"r"),new SharedWorkEvent.LineRemoved(W,2,14,"l",4),new SharedWorkEvent.LeaseChanged(W,2,15,"l",5,2),new SharedWorkEvent.LifecycleChanged(W,2,16,"reviewing"));
        var n=tree(events(eventsRequest(256),values,false,100000));String[][] payloads={{"field","value"},{"recorded"},{},{},{"fence"},{"lifecycle"}};for(int i=0;i<6;i++)exactKeys(n.at("/result/events/"+i+"/payload"),payloads[i]);assertEquals("customer tax signature 25.",n.at("/result/events/0/payload/value").textValue());
    }

    @Test void typedNullFieldsCannotBypassWireSchema()throws Exception {
        assertEquals("INVALID_SCHEMA",assertThrows(ProtocolFailure.class,()->decode(null,json.writeValueAsBytes(body("list")))).code());
        for(SharedWorkEvent e:List.of(new SharedWorkEvent.InputChanged(W,2,11,"l",1,null,"weight","x"),new SharedWorkEvent.InputChanged(W,2,11,"l",1,"r",null,"x"),new SharedWorkEvent.ReadingRemoved(W,2,11,"l",1,null)))assertThrows(ProtocolFailure.class,()->events(eventsRequest(256),List.of(e),false,100000));
        var invalidInputs=new HashMap<String,String>();invalidInputs.put(null,"x");var reading=new Reading(invalidInputs,null,null);var state=new Kernel(W,2,12,"open",Map.of("toString",new Line("toString",1,1,Map.of("reading-1",reading))),List.of(),List.of());assertThrows(ProtocolFailure.class,()->snapshot(snapshotRequest(),stateCut(state),100000));
    }
    @Test void everyOutcomeDigestAndLeaseBranchIsValidated()throws Exception {
        for(Result r:List.of(new CreateResult("r",null,"rejected","WORK_NOT_EDITABLE",null,null,null),new CreateResult("r",W,"unknown","RESULT_EXPIRED",null,null,null),new LineResult(W,"r","unknown","RESULT_UNKNOWN",null,null,null),new LeaseResult(W,"r","unknown","RESULT_UNKNOWN",null,null,null,null),new LeaseResult(W,"r","rejected","LEASE_HELD",null,null,null,null))){String kind=r instanceof CreateResult?"createWork":r instanceof LineResult?"line":"lease";assertNotNull(encode(write(kind,r)));}
        for(Lease lease:List.of(new Lease(true,null,2000L),new Lease(true,"h",null),new Lease(false,null,2000L)))assertThrows(ProtocolFailure.class,()->encode(write("lease",new LeaseResult(W,"r","accepted",null,cursor(),1L,1L,lease))));
        assertThrows(ProtocolFailure.class,()->encode(write("lease",new LeaseResult(W,"r","accepted",null,cursor(),1L,1L,null))));
        var active=cut();var held=new SnapshotResult(W,active.cursor(),active.state(),active.summary(),List.of(new LeaseSidecar("toString",true,"h",1001L)),1000);var n=tree(snapshot(snapshotRequest(),held,100000));assertTrue(n.at("/result/leases/0/held").booleanValue());
        for(Class<?> t:List.of(SharedWorkEvent.ReadingCommitted.class,SharedWorkEvent.ReadingRemoved.class,SharedWorkEvent.LineRemoved.class,SharedWorkEvent.LeaseChanged.class,SharedWorkEvent.LifecycleChanged.class)){assertTrue(t.isRecord());for(var field:t.getRecordComponents())assertNotEquals(Object.class,field.getType());}
    }

}
