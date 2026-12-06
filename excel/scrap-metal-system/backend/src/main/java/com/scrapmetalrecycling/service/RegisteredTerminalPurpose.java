package com.scrapmetalrecycling.service;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 固定端末の登録（V166）を用途ごとの「当日の資格」へつなぐ口。
 * OCR（{@code counter_devices}）は {@link OcrTerminalPurpose}、外場（{@code field_terminals}）は外場側が実装する。
 *
 * <p>{@link RegisteredTerminalService} は当日の資格を知らない。作廃・鍵の作り直しの瞬間に
 * {@link #onRevoked} を呼んで、その端末に今日出た資格を止めてもらうだけ。</p>
 */
public interface RegisteredTerminalPurpose {

    /** {@code OCR} / {@code FIELD} */
    String purpose();

    /**
     * 登録端末が作廃された・鍵が作り直された。その端末に出ている当日の資格を<b>同じトランザクションの中で</b>止める。
     * 止めないと、作廃した端末が今日の残りの間つながり続ける。
     */
    void onRevoked(UUID terminalId, String reason);

    /** 今日だけの端末（登録していない・0 時で切れる）。PC の一覧に「今日だけ」として並べる */
    List<TodayOnly> todayOnly();

    /** 今日だけの端末を今すぐ切る。見つからなければ false */
    boolean cutToday(UUID todayId, String actor);

    /** いまつながっている登録端末（最後の応答が送る門と同じ秒数以内・{@code app.counter.offline-after-seconds}） */
    Set<UUID> connected();

    /**
     * 登録端末ごとの最後の応答（当日の資格の側で取れる心跳）。
     * {@code registered_terminals.last_seen_at} は鍵で入った瞬間にしか動かないので、
     * 朝 8 時に入って昼に切れた端末が「最後の接続 8:00」に見える。一覧はこちらと遅いほうを採る
     */
    default Map<UUID, LocalDateTime> lastHeartbeats() {
        return Map.of();
    }

    /** 登録端末ごとに最後に名乗った前端の版（表示だけ・覚えていない端末は入れない）。外場だけが持つ（11-13 DT3） */
    default Map<UUID, String> appVersions() {
        return Map.of();
    }

    record TodayOnly(UUID id, String name, LocalDateTime joinedAt, LocalDateTime lastSeenAt, boolean connected) {}
}
