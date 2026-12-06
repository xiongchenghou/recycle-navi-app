package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.sharedwork.SharedWorkPrincipal;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.jdbc.core.JdbcTemplate;
import java.util.*;
import static com.scrapmetalrecycling.service.FieldTerminalService.object;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * 同じ行へ読取を足すとき、品目・単位の食い違いは RECONCILIATION_REQUIRED。
 * ただし品名なし（itemId ""・10-26 裁定 141）はどちら側でも食い違いに数えない —— 後から品名を選べばよい。
 * 実品目どうしの食い違いは従来どおり断る（比較の輪が回っている陽性対照）。
 */
class TypedSharedWorkAppendUnassignedTest {
    final FieldBusinessCodec codec=new FieldBusinessCodec();
    final UUID work=UUID.randomUUID(),shift=UUID.randomUUID();
    final String device="fd_append_"+UUID.randomUUID();
    final SharedWorkPrincipal principal=new SharedWorkPrincipal("FIELD_TERMINAL",UUID.randomUUID().toString(),device,UUID.randomUUID(),shift,"TEST");

    String append(String existingItem,String newItem){
        var line=new HashMap<String,Object>(Map.of("line_id","line-1","version",1L,"fence",1L,"lease_actor_kind","FIELD_TERMINAL","lease_actor_id_text",principal.id(),"lease_device_key",device,"lease_expires_at_ms",System.currentTimeMillis()+60000));
        var w=new HashMap<String,Object>(Map.of("id",work,"seq",1L,"epoch",1L,"lifecycle","open"));
        String existing="{\"itemId\":\""+existingItem+"\",\"unitCode\":\"kg\",\"weight\":\"10\"}";
        JdbcTemplate jdbc=mock(JdbcTemplate.class,inv->{
            String m=inv.getMethod().getName();
            if(m.equals("update"))return 0;
            String sql=inv.getArgument(0);
            if(m.equals("queryForList")){
                if(sql.startsWith("SELECT * FROM shared_works "))return List.of(w);
                if(sql.startsWith("SELECT * FROM shared_work_lines "))return List.of(line);
                if(sql.startsWith("SELECT inputs_json_text FROM shared_work_readings "))return List.of(Map.of("inputs_json_text",existing));
                return List.of();   // 同じ requestId の記録なし・新しい readingId
            }
            if(m.equals("queryForObject")){
                Class<?> type=inv.getArgument(1);
                if(type==String.class)return "weighing";
                if(type==Integer.class)return 0;   // 番号未使用・保留中の改訂なし
                return null;
            }
            return RETURNS_DEFAULTS.answer(inv);
        });
        var terminals=mock(FieldTerminalService.class);
        when(terminals.lockVerified("k")).thenReturn(new FieldTerminalService.Verified(principal,1));
        var service=new TypedSharedWorkService(jdbc,terminals,new FieldKernelWire(codec),codec,mock(SharedWorkRequestCoordinator.class),mock(FieldStateService.class));
        var inputs=new LinkedHashMap<String,Object>();inputs.put("itemId",newItem);inputs.put("unitCode","kg");inputs.put("weight","20");
        var command=object("requestId","append-1","workId",work.toString(),"epoch",1L,"lineId","line-1","readingId","reading-2","expectedVersion",1L,"fence",1L,"clientSeq",2L,"type","appendReading","payload",object("inputs",inputs,"source","small","createLine",false));
        byte[] out=service.field("k","line",codec.encode(object("wireVersion","sw-wire/1","deviceKey",device,"clientSessionKey","append","command",command),65536));
        var result=codec.parse(out,65536).path("result");
        return result.path("outcome").asText()+":"+result.path("reasonCode").asText();
    }

    @ParameterizedTest @CsvSource({"7,'',accepted:null","'',7,accepted:null","'','',accepted:null","7,8,rejected:RECONCILIATION_REQUIRED"})
    void productlessReadingNeverConflictsWithItsLine(String existing,String added,String expected){
        assertThat(append(existing,added)).isEqualTo(expected);
    }
}
