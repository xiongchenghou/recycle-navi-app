package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * 外場で打った順 ＝ kernel の lines の鍵の並び（2026-10-31 宣伝片の録画で発見）。
 * 行の id は端末の randomUUID なので、line_id の順で返すと外場・PC・伝票の行が毎回ばらばらになる。
 * 前端（fieldOrderTabs.enteredLineOrder）は lines の鍵の並びを打った順として読む —— 契約の鍵は増やさない（解読器が鍵を完全一致で見るため）。
 * 配列（sourceStates・readingSources・leases・deletedLineIds）は line_id 順のまま：同じ cursor で配列の並びが変わると
 * 端末の受信器（fieldWorkReceiver の guard）が FIELD_SNAPSHOT_FAILED で拒み続ける（PR #1240 Codex 指摘）。
 */
@Testcontainers(disabledWithoutDocker = true)
class FieldLineOrderTest {
    @Container static final PostgreSQLContainer<?> PG=SharedPostgresContainer.empty("postgres:15-alpine");

    // 鉄くず → 雑線A → ピカ銅 → アルミサッシ の順に打った。id の字の順は 0e < 3b < c9 < f3 で、打った順と食い違う
    static final List<String> ENTERED=List.of("f3a1-line","3b07-line","c9d2-line","0e45-line");
    static final List<String> LEXICAL=List.of("0e45-line","3b07-line","c9d2-line","f3a1-line");

    @Test void lines_の鍵は打った順_created_seqで並べる() {
        Map<String,String> byLineId=new LinkedHashMap<>();Map<String,Long> seq=new HashMap<>();
        for(String id:LEXICAL)byLineId.put(id,id);
        for(int i=0;i<ENTERED.size();i++)seq.put(ENTERED.get(i),i+1L);
        assertThat(FieldReadService.enteredOrder(byLineId,seq).keySet()).containsExactlyElementsOf(ENTERED);
    }

    @Test void 同じ順番なら_渡された順_line_idの順のまま() {
        Map<String,String> byLineId=new LinkedHashMap<>();for(String id:List.of("a-line","b-line","z-line"))byLineId.put(id,id);
        assertThat(FieldReadService.enteredOrder(byLineId,Map.of("a-line",7L,"b-line",7L,"z-line",3L)).keySet()).containsExactly("z-line","a-line","b-line");
    }

    @Test void sourceStates_の並びは_line_idの順のまま_同じcursorで変えない() {
        JdbcTemplate jdbc=new JdbcTemplate(new DriverManagerDataSource(PG.getJdbcUrl(),PG.getUsername(),PG.getPassword()));
        jdbc.execute("DROP SCHEMA public CASCADE");jdbc.execute("CREATE SCHEMA public");
        for(String sql:List.of(
            "CREATE TABLE shared_work_field_part(work_id UUID PRIMARY KEY,status TEXT,version BIGINT,changed_epoch BIGINT,changed_seq BIGINT)",
            "CREATE TABLE shared_work_lines(work_id UUID,line_id TEXT,version BIGINT,created_seq BIGINT,deleted_seq BIGINT)",
            "CREATE TABLE shared_work_readings(work_id UUID,reading_id TEXT,line_id TEXT,inputs_json_text TEXT,deleted_seq BIGINT,current_source_version BIGINT)",
            "CREATE TABLE shared_work_recorded_sources(work_id UUID,reading_id TEXT,source_version BIGINT,line_id_snapshot TEXT,raw_inputs_json_text TEXT,master_revision TEXT,unit_code TEXT)",
            "CREATE TABLE shared_work_pending_revisions(work_id UUID,source_line_id TEXT,ended_seq BIGINT)"))jdbc.execute(sql);
        UUID work=UUID.randomUUID();
        jdbc.update("INSERT INTO shared_work_field_part VALUES(?,'weighing',1,1,4)",work);
        // 挿入の順も打った順と変える（物理順に頼っていないことも確かめる）
        for(int i:new int[]{2,0,3,1})jdbc.update("INSERT INTO shared_work_lines(work_id,line_id,version,created_seq) VALUES(?,?,1,?)",work,ENTERED.get(i),i+1L);
        var states=new FieldStateService(jdbc,new FieldBusinessCodec(),mock(FieldCatalogService.class));
        @SuppressWarnings("unchecked") var rows=(List<Map<String,Object>>)states.readState(work,Map.of()).get("sourceStates");
        assertThat(rows.stream().map(r->(String)r.get("lineId")).toList()).containsExactlyElementsOf(LEXICAL);
    }
}
