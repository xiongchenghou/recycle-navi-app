package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import java.util.*;
import java.util.stream.Stream;
import java.nio.charset.StandardCharsets;
import static org.junit.jupiter.api.Assertions.*;

class FieldBusinessCodecTest {
    static final ObjectMapper JSON=new ObjectMapper();
    static final FieldBusinessCodec CODEC=new FieldBusinessCodec();
    static final SharedWorkPrincipal P=new SharedWorkPrincipal("FIELD_TERMINAL","00000000-0000-4000-8000-000000000001","fd_00000000-0000-4000-8000-000000000011",UUID.randomUUID(),UUID.randomUUID(),"TEST");
    static Stream<JsonNode> vectors()throws Exception {
        var in=FieldBusinessCodecTest.class.getResourceAsStream("/sharedwork/field-producer-vectors-v1.json");assertNotNull(in);List<JsonNode> result=new ArrayList<>();JSON.readTree(in).get("vectors").forEach(result::add);return result.stream();
    }
    @ParameterizedTest @MethodSource("vectors")
    void frozenSixProducerVectorsAreExactJavaBytes(JsonNode v)throws Exception {
        var c=CODEC.decode(JSON.writeValueAsBytes(v.get("request")));byte[] bytes=CODEC.canonical(c,P);
        assertEquals(v.get("hex").asText(),HexFormat.of().formatHex(bytes));assertEquals(v.get("byteLength").asInt(),bytes.length);assertEquals(v.get("sha256").asText(),FieldBusinessCodec.sha256(bytes));
    }
    @Test void fourInputsMustBeExplicitAndRejectUnknown()throws Exception {
        ObjectNode original=(ObjectNode)vectors().filter(x->x.get("action").asText().equals("correctReading")).findFirst().orElseThrow().get("request");
        for(String key:List.of("itemId","unitCode","weight","deductionWeight")) {
            ObjectNode n=original.deepCopy();((ObjectNode)n.path("command").path("payload").path("inputs")).remove(key);assertThrows(FieldProtocolException.class,()->CODEC.decode(JSON.writeValueAsBytes(n)),"missing "+key);
        }
        ObjectNode n=original.deepCopy();((ObjectNode)n.path("command").path("payload").path("inputs")).put("price","100");assertThrows(FieldProtocolException.class,()->CODEC.decode(JSON.writeValueAsBytes(n)));
    }
    @Test void integerLexemesDuplicateKeysMalformedUnicodeAndUnknownActorRefused()throws Exception {
        String body=vectors().findFirst().orElseThrow().get("request").toString();
        for(String bad:List.of(body.replace("\"epoch\":2","\"epoch\":-0"),body.replace("\"epoch\":2","\"epoch\":1e0"),body.replace("\"epoch\":2","\"epoch\":1.0"),body.replace("\"epoch\":2","\"epoch\":9007199254740992"),body.replaceFirst("\\{","{\"actor\":\"fake\","),body.replaceFirst("\\{","{\"deviceKey\":\"fake\","),body.replace("producer-101","\\ud800"))) {
            assertThrows(FieldProtocolException.class,()->CODEC.decode(bad.getBytes(StandardCharsets.UTF_8)));
        }
        assertThrows(FieldProtocolException.class,()->CODEC.decode(new byte[]{(byte)0xc0,(byte)0x80}));
    }
    @Test void entireUuidAndProducerVersionAreDigestDomain()throws Exception {
        JsonNode v=vectors().findFirst().orElseThrow();var c=CODEC.decode(JSON.writeValueAsBytes(v.get("request")));
        var other=new SharedWorkPrincipal(P.kind(),"00000000-0000-4000-8000-000000000099",P.deviceKey(),P.qualificationId(),P.shiftId(),P.mode());assertFalse(Arrays.equals(CODEC.canonical(c,P),CODEC.canonical(c,other)));
        var staff=new SharedWorkPrincipal("STAFF","9007199254740993",P.deviceKey(),null,P.shiftId(),P.mode());assertFalse(Arrays.equals(CODEC.canonical(c,P),CODEC.canonical(c,staff)));
        ObjectNode n=((ObjectNode)v.get("request")).deepCopy();n.put("wireVersion","sw-wire/1");assertThrows(FieldProtocolException.class,()->CODEC.decode(JSON.writeValueAsBytes(n)));
    }
    @Test void nullIsRequiredAndSessionDoesNotRebaseContent()throws Exception {
        ObjectNode n=(ObjectNode)vectors().findFirst().orElseThrow().get("request");byte[] before=CODEC.canonical(CODEC.decode(JSON.writeValueAsBytes(n)),P);n=n.deepCopy();n.put("clientSessionKey","new-session");((ObjectNode)n.get("command")).put("requestId","other-key");assertArrayEquals(before,CODEC.canonical(CODEC.decode(JSON.writeValueAsBytes(n)),P));
        ((ObjectNode)n.path("command").path("payload")).remove("pendingContext");final ObjectNode missing=n;assertThrows(FieldProtocolException.class,()->CODEC.decode(JSON.writeValueAsBytes(missing)));
    }
    @Test void fiveItemInputsPreservePresentKeysAndSortedCanonicalBytes() throws Exception {
        ObjectNode request=((ObjectNode)vectors().filter(x->x.get("action").asText().equals("correctReading")).findFirst().orElseThrow().get("request")).deepCopy();
        ObjectNode in=(ObjectNode)request.path("command").path("payload").path("inputs");
        byte[] legacy=CODEC.canonical(CODEC.decode(JSON.writeValueAsBytes(request)),P);
        in.put("tareWeight","2.00");in.put("dustRate","5.0000");
        var decoded=CODEC.decode(JSON.writeValueAsBytes(request));
        assertEquals("2.00",decoded.inputs().get("tareWeight"));assertEquals("5.0000",decoded.inputs().get("dustRate"));
        byte[] expanded=CODEC.canonical(decoded,P);assertFalse(Arrays.equals(legacy,expanded));
        in.remove("tareWeight");in.put("tareWeight","2.00");assertArrayEquals(expanded,CODEC.canonical(CODEC.decode(JSON.writeValueAsBytes(request)),P));
        in.remove("dustRate");assertFalse(CODEC.decode(JSON.writeValueAsBytes(request)).inputs().containsKey("dustRate"));
        in.putNull("dustRate");assertThrows(FieldProtocolException.class,()->CODEC.decode(JSON.writeValueAsBytes(request)));
        in.remove("dustRate");in.remove("tareWeight");assertArrayEquals(legacy,CODEC.canonical(CODEC.decode(JSON.writeValueAsBytes(request)),P));
    }
}
