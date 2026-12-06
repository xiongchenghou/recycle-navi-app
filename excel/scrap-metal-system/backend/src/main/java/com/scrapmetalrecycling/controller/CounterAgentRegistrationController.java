package com.scrapmetalrecycling.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterPartyRegistrationService;
import com.scrapmetalrecycling.dto.CustomerDocumentResolution;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import java.util.UUID;

@RestController
@RequestMapping("/counter-agent/registration")
@RequiredArgsConstructor
public class CounterAgentRegistrationController {
    private final CounterDeviceService devices;
    private final CounterPartyRegistrationService registration;
    public record SelectRequest(UUID sessionId,CounterPartyRegistrationService.Selection selection,String operatorDocumentChoiceVersion) {
        public SelectRequest(UUID sessionId,CounterPartyRegistrationService.Selection selection) {this(sessionId,selection,null);}
    }
    public record ConfirmRequest(UUID sessionId,JsonNode declared,String operatorDocumentChoiceVersion) {
        public ConfirmRequest(UUID sessionId,JsonNode declared) {this(sessionId,declared,null);}
    }
    private UUID device(HttpServletRequest http) {
        return devices.verify(http.getHeader("X-Counter-Key"))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "受付端末の資格が無効です")).id();
    }
    @GetMapping
    public CounterPartyRegistrationService.State state(HttpServletRequest http, @RequestParam UUID sessionId) {
        return registration.state(sessionId, device(http));
    }
    @PostMapping("/select")
    public CounterPartyRegistrationService.State select(HttpServletRequest http, @RequestBody SelectRequest body) {
        return registration.select(body.sessionId(),device(http),body.selection(),body.operatorDocumentChoiceVersion());
    }
    @PostMapping("/confirm")
    public CounterPartyRegistrationService.State confirm(HttpServletRequest http, @RequestBody ConfirmRequest body) {
        return registration.confirm(body.sessionId(),device(http),body.declared(),body.operatorDocumentChoiceVersion());
    }
    @PostMapping("/resolve-document")
    public CustomerDocumentResolution resolveDocument(HttpServletRequest http, @RequestBody CustomerDocumentResolution.Request body) {
        return registration.resolveDocument(device(http),body);
    }
}
