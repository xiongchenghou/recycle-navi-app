package com.scrapmetalrecycling.controller;
import com.scrapmetalrecycling.service.FieldBusinessService;
import com.scrapmetalrecycling.service.TypedSharedWorkService;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.*;

@org.springframework.boot.autoconfigure.condition.ConditionalOnProperty(prefix = "app.field", name = "enabled", havingValue = "true")
@RestController
@RequestMapping("/field-agent/shared-work")
public class FieldSharedWorkController {
    private final com.scrapmetalrecycling.service.FieldReadService reads;private final FieldBusinessService service;private final TypedSharedWorkService kernel;
    public FieldSharedWorkController(FieldBusinessService service,TypedSharedWorkService kernel,com.scrapmetalrecycling.service.FieldReadService reads){this.reads=reads;this.service=service;this.kernel=kernel;}
    @PostMapping("/business-write") public ResponseEntity<byte[]> write(@RequestHeader("X-Field-Key") String key,@RequestBody byte[] body){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(service.write(key,body));}
    @PostMapping("/business-query") public ResponseEntity<byte[]> query(@RequestHeader("X-Field-Key") String key,@RequestBody byte[] body){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(service.query(key,body));}
    @PostMapping({"/create","/line","/lease","/query"}) public ResponseEntity<byte[]> kernel(@RequestHeader("X-Field-Key") String key,@RequestBody byte[] body,jakarta.servlet.http.HttpServletRequest request){String route=request.getRequestURI().substring(request.getRequestURI().lastIndexOf('/')+1);return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(kernel.field(key,route.equals("create")?"createWork":route,body));}

    @PostMapping("/business-snapshot-v2") public ResponseEntity<byte[]> snapshotV2(@RequestHeader("X-Field-Key") String key,@RequestBody byte[] body){return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(reads.fieldSnapshotV2(key,body));}

    @PostMapping({"/snapshot","/events","/list","/business-snapshot","/business-events"}) public ResponseEntity<byte[]> read(@RequestHeader("X-Field-Key") String key,@RequestBody byte[] body,jakarta.servlet.http.HttpServletRequest req){String route=req.getRequestURI().substring(req.getRequestURI().lastIndexOf('/')+1);boolean profile=route.startsWith("business-");return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(reads.field(key,profile?route.substring(9):route,profile,body));}

}
