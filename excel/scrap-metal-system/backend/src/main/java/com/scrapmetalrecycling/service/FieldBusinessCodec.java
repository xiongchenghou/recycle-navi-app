package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.*;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.scrapmetalrecycling.dto.sharedwork.*;
import com.scrapmetalrecycling.dto.sharedwork.FieldBusinessCommand.*;
import org.springframework.stereotype.Service;
import java.io.*;
import java.nio.*;
import java.nio.charset.*;
import java.security.*;
import java.util.*;

@Service
public class FieldBusinessCodec {
    public static final long MAX=9007199254740991L;
    public static final String PROFILE="field-producer/1";
    private static final Set<String> ACTIONS=Set.of("completeReading","correctReading","removeReading","removeLine","markFieldPartCompleted","reopenFieldPartOnNewGoods","discardWork","amendPlate");
    private final ObjectMapper json=new ObjectMapper(JsonFactory.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).build());
    public static void require(boolean ok,int status,String code) { if(!ok) throw new FieldProtocolException(status,code); }
    private static void schema(boolean ok) { require(ok,400,"INVALID_SCHEMA"); }
    public static void keys(JsonNode n,String... keys) {
        schema(n!=null && n.isObject());Set<String> actual=new HashSet<>();n.fieldNames().forEachRemaining(actual::add);schema(actual.equals(Set.of(keys)));
    }
    private static void scalar(String s) {
        schema(s!=null);
        for(int i=0;i<s.length();i++) { char c=s.charAt(i);if(Character.isHighSurrogate(c)) schema(i+1<s.length() && Character.isLowSurrogate(s.charAt(++i)));else schema(!Character.isLowSurrogate(c)); }
    }
    public static String text(JsonNode n) { schema(n!=null && n.isTextual());scalar(n.textValue());return n.textValue(); }
    public static String opaque(String v) {
        scalar(v);require(!v.isEmpty() && !v.codePoints().allMatch(c->Character.isWhitespace(c)||Character.isSpaceChar(c)) && !v.codePoints().anyMatch(Character::isISOControl) && !Set.of("__proto__","constructor","prototype").contains(v),400,"INVALID_ID");
        require(v.getBytes(StandardCharsets.UTF_8).length<=128,400,"ID_TOO_LONG");return v;
    }
    private static String raw(JsonNode n) { String v=text(n);require(v.getBytes(StandardCharsets.UTF_8).length<=4096,400,"INPUT_TOO_LONG");return v; }
    public static UUID uuid(JsonNode n) { String v=text(n);require(v.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"),400,"INVALID_ID");return UUID.fromString(v); }
    private static long number(JsonNode n,boolean positive) { schema(n!=null && n.isIntegralNumber() && n.canConvertToLong());long v=n.longValue();schema(v>=(positive?1:0) && v<=MAX);return v; }
    private static Long nullableNumber(JsonNode n) { schema(n!=null);return n.isNull()?null:number(n,true); }
    private static boolean bool(JsonNode n) { schema(n!=null && n.isBoolean());return n.booleanValue(); }
    private static String master(JsonNode n) { String v=text(n);schema(v.matches("[0-9a-f]{64}"));return v; }
    private JsonNode read(JsonParser p,JsonToken token) throws IOException {
        schema(token!=null);
        if(token==JsonToken.START_OBJECT) { ObjectNode o=json.createObjectNode();while(p.nextToken()!=JsonToken.END_OBJECT){schema(p.currentToken()==JsonToken.FIELD_NAME);String k=p.currentName();scalar(k);o.set(k,read(p,p.nextToken()));}return o; }
        if(token==JsonToken.START_ARRAY) { ArrayNode a=json.createArrayNode();while(p.nextToken()!=JsonToken.END_ARRAY)a.add(read(p,p.currentToken()));return a; }
        if(token==JsonToken.VALUE_STRING) { scalar(p.getText());return TextNode.valueOf(p.getText()); }
        if(token==JsonToken.VALUE_NUMBER_INT) { String v=p.getText();schema(v.matches("0|[1-9][0-9]*"));try { long x=Long.parseLong(v);schema(x<=MAX);return LongNode.valueOf(x); } catch(NumberFormatException e){throw new FieldProtocolException(400,"INVALID_SCHEMA");} }
        if(token==JsonToken.VALUE_TRUE)return BooleanNode.TRUE;if(token==JsonToken.VALUE_FALSE)return BooleanNode.FALSE;if(token==JsonToken.VALUE_NULL)return NullNode.instance;
        throw new FieldProtocolException(400,"INVALID_SCHEMA");
    }
    public JsonNode parse(byte[] body,int cap) {
        require(body!=null && body.length<=cap,413,"PAYLOAD_TOO_LARGE");
        try { StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(body));
            try(JsonParser p=json.createParser(body)){JsonNode n=read(p,p.nextToken());schema(p.nextToken()==null);return n;}
        } catch(FieldProtocolException e){throw e;} catch(IOException|IllegalArgumentException e){throw new FieldProtocolException(400,"INVALID_SCHEMA");}
    }
    private Pending pending(JsonNode n,String line,Long version) {
        schema(n!=null);if(n.isNull())return null;
        keys(n,"sourceId","activeAdoptionId","pendingRevisionId","pendingRawVersion","baseCoreSlipVersion","bindingId","bindingVersion");
        String source=opaque(text(n.get("sourceId")));long raw=number(n.get("pendingRawVersion"),true);
        require(source.equals(line) && Objects.equals(raw,version),400,"RECONCILIATION_REQUIRED");
        return new Pending(source,uuid(n.get("activeAdoptionId")),uuid(n.get("pendingRevisionId")),raw,number(n.get("baseCoreSlipVersion"),false),uuid(n.get("bindingId")),number(n.get("bindingVersion"),true));
    }
    private Map<String,String> inputs(JsonNode n) {
        schema(n!=null && n.isObject());
        var names=new ArrayList<>(List.of("itemId","unitCode","weight","deductionWeight"));
        for(String optional:List.of("tareWeight","dustRate"))if(n.has(optional))names.add(optional);
        keys(n,names.toArray(String[]::new));Map<String,String> result=new LinkedHashMap<>();
        for(String k:names)result.put(k,raw(n.get(k)));return result;
    }
    /** 補改車牌の中身。PC の plateValidation と同じ口径（車番 0〜9999・空は未入力（10-26 裁定 140・送信でも断らない＝裁定 141）・分類番号は数字 1 桁目＋指定英字 最大 3 桁・かなは合法の 1 文字）。空は ""。 */
    static final String VALID_PLATE_KANA="あいうえかきくけこさすせそたちつてとなにぬねのはひふほまみむめもやゆよらりるれろわを";
    Map<String,String> plate(JsonNode n) {
        keys(n,"number","region","class","kana");
        String number=optionalPlate(n.get("number")),region=optionalPlate(n.get("region")),cls=optionalPlate(n.get("class")),kana=optionalPlate(n.get("kana"));
        require(number.matches("[0-9]{0,4}"),400,"INVALID_PLATE");
        require(region.isEmpty()||(region.length()<=12&&region.matches("[\\p{L}\\p{N}ー・]+")),400,"INVALID_PLATE");
        require(cls.isEmpty()||cls.matches("[0-9][0-9ACFHKLMPXY]{0,2}"),400,"INVALID_PLATE");
        require(kana.isEmpty()||(kana.length()==1&&VALID_PLATE_KANA.contains(kana)),400,"INVALID_PLATE");
        Map<String,String> out=new LinkedHashMap<>();out.put("number",number);out.put("region",region);out.put("class",cls);out.put("kana",kana);return out;
    }
    private static String optionalPlate(JsonNode n) { schema(n!=null);return n.isNull()?"":text(n); }
    public FieldBusinessCommand decode(byte[] body) { return decode(body,true); }
    // Only for identifying a strictly shaped request whose profile conflicts with an original reply.
    FieldBusinessCommand decodeOtherProfile(byte[] body) { return decode(body,false); }
    private FieldBusinessCommand decode(byte[] body,boolean enforceProfile) {
        JsonNode root=parse(body,262144);keys(root,"wireVersion","deviceKey","clientSessionKey","command");
        String profile=text(root.get("wireVersion"));
        if(enforceProfile)require(PROFILE.equals(profile),400,"UNSUPPORTED_PROTOCOL");
        String device=opaque(text(root.get("deviceKey"))),session=opaque(text(root.get("clientSessionKey")));JsonNode c=root.get("command");
        schema(c!=null && c.isObject());String action=text(c.get("type"));schema(ACTIONS.contains(action));boolean amend=action.equals("amendPlate"),signal=action.equals("markFieldPartCompleted")||action.equals("discardWork")||amend,reopen=action.equals("reopenFieldPartOnNewGoods");
        List<String> fields=new ArrayList<>(List.of("requestId","workId","epoch","clientSeq","type","payload"));
        if(!signal)fields.addAll(List.of("lineId","readingId","expectedVersion","fence"));if(signal||reopen)fields.add("expectedWorkSeq");keys(c,fields.toArray(String[]::new));
        String request=opaque(text(c.get("requestId")));UUID work=uuid(c.get("workId"));long epoch=number(c.get("epoch"),true),seq=number(c.get("clientSeq"),false);
        JsonNode p=c.get("payload");String line=null,reading=null,revision=null,reason=null,source=null;Long version=null,fence=null,workSeq=null;Map<String,String> in=null;Pending pending=null;Target target=null;Boolean create=null;
        if(amend) { keys(p,"plate");in=plate(p.get("plate"));workSeq=number(c.get("expectedWorkSeq"),true); }
        else if(signal) { keys(p,"pendingContext");schema(p.get("pendingContext").isNull());workSeq=number(c.get("expectedWorkSeq"),true); }
        else {
            line=opaque(text(c.get("lineId")));if(action.equals("removeLine"))schema(c.get("readingId").isNull());else reading=opaque(text(c.get("readingId")));
            version=nullableNumber(c.get("expectedVersion"));fence=nullableNumber(c.get("fence"));
            switch(action) {
                case "completeReading" -> { keys(p,"masterRevision","pendingContext");revision=master(p.get("masterRevision")); }
                case "correctReading" -> {
                    keys(p,"inputs","reason","masterRevision","target","pendingContext");in=inputs(p.get("inputs"));revision=master(p.get("masterRevision"));
                    JsonNode t=p.get("target");if(!t.isNull()) {
                        keys(t,"lineId","expectedVersion","fence","createLine","pendingContext");String id=opaque(text(t.get("lineId")));schema(!id.equals(line));boolean tc=bool(t.get("createLine"));Long tv=nullableNumber(t.get("expectedVersion")),tf=nullableNumber(t.get("fence"));
                        schema(tc?(tv==null&&tf==null&&t.get("pendingContext").isNull()):(tv!=null&&tf!=null));target=new Target(id,tv,tf,tc,pending(t.get("pendingContext"),id,tv));
                    }
                }
                case "removeReading","removeLine" -> keys(p,"reason","pendingContext");
                case "reopenFieldPartOnNewGoods" -> {
                    keys(p,"inputs","source","createLine","masterRevision","pendingContext");in=inputs(p.get("inputs"));source=text(p.get("source"));schema(source.equals("small"));create=bool(p.get("createLine"));revision=master(p.get("masterRevision"));workSeq=number(c.get("expectedWorkSeq"),true);
                }
                default -> throw new FieldProtocolException(400,"INVALID_SCHEMA");
            }
            schema(reopen&&Boolean.TRUE.equals(create)?(version==null&&fence==null&&p.get("pendingContext").isNull()):(version!=null&&fence!=null));
            pending=pending(p.get("pendingContext"),line,version);if(p.has("reason")&&!p.get("reason").isNull())reason=raw(p.get("reason"));
        }
        return new FieldBusinessCommand(device,session,request,work,epoch,line,reading,version,fence,seq,action,workSeq,revision,in,reason,target,pending,create,source);
    }
    private static List<?> pendingArray(Pending p) { return p==null?null:Arrays.asList(p.sourceId(),p.activeAdoptionId().toString(),p.pendingRevisionId().toString(),p.pendingRawVersion(),p.baseCoreSlipVersion(),p.bindingId().toString(),p.bindingVersion()); }
    private static List<?> inputArray(Map<String,String> values) { return values.keySet().stream().sorted().map(k->List.of(k,values.get(k))).toList(); }
    public byte[] canonical(FieldBusinessCommand c,SharedWorkPrincipal p) {
        require(c.deviceKey().equals(p.deviceKey()),403,"NOT_AUTHORIZED");List<Object> b=new ArrayList<>();
        if(c.action().equals("markFieldPartCompleted")||c.action().equals("discardWork"))b.addAll(Arrays.asList(c.workId().toString(),c.epoch(),c.expectedWorkSeq(),c.clientSeq(),c.action(),null));
        else if(c.action().equals("amendPlate")){var pl=c.inputs();b.addAll(Arrays.asList(c.workId().toString(),c.epoch(),c.expectedWorkSeq(),c.clientSeq(),c.action(),Arrays.asList(pl.get("number"),pl.get("region"),pl.get("class"),pl.get("kana"))));}
        else {
            b.addAll(Arrays.asList(c.workId().toString(),c.epoch(),c.lineId(),c.readingId(),c.expectedVersion(),c.fence(),c.clientSeq(),c.action()));
            switch(c.action()) {
                case "completeReading" -> b.addAll(Arrays.asList(c.masterRevision(),pendingArray(c.pending())));
                case "correctReading" -> { Target t=c.target();b.addAll(Arrays.asList(c.reason(),c.masterRevision(),inputArray(c.inputs()),t==null?null:Arrays.asList(t.lineId(),t.expectedVersion(),t.fence(),t.createLine(),pendingArray(t.pending())),pendingArray(c.pending()))); }
                case "removeReading","removeLine" -> b.addAll(Arrays.asList(c.reason(),pendingArray(c.pending())));
                case "reopenFieldPartOnNewGoods" -> b.addAll(Arrays.asList(c.expectedWorkSeq(),c.source(),c.createLine(),c.masterRevision(),inputArray(c.inputs()),pendingArray(c.pending())));
                default -> throw new FieldProtocolException(400,"INVALID_SCHEMA");
            }
        }
        return frame(Arrays.asList(c.action(),PROFILE,"sw-digest/2",p.kind(),p.id(),p.deviceKey(),b));
    }
    public static byte[] frame(Object v) {
        try { ByteArrayOutputStream bytes=new ByteArrayOutputStream();write(new DataOutputStream(bytes),v);return bytes.toByteArray(); }
        catch(IOException e){throw new IllegalStateException(e);}
    }
    private static void write(DataOutputStream out,Object v)throws IOException {
        if(v==null)out.writeByte(0);else if(v instanceof Boolean x)out.writeByte(x?2:1);else if(v instanceof Long x){schema(x>=0&&x<=MAX);out.writeByte(3);out.writeLong(x);}
        else if(v instanceof String x){scalar(x);byte[] b=x.getBytes(StandardCharsets.UTF_8);out.writeByte(4);out.writeInt(b.length);out.write(b);}
        else if(v instanceof List<?> x){out.writeByte(5);out.writeInt(x.size());for(Object i:x)write(out,i);}else throw new FieldProtocolException(400,"INVALID_SCHEMA");
    }
    public static String sha256(byte[] bytes) { try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}catch(NoSuchAlgorithmException e){throw new IllegalStateException(e);} }
    public byte[] encode(Object value,int cap) {
        try{byte[] b=json.writeValueAsBytes(value);require(b.length<=cap,503,"RESPONSE_TOO_LARGE");return b;}catch(IOException e){throw new IllegalStateException(e);}
    }
}
