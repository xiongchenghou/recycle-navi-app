package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.RegisteredTerminalService.CodeKind;
import com.scrapmetalrecycling.service.RegisteredTerminalService.IssuedCode;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 開単頁の帯「営業中なのに使える OCR 端末が無い」（大王 2026-10-20 問答卡・D 窓 草稿 v2 ①〜⑥）。
 *
 * <ul>
 *   <li>営業の回が開いていて、つながっている OCR 端末（登録端末＋今日だけ）が 0 台なら、帯に<b>今日のコード</b>を出す</li>
 *   <li>🔴 コードは 10-19 の固定端末登録の 6 桁そのもの（1 回きり・10 分）。<b>同じ権限の PC には同じ番号</b>を返し、
 *       使われる・取り消される・期限まで {@value #RENEW_BEFORE_SECONDS} 秒を切ると次に訊かれたとき新しい番号を出す</li>
 *   <li>🔴 ADMIN の PC には登録のコード（平板で「登録する」も「今日だけ」も選べる）、操作員の PC には今日だけのコード。
 *       10-19 の「登録は管理者だけ」はコードの種類で守る（後端 {@link RegisteredTerminalService#consumeCode}）</li>
 *   <li>つながっている端末が 1 台でも在る・営業前は、コードを出さない（使われないコードを増やさない）</li>
 * </ul>
 *
 * <p>⚠️ 共有する番号の平文はこの JVM の中だけに持つ（DB は hash だけ —— V166 の持ち方を崩さない）。
 * 後端が再起動すると番号を忘れるので、次に訊かれたとき新しい番号を出す（古い番号は期限で消える）。
 * 本番の後端は 1 台。</p>
 */
@Service
public class OcrTerminalStatusService {

    /** 期限までこれを切った番号は帯に出さない（打っている途中で切れないように） */
    static final int RENEW_BEFORE_SECONDS = 60;

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    /** 帯に出す 6 桁 */
    public record SharedCode(String code, CodeKind kind, LocalDateTime expiresAt) {}

    /** つながっている端末 1 台。登録端末は {@code registeredTerminalId}、今日だけは {@code todayId}（当日の端末の行） */
    public record ConnectedTerminal(String name, UUID registeredTerminalId, UUID todayId) {}

    /** 登録してあるが、いまつながっていない端末 */
    public record OfflineTerminal(String name, LocalDateTime lastSeenAt) {}

    /**
     * @param registered 使える登録端末の台数（作廃は数えない）
     * @param offline    つながっていない登録端末。最後の接続が新しい順（一度もつながっていない端末は後ろ）
     * @param code       営業中で、つながっている端末が 0 台のときだけ
     */
    public record Status(boolean live, int registered, List<ConnectedTerminal> connected,
                         List<OfflineTerminal> offline, SharedCode code) {}

    private final RegisteredTerminalService registry;
    private final CounterShiftService shifts;
    /** 用途（OCR／外場）×種類ごとに 1 つ。帯は用途ごとに別の番号を出す（外場の番号を OCR の平板に打たせない） */
    private final Map<String, Map<CodeKind, IssuedCode>> shared = new HashMap<>();

    public OcrTerminalStatusService(RegisteredTerminalService registry, CounterShiftService shifts) {
        this.registry = registry;
        this.shifts = shifts;
    }

    public Status status(String actor, String role) {
        return statusOf(RegisteredTerminalService.OCR, shifts.liveOpen(), true, actor, role);
    }

    /**
     * 用途ごとの帯の答え。外場（{@link FieldTerminalStatusService}）も同じ数え方・同じコードの持ち方を使う。
     *
     * @param live      その用途の営業の班が開いているか（OCR は営業の回、外場は外場の営業の班）
     * @param offerCode false ならコードを出さない（外場の「今日は外場を使わない」が押された班）
     */
    public Status statusOf(String purpose, boolean live, boolean offerCode, String actor, String role) {
        var hook = registry.purposeOf(purpose);
        Set<UUID> online = hook.map(RegisteredTerminalPurpose::connected).orElse(Set.of());
        List<ConnectedTerminal> connected = new ArrayList<>();
        List<OfflineTerminal> offline = new ArrayList<>();
        int registered = 0;
        for (var t : registry.list(purpose)) {
            if (!"ACTIVE".equals(t.status())) continue;
            registered++;
            if (online.contains(t.id())) connected.add(new ConnectedTerminal(t.name(), t.id(), null));
            else offline.add(new OfflineTerminal(t.name(), t.lastSeenAt()));
        }
        for (var d : hook.map(RegisteredTerminalPurpose::todayOnly).orElse(List.of())) {
            if (d.connected()) connected.add(new ConnectedTerminal(d.name(), null, d.id()));
        }
        offline.sort(Comparator.comparing(OfflineTerminal::lastSeenAt, Comparator.nullsLast(Comparator.reverseOrder())));
        SharedCode code = live && offerCode && connected.isEmpty() ? sharedCode(purpose, kindFor(role), actor, role) : null;
        return new Status(live, registered, List.copyOf(connected), List.copyOf(offline), code);
    }

    /** ADMIN は登録のコード、操作員は今日だけのコード。それ以外の権限には出さない */
    static CodeKind kindFor(String role) {
        if ("ADMIN".equals(role)) return CodeKind.REGISTER;
        if ("OPERATOR".equals(role)) return CodeKind.TODAY;
        return null;
    }

    private synchronized SharedCode sharedCode(String purpose, CodeKind kind, String actor, String role) {
        if (kind == null) return null;
        Map<CodeKind, IssuedCode> byKind = shared.computeIfAbsent(purpose, p -> new EnumMap<>(CodeKind.class));
        IssuedCode current = byKind.get(kind);
        LocalDateTime renewAt = LocalDateTime.now(JST).plusSeconds(RENEW_BEFORE_SECONDS);
        boolean usable = current != null && registry.openCodeExpiry(current.id()).filter(e -> e.isAfter(renewAt)).isPresent();
        if (!usable) {
            current = registry.issueCode(purpose, kind, null, actor, role);
            byKind.put(kind, current);
        }
        return new SharedCode(current.code(), current.kind(), current.expiresAt());
    }
}
