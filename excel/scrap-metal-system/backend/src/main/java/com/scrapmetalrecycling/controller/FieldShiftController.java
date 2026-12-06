package com.scrapmetalrecycling.controller;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.*;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;
import java.util.UUID;

@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(prefix = "app.field", name = "enabled", havingValue = "true")
@RestController
@RequestMapping("/field-shifts")
@RequireRole({"ADMIN","OPERATOR"})
public class FieldShiftController {
    private final FieldShiftService shifts;private final CurrentActorService actors;private final FieldBusinessCodec codec;
    public FieldShiftController(FieldShiftService shifts,CurrentActorService actors,FieldBusinessCodec codec){this.shifts=shifts;this.actors=actors;this.codec=codec;}
    @GetMapping
    public FieldShiftService.ShiftPage discover(@RequestParam(defaultValue="OPEN") String state,
            @RequestParam(defaultValue="20") int limit,@RequestParam(required=false) String beforeOpenedAt,
            @RequestParam(required=false) String beforeShiftId,HttpServletRequest req) {
        return shifts.discover(actors.requireActor(req),state,limit,beforeOpenedAt,beforeShiftId);
    }
    /** 固定端末の登録（V164）。手で組む試験を壊さないよう構築子に足さない（無ければ「第 1 段」＝今までどおり 6 桁を出す） */
    @org.springframework.beans.factory.annotation.Autowired(required=false) private RegisteredTerminalService registry;
    /**
     * 🔴「未登録の端末を通さない」がオンなら営業の班の 6 桁は返さない（打っても入れない —— FieldTerminalService.join が断る）。
     * 登録済みの端末は鍵で入り、登録していない端末は「登録済み端末」で今日だけのコードを出す。テストの班は今までどおり。
     */
    @PostMapping public FieldShiftService.Shift open(@RequestBody byte[] body,HttpServletRequest req){JsonNode n=codec.parse(body,256);FieldBusinessCodec.keys(n,"mode");
        FieldShiftService.Shift s=shifts.open(FieldBusinessCodec.text(n.get("mode")),actors.requireActor(req));
        return "LIVE".equals(s.mode()) && registry!=null && registry.requireRegistered() ? new FieldShiftService.Shift(s.id(),s.mode(),null,s.operatorId()) : s;}
    @PostMapping("/{id}/close") public void close(@PathVariable UUID id,HttpServletRequest req){shifts.close(id,actors.requireActor(req));}
}
