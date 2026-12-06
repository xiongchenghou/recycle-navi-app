package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.scrapmetalrecycling.dto.sharedwork.*;
import com.scrapmetalrecycling.dto.sharedwork.FieldCoreCommand.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.stream.Stream;
import static org.junit.jupiter.api.Assertions.*;

class FieldCoreCodecTest {
    static final ObjectMapper JSON = new ObjectMapper();
    static final FieldCoreCodec CODEC = new FieldCoreCodec();
    static final UUID SHIFT = UUID.fromString("00000000-0000-4000-8000-000000000007");
    static final SharedWorkPrincipal STAFF = new SharedWorkPrincipal("STAFF", "9007199254740993", " PC A ", null, SHIFT, "TEST");
    static Stream<JsonNode> vectors() throws Exception {
        try (var stream = FieldCoreCodecTest.class.getResourceAsStream("/sharedwork/field-core-vectors-pr1a.json")) {
            assertNotNull(stream); List<JsonNode> rows = new ArrayList<>(); JSON.readTree(stream).get("vectors").forEach(rows::add); return rows.stream();
        }
    }
    static ObjectNode fixture(String name) throws Exception { return ((ObjectNode) vectors().filter(v -> v.get("name").asText().equals(name)).findFirst().orElseThrow().get("request")).deepCopy(); }
    static FieldCoreCommand decode(String kind, ObjectNode n) throws Exception { return CODEC.decode(kind, JSON.writeValueAsBytes(n)); }
    static ObjectNode segment(ObjectNode n, int i) { return (ObjectNode) n.path("targetSegments").get(i); }
    static ObjectNode source(ObjectNode n, int i) { return (ObjectNode) segment(n, i).path("sources").get(0); }
    static ObjectNode itemSource(ObjectNode n, int i) { return (ObjectNode) segment(n, i).path("staffDraft").path("items").get(0).path("source"); }
    static ObjectNode pending(ObjectNode n, int i) { return (ObjectNode) n.path("pendingByLine").get(i).path("context"); }
    static void rejected(String kind, ObjectNode n) { assertThrows(FieldProtocolException.class, () -> decode(kind, n)); }
    @ParameterizedTest @MethodSource("vectors")
    void independentReferenceBytesAndDigestAreFrozen(JsonNode v) throws Exception {
        byte[] bytes = CODEC.canonical(CODEC.decode(v.get("kind").asText(), JSON.writeValueAsBytes(v.get("request"))), STAFF);
        assertEquals(v.get("hex").asText(), HexFormat.of().formatHex(bytes)); assertEquals(v.get("sha256").asText(), FieldBusinessCodec.sha256(bytes)); assertEquals(v.get("byteLength").asInt(), bytes.length);
    }
    @Test void largeIdDoesNotCollapse() throws Exception {
        ObjectNode a = fixture("adopt-existing"), b = a.deepCopy();
        ((ObjectNode) segment(b, 0).get("coreTarget")).put("slipId", "9007199254740992");
        Adopt c = (Adopt) decode("adopt", a); assertEquals("9007199254740993", c.targetSegments().get(0).coreTarget().slipId());
        assertFalse(Arrays.equals(CODEC.canonical(c, STAFF), CODEC.canonical(decode("adopt", b), STAFF)));
        ((ObjectNode) segment(a, 0).get("coreTarget")).put("slipId", "9223372036854775807");
        assertEquals("9223372036854775807", ((Adopt) decode("adopt", a)).targetSegments().get(0).coreTarget().slipId());
    }
    @ParameterizedTest @ValueSource(strings={"field-producer/1", "field-server/1", "field-core/1", "sw-wire/2"})
    void rejectsCrossProfile(String profile) throws Exception { ObjectNode n = fixture("bind-new"); n.put("wireVersion", profile); rejected("bind", n); }
    @Test void rejectsRepeatedSourceAcrossSegments() throws Exception {
        ObjectNode n = fixture("adopt-existing"); source(n, 1).put("readingId", "reading A"); itemSource(n, 1).put("readingId", "reading A"); rejected("adopt", n);
    }
    @ParameterizedTest @ValueSource(strings={"0", "00", "012", "+1", "-1", "1.0", "1e0", " 1", "1 ", "9223372036854775808"})
    void rejectsNonCanonicalOrOverflowBusinessId(String value) throws Exception {
        ObjectNode n = fixture("adopt-existing"); ((ObjectNode) segment(n, 0).get("coreTarget")).put("slipId", value); rejected("adopt", n);
    }
    @Test void numericBusinessIdIsNeverCoercedToString() throws Exception {
        ObjectNode n = fixture("adopt-existing"); ((ObjectNode) segment(n, 0).get("coreTarget")).put("slipId", 42); rejected("adopt", n);
    }
    @ParameterizedTest @ValueSource(strings={"0", "-0", "-1", "1e0", "1.0", "9007199254740992", "\"1\""})
    void rejectsUnsafeCounterLexemes(String value) throws Exception {
        String body = fixture("bind-new").toString().replace("\"epoch\":2", "\"epoch\":" + value);
        assertThrows(FieldProtocolException.class, () -> CODEC.decode("bind", body.getBytes(StandardCharsets.UTF_8)));
    }
    @Test void countersKeepSafeMaximumAndCoreVersionsKeepIntegerMaximum() throws Exception {
        ObjectNode n = fixture("bind-new"); n.put("expectedWorkSeq", FieldBusinessCodec.MAX); assertEquals(FieldBusinessCodec.MAX, ((Bind) decode("bind", n)).expectedWorkSeq());
        n = fixture("adopt-existing"); ((ObjectNode) segment(n, 0).get("coreTarget")).put("version", Integer.MAX_VALUE); pending(n, 0).put("baseCoreSlipVersion", Integer.MAX_VALUE);
        assertEquals(Integer.MAX_VALUE, ((Adopt) decode("adopt", n)).targetSegments().get(0).coreTarget().version());
    }
    @ParameterizedTest @ValueSource(strings={"-1", "2147483648", "1.0", "\"0\""})
    void coreVersionCannotOverflowOrCoerce(String value) throws Exception {
        String body = fixture("adopt-existing").toString().replace("\"version\":3", "\"version\":" + value);
        assertThrows(FieldProtocolException.class, () -> CODEC.decode("adopt", body.getBytes(StandardCharsets.UTF_8)));
    }
    @Test void unknownKeysAreRejectedAtEveryNestedBoundary() throws Exception {
        ObjectNode original = fixture("adopt-existing");
        for (String path : List.of("", "/sourceCursor", "/expectedBinding", "/pendingByLine/0", "/pendingByLine/0/context", "/targetSegments/0", "/targetSegments/0/coreTarget", "/targetSegments/0/sources/0", "/targetSegments/0/staffDraft", "/targetSegments/0/staffDraft/items/0", "/targetSegments/0/staffDraft/items/0/source")) {
            ObjectNode n = original.deepCopy(); ((ObjectNode) n.at(path)).put("actorId", "forged"); rejected("adopt", n);
        }
    }
    @Test void duplicateKeysBadUtf8SurrogatesAndTrailingBodyAreRejected() throws Exception {
        String body = fixture("adopt-existing").toString();
        for (String bad : List.of(body.replaceFirst("\\{", "{\"wireVersion\":\"sw-wire/1\","), body.replace("\"seq\":100", "\"seq\":100,\"seq\":99"), body.replace("reading A", "\\ud800"), body + "{}"))
            assertThrows(FieldProtocolException.class, () -> CODEC.decode("adopt", bad.getBytes(StandardCharsets.UTF_8)));
        assertThrows(FieldProtocolException.class, () -> CODEC.decode("adopt", new byte[]{(byte)0xc0, (byte)0x80}));
    }
    @Test void opaqueAndUuidStayWholeWithoutNormalizing() throws Exception {
        ObjectNode n = fixture("bind-new"); n.put("pcTabKey", "Ａ tab A "); Bind c = (Bind) decode("bind", n); assertEquals("Ａ tab A ", c.pcTabKey()); assertEquals(" PC A ", c.common().deviceKey());
        byte[] original = CODEC.canonical(c, STAFF); n.put("pcTabKey", "A tab A"); assertFalse(Arrays.equals(original, CODEC.canonical(decode("bind", n), STAFF)));
        for (String uuid : List.of("1-1-1-1-1", "00000000-0000-4000-8000-00000000000A", " 00000000-0000-4000-8000-000000000001")) { n.put("workId", uuid); rejected("bind", n); }
    }
    @Test void sameLineCannotBeSplitBetweenDifferentTargets() throws Exception {
        ObjectNode n = fixture("adopt-existing"); source(n, 1).put("lineId", "line A").put("expectedLineVersion", 8); itemSource(n, 1).put("lineId", "line A").put("expectedLineVersion", 8);
        ((ObjectNode) segment(n, 1).get("coreTarget")).put("version", 3); ((ArrayNode) n.get("pendingByLine")).remove(1); rejected("adopt", n);
    }
    @ParameterizedTest @ValueSource(strings={"missing", "extra", "duplicate", "version"})
    void everySourceHasExactlyOneExplicitItem(String problem) throws Exception {
        ObjectNode n = fixture("adopt-existing"); ArrayNode items = (ArrayNode) segment(n, 0).path("staffDraft").get("items");
        switch(problem) {
            case "missing" -> items.remove(0);
            case "extra" -> items.add(segment(n, 1).path("staffDraft").path("items").get(0).deepCopy());
            case "duplicate" -> items.add(items.get(0).deepCopy());
            case "version" -> itemSource(n, 0).put("sourceVersion", 98);
        }
        rejected("adopt", n);
    }
    @ParameterizedTest @ValueSource(strings={"missing", "extra", "duplicate", "wrongLine", "wrongBinding", "wrongRaw", "wrongCore"})
    void pendingVectorExactlyCoversLinesAndTheirIndependentVersions(String problem) throws Exception {
        ObjectNode n = fixture("adopt-existing"); ArrayNode rows = (ArrayNode) n.get("pendingByLine");
        switch (problem) {
            case "missing" -> rows.remove(0);
            case "extra" -> rows.addObject().put("lineId", "line C").putNull("context");
            case "duplicate" -> rows.add(rows.get(0).deepCopy());
            case "wrongLine" -> pending(n, 0).put("sourceId", "line B");
            case "wrongBinding" -> pending(n, 0).put("bindingVersion", 6);
            case "wrongRaw" -> pending(n, 0).put("pendingRawVersion", 9);
            case "wrongCore" -> pending(n, 0).put("baseCoreSlipVersion", 9);
        }
        rejected("adopt", n);
    }
    @Test void targetNullPairCursorEpochSourceCutAndSegmentOrderAreExplicit() throws Exception {
        ObjectNode n = fixture("adopt-existing"); ((ObjectNode) n.get("sourceCursor")).put("epoch", 3); rejected("adopt", n);
        n = fixture("adopt-existing"); source(n, 0).put("sourceVersion", 101); itemSource(n, 0).put("sourceVersion", 101); rejected("adopt", n);
        n = fixture("adopt-existing"); ((ObjectNode) segment(n, 0).get("coreTarget")).putNull("version"); rejected("adopt", n);
        n = fixture("adopt-new"); ((ObjectNode) n.path("pendingByLine").get(0)).remove("context"); rejected("adopt", n);
        n = fixture("adopt-existing"); ((ObjectNode) n.path("pendingByLine").get(0)).putNull("context"); rejected("adopt", n);
        n = fixture("adopt-existing"); segment(n, 1).put("segmentIndex", 0); rejected("adopt", n);
        n = fixture("adopt-existing"); ((ObjectNode) segment(n, 1).get("coreTarget")).put("slipId", "9007199254740993"); rejected("adopt", n);
    }
    @ParameterizedTest @ValueSource(strings={"1e2", "01", "+1", "NaN", "Infinity", "-0"})
    void staffDecimalNeverUsesNumberCoercion(String value) throws Exception {
        ObjectNode n = fixture("adopt-existing"); ((ObjectNode) segment(n, 0).path("staffDraft").path("items").get(0)).put("unitPrice", value); rejected("adopt", n);
    }
    @Test void fieldDerivedAndAuthorityFieldsCannotBeSmuggledIntoStaffDraft() throws Exception {
        for (String field : List.of("customerId", "counterSessionId", "operatorName", "createLedgerEntry", "skipNotification", "clientRequestKey")) {
            ObjectNode n = fixture("adopt-existing"); ((ObjectNode) segment(n, 0).get("staffDraft")).put(field, "forged"); rejected("adopt", n);
        }
        for (String field : List.of("itemId", "productId", "grossWeight", "netWeight", "amount", "unitCode")) {
            ObjectNode n = fixture("adopt-existing"); ((ObjectNode) segment(n, 0).path("staffDraft").path("items").get(0)).put(field, "forged"); rejected("adopt", n);
        }
    }
    @Test void reviewKeepsVersionVectorAndRefusesPriceOrUnknownAction() throws Exception {
        ObjectNode n = fixture("review-enter"); Review c = (Review) decode("review", n); assertEquals(3, c.pendingByLine().get(0).context().baseCoreSlipVersion()); assertEquals(9, c.pendingByLine().get(1).context().baseCoreSlipVersion());
        n.put("action", "PRINTED"); rejected("review", n); n.put("action", "enter"); n.put("price", "500"); rejected("review", n);
    }
    @Test void staffScopeDeviceAndFullActorIdentityAreDigestDomain() throws Exception {
        FieldCoreCommand c = decode("bind", fixture("bind-new")); byte[] original = CODEC.canonical(c, STAFF);
        assertFalse(Arrays.equals(original, CODEC.canonical(c, new SharedWorkPrincipal("STAFF", "9007199254740992", STAFF.deviceKey(), null, SHIFT, "TEST"))));
        assertFalse(Arrays.equals(original, CODEC.canonical(c, new SharedWorkPrincipal("STAFF", STAFF.id(), STAFF.deviceKey(), null, UUID.fromString("00000000-0000-4000-8000-000000000008"), "TEST"))));
        assertFalse(Arrays.equals(original, CODEC.canonical(c, new SharedWorkPrincipal("STAFF", STAFF.id(), STAFF.deviceKey(), null, SHIFT, "LIVE"))));
        assertThrows(FieldProtocolException.class, () -> CODEC.canonical(c, new SharedWorkPrincipal("FIELD_TERMINAL", SHIFT.toString(), STAFF.deviceKey(), SHIFT, SHIFT, "TEST")));
        assertThrows(FieldProtocolException.class, () -> CODEC.canonical(c, new SharedWorkPrincipal("STAFF", "1", "wrong", null, SHIFT, "TEST")));
        assertThrows(FieldProtocolException.class, () -> CODEC.canonical(c, new SharedWorkPrincipal("STAFF", "0", STAFF.deviceKey(), null, SHIFT, "TEST")));
    }
    @Test void directConstructionCannotBypassValidationAndListsAreImmutable() throws Exception {
        Bind c = (Bind) decode("bind", fixture("bind-new")); Bind bad = new Bind(c.common(), -1, c.pcTabKey(), c.counterSessionId(), null);
        assertThrows(FieldProtocolException.class, () -> CODEC.canonical(bad, STAFF));
        Adopt a = (Adopt) decode("adopt", fixture("adopt-existing")); assertThrows(UnsupportedOperationException.class, () -> a.pendingByLine().clear()); assertThrows(UnsupportedOperationException.class, () -> a.targetSegments().get(0).sources().clear()); assertThrows(UnsupportedOperationException.class, () -> a.targetSegments().get(0).staffDraft().items().clear());
    }
    @Test void reconnectAndOriginalRequestKeyDoNotRebaseBusinessDigest() throws Exception {
        ObjectNode n = fixture("bind-new"); byte[] original = CODEC.canonical(decode("bind", n), STAFF); n.put("clientSessionKey", "reconnect-2").put("requestId", "new-key");
        assertArrayEquals(original, CODEC.canonical(decode("bind", n), STAFF));
        ObjectNode reverse = JSON.createObjectNode(); List<String> names = new ArrayList<>(); n.fieldNames().forEachRemaining(names::add); Collections.reverse(names); names.forEach(k -> reverse.set(k, n.get(k)));
        assertArrayEquals(original, CODEC.canonical(decode("bind", reverse), STAFF));
        n.put("pcTabKey", "tab B"); assertFalse(Arrays.equals(original, CODEC.canonical(decode("bind", n), STAFF)));
    }
    @Test void queryAndSnapshotAreSeparateStrictRequestsOnly() throws Exception {
        ObjectNode n = fixture("bind-new"); n.remove(List.of("epoch", "expectedWorkSeq", "pcTabKey", "counterSessionId", "expectedBinding")); n.put("requestKind", "bind");
        assertEquals("bind", CODEC.decodeQuery(JSON.writeValueAsBytes(n)).requestKind()); n.put("requestKind", "producer"); assertThrows(FieldProtocolException.class, () -> CODEC.decodeQuery(JSON.writeValueAsBytes(n)));
        n.remove(List.of("requestId", "requestKind")); n.putNull("minCursor"); assertNull(CODEC.decodeSnapshot(JSON.writeValueAsBytes(n)).minCursor());
        n.put("requestId", "should-not-be-here"); assertThrows(FieldProtocolException.class, () -> CODEC.decodeSnapshot(JSON.writeValueAsBytes(n)));
    }
    @Test void bodyAndArrayBudgetsCannotGrowUnbounded() throws Exception {
        FieldProtocolException e = assertThrows(FieldProtocolException.class, () -> CODEC.decode("bind", new byte[FieldCoreCodec.BODY_CAP + 1])); assertEquals(413, e.status());
        ObjectNode n = fixture("adopt-new"); ArrayNode rows = (ArrayNode) n.get("pendingByLine"); for (int i=2; i<=FieldCoreCodec.MAX_LINES; i++) rows.addObject().put("lineId", "extra-"+i).putNull("context"); rejected("adopt", n);
    }
}
