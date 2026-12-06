package com.scrapmetalrecycling.util;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * カメラ → 場所（大王 2026-11-24 問答卡・D 稿 KiDWLsH5「位置の札」）。
 *
 * <p>場所は 3 つだけ: {@link #SCALE 大秤の上}・{@link #GATE 入口}・{@link #SMALL 小秤付近}。
 * どのカメラがどこを向いているかは店の配線で変わるので、設定 {@code app.yard.locations}
 * （{@code nvr-ch6=SCALE,nvr-ch1=GATE} の形）で決める。書いていないカメラは「場所不明」＝札を出さない。</p>
 *
 * <p>⚠️ 裁定 254／262 の「通道 2＝大秤・4＝入口」は 11-10 時点の番号。11-24 の実測では
 * 大秤の後ろ＝6・7、入口＝1（車牌窓の実測記録）。番号は設定で直す —— コードに書かない。</p>
 */
public final class YardLocations {

    public static final String SCALE = "SCALE";
    public static final String GATE = "GATE";
    public static final String SMALL = "SMALL";

    private static final Set<String> KNOWN = Set.of(SCALE, GATE, SMALL);

    /** 何も分からない（札を出さない） */
    public static final YardLocations NONE = new YardLocations(Map.of());

    private final Map<String, String> byCamera;

    private YardLocations(Map<String, String> byCamera) {
        this.byCamera = byCamera;
    }

    /**
     * {@code nvr-ch6=SCALE, nvr-ch1=GATE} を読む。空白・大小文字は許す。知らない場所名・形の崩れた組は捨てる
     * （起動を止めない —— 札が出ないだけ）。
     */
    public static YardLocations parse(String spec) {
        if (spec == null || spec.isBlank()) return NONE;
        Map<String, String> map = new LinkedHashMap<>();
        for (String pair : spec.split(",")) {
            int eq = pair.indexOf('=');
            if (eq <= 0) continue;
            String camera = pair.substring(0, eq).trim();
            String place = pair.substring(eq + 1).trim().toUpperCase();
            if (camera.isEmpty() || !KNOWN.contains(place)) continue;
            map.put(camera, place);
        }
        return map.isEmpty() ? NONE : new YardLocations(Collections.unmodifiableMap(map));
    }

    /** そのカメラの場所。分からなければ null */
    public String of(String cameraId) {
        return cameraId == null ? null : byCamera.get(cameraId.trim());
    }

    /** 大秤の上を撮るカメラ（F8／F9 の「大秤の上の車」を探す範囲） */
    public Set<String> scaleCameras() {
        Set<String> out = new java.util.LinkedHashSet<>();
        byCamera.forEach((camera, place) -> {
            if (SCALE.equals(place)) out.add(camera);
        });
        return out;
    }
}
