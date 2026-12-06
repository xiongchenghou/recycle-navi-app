package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.YardScaleRules;
import org.springframework.stereotype.Component;

import java.time.LocalDateTime;

/**
 * 秤の側の口 {@link ScalePlateLookup} を車牌の窓の {@link YardArrivalService#scaleAt} へ繋ぐ適配器（大王 2026-11-24 問答卡）。
 * 判定は scaleAt が唯一の口径で、ここは答えを {@link ScalePlate} へ写すだけ（窓・束・時刻の選び方を組み立て直さない）。
 *
 * <p>scaleAt は読取の開関を見ない。開関が閉じている間に届いた写りはまだ読まれていない（PENDING）ので
 * UNREAD になることが多く、{@link ScalePlateSnapshotService} は待読のまま後でもう一度聞く（開関を開ければ
 * 遡れる日数の分だけ後から埋まる）。読み済みの写りには開関が閉じていても答える。
 * 大秤のカメラが設定に無い・窓の中に車の写りが 1 枚も無いときは NONE（確定）。</p>
 */
@Component
public class YardScalePlateLookup implements ScalePlateLookup {

    private final YardArrivalService yard;

    public YardScalePlateLookup(YardArrivalService yard) {
        this.yard = yard;
    }

    @Override
    public ScalePlate at(LocalDateTime t, LocalDateTime tripStartedAt) {
        YardScaleRules.ScaleAt a = yard.scaleAt(t, tripStartedAt);
        if (a == null || a.state() == null) return ScalePlate.unread();
        return new ScalePlate(stateOf(a.state()), a.plateNo(), a.region(), a.classNo(), a.kana(),
                a.full(), a.cameras(), a.vehicleType(), a.eventId());
    }

    /** 名前の一致に頼らず 1 つずつ写す（片方に状態が増えたら、ここがコンパイルで止まる） */
    static ScalePlate.State stateOf(YardScaleRules.AtState s) {
        return switch (s) {
            case SOLID -> ScalePlate.State.SOLID;
            case WEAK -> ScalePlate.State.WEAK;
            case UNPLATED -> ScalePlate.State.UNPLATED;
            case UNREAD -> ScalePlate.State.UNREAD;
            case AMBIGUOUS -> ScalePlate.State.AMBIGUOUS;
            case NONE -> ScalePlate.State.NONE;
        };
    }
}
