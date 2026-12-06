package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.CashBusinessContext;
import com.scrapmetalrecycling.service.CashBusinessContextService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/cash-control")
public class CashBusinessContextController {
    private final CashBusinessContextService contexts;

    public CashBusinessContextController(CashBusinessContextService contexts) {
        this.contexts = contexts;
    }

    @GetMapping("/business-context")
    public CashBusinessContext get(HttpServletRequest request) {
        return contexts.get(request);
    }
}
