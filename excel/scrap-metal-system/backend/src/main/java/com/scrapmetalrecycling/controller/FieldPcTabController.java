package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.FieldPcTabService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.config.RequireRole;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@ConditionalOnProperty(prefix="app.field",name="enabled",havingValue="true")
@RestController
public class FieldPcTabController {
    private final FieldPcTabService tabs;private final CurrentActorService actors;
    public FieldPcTabController(FieldPcTabService tabs,CurrentActorService actors){this.tabs=tabs;this.actors=actors;}
    @PostMapping("/shared-work/register-pc-tab")
    @RequireRole({"ADMIN","OPERATOR"})
    public ResponseEntity<byte[]> register(@RequestBody byte[] body,HttpServletRequest req){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(tabs.register(actors.requireActor(req),body));}
    /** 管理者だけが外場来場を強制終了できる（OPERATOR は 403）。伝票へ結び付いた作業は拒否する */
    @PostMapping("/shared-work/admin-end")
    @RequireRole({"ADMIN"})
    public ResponseEntity<byte[]> adminEnd(@RequestBody byte[] body,HttpServletRequest req){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(tabs.adminForceEnd(actors.requireActor(req),body));}
    @PostMapping("/field-agent/shared-work/discard-eligibility")
    public ResponseEntity<byte[]> eligibility(@RequestHeader("X-Field-Key") String key,@RequestBody byte[] body){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(tabs.eligibility(key,body));}
}
