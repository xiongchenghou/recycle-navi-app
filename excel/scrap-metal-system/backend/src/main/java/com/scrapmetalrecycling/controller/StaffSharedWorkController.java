package com.scrapmetalrecycling.controller;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.*;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.*;

@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(prefix = "app.field", name = "enabled", havingValue = "true")
@RestController
@RequestMapping("/shared-work")
@RequireRole({"ADMIN","OPERATOR"})
public class StaffSharedWorkController {
    private final FieldReadService reads;private final TypedSharedWorkService kernel;private final FieldBusinessService business;private final FieldTerminalService terminals;private final CurrentActorService actors;private final FieldBusinessCodec codec;private final FieldPcTabService pcTabs;private final FieldCatalogService catalog;
    public StaffSharedWorkController(FieldTerminalService terminals,CurrentActorService actors,FieldBusinessCodec codec,TypedSharedWorkService kernel,FieldBusinessService business,FieldReadService reads,FieldPcTabService pcTabs,FieldCatalogService catalog){this.catalog=catalog;this.pcTabs=pcTabs;this.reads=reads;this.kernel=kernel;this.business=business;this.terminals=terminals;this.actors=actors;this.codec=codec;}
    @PostMapping("/context")
    public ResponseEntity<byte[]> context(@RequestBody byte[] body,HttpServletRequest req){
        JsonNode n=codec.parse(body,1024);FieldBusinessCodec.keys(n,"shiftId","existingDeviceKey");var id=FieldBusinessCodec.uuid(n.get("shiftId"));String key=n.get("existingDeviceKey").isNull()?null:FieldBusinessCodec.opaque(FieldBusinessCodec.text(n.get("existingDeviceKey")));
        var p=terminals.staffContext(actors.requireActor(req),id,key);
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(codec.encode(FieldTerminalService.object("wireVersion","staff-work-context/1","principalKind",p.kind(),"principalId",p.id(),"deviceKey",p.deviceKey(),"shiftId",p.shiftId().toString(),"mode",p.mode()),65536));
    }
    @PostMapping({"/create","/line","/lease","/query"}) public ResponseEntity<byte[]> kernel(@RequestBody byte[] body,HttpServletRequest req){String route=req.getRequestURI().substring(req.getRequestURI().lastIndexOf('/')+1);return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(kernel.staff(actors.requireActor(req),route.equals("create")?"createWork":route,body));}
    /**
     * PC が外場の読取を直すとき（correctReading）に要る、品目のいまの単位と masterRevision だけを返す。
     * 外場の目録（/field-agent/catalog）は端末鍵でしか読めないので職員用に 1 件だけ引く口。読むだけ・書かない。
     */
    @PostMapping("/catalog-item") public ResponseEntity<byte[]> catalogItem(@RequestBody byte[] body,HttpServletRequest req){
        actors.requireActor(req);JsonNode n=codec.parse(body,256);FieldBusinessCodec.keys(n,"productId");
        var v=catalog.readCurrent(FieldBusinessCodec.text(n.get("productId")));
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(codec.encode(FieldTerminalService.object("wireVersion","staff-catalog-item/1","productId",Long.toString(v.id()),"unitCode",v.unit(),"unitState",v.unitState(),"masterRevision",v.revision()),1024));
    }
    @PostMapping("/business-write") public ResponseEntity<byte[]> write(@RequestBody byte[] body,HttpServletRequest req){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(business.write(actors.requireActor(req),body));}
    @PostMapping("/business-query") public ResponseEntity<byte[]> query(@RequestBody byte[] body,HttpServletRequest req){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(business.query(actors.requireActor(req),body));}

    @PostMapping("/business-snapshot-v2") public ResponseEntity<byte[]> snapshotV2(@RequestBody byte[] body,HttpServletRequest req){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(reads.staffSnapshotV2(actors.requireActor(req),body));}

    @PostMapping({"/snapshot","/events","/list","/business-snapshot","/business-events"}) public ResponseEntity<byte[]> read(@RequestBody byte[] body,HttpServletRequest req){String route=req.getRequestURI().substring(req.getRequestURI().lastIndexOf('/')+1);boolean profile=route.startsWith("business-");var actor=actors.requireActor(req);byte[] out=reads.staff(actor,profile?route.substring(9):route,profile,body);
        if(route.equals("list")) {
            // 旧い PC に見せた作業は「PC 已見」＝外場から削除できない。記録に失敗しても一覧は返す（営業を止めない）。
            try{pcTabs.afterStaffList(actor,body,out);}catch(RuntimeException e){org.slf4j.LoggerFactory.getLogger(StaffSharedWorkController.class).warn("legacy PC list seen-mark failed: {}",e.toString());}
        }
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(out);}

}
