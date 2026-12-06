package com.scrapmetalrecycling.controller;

import com.scrapmetalrecycling.config.RequireRole;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.HonninKakuninBulkService;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.Batch;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.DayFile;
import com.scrapmetalrecycling.service.HonninKakuninBulkService.Format;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.io.AbstractResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.stream.Collectors;

/**
 * 本人確認書をまとめて落とす（大王 2026-11-18）。<b>管理者のみ</b> —— 1 枚刷り（{@link HonninKakuninController}）は
 * 操作員も刷れるが、期間ぶんをまとめて店の外へ持ち出せる口は管理者に限る（菜单・路由・この注解の三層）。
 *
 * <p>入口は法定台帳の頁（{@code /legal-ledger}）。生年月日・証件の写しが載るので、応答はキャッシュさせない。</p>
 */
@RestController
@RequestMapping("/legal-ledger/honnin-bulk")
@RequireRole("ADMIN")
public class HonninKakuninBulkController {

    /** 実際に入れた枚数。画面は「74 件」を計画の数ではなくこれで言う */
    public static final String HEADER_COUNT = "X-Honnin-Count";
    /** 紙を作れず入れられなかった伝票の番号（カンマ区切り）。無ければヘッダごと出さない */
    public static final String HEADER_SKIPPED = "X-Honnin-Skipped";

    private final HonninKakuninBulkService bulk;
    private final CurrentActorService actors;

    public HonninKakuninBulkController(HonninKakuninBulkService bulk, CurrentActorService actors) {
        this.bulk = bulk;
        this.actors = actors;
    }

    /** 期間の日ごとの件数（0 件の日も 1 行）と、出さない行の内訳 */
    @GetMapping("/plan")
    public ResponseEntity<HonninKakuninBulkService.Plan> plan(@RequestParam String from, @RequestParam String to) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(bulk.plan(date(from), date(to)));
    }

    /**
     * 1 日分のファイル。作るたびに 1 枚ごとの監査が残るので GET にしない（先読み・再送で監査が増えないように）。
     *
     * @param batchId 画面が 1 回のまとめ落としごとに振る UUID。やり直しは同じ値で呼ぶ（記録が 1 行にまとまる）
     * @param from    その回の期間（記録に出すためだけ）
     * @param files   その回の予定ファイル数（記録の「済 N/M」の M）
     */
    @PostMapping("/day")
    public ResponseEntity<Resource> day(HttpServletRequest http,
                                        @RequestParam String date, @RequestParam String format,
                                        @RequestParam String batchId, @RequestParam String from,
                                        @RequestParam String to, @RequestParam int files) throws IOException {
        CurrentActor actor = actors.requireActor(http);
        Format f = Format.of(format);
        DayFile built = bulk.buildDay(date(date), f, new Batch(batchId, date(from), date(to), files), actor);
        ResponseEntity.BodyBuilder res = ResponseEntity.ok()
                .contentType(f == Format.PDF ? MediaType.APPLICATION_PDF : MediaType.parseMediaType("application/zip"))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(built.fileName(), StandardCharsets.UTF_8).build().toString())
                .header(HEADER_COUNT, String.valueOf(built.count()))
                .cacheControl(CacheControl.noStore());
        List<Integer> skipped = built.skippedSlipNos();
        if (!skipped.isEmpty()) {
            res.header(HEADER_SKIPPED, skipped.stream().map(String::valueOf).collect(Collectors.joining(",")));
        }
        return res.body(new DeleteAfterRead(built.file()));
    }

    /** これまでに落とした記録（新しい順）。先頭の 1 行が「前回は○○まで」になる */
    @GetMapping("/history")
    public ResponseEntity<List<HonninKakuninBulkService.HistoryRow>> history() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(bulk.history());
    }

    private static LocalDate date(String raw) {
        try {
            return LocalDate.parse(raw.trim());
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException("日付は YYYY-MM-DD で指定してください");
        }
    }

    /**
     * 一時ファイルを流し、<b>流し終えたら（途中で切れても）消す</b>。写しの載ったファイルをサーバーに残さない。
     * 大きさを先に控えるのは、流す途中で {@code contentLength()} を聞かれてもファイルを読み直さないため。
     */
    static final class DeleteAfterRead extends AbstractResource {
        private final Path file;
        private final long size;

        DeleteAfterRead(Path file) throws IOException {
            this.file = file;
            this.size = Files.size(file);
        }

        @Override
        public InputStream getInputStream() throws IOException {
            return new FilterInputStream(Files.newInputStream(file)) {
                @Override
                public void close() throws IOException {
                    try {
                        super.close();
                    } finally {
                        HonninKakuninBulkService.deleteQuietly(file);
                    }
                }
            };
        }

        @Override
        public long contentLength() { return size; }

        @Override
        public boolean exists() { return true; }

        @Override
        public String getDescription() { return "本人確認書まとめ落としの一時ファイル"; }
    }
}
