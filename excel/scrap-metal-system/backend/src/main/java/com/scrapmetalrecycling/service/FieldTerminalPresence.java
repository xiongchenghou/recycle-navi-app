package com.scrapmetalrecycling.service;

import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 外場端末の最後の応答（PC の「登録済み端末」の「つながっている」）。
 *
 * <p>{@code field_terminals} には最後の応答の列が無い（V134）。外場は共有作業の待ち（長ポーリング）で絶えず鍵を見せるので、
 * 鍵を確かめた瞬間をプロセスの中に覚えるだけで足りる —— 列を足す移行を増やさない。
 * 再起動で消えてよい（数十秒で外場がまた鍵を見せる）。表示だけに使い、資格の判断には使わない。</p>
 */
@Component
public class FieldTerminalPresence {
    /**
     * これより長く応答が無ければ「待機」（90 秒）。
     * 以前は OCR の定数を借りていたが、OCR は {@code app.counter.offline-after-seconds}（既定 40 秒・#1002）へ移った。
     * 外場は長ポーリングの間隔が別なので、ここは従来の 90 秒のまま独立に持つ（短くするなら外場の窓で決める）。
     */
    static final long CONNECTED_MS = 90_000;
    /** 1 日の班次で出る端末は高々数十。これを超えたら古いものを掃除する */
    static final int MAX_TRACKED = 2_000;

    private final Map<UUID, Long> lastSeen = new ConcurrentHashMap<>();
    /**
     * 端末が名乗った前端の版（{@code X-App-Version}・柜台 iPad の {@code counter_ux_events.app_version} と同じ形）。
     * 🔴 2026-11-13 DT3 は前端の配布 9 回を取り残していた —— 外からは何の版を回しているか見えなかった。
     * 列を足さずプロセスに覚えるだけ（再起動で消えてよい・数十秒で外場がまた名乗る）。表示だけに使う。
     */
    private final Map<UUID, String> versions = new ConcurrentHashMap<>();

    public void seen(UUID fieldTerminalId, long nowMs) {
        if (fieldTerminalId == null) return;
        lastSeen.put(fieldTerminalId, nowMs);
        if (lastSeen.size() > MAX_TRACKED) {
            lastSeen.values().removeIf(t -> nowMs - t > CONNECTED_MS);
            versions.keySet().retainAll(lastSeen.keySet());
        }
    }

    /**
     * 端末が名乗った版を覚える。機械の語（{@link CounterUxEventService#isMachineWord}）でなければ覚えず、前の版も消さない。
     * @return 版が変わった（初めてを含む）とき true —— 呼び手が 1 行だけ記録に残す
     */
    public boolean version(UUID fieldTerminalId, String appVersion) {
        if (fieldTerminalId == null || !CounterUxEventService.isMachineWord(appVersion)) return false;
        return !appVersion.equals(versions.put(fieldTerminalId, appVersion));
    }

    /** 最後に名乗った版（覚えていなければ null） */
    public String appVersion(UUID fieldTerminalId) {
        return versions.get(fieldTerminalId);
    }

    /** 最後の応答（覚えていなければ null） */
    public Long lastSeenMs(UUID fieldTerminalId) {
        return lastSeen.get(fieldTerminalId);
    }

    public boolean connected(UUID fieldTerminalId, long nowMs) {
        Long t = lastSeen.get(fieldTerminalId);
        return t != null && nowMs - t <= CONNECTED_MS;
    }
}
