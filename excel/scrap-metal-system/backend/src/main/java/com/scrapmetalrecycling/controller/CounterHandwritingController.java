package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.service.CounterDeviceService;
import com.scrapmetalrecycling.service.CounterHandwritingService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.UUID;

/** 設備資格で守る手書き読取り。操作員のJWTや共有鍵では利用できない。 */
@RestController
@RequestMapping("/counter-agent")
public class CounterHandwritingController {
    private final CounterDeviceService devices;
    private final CounterHandwritingService handwriting;

    public CounterHandwritingController(CounterDeviceService devices, CounterHandwritingService handwriting) {
        this.devices = devices;
        this.handwriting = handwriting;
    }

    public record Request(UUID sessionId, UUID requestId, String imageDataUrl) {}
    public record Response(UUID requestId, String text) {}

    @PostMapping("/handwriting-name")
    public Response recognize(HttpServletRequest http, @RequestBody Request body) {
        var device = devices.verify(http.getHeader("X-Counter-Key")).orElseThrow(() ->
                new ResponseStatusException(HttpStatus.UNAUTHORIZED, "受付端末の資格が無効です"));
        return new Response(body.requestId(), handwriting.recognize(body.sessionId(), device.id(), body.requestId(), body.imageDataUrl()));
    }
}
