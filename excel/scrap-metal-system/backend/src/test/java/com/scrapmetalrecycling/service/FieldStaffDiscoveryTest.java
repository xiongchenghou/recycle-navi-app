package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import java.sql.ResultSet;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.AdditionalMatchers.aryEq;
import static org.mockito.Mockito.*;

/** 純粋なSQL呼出契約・DTO/境界試験。実PostgreSQLやHTTPの証拠ではない。 */
class FieldStaffDiscoveryTest {
    final JdbcTemplate jdbc=mock(JdbcTemplate.class);
    final FieldCredentialService credentials=mock(FieldCredentialService.class);
    final FieldRevocationService revocations=mock(FieldRevocationService.class);
    final FieldShiftService service=new FieldShiftService(jdbc,credentials,revocations);
    final UUID id=UUID.fromString("00000000-0000-4000-8000-000000000001");
    final String time="2026-10-04T09:00:00+09:00";
    final LocalDateTime local=LocalDateTime.of(2026,10,4,9,0);
    CurrentActor actor(String role){return new CurrentActor(9007199254740993L,"synthetic","synthetic",role,Set.of());}
    void active(){when(jdbc.queryForObject(anyString(),eq(Integer.class),any(Object[].class))).thenReturn(1);}
    FieldShiftService.ShiftPage page(){return service.discover(actor("OPERATOR"),"OPEN",20,null,null);}
    void failure(int status,String code,org.assertj.core.api.ThrowableAssert.ThrowingCallable call){
        assertThatThrownBy(call).isInstanceOfSatisfying(FieldProtocolException.class,e->{assertThat(e.status()).isEqualTo(status);assertThat(e.code()).isEqualTo(code);});
    }
    @ParameterizedTest @ValueSource(strings={"ADMIN","OPERATOR"})
    void onlyCurrentlyActiveStaffCanDiscoverAndSqlNeverLeakesOtherTestOrOcr(String role){
        active();var out=service.discover(actor(role),"OPEN",20,null,null);
        assertThat(out.items()).isEmpty();assertThat(out.nextCursor()).isNull();
        verify(jdbc).queryForObject(argThat(sql->sql.contains("active IS DISTINCT FROM FALSE")&&sql.contains("role IN ('ADMIN','OPERATOR')")),eq(Integer.class),eq(9007199254740993L));
        verify(jdbc).query(argThat(sql->sql.contains("WHERE purpose='FIELD'")
                &&sql.contains("AND (mode='LIVE' OR (mode='TEST' AND opened_by_operator_id=?))")
                &&sql.contains("AND closed_at IS NULL")&&sql.endsWith("ORDER BY opened_at DESC,id DESC LIMIT ?")
                &&sql.startsWith("SELECT id,mode,opened_at,closed_at FROM counter_shifts")
                &&!sql.contains("FOR UPDATE")&&!sql.contains("FOR SHARE")),any(RowMapper.class),aryEq(new Object[]{9007199254740993L,21}));
        verifyNoInteractions(credentials,revocations);
    }
    @ParameterizedTest @ValueSource(strings={"VIEWER","FIELD_OPERATOR","NOT_A_ROLE",""})
    void wrongRoleCannotEvenLookUpShifts(String role){failure(403,"NOT_AUTHORIZED",()->service.discover(actor(role),"OPEN",20,null,null));verifyNoInteractions(jdbc,credentials,revocations);}
    @Test void missingActorIsForbidden(){failure(403,"NOT_AUTHORIZED",()->service.discover(null,"OPEN",20,null,null));verifyNoInteractions(jdbc);}
    @Test void actorWithNoTrustedIdIsForbidden(){failure(403,"NOT_AUTHORIZED",()->service.discover(new CurrentActor(null,"a","a","ADMIN",Set.of()),"OPEN",20,null,null));verifyNoInteractions(jdbc);}
    @Test void DeactivatedOrDemotedDbActorFailsEvenWithOldAdminClaim(){
        when(jdbc.queryForObject(anyString(),eq(Integer.class),any(Object[].class))).thenReturn(0);
        failure(403,"NOT_AUTHORIZED",()->service.discover(actor("ADMIN"),"OPEN",20,null,null));
        verify(jdbc,never()).query(anyString(),any(RowMapper.class),any(Object[].class));verifyNoInteractions(credentials,revocations);
    }
    @ParameterizedTest @ValueSource(strings={"ALL","open","CLOSED ","OCR","' OR TRUE --"})
    void invalidStateIsRejectedWithoutDiscoveryQuery(String state){active();failure(400,"INVALID_SCHEMA",()->service.discover(actor("ADMIN"),state,20,null,null));verify(jdbc,never()).query(anyString(),any(RowMapper.class),any(Object[].class));}
    @ParameterizedTest @ValueSource(ints={-1,0,51,2147483647})
    void pageBoundIsEnforcedBeforeQuery(int limit){active();failure(400,"INVALID_LIMIT",()->service.discover(actor("OPERATOR"),"OPEN",limit,null,null));verify(jdbc,never()).query(anyString(),any(RowMapper.class),any(Object[].class));}
    @ParameterizedTest @ValueSource(ints={1,50})
    void validBoundsUseOnlyLimitPlusOne(int limit){active();service.discover(actor("ADMIN"),"OPEN",limit,null,null);verify(jdbc).query(anyString(),any(RowMapper.class),aryEq(new Object[]{9007199254740993L,limit+1}));}
    @Test void closedDiscoveryRemainsSameActorScopeAndNeverCreatesContext(){active();service.discover(actor("ADMIN"),"CLOSED",20,null,null);verify(jdbc).query(argThat(sql->sql.contains("closed_at IS NOT NULL")&&sql.contains("purpose='FIELD'")&&sql.contains("mode='TEST' AND opened_by_operator_id=?")),any(RowMapper.class),aryEq(new Object[]{9007199254740993L,21}));verifyNoInteractions(credentials,revocations);}
    @Test void bothCursorPartsAreRequired(){active();failure(400,"INVALID_ID",()->service.discover(actor("ADMIN"),"OPEN",20,time,null));failure(400,"INVALID_ID",()->service.discover(actor("ADMIN"),"OPEN",20,null,id.toString()));verify(jdbc,never()).query(anyString(),any(RowMapper.class),any(Object[].class));}
    @ParameterizedTest @ValueSource(strings={"", "2026-10-04T09:00:00", "2026-10-04T00:00:00Z", "2026-10-04T09:00:00+08:00", "2026-10-04T09:00:00.0000001+09:00", "0000-10-04T09:00:00+09:00", "2026-02-30T09:00:00+09:00", "'; DROP TABLE counter_shifts --"})
    void cursorTimeIsCanonicalJstAndPgPrecision(String value){active();failure(400,"INVALID_ID",()->service.discover(actor("ADMIN"),"OPEN",20,value,id.toString()));verify(jdbc,never()).query(anyString(),any(RowMapper.class),any(Object[].class));}
    @ParameterizedTest @ValueSource(strings={"", "1-1-1-1-1", "no-id", "00000000-0000-4000-8000-00000000000G"})
    void cursorUuidIsCanonicalAndBounded(String value){active();failure(400,"INVALID_ID",()->service.discover(actor("ADMIN"),"OPEN",20,time,value));verify(jdbc,never()).query(anyString(),any(RowMapper.class),any(Object[].class));}
    @Test void cursorUsesStrictTimestampUuidKeysetAndParametersNotInterpolation(){
        active();service.discover(actor("OPERATOR"),"CLOSED",20,time,id.toString());
        verify(jdbc).query(argThat(sql->sql.contains("AND (opened_at,id)<(?,?)")&&!sql.contains(id.toString())&&!sql.contains(time)),any(RowMapper.class),aryEq(new Object[]{9007199254740993L,Timestamp.valueOf(local),id,21}));
    }
    FieldShiftService.ShiftSummary row(UUID uuid){return new FieldShiftService.ShiftSummary(uuid,"LIVE","OPEN",time,null);}
    @Test void overflowRowIsNotEmittedAndCursorIsLastEmittedRow(){
        active();var second=UUID.fromString("00000000-0000-4000-8000-000000000002");var lookahead=UUID.randomUUID();
        doReturn(List.of(row(second),row(id),row(lookahead))).when(jdbc).query(anyString(),any(RowMapper.class),any(Object[].class));
        var result=service.discover(actor("ADMIN"),"OPEN",2,null,null);
        assertThat(result.items()).extracting(FieldShiftService.ShiftSummary::shiftId).containsExactly(second,id);
        assertThat(result.nextCursor()).isEqualTo(new FieldShiftService.ShiftCursor(time,id));
        assertThatThrownBy(()->result.items().clear()).isInstanceOf(UnsupportedOperationException.class);
    }
    @Test void exactLastPageHasNoCursor(){active();doReturn(List.of(row(id))).when(jdbc).query(anyString(),any(RowMapper.class),any(Object[].class));var result=service.discover(actor("ADMIN"),"OPEN",1,null,null);assertThat(result.items()).hasSize(1);assertThat(result.nextCursor()).isNull();}
    @ParameterizedTest @ValueSource(booleans={false,true})
    void actualRowMapperGetsTrustedColumnsAndExplicitStateJstMicroseconds(boolean closed)throws Exception{
        active();var rs=mock(ResultSet.class);when(rs.getObject("id",UUID.class)).thenReturn(id);when(rs.getString("mode")).thenReturn("TEST");
        var opened=local.withNano(123456000);when(rs.getTimestamp("opened_at")).thenReturn(Timestamp.valueOf(opened));when(rs.getTimestamp("closed_at")).thenReturn(closed?Timestamp.valueOf(local.plusHours(1)):null);
        doAnswer(inv->{RowMapper<FieldShiftService.ShiftSummary> mapper=inv.getArgument(1);return List.of(mapper.mapRow(rs,0));}).when(jdbc).query(anyString(),any(RowMapper.class),any(Object[].class));
        var result=service.discover(actor("OPERATOR"),closed?"CLOSED":"OPEN",20,null,null).items().getFirst();
        assertThat(result.shiftId()).isEqualTo(id);assertThat(result.mode()).isEqualTo("TEST");assertThat(result.shiftState()).isEqualTo(closed?"CLOSED":"OPEN");assertThat(result.openedAt()).isEqualTo("2026-10-04T09:00:00.123456+09:00");assertThat(result.closedAt()).isEqualTo(closed?"2026-10-04T10:00:00+09:00":null);
        verify(rs,never()).getString("code");verify(rs,never()).getString("credential");
    }
    @Test void dtoIsClosedAndNullsSurviveGlobalNonNullPolicy()throws Exception{
        var json=new ObjectMapper().setSerializationInclusion(JsonInclude.Include.NON_NULL);
        var tree=json.readTree(json.writeValueAsBytes(new FieldShiftService.ShiftPage("field-staff-shifts/1","OPEN",List.of(row(id)),null)));
        assertThat(tree.properties()).extracting(Map.Entry::getKey).containsExactlyInAnyOrder("wireVersion","state","items","nextCursor");assertThat(tree.get("nextCursor").isNull()).isTrue();
        var item=tree.path("items").get(0);assertThat(item.properties()).extracting(Map.Entry::getKey).containsExactlyInAnyOrder("shiftId","mode","shiftState","openedAt","closedAt");assertThat(item.get("closedAt").isNull()).isTrue();
        var cursor=json.readTree(json.writeValueAsBytes(new FieldShiftService.ShiftCursor(time,id)));assertThat(cursor.properties()).extracting(Map.Entry::getKey).containsExactlyInAnyOrder("beforeOpenedAt","beforeShiftId");assertThat(cursor.path("beforeShiftId").asText()).isEqualTo(id.toString());
    }
    @Test void methodRequiresReadOnlySingleMvccCutWithoutSpringOrDb()throws Exception{
        var annotation=FieldShiftService.class.getMethod("discover",CurrentActor.class,String.class,int.class,String.class,String.class).getAnnotation(Transactional.class);assertThat(annotation.readOnly()).isTrue();assertThat(annotation.isolation()).isEqualTo(Isolation.REPEATABLE_READ);
    }
}
