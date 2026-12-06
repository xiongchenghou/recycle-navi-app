package com.scrapmetalrecycling.controller;
import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.service.SlipAgentPrintJobService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
/** ブラウザJWT側。scanner-agent/jobs配下へ置かない。 */
@RestController
@RequestMapping("/slips")
@RequiredArgsConstructor
@RequireRole({"ADMIN", "OPERATOR"})
public class SlipAgentPrintController {
    private final SlipAgentPrintJobService jobs;
    public record Request(Boolean reprint, String requestKey, String expectedDetailsRevision) {}
    @PostMapping("/{slipId}/agent-print")
    public ResponseEntity<SlipAgentPrintJobService.JobView> request(@PathVariable long slipId,
            @RequestBody Request body, HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(jobs.request(slipId, Boolean.TRUE.equals(body.reprint()),
                body.requestKey(), body.expectedDetailsRevision(), (String) request.getAttribute("operatorName")));
    }
    @GetMapping("/{slipId}/agent-print/{jobId}")
    public ResponseEntity<SlipAgentPrintJobService.JobView> status(@PathVariable long slipId, @PathVariable long jobId) {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(jobs.find(slipId, jobId));
    }
}
