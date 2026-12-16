package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.HonninKakuninBulkService;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.DayFile;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.Format;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.SelectBatch;
import com.scrapmetalrecycling.service.HonninKakuninSearchService;
import com.scrapmetalrecycling.service.HonninSearchAuditService;
import com.scrapmetalrecycling.service.HonninTotalsService;
import com.scrapmetalrecycling.service.HonninTotalsXlsx;
import com.scrapmetalrecycling.util.JstBusinessDate;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.List;
import java.util.stream.Collectors;

/**
 * 本人確認書を「探して選ぶ」（大王 2026-11-21）。<b>管理者のみ</b>（菜单・路由・この注解の三層。入口は法定台帳の頁）。
 *
 * <p>探すのも POST にする: 電話・生年月日・証明書の番号を URL（アクセスログ・ブラウザの履歴）に載せないため。
 * 生年月日・電話が返るので応答はキャッシュさせない。</p>
 */
@RestController
@RequestMapping("/legal-ledger/honnin-search")
@RequireRole("ADMIN")
public class HonninKakuninSearchController {

    private final HonninKakuninSearchService search;
    private final HonninKakuninBulkService bulk;
    private final HonninTotalsService totals;
    private final HonninSearchAuditService audit;
    private final CurrentActorService actors;

    public HonninKakuninSearchController(HonninKakuninSearchService search, HonninKakuninBulkService bulk,
                                         HonninTotalsService totals, HonninSearchAuditService audit, CurrentActorService actors) {
        this.search = search;
        this.bulk = bulk;
        this.totals = totals;
        this.audit = audit;
        this.actors = actors;
    }

    /** 探す。返した後に「誰が・いつ・条件の種類・件数」を監査へ（値は書かない・書けなくても返す） */
    @PostMapping
    public ResponseEntity<HonninKakuninSearchService.Result> search(HttpServletRequest http,
                                                                   @RequestBody HonninKakuninSearchService.Criteria criteria) {
        CurrentActor actor = actors.requireActor(http);
        HonninKakuninSearchService.Result result = search.search(criteria);
        audit.record(actor.operatorId(), result.fields(), result.total());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
    }

    /** 選んだ伝票（60 件まで）を 1 ファイルにする。紙ごとに監査が残るので、先読みされない POST */
    public record FileRequest(List<Long> slipIds, String format, String batchId, int part, int parts) {}

    @PostMapping("/file")
    public ResponseEntity<Resource> file(HttpServletRequest http, @RequestBody FileRequest req) throws IOException {
        CurrentActor actor = actors.requireActor(http);
        Format f = Format.of(req.format());
        DayFile built = bulk.buildSelected(req.slipIds(), f, new SelectBatch(req.batchId(), req.part(), req.parts()), actor);
        ResponseEntity.BodyBuilder res = ResponseEntity.ok()
                .contentType(f == Format.PDF ? MediaType.APPLICATION_PDF : MediaType.parseMediaType("application/zip"))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(built.fileName(), StandardCharsets.UTF_8).build().toString())
                .header(HonninKakuninBulkController.HEADER_COUNT, String.valueOf(built.count()))
                .cacheControl(CacheControl.noStore());
        if (!built.skippedSlipNos().isEmpty()) {
            res.header(HonninKakuninBulkController.HEADER_SKIPPED,
                    built.skippedSlipNos().stream().map(String::valueOf).collect(Collectors.joining(",")));
        }
        return res.body(new HonninKakuninBulkController.DeleteAfterRead(built.file()));
    }

    /** {@code name} は表の見出しに書く、画面で選んだ人の名前（全部の伝票なら無し） */
    public record TotalsRequest(List<Long> slipIds, String name) {}

    /** 見えている伝票の合計。探した時に監査へ書いてあるので、ここでは書かない */
    @PostMapping("/totals")
    public ResponseEntity<HonninTotalsService.Totals> totals(HttpServletRequest http, @RequestBody TotalsRequest req) {
        actors.requireActor(http);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(totals.of(req.slipIds()));
    }

    /** 同じ合計を Excel で。名前と取引の一覧が外へ出るので、誰が・何件かを監査へ書く */
    @PostMapping("/totals/file")
    public ResponseEntity<byte[]> totalsFile(HttpServletRequest http, @RequestBody TotalsRequest req) {
        CurrentActor actor = actors.requireActor(http);
        HonninTotalsService.Totals t = totals.of(req.slipIds());
        byte[] xlsx = HonninTotalsXlsx.of(t, req.name(), LocalDateTime.now(JstBusinessDate.ZONE));
        audit.record(actor.operatorId(), List.of("TOTALS_FILE"), t.count());
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(HonninTotalsXlsx.fileName(t, req.name()), StandardCharsets.UTF_8).build().toString())
                .cacheControl(CacheControl.noStore()).body(xlsx);
    }
}
