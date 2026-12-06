package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.BillingRuleDTO;
import com.scrapmetalrecycling.service.BillingRuleService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/billing-rules")
@RequiredArgsConstructor
public class BillingRuleController {

    private final BillingRuleService billingRuleService;

    @GetMapping
    public ResponseEntity<List<BillingRuleDTO>> getByCustomer(@RequestParam Long customerId) {
        return ResponseEntity.ok(billingRuleService.getByCustomerId(customerId));
    }

    @PostMapping
    public ResponseEntity<BillingRuleDTO> create(@RequestBody BillingRuleDTO dto) {
        return ResponseEntity.status(HttpStatus.CREATED).body(billingRuleService.create(dto));
    }

    @PutMapping("/{id}")
    public ResponseEntity<BillingRuleDTO> update(@PathVariable Long id, @RequestBody BillingRuleDTO dto) {
        return ResponseEntity.ok(billingRuleService.update(id, dto));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id) {
        billingRuleService.delete(id);
        return ResponseEntity.noContent().build();
    }
}
