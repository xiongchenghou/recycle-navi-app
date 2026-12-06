package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.sharedwork.FieldBusinessCommand.Pending;
import com.scrapmetalrecycling.dto.sharedwork.FieldCoreCommand;
import com.scrapmetalrecycling.dto.sharedwork.FieldCoreCommand.*;
import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldBusinessCodec.*;

/** Separate pure codec for the STAFF bridge; deliberately not a Spring component or HTTP route. */
public final class FieldCoreCodec {
    public static final String WIRE = "sw-wire/1", DIGEST = "sw-digest/2";
    public static final String DOMAIN = "field-core-contract/2026-10-03/pr1a";
    public static final int BODY_CAP = 262144, MAX_LINES = 128, MAX_SOURCES = 512, MAX_SEGMENTS = 128;
    private static final Set<String> KINDS = Set.of("bind", "adopt", "review");
    private static final List<String> COMMON = List.of("wireVersion", "deviceKey", "clientSessionKey", "requestId", "workId", "epoch");
    private final FieldBusinessCodec primitive = new FieldBusinessCodec();
    private final ObjectMapper json = new ObjectMapper();

    private static void schema(boolean ok) { require(ok, 400, "INVALID_SCHEMA"); }
    private static void reconcile(boolean ok) { require(ok, 400, "RECONCILIATION_REQUIRED"); }
    private static String id(JsonNode n) { return opaque(text(n)); }
    private static long safe(JsonNode n, boolean positive) {
        schema(n != null && n.isIntegralNumber() && n.canConvertToLong());
        long value = n.longValue(); schema(value >= (positive ? 1 : 0) && value <= MAX); return value;
    }
    private static String businessId(JsonNode n) {
        String value = text(n); schema(value.matches("[1-9][0-9]{0,18}"));
        try { schema(Long.parseLong(value) > 0); } catch (NumberFormatException e) { schema(false); }
        return value;
    }
    private static int coreVersion(JsonNode n) {
        long value = safe(n, false); schema(value <= Integer.MAX_VALUE); return (int) value;
    }
    private static String raw(JsonNode n, int cap) {
        String value = text(n); schema(value.getBytes(StandardCharsets.UTF_8).length <= cap); return value;
    }
    private static String nullableRaw(JsonNode n, int cap) { schema(n != null); return n.isNull() ? null : raw(n, cap); }
    private static String choice(JsonNode n, String... allowed) {
        String value = text(n); schema(Set.of(allowed).contains(value)); return value;
    }
    private static String decimal(JsonNode n) {
        String value = raw(n, 64);
        schema(value.matches("-?(0|[1-9][0-9]*)(\\.[0-9]+)?") && !value.equals("-0"));
        // Never round through double; retain scale and exact supplied lexeme in the digest.
        new BigDecimal(value); return value;
    }
    private static String date(JsonNode n, boolean nullable) {
        schema(n != null); if (nullable && n.isNull()) return null;
        String value = raw(n, 10); schema(value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"));
        try { LocalDate.parse(value); } catch (DateTimeParseException e) { schema(false); } return value;
    }
    private static String dateTime(JsonNode n) {
        String value = nullableRaw(n, 29); if (value == null) return null;
        schema(value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,9})?"));
        try { LocalDateTime.parse(value); } catch (DateTimeParseException e) { schema(false); } return value;
    }
    private static List<JsonNode> array(JsonNode n, int max, boolean emptyAllowed) {
        schema(n != null && n.isArray() && n.size() <= max && (emptyAllowed || !n.isEmpty()));
        List<JsonNode> values = new ArrayList<>(); n.forEach(values::add); return values;
    }
    private JsonNode root(byte[] body) {
        JsonNode n = primitive.parse(body, BODY_CAP);
        require(WIRE.equals(text(n.get("wireVersion"))), 400, "UNSUPPORTED_PROTOCOL"); return n;
    }
    private static Common common(JsonNode n) {
        return new Common(id(n.get("deviceKey")), id(n.get("clientSessionKey")), id(n.get("requestId")),
                uuid(n.get("workId")), safe(n.get("epoch"), true));
    }
    private static void rootKeys(JsonNode n, String... extra) {
        List<String> names = new ArrayList<>(COMMON); names.addAll(List.of(extra)); keys(n, names.toArray(String[]::new));
    }
    private static Cursor cursor(JsonNode n) {
        keys(n, "epoch", "seq"); return new Cursor(safe(n.get("epoch"), true), safe(n.get("seq"), false));
    }
    private static Binding binding(JsonNode n, boolean nullable) {
        schema(n != null); if (nullable && n.isNull()) return null;
        keys(n, "bindingId", "bindingVersion"); return new Binding(uuid(n.get("bindingId")), safe(n.get("bindingVersion"), true));
    }
    private static Source source(JsonNode n) {
        keys(n, "lineId", "readingId", "sourceVersion", "expectedLineVersion");
        return new Source(id(n.get("lineId")), id(n.get("readingId")), safe(n.get("sourceVersion"), true), safe(n.get("expectedLineVersion"), true));
    }
    private static CoreTarget target(JsonNode n) {
        keys(n, "slipId", "version"); boolean absent = n.get("slipId").isNull();
        schema(absent == n.get("version").isNull());
        return absent ? new CoreTarget(null, null) : new CoreTarget(businessId(n.get("slipId")), coreVersion(n.get("version")));
    }
    private static Pending pending(JsonNode n) {
        schema(n != null); if (n.isNull()) return null;
        keys(n, "sourceId", "activeAdoptionId", "pendingRevisionId", "pendingRawVersion", "baseCoreSlipVersion", "bindingId", "bindingVersion");
        return new Pending(id(n.get("sourceId")), uuid(n.get("activeAdoptionId")), uuid(n.get("pendingRevisionId")),
                safe(n.get("pendingRawVersion"), true), coreVersion(n.get("baseCoreSlipVersion")),
                uuid(n.get("bindingId")), safe(n.get("bindingVersion"), true));
    }
    private static List<PendingLine> pendingLines(JsonNode n, Binding binding) {
        List<PendingLine> lines = new ArrayList<>(); Set<String> ids = new HashSet<>();
        for (JsonNode row : array(n, MAX_LINES, false)) {
            keys(row, "lineId", "context"); String line = id(row.get("lineId")); schema(ids.add(line));
            Pending context = pending(row.get("context"));
            if (context != null) reconcile(line.equals(context.sourceId()) && binding.bindingId().equals(context.bindingId())
                    && binding.bindingVersion() == context.bindingVersion());
            lines.add(new PendingLine(line, context));
        }
        return List.copyOf(lines);
    }
    private static StaffDraft draft(JsonNode n) {
        keys(n, "transactionDate", "transactionDateTime", "slipType", "taxRate", "paymentMethod", "payLaterDueDate", "remarks",
                "applyTransitionalDeduction", "notProvidedReason", "notProvidedNote", "items");
        List<Item> items = new ArrayList<>();
        for (JsonNode row : array(n.get("items"), MAX_SOURCES, false)) {
            keys(row, "source", "unitPrice", "priceTaxMode", "taxMaterialClassification", "taxMaterialOverrideReason");
            items.add(new Item(source(row.get("source")), decimal(row.get("unitPrice")), choice(row.get("priceTaxMode"), "EXCL", "INCL"),
                    nullableRaw(row.get("taxMaterialClassification"), 128), nullableRaw(row.get("taxMaterialOverrideReason"), 800)));
        }
        JsonNode deduction = n.get("applyTransitionalDeduction"); schema(deduction.isNull() || deduction.isBoolean());
        JsonNode tax = n.get("taxRate");
        return new StaffDraft(date(n.get("transactionDate"), false), dateTime(n.get("transactionDateTime")),
                choice(n.get("slipType"), "PURCHASE", "SALE"), tax.isNull() ? null : decimal(tax),
                choice(n.get("paymentMethod"), "CASH", "MONTHLY", "TRANSFER", "PAY_LATER"), date(n.get("payLaterDueDate"), true),
                nullableRaw(n.get("remarks"), 4096), deduction.isNull() ? null : deduction.booleanValue(),
                nullableRaw(n.get("notProvidedReason"), 128), nullableRaw(n.get("notProvidedNote"), 4096), items);
    }
    public FieldCoreCommand decode(String kind, byte[] body) {
        schema(KINDS.contains(kind)); JsonNode n = root(body); Common c;
        switch (kind) {
            case "bind" -> {
                rootKeys(n, "expectedWorkSeq", "pcTabKey", "counterSessionId", "expectedBinding"); c = common(n);
                return new Bind(c, safe(n.get("expectedWorkSeq"), true), id(n.get("pcTabKey")), uuid(n.get("counterSessionId")), binding(n.get("expectedBinding"), true));
            }
            case "adopt" -> {
                rootKeys(n, "sourceCursor", "expectedBinding", "pendingByLine", "targetSegments"); c = common(n);
                Cursor cursor = cursor(n.get("sourceCursor")); reconcile(cursor.epoch() == c.epoch());
                Binding binding = binding(n.get("expectedBinding"), false); List<Segment> segments = new ArrayList<>();
                for (JsonNode row : array(n.get("targetSegments"), MAX_SEGMENTS, false)) {
                    keys(row, "segmentIndex", "coreTarget", "sources", "staffDraft"); List<Source> sources = new ArrayList<>();
                    for (JsonNode s : array(row.get("sources"), MAX_SOURCES, false)) sources.add(source(s));
                    segments.add(new Segment(safe(row.get("segmentIndex"), false), target(row.get("coreTarget")), sources, draft(row.get("staffDraft"))));
                }
                Adopt result = new Adopt(c, cursor, binding, pendingLines(n.get("pendingByLine"), binding), segments);
                validateAdoption(result); return result;
            }
            case "review" -> {
                rootKeys(n, "expectedWorkSeq", "bindingId", "bindingVersion", "counterSessionId", "sourceCursor", "detailsRev", "action", "pendingByLine"); c = common(n);
                Binding binding = new Binding(uuid(n.get("bindingId")), safe(n.get("bindingVersion"), true));
                Cursor cursor = cursor(n.get("sourceCursor")); reconcile(cursor.epoch() == c.epoch());
                return new Review(c, safe(n.get("expectedWorkSeq"), true), binding.bindingId(), binding.bindingVersion(), uuid(n.get("counterSessionId")),
                        cursor, id(n.get("detailsRev")), choice(n.get("action"), "enter", "exit"), pendingLines(n.get("pendingByLine"), binding));
            }
            default -> throw new FieldProtocolException(400, "INVALID_SCHEMA");
        }
    }
    private static void validateAdoption(Adopt c) {
        Map<String, PendingLine> pending = new HashMap<>(); c.pendingByLine().forEach(p -> pending.put(p.lineId(), p));
        Set<String> readings = new HashSet<>(), lines = new HashSet<>(), slips = new HashSet<>(); int count = 0;
        Map<String, Long> versions = new HashMap<>(); Map<String, Long> segmentOfLine = new HashMap<>();
        for (int index = 0; index < c.targetSegments().size(); index++) {
            Segment segment = c.targetSegments().get(index); schema(segment.segmentIndex() == index);
            if (segment.coreTarget().slipId() != null) reconcile(slips.add(segment.coreTarget().slipId()));
            Set<Source> sourceSet = new HashSet<>();
            for (Source source : segment.sources()) {
                reconcile(readings.add(source.readingId())); schema(sourceSet.add(source)); count++;
                reconcile(source.sourceVersion() <= c.sourceCursor().seq()); lines.add(source.lineId());
                Long previousSegment = segmentOfLine.putIfAbsent(source.lineId(), segment.segmentIndex());
                reconcile(previousSegment == null || previousSegment == segment.segmentIndex());
                Long version = versions.putIfAbsent(source.lineId(), source.expectedLineVersion());
                reconcile(version == null || version == source.expectedLineVersion());
                PendingLine row = pending.get(source.lineId()); reconcile(row != null); Pending context = row.context();
                if (context == null) reconcile(segment.coreTarget().slipId() == null);
                else reconcile(segment.coreTarget().slipId() != null && context.pendingRawVersion() == source.expectedLineVersion()
                        && context.baseCoreSlipVersion() == segment.coreTarget().version());
            }
            Set<Source> items = new HashSet<>();
            for (Item item : segment.staffDraft().items()) reconcile(items.add(item.source()));
            reconcile(items.equals(sourceSet) && segment.staffDraft().items().size() == segment.sources().size());
        }
        schema(count <= MAX_SOURCES); reconcile(lines.equals(pending.keySet()));
    }
    public Query decodeQuery(byte[] body) {
        JsonNode n = root(body); keys(n, "wireVersion", "deviceKey", "clientSessionKey", "requestId", "workId", "requestKind");
        return new Query(id(n.get("deviceKey")), id(n.get("clientSessionKey")), id(n.get("requestId")), uuid(n.get("workId")), choice(n.get("requestKind"), "bind", "adopt", "review"));
    }
    public Snapshot decodeSnapshot(byte[] body) {
        JsonNode n = root(body); keys(n, "wireVersion", "deviceKey", "clientSessionKey", "workId", "minCursor");
        JsonNode min = n.get("minCursor"); return new Snapshot(id(n.get("deviceKey")), id(n.get("clientSessionKey")), uuid(n.get("workId")), min.isNull() ? null : cursor(min));
    }
    private ObjectNode wire(FieldCoreCommand command) {
        ObjectNode result = json.valueToTree(command); result.remove("common"); result.put("wireVersion", WIRE);
        Common c = command.common(); result.put("deviceKey", c.deviceKey()); result.put("clientSessionKey", c.clientSessionKey());
        result.put("requestId", c.requestId()); result.put("workId", c.workId().toString()); result.put("epoch", c.epoch()); return result;
    }
    public byte[] canonical(FieldCoreCommand command, SharedWorkPrincipal principal) {
        require("STAFF".equals(principal.kind()) && command.common().deviceKey().equals(principal.deviceKey()), 403, "NOT_AUTHORIZED");
        String actor = businessId(json.getNodeFactory().textNode(principal.id()));
        // Revalidate direct Java construction as well as decoded wire requests before framing.
        FieldCoreCommand validated = decode(command.kind(), primitive.encode(wire(command), BODY_CAP));
        ObjectNode business = wire(validated);
        business.remove(List.of("wireVersion", "clientSessionKey", "requestId", "deviceKey"));
        return frame(Arrays.asList(DOMAIN, command.kind(), WIRE, DIGEST, principal.kind(), actor, principal.deviceKey(),
                principal.shiftId().toString(), principal.mode(), canonicalNode(business)));
    }
    private static Object canonicalNode(JsonNode n) {
        if (n.isNull()) return null; if (n.isTextual()) return text(n);
        if (n.isBoolean()) return n.booleanValue(); if (n.isIntegralNumber()) return safe(n, false);
        if (n.isArray()) { List<Object> list = new ArrayList<>(); n.forEach(x -> list.add(canonicalNode(x))); return Arrays.asList("array", list); }
        schema(n.isObject()); List<String> names = new ArrayList<>(); n.fieldNames().forEachRemaining(names::add); Collections.sort(names);
        List<Object> entries = new ArrayList<>(); for (String name : names) entries.add(Arrays.asList(name, canonicalNode(n.get(name))));
        return Arrays.asList("object", entries);
    }
}
