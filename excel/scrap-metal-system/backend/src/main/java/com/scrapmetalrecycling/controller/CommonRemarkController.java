package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.entity.CommonRemark;
import com.scrapmetalrecycling.service.CommonRemarkService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/remarks")
@RequiredArgsConstructor
public class CommonRemarkController {

    private final CommonRemarkService commonRemarkService;

    @GetMapping
    public ResponseEntity<List<CommonRemark>> getAll() {
        return ResponseEntity.ok(commonRemarkService.getAll());
    }

    @GetMapping("/top")
    public ResponseEntity<List<CommonRemark>> getTopN(@RequestParam(defaultValue = "5") int limit) {
        return ResponseEntity.ok(commonRemarkService.getTopN(limit));
    }

    @PostMapping
    public ResponseEntity<CommonRemark> create(@RequestBody Map<String, String> body) {
        String text = body.get("text");
        if (text == null || text.isBlank()) {
            return ResponseEntity.badRequest().build();
        }
        return ResponseEntity.status(HttpStatus.CREATED).body(commonRemarkService.create(text));
    }

    @PutMapping("/{id}")
    public ResponseEntity<CommonRemark> update(@PathVariable Long id, @RequestBody Map<String, String> body) {
        String text = body.get("text");
        return ResponseEntity.ok(commonRemarkService.update(id, text));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id) {
        commonRemarkService.delete(id);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/use")
    public ResponseEntity<CommonRemark> recordUse(@PathVariable Long id) {
        return ResponseEntity.ok(commonRemarkService.recordUse(id));
    }
}
