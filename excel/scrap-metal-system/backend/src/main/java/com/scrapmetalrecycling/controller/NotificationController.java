package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.NotificationService;
import com.scrapmetalrecycling.service.PdfService;
import com.scrapmetalrecycling.util.PdfFilenameUtil;
import lombok.RequiredArgsConstructor;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequiredArgsConstructor
public class NotificationController {

    private final NotificationService notificationService;
    private final PdfService pdfService;
    private final SlipMapper slipMapper;

    /**
     * いま生きている通知チャネルを返す。
     *
     * <p><b>開単画面の「実行オプション」はこれを読んで、使っていないチャネルを
     * そもそも出さない</b>（大王の裁定 2026-08-08:「設定で OFF のチャネルは行ごと消す」）。
     * 以前は画面側が 5 つのトグルをべた書きしていて設定を見ておらず、
     * LINE を設定で切っても画面は ON のまま、押すと
     * {@code SlipService.executeActions} が {@code "disabled"} を返して何も起きない —
     * <b>送ったつもりになる</b>状態だった。</p>
     *
     * <p>⚠️ <b>チャネルを足したらここにも足すこと。</b> V34 で Slack を入れたとき
     * ここが取り残され、前端は Slack が有効かどうかを問い合わせる手段が無かった。
     * 判定の出どころは {@code NotificationService}（＝DB 設定行 → 無ければ env）に
     * 一本化されているので、ここは素通しにする。</p>
     *
     * <p>秘密は 1 つも返さない（webhook URL・トークンは含めない）ので、
     * ロール制限は掛けない — 開単は OPERATOR がする仕事。</p>
     */
    @GetMapping("/notifications/status")
    public Map<String, Boolean> getNotificationStatus() {
        return Map.of(
            "emailEnabled", notificationService.isEmailEnabled(),
            "lineEnabled", notificationService.isLineEnabled(),
            "slackEnabled", notificationService.isSlackEnabled()
        );
    }

    /**
     * 伝票PDFダウンロード
     */
    @GetMapping("/slips/{id}/pdf")
    public ResponseEntity<byte[]> downloadSlipPdf(@PathVariable Long id) {
        byte[] pdfBytes = pdfService.generateSlipPdf(id);
        Slip slip = slipMapper.selectById(id);

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_PDF);
        headers.setContentDisposition(
            ContentDisposition.attachment()
                .filename(PdfFilenameUtil.slipFilename(slip), java.nio.charset.StandardCharsets.UTF_8)
                .build()
        );

        return new ResponseEntity<>(pdfBytes, headers, HttpStatus.OK);
    }
}
