package com.scrapmetalrecycling.service.face;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 受付の顔の「いまどこまで進んだか」を PC の操作員に見せる（大王 2026-11-23「认不出来也要给 PC 反馈」）。
 *
 * <p>11-23 店で実測: iPad の前に立っても PC には何も出ず、撮れたのか・カメラが開かなかったのか誰にも分からなかった。
 * 隠形版は iPad の画面を変えないだけで、PC まで黙る理由は無い。そこで:</p>
 * <ul>
 *   <li>iPad は各段（開関を読んだ・撮り始めた・カメラが開かない・送れなかった・送った）を {@link #report} で知らせる。
 *       🔴 メモリだけ・受付ごとに最新の 1 件・{@link #TTL} で消える（顔は持たない。理由は英数の短い名前だけ）</li>
 *   <li>PC は {@link #view} を読む。🔴 読むだけ（照合し直さない・AWS に触れない）—— 既存の知らせの照合と二重にならない</li>
 * </ul>
 */
@Service
public class CounterFaceStatusService {
    static final Duration TTL = Duration.ofMinutes(30);

    /** iPad が知らせてよい段（これ以外は 400） */
    public static final Set<String> STAGES = Set.of(
            "READY",          // 開関を読んで「撮る」と分かった（＝新しい iPad の頁が動いている）
            "CHECK_FAILED",   // 開関を読めなかった
            "SHOOTING",       // 撮り始めた
            "CAMERA_FAILED",  // 前面カメラが開かなかった（detail＝ブラウザの例外名）
            "NO_FRAME",       // 開いたが絵が来なかった
            "UPLOAD_FAILED",  // 撮れたが送れなかった（detail＝HTTP の番号）
            "SENT");          // 送った

    public record IpadReport(String stage, String detail, LocalDateTime at) {}

    /**
     * PC が 2 秒ごとに読む。
     *
     * @param probe        この受付の 1 枚がサーバーに届いて生きている
     * @param checkResult  A の結果（今のお客様のものだけ。選び直し中は null）
     * @param checkReason  A の理由（NO_FACE / TWO_PEOPLE / ENGINE_ERROR / NO_CUSTOMER / OPTED_OUT など）
     * @param searchStatus C の状態（WAITING / FOUND / NONE / ERROR、C が切ってあれば OFF）
     */
    public record View(boolean on, boolean customerChosen, boolean probe, String checkResult, String checkReason,
                       String searchStatus, int searchCount, String ipadStage, String ipadDetail, LocalDateTime ipadAt) {
        static View off() {
            return new View(false, false, false, null, null, "OFF", 0, null, null, null);
        }
    }

    private final CounterFaceCheckService faces;
    private final CounterFaceSearchService search;
    private final Clock clock;
    private final Map<UUID, IpadReport> reports = new ConcurrentHashMap<>();

    @Autowired
    public CounterFaceStatusService(CounterFaceCheckService faces, CounterFaceSearchService search) {
        this(faces, search, Clock.system(JstBusinessDate.ZONE));
    }

    CounterFaceStatusService(CounterFaceCheckService faces, CounterFaceSearchService search, Clock clock) {
        this.faces = faces;
        this.search = search;
        this.clock = clock;
    }

    /** iPad から。段の名前が知らないものなら 400。detail は英数と記号 60 字まで（例外名・HTTP 番号だけ） */
    public void report(UUID sessionId, String stage, String detail) {
        if (sessionId == null || stage == null || !STAGES.contains(stage)) throw new IllegalArgumentException("段が不正です");
        prune();
        reports.put(sessionId, new IpadReport(stage, clean(detail), now()));
    }

    public View view(UUID sessionId, Long currentCustomerId) {
        if (!faces.active()) return View.off();
        IpadReport r = ipad(sessionId).orElse(null);
        Optional<CounterFaceCheckService.CheckRow> row = faces.row(sessionId)
                .filter(x -> Objects.equals(x.customerId(), currentCustomerId));
        CounterFaceSearchService.Peek s = search.peek(sessionId, currentCustomerId);
        return new View(true, currentCustomerId != null, faces.hasLiveProbe(sessionId),
                row.map(CounterFaceCheckService.CheckRow::result).orElse(null),
                row.map(CounterFaceCheckService.CheckRow::reason).orElse(null),
                s.status(), s.count(),
                r == null ? null : r.stage(), r == null ? null : r.detail(), r == null ? null : r.at());
    }

    Optional<IpadReport> ipad(UUID sessionId) {
        IpadReport r = reports.get(sessionId);
        if (r == null) return Optional.empty();
        if (r.at().isBefore(now().minus(TTL))) {
            reports.remove(sessionId);
            return Optional.empty();
        }
        return Optional.of(r);
    }

    private void prune() {
        LocalDateTime cut = now().minus(TTL);
        reports.values().removeIf(r -> r.at().isBefore(cut));
    }

    static String clean(String detail) {
        if (detail == null) return null;
        String s = detail.replaceAll("[^A-Za-z0-9_.:\\- ]", "");
        if (s.isBlank()) return null;
        return s.length() > 60 ? s.substring(0, 60) : s;
    }

    private LocalDateTime now() {
        return LocalDateTime.now(clock);
    }
}
