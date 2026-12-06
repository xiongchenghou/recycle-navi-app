package com.scrapmetalrecycling.service;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class FieldReadingSourceSnapshotCodecTest {
    final FieldReadingSourceSnapshotCodec codec=new FieldReadingSourceSnapshotCodec();
    final ObjectMapper json=new ObjectMapper();
    ObjectNode good() throws Exception {return (ObjectNode)json.readTree("""
        {"wireVersion":"field-producer/1","kind":"snapshotV2","result":{
         "workId":"00000000-0000-4000-8000-000000000001","atCursor":{"epoch":2,"seq":20},
         "kernel":{"wireVersion":"sw-wire/1","kind":"snapshot","result":{
          "workId":"00000000-0000-4000-8000-000000000001","cursor":{"epoch":2,"seq":20},
          "state":{"workId":"00000000-0000-4000-8000-000000000001","epoch":2,"seq":20,"lifecycle":"open",
           "lines":{"line A":{"lineId":"line A","version":8,"fence":1,"readings":{"reading A":{"inputs":{"weight":"60"},"recorded":{"readingId":"reading A","value":53.0,"unitCode":"kg","source":"small"},"createdByRequestId":null}}}},"deletedLineIds":[],"deletedReadingIds":[]},
          "summary":{"workId":"00000000-0000-4000-8000-000000000001","callDate":"2026-10-03","callNumber":1,"plate":{"number":"0","region":null,"class":null,"kana":null},"vehicleHint":null,"lifecycle":"open","epoch":2,"seq":20},"leases":[{"lineId":"line A","held":false,"holderRef":null,"expiresAtMs":null}],"leaseAsOfMs":1}},
         "fieldState":{"fieldPart":{"status":"weighing","version":1,"changedAtCursor":{"epoch":2,"seq":20}},"sourceStates":[{"lineId":"line A","rawLineVersion":8,"latestSourceVersion":11,"rawDirty":true,"pendingContext":null,"coreGate":"UNADOPTED"}]},
         "readingSources":[{"lineId":"line A","readingId":"reading A","currentLineVersion":8,"sourceStatus":"AUTHORITATIVE","recordedSource":{"sourceVersion":11,"sourceEpoch":2,"sourceLineId":"line A","sourceLineVersion":5,"productId":"9223372036854775807","source":"small","unitCode":"kg","masterRevision":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","grossDecimal":"55.00","deductionDecimal":"2.00"}}]}}
        """);}
    ObjectNode row(ObjectNode n){return (ObjectNode)n.path("result").path("readingSources").get(0);}
    ObjectNode source(ObjectNode n){return (ObjectNode)row(n).get("recordedSource");}
    ObjectNode recorded(ObjectNode n){return (ObjectNode)n.path("result").path("kernel").path("result").path("state").path("lines").path("line A").path("readings").path("reading A").get("recorded");}
    @Test void explicitV2KeepsLongStringsDecimalScaleAndIndependentCurrentLineVersion()throws Exception {var n=good();var r=codec.decode(json.writeValueAsBytes(n));assertEquals(n,r);assertEquals("9223372036854775807",source((ObjectNode)r).get("productId").asText());assertEquals("55.00",source((ObjectNode)r).get("grossDecimal").asText());assertEquals(8,row((ObjectNode)r).get("currentLineVersion").asLong());assertEquals(5,source((ObjectNode)r).get("sourceLineVersion").asLong());}
    @ParameterizedTest @ValueSource(strings={"unknownTop","unknownResult","unknownRow","unknownSource","unknownKernel","unknownState","unknownReading","unknownFieldState","unknownSummary","unknownLease","unknownPending","missingLease","rawType","unknownInputValue","badTombstone","priceLeak","missingNull","wrongStatus","missingLive","duplicateLive","wrongLine","wrongCurrentVersion","mixedCut","sourceBeyondCut","epochBeyondCut","longAsNumber","longOverflow","decimalNumber","decimalExponent","negativeDecimal","deductionExceedsGross","wrongUnit","wrongNet","badMaster","oldKind","legacyV1","wrongWork","recordedMissing"})
    void rejectsMutatedClosedSchemaAndMixedOrInventedSources(String defect)throws Exception {
        var n=good();var r=(ObjectNode)n.get("result");var src=source(n);var rs=(ArrayNode)r.get("readingSources");switch(defect){
            case "unknownTop"->n.put("customer","leak");case "unknownResult"->r.put("signature","leak");case "unknownRow"->row(n).put("phone","leak");case "unknownSource","priceLeak"->src.put("unitPrice",999);case "unknownKernel"->((ObjectNode)r.get("kernel")).put("operator",1);case "unknownState"->((ObjectNode)r.path("kernel").path("result").get("state")).put("identity",1);case "unknownReading"->((ObjectNode)r.path("kernel").path("result").path("state").path("lines").path("line A").path("readings").get("reading A")).put("customer",1);case "unknownFieldState"->((ObjectNode)r.get("fieldState")).put("price",1);
            case "unknownSummary"->((ObjectNode)r.path("kernel").path("result").get("summary")).put("customer",1);case "unknownLease"->((ObjectNode)r.path("kernel").path("result").path("leases").get(0)).put("price",1);case "unknownPending"->((ObjectNode)r.path("fieldState").path("sourceStates").get(0)).set("pendingContext",json.readTree("{\"sourceId\":\"line A\",\"price\":1}"));case "missingLease"->((ArrayNode)r.path("kernel").path("result").get("leases")).removeAll();case "rawType"->((ObjectNode)r.path("kernel").path("result").path("state").path("lines").path("line A").path("readings").get("reading A")).put("inputs",0);case "unknownInputValue"->((ObjectNode)r.path("kernel").path("result").path("state").path("lines").path("line A").path("readings").path("reading A").get("inputs")).put("weight",55);case "badTombstone"->((ArrayNode)r.path("kernel").path("result").path("state").get("deletedReadingIds")).add("reading A");case "missingNull"->{row(n).put("sourceStatus","UNAVAILABLE");row(n).remove("recordedSource");}case "wrongStatus"->row(n).put("sourceStatus","UNKNOWN");case "missingLive"->rs.removeAll();case "duplicateLive"->rs.add(row(n).deepCopy());case "wrongLine"->row(n).put("lineId","other");case "wrongCurrentVersion"->row(n).put("currentLineVersion",5);case "mixedCut"->((ObjectNode)r.get("atCursor")).put("seq",21);case "sourceBeyondCut"->src.put("sourceVersion",21);case "epochBeyondCut"->src.put("sourceEpoch",3);
            case "longAsNumber"->src.put("productId",9223372036854775807L);case "longOverflow"->src.put("productId","9223372036854775808");case "decimalNumber"->src.put("grossDecimal",55.0);case "decimalExponent"->src.put("grossDecimal","5.5e1");case "negativeDecimal"->src.put("deductionDecimal","-2");case "deductionExceedsGross"->src.put("deductionDecimal","56");case "wrongUnit"->src.put("unitCode","本");case "wrongNet"->recorded(n).put("value",54);case "badMaster"->src.put("masterRevision","A".repeat(64));case "oldKind"->n.put("kind","snapshot");case "legacyV1"->{n.put("kind","snapshot");r.remove("readingSources");}case "wrongWork"->r.put("workId","00000000-0000-4000-8000-000000000002");case "recordedMissing"->((ObjectNode)r.path("kernel").path("result").path("state").path("lines").path("line A").path("readings").get("reading A")).putNull("recorded");
        }
        var e=assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(n)));assertEquals(400,e.status());
    }
    @Test void unrecordedAndUnavailableRequireExplicitNullAndDifferentKernelState()throws Exception {for(String status:List.of("UNRECORDED","UNAVAILABLE")){var n=good();row(n).put("sourceStatus",status);row(n).putNull("recordedSource");if(status.equals("UNRECORDED"))((ObjectNode)n.path("result").path("kernel").path("result").path("state").path("lines").path("line A").path("readings").get("reading A")).putNull("recorded");assertEquals(n,codec.decode(json.writeValueAsBytes(n)));}}
    @Test void countUnitHasNoKgFallback()throws Exception {var n=good();source(n).put("unitCode","本");source(n).put("grossDecimal","3.00");source(n).put("deductionDecimal","0.00");recorded(n).put("unitCode","本");recorded(n).put("value",3.0);assertEquals(n,codec.decode(json.writeValueAsBytes(n)));}
    @Test void malformedUtf8DuplicateKeysAndTrailingDocumentAreRejected()throws Exception {var n=good();byte[] valid=json.writeValueAsBytes(n);assertThrows(FieldProtocolException.class,()->codec.decode(new byte[]{(byte)0xc0,(byte)0x80}));String s=new String(valid,StandardCharsets.UTF_8);assertThrows(FieldProtocolException.class,()->codec.decode(s.replaceFirst("\\{","{\"kind\":\"snapshotV2\",").getBytes(StandardCharsets.UTF_8)));assertThrows(FieldProtocolException.class,()->codec.decode((s+" {}").getBytes(StandardCharsets.UTF_8)));}
    @Test void opaqueIdsAreNotNormalized()throws Exception {var n=good();var line=(ObjectNode)n.path("result").path("kernel").path("result").path("state").get("lines");var l=(ObjectNode)line.remove("line A");l.put("lineId"," 全角Ａ ");line.set(" 全角Ａ ",l);row(n).put("lineId"," 全角Ａ ");source(n).put("sourceLineId"," 全角Ａ ");((ObjectNode)n.path("result").path("kernel").path("result").path("leases").get(0)).put("lineId"," 全角Ａ ");assertEquals(n,codec.decode(json.writeValueAsBytes(n)));}
    byte[] encode(ObjectNode n){var old=n.deepCopy();old.put("kind","snapshot");var rows=((ObjectNode)old.get("result")).remove("readingSources");java.util.List<com.scrapmetalrecycling.dto.sharedwork.FieldReadingSourceSnapshot.ReadingSource> sources=json.convertValue(rows,new com.fasterxml.jackson.core.type.TypeReference<java.util.List<com.scrapmetalrecycling.dto.sharedwork.FieldReadingSourceSnapshot.ReadingSource>>(){});return codec.encode(old,sources);}
    @Test void wholeUtf8ByteBudgetIsExactAndNeverTruncated()throws Exception {
        var n=good();var readings=(ObjectNode)n.path("result").path("kernel").path("result").path("state").path("lines").path("line A").get("readings");var sources=(ArrayNode)n.path("result").get("readingSources");ObjectNode lastInput=null;int i=0;
        while(FieldReadingSourceSnapshotCodec.BUDGET-json.writeValueAsBytes(n).length>5000){String id=String.format(Locale.ROOT,"z-%04d",i++);var reading=json.createObjectNode();lastInput=json.createObjectNode();lastInput.put("weight","a".repeat(4000));reading.set("inputs",lastInput);reading.putNull("recorded");reading.putNull("createdByRequestId");readings.set(id,reading);var row=json.createObjectNode();row.put("lineId","line A");row.put("readingId",id);row.put("currentLineVersion",8);row.put("sourceStatus","UNRECORDED");row.putNull("recordedSource");sources.add(row);}
        assertNotNull(lastInput);int remaining=FieldReadingSourceSnapshotCodec.BUDGET-json.writeValueAsBytes(n).length;lastInput.put("tailA","");lastInput.put("tailB","");remaining=FieldReadingSourceSnapshotCodec.BUDGET-json.writeValueAsBytes(n).length;lastInput.put("tailA","a".repeat(Math.min(4096,remaining)));lastInput.put("tailB","a".repeat(Math.max(0,remaining-4096)));assertEquals(FieldReadingSourceSnapshotCodec.BUDGET,json.writeValueAsBytes(n).length);assertEquals(n,codec.decode(json.writeValueAsBytes(n)));assertArrayEquals(json.writeValueAsBytes(n),encode(n));lastInput.put("tailB",lastInput.get("tailB").asText()+"a");assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(n)));assertEquals(503,assertThrows(FieldProtocolException.class,()->encode(n)).status());lastInput.put("tailB","あ".repeat(Math.max(0,remaining-4096)/3+1));assertTrue(json.writeValueAsBytes(n).length>FieldReadingSourceSnapshotCodec.BUDGET);assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(n)));
    }
    @Test void fiveMeasurementsEncodeDecodeExactlyAndRejectPartialOrUnversionedSidecars() throws Exception {
        var n=good();var s=source(n);s.put("measurementVersion",2);s.put("tareDecimal","2.00");s.put("dustRateDecimal","5.0000");recorded(n).put("value",48.35);
        assertEquals(n,codec.decode(json.writeValueAsBytes(n)));assertArrayEquals(json.writeValueAsBytes(n),encode(n));
        for(String key:List.of("measurementVersion","tareDecimal","dustRateDecimal")){var bad=n.deepCopy();source(bad).remove(key);assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(bad)));}
        for(int version:List.of(1,3)){var bad=n.deepCopy();source(bad).put("measurementVersion",version);assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(bad)));}
        var wrong=n.deepCopy();recorded(wrong).put("value",53);assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(wrong)));
        var over=n.deepCopy();source(over).put("tareDecimal","54");assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(over)));
    }
    @Test void legacyRecordDoesNotGainVersionOrNewNullProperties() throws Exception {
        var n=good();source(n).put("grossDecimal","55.001");recorded(n).put("value",53.001);
        assertArrayEquals(json.writeValueAsBytes(n),encode(n));assertEquals(10,source((ObjectNode)codec.decode(encode(n))).size());
    }
    @ParameterizedTest @ValueSource(strings={"grossDecimal","tareDecimal","dustRateDecimal","deductionDecimal"})
    void fiveOriginalDecimalBoundaryRemains128Characters(String key) throws Exception {
        var n=good();var s=source(n);s.put("measurementVersion",2);s.put("tareDecimal","0");s.put("dustRateDecimal","0");
        String whole=key.equals("grossDecimal")?"55":key.equals("deductionDecimal")?"2":"0";
        s.put(key,whole+"."+"0".repeat(127-whole.length()));
        assertEquals(128,s.get(key).asText().length());
        assertArrayEquals(json.writeValueAsBytes(n),encode(n));
        s.put(key,s.get(key).asText()+"0");
        assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(n)));
        assertEquals(503,assertThrows(FieldProtocolException.class,()->encode(n)).status());
    }
    /** 品名未入力（10-26 晚 裁定 141）: productId null ⇔ masterRevision が 0×64・単位 kg。片方だけ・kg 以外は拒む */
    @Test void unassignedProductIsNullWithZeroRevisionInKgOnly()throws Exception {
        var n=good();source(n).putNull("productId");source(n).put("masterRevision","0".repeat(64));
        assertEquals(n,codec.decode(json.writeValueAsBytes(n)));assertTrue(source((ObjectNode)codec.decode(json.writeValueAsBytes(n))).get("productId").isNull());
        assertArrayEquals(json.writeValueAsBytes(n),encode(n));
        var realRevision=good();source(realRevision).putNull("productId");
        assertEquals(400,assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(realRevision))).status());
        var zeroWithProduct=good();source(zeroWithProduct).put("masterRevision","0".repeat(64));
        assertEquals(400,assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(zeroWithProduct))).status());
        var count=n.deepCopy();source(count).put("unitCode","本");source(count).put("grossDecimal","3.00");source(count).put("deductionDecimal","0.00");recorded(count).put("unitCode","本");recorded(count).put("value",3.0);
        assertEquals(400,assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(count))).status());
        var missing=good();source(missing).remove("productId");
        assertEquals(400,assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(missing))).status());
    }
    /** ゴミ（外場ゴミ 案 1）: productId "gomi" ⇔ masterRevision が GARBAGE_REVISION・単位 kg。片方だけ・kg 以外は拒む */
    @Test void garbageIsGomiWithGarbageRevisionInKgOnly()throws Exception {
        String garbage=FieldCatalogService.GARBAGE_REVISION;
        var n=good();source(n).put("productId","gomi");source(n).put("masterRevision",garbage);
        assertEquals(n,codec.decode(json.writeValueAsBytes(n)));assertArrayEquals(json.writeValueAsBytes(n),encode(n));
        var realRevision=good();source(realRevision).put("productId","gomi");
        assertEquals(400,assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(realRevision))).status());
        var garbageWithProduct=good();source(garbageWithProduct).put("masterRevision",garbage);
        assertEquals(400,assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(garbageWithProduct))).status());
        var garbageWithNull=good();source(garbageWithNull).putNull("productId");source(garbageWithNull).put("masterRevision",garbage);
        assertEquals(400,assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(garbageWithNull))).status());
        var gomiWithZero=good();source(gomiWithZero).put("productId","gomi");source(gomiWithZero).put("masterRevision","0".repeat(64));
        assertEquals(400,assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(gomiWithZero))).status());
        var count=n.deepCopy();source(count).put("unitCode","本");source(count).put("grossDecimal","3.00");source(count).put("deductionDecimal","0.00");recorded(count).put("unitCode","本");recorded(count).put("value",3.0);
        assertEquals(400,assertThrows(FieldProtocolException.class,()->codec.decode(json.writeValueAsBytes(count))).status());
    }
}
