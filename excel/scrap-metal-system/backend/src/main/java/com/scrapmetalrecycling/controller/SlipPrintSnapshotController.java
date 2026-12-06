package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.SlipPrintSnapshotVersionDTO;
import com.scrapmetalrecycling.service.SlipPrintService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import java.nio.charset.StandardCharsets;
import java.util.List;

/** Same JWT access as the ordinary PDF endpoint; these routes never execute printing. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/slips/{id}/print-snapshots")
public class SlipPrintSnapshotController {
    private final SlipPrintService prints;

    @GetMapping
    public ResponseEntity<List<SlipPrintSnapshotVersionDTO>> versions(@PathVariable Long id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(prints.listPrintSnapshots(id));
    }

    @GetMapping("/{version}/pdf")
    public ResponseEntity<byte[]> pdf(@PathVariable Long id, @PathVariable Integer version) {
        var download = prints.renderSnapshotDownloadPdf(id, version);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_PDF);
        headers.setCacheControl(CacheControl.noStore());
        headers.set("X-PDF-Source", download.source());
        headers.set("X-PDF-Snapshot-Version", download.snapshotVersion().toString());
        headers.setContentDisposition(ContentDisposition.attachment().filename(download.filename(), StandardCharsets.UTF_8).build());
        return new ResponseEntity<>(download.pdf(), headers, HttpStatus.OK);
    }
}
