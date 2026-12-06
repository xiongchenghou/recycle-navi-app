package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.dto.PrintResultRequest;
import com.scrapmetalrecycling.dto.PrintTaskDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.SlipContinuationService;
import com.scrapmetalrecycling.service.SlipPrintService;
import com.scrapmetalrecycling.util.PdfFilenameUtil;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 印刷スナップショット・印刷ログ・印刷タスクAPI（F3）。
 *
 * JWT必須（既存の /slips/{id}/pdf と同じ扱い — ロール制限なし）。
 * 既存の GET /slips/{id}/pdf（ライブプレビュー）は変更しない。
 * 状態機の権威は従来どおり PATCH /slips/{id}/mark-printed。
 */
@RestController
@RequiredArgsConstructor
public class PrintController {

    private final SlipPrintService slipPrintService;
    private final SlipMapper slipMapper;
    private final SlipContinuationService continuation;

    private String operatorName(HttpServletRequest request) {
        return (String) request.getAttribute("operatorName");
    }

    /**
     * 印刷用PDF（スナップショット経由）。
     * reprint=false: スナップショットを（内容が変わっていれば）新規版として保存して描画。
     * reprint=true : 最新スナップショットから描画（生データは読まない。無ければ404）。
     */
    @GetMapping("/slips/{id}/print-pdf")
    public ResponseEntity<byte[]> printPdf(@PathVariable Long id,
            @RequestParam(defaultValue = "false") boolean reprint,
            HttpServletRequest request) {
        byte[] pdfBytes = slipPrintService.renderPrintPdf(id, reprint, operatorName(request));
        Slip slip = slipMapper.selectById(id);

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_PDF);
        headers.setContentDisposition(ContentDisposition.attachment()
                .filename(PdfFilenameUtil.slipFilename(slip, reprint), java.nio.charset.StandardCharsets.UTF_8)
                .build());
        return new ResponseEntity<>(pdfBytes, headers, HttpStatus.OK);
    }

    /**
     * 続き伝票の<b>束ごと</b>の印刷用 PDF（BOARD #34）—— 束の全枚（1/2・2/2…、作廃は除く）を紙の順に 1 つの PDF へ。
     * 各枚は {@link #printPdf} と同じ道（{@code renderPrintPdf}）で作るので、印刷スナップショットは<b>1 枚ずつ</b>積まれる。
     * 束でない伝票はその 1 枚だけ（{@link #printPdf} と同じ中身）。
     *
     * <p>🔴 2026-09-27 本番 JW-100109: 前端が 1 枚ずつ印刷していたため、Chrome が 2 回目の印刷画面を捨てて
     * <b>2/2 が刷られなかった</b>。印刷画面を 1 回にするため、束をここで 1 つにする。</p>
     *
     * <p>応答ヘッダ {@code X-Slip-Group-Ids} に刷った伝票の id を紙の順に返す（前端が印刷済みの報告を全枚へ出すため）。</p>
     */
    @GetMapping("/slips/{id}/print-pdf-group")
    public ResponseEntity<byte[]> printPdfGroup(@PathVariable Long id,
            @RequestParam(defaultValue = "false") boolean reprint,
            HttpServletRequest request) {
        SlipPrintService.GroupPdf group = slipPrintService.renderPrintGroupPdf(
                id, reprint, operatorName(request), continuation);
        List<Long> ids = group.slipIds();
        byte[] pdfBytes = group.pdf();
        Slip first = slipMapper.selectById(ids.getFirst());

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_PDF);
        headers.setContentDisposition(ContentDisposition.attachment()
                .filename(PdfFilenameUtil.slipFilename(first, reprint), java.nio.charset.StandardCharsets.UTF_8)
                .build());
        headers.add("X-Slip-Group-Ids", ids.stream().map(String::valueOf).collect(java.util.stream.Collectors.joining(",")));
        return new ResponseEntity<>(pdfBytes, headers, HttpStatus.OK);
    }

    /** 印刷結果の報告（ログ記録 + 失敗タスク積み上げ/成功時の自動完了） */
    @PostMapping("/slips/{id}/print-result")
    public ResponseEntity<Map<String, Object>> printResult(@PathVariable Long id,
            @RequestBody PrintResultRequest body,
            HttpServletRequest request) {
        return ResponseEntity.ok(slipPrintService.recordPrintResult(id, body, operatorName(request)));
    }

    /** 印刷タスク一覧（既定 FAILED、古い順） */
    @GetMapping("/print-tasks")
    public ResponseEntity<List<PrintTaskDTO>> listTasks(
            @RequestParam(required = false) String status) {
        return ResponseEntity.ok(slipPrintService.listTasks(status));
    }

    /** 印刷タスク件数（バッジのポーリング用） */
    @GetMapping("/print-tasks/count")
    public ResponseEntity<Map<String, Long>> countTasks(
            @RequestParam(required = false) String status) {
        return ResponseEntity.ok(Map.of("count", slipPrintService.countTasks(status)));
    }

    /** 印刷タスクの手動クローズ（理由必須） */
    @PostMapping("/print-tasks/{id}/close")
    public ResponseEntity<PrintTaskDTO> closeTask(@PathVariable Long id,
            @RequestBody Map<String, String> body,
            HttpServletRequest request) {
        String reason = body != null ? body.get("reason") : null;
        return ResponseEntity.ok(slipPrintService.closeTask(id, reason, operatorName(request)));
    }
}
