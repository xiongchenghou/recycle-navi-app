package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import com.scrapmetalrecycling.service.SharedWorkPresenceService.PresenceRequest;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;
import java.nio.file.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * 11-09 外場 ② 同時編集（設計稿 v3 §2・A 審）: 「いま触っている」札は版・柵・作業の番号を動かさず、events に書かない。
 * 25 秒ごとの更新で相手の書き込み（expectedVersion／expectedWorkSeq）を VERSION_CONFLICT にしないため。
 */
@Testcontainers(disabledWithoutDocker = true)
class SharedWorkPresenceServiceTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.empty("postgres:15-alpine");
    JdbcTemplate jdbc;SharedWorkChangeHub hub;SharedWorkPresenceService service;
    final UUID work=UUID.randomUUID(),shift=UUID.randomUUID();
    final SharedWorkPrincipal field=new SharedWorkPrincipal("FIELD_TERMINAL",UUID.randomUUID().toString(),"fd_1",UUID.randomUUID(),shift,"TEST");
    final SharedWorkPrincipal pc=new SharedWorkPrincipal("STAFF","9","pc_1",null,shift,"TEST");

    @BeforeEach void setUp() throws Exception {
        jdbc=new JdbcTemplate(new DriverManagerDataSource(PG.getJdbcUrl(),PG.getUsername(),PG.getPassword()));
        jdbc.execute("DROP SCHEMA public CASCADE");jdbc.execute("CREATE SCHEMA public");
        jdbc.execute("CREATE TABLE shared_works(id UUID PRIMARY KEY,scope_shift_id UUID,lifecycle TEXT,epoch BIGINT,seq BIGINT)");
        jdbc.execute("CREATE TABLE shared_work_lines(work_id UUID,line_id TEXT,version BIGINT,fence BIGINT,deleted_seq BIGINT,updated_at_ms BIGINT,PRIMARY KEY(work_id,line_id))");
        jdbc.execute("CREATE TABLE shared_work_events(work_id UUID,seq BIGINT)");
        // 本物の移行の文面を当てる（列名・CHECK の綴りをここで確かめる）
        var dir=Paths.get("src/main/resources/db/migration");
        try(var files=Files.list(dir)){jdbc.execute(Files.readString(files.filter(f->f.getFileName().toString().endsWith("__shared_work_line_presence.sql")).findFirst().orElseThrow()));}
        jdbc.update("INSERT INTO shared_works VALUES(?,?,'open',1,7)",work,shift);
        jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,version,fence,updated_at_ms) VALUES(?,'l1',3,2,100)",work);
        hub=mock(SharedWorkChangeHub.class);service=new SharedWorkPresenceService(jdbc,mock(FieldTerminalService.class));service.setChangeHub(hub);
    }
    PresenceRequest req(SharedWorkPrincipal p,String action){return new PresenceRequest(p.deviceKey(),work.toString(),"l1",action);}
    Map<String,Object> line(){return jdbc.queryForMap("SELECT * FROM shared_work_lines WHERE work_id=? AND line_id='l1'",work);}

    @Test void 札を10回更新しても_版も柵も作業の番号も動かず_出来事も書かない() {
        service.mark(field,req(field,"enter"));
        for(int i=0;i<10;i++)service.mark(field,req(field,"renew"));
        var l=line();
        assertThat(l.get("version")).isEqualTo(3L);assertThat(l.get("fence")).isEqualTo(2L);assertThat(l.get("updated_at_ms")).isEqualTo(100L);
        assertThat(jdbc.queryForObject("SELECT seq FROM shared_works WHERE id=?",Long.class,work)).isEqualTo(7L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shared_work_events",Long.class)).isZero();
        assertThat(l.get("presence_holder_ref")).isEqualTo("現場");
        verify(hub,times(11)).afterCommit(work);   // 相手を起こすのは hub だけ
    }

    @Test void 後から入った方が札を取り_先の人の更新では奪い返さない() {
        service.mark(field,req(field,"enter"));
        var r=service.mark(pc,req(pc,"enter"));
        assertThat(r.mine()).isTrue();assertThat(r.holderRef()).isEqualTo("PC");
        var renew=service.mark(field,req(field,"renew"));
        assertThat(renew.mine()).isFalse();assertThat(renew.holderRef()).isEqualTo("PC");
        assertThat(line().get("presence_actor_kind")).isEqualTo("STAFF");
    }

    @Test void 他人の札は_離れるで消さない_自分の札は消す() {
        service.mark(pc,req(pc,"enter"));
        service.mark(field,req(field,"leave"));
        assertThat(line().get("presence_holder_ref")).isEqualTo("PC");
        service.mark(pc,req(pc,"leave"));
        assertThat(line().get("presence_holder_ref")).isNull();assertThat(line().get("presence_expires_at_ms")).isNull();
    }

    @Test void 他の班次の作業_消えた行は断る() {
        var other=new SharedWorkPrincipal("FIELD_TERMINAL",UUID.randomUUID().toString(),"fd_2",UUID.randomUUID(),UUID.randomUUID(),"TEST");
        assertThatThrownBy(()->service.mark(other,req(other,"enter"))).isInstanceOf(FieldProtocolException.class).hasMessage("NOT_AUTHORIZED");
        jdbc.update("UPDATE shared_work_lines SET deleted_seq=8 WHERE work_id=?",work);
        assertThatThrownBy(()->service.mark(field,req(field,"enter"))).isInstanceOf(FieldProtocolException.class).hasMessage("TARGET_NOT_FOUND");
    }
}
