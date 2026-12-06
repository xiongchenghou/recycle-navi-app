package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.FieldHandoverService;
import com.scrapmetalrecycling.service.FieldLaunchService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

/** 外場上線前の 4 件（外場メモ・戻す／取り消す・初回印刷で閉じる・按日期の履歴）。形は {@code field-launch/1}。 */
@ConditionalOnProperty(prefix="app.field",name="enabled",havingValue="true")
@RestController
public class FieldLaunchController {
    private final FieldLaunchService service;private final FieldHandoverService handover;private final CurrentActorService actors;
    public FieldLaunchController(FieldLaunchService service,FieldHandoverService handover,CurrentActorService actors){this.service=service;this.handover=handover;this.actors=actors;}
    private static ResponseEntity<byte[]> json(byte[] body){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(body);}
    // 外場（X-Field-Key・FieldDeviceFilter の許可リストに載せてある）
    @PostMapping("/field-agent/shared-work/remark") public ResponseEntity<byte[]> remark(@RequestHeader("X-Field-Key") String key,@RequestBody byte[] body){return json(service.remark(key,body));}
    @PostMapping("/field-agent/shared-work/extras") public ResponseEntity<byte[]> fieldExtras(@RequestHeader("X-Field-Key") String key,@RequestBody byte[] body){return json(service.fieldExtras(key,body));}
    @PostMapping("/field-agent/shared-work/history") public ResponseEntity<byte[]> history(@RequestHeader("X-Field-Key") String key,@RequestBody byte[] body){return json(service.history(key,body));}
    // 内場（JWT・ADMIN/OPERATOR）
    @PostMapping("/shared-work/extras") @RequireRole({"ADMIN","OPERATOR"}) public ResponseEntity<byte[]> staffExtras(@RequestBody byte[] body,HttpServletRequest req){return json(service.staffExtras(actors.requireActor(req),body));}
    @PostMapping("/shared-work/handover-from-pc") @RequireRole({"ADMIN","OPERATOR"}) public ResponseEntity<byte[]> handoverFromPc(@RequestBody byte[] body,HttpServletRequest req){return json(handover.handoverFromPc(actors.requireActor(req),body));}
    @PostMapping("/shared-work/pc-edit") @RequireRole({"ADMIN","OPERATOR"}) public ResponseEntity<byte[]> pcEdit(@RequestBody byte[] body,HttpServletRequest req){return json(handover.pcEdit(actors.requireActor(req),body));}
    @PostMapping("/shared-work/customer-label") @RequireRole({"ADMIN","OPERATOR"}) public ResponseEntity<byte[]> customerLabel(@RequestBody byte[] body,HttpServletRequest req){return json(service.customerLabel(actors.requireActor(req),body));}
    @PostMapping("/shared-work/return-to-field") @RequireRole({"ADMIN","OPERATOR"}) public ResponseEntity<byte[]> returnToField(@RequestBody byte[] body,HttpServletRequest req){return json(service.returnToField(actors.requireActor(req),body));}
    @PostMapping("/shared-work/cancel-return") @RequireRole({"ADMIN","OPERATOR"}) public ResponseEntity<byte[]> cancelReturn(@RequestBody byte[] body,HttpServletRequest req){return json(service.cancelReturn(actors.requireActor(req),body));}
    @PostMapping("/shared-work/close-same-load") @RequireRole({"ADMIN","OPERATOR"}) public ResponseEntity<byte[]> closeSameLoad(@RequestBody byte[] body,HttpServletRequest req){return json(service.closeSameLoad(actors.requireActor(req),body));}
    @PostMapping("/shared-work/office-close") @RequireRole({"ADMIN","OPERATOR"}) public ResponseEntity<byte[]> officeClose(@RequestBody byte[] body,HttpServletRequest req){return json(service.officeClose(actors.requireActor(req),body));}
    @PostMapping("/shared-work/mark-printed") @RequireRole({"ADMIN","OPERATOR"}) public ResponseEntity<byte[]> markPrinted(@RequestBody byte[] body,HttpServletRequest req){return json(service.markPrinted(actors.requireActor(req),body));}
}
