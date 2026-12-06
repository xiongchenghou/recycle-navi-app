package com.scrapmetalrecycling.service;

import java.time.LocalDateTime;

/**
 * 「時刻 t に大秤の上にいた車は何番か」を答える口。実装は車牌の窓（yard）の scaleAt に繋ぐ適配器だけ。
 * 秤の側は判定を組み立て直さない（YardScaleRules を自分で呼ばない）。Bean が無い間は記録の仕事は何もしない。
 *
 * @param t             STABLE が始まった時刻（JST の壁時計）
 * @param tripStartedAt その乗り降りが始まった時刻（JST）。分からなければ null
 */
public interface ScalePlateLookup {
    ScalePlate at(LocalDateTime t, LocalDateTime tripStartedAt);
}
