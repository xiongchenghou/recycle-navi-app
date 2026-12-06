package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.sql.*;
import java.time.LocalDate;
import java.lang.reflect.Method;
import java.util.*;

/** Explicit #439 maintenance CLI. Never loaded by Spring or included in the application jar. */
public final class HistoricalOcrIndex439Tool {
    static final ObjectMapper JSON = new ObjectMapper();
    static final List<String> TABLES = List.of("customer_id_documents", "customer_id_document_intake");
    static final String FILTER = "side='FRONT' AND ocr_status='DONE' AND ocr_reviewed_at IS NULL "
            + "AND (id_name IS NULL OR id_address IS NULL OR id_birth_date IS NULL)";
    public record Values(String name, String address, String birth) {}
    public record Entry(String table, long id, Values before, Values after, String ownership,
                        String beforeHash, String afterHash) {}
    public record Backup(int version, String database, List<Entry> entries) {}
    public record Count(int rows, int names, int addresses, int births) {}
    public record ApplyResult(Map<String,Count> before, Map<String,Count> after) {}

    public static void main(String[] args) {
        try {
            if (args.length < 1) throw new IllegalArgumentException();
            validateRuntime();
            String url = System.getenv("OCR439_JDBC_URL");
            String user = System.getenv("OCR439_DB_USER");
            String password = System.getenv("OCR439_DB_PASSWORD");
            if (url == null || !url.startsWith("jdbc:postgresql:") || user == null || password == null) throw new IllegalArgumentException();
            try (Connection c = DriverManager.getConnection(url, user, password)) {
                switch (args[0]) {
                    case "count" -> {
                        if (args.length != 1) throw new IllegalArgumentException();
                        System.out.println(JSON.writeValueAsString(count(c)));
                    }
                    case "apply" -> {
                        if (args.length != 4 || !"APPROVED-439-AFTER-440-DEPLOY".equals(args[2])) throw new IllegalArgumentException();
                        Path path = Path.of(args[1]);
                        Map<String,Count> expected=JSON.readValue(args[3], new com.fasterxml.jackson.core.type.TypeReference<Map<String,Count>>(){});
                        ApplyResult changed = apply(c,path,expected,()->{});
                        System.out.println(JSON.writeValueAsString(Map.of("filled",changed,"backupSha256",hash(Files.readAllBytes(path)))));
                    }
                    case "rollback" -> {
                        if (args.length != 4 || !"APPROVED-439-ROLLBACK".equals(args[3])) throw new IllegalArgumentException();
                        rollback(c,Path.of(args[1]),args[2]);
                        System.out.println("{\"rollback\":\"committed\"}");
                    }
                    default -> throw new IllegalArgumentException();
                }
            }
        } catch (Exception e) {
            // JDBC/parser errors can include original PII or connection details. Never print them.
            System.err.println("OCR439 failed; no sensitive detail logged. Verify operation state and protected backup before retrying.");
            System.exit(1);
        }
    }

    // Exact private IdDocumentOcrService.blankToNull semantics; tested against that method.
    static String blankToNull(String value) { return value == null || value.isBlank() ? null : value.trim(); }
    static String text(JsonNode node,String key) { return node.path(key).isTextual() ? node.path(key).textValue() : null; }
    // Keep the deployed parser/clip/date semantics without rebuilding its Java21 classes.
    // This explicit maintenance CLI itself can be compiled with Java17 (--release 17).
    static Method runtimeMethod(String className,String name,Class<?>... types) {
        try {
            Method method=Class.forName(className).getDeclaredMethod(name,types);
            method.setAccessible(true);return method;
        } catch(ReflectiveOperationException e) {throw new IllegalStateException();}
    }
    static Object runtime(Method method,Object... args) {
        try {return method.invoke(null,args);}
        catch(ReflectiveOperationException e) {throw new IllegalStateException();}
    }
    static void validateRuntime() throws Exception {
        Class<?> fields=Class.forName("com.scrapmetalrecycling.service.CustomerIdDocumentService");
        var nameMax=fields.getDeclaredField("ID_NAME_MAX");nameMax.setAccessible(true);
        var addressMax=fields.getDeclaredField("ID_ADDRESS_MAX");addressMax.setAccessible(true);
        if(nameMax.getInt(null)!=100 || addressMax.getInt(null)!=200)
            throw new IllegalStateException();
        runtimeMethod("com.scrapmetalrecycling.service.IdDocumentOcrService","clip",String.class,int.class);
        runtimeMethod("com.scrapmetalrecycling.service.IdDocumentOcrService","parseDate",String.class);
        runtimeMethod("com.scrapmetalrecycling.util.JapaneseIdTextParser","isAddressFieldBoundary",String.class);
    }
    static String clip(String value,int max) {
        return (String)runtime(runtimeMethod("com.scrapmetalrecycling.service.IdDocumentOcrService","clip",String.class,int.class),value,max);
    }
    static boolean addressLabel(String value) {
        return value!=null && !value.isBlank() && (Boolean)runtime(runtimeMethod(
                "com.scrapmetalrecycling.util.JapaneseIdTextParser","isAddressFieldBoundary",String.class),value);
    }
    static Values parsed(String raw) {
        try {
            JsonNode n = JSON.readTree(raw);
            if(n==null)return new Values(null,null,null);
            LocalDate birth = (LocalDate)runtime(runtimeMethod("com.scrapmetalrecycling.service.IdDocumentOcrService",
                    "parseDate",String.class),text(n,"birthDate"));
            String address=blankToNull(text(n,"address"));
            return new Values(clip(blankToNull(text(n,"name")),100),
                    addressLabel(address)?null:clip(address,200),
                    birth == null ? null : birth.toString());
        } catch (com.fasterxml.jackson.core.JsonProcessingException | IllegalArgumentException e) { return new Values(null,null,null); }
    }
    static Map<String,Count> count(Connection c) throws Exception {
        c.setReadOnly(true); c.setAutoCommit(false);
        try(var s=c.createStatement()){s.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");s.execute("SET LOCAL search_path TO pg_catalog,public");s.execute("SET LOCAL statement_timeout='10s'");s.execute("SET LOCAL lock_timeout='2s'");}
        try { var result = counts(scan(c,false)); c.commit(); return result; }
        catch(Exception e) { c.rollback(); throw e; }
        finally { c.setAutoCommit(true); c.setReadOnly(false); }
    }
    static Map<String,Count> counts(List<Entry> entries) {
        var result = new LinkedHashMap<String,Count>();
        for (String table: TABLES) {
            int rows=0,names=0,addresses=0,births=0;
            for (Entry e:entries) if(e.table.equals(table)) {
                rows++; if(e.before.name==null && e.after.name!=null) names++;
                if(e.before.address==null && e.after.address!=null) addresses++;
                if(e.before.birth==null && e.after.birth!=null) births++;
            }
            result.put(table,new Count(rows,names,addresses,births));
        }
        return result;
    }
    static List<Entry> scan(Connection c,boolean lock) throws Exception {
        var result = new ArrayList<Entry>();
        for(String table:TABLES) {
            try(var s=c.prepareStatement("SELECT id,id_name,id_address,id_birth_date,ocr_json FROM "+table+" WHERE "+FILTER+" ORDER BY id"+(lock?" FOR UPDATE":""));var r=s.executeQuery()) {
                while(r.next()) {
                    Values old = new Values(r.getString(2),r.getString(3),r.getObject(4,LocalDate.class)==null?null:r.getObject(4,LocalDate.class).toString());
                    Values p = parsed(r.getString(5));
                    Values next = new Values(old.name==null?p.name:old.name,old.address==null?p.address:old.address,old.birth==null?p.birth:old.birth);
                    if(old.equals(next)) continue;
                    long id=r.getLong(1);
                    // Count mode never fetches images/ownership and never exports original values.
                    if(!lock) { result.add(new Entry(table,id,old,next,null,null,null)); continue; }
                    result.add(new Entry(table,id,old,next,ownership(c,table,id),fingerprint(c,table,id,null),fingerprint(c,table,id,next)));
                }
            }
        }
        return result;
    }
    static String database(Connection c) throws SQLException {
        try(var s=c.createStatement();var r=s.executeQuery("SELECT current_database() || ':' || oid::text || ':' || COALESCE(inet_server_addr()::text,'local') || ':' || COALESCE(inet_server_port()::text,'local') FROM pg_database WHERE datname=current_database()")) {r.next();return r.getString(1);}
    }
    static String ownership(Connection c,String table,long id) throws SQLException {
        String fields=table.equals(TABLES.get(0))?"jsonb_build_object('customer_id',customer_id,'contact_id',contact_id)":"jsonb_build_object('attached_customer_id',attached_customer_id)";
        try(var s=c.prepareStatement("SELECT "+fields+"::text FROM "+table+" WHERE id=?")) {s.setLong(1,id);try(var r=s.executeQuery()){r.next();return r.getString(1);}}
    }
    static void values(PreparedStatement s,Values v) throws SQLException {
        s.setString(1,v.name);s.setString(2,v.address);s.setObject(3,v.birth==null?null:LocalDate.parse(v.birth));
    }
    static String fingerprint(Connection c,String table,long id,Values replacement) throws Exception {
        String expr="to_jsonb(t)";
        if(replacement!=null) expr+=" || jsonb_build_object('id_name',CAST(? AS text),'id_address',CAST(? AS text),'id_birth_date',CAST(? AS date))";
        try(var s=c.prepareStatement("SELECT ("+expr+")::text FROM "+table+" t WHERE id=?")) {
            if(replacement!=null) values(s,replacement);s.setLong(replacement==null?1:4,id);
            try(var r=s.executeQuery()) {if(!r.next())throw new IllegalStateException();return hash(r.getString(1).getBytes(java.nio.charset.StandardCharsets.UTF_8));}
        }
    }
    static void transaction(Connection c) throws SQLException {
        c.setReadOnly(false);c.setAutoCommit(false);
        try(var s=c.createStatement()){s.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");s.execute("SET LOCAL search_path TO pg_catalog,public");s.execute("SET LOCAL lock_timeout='5s'");s.execute("SET LOCAL statement_timeout='120s'");}
    }
    static ApplyResult apply(Connection c,Path path,Map<String,Count> expected,Runnable afterFirstWrite) throws Exception {
        transaction(c);
        try {
            var entries=scan(c,true);
            if(!counts(entries).equals(expected))throw new IllegalStateException();
            // Keep immutable, durable PREPARED backup even after failure/unknown commit outcome.
            writeBackup(path,new Backup(1,database(c),entries));
            for(int i=0;i<entries.size();i++) {
                Entry e=entries.get(i);
                try(var s=c.prepareStatement("UPDATE "+e.table+" SET id_name=COALESCE(id_name,?),id_address=COALESCE(id_address,?),id_birth_date=COALESCE(id_birth_date,CAST(? AS date)) WHERE id=? AND "+FILTER)) {
                    values(s,e.after);s.setLong(4,e.id);if(s.executeUpdate()!=1)throw new IllegalStateException();
                }
                if(!fingerprint(c,e.table,e.id,null).equals(e.afterHash))throw new IllegalStateException();
                if(i==0)afterFirstWrite.run();
            }
            // Counts must reach zero for the exact locked candidate set, not newly arriving scans.
            for(Entry e:entries) if(!fingerprint(c,e.table,e.id,null).equals(e.afterHash))throw new IllegalStateException();
            var after=counts(scan(c,false));
            if(after.values().stream().anyMatch(n -> n.rows()!=0))throw new IllegalStateException();
            c.commit();return new ApplyResult(counts(entries),after);
        } catch(Exception e) {c.rollback();throw e;} finally {c.setAutoCommit(true);}
    }
    static void writeBackup(Path path,Backup backup) throws Exception {
        Path parent=path.toAbsolutePath().getParent();
        if(!Files.isDirectory(parent,LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(parent)
            || !Files.getOwner(parent).getName().equals(System.getProperty("user.name"))
            || !Files.getPosixFilePermissions(parent).equals(PosixFilePermissions.fromString("rwx------")))throw new IllegalArgumentException();
        byte[] bytes=JSON.writeValueAsBytes(backup);
        try(var channel=FileChannel.open(path,Set.of(StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE),PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")))) {
            ByteBuffer data=ByteBuffer.wrap(bytes);while(data.hasRemaining())channel.write(data);channel.force(true);
        }
        try(var dir=FileChannel.open(parent,StandardOpenOption.READ)){dir.force(true);}
    }
    static void rollback(Connection c,Path path,String expectedSha) throws Exception {
        if(!Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS) || !Files.getOwner(path).getName().equals(System.getProperty("user.name"))
            || !Files.getPosixFilePermissions(path).equals(PosixFilePermissions.fromString("rw-------")))throw new IllegalArgumentException();
        byte[] bytes=Files.readAllBytes(path);if(!hash(bytes).equals(expectedSha))throw new IllegalArgumentException();
        Backup b=JSON.readValue(bytes,Backup.class);
        if(b.version!=1 || !database(c).equals(b.database))throw new IllegalArgumentException();
        transaction(c);
        try {
            boolean allBefore=true,allAfter=true;Set<String> seen=new HashSet<>();
            for(Entry e:b.entries) {
                if(!TABLES.contains(e.table)||!seen.add(e.table+":"+e.id))throw new IllegalArgumentException();
                try(var s=c.prepareStatement("SELECT id FROM "+e.table+" WHERE id=? FOR UPDATE")){s.setLong(1,e.id);try(var r=s.executeQuery()){if(!r.next())throw new IllegalStateException();}}
                String current=fingerprint(c,e.table,e.id,null);
                allBefore &= current.equals(e.beforeHash);allAfter &= current.equals(e.afterHash);
            }
            // Failed apply is already wholly before; mixed or later changes refuse the entire rollback.
            if(!allBefore && !allAfter)throw new IllegalStateException();
            if(allAfter && !allBefore) for(Entry e:b.entries) {
                try(var s=c.prepareStatement("UPDATE "+e.table+" SET id_name=?,id_address=?,id_birth_date=CAST(? AS date) WHERE id=?")) {
                    values(s,e.before);s.setLong(4,e.id);if(s.executeUpdate()!=1)throw new IllegalStateException();
                }
                if(!fingerprint(c,e.table,e.id,null).equals(e.beforeHash))throw new IllegalStateException();
            }
            c.commit();
        } catch(Exception e){c.rollback();throw e;}finally{c.setAutoCommit(true);}
    }
    static String hash(byte[] bytes) throws Exception {return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}
}
