package com.scrapmetalrecycling.controller;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.*;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.*;

/** STAFF-only original FIELD outcome lookup; never dispatches a writer or rebinds a queue. */
@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(prefix = "app.field", name = "enabled", havingValue = "true")
@RestController
@RequestMapping("/field/shared-work")
@RequireRole({"ADMIN","OPERATOR"})
public class FieldOutcomeProxyController {
    private final CurrentActorService actors;private final TypedSharedWorkService kernel;private final FieldBusinessService business;
    public FieldOutcomeProxyController(CurrentActorService actors,TypedSharedWorkService kernel,FieldBusinessService business){this.actors=actors;this.kernel=kernel;this.business=business;}
    @PostMapping("/query") public ResponseEntity<byte[]> query(@RequestBody byte[] body,HttpServletRequest req){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(kernel.originalFieldQuery(actors.requireActor(req),body));}
    @PostMapping("/business-query") public ResponseEntity<byte[]> producer(@RequestBody byte[] body,HttpServletRequest req){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(business.originalFieldQuery(actors.requireActor(req),body));}
}
