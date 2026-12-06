package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.lang.reflect.Method;
import java.sql.Connection;
import java.sql.DriverManager;
import java.util.LinkedHashMap;
import java.util.Map;

/** Explicit read-only diagnostic. No IDs, values, images or original JSON leave this process. */
public final class HistoricalAddressAuditTool {
    private static final ObjectMapper JSON = new ObjectMapper();
    // Compile this diagnostic with Java17 without recompiling/replacing production business classes.
    // Execute with the deployed Java version and call that pinned JAR's exact existing address boundary.
    private static Method boundary() throws Exception {
        return Class.forName("com.scrapmetalrecycling.util.JapaneseIdTextParser")
                .getMethod("isAddressFieldBoundary", String.class);
    }
    private static boolean present(String value) { return value != null && !value.isBlank(); }
    private static boolean label(Method method, String value) throws Exception {
        return present(value) && (Boolean) method.invoke(null, value);
    }
    private static String jsonAddress(String raw) {
        try {
            JsonNode value = JSON.readTree(raw).path("address");
            return value.isTextual() ? value.textValue() : null;
        } catch (Exception ignored) { return null; }
    }
    private static Map<String,Long> counters(String... names) {
        var counts = new LinkedHashMap<String,Long>();
        for (String name : names) counts.put(name, 0L);
        return counts;
    }
    private static void increment(Map<String,Long> counts, String name) {
        counts.put(name, counts.get(name) + 1);
    }
    private static Map<String,Long> documents(Connection connection, Method method, String table) throws Exception {
        var counts = counters("totalRows", "suspectRows", "indexLabelRows", "ocrLabelRows",
                "reviewedSuspectRows", "sameRowCleanSourceCandidates", "imageOnlyRows", "noSourceRows");
        // Never select image_bytes, row IDs, names or ownership. Only a Boolean image-presence fact.
        String sql = "SELECT id_address,ocr_json,ocr_reviewed_at IS NOT NULL," +
                "COALESCE(octet_length(image_bytes)>0,false) FROM " + table;
        try (var statement = connection.prepareStatement(sql); var rows = statement.executeQuery()) {
            while (rows.next()) {
                increment(counts, "totalRows");
                String indexed = rows.getString(1), parsed = jsonAddress(rows.getString(2));
                boolean indexLabel = label(method, indexed), ocrLabel = label(method, parsed);
                if (indexLabel) increment(counts, "indexLabelRows");
                if (ocrLabel) increment(counts, "ocrLabelRows");
                if (!indexLabel && !ocrLabel) continue;
                increment(counts, "suspectRows");
                if (rows.getBoolean(3)) increment(counts, "reviewedSuspectRows");
                // A non-label same-row value is only a candidate for review, not proof of correctness.
                boolean candidate = (present(indexed) && !indexLabel) || (present(parsed) && !ocrLabel);
                increment(counts, candidate ? "sameRowCleanSourceCandidates"
                        : rows.getBoolean(4) ? "imageOnlyRows" : "noSourceRows");
            }
        }
        return counts;
    }
    private static Map<String,Long> customers(Connection connection, Method method) throws Exception {
        var counts = counters("totalRows", "labelRows", "withOwnedImageRows", "withoutOwnedImageRows");
        // Owning an image is NOT a reliable address source: corporate drivers can have different addresses.
        String sql = "SELECT c.address,EXISTS(SELECT 1 FROM customer_id_documents d " +
                "WHERE d.customer_id=c.id AND octet_length(d.image_bytes)>0) FROM customers c";
        try (var statement = connection.prepareStatement(sql); var rows = statement.executeQuery()) {
            while (rows.next()) {
                increment(counts, "totalRows");
                if (!label(method, rows.getString(1))) continue;
                increment(counts, "labelRows");
                increment(counts, rows.getBoolean(2) ? "withOwnedImageRows" : "withoutOwnedImageRows");
            }
        }
        return counts;
    }
    public static void main(String[] args) {
        try {
            if (args.length != 1 || !"address-count".equals(args[0])) throw new IllegalArgumentException();
            String url = System.getenv("OCR439_JDBC_URL"), user = System.getenv("OCR439_DB_USER"),
                    password = System.getenv("OCR439_DB_PASSWORD");
            if (url == null || !url.startsWith("jdbc:postgresql:") || user == null || password == null)
                throw new IllegalArgumentException();
            Method method = boundary();
            try (Connection connection = DriverManager.getConnection(url,user,password)) {
                connection.setReadOnly(true); connection.setAutoCommit(false);
                try (var statement = connection.createStatement()) {
                    statement.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
                    statement.execute("SET LOCAL search_path TO pg_catalog,public");
                    statement.execute("SET LOCAL statement_timeout='20s'");
                    statement.execute("SET LOCAL lock_timeout='2s'");
                }
                var result = new LinkedHashMap<String,Object>();
                for (String table : new String[]{"customer_id_documents","customer_id_document_intake"})
                    result.put(table,documents(connection,method,table));
                result.put("customers",customers(connection,method));
                result.put("customer_contacts",Map.of("addressColumnPresent",false));
                connection.commit();
                System.out.println(JSON.writeValueAsString(result));
            }
        } catch (Exception ignored) {
            System.err.println("Address audit failed; no sensitive details logged; no historical write performed.");
            System.exit(1);
        }
    }
}
