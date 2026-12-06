package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.TempWeighSlipRequest;
import com.scrapmetalrecycling.dto.TempWeighSlipView;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.TempWeighSlipPdfService;
import com.scrapmetalrecycling.service.TempWeighSlipService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;

/**
 * 一時計量票（正式な伝票ではない計量の紙・大王 2026-10-05）。正式伝票・現金・台帳には触れない。
 *
 * <p>権限は {@code @RequireRole}（粗い門）に加えて、<b>DB の現在の role</b> を
 * {@link CurrentActorService#requireActor} で確かめる（JWT の role 声明は最長 24 時間古いことがある）。
 * 操作員の ID・名前は常にそこから取り、リクエスト本文のものは受け付けない。</p>
 *
 * <p>🔴 印刷回数は <b>POST /print だけ</b>が増やす。GET のプレビュー・先読み・再読込では数えない。</p>
 */
@RestController
@RequestMapping("/temp-slips")
@RequireRole({"ADMIN", "OPERATOR"})
public class TempWeighSlipController {

    private final TempWeighSlipService service;
    private final TempWeighSlipPdfService pdf;
    private final CurrentActorService actors;

    public TempWeighSlipController(TempWeighSlipService service, TempWeighSlipPdfService pdf, CurrentActorService actors) {
        this.service = service;
        this.pdf = pdf;
        this.actors = actors;
    }

    public record LinkRequest(Long slipId, Boolean manual) {
    }

    public record VoidRequest(String reason) {
    }

    private CurrentActor actor(HttpServletRequest http) {
        return service.requireOperator(actors.requireActor(http));
    }

    /** 同じ鍵の再送は 200（元の番号を返す）、新規は 201 */
    @PostMapping
    public ResponseEntity<TempWeighSlipService.Issued> issue(@RequestBody TempWeighSlipRequest body, HttpServletRequest http) {
        TempWeighSlipService.Issued issued = service.issue(actor(http), body);
        return ResponseEntity.status(issued.replay() ? HttpStatus.OK : HttpStatus.CREATED).body(issued);
    }

    @GetMapping
    public ResponseEntity<TempWeighSlipService.Page> list(@RequestParam(required = false) String status,
                                                          @RequestParam(defaultValue = "1") int page,
                                                          @RequestParam(defaultValue = "20") int size,
                                                          HttpServletRequest http) {
        return ResponseEntity.ok(service.list(actor(http), status, page, size));
    }

    @GetMapping("/{id}")
    public ResponseEntity<TempWeighSlipView> get(@PathVariable long id, HttpServletRequest http) {
        return ResponseEntity.ok(service.get(actor(http), id));
    }

    /** 印刷用 PDF。ここで初めて印刷回数が増える（PDF を作れた後に） */
    @PostMapping("/{id}/print")
    public ResponseEntity<byte[]> print(@PathVariable long id, HttpServletRequest http) {
        CurrentActor a = actor(http);
        TempWeighSlipService.PrintMaterial m = service.material(a, id);
        byte[] bytes = pdf.render(m.tempNo(), m.payload(), m.issuedAt());
        service.recordPrinted(a, id);
        return pdfResponse(m.tempNo(), bytes);
    }

    /** プレビュー専用。<b>回数を増やさない</b> */
    @GetMapping("/{id}/pdf")
    public ResponseEntity<byte[]> preview(@PathVariable long id, HttpServletRequest http) {
        TempWeighSlipService.PrintMaterial m = service.material(actor(http), id);
        return pdfResponse(m.tempNo(), pdf.render(m.tempNo(), m.payload(), m.issuedAt()));
    }

    /** 正式な開単が保存できた後の関連づけ（冪等）。{@code manual=true} は手での転記済み（同じ検証を通る） */
    @PostMapping("/{id}/link")
    public ResponseEntity<TempWeighSlipView> link(@PathVariable long id, @RequestBody LinkRequest body, HttpServletRequest http) {
        if (body == null || body.slipId() == null) throw new IllegalArgumentException("slipId が必要です");
        return ResponseEntity.ok(service.link(actor(http), id, body.slipId(), Boolean.TRUE.equals(body.manual())));
    }

    @PostMapping("/{id}/void")
    public ResponseEntity<TempWeighSlipView> voidSlip(@PathVariable long id, @RequestBody VoidRequest body, HttpServletRequest http) {
        return ResponseEntity.ok(service.voidSlip(actor(http), id, body == null ? null : body.reason()));
    }

    private static ResponseEntity<byte[]> pdfResponse(int tempNo, byte[] bytes) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_PDF);
        headers.setCacheControl(CacheControl.noStore());
        headers.set("X-PDF-Source", "TEMP_SLIP");
        // HTTP ヘッダは日本語を入れない（「仮No.」は付けず番号だけ）
        headers.set("X-Temp-No", TempWeighSlipService.numberOnly(tempNo));
        headers.setContentDisposition(ContentDisposition.attachment()
                .filename("一時計量票_" + TempWeighSlipService.numberOnly(tempNo) + ".pdf", StandardCharsets.UTF_8).build());
        return new ResponseEntity<>(bytes, headers, HttpStatus.OK);
    }
}
