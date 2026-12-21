package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.mapper.CounterUxEventRepository;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * OCR 平板の使用統計（大王 2026-10-18「就好像 google 广告分析一下，过段时间根据数据的沉淀，才知道后面如何优化」）。
 *
 * <p>端末は「どの頁に何秒いたか・どの釦を押したか・どの欄を直したか・どこで止められたか・どこで超時／取消になったか」
 * だけを束で送る。🔴 <b>客の資料は 1 字も受けない</b>: 頁名・控件名は {@link CounterUxVocabulary} の列挙に在る語だけ、
 * 版は小文字の機械の語（{@link #MACHINE_WORD}）に限り、外れた事象は<b>その事象ごと黙って捨てる</b>（直して入れない）。
 * 列挙に無い語は形が正しくても通らないので、ローマ字の氏名・区切りつきの電話も入り得ない。</p>
 *
 * <p>受け口は営業を止めない側: 端末は失敗を握りつぶし、ここも 1 件が悪くても束の残りは受ける。</p>
 */
@Service
public class CounterUxEventService {

    /** 頁名・控件名・版に許す形。英小文字で始まり、英小文字・数字・{@code _ . : -}、48 字まで */
    static final Pattern MACHINE_WORD = Pattern.compile("^[a-z][a-z0-9_.:-]{0,47}$");
    /** 数字だけが長く続く語は番号（電話・証件）かもしれないので受けない */
    private static final Pattern DIGIT_RUN = Pattern.compile("[0-9]{5,}");
    static final Set<String> TYPES = Set.of(
            "PAGE_ENTER", "PAGE_LEAVE", "TAP", "BACK", "CALL_STAFF", "FIELD_EDIT", "VALIDATION_BLOCK", "TIMEOUT", "CANCEL",
            "VOICE", "API");
    static final int MAX_BATCH = 200;
    /** 1 頁の停留の上限。受付の無操作の期限（既定 3 分）を延ばし続けても 1 時間は越えない */
    static final int MAX_DWELL_MS = 3_600_000;
    /** 接口 1 回の待ちの上限（10 分）。平板の待ちは長くても 35 秒で切れるので、これを越えるのは端末の休止の跨ぎ */
    static final int MAX_API_MS = 600_000;
    /** 端末の時計がこれ以上ずれていたら受け取った時刻で書く */
    static final long MAX_SKEW_MS = 10 * 60 * 1000L;
    static final String UNKNOWN_VERSION = "unknown";
    /** 集計の期間の上限（日）。1 年分でも数十万行で、索引の範囲走査で足りる */
    static final int MAX_RANGE_DAYS = 400;

    private final CounterUxEventRepository repo;
    private final Clock clock;

    @Autowired
    public CounterUxEventService(CounterUxEventRepository repo) {
        this(repo, Clock.system(JstBusinessDate.ZONE));
    }

    CounterUxEventService(CounterUxEventRepository repo, Clock clock) {
        this.repo = repo;
        this.clock = clock;
    }

    /**
     * {@code serverMs}・{@code httpStatus} は事象 API だけが持つ（無感監視 第 4 歩）。旧い端末は送らない（null）。
     */
    public record EventIn(UUID eventUid, UUID sessionId, String type, String page, String control, Integer dwellMs,
                          Long clientTs, Integer serverMs, Integer httpStatus) { }

    public record BatchIn(String appVersion, List<EventIn> events) { }

    public record Accepted(int accepted, int dropped) { }

    public record StatsOut(LocalDate from, LocalDate to, boolean includeTest,
                           List<CounterUxEventRepository.PageStat> pages,
                           List<CounterUxEventRepository.ControlStat> controls,
                           List<CounterUxEventRepository.TrendPoint> daily,
                           List<CounterUxEventRepository.TrendPoint> weekly,
                           /** 期間全体の 1 行（bucket は null）。記録が無ければ 0 件の行 */
                           CounterUxEventRepository.TrendPoint total,
                           /** 完了しなかった受付の来源 × 止まった頁（D1「なぜやり直したか」）。無ければ空 */
                           List<CounterUxEventRepository.RestartStat> restarts,
                           /** 日ごとの口コミのお願い（④b-2）。記録の無い日は行が無い */
                           List<CounterUxEventRepository.ReviewDay> reviewDaily,
                           /** 明細を見る時間と確認後の待ち（全体・初めて・2 回目以降・大王 12-21）。確認した受付が無ければ空 */
                           List<CounterUxEventRepository.PhaseStat> phases) { }

    public Accepted append(UUID deviceId, String appVersion, List<EventIn> events) {
        if (events == null || events.isEmpty()) return new Accepted(0, 0);
        String version = isMachineWord(appVersion) ? appVersion : UNKNOWN_VERSION;
        long nowMs = clock.millis();
        LocalDateTime received = toJst(nowMs);
        List<CounterUxEventRepository.Row> rows = new ArrayList<>();
        int dropped = Math.max(0, events.size() - MAX_BATCH);
        for (EventIn e : events.subList(0, Math.min(events.size(), MAX_BATCH))) {
            CounterUxEventRepository.Row row = toRow(deviceId, version, e, nowMs, received);
            if (row == null) dropped++;
            else rows.add(row);
        }
        int inserted = rows.isEmpty() ? 0 : repo.insertAll(rows);
        return new Accepted(inserted, dropped);
    }

    private CounterUxEventRepository.Row toRow(UUID deviceId, String version, EventIn e, long nowMs,
                                               LocalDateTime received) {
        if (e == null || e.eventUid() == null || e.clientTs() == null) return null;
        if (e.type() == null || !TYPES.contains(e.type())) return null;
        // 🔴 形だけでなく語彙（列挙の白名単）に在る名前だけ（#930 審査）。形の検査は二重の護りとして残す
        if (!isMachineWord(e.page()) || !CounterUxVocabulary.PAGES.contains(e.page())) return null;
        boolean voice = "VOICE".equals(e.type());
        if ("API".equals(e.type())) {
            // 接口の名前（白名単）と待った全体の ms は必ず要る。サーバーの ms・状態は範囲外なら値だけ落とす
            if (!isMachineWord(e.control()) || !CounterUxVocabulary.API_CONTROLS.contains(e.control())) return null;
            if (e.dwellMs() == null || e.dwellMs() < 0 || e.dwellMs() > MAX_API_MS) return null;
            Integer srv = e.serverMs() != null && e.serverMs() >= 0 && e.serverMs() <= MAX_API_MS ? e.serverMs() : null;
            Integer status = e.httpStatus() != null && e.httpStatus() >= 0 && e.httpStatus() <= 599 ? e.httpStatus() : null;
            long ts = Math.abs(e.clientTs() - nowMs) > MAX_SKEW_MS ? nowMs : e.clientTs();
            return new CounterUxEventRepository.Row(e.eventUid(), deviceId, e.sessionId(), e.type(), e.page(),
                    e.control(), e.dwellMs(), version, e.clientTs(), toJst(ts), received, srv, status);
        }
        if (voice) {
            // 声は「句.言語.結果」の掛け合わせだけ。控件名の無い声・ふつうの控件名を名乗る声は捨てる
            if (!isMachineWord(e.control()) || !CounterUxVocabulary.VOICE_CONTROLS.contains(e.control())) return null;
        } else if (e.control() != null
                && (!isMachineWord(e.control()) || !CounterUxVocabulary.CONTROLS.contains(e.control()))) return null;
        boolean leave = "PAGE_LEAVE".equals(e.type());
        if (leave && (e.dwellMs() == null || e.dwellMs() < 0 || e.dwellMs() > MAX_DWELL_MS)) return null;
        // 声の長さ（鳴るまで／鳴った ms）は任意。範囲外は長さだけ落として事象は残す
        boolean voiceMs = voice && e.dwellMs() != null && e.dwellMs() >= 0 && e.dwellMs() <= MAX_DWELL_MS;
        // スロットが画面に出ていた長さ（移行なしで持つため TAP に載せる）。これ以外の TAP の長さは今までどおり捨てる
        boolean slotMs = "TAP".equals(e.type()) && CounterUxVocabulary.SLOT_HIDDEN_CONTROL.equals(e.control())
                && e.dwellMs() != null && e.dwellMs() >= 0 && e.dwellMs() <= MAX_DWELL_MS;
        Integer dwell = leave || voiceMs || slotMs ? e.dwellMs() : null;
        long ts = Math.abs(e.clientTs() - nowMs) > MAX_SKEW_MS ? nowMs : e.clientTs();
        return new CounterUxEventRepository.Row(e.eventUid(), deviceId, e.sessionId(), e.type(), e.page(),
                e.control(), dwell, version, e.clientTs(), toJst(ts), received, null, null);
    }

    static boolean isMachineWord(String s) {
        return s != null && MACHINE_WORD.matcher(s).matches() && !DIGIT_RUN.matcher(s).find();
    }

    private static LocalDateTime toJst(long epochMs) {
        return LocalDateTime.ofInstant(Instant.ofEpochMilli(epochMs), JstBusinessDate.ZONE);
    }

    /** 看板の 1 画面分。期間は JST の日で両端を含む（{@code [from 00:00, to+1 00:00)}） */
    public StatsOut stats(LocalDate from, LocalDate to, boolean includeTest) {
        LocalDate today = LocalDate.now(clock);
        LocalDate t = to == null ? today : to;
        LocalDate f = from == null ? t.minusDays(13) : from;
        if (f.isAfter(t)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "開始日が終了日より後です");
        if (f.plusDays(MAX_RANGE_DAYS).isBefore(t)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "期間は " + MAX_RANGE_DAYS + " 日までです");
        }
        LocalDateTime start = f.atStartOfDay();
        LocalDateTime end = t.plusDays(1).atStartOfDay();
        return new StatsOut(f, t, includeTest,
                repo.pageStats(start, end, includeTest),
                repo.controlStats(start, end, includeTest),
                repo.trend(start, end, includeTest, CounterUxEventRepository.Bucket.DAY),
                repo.trend(start, end, includeTest, CounterUxEventRepository.Bucket.WEEK),
                repo.trend(start, end, includeTest, CounterUxEventRepository.Bucket.ALL).stream().findFirst()
                        .orElse(new CounterUxEventRepository.TrendPoint(null, 0, 0, 0, null, 0, 0)),
                repo.restartStats(start, end, includeTest),
                repo.reviewDaily(start, end, includeTest),
                repo.phaseStats(start, end, includeTest));
    }

    public List<CounterUxEventRepository.VersionSeen> versions() {
        return repo.versions(50);
    }
}
