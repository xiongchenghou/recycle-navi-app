package com.scrapmetalrecycling.service.face;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import software.amazon.awssdk.services.rekognition.model.BoundingBox;
import software.amazon.awssdk.services.rekognition.model.FaceDetail;
import software.amazon.awssdk.services.rekognition.model.FaceOccluded;
import software.amazon.awssdk.services.rekognition.model.ImageQuality;
import software.amazon.awssdk.services.rekognition.model.Pose;
import software.amazon.awssdk.services.rekognition.model.Sunglasses;

import static org.assertj.core.api.Assertions.assertThat;

/** AWS の答え（FaceDetail）を関所の言葉（SeenFace）へ直す所（大王 2026-11-23「顔で探す」） */
class RekognitionSeenFaceTest {
    FaceDetail.Builder base() {
        return FaceDetail.builder()
                .boundingBox(BoundingBox.builder().left(0.35f).top(0.25f).width(0.3f).height(0.45f).build())
                .pose(Pose.builder().yaw(-12f).pitch(8f).roll(1f).build())
                .quality(ImageQuality.builder().brightness(62f).sharpness(80f).build());
    }

    @Test @DisplayName("枠・向き・明るさをそのまま渡す")
    void mapsGeometry() {
        var s = RekognitionFaceMatcher.seen(base().build());
        assertThat(s.left()).isEqualTo(0.35, org.assertj.core.data.Offset.offset(1e-6));
        assertThat(s.top()).isEqualTo(0.25, org.assertj.core.data.Offset.offset(1e-6));
        assertThat(s.width()).isEqualTo(0.3, org.assertj.core.data.Offset.offset(1e-6));
        assertThat(s.height()).isEqualTo(0.45, org.assertj.core.data.Offset.offset(1e-6));
        assertThat(s.yaw()).isEqualTo(-12.0);
        assertThat(s.pitch()).isEqualTo(8.0);
        assertThat(s.brightness()).isEqualTo(62.0);
        assertThat(s.occluded()).isFalse();
    }

    @Test @DisplayName("マスク（顔が隠れている）・サングラスは、確からしさ 80 以上の時だけ「隠れている」")
    void occlusionNeedsConfidence() {
        assertThat(RekognitionFaceMatcher.seen(base().faceOccluded(FaceOccluded.builder().value(true).confidence(95f).build()).build()).occluded()).isTrue();
        assertThat(RekognitionFaceMatcher.seen(base().faceOccluded(FaceOccluded.builder().value(true).confidence(79f).build()).build()).occluded()).isFalse();
        assertThat(RekognitionFaceMatcher.seen(base().faceOccluded(FaceOccluded.builder().value(false).confidence(99f).build()).build()).occluded()).isFalse();
        assertThat(RekognitionFaceMatcher.seen(base().sunglasses(Sunglasses.builder().value(true).confidence(80f).build()).build()).occluded()).isTrue();
        assertThat(RekognitionFaceMatcher.seen(base().sunglasses(Sunglasses.builder().value(true).confidence(50f).build()).build()).occluded()).isFalse();
    }

    @Test @DisplayName("明るさ・向きが返らなくても落ちない（「暗い」「横向き」とは言わない）")
    void missingPartsAreLenient() {
        var s = RekognitionFaceMatcher.seen(FaceDetail.builder()
                .boundingBox(BoundingBox.builder().left(0.1f).top(0.1f).width(0.2f).height(0.3f).build()).build());
        assertThat(s.brightness()).isEqualTo(100.0);
        assertThat(s.yaw()).isZero();
        assertThat(s.occluded()).isFalse();
        var empty = RekognitionFaceMatcher.seen(FaceDetail.builder().build());
        assertThat(empty.height()).isZero(); // 枠が無い顔は関所で「居ない／遠い」になる
    }
}
