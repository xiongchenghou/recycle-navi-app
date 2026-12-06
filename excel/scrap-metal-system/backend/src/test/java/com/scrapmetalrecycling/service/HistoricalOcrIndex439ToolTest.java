package com.scrapmetalrecycling.service;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.sql.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

/** Synthetic isolated PG15; no existing/local/customer database is used. */
@Testcontainers(disabledWithoutDocker = true)
class HistoricalOcrIndex439ToolTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.empty("postgres:15-alpine");
    @TempDir Path dir;
    Connection c;
    @BeforeEach void setup() throws Exception {
        Files.setPosixFilePermissions(dir,PosixFilePermissions.fromString("rwx------"));
        c=DriverManager.getConnection(PG.getJdbcUrl(),PG.getUsername(),PG.getPassword());
        for(String t:HistoricalOcrIndex439Tool.TABLES) try(var s=c.createStatement()) {
            s.execute("DROP TABLE IF EXISTS "+t);
            // Same relevant PG column types; extra columns verify whole-row rollback protection.
            s.execute("CREATE TABLE "+t+" (id bigserial primary key,side varchar(8) default 'FRONT',ocr_status varchar(16) default 'DONE',ocr_reviewed_at timestamp,ocr_json text,id_name varchar(100),id_address varchar(200),id_birth_date date,customer_id bigint,contact_id bigint,attached_customer_id bigint,sha256 char(64) default 'synthetic',image_bytes bytea default '\\x1234',ocr_extracted_at timestamp default now())");
        }
    }
    @AfterEach void close() throws Exception {c.close();}
    void insert(String table,String name,String address,String birth) throws Exception {
        var fields=new LinkedHashMap<String,Object>();fields.put("name",name);fields.put("address",address);fields.put("birthDate",birth);
        try(var s=c.prepareStatement("INSERT INTO "+table+" (ocr_json,customer_id,contact_id,attached_customer_id) VALUES (?,41,17,41)")) {
            s.setString(1,HistoricalOcrIndex439Tool.JSON.writeValueAsString(fields));s.executeUpdate();
        }
    }
    String value(String table,String column) throws Exception {try(var s=c.createStatement();var r=s.executeQuery("SELECT "+column+" FROM "+table+" WHERE id=1")){r.next();return r.getString(1);}}
    void sql(String sql) throws Exception {try(var s=c.createStatement()){s.execute(sql);}}
    String sha(Path p)throws Exception{return HistoricalOcrIndex439Tool.hash(Files.readAllBytes(p));}
    @Test void exactProductionParserSemanticsAndUtf16Clipping() throws Exception {
        var blank=IdDocumentOcrService.class.getDeclaredMethod("blankToNull",String.class);blank.setAccessible(true);
        for(String v:Arrays.asList(null,""," ","\u2003","\u2003X\u2003","\u00a0","  X  ","a".repeat(99)+"😀")) {
            assertThat(HistoricalOcrIndex439Tool.blankToNull(v)).isEqualTo(blank.invoke(null,v));
            var p=HistoricalOcrIndex439Tool.parsed(HistoricalOcrIndex439Tool.JSON.writeValueAsString(Collections.singletonMap("name",v)));
            assertThat(p.name()).isEqualTo(IdDocumentOcrService.clip((String)blank.invoke(null,v),100));
        }
        for(String date:Arrays.asList(null,"2024-02-29","2023-02-29","2024-2-29","2024-02-30"," 2000-01-01 ","\u20032000-01-01\u2003","0000-01-01","-0001-01-01","+10000-01-01")) {
            var expected=IdDocumentOcrService.parseDate(date);
            var p=HistoricalOcrIndex439Tool.parsed(HistoricalOcrIndex439Tool.JSON.writeValueAsString(Collections.singletonMap("birthDate",date)));
            assertThat(p.birth()).isEqualTo(expected==null?null:expected.toString());
        }
    }
    @Test void twoTablesCountFillAndRollbackOnlyNullsWithExactLongUnicodeValues() throws Exception {
        String name="a".repeat(99)+"😀";String address="😀".repeat(101);
        for(String t:HistoricalOcrIndex439Tool.TABLES)insert(t,name,address,"2024-02-29");
        var before=HistoricalOcrIndex439Tool.count(c);
        before.values().forEach(v -> assertThat(v).isEqualTo(new HistoricalOcrIndex439Tool.Count(1,1,1,1)));
        assertThat(value(HistoricalOcrIndex439Tool.TABLES.getFirst(),"id_name")).isNull();
        Path backup=dir.resolve("backup.json");var result=HistoricalOcrIndex439Tool.apply(c,backup,HistoricalOcrIndex439Tool.count(c),()->{});
        assertThat(result.before()).isEqualTo(before);result.after().values().forEach(v->assertThat(v.rows()).isZero());
        for(String t:HistoricalOcrIndex439Tool.TABLES) {
            // JDBC UTF8 encoding of a clipped orphan surrogate matches production PreparedStatement.
            try(var s=c.prepareStatement("SELECT CAST(? AS text)")){s.setString(1,IdDocumentOcrService.clip(name,100));try(var r=s.executeQuery()){r.next();assertThat(value(t,"id_name")).isEqualTo(r.getString(1));}}
            assertThat(value(t,"id_address")).isEqualTo("😀".repeat(100));assertThat(value(t,"id_birth_date")).isEqualTo("2024-02-29");
            assertThat(value(t,"contact_id")).isEqualTo("17");assertThat(value(t,"attached_customer_id")).isEqualTo("41");
        }
        assertThat(Files.getPosixFilePermissions(backup)).isEqualTo(PosixFilePermissions.fromString("rw-------"));
        assertThat(Files.readString(backup)).doesNotContain("ocr_json","image_bytes");
        HistoricalOcrIndex439Tool.apply(c,dir.resolve("repeat.json"),HistoricalOcrIndex439Tool.count(c),()->{}).before().values().forEach(v->assertThat(v.rows()).isZero());
        HistoricalOcrIndex439Tool.rollback(c,backup,sha(backup));
        for(String t:HistoricalOcrIndex439Tool.TABLES)assertThat(value(t,"id_name")).isNull();
        HistoricalOcrIndex439Tool.rollback(c,backup,sha(backup)); // already rolled back is a safe no-op
    }
    @Test void reviewedNonNullBackPendingMalformedAndBlankArePreserved() throws Exception {
        for(String t:HistoricalOcrIndex439Tool.TABLES) {
            insert(t,"新読取","新住所","2024-02-29");sql("UPDATE "+t+" SET id_name='既存',id_birth_date='1980-01-01' WHERE id=1");
            insert(t,"reviewed","address","2000-01-01");sql("UPDATE "+t+" SET ocr_reviewed_at=now() WHERE id=2");
            insert(t,"back","address","2000-01-01");sql("UPDATE "+t+" SET side='BACK' WHERE id=3");
            insert(t,"pending","address","2000-01-01");sql("UPDATE "+t+" SET ocr_status='PENDING' WHERE id=4");
            insert(t,"\u2003","  ","2023-02-29");
            insert(t,null,null,null);sql("UPDATE "+t+" SET ocr_json='broken' WHERE id=6");
            insert(t,null,null,null);sql("UPDATE "+t+" SET ocr_json='{\"name\":12,\"address\":[],\"birthDate\":true}' WHERE id=7");
        }
        HistoricalOcrIndex439Tool.count(c).values().forEach(v->assertThat(v).isEqualTo(new HistoricalOcrIndex439Tool.Count(1,0,1,0)));
        HistoricalOcrIndex439Tool.apply(c,dir.resolve("b.json"),HistoricalOcrIndex439Tool.count(c),()->{});
        for(String t:HistoricalOcrIndex439Tool.TABLES) {
            assertThat(value(t,"id_name")).isEqualTo("既存");assertThat(value(t,"id_birth_date")).isEqualTo("1980-01-01");
            try(var s=c.createStatement();var r=s.executeQuery("SELECT count(*) FROM "+t+" WHERE id>1 AND id_name IS NOT NULL")){r.next();assertThat(r.getInt(1)).isZero();}
        }
    }
    @Test void failureRollsBackBothTablesAndKeepsImmutableBackup() throws Exception {
        for(String t:HistoricalOcrIndex439Tool.TABLES)insert(t,"架空","架空住所","2000-01-01");
        Path p=dir.resolve("b.json");
        assertThatThrownBy(()->HistoricalOcrIndex439Tool.apply(c,p,HistoricalOcrIndex439Tool.count(c),()->{throw new IllegalStateException("injected");})).isInstanceOf(IllegalStateException.class);
        for(String t:HistoricalOcrIndex439Tool.TABLES)assertThat(value(t,"id_name")).isNull();
        assertThat(p).exists();String before=sha(p);
        assertThatThrownBy(()->HistoricalOcrIndex439Tool.apply(c,p,HistoricalOcrIndex439Tool.count(c),()->{})).isInstanceOf(FileAlreadyExistsException.class);
        assertThat(sha(p)).isEqualTo(before);
        HistoricalOcrIndex439Tool.rollback(c,p,sha(p));
    }
    @Test void insecureBackupOrTamperingRefusesWithoutChanges() throws Exception {
        insert(HistoricalOcrIndex439Tool.TABLES.getFirst(),"架空","住所","2000-01-01");
        Files.setPosixFilePermissions(dir,PosixFilePermissions.fromString("rwxr-xr-x"));
        assertThatThrownBy(()->HistoricalOcrIndex439Tool.apply(c,dir.resolve("bad.json"),HistoricalOcrIndex439Tool.count(c),()->{})).isInstanceOf(IllegalArgumentException.class);
        assertThat(value(HistoricalOcrIndex439Tool.TABLES.getFirst(),"id_name")).isNull();
        Files.setPosixFilePermissions(dir,PosixFilePermissions.fromString("rwx------"));
        Path p=dir.resolve("good.json");HistoricalOcrIndex439Tool.apply(c,p,HistoricalOcrIndex439Tool.count(c),()->{});
        assertThatThrownBy(()->HistoricalOcrIndex439Tool.rollback(c,p,"0".repeat(64))).isInstanceOf(IllegalArgumentException.class);
        assertThat(value(HistoricalOcrIndex439Tool.TABLES.getFirst(),"id_name")).isEqualTo("架空");
    }
    @Test void anyLaterReviewOcrOwnershipOrImageChangeRefusesWholeRollback() throws Exception {
        for(String change:List.of("ocr_reviewed_at=now()","contact_id=99","attached_customer_id=99","ocr_json='{}'","sha256='replacement'","image_bytes='\\x5678'","id_name='人工訂正'")) {
            for(String t:HistoricalOcrIndex439Tool.TABLES){sql("TRUNCATE "+t+" RESTART IDENTITY");insert(t,"架空","住所","2000-01-01");}
            Path p=dir.resolve(UUID.randomUUID()+".json");HistoricalOcrIndex439Tool.apply(c,p,HistoricalOcrIndex439Tool.count(c),()->{});
            sql("UPDATE customer_id_document_intake SET "+change+" WHERE id=1");
            assertThatThrownBy(()->HistoricalOcrIndex439Tool.rollback(c,p,sha(p))).isInstanceOf(IllegalStateException.class);
            assertThat(value("customer_id_documents","id_name")).isEqualTo("架空");
        }
    }
    @Test void countCliOnlyEmitsCountsAndCannotWrite() throws Exception {
        insert("customer_id_documents","SYNTHETIC_PRIVATE_NAME","SYNTHETIC_PRIVATE_ADDRESS","2000-01-01");
        var pb=new ProcessBuilder(Path.of(System.getProperty("java.home"),"bin","java").toString(),"-cp",
                System.getProperty("surefire.test.class.path",System.getProperty("java.class.path")),
                HistoricalOcrIndex439Tool.class.getName(),"count").redirectErrorStream(true);
        pb.environment().put("OCR439_JDBC_URL",PG.getJdbcUrl());pb.environment().put("OCR439_DB_USER",PG.getUsername());pb.environment().put("OCR439_DB_PASSWORD",PG.getPassword());
        Process p=pb.start();String output=new String(p.getInputStream().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8);
        assertThat(p.waitFor()).isZero();
        var json=HistoricalOcrIndex439Tool.JSON.readTree(output);
        assertThat(json.size()).isEqualTo(2);assertThat(json.path("customer_id_documents").path("rows").asInt()).isEqualTo(1);
        assertThat(output).doesNotContain("SYNTHETIC_PRIVATE", "2000-01-01", "customer_id\"", "contact_id");
        assertThat(value("customer_id_documents","id_name")).isNull();
    }
    @Test void candidateLockBlocksConcurrentReviewUntilApplyCompletes() throws Exception {
        insert("customer_id_documents","架空","住所","2000-01-01");
        HistoricalOcrIndex439Tool.apply(c,dir.resolve("locked.json"),HistoricalOcrIndex439Tool.count(c),()->{
            try(Connection other=DriverManager.getConnection(PG.getJdbcUrl(),PG.getUsername(),PG.getPassword());var s=other.createStatement()) {
                s.execute("SET lock_timeout='150ms'");
                assertThatThrownBy(()->s.executeUpdate("UPDATE customer_id_documents SET ocr_reviewed_at=now() WHERE id=1"))
                    .isInstanceOf(SQLException.class).satisfies(error -> assertThat(((SQLException)error).getSQLState()).isEqualTo("55P03"));
            } catch(SQLException e){throw new RuntimeException(e);}
        });
        assertThat(value("customer_id_documents","ocr_reviewed_at")).isNull();
    }

    @Test void changedCountsRequireNewReviewBeforeAnyBackupOrWrite() throws Exception {
        var expected=HistoricalOcrIndex439Tool.count(c);
        insert("customer_id_documents","架空","住所","2000-01-01");
        Path p=dir.resolve("stale.json");
        assertThatThrownBy(()->HistoricalOcrIndex439Tool.apply(c,p,expected,()->{})).isInstanceOf(IllegalStateException.class);
        assertThat(p).doesNotExist();assertThat(value("customer_id_documents","id_name")).isNull();
    }

}
