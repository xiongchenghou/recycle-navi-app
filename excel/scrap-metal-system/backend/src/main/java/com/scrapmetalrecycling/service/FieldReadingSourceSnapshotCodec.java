package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.core.*;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.sharedwork.FieldReadingSourceSnapshot.ReadingSource;
import java.math.BigDecimal;
import java.nio.ByteBuffer;
import java.nio.charset.*;
import java.util.*;

/** Closed v2 sidecar/schema. The unchanged v1 projection remains the producer of kernel/fieldState. */
public final class FieldReadingSourceSnapshotCodec {
    public static final String CONTRACT="field-business-snapshot/2";
    public static final int BUDGET=1048576;
    private final ObjectMapper json=new ObjectMapper(JsonFactory.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).build());
    private static void schema(boolean ok){FieldBusinessCodec.require(ok,400,"INVALID_SCHEMA");}
    private static long positive(JsonNode n){schema(n!=null&&n.isIntegralNumber()&&n.canConvertToLong());long v=n.longValue();schema(v>0&&v<=FieldBusinessCodec.MAX);return v;}
    private static String id(JsonNode n){return FieldBusinessCodec.opaque(FieldBusinessCodec.text(n));}
    private static String text(JsonNode n){return FieldBusinessCodec.text(n);}
    private static BigDecimal decimal(JsonNode n){String s=text(n);schema(s.length()<=128&&s.matches("(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?"));return new BigDecimal(s);}
    private static void cursor(JsonNode n){FieldBusinessCodec.keys(n,"epoch","seq");positive(n.get("epoch"));positive(n.get("seq"));}
    public byte[] encode(ObjectNode v1,List<ReadingSource> sources){
        try {
            ObjectNode root=v1.deepCopy();root.put("kind","snapshotV2");((ObjectNode)root.get("result")).set("readingSources",json.valueToTree(sources));
            validate(root);byte[] bytes=json.writeValueAsBytes(root);
            FieldBusinessCodec.require(bytes.length<=BUDGET,503,"TEMPORARILY_UNAVAILABLE");return bytes;
        } catch(FieldProtocolException e){throw new FieldProtocolException(503,"TEMPORARILY_UNAVAILABLE");}
          catch(java.io.IOException e){throw new IllegalStateException(e);}
    }
    /** Response parser deliberately permits the legacy kernel's numeric net; new measured values are strings. */
    public JsonNode decode(byte[] bytes){
        schema(bytes!=null&&bytes.length<=BUDGET);
        try {
            StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes));
            try(JsonParser p=json.createParser(bytes)){JsonNode root=json.readTree(p);schema(p.nextToken()==null);validate(root);return root;}
        } catch(java.io.IOException|IllegalArgumentException e){throw new FieldProtocolException(400,"INVALID_SCHEMA");}
    }
    private void validate(JsonNode root){
        FieldBusinessCodec.keys(root,"wireVersion","kind","result");schema("field-producer/1".equals(text(root.get("wireVersion")))&&"snapshotV2".equals(text(root.get("kind"))));
        JsonNode r=root.get("result");FieldBusinessCodec.keys(r,"workId","atCursor","kernel","fieldState","readingSources");FieldBusinessCodec.uuid(r.get("workId"));cursor(r.get("atCursor"));
        JsonNode k=r.get("kernel");FieldBusinessCodec.keys(k,"wireVersion","kind","result");schema("sw-wire/1".equals(text(k.get("wireVersion")))&&"snapshot".equals(text(k.get("kind"))));
        JsonNode kr=k.get("result");FieldBusinessCodec.keys(kr,"workId","cursor","state","summary","leases","leaseAsOfMs");schema(r.get("workId").equals(kr.get("workId"))&&r.get("atCursor").equals(kr.get("cursor")));
        JsonNode state=kr.get("state");FieldBusinessCodec.keys(state,"workId","epoch","seq","lifecycle","lines","deletedLineIds","deletedReadingIds");
        schema(r.get("workId").equals(state.get("workId"))&&state.get("epoch").equals(r.path("atCursor").get("epoch"))&&state.get("seq").equals(r.path("atCursor").get("seq")));
        JsonNode summary=kr.get("summary");FieldBusinessCodec.keys(summary,"workId","callDate","callNumber","plate","vehicleHint","lifecycle","epoch","seq");schema(summary.get("workId").equals(r.get("workId"))&&summary.get("epoch").equals(state.get("epoch"))&&summary.get("seq").equals(state.get("seq"))&&summary.get("lifecycle").equals(state.get("lifecycle")));positive(summary.get("callNumber"));
        FieldBusinessCodec.keys(summary.get("plate"),"number","region","class","kana");text(summary.path("plate").get("number"));
        JsonNode fs=r.get("fieldState");FieldBusinessCodec.keys(fs,"fieldPart","sourceStates");JsonNode part=fs.get("fieldPart");FieldBusinessCodec.keys(part,"status","version","changedAtCursor");cursor(part.get("changedAtCursor"));schema(part.path("changedAtCursor").path("epoch").asLong()<=r.path("atCursor").path("epoch").asLong()&&part.path("changedAtCursor").path("seq").asLong()<=r.path("atCursor").path("seq").asLong());
        schema(fs.get("sourceStates").isArray());for(JsonNode s:fs.get("sourceStates")){
            FieldBusinessCodec.keys(s,"lineId","rawLineVersion","latestSourceVersion","rawDirty","pendingContext","coreGate");id(s.get("lineId"));positive(s.get("rawLineVersion"));schema(s.get("rawDirty").isBoolean());if(!s.get("latestSourceVersion").isNull())positive(s.get("latestSourceVersion"));
            if(!s.get("pendingContext").isNull())FieldBusinessCodec.keys(s.get("pendingContext"),"sourceId","activeAdoptionId","pendingRevisionId","pendingRawVersion","baseCoreSlipVersion","bindingId","bindingVersion");
        }
        Map<String,JsonNode> live=new HashMap<>();Map<String,String> parents=new HashMap<>();JsonNode lines=state.get("lines");schema(lines.isObject());
        lines.fields().forEachRemaining(e->{String line=FieldBusinessCodec.opaque(e.getKey());JsonNode l=e.getValue();FieldBusinessCodec.keys(l,"lineId","version","fence","readings");schema(line.equals(id(l.get("lineId"))));positive(l.get("version"));positive(l.get("fence"));schema(l.get("readings").isObject());l.get("readings").fields().forEachRemaining(v->{FieldBusinessCodec.opaque(v.getKey());FieldBusinessCodec.keys(v.getValue(),"inputs","recorded","createdByRequestId");JsonNode inputs=v.getValue().get("inputs");schema(inputs.isObject());inputs.fields().forEachRemaining(raw->{FieldBusinessCodec.opaque(raw.getKey());schema(text(raw.getValue()).getBytes(StandardCharsets.UTF_8).length<=4096);});schema(v.getValue().get("createdByRequestId").isNull()||!id(v.getValue().get("createdByRequestId")).isEmpty());schema(live.put(v.getKey(),v.getValue())==null);parents.put(v.getKey(),line);});});
        schema(state.get("deletedLineIds").isArray()&&state.get("deletedReadingIds").isArray());Set<String> deletedLines=new HashSet<>(),deletedReadings=new HashSet<>();for(JsonNode v:state.get("deletedLineIds")){String id=id(v);schema(deletedLines.add(id)&&!lines.has(id));}for(JsonNode v:state.get("deletedReadingIds")){String id=id(v);schema(deletedReadings.add(id)&&!live.containsKey(id));}
        schema(kr.get("leases").isArray());Set<String> leased=new HashSet<>();for(JsonNode lease:kr.get("leases")){FieldBusinessCodec.keys(lease,"lineId","held","holderRef","expiresAtMs");String line=id(lease.get("lineId"));schema(lines.has(line)&&leased.add(line)&&lease.get("held").isBoolean());if(lease.get("held").booleanValue()){id(lease.get("holderRef"));positive(lease.get("expiresAtMs"));}else schema(lease.get("holderRef").isNull()&&lease.get("expiresAtMs").isNull());}schema(leased.size()==lines.size());
        JsonNode rows=r.get("readingSources");schema(rows.isArray());Set<String> seen=new HashSet<>();String previousLine=null,previousReading=null;
        for(JsonNode row:rows){
            FieldBusinessCodec.keys(row,"lineId","readingId","currentLineVersion","sourceStatus","recordedSource");String line=id(row.get("lineId")),reading=id(row.get("readingId"));
            schema(live.containsKey(reading)&&line.equals(parents.get(reading))&&seen.add(reading));schema(positive(row.get("currentLineVersion"))==positive(lines.get(line).get("version")));
            if(previousLine!=null)schema(previousLine.compareTo(line)<0||(previousLine.equals(line)&&previousReading.compareTo(reading)<0));previousLine=line;previousReading=reading;
            JsonNode recorded=live.get(reading).get("recorded"),s=row.get("recordedSource");String status=text(row.get("sourceStatus"));
            if("UNRECORDED".equals(status)){schema(recorded.isNull()&&s.isNull());continue;}
            if("UNAVAILABLE".equals(status)){schema(!recorded.isNull()&&s.isNull());continue;}
            schema("AUTHORITATIVE".equals(status)&&!recorded.isNull()&&s.isObject());boolean five=s.has("measurementVersion");
            if(five){FieldBusinessCodec.keys(s,"sourceVersion","sourceEpoch","sourceLineId","sourceLineVersion","productId","source","unitCode","masterRevision","grossDecimal","deductionDecimal","measurementVersion","tareDecimal","dustRateDecimal");schema(positive(s.get("measurementVersion"))==2);}
            else FieldBusinessCodec.keys(s,"sourceVersion","sourceEpoch","sourceLineId","sourceLineVersion","productId","source","unitCode","masterRevision","grossDecimal","deductionDecimal");
            schema(positive(s.get("sourceVersion"))<=r.path("atCursor").path("seq").asLong()&&positive(s.get("sourceEpoch"))<=r.path("atCursor").path("epoch").asLong());id(s.get("sourceLineId"));positive(s.get("sourceLineVersion"));
            // 品名未入力（10-26 晚 裁定 141）は productId null・masterRevision は 0 が 64 個・kg。どちらか片方だけは不正
            // ゴミ（外場ゴミ 案 1）は productId "gomi"・masterRevision は GARBAGE_REVISION・kg。これも片方だけは不正
            schema(s.has("productId"));boolean unassigned=s.get("productId").isNull();schema(unassigned==FieldCatalogService.UNASSIGNED_REVISION.equals(text(s.get("masterRevision"))));
            boolean garbage=!unassigned&&FieldCatalogService.GARBAGE_ID.equals(s.get("productId").asText(null));schema(garbage==FieldCatalogService.GARBAGE_REVISION.equals(text(s.get("masterRevision"))));
            if(unassigned||garbage)schema("kg".equals(text(s.get("unitCode"))));
            else if(!garbage){String product=text(s.get("productId"));schema(product.matches("[1-9][0-9]{0,18}"));try{schema(Long.parseLong(product)>0);}catch(NumberFormatException e){schema(false);}}
            String unit=id(s.get("unitCode"));schema("small".equals(text(s.get("source")))&&text(s.get("masterRevision")).matches("[0-9a-f]{64}"));
            BigDecimal gross=decimal(s.get("grossDecimal")),deduction=decimal(s.get("deductionDecimal"));
            BigDecimal net;try{net=FieldMeasurement.calculate(five?2:1,gross,deduction,five?decimal(s.get("tareDecimal")):BigDecimal.ZERO,five?decimal(s.get("dustRateDecimal")):BigDecimal.ZERO,unit).net();}catch(FieldProtocolException invalid){throw new FieldProtocolException(400,"INVALID_SCHEMA");}
            FieldBusinessCodec.keys(recorded,"readingId","value","unitCode","source");schema(reading.equals(id(recorded.get("readingId")))&&unit.equals(text(recorded.get("unitCode")))&&s.get("source").equals(recorded.get("source"))&&recorded.get("value").isNumber()&&Double.compare(net.doubleValue(),recorded.get("value").doubleValue())==0);
        }
        schema(seen.equals(live.keySet()));
    }
}
