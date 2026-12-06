package com.scrapmetalrecycling.controller;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.CounterStoredFrontDocumentService;
import com.scrapmetalrecycling.service.CurrentActorService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;
import java.util.UUID;

/** PC の操作員だけが今回の同人確認を行う。設備資格には開けない。 */
@RestController
@RequestMapping("/counter/sessions/{sessionId}/stored-front")
@RequireRole({"ADMIN","OPERATOR"})
@RequiredArgsConstructor
public class CounterStoredFrontDocumentController {
    private final CounterStoredFrontDocumentService documents;
    private final CurrentActorService actors;

    @GetMapping
    public ObjectNode qualification(HttpServletRequest http, @PathVariable UUID sessionId, @RequestParam String pcTabKey) {
        return documents.qualification(sessionId,pcTabKey,actors.requireActor(http));
    }
    /** 法人の司機直接署名（Q-21）: PC が選んだ司機の旧写しが使えるか */
    @GetMapping("/driver")
    public ObjectNode driverQualification(HttpServletRequest http, @PathVariable UUID sessionId, @RequestParam String pcTabKey) {
        return documents.driverQualification(sessionId,pcTabKey,actors.requireActor(http));
    }
    @PostMapping("/driver/adopt")
    public ObjectNode adoptDriver(HttpServletRequest http, @PathVariable UUID sessionId,
                                  @RequestBody CounterStoredFrontDocumentService.DriverAdoption body) {
        return documents.adoptDriver(sessionId,body,actors.requireActor(http));
    }
    @PostMapping("/adopt")
    public ObjectNode adopt(HttpServletRequest http, @PathVariable UUID sessionId,
                            @RequestBody CounterStoredFrontDocumentService.Adoption body) {
        return documents.adopt(sessionId,body,actors.requireActor(http));
    }
    /** 旧写しを採用した受付の車号を、PC で直した番号へ揃える（署名の前だけ）。揃えられないときは followed=false で何も変えない */
    @PutMapping("/plate-no")
    public ObjectNode followPlateNo(HttpServletRequest http, @PathVariable UUID sessionId,
                                    @RequestBody CounterStoredFrontDocumentService.PlateFollow body) {
        return documents.followPlateNo(sessionId,body,actors.requireActor(http));
    }
}
