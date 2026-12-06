package com.scrapmetalrecycling.service.face;

import com.scrapmetalrecycling.service.face.FaceGate.Verdict;
import com.scrapmetalrecycling.service.face.FaceInspector.SeenFace;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 顔で探す前の関所（大王 2026-11-23「智能判断 是不是有效的人脸」）: 合格の 1 枚だけ撮る */
class FaceGateTest {
    static final FaceGate.Limits L = FaceGate.Limits.DEFAULT;

    /** 真ん中・十分な大きさ・正面・明るい・隠れていない顔 */
    static SeenFace good() { return face(0.35, 0.25, 0.30, 0.45, 0, 0, 70, false); }

    static SeenFace face(double left, double top, double w, double h, double yaw, double pitch, double bright, boolean occluded) {
        return new SeenFace(left, top, w, h, yaw, pitch, bright, 80, occluded);
    }

    static Verdict verdict(SeenFace... faces) { return FaceGate.judge(List.of(faces), L).verdict(); }

    @Test @DisplayName("良い顔が 1 つ → 撮れる（CHECK は 5 つとも よし）")
    void okWhenOneGoodFace() {
        var r = FaceGate.judge(List.of(good()), L);
        assertThat(r.verdict()).isEqualTo(Verdict.OK);
        assertThat(r.ok()).isTrue();
        assertThat(r.checks()).isEqualTo(new FaceGate.Checks(true, true, true, true, true));
    }

    @Test @DisplayName("誰も写っていない・顔が枠の端に寄りすぎ → NONE（CHECK は全部まだ）")
    void noneWhenNoFaceOrOffCentre() {
        assertThat(FaceGate.judge(List.of(), L).verdict()).isEqualTo(Verdict.NONE);
        assertThat(FaceGate.judge(null, L).verdict()).isEqualTo(Verdict.NONE);
        var edge = FaceGate.judge(List.of(face(0.0, 0.25, 0.2, 0.45, 0, 0, 70, false)), L); // 中心 x=0.10
        assertThat(edge.verdict()).isEqualTo(Verdict.NONE);
        assertThat(edge.checks()).isEqualTo(new FaceGate.Checks(false, false, false, false, false));
        // 境目: 中心がちょうど端の線（0.15）なら枠の中
        assertThat(verdict(face(0.0, 0.25, 0.30, 0.45, 0, 0, 70, false))).isEqualTo(Verdict.OK);
    }

    @Test @DisplayName("もう 1 人が並んで写っている → TWO。後ろを通っただけの小さい顔は数えない")
    void twoPeople() {
        assertThat(verdict(good(), face(0.7, 0.3, 0.2, 0.30, 0, 0, 70, false))).isEqualTo(Verdict.TWO); // 0.30 ≥ 0.45×0.5
        assertThat(verdict(good(), face(0.7, 0.3, 0.1, 0.22, 0, 0, 70, false))).isEqualTo(Verdict.OK);  // 0.22 < 0.225
        assertThat(verdict(good(), face(0.7, 0.3, 0.1, 0.225, 0, 0, 70, false))).isEqualTo(Verdict.TWO); // 境目ちょうどは数える
    }

    @Test @DisplayName("顔が小さい → FAR（境目ちょうどは合格）")
    void far() {
        assertThat(verdict(face(0.4, 0.4, 0.15, 0.21, 0, 0, 70, false))).isEqualTo(Verdict.FAR);
        assertThat(verdict(face(0.4, 0.4, 0.15, 0.22, 0, 0, 70, false))).isEqualTo(Verdict.OK);
    }

    @Test @DisplayName("横・上下を向いている → SIDE（左右どちらでも・左右 45°・上下 30° ちょうどは合格。大王 2026-11-25 に左右 30°→45°）")
    void side() {
        assertThat(verdict(face(0.35, 0.25, 0.3, 0.45, 46, 0, 70, false))).isEqualTo(Verdict.SIDE);
        assertThat(verdict(face(0.35, 0.25, 0.3, 0.45, -46, 0, 70, false))).isEqualTo(Verdict.SIDE);
        assertThat(verdict(face(0.35, 0.25, 0.3, 0.45, 0, -31, 70, false))).isEqualTo(Verdict.SIDE);
        assertThat(verdict(face(0.35, 0.25, 0.3, 0.45, 45, -30, 70, false))).isEqualTo(Verdict.OK);
        // 横置きの iPad の縁のカメラで撮ると 20° 少しは普通に出る（本番 11-24・「正面」で止まり続けた）
        assertThat(verdict(face(0.35, 0.25, 0.3, 0.45, 25, 24, 70, false))).isEqualTo(Verdict.OK);
    }

    @Test @DisplayName("暗い → DARK（境目ちょうどは合格）")
    void dark() {
        assertThat(verdict(face(0.35, 0.25, 0.3, 0.45, 0, 0, 24.9, false))).isEqualTo(Verdict.DARK);
        assertThat(verdict(face(0.35, 0.25, 0.3, 0.45, 0, 0, 25, false))).isEqualTo(Verdict.OK);
    }

    @Test @DisplayName("マスクなどで顔が隠れている → MASK")
    void mask() {
        var r = FaceGate.judge(List.of(face(0.35, 0.25, 0.3, 0.45, 0, 0, 70, true)), L);
        assertThat(r.verdict()).isEqualTo(Verdict.MASK);
        assertThat(r.checks()).isEqualTo(new FaceGate.Checks(true, true, true, true, false));
    }

    @Test @DisplayName("いくつも引っ掛かる時は CHECK の順で最初の 1 つだけ伝える（残りは CHECK に出る）")
    void firstFailureWins() {
        // 2 人・遠い・横・暗い・マスク
        var bad = face(0.4, 0.4, 0.1, 0.15, 50, 0, 10, true);
        var r = FaceGate.judge(List.of(bad, face(0.6, 0.4, 0.1, 0.14, 0, 0, 70, false)), L);
        assertThat(r.verdict()).isEqualTo(Verdict.TWO);
        assertThat(r.checks()).isEqualTo(new FaceGate.Checks(false, false, false, false, false));
        assertThat(verdict(bad)).isEqualTo(Verdict.FAR);
        assertThat(verdict(face(0.35, 0.25, 0.3, 0.45, 50, 0, 10, true))).isEqualTo(Verdict.SIDE);
        assertThat(verdict(face(0.35, 0.25, 0.3, 0.45, 0, 0, 10, true))).isEqualTo(Verdict.DARK);
    }

    @Test @DisplayName("一番大きい顔を本人として見る（並び順に寄らない）")
    void largestFaceIsTheSubject() {
        var small = face(0.05, 0.3, 0.08, 0.12, 60, 0, 5, true);
        assertThat(verdict(small, good())).isEqualTo(Verdict.OK);
        assertThat(verdict(good(), small)).isEqualTo(Verdict.OK);
    }
}
