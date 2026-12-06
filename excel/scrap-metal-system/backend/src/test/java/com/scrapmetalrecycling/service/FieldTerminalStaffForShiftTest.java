package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.CurrentActor;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 戻し中の強制印刷で、鍵を失った PC の操作員の鍵をその班次から取る（無ければ作る）—— FieldTerminalService#staffForShift */
@Testcontainers(disabledWithoutDocker = true)
class FieldTerminalStaffForShiftTest {
    @Container static final PostgreSQLContainer<?> PG = SharedPostgresContainer.empty("postgres:15-alpine");
    JdbcTemplate jdbc; FieldShiftService shifts; FieldTerminalService terminals; UUID shift;
    final CurrentActor actor = new CurrentActor(7L, "synthetic", "synthetic", "OPERATOR", Set.of());

    @BeforeEach void setup() {
        jdbc = new JdbcTemplate(new DriverManagerDataSource(PG.getJdbcUrl(), PG.getUsername(), PG.getPassword()));
        jdbc.execute("DROP SCHEMA public CASCADE"); jdbc.execute("CREATE SCHEMA public");
        jdbc.execute("CREATE TABLE operators(id BIGINT PRIMARY KEY,active BOOLEAN,role TEXT)");
        jdbc.execute("CREATE TABLE counter_shifts(id UUID PRIMARY KEY,mode TEXT,code TEXT,opened_by_operator_id BIGINT,purpose TEXT,closed_at TIMESTAMPTZ)");
        jdbc.execute("CREATE TABLE sw_principals(actor_kind TEXT,actor_id_text TEXT,staff_id_snapshot BIGINT,staff_live_id BIGINT,PRIMARY KEY(actor_kind,actor_id_text))");
        jdbc.execute("CREATE TABLE sw_device_bindings(actor_kind TEXT,actor_id_text TEXT,device_key TEXT,shift_id UUID,created_at_ms BIGINT,PRIMARY KEY(actor_kind,actor_id_text,device_key))");
        shift = UUID.randomUUID();
        jdbc.update("INSERT INTO operators VALUES (7,TRUE,'OPERATOR')");
        jdbc.update("INSERT INTO counter_shifts VALUES (?,'LIVE','c',1,'FIELD')", shift);
        shifts = mock(FieldShiftService.class);
        when(shifts.lockOpen(shift)).thenReturn(new FieldShiftService.Shift(shift, "LIVE", "c", 1));
        terminals = new FieldTerminalService(jdbc, mock(FieldCredentialService.class), shifts, mock(FieldRevocationService.class));
    }

    @Test void reusesTheNewestKeyOfThisOperatorInThatShift() {
        jdbc.update("INSERT INTO sw_device_bindings VALUES ('STAFF','7','pc_old',?,1)", shift);
        jdbc.update("INSERT INTO sw_device_bindings VALUES ('STAFF','7','pc_new',?,2)", shift);
        jdbc.update("INSERT INTO sw_device_bindings VALUES ('STAFF','8','pc_someone_else',?,3)", shift);
        var p = terminals.staffForShift(actor, shift);
        assertThat(p.kind()).isEqualTo("STAFF"); assertThat(p.id()).isEqualTo("7");
        assertThat(p.deviceKey()).isEqualTo("pc_new"); assertThat(p.shiftId()).isEqualTo(shift);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sw_device_bindings", Integer.class)).isEqualTo(3);   // 作り足さない
    }

    @Test void mintsAKeyWhenThisOperatorHasNoneInThatShift() {
        jdbc.update("INSERT INTO sw_device_bindings VALUES ('STAFF','7','pc_other_shift',?,9)", UUID.randomUUID());
        var p = terminals.staffForShift(actor, shift);
        assertThat(p.deviceKey()).startsWith("pc_").isNotEqualTo("pc_other_shift");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sw_device_bindings WHERE actor_id_text='7' AND shift_id=?", Integer.class, shift)).isEqualTo(1);
        assertThat(terminals.staffForShift(actor, shift).deviceKey()).isEqualTo(p.deviceKey());   // 2 回目は作った鍵を使う
        verify(shifts, atLeastOnce()).requireStaff(actor);
    }

    @Test void ignoresTheFieldTerminalsOwnKeysSoAnIpadLeaveDoesNotMatter() {
        // 外場 iPad の LEAVE が外すのは field_terminals（FIELD_TERMINAL の鍵）だけ。PC 操作員の STAFF の鍵はそのまま使える
        jdbc.update("INSERT INTO sw_device_bindings VALUES ('STAFF','7','pc_mine',?,1)", shift);
        jdbc.update("INSERT INTO sw_device_bindings VALUES ('FIELD_TERMINAL','7','fd_ipad_left',?,5)", shift);
        assertThat(terminals.staffForShift(actor, shift).deviceKey()).isEqualTo("pc_mine");
    }

    @Test void aClosedShiftWithNoKeyIsAlreadyFinalSoThePcStopsInsteadOfWaitingForever() {
        jdbc.update("UPDATE counter_shifts SET closed_at=now() WHERE id=?", shift);
        assertThatThrownBy(() -> terminals.staffForShift(actor, shift))
                .isInstanceOfSatisfying(FieldProtocolException.class, e -> assertThat(e.code()).isEqualTo("ALREADY_FINAL"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sw_device_bindings", Integer.class)).isZero();   // 閉じた班次に鍵を作らない
        verify(shifts, never()).lockOpen(shift);
    }

    @Test void aClosedShiftStillUsesAnExistingKey() {
        jdbc.update("INSERT INTO sw_device_bindings VALUES ('STAFF','7','pc_mine',?,1)", shift);
        jdbc.update("UPDATE counter_shifts SET closed_at=now() WHERE id=?", shift);
        assertThat(terminals.staffForShift(actor, shift).deviceKey()).isEqualTo("pc_mine");
    }
}
